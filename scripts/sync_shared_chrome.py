#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把全站共用區塊（頁首導覽、頁尾、工具頁「我的收藏」）依 data/tools.json 重新產生，
寫回每個頁面。

用法：在 repo 根目錄執行
    python scripts/sync_shared_chrome.py           # 寫回有變動的頁面
    python scripts/sync_shared_chrome.py --check   # 只檢查不寫入，有頁面不同步就回傳 1

做的事：
1. 讀 data/tools.json（工具清單與站台層級設定）。
2. 用 partials/ 底下的版型渲染出三種區塊：
       HEADER  ← partials/header.html
       FOOTER  ← partials/footer.html
       FAVTABS ← partials/favtabs.html（只有工具頁有這組標記）
3. 掃描網站頁面（範圍跟 build_sitemap.py 相同，排除 docs/、partials/ 等），
   在每頁找 <!-- SHARED:名稱:START --> 與 <!-- SHARED:名稱:END --> 兩行註解，
   把中間的內容換成渲染結果。定位只靠這兩個註解，不看 CSS class，
   之後改版換 class 也不受影響。
4. 頁面裡任何位置有 <!-- SHARED:名稱:SKIP --> 的話，這頁的這個區塊不動。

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
from build_sitemap import find_html_files  # noqa: E402  掃描範圍跟 sitemap 一致

BLOCKS = {
    "HEADER": "header.html",
    "FOOTER": "footer.html",
    "FAVTABS": "favtabs.html",
    "GA4": "ga4.html",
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
    text = (template_dir / name).read_text(encoding="utf-8").replace("\r\n", "\n")
    return render_nodes(parse_template(text, name), ctx, name)


# ---------- 頁面 ----------

def marker(block, kind):
    return f"<!-- SHARED:{block}:{kind} -->"


def tool_for_page(rel_path, tools):
    """工具頁 <slug>/index.html 對應到 tools.json 裡 url 為 /<slug>/ 的工具。"""
    for tool in tools:
        if rel_path == tool["url"].strip("/") + "/index.html":
            return tool
    return None


def sync_page(rel_path, text, data, template_dir, warnings):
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
        ctx = {"site": data["site"], "tools": data["tools"]}
        if block == "FAVTABS":
            # 收藏只列有收藏功能的工具（tools.json 有填 favKey 的），例如菜市場名查詢沒有收藏
            fav_tools = [t for t in data["tools"] if t.get("favKey")]
            ctx["tools"] = fav_tools
            current = tool_for_page(rel_path, fav_tools)
            if current is None:
                raise SystemExit(f"錯誤：{rel_path} 有 SHARED:FAVTABS 標記，但 tools.json 沒有對應這個網址的工具")
            ctx["current"] = current
            ctx["others"] = [t for t in fav_tools if t is not current]
        body = render(template, template_dir, ctx)
        if not body.endswith("\n"):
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
    data = json.loads((root / "data" / "tools.json").read_text(encoding="utf-8"))
    template_dir = root / "partials"

    changed, warnings = [], []
    pages = sorted(find_html_files(root))
    for rel_path in pages:
        path = root / rel_path
        raw = path.read_bytes().decode("utf-8")
        crlf = "\r\n" in raw
        text = raw.replace("\r\n", "\n")
        new_text = sync_page(rel_path, text, data, template_dir, warnings)
        if new_text != text:
            changed.append(rel_path)
            if not args.check:
                out = new_text.replace("\n", "\r\n") if crlf else new_text
                path.write_bytes(out.encode("utf-8"))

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
