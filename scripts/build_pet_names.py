# -*- coding: utf-8 -*-
"""產生寵物名字產生器的正式資料檔 data/pet-names.json（2026-12-10）。

用法（從專案根目錄執行）：
  python scripts/build_pet_names.py           讀草稿、檢查、寫出 data/pet-names.json
  python scripts/build_pet_names.py --check   只檢查，不寫檔；data/pet-names.json 跟草稿算出的內容不同時結束碼 1

來源是 docs/research/pet-tool/names/ 的 chars.json（單字表）、names.json（整組名字）、blocklist.json（排除清單）。
docs/ 不在 git 裡，所以 data/pet-names.json 才是網站實際載入、會進版控的正式資料；草稿改了就重跑這支腳本。

輸出欄位用精簡鍵，物種、角色、風格、毛色、性別存成 lists 裡的索引：
  lists：species（貓、狗、兔、通用）、roles（本體、前綴、後綴）、styles（7 種）、colors（6 種）、genders（偏公、偏母、中性）
  chars 每筆：c 字、p 無聲調拼音、r 角色索引、s 物種索引、t 風格索引、o 毛色索引、g 性別索引、m 字義
  names 每筆：n 名字、p 無聲調拼音（以空白分隔，英文與日文羅馬拼音是空字串）、s、t、o、g 同上、m 一句由來
  blocked：排除清單的名字（字串陣列）。整組名字不收這些名字，前端湊字時也會略過。
好喊難易度（ease）不寫進資料，前端依 validate_names.py 的規則自己算，
比對結果一致由 scripts/check_pet_ease.py 驗證。
"""
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'docs', 'research', 'pet-tool', 'names')
OUT = os.path.join(ROOT, 'data', 'pet-names.json')

SPECIES = ['貓', '狗', '兔', '通用']
ROLES = ['本體', '前綴', '後綴']
STYLES = ['美食甜點', '可愛萌系', '搞笑反差', '優雅文青', '霸氣酷炫', '洋名外來', '祝福好運']
COLORS = ['白', '黑', '橘金', '棕褐', '灰', '花色']
GENDERS = ['偏公', '偏母', '中性']


def load(name):
    with open(os.path.join(SRC, name), encoding='utf-8') as f:
        return json.load(f)


def idx(values, allowed, where, key, allow_empty=False):
    if not isinstance(values, list) or (not values and not allow_empty):
        raise SystemExit(f'{where}：{key} 必須是{"" if allow_empty else "非空"}陣列')
    out = []
    for v in values:
        if v not in allowed:
            raise SystemExit(f'{where}：{key} 有不合法的值 {v}')
        i = allowed.index(v)
        if i not in out:
            out.append(i)
    return out


def text(v, where, key):
    if not isinstance(v, str) or not v.strip():
        raise SystemExit(f'{where}：{key} 空白')
    if '—' in v:
        raise SystemExit(f'{where}：{key} 含破折號')
    return v.strip()


def build():
    chars_src = load('chars.json')['chars']
    names_src = load('names.json')['names']
    blocked = []
    for b in load('blocklist.json')['blocked']:
        nm = b.get('name')
        if not isinstance(nm, str) or not nm:
            raise SystemExit(f'blocklist 格式錯誤：{b}')
        if nm not in blocked:
            blocked.append(nm)
    blocked_set = set(blocked)

    chars, seen = [], set()
    for c in chars_src:
        ch = c.get('char')
        where = f'單字 {ch}'
        if not isinstance(ch, str) or len(ch) != 1 or ch in seen:
            raise SystemExit(f'{where}：char 必須是不重複的一個字')
        seen.add(ch)
        py = c.get('pinyin', '')
        if not re.fullmatch(r'[a-z]+', py):
            raise SystemExit(f'{where}：pinyin 缺少或格式錯誤')
        chars.append({
            'c': ch,
            'p': py,
            'r': idx(c.get('role'), ROLES, where, 'role'),
            's': idx(c.get('species'), SPECIES, where, 'species'),
            't': idx(c.get('styles'), STYLES, where, 'styles'),
            'o': idx(c.get('colors'), COLORS, where, 'colors', allow_empty=True),
            'g': GENDERS.index(c['gender']) if c.get('gender') in GENDERS else None,
            'm': text(c.get('meaning'), where, 'meaning'),
        })
        if chars[-1]['g'] is None:
            raise SystemExit(f'{where}：gender 不合法')

    names, seen, skipped = [], set(), []
    for n in names_src:
        nm = n.get('name')
        where = f'名字 {nm}'
        if not isinstance(nm, str) or not nm or nm in seen:
            raise SystemExit(f'{where}：name 空白或重複')
        seen.add(nm)
        if nm in blocked_set:
            skipped.append(nm)
            continue
        py = n.get('pinyin') or ''
        is_cjk = all('一' <= ch <= '鿿' for ch in nm)
        syl = py.split()
        if is_cjk and len(syl) != len(nm):
            raise SystemExit(f'{where}：pinyin 音節數與字數不符')
        if not is_cjk and syl:
            raise SystemExit(f'{where}：非中文名字不應有 pinyin')
        if not is_cjk and not re.fullmatch(r'[A-Za-z]+', nm):
            raise SystemExit(f'{where}：非中文名字只能是英文字母')
        names.append({
            'n': nm,
            'p': ' '.join(syl),
            's': idx(n.get('species'), SPECIES, where, 'species'),
            't': idx(n.get('styles'), STYLES, where, 'styles'),
            'o': idx(n.get('colors'), COLORS, where, 'colors', allow_empty=True),
            'g': GENDERS.index(n['gender']) if n.get('gender') in GENDERS else None,
            'm': text(n.get('meaning'), where, 'meaning'),
        })
        if names[-1]['g'] is None:
            raise SystemExit(f'{where}：gender 不合法')

    data = {
        '_meta': {
            'description': '寵物名字產生器資料（/pet-name/）。由 scripts/build_pet_names.py 從 docs/research/pet-tool/names/ 的草稿產生，不要手改。欄位說明見該腳本開頭。',
        },
        'lists': {'species': SPECIES, 'roles': ROLES, 'styles': STYLES, 'colors': COLORS, 'genders': GENDERS},
        'chars': chars,
        'names': names,
        'blocked': blocked,
    }
    return data, skipped


def dumps(data):
    # 每筆一行：檔案仍小，git diff 看得出哪筆改了
    lines = ['{']
    lines.append('"_meta":' + json.dumps(data['_meta'], ensure_ascii=False, separators=(',', ':')) + ',')
    lines.append('"lists":' + json.dumps(data['lists'], ensure_ascii=False, separators=(',', ':')) + ',')
    for key in ('chars', 'names'):
        lines.append(f'"{key}":[')
        rows = [json.dumps(x, ensure_ascii=False, separators=(',', ':')) for x in data[key]]
        lines.append(',\n'.join(rows))
        lines.append('],')
    lines.append('"blocked":' + json.dumps(data['blocked'], ensure_ascii=False, separators=(',', ':')))
    lines.append('}')
    return '\n'.join(lines) + '\n'


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    data, skipped = build()
    out = dumps(data)
    json.loads(out)  # 確認輸出是合法 JSON
    if '--check' in sys.argv:
        try:
            with open(OUT, encoding='utf-8') as f:
                cur = f.read()
        except FileNotFoundError:
            cur = ''
        same = cur == out
        print('data/pet-names.json ' + ('與草稿一致' if same else '與草稿不一致，請重跑 python scripts/build_pet_names.py'))
        sys.exit(0 if same else 1)
    with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
        f.write(out)
    print(f'已寫出 data/pet-names.json：單字 {len(data["chars"])}、整組名字 {len(data["names"])}、'
          f'排除清單 {len(data["blocked"])}，{len(out.encode("utf-8")):,} 位元組')
    if skipped:
        print('整組名字裡在排除清單的（已略過）：' + '、'.join(skipped))


if __name__ == '__main__':
    main()
