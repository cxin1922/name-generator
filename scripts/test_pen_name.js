/*
  筆名產生器的資料與取名邏輯測試（2026-12-22）。
  用法（從專案根目錄執行，需要 Node.js）：
    node scripts/test_pen_name.js [大量測試批數，預設 2000] [亂數種子，預設 1] [--show 印出各風格實際結果]
      不指定段落時，平行跑完下面全部的回歸段落，全部通過才會印「全部段落通過」。
    node scripts/test_pen_name.js --part=段落 [--shard=第幾份/共幾份]   只跑一段，可以同時跑好幾段
      回歸：think（幫我想一個與共用檢查）、change（本名變化原有規則）、style（本名加風格與字數，5 個本名）、
            common（217 個常見名字加風格與字數）、misc（本名變化的個別規則）
      統計：repeat-gag（搞笑第幾批開始重複；沒有 --shard 時每個名字配 1 個姓，有 --shard 時 217 個名字乘 30 個常見姓）、
            repeat-other（其他五種風格的字數不限、三字、四字，各抽 40 個名字；--shard=1/5 到 5/5 各跑一種風格）
  做法：抽出 js/pen-name.js 的 PEN-CORE（不碰網頁），讀 data/ 的 6 個檔案，逐項驗收 docs/specs/pen-name-design.md 第十節「資料」。
  禁用、來源比例、風格、形式、字數等判斷都在這裡另外寫一次，不直接用產生邏輯的函式。
  任何一項不符就印出來並以結束碼 1 結束。
*/
const fs = require("fs");
const path = require("path");

const ROOT = path.dirname(__dirname);
const src = fs.readFileSync(path.join(ROOT, "js", "pen-name.js"), "utf8");
const a = src.indexOf("// ===== PEN-CORE:START");
const b = src.indexOf("// ===== PEN-CORE:END");
if (a < 0 || b < 0) throw new Error("找不到 PEN-CORE 標記");
const api = new Function(src.slice(a, b) + "\nreturn { createPenCore, createPenGen, PEN_STYLES, PEN_POEM_KINDS };")();
const json = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, "data", f), "utf8"));
const NAMES = json("pen-names.json");
const EX = json("pen-exclude.json");
const POEMS = json("poem-names.json");
const SYN = json("char-synonyms.json");

const flag = (k) => (process.argv.find((x) => x.startsWith("--" + k + "=")) || "").split("=")[1] || "";
const PART = flag("part");
const REGRESSION = ["think", "change", "style", "common", "misc"];
const ALL_PARTS = REGRESSION.concat(["repeat-gag", "repeat-other"]);
if (PART && !ALL_PARTS.includes(PART)) { console.log("沒有這個段落：" + PART); process.exit(1); }
if (!PART) {
  const { spawn } = require("child_process");
  // 本名變化原有規則最久，拆成兩份跑
  const jobs = REGRESSION.flatMap((p) => (p === "change" ? ["change --shard=1/2", "change --shard=2/2"] : [p]));
  Promise.all(jobs.map((p) => new Promise((done) => {
    let out = "";
    const c = spawn(process.execPath, [__filename].concat(("--part=" + p).split(" "), process.argv.slice(2)));
    c.stdout.on("data", (d) => { out += d; });
    c.stderr.on("data", (d) => { out += d; });
    c.on("close", (code) => { console.log("\n######## " + p + "\n" + out.trim()); done(code); });
  }))).then((codes) => {
    const bad = jobs.filter((_, i) => codes[i] !== 0);
    console.log("\n" + (bad.length ? "有段落不符：" + bad.join("、") : "全部段落通過"));
    process.exit(bad.length ? 1 : 0);
  });
  return;
}
const on = (...names) => names.includes(PART);
const SHARD = flag("shard").split("/").map(Number); // [第幾份, 共幾份]
const inShard = (i) => !SHARD[1] || i % SHARD[1] === SHARD[0] - 1;

const args = process.argv.slice(2).filter((x) => !x.startsWith("--"));
const SHOW = process.argv.indexOf("--show") >= 0;
const BATCHES = parseInt(args[0] || "2000", 10);
let seed = parseInt(args[1] || "1", 10) >>> 0;
function rnd() { // mulberry32
  seed = (seed + 0x6D2B79F5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

function fresh() {
  const core = api.createPenCore(NAMES, EX);
  core.addPoems(POEMS);
  core.addNameChars(json("name-chars.json"));
  core.addSynonyms(SYN);
  core.addSounds(json("char-sounds.json"));
  return { core, gen: api.createPenGen(core) };
}
const { core, gen } = fresh();
const STYLES = api.PEN_STYLES;
const KINDS = api.PEN_POEM_KINDS;
const GAG = STYLES.indexOf("搞笑");
const COND = (o) => Object.assign({ styles: [], len: 0, form: "any", poem: -1, want: "", surname: "" }, o);

let failures = 0;
function fail(msg, info) {
  failures += 1;
  if (failures <= 40) console.log("不符：" + msg + (info ? " " + JSON.stringify(info) : ""));
}
function ok(cond, msg, info) { if (!cond) fail(msg, info); }

// ---------- 這支腳本自己寫的判斷 ----------
const chars = (s) => Array.from(s);
const toneless = (z) => z.replace(/[ˊˇˋ˙]/g, "");
const hasDouble = (s) => /(.)\1/u.test(s);
const FAMOUS = new Set(EX.names);
const COMMON = new Set(EX.common);
const EXACT = new Set(EX.exact);
function badReason(e) {
  if (EX.allow.includes(e.name)) return "";
  if (FAMOUS.has(e.name)) return "知名創作者";
  if (COMMON.has(e.name) || COMMON.has(e.given)) return "菜市場名";
  const v = EX.contains.find((w) => e.name.includes(w));
  if (v) return "含「" + v + "」";
  if (EXACT.has(e.name)) return "禁用清單";
  if (EX.sound.includes(e.z.map(toneless).join(" "))) return "禁用讀音";
  if (e.person) {
    const r = EX.surname.find(([s, rule]) => {
      if (s !== e.sur) return false;
      const key = rule.replace("＊", "");
      if (/^[ㄅ-ㄩ]/.test(key)) return toneless(e.z[chars(s).length]) === key;
      return rule.endsWith("＊") ? e.given.startsWith(key) : e.given === key;
    });
    if (r) return "姓名組合 " + r.join("＋");
  }
  return "";
}
function checkEntry(e, cond, where) {
  const n = chars(e.name).length;
  ok(/^[一-鿿]+$/.test(e.name) && n >= 2 && n <= 5, where + " 名字格式", e.name);
  ok(e.z.length === n && e.z.every((z) => /^˙?[ㄅ-ㄩ]+[ˊˇˋ]?$/.test(z)), where + " 注音缺漏", [e.name, e.z]);
  const bad = badReason(e);
  ok(!bad, where + " 出現被擋的名字：" + bad, e.name);
  // 收錄範圍外的字（例如「龘」）沒有字義，名字只有那個字時頁面會寫明還沒有收錄
  ok((e.lines.length > 0 && e.lines.every(Boolean)) || (e.given === cond.want && !core.charMeaning(cond.want)), where + " 沒有意思", e.name);
  ok(!/你|—/.test(e.lines.join("")), where + " 意思含不可用的字", e.lines);
  if (hasDouble(e.name)) ok(cond.form === "double" || (cond.form === "person" && e.person) || (cond.form === "any" && e.src !== "live"), where + " 不該出現的疊字", e.name);
  if (e.src === "live") {
    ok(!core.wordByName.has(e.name), where + " 現場組的名字和做好的詞相同", e.name);
    ok(!(e.styles & (1 << GAG)), where + " 現場組的名字有搞笑風格", e.name);
  }
  if (cond.want) ok(e.name.includes(cond.want), where + " 沒有想放進的字", [cond.want, e.name]);
  if (cond.poem >= 0) {
    ok(e.src === "poem" && e.kind === cond.poem, where + " 不是選的詩詞出處", e.name);
  }
  // 沒標示的卡片一定符合條件，有標示的那一項一定不符合
  const styleOk = cond.poem >= 0 || !cond.styles.length || cond.styles.some((s) => e.styles & (1 << s));
  const formOk = cond.form === "any" || (cond.form === "person" ? e.person : cond.form === "double" ? hasDouble(e.name) : !e.person && !hasDouble(e.name));
  const lenOk = !cond.len || n === cond.len;
  [["風格", styleOk], ["形式", formOk], ["字數", lenOk]].forEach(([k, good]) => {
    ok(good !== e.miss.includes(k), where + " 「" + k + "」標示錯誤", [e.name, e.miss]);
  });
  if (cond.surname && e.person) ok(e.sur === cond.surname, where + " 姓和指定的不同", e.name);
}
function checkBatch(r, cond, where) {
  const names = r.entries.map((e) => e.name);
  ok(new Set(names).size === names.length, where + " 同批重複", names);
  r.entries.forEach((e) => checkEntry(e, cond, where));
  if (!cond.surname) {
    const surs = r.entries.map((e) => e.sur).filter(Boolean);
    ok(new Set(surs).size === surs.length, where + " 同批有相同的姓", names);
  }
}
const label = (c) => [
  c.styles.length ? c.styles.map((s) => STYLES[s]).join("＋") : "", c.len ? "零一二三四"[c.len] + "字" : "",
  { any: "", person: "像人名", word: "像詞語", double: "疊字" }[c.form], c.poem >= 0 ? KINDS[c.poem] : "",
  c.want ? "放「" + c.want + "」" : "", c.surname ? "姓" + c.surname : "",
].filter(Boolean).join("、") || "全部不限";

// 完全符合條件的不重複名字數（最多數到 limit）：連抽多批，數沒有任何放寬標示的名字。
function exactCount(cond, limit) {
  const g = api.createPenGen(core);
  const seen = new Set();
  const found = new Set();
  for (let i = 0; i < 40 && found.size < limit; i++) {
    g.generate(cond, seen, rnd).entries.forEach((e) => { if (e.miss.length === 0) found.add(e.name); });
  }
  return found.size;
}

if (on("think")) {
// ---------- 1. 單一條件至少 15 個 ----------
const axis = {
  style: STYLES.map((_, i) => ({ styles: [i] })),
  len: [2, 3, 4].map((n) => ({ len: n })),
  form: ["person", "word", "double"].map((f) => ({ form: f })),
  poem: KINDS.map((_, i) => ({ poem: i })),
};
console.log("== 單一條件不重複個數（數到 60 為止）");
const singles = [];
Object.values(axis).flat().forEach((o) => {
  const n = exactCount(COND(o), 60);
  singles.push(label(COND(o)) + " " + n);
  ok(n >= 15, "單一條件不到 15 個：" + label(COND(o)), n);
});
console.log(singles.join("、"));

// ---------- 2. 兩個條件組合不足 5 個 ----------
console.log("== 兩個條件組合，完全符合的不到 5 個");
const keys = Object.keys(axis);
let pairs = 0;
keys.forEach((k1, i) => keys.slice(i + 1).forEach((k2) => axis[k1].forEach((x) => axis[k2].forEach((y) => {
  const cond = COND(Object.assign({}, x, y));
  if (cond.poem >= 0 && cond.styles.length) {
    // 選詩詞時風格只影響排序：確認有這個風格的排在前面、而且一批有 5 個
    const r = gen.generate(cond, new Set(), rnd);
    checkBatch(r, cond, label(cond));
    ok(r.entries.length === 5, label(cond) + " 不到 5 個");
    const have = core.poems.filter((p) => p.kind === cond.poem && !p.double && p.styles & (1 << cond.styles[0])).length;
    const got = r.entries.filter((e) => e.styles & (1 << cond.styles[0])).length;
    ok(got >= Math.min(have, 3), label(cond) + " 沒有優先列出選的風格", [have, got]);
    return;
  }
  pairs += 1;
  const n = exactCount(cond, 5);
  const r = gen.generate(cond, new Set(), rnd);
  checkBatch(r, cond, label(cond));
  ok(r.entries.length === 5, label(cond) + " 放寬後仍不到 5 個", r.entries.length);
  if (n < 5) console.log("  " + label(cond) + "：" + n + " 個；補成：" + r.entries.map((e) => e.name + (e.miss.length ? "（不同：" + e.miss.join("、") + "）" : "")).join("、"));
}))));
console.log("  共檢查 " + pairs + " 組");

}

// ---------- 3. 從本名變化：217 個常見名字 ----------
if (on("change")) {
  const count = { any: 0, keep: 0, sound: 0, mean: 0 };
  let enough = { sound: 0, mean: 0 };
  EX.common.forEach((given, i) => {
    if (!inShard(i)) return;
    const sur = NAMES.single[i % NAMES.single.length];
    const cached = gen.changeCandidates(sur, given);
    const all = cached.list;
    ["sound", "mean"].forEach((w) => { if (all.filter((e) => e.way === w).length >= 5) enough[w] += 1; });
    ["any", "keep", "sound", "mean"].forEach((way) => {
      const r = gen.generateChange(sur, given, way, new Set(), rnd, { all: cached });
      const where = "本名變化 " + way + " " + sur + given;
      if (r.entries.length === 5) count[way] += 1; else fail(where + " 不到 5 個", r.entries.length);
      ok(new Set(r.entries.map((e) => e.name)).size === r.entries.length, where + " 重複");
      r.entries.forEach((e) => {
        ok(!badReason(e), where + " 出現被擋的名字 " + badReason(e), e.name);
        ok(!e.name.includes(sur + given), where + " 出現完整本名", e.name);
        ok(e.z.length === chars(e.name).length && e.z.every(Boolean), where + " 注音缺漏", e);
        ok(!e.sur || e.sur === sur, where + " 換了姓", e.name);
        ok(e.lines.length > 0, where + " 沒有意思", e.name);
        if (e.way !== "keep") {
          const rest = chars(e.given);
          ok(rest.length === chars(given).length && (e.name === e.given || e.name === sur + e.given), where + " 換字後長度或姓不對", e.name);
          rest.forEach((c, k) => {
            const from = chars(given)[k];
            if (c === from) return;
            if (e.way === "mean") ok((SYN.chars.find((x) => x[0] === from) || ["", ""])[1].includes(c), where + " 不是近義字", [from, c]);
            else {
              const list = [core.reading(from)].concat(core.sounds.get(from) || []).map(toneless);
              ok(list.includes(toneless(core.reading(c))), where + " 不是同音字", [from, c]);
            }
          });
        }
      });
      if (way === "any") ["sound", "keep"].concat(all.some((e) => e.way === "mean") ? ["mean"] : []).forEach((w) => {
        if (all.some((e) => e.way === w)) ok(r.entries.some((e) => e.way === w), where + " 不限時缺少方式 " + w);
      });
    });
  });
  console.log("== 從本名變化（常見名字，每批 5 個的名字數）" + JSON.stringify(count) +
    "；換同音字本身至少 5 個 " + enough.sound + "、換近義字本身至少 5 個 " + enough.mean);
  // 沒有姓、單字名、三字名、複姓、生僻字、疊字名
  [["", "知夏"], ["沈", "夏"], ["", "夏"], ["歐陽", "知夏"], ["沈", "知夏雨"], ["沈", "圓圓"], ["司馬", "夏"], ["沈", "龘"], ["夏", "雨"]].forEach(([s, g]) => {
    ["any", "keep", "sound", "mean"].forEach((way) => {
      const r = gen.generateChange(s, g, way, new Set(), rnd);
      r.entries.forEach((e) => {
        ok((s ? !e.name.includes(s + g) : e.name !== g) && !badReason(e), "特殊本名 " + s + g + " " + way, e.name);
        ok(chars(e.name).length >= 2 && chars(e.name).length <= 5, "特殊本名長度", e.name);
      });
      if (r.entries.length < 5) console.log("  " + (s || "（無姓）") + "・" + g + " " + way + "：" + r.entries.length + " 個");
    });
  });
}

if (on("think")) {
// ---------- 4、9. 檢查規則 ----------
[["高潮", "ㄍㄠ ㄔㄠˊ"], ["雪隱", "ㄒㄩㄝˇ ㄧㄣˇ"], ["青海", "ㄑㄧㄥ ㄏㄞˇ"], ["銀魂", "ㄧㄣˊ ㄏㄨㄣˊ"], ["石燼", "ㄕˊ ㄐㄧㄣˋ"],
  ["垃圾", "ㄌㄜˋ ㄙㄜˋ"], ["春高潮", "ㄔㄨㄣ ㄍㄠ ㄔㄠˊ"], ["高晚渡", "ㄍㄠ ㄨㄢˇ ㄉㄨˋ"], ["家豪", "ㄐㄧㄚ ㄏㄠˊ"], ["陳家豪", "ㄔㄣˊ ㄐㄧㄚ ㄏㄠˊ"]].forEach(([n, z]) => {
  const blocked = !core.check(n, z.split(" "));
  ok(blocked, "應該擋卻沒擋：" + n);
});
[["餅乾", "ㄅㄧㄥˇ ㄍㄢ"], ["靈感", "ㄌㄧㄥˊ ㄍㄢˇ"], ["秋夏", "ㄑㄧㄡ ㄒㄧㄚˋ"], ["追垃圾車", "ㄓㄨㄟ ㄌㄜˋ ㄙㄜˋ ㄔㄜ"], ["高萬丈", "ㄍㄠ ㄨㄢˋ ㄓㄤˋ"],
  ["貓熊", "ㄇㄠ ㄒㄩㄥˊ"], ["可頌", "ㄎㄜˇ ㄙㄨㄥˋ"]].forEach(([n, z]) => {
  ok(core.check(n, z.split(" ")), "不該擋卻擋了：" + n);
});
const lost = NAMES.words.filter((w) => w[2] !== 1 && !core.check(w[0], w[1].split(" "))).map((w) => w[0])
  .concat(POEMS.poems.filter((p) => !core.check(p[0], p[1].split(" "))).map((p) => p[0]));
console.log("== 詞語庫與詩詞裡被檢查擋掉的：" + (lost.join("、") || "無"));

// ---------- 5. 詩詞字連續、順序相同 ----------
const VARIANT = { 殷其雷: "殷其靁" }; // 維基文庫作「靁」，意思欄已說明
POEMS.poems.forEach((p) => {
  ok(p[5].replace(/[^一-鿿]/g, "").includes(VARIANT[p[0]] || p[0]), "詩詞名不在原句裡", p[0]);
});

// ---------- 6. 姓的讀音與固定姓名 ----------
for (let i = 0; i < 60; i++) {
  gen.generate(COND({ form: "person", surname: "沈" }), new Set(), rnd).entries.forEach((e) => {
    if (e.person) ok(e.z[0] === "ㄕㄣˇ" && e.sur === "沈", "姓沈讀音或姓不對", e);
  });
}
ok(gen.describe("沈知夏").z.join(" ") === "ㄕㄣˇ ㄓ ㄒㄧㄚˋ", "分享讀回的沈知夏讀音", gen.describe("沈知夏"));
ok(gen.describe("曾鐵山").z[0] === "ㄗㄥ", "曾的讀音");

}

// ---------- 7. 每批來源、風格輪替 ----------
function run(cond, times, fn) {
  const g = api.createPenGen(core);
  const seen = new Set();
  for (let i = 0; i < times; i++) {
    if (i % 30 === 0) seen.clear(); // 一次瀏覽抽 30 批
    const r = g.generate(cond, seen, rnd);
    checkBatch(r, cond, label(cond));
    fn(r, i);
  }
}
const countSrc = (r, s) => r.entries.filter((e) => e.src === s).length;
const styleNames = (e) => STYLES.filter((_, i) => e.styles & (1 << i));
if (on("think")) {
{
  const missing = {};
  const lens = { 2: 0, 3: 0, 4: 0 };
  let repeatChar = 0;
  run(COND({}), 300, (r) => {
    ok(countSrc(r, "live") === 3 && countSrc(r, "word") === 2, "不限時不是 3 比 2", r.entries.map((e) => e.name + e.src));
    const used = r.entries.map((e) => e.slotStyle);
    ok(new Set(used).size === 5, "不限時不是 5 種風格", used);
    r.entries.forEach((e) => ok(e.styles & (1 << e.slotStyle), "風格和名字不符", e.name));
    const m = STYLES.findIndex((_, i) => !used.includes(i));
    missing[STYLES[m]] = (missing[STYLES[m]] || 0) + 1;
    r.entries.forEach((e) => { lens[chars(e.name).length] += 1; });
    const cs = r.entries.flatMap((e) => Array.from(new Set(chars(e.name))));
    if (new Set(cs).size < cs.length) repeatChar += 1;
  });
  console.log("== 全部不限 300 批：缺席風格 " + JSON.stringify(missing) + "；平均每批二字 " + (lens[2] / 300).toFixed(2) + "、三字 " +
    (lens[3] / 300).toFixed(2) + "、四字 " + (lens[4] / 300).toFixed(2) + "；有重複字的批數 " + repeatChar);
  ok(Object.keys(missing).length === 6 && Object.values(missing).every((n) => n === 50), "6 種風格沒有平均輪流缺席", missing);
  ok(Math.abs(lens[2] / 300 - 3) < 0.4 && lens[3] / 300 >= 1 && lens[3] / 300 <= 2 && lens[4] > 0, "字數比例不對", lens);
  ok(repeatChar <= 15, "同批重複字太多", repeatChar);
}
STYLES.forEach((s, i) => run(COND({ styles: [i] }), 12, (r) => {
  if (i === GAG) ok(countSrc(r, "word") === 5, "只選搞笑不是 5 個都做好的詞");
  else ok(countSrc(r, "live") === 3 && countSrc(r, "word") === 2, "只選" + s + "不是 3 比 2", r.entries.map((e) => e.name + e.src));
}));
[[0, GAG], [1, 2, GAG], [0, 1, 4, 5], [0, 1, 2, GAG, 4, 5], [2, 5]].forEach((styles) => {
  const seenStyles = new Set();
  run(COND({ styles }), 20, (r) => {
    ok(countSrc(r, "live") === 3 && countSrc(r, "word") === 2, "複選不是 3 比 2", r.entries.map((e) => e.name + e.src));
    if (styles.length <= 5) styles.forEach((s) => ok(r.entries.some((e) => e.slotStyle === s), "複選時一批沒有出現 " + STYLES[s], r.entries.map((e) => e.name)));
    r.entries.forEach((e) => seenStyles.add(e.slotStyle));
  });
  ok(seenStyles.size === styles.length, "複選沒有輪到每種風格", styles);
});
[3, 4].forEach((len) => run(COND({ len, form: "word" }), 8, (r) => ok(countSrc(r, "word") === 5, len + "字像詞語不是全用做好的詞", r.entries.map((e) => e.name + e.src))));
["person", "word", "double"].forEach((form) => run(COND({ form }), 3, (r) => ok(countSrc(r, "live") === 3 && countSrc(r, "word") === 2, form + " 不是 3 比 2", r.entries.map((e) => e.name + e.src))));

}

// ---------- 沒看過的還有，就不重複、不提示看完一輪 ----------
if (on("think")) {
  const noRepeat = (cond, times) => {
    const g = api.createPenGen(core);
    const seen = new Set();
    const got = new Set();
    let n = 0;
    for (let i = 0; i < times; i++) {
      const r = g.generate(cond, seen, rnd);
      if (r.exhausted) return { got, repeat: got.size < n, batch: i + 1 };
      r.entries.forEach((e) => { got.add(e.name); n += 1; });
    }
    return { got, repeat: got.size < n, batch: 0 };
  };
  [COND({})].concat(STYLES.map((_, i) => COND({ styles: [i] })), [2, 3, 4].map((len) => COND({ len })), ["person", "word", "double"].map((form) => COND({ form })), [COND({ styles: [0, GAG] })])
    .forEach((cond) => {
      const r = noRepeat(cond, 30);
      const small = cond.styles.length === 1 && cond.styles[0] === GAG;
      ok(!r.repeat && (r.batch === 0 || small), label(cond) + " 30 批內重複或提示看完一輪", [r.batch, r.got.size]);
      if (small) console.log("== 只選搞笑：第 " + r.batch + " 批看完一輪，之前 " + r.got.size + " 個不重複");
    });
  // 只有做好的詞或詩詞的條件：總數有限，要全部看過才提示（最後一批不足 5 個，所以可以差 4 個）
  const limited = [3, 4].map((len) => [COND({ len, form: "word" }), NAMES.words.filter((w) => w[2] === 0 && chars(w[0]).length === len).length])
    .concat(KINDS.map((_, poem) => [COND({ poem }), POEMS.poems.filter((p) => p[2] === poem).length]));
  limited.forEach(([cond, total]) => {
    const r = noRepeat(cond, 100);
    ok(!r.repeat && r.batch > 0 && r.got.size >= total - 4, label(cond) + " 沒看完就提示或重複", [r.got.size, total]);
  });
}
if (on("change")) {
  // 從本名變化「不限」：沈知夏連續 30 批 150 個不重複；結果較少的本名以實際總數為準
  [["沈", "知夏", 30], ["沈", "夏", 200], ["", "知夏", 200], ["", "夏", 200], ["歐陽", "雨", 200]].forEach(([s, g, times], k) => {
    if (!inShard(k)) return;
    const all = gen.changeCandidates(s, g);
    const list = all.list;
    const total = list.length;
    // 名字＋兩字詞每批最多 1 個，所以其他寫法都看過時，這種可能還有剩
    const others = list.filter((e) => e.sub !== "nameWord").length;
    const seen = new Set();
    const got = new Set();
    let n = 0;
    let end = 0;
    for (let i = 0; i < times && !end; i++) {
      const r = gen.generateChange(s, g, "any", seen, rnd, { all });
      if (r.exhausted) { end = i + 1; break; }
      r.entries.forEach((e) => { got.add(e.name); n += 1; });
    }
    const restWords = list.filter((e) => e.sub !== "nameWord" && !got.has(e.name)).length;
    ok(got.size === n && (end === 0 ? n === times * 5 : restWords <= 4 && n >= others - 4), "本名變化不限重複或太早提示 " + s + g, [n, got.size, others, end]);
    console.log("== 本名變化不限 " + s + g + "：可能結果 " + total + " 個，連抽 " + n + " 個不重複" + (end ? "，第 " + end + " 批才看完一輪" : "，沒有提示"));
  });
}

// ---------- 從本名變化：風格與字數（2026-12-23 定案） ----------
if (on("style", "common", "misc")) {
  const SHORT = [["沈", "知夏"], ["梁", "承野"], ["沈", "夏"], ["歐陽", "雨"], ["沈", "知夏雨"]];
  const WORD2 = new Map(NAMES.words.filter((w) => w[2] === 0 && chars(w[0]).length === 2).map((w) => [w[0], w]));
  const GIVEN = new Map(NAMES.words.filter((w) => w[2] === 1).map((w) => [w[0], w]));
  const charStyles = (c) => NAMES.chars.filter((x) => x[0] === c).reduce((m, x) => m | x[2], 0);
  // 現場組的兩個字：同一種風格裡，前字可放前面、後字可放後面，才算那種風格
  const liveStyles = (g) => {
    const [x, y] = chars(g);
    if (chars(g).length !== 2 || x === y) return 0;
    return STYLES.reduce((m, _, s) => {
      const has = (c, bad) => NAMES.chars.some((n) => n[0] === c && n[2] & (1 << s) && n[3] !== bad);
      return s !== GAG && has(x, 1) && has(y, 0) ? m | (1 << s) : m;
    }, 0);
  };
  // 只看名字本身，判斷是哪種寫法、新配上的字詞有什麼風格；不是這三種就回傳 null（沒有風格）
  const parse = (e, sur, given) => {
    if (e.way !== "keep") return null;
    const own = chars(given).length === 1 ? given + given : given;
    const c = chars(e.name);
    if (c.length === 4 && chars(own).length === 2) {
      if (e.name.startsWith(own) && WORD2.has(e.name.slice(2))) return { kind: "nameWord", side: "back", word: e.name.slice(2), styles: WORD2.get(e.name.slice(2))[3] };
      if (e.name.endsWith(own) && WORD2.has(e.name.slice(0, 2))) return { kind: "nameWord", side: "front", word: e.name.slice(0, 2), styles: WORD2.get(e.name.slice(0, 2))[3] };
    }
    if (sur && e.name.startsWith(sur) && /換新名字/.test(e.origin)) {
      const g = e.name.slice(sur.length);
      return GIVEN.has(g) ? { kind: "newGiven", styles: GIVEN.get(g)[3] } : { kind: "newGiven", live: true, styles: liveStyles(g) };
    }
    const m = e.origin.match(/^留下「(.)」，配上「(.)」$/);
    return m ? { kind: "pair", styles: charStyles(m[2]) } : null;
  };
  const checkChange = (r, sur, given, styles, len, way, where) => {
    const active = way === "any" || way === "keep" ? styles : [];
    const ns = r.entries.map((e) => e.name);
    ok(ns.length === 5, where + " 不到 5 個", ns);
    ok(new Set(ns).size === ns.length, where + " 同批重複", ns);
    const nw = [];
    let hit = 0;
    r.entries.forEach((e) => {
      const p = parse(e, sur, given);
      if (p) ok(p.styles > 0, where + " 看不出新字詞的來源", [e.name, e.origin]);
      const match = !!p && active.some((s) => p.styles & (1 << s));
      if (match) hit += 1;
      if (p && p.kind === "nameWord") nw.push(p);
      ok(!badReason(e), where + " 出現被擋的名字 " + badReason(e), e.name);
      ok(sur ? !e.name.includes(sur + given) : e.name !== given, where + " 出現完整本名", e.name);
      ok(e.miss.includes("字數") === (!!len && chars(e.name).length !== len), where + " 字數標示錯誤", [e.name, e.miss]);
      ok(e.miss.includes("風格") === (active.length > 0 && !!p && !match), where + " 風格標示錯誤", [e.name, e.miss]);
      ok(e.tagStyles === (active.length && p ? p.styles : 0) && e.styles === 0, where + " 風格標籤錯誤", [e.name, e.tagStyles, e.styles]);
      const d = gen.describe(e.name);
      ok(d && d.z.length === e.z.length, where + " 分享讀不回來", e.name);
      if (p && p.live) {
        ok(!chars(e.name.slice(sur.length)).some((c) => (sur + given).includes(c)), where + " 現場組的名有本名的字", e.name);
        ok(e.lines.length === 2 && e.lines.every((x, i) => x.startsWith(chars(e.name.slice(sur.length))[i] + "：")), where + " 現場組的名沒有列兩字字義", e.lines);
        ok(!core.wordByName.has(e.name) && !core.wordByName.has(e.name.slice(sur.length)), where + " 現場組的名和做好的詞相同", e.name);
      }
      if (p && p.kind === "nameWord") {
        ok(d && d.z.join() === e.z.join() && d.lines.join() === e.lines.join(), where + " 名字＋詞分享後不同", [e.name, d && d.lines]);
        ok(e.hint && !e.sur && !chars(p.word).some((c) => (sur + given).includes(c)), where + " 名字＋詞不合規則", e.name);
        ok(e.lines.join().startsWith(p.word + "：") && e.origin.includes("接上「" + p.word + "」"), where + " 名字＋詞的說明", [e.origin, e.lines]);
      }
    });
    if (len === 4) {
      ok(new Set(nw.map((p) => p.word)).size === nw.length, where + " 四字的詞重複", ns);
      if (nw.length >= 2) ok(new Set(nw.map((p) => p.side)).size === 2, where + " 四字只有一種位置", ns);
    } else ok(nw.length <= 1, where + " 名字＋詞超過 1 個", ns);
    if (chars(given).length === 3) ok(nw.length === 0, where + " 三字名不該有名字＋詞", ns);
    return hit;
  };

  if (on("style")) {
  const early = [];
  const ratioOff = {};
  SHORT.concat([["", "知夏"]]).forEach(([sur, given], k) => inShard(k) && ["any", "keep", "sound", "mean"].forEach((way) => [0, 2, 3, 4].forEach((len) => {
    const all = gen.changeCandidates(sur, given);
    const list = all.list;
    [[]].concat(STYLES.map((_, i) => [i]), [[0, 1], [0, GAG, 4]]).forEach((styles) => {
      const active = way === "any" || way === "keep" ? styles : [];
      if (styles.length && !active.length && styles[0] > 0) return; // 同音、近義不看風格，測一種就好
      const where = "本名 " + sur + given + " " + way + " " + (styles.map((s) => STYLES[s]).join("＋") || "風格不限") + " " + (len || "字數不限");
      const g = api.createPenGen(core);
      const seen = new Set();
      const got = new Set();
      let end = 0;
      let off = 0;
      for (let i = 0; i < 12; i++) {
        const r = g.generateChange(sur, given, way, seen, rnd, { styles, len, all });
        const hit = checkChange(r, sur, given, styles, len, way, where);
        // 符合風格與字數的材料夠多時，比例一定是 4 比 1
        if (active.length) {
          const pool = list.filter((e) => e.styles && active.some((s) => e.styles & (1 << s)) && (!len || chars(e.name).length === len));
          const usable = len === 4 ? pool.length : pool.filter((e) => e.sub !== "nameWord").length + (pool.some((e) => e.sub === "nameWord") ? 1 : 0);
          const plain = list.filter((e) => !e.styles && (way === "any" || e.way === way) && (!len || chars(e.name).length === len)).length;
          if (usable >= 5) ok(plain >= 15 ? hit === 4 : hit >= 4, where + " 風格不是 4 比 1", [hit, plain, r.entries.map((e) => e.name)]);
          if (hit < 4) {
            off += 1;
            ok(r.notices.some((t) => t.includes("風格") || t.includes("沒有填姓")), where + " 風格不夠卻沒說明", r.notices);
          }
        }
        if (r.exhausted && !end) {
          end = i + 1;
          // 提示時，符合條件的名字（名字＋詞除外）要真的看得差不多了
          const want = list.filter((e) => (way === "any" || e.way === way) && (!len || chars(e.name).length === len) &&
            (!active.length || active.some((s) => e.styles & (1 << s))) && (len === 4 || e.sub !== "nameWord"));
          const left = want.filter((e) => !got.has(e.name) && !r.entries.some((x) => x.name === e.name));
          // 四字時，剩下的詞若同一批已經用在另一種位置，這批就不能再用，所以可以差 2 個
          ok(left.length <= (len === 4 ? 2 : 0), where + " 太早提示看完", [end, want.length, left.length]);
        }
        r.entries.forEach((e) => got.add(e.name));
      }
      if (off) ratioOff[where] = off;
      if (end && end <= 5) early.push(where.slice(3) + " 第 " + end + " 批");
    });
  })));
  console.log("== 本名變化加風格、字數：12 批內風格不足 4 個的條件 " + Object.keys(ratioOff).length + " 組");
  if (SHOW) console.log(Object.keys(ratioOff).join("\n"));
  console.log("== 本名變化加風格、字數：5 批內就看過一輪的條件 " + early.length + " 組");
  if (SHOW) console.log(early.join("\n"));

  }

  // 複選時四個風格名額輪流
  if (on("misc"))
  {
    const cnt = { 0: 0, 1: 0 };
    const seen = new Set();
    for (let i = 0; i < 10; i++) gen.generateChange("沈", "知夏", "any", seen, rnd, { styles: [0, 1] }).entries.forEach((e) => [0, 1].forEach((s) => { if (e.tagStyles & (1 << s)) cnt[s] += 1; }));
    ok(cnt[0] >= 18 && cnt[1] >= 18, "複選風格沒有輪流", cnt);
  }

  // 217 個常見名字：各風格、四字都有 5 個；兩種位置都抽得到
  if (on("common")) {
  const odd = [];
  EX.common.forEach((given, i) => {
    if (!inShard(i)) return;
    const sur = NAMES.single[i % NAMES.single.length];
    const all = gen.changeCandidates(sur, given);
    [[]].concat(STYLES.map((_, s) => [s])).forEach((styles) => ["any", "keep"].forEach((way) => [0, 4].forEach((len) => {
      const r = gen.generateChange(sur, given, way, new Set(), rnd, { styles, len, all });
      const where = "常見名 " + sur + given + " " + way + " " + (styles.length ? STYLES[styles[0]] : "不限") + " " + len;
      const hit = checkChange(r, sur, given, styles, len, way, where);
      if (r.entries.some((e) => e.miss.length) || (styles.length && hit < 4)) odd.push(where.slice(4));
    })));
  });
  console.log("== 217 個常見名字：各風格、四字，有標示不同或風格不足 4 個的 " + odd.length + " 組" + (odd.length ? "：" + odd.slice(0, 40).join("、") : ""));

  }

  if (on("misc")) {
  // 沒填姓：四字可以接兩字詞（知夏微涼），但不會只剩本名；三字做不出來，要說明補上姓
  const none = gen.generateChange("", "知夏", "any", new Set(), rnd, { len: 4 });
  ok(none.entries.length === 5 && none.entries.every((e) => !e.miss.length && e.name.includes("知夏") && e.name !== "知夏") && !none.notices.length, "沒填姓的四字", none.entries.map((e) => e.name));
  const three = gen.generateChange("", "知夏", "any", new Set(), rnd, { len: 3 });
  ok(three.entries.length === 5 && three.entries.every((e) => e.miss.join() === "字數") && three.notices.some((x) => x.includes("沒有填姓，做不出三字")), "沒填姓的三字說明", three.notices);
  // 沒填姓又只選搞笑：說明補上姓；有填姓、或選別的風格時不出現
  const gagText = "沒有填姓，搞笑的名字比較少，補上姓會有更多。";
  const notes = (s, styles, len) => gen.generateChange(s, "知夏", "any", new Set(), rnd, { styles, len }).notices;
  ok(notes("", [GAG], 0).join() === gagText, "沒填姓只選搞笑的說明", notes("", [GAG], 0));
  ok(notes("", [GAG], 4).length === 0 && notes("沈", [GAG], 0).length === 0 && !notes("", [0], 0).includes(gagText), "不該出現搞笑補姓的說明");
  // 留姓換新名字：現場組與做好的名約 3 比 2；風格不限時每種寫法的機會不變（7 種寫法抽 5 種，每種約 71%）
  {
    const all = gen.changeCandidates("沈", "知夏");
    const subOf = new Map(all.list.map((e) => [e.name, e]));
    let live = 0; let made = 0;
    const cnt = {};
    for (let i = 0; i < 700; i++) {
      gen.generateChange("沈", "知夏", "keep", new Set(), rnd, { all }).entries.forEach((e) => {
        const x = subOf.get(e.name);
        cnt[x.sub] = (cnt[x.sub] || 0) + 1;
        if (x.sub === "newGiven") { if (x.live) live += 1; else made += 1; }
      });
    }
    ok(live / (live + made) > 0.52 && live / (live + made) < 0.68, "現場組與做好的名不是約 3 比 2", [live, made]);
    ok(Object.keys(cnt).length === 7 && Object.values(cnt).every((n) => n > 420 && n < 580), "各寫法的機會不平均", cnt);
    console.log("== 留姓換新名字：現場組 " + live + "、做好的名 " + made + "；風格不限時 700 批各寫法次數 " + JSON.stringify(cnt));
    const c4 = gen.changeCandidates("歐陽", "雨").list.filter((e) => e.live);
    ok(c4.length > 100 && c4.every((e) => chars(e.name).length === 4), "複姓現場組不是四字", c4.length);
    ok(!all.list.some((e) => e.live && e.styles & (1 << GAG)), "搞笑不該現場組");
  }
  // 疊字的名「等等」配姓後抽得到，單獨兩個字不會出現
  ok(gen.changeCandidates("沈", "知夏").list.some((e) => e.name === "沈等等"), "本名變化沒有沈等等");
  ok(gen.wordBases(GAG, 2, "double", COND({ form: "double" })).every((x) => x.g !== "等等") && gen.wordBases(GAG, 3, "double", COND({ form: "double" })).some((x) => x.g === "等等" && x.sur === 1), "疊字的等等要配姓");
  // 姓名連起來不好的組合
  [["楊", "微糖"], ["歐陽", "微糖"], ["謝", "特價"], ["羅", "路人"], ["郭", "試吃"], ["尉遲", "試吃"], ["吳", "沒空"], ["高", "晚睡"], ["莊", "無畏"], ["莊", "烈"]].forEach(([s, g]) => {
    ok(!core.check(s + g, core.surnameReading(s).concat(core.wordByName.get(g).z)), "應該擋卻沒擋：" + s + g);
  });
  [["莊", "在忙"], ["莊", "有空"], ["莊", "不急"], ["鄭", "想逃"], ["陳", "下班"], ["林", "微糖"], ["王", "等等"]].forEach(([s, g]) => {
    ok(core.check(s + g, core.surnameReading(s).concat(core.wordByName.get(g).z)), "不該擋卻擋了：" + s + g);
  });
  ok(gen.generateChange("", "夏", "any", new Set(), rnd, { len: 4 }).entries.every((e) => e.name.includes("夏夏") && !e.miss.length), "單名沒填姓的四字");
  // 跨接處的檢查
  const all = gen.changeCandidates("沈", "春高").list.filter((e) => e.sub === "nameWord");
  ok(all.length > 0 && all.every((e) => !/ㄍㄠ ㄔㄠ|ㄍㄠ ㄨㄢ/.test(e.z.map(toneless).join(" "))), "跨接處諧音沒擋");
  const seams = SHORT.concat(EX.common.map((g) => ["沈", g])).flatMap(([s, g]) => gen.changeCandidates(s, g).list.filter((e) => e.sub === "nameWord"));
  seams.forEach((e) => {
    const z = e.z.map(toneless);
    [[1, 3], [0, 3], [1, 4]].forEach(([a1, b1]) => ok(!EX.sound.includes(z.slice(a1, b1).join(" ")) && !EXACT.has(e.name.slice(a1, b1)), "跨接處念起來不雅", e.name));
  });
  const fixed = gen.changeCandidates("沈", "家豪").list.filter((e) => e.sub === "nameWord");
  ok(["front", "back"].every((s) => fixed.some((e) => e.side === s)), "常見名只有一種位置");
  // 例子說明裡寫的「知夏微涼」要抽得到
  const seen = new Set();
  let hitExample = false;
  for (let i = 0; i < 60 && !hitExample; i++) hitExample = gen.generateChange("沈", "知夏", "any", seen, rnd, { styles: [0], len: 4 }).entries.some((e) => e.name === "知夏微涼" && !e.miss.length);
  ok(hitExample, "抽不到知夏微涼");
  if (SHOW) [0, 3, 4].forEach((len) => STYLES.forEach((s, i) => {
    const r = gen.generateChange("沈", "知夏", "any", new Set(), rnd, { styles: [i], len });
    console.log("沈知夏 " + s + " " + (len ? "零一二三四"[len] + "字" : "字數不限") + "：" + r.entries.map((e) => e.name + "（" + (styleNames({ styles: e.tagStyles }).join("、") || "無") + "）").join("、") + " " + r.notices.join(""));
  }));
  if (SHOW) [0, 3, 4].forEach((len) => {
    const s2 = new Set();
    [1, 2].forEach((k) => console.log("沈知夏 只選搞笑 " + (len ? len + " 字" : "字數不限") + " 第 " + k + " 批：" +
      gen.generateChange("沈", "知夏", "any", s2, rnd, { styles: [GAG], len }).entries.map((e) => e.name).join("、")));
  });
  }
}

// ---------- 統計：第幾批開始重複 ----------
// 連抽到出現看過的名字為止（最多 60 批），回傳那是第幾批；抽滿 60 批都沒重複回傳 61。
function repeatAt(all, sur, given, styles, len) {
  const g = api.createPenGen(core);
  const seen = new Set();
  const got = new Set();
  for (let i = 1; i <= 60; i++) {
    const es = g.generateChange(sur, given, "any", seen, rnd, { styles, len, all }).entries;
    if (es.some((e) => got.has(e.name))) return i;
    es.forEach((e) => got.add(e.name));
  }
  return 61;
}
function stat(rows) { // rows：[第幾批, 名字]
  const s = rows.slice().sort((x, y) => x[0] - y[0]);
  const last = s[s.length - 1];
  return { mid: s[Math.floor(s.length / 2)][0], text: "最早第 " + s[0][0] + " 批（" + s[0][1] + "）、中位第 " + s[Math.floor(s.length / 2)][0] + " 批、最晚第 " + last[0] + " 批（" + last[1] + "），共 " + s.length + " 組" };
}
if (on("repeat-gag")) {
  const rows = { 0: [], 3: [], 4: [] };
  EX.common.forEach((given, i) => NAMES.single.forEach((sur, k) => {
    if (SHARD[1] ? !inShard(k) : k !== i % NAMES.single.length) return;
    const all = gen.changeCandidates(sur, given);
    [0, 3, 4].forEach((len) => rows[len].push([repeatAt(all, sur, given, [GAG], len), sur + given]));
  }));
  [0, 3, 4].forEach((len) => {
    const s = stat(rows[len]);
    console.log("搞笑 " + (len ? "零一二三四"[len] + "字" : "字數不限") + "：" + s.text);
    if (!len) ok(s.mid >= 12, "搞笑字數不限的中位不到 12 批", s.mid);
  });
}
if (on("repeat-other")) {
  STYLES.map((name, st) => [name, st]).filter((x) => x[1] !== GAG).forEach(([name, st], k5) => inShard(k5) && [0, 3, 4].forEach((len) => {
    const rows = Array.from({ length: 40 }, (_, k) => {
      const given = EX.common[(k * 5 + st) % EX.common.length];
      const sur = NAMES.single[k % NAMES.single.length];
      return [repeatAt(gen.changeCandidates(sur, given), sur, given, [st], len), sur + given];
    });
    const s = stat(rows);
    console.log(name + " " + (len ? "零一二三四"[len] + "字" : "字數不限") + "：" + s.text);
    if (len === 3) ok(s.mid >= 12, name + "三字的中位不到 12 批", s.mid);
  }));
}

if (on("think")) {
// ---------- 形式不限時抽得到做好的疊字，現場組的不會兩字相同 ----------
{
  const found = new Set();
  run(COND({}), 150, (r) => r.entries.forEach((e) => {
    if (hasDouble(e.name)) { found.add(e.name); ok(e.src === "word", "現場組出現兩字相同", e.name); }
  }));
  [["糰糰", 2], ["熠熠", 5]].forEach(([n, s]) => ok(gen.wordBases(s, 2, "word", COND({})).some((x) => x.g === n) && !gen.wordBases(s, 2, "word", COND({ form: "word" })).some((x) => x.g === n), "形式不限抽不到或像詞語抽到 " + n));
  ok(found.size >= 10, "形式不限時疊字太少", Array.from(found));
  console.log("== 形式不限 150 批出現的疊字 " + found.size + " 個，例如 " + Array.from(found).slice(0, 8).join("、"));
}

// ---------- 8. 想放進的字 ----------
{
  const got = new Set();
  run(COND({ styles: [0], len: 2, want: "晴" }), 20, (r) => {
    const live = r.entries.filter((e) => e.src === "live" && !e.miss.length && !e.person);
    live.forEach((e) => {
      const other = NAMES.chars.find((c) => c[0] === e.name.replace("晴", "") && c[2] === 1);
      ok(other && other[3] !== (e.name[0] === "晴" ? 0 : 1), "另一個字的風格或位置不對", e.name);
    });
    r.entries.forEach((e) => got.add(e.name));
  });
  run(COND({ styles: [0], want: "晴" }), 10, (r) => {
    const pos = new Set(r.entries.filter((e) => e.src === "live" && chars(e.given).length === 2).map((e) => chars(e.given).indexOf("晴")));
    ok(pos.size <= 1, "同一批想放進的字位置不固定", r.entries.map((e) => e.name));
  });
  ok(got.has("晴嵐") && got.has("初晴"), "晴＋文青抽不到晴嵐或初晴", Array.from(got));
  ["瑋", "海", "虎", "貓", "一", "龘"].forEach((want) => {
    const r = gen.generate(COND({ want }), new Set(), rnd);
    checkBatch(r, COND({ want }), "放「" + want + "」");
    ok(r.entries.length === 5, "放「" + want + "」不到 5 個", r.entries.length);
    const hasWord = NAMES.words.some((w) => w[0].includes(want));
    if (!hasWord) ok(countSrc(r, "live") === 5, "沒有合適的詞時應該全部現場組", want);
    if (SHOW) console.log("放「" + want + "」：" + r.entries.map((e) => e.name + "（" + e.src + "）").join("、"));
  });
  KINDS.forEach((k, poem) => ["海", "雲", "花"].forEach((want) => {
    const cond = COND({ poem, want });
    const r = gen.generate(cond, new Set(), rnd);
    const have = POEMS.poems.filter((p) => p[2] === poem && p[0].includes(want)).length;
    checkBatch(r, cond, label(cond));
    ok(r.entries.length === Math.min(5, have), label(cond) + " 個數不對", [have, r.entries.length]);
  }));
}
// 單姓四字、複姓二字：都給三字並標示
[["沈", 4], ["歐陽", 2]].forEach(([surname, len]) => run(COND({ form: "person", surname, len }), 5, (r) => {
  r.entries.forEach((e) => ok(chars(e.name).length === 3 && e.miss.join() === "字數", surname + len + "字應該給三字並標示", [e.name, e.miss]));
}));

// ---------- 帶姓的疊字名：像人名、疊字都抽得到 ----------
["person", "double"].forEach((form) => {
  const bases = [3].flatMap((n) => gen.wordBases(2, n, form, COND({ form }))).map((x) => x.g);
  ok(bases.includes("唐圓圓"), form + " 抽不到唐圓圓");
});

// ---------- 10. 三個例子的卡片抽得到 ----------
function reach(names, make, times) {
  const found = new Set();
  for (let i = 0; i < times && !names.every((n) => found.has(n)); i++) make().entries.forEach((e) => { if (!e.miss.length) found.add(e.name); });
  names.forEach((n) => ok(found.has(n), "例子抽不到：" + n));
}
const EXAMPLES = [["淺夏", "餘溫"], ["溪亭", "星河"], ["夏夏", "枝夏", "曉夏"]];
const page = path.join(ROOT, "pen-name", "index.html");
if (fs.existsSync(page)) {
  const html = fs.readFileSync(page, "utf8");
  const guide = html.slice(html.indexOf("tool-guide"));
  const shown = Array.from(guide.matchAll(/class="candidate-name"[^>]*>([^<]+)</g)).map((m) => m[1]);
  ok(shown.join() === EXAMPLES.flat().join(), "頁面上的例子和測試清單不同", shown);
}
{
  const s1 = new Set(); const s2 = new Set(); const s3 = new Set();
  reach(EXAMPLES[0], () => gen.generate(COND({ styles: [0], len: 2 }), s1, rnd), 400);
  reach(EXAMPLES[1], () => gen.generate(COND({ poem: 3, len: 2 }), s2, rnd), 100);
  reach(EXAMPLES[2], () => gen.generateChange("沈", "知夏", "any", s3, rnd), 1000);
}

// ---------- 分享讀回 ----------
ok(gen.describe("高潮") === null && gen.describe("abc") === null && gen.describe("一二三四五六") === null && gen.describe("屎尿") === null, "分享讀進來的名字沒擋");

// ---------- 大量測試：隨機條件 ----------
{
  const wants = ["", "", "", "", "晴", "海", "月", "瑋", "貓", "夜", "山"];
  const surs = ["", "", "沈", "歐陽", "林", "曾"];
  let made = 0;
  let short = 0;
  let maxMs = 0;
  let total = 0;
  let g = api.createPenGen(core);
  let seen = new Set();
  let cond = COND({});
  for (let i = 0; i < BATCHES; i++) {
    if (i % 4 === 0) { // 同一組條件連抽 4 批
      cond = COND({
        styles: STYLES.map((_, k) => k).filter(() => rnd() < 0.3), len: pick([0, 0, 2, 3, 4]), form: pick(["any", "any", "person", "word", "double"]),
        poem: rnd() < 0.25 ? Math.floor(rnd() * 4) : -1, want: pick(wants), surname: pick(surs),
      });
      if (i % 40 === 0) { g = api.createPenGen(core); seen = new Set(); }
    }
    const c = cond.form === "person" ? cond : Object.assign({}, cond, { surname: "" });
    const t = process.hrtime.bigint();
    const r = g.generate(cond, seen, rnd);
    const ms = Number(process.hrtime.bigint() - t) / 1e6;
    maxMs = Math.max(maxMs, ms);
    total += ms;
    checkBatch(r, c, "大量 " + label(c));
    if (r.entries.length < 5) {
      short += 1;
      ok(c.poem >= 0 && c.want, "不到 5 個，但不是詩詞加指定字", [label(c), r.entries.length]);
    }
    r.entries.forEach((e) => { // 分享只傳名字，讀回來要一樣能顯示
      const d = gen.describe(e.name);
      ok(d && d.z.join(" ") === e.z.join(" "), "分享讀不回來或讀音不同", [e.name, e.z, d && d.z]);
    });
    made += r.entries.length;
  }
  console.log("== 大量測試 " + BATCHES + " 批、" + made + " 個名字，不到 5 個的 " + short + " 批（都是詩詞加指定字）；平均 " +
    (total / BATCHES).toFixed(1) + "ms，最久 " + maxMs.toFixed(0) + "ms");
}

}

if (SHOW && on("think")) {
  const show = (r) => r.entries.map((e) => e.name + "（" + (e.src === "live" ? "組" : e.src === "word" ? "詞" : "詩") + "）").join("、");
  console.log("== 實際結果（組＝現場組、詞＝做好的詞）");
  const seen = new Set();
  [[]].concat(STYLES.map((_, i) => [i])).forEach((styles) => [1, 2].forEach((k) => console.log((styles.length ? STYLES[styles[0]] : "不限") + " " + k + "：" + show(gen.generate(COND({ styles }), seen, rnd)))));
  [1, 2].forEach((k) => console.log("只選搞笑 " + k + "：" + gen.generate(COND({ styles: [GAG] }), seen, rnd).entries.map((e) => e.name).join("、")));
  [1, 2].forEach((k) => console.log("從本名變化 沈知夏 " + k + "：" + gen.generateChange("沈", "知夏", "any", seen, rnd).entries.map((e) => e.name + "（" + e.origin + "）").join("、")));
  console.log(styleNames(gen.describe("淺夏")).join());
}

if (failures > 0) {
  console.log("共 " + failures + " 項不符");
  process.exit(1);
}
console.log("這一段通過：" + PART);
