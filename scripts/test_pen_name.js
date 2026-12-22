/*
  筆名產生器的資料與取名邏輯測試（2026-12-22）。
  用法（從專案根目錄執行，需要 Node.js）：
    node scripts/test_pen_name.js [大量測試批數，預設 2000] [亂數種子，預設 1] [--show 印出各風格實際結果]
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

const args = process.argv.slice(2).filter((x) => x !== "--show");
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

// ---------- 3. 從本名變化：217 個常見名字 ----------
{
  const count = { any: 0, keep: 0, sound: 0, mean: 0 };
  let enough = { sound: 0, mean: 0 };
  EX.common.forEach((given, i) => {
    const sur = NAMES.single[i % NAMES.single.length];
    const all = gen.changeCandidates(sur, given).list;
    ["sound", "mean"].forEach((w) => { if (all.filter((e) => e.way === w).length >= 5) enough[w] += 1; });
    ["any", "keep", "sound", "mean"].forEach((way) => {
      const r = gen.generateChange(sur, given, way, new Set(), rnd);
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
  console.log("== 從本名變化（217 個名字，每批 5 個的名字數）" + JSON.stringify(count) +
    "；換同音字本身至少 5 個 " + enough.sound + "、換近義字本身至少 5 個 " + enough.mean);
  // 沒有姓、單字名、三字名、複姓、生僻字、疊字名
  [["", "知夏"], ["沈", "夏"], ["", "夏"], ["歐陽", "知夏"], ["沈", "知夏雨"], ["沈", "圓圓"], ["司馬", "夏"], ["沈", "龘"], ["夏", "雨"]].forEach(([s, g]) => {
    ["any", "keep", "sound", "mean"].forEach((way) => {
      const r = gen.generateChange(s, g, way, new Set(), rnd);
      r.entries.forEach((e) => {
        ok((chars(s + g).length === 1 || !e.name.includes(s + g)) && !badReason(e), "特殊本名 " + s + g + " " + way, e.name);
        ok(chars(e.name).length >= 2 && chars(e.name).length <= 5, "特殊本名長度", e.name);
      });
      if (r.entries.length < 5) console.log("  " + (s || "（無姓）") + "・" + g + " " + way + "：" + r.entries.length + " 個");
    });
  });
}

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

// ---------- 沒看過的還有，就不重複、不提示看完一輪 ----------
{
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
  // 從本名變化「不限」：沈知夏連續 30 批 150 個不重複；結果較少的本名以實際總數為準
  [["沈", "知夏", 30], ["沈", "夏", 200], ["", "知夏", 200], ["", "夏", 200], ["歐陽", "雨", 200]].forEach(([s, g, times]) => {
    const total = gen.changeCandidates(s, g).list.length;
    const seen = new Set();
    const got = new Set();
    let n = 0;
    let end = 0;
    for (let i = 0; i < times && !end; i++) {
      const r = gen.generateChange(s, g, "any", seen, rnd);
      if (r.exhausted) { end = i + 1; break; }
      r.entries.forEach((e) => { got.add(e.name); n += 1; });
    }
    ok(got.size === n && (end === 0 ? n === times * 5 : n >= total - 4), "本名變化不限重複或太早提示 " + s + g, [n, got.size, total, end]);
    console.log("== 本名變化不限 " + s + g + "：可能結果 " + total + " 個，連抽 " + n + " 個不重複" + (end ? "，第 " + end + " 批才看完一輪" : "，沒有提示"));
  });
}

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
  const shown = Array.from(guide.matchAll(/class="candidate-name">([^<]+)</g)).map((m) => m[1]);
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

if (SHOW) {
  const show = (r) => r.entries.map((e) => e.name + "（" + (e.src === "live" ? "組" : e.src === "word" ? "詞" : "詩") + "）").join("、");
  console.log("== 實際結果（組＝現場組、詞＝做好的詞）");
  const seen = new Set();
  [[]].concat(STYLES.map((_, i) => [i])).forEach((styles) => [1, 2].forEach((k) => console.log((styles.length ? STYLES[styles[0]] : "不限") + " " + k + "：" + show(gen.generate(COND({ styles }), seen, rnd)))));
  [1, 2].forEach((k) => console.log("從本名變化 沈知夏 " + k + "：" + gen.generateChange("沈", "知夏", "any", seen, rnd).entries.map((e) => e.name + "（" + e.origin + "）").join("、")));
  console.log(styleNames(gen.describe("淺夏")).join());
}

if (failures > 0) {
  console.log("共 " + failures + " 項不符");
  process.exit(1);
}
console.log("全部通過");
