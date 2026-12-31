#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
「我的收藏」按鈕與抽屜的自動測試（2026-12-24，需要 Python 版 Playwright 與 Chromium）。

用法（從專案根目錄執行。頁面直接讀專案裡的檔案，不用開伺服器，也不會碰到別的預覽分頁的收藏）：
    python -X utf8 scripts/test_favorites.py                 # 平行跑完全部段落
    python -X utf8 scripts/test_favorites.py --part=switch   # 只跑一段
    python -X utf8 scripts/test_favorites.py --shots=資料夾   # 另外存截圖
    其他參數：--tool=baby（layout 段只測一個工具）

段落：
    layout  五個工具頁 × 四種寬度 × 0 筆／單一工具／五個工具：按鈕位置、總數、不重疊、不擋頁尾、抽屜滑出方向、換行
    toggle  五個工具頁從候選卡收藏與取消，數字即時更新；其他分頁同步；舊資料照常顯示
    switch  切換、保留空的切換鈕、跨工具說明、清空只清目前的工具、首次提醒
    share   複製、取消收藏、分享內容（筆名只帶名字）、分享連結打得開
    keys    鍵盤操作、焦點、aria 屬性、storage 無法使用
    ten     模擬 10 個工具；廣告版位讓位
    clear   清空全部收藏：出現條件、取消與確認、其他本機資料不受影響、其他分頁同步
    unsaved 瀏覽器封鎖儲存或額度已滿：收藏、取消、清空沒有真的寫進去時要說沒有成功（抽屜另測英文頁），正常時訊息不變
    lang    瀏覽器翻譯把 <html lang> 改成別的語言後，產生、收藏、抽屜、清空的文字與總數都維持原本的語言（英文工具頁與筆名頁）
    notrans 八個工具頁的結果、分享檢視、收藏抽屜、說明區範例：名字與讀音標了「不要翻譯」，字義、標籤、按鈕沒有被標到（不連翻譯服務）
    early   字庫延遲或載入失敗時，五個工具頁的收藏都能用
    others  菜市場名頁、日韓文名字翻譯頁、文章頁、首頁等沒有這顆按鈕；tools.json 與 FAV_TOOLS 對得上（所有語言的工具都比對）
    stats   中文頁的流量統計只在正式網域載入（英文頁要先同意，由 scripts/check_en_site.py 測）（和收藏無關，借用這裡的瀏覽器）。正式網域用攔截模擬，會從 googletagmanager.com
            下載真的 gtag.js，需要網路；統計請求一律攔下回 204，不會送出
others、unsaved、lang、notrans 以外的段落只測中文工具頁；不同語言的收藏互不影響由 scripts/test_site_languages.py 測。
任何一項不符就印出來並以結束碼 1 結束。
"""
import base64
import json
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlparse

ROOT = Path(__file__).resolve().parent.parent
PARTS = ["layout", "toggle", "switch", "share", "keys", "ten", "clear", "unsaved", "lang", "notrans", "early", "others", "stats"]
OPT = dict(a[2:].split("=", 1) for a in sys.argv[1:] if a.startswith("--") and "=" in a)
BASE = "http://127.0.0.1:9"  # 只是名義上的網址，內容由 serve() 從檔案供應；本機網址才能用剪貼簿

ALL_TOOLS = [t for t in json.loads((ROOT / "data/tools.json").read_text(encoding="utf-8"))["tools"] if t.get("favKey")]
TOOLS = [t for t in ALL_TOOLS if t.get("lang", "zh") == "zh"]
KEYS = [t["favKey"] for t in TOOLS]
LABEL = {t["favKey"]: t["favLabel"] for t in TOOLS}
URL = {t["favKey"]: t["url"] for t in TOOLS}
SIZES = {360: 640, 375: 812, 768: 1024, 1280: 800}

# 收藏資料照各工具實際存的格式（含 savedAt），用來確認改版前存的收藏照常出現。名字都是虛構的。
SAMPLE = {
    "baby": [("江永澄", "永：長久\n澄：清澈"), ("許菁瑜", "菁：精華\n瑜：美玉")],
    "novel": [("沈知雅", "知：明白\n雅：高雅")],
    "english": [("Emma", "美國近年很常見"), ("Riley", "美國近年常見")],
    "pet": [("麻糬", "外皮軟糯的點心")],
    "pen": [("慢雪", "飄得很慢的雪"), ("淺霧", "淺：顏色淡\n霧：薄霧"), ("雲起", "行到水窮處，坐看雲起時"), ("問雲", "問：詢問\n雲：白雲")],
}


def favs(key, n=None):
    items = SAMPLE.get(key, [("測試" + key, "測試資料")])
    items = items if n is None else [items[i % len(items)] for i in range(n)]
    return [{"savedAt": 1700000000000 + i, "id": f"{key}-old-{i}", "tool": key, "fullName": a, "name": a,
             "meaningSummary": b, "matchedTags": [], "secretNote": "不該出現在筆名分享網址"} for i, (a, b) in enumerate(items)]


class Check:
    def __init__(self):
        self.n = 0
        self.bad = []

    def __call__(self, cond, what, detail=""):
        self.n += 1
        if not cond:
            self.bad.append(what)
            print("不符：" + what + (f"　→ {detail}" if detail != "" else ""))


ok = Check()


def serve(route):
    path = unquote(urlparse(route.request.url).path)
    file = ROOT / path.lstrip("/")
    if file.is_dir():
        file = file / "index.html"
    elif not file.suffix:
        file = file.with_suffix(".html")
    if file.is_file():
        route.fulfill(path=str(file))
    else:
        route.fulfill(status=404, body="")


class Site:
    """每個情境開一個全新的瀏覽器設定檔；收集 console 錯誤。"""

    def __init__(self, browser):
        self.browser = browser

    def open(self, path, width=375, store=None, seen=True, route=None, expect_fail=False):
        ctx = self.browser.new_context(viewport={"width": width, "height": SIZES.get(width, 800)}, has_touch=width < 1100)
        ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=BASE)
        # 不連外部網站（分析、廣告、字型）
        ctx.route(lambda u: not u.startswith(BASE), lambda r: r.abort())
        ctx.route(BASE + "/**", serve)
        data = {"ng_favorites_" + k: json.dumps(v, ensure_ascii=False) for k, v in (store or {}).items()}
        if seen:
            data["ng_fav_warning_seen"] = "1"
        ctx.add_init_script("if (location.origin === %s && !localStorage.__seeded) { localStorage.__seeded = 1; const d = %s;"
                            " Object.keys(d).forEach((k) => localStorage.setItem(k, d[k])); }" % (json.dumps(BASE), json.dumps(data)))
        if route:
            route(ctx)
        page = ctx.new_page()
        if not expect_fail:
            self.watch(page, path.split("?")[0])
        page.goto(BASE + path, wait_until="load")
        self.ready(page)
        return page

    def ready(self, page):
        """等收藏啟用（首次提醒那一段是啟用時才放進抽屜的）。"""
        if page.locator("#fav-open").count():
            page.wait_for_selector("#fav-storage-warning", state="attached")
        page.wait_for_timeout(100)

    def watch(self, page, where):
        page.on("pageerror", lambda e: ok(False, f"{where} 程式錯誤", str(e)))
        page.on("console", lambda m: m.type == "error" and "ERR_FAILED" not in m.text and ok(False, f"{where} console 錯誤", m.text))


def total(page):
    return page.locator("#fav-open-count").text_content()


def chips(page):
    if not page.locator("#fav-switch").is_visible():
        return []
    return [" ".join(x.split()) for x in page.locator(".fav-switch-btn:visible").all_inner_texts()]


def names(page):
    return page.locator("#favorites-grid .candidate-name").all_inner_texts()


def settle(page):
    """等抽屜的滑動動畫真的跑完（機器忙的時候固定秒數不夠）。"""
    page.evaluate("Promise.all(document.querySelector('#fav-drawer').getAnimations().map((a) => a.finished.catch(() => 0))).then(() => 0)")


def open_drawer(page):
    page.click("#fav-open")
    settle(page)


def rect(page, sel):
    return page.evaluate("(s) => { const r = document.querySelector(s).getBoundingClientRect(); return {l:r.left,t:r.top,r:r.right,b:r.bottom,w:r.width,h:r.height}; }", sel)


def apart(a, b, gap=0):
    return a["r"] + gap <= b["l"] or b["r"] + gap <= a["l"] or a["b"] + gap <= b["t"] or b["b"] + gap <= a["t"]


def no_hscroll(page):
    return page.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth")


def scroll_bottom(page):
    """捲到最底並等穩定。名字資料載完時頁面高度與捲動位置還會變一次，所以沒停在底部就再捲。"""
    for _ in range(10):
        page.evaluate("window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })")
        page.wait_for_timeout(400)
        if page.evaluate("scrollY + innerHeight >= document.documentElement.scrollHeight - 1"):
            return
    ok(False, "捲不到頁面底部")


def shot(page, name):
    if OPT.get("shots"):
        page.screenshot(path=str(Path(OPT["shots"]) / name))


# 目前頁尾最後一行（版權）裡，每一行文字的實際範圍都不能被指定元素蓋住
COVERED = """(sel) => {
  const b = document.querySelector(sel).getBoundingClientRect(); const out = [];
  const w = document.createTreeWalker(document.querySelector('.site-footer'), NodeFilter.SHOW_TEXT);
  while (w.nextNode()) { if (!w.currentNode.data.trim()) continue; const r = document.createRange(); r.selectNodeContents(w.currentNode);
    for (const x of r.getClientRects()) if (x.width && x.right > b.left && x.left < b.right && x.bottom > b.top && x.top < b.bottom) out.push(w.currentNode.data.trim().slice(0, 12)); }
  document.querySelectorAll('.site-footer a').forEach((a) => { const x = a.getBoundingClientRect();
    if (x.right > b.left && x.left < b.right && x.bottom > b.top && x.top < b.bottom) out.push('連結 ' + (a.title || a.textContent)); });
  return out; }"""


def check_layout(page, where, width):
    H = SIZES.get(width, 800)
    ok(no_hscroll(page), where + " 不能左右捲動")
    b = rect(page, "#fav-open")
    cw = page.evaluate("document.documentElement.clientWidth")
    ok(page.locator("#fav-open").count() == 1 and page.locator("#fav-open").is_visible(), where + " 有一顆按鈕")
    css = page.evaluate("(() => { const s = getComputedStyle(document.querySelector('#fav-open')); return [s.backgroundColor, s.color, s.writingMode]; })()")
    ok(css[:2] == ["rgb(140, 46, 36)", "rgb(255, 255, 255)"], where + " 紅底白字", css)
    if width >= 1100:
        ok(css[2] == "vertical-rl" and abs(b["r"] - cw) < 1 and abs((b["t"] + b["b"]) / 2 - H / 2) < 2, where + " 直排貼右緣置中", b)
        ok(b["l"] >= rect(page, "main .container, main.container, .container")["r"] - 1, where + " 沒壓到內容欄", b)
    else:
        ok(css[2] == "horizontal-tb" and abs(cw - b["r"] - 16) < 1 and abs(H - b["b"] - 16) < 1 and b["h"] >= 44, where + " 右下角膠囊", b)
    scroll_bottom(page)
    top = page.locator(".back-to-top.is-visible")
    ok(top.count() == 1, where + " 捲到底時有回到最上方")
    if top.count():
        ok(apart(rect(page, "#fav-open"), rect(page, ".back-to-top"), 8), where + " 按鈕不和回到最上方重疊", [rect(page, "#fav-open"), rect(page, ".back-to-top")])
    hit = page.evaluate(COVERED, "#fav-open")
    ok(not hit, where + " 按鈕不擋頁尾", hit)
    if width < 1100:
        hit = page.evaluate(COVERED, ".back-to-top")
        ok(not hit, where + " 回到最上方不擋頁尾", hit)
    if width < 1100:
        gap = rect(page, "#fav-open")["t"] - rect(page, ".footer-copyright")["b"]
        ok(0 <= gap <= 40, where + " 頁尾留白剛好（0 到 40px）", gap)
    page.evaluate("window.scrollTo({ top: 0, behavior: 'instant' })")


def check_drawer(page, where, width, count):
    H = SIZES.get(width, 800)
    cw = page.evaluate("document.documentElement.clientWidth")
    d = rect(page, "#fav-drawer")
    if width >= 1100:
        ok(abs(d["r"] - cw) < 1 and d["t"] == 0 and abs(d["b"] - H) < 1 and d["w"] == 420, where + " 抽屜貼右側", d)
    else:
        ok(d["l"] == 0 and abs(d["w"] - cw) < 1 and abs(d["b"] - H) < 1 and d["t"] >= 47, where + " 抽屜貼底", d)
    ok(not page.locator("#fav-open").is_visible(), where + " 開啟時按鈕收起")
    ok(page.locator("#fav-drawer-title").inner_text() == "我的收藏", where + " 標題")
    got = page.evaluate("""() => { const h = document.querySelector('.fav-drawer-header').getBoundingClientRect();
      const bs = [...document.querySelectorAll('.fav-drawer-header button')].filter((x) => x.offsetParent).map((x) => { const r = x.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom, x.scrollWidth - x.clientWidth]; });
      const s = document.querySelector('#fav-switch'); const t = document.querySelector('#fav-drawer-title').getBoundingClientRect();
      let over = 0; bs.forEach((a, i) => bs.forEach((b, j) => { if (j > i && a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]) over += 1; }));
      return { out: bs.filter((b) => b[0] < h.left || b[2] > h.right || b[4] > 0).length, over, side: s.scrollWidth - s.clientWidth, titleH: t.height }; }""")
    ok(got["out"] == 0 and got["over"] == 0 and got["side"] <= 0 and got["titleH"] < 40, where + " 標題列與切換鈕不超出、不重疊、不左右滑", got)
    ok(len(chips(page)) == count, where + f" 切換鈕 {count} 顆", chips(page))


def part_layout(site):
    for key in [OPT["tool"]] if OPT.get("tool") else KEYS:
        for width in SIZES:
            other = KEYS[0] if key != KEYS[0] else KEYS[1]
            cases = [("0 筆", {}, 0), ("只有目前工具", {key: favs(key)}, 0), ("只有別的工具", {other: favs(other)}, 2),
                     ("全部工具", {k: favs(k) for k in KEYS}, len(KEYS))]
            for name, store, count in cases:
                where = f"{key} {width} {name}"
                page = site.open(URL[key], width, store)
                want = sum(len(v) for v in store.values())
                ok(total(page) == str(want), where + " 總數", total(page))
                ok(page.locator("#fav-open").get_attribute("aria-label") == f"我的收藏，共 {want} 個", where + " aria-label")
                if name in ("0 筆", "全部工具"):
                    check_layout(page, where, width)
                open_drawer(page)
                check_drawer(page, where, width, count)
                ok(names(page) == [f["fullName"] for f in reversed(store.get(key, []))], where + " 先顯示目前工具的收藏", names(page))
                ok(page.locator("#favorites-empty-hint").is_visible() == (key not in store), where + " 空狀態文字")
                ok(page.locator("#fav-drawer-clear").is_visible() == (key in store), where + " 清空鈕")
                if count:
                    order = [key] + [k for k in KEYS if k != key and k in store]
                    ok(chips(page) == [f"{LABEL[k]} {len(store.get(k, []))}" for k in order], where + " 切換鈕順序與數量", chips(page))
                page.context.close()


def candidate_page(site, key, width=375, store=None, route=None):
    """打開工具頁並產生候選卡。寶寶、小說用分享連結（表單步驟多），其他三個實際按產生。"""
    if key in ("baby", "novel"):
        c = {"id": key + "-new", "tool": key, "fullName": "沈知雅", "name": "知雅", "pinyin": "Shěn Zhīyǎ", "meaningSummary": "知：明白\n雅：高雅", "matchedTags": []}
        raw = base64.b64encode(json.dumps(c, ensure_ascii=False).encode()).decode()
        page = site.open(URL[key] + "?shared=" + raw.replace("+", "%2B").replace("/", "%2F").replace("=", "%3D"), width, store, route=route)
        grid = "#shared-section"
    else:
        page = site.open(URL[key], width, store, route=route)
        page.click("#btn-generate")
        grid = "#candidate-grid"
    page.wait_for_selector(grid + " .candidate-card [data-fav-id]")
    return page, grid


def part_toggle(site):
    for key in KEYS:
        other = KEYS[1] if key != KEYS[1] else KEYS[0]
        page, grid = candidate_page(site, key, 375, {other: favs(other), key: favs(key)})
        base = len(favs(other)) + len(favs(key))
        ok(total(page) == str(base), f"{key} 舊資料計入總數", total(page))
        btn = page.locator(grid + " [data-fav-id]").first
        name = page.locator(grid + " .candidate-name").first.inner_text().split("\n")[0].strip()
        btn.click()
        ok(btn.inner_text() == "已收藏" and total(page) == str(base + 1), f"{key} 收藏後 +1", [btn.inner_text(), total(page)])
        # 同一個瀏覽器的另一個分頁
        page2 = page.context.new_page()
        site.watch(page2, "第二分頁")
        page2.goto(BASE + URL[other], wait_until="load")
        site.ready(page2)
        ok(total(page2) == str(base + 1), f"{key} 另一個工具頁看到同樣總數", total(page2))
        btn.click()
        page2.wait_for_timeout(200)
        ok(btn.inner_text() == "收藏" and total(page) == str(base), f"{key} 取消後 -1", [btn.inner_text(), total(page)])
        ok(total(page2) == str(base), f"{key} 另一個分頁即時同步", total(page2))
        btn.click()
        page.wait_for_timeout(100)
        open_drawer(page)
        ok(names(page)[:1] == [name] and len(names(page)) == len(favs(key)) + 1, f"{key} 抽屜最前面是剛收藏的，舊資料都在", [name, names(page)])
        page.locator("#favorites-grid [data-fav-id]").first.click()
        ok(btn.inner_text() == "收藏" and total(page) == str(base), f"{key} 抽屜裡取消，候選卡同步", [btn.inner_text(), total(page)])
        page.context.close()


def part_switch(site):
    for key in KEYS:
        width = 1280 if key == "novel" else 375
        page = site.open(URL[key], width, {k: favs(k) for k in KEYS})
        open_drawer(page)
        for k in [x for x in KEYS if x != key]:
            page.click(f'[data-fav-switch="{k}"]')
            where = f"{key} 頁切到 {k}"
            ok(names(page) == [f["fullName"] for f in reversed(favs(k))], where + " 內容", names(page))
            pressed = page.locator('.fav-switch-btn[aria-pressed="true"]')
            ok(pressed.count() == 1 and pressed.get_attribute("data-fav-switch") == k, where + " 只有一顆選取中")
            ok(pressed.evaluate("(e) => getComputedStyle(e).backgroundColor") == "rgb(36, 33, 25)", where + " 選取中是深色底")
            ok(LABEL[k] in page.locator("#fav-drawer-cross-note").inner_text(), where + " 跨工具說明")
            ok(page.locator("#fav-drawer-cross-note a").get_attribute("href") == URL[k], where + " 前往連結")
            ok(page.locator("#fav-drawer-clear").inner_text() == f"清空{LABEL[k]}收藏", where + " 清空鈕寫明工具")
        page.click(f'[data-fav-switch="{key}"]')
        ok(not page.locator("#fav-drawer-cross-note").is_visible(), f"{key} 切回後沒有跨工具說明")
        page.context.close()

    # 目前工具沒有收藏、另一個工具逐筆取消到空：留在空狀態，切換鈕保留；切回後消失
    page = site.open(URL["pen"], 375, {"baby": favs("baby")})
    open_drawer(page)
    page.click('[data-fav-switch="baby"]')
    before = rect(page, "#fav-drawer")
    page.locator("#favorites-grid [data-fav-id]").first.click()
    ok(chips(page) == ["筆名 0", "寶寶取名 1"], "取消一筆後數字", chips(page))
    ok(page.evaluate("document.activeElement.dataset.favId") == "baby-old-0", "取消一筆後焦點在補上來的卡")
    page.locator("#favorites-grid [data-fav-id]").first.click()
    ok(chips(page) == ["筆名 0", "寶寶取名 0"] and page.locator('[data-fav-switch="baby"]').get_attribute("aria-pressed") == "true", "清到空仍停在原工具", chips(page))
    ok(page.locator("#favorites-empty-hint").is_visible() and rect(page, "#fav-drawer") == before, "停在空的狀態，抽屜沒有跳動")
    ok(page.evaluate("document.activeElement.id") == "fav-drawer-close", "清到空後焦點在關閉鈕")
    page.click('[data-fav-switch="pen"]')
    ok(chips(page) == [], "切回後只剩目前工具，整排不顯示", chips(page))
    ok(page.evaluate("document.activeElement.id") == "fav-drawer-close", "整排收起後焦點在關閉鈕")
    page.context.close()

    # 清到空之後直接關閉再打開
    page = site.open(URL["pen"], 375, {"baby": favs("baby"), "pen": favs("pen")})
    texts = []
    answer = {"accept": False}
    page.on("dialog", lambda d: (texts.append(d.message), d.accept() if answer["accept"] else d.dismiss()))
    open_drawer(page)
    page.click('[data-fav-switch="baby"]')
    page.click("#fav-drawer-clear")
    ok(len(names(page)) == 2 and "寶寶取名" in texts[0] and "2 筆" in texts[0], "清空先確認並寫明工具，按取消不動", texts)
    answer["accept"] = True
    page.click("#fav-drawer-clear")
    ok(names(page) == [] and total(page) == "4", "只清掉寶寶取名", total(page))
    ok(page.evaluate("[localStorage.ng_favorites_baby, JSON.parse(localStorage.ng_favorites_pen).length]") == ["[]", 4], "筆名收藏沒動")
    ok(chips(page) == ["筆名 4", "寶寶取名 0"], "清空後切換鈕保留", chips(page))
    page.click("#fav-drawer-close")
    open_drawer(page)
    ok(chips(page) == [] and len(names(page)) == 4, "關閉再打開回到目前工具", chips(page))
    page.context.close()

    # 首次提醒只出現一次
    page = site.open(URL["pet"], 375, {"pet": favs("pet")}, seen=False)
    open_drawer(page)
    ok(page.locator("#fav-storage-warning").is_visible(), "第一次打開有提醒")
    page.click("#fav-drawer-close")
    open_drawer(page)
    ok(not page.locator("#fav-storage-warning").is_visible(), "第二次打開沒有提醒")
    page.context.close()


def part_share(site):
    page = site.open(URL["baby"], 375, {k: favs(k) for k in KEYS})
    open_drawer(page)
    links = {}
    for k in KEYS:
        page.click(f'[data-fav-switch="{k}"]')
        card = page.locator("#favorites-grid .candidate-card").first
        last = favs(k)[-1]
        card.get_by_role("button", name="複製", exact=True).click()
        ok(page.evaluate("navigator.clipboard.readText()") == last["fullName"], k + " 複製")
        card.get_by_role("button", name="分享", exact=True).click()
        url = page.evaluate("navigator.clipboard.readText()")
        links[k] = url
        u = urlparse(url)
        got = json.loads(base64.b64decode(parse_qs(u.query)["shared"][0]))
        ok(u.path == URL[k], k + " 分享連到自己的工具頁", url)
        ok(got == ({"name": last["name"]} if k == "pen" else last), k + " 分享內容", got)
    page.context.close()
    for k in ("baby", "pen"):
        page = site.open(links[k][len(BASE):], 375)
        page.locator("#shared-section .candidate-card").wait_for()
        ok(favs(k)[-1]["fullName"] in page.locator("#shared-section").inner_text(), k + " 分享連結打得開")
        page.context.close()


def part_keys(site):
    active = "(() => { const e = document.activeElement; return e.id || e.dataset.favSwitch || e.textContent.trim(); })()"
    for width in (375, 1280):
        page = site.open(URL["pen"], width, {k: favs(k) for k in KEYS})
        ok(page.locator("#fav-drawer").get_attribute("aria-hidden") == "true", f"{width} 關閉時 aria-hidden")
        page.focus("#fav-open")
        page.keyboard.press("Enter")
        settle(page)
        ok(page.evaluate(active) == "fav-drawer-close", f"{width} 打開後焦點在關閉鈕", page.evaluate(active))
        d = page.locator("#fav-drawer")
        ok([d.get_attribute(a) for a in ("role", "aria-modal", "aria-hidden")] == ["dialog", "true", "false"], f"{width} 對話框屬性")
        ok(page.locator("#fav-open").get_attribute("aria-expanded") == "true", f"{width} aria-expanded")
        page.keyboard.press("Tab")
        ok(page.evaluate(active) == "pen", f"{width} Tab 到第一顆切換鈕", page.evaluate(active))
        page.keyboard.press("Tab")
        page.keyboard.press("Space")
        ok(page.evaluate(active) == "baby" and names(page) == ["許菁瑜", "江永澄"], f"{width} 空白鍵切換", names(page))
        for _ in range(40):
            page.keyboard.press("Tab")
            if not page.evaluate("document.querySelector('#fav-drawer').contains(document.activeElement)"):
                ok(False, f"{width} Tab 跑出抽屜", page.evaluate(active))
                break
        page.focus("#fav-drawer-clear")
        page.keyboard.press("Shift+Tab")
        ok(page.evaluate(active) == "fav-clear-all", f"{width} Shift+Tab 從第一個回到最後一個", page.evaluate(active))
        page.keyboard.press("Escape")
        settle(page)
        ok(page.evaluate(active) == "fav-open" and not page.locator("#fav-drawer").is_visible(), f"{width} Esc 關閉，焦點回按鈕", page.evaluate(active))
        ok(page.locator("#fav-open").get_attribute("aria-expanded") == "false" and page.evaluate("document.body.style.overflow") == "", f"{width} 關閉後狀態還原")
        open_drawer(page)
        page.mouse.click(10, 10)
        settle(page)
        ok(page.evaluate(active) == "fav-open" and not page.locator("#fav-drawer").is_visible(), f"{width} 點遮罩關閉")
        open_drawer(page)
        page.click("#fav-drawer-close")
        ok(page.evaluate(active) == "fav-open", f"{width} 按 × 關閉")
        page.context.close()

    # storage 無法使用：頁面不出錯，每次打開都提醒
    page = site.open(URL["english"], 375)
    page.context.add_init_script("Storage.prototype.getItem = Storage.prototype.setItem = function () { throw new Error('blocked'); };")
    page.reload(wait_until="load")
    site.ready(page)
    ok(total(page) == "0", "storage 無法使用時顯示 0", total(page))
    for i in (1, 2):
        open_drawer(page)
        ok(page.locator("#fav-storage-warning").is_visible(), f"storage 無法使用，第 {i} 次打開仍提醒")
        page.click("#fav-drawer-close")
    page.context.close()

    # 收藏資料壞掉：不影響其他工具
    page = site.open(URL["pen"], 375, {"pen": favs("pen"), "baby": "壞掉", "novel": [None, 3]})
    ok(total(page) == "4", "壞掉的資料略過", total(page))
    page.context.close()


def part_ten(site):
    sys.path.insert(0, str(ROOT / "scripts"))
    import sync_shared_chrome as sync
    data = sync.load_config(ROOT)
    extra = [f"x{i}" for i in range(1, 11 - len(KEYS))]
    for i, k in enumerate(extra):
        data["tools"].append({"slug": k, "url": f"/{k}/", "navLabel": "工具" + k, "footerLabel": "工具" + k, "favKey": k, "favLabel": f"測試工具{i + 1}"})
    allkeys = KEYS + extra
    html = sync.sync_page("pen-name/index.html", (ROOT / "pen-name/index.html").read_text(encoding="utf-8"), data, ROOT, [])
    add = "".join('%s:{label:%s,dir:"%s",meaningFallback:""},' % (k, json.dumps(data["tools"][-len(extra) + i]["favLabel"], ensure_ascii=False), k) for i, k in enumerate(extra))
    js = (ROOT / "js/shared.js").read_text(encoding="utf-8")
    ok(js.count("const FAV_TOOLS = {") == 1, "找得到 FAV_TOOLS")
    js = js.replace("const FAV_TOOLS = {", "const FAV_TOOLS = {" + add)

    def route(ctx):
        ctx.route(BASE + "/pen-name/", lambda r: r.fulfill(body=html, content_type="text/html; charset=utf-8"))
        ctx.route(BASE + "/js/shared.js", lambda r: r.fulfill(body=js, content_type="text/javascript; charset=utf-8"))

    for width in SIZES:
        page = site.open("/pen-name/", width, {k: favs(k, 12) for k in allkeys}, route=route)
        where = f"10 個工具 {width}"
        ok(total(page) == "120", where + " 總數", total(page))
        check_layout(page, where, width)
        open_drawer(page)
        check_drawer(page, where, width, 10)
        rows = page.evaluate("new Set([...document.querySelectorAll('.fav-switch-btn')].map((b) => b.offsetTop)).size")
        ok(rows > 1 or width == 768, where + " 切換鈕換行", rows)
        ok(rect(page, ".fav-drawer-body")["h"] >= 200, where + " 列表還有空間", rect(page, ".fav-drawer-body")["h"])
        page.click(f'[data-fav-switch="{extra[-1]}"]')
        ok(len(names(page)) == 12, where + " 切到最後一個工具")
        shot(page, f"ten-{width}.png")
        page.context.close()

    # 廣告版位恢復顯示後，捲到按鈕底下時按鈕讓開，離開後回來
    page = site.open(URL["pen"], 375)
    page.click("#btn-generate")
    page.wait_for_selector("#candidate-grid .candidate-card")
    page.add_style_tag(content=".ad-slot{display:block!important;height:120px}")
    page.evaluate("(() => { const a = [...document.querySelectorAll('.ad-slot')].find((x) => x.offsetParent); window.scrollTo({ top: a.getBoundingClientRect().top + scrollY - innerHeight + 80, behavior: 'instant' }); })()")
    page.wait_for_timeout(400)
    ok(rect(page, "#fav-open")["t"] >= 812, "廣告在按鈕位置時按鈕收起", rect(page, "#fav-open"))
    page.evaluate("window.scrollTo({ top: 0, behavior: 'instant' })")
    page.wait_for_timeout(400)
    ok(rect(page, "#fav-open")["b"] <= 812 - 15, "廣告離開後按鈕回來", rect(page, "#fav-open"))
    page.context.close()


def part_clear(site):
    clear = "#fav-clear-all"
    # 出現條件：兩個以上的工具有收藏
    for name, store, want in [("0 筆", {}, False), ("只有目前工具", {"pen": favs("pen")}, False), ("只有別的工具", {"baby": favs("baby")}, False),
                              ("兩個別的工具", {"baby": favs("baby"), "pet": favs("pet")}, True), ("全部工具", {k: favs(k) for k in KEYS}, True)]:
        page = site.open(URL["pen"], 375, store)
        open_drawer(page)
        ok(page.locator(clear).is_visible() == want, f"清空全部 {name} 出現條件")
        if name == "兩個別的工具":
            ok(names(page) == [], "目前工具是空的也看得到清空全部")
            page.click('[data-fav-switch="pet"]')
            page.locator("#favorites-grid [data-fav-id]").first.click()
            ok(not page.locator(clear).is_visible(), "取消到只剩一個工具有收藏時收起")
        page.context.close()

    for key in KEYS:
        for width in (360, 1280):
            where = f"清空全部 {key} {width}"
            other = KEYS[0] if key != KEYS[0] else KEYS[1]
            store = {k: favs(k) for k in KEYS}
            n = sum(len(v) for v in store.values())
            page, grid = candidate_page(site, key, width, store)
            btn = page.locator(grid + " [data-fav-id]").first
            btn.click()
            n += 1
            page.evaluate("localStorage.setItem('ng_other_data', 'keep'); localStorage.setItem('ng_favorites_note', 'keep'); sessionStorage.setItem('keep', '1')")
            snap = "JSON.stringify(Object.keys(localStorage).sort().map((k) => [k, localStorage[k]]))"
            rest = "JSON.stringify(Object.keys(localStorage).sort().filter((k) => !%s.includes(k)).map((k) => [k, localStorage[k]]))" % json.dumps(["ng_favorites_" + k for k in KEYS])
            page2 = page.context.new_page()
            site.watch(page2, where + " 第二分頁")
            page2.goto(BASE + URL[other], wait_until="load")
            site.ready(page2)
            texts, answer = [], {"accept": False}
            page.on("dialog", lambda d: (texts.append(d.message), d.accept() if answer["accept"] else d.dismiss()))
            open_drawer(page)
            page.click(f'[data-fav-switch="{other}"]')
            ok(page.locator(clear).inner_text() == f"清空全部收藏（{n}）", where + " 文字與總數", page.locator(clear).inner_text())
            gap = page.evaluate("document.querySelector('#fav-clear-all').getBoundingClientRect().top - [...document.querySelectorAll('#favorites-grid .candidate-card')].pop().getBoundingClientRect().bottom")
            ok(gap >= 24, where + " 和最後一張卡保持距離", gap)
            before, before_rest = page.evaluate(snap), page.evaluate(rest)
            page.click(clear)
            ok(texts == [f"確定要清空所有工具的 {n} 筆收藏嗎？這個動作無法復原。"], where + " 確認文字", texts)
            ok(page.evaluate(snap) == before and total(page) == str(n) and len(names(page)) == len(store[other]) and btn.inner_text() == "已收藏", where + " 按取消什麼都不動")
            answer["accept"] = True
            page.click(clear)
            page2.wait_for_timeout(200)
            ok(total(page) == "0" and page.evaluate("Object.keys(localStorage).filter((k) => %s.includes(k) && localStorage[k] !== '[]').length" % json.dumps(["ng_favorites_" + k for k in KEYS])) == 0, where + " 全部清掉")
            ok(page.evaluate(rest) == before_rest and page.evaluate("sessionStorage.keep") == "1", where + " 其他本機資料不受影響")
            ok(chips(page) == [] and names(page) == [] and page.locator("#favorites-empty-hint").is_visible() and not page.locator("#fav-drawer-cross-note").is_visible(), where + " 回到目前工具的空狀態")
            ok(not page.locator(clear).is_visible() and page.evaluate("document.activeElement.id") == "fav-drawer-close", where + " 按鈕收起，焦點在關閉鈕")
            ok(btn.inner_text() == "收藏" and "favorited" not in btn.get_attribute("class"), where + " 候選卡恢復")
            ok(total(page2) == "0", where + " 其他分頁同步", total(page2))
            page.context.close()


# 瀏覽器封鎖儲存：連讀取都會丟例外。額度已滿：讀得到，寫不進去
BLOCKED = "Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError'); } });"
NO_WRITE = "Storage.prototype.setItem = function () { throw new DOMException('full', 'QuotaExceededError'); }; 0;"
# 真的把這個網站的額度塞滿，連一小筆都放不下
FILL = """() => { let s = 'x'.repeat(1 << 20), i = 0; while (s) { try { localStorage.setItem('fill' + i++, s); } catch (e) { s = s.slice(0, s.length >> 1); } }
  let left = true; try { localStorage.setItem('z'.repeat(20), ''); left = false; } catch (e) {} return left; }"""
UNSAVED = {
    "zh": {"save": "沒有收藏成功\n瀏覽器沒有讓本站儲存資料", "remove": "沒有取消成功\n瀏覽器沒有讓本站更改資料", "clear": "沒有清空成功\n瀏覽器沒有讓本站更改資料"},
    "en": {"save": "Couldn't save this name.\nYour browser didn't allow this site to store it.",
           "remove": "Couldn't remove this name from your saved names.\nYour browser didn't allow the change.",
           "clear": "Couldn't clear your saved names.\nYour browser didn't allow the change."},
}


def part_unsaved(site):
    said = lambda page: page.locator("#ng-toast").text_content() if page.locator("#ng-toast").count() else ""
    stored = lambda page: page.evaluate("JSON.stringify(Object.keys(localStorage).filter((k) => k.startsWith('ng_favorites_')).sort().map((k) => [k, localStorage[k]]))")

    def toast_fits(page, where):
        r = rect(page, "#ng-toast")
        cw = page.evaluate("document.documentElement.clientWidth")
        ok(r["l"] >= 0 and r["r"] <= cw and r["b"] <= SIZES[360] and no_hscroll(page), where + " 提示沒有超出畫面", r)

    for key in KEYS:
        msg, store, n = UNSAVED["zh"], {key: favs(key)}, len(favs(key))
        state = lambda: [btn.inner_text(), "favorited" in btn.get_attribute("class"), total(page)]

        # 一開始就封鎖
        where = key + " 封鎖儲存"
        page, grid = candidate_page(site, key, 360, store, route=lambda ctx: ctx.add_init_script(BLOCKED))
        btn = page.locator(grid + " [data-fav-id]").first
        for i in (1, 2):
            btn.click()
            ok(said(page) == msg["save"], f"{where} 第 {i} 次按收藏的訊息", said(page))
            ok(state() == ["收藏", False, "0"], f"{where} 第 {i} 次按收藏後的按鈕與總數", state())
        toast_fits(page, where)
        shot(page, f"unsaved-{key}-360.png")
        page.wait_for_timeout(2300)
        ok("show" in page.locator("#ng-toast").get_attribute("class"), where + " 兩行訊息超過 2 秒還在")
        page.context.close()

        # 額度真的塞滿：收藏失敗；騰出空間後照常
        where = key + " 額度已滿"
        page, grid = candidate_page(site, key, 360, store)
        btn = page.locator(grid + " [data-fav-id]").first
        ok(page.evaluate(FILL), where + " 確實塞滿")
        before = stored(page)
        btn.click()
        ok(said(page) == msg["save"], where + " 收藏的訊息", said(page))
        ok(state() == ["收藏", False, str(n)] and stored(page) == before, where + " 收藏後的按鈕、總數、資料", state())
        page.evaluate("Object.keys(localStorage).filter((k) => k.startsWith('fill')).forEach((k) => localStorage.removeItem(k))")
        btn.click()
        ok(said(page) == "已加入收藏" and state() == ["已收藏", True, str(n + 1)], key + " 正常收藏", [said(page), state()])
        btn.click()
        ok(said(page) == "已取消收藏" and state() == ["收藏", False, str(n)], key + " 正常取消", [said(page), state()])
        btn.click()
        # 已經收藏，之後寫不進去：取消失敗
        page.evaluate(NO_WRITE)
        before = stored(page)
        btn.click()
        ok(said(page) == msg["remove"], where + " 取消的訊息", said(page))
        ok(state() == ["已收藏", True, str(n + 1)] and stored(page) == before, where + " 取消後的按鈕、總數、資料", state())
        page.context.close()

        # 已經收藏，之後才封鎖：連讀都讀不到，總數只能顯示 0，訊息仍要說沒有取消成功
        page, grid = candidate_page(site, key, 360, store)
        btn = page.locator(grid + " [data-fav-id]").first
        btn.click()
        page.evaluate(BLOCKED)
        btn.click()
        ok(said(page) == msg["remove"] and total(page) == "0", key + " 中途封鎖，取消的訊息", [said(page), total(page)])
        page.context.close()

    # 抽屜：取消一筆、清空一個工具、清空全部（英文目前只有一個工具，沒有清空全部）
    en = next(t for t in ALL_TOOLS if t.get("lang") == "en")
    done = {"zh": ["已取消收藏", "已清空「筆名」的收藏", "已清空全部收藏"],
            "en": ["Name removed from saved names", f"Saved {en['favLabel']} cleared"]}
    for lang, url, key, store in [("zh", URL["pen"], "pen", {"pen": favs("pen"), "baby": favs("baby")}), ("en", en["url"], en["favKey"], {en["favKey"]: favs(en["favKey"], 3)})]:
        msg, n, mine = UNSAVED[lang], sum(len(v) for v in store.values()), len(store[key])
        buttons = [("取消", "#favorites-grid [data-fav-id] >> nth=1", "remove"), ("清空一個工具", "#fav-drawer-clear", "clear")]
        if lang == "zh":
            buttons.append(("清空全部", "#fav-clear-all", "clear"))
        for i, (what, sel, kind) in enumerate(buttons):
            for how, script in (("額度已滿", NO_WRITE), ("中途封鎖", BLOCKED), ("正常", "")):
                where = f"{lang} 抽屜{what} {how}"
                page = site.open(url, 360, store)
                page.on("dialog", lambda d: d.accept())
                open_drawer(page)
                before = stored(page)
                if script:
                    page.evaluate(script)
                page.click(sel)
                want = msg[kind] if script else done[lang][i]
                ok(said(page) == want, where + " 訊息", said(page))
                if how == "額度已滿":
                    ok(total(page) == str(n) and len(names(page)) == mine and page.locator("#favorites-grid .favorited").count() == mine and stored(page) == before,
                       where + " 總數、卡片、資料都沒變", [total(page), names(page)])
                    ok(page.locator("#fav-drawer-clear").is_visible() and page.locator("#fav-clear-all").is_visible() == (lang == "zh"), where + " 清空鈕還在")
                    ok(page.evaluate("document.querySelector('#fav-drawer').contains(document.activeElement)"), where + " 焦點留在抽屜裡")
                    toast_fits(page, where)
                    shot(page, f"unsaved-drawer-{lang}-{i}-360.png")
                elif how == "正常":
                    left = {"取消": n - 1, "清空一個工具": n - mine, "清空全部": 0}[what]
                    ok(total(page) == str(left), where + " 總數", total(page))
                page.context.close()

        # 看著另一個工具時清空全部失敗，留在原本看的工具
        if lang == "zh":
            page = site.open(url, 360, store)
            page.on("dialog", lambda d: d.accept())
            open_drawer(page)
            page.click('[data-fav-switch="baby"]')
            page.evaluate("Storage.prototype.setItem = ((set) => function (k, v) { if (k === 'ng_favorites_baby') throw new DOMException('full', 'QuotaExceededError'); set.call(this, k, v); })(Storage.prototype.setItem); 0;")
            page.click("#fav-clear-all")
            ok(said(page) == msg["clear"] and total(page) == str(len(store["baby"])) and len(names(page)) == len(store["baby"]), "清空全部只成功一部分", [said(page), total(page), names(page)])
            page.context.close()

    # 英文工具自己的結果卡訊息寫在 js/chinese-name.js，和抽屜的要一樣
    js = (ROOT / "js/chinese-name.js").read_text(encoding="utf-8")
    for kind in ("save", "remove"):
        ok(all(json.dumps(x) in js for x in UNSAVED["en"][kind].split("\n")), f"英文工具的{kind}訊息和這裡一致")


def part_lang(site):
    """瀏覽器翻譯可能在頁面載入後改掉 <html lang>。改掉後走一遍流程，介面文字要和沒改時完全相同。"""
    said = lambda page: page.locator("#ng-toast").text_content()

    def walk(key, url, lang):
        store = {"pen": favs("pen"), "baby": favs("baby"), "novel": favs("novel"), "chinese": [dict(favs("chinese", 1)[0], fullName="江雅文", name="江雅文")]}
        page = site.open(url, 375, store, seen=False)
        page.set_default_timeout(5000)
        if lang:
            page.evaluate("(l) => { document.documentElement.lang = l; }", lang)
        got, asked = {}, []

        def confirm(d):
            asked.append(d.message)
            d.accept()

        page.on("dialog", confirm)
        if key == "chinese":
            page.fill("#first-name", "Emma")
        page.click("#btn-generate")
        fav = page.locator("#candidate-grid [data-fav-id]")
        fav.first.wait_for()
        page.click("#btn-more" if key == "chinese" else "#btn-regenerate")
        actions = page.locator("#candidate-grid .candidate-actions").first.locator("button")
        got["候選卡按鈕"] = actions.all_inner_texts()
        fav.first.click()
        got["收藏"] = [fav.first.inner_text(), said(page), total(page), page.locator("#fav-open").get_attribute("aria-label")]
        open_drawer(page)
        got["抽屜"] = [page.locator("#fav-drawer-title").inner_text(), page.locator("#fav-storage-warning").inner_text(), chips(page),
                     page.locator("#favorites-grid .candidate-actions").first.locator("button").all_inner_texts(),
                     page.locator("#fav-drawer-clear").inner_text(), page.locator("#fav-clear-all").text_content()]
        page.locator("#favorites-grid [data-fav-id]").first.click()
        got["取消收藏"] = [said(page), fav.first.inner_text(), total(page)]
        page.click("#fav-drawer-clear")
        got["清空這個工具"] = [said(page), total(page)]
        if key == "pen":
            page.click('[data-fav-switch="baby"]')
            got["跨工具說明"] = page.locator("#fav-drawer-cross-note").inner_text()
            page.click("#fav-clear-all")
            got["清空全部"] = [said(page), total(page)]
        got["確認訊息"] = asked
        got["剩下的收藏"] = page.evaluate("['pen', 'baby', 'novel', 'chinese'].map((k) => JSON.parse(localStorage['ng_favorites_' + k] || '[]').length)")
        page.context.close()
        return got

    chinese = next(t for t in ALL_TOOLS if t["favKey"] == "chinese")
    for key, url, words, left in [("chinese", chinese["url"], ["Save", "Saved", "Share", "Name saved"], [4, 2, 1, 0]), ("pen", URL["pen"], ["收藏", "已收藏", "分享", "已加入收藏"], [0, 0, 0, 1])]:
        base = walk(key, url, None)
        buttons, saved = base["候選卡按鈕"], base["收藏"]
        ok(words[0] in buttons and words[2] in buttons and [saved[0], saved[1]] == [words[1], words[3]] and base["剩下的收藏"] == left, f"{url} 沒改 lang 時的文字與收藏", base)
        for lang in ("ja", "zh-TW", "en"):
            try:
                got = walk(key, url, lang)
            except Exception as e:
                ok(False, f"{url} lang 改成 {lang}，流程走不完", str(e).splitlines()[0])
                continue
            for step in base:
                ok(got[step] == base[step], f"{url} lang 改成 {lang}，{step}", got[step])
            ok(not re.search(r"\[\w+\]", json.dumps(got, ensure_ascii=False)), f"{url} lang 改成 {lang}，沒有方括號代號")


def part_notrans(site):
    """名字與讀音要標 translate="no"，瀏覽器翻譯頁面時才不會被改掉；其他文字不能標，否則翻譯不到。"""
    keep = ".candidate-name, .candidate-pinyin, .candidate-kk"
    chinese = keep + ", .cng-simplified, .cng-card [lang^=zh], .cng-guide [lang^=zh], .cng-facts > .cng-row:last-child dd span:not(.cng-place):not(:has(span))"
    nt = keep + ", [lang=ja], [lang=ko], .nt-cell-char, .nt-cell-text, .nt-cell-roman, .nt-char-glyph, .nt-reading-one, .nt-reading .option-btn"
    # 標了不翻譯的元素如果不是上面這些，就是誤標
    look = """([box, keep]) => {
        const all = [...document.querySelectorAll(box + ' *')].filter((e) => e.textContent.trim());
        const want = all.filter((e) => e.matches(keep));
        const say = (e) => (e.className || e.tagName) + ':' + e.textContent.trim().slice(0, 20);
        return { n: want.length, miss: want.filter((e) => e.translate).map(say),
            wrong: all.filter((e) => e.getAttribute('translate') === 'no' && !e.matches(keep)).map(say),
            open: all.filter((e) => e.matches('.candidate-meaning, .candidate-tag, .icon-btn:not(.pet-char-chip), .cng-label, .cng-place, .nt-card-title, .nt-reading-label, h2, h3:not(.candidate-name)') && !e.translate).map(say) };
    }"""

    def check(page, where, box, sel, least):
        got = page.evaluate(look, [box, sel])
        ok(got["n"] >= least and not (got["miss"] or got["wrong"] or got["open"]), f"{where} 只有名字與讀音標了不翻譯", got)

    def link(url, **c):
        return url + "?shared=" + quote(base64.b64encode(json.dumps(c, ensure_ascii=False).encode()).decode(), safe="")

    py = {"pinyin": "Shěn Zhīyǎ", "wadeGiles": "Shen Chih Ya", "meaningSummary": "知：明白\n雅：高雅", "matchedTags": ["文雅"]}
    # 工具：網址、分享的名字、要標的元素、說明區至少幾個（沒有範例卡的是 0）
    tools = {
        "baby": (URL["baby"], {"fullName": "沈知雅", "name": "知雅", **py}, keep, 8),
        "novel": (URL["novel"], {"fullName": "沈知雅", "name": "知雅", **py}, keep, 12),
        "english": (URL["english"], {"fullName": "Emma", "name": "Emma"}, keep, 14),
        "pet": (URL["pet"], {"fullName": "麻糬", "name": "麻糬"}, keep + ", .pet-char-chip", 0),
        "pen": (URL["pen"], {"name": "月見草"}, keep, 14),
        "chinese": (next(t["url"] for t in ALL_TOOLS if t["favKey"] == "chinese"), {"name": "宋嘉瑋"}, chinese, 32),
    }
    for key, (url, name, sel, guide) in tools.items():
        page = site.open(link(url, id=key + "-new", tool=key, **name))
        page.wait_for_selector("#shared-section .candidate-card")
        # 寵物沒有讀音，只有名字
        check(page, key + " 分享檢視", "#shared-section", sel, 1 if key == "pet" else 2)
        if guide:
            check(page, key + " 說明區", ".tool-guide", sel, guide)
        page.context.close()

        page = site.open(url, store={"baby": [{**favs("baby", 1)[0], **py}]})
        if key == "chinese":
            page.fill("#first-name", "Emma")
        if key in ("baby", "novel"):
            page.click("#btn-next")
        if key == "novel":
            page.click('[data-field="style"] [data-value="modern"]')
        page.click("#btn-generate")
        page.wait_for_selector("#candidate-grid .candidate-card")
        cards = page.locator("#candidate-grid .candidate-card").count()
        check(page, key + " 結果", "#candidate-grid", sel, cards if key == "pet" else cards + 1)
        page.locator("#candidate-grid [data-fav-id]").first.click()
        open_drawer(page)
        check(page, key + " 收藏抽屜", "#fav-drawer", sel, 1)
        if page.locator('[data-fav-switch="baby"]').is_visible():
            page.click('[data-fav-switch="baby"]')
            check(page, key + " 抽屜切到寶寶取名", "#fav-drawer", sel, 2)
        page.context.close()

    page = site.open("/name-translate/")
    check(page, "日韓文翻譯 說明區", ".tool-guide", nt, 60)
    page.fill("#nt-surname", "曾")
    page.fill("#nt-given", "樂")
    page.click("#btn-translate")
    page.wait_for_selector("#nt-chars .nt-char")
    check(page, "日韓文翻譯 結果", "#nt-results", nt, 20)
    page.locator("#nt-chars").get_by_role("button", name="ㄩㄝˋ", exact=True).click()
    check(page, "日韓文翻譯 逐字讀音", "#nt-chars", nt, 8)
    # 「切換後，照中文發音是 …」這一句：讀音都有標，句子本身沒有標
    got = page.evaluate("(() => { const p = document.querySelector('#nt-switch-note'); return [p.translate, [...p.children].map((e) => e.translate)]; })()")
    ok(got[0] and len(got[1]) >= 4 and not any(got[1]), "日韓文翻譯 切換提示", got)
    page.context.close()

    # 排行表：200 個名字都要標（先顯示 30 名，展開後 100 名），排名、人數、欄名不能標
    page = site.open("/common-name/")
    shown = lambda: page.evaluate("[...document.querySelectorAll('.cn-name-btn')].filter((b) => b.getClientRects().length && b.translate === false).length")
    check(page, "菜市場名 排行表", "#cn-ranking", ".cn-name-btn", 200)
    ok(shown() == 60, "菜市場名 排行表 前 30 名看得到的名字都有標", shown())
    page.click("#cn-rank-toggle")
    ok(shown() == 200, "菜市場名 排行表 展開後 100 名的名字都有標", shown())
    page.context.close()

    page = site.open("/common-name/#q=宜婷&h=1")
    page.wait_for_selector("#cn-cards .cn-homo-link")
    cn = ".cn-char-glyph, .cn-char-names, .cn-homo-link, .cn-homo-link *"
    check(page, "菜市場名 結果", "#cn-result", cn, 5)
    ok(page.locator("#cn-cards .cn-lead").first.evaluate("(e) => e.translate"), "菜市場名 結論句沒有被標")
    page.context.close()


def part_early(site):
    """字庫（/data/ 底下的檔案）先扣住不給，收藏要照常能用；再放行或讓它失敗。"""
    for key in KEYS:
        other = KEYS[0] if key != KEYS[0] else KEYS[1]
        for fail in (False, True):
            where = f"{key} 字庫" + ("載入失敗" if fail else "延遲")
            held = []
            store = {key: favs(key), other: favs(other)}
            n = len(store[key]) + len(store[other])
            path = URL[key]
            shared = key in ("baby", "novel")
            if shared:  # 分享的就是已收藏的那一筆，字庫載完後卡片要顯示「已收藏」
                path += "?shared=" + quote(base64.b64encode(json.dumps(store[key][-1], ensure_ascii=False).encode()).decode(), safe="")
            page = site.open(path, 375, store, route=lambda ctx: ctx.route(BASE + "/data/**", lambda r: held.append(r)), expect_fail=fail)
            ok(len(held) > 0, where + " 確實扣住字庫")
            ok(total(page) == str(n), where + " 載入前數字正確", total(page))
            open_drawer(page)
            ok(names(page) == [f["fullName"] for f in reversed(store[key])], where + " 載入前能打開", names(page))
            if fail:
                for r in list(held):
                    r.abort()
                page.wait_for_timeout(300)
            card = page.locator("#favorites-grid .candidate-card").first
            card.get_by_role("button", name="複製", exact=True).click()
            ok(page.evaluate("navigator.clipboard.readText()") == store[key][-1]["fullName"], where + " 複製")
            card.get_by_role("button", name="分享", exact=True).click()
            ok(urlparse(page.evaluate("navigator.clipboard.readText()")).path == URL[key], where + " 分享")
            page.click(f'[data-fav-switch="{other}"]')
            ok(len(names(page)) == len(store[other]), where + " 切換")
            page.locator("#favorites-grid [data-fav-id]").first.click()
            ok(total(page) == str(n - 1), where + " 取消一筆", total(page))
            page.once("dialog", lambda d: d.accept())
            if page.locator("#fav-drawer-clear").is_visible():
                page.click("#fav-drawer-clear")
            ok(total(page) == str(len(store[key])), where + " 清空這個工具", total(page))
            if not fail:
                for _ in range(20):
                    while held:
                        serve(held.pop())
                    page.wait_for_timeout(100)
                ok(page.locator("#fav-drawer").is_visible() and total(page) == str(len(store[key])), where + " 載完後抽屜仍開著、數字不變")
                page.click("#fav-drawer-close")
                if shared:
                    b = page.locator("#shared-section [data-fav-id]").first
                    ok(b.inner_text() == "已收藏", where + " 載完後結果卡是已收藏", b.inner_text())
                    b.click()
                else:
                    page.click("#btn-generate")
                    b = page.locator("#candidate-grid [data-fav-id]").first
                    b.click()
                    ok(b.inner_text() == "已收藏", where + " 載完後結果卡能收藏", b.inner_text())
                want = len(store[key]) + (-1 if shared else 1)
                ok(total(page) == str(want), where + " 結果卡和總數同步", total(page))
                open_drawer(page)
                ok(len(names(page)) == want, where + " 結果卡和抽屜同步，沒有重複綁定", names(page))
            else:
                page.click("#fav-drawer-close")
                settle(page)
                ok(not page.locator("#fav-drawer").is_visible(), where + " 能關閉")
            page.context.close()


def part_others(site):
    js = (ROOT / "js/shared.js").read_text(encoding="utf-8")
    block = js[js.index("const FAV_TOOLS = {"):js.index("const favState")]
    ok(re.findall(r"^    (\w+): \{$", block, re.M) == [t["favKey"] for t in ALL_TOOLS], "FAV_TOOLS 與 tools.json 的 favKey 一致")
    ok(re.findall(r'label: "(.+?)"', block) == [t["favLabel"] for t in ALL_TOOLS], "FAV_TOOLS 與 tools.json 的名稱一致")
    # 逐個工具比語言與網址；FAV_TOOLS 和 tools.json 一樣，沒填 lang 就是中文
    entries = dict(re.findall(r"^    (\w+): \{$(.*?)^    \},$", block, re.M | re.S))
    langs = {k: (re.findall(r'^      lang: "(.+?)"', v, re.M) or ["zh"])[0] for k, v in entries.items()}
    ok(langs == {t["favKey"]: t.get("lang", "zh") for t in ALL_TOOLS}, "FAV_TOOLS 與 tools.json 的語言一致", langs)
    dirs = {k: re.findall(r'^      dir: "(.+?)"', v, re.M) for k, v in entries.items()}
    ok(dirs == {t["favKey"]: [t["url"].strip("/")] for t in ALL_TOOLS}, "FAV_TOOLS 的 dir 與 tools.json 的網址一致", dirs)
    old = [str(p.relative_to(ROOT)) for d in ("css", "js", "partials") for p in (ROOT / d).rglob("*") if p.is_file() and re.search(r"fav-tab|favTab", p.read_text(encoding="utf-8"))]
    ok(not old, "沒有殘留舊標籤程式", old)
    pages = ["/common-name/", "/name-translate/", "/", "/faq", "/privacy", "/articles/"] + ["/articles/" + p.stem for p in sorted((ROOT / "articles").glob("*.html"))[:60:6] if p.stem != "index"]
    for path in pages:
        for width in (375, 1280):
            page = site.open(path, width, {k: favs(k) for k in KEYS})
            ok(page.locator("#fav-open, .fav-drawer").count() == 0 and "我的收藏" not in page.locator("body").inner_text().replace("「我的收藏」", ""), f"{path} {width} 沒有收藏按鈕")
            if page.locator(".back-to-top").count():
                got = page.evaluate("getComputedStyle(document.querySelector('.back-to-top')).bottom + ' ' + getComputedStyle(document.body).paddingBottom")
                ok(got == "16px 0px", f"{path} {width} 回到最上方與底部留白維持原樣", got)
            page.context.close()


def part_stats(site):
    """每個工具頁和幾個一般頁面：本機與其他網域完全不請求 Google；正式網域載入 gtag.js 並送出 page_view。"""
    pages = [t["url"] for t in json.loads((ROOT / "data/tools.json").read_text(encoding="utf-8"))["tools"] if t.get("lang", "zh") == "zh"] + ["/", "/about", "/privacy", "/articles/"]
    prod = "https://getnamechop.com"
    # 其他網域的解析全部關掉：就算漏攔，也連不到正式網站或統計主機
    browser = site.browser.browser_type.launch(args=["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE www.googletagmanager.com"])
    cases = [(BASE, p) for p in pages] + [("http://localhost:9", "/"), ("https://getnamechop.com.example.com", "/"), ("https://xgetnamechop.com", "/")]
    cases += [(prod, p) for p in pages] + [("https://www.getnamechop.com", "/")]
    for origin, path in cases:
        where, seen = origin + path, []
        real = origin in (prod, "https://www.getnamechop.com")
        ctx = browser.new_context()

        def outside(route):
            url = urlparse(route.request.url)
            if real and url.hostname == "www.googletagmanager.com" and url.path == "/gtag/js":
                route.continue_()
            else:
                route.fulfill(status=204)

        ctx.route("**/*", outside)
        ctx.route(origin + "/**", serve)
        ctx.on("request", lambda r: seen.append(r.url) if re.search(r"googletagmanager|google-analytics|/collect", r.url) else None)
        page = ctx.new_page()
        page.on("pageerror", lambda e: ok(False, where + " 程式錯誤", str(e)))
        page.goto(origin + path, wait_until="load")
        views = lambda: [u for u in seen if "google-analytics.com/g/collect" in u and "en=page_view" in u]
        for _ in range(100 if real else 7):
            if views():
                break
            page.wait_for_timeout(100)
        if real:
            ok([u for u in seen if "/gtag/js" in u] == ["https://www.googletagmanager.com/gtag/js?id=G-KYNZ1KG69R"], where + " 載入一次 gtag.js", seen)
            q = parse_qs(urlparse(views()[0]).query) if views() else {}
            ok(len(views()) == 1 and q.get("tid") == ["G-KYNZ1KG69R"] and q.get("dl") == [where], where + " 送出一次 page_view", [q.get("tid"), q.get("dl"), len(views())])
        else:
            page.evaluate("gtag('event', 'test')")
            page.wait_for_timeout(200)
            ok(seen == [], where + " 不請求統計，gtag 可以照常呼叫", seen)
        ctx.close()
    browser.close()


def shots(site):
    out = Path(OPT["shots"])
    out.mkdir(parents=True, exist_ok=True)
    store = {"pen": favs("pen"), "baby": favs("baby"), "english": favs("english")[:1]}
    page, _ = candidate_page(site, "pen", 375, store)
    page.locator("#candidate-grid").evaluate("(e) => window.scrollTo({ top: e.getBoundingClientRect().top + scrollY - 20, behavior: 'instant' })")
    page.wait_for_timeout(300)
    shot(page, "m375-1-closed.png")
    open_drawer(page)
    shot(page, "m375-2-open.png")
    page.click('[data-fav-switch="baby"]')
    shot(page, "m375-3-switched.png")
    page.context.close()
    page = site.open(URL["pen"], 375, {k: favs(k) for k in KEYS})
    scroll_bottom(page)
    shot(page, "m375-5-page-bottom.png")
    open_drawer(page)
    shot(page, "m375-4-five-tools.png")
    page.evaluate("document.querySelector('.fav-drawer-body').scrollTop = 99999")
    shot(page, "m375-6-clear-all.png")
    page.context.close()
    page, _ = candidate_page(site, "pen", 1280, store)
    page.wait_for_timeout(300)
    shot(page, "d1280-1-closed.png")
    open_drawer(page)
    shot(page, "d1280-2-open.png")
    page.evaluate("document.querySelector('.fav-drawer-body').scrollTop = 99999")
    shot(page, "d1280-3-clear-all.png")
    page.context.close()


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    part = OPT.get("part")
    if part and part not in PARTS:
        print("沒有這個段落：" + part)
        return 1
    if not part:
        # layout 最久，依工具拆開跑
        runs = [("layout " + k, ["--part=layout", "--tool=" + k]) for k in KEYS] + [(p, ["--part=" + p]) for p in PARTS if p != "layout"]
        def run(item):
            out = subprocess.run([sys.executable, "-X", "utf8", __file__] + item[1] + sys.argv[1:], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8")
            return item[0], out

        bad = []
        with ThreadPoolExecutor(6) as pool:
            for p, out in pool.map(run, runs):
                print(f"## {p}\n{out.stdout.strip()}")
                if out.returncode:
                    bad.append(p)
        print("有段落不符：" + "、".join(bad) if bad else "全部段落通過")
        return 1 if bad else 0
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        browser = p.chromium.launch()
        site = Site(browser)
        globals()["part_" + part](site)
        if part == "switch" and OPT.get("shots"):
            shots(site)
        browser.close()
    print(f"{part}：檢查 {ok.n} 項，{len(ok.bad)} 項不符")
    return 1 if ok.bad else 0


if __name__ == "__main__":
    sys.exit(main())
