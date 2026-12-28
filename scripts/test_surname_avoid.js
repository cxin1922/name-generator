/*
  姓名諧音的測試：寶寶取名與小說取名避開姓和名的諧音。
  用法（從專案根目錄執行，需要 Node.js，一分鐘內跑完）：
    node scripts/test_surname_avoid.js      全部通過才會印「全部通過」
  做法：規則用 js/shared.js 的 createSurnameConflict 加 data/surname-avoid.json 檢查，另外寫一份簡單的判斷互相核對；
  流程是抽出兩個工具的 runGeneration 與相關函式直接執行，畫面的部分用空函式代替。
  亂數固定種子，每次結果相同。任何一項不符就印「不符：」並以結束碼 1 結束。
*/
const fs = require("fs");
const path = require("path");

const ROOT = path.dirname(__dirname);
const read = (...f) => fs.readFileSync(path.join(ROOT, ...f), "utf8").replace(/\r\n/g, "\n");
const data = (name) => JSON.parse(read("data", name));
const page = { addEventListener() {} };
const NG = new Function("window", "document", "localStorage", "sessionStorage", read("js", "shared.js") + "\nreturn NG;")(page, page, {}, {});
const SRC = { baby: read("js", "baby-name.js"), novel: read("js", "novel-name.js") };
const BASE = data("chars-base.json");
const AVOID = data("surname-avoid.json");
const EXTRA = data("baby-extra.json");
const POOLS = { fantasy: data("novel-fantasy.json"), japanese: data("novel-japanese.json"), scifi: data("novel-scifi.json") };

let seed = 20261228;
Math.random = () => { // mulberry32
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

let checks = 0;
let failures = 0;
const printed = new Map();
function ok(cond, what, detail) {
  checks += 1;
  if (cond) return;
  failures += 1;
  printed.set(what, (printed.get(what) || 0) + 1);
  if (printed.get(what) <= 3) console.log("不符：" + what + (detail === undefined ? "" : "　→ " + JSON.stringify(detail)));
}
const same = (got, want, what) => ok(JSON.stringify(got) === JSON.stringify(want), what, { 實際: got, 預期: want });

// 從原始碼抽出一段或一個最外層函式
const block = (src, a, b) => src.slice(src.indexOf("// ===== " + a + ":START"), src.indexOf("// ===== " + b + ":END"));
function fn(src, name) {
  const at = src.indexOf("\n  function " + name + "(");
  if (at < 0) throw new Error("找不到函式 " + name);
  return src.slice(at, src.indexOf("\n  }\n", at) + 5);
}
const line = (src, name) => src.match(new RegExp("\\n  const " + name + " = [\\s\\S]*?;\\n"))[0];

const createBabyCore = new Function(block(SRC.baby, "BABY-CORE", "BABY-CORE") + "\nreturn createBabyCore;")();
const createNovelCore = new Function(block(SRC.novel, "NOVEL-CORE", "NOVEL-CORE") + "\nreturn createNovelCore;")();
const createPoolCore = new Function(block(SRC.novel, "NOVEL-CORE", "POOL-CORE") + "\nreturn createPoolCore;")();
const COMPOUND = new Function(line(SRC.novel, "COMPOUND_SURNAMES") + "return COMPOUND_SURNAMES;")();
const pinyin = new Map(BASE.chars.map((c) => [c.char, c.pinyin]));
const conflicts = NG.createSurnameConflict(AVOID, (ch) => pinyin.get(ch) || "");
const hits = (surname, given) => conflicts(surname, Array.from(given));

// ---------- 另外寫一份判斷，和程式互相核對 ----------
const readings = (ch) => [pinyin.get(ch), AVOID.charReadings[ch]].filter(Boolean);
const peopleSet = new Set(AVOID.people.split(" "));
const tripleSet = new Set(Object.entries(AVOID.triples).flatMap(([k, v]) => v.split(",").map((x) => k + " " + x)));
function bad(surname, given) {
  const chars = Array.from(given);
  if (chars.some((ch) => Array.from(surname).includes(ch))) return true;
  if (!surname || !AVOID.surnames[surname]) return false;
  if (peopleSet.has(surname + given)) return true;
  const own = AVOID.surnames[surname].split(" ");
  if (chars.length === 1) return readings(given).some((r) => (AVOID.singles[surname] || "").split(" ").includes(r));
  for (const s of own) for (const a of readings(chars[0])) {
    if (s === a) return true;
    if (Array.from(surname).length === 1) for (const b of readings(chars[1])) if (tripleSet.has([s, a, b].join(" "))) return true;
  }
  return false;
}

// ---------- 資料檔 ----------
const count = (o, sep) => Object.values(o).reduce((sum, v) => sum + v.split(sep).length, 0);
same([count(AVOID.singles, " "), count(AVOID.triples, ","), peopleSet.size, Object.keys(AVOID.surnames).length], [490, 237, 121, 132], "清單筆數");
Array.from(data("common-names.json").surnames.single).slice(0, 100).concat("溫", COMPOUND).forEach((s) => ok(AVOID.surnames[s], "姓氏少了讀音", s));
NG.COMMON_SURNAMES.concat(COMPOUND).forEach((s) => ok(NG.surnameRomanization(s).pinyin.split(" ").pop() === AVOID.surnames[s], "姓氏讀音和卡片上的拼音不同", s));
same(Object.entries(EXTRA.avoidNames.otherReadings).filter(([ch, r]) => AVOID.charReadings[ch] !== r), [], "另一個讀音和 baby-extra.json 不同");
Object.keys(AVOID.charReadings).forEach((ch) => ok(pinyin.has(ch) !== !EXTRA.avoidNames.otherReadings[ch], "補讀音的字分類不對", ch));

// ---------- 規則：真的資料 ----------
[["江", "詩"], ["姜", "詩"], ["林", "昱"], ["蔡", "欣"], ["施", "明"], ["何", "毅霆"], ["楊", "揚熙"], ["軒轅", "軒穎"], ["王", "昭君"], ["歐陽", "修"], ["歐陽", "詢"], ["歐陽", "揚熙"],
  ["林", "林"], ["林", "書林"], ["陳", "陳安"], ["司馬", "安司"], ["西門", "西"], ["西門", "安門"], ["甲乙丙", "丙"], ["紀", "紀安"]]
  .forEach(([s, g]) => { ok(hits(s, g), "應該避開", s + g); ok(bad(s, g), "核對用的判斷沒擋到", s + g); });
[["江", "思"], ["姜", "思"], ["林", "宇"], ["夏", "宇"], ["楊", "玉"], ["謝", "宏"], ["高", "陽"], ["簡", "毅"], ["盧", "慧"], ["劉", "英"], ["劉", "吉"], ["范", "菊"], ["宋", "依"], ["金", "珍"], ["羅", "翰"],
  ["郭", "子怡"], ["楊", "飛揚"], ["陳", "柏辰"], ["楊", "揚"], ["陳", "晨"], ["歐陽", "揚"], ["歐陽", "飛揚"], ["", "詩"], ["", "揚熙"], ["西門", "安"]]
  .forEach(([s, g]) => { ok(!hits(s, g), "不該避開", s + g); ok(!bad(s, g), "核對用的判斷多擋", s + g); });
// 不在清單裡的姓只比同字：拿一定會被別的姓擋下的讀音來試
["鳳", "樑", "游江", "西門", "Smith"].forEach((s) => ["詩", "昱", "揚熙", "毅霆", "昭君"].forEach((g) => ok(!hits(s, g), "清單以外的姓只比同字", s + g)));
Object.entries(AVOID.surnames).filter(([s]) => s.length === 1).forEach(([s]) => {
  const ch = BASE.chars.find((c) => c.char !== s && readings(c.char).some((r) => AVOID.surnames[s].split(" ").includes(r)));
  if (ch) { ok(hits(s, ch.char + "安"), "第一字和姓同音", s + ch.char); if (!bad(s, "安" + ch.char)) ok(!hits(s, "安" + ch.char), "最後一字和姓同音不算", s + ch.char); }
});

// 全部的姓 × 全部單字，加上隨機的兩字名，兩份判斷要相同
{
  const chars = BASE.chars.map((c) => c.char).concat(Object.keys(AVOID.charReadings));
  const surnames = Object.keys(AVOID.surnames).concat(["西門", "鳳"]);
  let diff = [];
  let hit = 0;
  const compare = (s, g) => { const a = hits(s, g); hit += a ? 1 : 0; if (a !== bad(s, g)) diff.push(s + g); };
  surnames.forEach((s) => chars.forEach((ch) => compare(s, ch)));
  for (let i = 0; i < 300000; i++) compare(surnames[Math.floor(Math.random() * surnames.length)], chars[Math.floor(Math.random() * chars.length)] + chars[Math.floor(Math.random() * chars.length)]);
  same(diff.slice(0, 5), [], "兩份判斷不同");
  ok(hit > 1000, "核對時要有夠多被擋的", hit);
  // 清單裡每一條三字讀音、每個姓名都真的擋得到
  const byReading = (r) => chars.filter((ch) => readings(ch).includes(r));
  let tested = 0;
  tripleSet.forEach((t) => {
    const [s, a, b] = t.split(" ");
    const surname = surnames.find((x) => x.length === 1 && (AVOID.surnames[x] || "").split(" ").includes(s));
    const [x, y] = [byReading(a)[0], byReading(b)[0]];
    if (surname && x && y) { tested += 1; ok(hits(surname, x + y), "兩字名的讀音沒擋到", t); }
  });
  ok(tested > 200, "兩字名讀音測到的數量", tested);
  peopleSet.forEach((name) => { const n = COMPOUND.some((s) => name.startsWith(s)) ? 2 : 1; ok(hits(name.slice(0, n), name.slice(n)), "姓名沒擋到", name); });
}

// ---------- 規則：自編資料，確認每條規則各自生效 ----------
{
  const py = { 子: "A", 丑: "B", 寅: "C", 卯: "D", 辰: "E" };
  const mini = NG.createSurnameConflict({ surnames: { 甲: "A Z", 乙: "Q", 丙丁: "B" }, singles: { 甲: "B", 丙丁: "C" }, triples: { Z: "C D,C E", B: "C D", Q: "D W" }, people: "乙子丑 丙丁辰", charReadings: { 辰: "W", 巳: "A" } }, (ch) => py[ch] || "");
  const list = (s, ...names) => names.map((n) => mini(s, Array.from(n)));
  same(list("甲", "子丑", "巳丑", "丑子", "子", "巳"), [true, true, false, false, false], "第一字同音（含只有補讀音的字）；最後一字、單字名不算");
  same(list("甲", "丑", "寅", "寅卯", "寅辰", "卯寅"), [true, false, true, true, false], "單字名看姓、兩字名看姓的讀音，姓的第二種讀音也比");
  same(list("乙", "丑", "子丑", "巳丑", "卯辰", "卯卯"), [false, true, false, true, false], "姓名要完全同字；字的另一個讀音也比");
  same(list("丙丁", "寅", "辰", "丑寅", "寅卯", "丁子", "午丙", "午"), [true, true, true, false, true, true, false], "複姓比最後一個字，不套用兩字名讀音");
  same(list("戊", "子丑", "丑", "戊子", "午", "午戊"), [false, false, true, false, true], "清單以外的姓只比同字");
  same(list("", "子丑", "丑"), [false, false], "沒有姓氏");
  same(list("甲", "未", "未申"), [false, false], "查不到讀音的字只比同字");

  // 抽姓：都不衝突的裡面平均抽；沒有時抽衝突最少的
  const table = { 甲: ["一"], 乙: [], 丙: [], 丁: ["一", "二"] };
  const c = (s, chars) => table[s].includes(chars[0]);
  const tally = (pool, names) => { const t = {}; for (let i = 0; i < 6000; i++) { const s = NG.pickSurnameFor(pool, names, c); t[s] = (t[s] || 0) + 1; } return t; };
  const t1 = tally(["甲", "乙", "丙", "丁"], [["一"], ["二"]]);
  ok(!t1.甲 && !t1.丁 && Math.abs(t1.乙 / 6000 - 0.5) < 0.03, "只抽不衝突的姓，而且平均", t1);
  same(tally(["甲", "丁"], [["一"], ["二"]]), { 甲: 6000 }, "都衝突時抽最少的");
  const t2 = tally(["甲", "乙", "丙", "丁"], []);
  ok(Object.keys(t2).length === 4 && Object.values(t2).every((n) => Math.abs(n / 6000 - 0.25) < 0.03), "沒有名字要比時平均抽", t2);
}

// ---------- 流程：直接執行兩個工具的 runGeneration ----------
// 回傳 { state, locks, run }，run 產生一批並回傳 [{ surname, chars }]。
const toasts = [];
const quietNG = Object.assign({}, NG, { toast: (t) => toasts.push(t) });
const shell = "let lastCandidates = [], lastLockMeta = [], currentView = 'result'; const viewHistory = { forward() {} }; const renderCandidates = () => {}, showView = () => {}, saveSession = () => {};" +
  "const seenNames = new Set(), charUses = new Map(), seenFullNames = new Set(); const locks = { surname: null, given: null };";
function babyApp(overrides, base) {
  const core = createBabyCore(base || BASE, EXTRA, NG);
  const state = Object.assign({ surnameMode: "random", surnameCustom: "", nameLength: 2, useGenerationChar: false, generationChar: "", gender: "unisex", birthMonth: "", zodiacId: "" }, overrides);
  const order = state.meaningOrder || [];
  delete state.meaningOrder;
  return new Function("state", "core", "NG", "surnameConflicts", "meaningSorter",
    shell + "const buildCandidateObject = (chars, surname) => ({ surname, chars });" +
    ["fixedSurname", "pickSurname", "lockUnitsFor", "runGeneration", "isSingleNameLocked", "isSurnameOnlyVarying"].map((n) => fn(SRC.baby, n)).join("") +
    "return { state, locks, seenNames, core, run: (fromForm) => { runGeneration({ fromForm: !!fromForm }); return lastCandidates; } };"
  )(state, core, quietNG, NG.createSurnameConflict(AVOID, (ch) => core.charInfo(ch).pinyin), { getOrder: () => order });
}
const novelCore = createNovelCore(BASE, NG);
function novelApp(overrides, useCore, pools) {
  const core = useCore || novelCore;
  const lib = Object.assign({}, POOLS, pools);
  const state = Object.assign({ gender: "unisex", surnameMode: "random", surnameCustom: "", style: "modern", nameKinds: [], orientation: "", qualities: [], personalities: [], specialRequest: "" }, overrides);
  const poolCores = Object.fromEntries(Object.entries(lib).map(([style, d]) => [style, createPoolCore(d.names, style)]));
  return new Function("state", "core", "NG", "surnameConflicts", "poolCores", "namePoolByStyle",
    shell + "const finalizeCandidate = (c, i, surname) => ({ surname: candidateTakesSurname(c) ? surname : '', chars: c.chars || Array.from(poolNameOf(c.entry)), entry: c.entry });" +
    ["HANZI_STYLES", "SURNAME_POOL_STYLES", "CHINESE_SURNAME_STYLES", "COMPOUND_SURNAMES", "COMPOUND_SURNAME_RATE"].map((n) => line(SRC.novel, n)).join("") +
    ["candidateTakesSurname", "poolNameOf", "randomNovelSurname", "extractExcludeChars", "fixedChineseSurname", "conflictsNow", "pickSurname", "lockUnitsFor", "isPoolNameLocked", "isSurnameOnlyVarying", "runGeneration", "pickHanziNames", "pickPoolNames"].map((n) => fn(SRC.novel, n)).join("") +
    "return { state, locks, seenNames, core, run: (fromForm) => { runGeneration({ fromForm: !!fromForm }); return lastCandidates; } };"
  )(state, core, quietNG, NG.createSurnameConflict(AVOID, (ch) => core.charInfo(ch).pinyin), poolCores, lib);
}
const given = (c) => c.chars.join("");
const full = (c) => c.surname + given(c);
const clean = (batch, what) => batch.forEach((c) => ok(!bad(c.surname, given(c)), what, full(c)));

// 寶寶取名：各種姓氏模式 × 條件
const HARD = ["林", "江", "吳", "施", "楊", "余", "紀", "溫", "黄", "歐陽", "西門"]; // 被擋得比較多的姓、兩讀的姓、異體字、複姓、清單以外的姓
{
  const conds = [{ meaningOrder: ["智慧"] }, { nameLength: 1 }, { nameLength: 1, gender: "male", meaningOrder: ["勇敢", "健康"] }, { gender: "female", meaningOrder: ["美麗", "善良", "快樂", "平安"] }, { useGenerationChar: true, generationChar: "宇" }, { useGenerationChar: true, generationChar: "揚", gender: "male" }];
  conds.forEach((c) => {
    const app = babyApp(c);
    for (let i = 0; i < 40; i++) {
      const batch = app.run();
      ok(batch.length === 5 && new Set(batch.map((x) => x.surname)).size === 1 && NG.COMMON_SURNAMES.includes(batch[0].surname), "隨機姓：一批 5 個、同一個姓", [c, batch.map(full)]);
      clean(batch, "寶寶隨機姓");
      if (c.generationChar) ok(batch.every((x) => x.chars.includes(c.generationChar)), "固定字輩要在", batch.map(full));
    }
    HARD.forEach((s) => {
      const custom = babyApp(Object.assign({ surnameMode: "custom", surnameCustom: s }, c));
      const locked = babyApp(c);
      locked.locks.surname = s;
      for (let i = 0; i < 6; i++) [custom, locked].forEach((a) => {
        const batch = a.run();
        ok(batch.length === 5 && batch.every((x) => x.surname === s), "固定姓：一批 5 個", [c, s, batch.map(full)]);
        clean(batch, "寶寶固定姓");
        if (c.generationChar) ok(batch.every((x) => x.chars.includes(c.generationChar)), "固定字輩要在", batch.map(full));
      });
    });
    // 不需要姓氏、隨機姓：名字和直接呼叫 pickNames 完全相同
    ["none", "random"].forEach((surnameMode) => {
      const start = seed;
      const batch = babyApp(Object.assign({ surnameMode }, c)).run();
      seed = start;
      const plain = babyApp(c);
      const want = plain.core.pickNames(Object.assign({ meaningOrder: [] }, plain.state, c), { surname: null, given: null }, { seen: new Set(), charUses: new Map() });
      same(batch.map(given), want.chosen.map(given), "名字的抽法不受姓氏影響");
      if (surnameMode === "none") ok(batch.every((x) => x.surname === ""), "不需要姓氏", batch.map(full));
    });
  });

  // 沒選寓意（組合最多）
  const wide = babyApp({ surnameMode: "custom", surnameCustom: "林" });
  for (let i = 0; i < 12; i++) clean(wide.run(), "寶寶固定姓，沒選寓意");

  // 鎖字：隨機姓、固定姓、姓和字都鎖
  [["詩", null], ["揚", null], ["揚", 1], ["宇", 0]].forEach(([char, pos]) => [["random", "", null], ["random", "", "江"], ["custom", "楊", null], ["custom", "林", null]].forEach(([surnameMode, surnameCustom, lock]) => {
    const app = babyApp({ surnameMode, surnameCustom });
    app.run(true);
    app.locks.given = { char, pos };
    app.locks.surname = lock;
    for (let i = 0; i < 15; i++) {
      const batch = app.run();
      ok(batch.length === 5 && batch.every((x) => (pos === null ? x.chars.includes(char) : x.chars[pos] === char)), "鎖定的字要在", batch.map(full));
      clean(batch, "寶寶鎖字");
    }
  }));

  // 單字名鎖字：一次 5 個不同姓，都不衝突；清單裡每個讀音找一個字來試
  const singleChars = BASE.chars.filter((c) => c.tags.length && NG.COMMON_SURNAMES.some((s) => bad(s, c.char))).map((c) => c.char);
  ok(Math.max(...singleChars.map((ch) => NG.COMMON_SURNAMES.filter((s) => bad(s, ch)).length)) <= 25, "每個單字都至少有 5 個不衝突的姓");
  const app = babyApp({ nameLength: 1 });
  singleChars.forEach((ch) => {
    app.locks.given = { char: ch, pos: null };
    for (let i = 0; i < 2; i++) {
      const batch = app.run();
      ok(batch.length === 5 && new Set(batch.map((x) => x.surname)).size === 5 && batch.every((x) => given(x) === ch), "單字名鎖字要 5 個不同姓", batch.map(full));
      clean(batch, "單字名鎖字配 5 個姓");
    }
  });
  // 同一個字一直按，姓氏看完一輪之後也不能出現衝突的
  app.locks.given = { char: "詩", pos: null };
  for (let i = 0; i < 20; i++) clean(app.run(), "單字名鎖字，姓氏看完一輪");
  // 姓也鎖住：每批 1 個
  app.locks.surname = "陳";
  same(app.run().map(full), ["陳詩"], "姓和單字都鎖住");
}

// 寶寶取名：排除後一個都不剩才照常給，而且不會每批都重來
{
  const single = babyApp({ nameLength: 1, surnameMode: "custom", surnameCustom: "江" });
  single.locks.given = { char: "詩", pos: null };
  for (let i = 0; i < 3; i++) same(single.run().map(full), ["江詩"], "鎖住的字和姓衝突時照常給");
  [["楊", { char: "揚", pos: 0 }, {}], ["林", null, { useGenerationChar: true, generationChar: "林" }], ["林", { char: "林", pos: null }, {}]].forEach(([s, lock, o]) => {
    const app = babyApp(Object.assign({ surnameMode: "custom", surnameCustom: s }, o));
    app.locks.given = lock;
    const all = Array.from({ length: 10 }, () => app.run()).flat().map(full);
    ok(all.length === 50 && new Set(all).size === 50, "全部衝突時照常給 5 個，已看過的仍不重複", [s, new Set(all).size]);
  });
}

// 看完一輪：小字庫，一直抽都不能出現衝突的，也不能少掉不衝突的
{
  const pick = (list) => ({ chars: BASE.chars.filter((c) => list.includes(c.char)).map((c) => Object.assign({}, c, { gender: "neutral", tags: ["智慧"] })) });
  const small = Array.from("詩昱安宇欣明揚晨");
  [["江", 1], ["林", 1], ["楊", 2], ["陳", 2], ["", 2]].forEach(([s, nameLength]) => {
    const app = babyApp({ surnameMode: s ? "custom" : "none", surnameCustom: s, nameLength }, pick(small));
    const all = nameLength === 1 ? small : small.flatMap((a) => small.filter((b) => b !== a).map((b) => a + b));
    const listed = (nm) => nameLength === 2 && (EXTRA.avoidNames.words.join(" ").split(" ").includes(nm) || readings(nm[0]).some((a) => readings(nm[1]).some((b) => EXTRA.avoidNames.sounds.includes(a + " " + b))));
    const good = all.filter((g) => !bad(s, g) && !listed(g));
    toasts.length = 0;
    const got = new Set();
    for (let i = 0; i < 40; i++) {
      const batch = app.run();
      ok(batch.length === Math.min(5, good.length), "看完一輪仍要給滿", [s, batch.map(full)]);
      clean(batch, "看完一輪後出現衝突的名字");
      batch.forEach((c) => got.add(given(c)));
    }
    same(Array.from(got).sort(), good.sort(), "不衝突的名字都要抽得到，衝突的都不出現");
    ok(toasts.length > 0, "看完一輪要提示", s);
  });
  // 不衝突的只剩 2 個：給 2 個，不拿衝突的補
  const few = babyApp({ surnameMode: "custom", surnameCustom: "江", nameLength: 1 }, pick(Array.from("詩安宇")));
  for (let i = 0; i < 4; i++) { const batch = few.run(); ok(batch.length === Array.from("詩安宇").filter((g) => !bad("江", g)).length, "不夠 5 個時不拿衝突的補", batch.map(full)); clean(batch, "不夠 5 個時"); }

  // 不衝突的名字湊不滿一批時，才拿 baby-extra.json 不採用的組合來補（原有規則），衝突的仍不補
  const [x, y] = EXTRA.avoidNames.sounds.map((p) => p.split(" ").map((r) => (BASE.chars.find((c) => c.pinyin === r && c.char !== "安") || {}).char)).find(([p, q]) => p && q && p !== q &&
    ![["安", p], [p, "安"], ["安", q], [q, "安"], [q, p]].some(([m, n]) => readings(m).some((i) => readings(n).some((j) => EXTRA.avoidNames.sounds.includes(i + " " + j)))));
  const extraCase = babyApp({ surnameMode: "custom", surnameCustom: "西安" }, pick(["安", x, y]));
  for (let i = 0; i < 3; i++) same(extraCase.run().map(given).sort(), [x + y, y + x].sort(), "湊不滿時補上不採用的組合，不補衝突的");

  // 小說：兩字名用完才輪到單字名，單字名也要避開
  const base = pick(Array.from("詩昱安"));
  const core = createNovelCore(base, NG);
  [["江", ["詩"]], ["林", ["昱", "詩"]]].forEach(([s, never]) => {
    const app = novelApp({ surnameMode: "custom", surnameCustom: s }, core);
    const got = new Set();
    for (let i = 0; i < 20; i++) { const batch = app.run(); ok(batch.length > 0, "小說小字庫不能空白", s); clean(batch, "小說單字名"); batch.forEach((c) => got.add(given(c))); }
    never.forEach((g) => ok(bad(s, g) && !got.has(g), "小說單字名沒避開", s + g));
    ok(got.has("安"), "小說不衝突的單字名仍要出現", Array.from(got));
  });
  // 只剩一個字、又和姓衝突：照常給
  const only = novelApp({ surnameMode: "custom", surnameCustom: "江" }, createNovelCore(pick(["詩"]), NG));
  for (let i = 0; i < 3; i++) same(only.run().map(full), ["江詩"], "小說全部衝突時照常給");
}

// 小說取名：四個漢字類分類與科幻人名
{
  const conds = [{ style: "gufeng", gender: "male", qualities: ["innocent_young"] }, { style: "modern", gender: "female", qualities: ["fierce_bold"] }, { style: "campus", qualities: ["scholarly"], personalities: ["wen_ya"] },
    { style: "mystery", qualities: ["rational_precise"], orientation: "baihe" }, { style: "scifi" }, { style: "scifi", nameKinds: ["person"], gender: "male" }];
  conds.forEach((c) => {
    [["random", 30], ["compound", 15]].forEach(([surnameMode, times]) => {
      const app = novelApp(Object.assign({ surnameMode }, c));
      for (let i = 0; i < times; i++) {
        const batch = app.run();
        const named = batch.filter((x) => !x.entry || x.entry.kind === "person");
        ok(batch.length === 5 && new Set(named.map((x) => x.surname)).size <= 1, "小說：一批 5 個、同一個姓", batch.map(full));
        ok(named.every((x) => (surnameMode === "compound" ? COMPOUND : COMPOUND.concat(NG.COMMON_SURNAMES)).includes(x.surname)), "小說的姓要來自原本的清單", batch.map(full));
        clean(named, "小說隨機姓");
      }
    });
    HARD.concat("軒轅").forEach((s) => {
      const custom = novelApp(Object.assign({}, c, { surnameMode: "custom", surnameCustom: s }));
      const locked = novelApp(c);
      locked.locks.surname = s;
      for (let i = 0; i < 4; i++) [custom, locked].forEach((a) => {
        const batch = a.run();
        ok(batch.length === 5, "小說固定姓：一批 5 個", [c, s]);
        clean(batch.filter((x) => !x.entry || x.entry.kind === "person"), "小說固定姓");
      });
    });
  });
  // 固定字、不想用的字
  const app = novelApp({ surnameMode: "custom", surnameCustom: "楊", specialRequest: "不要用雨和安" });
  app.locks.given = { char: "揚", pos: null };
  for (let i = 0; i < 25; i++) {
    const batch = app.run();
    ok(batch.length === 5 && batch.every((x) => x.chars.includes("揚") && !x.chars.some((ch) => "雨安".includes(ch))), "小說鎖字與不想用的字", batch.map(full));
    clean(batch, "小說鎖字");
  }

  // 隨機時複姓約 25%
  const wide = novelApp({ style: "scifi", nameKinds: ["person"] });
  let compound = 0;
  for (let i = 0; i < 4000; i++) if (wide.run()[0].surname.length === 2) compound += 1;
  ok(Math.abs(compound / 4000 - 0.25) < 0.025, "隨機時複姓的比例", compound / 4000);

  // 科幻人名連抽到看完很多輪：不衝突的都出現過，衝突的從不出現；代號與外星名不受影響
  ["林", "古", "歐陽"].forEach((s) => {
    const people = novelApp({ style: "scifi", nameKinds: ["person"], surnameMode: "custom", surnameCustom: s });
    const got = new Set();
    for (let i = 0; i < 160; i++) people.run().forEach((x) => got.add(given(x)));
    const all = POOLS.scifi.names.filter((e) => e.kind === "person").map((e) => e.given);
    same(Array.from(got).sort(), Array.from(new Set(all.filter((g) => !bad(s, g)))).sort(), "科幻人名：只少掉衝突的");
  });
  ok(bad("施", "澪") && !pinyin.has("澪"), "科幻人名補的讀音要用得到");
  const only = (list) => ({ scifi: Object.assign({}, POOLS.scifi, { names: POOLS.scifi.names.filter((e) => list.includes(e.given)) }) });
  same(novelApp({ style: "scifi", surnameMode: "custom", surnameCustom: "施" }, null, only(["澪"])).run().map(full), ["施澪"], "科幻人名全部衝突時照常給");

  // 代號、外星名、西方奇幻、日系、不需要姓氏：同樣的亂數下，名字和沒有這條規則時一樣
  [{ style: "scifi", nameKinds: ["code", "alien"] }, { style: "fantasy" }, { style: "japanese" }, { style: "modern", surnameMode: "none", qualities: ["scholarly"] }, { style: "scifi", surnameMode: "none" }].forEach((c) => {
    const run = (conflict) => {
      seed = 5;
      const a = novelApp(Object.assign({ surnameMode: "custom", surnameCustom: "林" }, c));
      if (conflict) a.state.surnameCustom = "鳳";
      return Array.from({ length: 20 }, () => a.run().map(given));
    };
    same(run(false), run(true), "不適用的名字不受姓氏影響");
  });
  // 日系與西方奇幻隨機抽姓、鎖整個名字：仍從自己的姓氏庫
  ["fantasy", "japanese"].forEach((style) => {
    const a = novelApp({ style });
    const own = POOLS[style].surnames.map((s) => s.surname);
    ok(a.run().every((x) => own.includes(x.surname)), "自己的姓氏庫", style);
    a.locks.given = { pool: POOLS[style].names[0].name };
    const batch = a.run();
    ok(batch.length === 5 && new Set(batch.map((x) => x.surname)).size === 5, "鎖整個名字配 5 個姓", style);
  });
}

console.log((failures ? "共 " + failures + " 項不符" : "全部通過") + "，檢查 " + checks + " 項");
process.exitCode = failures ? 1 : 0;
