#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把 docs/drafts/<slug>.html / .md 轉成 articles/<slug>.html / .md。

這支腳本只做機械式的字串置換（不做語意判斷），目的是取代「每次上架新文章都要
讓 LLM agent 重新輸出一次完整頁面骨架」這個純轉檔步驟。

用法：在 repo 根目錄執行
    python scripts/scaffold_article.py <slug>           # 轉換，目標檔案已存在就報錯
    python scripts/scaffold_article.py <slug> --force   # 目標檔案存在也覆蓋
    python scripts/scaffold_article.py <slug> --drafts <資料夾>   # 草稿不在這個 repo 的 docs/drafts 時指定
英文文章（輸出到 en/articles/，slug 可以一次給多個）：
    python scripts/scaffold_article.py --lang en <slug> [<slug>…] --drafts <資料夾> [--force]
    python scripts/scaffold_article.py --lang en --publish 2026-12-30 [<slug>…]
        上線當天填發布日期。直接改 en/articles/ 裡已產生的頁面，不讀草稿；
        沒給 slug 就填所有還沒填日期的英文文章，已填的不會動。

以下先寫中文文章的規則，英文不同的地方在後面「英文文章」。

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
5. 延伸閱讀區前後加上 <!-- ARTICLES:RELATED:START/END --> 標記（英文文章也是），
   草稿已經有就不重複加。區塊內容之後由 build_article_links.py 依清單產生。

MD（docs/drafts/<slug>.md → articles/<slug>.md）：
1. 草稿第一行必須是 `# {標題}` 格式，讀出標題文字，在輸出最前面加一行
   `<!-- 原標題：{標題} -->` 和一個空行，再接原本的內容（含這個 `# 標題`
   本身）。
2. 內容保留到「發布於 上架時填」那一行為止：不含這行，也不含它前後的
   空行與分隔線（那一行以後是草稿專用的發布日期占位、延伸閱讀、回工具
   頁連結，以及「## 附：」開頭的工作附錄，正式版不留）。這一行同樣必須
   在草稿裡唯一存在，抓不到或超過一次就報錯。

這支腳本不處理：延伸閱讀的內容、列表頁與首頁的文章卡片（在 scripts/articles/
的清單加一筆，再跑 build_article_links.py），以及工具頁/FAQ/sitemap 的交叉連結。

已知限制：上面的斷點規則只對「發布於 上架時填」這個現行草稿格式成立。
2026 年 12 月中以前的幾篇舊草稿（例如最早的寵物分類三篇、多篇「常見名字」
分類文章）沒有這一行，html 也沒有 canonical／og／twitter 這些 meta
標籤、md 第一行也可能不是 `# 標題`。這支腳本遇到這種草稿會直接報錯，
不會硬套規則產生錯誤結果；這類舊草稿請改用人工轉換。

英文文章（--lang en）：
- 日期列認「Published: to be filled」。轉換時保留原字，前面加一行 PLACEHOLDER 註解，
  讓 check_en_site.py 列進「未填」，忘了填就不會上線；--publish 填日期時一起拿掉。
  用 --force 重新產生已經填過日期的頁面，會沿用原本的日期。
- GA4、HREFLANG、頁首、頁尾直接用 sync_shared_chrome.py 的規則填成英文版。
- <head> 照現有英文頁：資源用 / 開頭的路徑；網站名稱是 NameChop；沒有 og:locale；
  分享圖換成英文版 assets/og-image-en.png（og:image、og:image:alt、twitter:image），
  twitter:card 用 summary_large_image。草稿原有的分享圖 meta 先刪再加，不會重複。
- 麵包屑改連 /en/ 與 /en/articles/；英文區沒有廣告版位，拿掉草稿的 ad-slot。
- canonical 與 og:url 不是 https://getnamechop.com/en/articles/<slug> 就報錯。
- md 的規則和中文相同，只是斷點改認英文日期列。
"""

import argparse
import datetime
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DRAFTS_DIR = ROOT / "docs" / "drafts"
ARTICLES_DIR = ROOT / "articles"
GA4_PARTIAL = ROOT / "partials" / "ga4.html"

ROBOTS_LINE = '<meta name="robots" content="noindex">'
DATE_PLACEHOLDER = "發布於 上架時填"
HEAD_OPEN = "<head>"

EN_ARTICLES_DIR = ROOT / "en" / "articles"
EN_URL = "https://getnamechop.com/en/articles/"
EN_DATE_PLACEHOLDER = "Published: to be filled"
EN_DATE_TODO = "    <!-- PLACEHOLDER: 發布日期，上線當天跑 scaffold_article.py --lang en --publish YYYY-MM-DD -->\n"
EN_DATE_LINE = '    <p class="doc-updated">{}</p>\n'
EN_OG_IMAGE = "https://getnamechop.com/assets/og-image-en.png"
EN_OG_IMAGE_ALT = "NameChop: Find a Chinese name that sounds natural"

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

    # 5. 延伸閱讀區的標記
    return add_related_markers(text, summary)


def add_related_markers(text, summary):
    """在延伸閱讀區前後加 ARTICLES:RELATED 標記，已經有就不動。"""
    start, end = "<!-- ARTICLES:RELATED:START -->", "<!-- ARTICLES:RELATED:END -->"
    counts = (text.count(start), text.count(end))
    if counts == (1, 1):
        summary.append("草稿已有 ARTICLES:RELATED 標記，沿用")
        return text
    if counts != (0, 0):
        raise ScaffoldError(f"html 裡的 ARTICLES:RELATED 標記應各有一個（START {counts[0]} 個、END {counts[1]} 個）")
    text, n = re.subn(r'^([ \t]*)<section class="related-articles">.*?</section>[ \t]*\n',
                      lambda m: f"{m[1]}{start}\n{m[0]}{m[1]}{end}\n", text, flags=re.S | re.M)
    if n != 1:
        raise ScaffoldError(f"html 裡的延伸閱讀區應該唯一存在，實際找到 {n} 次，無法加標記")
    summary.append("延伸閱讀區加上 ARTICLES:RELATED 標記")
    return text


def replace_once(text, pattern, new, what):
    """pattern 是正規表達式，必須剛好出現一次；new 照字面放入。"""
    text, n = re.subn(pattern, lambda m: new, text, flags=re.S)
    if n != 1:
        raise ScaffoldError(f"html 裡的{what}應該唯一存在，實際找到 {n} 次")
    return text


def transform_html_en(text, summary, slug):
    from sync_shared_chrome import load_config, sync_page

    url = EN_URL + slug
    for tag in (f'<link rel="canonical" href="{url}">\n', f'<meta property="og:url" content="{url}">\n'):
        if text.count(tag) != 1:
            raise ScaffoldError(f"html 裡應該有一行 {tag.strip()}")

    # <head>：刪掉英文頁沒有的 meta 與草稿的分享圖，換上英文分享圖，加上共用區塊的標記
    text = re.sub(r'<meta (name="robots"|property="og:locale"|property="og:image(?::alt)?"|name="twitter:image(?::alt)?")[^>]*>\n', "", text)
    text = replace_once(text, r'<meta property="og:site_name" content="[^"]*">',
                        '<meta property="og:site_name" content="NameChop">', " og:site_name ")
    text = replace_once(text, r'<meta name="twitter:card" content="[^"]*">',
                        '<meta name="twitter:card" content="summary_large_image">', " twitter:card ")
    for name, tags in (
        ('property="og:description"', f'<meta property="og:image" content="{EN_OG_IMAGE}">\n'
                                      f'<meta property="og:image:alt" content="{EN_OG_IMAGE_ALT}">\n'),
        ('name="twitter:description"', f'<meta name="twitter:image" content="{EN_OG_IMAGE}">\n'),
    ):
        lines = re.findall(rf'<meta {name} content="[^"]*">\n', text)
        if len(lines) != 1:
            raise ScaffoldError(f"html 裡的 {name} 應該唯一存在，實際找到 {len(lines)} 次")
        text = text.replace(lines[0], lines[0] + tags)
    text = replace_once(text, r"<head>\n", "<head>\n<!-- SHARED:GA4:START -->\n<!-- SHARED:GA4:END -->\n", " <head> ")
    canonical = f'<link rel="canonical" href="{url}">\n'
    text = text.replace(canonical, canonical + "<!-- SHARED:HREFLANG:START -->\n<!-- SHARED:HREFLANG:END -->\n")
    summary.append("<head> 改成英文頁格式，刪掉 noindex，分享圖換成英文版")

    # 麵包屑與廣告版位
    text = replace_once(text, r'<a href="/(?:en/)?">Home</a> &gt; <a href="/(?:en/)?articles/">Articles</a> &gt; ',
                        '<a href="/en/">Home</a> &gt; <a href="/en/articles/">Articles</a> &gt; ', "麵包屑")
    text = re.sub(r'  <div class="ad-slot">.*?</div>\n\n?', "", text, flags=re.S)
    summary.append("麵包屑改連英文區，拿掉廣告版位")

    text = add_related_markers(text, summary)

    # 發布日期先不填
    line = EN_DATE_LINE.format(EN_DATE_PLACEHOLDER)
    text = replace_once(text, re.escape(line), EN_DATE_TODO + line, f"「{EN_DATE_PLACEHOLDER}」")
    summary.append(f"保留「{EN_DATE_PLACEHOLDER}」，上線當天用 --publish 填")

    # 共用區塊
    for block in ("HEADER", "FOOTER"):
        if f"<!-- SHARED:{block}:START -->" not in text:
            raise ScaffoldError(f"html 裡沒有 SHARED:{block} 標記")
    text = sync_page(f"en/articles/{slug}.html", text, load_config(ROOT), ROOT, [])
    summary.append("GA4、HREFLANG、頁首、頁尾填成英文版")
    return text


def publish_en(slugs, date):
    """把已產生的英文文章填上發布日期，回傳填了哪些。"""
    todo = EN_DATE_TODO + EN_DATE_LINE.format(EN_DATE_PLACEHOLDER)
    done = EN_DATE_LINE.format(f"Published: {date:%B} {date.day}, {date.year}")
    paths = [EN_ARTICLES_DIR / f"{s}.html" for s in slugs]
    if not slugs:
        paths = [p for p in sorted(EN_ARTICLES_DIR.glob("*.html")) if todo in read_text(p)[0]]
    output = []
    for path in paths:
        text, crlf = read_text(path)
        if text.count(todo) != 1:
            raise ScaffoldError(f"{path} 沒有待填的日期列，可能已經填過，全部都沒有寫入")
        output.append((path, text.replace(todo, done), crlf))
    for item in output:
        write_text(*item)
    return [path.stem for path in paths]


def transform_md(text, summary, placeholder=DATE_PLACEHOLDER):
    lines = text.split("\n")
    if not lines or not lines[0].startswith("# "):
        raise ScaffoldError(
            "md 草稿第一行不是 `# 標題` 格式——這份草稿可能不是這支腳本假設的現行格式，"
            "不要硬套，請改用人工轉換"
        )
    title = lines[0][2:].strip()

    n_breakpoint = sum(1 for line in lines if line.strip() == placeholder)
    if n_breakpoint != 1:
        raise ScaffoldError(
            f"md 草稿裡「{placeholder}」這一行應該唯一存在，實際找到 {n_breakpoint} 次——"
            "這份草稿可能不是這支腳本假設的現行格式，不要硬套，請改用人工轉換"
        )
    breakpoint_idx = next(i for i, line in enumerate(lines) if line.strip() == placeholder)

    body_lines = lines[:breakpoint_idx]
    while body_lines and body_lines[-1].strip() == "":
        body_lines.pop()

    summary.append(f"標題：{title}")
    summary.append(f"本文保留到「{placeholder}」之前，捨棄之後 {len(lines) - breakpoint_idx} 行（含延伸閱讀與工作附錄）")

    header = f"<!-- 原標題：{title} -->\n\n"
    return header + "\n".join(body_lines) + "\n"


def scaffold(slug, force, lang="zh", drafts_dir=DRAFTS_DIR):
    out_dir = EN_ARTICLES_DIR if lang == "en" else ARTICLES_DIR
    draft_html = drafts_dir / f"{slug}.html"
    draft_md = drafts_dir / f"{slug}.md"
    out_html = out_dir / f"{slug}.html"
    out_md = out_dir / f"{slug}.md"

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
    if lang == "en":
        new_html = transform_html_en(html_text, html_summary, slug)
        new_md = transform_md(md_text, md_summary, EN_DATE_PLACEHOLDER)
        dated = out_html.exists() and re.search(r'    <p class="doc-updated">Published: \w+ \d+, \d{4}</p>\n', read_text(out_html)[0])
        if dated:
            new_html = new_html.replace(EN_DATE_TODO + EN_DATE_LINE.format(EN_DATE_PLACEHOLDER), dated.group(0))
            html_summary.append(f"沿用原本的日期：{dated.group(0).strip()}")
        out_dir.mkdir(parents=True, exist_ok=True)
    else:
        new_html = transform_html(html_text, html_summary)
        new_md = transform_md(md_text, md_summary)

    write_text(out_html, new_html, html_crlf)
    write_text(out_md, new_md, md_crlf)

    return html_summary, md_summary


def main_en(args):
    try:
        if args.publish:
            done = publish_en(args.slug, args.publish)
            print(f"已填發布日期 {args.publish}，共 {len(done)} 篇：" + "、".join(done))
            return 0
        for slug in args.slug:
            html_summary, md_summary = scaffold(slug, args.force, "en", args.drafts)
            print(f"已產生 en/articles/{slug}.html、.md：")
            for line in html_summary + md_summary:
                print("  " + line)
    except ScaffoldError as e:
        print(f"錯誤：{e}")
        return 1
    print()
    print("還需要另外處理：在 scripts/articles/en.json 加上這篇、相關頁面的連結、sitemap.xml（英文區上線時才產生）")
    print("建議接著跑：")
    print("  python scripts/build_article_links.py")
    print("  python scripts/sync_shared_chrome.py --check")
    print("  python -X utf8 scripts/check_en_site.py")
    print("  check_related.py --lang en --root <這個 repo 的資料夾>")
    return 0


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(
        description="把 docs/drafts/<slug>.html / .md 轉成 articles/<slug>.html / .md 的機械式樣板轉換"
    )
    parser.add_argument("slug", nargs="*", help="文章 slug，例如 gougou-tingdedong-mingzi；英文可以一次給多個")
    parser.add_argument("--lang", choices=("zh", "en"), default="zh", help="文章語言，預設 zh；en 輸出到 en/articles/")
    parser.add_argument("--drafts", type=Path, default=DRAFTS_DIR, help="草稿資料夾，預設是這個 repo 的 docs/drafts")
    parser.add_argument("--publish", type=datetime.date.fromisoformat, metavar="YYYY-MM-DD",
                        help="只用於英文：替已產生的頁面填發布日期，沒給 slug 就填全部還沒填的")
    parser.add_argument("--force", action="store_true", help="目標檔案已存在也覆蓋")
    args = parser.parse_args()
    if args.publish and args.lang != "en":
        parser.error("--publish 只用於 --lang en")
    if not args.publish and not args.slug:
        parser.error("要給文章 slug")
    if args.lang == "zh" and len(args.slug) != 1:
        parser.error("中文文章一次轉一篇")

    if args.lang == "en":
        return main_en(args)
    slug = args.slug[0]

    try:
        html_summary, md_summary = scaffold(slug, args.force, drafts_dir=args.drafts)
    except ScaffoldError as e:
        print(f"錯誤：{e}")
        return 1

    print(f"已產生 articles/{slug}.html：")
    for line in html_summary:
        print("  " + line)
    print(f"已產生 articles/{slug}.md：")
    for line in md_summary:
        print("  " + line)
    print()
    print("這支腳本只處理這兩個檔案本身。還需要另外手動或交給 agent 處理：")
    print("  - 在 scripts/articles/zh.json 加上這篇（列表卡片與延伸閱讀由 build_article_links.py 產生）")
    print("  - 工具頁／FAQ 的交叉連結")
    print("  - sitemap.xml")
    print("建議接著跑：")
    print("  python scripts/build_article_links.py")
    print("  python scripts/build_sitemap.py")
    print("  python scripts/sync_shared_chrome.py --check")
    return 0


if __name__ == "__main__":
    sys.exit(main())
