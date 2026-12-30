# -*- coding: utf-8 -*-
"""產生英文名轉中文名工具（/en/chinese-name-generator/）的九份資料檔（2026-12-29）。

用法（從專案根目錄執行）：
  python -X utf8 scripts/build_cn_names.py --research 研究資料夾            寫出九份 JSON，並印出筆數與大小
  python -X utf8 scripts/build_cn_names.py --research 研究資料夾 --check    只比對，和現有檔案不同時結束碼 1

研究資料夾就是主專案的 docs/research/。docs/ 不在 git 裡，所以要用參數指定，成品裡不記路徑。會讀：
  chinese-name-tool/drafts/sample-*.tsv        人工判斷的字、姓、兩字組合、諧音、名人、讀音例外（由同層 scripts/build.py 重建）
  chinese-name-tool/scripts/sound.py           英文名轉近似音節；底層是 english-name/phase2/zh_sound.py
  chinese-name-tool/scripts/edits5.py          姓在頁面上的寫法
  english-name/raw/cmudict/cmudict.dict        CMUdict 發音字典（類 BSD，data/LICENSE-cmudict.txt）
  english-name/raw/ssa-names/extracted/        美國社會安全局名字檔（CC0）
另讀本專案 data/common-names.json 的姓氏人口順序。

來源與授權：
  簡體、筆畫、大陸讀音對照 Unicode Unihan（data/LICENSE-unihan.txt）；台灣讀音對照教育部《重編國語辭典修訂本》，只取讀音，不收辭典內容。
  名人名單取自 Wikidata 結構化資料（CC0），只留姓名、簡體寫法與類別。
  英文字義、近似唸法、讀音例外、兩字組合與諧音判斷都是自己寫的。英文字義參考 Unihan；其中 11 個字另向 Wiktionary、CC-CEDICT（兩者是 CC BY-SA）
  核對事實，沒有照抄文字，網址記在 chinese-name-tool/scripts/edits8.py。其餘沒有用這兩個來源。
"""
import argparse
import collections
import csv
import gzip
import json
import os
import re
import sys
import unicodedata

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'data')
TOOL = '英文名轉中文名'
MEANINGS = ['Moon & stars', 'Sun & light', 'Sky & clouds', 'Water & ocean', 'Rain & snow', 'Mountains & forest', 'Flowers', 'Jade',
            'Strong & brave', 'Wise & smart', 'Kind & gentle', 'Beautiful & elegant', 'Happy', 'Peaceful', 'Luck & hope']
GENDER = {'女': 'F', '男': 'M', '中性': 'N'}
LEVELS = {'很像': 'close', '只有開頭像': 'start', '韻像': 'rhyme', '中間像': 'middle', '音稍遠': 'near', '本姓': 'same'}

# 對照表以外的常見英文姓，自己列的；名字檔裡已經有的不重複收
MORE_SURNAMES = '''Abbott Acosta Ahmed Aitken Akhtar Ali Andrews Archer Armstrong Atkins Atkinson Austin Avery Ayers Baldwin Ball Ballard Banks Barber Barker
Barlow Barnes Barnett Barr Barrett Barron Barry Bartlett Barton Bass Bates Bauer Beard Beasley Beattie Beck Becker Begum Benson Berg Berger Berry Bird Bishop
Black Blackburn Blair Blake Blanchard Bond Booth Bowen Bowers Bowman Boyd Boyer Boyle Bradford Bradley Bradshaw Brady Brewer Bridges Briggs Britton Brock Brooks
Bruce Bryan Bryant Buchanan Buck Buckley Bullock Burgess Burke Burns Burton Bush Butler Byrd Cahill Cain Calderon Caldwell Calhoun Callahan Cameron Cannon Carey
Carlson Carney Carpenter Carr Carroll Carson Casey Cassidy Castillo Castro Chambers Chan Chandler Chang Chapman Charles Chase Chavez Cherry Christensen Christian
Church Clarke Clayton Clements Cobb Cochran Coffey Cohen Cole Coleman Coles Collier Combs Conley Connolly Conrad Conway Copeland Cormier Costa Courtney Cowan Craig
Crawford Cross Cullen Cummings Cunningham Curran Curry Curtis Dale Dalton Daly Daniels Davenport Davey Davidson Dawson Day Dean Decker Delaney Delgado Dennis
Desai Devlin Dickson Dillon Dixon Dodd Doherty Dolan Donaldson Donnelly Donovan Doran Dougherty Douglas Downs Doyle Drake Drew Dudley Duffy Duncan Dunlap Dunn
Duran Durham Dwyer Dyer Eaton Elliott Ellison Emerson English Erickson Espinoza Esposito Estrada Everett Farley Farmer Farrell Faulkner Ferguson Fernando Ferrari
Field Fields Finch Finley Finn Fischer Fitzgerald Fitzpatrick Fleming Fletcher Flores Flynn Foley Forbes Ford Forsyth Fowler Fox Francis Frank Franklin Frazier
Freeman French Friedman Frost Fry Fuller Gage Gallegos Galloway Gamble Gardner Garner Garrett Garrison Garza Gates Gentry George Gibbons Gibbs Gibson Gilbert Gill
Gillespie Gilmore Glass Glenn Glover Goldberg Golden Goldman Goodman Goodwin Gordon Gould Graham Grant Graves Greene Greer Gregory Griffith Grimes Gross Gupta Hahn
Hale Haley Hamilton Hammond Hampton Hancock Hanna Hansen Hanson Hardin Harding Hardy Harmon Harper Harrington Hart Hartman Harvey Hassan Hawkins Hayden Haynes Heath
Hebert Henderson Hendricks Henry Hensley Herman Herrera Herring Hess Hewitt Hickman Hicks Higgins Hines Hobbs Hodge Hodges Hoffman Hogan Holden Holder Holland
Holloway Holmes Holt Hood Hooper Hoover Hopkins Horn Horton House Howe Howell Hubbard Huber Hudson Huff Humphrey Hunt Hunter Hurley Hurst Hussain Hutchinson Hyde
Ingram Irwin Jacobs Jacobson Jarvis Jefferson Jenkins Jennings Jensen Jimenez Johns Johnston Jordan Joseph Joyce Juarez Kane Kaplan Kaufman Kaur Keane Keating Keith
Keller Kemp Kennedy Kent Kerr Khan Kim Kirby Kirk Klein Kline Knapp Knight Knox Koch Kramer Kumar Lamb Lambert Lancaster Lane Lang Larkin Larsen Larson Lawrence
Lawson Leach Leblanc Leon Leonard Leslie Lester Levine Levy Lin Lindsay Lindsey Little Liu Lloyd Logan Long Love Lowe Lowery Lucas Lucero Luna Lynch Lynn Lyons Macias
MacKay Mackenzie Macleod Maddox Mahoney Malone Mann Manning Marks Marsh Marshall Mason Massey Mathews Matthews Maxwell May Mayer Maynard Mccall Mccann Mccarthy Mcclure
Mcconnell Mccormack Mccormick Mccoy Mccullough Mcdaniel Mcdermott Mcdowell Mcgee Mcgrath Mcgregor Mcguire Mcintosh Mcintyre Mckay Mckee Mckenna Mclaughlin Mclean
Mcleod Mcmahon Mcmillan Mcnamara Mcneil Mcpherson Mcqueen Mcrae Meadows Medina Melton Mendez Mendoza Mercer Merritt Metcalf Meyers Michael Middleton Miles Millar Mills
Miranda Monroe Montgomery Montoya Moody Moon Moran Moreno Morrison Morrow Morse Morton Moses Moss Moyer Mueller Mullen Mullins Munoz Munro Murray Myers Nash Navarro Neal
Nichols Nicholson Nicholls Nielsen Nixon Noble Nolan Norman Norris North Norton Novak Nunez Oconnell Odonnell Ohara Okeefe Oneal Oneill Oreilly Orr Ortega Osborne
Osullivan Owen Pace Pacheco Padilla Page Palmer Park Parrish Parry Parsons Patrick Patterson Patton Paul Payne Pearce Pearson Peck Pena Pennington Perkins Peters Peterson
Petersen Phelps Pham Pierce Pittman Pitts Pollard Poole Pope Porter Potter Potts Powell Powers Pratt Preston Price Prince Proctor Pruitt Pugh Quinn Ramsey Randall Randolph
Rasmussen Ray Raymond Reese Reeves Regan Reid Reilly Reyes Rhodes Rice Rich Richard Richards Richardson Riddle Riggs Riley Ritchie Rivas Roach Robbins Robertson Robles Rocha
Roche Rodgers Rollins Roman Romero Rosales Rosario Rose Ross Roth Rowe Rowland Roy Rubio Rush Russell Russo Rutherford Salazar Salinas Santana Santiago Santos Saunders
Savage Sawyer Schmidt Schneider Schroeder Schultz Schwartz Serrano Sexton Shaffer Shah Shannon Sharma Sharp Shaw Shea Shelton Shepard Shepherd Sheppard Sherman Shields
Short Simmons Simon Simpson Sims Sinclair Singleton Skinner Sloan Small Snow Snyder Solis Solomon Soto Sparks Spears Spence Spencer Stafford Stanley Stanton Stark Steele
Stein Stephens Stephenson Stevens Stevenson Stokes Stone Stout Strickland Strong Stuart Suarez Summers Sutherland Sutton Swanson Sweeney Sweet Swift Sykes Talbot Tate Terrell
Terry Thornton Todd Townsend Tran Travis Trevino Trujillo Tucker Tyler Underwood Valdez Valencia Valentine Vance Vargas Vasquez Vaughan Vaughn Vega Velasquez Velez Vincent
Vinson Wade Wagner Walls Walter Walters Walton Wang Ware Warner Warren Washington Waters Watkins Watts Weaver Webb Weber Webster Weeks Weiss Welch Wells Werner West Wheeler
Whitaker Whitehead Whitfield Whitley Whitney Wiggins Wilcox Wilder Wiley Wilkerson Wilkins Wilkinson Willis Winters Wise Wolf Wolfe Woodard Woodward Wright Wu Wyatt Xiong
Yang Yates York Yu Zamora Zhang Zimmerman'''.split()

TONES = '\u0304\u0301\u030c\u0300'


def toneless(p):
    return unicodedata.normalize('NFC', ''.join(c for c in unicodedata.normalize('NFD', p) if c not in TONES))


# ---- 英語近似唸法：逐音節照固定規則寫，規則表記在 docs/specs/chinese-name-design.md 3.5
HINT_INITIAL = {'zh': 'j', 'q': 'ch', 'x': 'sh', 'z': 'dz', 'c': 'ts'}
HINT_FINAL = {
    'a': 'ah', 'ai': 'igh', 'an': 'ahn', 'ang': 'ahng', 'ao': 'aow', 'e': 'uh', 'ei': 'ay', 'en': 'uhn', 'eng': 'uhng', 'ou': 'oh', 'ong': 'oong',
    'o': 'waw', 'u': 'ooh', 'ua': 'wah', 'uo': 'waw', 'uai': 'wigh', 'ui': 'way', 'uan': 'wahn', 'un': 'wuhn', 'uang': 'wahng',
    'i': 'ee', 'ia': 'yah', 'iao': 'yaow', 'ie': 'yeh', 'iu': 'yoh', 'ian': 'yen', 'in': 'in', 'iang': 'yahng', 'ing': 'ing', 'iong': 'yoong',
    'ü': 'yoo', 'üe': 'yweh', 'üan': 'ywen', 'ün': 'yoon'}
HINT_WHOLE = {'zhi': 'jer', 'chi': 'cher', 'shi': 'sher', 'ri': 'rer', 'zi': 'dzih', 'ci': 'tsih', 'si': 'sih', 'er': 'er', 'hao': 'how', 'yi': 'yee', 'ai': 'eye'}


def split_syllable(s):
    """拼音音節拆成聲母與韻母，把 y、w 與省略的 ü 還原"""
    if s[0] == 'y':
        r = s[1:]
        if r[0] == 'u':
            return '', 'ü' + r[1:]
        return '', r if r[0] == 'i' else {'ou': 'iu', 'ong': 'iong'}.get(r, 'i' + r)
    if s[0] == 'w':
        r = s[1:]
        return '', {'u': 'u', 'ei': 'ui', 'en': 'un'}.get(r, 'u' + r)
    i = re.match('zh|ch|sh|[bpmfdtnlgkhjqxrzcs]?', s).group()
    r = s[len(i):]
    if i in ('j', 'q', 'x') and r[0] == 'u':
        r = 'ü' + r[1:]
    return i, r


def hint(s):
    if s in HINT_WHOLE:
        return HINT_WHOLE[s]
    i, r = split_syllable(s)
    if not i and r in ('u', 'in', 'ing'):
        return ('w' if r == 'u' else 'y') + HINT_FINAL[r]
    f = HINT_FINAL[r]
    if i in ('q', 'x', 'j') and f.startswith('yw'):
        f = f[1:]                                      # xue 寫 shweh、xuan 寫 shwen
    return HINT_INITIAL.get(i, i) + f


def rows(path):
    with open(path, encoding='utf-8') as fh:
        return list(csv.DictReader(fh, delimiter='\t', quoting=csv.QUOTE_NONE))


def pair(r):
    """讀音：兩岸相同寫一個字串，不同寫 [大陸, 台灣]"""
    a, b = r['大陸讀音'], r['台灣讀音']
    return a if a == b else [a, b]


def pack(sylls):
    """一個英文名的音節清單壓成一個字串，格式寫在檔頭說明。音素只留比對時會看的，其餘空白"""
    out = []
    for x in sylls:
        w = {1: '', .5: '1', .7: '2'}[x['w']]
        f = [x['t'], x['letters'], x['onl'], x['on'] if x['on'] in ('R', 'Y', 'S', 'Z', 'N') else '',
             x['v'] if x.get('v') in ('EH', 'EY', 'IH') and x['t'][0] in 'aeoyw' else '', w] + [a.replace('|', ':') for a in x['alt']]
        assert not any(c in ''.join(f) for c in ',/ "')
        out.append(','.join(f).rstrip(','))
    return '/'.join(out)


def build(research):
    base = os.path.join(research, 'chinese-name-tool')
    drafts = os.path.join(base, 'drafts')
    sys.dont_write_bytecode = True
    sys.path.insert(0, os.path.join(base, 'scripts'))
    import edits5
    import sound
    sound.load_exc(os.path.join(drafts, 'sample-sounds.tsv'))
    d = lambda f: rows(os.path.join(drafts, 'sample-%s.tsv' % f))
    chars = d('chars')
    given = [r for r in d('pairs') if r['狀態'] == '採用']
    used = {c for r in given for c in r['名字']}
    name_rows = {r['字']: r for r in chars if r['用途'] == '名' and r['字'] in used}
    sur_rows = {r['字']: r for r in chars if r['用途'] == '姓' and r['姓的分級'] in ('好用', '少用')}
    assert used == set(name_rows), used - set(name_rows)
    out = {}

    # 共用三份
    english = {c: r['英文意思'] for c, r in name_rows.items()}
    clash = {c: r['英文意思'] for c, r in sur_rows.items() if c in english and english[c] != r['英文意思']}
    english.update({c: r['英文意思'] for c, r in sur_rows.items() if c not in english})
    assert not clash, clash
    out['char-english.json'] = {
        '_說明': '漢字的英文意思，由 scripts/build_cn_names.py 產生，不要手改。可供多個工具共用，目前只有「%s」使用，只收它用到的字。自己寫的短字義，不是辭典釋義；姓在頁面上的寫法另見 cn-name-surnames.json 的 label。' % TOOL,
        'chars': dict(sorted(english.items()))}
    simp = {c: r['簡體'] for c, r in list(name_rows.items()) + list(sur_rows.items()) if r['簡體'] != c}
    out['char-simplified.json'] = {
        '_說明': '繁體字對簡體字，由 scripts/build_cn_names.py 產生，不要手改。可供多個工具共用，目前只有「%s」使用，只收它用到、而且兩種寫法不同的字。只能由繁轉簡，不可反過來用。參考 Unicode Unihan，授權見 LICENSE-unihan.txt。' % TOOL,
        'chars': dict(sorted(simp.items()))}
    cat = collections.OrderedDict((k, []) for k in ('政治', '藝人', '作家', '運動員', '歷史', '虛構', '其他'))
    seen = set()
    for r in d('people'):
        if r['簡體寫法'] in seen:
            continue
        seen.add(r['簡體寫法'])
        cat[r['類別'] if r['類別'] in cat else '其他'].append(r['姓名'] if r['姓名'] == r['簡體寫法'] else r['姓名'] + '|' + r['簡體寫法'])
    out['famous-names.json'] = {
        '_說明': '名人與虛構人物的姓名，由 scripts/build_cn_names.py 產生，不要手改。可供多個工具共用，目前只有「%s」拿來避免同名。每筆是「姓名|簡體寫法」，兩者相同時只寫一個；有些人的來源名稱本來就是簡體。比對時兩邊都用簡體。取自 Wikidata 結構化資料（CC0 1.0），只留姓名與類別；同名者只列一次，所以類別只供參考。' % TOOL,
        'names': cat}

    # 只給本工具
    out['cn-name-chars.json'] = {
        '_說明': '「%s」的名用字，由 scripts/build_cn_names.py 產生，不要手改。r 是拼音，兩岸不同時寫 [大陸, 台灣]；z 是注音（台灣）；s 是繁體筆畫；m 是意思標籤在 meanings 裡的位置（從 0 起算）。femaleStrong 裡的字用在女生名時另算 Strong & brave。英文意思與簡體在 char-english.json、char-simplified.json。' % TOOL,
        'meanings': MEANINGS, 'femaleStrong': '凱捷',
        'chars': {c: dict([('r', pair(r)), ('z', r['注音（台灣）']), ('s', int(r['筆畫']))] +
                          ([('m', [MEANINGS.index(m) for m in r['意思標籤'].split('、')])] if r['意思標籤'] else []))
                  for c, r in sorted(name_rows.items())}}
    with open(os.path.join(DATA, 'common-names.json'), encoding='utf-8') as fh:
        rank = json.load(fh)['surnames']['single']
    table = collections.OrderedDict()
    for r in d('surnames'):
        table.setdefault(sound.clean(r['英文姓']), []).append([r['中文姓'], r['對應的英文字母'], LEVELS[r['程度']]])
    order = {c: i for i, c in enumerate(rank)}
    out['cn-name-surnames.json'] = {
        '_說明': '「%s」的中文姓與英文姓對照，由 scripts/build_cn_names.py 產生，不要手改。surnames 依台灣人口多寡排列：r 是當姓時的拼音，兩岸不同時寫 [大陸, 台灣]；z 是注音（台灣）；s 是繁體筆畫；label 是頁面上的英文寫法；less 是 1 的只能墊底，不當首選；only 是 1 的只給對照表用，不拿來配別的英文姓。common 是沒填姓時加的常見姓，依序輪流。english 的鍵是去掉符號的小寫英文姓，每筆是 [中文姓, 對應的英文字母, 像的程度]，依適合順序；程度：close 開頭音和韻母都像、start 只有開頭音像、middle 像中間的音、rhyme 韻母像、near 發音位置相近、same 本來就是這個姓。' % TOOL,
        'surnames': {c: dict([('r', pair(r)), ('z', r['注音（台灣）']), ('s', int(r['筆畫'])), ('label', edits5.SUR_EN.get(c, edits5.SUR_PLAIN))] +
                             ([('less', 1)] if r['姓的分級'] == '少用' else []) + ([('only', 1)] if c == '阮' else []))
                     for c, r in sorted(sur_rows.items(), key=lambda x: (order.get(x[0], 999), x[0]))},
        'common': ''.join(r['中文姓'] for r in d('common-surnames')),
        'english': table}
    groups = collections.OrderedDict((g + q, []) for g in 'FMN' for q in 'AB')
    for r in given:
        groups[GENDER[r['性別感']] + ('A' if r['自然度'] == '高' else 'B')].append(r['名字'])
    out['cn-name-given.json'] = {
        '_說明': '「%s」審過的兩字名，由 scripts/build_cn_names.py 產生，不要手改。每兩個字是一個名字，連著寫。分組第一個字母是性別感（F 偏女、M 偏男、N 中性），第二個是自然度（A 高、B 中）。' % TOOL,
        'given': {k: ''.join(sorted(v)) for k, v in groups.items()}}
    ssa = {}
    folder = os.path.join(research, 'english-name', 'raw', 'ssa-names', 'extracted')
    for y in range(1940, 2026):
        with open(os.path.join(folder, 'yob%d.txt' % y), encoding='utf-8') as fh:
            for line in fh:
                ssa[sound.clean(line.split(',')[0])] = 1
    words = {w for w in ssa if w in sound.CMU} | set(sound.EXC)
    more = {sound.clean(w) for w in MORE_SURNAMES}
    lost = sorted(w for w in more if w not in sound.CMU)
    extra = {w for w in more if w in sound.CMU and w not in words and w not in table}
    sounds = {}
    for w in sorted(words | extra):
        s, src = sound.sounds(w)
        assert src != '依拼字推測', w
        sounds[w] = pack(s)
    out['cn-name-sounds.json'] = {
        '_說明': '「%s」的英文名與英文姓近似音節，由 scripts/build_cn_names.py 產生，不要手改。鍵是去掉符號的小寫拼法。音節之間用 / 分開，每個音節的欄位用逗號分開，後面空的省略：近似音節、對應的英文字母、開頭音的字母、開頭音素（只記 R、Y、S、Z、N）、母音音素（只記沒有聲母的 EH、EY、IH）、權重（空白 1、1 是 0.5、2 是 0.7）、其他寫法（音節:字母，可多個）。exceptions 是人工訂的讀音，其餘來自 CMUdict，授權見 LICENSE-cmudict.txt；名單取自美國社會安全局（CC0）加自己列的常見姓。查不到的才依拼字推測。整份載入，不依字母分段，免得看得出使用者輸入什麼。' % TOOL,
        'exceptions': sorted(sound.EXC), 'names': sounds}

    # 防擋：只留比對用的鍵，不留理由
    av = collections.defaultdict(lambda: collections.defaultdict(list))
    for r in d('avoid'):
        av[r['類型']][r['姓']].append(r['名字的讀音或寫法'])
    whole = av['整個名字']['']
    han = lambda x: '一' <= x[0] <= '鿿'
    known = set(av['姓＋名的第一字'])
    lacking = [c for c in sur_rows if c not in known]
    assert not lacking, lacking
    out['cn-name-avoid.json'] = {
        '_說明': '「%s」要避開的諧音，由 scripts/build_cn_names.py 產生，不要手改。讀音都是拼音，Toneless 的比對時不看聲調。surname、surnameToneless：姓 -> 名的第一字不能用的讀音，逗號分開；姓不在 surname 裡就是沒有檢查過，不可以用。given、givenToneless：名字兩字的讀音；givenNames：不可用的兩字名；allow：真實常見、放行的名字，只免除 givenToneless，配上姓以後的檢查照做。full、fullToneless：姓名三字的讀音。translit：像外國人名音譯的兩字名。另外要一起用的既有資料：surname-avoid.json、baby-extra.json 的 avoidNames、pen-exclude.json。' % TOOL,
        'surname': {c: ','.join(av['姓＋名的第一字'][c]) for c in sorted(sur_rows)},
        'surnameToneless': {c: ','.join(av['姓＋名的第一字（不計聲調）'][c]) for c in sorted(sur_rows) if av['姓＋名的第一字（不計聲調）'][c]},
        'given': [x for x in whole if not han(x)], 'givenNames': [x for x in whole if han(x)],
        'givenToneless': av['整個名字（不計聲調）'][''], 'allow': av['整個名字（例外放行）'][''],
        'full': av['姓名整串'][''], 'fullToneless': av['姓名整串（不計聲調）'][''], 'translit': list(dict.fromkeys(av['音譯名']['']))}
    need = {toneless(p) for r in list(name_rows.values()) + list(sur_rows.values()) for p in (r['大陸讀音'], r['台灣讀音'])}
    out['cn-syllable-hints.json'] = {
        '_說明': '「%s」的英語近似唸法，由 scripts/build_cn_names.py 產生，不要手改。拼音音節（不含聲調）-> 給美國讀者看的寫法，只收用得到的音節。這是近似，不是準確發音，也沒有聲調；規則寫在產生腳本的 hint()。' % TOOL,
        'hints': {s: hint(s) for s in sorted(need)}}

    n = len
    avoid = out['cn-name-avoid.json']
    entries = sum(n(v) for v in avoid.values() if isinstance(v, list)) + sum(n(v.split(',')) for k in ('surname', 'surnameToneless') for v in avoid[k].values())
    count = {'char-english.json': n(english), 'char-simplified.json': n(simp), 'famous-names.json': n(seen), 'cn-name-chars.json': n(name_rows),
             'cn-name-surnames.json': '英文姓 %d、中文姓 %d、常見姓 %d' % (n(table), n(sur_rows), n(d('common-surnames'))), 'cn-name-given.json': n(given),
             'cn-name-sounds.json': '%d（名 %d、另加姓 %d、例外 %d）' % (n(sounds), n(words), n(extra), n(sound.EXC)),
             'cn-name-avoid.json': entries, 'cn-syllable-hints.json': n(need)}
    return out, count, lost


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--research', required=True, help='主專案的 docs/research 資料夾')
    ap.add_argument('--check', action='store_true')
    a = ap.parse_args()
    out, count, lost = build(os.path.abspath(a.research))
    bad = 0
    total = 0
    for f, v in out.items():
        t = json.dumps(v, ensure_ascii=False, separators=(',', ':')) + '\n'
        p = os.path.join(DATA, f)
        if a.check:
            old = open(p, encoding='utf-8').read() if os.path.exists(p) else None
            if old != t:
                bad = 1
                print('不同：', f)
            continue
        with open(p, 'w', encoding='utf-8', newline='\n') as fh:
            fh.write(t)
        z = len(gzip.compress(t.encode('utf-8'), 9))
        total += z
        print('%-24s %s 筆，%.1f KB，壓縮後 %.1f KB' % (f, count[f], len(t.encode('utf-8')) / 1024, z / 1024))
    if not a.check:
        print('壓縮後合計 %.1f KB' % (total / 1024))
        if lost:
            print('自列的姓不在 CMUdict，沒收：', ' '.join(lost))
    else:
        print('和現有檔案相同' if not bad else '需要重新產生')
    return bad


if __name__ == '__main__':
    sys.exit(main())
