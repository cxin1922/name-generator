# -*- coding: utf-8 -*-
"""產生「中文名字翻譯日文韓文」的資料檔 data/name-translate.json（2026-12-24）。

用法（從專案根目錄執行）：
  python scripts/build_name_translate.py           讀草稿與 Unihan、檢查、寫出 data/name-translate.json
  python scripts/build_name_translate.py --check   只檢查，不寫檔；檔案跟重新算出的內容不同時結束碼 1

規格見 docs/specs/name-translate-design.md 第五到八節、第十節、14.2（docs/ 不在 git 裡）。

收錄的字：data/char-sounds.json 的全部字。
  - docs/research/name-translate-tool/charset.tsv 的 1,205 字（以下叫「選定範圍」）用 drafts/ 的草稿，內容是逐字看過的。
  - 其餘的字由 Unihan 自動產生，直接從 sources/unihan/Unihan.zip 讀，不解壓縮。
草稿更新後直接重跑就好。草稿的依據、來源、占比、備註、狀態都不輸出。

自動產生的規則：
  日文音讀：只用 kJapaneseOn（kJapanese 的讀音是授權使用，只能拿來核對，這裡不讀）。羅馬字轉成現代假名，
    歷史寫法一併換掉（KUWAN 是 かん、SEU 是 しょう、KAHU 是 こう），換完重複的只留第一個。不是單字音讀的值（訓讀、連在一起的字、拼錯的）略過並列出。
  日本字形：有 kJapaneseNewVariant 的是不同；在 kJoyoKanji、kJinmeiyoKanji 或 JIS X 0208 第一水準的是相同；其餘是沒有資料。
  韓文漢字音：kHangul 扣掉頭音法則造成的重複（李列了 리 與 이，只留本音 리）。例外：套用後的音有 E 或 N 代碼，而本音只有代碼 0 的，
    兩個都留（怒 노:0E 로:0，노 才是原本的本音，和草稿的「諾」同樣處理）。預設取有 E（教育用）代碼的音，沒有就取第一個。
姓氏讀音：build_pen_names.py 的 SURNAME_READINGS 與複姓，加上 drafts/surnames.tsv，都跟教育部辭典「姓」的義項比對。
"""
import json
import os
import re
import sys
import zipfile

import build_char_sounds
import build_pen_names
from build_pen_names import fail, strip_tone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'docs', 'research', 'name-translate-tool')
DRAFT = os.path.join(SRC, 'drafts')
UNIHAN = os.path.join(SRC, 'sources', 'unihan', 'Unihan.zip')
OUT = os.path.join(ROOT, 'data', 'name-translate.json')
LICENSES = ['data/LICENSE-unihan.txt', 'data/LICENSE-moe-dict.txt', 'data/LICENSE-cns11643.txt']

HAN = r'[㐀-䶿一-鿿豈-﫿\U00020000-\U0003ffff]'
HIRA = r'[ぁ-ゖ]+'
KATA = r'[ァ-ヺー]+'
HANGUL = r'[가-힣]'
SHAPE_KINDS = ['不同', '確認相同', '沒有資料']

# 樣本名字（虛構），姓與名分開；答案在 samples_raw.md。
SAMPLES = [('沈', '知夏'), ('梁', '承野'), ('梁', '玥言'), ('林', '澤宇'), ('李', '柔安'), ('歐陽', '予晴'),
           ('吳', '彥禾'), ('顏', '啟嵐'), ('曾', '樂'), ('', '沐恩'), ('何', '予律')]
SAMPLE_COLS = ['名字', '日文，照中文發音', '日文，照漢字音', '日本漢字', '韓文音譯', '韓文漢字音', '漢語拼音', '威妥瑪']
KR_INCOMPLETE = '不組成完整名字'

warnings = []


# ---------- 讀檔 ----------

def tsv(path, need):
    """讀 TSV；need 是一定要有的欄位（可以是空白），第一欄不可空白也不可重複。"""
    name = os.path.basename(path)
    try:
        with open(path, encoding='utf-8-sig') as f:
            lines = f.read().replace('\r\n', '\n').rstrip('\n').split('\n')
    except FileNotFoundError:
        fail(f'找不到 {path}')
    head = lines[0].split('\t')
    for k in need:
        if k not in head:
            fail(f'{name} 缺少欄位 {k}')
    rows = {}
    for i, line in enumerate(lines[1:], 2):
        cells = [c.strip() for c in line.split('\t')]
        if len(cells) > len(head):
            fail(f'{name} 第 {i} 行欄位太多')
        if not cells[0]:
            fail(f'{name} 第 {i} 行「{head[0]}」空白')
        if cells[0] in rows:
            fail(f'{name} 第 {i} 行「{cells[0]}」重複')
        rows[cells[0]] = dict(zip(head, cells + [''] * (len(head) - len(cells))))
    return rows


def draft(name, need):
    return tsv(os.path.join(DRAFT, name), need)


def read_unihan():
    want = {'Unihan_Readings.txt': ['kJapaneseOn', 'kHangul'],
            'Unihan_OtherMappings.txt': ['kJoyoKanji', 'kJinmeiyoKanji', 'kJis0'],
            'Unihan_Variants.txt': ['kJapaneseNewVariant']}
    out, versions = {}, set()
    try:
        z = zipfile.ZipFile(UNIHAN)
    except FileNotFoundError:
        fail(f'找不到 {UNIHAN}')
    with z:
        for name, keys in want.items():
            text = z.read(name).decode('utf-8')
            versions.add(re.search(r'^# Unicode Version ([\d.]+)', text, re.M).group(1))
            for k in keys:
                out[k] = {}
            for line in text.split('\n'):
                if line.startswith('U+'):
                    u, k, v = line.rstrip('\r').split('\t')
                    if k in keys:
                        out[k][chr(int(u[2:], 16))] = v
    for k, v in out.items():
        if not v:
            fail(f'Unihan 裡沒有 {k}')
    if len(versions) != 1:
        fail(f'Unihan 各檔版本不同：{versions}')
    return out, versions.pop()


# ---------- 日文 ----------

KANA = {}
for _row, _kana in {
    '': 'あいうえお', 'K': 'かきくけこ', 'G': 'がぎぐげご', 'S': 'さ　すせそ', 'Z': 'ざ　ずぜぞ', 'T': 'た　　てと', 'D': 'だ　　でど',
    'N': 'なにぬねの', 'H': 'はひ　へほ', 'B': 'ばびぶべぼ', 'M': 'まみむめも', 'R': 'らりるれろ', 'Y': 'や　ゆ　よ', 'W': 'わ　　　　',
}.items():
    KANA.update({_row + v: k for v, k in zip('AIUEO', _kana) if k != '　'})
KANA.update({'SHI': 'し', 'JI': 'じ', 'CHI': 'ち', 'TSU': 'つ', 'FU': 'ふ'})
for _row, _kana in {'KY': 'き', 'GY': 'ぎ', 'SH': 'し', 'J': 'じ', 'CH': 'ち', 'NY': 'に', 'HY': 'ひ', 'BY': 'び', 'MY': 'み', 'RY': 'り'}.items():
    KANA.update({_row + 'A': _kana + 'ゃ', _row + 'U': _kana + 'ゅ', _row + 'O': _kana + 'ょ'})
# 音讀的形狀：一拍，後面最多再接一個 い、う、ん、く、き、つ、ち。
ON_TAIL = {'': '', 'I': 'い', 'U': 'う', 'N': 'ん', 'KU': 'く', 'KI': 'き', 'TSU': 'つ', 'CHI': 'ち'}
YOON = {'S': 'SH', 'Z': 'J', 'T': 'CH', 'D': 'J', 'SH': 'SH', 'J': 'J', 'CH': 'CH', '': 'Y'}  # 接 YOU、YUU 時的聲母，其餘是原聲母加 Y


def on_kana(romaji):
    """kJapaneseOn 的羅馬字轉現代平假名；不是單字音讀的值回傳 None。"""
    s = romaji
    s = re.sub('^([KG])UWA', r'\1A', s)                    # KUWAN 是 かん
    s = re.sub('^(SH|CH|J)I?Y(?=[AUO])', r'\1', s)         # SHYUU、JIYU
    s = re.sub('^JIA', 'JA', s)                            # JIAKU
    s = re.sub('^([NH])IY(?=[AUO])', r'\1Y', s)            # HIYAKU
    s = re.sub('(?<=[AIUEO])HU$', 'U', s)                  # KAHU 是 かふ，現在是 こう
    m = re.fullmatch('([A-Z]*?)(Y?)([AEI])U', s)
    if m:
        ini, y, v = m.groups()
        if v == 'A':
            s = ('' if ini == 'W' else ini + y) + 'OU'     # KAU 是 こう、KYAU 是 きょう、WAU 是 おう
        elif not y:
            s = YOON.get(ini, ini + 'Y') + ('OU' if v == 'E' else 'UU')  # SEU 是 しょう、KIU 是 きゅう
    m = re.fullmatch('([^AIUEO]*[AIUEO])(I|U|N|KU|KI|TSU|CHI)?', s)
    if not m or m.group(1) not in KANA or (m.group(1)[-1] == 'I' and m.group(2) == 'I'):
        return None
    return KANA[m.group(1)] + ON_TAIL[m.group(2) or '']


def check_on_kana():
    for a, b in {'SHUTSU': 'しゅつ', 'KUWAN': 'かん', 'GUWATSU': 'がつ', 'KAU': 'こう', 'KYAU': 'きょう', 'SEU': 'しょう', 'EU': 'よう',
                 'TEU': 'ちょう', 'DEU': 'じょう', 'KIU': 'きゅう', 'IU': 'ゆう', 'SHIU': 'しゅう', 'KAHU': 'こう', 'KEHU': 'きょう',
                 'SHIHU': 'しゅう', 'WAU': 'おう', 'AHU': 'おう', 'YAU': 'よう', 'JIYU': 'じゅ', 'JIYUKU': 'じゅく', 'JIAKU': 'じゃく',
                 'HIYOU': 'ひょう', 'NIYO': 'にょ', 'SHYUU': 'しゅう', 'CHAU': 'ちょう', 'JIU': 'じゅう', 'FUU': 'ふう', 'TSUU': 'つう',
                 'MOKU': 'もく', 'ICHI': 'いち', 'NAMAZU': None, 'TOSHOKAN': None, 'KII': None, 'SAWA': None}.items():
        if on_kana(a) != b:
            fail(f'羅馬字轉假名自我檢查：{a} 應是 {b}，得到 {on_kana(a)}')


def hira(v, where):
    if not re.fullmatch(HIRA, v):
        fail(f'{where}：「{v}」不是平假名')
    return v


def readings(default, others, where, check):
    """預設音加其他音，回傳清單；沒有預設卻有其他音、或有重複都停止。"""
    rest = others.split()
    if not default:
        if rest:
            fail(f'{where}：有其他讀音，沒有預設')
        return []
    out = [check(x, where) for x in [default] + rest]
    if len(set(out)) != len(out):
        fail(f'{where}：讀音重複')
    return out


def build_jp(chars, scope, uni):
    rows = draft('jp_on.tsv', ['字', '預設音讀', '其他音讀', '當姓時的預設', '依據', '狀態'])
    same_set('jp_on.tsv', rows, scope)
    on, surname, checked, dropped = {}, {}, [], []
    for c in chars:
        auto = []
        for w in uni['kJapaneseOn'].get(c, '').split():
            k = on_kana(w)
            if k is None:
                if c not in scope:
                    dropped.append(f'{c} {w}')
            elif k not in auto:
                auto.append(k)
        if c not in scope:
            if auto:
                on[c] = auto
            continue
        r, where = rows[c], f'jp_on.tsv {c}'
        lst = readings(r['預設音讀'], r['其他音讀'], where, hira)
        if not lst:
            if '查無' not in r['依據'] + r['狀態']:
                fail(f'{where}：預設音讀空白，也沒有寫查無')
            if r['當姓時的預設']:
                fail(f'{where}：查無讀音，卻有當姓時的預設')
            continue
        on[c] = lst
        if len(lst) > 1:
            checked.append(c)
        extra = [x for x in lst if x not in auto]
        if extra:
            warnings.append(f'{where}：{"、".join(extra)} 不在 kJapaneseOn（{uni["kJapaneseOn"].get(c, "沒有資料")}）')
        s = r['當姓時的預設']
        if s:
            if hira(s, where) not in lst:
                fail(f'{where}：當姓時的預設 {s} 不在音讀裡')
            if s != lst[0]:
                surname[c] = s
    return on, surname, checked, dropped


def build_shapes(chars, scope, uni):
    rows = draft('shapes.tsv', ['字', '日本字形', '分類', '依據', '狀態'])
    extra = set(rows) - scope
    if extra:
        fail('shapes.tsv 有選定範圍以外的字：' + ''.join(sorted(extra)))
    level1 = {c for c, v in uni['kJis0'].items() if 16 <= int(v[:2]) <= 47}
    new = {}
    for c, v in uni['kJapaneseNewVariant'].items():
        if not re.fullmatch(r'U\+[0-9A-F]+', v) or chr(int(v[2:], 16)) == c:
            fail(f'kJapaneseNewVariant {c} 的值不是另一個字：{v}')
        new[c] = chr(int(v[2:], 16))
    shape, unknown = {}, []
    for c in chars:
        if c in rows:
            r, where = rows[c], f'shapes.tsv {c}'
            j, kind = r['日本字形'], r['分類']
            if kind not in SHAPE_KINDS:
                fail(f'{where}：分類 {kind} 不合法')
            if kind == '不同':
                if not re.fullmatch(HAN, j) or j == c:
                    fail(f'{where}：分類是不同，日本字形卻是「{j}」')
                shape[c] = j
            elif kind == '確認相同':
                if j != c:
                    fail(f'{where}：分類是確認相同，日本字形卻是「{j}」')
            else:
                if j:
                    fail(f'{where}：分類是沒有資料，卻有日本字形')
                unknown.append(c)
            if c in new and new[c] != j:
                warnings.append(f'{where}：和 kJapaneseNewVariant 的「{new[c]}」不同')
        elif c in scope:
            # 選定範圍裡沒有列進字形表的，一定要是第一水準而且沒有 kJapaneseNewVariant。
            if c in new or c not in level1:
                fail(f'shapes.tsv 缺少 {c}')
        elif c in new:
            shape[c] = new[c]
        elif not (c in uni['kJoyoKanji'] or c in uni['kJinmeiyoKanji'] or c in level1):
            unknown.append(c)
    return shape, unknown


# ---------- 韓文 ----------

LEAD = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'
VOWEL = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'


def initial_law(s):
    """頭音法則（規格 6.1 規則 1 到 3）：字在姓或名的第一個時的音。"""
    lead, rest = divmod(ord(s) - 0xAC00, 588)
    v = VOWEL[rest // 28]
    if LEAD[lead] == 'ㄹ':
        lead = LEAD.index('ㅇ' if v in 'ㅑㅕㅖㅛㅠㅣ' else 'ㄴ')
    elif LEAD[lead] == 'ㄴ' and v in 'ㅕㅛㅠㅣ':
        lead = LEAD.index('ㅇ')
    return chr(0xAC00 + lead * 588 + rest)


def kr_word(sounds):
    """姓或名的本音連成一個詞：第一字套頭音法則，後面的 렬、률 接在母音或 ㄴ 後面改 열、율。"""
    out = ''
    for s in sounds:
        if not out:
            out = initial_law(s)
        elif s in '렬률' and (ord(out[-1]) - 0xAC00) % 28 in (0, 4):
            out += {'렬': '열', '률': '율'}[s]
        else:
            out += s
    return out


def base_hangul(value, where):
    """kHangul 的值扣掉頭音法則造成的重複，預設音排第一。"""
    codes = {}
    for x in value.split():
        m = re.fullmatch('(' + HANGUL + '):([01ENX]+)', x)
        if not m or m.group(1) in codes:
            fail(f'{where}：kHangul 格式不認得（{value}）')
        codes[m.group(1)] = m.group(2)
    prefer, drop = [s for s in codes if 'E' in codes[s]], set()
    for b in codes:
        s = initial_law(b)
        if s != b and s in codes and not (codes[b] == '0' and re.search('[EN]', codes[s])):
            drop.add(s)
            if s in prefer:
                prefer.append(b)
    out = [s for s in codes if s not in drop]
    first = next((s for s in prefer if s in out), out[0])
    return [first] + [s for s in out if s != first]


def check_kr_rules():
    for v, want in {'리:0E 이:0': ['리'], '노:0E 로:0': ['노', '로'], '나:0N 라:0N': ['라'], '녕:0E 령:0 영:0': ['녕', '령'],
                    '부:0N 불:0E': ['불', '부'], '식:0E 지:0N': ['식', '지']}.items():
        if base_hangul(v, '自我檢查') != want:
            fail(f'韓文本音自我檢查：{v} 應是 {want}，得到 {base_hangul(v, "自我檢查")}')
    for v, want in {'량': '양', '리': '이', '림': '임', '락': '낙', '뢰': '뇌', '녀': '여', '노': '노', '심': '심'}.items():
        if initial_law(v) != want:
            fail(f'頭音法則自我檢查：{v} 應是 {want}，得到 {initial_law(v)}')


def hangul(v, where):
    if not re.fullmatch(HANGUL, v):
        fail(f'{where}：「{v}」不是一個諺文音節')
    return v


def build_kr(chars, scope, uni):
    rows = draft('kr_hanja.tsv', ['字', '本音', '其他本音', '當姓時的預設', '查讀音時改用的韓國字形', '依據', '狀態'])
    same_set('kr_hanja.tsv', rows, scope)
    han, surname, checked, both = {}, {}, [], []
    for c in chars:
        if c not in scope:
            if c in uni['kHangul']:
                han[c] = base_hangul(uni['kHangul'][c], c)
                if any(initial_law(b) in han[c] and initial_law(b) != b for b in han[c]):
                    both.append(f'{c}（{uni["kHangul"][c]}）')
            continue
        r, where = rows[c], f'kr_hanja.tsv {c}'
        lst = readings(r['本音'], r['其他本音'], where, hangul)
        if not lst:
            if '查無' not in r['狀態']:
                fail(f'{where}：本音空白，狀態卻不是查無')
            if r['當姓時的預設']:
                fail(f'{where}：查無讀音，卻有當姓時的預設')
            continue
        han[c] = lst
        if len(lst) > 1:
            checked.append(c)
        source = uni['kHangul'].get(r['查讀音時改用的韓國字形'] or c, '')
        extra = [x for x in lst if x + ':' not in source]
        if extra:
            warnings.append(f'{where}：{"、".join(extra)} 不在 kHangul（{source or "沒有資料"}）')
        s = r['當姓時的預設']
        if s:
            if hangul(s, where) not in lst:
                fail(f'{where}：當姓時的預設 {s} 不在本音裡')
            if s != lst[0]:
                surname[c] = s
    return han, surname, checked, both


def build_kr_roman(han, surname):
    rows = draft('kr_surname_roman.tsv', ['姓', '諺文', '標準拼音', '慣用拼法', '占比', '來源網址', '狀態'])
    out = {}
    for s, r in rows.items():
        where = f'kr_surname_roman.tsv {s}'
        want = ''
        if all(c in han for c in s):
            want = kr_word([surname[s]] if s in surname else [han[c][0] for c in s])
        if r['諺文'] != want:
            fail(f'{where}：諺文「{r["諺文"]}」和 kr_hanja.tsv 算出的「{want}」不同')
        if r['慣用拼法']:
            if not want or not re.fullmatch('[A-Z][a-z]+', r['慣用拼法']) or not r['來源網址'].startswith('http'):
                fail(f'{where}：慣用拼法格式錯誤、沒有諺文或沒有來源')
            if out.setdefault(want, r['慣用拼法']) != r['慣用拼法']:
                fail(f'{where}：同樣讀{want}的姓，慣用拼法不一致')
    return out, len(rows)


# ---------- 中文讀音 ----------

def build_syllables():
    rows = draft('syllables.tsv', ['注音', '片假名', '韓文', '漢語拼音', '威妥瑪', '備註', '狀態'])
    pat = {'片假名': KATA, '韓文': HANGUL + '+', '漢語拼音': '[a-z]+', '威妥瑪': '[a-z]+'}  # 照外交部護照拼音對照表，不用撇和兩點
    out, blank = {}, []
    for z, r in rows.items():
        if not re.fullmatch('[ㄅ-ㄩ]{1,3}', z):
            fail(f'syllables.tsv {z}：注音格式錯誤，或含聲調')
        for k, p in pat.items():
            if not r[k]:
                if '查無' not in r['備註'] + r['狀態']:
                    fail(f'syllables.tsv {z}：{k}空白，也沒有寫查無')
                blank.append(f'{z} {k}')
            elif not re.fullmatch(p, r[k]):
                fail(f'syllables.tsv {z}：{k}「{r[k]}」含不該有的字元')
        out[z] = [r[k] for k in pat]
    return out, blank


def zhuyin(z, where):
    if not re.fullmatch(build_pen_names.ZHUYIN, z):
        fail(f'{where}：注音格式錯誤（{z}）')
    return z


def build_zh_alt(sounds):
    col = '讀音（第一個是預設）'
    moe, out, changed = build_char_sounds.read_moe(), {}, []
    for c, r in draft('zh_alt.tsv', ['字', col]).items():
        where = f'zh_alt.tsv {c}'
        if c not in sounds:
            fail(f'{where}：不在 char-sounds.json')
        lst = [zhuyin(z, where) for z in r[col].split()]
        if len(lst) < 2 or len({strip_tone(z) for z in lst}) != len(lst):
            fail(f'{where}：讀音少於兩個，或去聲調後重複')
        if not set(lst) <= set(moe.get(c, [])):
            fail(f'{where}：有教育部辭典沒有的讀音（辭典：{moe.get(c)}）')
        if sounds[c] not in lst:
            fail(f'{where}：沒有列入 char-sounds.json 的主讀音 {sounds[c]}')
        if lst[0] != sounds[c]:
            changed.append(f'{c} {sounds[c]} 改 {lst[0]}')
        out[c] = lst
    return out, changed


def moe_surnames(chars):
    """教育部辭典裡，「姓」義項所在的讀音。"""
    out = {}
    for e in build_char_sounds._moe_entries():
        if e['title'] in chars:
            for h in e['heteronyms']:
                if any(re.search('(^|。)姓。', d.get('def', '')) for d in h.get('definitions', [])):
                    out.setdefault(e['title'], set()).add(h.get('bopomofo'))
    return out


# 《重編國語辭典修訂本》不能直接決定的姓：冼沒有「姓」義項，朴有 ㄆㄨˊ、ㄆㄧㄠˊ 兩個。
# 改依 surnames.tsv「依據」欄寫的教育部其他辭典，讀音寫死在這裡，免得 TSV 打錯沒人發現。
SURNAMES_OTHER_DICT = {'冼': 'ㄒㄧㄢˇ', '朴': 'ㄆㄧㄠˊ'}


def build_surnames(sounds, zh_alt):
    compound = [s for s in build_pen_names.js_list('js/novel-name.js', 'COMPOUND_SURNAMES') if s not in build_pen_names.COMPOUND_SKIP]
    out = dict(build_pen_names.SURNAME_READINGS)
    out.update(build_pen_names.check_surnames(compound))
    rows = draft('surnames.tsv', ['姓', '注音', '依據'])
    moe, added, skipped = moe_surnames(set(rows)), [], []
    for s, r in rows.items():
        where = f'surnames.tsv {s}'
        if s in out:
            fail(f'{where}：build_pen_names.py 已經有')
        if s not in sounds:
            fail(f'{where}：不在 char-sounds.json')
        if not r['注音']:
            skipped.append(f'{s}（沒有讀音）')
            continue
        expect = {SURNAMES_OTHER_DICT[s]} if s in SURNAMES_OTHER_DICT else moe.get(s)
        if expect != {zhuyin(r['注音'], where)}:
            fail(f'{where}：{r["注音"]} 和辭典「姓」義項的讀音不符（{expect}）')
        if strip_tone(r['注音']) == strip_tone(zh_alt.get(s, [sounds[s]])[0]):
            skipped.append(f'{s}（去聲調後和一般讀音相同）')
            continue
        out[s] = r['注音']
        added.append(f'{s} {r["注音"]}')
    for s, z in out.items():
        parts = z.split(' ')
        if len(parts) != len(s):
            fail(f'姓氏讀音 {s}：注音和字數不符（{z}）')
        for p in parts:
            zhuyin(p, f'姓氏讀音 {s}')
    return out, added, skipped


# ---------- 輸出與檢查 ----------

def same_set(name, rows, scope):
    lack, extra = scope - set(rows), set(rows) - scope
    if lack or extra:
        fail(f'{name} 的字和 charset.tsv 不同：缺「{"".join(sorted(lack))}」，多「{"".join(sorted(extra))}」')


def group(table):
    """{字: [讀音, ...]} 變成 {'讀音 讀音': '讀音順序相同的字'}。"""
    out = {}
    for c in sorted(table):
        out.setdefault(' '.join(table[c]), []).append(c)
    return {k: ''.join(out[k]) for k in sorted(out)}


def ungroup(table):
    out = {}
    for k, cs in table.items():
        for c in cs:
            if c in out:
                fail(f'成品裡 {c} 出現在兩組')
            out[c] = k.split(' ')
    return out


def dumps(meta, sections):
    def c(v):
        return json.dumps(v, ensure_ascii=False, separators=(',', ':'))
    return '{\n' + ',\n'.join(f'"{k}":' + c(v) for k, v in {'_meta': meta, **sections}.items()) + '\n}\n'


def verify_format(data):
    """成品每一格只能是規定的字元，所以草稿的依據、備註、網址不可能混進來。"""
    z = build_pen_names.ZHUYIN
    han_str = HAN + '+'
    rules = {
        'zhAlt': (HAN, z), 'surnames': (HAN + '{1,2}', f'{z}(?: {z})*'),
        'jpOn': (f'{HIRA}(?: {HIRA})*', han_str), 'jpOnSurname': (HAN, HIRA), 'jpShape': (HAN, HAN),
        'krHanja': (f'{HANGUL}(?: {HANGUL})*', han_str), 'krSurname': (HAN, HANGUL), 'krSurnameRoman': (HANGUL + '{1,2}', '[A-Z][a-z]+'),
    }
    strings = ['jpChecked', 'jpShapeSame', 'krChecked']
    if set(data) != {'_meta', 'syllables', *rules, *strings}:
        fail(f'成品的欄位不對：{sorted(data)}')
    for k, (pk, pv) in rules.items():
        for a, b in data[k].items():
            if not re.fullmatch(pk, a) or not all(re.fullmatch(pv, x) for x in (b if isinstance(b, list) else [b])):
                fail(f'成品 {k} 的「{a}」格式錯誤：{b}')
    for k in strings:
        if not re.fullmatch(han_str, data[k]) or len(set(data[k])) != len(data[k]):
            fail(f'成品 {k} 含漢字以外的字元，或有重複')
    for a, b in data['syllables'].items():
        if len(b) != 4 or not re.fullmatch('[ㄅ-ㄩ]{1,3}', a) or re.search('[㐀-鿿]', ''.join(b)):
            fail(f'成品 syllables 的「{a}」格式錯誤：{b}')
    if re.search('[你妳]|待確認|待核對|背景知識|http|草稿|docs/', json.dumps(data['_meta'], ensure_ascii=False)):
        fail('成品 _meta 含內部備註')


def verify_cover(data, sounds, scope):
    """字集齊全、每個中文讀音都查得到音節。"""
    jp, kr = ungroup(data['jpOn']), ungroup(data['krHanja'])
    for k, cs in {'zhAlt': data['zhAlt'], 'jpOn': jp, 'jpShape': data['jpShape'], 'jpShapeSame': data['jpShapeSame'], 'krHanja': kr}.items():
        extra = set(cs) - set(sounds)
        if extra:
            fail(f'成品 {k} 有 char-sounds.json 沒有的字：{"".join(sorted(extra))}')
    if set(data['jpShape']) & set(data['jpShapeSame']):
        fail('jpShape 和 jpShapeSame 有相同的字')
    for name, table in (('jpChecked', jp), ('krChecked', kr)):
        if set(data[name]) != {c for c in scope if len(table.get(c, [])) > 1}:
            fail(f'{name} 和選定範圍裡有多個讀音的字不一致')
    for name, table in (('jpOnSurname', jp), ('krSurname', kr)):
        for c, v in data[name].items():
            if v not in table.get(c, [])[1:]:
                fail(f'{name} {c}：{v} 不是預設以外的讀音')
    used = {}
    for c, z in sounds.items():
        used.setdefault(strip_tone(z), c)
    for table in (data['surnames'], data['zhAlt']):
        for c, z in table.items():
            for p in (z if isinstance(z, list) else z.split(' ')):
                used.setdefault(strip_tone(p), c)
    lack = [f'{z}（{c}）' for z, c in used.items() if z not in data['syllables']]
    if lack:
        fail('syllables.tsv 缺少音節：' + '、'.join(lack))
    extra = set(data['syllables']) - set(used)
    if extra:
        warnings.append('syllables.tsv 有沒用到的音節：' + '、'.join(sorted(extra)))


def translate(data, sounds, family, given):
    """照規格第五、六節，只用成品與 char-sounds.json 算出一個名字的各種寫法。"""
    jp, kr = ungroup(data['jpOn']), ungroup(data['krHanja'])

    def spell(c):
        return data['zhAlt'].get(c, [sounds[c]])[0]
    fz = data['surnames'][family].split(' ') if family in data['surnames'] else [data['surnames'].get(c) or spell(c) for c in family]
    fs, gs = ([data['syllables'][strip_tone(z)] for z in zs] for zs in (fz, [spell(c) for c in given]))

    def join(parts, sep):
        return sep.join(p for p in parts if p)
    f_on = [data['jpOnSurname'].get(c) or jp[c][0] for c in family]
    f_kr = [data['krSurname'].get(c) or kr.get(c, [''])[0] for c in family]
    g_kr = [kr.get(c, [''])[0] for c in given]

    def latin(i):
        return join([''.join(x[i] for x in fs).capitalize(), '-'.join(x[i].capitalize() for x in gs)], ' ')
    return [
        family + given,
        join([''.join(x[0] for x in fs), ''.join(x[0] for x in gs)], ' '),
        join([''.join(f_on), ''.join(jp[c][0] for c in given)], ' '),
        ''.join(data['jpShape'].get(c, c) for c in family + given),
        ''.join(x[1] for x in fs + gs),
        kr_word(f_kr) + kr_word(g_kr) if all(f_kr + g_kr) else KR_INCOMPLETE,
        latin(2), latin(3),
    ]


def verify_samples(data, sounds):
    path = os.path.join(SRC, 'samples_raw.md')
    try:
        with open(path, encoding='utf-8') as f:
            rows = [[c.strip() for c in line.strip().strip('|').split('|')] for line in f if line.startswith('|')]
    except FileNotFoundError:
        fail(f'找不到 {path}')
    if rows[0] != SAMPLE_COLS or len(rows) != len(SAMPLES) + 2:
        fail('samples_raw.md 的欄位或筆數和腳本不同')
    bad = []
    for (family, given), want in zip(SAMPLES, rows[2:]):
        got = translate(data, sounds, family, given)
        bad += [f'{family}{given}「{k}」應是 {w}，得到 {g}' for k, w, g in zip(SAMPLE_COLS, want, got) if w != g]
        if len(want) != len(got):
            bad.append(f'{family}{given} 欄數不同')
        # 樣本的日本漢字都是查得到的字，不可以落在「沒有查到」。
        bad += [f'{c} 沒有日本字形資料' for c in family + given if c not in data['jpShape'] and c not in data['jpShapeSame']]
    if bad:
        fail('樣本比對不符：\n  ' + '\n  '.join(bad))
    return len(SAMPLES), len(SAMPLE_COLS)


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    check_on_kana()
    check_kr_rules()
    sounds = build_pen_names.load_sounds()
    chars = sorted(sounds)
    scope = set(tsv(os.path.join(SRC, 'charset.tsv'), ['字']))
    if scope - set(sounds):
        fail('charset.tsv 有 char-sounds.json 沒有的字：' + ''.join(sorted(scope - set(sounds))))
    uni, version = read_unihan()

    syllables, blank = build_syllables()
    zh_alt, changed = build_zh_alt(sounds)
    surnames, added, skipped = build_surnames(sounds, zh_alt)
    jp, jp_surname, jp_checked, dropped = build_jp(chars, scope, uni)
    shape, unknown = build_shapes(chars, scope, uni)
    set_unknown = set(unknown)
    kr, kr_surname, kr_checked, both = build_kr(chars, scope, uni)
    roman, n_roman = build_kr_roman(kr, kr_surname)

    meta = {
        'description': '中文名字翻譯日文韓文的資料（/name-translate/）。由 scripts/build_name_translate.py 產生，不要手改。',
        'fields': {
            'syllables': '去聲調的注音：[片假名, 韓文, 漢語拼音, 威妥瑪拼音]；空字串是沒有對應寫法',
            'zhAlt': '多音字的中文讀音，第一個是預設，優先於 char-sounds.json',
            'surnames': '當姓時的注音；複姓每個字用空格分開',
            'jpOn': '日文音讀：鍵是用空格分開的讀音，第一個是預設；值是讀音相同的字，一個字只出現一次',
            'jpOnSurname': '當姓時的預設音讀，只列和 jpOn 不同的',
            'jpChecked': '有多個音讀、已逐字選定預設的字；有多個音讀但不在這裡的，可能有其他讀法',
            'jpShape': '日本常見字形，只列和台灣字形不同的',
            'jpShapeSame': '確認和台灣字形相同的字；jpShape 和這一欄都沒有的字，就是沒有日本字形資料',
            'krHanja': '韓文漢字音的本音（沒有套用頭音法則），格式同 jpOn',
            'krSurname': '當姓時的預設音，只列和 krHanja 不同的',
            'krChecked': '有多個韓文漢字音、已逐字選定預設的字',
            'krSurnameRoman': '韓文姓氏常見的羅馬字拼法，鍵是套用頭音法則後的韓文姓；依韓國護照統計，同音的姓合計',
        },
        'sources': [
            f'Unicode Unihan 資料庫 {version}：日文音讀、韓文漢字音、日本字形',
            '教育部《重編國語辭典修訂本》：中文多音字與姓氏讀音，只取讀音，不收釋義',
            '數位發展部 CNS11643 中文標準交換碼全字庫：罕用字的注音，已含在 char-sounds.json',
            '片假名與韓文音譯由本站依發音規則整理，韓文依韓國國立國語院外來語標記法',
        ],
        'unicodeVersion': version,
        'licenses': LICENSES,
    }
    for p in LICENSES:
        if not os.path.isfile(os.path.join(ROOT, p)):
            fail(f'找不到授權檔 {p}')
    text = dumps(meta, {
        'syllables': syllables, 'zhAlt': zh_alt, 'surnames': surnames,
        'jpOn': group(jp), 'jpOnSurname': jp_surname, 'jpChecked': ''.join(jp_checked),
        'jpShape': shape, 'jpShapeSame': ''.join(c for c in chars if c not in shape and c not in set_unknown),
        'krHanja': group(kr), 'krSurname': kr_surname, 'krChecked': ''.join(kr_checked), 'krSurnameRoman': roman,
    })
    data = json.loads(text)
    verify_format(data)
    verify_cover(data, sounds, scope)
    if ungroup(data['jpOn']) != jp or ungroup(data['krHanja']) != kr:
        fail('分組後還原的讀音和原本不同')
    n, cols = verify_samples(data, sounds)
    print(f'檢查通過：{len(chars):,} 字（選定範圍 {len(scope):,} 字），樣本 {n} 個名字各 {cols} 欄相同')

    if '--check' in sys.argv:
        try:
            with open(OUT, encoding='utf-8', newline='') as f:
                same = f.read() == text
        except FileNotFoundError:
            same = False
        print(('一致　' if same else '不一致') + ' data/name-translate.json')
        sys.exit(0 if same else 1)

    with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)
    multi = {k: sum(len(v) > 1 for v in t.values()) for k, t in (('jp', jp), ('kr', kr))}
    print(f'已寫出 data/name-translate.json，{len(text.encode("utf-8")):,} 位元組')
    print(f'  音節 {len(syllables)}；中文多音字 {len(zh_alt)}（{"、".join(changed) or "沒有改預設"}）；姓氏讀音 {len(surnames)}')
    print(f'  日文音讀 {len(jp):,} 字，多音 {multi["jp"]:,}，已選定 {len(jp_checked)}，查無 {len(chars) - len(jp):,}；當姓不同 {len(jp_surname)}')
    print(f'  日本字形不同 {len(shape)}，沒有資料 {len(unknown):,}，相同 {len(chars) - len(shape) - len(unknown):,}')
    print(f'  韓文漢字音 {len(kr):,} 字，多音 {multi["kr"]:,}，已選定 {len(kr_checked)}，查無 {len(chars) - len(kr):,}；當姓不同 {len(kr_surname)}')
    print(f'  韓文姓氏慣用拼法 {len(roman)} 種讀音（草稿 {n_roman} 個姓）')
    gone = sorted({x[0] for x in dropped} - set(jp))
    for title, rows in (('surnames.tsv 收錄', added), ('surnames.tsv 沒有輸出', skipped), ('音節表空白', blank),
                        ('kJapaneseOn 裡不是單字音讀、略過的值', dropped), ('因此沒有日文音讀的字', gone),
                        ('韓文套用頭音法則前後的音都保留', both), ('注意', warnings)):
        if rows:
            print(f'{title}（{len(rows)}）：' + ('\n  ' + '\n  '.join(rows) if title == '注意' else '、'.join(rows)))


if __name__ == '__main__':
    main()
