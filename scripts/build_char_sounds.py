# -*- coding: utf-8 -*-
"""產生菜市場名查詢的「字音表」data/char-sounds.json（2026-12-11）。

用法（從專案根目錄執行）：
  python scripts/build_char_sounds.py           讀 Unihan、寫出 data/char-sounds.json
  python scripts/build_char_sounds.py --check   只比對，data/char-sounds.json 跟重新算出的內容不同時結束碼 1

來源：Unicode Unihan 資料庫的 Unihan_Readings.txt（kMandarin）與 Unihan_OtherMappings.txt（kBigFive），
放在 docs/research/caishichang-tool/unihan/（docs/ 不在 git 裡）。授權見 data/LICENSE-unihan.txt（Unicode License V3）。

收錄的字：Big5 常用字與次常用字（約 1.3 萬字）、取名工具字表 data/chars-base.json、菜市場名榜單裡出現過的字。
讀音取法（由前到後，第一個有值的就用）：
  1. data/chars-base.json 的拼音（取名工具人工整理過的取名讀音）
  2. Unihan kMandarin 有兩個值時取第二個（Unicode 規範：第一個是中國大陸、第二個是臺灣）
  3. Unihan kMandarin 的第一個值
多音字只取一個讀音。讀音換成注音（含聲調）當鍵，輸出：
  { "_說明": ..., "sounds": { "ㄧˊ": "宜怡…", ... } }   每個讀音對應一串字
"""
import json
import os
import re
import sys
import unicodedata

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UNIHAN = os.path.join(ROOT, 'docs', 'research', 'caishichang-tool', 'unihan')
OUT = os.path.join(ROOT, 'data', 'char-sounds.json')

INITIALS = [('zh', 'ㄓ'), ('ch', 'ㄔ'), ('sh', 'ㄕ'), ('b', 'ㄅ'), ('p', 'ㄆ'), ('m', 'ㄇ'), ('f', 'ㄈ'), ('d', 'ㄉ'),
            ('t', 'ㄊ'), ('n', 'ㄋ'), ('l', 'ㄌ'), ('g', 'ㄍ'), ('k', 'ㄎ'), ('h', 'ㄏ'), ('j', 'ㄐ'), ('q', 'ㄑ'),
            ('x', 'ㄒ'), ('r', 'ㄖ'), ('z', 'ㄗ'), ('c', 'ㄘ'), ('s', 'ㄙ')]
FINALS = {
    'a': 'ㄚ', 'o': 'ㄛ', 'e': 'ㄜ', 'ai': 'ㄞ', 'ei': 'ㄟ', 'ao': 'ㄠ', 'ou': 'ㄡ', 'an': 'ㄢ', 'en': 'ㄣ',
    'ang': 'ㄤ', 'eng': 'ㄥ', 'er': 'ㄦ', 'i': 'ㄧ', 'ia': 'ㄧㄚ', 'io': 'ㄧㄛ', 'ie': 'ㄧㄝ', 'iao': 'ㄧㄠ',
    'iou': 'ㄧㄡ', 'ian': 'ㄧㄢ', 'in': 'ㄧㄣ', 'iang': 'ㄧㄤ', 'ing': 'ㄧㄥ', 'iong': 'ㄩㄥ', 'u': 'ㄨ',
    'ua': 'ㄨㄚ', 'uo': 'ㄨㄛ', 'uai': 'ㄨㄞ', 'uei': 'ㄨㄟ', 'uan': 'ㄨㄢ', 'uen': 'ㄨㄣ', 'uang': 'ㄨㄤ',
    'ueng': 'ㄨㄥ', 'ong': 'ㄨㄥ', 'ü': 'ㄩ', 'üe': 'ㄩㄝ', 'üan': 'ㄩㄢ', 'ün': 'ㄩㄣ',
}
TONE_MARK = {'̄': 1, '́': 2, '̌': 3, '̀': 4}
TONE_ZY = {1: '', 2: 'ˊ', 3: 'ˇ', 4: 'ˋ', 5: ''}
# 整體認讀音節（沒有聲母、拼寫規則不同）
STANDALONE = {
    'yi': 'i', 'ya': 'ia', 'yo': 'io', 'ye': 'ie', 'yao': 'iao', 'you': 'iou', 'yan': 'ian', 'yin': 'in',
    'yang': 'iang', 'ying': 'ing', 'yong': 'iong', 'wu': 'u', 'wa': 'ua', 'wo': 'uo', 'wai': 'uai',
    'wei': 'uei', 'wan': 'uan', 'wen': 'uen', 'wang': 'uang', 'weng': 'ueng', 'yu': 'ü', 'yue': 'üe',
    'yuan': 'üan', 'yun': 'ün',
}
SYLLABIC_I = {'zh', 'ch', 'sh', 'r', 'z', 'c', 's'}  # 這些聲母後面的 i 是空韻，注音不寫


def split_tone(py):
    """'yí' -> ('yi', 2)；沒有聲調符號是輕聲 5。ü 保留。"""
    d = unicodedata.normalize('NFD', py)
    tone = 5
    out = []
    for ch in d:
        if ch in TONE_MARK:
            tone = TONE_MARK[ch]
        else:
            out.append(ch)
    s = unicodedata.normalize('NFC', ''.join(out))
    return s, tone


def pinyin_to_zhuyin(py):
    """回傳含聲調的注音字串；轉不了（少數方言字、ê、m、n 之類）回傳 None。"""
    s, tone = split_tone(py.strip())
    if not s or not re.fullmatch(r'[a-zü]+', s):
        return None
    if s in STANDALONE:
        body = FINALS[STANDALONE[s]]
    else:
        ini = ''
        for k, v in INITIALS:
            if s.startswith(k):
                ini, rest, zy_ini = k, s[len(k):], v
                break
        else:
            rest, zy_ini = s, ''
        if zy_ini:
            if ini in SYLLABIC_I and rest == 'i':
                fin_zy = ''
            else:
                fin = rest
                if ini in ('j', 'q', 'x') and fin.startswith('u'):
                    fin = 'ü' + fin[1:]
                if fin == 'iu':
                    fin = 'iou'
                elif fin == 'ui':
                    fin = 'uei'
                elif fin == 'un':
                    fin = 'uen'
                if fin not in FINALS:
                    return None
                fin_zy = FINALS[fin]
            body = zy_ini + fin_zy
        else:
            if rest not in FINALS:
                return None
            body = FINALS[rest]
    return ('˙' + body) if tone == 5 else body + TONE_ZY[tone]


def read_unihan():
    mandarin = {}
    path = os.path.join(UNIHAN, 'Unihan_Readings.txt')
    with open(path, encoding='utf-8') as f:
        for line in f:
            if line.startswith('U+') and '\tkMandarin\t' in line:
                u, _, v = line.rstrip('\n').split('\t')
                mandarin[chr(int(u[2:], 16))] = v.split()
    big5 = {}
    path = os.path.join(UNIHAN, 'Unihan_OtherMappings.txt')
    with open(path, encoding='utf-8') as f:
        for line in f:
            if line.startswith('U+') and '\tkBigFive\t' in line:
                u, _, v = line.rstrip('\n').split('\t')
                big5[chr(int(u[2:], 16))] = v.strip()
    return mandarin, big5


def name_chars(cn):
    chars = set()

    def walk(o):
        if isinstance(o, list):
            if o and isinstance(o[0], str) and re.fullmatch(r'[一-鿿]{1,4}', o[0]):
                chars.update(o[0])
            else:
                for x in o:
                    walk(x)
        elif isinstance(o, dict):
            for x in o.values():
                walk(x)
    walk(cn['ed'])
    surn = cn.get('surnames', {})
    for s in surn.get('single', []):
        chars.update(s)
    for row in surn.get('double', []):
        chars.update(row[0])
    return chars


def build():
    mandarin, big5 = read_unihan()
    with open(os.path.join(ROOT, 'data', 'chars-base.json'), encoding='utf-8') as f:
        base = {x['char']: x['pinyin'] for x in json.load(f)['chars']}
    with open(os.path.join(ROOT, 'data', 'common-names.json'), encoding='utf-8') as f:
        cn = json.load(f)
    chars = set(base) | name_chars(cn)
    chars |= {c for c, code in big5.items() if 'A440' <= code <= 'C67E' or 'C940' <= code <= 'F9D5'}
    sounds = {}
    skipped = []
    for c in sorted(chars):
        py = None
        if c in base:
            py = base[c]
        elif c in mandarin:
            py = mandarin[c][1] if len(mandarin[c]) == 2 else mandarin[c][0]
        if py is None:
            skipped.append((c, 'no reading'))
            continue
        zy = pinyin_to_zhuyin(py)
        if zy is None:
            skipped.append((c, py))
            continue
        sounds.setdefault(zy, []).append(c)
    # 自我檢查：幾個常見取名用字的讀音一定要對（拼音轉注音規則寫錯會在這裡被擋下）
    expect = {'宜': 'ㄧˊ', '怡': 'ㄧˊ', '婷': 'ㄊㄧㄥˊ', '家': 'ㄐㄧㄚ', '豪': 'ㄏㄠˊ', '君': 'ㄐㄩㄣ', '宇': 'ㄩˇ',
              '軒': 'ㄒㄩㄢ', '詠': 'ㄩㄥˇ', '志': 'ㄓˋ', '思': 'ㄙ', '慈': 'ㄘˊ', '日': 'ㄖˋ', '女': 'ㄋㄩˇ',
              '月': 'ㄩㄝˋ', '酒': 'ㄐㄧㄡˇ', '輝': 'ㄏㄨㄟ', '尊': 'ㄗㄨㄣ', '偉': 'ㄨㄟˇ', '約': 'ㄩㄝ',
              '淵': 'ㄩㄢ', '銀': 'ㄧㄣˊ', '論': 'ㄌㄨㄣˋ', '雍': 'ㄩㄥ', '歐': 'ㄡ', '爾': 'ㄦˇ'}
    rev = {c: k for k, v in sounds.items() for c in v}
    wrong = {c: (rev.get(c), z) for c, z in expect.items() if rev.get(c) != z}
    if wrong:
        print('字音自我檢查失敗：', wrong)
        sys.exit(1)
    out = {
        '_說明': '菜市場名查詢的字音表，由 scripts/build_char_sounds.py 產生，不要手改。每個注音（含聲調）對應讀這個音的字；'
                 '多音字只收一個讀音。讀音資料來自 Unicode Unihan 資料庫，授權見 data/LICENSE-unihan.txt。',
        'sounds': {k: ''.join(sounds[k]) for k in sorted(sounds)},
    }
    return out, skipped, len(chars)


def main():
    out, skipped, total = build()
    text = json.dumps(out, ensure_ascii=False, separators=(',', ':')) + '\n'
    n_chars = sum(len(v) for v in out['sounds'].values())
    print('收錄 %d 字（候選 %d），%d 個讀音；略過 %d 字' % (n_chars, total, len(out['sounds']), len(skipped)))
    if skipped:
        print('略過的字（最多列 30 個）：', ' '.join('%s(%s)' % x for x in skipped[:30]))
    if '--check' in sys.argv:
        try:
            with open(OUT, encoding='utf-8') as f:
                cur = f.read()
        except FileNotFoundError:
            cur = ''
        if cur != text:
            print('data/char-sounds.json 跟重新算出的內容不同，請重跑 python scripts/build_char_sounds.py')
            sys.exit(1)
        print('data/char-sounds.json 與來源一致')
        return
    with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)
    print('已寫出 %s（%d KB）' % (OUT, len(text.encode('utf-8')) // 1024))


if __name__ == '__main__':
    main()
