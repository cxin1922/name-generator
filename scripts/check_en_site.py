#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
英文區（/en/）上線前檢查。

用法（從專案根目錄執行，不用開伺服器，只讀不寫）：
    python -X utf8 scripts/check_en_site.py                # 檔案檢查＋瀏覽器檢查
    python -X utf8 scripts/check_en_site.py --static       # 只做檔案檢查，不需要 Playwright
    python -X utf8 scripts/check_en_site.py --shots=資料夾  # 另外存截圖
    python -X utf8 scripts/check_en_site.py --real-gtag    # 統計改用真的 gtag.js 測，需要網路

檔案檢查：
    文字     js/shared.js 的 UI_TEXT、js/back-to-top.js 的 LABELS，每種語言的代號與 {變數} 都齊全
    中文     英文頁的文字與屬性、共用介面英文文字裡沒有中文。放在 lang="zh…" 元素裡的中文是刻意的，不算；
             連到外部網站的 <a href> 網址是對方的，也不算（連結文字與 title 等照樣檢查）
    連結     站內連結與檔案都存在、寫法和線上網址相同、# 後面的位置存在；頁面資訊（title 等）齊全
    占位符   方括號內容（例如 [launch date]）與 PLACEHOLDER 註解
    分享圖   og:image、og:image:alt、twitter:image、twitter:card 都正確，圖檔存在
    Google   頁面沒有直接寫入 Google 的程式或 preconnect
瀏覽器檢查（模擬正式網域，內容由專案檔案供應，不會連到正式網站，統計請求一律攔下不送出）：
    每頁     沒有 [代號] 字樣、沒有中文、沒有 console 錯誤、不會左右捲動；同意前沒有送往 Google 的請求與 Cookie
    同意     Allow、Don't allow、換頁、改選、刪除 Cookie、滿六個月、存不住、鍵盤、其他分頁、本機不送
    統計預設用假的 gtag.js（會放 Cookie、會送資料），結果不受網路影響；--real-gtag 才下載真的。

結果分三類，任何一類有內容都不能上線：
    不符     寫錯了，要修
    未填     日期、保留期間等還沒填的資料
    等待中   還沒做的頁面，或最後階段才打開的設定。頁面做好後會自動改成正式檢查
結束碼：0 全部通過；1 有不符或未填；2 只剩等待中。
檢查不出來的：文案內容對不對（例如隱私頁說的工具行為），要照 docs/drafts/en-site-copy.md 第八節核對。
"""
import json
import re
import sys
import threading
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin, urlparse

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_sitemap import BASE_URL, find_html_files, to_clean_url  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
ARGS = dict((a[2:].split("=", 1) + [""])[:2] for a in sys.argv[1:] if a.startswith("--"))
WORKERS = 4  # 瀏覽器檢查同時進行的數量
GA_ID = "G-KYNZ1KG69R"
KEY = "ng_analytics_choice_en"
OG_IMAGE = "/assets/og-image-en.png"
OG_IMAGE_ALT = "NameChop: Find a Chinese name that sounds natural"
# 其他 session 負責、還沒做的頁面。檔案出現後就照一般連結檢查，這裡不用改
PENDING = {
    "/en/chinese-name-generator/": "英文工具頁，產生器開發負責",
    "/en/articles/": "英文文章列表頁，SEO 負責",
    "/en/faq": "英文 FAQ",
    "/en/methodology": "英文資料來源頁",
}
# 上線時要互相對應的中英文頁（docs/specs/chinese-name-design.md 第八節）
PAIRS = ["/en/", "/en/about", "/en/contact", "/en/privacy", "/en/disclaimer", "/en/faq", "/en/methodology"]
# 中日韓文字、注音、全形標點與全形英數
CJK = r"[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef\U00020000-\U0003ffff]"
CJK_JS = re.sub(r"\\U000(\w{5})", r"\\u{\1}", CJK)  # JavaScript 的寫法
GOOGLE = r"googletagmanager|google-analytics|analytics\.google|googleapis|gstatic|doubleclick|googlesyndication|(^|[/.])google\.com"
VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}

count = 0
errors, blanks, waiting = [], [], []


def ok(cond, what, detail=""):
    global count
    count += 1
    if not cond:
        errors.append(what + (f"　→ {detail}" if detail != "" else ""))


def add(items, text):
    if text not in items:
        items.append(text)


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


def is_external(url):
    """連到外部網站的完整網址（http/https，主機不是本站）。"""
    return url.scheme in ("http", "https") and url.hostname != "getnamechop.com"


# ---------- 檔案檢查 ----------

class Page(HTMLParser):
    """收集文字、屬性、連結、id。每段文字記下是不是在 lang="zh…" 的元素裡。"""

    def __init__(self, text):
        super().__init__(convert_charrefs=True)
        self.stack, self.texts, self.attrs, self.links, self.ids, self.comments = [], [], [], [], set(), []
        self.html_lang, self.title, self.meta, self.canonical = None, "", {}, None
        self.feed(text)

    def chinese(self):
        return next((l.lower().startswith("zh") for _, l in reversed(self.stack) if l), False)

    def handle_starttag(self, tag, attrs):
        a = {k: v or "" for k, v in attrs}
        self.stack.append((tag, a.get("lang")))
        for name, value in a.items():
            self.attrs.append((tag, name, value, self.chinese()))
        if "id" in a:
            self.ids.add(a["id"])
        if tag == "html":
            self.html_lang = a.get("lang")
        if tag == "meta":
            self.meta[a.get("name") or a.get("property")] = a.get("content", "")
        if tag == "link" and a.get("rel") == "canonical":
            self.canonical = a.get("href")
        for name in ("href", "src", "action"):
            if name in a:
                self.links.append((tag, a.get("rel", ""), a[name]))
        if tag in VOID:
            self.stack.pop()

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in VOID:
            self.stack.pop()

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i][0] == tag:
                del self.stack[i:]
                break

    def handle_data(self, data):
        tag = self.stack[-1][0] if self.stack else ""
        if tag == "title":
            self.title += data
        if tag not in ("script", "style") and data.strip():
            self.texts.append((" ".join(data.split()), self.chinese()))

    def handle_comment(self, data):
        self.comments.append(data.strip())


def text_table(rel, name):
    """讀 js 裡「語言代碼: 內容」的物件，回傳 {語言: {代號: 文字}}。LABELS 每種語言只有一句，代號記成 label。"""
    js = read(rel)
    m = re.search(r"(?:const|var) " + name + r" = \{(.*?)\};", js, re.S)
    if not m:
        return {}
    body = m.group(1)
    groups = re.findall(r"^    ([\w-]+|\"[\w-]+\"): \{$(.*?)^    \},?$", body, re.M | re.S)
    value = r'("(?:[^"\\]|\\.)*")'
    if groups:
        return {k.strip('"'): {n: json.loads(v) for n, v in re.findall(r"^      (\w+): " + value, b, re.M)} for k, b in groups}
    return {k: {"label": json.loads(v)} for k, v in re.findall(r"([\w-]+): " + value, body)}


def check_texts(languages):
    for rel, name in (("js/shared.js", "UI_TEXT"), ("js/back-to-top.js", "LABELS")):
        table = text_table(rel, name)
        ok(set(table) == {l["htmlLang"].lower().split("-")[0] for l in languages}, f"{rel} 的語言和 site-languages.json 一致", list(table))
        base = table.get("zh", {})
        ok(len(base) >= (10 if name == "UI_TEXT" else 1), f"讀得到 {rel} 的中文文字", len(base))
        for lang, texts in table.items():
            ok(set(texts) == set(base), f"{rel} 的 {lang} 代號齊全", sorted(set(texts) ^ set(base)))
            for key, text in texts.items():
                var = lambda s: sorted(set(re.findall(r"\{\w+\}", s)))
                ok(text.strip() != "", f"{rel} 的 {lang}.{key} 不是空的")
                ok(var(text) == var(base.get(key, "")), f"{rel} 的 {lang}.{key} 變數和中文一致", text)
                if lang == "en":
                    ok(not re.search(CJK, text), f"{rel} 的 en.{key} 沒有中文", text)


def check_pages(pages):
    ok((ROOT / OG_IMAGE.lstrip("/")).is_file(), "英文分享圖的檔案存在", OG_IMAGE)
    parsed = {}

    def get(rel):
        if rel not in parsed:
            parsed[rel] = Page(read(rel))
        return parsed[rel]

    by_url = {to_clean_url(p): p for p in find_html_files(ROOT)}
    for rel in pages:
        page, url = get(rel), to_clean_url(rel)
        ok(page.html_lang == "en", f'{url} 是 lang="en"', page.html_lang)
        ok(page.canonical == BASE_URL + url and page.meta.get("og:url") == BASE_URL + url, f"{url} canonical 與 og:url", page.canonical)
        ok(page.title.strip() != "" and page.title == page.meta.get("og:title") == page.meta.get("twitter:title"), f"{url} 三處標題都有而且相同", page.title)
        desc = page.meta.get("description")
        ok(bool(desc) and desc == page.meta.get("og:description") == page.meta.get("twitter:description"), f"{url} 三處描述都有而且相同", desc)
        for block in ("GA4", "HREFLANG", "HEADER", "FOOTER"):
            ok(f"<!-- SHARED:{block}:START -->" in read(rel), f"{url} 有 SHARED:{block} 標記")
        ok("consent-banner" in page.ids and "consent-settings-open" in page.ids, f"{url} 有同意視窗與 Analytics settings")

        for text, chinese in page.texts:
            ok(chinese or not re.search(CJK, text), f"{url} 文字沒有中文", text[:60])
            for blank in re.findall(r"\[[^\[\]]+\]", text):
                add(blanks, f"{url}　{blank}")
        for tag, name, value, chinese in page.attrs:
            shown = unquote(value) if name in ("href", "src") else value
            outside = tag == "a" and name == "href" and is_external(urlparse(urljoin(BASE_URL + url, value)))
            ok(chinese or outside or not re.search(CJK, shown), f"{url} <{tag} {name}> 沒有中文", shown[:80])
            if name in ("content", "alt", "title", "aria-label", "placeholder"):
                for blank in re.findall(r"\[[^\[\]]+\]", value):
                    add(blanks, f"{url}　<{tag} {name}> {blank}")
        for comment in page.comments:
            if comment.startswith("PLACEHOLDER"):
                add(blanks, f"{url}　{comment}")
        for name, want in (("og:image", BASE_URL + OG_IMAGE), ("og:image:alt", OG_IMAGE_ALT),
                           ("twitter:image", BASE_URL + OG_IMAGE), ("twitter:card", "summary_large_image")):
            ok(page.meta.get(name) == want, f"{url} 的 {name}", page.meta.get(name))

        ok(not re.search(r"googletagmanager|google-analytics|\bgtag\(", read(rel)), f"{url} 沒有直接寫入 Google 統計程式")
        for tag, rel_attr, href in page.links:
            target = urlparse(urljoin(BASE_URL + url, href))
            if tag != "a":
                ok(target.netloc in ("getnamechop.com", ""), f"{url} <{tag}> 沒有載入外部資源", href)
            if target.scheme not in ("http", "https") or target.netloc != "getnamechop.com":
                continue
            path = unquote(target.path)
            if path in by_url:
                if target.fragment:
                    ok(target.fragment in get(by_url[path]).ids, f"{url} 連結的位置存在", href)
            elif path in PENDING:
                add(waiting, f"{path} 還沒有頁面（{PENDING[path]}）")
            else:
                file = ROOT / path.lstrip("/")
                ok(file.is_file() and file.suffix != ".html", f"{url} 站內連結存在而且寫法和線上網址相同", href)


def check_launch(config):
    """最後階段才打開的設定。"""
    en = next((l for l in config["languages"] if l["code"] == "en"), None)
    ok(en is not None, "site-languages.json 有 en")
    if en and not en["enabled"]:
        waiting.append("data/site-languages.json 的 en 還沒啟用（enabled 是 false），語言切換與 hreflang 都不會輸出")
    paired = {g["pages"].get("en") for g in config["pageGroups"]}
    missing = [u for u in PAIRS if u not in paired]
    if missing:
        waiting.append("data/site-languages.json 的 pageGroups 還沒填：" + "、".join(missing))
    elif "SHARED:HREFLANG:START" not in read("index.html"):
        waiting.append("中文首頁還沒有 HREFLANG 標記")
    if "langLinks" not in read("partials/header.html") and "langSwitch" not in read("partials/header.html"):
        waiting.append("中文頁首還沒有語言切換")
    sitemap = read("sitemap.xml")
    missing = [u for u in PAIRS if f"<loc>{BASE_URL}{u}</loc>" not in sitemap]
    if missing:
        waiting.append("sitemap.xml 還沒有：" + "、".join(missing))


# ---------- 瀏覽器檢查 ----------

# 假的 gtag.js：沒有被停用時放兩個 Cookie、送一次資料；之後每次點擊也送一次。
# 離開頁面時不看停用開關就送出排隊中的資料，模仿真的 gtag.js 的行為（2026-12-29 實測）
FAKE_GTAG = """(function () {
  function send(name) {
    if (window['ga-disable-%s']) return;
    document.cookie = '_ga=GA1.1.1.1; path=/; domain=.getnamechop.com; max-age=1000';
    document.cookie = '_ga_KYNZ1KG69R=GS2.1.1; path=/; domain=.getnamechop.com; max-age=1000';
    fetch('https://www.google-analytics.com/g/collect?en=' + name, { mode: 'no-cors', method: 'POST' });
  }
  send('page_view');
  addEventListener('click', function () { setTimeout(function () { send('click'); }, 0); });
  addEventListener('pagehide', function () { navigator.sendBeacon('https://www.google-analytics.com/g/collect?en=queued'); });
})();""" % GA_ID

SCAN = r"""(cjk) => {
  const re = new RegExp(cjk, 'u'), bad = [];
  const zh = (el) => { const l = el.closest('[lang]'); return !!l && l.lang.toLowerCase().startsWith('zh'); };
  // 連到外部網站的 <a href>，和檔案檢查的 is_external 同一個規則
  const outside = (el, a) => el.tagName === 'A' && a.name === 'href' && /^https?:$/.test(el.protocol) && el.hostname !== 'getnamechop.com';
  const walk = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = walk.currentNode; n; n = walk.nextNode()) {
    if (n.nodeType === 3) {
      if (/^(SCRIPT|STYLE|NOSCRIPT)$/.test(n.parentElement.tagName) || zh(n.parentElement)) continue;
      if (re.test(n.data)) bad.push('中文：' + n.data.trim().slice(0, 60));
      if (/\[\w+\]/.test(n.data)) bad.push('代號：' + n.data.trim().slice(0, 60));
    } else {
      for (const a of n.attributes) {
        if (re.test(a.value) && !zh(n) && !outside(n, a)) bad.push('中文屬性 ' + a.name + '：' + a.value.slice(0, 60));
        if (/^(title|alt|aria-label|placeholder)$/.test(a.name) && /\[\w+\]/.test(a.value)) bad.push('代號屬性 ' + a.name + '：' + a.value);
      }
    }
  }
  return bad;
}"""


def check_browser(pages):
    """分成互不相干的工作同時跑，每個工作用全新的瀏覽器環境。照工作順序回傳 (結果, 項目, 說明)，和誰先跑完無關。"""
    from playwright.sync_api import sync_playwright

    local = threading.local()  # 每條執行緒自己的瀏覽器與目前工作的結果
    real = "real-gtag" in ARGS
    shots = Path(ARGS["shots"]) if ARGS.get("shots") else None
    if shots:
        shots.mkdir(parents=True, exist_ok=True)

    def ok(cond, what, detail=""):
        local.results.append((cond, what, detail))

    def serve(route):
        path = unquote(urlparse(route.request.url).path)
        file = ROOT / path.lstrip("/")
        if file.is_dir():
            file = file / "index.html"
        elif not file.suffix:
            file = file.with_suffix(".html")
        return route.fulfill(path=str(file)) if file.is_file() else route.fulfill(status=404, body="not found")

    class Visit:
        """一個全新的瀏覽器環境，記下所有請求與錯誤。"""

        def __init__(self, origin=BASE_URL, width=1280, height=800, init=None):
            self.origin, self.requests, self.errors = origin, [], []
            self.ctx = local.browser.new_context(viewport={"width": width, "height": height}, reduced_motion="reduce")
            self.ctx.route("**/*", self.outside)
            self.ctx.route(origin + "/**", serve)
            self.ctx.on("request", lambda r: self.requests.append(r.url))
            if init:
                self.ctx.add_init_script(init)
            self.page = self.open()

        def outside(self, route):
            url = urlparse(route.request.url)
            if url.hostname == "www.googletagmanager.com" and url.path == "/gtag/js":
                return route.continue_() if real else route.fulfill(body=FAKE_GTAG, content_type="text/javascript")
            return route.fulfill(status=204)

        def open(self):
            page = self.ctx.new_page()
            page.on("pageerror", lambda e: self.errors.append(str(e)))
            page.on("console", lambda m: m.type == "error" and self.errors.append(m.text))
            return page

        def go(self, path, page=None):
            (page or self.page).goto(self.origin + path, wait_until="load")
            (page or self.page).wait_for_timeout(300)

        def google(self):
            return [u for u in self.requests if re.search(GOOGLE, urlparse(u).netloc)]

        def cookies(self):
            return sorted(c["name"] for c in self.ctx.cookies() if c["name"].startswith("_ga"))

        def wait_sent(self):
            for _ in range(100):
                if any("/collect" in u for u in self.requests):
                    break
                self.page.wait_for_timeout(100)
            self.page.wait_for_timeout(300)

        def banner(self, page=None):
            return (page or self.page).locator("#consent-banner").is_visible()

        def saved(self):
            return self.page.evaluate("(k) => { const s = localStorage.getItem(k); return s && JSON.parse(s).choice; }", KEY)

        def status(self):
            return " ".join(t for t in self.page.locator("[data-consent-status]").all_text_contents() if t)

    def each_page(url, width):
        """一頁、一種寬度：還沒選的狀態。"""
        v = Visit(width=width, height=812 if width == 375 else 800)
        where = f"{url} 寬 {width}"
        v.go(url)
        page = v.page
        ok(v.banner(), where + " 還沒選時有詢問視窗")
        ok(v.google() == [] and v.cookies() == [], where + " 同意前沒有送往 Google 的請求與 Cookie", v.google() + v.cookies())
        outside = [u for u in v.requests if not u.startswith(BASE_URL + "/")]
        ok(outside == [], where + " 沒有連到其他網站", outside)
        ok(v.errors == [], where + " 沒有 console 錯誤", v.errors)
        found = page.evaluate(SCAN, CJK_JS)
        ok(found == [], where + " 沒有代號字樣與中文", found)
        ok(page.evaluate("document.documentElement.scrollWidth <= innerWidth"), where + " 不會左右捲動")
        page.evaluate("window.scrollTo(0, document.documentElement.scrollHeight)")
        page.wait_for_timeout(100)
        gap = page.evaluate("document.getElementById('consent-banner').getBoundingClientRect().top - document.querySelector('.footer-copyright').getBoundingClientRect().bottom")
        ok(gap >= 0, where + " 捲到底時視窗沒有蓋住頁尾", gap)
        if shots:
            name = (url.strip("/").replace("/", "-") or "home") + f"-{width}"
            page.screenshot(path=str(shots / (name + "-bottom.png")))
            page.evaluate("window.scrollTo(0, 0)")
            page.screenshot(path=str(shots / (name + "-top.png")))
            page.screenshot(path=str(shots / (name + "-full.png")), full_page=True)
        v.ctx.close()

    def same_buttons():
        """兩個按鈕一樣明顯。"""
        for width in (320, 375, 1280):
            v = Visit(width=width)
            v.go("/en/")
            for box in ("#consent-banner", "#consent-settings"):
                if box == "#consent-settings":
                    v.page.click("#consent-settings-open")
                    if shots:
                        v.page.screenshot(path=str(shots / f"settings-{width}.png"))
                looks = v.page.locator(box + " [data-consent-choice]").evaluate_all(
                    "(els) => els.map((e) => { const s = getComputedStyle(e), r = e.getBoundingClientRect();"
                    " return [Math.round(r.width), Math.round(r.height), Math.round(r.top), s.color, s.backgroundColor, s.border, s.fontSize, s.fontWeight, s.opacity].join(); })")
                ok(len(looks) == 2 and looks[0] == looks[1], f"{box} 寬 {width} 兩個按鈕一樣", looks)
            v.ctx.close()

    def consent_flow():
        """不選、設定、不同意、同意、再改成不同意，前後有關所以放在一起。"""
        # 不選：Esc、換頁都不算同意
        v = Visit()
        v.go("/en/")
        v.page.keyboard.press("Escape")
        v.go("/en/about")
        ok(v.banner() and v.saved() is None and v.google() == [], "按 Esc、換頁都不算同意", v.google())
        # 設定：Esc 關閉、選擇不變、焦點回到按鈕
        v.page.focus("#consent-settings-open")
        v.page.keyboard.press("Enter")
        ok(v.page.locator("#consent-settings").is_visible() and "haven't made a choice" in v.page.locator(".consent-state").inner_text(), "鍵盤打開設定，顯示還沒選")
        ok(v.page.evaluate("document.activeElement.id") == "consent-settings-title", "打開設定時焦點在標題，沒有預先停在任何選擇")
        v.page.keyboard.press("Escape")
        ok(not v.page.locator("#consent-settings").is_visible() and v.page.evaluate("document.activeElement.id") == "consent-settings-open", "Esc 關閉設定，焦點回到 Analytics settings")
        ok(v.saved() is None and v.banner(), "Esc 關閉設定，選擇不變")
        # 不同意
        v.page.click("#consent-banner [data-consent-choice=deny]")
        ok(not v.banner() and v.saved() == "deny" and "is off" in v.status(), "選不同意：視窗關閉、存下選擇、有報讀文字", v.status())
        v.go("/en/contact")
        v.page.reload()
        ok(not v.banner() and v.google() == [] and v.cookies() == [], "不同意後換頁、重新整理都沒有送往 Google 的請求", v.google())
        # 不同意改成同意
        v.page.click("#consent-settings-open")
        ok(v.page.locator(".consent-state").inner_text() == "Current choice: Don't allow", "設定顯示目前選擇：不同意")
        v.page.click("#consent-settings [data-consent-choice=allow]")
        ok(v.page.locator(".consent-state").inner_text() == "Current choice: Allow" and "is on" in v.status(), "設定裡改成同意", v.status())
        v.wait_sent()
        ok(len([u for u in v.google() if "/gtag/js" in u]) == 1 and any("/collect" in u for u in v.google()), "同意後才載入一次統計並送出", v.google())
        ok(v.cookies() == ["_ga", "_ga_KYNZ1KG69R"], "Cookie 名稱和隱私頁寫的一樣", v.cookies())
        v.page.click("#consent-settings-close")
        ok(v.saved() == "allow", "Close 不改變選擇")
        v.requests.clear()
        v.go("/en/privacy")
        v.wait_sent()
        ok(not v.banner() and any("/collect" in u for u in v.google()), "同意後換頁照常統計")
        # 同意改成不同意：這一頁與其他分頁都停止
        other = v.open()
        v.go("/en/about", other)
        v.page.wait_for_timeout(1000)
        v.page.click("#consent-settings-open")
        v.page.click("#consent-settings [data-consent-choice=deny]")
        v.page.wait_for_timeout(500)
        ok(v.cookies() == [], "改成不同意後刪除 _ga 系列 Cookie", v.cookies())
        v.requests.clear()
        v.page.click("#consent-settings-close")
        for tab in (v.page, other):
            tab.bring_to_front()
            tab.mouse.wheel(0, 5000)
            tab.click("h1")
            tab.wait_for_timeout(6000 if real else 500)
        ok(v.google() == [] and v.cookies() == [], "改成不同意後，這一頁和其他分頁都不再送出", v.google() + v.cookies())
        ok(other.locator(".consent-state").text_content() is not None and other.evaluate(f"window['ga-disable-{GA_ID}']") is True, "其他分頁同步停用")
        v.go("/en/")
        v.go("/en/about", other)
        ok(v.google() == [] and v.cookies() == [] and not v.banner(), "改成不同意後換頁不載入，Cookie 沒有再出現", v.google() + v.cookies())
        ok(v.errors == [], "同意流程沒有 console 錯誤", v.errors)
        v.ctx.close()

    def quick_change():
        """按了同意馬上改不同意，統計程式可能還在下載。"""
        v = Visit()
        v.go("/en/")
        v.page.click("#consent-banner [data-consent-choice=allow]")
        v.page.click("#consent-settings-open")
        v.page.click("#consent-settings [data-consent-choice=deny]")
        v.requests.clear()
        v.page.wait_for_timeout(6000 if real else 500)
        v.go("/en/about")
        ok(v.google() == [] and v.cookies() == [], "同意後馬上改不同意，不再送出也沒有 Cookie", v.google() + v.cookies())
        v.ctx.close()

    def keyboard_only():
        """只用鍵盤：從頁面開頭按 Tab 就到得了，焦點看得見。"""
        for keys, want in ((["Tab", "Tab", "Enter"], "allow"), (["Tab", "Tab", "Tab", "Space"], "deny")):
            v = Visit()
            v.go("/en/")
            for key in keys[:-1]:
                v.page.keyboard.press(key)
            outline = v.page.evaluate("getComputedStyle(document.activeElement).outlineStyle")
            v.page.keyboard.press(keys[-1])
            ok(v.saved() == want and outline != "none", f"只用鍵盤選 {want}，焦點看得見", [v.saved(), outline])
            v.ctx.close()

    def saved_choice():
        """已有 _ga、存的日期與壞掉的內容。"""
        # 去過中文頁、已有 _ga：第一次看英文頁仍先問，不碰中文頁的 Cookie
        v = Visit()
        v.ctx.add_cookies([{"name": n, "value": "x", "domain": ".getnamechop.com", "path": "/"} for n in ("_ga", "_ga_KYNZ1KG69R")])
        v.go("/en/")
        ok(v.banner() and v.google() == [] and len(v.cookies()) == 2, "已有 _ga 的瀏覽器仍先問", v.google())
        # 日期：差一天滿六個月、滿六個月、未來、壞掉的內容
        for name, js, asks in [
            ("差一天滿六個月", "d.setMonth(d.getMonth() - 6); d.setDate(d.getDate() + 2);", False),
            ("滿六個月", "d.setMonth(d.getMonth() - 6); d.setDate(d.getDate() - 1);", True),
            ("日期在未來", "d.setDate(d.getDate() + 2);", True),
        ]:
            v.page.evaluate("(k) => { const d = new Date(); %s localStorage.setItem(k, JSON.stringify({ choice: 'allow', date: d.toISOString() })); }" % js, KEY)
            v.page.goto("about:blank")  # 先離開上一頁，上一頁同意時排隊的資料才不會算進來
            v.requests.clear()
            v.go("/en/about")
            if not asks:
                v.wait_sent()
            ok(v.banner() == asks and bool(v.google()) == (not asks), f"{name}，{'重新詢問而且不載入' if asks else '記得選擇'}", v.google())
        v.requests.clear()
        for value in ("null", "{", '{"choice":"yes"}', '{"choice":"allow"}', "[]"):
            v.page.evaluate("([k, s]) => localStorage.setItem(k, s)", [KEY, value])
            v.go("/en/about")
            ok(v.banner() and v.google() == [], f"存的內容壞掉（{value}）時重新詢問", v.google())
        ok(v.errors == [], "內容壞掉時沒有錯誤", v.errors)
        v.ctx.close()

    def not_saved():
        """瀏覽器存不住選擇。"""
        blocked = "Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } });"
        full = "Storage.prototype.setItem = function () { throw new DOMException('full', 'QuotaExceededError'); };"
        for name, init in (("localStorage 不能用", blocked), ("localStorage 已滿", full)):
            v = Visit(width=375, height=812, init=init)
            v.go("/en/")
            v.page.click("#consent-banner [data-consent-choice=allow]")
            note = v.page.locator("[data-consent-status].is-visible")
            ok(note.is_visible() and "couldn't save this choice" in note.inner_text() and not v.banner(), name + "：顯示提示，這一頁照選擇執行")
            if shots:
                v.page.screenshot(path=str(shots / "not-saved-375.png"))
            v.wait_sent()
            ok(v.google() != [], name + "：選同意後這一頁有統計")
            v.page.click("#consent-settings-open")
            v.page.click("#consent-settings [data-consent-choice=deny]")
            ok(v.page.locator("#consent-settings [data-consent-status]").is_visible(), name + "：設定裡也看得到提示")
            v.requests.clear()
            v.go("/en/about")
            ok(v.banner() and v.google() == [] and v.cookies() == [] and v.errors == [], name + "：下一頁重新詢問", v.google() + v.errors)
            v.ctx.close()

    def local_preview():
        """本機預覽：可以選、會記得，但不送統計。"""
        v = Visit(origin="http://localhost:9")
        v.go("/en/")
        v.page.click("#consent-banner [data-consent-choice=allow]")
        v.go("/en/about")
        ok(not v.banner() and v.google() == [] and v.errors == [], "本機選同意也不送統計", v.google() + v.errors)
        v.ctx.close()

    # 結果照這個順序列出
    jobs = [(each_page, to_clean_url(p), width) for width in (375, 1280) for p in pages]
    jobs += [(job,) for job in (same_buttons, consent_flow, quick_change, keyboard_only, saved_choice, not_saved, local_preview)]
    results = [None] * len(jobs)
    todo = deque(reversed(range(len(jobs))))  # 從後面開始跑：流程檢查比較久，先跑才不會最後只剩一個在等

    def worker(_):
        # Playwright 的物件不能跨執行緒，所以每條執行緒開一個瀏覽器，跑完手上所有工作才關
        with sync_playwright() as p:
            # 其他網域的解析全部關掉：就算漏攔，也連不到正式網站或統計主機
            rules = "MAP * ~NOTFOUND" + (" , EXCLUDE www.googletagmanager.com" if real else "")
            local.browser = p.chromium.launch(args=["--host-resolver-rules=" + rules])
            while True:
                try:
                    i = todo.popleft()
                except IndexError:
                    break
                local.results = results[i] = []
                try:
                    jobs[i][0](*jobs[i][1:])
                except BaseException:
                    todo.clear()  # 腳本本身出錯，其他執行緒不用再接新的工作
                    raise
            local.browser.close()

    with ThreadPoolExecutor(WORKERS) as pool:
        list(pool.map(worker, range(WORKERS)))
    return [item for items in results for item in items]


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    config = json.loads(read("data/site-languages.json"))
    pages = sorted(p for p in find_html_files(ROOT) if p.startswith("en/"))
    ok({to_clean_url(p) for p in pages} >= set(PAIRS), "固定頁都在", pages)
    check_texts(config["languages"])
    check_pages(pages)
    check_launch(config)
    print(f"檔案檢查：{len(pages)} 個英文頁")
    if "static" in ARGS:
        print("瀏覽器檢查：沒有執行（--static）")
    else:
        for item in check_browser(pages):
            ok(*item)
        print("瀏覽器檢查：已執行，統計用" + ("真的" if "real-gtag" in ARGS else "假的") + " gtag.js")
    for title, items in (("不符", errors), ("未填", blanks), ("等待中", waiting)):
        if items:
            print(f"\n【{title}】{len(items)} 項")
            for item in items:
                print("  " + item)
    print(f"\n檢查 {count} 項，不符 {len(errors)}、未填 {len(blanks)}、等待中 {len(waiting)}" + ("" if errors or blanks or waiting else "，可以上線"))
    return 1 if errors or blanks else 2 if waiting else 0


if __name__ == "__main__":
    sys.exit(main())
