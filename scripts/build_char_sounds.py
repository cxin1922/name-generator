# -*- coding: utf-8 -*-
"""產生菜市場名查詢的「字音表」data/char-sounds.json（2026-12-11）。

用法（從專案根目錄執行）：
  python scripts/build_char_sounds.py           讀 Unihan、教育部辭典、全字庫（CNS11643）注音，寫出 data/char-sounds.json
  python scripts/build_char_sounds.py --check   只比對，data/char-sounds.json（sounds 與白名單 alt）跟重新算出的內容不同時結束碼 1

來源：Unicode Unihan 資料庫的 Unihan_Readings.txt（kMandarin）與 Unihan_OtherMappings.txt（kBigFive），
放在 docs/research/caishichang-tool/unihan/（docs/ 不在 git 裡）。授權見 data/LICENSE-unihan.txt（Unicode License V3）。
另一個來源是數位發展部「CNS11643 中文標準交換碼全字庫」的注音（prop/x/CNS_phonetic.txt）與碼位對照表（map/x/Unicode/CNS2UNICODE_*.txt），
放在 docs/research/caishichang-tool/cns11643/，授權見 data/LICENSE-cns11643.txt（政府資料開放授權條款第1版），只取每個字的注音做讀音比對。

收錄的字：Big5 常用字與次常用字（約 1.3 萬字）、取名工具字表 data/chars-base.json、菜市場名榜單裡出現過的字、
Unicode 基本漢字區（U+4E00 到 U+9FFF）裡 Unihan 有 kMandarin 讀音的所有字、教育部辭典裡有讀音的單字（限 U+3400 以上的 CJK 漢字），
所以不在 Big5 的字（例如 伃、堃、瑷）也查得到。
讀音取法：臺灣的讀音以教育部《重編國語辭典修訂本》為準（Unihan 的 kMandarin 偏向中國大陸讀音，例如把「淑」「薇」標成一聲、
「崴」標成ㄨㄞˇ，跟臺灣不同）。辭典檔 dict-revised.json.xz 放在 docs/research/caishichang-tool/moe/（來源 g0v/moedict-data），
只用來查每個字的讀音，不收錄也不散布辭典本文。每個字依序：
  1. OVERRIDES 手動指定的讀音（人工查證過的）
  2. 辭典裡有這個字：取名工具字表 data/chars-base.json 的讀音若在辭典的讀音裡就用它；
     辭典只有一個讀音就用這個；有多個讀音時，Unihan 的讀音（兩個值時取第二個＝臺灣）若在辭典裡就用它，否則取辭典第一個
  3. 辭典沒收這個字（多是罕用字、異體字）：取名字表的拼音，再來是 Unihan 的讀音，記為 X；再用全字庫（CNS）的注音校正（2026-12-11 使用者核可）：
     CNS 讀音集合 S 要先扣掉佔位值「ㄇㄡˇ」（全字庫有 3981 個字只有這一個讀音，是佔位用的假值，辭典裡真讀ㄇㄡˇ的只有 某、牡、畝），扣完沒有資料就視為 CNS 沒有這個字。
     S 存在且 X 在 S 內：維持 X。S 存在但 X 不在 S 內：S 只有一個音就用它；S 有多個音時，Unihan 臺灣值（kMandarin 第二值，只有一值就用那個）若在 S 內就用它，
     否則取 S 內第一個（全字庫多音字的順序不可靠，只當讀音集合用；走到「取第一個」的都是罕用字）。S 不存在：維持 X。
     例外：KEEP_CURRENT 裡的字維持 X 不套用 CNS（全字庫與現有讀音不同，待使用者確認）；OVERRIDES 裡的字照 OVERRIDES。
     辭典有收的字不受 CNS 影響。
多音字只取一個主要讀音。加 --report 會印出需要人工查證的清單（與上一版不同的字、多音字裡沒取辭典第一個讀音的字）。
又音、語音（2026-12-11 使用者決定只留「取名有感」的字，其餘不算同音）：辭典裡釋義以「(一)之又音」「(二)之語音」「(一)2.之又音」這類文字開頭的讀音，
連同它對應的主讀音，扣掉 sounds 裡已選的主要讀音，就是這個字的 alt。但辭典標又音、語音的字有 475 個，全收會出現 馨＝興、和＝翰、耀＝悅 這類怪配對，
所以只輸出手動白名單 ALT_ALLOW 裡的字（柏、濤這類兩種唸法都常聽到的字），其餘字不輸出 alt。辭典的「之讀音」（文言讀法）不算。
白名單裡的字，主要讀音（sounds）一律取辭典「非又音、非語音」的主讀音，又音、語音放進 alt（例如 柏 主ㄅㄛˊ、alt ㄅㄞˇ；濤 主ㄊㄠˊ、alt ㄊㄠ）。
若白名單的字有兩個以上非又音的讀音（真正的多音字），主要讀音維持原值不動（2026-12-11 核對：白名單 11 字都只有一個非又音讀音，沒有這種字）。
辭典檔裡一個字的讀音依注音排序，看不出（一）（二）編號，所以只有在主讀音（不是又音、語音的讀音）只有一個時才把它加進 alt；
有兩個以上時只收又音、語音本身。只存讀音（注音），不存辭典釋義。
讀音換成注音（含聲調）當鍵，輸出：
  { "_說明": ..., "sounds": { "ㄧˊ": "宜怡…", ... }, "alt": { "柏": ["ㄅㄞˇ"], ... } }
  sounds 每個讀音對應一串字（每字一個主要讀音，畫面「唸作」只顯示它）；alt 只列 ALT_ALLOW 白名單內的字，對應其他也算同音的讀音（又音、語音）
"""
import json
import os
import re
import sys
import unicodedata

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UNIHAN = os.path.join(ROOT, 'docs', 'research', 'caishichang-tool', 'unihan')
MOE = os.path.join(ROOT, 'docs', 'research', 'caishichang-tool', 'moe', 'dict-revised.json.xz')
CNS = os.path.join(ROOT, 'docs', 'research', 'caishichang-tool', 'cns11643')
CNS_PHONETIC = os.path.join(CNS, 'prop', 'x', 'CNS_phonetic.txt')
CNS_MAPS = [os.path.join(CNS, 'map', 'x', 'Unicode', 'CNS2UNICODE_Unicode %s.txt' % n) for n in ('BMP', '2', '3', '15')]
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


# 人工查證過、要蓋掉自動選擇的讀音（字 -> 注音）
# 依據：教育部辭典列了多個讀音，而臺灣日常與取名用的是其中一個；人工逐字看過（2026-12-11）
OVERRIDES = {
    '台': 'ㄊㄞˊ',  # 「臺」的簡寫，查詢時台、臺視為同字
    '呀': 'ㄧㄚ',
    '圾': 'ㄙㄜˋ',  # 垃圾
    '埔': 'ㄆㄨˇ',  # 埔里
    '拈': 'ㄋㄧㄢˊ',  # 拈花惹草
    '朴': 'ㄆㄨˊ',  # 朴實
    '蚵': 'ㄜˊ',  # 蚵仔煎
    '佛': 'ㄈㄛˊ',
    '勒': 'ㄌㄜˋ',  # 勒索
    '咳': 'ㄎㄜˊ',  # 咳嗽
    '咽': 'ㄧㄢ',  # 咽喉
    '堤': 'ㄉㄧ',  # 堤防
    '期': 'ㄑㄧˊ',  # 學期、期待
    '翹': 'ㄑㄧㄠˊ',  # 翹楚
    '鯖': 'ㄑㄧㄥ',  # 鯖魚
    '長': 'ㄔㄤˊ',  # 取名多用「長久、長安」的唸法（辭典另有ㄓㄤˇ、ㄓㄤˋ）
    '微': 'ㄨㄟˊ',  # 微笑（辭典的ㄨㄟ只是又音）
    '帆': 'ㄈㄢˊ',  # 帆船
    # 以下 5 字（2026-12-11 使用者指正）：辭典的另一讀音標「(一)之又音／之語音」，主要讀音要取非又音的那個，又音放進 alt
    '柏': 'ㄅㄛˊ',  # 辭典主音ㄅㄛˊ（柏科植物），ㄅㄞˇ 標「(一)之語音」
    '濤': 'ㄊㄠˊ',  # 辭典主音ㄊㄠˊ（大波浪），ㄊㄠ 標「(一)之又音」
    '禧': 'ㄒㄧ',  # 辭典主音ㄒㄧ（福祉、吉祥），ㄒㄧˇ 標「(一)之又音」
    '儲': 'ㄔㄨˊ',  # 辭典主音ㄔㄨˊ（蓄積、聚集），ㄔㄨˇ 標「(一)之又音」
    '崗': 'ㄍㄤ',  # 辭典主音ㄍㄤ，ㄍㄤˇ 標「(一)之又音」
    # 以下 4 字辭典沒收，改用全字庫（CNS）的讀音（2026-12-11 使用者核可）
    '曽': 'ㄗㄥ',  # 全字庫與姓氏用字（曾的異體）
    '禇': 'ㄔㄨˇ',  # 全字庫與姓氏用字（褚的異體）
    '鈄': 'ㄊㄡˇ',  # 全字庫與姓氏用字
    '暸': 'ㄌㄧㄠˇ',  # 全字庫與姓氏用字（瞭的異體）
}

# 辭典沒收、全字庫（CNS）讀音與現有讀音不同，但維持現有讀音、不套用 CNS 的字，待使用者逐字確認（2026-12-11）
KEEP_CURRENT = {
    '俉',  # 全字庫與現有讀音不同，待使用者確認
    '姫',  # 全字庫與現有讀音不同，待使用者確認
    '寋',  # 全字庫與現有讀音不同，待使用者確認
    '欉',  # 全字庫與現有讀音不同，待使用者確認
    '灍',  # 全字庫與現有讀音不同，待使用者確認
    '禢',  # 全字庫與現有讀音不同，待使用者確認
    '芶',  # 全字庫與現有讀音不同，待使用者確認
    '郄',  # 全字庫與現有讀音不同，待使用者確認
    '㧱',  # 全字庫與現有讀音不同，待使用者確認
}

# CNS 裡佔位用的假讀音：3981 個字只有這一個讀音，視為沒資料（辭典裡真讀ㄇㄡˇ的只有 某、牡、畝）
CNS_PLACEHOLDER = 'ㄇㄡˇ'


# 又音、語音白名單（2026-12-11 使用者決定：只留取名有感的字，其餘不算同音）。字 -> 為何保留
ALT_ALLOW = {
    '柏': '柏樹、柏文：ㄅㄛˊ與ㄅㄞˇ都常聽到（柏文與博文常被當同音）',
    '濤': '濤：ㄊㄠ與ㄊㄠˊ都常聽到',
    '禧': '禧：ㄒㄧˇ與ㄒㄧ都常聽到',
    '儲': '儲：ㄔㄨˇ與ㄔㄨˊ都常聽到',
    '微': '微：ㄨㄟˊ與ㄨㄟ都常聽到（微笑、微風）',
    '瑾': '瑾：ㄐㄧㄣˇ與ㄐㄧㄣˋ都常聽到（人名常見字，兩種唸法都聽得到）',
    '誼': '誼：ㄧˋ與ㄧˊ都常聽到（友誼、情誼）',
    '紀': '紀：ㄐㄧˋ與ㄐㄧˇ都常聽到（紀念、世紀）',
    '岡': '岡：ㄍㄤ與ㄍㄤˇ都常聽到（岡山，與崗互通）',
    '崗': '崗：ㄍㄤˇ與ㄍㄤ都常聽到（崗位，與岡互通）',
    '莘': '莘：ㄕㄣ與ㄒㄧㄣ都常聽到（莘莘學子，人名常見字）',
}


BOPO_RE = re.compile(r'˙?[ㄅ-ㄩ]+[ˊˇˋ]?')
# 辭典裡標「某讀音之又音」「某讀音之語音」的釋義，例如「(一)之又音。」「(一)2.之又音。」「(二)之語音。」。
# 「之讀音」（文言讀法，例如 綠 ㄌㄨˋ、白 ㄅㄛˊ）不算。
VARIANT_RE = re.compile(r'^(?:\([一二三四五六七八九十]+\))?[\d.]*之(?:又音|語音)')


def _moe_entries():
    """辭典本文（只在建置時讀，不輸出）；讀一次後快取。"""
    if not hasattr(_moe_entries, 'cache'):
        import lzma
        with lzma.open(MOE) as f:
            _moe_entries.cache = json.loads(f.read().decode('utf-8'))
    return _moe_entries.cache


def read_moe():
    """辭典裡每個單字的讀音清單（保留辭典的順序、去掉重複）。"""
    out = {}
    for x in _moe_entries():
        t = x.get('title', '')
        if len(t) != 1:
            continue
        for h in x.get('heteronyms', []):
            b = (h.get('bopomofo') or '').strip().replace(' ', '')
            if BOPO_RE.fullmatch(b) and b not in out.setdefault(t, []):
                out[t].append(b)
    return out


def read_moe_variants():
    """辭典裡有「又音」「語音」的單字：回傳 { 字: (又音語音的讀音清單, 對應的主讀音或 None) }。
    主讀音：該字只有一個不是又音、語音的讀音時就是它。辭典檔裡的讀音依注音排序，不是辭典的（一）（二）編號，
    所以有兩個以上的主讀音時無法確定「(一)」「(二)」指哪一個，回傳 None（只收又音、語音本身）。"""
    out = {}
    for x in _moe_entries():
        t = x.get('title', '')
        if len(t) != 1:
            continue
        var, main = [], []
        for h in x.get('heteronyms', []):
            b = (h.get('bopomofo') or '').strip().replace(' ', '')
            if not BOPO_RE.fullmatch(b):
                continue
            if any(VARIANT_RE.match(df.get('def', '')) for df in h.get('definitions', [])):
                if b not in var:
                    var.append(b)
            elif b not in main:
                main.append(b)
        if var:
            out[t] = (var, main[0] if len(main) == 1 else None)
    return out


def alt_sounds(chosen, variants):
    """每個字除了主要讀音之外也算同音的讀音：又音、語音，加上它們對應的主讀音，扣掉已選的主要讀音。"""
    alt = {}
    for c, zy in chosen.items():
        if c not in variants:
            continue
        var, main = variants[c]
        cand = var + ([main] if main else [])
        lst = []
        for b in cand:
            if b != zy and b not in lst:
                lst.append(b)
        if lst:
            alt[c] = lst
    return alt


def read_cns():
    """全字庫（CNS11643）每個字的讀音集合：{ 字: [注音, ...] }（保留檔內順序，但順序不可靠，只當集合用）。
    注音檔每行「平面-碼位 Tab 注音」，一字多音多行；對照檔每行「碼位 Tab 十六進位 Unicode」，BMP、2、3、15 四個檔合併。
    佔位值 CNS_PLACEHOLDER 先扣掉，扣完沒有資料的字不收。"""
    for path in [CNS_PHONETIC] + CNS_MAPS:
        if not os.path.isfile(path):
            sys.exit('找不到全字庫（CNS11643）檔案：%s\n請把數位發展部全字庫的 prop 與 map 解壓縮到 %s（見 data/LICENSE-cns11643.txt）' % (path, CNS))
    code2char = {}
    for path in CNS_MAPS:
        with open(path, encoding='ascii') as f:
            for line in f:
                line = line.strip()
                if line:
                    k, u = line.split('\t')
                    code2char[k] = chr(int(u, 16))
    out = {}
    with open(CNS_PHONETIC, encoding='utf-8') as f:
        for line in f:
            line = line.rstrip('\r\n')
            if not line:
                continue
            k, v = line.split('\t')
            ch = code2char.get(k)
            if ch is None or v == CNS_PLACEHOLDER:
                continue
            if v not in out.setdefault(ch, []):
                out[ch].append(v)
    return out


def cns_fix(c, x, uni_zy, cns):
    """辭典沒收的字：用全字庫讀音集合校正現有讀音 x。回傳 (注音, 來源)。
    來源：no-moe（不動）、cns-keep（x 在集合內）、cns-single、cns-unihan、cns-first、keep-current。"""
    if c in KEEP_CURRENT:
        return x, 'keep-current'
    s = cns.get(c)
    if x is None or not s:
        return x, 'no-moe'
    if x in s:
        return x, 'cns-keep'
    if len(s) == 1:
        return s[0], 'cns-single'
    if uni_zy in s:
        return uni_zy, 'cns-unihan'
    return s[0], 'cns-first'


def choose(c, base_zy, uni_zy, moe, cns):
    """回傳 (注音, 來源)。"""
    if c in OVERRIDES:
        return OVERRIDES[c], 'override'
    s = moe.get(c)
    if not s:
        return cns_fix(c, base_zy or uni_zy, uni_zy, cns)
    if base_zy in s:
        return base_zy, 'base'
    if len(s) == 1:
        return s[0], 'moe-single'
    if uni_zy in s:
        return uni_zy, 'unihan-in-moe'
    return s[0], 'moe-first'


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
    # 擴大收錄：基本漢字區裡 Unihan 有讀音的字，加上辭典有讀音的單字（U+3400 以上的 CJK 漢字，排除符號與注音字元）
    chars |= {c for c in mandarin if 0x4E00 <= ord(c) <= 0x9FFF}
    moe = read_moe()
    cns = read_cns()
    chars |= {c for c in moe if ord(c) >= 0x3400 and unicodedata.category(c) == 'Lo'}
    sounds = {}
    skipped = []
    detail = {}
    for c in sorted(chars):
        base_zy = pinyin_to_zhuyin(base[c]) if c in base else None
        uni_zy = None
        if c in mandarin:
            uni_zy = pinyin_to_zhuyin(mandarin[c][1] if len(mandarin[c]) == 2 else mandarin[c][0])
        zy, how = choose(c, base_zy, uni_zy, moe, cns)
        if zy is None:
            skipped.append((c, 'no reading'))
            continue
        detail[c] = (zy, how, base_zy, uni_zy, moe.get(c), base_zy or uni_zy)
        sounds.setdefault(zy, []).append(c)
    # 自我檢查：幾個常見取名用字的讀音一定要對（拼音轉注音規則寫錯會在這裡被擋下）
    expect = {'宜': 'ㄧˊ', '怡': 'ㄧˊ', '婷': 'ㄊㄧㄥˊ', '家': 'ㄐㄧㄚ', '豪': 'ㄏㄠˊ', '君': 'ㄐㄩㄣ', '宇': 'ㄩˇ',
              '軒': 'ㄒㄩㄢ', '詠': 'ㄩㄥˇ', '志': 'ㄓˋ', '思': 'ㄙ', '慈': 'ㄘˊ', '日': 'ㄖˋ', '女': 'ㄋㄩˇ',
              '月': 'ㄩㄝˋ', '酒': 'ㄐㄧㄡˇ', '輝': 'ㄏㄨㄟ', '尊': 'ㄗㄨㄣ', '偉': 'ㄨㄟˇ', '約': 'ㄩㄝ',
              '淵': 'ㄩㄢ', '銀': 'ㄧㄣˊ', '論': 'ㄌㄨㄣˋ', '雍': 'ㄩㄥ', '歐': 'ㄡ', '爾': 'ㄦˇ',
              # 臺灣讀音與 Unihan（偏中國大陸讀音）不同的字，2026-12-11 使用者回報「崴」後逐一核對辭典補上
              '崴': 'ㄨㄟ', '淑': 'ㄕㄨˊ', '薇': 'ㄨㄟˊ', '企': 'ㄑㄧˋ', '期': 'ㄑㄧˊ', '惜': 'ㄒㄧˊ', '寂': 'ㄐㄧˊ',
              '汐': 'ㄒㄧˋ', '煦': 'ㄒㄩˇ', '筑': 'ㄓㄨˊ', '叔': 'ㄕㄨˊ', '危': 'ㄨㄟˊ', '巍': 'ㄨㄟˊ', '妮': 'ㄋㄧˊ',
              # 不在 Big5 的字（擴大收錄後才查得到）與臺灣讀音另有所指的字
              '微': 'ㄨㄟˊ', '帆': 'ㄈㄢˊ', '伃': 'ㄩˊ', '堃': 'ㄎㄨㄣ',
              # 辭典主音（非又音、非語音），2026-12-11 使用者指正柏後逐字核對
              '柏': 'ㄅㄛˊ', '濤': 'ㄊㄠˊ', '禧': 'ㄒㄧ', '儲': 'ㄔㄨˊ', '崗': 'ㄍㄤ',
              # 辭典沒收、改用全字庫（CNS）讀音的姓氏用字（OVERRIDES）
              '曽': 'ㄗㄥ', '禇': 'ㄔㄨˇ', '鈄': 'ㄊㄡˇ', '暸': 'ㄌㄧㄠˇ',
              # 辭典沒收、套用全字庫（CNS）校正後的抽樣（原讀音來自 Unihan 的大陸讀音或拼音轉換，與 CNS 不同）：
              # 捙、粈、夎、鯏、挀 走「CNS 只有一個音」；鱅、箤 走「CNS 多音、取第一個」（罕用字，順序不可靠，只釘住現狀）
              '捙': 'ㄧˋ', '粈': 'ㄖㄡˇ', '夎': 'ㄗㄨㄛˋ', '鯏': 'ㄌㄧˋ', '挀': 'ㄅㄛˋ', '鱅': 'ㄖㄨㄥˊ', '箤': 'ㄐㄩˊ',
              # KEEP_CURRENT 裡的字維持現有讀音（不套用 CNS）
              '俉': 'ㄨˇ', '郄': 'ㄑㄧㄝˋ', '芶': 'ㄍㄡˇ'}
    rev = {c: k for k, v in sounds.items() for c in v}
    if KEEP_CURRENT & set(moe):  # KEEP_CURRENT 只對辭典沒收的字有意義
        print('KEEP_CURRENT 裡有辭典有收的字：', sorted(KEEP_CURRENT & set(moe)))
        sys.exit(1)
    wrong = {c: (rev.get(c), z) for c, z in expect.items() if rev.get(c) != z}
    if '瑷' not in rev:  # 不指定讀音，只確認有收錄
        wrong['瑷'] = (None, '有收錄')
    alt_all = alt_sounds(rev, read_moe_variants())
    alt = {c: v for c, v in alt_all.items() if c in ALT_ALLOW}  # 只留白名單內且辭典本來就有又音、語音的字
    # 又音、語音的自我檢查（2026-12-11 使用者決定只留白名單內的字）
    # 字 -> (主要讀音, alt 讀音集合)：主要讀音是辭典非又音的主讀音，又音、語音在 alt
    expect_alt = {'柏': ('ㄅㄛˊ', {'ㄅㄞˇ'}), '濤': ('ㄊㄠˊ', {'ㄊㄠ'}), '禧': ('ㄒㄧ', {'ㄒㄧˇ'}),
                  '儲': ('ㄔㄨˊ', {'ㄔㄨˇ'}), '微': ('ㄨㄟˊ', {'ㄨㄟ'}), '瑾': ('ㄐㄧㄣˇ', {'ㄐㄧㄣˋ'}),
                  '誼': ('ㄧˋ', {'ㄧˊ'}), '紀': ('ㄐㄧˋ', {'ㄐㄧˇ'}), '岡': ('ㄍㄤ', {'ㄍㄤˇ'}),
                  '崗': ('ㄍㄤ', {'ㄍㄤˇ'}), '莘': ('ㄕㄣ', {'ㄒㄧㄣ'})}
    for c, (m, a) in expect_alt.items():
        if rev.get(c) != m or set(alt.get(c, [])) != a:
            wrong[c] = ((rev.get(c), sorted(alt.get(c, []))), (m, sorted(a)))
    for c in ('宜', '怡', '婷', '綠', '白', '馨', '和', '耀', '鶴', '孫', '阿'):  # 沒有又音、語音的字、只有「讀音」（文言讀法）的字、不在白名單的字，都不收
        if c in alt:
            wrong[c] = (alt[c], '不該有 alt')
    if set(alt) - set(ALT_ALLOW):
        wrong['alt超出白名單'] = (sorted(set(alt) - set(ALT_ALLOW)), '只能是 ALT_ALLOW')
    for c in ALT_ALLOW:  # 白名單的字辭典裡一定要有又音、語音，沒有代表白名單寫錯字或辭典變了
        if c not in alt:
            wrong[c] = (None, '白名單的字沒有 alt')
    if wrong:
        print('字音自我檢查失敗：', wrong)
        sys.exit(1)
    out = {
        '_說明': '菜市場名查詢的字音表，由 scripts/build_char_sounds.py 產生，不要手改。sounds：每個注音（含聲調）對應讀這個音的字，'
                 '每個字只收一個主要讀音。alt：字對應的其他讀音（教育部辭典標為又音、語音的讀音，以及它們對應的主讀音，扣掉 sounds 裡的主要讀音），'
                 '比對同音時也算。只存讀音，不存辭典釋義。讀音參考教育部《重編國語辭典修訂本》與 Unicode Unihan 資料庫，辭典沒收的字再用數位發展部 CNS11643 中文標準交換碼全字庫的注音校正'
                 '（只取注音做比對，不收錄字形、字型或其他屬性；全字庫佔位用的ㄇㄡˇ不採用），'
                 '授權見 data/LICENSE-moe-dict.txt、data/LICENSE-unihan.txt、data/LICENSE-cns11643.txt。',
        'sounds': {k: ''.join(sounds[k]) for k in sorted(sounds)},
        'alt': {c: alt[c] for c in sorted(alt)},
    }
    build.detail = detail
    build.l1 = {c for c, code in big5.items() if 'A440' <= code <= 'C67E'}
    build.focus = set(base) | name_chars(cn)
    return out, skipped, len(chars)


def report(old_path):
    """印出要人工查證的字：只列常用字（Big5 常用字加取名字表加榜單用字）。"""
    with open(old_path, encoding='utf-8') as f:
        old = {c: k for k, v in json.load(f)['sounds'].items() for c in v}
    det = build.detail
    common = build.l1 | build.focus
    changed = [(c, old.get(c), det[c][0], det[c][1]) for c in sorted(common) if c in det and old.get(c) != det[c][0]]
    print('\n[與上一版不同的常用字] %d 個' % len(changed))
    print('  '.join('%s %s>%s(%s)' % x for x in changed))
    firstdiff = [(c, det[c][0], det[c][4]) for c in sorted(common) if c in det and det[c][4] and len(det[c][4]) > 1 and det[c][0] != det[c][4][0]]
    print('\n[多音字裡沒取辭典第一個讀音的常用字] %d 個' % len(firstdiff))
    print('  '.join('%s %s|%s' % (c, z, '/'.join(s)) for c, z, s in firstdiff))
    # 全字庫（CNS）校正造成的變動：辭典沒收的字，讀音跟校正前（X）不同；來源 cns-first 是「CNS 多音、取第一個」，順序不可靠
    cnsdiff = [(c, det[c][5], det[c][0], det[c][1]) for c in sorted(det) if det[c][1].startswith('cns-') and det[c][0] != det[c][5]]
    cnscommon = [x for x in cnsdiff if x[0] in common]
    cnsfirst = [x for x in cnsdiff if x[3] == 'cns-first']
    print('\n[全字庫校正造成的變動] 共 %d 字（其中走「CNS 多音、取第一個」%d 字），常用字 %d 個' % (len(cnsdiff), len(cnsfirst), len(cnscommon)))
    print('  '.join('%s %s>%s(%s)' % x for x in cnscommon))
    print('\n[全字庫校正：走「CNS 多音、取第一個」的字，請抽查]')
    print('  '.join('%s %s>%s' % x[:3] for x in cnsfirst))
    kept = [(c, det[c][0]) for c in sorted(KEEP_CURRENT) if c in det]
    print('\n[KEEP_CURRENT 維持現有讀音，待使用者確認] %d 字' % len(kept))
    print('  '.join('%s %s' % x for x in kept))


def main():
    out, skipped, total = build()
    if '--report' in sys.argv:
        report(sys.argv[sys.argv.index('--report') + 1])
        return
    text = json.dumps(out, ensure_ascii=False, separators=(',', ':')) + '\n'
    n_chars = sum(len(v) for v in out['sounds'].values())
    print('收錄 %d 字（候選 %d），%d 個讀音；略過 %d 字；另有白名單 alt 的字 %d 個；辭典沒收、經全字庫校正改讀音的字 %d 個' % (
        n_chars, total, len(out['sounds']), len(skipped), len(out['alt']),
        sum(1 for d in build.detail.values() if d[1].startswith('cns-') and d[0] != d[5])))
    if skipped:
        print('略過的字（最多列 30 個）：', ' '.join('%s(%s)' % x for x in skipped[:30]))
    if '--check' in sys.argv:
        try:
            with open(OUT, encoding='utf-8') as f:
                cur = f.read()
        except FileNotFoundError:
            cur = ''
        if cur != text:
            try:
                old = json.loads(cur)
            except ValueError:
                old = {}
            diff = [k for k in ('_說明', 'sounds', 'alt') if old.get(k) != out[k]]
            print('data/char-sounds.json 跟重新算出的內容不同（%s），請重跑 python scripts/build_char_sounds.py'
                  % ('、'.join(diff) or '格式'))
            sys.exit(1)
        print('data/char-sounds.json 與來源一致')
        return
    with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)
    print('已寫出 %s（%d KB）' % (OUT, len(text.encode('utf-8')) // 1024))


if __name__ == '__main__':
    main()
