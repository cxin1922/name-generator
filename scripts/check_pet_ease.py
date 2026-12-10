# -*- coding: utf-8 -*-
"""比對寵物名字產生器前端（js/pet-name.js）與權威實作（validate_names.py）的結果是否一致（2026-12-10）。

用法（從專案根目錄執行，需要 Node.js）：
  python scripts/check_pet_ease.py

做法：
1. 載入 docs/research/pet-tool/names/validate_names.py（它是名字庫的權威實作），取它算出的四個物種名字池
   （整組名字、疊字、小X阿X、X寶、兩字湊，已略過排除清單），每個名字的來源、風格、毛色、性別、好喊難易度。
2. 用 Node 執行 js/pet-name.js 裡 PET-CORE:START 到 PET-CORE:END 那一段（前端實際用的程式），
   讀 data/pet-names.json 產生同樣四個名字池。
3. 逐筆比對：名字集合要完全相同，每個名字的來源、風格、毛色、性別、難易度要相同。另外把整組名字的難易度
   跟 names.json 裡 --write 寫入的 ease 欄位比一次。
任何一筆不同就印出並以結束碼 1 結束。
"""
import contextlib
import importlib.util
import io
import json
import os
import subprocess
import sys
import tempfile

sys.stdout.reconfigure(encoding='utf-8')
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VALIDATE = os.path.join(ROOT, 'docs', 'research', 'pet-tool', 'names', 'validate_names.py')
JS = os.path.join(ROOT, 'js', 'pet-name.js')
DATA = os.path.join(ROOT, 'data', 'pet-names.json')

SRC_KEY = {'整組': 'whole', '疊字': 'double', '前綴': 'prefix', '後綴': 'suffix', '兩字湊': 'pair'}
SPECIES_KEY = {'貓': 'cat', '狗': 'dog', '兔': 'rabbit', '其他': 'other'}

HARNESS = r"""
const fs = require('fs');
const [jsPath, dataPath, outPath] = process.argv.slice(2);
const src = fs.readFileSync(jsPath, 'utf8');
const start = src.indexOf('// ===== PET-CORE:START');
const end = src.indexOf('// ===== PET-CORE:END');
if (start < 0 || end < 0) { console.error('找不到 PET-CORE 標記'); process.exit(2); }
const api = new Function(src.slice(start, end) + '\nreturn { createPetCore, PET_STYLES, PET_COLORS, PET_EASE_LABELS };')();
const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
const core = api.createPetCore(data);
const bits = (mask, labels) => labels.filter((_, i) => mask & (1 << i));
const out = {};
for (const sp of ['cat', 'dog', 'rabbit', 'other']) {
  out[sp] = {};
  for (const e of core.pool(sp).list) {
    out[sp][e.name] = {
      src: e.src,
      styles: bits(e.t, api.PET_STYLES).sort(),
      colors: bits(e.o, api.PET_COLORS).sort(),
      gender: ['偏公', '偏母', '中性'][e.g],
      ease: api.PET_EASE_LABELS[e.ease],
    };
  }
}
fs.writeFileSync(outPath, JSON.stringify(out));
"""


def load_validate():
    spec = importlib.util.spec_from_file_location('validate_names', VALIDATE)
    mod = importlib.util.module_from_spec(spec)
    buf = io.TextIOWrapper(io.BytesIO(), encoding='utf-8')  # 要有 reconfigure()，validate_names.py 開頭會呼叫
    argv = sys.argv
    sys.argv = [VALIDATE]  # 不帶 --write／--review
    try:
        with contextlib.redirect_stdout(buf):
            spec.loader.exec_module(mod)
    except SystemExit as e:
        if e.code not in (0, None):
            buf.seek(0)
            print(buf.read())
            raise SystemExit('validate_names.py 本身沒有通過，先修名字庫')
    finally:
        sys.argv = argv
    return mod


def main():
    mod = load_validate()
    expected = {}
    for sp_zh, sp in SPECIES_KEY.items():
        expected[sp] = {
            name: {
                'src': SRC_KEY[v['src']],
                'styles': sorted(v['styles']),
                'colors': sorted(v['colors']),
                'gender': v['gender'],
                'ease': v['ease'],
            }
            for name, v in mod.pools[sp_zh].items()
        }

    with tempfile.TemporaryDirectory() as tmp:
        out_path = os.path.join(tmp, 'js-pools.json')
        r = subprocess.run(['node', '-', JS, DATA, out_path], input=HARNESS, text=True, encoding='utf-8',
                           capture_output=True)
        if r.returncode != 0:
            print(r.stdout, r.stderr)
            raise SystemExit('Node 執行失敗')
        with open(out_path, encoding='utf-8') as f:
            actual = json.load(f)

    problems = []
    total = 0
    ease_count = {}
    for sp in SPECIES_KEY.values():
        exp, act = expected[sp], actual[sp]
        only_py = sorted(set(exp) - set(act))
        only_js = sorted(set(act) - set(exp))
        if only_py:
            problems.append(f'{sp}：只有 Python 有的名字 {len(only_py)} 個，例如 {"、".join(only_py[:10])}')
        if only_js:
            problems.append(f'{sp}：只有前端有的名字 {len(only_js)} 個，例如 {"、".join(only_js[:10])}')
        for name in sorted(set(exp) & set(act)):
            total += 1
            for k in ('src', 'styles', 'colors', 'gender', 'ease'):
                if exp[name][k] != act[name][k]:
                    problems.append(f'{sp} {name} 的 {k} 不同：Python {exp[name][k]}，前端 {act[name][k]}')
            ease_count[act[name]['ease']] = ease_count.get(act[name]['ease'], 0) + 1

    # 整組名字：前端算的難易度也要跟 names.json 存的 ease 一致
    for n in mod.names:
        nm = n['name']
        for sp in SPECIES_KEY.values():
            if nm in actual[sp] and actual[sp][nm]['src'] == 'whole' and actual[sp][nm]['ease'] != n['ease']:
                problems.append(f'整組名字 {nm} 的難易度：names.json {n["ease"]}，前端 {actual[sp][nm]["ease"]}')
                break

    print(f'比對四個物種名字池共 {total} 筆（同一個名字在不同物種各算一次），難易度分布：{ease_count}')
    for p in problems[:50]:
        print('不一致：' + p)
    print('結果：' + ('全部一致' if not problems else f'有 {len(problems)} 處不一致'))
    sys.exit(1 if problems else 0)


if __name__ == '__main__':
    main()
