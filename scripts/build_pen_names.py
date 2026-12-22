# -*- coding: utf-8 -*-
"""產生筆名產生器的正式資料檔（2026-12-22）。

用法（從專案根目錄執行）：
  python scripts/build_pen_names.py           讀草稿、檢查、寫出 5 個 data/*.json
  python scripts/build_pen_names.py --check   只檢查，不寫檔；檔案跟草稿算出的內容不同時結束碼 1

來源是 docs/research/pen-name-tool/（docs/ 不在 git 裡，所以 data/ 的檔案才是網站載入、會進版控的正式資料）。
草稿的「備註」欄是內部審查用，一律不輸出。

輸出（每筆一行，欄位用陣列，順序寫在各檔 _meta.fields）：
  data/pen-names.json      做好的詞 words、現場組字的單字 chars、姓氏讀音 surnames、隨機用的單姓 single 與複姓 compound
  data/poem-names.json     詩詞名（選了詩詞出處，或打開分享連結時才載入）
  data/char-synonyms.json  近義字表（選「從本名變化」才載入）
  data/name-chars.json     適合當名字的字（選「從本名變化」，或指定的字不在單字表時才載入）
  data/pen-exclude.json    排除的名稱（只有筆名與藝名，不放本名）、菜市場名、禁用詞與禁用讀音
"""
import csv
import json
import lzma
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'docs', 'research', 'pen-name-tool')
DRAFT = os.path.join(SRC, 'drafts')
MOE = os.path.join(ROOT, 'docs', 'research', 'caishichang-tool', 'moe', 'dict-revised.json.xz')
DATA = os.path.join(ROOT, 'data')

STYLES = ['文青', '古風', '可愛', '搞笑', '霸氣', '中二']
TYPES = ['詞語', '名', '固定姓名', '疊字']
POS = ['前', '後', '都可']
POEM_KINDS = ['詩經', '楚辭', '唐詩', '宋詞']
TOOLS = ['筆名', '寶寶', '小說']
WIKI = 'https://zh.wikisource.org/wiki/'
CJK = r'[一-鿿]'
ZHUYIN = r'˙?[ㄅ-ㄩ]{1,3}[ˊˇˋ]?'

# 頁面文字不用「你」：草稿的意思欄有「你」的，在這裡換寫法。
MEANING_REWRITE = {
    ('予白', '留一點空白給你'): '留一點空白給別人',
    ('莫回頭', '姓莫，警告你不要往回看'): '姓莫，像在警告別往回看',
    ('子衿', '你的衣領，借指想念的人'): '對方的衣領，借指想念的人',
    # 維基文庫原句作「靁」，名字用通行的「雷」，在意思裡說明。
    ('殷其雷', '隆隆作響的雷聲'): '隆隆作響的雷聲，原句的「靁」是「雷」的古字',
}

# 姓氏讀音：當姓時和 data/char-sounds.json 的主要讀音不同的姓。每個音都跟教育部《重編國語辭典修訂本》
# 「姓」「複姓」義項的注音比對過（check_surnames 會再驗一次）。辭典對同一個姓列兩個音的（朴、逢、郇）不收。
SURNAME_READINGS = {
    '沈': 'ㄕㄣˇ', '單': 'ㄕㄢˋ', '曾': 'ㄗㄥ', '任': 'ㄖㄣˊ', '仇': 'ㄑㄧㄡˊ', '查': 'ㄓㄚ', '解': 'ㄒㄧㄝˋ',
    '尉': 'ㄩˋ', '寧': 'ㄋㄧㄥˋ', '甯': 'ㄋㄧㄥˋ', '應': 'ㄧㄥˋ', '華': 'ㄏㄨㄚˋ', '燕': 'ㄧㄢ', '區': 'ㄡ',
    '翟': 'ㄓㄞˊ', '葛': 'ㄍㄜˇ', '那': 'ㄋㄚ', '過': 'ㄍㄨㄛ', '宓': 'ㄈㄨˊ', '召': 'ㄕㄠˋ', '繆': 'ㄇㄧㄠˋ',
    '覃': 'ㄑㄧㄣˊ', '瞿': 'ㄑㄩ', '蓋': 'ㄍㄜˇ', '樂': 'ㄩㄝˋ', '曲': 'ㄑㄩ',
    '長孫': 'ㄓㄤˇ ㄙㄨㄣ', '尉遲': 'ㄩˋ ㄔˊ', '澹臺': 'ㄊㄢˊ ㄊㄞˊ', '諸葛': 'ㄓㄨ ㄍㄜˊ',
}
# js/novel-name.js 的複姓裡，辭典查不到整個複姓讀音的，不放進隨機複姓。
COMPOUND_SKIP = ['赫連', '宗政', '濮陽', '巫馬']
# 辭典沒有「公孫」這一條，讀音取自同一部辭典的〈公孫丑〉〈公孫弘〉。
COMPOUND_FROM_OTHER = {'公孫': ('公孫丑', 'ㄍㄨㄥ ㄙㄨㄣ')}

# 單獨一個字就不雅、不拿來組名字的字（想放進的字、分享連結讀進來的名字會用到）。
BANNED_CHARS = '屎尿屁屌姦淫嫖娼妓婊賤騷肏屄尻糞'
# 人工放行（blocked.tsv 規則會擋到，但規格 6.4 節寫明放行）。
ALLOW = ['高萬丈']

warnings = []


def fail(msg):
    raise SystemExit('錯誤：' + msg)


def tsv(name, need):
    with open(os.path.join(DRAFT, name), encoding='utf-8-sig') as f:
        lines = f.read().replace('\r\n', '\n').rstrip('\n').split('\n')
    head = lines[0].split('\t')
    for k in need:
        if k not in head:
            fail(f'{name} 缺少欄位 {k}')
    rows = []
    for i, line in enumerate(lines[1:], 2):
        cells = line.split('\t')
        if len(cells) > len(head):
            fail(f'{name} 第 {i} 行欄位太多')
        row = dict(zip(head, [c.strip() for c in cells] + [''] * (len(head) - len(cells))))
        for k in need:
            if not row[k]:
                fail(f'{name} 第 {i} 行「{k}」空白')
        rows.append(row)
    return rows


def split(v):
    return [x for x in v.split('／') if x]


def mask(v, allowed, where):
    m = 0
    for x in split(v):
        if x not in allowed:
            fail(f'{where}：不合法的值 {x}')
        m |= 1 << allowed.index(x)
    if not m:
        fail(f'{where}：不可空白')
    return m


def zhuyin(name, z, where):
    parts = z.split(' ')
    if len(parts) != len(name) or not all(re.fullmatch(ZHUYIN, p) for p in parts):
        fail(f'{where}：注音和字數不符或格式錯誤（{z}）')
    return z


def text(v, where):
    if re.search('[你妳—]|台語|疑似|待核對|待確認|待查', v):
        fail(f'{where}：文字含不可用的字或內部備註（{v}）')
    return v


def meaning(name, v, where):
    return text(MEANING_REWRITE.get((name, v), v), where)


def cjk(name, where, lo=1, hi=5):
    if not re.fullmatch(CJK + '{%d,%d}' % (lo, hi), name):
        fail(f'{where}：不是 {lo} 到 {hi} 個中文字')
    return name


def redup(name):
    return any(a == b for a, b in zip(name, name[1:]))


def js_list(path, const):
    with open(os.path.join(ROOT, path), encoding='utf-8') as f:
        s = f.read()
    m = re.search(const + r'\s*=\s*\[(.*?)\]', s, re.S)
    if not m:
        fail(f'{path} 找不到 {const}')
    return re.findall('"([^"]+)"', m.group(1))


def load_sounds():
    with open(os.path.join(DATA, 'char-sounds.json'), encoding='utf-8') as f:
        return {c: z for z, cs in json.load(f)['sounds'].items() for c in cs}


def check_surnames(compound):
    """跟教育部辭典比對姓氏讀音。"""
    with lzma.open(MOE, 'rt', encoding='utf-8') as f:
        moe = json.load(f)
    want = set(SURNAME_READINGS) | set(compound) | {v[0] for v in COMPOUND_FROM_OTHER.values()}
    found, titles = {}, {}
    for e in moe:
        if e['title'] not in want:
            continue
        for h in e['heteronyms']:
            titles.setdefault(e['title'], set()).add(h.get('bopomofo'))
            if any(re.search('(^|。|複)姓。', d.get('def', '')) for d in h.get('definitions', [])):
                found.setdefault(e['title'], set()).add(h.get('bopomofo'))
    for s, z in SURNAME_READINGS.items():
        if found.get(s) != {z}:
            fail(f'姓氏讀音 {s} {z} 和辭典不符：{found.get(s)}')
    out = {}
    for s in compound:
        if s in COMPOUND_FROM_OTHER:
            title, z = COMPOUND_FROM_OTHER[s]
            if not any(b and b.startswith(z) for b in titles.get(title, ())):
                fail(f'複姓 {s} 讀音和辭典〈{title}〉不符')
        elif len(titles.get(s, ())) == 1:
            z = next(iter(titles[s]))
        else:
            fail(f'複姓 {s} 在辭典查不到唯一讀音：{titles.get(s)}')
        out[s] = z
    return out


def build_words():
    out, index, merged = [], {}, []
    for f in ('words_a.tsv', 'words_b.tsv'):
        for r in tsv(f, ['名字', '注音', '風格', '類型', '意思']):
            n = r['名字']
            where = f'{f} {n}'
            cjk(n, where, 1, 4)
            if r['類型'] not in TYPES:
                fail(f'{where}：類型 {r["類型"]} 不合法')
            t = TYPES.index(r['類型'])
            s = mask(r['風格'], STYLES, where)
            if n in index:
                old = out[index[n]]
                if old[2] != t or old[1] != r['注音']:
                    fail(f'{where}：重複，而且類型或注音不同')
                old[3] |= s
                merged.append(n)
                continue
            if t == 3 and not redup(n):
                fail(f'{where}：類型是疊字但沒有相鄰兩字相同')
            if t != 3 and redup(n) and not (t == 2 and '疊字' in r['備註']):
                warnings.append(f'{where}：有相鄰兩字相同，但類型不是疊字')
            if '疊字' in r['備註'] and not redup(n):
                fail(f'{where}：備註寫疊字但沒有相鄰兩字相同')
            if t == 1 and len(n) > 2:
                fail(f'{where}：「名」最多 2 個字')
            if t == 0 and len(n) < 2:
                fail(f'{where}：「詞語」至少 2 個字')
            row = [n, zhuyin(n, r['注音'], where), t, s, meaning(n, r['意思'], where)]
            if t == 2:
                row.append(2 if '複姓' in r['備註'] else 1)
            index[n] = len(out)
            out.append(row)
    return out, merged


def build_chars():
    out, index = [], set()
    dropped = 0
    for f in ('chars_a.tsv', 'chars_b.tsv'):
        for r in tsv(f, ['字', '注音', '風格', '位置', '字義']):
            c = r['字']
            where = f'{f} {c}'
            cjk(c, where, 1, 1)
            if r['風格'] == '搞笑':
                dropped += 1
                continue
            s = mask(r['風格'], STYLES, where)
            if r['位置'] not in POS:
                fail(f'{where}：位置不合法')
            if (c, s) in index:
                fail(f'{where}：同一種風格重複')
            index.add((c, s))
            out.append([c, zhuyin(c, r['注音'], where), s, POS.index(r['位置']), text(r['字義'], where)])
    return out, dropped


def build_poems():
    out, seen, dates, odd = [], set(), set(), []
    for r in tsv('poems.tsv', ['名字', '注音', '類別', '篇名', '作者', '原句', '意思', '風格', '是否疊字', '適用工具', '核對網址', '核對日期']):
        n = r['名字']
        where = f'poems.tsv {n}'
        cjk(n, where, 2, 4)
        key = (n, r['類別'])
        if key in seen:
            fail(f'{where}：同一類別重複')
        seen.add(key)
        if (r['是否疊字'] == '是') != redup(n):
            fail(f'{where}：是否疊字和名字不符')
        if n not in re.sub('[^一-鿿]', '', r['原句']):
            odd.append(f'{n}（原句：{r["原句"]}）')
        if not r['核對網址'].startswith(WIKI):
            fail(f'{where}：核對網址不是維基文庫')
        dates.add(r['核對日期'])
        out.append([n, zhuyin(n, r['注音'], where), POEM_KINDS.index(r['類別']), text(r['篇名'], where), r['作者'],
                    text(r['原句'], where), meaning(n, r['意思'], where), mask(r['風格'], STYLES, where),
                    mask(r['適用工具'], TOOLS, where), r['核對網址'][len(WIKI):]])
    if len(dates) != 1:
        fail('詩詞核對日期不只一天，要改成逐筆記錄')
    return out, dates.pop(), odd


def build_synonyms():
    out, seen = [], set()
    for r in tsv('synonyms.tsv', ['字', '適用工具']):
        c = cjk(r['字'], 'synonyms.tsv', 1, 1)
        where = f'synonyms.tsv {c}'
        if c in seen:
            fail(f'{where}：重複')
        seen.add(c)
        syn, mean = split(r['近義字']), split(r['近義字字義'])
        if len(syn) != len(mean) or len(set(syn)) != len(syn) or c in syn:
            fail(f'{where}：近義字和字義數量不符、重複或包含自己')
        for x in syn:
            cjk(x, where, 1, 1)
        out.append([c, ''.join(syn), [text(m, where) for m in mean], mask(r['適用工具'], TOOLS, where)])
    return out


def build_name_chars():
    out, seen = [], set()
    for r in tsv('name_chars.tsv', ['字', '注音', '字義', '適用工具']):
        c = cjk(r['字'], 'name_chars.tsv', 1, 1)
        where = f'name_chars.tsv {c}'
        if c in seen:
            fail(f'{where}：重複')
        seen.add(c)
        out.append([c, zhuyin(c, r['注音'], where), text(r['字義'], where), mask(r['適用工具'], TOOLS, where)])
    return out


def build_exclude():
    names, notes, total = [], [], 0
    real = set()
    for f, col in (('real_pen_names.csv', '筆名'), ('real_stage_names.csv', '名稱')):
        with open(os.path.join(SRC, f), encoding='utf-8-sig', newline='') as fh:
            for r in csv.DictReader(fh):
                total += 1
                n, own = r[col].strip(), r['本名'].strip()
                if own:
                    real.add(own)
                if n and n == own:
                    notes.append(f'{n}：名稱和本名相同，不放進排除名單')
                    continue
                # 只留 2 到 5 個中文字的名稱：工具只產生這種名字，其他的不可能相同。
                if re.fullmatch(CJK + '{2,5}', n) and n not in names:
                    names.append(n)
    both = [n for n in names if n in real]
    if both:
        notes.append('也剛好是名單裡另一個人的本名（因為是筆名或藝名而保留）：' + '、'.join(both))
    with open(os.path.join(DATA, 'common-names.json'), encoding='utf-8') as f:
        cn = json.load(f)
    common = list(dict.fromkeys(x[0] for ed in cn['editions'] for lst in cn['ed'][ed]['given'].values() for x in lst))
    vul, whole, same, sound, sur, seen = [], [], [], [], [], set()
    for r in tsv('blocked.tsv', ['詞', '類型', '理由']):
        w, t = r['詞'], r['類型']
        if w in seen:
            fail(f'blocked.tsv {w}：重複')
        seen.add(w)
        if t == '姓名':
            m = re.fullmatch('姓(' + CJK + '{1,2})＋(' + CJK + '+|[ㄅ-ㄩ]+)(＊?)', w)
            if not m:
                fail(f'blocked.tsv {w}：姓名規則格式錯誤')
            if re.match('[ㄅ-ㄩ]', m.group(2)) and not m.group(3):
                fail(f'blocked.tsv {w}：注音規則要有＊')
            sur.append([m.group(1), m.group(2) + m.group(3)])
        elif re.fullmatch('[ㄅ-ㄩ ]+', w):
            sound.append(w)
        elif not re.fullmatch(CJK + '+', w):
            fail(f'blocked.tsv {w}：格式錯誤')
        elif t == '不雅':
            (whole if '整個名字剛好' in r['理由'] else vul).append(w)
        elif t in ('諧音', '別的東西'):
            same.append(w)
        else:
            fail(f'blocked.tsv {w}：類型 {t} 不合法')
    return {'names': names, 'common': common, 'contains': vul, 'exact': whole + same, 'sound': sound,
            'surname': sur, 'chars': BANNED_CHARS, 'allow': ALLOW}, notes, total, len(seen)


def dumps(meta, sections):
    def c(v):
        return json.dumps(v, ensure_ascii=False, separators=(',', ':'))
    parts = ['"_meta":' + c(meta)]
    for k, v in sections.items():
        if isinstance(v, list) and v and isinstance(v[0], list) and len(v[0]) > 2:
            parts.append(f'"{k}":[\n' + ',\n'.join(c(x) for x in v) + '\n]')
        else:
            parts.append(f'"{k}":' + c(v))
    out = '{\n' + ',\n'.join(parts) + '\n}\n'
    json.loads(out)
    return out


def strip_tone(z):
    return re.sub('[ˊˇˋ˙]', '', z)


def report_blocked(words, poems, ex):
    """詞語庫、詩詞裡碰到排除名單或禁用清單的（只報告；網站產生名字時同樣會略過）。"""
    hits = []
    rows = [(w[0], w[1], TYPES[w[2]]) for w in words] + [(p[0], p[1], POEM_KINDS[p[2]]) for p in poems]
    for n, z, kind in rows:
        why = []
        if n in ex['names']:
            why.append('知名創作者')
        if n in ex['common'] or n[1:] in ex['common']:
            why.append('菜市場名')
        why += [f'含「{v}」' for v in ex['contains'] if v in n]
        if n in ex['exact']:
            why.append('整個名字在禁用清單')
        if strip_tone(z) in ex['sound']:
            why.append('讀音在禁用清單')
        for s, g in ex['surname']:
            if n.startswith(s) and len(n) > len(s):
                rest, k = n[len(s):], g.rstrip('＊')
                if re.match('[ㄅ-ㄩ]', k):
                    hit = strip_tone(z.split(' ')[len(s)]) == k
                else:
                    hit = rest.startswith(k) if g.endswith('＊') else rest == k
                if hit:
                    why.append(f'姓{s}＋{g}' + ('（人工放行）' if n in ex['allow'] else ''))
        if why:
            hits.append(f'{n}（{kind}）：' + '、'.join(why))
    return hits


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    auto = '由 scripts/build_pen_names.py 產生，不要手改。'
    sounds = load_sounds()
    single = js_list('js/shared.js', 'COMMON_SURNAMES')
    compound = [s for s in js_list('js/novel-name.js', 'COMPOUND_SURNAMES') if s not in COMPOUND_SKIP]
    creading = check_surnames(compound)
    # 隨機會用到的姓都附讀音（平常不必載入 81 KB 的字音表），再加上當姓時讀音不同的姓。
    surnames = {s: SURNAME_READINGS.get(s) or sounds[s] for s in single}
    surnames.update(creading)
    surnames.update(SURNAME_READINGS)

    words, merged = build_words()
    chars, gag = build_chars()
    poems, date, odd = build_poems()
    syn = build_synonyms()
    nchars = build_name_chars()
    ex, notes, total, nblocked = build_exclude()

    files = {
        'pen-names.json': dumps(
            {'description': '筆名產生器的詞語、單字與姓氏讀音（/pen-name/）。' + auto,
             'fields': {'words': ['名字', '注音', '類型索引', '風格位元', '意思', '固定姓名的姓有幾個字'],
                        'chars': ['字', '注音', '風格位元', '位置索引', '字義']}},
            {'styles': STYLES, 'types': TYPES, 'positions': POS, 'words': words, 'chars': chars,
             'surnames': surnames, 'single': single, 'compound': compound}),
        'poem-names.json': dumps(
            {'description': '詩詞名。原句以維基文庫核對。' + auto, 'checked': date, 'urlPrefix': WIKI,
             'fields': ['名字', '注音', '類別索引', '篇名', '作者', '原句', '意思', '風格位元', '適用工具位元', '核對網址（接在 urlPrefix 後面）']},
            {'styles': STYLES, 'kinds': POEM_KINDS, 'tools': TOOLS, 'poems': poems}),
        'char-synonyms.json': dumps(
            {'description': '近義字表，自行整理。' + auto, 'fields': ['字', '近義字', '每個近義字的字義', '適用工具位元']},
            {'tools': TOOLS, 'chars': syn}),
        'name-chars.json': dumps(
            {'description': '適合當名字的字，自行整理。' + auto, 'fields': ['字', '注音', '字義', '適用工具位元']},
            {'tools': TOOLS, 'chars': nchars}),
        'pen-exclude.json': dumps(
            {'description': '筆名產生器不會出現的名稱與用詞：names 知名創作者的筆名與藝名、common 常見名字、contains 含有就擋、'
                            'exact 整個名字相同才擋、sound 讀音相同就擋（不看聲調）、surname 姓和名連起來要擋的組合、chars 不拿來組名字的字、allow 放行。' + auto},
            ex),
    }

    check, bad = '--check' in sys.argv, 0
    counts = {
        'pen-names.json': f'詞語 {len(words)}（重複合併：{"、".join(merged) or "無"}）、單字 {len(chars)}（搞笑 {gag} 字不用）、'
                          f'姓氏讀音 {len(surnames)}（單姓 {len(single)}、複姓 {len(compound)}，其餘是當姓時讀音不同的姓）',
        'poem-names.json': f'{len(poems)} 筆',
        'char-synonyms.json': f'{len(syn)} 字，其中 {sum(1 for x in syn if x[1])} 字有近義字',
        'name-chars.json': f'{len(nchars)} 字',
        'pen-exclude.json': f'名稱 {len(ex["names"])}（來源 {total} 筆，只留 2 到 5 個中文字的）、常見名字 {len(ex["common"])}、禁用清單 {nblocked} 筆',
    }
    for name, out in files.items():
        path = os.path.join(DATA, name)
        if check:
            try:
                with open(path, encoding='utf-8', newline='') as f:
                    same = f.read() == out
            except FileNotFoundError:
                same = False
            bad += not same
            print(('一致　' if same else '不一致') + ' data/' + name)
        else:
            with open(path, 'w', encoding='utf-8', newline='\n') as f:
                f.write(out)
            print(f'已寫出 data/{name}：{counts[name]}，{len(out.encode("utf-8")):,} 位元組')
    if not check:
        for title, rows in (('注意', warnings), ('排除名單', notes), ('名字不是原句連續的字', odd),
                            ('詞語庫與詩詞裡碰到排除或禁用清單的', report_blocked(words, poems, ex))):
            if rows:
                print(title + '：\n  ' + '\n  '.join(rows))
        print('沒有放進隨機複姓（辭典查不到讀音）：' + '、'.join(COMPOUND_SKIP))
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
