/*
  英文名轉中文名的取名邏輯測試。
  用法（從專案根目錄執行，需要 Node.js 與 Python）：
    node scripts/test_chinese_name.js [種子，預設 1] [--groups=對照組數，預設 400] [--ref=放 run.py 的資料夾] [--show=印出幾組完整卡片]
  做法：抽出 js/chinese-name.js 的 CN-CORE（不碰網頁），讀 data/ 的 12 個檔案。
    對照  同樣條件交給 run.py（docs/research/chinese-name-tool/scripts/，docs 不進 git，找不到時用 --ref 指定）跑，逐欄比對
    其他  單一條件、兩兩組合、不重複、看完一輪、防擋、常見姓、輸入檢查、說明文字、分享與收藏內容
  run.py 的發音來自整份發音字典，網站只收常見名字。這裡讓 run.py 查不到網站名單的名字時也改用拼字估音，兩邊才是同樣條件。
  任何一項不符就印出來並以結束碼 1 結束。
*/
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.dirname(__dirname);
const flag = (k, d) => (process.argv.find((x) => x.startsWith("--" + k + "=")) || "--=" + d).split("=").slice(1).join("=");
const src = fs.readFileSync(path.join(ROOT, "js", "chinese-name.js"), "utf8");
const a = src.indexOf("// ===== CN-CORE:START");
const b = src.indexOf("// ===== CN-CORE:END");
if (a < 0 || b < 0) throw new Error("找不到 CN-CORE 標記");
const api = new Function(src.slice(a, b) + "\nreturn { createCnCore, createCnGuess, CN_FILES };")();
const data = {};
Object.entries(api.CN_FILES).forEach(([k, f]) => { data[k] = JSON.parse(fs.readFileSync(path.join(ROOT, "data", f), "utf8")); });
const core = api.createCnCore(data);

let seed = (parseInt(process.argv.slice(2).find((x) => !x.startsWith("--")) || "1", 10) || 1) >>> 0;
function rnd() { // mulberry32
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (list) => list[Math.floor(rnd() * list.length)];

let count = 0;
const bad = [];
function ok(cond, what, detail) {
  count += 1;
  if (!cond) bad.push(what + (detail === undefined ? "" : "　→ " + JSON.stringify(detail)));
}
function section(name, fn) {
  const n = count;
  const m = bad.length;
  const extra = fn();
  console.log((bad.length === m ? "通過　" : "不符　") + name + "：" + (count - n) + " 項" + (extra ? "，" + extra : ""));
}
const cond = (first, last, gender, means, common) => ({ first, last: last || "", gender: gender || "A", means: means || [], common: !!common });
const run = (c, batches, seen) => {
  const r = core.prepare(c);
  if (r.error) return r;
  const s = seen || new Set();
  return { prep: r.prep, list: Array.from({ length: batches }, () => core.nextBatch(r.prep, s)) };
};
const M = core.MEANINGS;
const NAMES = Object.keys(data.sounds.names);
const TABLE_LAST = Object.keys(data.surnames.english);
const RULE_LAST = "Abbott Chapman Dixon Fletcher Gibson Hudson Lloyd McDonald Nicholson Palmer Reid Tucker Vaughan Webb York Zimmerman Kaur Szczepanski Featherstonehaugh Uxley Iyer Eze Aoki Ingle Umber Xu Zhao".split(" ");
const ODD_FIRST = ["Zyxqa", "Mary-Jane", "Zoë", "José", "D'Andre", "O'Shea", "Mary Ann", "Jean‑Luc", "Søren", "Łukasz", "Æthel", "Strauß", "Renée", "Brrt", "Yvyn", "Quixly", "Schmorgan", "Tchaya", "Eeyore", "Wrenly", "X", "Aa", "Knoxley", "Phaedrix", "Jyothika", "Ngozika", "Oughra", "Ugo-Maria", "Ünal", "Đorđe"];

// ---------- 和 run.py 對照 ----------

const REF = flag("ref", "") || [ROOT, path.join(path.dirname(ROOT), "name-generator")]
  .map((d) => path.join(d, "docs", "research", "chinese-name-tool", "scripts")).find((d) => fs.existsSync(path.join(d, "run.py")));
const PY = `
import sys,json
sys.path.insert(0,sys.argv[1])
import run as R
S=R.sound;d=json.load(sys.stdin);NAMES=set(d['names'])
def phones(name):
    w=S.clean(name)
    if not w:return None,'無',w
    if w in NAMES:return (S.EXC[w] if w in S.EXC else S.CMU[w][0]),'名單',w
    return S.guess(w),'依拼字推測',w
S.phones=phones
o={'cond':[],'guess':[]}
for c in d['cond']:
    X,note=R.generate(c['first'],c['last'],c['gender'],list(c['means']),c['common'],c['batches'])
    if not X:o['cond'].append(None);continue
    o['cond'].append(dict(guessed=X['src']=='依拼字推測',batches=[[dict(s=z['s'],g=z['g'],lay=z['lay'],q=z['q'],pg=z['pg'],type=z['sur'][2],letters=z['sur'][1],m=[x and [x[0],x[1],x[2]] for x in z['m']],
        simp=R.simp(z['s']+z['g'],bool(z['s'])),d=R.describe(z,X,k)) for k,z in enumerate(B)] for B in X['batches']]))
for w in d['guess']:
    o['guess'].append([[x['t'],x['letters'],x['onl'],x['w'],x['n'],x['on'] or '',x['v'] or '',[v.replace('|',':') for v in x['alt']]] for x in S.sounds(w)[0]])
json.dump(o,sys.stdout,ensure_ascii=False)
`;
const TYPES = { close: "很像", start: "只有開頭像", rhyme: "韻像", middle: "中間像", near: "音稍遠", same: "本姓", none: "沒有像的音", common: "常見姓", "": "" };

section("和 run.py 逐組對照", () => {
  if (!REF) { ok(false, "找不到 run.py，用 --ref= 指定"); return ""; }
  const n = Number(flag("groups", "400"));
  const list = [];
  for (let i = 0; i < n; i++) {
    const kind = i % 8; // 0 到 2 對照表的姓、3 規則配姓、4 不填姓、5 6 常見姓、7 規則或特殊姓加估音
    const letters = "abcdefghijklmnopqrstuvwxyz";
    const invented = () => { let s = ""; const len = 2 + Math.floor(rnd() * 8); for (let k = 0; k < len; k++) s += rnd() < 0.45 ? pick(Array.from("aeiouy")) : pick(Array.from(letters)); return s; };
    const first = i % 5 === 4 ? pick(ODD_FIRST) : kind === 7 ? invented() : pick(NAMES);
    const last = kind < 3 ? pick(TABLE_LAST) : kind === 3 ? pick(RULE_LAST) : kind === 7 ? pick(["O'Brien", "van der Berg", "Watson-Hughes", "Müller", "García", invented()]) : "";
    const gender = pick(["F", "M", "A"]);
    const means = Array.from({ length: pick([0, 0, 1, 1, 2]) }, () => pick(M)).filter((m, k, l) => l.indexOf(m) === k);
    list.push(Object.assign(cond(first, last, gender, means, kind === 5 || kind === 6), { batches: i % 40 === 0 ? 20 : 3 }));
  }
  const words = ODD_FIRST.concat(RULE_LAST, TABLE_LAST, NAMES.slice(0, 1500));
  for (let i = 0; i < 6000; i++) words.push(Array.from({ length: 1 + Math.floor(rnd() * 11) }, () => (rnd() < 0.4 ? pick(Array.from("aeiouy")) : pick(Array.from("bcdfghjklmnpqrstvwxz")))).join(""));
  const guess = Array.from(new Set(words.map(core.clean))).filter(Boolean);
  const py = spawnSync("python", ["-X", "utf8", "-B", "-c", PY, REF], {
    input: JSON.stringify({ names: NAMES, cond: list, guess }), encoding: "utf8", maxBuffer: 1 << 29,
  });
  if (py.status !== 0) { ok(false, "run.py 執行失敗", (py.stderr || String(py.error)).slice(-600)); return ""; }
  const ref = JSON.parse(py.stdout);
  let cards = 0;
  list.forEach((c, i) => {
    const mine = run(c, c.batches);
    const theirs = ref.cond[i];
    if (!theirs || mine.error) { ok(!theirs && !!mine.error, "有沒有結果相同", [c, mine.error]); return; }
    ok(mine.prep.guessed === theirs.guessed, "是否估音相同", c);
    const norm = mine.list.map((x) => x.picks.map((o) => {
      cards += 1;
      const card = core.card(o.s + o.g);
      const why = core.why(mine.prep, o);
      return {
        s: o.s, g: o.g, lay: o.lay, q: o.q, pg: o.pg, type: TYPES[o.from.type], letters: o.from.letters, m: o.m.map((x_) => x_ && [x_.lv, x_.n, x_.letters]), simp: card.simplified,
        pinyin: card.pinyin[card.pinyin.length - 1].replace(/'/g, ""), means: why.meanings.map((x_) => x_.mean + ":" + x_.c).join(),
        en: card.chars.slice(-2).map((x_) => x_.c + " " + x_.en).join("；"),
      };
    }));
    const want = theirs.batches.map((B) => B.map((z) => ({
      s: z.s, g: z.g, lay: z.lay, q: z.q, pg: z.pg, type: z.type, letters: z.letters, m: z.m, simp: z.simp,
      pinyin: z.d["拼音"], means: z.d["所選意思"].split("；").filter(Boolean).flatMap((t) => { const [m, cs] = t.split("："); return Array.from(cs, (x) => m + ":" + x); }).join(),
      en: z.d["每字意思"].split("；").slice(z.s ? 1 : 0).join("；"),
    })));
    ok(JSON.stringify(norm) === JSON.stringify(want), "結果和 run.py 相同", [c, norm.map((x) => x.map((y) => y.s + y.g)), want.map((x) => x.map((y) => y.s + y.g))]);
  });
  const g = api.createCnGuess();
  guess.forEach((w, i) => {
    const mine = data.sounds.names[w] ? null : g(w).map((x) => [x.t, x.letters, x.onl, x.w, x.n, x.on, x.v, x.alt]);
    if (mine) ok(JSON.stringify(mine) === JSON.stringify(ref.guess[i]), "估音和 sound.py 相同", [w, mine, ref.guess[i]]);
  });
  return list.length + " 組條件、" + cards + " 個名字，其餘是估音";
});
// ---------- 每一批都要成立的條件，判斷在這裡另外寫一次 ----------

const strip = (p) => p.normalize("NFD").replace(/[\u0300\u0301\u0304\u030c]/g, "").normalize("NFC");
const readingsOf = (c, sur) => [].concat((sur ? data.surnames.surnames : data.chars.chars)[c].r);
const soundOf = (g) => Array.from(g, (c) => strip(readingsOf(c).slice(-1)[0])).join(" ");
const PAIR = {};
Object.entries(data.given.given).forEach(([k, t]) => { for (let i = 0; i < t.length; i += 2) PAIR[t.slice(i, i + 2)] = k; });
const FAMOUS = new Set(Object.values(data.famous.names).flat().map((x) => x.split("|").pop()));
const simp = (s) => Array.from(s, (c) => data.simplified.chars[c] || c).join("");
const less = (s) => !!(s && data.surnames.surnames[s].less);

function checkBatch(prep, r, what) {
  ok(r.picks.length === 3, what + " 給滿 3 個", r.picks.length);
  ok(new Set(r.picks.map((o) => soundOf(o.g))).size === 3, what + " 同一批沒有同音的名字", r.picks.map((o) => o.g));
  r.picks.forEach((o) => {
    const full = o.s + o.g;
    ok(PAIR[o.g] !== undefined, what + " 名字在審過的組合裡", full);
    ok({ F: "FN", M: "MN", A: "FMN" }[prep.gender].includes(PAIR[o.g][0]), what + " 性別相合", full);
    ok((prep.mode === "given") === (o.s === ""), what + " 有姓才有三個字", full);
    ok(!FAMOUS.has(simp(o.g)) && !FAMOUS.has(simp(full)), what + " 不和名人同名", full);
    ok(!data.penExclude.contains.some((w) => full.includes(w)), what + " 沒有不雅字詞", full);
    if (o.s) {
      const firsts = data.avoid.surname[o.s].split(",");
      const firsts0 = (data.avoid.surnameToneless[o.s] || "").split(",");
      ok(readingsOf(o.g[0]).every((p) => !firsts.includes(p) && !firsts0.includes(strip(p))), what + " 沒有姓名諧音", full);
    }
    const w = core.why(prep, o);
    const text = JSON.stringify(w);
    w.meanings.forEach((x) => {
      const tags = (data.chars.chars[x.c].m || []).map((i) => M[i]);
      ok(prep.means.includes(x.mean) && o.g.includes(x.c) && (tags.includes(x.mean) || (x.mean === "Strong & brave" && PAIR[o.g][0] === "F" && "凱捷".includes(x.c))), what + " 寫出的意思是選的、也真的對到", [full, x]);
    });
    w.echoes.forEach((x) => ok(full.includes(x.c) && !/undefined|null|  /.test(x.text) && /^ (echoes the [A-Za-z]+ in \S|has an? [A-Z]+ sound, used here for the [A-Za-z]+ in \S|is a Chinese family name often spelled \S+\.$)/.test(x.text), what + " 哪裡像的句子完整", x));
    ok(!/undefined|NaN/.test(text), what + " 說明沒有缺字", text);
  });
}

section("單一條件與兩兩組合", () => {
  const LAST = ["", "Smith", "Uxley"];
  let n = 0;
  const go = (c) => { n += 1; const { prep, list } = run(c, 2); list.forEach((r) => { checkBatch(prep, r, JSON.stringify([c.first, c.last, c.gender, c.means, c.common])); ok(core.isTop(r.picks[0]) && !less(r.picks[0].s) && PAIR[r.picks[0].g][1] === "A", "首選自然度高、姓屬好用", c); }); };
  const sets = [[]].concat(M.map((m) => [m]));
  M.forEach((x, i) => M.slice(i + 1).forEach((y) => sets.push([x, y])));
  sets.forEach((means) => ["A", "F", "M"].forEach((g) => {
    if (g === "M" && means.includes("Flowers")) return;
    LAST.forEach((l) => go(cond(pick(NAMES), l, g, means)));
    go(cond(pick(NAMES), "", g, means, true));
  }));
  return n + " 組條件各兩批";
});

section("兩個意思輪流", () => {
  const { list } = run(cond("Sophia", "Martin", "F", ["Rain & snow", "Kind & gentle"]), 2);
  const has = (o, m) => Array.from(o.g).some((c) => (data.chars.chars[c].m || []).includes(M.indexOf(m)));
  [["Rain & snow", "Kind & gentle", "Rain & snow"], ["Kind & gentle", "Rain & snow", "Kind & gentle"]].forEach((want, b) => list[b].picks.forEach((o, k) => ok(has(o, want[k]), "第 " + (b + 1) + " 批第 " + (k + 1) + " 個用 " + want[k], o.g)));
});

section("連續 20 批不重複、看完一輪", () => {
  [cond("Michael", "Smith", "M", ["Wise & smart"]), cond("Emily", "", "F"), cond("Emily", "", "F", [], true), cond("Jordan", "Nguyen", "A", ["Jade", "Happy"]), cond("Alex", "", "M", ["Moon & stars"], true)].forEach((c) => {
    const { prep } = core.prepare(c);
    const seen = new Set();
    const all = new Set();
    let batches = 0;
    for (;;) {
      const r = core.nextBatch(prep, seen);
      batches += 1;
      ok(r.picks.length === 3 && new Set(r.picks.map((o) => o.g)).size === 3, "每批 3 個不同的名字", c);
      if (batches <= 20) ok(!r.exhausted, "前 20 批沒有看完", c);
      if (r.exhausted) { ok(core.isTop(r.picks[0]), "重新開始的首選合格", r.picks.map((o) => o.s + o.g)); break; }
      r.picks.forEach((o) => { ok(!all.has(o.g), "看完一輪前不重複", o.g); all.add(o.g); });
      if (batches > 2000) { ok(false, "一直看不完", c); break; }
    }
    ok(seen.size === 3, "看完後重新計算", seen.size);
    ok(!core.nextBatch(prep, seen).exhausted, "看完後的下一批照常", c);
  });
});

section("防擋", () => {
  ["宋思辰", "宋子恩", "費丹丹", "李家琪", "宋博軒", "李子柒", "王思辰", "艾莉", "健沛", "習近平", "屎尿", "王八蛋", "依依", "陳陳安"].forEach((x) => ok(core.card(x) === null, "擋下 " + x));
  let n = 0;
  Object.keys(PAIR).forEach((g) => { if (FAMOUS.has(simp(g))) { n += 1; ok(core.card(g) === null, "名人 " + g); } });
  ok(core.blocked("費", "承恩") !== "", "沒有諧音資料的姓不能用");
  Object.keys(data.surnames.surnames).forEach((s) => ok(data.avoid.surname[s] !== undefined, s + " 有諧音資料"));
  ["欣彤", "心彤"].forEach((g) => ok(core.card(g) !== null, "例外放行 " + g));
  return "組合裡和名人同名而擋下的 " + n + " 個";
});

section("常見姓", () => {
  for (let i = 0; i < 60; i++) {
    const { prep, list } = run(cond(pick(NAMES), "", pick(["A", "F", "M"]), [], true), 4);
    list.forEach((r) => {
      const s = r.picks.map((o) => o.s);
      ok(new Set(s).size === 3 && s.every((x) => data.surnames.common.includes(x)), "同一批 3 個不同的常見姓", s);
      r.picks.forEach((o) => ok(core.why(prep, o).commonSurname === "chosen", "說明是常見姓"));
    });
    ok(new Set(list.slice(0, 3).flatMap((r) => r.picks.map((o) => o.s))).size === 9, "接著輪，前三批 9 個姓都不同");
  }
  ok(run(cond("Emma", "Smith", "F", [], true), 1).prep.mode === "last", "填了 Last name 時不看勾選");
});

section("輸入檢查", () => {
  [["", "", "empty", "first"], ["  ", "", "empty", "first"], ["李", "", "latin", "first"], ["Иван", "", "latin", "first"], ["123", "", "latin", "first"], ["李 Mary", "", "latin", "first"], ["-", "", "latin", "first"], ["Emma", "王", "latin", "last"], ["Emma", "123", "latin", "last"]]
    .forEach(([f, l, e, field]) => { const r = core.prepare(cond(f, l)); ok(r.error === e && r.field === field, "擋下 " + f + "/" + l, r.error); });
  [["José", "García"], ["Zoë", "Müller"], ["D’Andre", "O’Brien"], ["Emma", "  "]].forEach(([f, l]) => ok(!core.prepare(cond(f, l)).error, "接受 " + f + " " + l));
  ok(core.prepare(cond("Emma", "  ")).prep.mode === "given", "只有空白的姓等於沒填");
  ok(run(cond("Emma", "", "M", ["Flowers"]), 1).prep.means.length === 0, "Male 時不算 Flowers");
  const parts = (f, l) => core.usedParts(core.prepare(cond(f, l)).prep).join("|");
  ok(parts("Mary-Jane", "Watson-Hughes") === "We used Mary, the first part of your name.|We used Watson, the first part of your last name.", "連字號取第一個", parts("Mary-Jane", "Watson-Hughes"));
  ok(parts("Mary Ann", "") === "We used Mary, the first part of your name." && parts("Mary", "Smith") === "", "只有用到一部分才說明");
  ok(parts("Zyxqa Ann", "") === "We used the first part of your name." && parts("Zyxqa Ann", "Szczepanskiw-Smith") === "We used the first part of your name.", "查不到時不重複輸入", parts("Zyxqa Ann", "Szczepanskiw-Smith"));
  ok(run(cond("a".repeat(400), "b".repeat(400)), 1).list[0].picks.length === 3, "很長的輸入也有結果");
});

section("說明文字", () => {
  const texts = (c, batches) => { const { prep, list } = run(c, batches); return list.flatMap((r) => r.picks).flatMap((o) => core.why(prep, o).echoes.map((x) => x.c + x.text)); };
  const smith = run(cond("Michael", "Smith", "M", ["Wise & smart"]), 1);
  ok(smith.list[0].picks[0].s + smith.list[0].picks[0].g === "宋智凱", "首頁範例相同", smith.list[0].picks[0].g);
  ok(JSON.stringify(core.why(smith.prep, smith.list[0].picks[0]).meanings) === JSON.stringify([{ mean: "Wise & smart", c: "智", en: "wisdom" }]), "對到的意思");
  ok(texts(cond("Michael", "Smith", "M", ["Wise & smart"]), 1).includes("宋 echoes the S in Smith"), "姓的開頭");
  // 指定的字對指定的英文名要說什麼。空字串是不說
  const says = (c, first, last) => {
    const { prep } = core.prepare(cond(first, last || ""));
    const g = Array.from(core.pairs.keys()).find((x) => (last ? x === "佳恩" || x === "安妤" || !core.blocked(c, x) : x.includes(c)));
    const m = Array.from(g, (z) => core.matchesFor(z, first)[0] || null);
    const from = last ? prep.sur.find((x) => x.s === c) : { s: "", letters: "", type: "" };
    const e = core.why(prep, { s: last ? c : "", from, g, m: last ? [null, null] : m, pg: "N" }).echoes.find((x) => x.c === c);
    return e ? e.text.trim() : "";
  };
  [
    ["霖", "Mary", "has an L sound, used here for the r in Mary"], ["柔", "Mary", "echoes the r in Mary"], ["恩", "Ryan", "echoes the an in Ryan"],
    ["凱", "Kevin", "echoes the K in Kevin"], ["瑋", "Kevin", "has a W sound, used here for the v in Kevin"], ["芳", "Steven", "has an F sound, used here for the v in Steven"],
    ["辰", "Jason", "has a CH sound, used here for the J in Jason"], ["嘉", "Jason", "echoes the J in Jason"], ["珊", "Sam", "has an SH sound, used here for the S in Sam"],
    ["思", "Samantha", "echoes the S in Samantha"], ["子", "Zoe", "has a DZ sound, used here for the Z in Zoe"], ["芳", "Stephen", "has an F sound, used here for the ph in Stephen"],
    ["德", "Heather", "has a D sound, used here for the th in Heather"], ["依", "Ethan", "echoes the E in Ethan"], ["依", "Isabella", "has an EE sound, used here for the I in Isabella"],
    ["艾", "Isaac", "echoes the I in Isaac"], ["安", "Anna", "echoes the Ann in Anna"], ["雅", "Julia", "echoes the a in Julia"], ["恩", "Shane", "echoes the n in Shane"],
    // 差太遠，不說
    ["艾", "Eric", ""], ["雅", "Joshua", ""], ["嘉", "Kim", ""], ["淇", "Kim", ""], ["安", "Ashley", ""], ["玟", "Mary", ""], ["恩", "Emily", ""], ["翔", "Dorothy", ""],
  ].forEach(([c, f, want]) => ok(says(c, f) === want, c + " 配 " + f, says(c, f)));
  [
    ["藍", "Ryan", "has an L sound, used here for the R in Ryan"], ["林", "Allen", "echoes the ll in Allen"], ["彭", "Brown", "has a P sound, used here for the B in Brown"], ["溫", "Evans", "has a W sound, used here for the v in Evans"],
    ["葉", "Evans", "has a YEH sound, used here for the E in Evans"], ["許", "Hughes", "has an SH sound, used here for the H in Hughes"], ["柯", "Collins", "echoes the C in Collins"], ["金", "King", ""],
    ["陳", "Chen", "is a Chinese family name often spelled Chen."], ["李", "Lee", "is a Chinese family name often spelled Lee."], ["黃", "Wong", "is a Chinese family name often spelled Wong."], ["陳", "Tran", ""], ["阮", "Nguyen", ""], ["金", "Kim", ""],
  ].forEach(([c, l, want]) => ok(says(c, "Emma", l) === want, c + " 配姓 " + l, says(c, "Emma", l)));
  ok(!texts(cond("Buckey", "Dixon", "M"), 3).some((t) => /[宸辰].*ck in/.test(t)), "硬音 ck 不說成像 ch、j 開頭的字");
  const unknown = texts(cond("Zyxqa", "Szczepanskiw", "F"), 3).join("\n");
  ok(!/zyx|szcz.+skiw/i.test(unknown) && unknown.includes("your first name"), "發音檔沒有的名字不顯示原字", unknown);
});

section("英文字義", () => {
  // 所選意思要在字義裡看得出來：每個意思列出算數的英文詞
  const WORDS = {
    "Moon & stars": /star|moon/, "Sun & light": /sun|light|bright|shin|dawn|morning|radiant/, "Sky & clouds": /sky|cloud|universe/, "Water & ocean": /water|ocean|river|spring|sea|bathe|marsh/i,
    "Rain & snow": /rain|snow/, "Mountains & forest": /mountain|tree|forest|bamboo/, Flowers: /flower|jasmine|lily|lotus|rose/, Jade: /jade/,
    "Strong & brave": /strong|mighty?|heroic|bold|victor/, "Wise & smart": /wise|wisdom|clever|quick-|learned|think|talented/, "Kind & gentle": /kind|gentle|tolerant|loving/,
    "Beautiful & elegant": /beaut|elegant|grace|pretty|handsome/, Happy: /happy|joy|glad|delight/, Peaceful: /peace|calm/, "Luck & hope": /luck|auspicious|hope|fortune|bless/,
  };
  const F = data.chars.femaleStrong;
  Object.entries(data.chars.chars).forEach(([c, x]) => (x.m || []).map((i) => M[i]).concat(F.includes(c) ? ["Strong & brave"] : []).forEach((m) => ok(WORDS[m].test(data.english.chars[c]), c + " 的字義看得出 " + m, data.english.chars[c])));
  Object.entries(data.english.chars).forEach(([c, en]) => ok(!/[^\x20-\x7e]/.test(en), c + " 的字義沒有夾中文", en));
  Object.entries(data.surnames.surnames).forEach(([c, x]) => ok(!/[\u3400-\u9fff]/.test(x.label), c + " 姓的說明沒有夾中文", x.label));
});

section("分享與收藏的內容", () => {
  const { prep, list } = run(cond("Siobhan", "Kelly", "F", ["Water & ocean"]), 3);
  list.flatMap((r) => r.picks).forEach((o) => {
    const card = core.card(o.s + o.g);
    const text = JSON.stringify(card);
    ok(!/siobhan|kelly|Water & ocean|echo/i.test(text), "卡片物件沒有英文姓名與說明", text);
    ok(prep.first === "Siobhan" && Object.keys(card).join() === "name,surname,given,simplified,pinyin,sounds,chars,gender", "卡片物件只有由中文名查出的欄位", Object.keys(card));
  });
  [null, 1, "", "宋", "宋智凱凱", "<b>x</b>", "智凱<", "ab", "宋健沛", ["宋智凱"], { name: "宋智凱" }].forEach((x) => ok(core.card(x) === null, "自編內容擋下", x));
  ok(core.card("智凱").surname === "" && core.card("宋智凱").surname === "宋", "兩字是名、三字是姓加名");
  // 每個組合的卡片內容都齊全
  Object.keys(PAIR).forEach((g) => { const c = core.card(g); if (c) ok(c.chars.every((x) => x.en) && c.sounds.every((x) => !/undefined/.test(x)) && c.pinyin.length <= 2, "卡片欄位齊全", c); });
});

const show = Number(flag("show", "0"));
for (let i = 0; i < show; i++) {
  const g = pick(["A", "F", "M"]);
  const kind = pick(["last", "last", "rule", "given", "common"]);
  const c = cond(pick(NAMES), kind === "last" ? pick(TABLE_LAST) : kind === "rule" ? pick(RULE_LAST) : "", g, Array.from({ length: pick([0, 1, 2]) }, () => pick(M.filter((m) => g !== "M" || m !== "Flowers"))).filter((m, k, l) => l.indexOf(m) === k), kind === "common");
  const { prep, list } = run(c, 1);
  console.log("\n" + (i + 1) + ". " + [c.first, c.last || "(no last name" + (c.common ? ", common)" : ")"), { A: "Any", F: "Female", M: "Male" }[g], c.means.join(" + ") || "no meaning"].join("｜"));
  list[0].picks.forEach((o, k) => {
    const d = core.card(o.s + o.g);
    const w = core.why(prep, o);
    console.log((k ? "   " : " ★ ") + (d.surname ? d.surname + "|" : "") + d.given + " / " + d.simplified + "　" + d.pinyin.join(" ; ") + "　[" + d.sounds.join(" ; ") + "]　" + d.chars.map((x) => x.c + " " + x.en).join("; ") +
      "　Why: " + (w.commonSurname ? "(" + w.commonSurname + ") " : "") + w.echoes.map((x) => x.c + x.text).concat(w.meanings.map((x) => "You chose " + x.mean + ": " + x.c + " means " + x.en)).join(". ") + "　" + d.gender);
  });
}

console.log("\n共 " + count + " 項，" + (bad.length ? bad.length + " 項不符" : "全部通過"));
bad.slice(0, 20).forEach((x) => console.log("  " + x.slice(0, 700)));
process.exit(bad.length ? 1 : 0);
