#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
依文章清單 scripts/articles/<語言>.json，產生列表頁、延伸閱讀區與首頁文章卡片。
每篇文章的標題、摘要、分區與順序只寫在清單裡，頁面由這支腳本填。

用法（在 repo 根目錄執行）：
    python scripts/build_article_links.py              # 寫回有變動的頁面
    python scripts/build_article_links.py --check      # 只檢查不寫入，有頁面需要更新就列出並回傳 1
    python scripts/build_article_links.py --lang en    # 只處理一種語言
結束碼：0 正常；1 --check 發現需要更新；2 清單或頁面有錯，沒有寫入任何檔案。

只覆寫下面兩行標記之間的內容，標記各自單獨一行：
    <!-- ARTICLES:名稱:START -->
    <!-- ARTICLES:名稱:END -->
名稱：
    JUMP     列表頁的分區跳轉按鈕
    LIST     列表頁的全部分區與卡片
    RELATED  文章頁的整個延伸閱讀區
    HOME     首頁的文章卡片
頁首、頁尾等 SHARED 標記由 sync_shared_chrome.py 管理，兩種標記的範圍不能重疊。

延伸閱讀是同一分區往下兩篇，到底繞回第一篇。分區不足 3 篇時有幾篇列幾篇，不重複也不連自己。

清單欄位：
    code          語言代碼，要和檔名、下面的 LANGS 一致
    articleBase   文章網址開頭，例如 /articles/
    relatedTitle  延伸閱讀區的標題
    home          首頁卡片，依顯示順序。summary 省略時用該篇文章的 summary
    groups        分區，依列表頁順序
        id、title、jumpLabel    分區的錨點、標題、跳轉按鈕文字
        toolUrl、toolText       延伸閱讀區最後的工具連結
        articles                文章，依列表頁順序
            slug      檔名（不含 .html），不可重複
            no        對照用的編號，腳本不使用，可以是空字串
            title     要和該頁 h1 的文字相同
            summary   卡片摘要
            noBreak   可省略。摘要裡不要斷行的詞，會包上 <span class="no-break">
文字一律寫純文字，HTML 跳脫由腳本處理。

新增文章：把 .html 放進文章資料夾（要有 RELATED 標記），在清單加一筆，再執行一次。
新增語言：在 LANGS 加一筆、新增一份清單 JSON、準備好有標記的列表頁與首頁，程式不用改。
"""

import argparse
import html
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LISTS = Path("scripts/articles")

# 語言代碼 → 文章資料夾（裡面的 index.html 是列表頁）與首頁。沒列在這裡的語言一律報錯。
LANGS = {
    "zh": {"articles": "articles", "home": "index.html"},
    "en": {"articles": "en/articles", "home": "en/index.html"},
}

# 每一層的欄位與型別；標 OPTIONAL 的可以省略，EMPTY_OK 的可以是空字串
FIELDS = {
    "清單": {"code": str, "articleBase": str, "relatedTitle": str, "home": list, "groups": list},
    "home": {"slug": str, "summary": str},
    "分區": {"id": str, "title": str, "jumpLabel": str, "toolUrl": str, "toolText": str, "articles": list},
    "文章": {"slug": str, "no": str, "title": str, "summary": str, "noBreak": list},
}
OPTIONAL = {("home", "summary"), ("文章", "noBreak")}
EMPTY_OK = {("文章", "no")}

SLUG_RE = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
H1_RE = re.compile(r"<h1\b[^>]*>(.*?)</h1>", re.S | re.I)
MARKER_RE = re.compile(r"<!--\s*(ARTICLES|SHARED)\s*:\s*([\w-]+)\s*:\s*(START|END)\s*-->", re.I)


def esc(text):
    return html.escape(text, quote=False)


def attr(text):
    return html.escape(text, quote=True)


def plain(fragment):
    return html.unescape(re.sub(r"<[^>]+>", "", fragment)).strip()


# ---------- 清單 ----------

def check_fields(item, kind, where, errors):
    """欄位齊全、型別正確、沒有空白或不認得的欄位。回傳這一筆能不能用。"""
    if not isinstance(item, dict):
        errors.append(f"{where}：應該是一個物件")
        return False
    before = len(errors)
    for key in item.keys() - FIELDS[kind].keys():
        errors.append(f"{where}：不認得的欄位 {key}")
    for key, expected in FIELDS[kind].items():
        if key not in item:
            if (kind, key) not in OPTIONAL:
                errors.append(f"{where}：缺少 {key}")
            continue
        value = item[key]
        if not isinstance(value, expected):
            errors.append(f"{where}：{key} 的型別不對")
        elif not value and (kind, key) not in EMPTY_OK:
            errors.append(f"{where}：{key} 是空的")
        elif expected is str and (value != value.strip() or "\n" in value or "\r" in value):
            errors.append(f"{where}：{key} 只有空白、前後有空白或含有換行")
    return len(errors) == before


def load_list(root, code, errors):
    """讀一種語言的清單並檢查內容，有錯就記進 errors 並回傳 None。"""
    rel = (LISTS / f"{code}.json").as_posix()
    path = root / rel
    if not path.is_file():
        errors.append(f"{rel}：找不到清單")
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except ValueError as e:
        errors.append(f"{rel}：讀取失敗，{e}")
        return None

    before = len(errors)
    if not check_fields(data, "清單", rel, errors):
        return None
    if data["code"] != code:
        errors.append(f"{rel}：code 是 {data['code']}，應為 {code}")
    base = f"/{LANGS[code]['articles']}/"
    if data["articleBase"] != base:
        errors.append(f"{rel}：articleBase 是 {data['articleBase']}，應為 {base}")

    ids, slugs = set(), set()
    for i, group in enumerate(data["groups"], 1):
        where = f"{rel} 第 {i} 個分區"
        if not check_fields(group, "分區", where, errors):
            continue
        if group["id"] in ids:
            errors.append(f"{where}：id {group['id']} 重複")
        ids.add(group["id"])
        for j, article in enumerate(group["articles"], 1):
            where = f"{rel} {group['id']} 第 {j} 篇"
            if not check_fields(article, "文章", where, errors):
                continue
            slug = article["slug"]
            if not SLUG_RE.fullmatch(slug):
                errors.append(f"{where}：slug {slug} 只能用小寫英文、數字與連字號")
            if slug in slugs:
                errors.append(f"{where}：slug {slug} 重複")
            slugs.add(slug)
            for word in article.get("noBreak", []):
                if not isinstance(word, str) or not word.strip() or word not in article["summary"]:
                    errors.append(f"{where}：noBreak 的 {word!r} 不在 summary 裡")

    if len(errors) > before:  # 分區有錯時 slug 不完整，先不比對首頁
        return None
    seen = set()
    for i, card in enumerate(data["home"], 1):
        where = f"{rel} home 第 {i} 筆"
        if not check_fields(card, "home", where, errors):
            continue
        if card["slug"] not in slugs:
            errors.append(f"{where}：清單裡沒有 {card['slug']}")
        if card["slug"] in seen:
            errors.append(f"{where}：slug {card['slug']} 重複")
        seen.add(card["slug"])
    return data if len(errors) == before else None


# ---------- 產生內容（每個函式回傳一串不含換行的行） ----------

def summary_html(article):
    words = sorted(map(esc, article.get("noBreak", [])), key=len, reverse=True)
    text = esc(article["summary"])
    if words:
        text = re.sub("|".join(map(re.escape, words)), lambda m: f'<span class="no-break">{m.group()}</span>', text)
    return text


def render_jump(data):
    return [f'    <a href="#{attr(g["id"])}">{esc(g["jumpLabel"])}</a>' for g in data["groups"]]


def render_list(data):
    lines = []
    for group in data["groups"]:
        lines += [f'  <div class="article-list-group" id="{attr(group["id"])}">',
                  f'    <h2>{esc(group["title"])}</h2>']
        for a in group["articles"]:
            lines += ['    <div class="article-list-item">',
                      f'      <h3><a href="{attr(data["articleBase"] + a["slug"])}" class="article-list-link">{esc(a["title"])}</a></h3>',
                      f'      <p>{summary_html(a)}</p>',
                      '    </div>']
        lines.append('  </div>')
    return lines


def related(articles, i):
    """同區往下兩篇，到底繞回；不足 3 篇時不重複、不連自己。"""
    return [articles[(i + step) % len(articles)] for step in range(1, min(3, len(articles)))]


def render_related(data, group, i):
    lines = ['  <section class="related-articles">', f'    <h2>{esc(data["relatedTitle"])}</h2>']
    items = [f'      <li><a href="{attr(data["articleBase"] + a["slug"])}">{esc(a["title"])}</a></li>'
             for a in related(group["articles"], i)]
    if items:
        lines += ['    <ul>', *items, '    </ul>']
    return lines + [f'    <p><a href="{attr(group["toolUrl"])}">{esc(group["toolText"])}</a></p>', '  </section>']


def render_home(data):
    articles = {a["slug"]: a for g in data["groups"] for a in g["articles"]}
    lines = []
    for card in data["home"]:
        a = articles[card["slug"]]
        summary = esc(card["summary"]) if "summary" in card else summary_html(a)
        lines += [f'      <a href="{attr(data["articleBase"] + a["slug"])}" class="featured-article-card">',
                  f'        <h3>{esc(a["title"])}</h3>',
                  f'        <p>{summary}</p>',
                  '      </a>']
    return lines


# ---------- 頁面 ----------

def find_regions(text, names, rel, errors):
    """找出每組 ARTICLES 標記之間的範圍 {名稱: (開頭, 結尾)}，標記有任何問題就記進 errors。"""
    before = len(errors)
    marks = {}
    for m in MARKER_RE.finditer(text):
        kind, name, side = m.group(1).upper(), m.group(2), m.group(3).upper()
        marks.setdefault((kind, name), []).append((side, m))
        if kind == "ARTICLES" and name not in names:
            errors.append(f"{rel}：不該有 ARTICLES:{name} 標記")

    regions, spans = {}, []
    for name in names:
        found = marks.get(("ARTICLES", name), [])
        starts, ends = ([m for side, m in found if side == s] for s in ("START", "END"))
        if len(starts) != 1 or len(ends) != 1:
            errors.append(f"{rel}：ARTICLES:{name} 標記應各有一個（START {len(starts)} 個、END {len(ends)} 個）")
            continue
        start, end = starts[0], ends[0]
        if end.start() < start.start():
            errors.append(f"{rel}：ARTICLES:{name} 的 END 在 START 前面")
            continue
        alone = True
        for side, m in (("START", start), ("END", end)):
            line_start = text.rfind("\n", 0, m.start()) + 1
            line_end = text.find("\n", m.end())
            line = text[line_start:line_end if line_end != -1 else len(text)]
            if line.strip() != f"<!-- ARTICLES:{name}:{side} -->":
                errors.append(f"{rel}：ARTICLES:{name}:{side} 標記寫法不對，或沒有單獨一行")
                alone = False
        if alone:
            regions[name] = (text.index("\n", start.end()) + 1, text.rfind("\n", 0, end.start()) + 1)
            spans.append((start.start(), end.end(), name))

    spans.sort()
    for (_, prev_end, prev), (nxt_start, _, nxt) in zip(spans, spans[1:]):
        if nxt_start < prev_end:
            errors.append(f"{rel}：ARTICLES:{prev} 和 ARTICLES:{nxt} 重疊")
    for (kind, name), found in marks.items():
        if kind != "SHARED":
            continue
        lo, hi = min(m.start() for _, m in found), max(m.end() for _, m in found)
        for start, end, own in spans:
            if start < hi and lo < end:
                errors.append(f"{rel}：ARTICLES:{own} 和 SHARED:{name} 重疊")
    return regions if len(errors) == before else None


def update_page(root, rel, blocks, title, errors):
    """回傳 (原內容, 新內容)，有錯時回傳 None。blocks 是 {名稱: 行}；title 有給就和 h1 比對。"""
    path = root / rel
    if not path.is_file():
        errors.append(f"{rel}：檔案不存在")
        return None
    try:
        text = path.read_bytes().decode("utf-8")
    except UnicodeDecodeError:
        errors.append(f"{rel}：不是 UTF-8 編碼")
        return None
    if title is not None:
        h1 = [plain(h) for h in H1_RE.findall(text)]
        if h1 != [title]:
            errors.append(f"{rel}：清單標題和 h1 不同\n    清單：{title}\n    h1：{'／'.join(h1) or '（沒有 h1）'}")
    regions = find_regions(text, blocks, rel, errors)
    if regions is None:
        return None
    newline = "\r\n" if "\r\n" in text else "\n"
    new = text
    for name, (start, end) in sorted(regions.items(), key=lambda r: r[1], reverse=True):
        new = new[:start] + "".join(line + newline for line in blocks[name]) + new[end:]
    return text, new


def build(root, code, errors, warnings):
    """回傳這種語言的 {相對路徑: (原內容, 新內容)}。"""
    data = load_list(root, code, errors)
    if data is None:
        return {}
    folder, home = LANGS[code]["articles"], LANGS[code]["home"]
    pages = {f"{folder}/index.html": ({"JUMP": render_jump(data), "LIST": render_list(data)}, None),
             home: ({"HOME": render_home(data)}, None)}
    listed = set()
    for group in data["groups"]:
        if len(group["articles"]) < 3:
            warnings.append(f"{code} 的 {group['id']} 不足 3 篇，延伸閱讀少於兩篇")
        for i, article in enumerate(group["articles"]):
            listed.add(article["slug"])
            pages[f"{folder}/{article['slug']}.html"] = ({"RELATED": render_related(data, group, i)}, article["title"])
    for path in sorted((root / folder).glob("*.html")):
        if path.stem != "index" and path.stem not in listed:
            errors.append(f"{folder}/{path.name}：有網頁，但 {LISTS.as_posix()}/{code}.json 沒有這篇")
    return {rel: update_page(root, rel, blocks, title, errors) for rel, (blocks, title) in pages.items()}


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="依 scripts/articles/ 的清單產生文章列表、延伸閱讀與首頁卡片")
    parser.add_argument("--check", action="store_true", help="只檢查不寫入，有頁面需要更新時回傳 1")
    parser.add_argument("--lang", help="只處理一種語言，例如 en；沒給就處理全部")
    args = parser.parse_args()

    errors, warnings, results = [], [], {}
    known = "、".join(LANGS)
    if args.lang is not None and args.lang not in LANGS:
        errors.append(f"不認得的語言 {args.lang}，目前有 {known}")
    for path in sorted((ROOT / LISTS).glob("*.json")):
        if path.stem not in LANGS:
            errors.append(f"{LISTS.as_posix()}/{path.name}：不認得的語言 {path.stem}，目前有 {known}")
    if not errors:
        for code in [args.lang] if args.lang else LANGS:
            results.update(build(ROOT, code, errors, warnings))
    if errors:
        for line in errors:
            print("錯誤：" + line)
        print(f"共 {len(errors)} 個錯誤，沒有寫入任何檔案。")
        return 2

    changed = [rel for rel, (old, new) in results.items() if old != new]
    if not args.check:
        for rel in changed:
            (ROOT / rel).write_bytes(results[rel][1].encode("utf-8"))
    for line in warnings:
        print("警告：" + line)
    print(f"檢查 {len(results)} 個頁面，{len(changed)} 個{'需要' if args.check else '已'}更新。")
    for rel in changed:
        print("  " + rel)
    return 1 if args.check and changed else 0


if __name__ == "__main__":
    sys.exit(main())
