/*
  寵物名字產生器的模糊測試（2026-12-10）。
  用法（從專案根目錄執行，需要 Node.js）：
    node scripts/test_pet_name.js [情境數，預設 3000] [亂數種子，預設 1]
  做法：抽出 js/pet-name.js 的 PET-CORE 與 PET-GEN 兩段（都不碰網頁），讀 data/pet-names.json，
  隨機組合所有條件（物種單選與複選、性別、毛色、風格、型式、固定字與位置、卡片鎖定 0 到 2 個含位置、
  釘住、數量含超出範圍的值），每個情境連續產生多輪、穿插單個重抽，檢查下列不變量：
  不丟例外、每次產生在時間上限內、名字不重複、數量等於 min(要求數量, 符合條件的名字數)、
  全部符合所選條件（物種名字池、毛色與性別（沒被放寬時）、型式、固定字位置、鎖定字與位置）、
  沒有排除清單與禁用字串的名字、難易度是 0 到 2、釘住的名字都在、換一個不重複也不是釘住的、
  連續再產生時「看完一輪」一定會出現，而且已看過紀錄不超過名字池大小。
  檢查用的條件判斷是這支腳本自己另外寫的，不直接用 PET-GEN 的 matchForm 等函式。
  任何一項不符就印出情境並以結束碼 1 結束。
*/
const fs = require("fs");
const path = require("path");

const ROOT = path.dirname(__dirname);
const src = fs.readFileSync(path.join(ROOT, "js", "pet-name.js"), "utf8");
const region = (name) => {
  const a = src.indexOf("// ===== " + name + ":START");
  const b = src.indexOf("// ===== " + name + ":END");
  if (a < 0 || b < 0) throw new Error("找不到 " + name + " 標記");
  return src.slice(a, b);
};
const api = new Function(region("PET-CORE") + region("PET-GEN") +
  "\nreturn { createPetCore, createPetGen, petNormalizeSpecies, petNormalizeCount, petLockPosOf, PET_SPECIES, PET_STYLES, PET_COLORS, PET_EASE_LABELS, PET_FORMS, PET_POSITIONS, PET_PREFIX_ONLY, PET_MAX_LOCKS, PET_BANNED };")();
const data = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "pet-names.json"), "utf8"));
const core = api.createPetCore(data);
const gen = api.createPetGen(core, () => "");

const SCENARIOS = parseInt(process.argv[2] || "3000", 10);
let seed = parseInt(process.argv[3] || "1", 10) >>> 0;
function rnd() { // mulberry32
  seed = (seed + 0x6D2B79F5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const chance = (p) => rnd() < p;
const TIME_LIMIT_MS = 1500;

const SPECIES_KEYS = api.PET_SPECIES.map((s) => s.key);
const PREFIX = new Set(core.chars.filter((c) => c.roles.indexOf(1) >= 0).map((c) => c.c));
const SUFFIX = new Set(core.chars.filter((c) => c.roles.indexOf(2) >= 0).map((c) => c.c));
const TABLE_CHARS = core.chars.map((c) => c.c);
// 固定字候選：單字表的字、小與阿、單字表沒有的字（含簡體字與罕用字）、禁用字。
const ODD_CHARS = ["嗨", "瑋", "龘", "们", "国", "麻", "死", "奶", "鬼", "一"];
const COUNT_VALUES = [0, 1, 2, 3, 5, 20, 29, 30, 31, 100, -3, 2.5, 7.49, "abc", "", "1e1", null, " 12 "];

// 名字庫字集（單字表加現成名字的中文字），分享規則用；跟 PET-GEN 的 shareable 分開算。
const LIB_CHARS = new Set(data.chars.map((c) => c.c));
data.names.forEach((n) => { if (Array.from(n.n).every((ch) => ch >= "一" && ch <= "鿿")) Array.from(n.n).forEach((ch) => LIB_CHARS.add(ch)); });
const WHOLE_NAMES = new Set(data.names.map((n) => n.n));
const isCjk = (s) => Array.from(s).every((c) => c >= "一" && c <= "鿿");
function posOk(name, ch, pos) {
  const c = Array.from(name);
  if (pos === "front") return c[0] === ch;
  if (pos === "back") return c[c.length - 1] === ch;
  if (pos === "mid") return c.length === 3 && c[1] === ch;
  return c.indexOf(ch) >= 0;
}
function formOk(e, form) {
  const c = Array.from(e.name);
  const two = c.length === 2 && isCjk(e.name);
  if (form === "any") return true;
  if (form === "double") return two && c[0] === c[1];
  if (form === "prefix") return e.src === "prefix" || (two && PREFIX.has(c[0]) && c[0] !== c[1]);
  if (form === "suffix") return two && c[1] === "寶";
  if (form === "pair") return e.src === "pair" || (e.src === "suffix" && c[c.length - 1] !== "寶");
  return e.src === form;
}
function genderOk(e, g) {
  if (g === "male") return e.g === 0 || e.g === 2;
  if (g === "female") return e.g === 1 || e.g === 2;
  return true;
}

let failures = 0;
let generations = 0;
let rerolls = 0;
let maxMs = 0;
let totalMs = 0;
let exhaustChecks = 0;
let emptyResults = 0;
function fail(msg, ctx) {
  failures++;
  if (failures <= 20) console.log("失敗：" + msg + "\n  情境：" + JSON.stringify(ctx));
}

function randomCond() {
  const batch = chance(0.4);
  let species;
  if (batch) species = api.petNormalizeSpecies(SPECIES_KEYS.filter(() => chance(0.45)).concat(chance(0.1) ? ["__proto__", "x"] : []), true);
  else species = api.petNormalizeSpecies([pick(SPECIES_KEYS)], false);
  const colors = [];
  if (!batch) api.PET_COLORS.forEach((_, i) => { if (chance(0.15)) colors.push(i); });
  const styles = [];
  api.PET_STYLES.forEach((_, i) => { if (chance(0.15)) styles.push(i); });
  let fixedChar = "";
  const r = rnd();
  if (r < 0.25) fixedChar = pick(TABLE_CHARS);
  else if (r < 0.32) fixedChar = pick(["小", "阿"]);
  else if (r < 0.4) fixedChar = pick(ODD_CHARS);
  let fixedPos = pick(api.PET_POSITIONS);
  if (api.PET_PREFIX_ONLY.indexOf(fixedChar) >= 0) fixedPos = "front";
  return {
    species,
    gender: batch ? "any" : pick(["any", "any", "male", "female"]),
    colorMask: colors.reduce((m, i) => m | (1 << i), 0),
    styleMask: styles.reduce((m, i) => m | (1 << i), 0),
    form: chance(0.5) ? "any" : pick(api.PET_FORMS),
    fixedChar,
    fixedPos,
    batch,
  };
}

// 照網頁的規則加鎖：最多 2 個、一個字一個鎖、同一個位置不放兩個字、不跟固定字搶位置。
function randomLocks(cond, entries) {
  const locks = [];
  if (cond.batch) return locks;
  const want = Math.floor(rnd() * 3);
  for (let k = 0; k < want * 3 && locks.length < want; k++) {
    let ch;
    let pos = null;
    if (entries.length > 0 && chance(0.85)) {
      const e = pick(entries);
      if (!isCjk(e.name)) continue;
      const c = Array.from(e.name);
      const i = Math.floor(rnd() * c.length);
      ch = c[i];
      if (chance(0.5)) pos = api.petLockPosOf(c.length, i);
    } else {
      ch = pick(TABLE_CHARS.concat(ODD_CHARS));
      if (chance(0.5)) pos = pick(["front", "mid", "back"]);
    }
    if (locks.some((l) => l.char === ch)) continue;
    if (pos && locks.some((l) => l.pos === pos)) continue;
    if (pos && cond.fixedChar && cond.fixedChar !== ch && cond.fixedPos === pos) continue;
    locks.push({ char: ch, pos });
  }
  return locks;
}

function checkEntries(ctx, cond, locks, res, size, pinsBefore) {
  const names = res.entries.map((e) => e.name);
  if (new Set(names).size !== names.length) fail("名字重複", ctx);
  if (res.entries.length > size) fail("數量超過要求", ctx);
  if (res.entries.length !== Math.min(size, res.total)) fail("數量 " + res.entries.length + " 不等於 min(" + size + ", " + res.total + ")", ctx);
  const pool = gen.poolFor(cond.species);
  const specials = [cond.fixedChar].concat(locks.map((l) => l.char)).filter(Boolean);
  const extras = new Set(specials.length ? gen.extrasFor(cond.species, specials).map((e) => e.name) : []);
  res.entries.forEach((e) => {
    const where = Object.assign({ name: e.name, src: e.src }, ctx);
    if (!pool.byName.has(e.name) && !extras.has(e.name)) fail("名字不在所選物種的名字池", where);
    if (core.blocked.has(e.name)) fail("出現排除清單的名字", where);
    if (api.PET_BANNED.some((b) => e.name.indexOf(b) >= 0)) fail("出現禁用字串", where);
    if (!(e.ease === 0 || e.ease === 1 || e.ease === 2) || !api.PET_EASE_LABELS[e.ease]) fail("難易度不對：" + e.ease, where);
    if (!formOk(e, cond.form)) fail("名字型式不符", where);
    const expectShare = isCjk(e.name) ? Array.from(e.name).every((ch) => LIB_CHARS.has(ch)) : WHOLE_NAMES.has(e.name);
    if (gen.shareable(e.name) !== expectShare) fail("可否分享判斷不對", where);
    if (cond.fixedChar && !posOk(e.name, cond.fixedChar, cond.fixedPos)) fail("固定字位置不符", where);
    if (!cond.batch) locks.forEach((l) => { if (!posOk(e.name, l.char, l.pos)) fail("鎖定字或位置不符", where); });
    if (cond.colorMask && res.relaxed.indexOf("毛色") < 0 && !(e.o & cond.colorMask)) fail("毛色不符", where);
    if (cond.gender !== "any" && res.relaxed.indexOf("性別") < 0 && !genderOk(e, cond.gender)) fail("性別不符", where);
  });
  if (res.relaxed.some((r) => r !== "毛色" && r !== "性別")) fail("放寬了毛色、性別以外的條件：" + res.relaxed.join("、"), ctx);
  pinsBefore.forEach((n) => {
    if (res.dropped.indexOf(n) < 0 && names.indexOf(n) < 0) fail("釘住的名字不見了：" + n, ctx);
  });
}

function timed(fn) {
  const t0 = process.hrtime.bigint();
  const r = fn();
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  totalMs += ms;
  if (ms > maxMs) maxMs = ms;
  return { r, ms };
}

for (let s = 0; s < SCENARIOS; s++) {
  const cond = randomCond();
  const rawCount = pick(COUNT_VALUES);
  const size = cond.batch ? api.petNormalizeCount(rawCount, 20, 2, 30).value : 5;
  if (!(size >= 2 && size <= 30 && Number.isInteger(size))) fail("數量整理後不在 2 到 30：" + size, { rawCount });
  const seen = new Set();
  const pins = new Set();
  let prev = [];
  let locks = [];
  const rounds = 1 + Math.floor(rnd() * 5);
  const ctx = { scenario: s, cond, size };
  try {
    for (let round = 0; round < rounds; round++) {
      if (round > 0 && !cond.batch && chance(0.6)) locks = randomLocks(cond, prev);
      if (cond.batch && prev.length > 0) {
        if (chance(0.15)) prev.forEach((e) => pins.add(e.name)); // 全部釘住
        else prev.forEach((e) => { if (chance(0.2)) pins.add(e.name); });
      }
      const pinsBefore = Array.from(pins).filter((n) => prev.some((e) => e.name === n));
      const c = Object.assign({}, ctx, { round, locks });
      const { r: res, ms } = timed(() => gen.generate({ cond, locks, size, prev, pins, seen, rnd }));
      generations++;
      if (ms > TIME_LIMIT_MS) fail("產生超過時間上限 " + ms.toFixed(0) + "ms", c);
      checkEntries(c, cond, locks, res, size, pinsBefore);
      if (res.entries.length === 0) { emptyResults++; break; }
      prev = res.entries;
      // 換一個：1 到 3 次
      const times = Math.floor(rnd() * 3);
      for (let t = 0; t < times; t++) {
        const idx = Math.floor(rnd() * prev.length);
        const pinned = new Set(pins);
        const { r: rr } = timed(() => gen.reroll({ cond, locks, entries: prev, seen, rnd }));
        rerolls++;
        if (rr.entry) {
          if (prev.some((e) => e.name === rr.entry.name)) fail("換一個換成這批已有的名字", c);
          if (pinned.has(rr.entry.name)) fail("換一個換成釘住的名字", c);
          checkEntries(c, cond, locks, { entries: [rr.entry], total: 1, relaxed: ["毛色", "性別"], dropped: [] }, 1, []);
          pins.delete(prev[idx].name);
          prev = prev.slice();
          prev[idx] = rr.entry;
        } else if (res.total > prev.length) {
          fail("名字池還有別的名字，換一個卻換不到", c);
        }
      }
      // 同一組條件下換鎖定字不會清已看過紀錄（網頁也是），所以上限是整個名字池加上另外湊的名字。
      const extraN = gen.extrasFor(cond.species, [cond.fixedChar].concat(locks.map((l) => l.char)).filter(Boolean)).length;
      if (seen.size > gen.poolFor(cond.species).list.length + extraN + 200) fail("已看過紀錄比名字池還大", c);
    }
  } catch (err) {
    fail("丟出例外：" + (err && err.stack), ctx);
  }

  // 連續再產生到看完一輪：沒有釘住與換一個，最多 ceil(總數/數量)+2 輪內一定要出現「看完一輪」。
  if (s % 5 === 0) {
    const seen2 = new Set();
    const first = gen.generate({ cond, locks: [], size, prev: [], pins: new Set(), seen: seen2, rnd });
    if (first.total > 0 && first.total <= 3000) {
      exhaustChecks++;
      const limit = Math.ceil(first.total / size) + 2;
      let got = first.exhausted;
      for (let i = 0; i < limit && !got; i++) {
        const r = gen.generate({ cond, locks: [], size, prev: [], pins: new Set(), seen: seen2, rnd });
        generations++;
        if (r.exhausted) {
          got = true;
          if (r.entries.length !== Math.min(size, first.total)) fail("看完一輪後重新開始的數量不對", ctx);
        }
        if (seen2.size > first.total) fail("已看過紀錄比名字池還大", ctx);
      }
      if (!got) fail("連續產生 " + limit + " 輪都沒有出現看完一輪（共 " + first.total + " 個名字）", ctx);
    }
  }
}

// 固定字與型式互斥的幾個指定情境（數量會印出來，給人看）。
const fixedCases = [
  { form: "suffix", fixedChar: "寶", fixedPos: "front", label: "X寶＋固定寶放前面" },
  { form: "suffix", fixedChar: "小", fixedPos: "front", label: "X寶＋固定小" },
  { form: "pair", fixedChar: "仔", fixedPos: "back", label: "兩字＋固定仔放後面（前 8 個）" },
  { form: "double", fixedChar: "阿", fixedPos: "front", label: "疊字＋固定阿放前面" },
  { form: "prefix", fixedChar: "寶", fixedPos: "back", label: "小X阿X＋固定寶放後面" },
];
fixedCases.forEach((fc) => {
  const cond = { species: ["cat"], gender: "any", colorMask: 0, styleMask: 0, form: fc.form, fixedChar: fc.fixedChar, fixedPos: fc.fixedPos, batch: true };
  const r = gen.candidatesFor(cond, [], 30);
  console.log(fc.label + "：" + r.list.slice(0, 8).map((e) => e.name).join("、") + "（" + r.list.length + " 個）");
});
// X寶 只算寶結尾：每個物種（不加其他條件）至少要有 20 個。
SPECIES_KEYS.forEach((k) => {
  const cond = { species: [k], gender: "any", colorMask: 0, styleMask: 0, form: "suffix", fixedChar: "", fixedPos: "front", batch: true };
  const n = gen.candidatesFor(cond, [], 30).list.length;
  console.log("X寶 " + k + "：" + n + " 個");
  if (n < 20) fail("X寶 " + k + " 不到 20 個", { n });
});
// 指定情境：X寶＋固定寶放前面只該有寶寶，固定小只該有小寶。
[["寶", "寶寶"], ["小", "小寶"]].forEach(([ch, want]) => {
  SPECIES_KEYS.forEach((k) => {
    const cond = { species: [k], gender: "any", colorMask: 0, styleMask: 0, form: "suffix", fixedChar: ch, fixedPos: "front", batch: false };
    const names = gen.candidatesFor(cond, [], 5).list.map((e) => e.name);
    if (names.join() !== want) fail("X寶＋固定「" + ch + "」應該只有" + want + "，實際：" + names.join("、"), { k });
  });
});

console.log("情境 " + SCENARIOS + "、產生 " + generations + " 次、換一個 " + rerolls + " 次、看完一輪檢查 " + exhaustChecks +
  " 次、結果為空 " + emptyResults + " 次；單次最久 " + maxMs.toFixed(1) + "ms，平均 " + (totalMs / (generations + rerolls)).toFixed(2) + "ms");
if (failures > 0) {
  console.log("共 " + failures + " 項不符");
  process.exit(1);
}
console.log("全部通過");
