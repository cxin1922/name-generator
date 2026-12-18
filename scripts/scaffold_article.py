#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把 docs/drafts/<slug>.html / .md 轉成 articles/<slug>.html / .md。

這支腳本只做機械式的字串置換（不做語意判斷），目的是取代「每次上架新文章都要
讓 LLM agent 重新輸出一次完整頁面骨架」這個純轉檔步驟。

用法：在 repo 根目錄執行
    python scripts/scaffold_article.py <slug>           # 轉換，目標檔案已存在就報錯
    python scripts/scaffold_article.py <slug> --force   # 目標檔案存在也覆蓋

做的事：
HTML（docs/drafts/<slug>.html → articles/<slug>.html）：
1. 在 <head> 開頭插入 GA4 共用區塊，內容直接讀 partials/ga4.html（包在
   <!-- SHARED:GA4:START/END --> 標記裡），之後 partials/ga4.html 改了
   不用跟著改這支腳本。
2. 刪掉整行 <meta name="robots" content="noindex">（草稿裡沒有這行就跳過，
   不報錯——代表這份草稿本來就沒標 noindex）。
3. 把幾個寫死、看得到的資源路徑從 root-absolute 改成 ../ 開頭（因為
   articles/ 底下的頁面是從站台根目錄往下一層）：favicon.svg、
   favicon.ico、apple-touch-icon.png、og-image.png（og:image 和
   twitter:image 兩處都會改到）、style.css、ad-placeholder.png。
   只做這幾個固定字串的字面置換，不用籠統的正規表達式，避免誤改本文
   內容裡剛好長得像的字串。
4. 把「發布於 上架時填」換成「發布於 {今天日期}」，日期格式比照現有
   正式頁面（年 月 日之間有空格）。月、日是個位數時怎麼寫，目前沒有
   單位數的既有範例可以核對：這支腳本假設不補零（例如 3 月就是「3 月」），
   這是合理假設，不是查證過的事實。
   這一行必須在草稿裡唯一存在，抓不到或出現超過一次都直接報錯，不猜測
   別的斷點位置。

MD（docs/drafts/<slug>.md → articles/<slug>.md）：
1. 草稿第一行必須是 `# {標題}` 格式，讀出標題文字，在輸出最前面加一行
   `<!-- 原標題：{標題} -->` 和一個空行，再接原本的內容（含這個 `# 標題`
   本身）。
2. 內容保留到「發布於 上架時填」那一行為止：不含這行，也不含它前後的
   空行與分隔線（那一行以後是草稿專用的發布日期占位、延伸閱讀、回工具
   頁連結，以及「## 附：」開頭的工作附錄，正式版不留）。這一行同樣必須
   在草稿裡唯一存在，抓不到或超過一次就報錯。

這支腳本不處理、也不會去碰：html 的「延伸閱讀」整段（草稿本文已經包含，
是作者自己寫的）、首頁/工具頁/FAQ/sitemap 的交叉連結、articles/index.html
的卡片——這些需要人工判斷。

已知限制：上面的斷點規則只對「發布於 上架時填」這個現行草稿格式成立。
2026 年 12 月中以前的幾篇舊草稿（例如最早的寵物分類三篇、多篇「常見名字」
分類文章）沒有這一行，html 也沒有 canonical／og／twitter 這些 meta
標籤、md 第一行也可能不是 `# 標題`。這支腳本遇到這種草稿會直接報錯，
不會硬套規則產生錯誤結果；這類舊草稿請改用人工轉換。
"""

import argparse
import datetime
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DRAFTS_DIR = ROOT / "docs" / "drafts"
ARTICLES_DIR = ROOT / "articles"
GA4_PARTIAL = ROOT / "partials" / "ga4.html"

ROBOTS_LINE = '<meta name="robots" content="noindex">'
DATE_PLACEHOLDER = "發布於 上架時填"
HEAD_OPEN = "<head>"

# (置換前, 置換後)：資源路徑從 root-absolute 改成 ../ 開頭。
# og-image.png 這組字串在 og:image 和 twitter:image 兩個 meta 各出現一次，
# 一般的字串置換（非只換第一次）就會兩處都改到。
RESOURCE_PATH_REPLACEMENTS = [
    ('href="/assets/favicon.svg"', 'href="../assets/favicon.svg"'),
    ('href="/favicon.ico"', 'href="../favicon.ico"'),
    ('href="/apple-touch-icon.png"', 'href="../apple-touch-icon.png"'),
    ('content="/assets/og-image.png"', 'content="../assets/og-image.png"'),
    ('href="/css/style.css"', 'href="../css/style.css"'),
    ('src="/assets/ad-placeholder.png"', 'src="../assets/ad-placeholder.png"'),
]


class ScaffoldError(Exception):
    """草稿不符合這支腳本假設的格式，拒絕硬套規則。"""


def today_zh():
    """比照現有正式頁面的日期寫法（年 月 日之間有空格），月、日不補零。"""
    now = datetime.date.today()
    return f"{now.year} 年 {now.month} 月 {now.day} 日"


def read_text(path):
    if not path.exists():
        raise ScaffoldError(f"找不到檔案：{path}")
    raw = path.read_bytes()
    crlf = b"\r\n" in raw
    text = raw.decode("utf-8").replace("\r\n", "\n")
    return text, crlf


def write_text(path, text, crlf):
    out = text.replace("\n", "\r\n") if crlf else text
    path.write_bytes(out.encode("utf-8"))


def build_ga4_block():
    if not GA4_PARTIAL.exists():
        raise ScaffoldError(f"找不到 GA4 共用區塊檔案：{GA4_PARTIAL}")
    content = GA4_PARTIAL.read_text(encoding="utf-8").replace("\r\n", "\n").rstrip("\n")
    return "<!-- SHARED:GA4:START -->\n" + content + "\n<!-- SHARED:GA4:END -->"


def transform_html(text, summary):
    # 1. 插入 GA4 共用區塊（定位在 <head> 開頭之後）
    head_marker = HEAD_OPEN + "\n"
    n_head = text.count(head_marker)
    if n_head != 1:
        raise ScaffoldError(
            f"html 裡 {HEAD_OPEN!r} 這一行應該唯一存在，實際找到 {n_head} 次，無法定位插入點"
        )
    i = text.index(head_marker) + len(head_marker)
    ga4_block = build_ga4_block()
    text = text[:i] + ga4_block + "\n" + text[i:]
    summary.append("插入 SHARED:GA4 共用區塊")

    # 2. 刪掉 noindex 那一行（沒有就跳過，不報錯）
    robots_line_with_nl = ROBOTS_LINE + "\n"
    if robots_line_with_nl in text:
        n = text.count(robots_line_with_nl)
        if n > 1:
            raise ScaffoldError(f"html 裡 noindex 那一行出現 {n} 次，無法判斷要刪哪一行")
        text = text.replace(robots_line_with_nl, "", 1)
        summary.append("刪掉 <meta name=\"robots\" content=\"noindex\">")
    else:
        summary.append("（草稿本來就沒有 noindex 這行，跳過）")

    # 3. 資源路徑改成 ../ 開頭
    for old, new in RESOURCE_PATH_REPLACEMENTS:
        n = text.count(old)
        if n:
            text = text.replace(old, new)
            summary.append(f"資源路徑 {old} → {new}（{n} 處）")

    # 4. 發布日期
    n_date = text.count(DATE_PLACEHOLDER)
    if n_date != 1:
        raise ScaffoldError(
            f"html 裡「{DATE_PLACEHOLDER}」應該唯一存在，實際找到 {n_date} 次——"
            "這份草稿可能不是這支腳本假設的現行格式，不要硬套，請改用人工轉換"
        )
    date_str = today_zh()
    text = text.replace(DATE_PLACEHOLDER, f"發布於 {date_str}", 1)
    summary.append(f"發布日期換成「發布於 {date_str}」")

    return text


def transform_md(text, summary):
    lines = text.split("\n")
    if not lines or not lines[0].startswith("# "):
        raise ScaffoldError(
            "md 草稿第一行不是 `# 標題` 格式——這份草稿可能不是這支腳本假設的現行格式，"
            "不要硬套，請改用人工轉換"
        )
    title = lines[0][2:].strip()

    n_breakpoint = sum(1 for line in lines if line.strip() == DATE_PLACEHOLDER)
    if n_breakpoint != 1:
        raise ScaffoldError(
            f"md 草稿裡「{DATE_PLACEHOLDER}」這一行應該唯一存在，實際找到 {n_breakpoint} 次——"
            "這份草稿可能不是這支腳本假設的現行格式，不要硬套，請改用人工轉換"
        )
    breakpoint_idx = next(i for i, line in enumerate(lines) if line.strip() == DATE_PLACEHOLDER)

    body_lines = lines[:breakpoint_idx]
    while body_lines and body_lines[-1].strip() == "":
        body_lines.pop()

    summary.append(f"標題：{title}")
    summary.append(f"本文保留到「{DATE_PLACEHOLDER}」之前，捨棄之後 {len(lines) - breakpoint_idx} 行（含延伸閱讀與工作附錄）")

    header = f"<!-- 原標題：{title} -->\n\n"
    return header + "\n".join(body_lines) + "\n"


def scaffold(slug, force):
    draft_html = DRAFTS_DIR / f"{slug}.html"
    draft_md = DRAFTS_DIR / f"{slug}.md"
    out_html = ARTICLES_DIR / f"{slug}.html"
    out_md = ARTICLES_DIR / f"{slug}.md"

    if not draft_html.exists():
        raise ScaffoldError(f"找不到草稿：{draft_html}")
    if not draft_md.exists():
        raise ScaffoldError(f"找不到草稿：{draft_md}")
    if not force:
        existing = [p for p in (out_html, out_md) if p.exists()]
        if existing:
            names = "、".join(str(p) for p in existing)
            raise ScaffoldError(f"目標檔案已存在，拒絕覆蓋（加 --force 才會覆蓋）：{names}")

    html_text, html_crlf = read_text(draft_html)
    md_text, md_crlf = read_text(draft_md)

    html_summary, md_summary = [], []
    new_html = transform_html(html_text, html_summary)
    new_md = transform_md(md_text, md_summary)

    write_text(out_html, new_html, html_crlf)
    write_text(out_md, new_md, md_crlf)

    return html_summary, md_summary


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(
        description="把 docs/drafts/<slug>.html / .md 轉成 articles/<slug>.html / .md 的機械式樣板轉換"
    )
    parser.add_argument("slug", help="文章 slug，例如 gougou-tingdedong-mingzi")
    parser.add_argument("--force", action="store_true", help="目標檔案已存在也覆蓋")
    args = parser.parse_args()

    try:
        html_summary, md_summary = scaffold(args.slug, args.force)
    except ScaffoldError as e:
        print(f"錯誤：{e}")
        return 1

    print(f"已產生 articles/{args.slug}.html：")
    for line in html_summary:
        print("  " + line)
    print(f"已產生 articles/{args.slug}.md：")
    for line in md_summary:
        print("  " + line)
    print()
    print("這支腳本只處理這兩個檔案本身。還需要另外手動或交給 agent 處理：")
    print("  - articles/index.html 的文章卡片")
    print("  - 首頁／工具頁／FAQ 的交叉連結")
    print("  - sitemap.xml")
    print("建議接著跑：")
    print("  python scripts/build_sitemap.py")
    print("  python scripts/sync_shared_chrome.py --check")
    return 0


if __name__ == "__main__":
    sys.exit(main())
