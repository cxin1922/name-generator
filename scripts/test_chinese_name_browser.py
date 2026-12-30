#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
英文名轉中文名工具頁的瀏覽器測試。
用法（從專案根目錄執行，不用開伺服器，需要 Playwright）：
    python -X utf8 scripts/test_chinese_name_browser.py [--shots=資料夾]
內容由專案檔案供應，不連外。檢查：按下按鈕才載入、載入失敗重試、表單連動、產生與再產生、錯誤訊息、畫面切換與返回鍵、
收藏存不進去時的訊息、隱私逐欄位（暫存、長期儲存、網址、請求、主控台、分享、收藏抽屜再分享）、單張與全部的分享連結、Copy all 3、語音、鍵盤、人名不用紅色、說明區、寬度。
結束碼 1 表示有不符。
"""
import base64
import json
import re
import sys
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SHOTS = next((Path(a.split("=", 1)[1]) for a in sys.argv[1:] if a.startswith("--shots=")), None)
ORIGIN = "http://cn-tool.test"
PATH = "/en/chinese-name-generator/"
# 虛構的姓名。每種寫法都不可以出現在記憶體以外的地方
FIRST, LAST = "Siobhan", "Featherstonehaugh"
SECRET = re.compile(r"siobhan|featherstone|echoes|used here for|often spelled|you chose|guessed|not based on|\"(first|last|syl|guessed)\"", re.I)
VOICE = """(() => { const v = %s; window.__said = [];
  const s = { getVoices: () => v, addEventListener() {}, cancel() {}, speak(u) { window.__said.push([u.text, u.lang]); } };
  Object.defineProperty(window, 'speechSynthesis', { value: s, configurable: true });
  window.SpeechSynthesisUtterance = function (t) { this.text = t; }; })();"""
CLIP = "Object.defineProperty(navigator, 'clipboard', { value: { writeText: (t) => { (window.__clip = window.__clip || []).push(t); return Promise.resolve(); } } });"
count, bad = 0, []


def ok(cond, what, detail=""):
    global count
    count += 1
    if not cond:
        bad.append(f"{what}　→ {detail}")


def serve(route):
    file = ROOT / unquote(urlparse(route.request.url).path).lstrip("/")
    if file.is_dir():
        file = file / "index.html"
    return route.fulfill(path=str(file)) if file.is_file() else route.fulfill(status=404, body="")


class Visit:
    def __init__(self, browser, width=1280, height=900, init="", **kw):
        self.requests, self.errors, self.logs = [], [], []
        self.ctx = browser.new_context(viewport={"width": width, "height": height}, reduced_motion="reduce", **kw)
        self.ctx.route("**/*", lambda r: r.fulfill(status=204))
        self.ctx.route(ORIGIN + "/**", serve)
        self.ctx.on("request", lambda r: self.requests.append(r.url + " " + (r.post_data or "")))
        self.ctx.add_init_script(CLIP + init)
        self.page = self.ctx.new_page()
        self.page.on("pageerror", lambda e: self.errors.append(str(e)))
        self.page.on("console", lambda m: (self.logs.append(m.text), m.type == "error" and self.errors.append(m.text)))

    def go(self, query=""):
        self.page.goto(ORIGIN + PATH + query, wait_until="load")

    def make(self, first=FIRST, last=LAST):
        if self.page.is_visible("#btn-edit-form"):
            self.page.click("#btn-edit-form")
            self.page.wait_for_selector(".form-card:not([hidden])")
        self.page.fill("#first-name", first)
        self.page.fill("#last-name", last)
        self.page.click("#btn-generate")
        self.page.wait_for_selector("#result-section:not([hidden])")

    def names(self):
        return self.page.locator("#candidate-grid .candidate-name").all_inner_texts()

    def stored(self):
        return self.page.evaluate("JSON.stringify([Object.entries(sessionStorage), Object.entries(localStorage), history.state, location.href])")

    def clip(self):
        return self.page.evaluate("(window.__clip || []).slice(-1)[0]")


def shared(url, key="shared"):
    query = parse_qs(urlparse(url).query)
    assert list(query) == [key], url
    return json.loads(base64.b64decode(query[key][0]).decode("utf8"))


def link(obj, key="shared"):
    from urllib.parse import quote
    return "?" + key + "=" + quote(base64.b64encode(json.dumps(obj, ensure_ascii=False).encode("utf8")).decode(), safe="")


with sync_playwright() as p:
    browser = p.chromium.launch()

    # 載入：按下按鈕才載入，整份載入；失敗可以重試
    v = Visit(browser)
    v.go()
    page = v.page
    data = lambda: [u for u in v.requests if "/data/" in u]
    ok(data() == [], "開頁不載入資料", data())
    page.click("#btn-generate")
    ok(page.inner_text("#first-name-error") == "Enter your first name." and data() == [], "沒填名的訊息，不載入資料")
    ok(page.evaluate("document.activeElement.id") == "first-name" and page.get_attribute("#first-name", "aria-invalid") == "true", "焦點移到有錯的欄位")
    ok("first-name-error" in page.get_attribute("#first-name", "aria-describedby"), "錯誤訊息和欄位關聯")
    held = []
    v.ctx.route("**/data/famous-names.json", lambda r: held.append(r))
    page.fill("#first-name", FIRST)
    ok(page.is_hidden("#first-name-error"), "開始輸入就收起錯誤")
    page.keyboard.press("Enter")
    page.wait_for_timeout(300)
    ok(page.inner_text("#btn-generate") == "Loading…" and page.is_disabled("#btn-generate"), "載入中按鈕停用")
    held.pop().abort()
    page.wait_for_selector("#data-error:not([hidden])")
    ok(page.inner_text("#data-error") == "The name data didn't load. Check your connection and try again.", "載入失敗的訊息")
    ok(page.is_enabled("#btn-generate") and page.inner_text("#btn-generate") == "Get my Chinese name" and page.is_hidden("#result-section"), "失敗後可以再按")
    v.ctx.unroute("**/data/famous-names.json")
    v.errors.clear()
    page.click("#btn-generate")
    page.wait_for_selector("#result-section:not([hidden])")
    ok(len(v.names()) == 3 and page.is_hidden("#data-error"), "重試成功")
    ok(page.evaluate("document.activeElement.id") == "result-title", "焦點移到結果標題")
    ok("This is a given name only." in page.inner_text("#result-notice"), "沒填姓的說明")
    ok(all(len(n) == 2 for n in v.names()), "沒填姓是兩個字", v.names())
    ok(page.locator(".cng-pick").count() == 1, "只有第一個標 Our pick")
    ok(v.errors == [], "沒有主控台錯誤", v.errors)
    v.ctx.close()

    # 表單連動
    v = Visit(browser)
    v.go()
    page = v.page
    mean = lambda t: page.locator("#meaning-row .option-btn", has_text=t)
    mean("Flowers").click()
    ok(mean("Flowers").get_attribute("aria-pressed") == "true", "可以選 Flowers")
    page.click("#gender-row [data-value=M]")
    ok(mean("Flowers").get_attribute("aria-pressed") == "false" and mean("Flowers").is_disabled(), "Male 時取消並停用 Flowers")
    page.click("#gender-row [data-value=F]")
    ok(mean("Flowers").is_enabled(), "改回 Female 可以再選")
    mean("Jade").click()
    mean("Happy").click()
    ok(page.locator("#meaning-row .option-btn:disabled").count() == 13 and page.inner_text("#meaning-limit") == "You can choose up to 2.", "選滿兩個，其餘停用並說明")
    mean("Jade").click()
    ok(page.locator("#meaning-row .option-btn:disabled").count() == 0 and page.is_hidden("#meaning-limit"), "取消一個就恢復")
    ok(page.is_visible("#common-surname-field"), "沒填姓時有常見姓選項")
    page.check("#common-surname")
    page.fill("#last-name", "Smith")
    ok(page.is_hidden("#common-surname-field"), "填了姓就收起")
    page.fill("#last-name", "")
    ok(page.is_visible("#common-surname-field") and page.is_checked("#common-surname"), "清掉姓又出現")
    v.make("Emma", "")
    ok(len({n[0] for n in v.names()}) == 3 and page.locator(".cng-surname-note").all_inner_texts() == ["A common Chinese family name, not based on your name."] * 3, "常見姓三個都不同並說明", v.names())
    before = v.names()
    page.click("#btn-more")
    ok(not {n[-2:] for n in before} & {n[-2:] for n in v.names()}, "再產生不重複", [before, v.names()])
    page.click("#btn-edit-form")
    page.fill("#first-name", "李小明")
    page.click("#btn-generate")
    ok(page.inner_text("#first-name-error") == "Please use the English spelling of your name.", "非拉丁字母的訊息")
    page.reload()
    ok(page.input_value("#first-name") == "" and page.is_hidden("#result-section"), "重新整理清掉姓名與結果")
    ok(page.is_checked("#common-surname") and mean("Happy").get_attribute("aria-pressed") == "true" and page.locator("#gender-row .active").inner_text() == "Female", "重新整理保留三項選擇")
    page.click("#btn-reset-form")
    ok(not page.is_checked("#common-surname") and page.locator("#meaning-row .active").count() == 0 and page.locator("#gender-row .active").inner_text() == "Any", "全部清除")
    ok(page.evaluate("Object.keys(sessionStorage).length") == 0, "清除後沒有暫存")
    ok(v.errors == [], "沒有主控台錯誤", v.errors)
    v.ctx.close()

    # 固定例子與說明文字。測試的電腦可能真的有中文語音，這裡換成沒有
    v = Visit(browser, init=VOICE % "[]")
    v.go()
    page = v.page
    page.click("#gender-row [data-value=M]")
    page.locator("#meaning-row .option-btn", has_text="Wise & smart").click()
    v.make("Michael", "Smith")
    card = page.locator("#candidate-grid article").first.inner_text()
    ok(v.names()[0].replace("\n", "") == "宋智凱", "首頁範例相同", v.names())
    ok(page.inner_text("#result-title") == "Your Chinese names", "結果區標題")
    for t in ["Our pick", "Traditional", "Family name", "Given name", "Simplified", "宋智凯", "Sòng Zhìkǎi", "soong jer-kigh", "Pinyin", "Sounds roughly like", "What each character means", "wisdom",
              "Why it was chosen", "宋 echoes the S in Smith", "You chose Wise & smart: 智 means wisdom", "Usually a man's name", "Copy traditional", "Copy simplified", "Save", "Share"]:
        ok(t in card, "卡片有 " + t, card)
    ok(page.locator("#candidate-grid [data-listen]:not([hidden])").count() == 0, "沒有本機中文語音就沒有 Listen")
    unmarked = page.evaluate("""() => { const w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT), out = [];
      while (w.nextNode()) { const l = w.currentNode.parentElement.closest('[lang]').lang; if (/[\\u4e00-\\u9fff]/.test(w.currentNode.data) && !/^zh-Han[ts]$/.test(l)) out.push(w.currentNode.data); } return out; }""")
    ok(unmarked == [], "中文字都標了 lang", unmarked)
    page.get_by_role("button", name="Copy simplified").first.click()
    ok(v.clip() == "宋智凯", "複製簡體", v.clip())
    ok(page.inner_text("#ng-toast") == "Copied" and page.get_attribute("#ng-toast", "role") == "status", "複製後的訊息")
    v.ctx.close()

    # 畫面切換：表單與結果一次只顯示一種，返回鍵、Edit choices、重新整理、Clear all
    v = Visit(browser, width=375, height=700)
    v.go()
    page = v.page
    view = lambda: page.evaluate("['.form-card', '.step-bar', '#result-section', '#shared-section'].map((s) => document.querySelector(s).hidden ? 0 : 1).join('')")
    def top():  # 捲動有動畫，等它停
        page.wait_for_timeout(900)
        return page.evaluate("scrollY")
    q = lambda: urlparse(page.url).query
    kept = lambda: [page.input_value("#first-name"), page.input_value("#last-name"), page.locator("#gender-row .active").inner_text(), page.locator("#meaning-row .active").all_inner_texts()]
    ok(view() == "1100" and q() == "", "開頁只有表單", [view(), q()])
    page.click("#gender-row [data-value=M]")
    page.locator("#meaning-row .option-btn", has_text="Luck & hope").click()
    v.make("Kevin", "Smith")
    want = ["Kevin", "Smith", "Male", ["Luck & hope"]]
    ok(view() == "0010" and q() == "step=result" and top() == 0, "產生後表單收起，捲到最上面", [view(), q(), top()])
    ok(page.locator(".result-toolbar button").all_inner_texts() == ["Clear all"] and page.locator("#result-section .result-actions-bottom button").all_inner_texts() == ["Show 3 more", "Edit choices", "Share all 3", "Copy all 3"], "結果畫面的按鈕")
    first, length = v.names(), page.evaluate("history.length")
    page.click("#btn-more")
    second = v.names()
    ok(first != second and view() == "0010" and page.evaluate("history.length") == length and top() == 0 and page.evaluate("document.activeElement.id") == "result-title", "換下一批不推新紀錄，回到標題")
    page.click("#btn-edit-form")
    page.wait_for_selector(".form-card:not([hidden])")
    ok(view() == "1100" and kept() == want and q() == "" and top() >= 0 and page.evaluate("(() => { const r = document.querySelector('#btn-generate').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()"), "Edit choices 回到表單離開時的位置，內容保留", [view(), kept(), q()])
    page.go_forward()
    ok(view() == "0010" and v.names() == second, "下一頁回到同一批結果", view())
    page.go_back()
    ok(view() == "1100" and kept() == want, "返回鍵回到表單，內容保留", [view(), kept()])
    page.click("#btn-generate")
    page.wait_for_selector("#result-section:not([hidden])")
    page.click("#btn-reset-form-result")
    page.wait_for_selector(".form-card:not([hidden])")
    ok(view() == "1100" and kept() == ["", "", "Any", []] and page.locator("#candidate-grid *").count() == 0 and page.evaluate("Object.keys(sessionStorage).length") == 0, "結果畫面的 Clear all", kept())
    page.go_forward()
    ok(view() == "1100" and q() == "", "清空後按下一頁不會出現空的結果", [view(), q()])
    v.make("Kevin", "Smith")
    page.click("#btn-edit-form")
    page.wait_for_selector(".form-card:not([hidden])")
    ok(view() == "1100", "清空後按過下一頁，Edit choices 仍回到表單", view())
    page.click("#gender-row [data-value=F]")
    v.make("Siobhan", "Smith")
    page.reload()
    page.wait_for_timeout(300)
    ok(view() == "1100" and kept() == ["", "", "Female", []] and page.locator("#candidate-grid *").count() == 0 and q() == "", "在結果畫面重新整理：回到表單，姓名與結果清掉，選項保留", [view(), kept(), q()])
    v.go("?step=result")
    ok(view() == "1100" and q() == "", "直接開 ?step=result 顯示表單", view())
    ok(v.errors == [], "切換沒有主控台錯誤", v.errors)
    v.ctx.close()

    # 人名在任何狀態都不用紅色
    v = Visit(browser)
    v.go()
    page = v.page
    v.make("Kevin", "Smith")
    reds = """() => [...document.querySelectorAll('.candidate-name, .candidate-name *, .cng-simplified, .cng-chars [lang=zh-Hant], .cng-why [lang=zh-Hant]')].filter((e) => { const [r, g, b] = getComputedStyle(e).color.match(/[0-9.]+/g).map(Number); return r > g + 40 && r > b + 40; }).map((e) => e.className + e.textContent)"""
    ok(page.evaluate(reds) == [], "結果的人名不是紅色", page.evaluate(reds))
    page.hover("#candidate-grid .cng-surname")
    page.locator("#candidate-grid [data-fav-id]").first.click()
    ok(page.evaluate(reds) == [], "滑過與收藏後不是紅色", page.evaluate(reds))
    page.click("#fav-open")
    page.hover("#favorites-grid .candidate-name")
    ok(page.evaluate(reds) == [], "抽屜裡的人名不是紅色", page.evaluate(reds))
    v.ctx.close()

    # 說明區：寫死的例子要和工具實際結果相同
    v = Visit(browser)
    v.go()
    page = v.page
    page.click("#gender-row [data-value=M]")
    mean = page.locator("#meaning-row .option-btn", has_text="Luck & hope")
    mean.click()
    v.make("Kevin", "Smith")
    flat = lambda t: re.sub(r"\s+", "", t)
    cards = page.locator(".cng-guide .candidate-card")
    shown = [flat(x) for x in cards.locator(".candidate-name").all_inner_texts()]
    real = [flat(x) for x in v.names()]
    ok(shown == real and len(shown) == 3, "說明區三個名字就是第一批結果", [shown, real])
    results = [flat(x) for x in page.locator("#candidate-grid .candidate-card").all_inner_texts()]
    for i, name in enumerate(shown):
        facts = [flat(x) for x in cards.nth(i).locator("dd").all_inner_texts()]
        ok(len(facts) == 4, f"說明區 {name} 欄位齊全", facts)
        for fact in facts:
            # 字義在結果卡上是「字、拼音、意思」，所以只比對冒號後面的意思，並確認前面的字屬於這個名字
            char, _, text = fact.rpartition(":")
            ok(text in results[i] and char in name, f"說明區 {name} 和結果卡相同", [fact, results[i]])
    ok("whichechoestheSinSmith" in flat(page.inner_text(".cng-guide")) and all("宋echoestheSinSmith" in x for x in results), "說明區姓的說明和三張結果卡相同", results)
    links = page.locator(".cng-guide .home-source a").evaluate_all("(es) => es.map((e) => [e.textContent, e.getAttribute('aria-label')])")
    ok([x[0] for x in links] == ["see entry"] * 2 and [x[1] for x in links] == [f"See entry for {n}, in Chinese" for n in ("Nicole Kidman", "Emma Nevada")], "說明區出處連結不放人名，報讀文字分得出是哪一筆", links)
    guide_hrefs = page.locator(".cng-guide a").evaluate_all("(es) => es.filter((e) => !e.closest('.home-source')).map((e) => e.getAttribute('href'))")
    ok(guide_hrefs == ["/en/articles/how-to-write-your-name-in-chinese", "/en/articles/easy-to-pronounce-chinese-names", "/en/articles/taiwanese-names"], "說明區非出處連結依序指向三篇文章", guide_hrefs)
    forms = [[flat(x) for x in row.locator("td").all_inner_texts()] for row in page.locator(".cng-guide-forms tbody tr").all()[1:]]
    ok(forms[0][0] == real[0] and flat(page.locator("#candidate-grid .cng-simplified").first.inner_text()) == forms[0][1] != forms[0][0], "說明區繁簡不同的例子", forms)
    page.click("#btn-more")
    page.wait_for_timeout(300)
    same = [c for c in page.locator("#candidate-grid .candidate-card").all() if flat(c.locator(".candidate-name").inner_text()) == forms[1][0]]
    ok(len(same) == 1 and same[0].locator(".cng-simplified").count() == 0 and forms[1][0] == forms[1][1], "說明區繁簡相同的例子在下一批，卡片只有一種寫法", [forms, v.names()])
    ok(page.evaluate("""() => [...document.querySelectorAll('.cng-guide [lang^="zh-Han"]')].filter((e) => { const [r, g, b] = getComputedStyle(e).color.match(/[0-9.]+/g).map(Number); return r > g + 40 && r > b + 40; }).map((e) => e.textContent)""") == [], "說明區的中文不是紅色")
    ok(page.evaluate("""() => [...document.querySelectorAll('.cng-guide .cng-surname')].every((e) => getComputedStyle(e).color === 'rgb(47, 93, 80)')"""), "說明區的姓是綠色")
    ok(v.errors == [], "說明區沒有主控台錯誤", v.errors)
    v.ctx.close()
    v = Visit(browser, java_script_enabled=False)
    v.go()
    ok(v.page.is_visible(".cng-guide h2"), "沒有 JavaScript 也看得到說明區")
    v.ctx.close()

    # Copy all 3：貼給別人看的純文字，內容要和卡片一致，不含輸入的英文名字、大略唸法與來源說明
    def expected(page):
        """從畫面上的卡片組出應該複製到的名字段落"""
        return page.evaluate("""() => [...document.querySelectorAll('#candidate-grid article')].map((a) => {
          const t = (e) => e.textContent.trim(), simp = a.querySelector('.cng-simplified');
          const row = [...a.querySelectorAll('.cng-row')].find((r) => t(r.querySelector('dt')) === 'Pinyin');
          return [t(a.querySelector('.candidate-name')) + (simp ? ' (Simplified: ' + t(simp) + ')' : ''),
            'Pinyin: ' + [...row.querySelectorAll('dd')].map(t).join(' / '),
            ...[...a.querySelectorAll('.cng-chars li')].map((li) => t(li.firstElementChild) + ': ' + t(li.querySelector('.cng-char-text').lastElementChild))].join('\\n');
        })""")

    def copied(v, what, secret):
        """按 Copy all，核對整段文字，回傳名字段落與網址"""
        v.page.click("#btn-copy-all")
        text, want = v.clip(), expected(v.page)
        said = v.page.inner_text("#ng-toast")
        v.page.click("#btn-share-all")
        ok(text == "\n\n".join([*want, v.clip()]), f"{what}：內容和卡片一致，最後是分享全部的網址", [text, want])
        ok(said == f"Copied {len(want)} names with pinyin and meanings", f"{what}：成功訊息", said)
        *blocks, url = text.split("\n\n")
        ok(shared(url, "sharedAll") == [{"name": n.replace("\n", "")} for n in v.names()], f"{what}：網址只有中文名", url)
        leak = re.compile(secret + "|Sounds roughly|Why it was chosen|echoes|You chose", re.I)
        ok(not leak.search("\n".join(blocks)) and not leak.search(json.dumps(shared(url, "sharedAll"))) and not leak.search(unquote(url)), f"{what}：沒有英文名字、大略唸法與來源說明", text)
        return blocks, url

    v = Visit(browser)
    v.go()
    page = v.page
    page.click("#gender-row [data-value=M]")
    page.locator("#meaning-row .option-btn", has_text="Luck & hope").click()
    v.make("Kevin", "Smith")
    blocks, url = copied(v, "有姓", "kevin|smith")
    ok(blocks[0] == "宋嘉瑋 (Simplified: 宋嘉玮)\nPinyin: Sòng Jiāwěi\n宋: a Chinese family name; also the name of the Song dynasty\n嘉: fine, beautiful; auspicious\n瑋: a kind of jade; rare", "有姓、繁簡不同的寫法", blocks[0])
    old = v.names()
    page.click("#btn-more")
    blocks, url = copied(v, "Show 3 more 之後", "kevin|smith")
    ok(not {b[:3] for b in blocks} & {n.replace("\n", "") for n in old} and "宋希文\nPinyin: " in "\n\n".join(blocks), "複製的是最新一批，繁簡相同不寫括號", blocks)
    batch = [n.replace("\n", "") for n in v.names()]
    for _ in range(40):  # 換到有兩岸讀音不同的一批
        if any(" / " in b for b in expected(page)):
            break
        page.click("#btn-more")
    blocks, _ = copied(v, "兩岸讀音不同", "kevin|smith")
    ok(any(re.search(r"^Pinyin: Mainland China \S+ \S+ / Taiwan \S+ \S+$", b, re.M) for b in blocks), "兩岸讀音不同時兩種都寫", blocks)
    ok(v.errors == [], "Copy all 沒有主控台錯誤", v.errors)
    v.ctx.close()
    v = Visit(browser)
    v.go(url[url.index("?"):])
    v.page.wait_for_selector("#shared-section:not([hidden])")
    ok([n.replace("\n", "") for n in v.page.locator("#shared-grid .candidate-name").all_inner_texts()] == batch, "複製的網址打得開同樣三個名字", batch)
    ok(v.page.is_hidden("#btn-copy-all") and "Copy all" not in v.page.inner_text("#shared-section"), "分享畫面沒有 Copy all")
    v.ctx.close()
    v = Visit(browser)
    v.go()
    v.make(FIRST, "")
    blocks, _ = copied(v, "沒姓", FIRST)
    ok(all(re.match(r"[一-鿿]{2}( \(Simplified: [一-鿿]{2}\))?\n", b) and len(b.split("\n")) == 4 for b in blocks), "沒姓只列名字的兩個字", blocks)
    v.ctx.close()
    # 複製失敗：剪貼簿被拒絕，備用做法也丟例外
    v = Visit(browser, init="navigator.clipboard.writeText = () => Promise.reject(new Error('denied')); document.execCommand = () => { throw new Error('denied'); };")
    v.go()
    v.make()
    v.page.click("#btn-copy-all")
    v.page.wait_for_timeout(100)
    ok(v.page.inner_text("#ng-toast") == "Couldn't copy. Please select the text and copy it yourself.", "Copy all 失敗的訊息", v.page.inner_text("#ng-toast"))
    v.ctx.close()

    # 收藏：瀏覽器不讓網站儲存或額度已滿時不可以顯示成功，正常時的文字不變
    BLOCKED = "for (const k of ['localStorage', 'sessionStorage']) Object.defineProperty(window, k, { get() { throw new DOMException('denied', 'SecurityError'); } });"
    # 只有收藏那把鍵寫不進去；window.__full 設成 false 就恢復正常
    FULL = """window.__full = true; const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) {
      if (window.__full && k.startsWith('ng_favorites_')) throw new DOMException('full', 'QuotaExceededError'); return set.call(this, k, v); };"""
    SAVE_FAIL = "Couldn't save this name. Your browser didn't allow this site to store it."
    REMOVE_FAIL = "Couldn't remove this name from your saved names. Your browser didn't allow the change."
    for what, init in (("禁止儲存", BLOCKED), ("額度已滿", FULL)):
        v = Visit(browser, init=init)
        v.go()
        page = v.page
        v.make()
        fav = page.locator("#candidate-grid [data-fav-id]").first
        # 訊息分兩行顯示，比對時把換行當空白
        press = lambda: (fav.click(), page.inner_text("#ng-toast").replace("\n", " "))[1]
        look = lambda: [fav.inner_text(), "favorited" in fav.get_attribute("class").split(), page.inner_text("#fav-open-count")]
        for n in (1, 2):
            said = press()
            ok(said == SAVE_FAIL, f"{what}：第 {n} 次按 Save 的訊息", said)
            ok(look() == ["Save", False, "0"], f"{what}：第 {n} 次按 Save 後按鈕與總數不變", look())
        page.click("#fav-open")
        ok(page.locator("#favorites-grid .candidate-card").count() == 0, f"{what}：抽屜沒有收藏")
        page.keyboard.press("Escape")
        if init == FULL:
            page.evaluate("window.__full = false")
            said = press()
            ok(said == "Name saved" and look() == ["Saved", True, "1"], "恢復後收藏成功", [said, look()])
            page.evaluate("window.__full = true")
            said = press()
            ok(said == REMOVE_FAIL, "寫不進去時取消收藏的訊息", said)
            ok(look() == ["Saved", True, "1"], "寫不進去時取消收藏，按鈕與總數不變", look())
        ok(v.errors == [], f"{what}：頁面沒有錯誤", v.errors)
        v.ctx.close()
    v = Visit(browser)
    v.go()
    page = v.page
    v.make()
    fav = page.locator("#candidate-grid [data-fav-id]").first
    said = press()
    ok(said == "Name saved" and look() == ["Saved", True, "1"], "正常收藏的訊息與按鈕", [said, look()])
    said = press()
    ok(said == "Name removed from saved names" and look() == ["Save", False, "0"], "正常取消收藏的訊息與按鈕", [said, look()])
    ok(v.errors == [], "正常收藏沒有主控台錯誤", v.errors)
    v.ctx.close()

    # 隱私逐欄位
    v = Visit(browser)
    v.go()
    page = v.page
    page.locator("#meaning-row .option-btn", has_text="Water & ocean").click()
    v.make()
    page.click("#btn-more")
    page.locator("#candidate-grid [data-fav-id]").first.click()
    page.get_by_role("button", name="Share", exact=True).first.click()
    name = v.names()[0].replace("\n", "")
    ok(shared(v.clip()) == {"name": name}, "分享連結只有中文名", v.clip())
    page.click("#btn-share-all")
    share_all, batch = v.clip(), [n.replace("\n", "") for n in v.names()]
    ok(shared(share_all, "sharedAll") == [{"name": n} for n in batch], "分享全部只有中文名", share_all)
    ok(page.inner_text("#ng-toast") == "Link copied. Anyone you send it to can see “" + ", ".join(batch) + "”.", "分享全部的訊息", page.inner_text("#ng-toast"))
    page.click("#fav-open")
    ok(page.locator("#favorites-grid .candidate-card").count() == 1, "抽屜有收藏")
    page.locator("#favorites-grid button", has_text="Share").click()
    ok(shared(v.clip()) == {"name": name} and PATH in v.clip(), "抽屜再分享只有中文名", v.clip())
    page.keyboard.press("Escape")
    fav = json.loads(page.evaluate("localStorage.getItem('ng_favorites_chinese')"))[0]
    ok(sorted(fav) == sorted(["savedAt", "id", "tool", "fullName", "name", "pinyin", "meaningSummary", "matchedTags"]), "收藏的欄位", sorted(fav))
    ok("Water & ocean" not in json.dumps(fav), "收藏沒有選的意思", fav)
    page.evaluate("dispatchEvent(new Event('pagehide'))")
    text = v.stored()
    ok(not SECRET.search(text), "暫存、長期儲存、紀錄與網址沒有敏感內容", text[:400])
    session = page.evaluate("Object.values(sessionStorage).map(JSON.parse)")
    ok(session == [{"gender": "A", "means": ["Water & ocean"], "common": False}], "暫存只有三項選擇", session)
    urls = " ".join(unquote(u) for u in v.requests)
    ok(not SECRET.search(urls) and not re.search("[一-鿿]", urls), "請求裡沒有姓名與中文名", urls[-400:])
    ok(not SECRET.search(" ".join(v.logs)) and v.errors == [], "主控台沒有敏感內容", v.logs)
    ok(page.get_attribute("#first-name", "name") is None and page.get_attribute("#last-name", "name") is None and page.get_attribute("#first-name", "autocomplete") == "off", "姓名欄沒有 name")
    share = v.clip()
    page.goto(ORIGIN + "/en/about.html")
    page.go_back()
    ok(page.input_value("#first-name") in ("", FIRST) and not SECRET.search(v.stored()), "按上一頁回來，儲存內容仍沒有姓名")
    v.ctx.close()
    v = Visit(browser, java_script_enabled=False)
    v.go()
    ok("This tool needs JavaScript. Please turn it on and reload the page." in v.page.inner_text("main"), "沒有 JavaScript 的說明")
    v.page.fill("#first-name", FIRST)
    v.page.fill("#last-name", LAST)
    v.page.click("#btn-generate")
    v.page.wait_for_timeout(300)
    ok(not SECRET.search(v.page.url + " ".join(v.requests)), "沒有 JavaScript 時送出，網址沒有姓名", v.page.url)
    v.ctx.close()

    # 顯示本名只用純文字
    v = Visit(browser)
    v.go()
    v.make("<img src=x onerror=alert(1)>", "")
    ok(v.page.locator("main img").count() == 0, "輸入 HTML 不會被執行")
    v.ctx.close()

    # 瀏覽器擋掉儲存空間時仍可取得名字
    v = Visit(browser, init="for (const k of ['localStorage', 'sessionStorage']) Object.defineProperty(window, k, { get() { throw new DOMException('blocked', 'SecurityError'); } });")
    v.go()
    v.make("Emma", "")
    ok(len(v.names()) == 3 and v.errors == [], "儲存空間被擋時仍能產生", v.errors)
    v.ctx.close()

    # 分享連結
    v = Visit(browser)
    v.go("?" + urlparse(share).query)
    page = v.page
    page.wait_for_selector("#shared-section:not([hidden])")
    text = page.inner_text("#shared-grid")
    ok(page.locator("#shared-grid .candidate-name").inner_text().replace("\n", "") == name and "Why it was chosen" not in text and "Family name" in text and "Our pick" not in text, "打開分享的名字", text)
    ok(page.inner_text("#shared-section h2") == "A Chinese name shared with you" and page.is_hidden(".form-card") and page.is_hidden(".step-bar"), "分享區標題，表單收起")
    page.click("text=Get your own Chinese name")
    ok(page.is_hidden("#shared-section") and page.is_visible(".form-card"), "按下自己取名就收起分享，出現表單")
    v.make("Emma", "")
    ok(page.is_hidden("#shared-section") and page.is_hidden(".form-card"), "產生自己的名字")
    page.click("#btn-share-all")
    ok(len(shared(v.clip(), "sharedAll")) == 3, "從分享頁產生後再分享，網址不夾舊的分享", v.clip())
    page.go_back()
    ok(page.is_visible(".form-card") and page.input_value("#first-name") == "Emma", "返回鍵到表單")
    page.go_back()
    ok(page.is_visible("#shared-section") and page.is_hidden(".form-card"), "再按返回鍵到分享畫面")
    page.reload()
    page.wait_for_selector("#shared-section:not([hidden])")
    ok(page.locator("#shared-grid article").count() == 1, "分享畫面重新整理仍在")
    v.ctx.close()
    v = Visit(browser)
    v.go("?" + urlparse(share_all).query)
    page = v.page
    page.wait_for_selector("#shared-section:not([hidden])")
    text = page.inner_text("#shared-grid")
    ok([n.replace("\n", "") for n in page.locator("#shared-grid .candidate-name").all_inner_texts()] == batch, "打開分享全部", text)
    ok(page.inner_text("#shared-section h2") == "Chinese names shared with you" and not re.search("Why it was chosen|Our pick", text) and not SECRET.search(text), "分享全部的標題，沒有來源說明", text)
    ok(page.is_hidden(".form-card") and v.errors == [], "分享全部時表單收起", v.errors)
    v.ctx.close()
    # 每個名字各自重新檢查，沒通過的不顯示；最多三個，重複的只留一個
    for items, want in [(["許柏妤", "習近平", "王八蛋"], ["許柏妤"]), (["宋智凱", "屎尿", "許柏妤"], ["宋智凱", "許柏妤"]), (["宋智凱", "宋智凱"], ["宋智凱"]),
                        (["宋智凱", "孫明彥", "孫思銘", "許柏妤"], ["宋智凱", "孫明彥", "孫思銘"]), (["習近平", "王八蛋", "<img src=x onerror=alert(1)>"], []), ([None, 5, ["宋智凱"]], [])]:
        v = Visit(browser)
        v.go(link([{"name": n, "meaningSummary": "<b>bad</b>", "first": FIRST} for n in items], "sharedAll"))
        v.page.wait_for_timeout(700)
        got = v.page.locator("#shared-grid .candidate-name").all_text_contents()
        ok(got == want and v.page.is_visible("#shared-section") == bool(want) and v.page.is_visible(".form-card") == (not want), f"分享全部逐個檢查 {items}", got)
        ok("bad" not in v.page.inner_text("main") and FIRST not in v.page.inner_text("main") and v.errors == [], "自編的說明不顯示", v.errors)
        if want:
            ok(v.page.inner_text("#shared-section h2") == ("Chinese names shared with you" if len(want) > 1 else "A Chinese name shared with you"), "標題依通過的個數")
        v.ctx.close()
    for raw in ["?sharedAll=%%%", "?sharedAll=abc", link([], "sharedAll"), link([None, 5, "宋智凱"], "sharedAll"), link({"name": "宋智凱"}, "sharedAll")]:
        v = Visit(browser)
        v.go(raw)
        v.page.wait_for_timeout(300)
        ok(v.page.is_hidden("#shared-section") and v.page.is_visible(".form-card") and v.errors == [], "壞掉的分享全部網址 " + raw, v.errors)
        v.ctx.close()
    # 分享連結載入資料失敗：回到表單
    v = Visit(browser)
    v.ctx.route("**/data/famous-names.json", lambda r: r.abort())
    v.go(link({"name": "許柏妤"}))
    v.page.wait_for_selector("#data-error:not([hidden])")
    ok(v.page.is_visible(".form-card") and v.page.is_enabled("#btn-generate") and v.page.is_hidden("#shared-section"), "分享連結載入失敗仍可用表單")
    v.ctx.close()
    v = Visit(browser)
    v.go(link({"name": "智凱"}))
    v.page.wait_for_selector("#shared-section:not([hidden])")
    ok("Family name" not in v.page.inner_text("#shared-grid"), "兩個字只當名")
    v.ctx.close()
    for item in ["宋思辰", "習近平", "王八蛋", "屎尿", "健沛", "宋智凱凱", "<b>智凱</b>", "Siobhan", "", 5, None, ["宋智凱"]]:
        v = Visit(browser)
        v.go(link({"name": item, "meaningSummary": "<b>bad</b>"}))
        v.page.wait_for_timeout(500)
        ok(v.page.is_hidden("#shared-section") and v.page.inner_text("#shared-grid") == "" and v.errors == [], f"擋下自編網址 {item}", v.errors)
        v.ctx.close()
    for raw in ["?shared=%%%", "?shared=abc", "?shared=" + base64.b64encode(b"null").decode()]:
        v = Visit(browser)
        v.go(raw)
        ok(v.page.is_hidden("#shared-section") and v.errors == [], "壞掉的網址 " + raw, v.errors)
        v.ctx.close()

    # 語音：只用本機的 zh-TW、zh-CN
    for voices, want in [([["zh-TW", True], ["zh-CN", True]], ["宋智凱", "zh-TW"]), ([["zh_CN", True]], ["宋智凯", "zh-CN"]), ([["zh-TW", False], ["zh-HK", True], ["en-US", True]], None)]:
        v = Visit(browser, init=VOICE % json.dumps([{"lang": a, "localService": b} for a, b in voices]))
        v.go(link({"name": "宋智凱"}))
        v.page.wait_for_selector("#shared-section:not([hidden])")
        btn = v.page.locator("#shared-grid [data-listen]")
        ok(btn.is_visible() == bool(want), "Listen 顯示與否", voices)
        if want:
            btn.click()
            ok(v.page.evaluate("window.__said") == [want], "唸的內容", v.page.evaluate("window.__said"))
        v.ctx.close()

    # 只用鍵盤
    v = Visit(browser)
    v.go()
    page = v.page
    page.click("[data-consent-choice=deny] >> visible=true")
    page.focus("#first-name")
    page.keyboard.type("Emma")
    order = []
    for _ in range(30):
        page.keyboard.press("Tab")
        order.append(page.evaluate("document.activeElement.id || document.activeElement.dataset.value"))
        if order[-1] == "common-surname":
            page.keyboard.press("Space")
        if order[-1] in ("F", "Jade"):
            page.keyboard.press("Enter")
        if order[-1] == "btn-generate":
            break
    ok(order[:3] == ["last-name", "common-surname", "A"] and order[-1] == "btn-generate", "Tab 順序", order)
    page.keyboard.press("Enter")
    page.wait_for_selector("#result-section:not([hidden])")
    ok(all(len(n.replace("\n", "")) == 3 for n in v.names()), "鍵盤完成", v.names())
    v.ctx.close()

    # 寬度與截圖。柏在兩岸讀音不同，內容最長
    for width in (320, 360, 375, 768, 1280):
        v = Visit(browser, width=width, height=800)
        v.go(link({"name": "許柏妤"}))
        page = v.page
        page.click("[data-consent-choice=deny] >> visible=true")
        page.wait_for_selector("#shared-section:not([hidden])")
        fits = lambda: page.evaluate("document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('main .candidate-card *')].every((e) => !e.offsetParent || e.getBoundingClientRect().right <= e.closest('.candidate-card').getBoundingClientRect().right + 1)")
        guide = lambda: page.is_visible(".cng-guide h2") and page.evaluate("[...document.querySelectorAll('.cng-guide, .cng-guide *')].every((e) => e.scrollWidth <= e.clientWidth + 1 || getComputedStyle(e).display === 'inline')")
        ok(fits(), f"寬 {width} 分享畫面不超出")
        ok(page.is_hidden(".form-card") and guide(), f"寬 {width} 分享畫面看得到說明區且不擠壓")
        if SHOTS and width in (360, 1280):
            page.screenshot(path=str(SHOTS / f"shared-{width}.png"), full_page=True)
        page.click("#btn-start-own")
        page.wait_for_selector(".form-card:not([hidden])")
        ok(guide(), f"寬 {width} 表單畫面看得到說明區且不擠壓")
        # 三種情況：有姓、不填姓、加常見姓
        for shot, sex, mean, first, last in (("result", "M", "", "Ryan", "Collins"), ("given", "F", "Flowers", "Emma", ""), ("common", "M", "Luck & hope", "Kevin", "")):
            page.locator(".reset-form-btn:visible").click()
            page.wait_for_selector(".form-card:not([hidden])")
            page.click(f"#gender-row [data-value={sex}]")
            if mean:
                page.locator("#meaning-row .option-btn", has_text=mean).click()
            if shot == "common":
                page.check("#common-surname")
            v.make(first, last)
            ok(fits(), f"寬 {width} {shot} 不超出")
            ok(page.evaluate("""() => { const box = document.querySelector('#result-section .result-actions-bottom').getBoundingClientRect(), b = [...document.querySelectorAll('#result-section .result-actions-bottom button')];
              return b.length === 4 && b.every((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= box.left - 1 && r.right <= box.right + 1 && e.scrollWidth <= e.clientWidth + 1; }); }"""), f"寬 {width} {shot} 結果區四顆按鈕不超出")
            ok(page.is_hidden(".form-card") and guide(), f"寬 {width} {shot} 結果畫面看得到說明區且不擠壓")
            if SHOTS and (width == 360 or (width == 1280 and shot == "result")):
                page.mouse.move(0, 0)
                page.wait_for_timeout(300)
                page.evaluate("scrollTo(0, 0)")
                page.screenshot(path=str(SHOTS / f"{shot}-{width}.png"), full_page=True)
        v.go(link([{"name": n} for n in ("許柏妤", "宋智凱", "孫思銘")], "sharedAll"))
        page.wait_for_selector("#shared-section:not([hidden])")
        ok(fits(), f"寬 {width} 分享全部不超出")
        ok(v.errors == [], f"寬 {width} 沒有主控台錯誤", v.errors)
        v.ctx.close()
    browser.close()

print(f"檢查 {count} 項，{len(bad)} 項不符")
for x in bad:
    print("  " + x[:600])
sys.exit(1 if bad else 0)
