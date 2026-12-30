#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
多語言機制的自動測試（2026-12-29，需要 Python 版 Playwright 與 Chromium）。

用法（從專案根目錄執行）：
    python -X utf8 scripts/test_site_languages.py              # 假語言用 eo
    python -X utf8 scripts/test_site_languages.py --code=fr    # 換一個還沒正式設定的語言代碼

做法：把網站複製到系統暫存資料夾，只留中文，再加一個假語言（版型、兩個有收藏的假工具、幾個頁面、對應表），
在副本上真的執行 sync_shared_chrome.py 與 build_sitemap.py，再用瀏覽器打開檢查。專案裡的檔案只讀不寫，跑完刪掉副本。
假語言的文字都是測試用的代號，不是正式文案。

檢查：
    同步     中文頁不出現假語言的工具，反之亦然；切換連結與 hreflang；沒啟用的語言；重跑一次沒有變動
    報錯     設定有缺漏或寫錯時停下來，而且沒有寫入任何頁面
    sitemap  巢狀目錄的每個網址只出現一次
    收藏     總數、切換鈕、清空全部、其他分頁同步、提醒旗標都不跨語言；跨工具分享網址；缺字串看得出來
任何一項不符就印出來並以結束碼 1 結束。
"""
import html
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import unquote, urlparse

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_sitemap import find_html_files, to_clean_url  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
CODE = next((a[7:] for a in sys.argv[1:] if a.startswith("--code=")), "eo")
BASE = "http://127.0.0.1:9"  # 只是名義上的網址，內容由 serve() 從副本供應
SITE = "https://getnamechop.com"
A, B = "fakea", "fakeb"  # 兩個假工具的 favKey
HREFLANG = "<!-- SHARED:HREFLANG:START -->\n<!-- SHARED:HREFLANG:END -->\n"
count, bad = 0, 0


def ok(cond, what, detail=""):
    global count, bad
    count += 1
    if not cond:
        bad += 1
        print("不符：" + what + (f"　→ {detail}" if detail != "" else ""))


def read(path):
    # git 在 Windows 新取出的檔案可能是 CRLF 換行，下面的比對都以 LF 為準
    return path.read_bytes().decode("utf-8").replace("\r\n", "\n")


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(text.encode("utf-8"))


def edit_json(path, change):
    data = json.loads(read(path))
    change(data)
    write(path, json.dumps(data, ensure_ascii=False, indent=2))


def run(site, script, *args):
    return subprocess.run([sys.executable, "-B", "-X", "utf8", str(site / "scripts" / script), *args],
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8")


def fake_page(body="", scripts=""):
    blocks = {b: f"<!-- SHARED:{b}:START -->\n<!-- SHARED:{b}:END -->\n" for b in ("GA4", "HEADER", "FOOTER")}
    return (f'<!DOCTYPE html>\n<html lang="{CODE}">\n<head>\n<meta charset="UTF-8">\n{blocks["GA4"]}{HREFLANG}'
            f'<link rel="stylesheet" href="/css/style.css">\n</head>\n<body>\n{blocks["HEADER"]}<main><h1>x</h1>\n{body}</main>\n'
            f'{blocks["FOOTER"]}</div></footer>\n{scripts}</body>\n</html>\n')


def build(site):
    """副本只留中文，再加上假語言。之後正式加了別的語言，這裡的檢查也不受影響。"""
    ignore = shutil.ignore_patterns("secrets", "docs", ".*", "NOTES.md", "node_modules", "__pycache__")
    shutil.copytree(ROOT, site, ignore=ignore)
    config = json.loads(read(site / "data/site-languages.json"))
    zh = next(l for l in config["languages"] if l["prefix"] == "")
    for lang in config["languages"]:
        if lang["prefix"]:
            shutil.rmtree(site / lang["prefix"], ignore_errors=True)
            shutil.rmtree(site / lang["partials"], ignore_errors=True)
    config["languages"] = [zh, {"code": CODE, "prefix": CODE, "htmlLang": CODE, "hreflang": CODE, "partials": "partials/" + CODE,
                                "label": "FAKE", "home": f"/{CODE}/", "enabled": True}]
    config["pageGroups"] = [
        {"pages": {"zh": "/", CODE: f"/{CODE}/"}, "switch": True, "hreflang": True},
        {"pages": {"zh": "/about", CODE: f"/{CODE}/about"}, "switch": True, "hreflang": True},
        {"pages": {"zh": "/faq", CODE: f"/{CODE}/faq"}, "switch": True, "hreflang": False},
    ]
    write(site / "data/site-languages.json", json.dumps(config, ensure_ascii=False))

    def tools(data):
        data["tools"] = [t for t in data["tools"] if t.get("lang", "zh") == "zh"]
        for key in (A, B):
            data["tools"].append({"slug": key, "url": f"/{CODE}/{key}/", "navLabel": "Nav " + key, "footerLabel": "Foot " + key,
                                  "favKey": key, "favLabel": "Fav " + key, "lang": CODE})
        data["siteByLang"] = {CODE: {"shareUrl": f"{SITE}/{CODE}/", "shareText": "fake share"}}
    edit_json(site / "data/tools.json", tools)

    # 版型：假語言借用中文收藏抽屜的結構，語言切換也直接用中文頁首的那一段
    partials = site / "partials"
    switch = re.search(r"^ *\{% for links in langSwitch %\}\n.*?^ *</div>\n *\{% endfor %\}\n", read(partials / "header.html"), re.S | re.M)
    ok(switch is not None, "中文頁首有語言切換")
    switch = switch.group(0) if switch else ""
    write(partials / CODE / "header.html", '<header class="site-header">\n{% for tool in tools %}\n<a href="{{ tool.url }}">{{ tool.navLabel }}</a>\n{% endfor %}\n' + switch + "</header>\n")
    write(partials / CODE / "footer.html", '<footer class="site-footer"><div>{{ site.shareText }}\n{% for tool in tools %}\n<a href="{{ tool.url }}">{{ tool.footerLabel }}</a>\n{% endfor %}\n')
    for name in ("favtabs.html", "ga4.html", "hreflang.html"):
        write(partials / CODE / name, read(partials / name))

    for name in ("index.html", "about.html", "faq.html", "privacy.html"):
        text = read(site / name)
        if "SHARED:HREFLANG" not in text:
            write(site / name, text.replace("</head>", HREFLANG + "</head>", 1))

    home = site / CODE
    for name in ("index.html", "about.html", "articles/index.html", "articles/one.html", "articles/two.html"):
        write(home / name, fake_page())
    write(home / "faq.html", fake_page(scripts='<script src="/js/back-to-top.js" defer></script>\n'))
    for key in (A, B):
        write(home / key / "index.html", fake_page(
            "<!-- SHARED:FAVTABS:START -->\n<!-- SHARED:FAVTABS:END -->\n",
            f'<script src="/js/shared.js"></script>\n<script>NG.initFavoritesDrawer("{key}"); NG.refreshFavorites();</script>\n'))

    # shared.js：假工具，加上用鍵名當內容的假文字（保留中文的 {名稱}）
    path = site / "js/shared.js"
    js = read(path)
    for key in (A, B):
        js = js.replace("  const FAV_TOOLS = {\n", f'  const FAV_TOOLS = {{\n    {key}: {{ label: "Fav {key}", lang: "{CODE}", dir: "{CODE}/{key}", meaningFallback: "" }},\n', 1)
    write(path, js)
    zh_text = js[js.index("    zh: {\n"):js.index("    },\n", js.index("    zh: {\n"))]
    fake = {k: "T-" + k + "".join(" " + v for v in re.findall(r"\{\w+\}", s)) for k, s in re.findall(r'^      (\w+): "(.*)",$', zh_text, re.M)}
    ok(len(fake) > 10, "讀得到 UI_TEXT 的中文字串", len(fake))
    return js.replace("  const UI_TEXT = {\n", f"  const UI_TEXT = {{\n    {json.dumps(CODE)}: {json.dumps(fake)},\n", 1)


def links(text):
    block = re.search(r'<div class="lang-switch".*?</div>', text, re.S)
    return [(html.unescape(u), c) for u, c in re.findall(r'<a href="(.*?)" lang=".*?" hreflang=".*?" aria-current="(.*?)">', block.group(0))] if block else []


def alternates(text):
    return re.findall(r'<link rel="alternate" hreflang="(.*?)" href="(.*?)">', text)


def test_sync(site):
    zh_tools = [t for t in json.loads(read(site / "data/tools.json"))["tools"] if "lang" not in t]
    out = run(site, "sync_shared_chrome.py")
    ok(out.returncode == 0, "同步成功", out.stdout)
    pages = find_html_files(site)
    for rel in pages:
        text, url = read(site / rel), to_clean_url(rel)
        fake = rel.startswith(CODE + "/")
        body = re.sub(r'<div class="lang-switch".*?</div>|<link rel="alternate".*?>', "", text, flags=re.S)
        if fake:
            ok(not [t["url"] for t in zh_tools if f'href="{t["url"]}"' in text or t["navLabel"] in text], f"{url} 沒有中文工具")
            ok(f"Nav {A}" in text and f"Foot {B}" in text and "fake share" in text, f"{url} 有假語言的工具與 site 設定")
        else:
            ok(not re.search(rf"fake[ab]|fake share|/{CODE}/", body), f"{url} 沒有假語言的工具與連結")
            ok(all(f'href="{t["url"]}"' in text for t in zh_tools), f"{url} 中文工具都在")
        # 有對應頁的到對應頁，其他到首頁；自己這一邊指向自己
        name = url.replace(f"/{CODE}/", "/", 1) if fake else url
        paired = name in ("/", "/about", "/faq")
        zh_url = url if not fake else (name if paired else "/")
        fake_url = url if fake else (f"/{CODE}" + name if paired else f"/{CODE}/")
        want = [(zh_url, "false" if fake else "page"), (fake_url, "page" if fake else "false")]
        ok(links(text) == want, f"{url} 切換連結", links(text))
        want = [("zh-Hant", SITE + name), (CODE, f"{SITE}/{CODE}{name}")] if name in ("/", "/about") else []
        ok(alternates(text) == want, f"{url} hreflang", alternates(text))
    text = read(site / CODE / A / "index.html")
    ok(re.findall(r'data-fav-switch="(.*?)"', text) == [A, B], "假語言的收藏只列假語言的工具")
    text = read(site / "pen-name/index.html")
    ok(sorted(re.findall(r'data-fav-switch="(.*?)"', text)) == sorted(t["favKey"] for t in zh_tools if t.get("favKey")), "中文的收藏只列中文工具")
    ok("SHARED:HREFLANG:START -->\n<!-- SHARED:HREFLANG:END" in read(site / "privacy.html"), "沒有對應頁時標記中間是空的")
    out = run(site, "sync_shared_chrome.py", "--check")
    ok(out.returncode == 0 and "0 個需要更新" in out.stdout, "再檢查一次沒有變動", out.stdout)


def test_errors(site):
    langs, tools = site / "data/site-languages.json", site / "data/tools.json"

    def config(change):
        return lambda: edit_json(langs, change)

    def tool(change):
        return lambda: edit_json(tools, change)

    cases = [
        ("頁面在沒設定的語言底下", "沒有這個語言", lambda: write(site / "ja/index.html", read(site / "about.html"))),
        ("缺頁尾版型", "找不到版型", lambda: (site / "partials" / CODE / "footer.html").unlink()),
        ("對應表寫了不存在的頁面", "/nothing 不存在", config(lambda d: d["pageGroups"][1]["pages"].update({CODE: f"/{CODE}/nothing"}))),
        ("對應表的網址寫成別的語言", "不是 " + CODE + " 的頁面", config(lambda d: d["pageGroups"][1]["pages"].update({CODE: "/contact"}))),
        ("對應表用了沒設定的語言", "沒有設定的語言 ja", config(lambda d: d["pageGroups"][1]["pages"].update({"ja": "/ja/about"}))),
        ("對應表同一頁寫兩次", "重複出現", config(lambda d: d["pageGroups"].append(dict(d["pageGroups"][1])))),
        ("對應表漏填 hreflang", "都要填 true 或 false", config(lambda d: d["pageGroups"][0].pop("hreflang"))),
        ("語言首頁不存在", "home", config(lambda d: d["languages"][1].update(home=f"/{CODE}/home"))),
        ("語言少一個欄位", "缺少 htmlLang", config(lambda d: d["languages"][1].pop("htmlLang"))),
        ("沒有預設語言", "預設語言", config(lambda d: d["languages"].pop(0))),
        ("沒有這個語言的 site 設定", "siteByLang", tool(lambda d: d.pop("siteByLang"))),
        ("工具用了沒設定的語言", "沒有設定的語言 ja", tool(lambda d: d["tools"][-1].update(lang="ja"))),
        ("假語言工具忘了填 lang", "和網址不符", tool(lambda d: d["tools"][-1].pop("lang"))),
        ("html lang 和路徑不符", "<html lang>", lambda: write(site / CODE / "about.html", read(site / CODE / "about.html").replace(f'lang="{CODE}"', 'lang="zh-Hant"', 1))),
        ("沒有 html lang", "沒有 <html lang>", lambda: write(site / CODE / "about.html", read(site / CODE / "about.html").replace(f' lang="{CODE}"', "", 1))),
    ]
    backup = site.parent / "backup"
    shutil.copytree(site, backup)
    for name, message, change in cases:
        change()
        # 先弄亂一個排在最前面的頁面：正常情況會被改回來，報錯時不該寫入
        messed = read(site / "about.html").replace("寶寶取名</a>", "弄亂</a>", 1)
        write(site / "about.html", messed)
        out = run(site, "sync_shared_chrome.py")
        ok(out.returncode != 0 and "錯誤：" in out.stdout and message in out.stdout and "Traceback" not in out.stdout, "報錯：" + name, out.stdout.strip()[-300:])
        ok(read(site / "about.html") == messed, name + "，沒有寫入任何頁面")
        print("  " + name + " → " + out.stdout.strip().splitlines()[-1])
        shutil.rmtree(site)
        shutil.copytree(backup, site)

    # 還沒啟用的語言：中文頁不連過去、不標 hreflang，但要提醒頁面已經存在
    edit_json(langs, lambda d: d["languages"][1].update(enabled=False))
    out = run(site, "sync_shared_chrome.py")
    texts = [read(site / r) for r in find_html_files(site)]
    ok(out.returncode == 0 and "還沒啟用" in out.stdout, "沒啟用的語言有提醒", out.stdout[:300])
    ok(not any(links(t) or alternates(t) for t in texts), "沒啟用的語言不輸出切換連結與 hreflang")
    shutil.rmtree(site)
    shutil.copytree(backup, site)


def test_sitemap(site):
    out = run(site, "build_sitemap.py")
    urls = re.findall(r"<loc>(.*?)</loc>", read(site / "sitemap.xml"))
    want = {SITE + to_clean_url(p) for p in find_html_files(site)}
    ok(out.returncode == 0 and len(urls) == len(set(urls)), "sitemap 沒有重複", [u for u in urls if urls.count(u) > 1])
    ok(set(urls) == want, "sitemap 每個頁面都在", want ^ set(urls))
    print("  sitemap 的假語言部分：" + " ".join(u[len(SITE):] for u in urls if f"/{CODE}/" in u))


def fav(key, i):
    return {"savedAt": 1700000000000 + i, "id": f"{key}-{i}", "tool": key, "fullName": f"{key}{i}", "name": f"{key}{i}", "meaningSummary": "x", "matchedTags": []}


def test_browser(site, js_with_text):
    from playwright.sync_api import sync_playwright

    def serve(route, js):
        path = unquote(urlparse(route.request.url).path)
        if path == "/js/shared.js" and js:
            return route.fulfill(body=js, content_type="text/javascript; charset=utf-8")
        file = site / path.lstrip("/")
        if file.is_dir():
            file = file / "index.html"
        elif not file.suffix:
            file = file.with_suffix(".html")
        return route.fulfill(path=str(file)) if file.is_file() else route.fulfill(status=404, body="")

    store = {"baby": 2, "pen": 1, A: 3, B: 1}
    with sync_playwright() as p:
        browser = p.chromium.launch()

        def open_site(js):
            ctx = browser.new_context(viewport={"width": 390, "height": 844})
            ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=BASE)
            ctx.route(lambda u: not u.startswith(BASE), lambda r: r.abort())
            ctx.route(BASE + "/**", lambda r: serve(r, js))
            data = {"ng_favorites_" + k: json.dumps([fav(k, i) for i in range(n)]) for k, n in store.items()}
            ctx.add_init_script("if (location.origin === %s && !localStorage.__seeded) { localStorage.__seeded = 1; const d = %s; Object.keys(d).forEach((k) => localStorage.setItem(k, d[k])); }"
                                % (json.dumps(BASE), json.dumps(data)))
            return ctx

        def open_page(ctx, path, errors):
            page = ctx.new_page()
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("console", lambda m: m.type == "error" and "ERR_FAILED" not in m.text and errors.append(m.text))
            page.goto(BASE + path, wait_until="load")
            page.wait_for_timeout(200)
            return page

        def saved(page, key):
            return page.evaluate("(k) => JSON.parse(localStorage['ng_favorites_' + k]).length", key)

        total = lambda page: page.locator("#fav-open-count").text_content()
        for here, there, path, other_path, keys, others in [
            ("中文", "假語言", "/pen-name/", f"/{CODE}/{A}/", ("pen", "baby"), (A, B)),
            ("假語言", "中文", f"/{CODE}/{A}/", "/pen-name/", (A, B), ("pen", "baby")),
        ]:
            errors, ctx = [], open_site(js_with_text)
            page, page2 = open_page(ctx, path, errors), open_page(ctx, other_path, errors)
            n, m = sum(store[k] for k in keys), sum(store[k] for k in others)
            ok(total(page) == str(n) and total(page2) == str(m), f"{here}頁總數只算自己的", [total(page), total(page2)])
            page.click("#fav-open")
            flags = page.evaluate("['ng_fav_warning_seen', 'ng_fav_warning_seen_%s'].map((k) => localStorage.getItem(k))" % CODE)
            ok(flags == (["1", None] if here == "中文" else [None, "1"]), f"{here}頁的提醒旗標", flags)
            page.wait_for_timeout(400)
            ok(page.locator(".fav-switch-btn:visible").count() == 2 and page.locator(f'[data-fav-switch="{others[0]}"]').count() == 0, f"{here}頁的切換鈕只有自己的")
            ok(str(n) in page.locator("#fav-clear-all").inner_text(), f"{here}頁清空全部的數字")
            page.click(f'[data-fav-switch="{keys[1]}"]')
            page.locator("#favorites-grid .candidate-card button").nth(2).click()
            url = page.evaluate("navigator.clipboard.readText()")
            want = "/baby-name/" if here == "中文" else f"/{CODE}/{B}/"
            ok(urlparse(url).path == want and urlparse(url).query.startswith("shared="), f"{here}頁跨工具分享網址", url)
            ok(page.locator("#fav-drawer-cross-note a").get_attribute("href") == want, f"{here}頁跨工具連結")
            print(f"  {here}頁跨工具分享：{url[:60]}…")
            page.once("dialog", lambda d: d.accept())
            page.click("#fav-clear-all")
            page2.wait_for_timeout(200)
            left = [saved(page, k) for k in keys + others]
            ok(left == [0, 0] + [store[k] for k in others], f"在{here}頁清空全部，不刪{there}的收藏", left)
            ok(total(page) == "0" and total(page2) == str(m), f"清空後兩邊的總數", [total(page), total(page2)])
            if here == "假語言":
                shown = page.locator("#fav-drawer").inner_text() + page.locator("#fav-open").get_attribute("aria-label")
                ok("T-favOpenLabel 0" in shown and "T-favClearAllDone" in page.locator("#ng-toast").inner_text(), "用到假語言的文字", shown)
            ok(errors == [], f"{here}頁沒有 console 錯誤", errors)
            ctx.close()

        # 缺字串：顯示鍵名並報錯，不顯示中文
        errors, ctx = [], open_site(None)
        page = open_page(ctx, f"/{CODE}/{A}/", errors)
        page.click("#fav-open")
        page.wait_for_timeout(400)
        buttons = page.locator("#favorites-grid .candidate-card").first.locator("button").all_inner_texts()
        ok(buttons == ["[copy]", "[favAdded]", "[share]"] and page.locator("#fav-storage-warning").inner_text() == "[favStorageWarning]", "缺字串時顯示鍵名", buttons)
        ok(any(f"{CODE} / copy" in e for e in errors), "缺字串時報錯", errors[:3])
        print(f"  缺字串：按鈕顯示 {buttons}，console：{errors[0] if errors else '沒有'}")
        errors = []
        page = open_page(ctx, f"/{CODE}/faq", errors)
        label = page.locator(".back-to-top").get_attribute("aria-label")
        ok(label == "[backToTop]" and len(errors) == 1, "回到最上方缺字串時顯示鍵名並報錯", [label, errors])
        ctx.close()
        browser.close()


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    # 正式語言在 shared.js 已經有文字，拿來當假語言會測不出缺字串
    if CODE in [l["code"] for l in json.loads(read(ROOT / "data/site-languages.json"))["languages"]]:
        print(f"{CODE} 是正式語言，請換一個沒設定的代碼")
        return 1
    with tempfile.TemporaryDirectory(prefix="namechop-lang-") as tmp:
        site = Path(tmp) / "site"
        js_with_text = build(site)
        test_sync(site)
        test_errors(site)
        test_sitemap(site)
        test_browser(site, js_with_text)
    print(f"檢查 {count} 項，{bad} 項不符")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
