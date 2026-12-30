#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把全站共用區塊（頁首導覽、頁尾、工具頁「我的收藏」等）依 data/tools.json 與
data/site-languages.json 重新產生，寫回每個頁面。

用法：在 repo 根目錄執行
    python scripts/sync_shared_chrome.py           # 寫回有變動的頁面
    python scripts/sync_shared_chrome.py --check   # 只檢查不寫入，有頁面不同步就回傳 1

做的事：
1. 讀 data/tools.json（工具清單與站台層級設定）與 data/site-languages.json（語言與頁面對應表）。
2. 用版型渲染出五種區塊。中文用 partials/，其他語言用設定裡的 partials 資料夾（例如 partials/en/）：
       HEADER   ← header.html
       FOOTER   ← footer.html
       FAVTABS  ← favtabs.html（只有工具頁有這組標記）
       GA4      ← ga4.html
       HREFLANG ← hreflang.html（目前還沒有頁面放這組標記）
3. 掃描網站頁面（範圍跟 build_sitemap.py 相同，排除 docs/、partials/ 等），
   在每頁找 <!-- SHARED:名稱:START --> 與 <!-- SHARED:名稱:END --> 兩行註解，
   把中間的內容換成渲染結果。定位只靠這兩個註解，不看 CSS class，
   之後改版換 class 也不受影響。
4. 頁面裡任何位置有 <!-- SHARED:名稱:SKIP --> 的話，這頁的這個區塊不動。

語言：看頁面路徑第一段判斷（/en/ 底下是英文，沒有語言目錄的是中文），再用該語言的工具清單、
site 設定與版型。tools.json 的工具沒填 lang 就是中文；中文以外的 site 設定寫在 siteByLang。
設定有缺漏、對應表寫了不存在的頁面、頁面的 <html lang> 和路徑不符、缺版型時都會停下來報錯，
不會改用中文，也不會寫入任何頁面。

版型可以用的變數：
    site       該語言的站台設定
    tools      該語言的工具
    lang       這一頁的語言（data/site-languages.json 的那一筆）
    langLinks  語言切換連結，每筆有 label、url、htmlLang、current（這一頁的語言是 page，其他是 false，
               可直接當 aria-current 的值）。有對應頁就連對應頁，沒有就連該語言首頁；只有一種語言時是空清單
    langSwitch 把 langLinks 再包一層：有切換連結時是只有一筆的清單，沒有時是空清單。版型沒有 if，
               切換鈕外面要有容器時用 for 包住容器，沒有連結時整個容器就不輸出
    hreflangs  要標 hreflang 的頁面，每筆有 hreflang、url（完整網址，包含這一頁自己）；沒有時是空清單
    current、others  只有 FAVTABS 有

新頁面怎麼接上：從任何一個現有頁面複製頁首、頁尾（連同 SHARED 標記），
跑一次這支腳本就會補成最新內容。頁面沒有某組標記就不會被動到；
有 <header class="site-header"> 或 <footer class="site-footer"> 卻沒標記的頁面會列出警告。

版型語法（自寫的最小子集，寫法刻意跟 Jinja2 相同，日後要換成 Jinja2 版型檔不用改）：
    {{ tool.url }}              輸出變數，自動做 HTML 跳脫
    {{ site.shareUrl|urlencode }}  先做網址編碼（空白變 %20）再輸出
    {% for tool in tools %} ... {% endfor %}   迴圈，可巢狀
    {# 給維護者看的說明 #}       不輸出
    只有 {% ... %} 標籤的那一行，整行（含縮排與換行）不輸出，讓版型可以照 HTML 縮排寫。
選擇自寫而不引入 Jinja2：目前只需要變數、迴圈、兩種跳脫，幾十行就做得到；
引入 Jinja2 要多一個套件依賴（這台機器目前也沒裝），換來的功能這裡用不到。

這支腳本只改 HTML 檔，不會執行 git 或任何部署動作。
"""

import argparse
import html
import json
import re
import sys
from pathlib import Path
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_sitemap import BASE_URL, find_html_files, to_clean_url  # noqa: E402  掃描範圍與網址跟 sitemap 一致

BLOCKS = {
    "HEADER": "header.html",
    "FOOTER": "footer.html",
    "FAVTABS": "favtabs.html",
    "GA4": "ga4.html",
    "HREFLANG": "hreflang.html",
}

# 頁面有這些元素卻沒有對應標記時，提醒可能是漏標
UNMARKED_HINTS = {
    "HEADER": '<header class="site-header">',
    "FOOTER": '<footer class="site-footer">',
}


# ---------- 版型 ----------

TAG_RE = re.compile(r"\{%\s*(.*?)\s*%\}|\{\{\s*(.*?)\s*\}\}", re.S)
COMMENT_RE = re.compile(r"\{#.*?#\}[ \t]*\n?", re.S)
TAG_LINE_RE = re.compile(r"^[ \t]*(\{%.*?%\})[ \t]*\n", re.M)


class TemplateError(Exception):
    pass


def parse_template(text, name):
    text = COMMENT_RE.sub("", text)
    text = TAG_LINE_RE.sub(r"\1", text)
    root = []
    stack = [("root", None, None, root)]
    pos = 0
    for m in TAG_RE.finditer(text):
        if m.start() > pos:
            stack[-1][3].append(("text", text[pos:m.start()]))
        pos = m.end()
        stmt, expr = m.group(1), m.group(2)
        if expr is not None:
            stack[-1][3].append(("var", expr))
            continue
        fm = re.fullmatch(r"for\s+(\w+)\s+in\s+([\w.]+)", stmt)
        if fm:
            body = []
            stack[-1][3].append(("for", fm.group(1), fm.group(2), body))
            stack.append(("for", fm.group(1), fm.group(2), body))
        elif stmt == "endfor":
            if stack[-1][0] != "for":
                raise TemplateError(f"{name}：多出一個 endfor")
            stack.pop()
        else:
            raise TemplateError(f"{name}：不支援的標籤 {{% {stmt} %}}")
    if len(stack) != 1:
        raise TemplateError(f"{name}：for 沒有對應的 endfor")
    if pos < len(text):
        root.append(("text", text[pos:]))
    return root


def lookup(path, ctx, name):
    parts = path.split(".")
    if parts[0] not in ctx:
        raise TemplateError(f"{name}：找不到變數 {path}")
    value = ctx[parts[0]]
    for key in parts[1:]:
        if not isinstance(value, dict) or key not in value:
            raise TemplateError(f"{name}：找不到變數 {path}")
        value = value[key]
    return value


def render_nodes(nodes, ctx, name):
    out = []
    for node in nodes:
        kind = node[0]
        if kind == "text":
            out.append(node[1])
        elif kind == "var":
            path, *filters = [p.strip() for p in node[1].split("|")]
            value = str(lookup(path, ctx, name))
            for f in filters:
                if f == "urlencode":
                    value = quote(value, safe="")
                else:
                    raise TemplateError(f"{name}：不支援的過濾器 {f}")
            out.append(html.escape(value, quote=True))
        elif kind == "for":
            _, var, seq_path, body = node
            for item in lookup(seq_path, ctx, name):
                out.append(render_nodes(body, {**ctx, var: item}, name))
    return "".join(out)


def render(name, template_dir, ctx):
    path = template_dir / name
    if not path.is_file():
        raise SystemExit(f"錯誤：找不到版型 {path}")
    text = path.read_text(encoding="utf-8").replace("\r\n", "\n")
    return render_nodes(parse_template(text, name), ctx, name)


# ---------- 語言 ----------

LANGUAGE_FIELDS = {"code": str, "prefix": str, "htmlLang": str, "hreflang": str,
                   "partials": str, "label": str, "home": str, "enabled": bool}
# 第一段看起來像語言代碼（ja、pt-br）卻沒有設定時要報錯，不能當成中文頁
LANGUAGE_DIR_RE = re.compile(r"[a-z]{2}(-[a-z]{2,4})?", re.I)
HTML_LANG_RE = re.compile(r"<html\b[^>]*\slang=[\"']([^\"']*)[\"']", re.I)


def load_config(root):
    """讀工具清單與語言設定，合成一份給 sync_page 用。"""
    data = json.loads((root / "data" / "tools.json").read_text(encoding="utf-8"))
    langs = json.loads((root / "data" / "site-languages.json").read_text(encoding="utf-8"))
    return {**data, "languages": langs["languages"], "pageGroups": langs["pageGroups"]}


def default_language(data):
    return next(lang for lang in data["languages"] if lang["prefix"] == "")


def tool_language(tool, data):
    """工具的語言代碼，沒填就是預設語言（中文）。"""
    return tool.get("lang", default_language(data)["code"])


def language_for_page(rel_path, data):
    """看路徑第一段判斷語言；沒有語言目錄的是預設語言（中文）。"""
    first, slash, _ = rel_path.partition("/")
    if slash:
        for lang in data["languages"]:
            if lang["prefix"] == first:
                return lang
        if LANGUAGE_DIR_RE.fullmatch(first):
            raise SystemExit(f"錯誤：{rel_path} 在 /{first}/ 底下，但 data/site-languages.json 沒有這個語言")
    return default_language(data)


def check_config(data, pages):
    """檢查語言設定、工具語言與頁面對應表，任何一項不對就停下來。pages 是全站頁面的相對路徑。"""
    where = "data/site-languages.json"
    languages = data["languages"]
    for lang in languages:
        for field, kind in LANGUAGE_FIELDS.items():
            if not isinstance(lang.get(field), kind):
                raise SystemExit(f"錯誤：{where} 的語言 {lang.get('code', '（沒有 code）')} 缺少 {field} 或型別不對")
    for field in ("code", "prefix"):
        values = [lang[field] for lang in languages]
        if len(set(values)) != len(values):
            raise SystemExit(f"錯誤：{where} 有語言的 {field} 重複")
    if [lang["enabled"] for lang in languages if lang["prefix"] == ""] != [True]:
        raise SystemExit(f"錯誤：{where} 要有一個 prefix 是空字串、而且已啟用的語言（預設語言）")

    by_code = {lang["code"]: lang for lang in languages}
    page_lang = {to_clean_url(p): language_for_page(p, data)["code"] for p in pages}

    def check_url(url, code, what):
        if url not in page_lang:
            raise SystemExit(f"錯誤：{where} {what}寫的 {url} 不存在")
        if page_lang[url] != code:
            raise SystemExit(f"錯誤：{where} {what}寫的 {url} 不是 {code} 的頁面")

    for lang in languages:
        if lang["enabled"]:
            check_url(lang["home"], lang["code"], f"{lang['code']} 的 home ")

    seen = set()
    for i, group in enumerate(data["pageGroups"], 1):
        what = f"pageGroups 第 {i} 組"
        if not all(isinstance(group.get(field), bool) for field in ("switch", "hreflang")):
            raise SystemExit(f"錯誤：{where} {what}的 switch、hreflang 都要填 true 或 false")
        if not isinstance(group.get("pages"), dict) or len(group["pages"]) < 2:
            raise SystemExit(f"錯誤：{where} {what}的 pages 至少要有兩種語言")
        for code, url in group["pages"].items():
            if code not in by_code:
                raise SystemExit(f"錯誤：{where} {what}用了沒有設定的語言 {code}")
            check_url(url, code, what)
            if url in seen:
                raise SystemExit(f"錯誤：{where} {what}的 {url} 重複出現")
            seen.add(url)

    for tool in data["tools"]:
        code = tool_language(tool, data)
        if code not in by_code:
            raise SystemExit(f"錯誤：data/tools.json 的 {tool['url']} 用了沒有設定的語言 {code}")
        if language_for_page(tool["url"].strip("/") + "/index.html", data)["code"] != code:
            raise SystemExit(f"錯誤：data/tools.json 的 {tool['url']} 語言是 {code}，和網址不符")


def language_context(rel_path, data):
    """這一頁的語言，以及版型要用的切換連結與 hreflang。"""
    lang = language_for_page(rel_path, data)
    url = to_clean_url(rel_path)
    group = next((g for g in data["pageGroups"] if g["pages"].get(lang["code"]) == url), None)
    enabled = [l for l in data["languages"] if l["enabled"]]

    links = []
    for other in enabled:
        if other is lang:
            target = url
        else:
            target = (group["pages"].get(other["code"]) if group and group["switch"] else None) or other["home"]
        links.append({"label": other["label"], "url": target, "htmlLang": other["htmlLang"],
                      "current": "page" if other is lang else "false"})

    alternates = []
    if group and group["hreflang"] and lang["enabled"]:
        alternates = [{"hreflang": l["hreflang"], "url": BASE_URL + group["pages"][l["code"]]}
                      for l in enabled if l["code"] in group["pages"]]
    # 只有自己一種語言時沒有東西可切換，也不用標
    links = links if len(links) > 1 else []
    return lang, {"lang": lang, "langLinks": links, "langSwitch": [links] if links else [],
                  "hreflangs": alternates if len(alternates) > 1 else []}


def site_for_language(lang, data):
    if lang is default_language(data):
        return data["site"]
    site = data.get("siteByLang", {}).get(lang["code"])
    if site is None:
        raise SystemExit(f"錯誤：data/tools.json 的 siteByLang 沒有 {lang['code']}")
    return site


# ---------- 頁面 ----------

def marker(block, kind):
    return f"<!-- SHARED:{block}:{kind} -->"


def tool_for_page(rel_path, tools):
    """工具頁 <slug>/index.html 對應到 tools.json 裡 url 為 /<slug>/ 的工具。"""
    for tool in tools:
        if rel_path == tool["url"].strip("/") + "/index.html":
            return tool
    return None


def sync_page(rel_path, text, data, root, warnings):
    lang, lang_ctx = language_context(rel_path, data)
    template_dir = root / lang["partials"]
    declared = HTML_LANG_RE.search(text)
    if declared and declared.group(1) != lang["htmlLang"]:
        raise SystemExit(f"錯誤：{rel_path} 的 <html lang> 是 {declared.group(1)}，依路徑應該是 {lang['htmlLang']}")
    tools = [t for t in data["tools"] if tool_language(t, data) == lang["code"]]
    new_text = text
    for block, template in BLOCKS.items():
        start, end, skip = marker(block, "START"), marker(block, "END"), marker(block, "SKIP")
        if skip in new_text:
            continue
        n_start, n_end = new_text.count(start), new_text.count(end)
        if n_start == 0 and n_end == 0:
            hint = UNMARKED_HINTS.get(block)
            if hint and hint in new_text:
                warnings.append(f"{rel_path}：有 {hint} 但沒有 SHARED:{block} 標記，沒有同步")
            continue
        if n_start != 1 or n_end != 1:
            raise SystemExit(f"錯誤：{rel_path} 的 SHARED:{block} 標記數量不對（START {n_start}、END {n_end}）")
        i, j = new_text.index(start), new_text.index(end)
        if j < i:
            raise SystemExit(f"錯誤：{rel_path} 的 SHARED:{block} END 在 START 前面")
        if declared is None:
            raise SystemExit(f"錯誤：{rel_path} 沒有 <html lang>，js/shared.js 會判斷不出語言")
        ctx = {"site": site_for_language(lang, data), "tools": tools, **lang_ctx}
        if block == "FAVTABS":
            # 收藏只列有收藏功能的工具（tools.json 有填 favKey 的），例如菜市場名查詢沒有收藏
            fav_tools = [t for t in tools if t.get("favKey")]
            ctx["tools"] = fav_tools
            current = tool_for_page(rel_path, fav_tools)
            if current is None:
                raise SystemExit(f"錯誤：{rel_path} 有 SHARED:FAVTABS 標記，但 tools.json 沒有對應這個網址的工具")
            ctx["current"] = current
            ctx["others"] = [t for t in fav_tools if t is not current]
        body = render(template, template_dir, ctx)
        if body and not body.endswith("\n"):
            body += "\n"
        new_text = new_text[: i + len(start)] + "\n" + body + new_text[j:]
    return new_text


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="依 data/tools.json 同步全站共用區塊")
    parser.add_argument("--check", action="store_true", help="只檢查不寫入，有頁面不同步時回傳 1")
    args = parser.parse_args()

    root = Path(__file__).resolve().parent.parent
    data = load_config(root)

    changed, warnings, output = [], [], []
    pages = sorted(find_html_files(root))
    check_config(data, pages)
    for rel_path in pages:
        path = root / rel_path
        raw = path.read_bytes().decode("utf-8")
        crlf = "\r\n" in raw
        text = raw.replace("\r\n", "\n")
        new_text = sync_page(rel_path, text, data, root, warnings)
        if new_text != text:
            changed.append(rel_path)
            output.append((path, new_text.replace("\n", "\r\n") if crlf else new_text))
    # 全部渲染成功才寫入，中途報錯時不會只改到一半的頁面
    if not args.check:
        for path, out in output:
            path.write_bytes(out.encode("utf-8"))

    for lang in data["languages"]:
        n = sum(language_for_page(p, data) is lang for p in pages)
        if n and not lang["enabled"]:
            warnings.append(f"{lang['code']} 還沒啟用，但已經有 {n} 個頁面，上線後網址打得開，也會進 sitemap.xml")
    for w in warnings:
        print("警告：" + w)
    print(f"掃描 {len(pages)} 個頁面，{len(changed)} 個{'需要' if args.check else '已'}更新。")
    for rel_path in changed:
        print("  " + rel_path)
    if args.check and changed:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
