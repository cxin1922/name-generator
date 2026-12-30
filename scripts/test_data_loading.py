#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
寶寶取名、小說角色取名、英文名字產生器三頁「名字資料載入中／載入失敗／重新載入」的自動測試
（2026-12-30，需要 Python 版 Playwright 與 Chromium）。

用法（從專案根目錄執行，不用開伺服器）：
    python -X utf8 scripts/test_data_loading.py                          # 平行跑完三頁全部段落
    python -X utf8 scripts/test_data_loading.py --tool=baby --part=slow  # 只跑一頁的一段
    其他參數：--shots=資料夾（另存 360 與 1280 寬的載入中、載入失敗截圖）；--root=資料夾（改測另一份網站檔案）

段落：
    slow    延遲載入：按鈕停用與文字、期間填的內容會記到並影響產生結果、載完可用、360 寬不超出
    scroll  載入中往下捲並填寫（含輸入法選字中），載完後捲動位置、焦點、選字不變；還原結果與分享內容仍捲回頂端
    fail    HTTP 500：常駐說明、重試中、重試又失敗、重試成功、已填內容保留、只重抓失敗的檔案、不捲動
    timeout 一直沒回應：逾時後顯示失敗並可重試。把 15 秒的計時器換成 0.3 秒，並確認正式常數是 15 秒
    share   載入中開分享連結；載入失敗後重試再還原分享連結；上一頁
    reload  結果頁重新整理（?step=result）、上一頁下一頁、失敗後重試還原、載入期間重填、還沒載完就重新整理
    reset   載入中與載入失敗時按「全部清空」「清除此頁」
任何一項不符就印出來並以結束碼 1 結束。
"""
import base64
import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote, unquote, urlparse

OPT = dict(a[2:].split("=", 1) for a in sys.argv[1:] if a.startswith("--") and "=" in a)
ROOT = Path(OPT.get("root") or Path(__file__).resolve().parent.parent)
PARTS = ["slow", "scroll", "fail", "timeout", "share", "reload", "reset"]
BASE = "http://127.0.0.1:9"  # 只是名義上的網址，內容由 serve() 從檔案供應
WAIT = 4000

LOADING = "名字資料載入中…"
FAILED = "名字資料載入失敗，請檢查網路後重試。"
AGAIN = "還是載入失敗，請檢查網路後再試一次"

# btn：載入期間要停用的按鈕；main：最主要的那個資料檔。名字都是虛構的。
TOOLS = {
    "baby": {"url": "/baby-name/", "btn": "#btn-next", "label": "下一步", "ready": "名字資料載入好了，可以繼續填寫",
             "main": "chars-base.json", "input": "#surname-custom",
             "share": {"id": "baby-江永澄-1", "tool": "baby", "fullName": "江永澄", "surname": "江", "givenName": "永澄",
                       "pinyin": "", "wadeGiles": "", "meaningSummary": "永：長久", "matchedTags": []}},
    "novel": {"url": "/novel-name/", "btn": "#btn-next", "label": "下一步", "ready": "名字資料載入好了，可以繼續填寫",
              "main": "chars-base.json", "input": "#novel-surname-custom",
              "share": {"id": "novel-沈知雅-1", "tool": "novel", "fullName": "沈知雅", "surname": "沈", "givenName": "知雅",
                        "pinyin": "", "wadeGiles": "", "meaningSummary": "知：明白", "matchedTags": []}},
    "english": {"url": "/english-name/", "btn": "#btn-generate", "label": "產生英文名字", "ready": "名字資料載入好了，可以產生名字",
                "main": "english-names.json", "input": "#zh-name-input",
                "share": {"id": "english-Emma", "tool": "english", "name": "Emma", "fullName": "Emma"}},
}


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


class Tab:
    """一個全新的瀏覽器設定檔。mode 決定 /data/ 底下的檔案怎麼回：ok 照給、hold 先扣住、500 回錯誤；bad 只讓指定的檔案出錯。"""

    def __init__(self, browser, tool, part, mode, query="", width=375, init="", bad=None):
        self.t = TOOLS[tool]
        self.tool = tool
        self.where = f"{tool} {part}"
        self.mode = mode
        self.bad = bad
        self.held = []
        self.asked = []
        self.dialogs = []
        ctx = browser.new_context(viewport={"width": width, "height": 640 if width == 360 else 800})
        ctx.route(lambda u: not u.startswith(BASE), lambda r: r.abort())
        ctx.route(BASE + "/**", serve)
        ctx.route(BASE + "/data/**", self.data)
        ctx.add_init_script("localStorage.setItem('ng_fav_warning_seen', '1');" + init)
        self.p = ctx.new_page()
        self.p.set_default_timeout(WAIT)
        self.p.on("pageerror", lambda e: ok(False, self.where + " 程式錯誤", str(e)))
        self.p.on("console", lambda m: m.type == "error" and "Failed to load resource" not in m.text and "ERR_FAILED" not in m.text
                  and ok(False, self.where + " console 錯誤", m.text))
        self.p.on("dialog", lambda d: (self.dialogs.append(d.message), d.accept()))
        self.p.goto(BASE + self.t["url"] + query, wait_until="load")
        self.p.wait_for_timeout(100)

    def data(self, route):
        name = route.request.url.split("/")[-1]
        self.asked.append(name)
        if self.mode == "hold":
            self.held.append(route)
        elif self.mode == "500" and (not self.bad or name in self.bad):
            route.fulfill(status=500, body="error")
        else:
            serve(route)

    def release(self, mode="ok"):
        """放行扣住的檔案，之後的請求照 mode 處理。"""
        self.mode = mode
        while self.held:
            route = self.held.pop(0)
            try:
                self.data(route)
            except Exception:
                pass  # 頁面已經重新整理，舊的請求不存在了

    def drop(self, routes):
        """放掉不再需要的請求（頁面已經逾時或重新整理），不然關閉時 Playwright 會印一堆錯誤。"""
        for route in routes:
            try:
                route.abort()
            except Exception:
                pass

    def reload(self, mode):
        self.mode = mode
        old, self.held = self.held, []
        self.p.reload(wait_until="load")
        self.drop(old)
        self.p.wait_for_timeout(100)

    def text(self, sel):
        return self.p.locator(sel).inner_text() if self.p.locator(sel).count() else "（沒有這個元素）"

    def sees(self, sel):
        return self.p.locator(sel).is_visible()

    def until(self, js, what):
        try:
            self.p.wait_for_function(js, timeout=WAIT)
            ok(True, "")
        except Exception:
            ok(False, f"{self.where} 等不到：{what}")

    def is_loading(self, when):
        b = self.p.locator(self.t["btn"])
        ok(b.is_disabled() and b.text_content() == LOADING, f"{self.where} {when}按鈕停用並寫出載入中", (b.is_disabled(), b.text_content()))
        ok(not self.sees("#data-error"), f"{self.where} {when}沒有失敗說明")

    def wait_ready(self, when=""):
        """等載入成功後的整套流程跑完（瀏覽紀錄寫好）。"""
        self.until("history.state && history.state.ngView && !document.querySelector('%s').disabled" % self.t["btn"], when + "載入完成")
        b = self.p.locator(self.t["btn"])
        ok(b.text_content() == self.t["label"], f"{self.where} {when}載完恢復按鈕文字", b.text_content())
        ok(not self.sees("#data-error"), f"{self.where} {when}載完沒有失敗說明")

    def wait_failed(self, when=""):
        self.until("(document.querySelector('#data-error') || {hidden: true}).hidden === false", when + "載入失敗說明")
        b = self.p.locator(self.t["btn"])
        ok(self.text("#data-error") == FAILED + " 重新載入", f"{self.where} {when}失敗說明文字", self.text("#data-error"))
        ok(b.is_disabled() and b.text_content() == self.t["label"], f"{self.where} {when}失敗時按鈕停用、文字恢復", (b.is_disabled(), b.text_content()))

    def toast(self, text):
        self.until("(document.querySelector('#ng-toast.show') || {}).textContent === " + json.dumps(text), "提示「" + text + "」")

    def retry(self):
        self.p.locator("#btn-retry-data").click()

    # ---- 表單
    def pick(self, field, value):
        self.p.locator(f'[data-field="{field}"] [data-value="{value}"]').click()

    def fill(self):
        """第 1 頁每一種欄位都填。"""
        p = self.p
        if self.tool == "english":
            p.locator('#gender-row [data-value="male"]').click()
            p.locator('#letter-row [data-value="T"]').click()
            p.fill("#zh-name-input", "雅婷")
            return
        self.pick("gender", "male")
        self.pick("surnameMode", "custom")
        p.fill(self.t["input"], "陳")
        if self.tool == "baby":
            p.check("#generation-toggle")
            p.fill("#generation-char", "家")
            p.select_option("#birth-month", "5")

    def shown(self):
        """畫面上看得到的第 1 頁內容。"""
        return self.p.evaluate("""() => {
            const on = [...document.querySelectorAll('#step-1 .option-btn.active, #gender-row .active, #letter-row .active')].map((b) => b.dataset.value);
            const v = (s) => { const e = document.querySelector(s); return !e ? null : e.type === 'checkbox' ? e.checked : e.hidden ? '' : e.value; };
            return JSON.stringify([on, ...['#surname-custom', '#generation-toggle', '#generation-char', '#birth-month', '#novel-surname-custom', '#zh-name-input'].map(v)]);
        }""")

    WANT = {
        "baby": '[["custom","2","male"],"陳",true,"家","5",null,null]',
        "novel": '[["male","custom"],null,null,null,null,"陳",null]',
        "english": '[["male","T"],null,null,null,null,null,"雅婷"]',
    }
    EMPTY = {
        "baby": '[["random","2","unisex"],"",false,"","",null,null]',
        "novel": '[["unisex","random"],null,null,null,null,"",null]',
        "english": '[["any"],null,null,null,null,null,""]',
    }

    def is_filled(self, when):
        ok(self.shown() == self.WANT[self.tool], f"{self.where} {when}填的內容還在", self.shown())

    def is_empty(self, when):
        ok(self.shown() == self.EMPTY[self.tool], f"{self.where} {when}表單是預設值", self.shown())

    def names(self, grid="#candidate-grid"):
        return self.p.locator(grid + " .candidate-name").all_inner_texts()

    def generate(self):
        """從第 1 頁走到結果。"""
        if self.tool != "english":
            self.p.locator("#btn-next").click()
            if self.tool == "novel":
                self.pick("style", "modern")
        self.p.locator("#btn-generate").click()
        self.p.locator("#result-section").wait_for(state="visible")
        ok(len(self.names()) == 5, self.where + " 產生 5 個名字", self.names())

    def uses_filled(self, when):
        """結果真的用到填的條件：看得到的看名字，看不到的看產生時存下的條件。"""
        names = self.names()
        state = self.p.evaluate("JSON.parse(sessionStorage.getItem('ng_session_%s_' + history.state.ngSid)).state" % self.tool)
        if self.tool == "english":
            tags = self.p.locator("#candidate-grid .candidate-tag").all_inner_texts()
            ok(any(n[0] == "T" for n in names) and "符合你選的字母" in tags and any(t.startswith("對到：") for t in tags), f"{self.where} {when}結果用到字母與中文名字", (names, tags))
            ok(state == {"gender": "male", "letters": ["T"], "zhName": "雅婷"}, f"{self.where} {when}條件都有記到", state)
            return
        ok(all(n[0] == "陳" for n in names), f"{self.where} {when}結果用到自訂姓氏", names)
        ok(state["gender"] == "male", f"{self.where} {when}性別有記到", state)
        if self.tool == "baby":
            ok(all("家" in n[1:] for n in names), f"{self.where} {when}結果用到固定字輩", names)
            ok(state["birthMonth"] == "5", f"{self.where} {when}月份有記到", state)

    def view(self):
        return self.p.evaluate("""() => { const v = (s) => { const e = document.querySelector(s); return !!e && e.getClientRects().length > 0; };
            return v('#result-section') ? 'result' : v('#shared-section') && !document.querySelector('.is-collapsing') ? 'shared' : v('#step-2') ? 'step2' : v('.form-card') ? 'step1' : '?'; }""")

    def is_view(self, view, when):
        for _ in range(20):
            if self.view() == view:
                break
            self.p.wait_for_timeout(100)
        ok(self.view() == view, f"{self.where} {when}畫面是 {view}", self.view())

    def fits(self, sel, when):
        """按鈕文字、說明沒有超出畫面或自己的框。"""
        r = self.p.evaluate("""(s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(), c = document.querySelector('.form-card').getBoundingClientRect();
            return [document.documentElement.scrollWidth <= innerWidth, b.width > 0 && b.left >= c.left && b.right <= c.right, e.scrollWidth <= Math.ceil(b.width)]; }""", sel)
        ok(r == [True, True, True], f"{self.where} {when} 360 寬不超出", r)

    def close(self):
        self.drop(self.held)
        self.p.context.close()


def share_query(tool):
    return "?shared=" + quote(base64.b64encode(json.dumps(TOOLS[tool]["share"], ensure_ascii=False).encode()).decode(), safe="")


def part_slow(browser, tool):
    tab = Tab(browser, tool, "slow", "hold", width=360)
    tab.is_loading("載入中")
    tab.fits(tab.t["btn"], "載入中按鈕")
    tab.is_empty("剛打開時")
    tab.fill()
    navs = []
    tab.p.on("framenavigated", lambda f: navs.append(f.url))
    tab.p.locator(tab.t["input"]).press("Enter")
    tab.p.wait_for_timeout(200)
    ok(not navs and tab.view() == "step1", tab.where + " 載入中按 Enter 不會換頁", navs)
    tab.is_filled("載入中")
    tab.is_loading("填完後")
    tab.release()
    tab.wait_ready()
    tab.is_filled("載完後")
    if tool == "baby":
        ok(tab.p.locator("#zodiac option").count() == 13, tab.where + " 生肖選項載完補上，沒有重複", tab.p.locator("#zodiac option").count())
        ok("（" in tab.p.locator("#birth-month option:checked").text_content(), tab.where + " 月份說明載完補上")
    tab.generate()
    tab.uses_filled("載入中")
    if tool == "novel":
        tab.p.locator("#btn-edit-form").click()
        tab.p.locator("#btn-next").click()
        ok(tab.p.locator("#personality-row .option-btn").count() == 16, tab.where + " 性格標籤載完補上")
    tab.close()

    if tool == "english":  # 名單好了、讀音還沒好：按下去要看得出在等
        tab = Tab(browser, tool, "slow 讀音", "ok")
        tab.wait_ready()
        tab.mode = "hold"
        tab.fill()
        tab.p.locator("#btn-generate").click()
        tab.p.wait_for_timeout(200)
        tab.is_loading("等讀音時")
        tab.release()
        tab.is_view("result", "讀音載完後")
        tab.uses_filled("等讀音")
        tab.p.locator("#btn-edit-form").click()
        tab.is_view("step1", "修改條件後")
        tab.wait_ready("修改條件後")
        tab.close()


def part_scroll(browser, tool):
    last = "#generation-char" if tool == "baby" else TOOLS[tool]["input"]
    watch = "window.__ends = 0; document.addEventListener('compositionend', () => { __ends += 1; }, true);"
    spot = """() => { const e = document.activeElement; return [Math.round(scrollY), e.id, e.value, e.selectionStart]; }"""

    def go_down(tab, sel=".form-nav"):
        tab.p.evaluate("(s) => { document.querySelector(s).scrollIntoView({ block: 'center', behavior: 'instant' }); }", sel)
        tab.p.wait_for_timeout(100)
        ok(tab.p.evaluate("scrollY") > 100, tab.where + " 載入中有往下捲", tab.p.evaluate("scrollY"))

    def compose(tab, text):
        cdp = tab.p.context.new_cdp_session(tab.p)
        cdp.send("Input.imeSetComposition", {"text": text, "selectionStart": len(text), "selectionEnd": len(text)})
        return cdp

    def still(tab, before, when):
        tab.p.wait_for_timeout(900)  # 平滑捲動跑完的時間
        now = tab.p.evaluate(spot)
        ok(now == before, f"{tab.where} {when}捲動位置、焦點、已打的字不變", (before, now))

    # 第一次載入，已經打好字
    tab = Tab(browser, tool, "scroll", "hold", width=360)
    tab.fill()
    go_down(tab)
    tab.p.evaluate("(s) => document.querySelector(s).focus({ preventScroll: true })", last)
    before = tab.p.evaluate(spot)
    tab.release()
    tab.wait_ready()
    still(tab, before, "載完後")
    if tool != "english":
        tab.p.locator("#btn-next").click()
        tab.p.wait_for_timeout(900)
        ok(tab.p.evaluate("scrollY") == 0, tab.where + " 按下一步仍捲回頂端", tab.p.evaluate("scrollY"))
        go_down(tab)
        tab.reload("hold")  # 停在第 2 頁重新整理
        go_down(tab)
        tab.release()
        tab.is_view("step2", "第 2 頁重新整理後")
        tab.p.wait_for_timeout(900)
        # 第 2 頁比較短，捲動位置可能被頁面高度往上推，所以只看有沒有回到頂端
        ok(tab.p.evaluate("scrollY") > 100, tab.where + " 還原第 2 頁不捲回頂端", tab.p.evaluate("scrollY"))
    tab.close()

    # 輸入法選字中載完；第二輪是有舊紀錄的重新整理
    tab = Tab(browser, tool, "scroll 選字中", "hold", width=360, init=watch)
    for again in (False, True):
        when = "重新整理後" if again else ""
        if again:
            tab.fill()
            tab.generate()
            tab.reload("hold")
        if tool == "baby":
            tab.p.check("#generation-toggle")
        elif tool == "novel":
            tab.pick("surnameMode", "custom")
        go_down(tab, last)
        tab.p.evaluate("(s) => document.querySelector(s).focus({ preventScroll: true })", last)
        cdp = compose(tab, "ㄐㄧㄚ")
        tab.p.wait_for_timeout(500)  # 瀏覽器打字時會自己把輸入框捲進畫面，等它停下來再量
        before = tab.p.evaluate(spot)
        ok(before[1:3] == [last[1:], "ㄐㄧㄚ"], f"{tab.where} {when}正在選字", before)
        tab.release()
        tab.wait_ready(when)
        still(tab, before, when + "載完後")
        ok(tab.p.evaluate("__ends") == 0, f"{tab.where} {when}選字沒有被中斷", tab.p.evaluate("__ends"))
        cdp.send("Input.insertText", {"text": "家"})
        ok(tab.p.input_value(last) == "家", f"{tab.where} {when}載完後能選定字", tab.p.input_value(last))
        if not again:
            tab.p.locator("#btn-reset-form").click()
            tab.p.wait_for_timeout(200)
    tab.close()

    # 還原結果、分享內容：照原本的捲回頂端
    tab = Tab(browser, tool, "scroll 還原結果", "ok", width=360)
    tab.wait_ready()
    tab.generate()
    tab.reload("hold")
    go_down(tab)
    tab.release()
    tab.is_view("result", "載完後")
    tab.p.wait_for_timeout(900)
    ok(tab.p.evaluate("scrollY") == 0, tab.where + " 捲回頂端", tab.p.evaluate("scrollY"))
    tab.close()
    tab = Tab(browser, tool, "scroll 分享", "hold", share_query(tool), width=360)
    go_down(tab)
    tab.release()
    tab.is_view("shared", "載完後")
    tab.p.wait_for_timeout(900)
    ok(tab.p.evaluate("scrollY") == 0, tab.where + " 捲回頂端", tab.p.evaluate("scrollY"))
    tab.close()


def part_fail(browser, tool):
    tab = Tab(browser, tool, "fail", "500", width=360)
    tab.wait_failed()
    tab.fits("#data-error", "失敗說明")
    tab.fill()
    tab.p.wait_for_timeout(2300)
    ok(tab.sees("#data-error"), tab.where + " 失敗說明一直都在")
    tab.mode = "hold"
    tab.retry()
    b = tab.p.locator("#btn-retry-data")
    ok(b.is_disabled() and b.text_content() == "重新載入中…", tab.where + " 重試中", b.text_content())
    tab.p.wait_for_timeout(200)
    tab.release("500")
    tab.toast(AGAIN)
    tab.wait_failed("重試又失敗，")
    ok(b.is_enabled() and b.text_content() == "重新載入", tab.where + " 重試按鈕恢復", b.text_content())
    tab.is_filled("重試失敗後")
    tab.mode = "ok"
    b.scroll_into_view_if_needed()
    y = tab.p.evaluate("scrollY")
    tab.retry()
    tab.wait_ready("重試成功，")
    tab.toast(tab.t["ready"])
    tab.p.wait_for_timeout(500)
    ok(abs(tab.p.evaluate("scrollY") - y) < 60, tab.where + " 重試成功後不捲動", (y, tab.p.evaluate("scrollY")))
    tab.is_filled("重試成功後")
    if tool == "baby":
        ok(tab.p.locator("#zodiac option").count() == 13, tab.where + " 重試後生肖選項沒有重複")
    tab.generate()
    tab.uses_filled("重試後")
    tab.close()

    tab = Tab(browser, tool, "fail 單檔", "500", bad=[TOOLS[tool]["main"]])
    tab.wait_failed()
    tab.asked.clear()
    tab.mode = "ok"
    tab.retry()
    tab.wait_ready("重試成功，")
    ok(tab.asked == [tab.t["main"]], tab.where + " 只重抓失敗的檔案", tab.asked)
    tab.close()


def part_timeout(browser, tool):
    short = ("window.__waits = []; const st = window.setTimeout;"
             "window.setTimeout = (f, ms, ...a) => { if (ms === 15000) { __waits.push(ms); ms = 300; } return st(f, ms, ...a); };")
    tab = Tab(browser, tool, "timeout", "hold", init=short)
    tab.wait_failed("逾時後")
    n = len(set(tab.asked))
    ok(tab.p.evaluate("__waits.length") == n and n >= 2, tab.where + " 每個檔案都是 15 秒逾時", (tab.p.evaluate("__waits.length"), n))
    tab.fill()
    tab.drop(tab.held)
    tab.mode = "ok"
    tab.retry()
    tab.wait_ready("重試成功，")
    tab.is_filled("重試成功後")
    tab.generate()
    tab.uses_filled("逾時重試後")
    tab.close()


def part_share(browser, tool):
    item = TOOLS[tool]["share"]
    query = share_query(tool)
    for fail in (False, True):
        tab = Tab(browser, tool, "share " + ("失敗後重試" if fail else "載入中"), "500" if fail else "hold", query)
        if fail:
            tab.wait_failed()
            tab.mode = "ok"
            tab.retry()
        else:
            tab.is_loading("載入中")
            tab.release()
        tab.until("history.state && history.state.ngView === 'shared'", "分享內容")
        tab.is_view("shared", "載完後")
        ok(tab.names("#shared-candidate-grid") == [item["fullName"]], tab.where + " 分享的名字", tab.names("#shared-candidate-grid"))
        n = tab.p.evaluate("history.length")
        tab.p.locator("#btn-start-own").click()
        tab.is_view("step1", "自己取名後")
        ok(tab.p.evaluate("history.length") == n + 1, tab.where + " 只推一筆瀏覽紀錄")
        tab.generate()
        tab.p.evaluate("history.go(%d)" % (-2 if tool == "english" else -3))
        tab.is_view("shared", "退回後")
        tab.close()


def part_reload(browser, tool):
    tab = Tab(browser, tool, "reload", "ok")
    tab.wait_ready()
    tab.fill()
    tab.generate()
    names = tab.names()
    # 載入中
    tab.reload("hold")
    ok(tab.p.url.endswith("?step=result"), tab.where + " 網址帶 ?step=result", tab.p.url)
    tab.is_loading("重新整理後")
    tab.release()
    tab.is_view("result", "載完後")
    ok(tab.names() == names, tab.where + " 還原同一批名字", tab.names())
    # 上一頁、下一頁
    back = ["step1"] if tool == "english" else ["step2", "step1"]
    for v in back:
        tab.p.go_back()
        tab.is_view(v, "上一頁後")
    tab.is_filled("上一頁後")
    for v in back[-2::-1] + ["result"]:
        tab.p.go_forward()
        tab.is_view(v, "下一頁後")
    ok(tab.names() == names, tab.where + " 下一頁後名字不變", tab.names())
    # 失敗後重試
    tab.reload("500")
    tab.wait_failed("重新整理後")
    tab.mode = "ok"
    tab.retry()
    tab.is_view("result", "重試成功後")
    ok(tab.names() == names, tab.where + " 重試後還原同一批名字", tab.names())
    tab.p.locator("#btn-edit-form").click()
    tab.is_view("step1", "修改條件後")
    tab.is_filled("修改條件後")
    tab.p.go_forward()
    # 載入期間重新填寫：以現在填的為準
    tab.reload("hold")
    tab.p.locator('[data-value="female"]').click()
    tab.release()
    tab.wait_ready("重填後")
    tab.is_view("step1", "重填後")
    ok('"female"' in tab.shown() and "陳" not in tab.shown() and "雅婷" not in tab.shown(), tab.where + " 載入期間重填的內容沒有被蓋掉", tab.shown())
    tab.close()

    # 還沒載完就重新整理：畫面和實際條件要一致
    tab = Tab(browser, tool, "reload 還沒載完", "hold")
    tab.fill()
    tab.reload("hold")
    tab.is_empty("重新整理後")
    tab.release()
    tab.wait_ready()
    tab.is_empty("載完後")
    tab.close()

    # 直接開 ?step=result
    tab = Tab(browser, tool, "reload 直接開", "hold", "?step=result")
    tab.release()
    tab.wait_ready()
    tab.is_view("step1", "沒有結果時")
    ok("step=" not in tab.p.url, tab.where + " 網址改回沒有 step", tab.p.url)
    tab.close()


def part_reset(browser, tool):
    for fail in (False, True):
        tab = Tab(browser, tool, "reset " + ("載入失敗" if fail else "載入中"), "500" if fail else "hold")
        if fail:
            tab.wait_failed()
        tab.fill()
        tab.p.locator("#btn-reset-form").click()
        ok(len(tab.dialogs) == 1, tab.where + " 全部清空前先確認", tab.dialogs)
        tab.is_empty("全部清空後")
        tab.toast("已清空，重新開始填寫")
        if tool != "english":
            tab.fill()
            tab.p.locator("#btn-clear-step").click()
            tab.is_empty("清除此頁後")
            tab.toast("已清除第 1 頁的內容")
        if fail:
            ok(tab.sees("#data-error"), tab.where + " 清空後失敗說明還在")
            tab.mode = "ok"
            tab.retry()
        else:
            tab.is_loading("清空後")
            tab.release()
        tab.wait_ready()
        tab.is_empty("載完後")
        tab.fill()
        tab.generate()
        tab.uses_filled("清空再填")
        # 結果頁重新整理，載入中按全部清空：載完後不會又跑回舊的內容
        if not fail:
            tab.reload("hold")
            tab.p.locator("#btn-reset-form").click()
            tab.release()
            tab.wait_ready("清空後")
            tab.is_view("step1", "清空後")
            tab.is_empty("清空後")
        tab.close()


def shots(browser, tool):
    for width in (360, 1280):
        for mode, name in (("hold", "loading"), ("500", "failed")):
            tab = Tab(browser, tool, "shots", mode, width=width)
            tab.p.wait_for_timeout(300)
            tab.p.locator(tab.t["btn"]).evaluate("e => e.scrollIntoView({ block: 'center', behavior: 'instant' })")
            tab.p.wait_for_timeout(200)
            tab.p.screenshot(path=str(Path(OPT["shots"]) / f"{tool}-{name}-{width}.png"))
            tab.close()


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    tools = [OPT["tool"]] if OPT.get("tool") else list(TOOLS)
    parts = [OPT["part"]] if OPT.get("part") else PARTS
    if any(t not in TOOLS for t in tools) or any(p not in PARTS for p in parts):
        print("沒有這個工具或段落")
        return 1
    if len(tools) * len(parts) > 1:
        def run(item):
            out = subprocess.run([sys.executable, "-X", "utf8", __file__, "--tool=" + item[0], "--part=" + item[1]] + sys.argv[1:],
                                 stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8")
            return item, out

        bad = []
        with ThreadPoolExecutor(6) as pool:
            for (t, p), out in pool.map(run, [(t, p) for p in parts for t in tools]):
                print(f"## {t} {p}\n{out.stdout.strip()}")
                if out.returncode:
                    bad.append(f"{t} {p}")
        print("有段落不符：" + "、".join(bad) if bad else "全部段落通過")
        return 1 if bad else 0
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        browser = p.chromium.launch()
        try:
            globals()["part_" + parts[0]](browser, tools[0])
        except Exception as e:
            ok(False, f"{tools[0]} {parts[0]} 中斷", str(e).split("\n")[0])
        if OPT.get("shots") and parts[0] == "slow":
            Path(OPT["shots"]).mkdir(parents=True, exist_ok=True)
            shots(browser, tools[0])
        browser.close()
    print(f"{tools[0]} {parts[0]}：檢查 {ok.n} 項，{len(ok.bad)} 項不符")
    return 1 if ok.bad else 0


if __name__ == "__main__":
    sys.exit(main())
