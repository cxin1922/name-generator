/*
  寶寶取名的抽字測試（2026-12-25，2026-12-26 加避開規則）。
  用法（從專案根目錄執行，需要 Node.js，約 40 秒跑完；和其他測試同時跑會更久）：
    node scripts/test_baby_name.js          全部通過才會印「全部通過」
    node scripts/test_baby_name.js --show   另外印出每個「性別 × 寓意」連抽 10 次的用字統計
  做法：抽出 js/baby-name.js 的 BABY-CORE（不碰網頁）與 js/shared.js 直接執行。
  權重、減半、放寬順序這些用自編的小字庫檢查，才算得出確切的預期值；其餘用真的字庫。
  亂數固定種子，每次結果相同。任何一項不符就印「不符：」並以結束碼 1 結束。
*/
const fs = require("fs");
const path = require("path");
const { Worker, isMainThread, parentPort } = require("worker_threads");

const ROOT = path.dirname(__dirname);
const read = (...f) => fs.readFileSync(path.join(ROOT, ...f), "utf8").replace(/\r\n/g, "\n");
const src = read("js", "baby-name.js");
const from = src.indexOf("// ===== BABY-CORE:START");
const to = src.indexOf("// ===== BABY-CORE:END");
if (from < 0 || to < 0) throw new Error("找不到 BABY-CORE 標記");
const createBabyCore = new Function(src.slice(from, to) + "\nreturn createBabyCore;")();
const page = { addEventListener() {} };
const NG = new Function("window", "document", "localStorage", "sessionStorage", read("js", "shared.js") + "\nreturn NG;")(page, page, {}, {});
const BASE = JSON.parse(read("data", "chars-base.json"));
const EXTRA = JSON.parse(read("data", "baby-extra.json"));
const core = createBabyCore(BASE, EXTRA, NG);
const TAGS = BASE._meta.tagCategories;
const SHOW = process.argv.includes("--show");

let seed = 20261225;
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
const near = (got, want, what) => ok(Math.abs(got - want) < 0.025, what, { 實際: +got.toFixed(3), 預期: +want.toFixed(3) });

const cond = (o) => Object.assign({ nameLength: 2, gender: "unisex", meaningOrder: [], zodiacId: "", birthMonth: "", useGenerationChar: false, generationChar: "" }, o);
const memory = () => ({ seen: new Set(), charUses: new Map() });
const noLock = { surname: null, given: null };
const names = (r) => r.chosen.map((c) => c.chars.join(""));
function batches(c, locks, count, mem, useCore) {
  const m = mem || memory();
  return Array.from({ length: count }, () => (useCore || core).pickNames(c, locks || noLock, m));
}
const info = (ch) => core.charInfo(ch);
const plainPair = (a, b) => a !== b && Math.max(info(a).popularity, info(b).popularity) >= 4 &&
  Math.min(info(a).popularity, info(b).popularity) >= 2 && info(a).pinyin !== info(b).pinyin;

// 避開的名字：讀音組合（字有兩種讀音時任一種對上就算）或一般詞語。和 baby-name.js 分開寫，才驗得出漏擋。
const AVOID = Object.assign({ sounds: [], words: [], otherReadings: {}, femaleEndings: [] }, EXTRA.avoidNames);
const avoidSounds = new Set(AVOID.sounds);
const avoidWords = new Set(AVOID.words.join(" ").split(" "));
const readings = (ch) => [info(ch).pinyin].concat(AVOID.otherReadings[ch] || []);
const avoided = (nm) => avoidWords.has(nm) || readings(nm[0]).some((a) => readings(nm[1]).some((b) => avoidSounds.has(a + " " + b)));

// 自編小字庫：[字, 常用度, 寓意, 拼音]
const mini = (list, extra) => createBabyCore({ chars: list.map(([char, popularity, tags, pinyin]) => ({ char, popularity, tags, pinyin: pinyin || char, gender: "neutral", meaning: "" })) }, extra || EXTRA, NG);

// 真的字庫裡，某個條件下應該收進候選的組合：全部數過一遍，算出該收到哪一層。
// 只記每層有幾個，不存幾十萬個名字；某個名字該不該收，用 has 當場算。
function candidates(c) {
  const pool = core.candidatePool(c).map((x) => x.char);
  const weightOf = (t) => NG.priorityWeight(c.meaningOrder.indexOf(t) + 1);
  const hit = new Map(pool.map((ch) => [ch, c.meaningOrder.filter((t) => info(ch).tags.includes(t))]));
  // 先比涵蓋的寓意（同一種只算一次），再比有幾個字對上寓意
  const scoreOf = (x, y) => c.meaningOrder.reduce((sum, t) => sum + (x.includes(t) || y.includes(t) ? weightOf(t) : 0), 0) * 10 + (x.length > 0) + (y.length > 0);
  const groups = new Map(); // 寓意、常用度都相同的字放一起，一次數一群
  pool.forEach((ch) => {
    const key = hit.get(ch).join() + "|" + info(ch).popularity;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(ch);
  });
  const sizes = new Map(); // 分數 -> 組合數
  groups.forEach((as) => groups.forEach((bs) => {
    const s = scoreOf(hit.get(as[0]), hit.get(bs[0]));
    let count = 0;
    as.forEach((a) => bs.forEach((b) => { if (plainPair(a, b)) count += 1; }));
    if (count) sizes.set(s, (sizes.get(s) || 0) + count);
  }));
  let lowest = null;
  let total = 0;
  for (const s of Array.from(sizes.keys()).sort((x, y) => y - x)) {
    total += sizes.get(s);
    lowest = s;
    if (total >= 150) break;
  }
  const score = (nm) => scoreOf(...Array.from(nm).map((ch) => hit.get(ch)));
  const has = (nm) => { const p = Array.from(nm); return p.length === 2 && p.every((ch) => hit.has(ch)) && plainPair(p[0], p[1]) && score(nm) >= lowest; };
  return { has, score, lowest };
}

// ---------- 生肖與月份的統計（最花時間，在另一個執行緒跑，和其他檢查同時進行） ----------
// 真的字庫：選了生肖或月份，加分字變多、扣分字變少但仍抽得到
function checkLuckRatios() {
  const ratio = (o) => {
    const zodiac = EXTRA.zodiacs.find((z) => z.id === (o.zodiacId || o.look));
    const c = cond(Object.assign({}, o, { look: undefined }));
    const inGroup = (ch, list) => (EXTRA.charRadicalGroups[ch] || []).some((g) => list.includes(g));
    let all = 0; let good = 0; let bad = 0; let month = 0;
    // 雙字名沒選寓意時每批要看幾十萬個組合，次數少一點，不然測試太久
    for (let i = 0; i < (c.nameLength === 2 && !c.meaningOrder.length ? 6 : 20); i++) {
      batches(c, null, 10).forEach((b) => b.chosen.forEach((x) => x.chars.forEach((ch) => {
        all += 1;
        if (inGroup(ch, zodiac.favorGroups)) good += 1;
        if (inGroup(ch, zodiac.avoidGroups)) bad += 1;
        if (info(ch).tags.some((x2) => EXTRA.monthTagBonus["6"].tags.includes(x2))) month += 1;
      })));
    }
    return { good: good / all, bad: bad / all, month: month / all };
  };
  [["goat", 2, []], ["goat", 2, ["平安"]], ["goat", 1, []], ["tiger", 2, ["富貴"]], ["goat", 1, ["富貴"]]].forEach(([id, nameLength, meaningOrder]) => ["male", "female"].forEach((gender) => {
    const o = { gender, nameLength, meaningOrder };
    const off = ratio(Object.assign({ look: id }, o));
    const on = ratio(Object.assign({ zodiacId: id }, o));
    const pct = [off, on].map((x) => "加分字 " + (x.good * 100).toFixed(1) + "%、扣分字 " + (x.bad * 100).toFixed(1) + "%").join(" → ");
    if (SHOW) console.log("生肖 " + [id, gender, nameLength + " 字", meaningOrder[0] || "沒選"].join(" ") + "：" + pct);
    ok(on.bad > 0, "生肖扣分的字要仍抽得到", [id, gender, nameLength, meaningOrder, pct]);
    ok(on.bad < off.bad && on.good > off.good * 1.2, "生肖要讓加分字變多、扣分字變少", [id, gender, nameLength, meaningOrder, pct]);
  }));
  const plain = ratio({ look: "goat", gender: "male", meaningOrder: ["平安"] });
  const june = ratio({ look: "goat", gender: "male", meaningOrder: ["平安"], birthMonth: "6" });
  ok(june.month > plain.month, "月份要讓相符的字變多", [plain.month, june.month]);
  if (SHOW) console.log("6 月 male 2 字 平安：相符的字 " + (plain.month * 100).toFixed(1) + "% → " + (june.month * 100).toFixed(1) + "%");
}
if (!isMainThread) {
  checkLuckRatios();
  parentPort.postMessage({ checks, failures });
  return;
}
const luckRatios = new Promise((resolve, reject) => new Worker(__filename, { argv: process.argv.slice(2) }).once("message", resolve).once("error", reject));

// ---------- 字庫格式 ----------
{
  const seen = new Set();
  BASE.chars.forEach((c) => {
    ok(Array.from(c.char).length === 1 && !seen.has(c.char), "字庫不能有重複字", c.char);
    seen.add(c.char);
    ok(c.tags.length <= 2, "寶寶字的寓意要 1 到 2 個（留空代表只給小說取名）", [c.char, c.tags]);
    ok(new Set(c.tags).size === c.tags.length && c.tags.every((t) => TAGS.includes(t)), "寓意標籤不合法", [c.char, c.tags]);
    ok(BASE._meta.genderValues.includes(c.gender), "性別標籤不合法", [c.char, c.gender]);
    ok([1, 2, 3, 4, 5].includes(c.popularity) && c.pinyin && c.meaning, "常用度、拼音、字義要填", c.char);
  });
  ok(BASE.chars.length < 4096, "字庫超過 pairCode 裝得下的字數", BASE.chars.length);
  ok(BASE.chars.filter((c) => c.tags.length === 0).length < 80, "沒有寓意的字變多了，寶寶取名抽不到這些字", BASE.chars.filter((c) => c.tags.length === 0).length);
  ok(BASE._meta.tagCategories.every((t) => src.includes('{ key: "' + t + '", label: "' + t + '" }')), "頁面的寓意選項和字庫不同");
  ok(core.candidatePool(cond({})).length === BASE.chars.filter((c) => c.tags.length > 0).length, "沒有寓意的字不能進寶寶取名候選");
  Object.keys(EXTRA.charRadicalGroups).forEach((ch) => ok(seen.has(ch), "生肖部首表有字庫沒有的字", ch));
}

// ---------- 規則 1：符合程度與分層 ----------
{
  const t = mini([["甲", 5, ["智慧"]], ["乙", 1, ["智慧", "美麗"]], ["丙", 3, ["平安"]]]);
  const c = cond({ meaningOrder: ["智慧", "美麗", "平安"] });
  const fits = ["甲乙", "甲丙", "乙丙", "甲甲"].map((nm) => t.pairFit(t.meaningMask(nm[0], c), t.meaningMask(nm[1], c), c));
  ok(fits.join() === "17,14,20,11", "符合程度要看整個名字涵蓋的寓意權重，不含常用度", fits);
  const dragon = EXTRA.zodiacs.find((z) => z.id === "dragon" || z.label.includes("龍"));
  const tiger = EXTRA.zodiacs.find((z) => z.label.includes("虎"));
  const near2 = (ch, o, want, what) => ok(Math.abs(core.luckOdds(ch, cond(o)) - want) < 1e-9, what, [ch, core.luckOdds(ch, cond(o))]);
  near2("澄", {}, 1, "沒選生肖月份時倍率是 1");
  near2("澄", { zodiacId: dragon.id }, 3, "生肖偏好的部首要 ×3");
  near2("銘", { zodiacId: tiger.id }, 1 / 3, "生肖避開的部首要 ×1/3");
  near2("菁", { birthMonth: "6" }, 1.5, "月份意象相符要 ×1.5");
  ok(core.meaningMask("澄", cond({ zodiacId: dragon.id, birthMonth: "9" })) === 0, "生肖與月份不能影響分層");

  [cond({ gender: "female", meaningOrder: ["勇敢"] }), cond({ gender: "male", meaningOrder: ["平安"] }),
    cond({ gender: "female", meaningOrder: ["智慧", "美麗", "平安"] }), cond({ gender: "male", zodiacId: dragon.id }),
    cond({ gender: "female", birthMonth: "6" }), cond({ gender: "male", meaningOrder: ["平安", "健康"], zodiacId: dragon.id, birthMonth: "3" })].forEach((c2) => {
    const want = candidates(c2);
    let atLowest = 0;
    // 沒選寓意時只有一層，而且每批要看幾十萬個組合，次數少一點
    for (let i = 0; i < (c2.meaningOrder.length ? 60 : 10); i++) {
      batches(c2, null, 5).forEach((b) => names(b).forEach((nm) => {
        ok(want.has(nm), "抽到不在候選層裡的名字", [c2.gender, c2.meaningOrder, nm]);
        if (want.score(nm) === want.lowest) atLowest += 1;
      }));
    }
    ok(atLowest > 0, "沒收滿 150 個就停了（最後一層都沒抽到）", c2.meaningOrder);
  });
}

// ---------- 選多個寓意：兩個字互補、不擠在同一個部首、排前面的機會較高 ----------
{
  const sameRadical = (a, b) => (EXTRA.charRadicalGroups[a] || []).some((g) => (EXTRA.charRadicalGroups[b] || []).includes(g));
  const draws = (c, runs) => Array.from({ length: runs }, () => batches(c, null, 3)).flat().flatMap((b) => b.chosen.map((x) => x.chars));
  const covers = (pair, order) => order.every((t) => pair.some((ch) => info(ch).tags.includes(t)));
  let worst = 0;
  ["male", "female", "unisex"].forEach((gender) => TAGS.forEach((a, i) => TAGS.slice(i + 1).forEach((b, k) => {
    [[a, b]].concat(TAGS.slice(i + k + 2).map((t) => [t, a, b])).forEach((meaningOrder) => {
      const got = draws(cond({ gender, meaningOrder }), 2);
      ok(got.every((p) => covers(p, meaningOrder)), "選 2 或 3 個寓意時，每個名字都要全部涵蓋", [gender, meaningOrder, got.filter((p) => !covers(p, meaningOrder)).slice(0, 3)]);
      ok(got.every((p) => p.every((ch) => info(ch).tags.some((t) => meaningOrder.includes(t)))), "兩個字都要對上選的寓意", [gender, meaningOrder]);
      worst = Math.max(worst, got.filter(([x, y]) => sameRadical(x, y)).length / got.length);
    });
  })));
  ok(worst <= 0.35, "同部首的名字太多", worst);
  [["female", ["富貴", "美麗", "勇敢"]], ["female", ["富貴", "美麗"]], ["male", ["富貴", "美麗", "勇敢"]]].forEach(([gender, meaningOrder]) => {
    const got = draws(cond({ gender, meaningOrder }), 30);
    const jade = got.filter((p) => p.every((ch) => (EXTRA.charRadicalGroups[ch] || []).includes("王玉"))).length / got.length;
    ok(jade < 0.06, "兩個字都是玉部的名字太多", [gender, meaningOrder, jade]);
    if (SHOW) console.log(gender + " " + meaningOrder.join("、") + "：兩字都玉部 " + (jade * 100).toFixed(1) + "%　" + got.slice(0, 15).map((p) => p.join("")).join(" "));
  });
  const four = ["智慧", "健康", "勇敢", "善良"]; // 兩個字最多裝 4 種，裝不下時先保住排前面的
  const kept = draws(cond({ gender: "female", meaningOrder: four }), 20);
  const rate = (t) => kept.filter((p) => p.some((ch) => info(ch).tags.includes(t))).length / kept.length;
  ok(rate("智慧") > 0.95 && rate("健康") > 0.95, "寓意裝不下時要先保住排前面的", four.map((t) => t + rate(t).toFixed(2)));
  const both = (order) => draws(cond({ gender: "male", meaningOrder: order }), 60).filter((p) => p.every((ch) => info(ch).tags.includes("智慧"))).length;
  const [ahead, behind] = [both(["智慧", "勇敢"]), both(["勇敢", "智慧"])];
  ok(ahead > behind * 1.5, "寓意排前面時，兩個字都帶到它的名字要比較多", [ahead, behind]);
  // 同部首打折：甲乙同部首，權重 625×0.2，其他兩對各 625
  const t = mini([["甲", 5, ["智慧"]], ["乙", 5, ["智慧"]], ["丙", 5, ["智慧"]]], { charRadicalGroups: { 甲: ["玉"], 乙: ["玉"], 丙: ["水"] }, zodiacs: [], monthTagBonus: {} });
  let same = 0;
  for (let i = 0; i < 6000; i++) same += names(t.pickNames(cond({ meaningOrder: ["智慧"] }), noLock, memory()))[0].includes("丙") ? 0 : 1 / 6000;
  near(same, 0.2 / 2.2, "同部首的機率要打折");
}

// ---------- 選 4 種以上寓意：前兩種每個名字都有，第 3 種以後在同一批輪流 ----------
{
  const has = (nm, t) => Array.from(nm).some((ch) => info(ch).tags.includes(t));
  const quota = (nm, p, order) => [order[0], order[1], order[2 + (p % (order.length - 2))]].every((t) => has(nm, t));
  const check = (c, locks, count, what) => batches(c, locks, count).forEach((b) => {
    ok(b.chosen.length === 5 && !b.exhausted && names(b).every((nm, p) => quota(nm, p, c.meaningOrder)), what, [c.gender, c.meaningOrder.join(""), names(b)]);
  });
  // 4 種的所有組合各抽 3 批，順序隨組合換；5、6、7、9 種各抽幾種順序
  const combos = (n, from) => (n === 0 ? [[]] : TAGS.slice(from).flatMap((t, i) => combos(n - 1, from + i + 1).map((rest) => [t].concat(rest))));
  const turnBy = (list, k) => list.slice(k).concat(list.slice(0, k));
  ["male", "female", "unisex"].forEach((gender) => {
    combos(4, 0).forEach((four, i) => check(cond({ gender, meaningOrder: turnBy(four, i % 4) }), null, 3, "選 4 種：前兩種加輪到的那種都要有"));
    [5, 6, 7, 9].forEach((n) => TAGS.forEach((_, k) => check(cond({ gender, meaningOrder: turnBy(TAGS, k).slice(0, n) }), null, 3, "選 5 種以上：前兩種加輪到的那種都要有")));
  });
  // 連抽 20 批：第 3、4 種照名額 3:2，不重複；名字最少的組合（女，健康、勇敢、善良只有 176 個）也撐得住前兩種
  [["female", ["富貴", "美麗", "勇敢", "平安"]], ["male", ["富貴", "美麗", "勇敢", "平安"]], ["female", ["健康", "勇敢", "善良", "富貴"]]].forEach(([gender, meaningOrder]) => {
    const all = batches(cond({ gender, meaningOrder }), null, 20).flatMap(names);
    const rate = meaningOrder.map((t) => all.filter((nm) => has(nm, t)).length);
    ok(new Set(all).size === 100 && rate[0] === 100 && rate[1] === 100 && rate[2] >= 58 && rate[3] >= 38, "連抽 20 批：前兩種全部要有，後面照名額輪流", [gender, meaningOrder, rate]);
    if (SHOW) console.log(gender + " " + meaningOrder.map((t, i) => t + rate[i]).join("、") + "，用了 " + new Set(all.join("")).size + " 個字");
  });

  // 替補：帶勇敢、善良的字各只有 1 個，同一批用過後改抽只有前兩種的，不重複用字，也不抽缺前兩種的
  // 帶前兩種的字只放 7 個：組合不到 150 個，缺前兩種的層也會收進來，才看得出有沒有挑對
  const list = Array.from("甲乙丙丁戊己庚", (ch) => [ch, 5, ["智慧", "健康"]]).concat([["子", 5, ["勇敢"]], ["丑", 5, ["善良"]]], Array.from("寅卯辰巳", (ch) => [ch, 5, ["智慧"]]));
  const order = ["智慧", "健康", "勇敢", "善良"];
  const few = mini(list);
  const more = mini(list.concat(Array.from("午未申酉", (ch) => [ch, 5, ["善良"]])));
  for (let i = 0; i < 200; i++) {
    const a = names(few.pickNames(cond({ meaningOrder: order }), noLock, memory()));
    ok(a[0].includes("子") && a[1].includes("丑") && a.every((nm) => /[甲乙丙丁戊己庚]/.test(nm)) && new Set(a.join("")).size === 10, "輪到的寓意用完，要改抽只有前兩種的", a);
    const b = names(more.pickNames(cond({ meaningOrder: order }), noLock, memory()));
    ok(b[0].includes("子") && b.slice(1).every((nm) => /[丑午未申酉]/.test(nm)) && b.every((nm) => /[甲乙丙丁戊己庚]/.test(nm)) && new Set(b.join("")).size === 10, "輪到的寓意用完，要先改抽其他輪流的寓意", b);
  }

  // 固定字：它帶到的寓意不用再輪，輪流的是還缺的；前兩種都沒帶到時照舊不輪
  const pick = (...tags) => BASE.chars.find((x) => x.gender === "neutral" && x.popularity >= 3 && x.tags.length === tags.length && tags.every((t) => x.tags.includes(t))).char;
  const partnerTags = (order2, ch, useGeneration) => batches(cond(Object.assign({ gender: "female", meaningOrder: order2 }, useGeneration ? { useGenerationChar: true, generationChar: ch } : {})),
    useGeneration ? null : { surname: null, given: { char: ch, pos: null } }, 3).map((b) => names(b).map((nm) => { ok(nm.includes(ch), "固定字要在每個名字裡", nm); return info(nm.replace(ch, "")).tags; }));
  [false, true].forEach((useGeneration) => {
    const full = partnerTags(["智慧", "美麗", "平安", "善良", "快樂"], pick("智慧", "美麗"), useGeneration);
    ok(full.every((b) => b.every((tags, p) => tags.includes(["平安", "善良", "快樂"][p % 3]))), "固定字帶齊前兩種時，另一個字要輪流第 3 種以後", full);
    const one = partnerTags(["智慧", "美麗", "平安", "善良"], pick("智慧"), useGeneration);
    ok(one.every((b) => b.every((tags) => tags.includes("美麗"))) && one[0][0].includes("平安") && one[0][1].includes("善良"), "固定字只帶一種時，另一個字先補前兩種缺的，再輪流", one);
    const covered = partnerTags(["智慧", "美麗", "平安", "善良"], pick("智慧", "平安"), useGeneration);
    ok(covered[0].every((tags) => tags.includes("美麗") && tags.includes("善良")), "固定字已帶到的寓意不用再輪", covered[0]);
  });
}

// ---------- 同一批的部首和位置要分散 ----------
{
  const inGroup = (ch, g) => (EXTRA.charRadicalGroups[ch] || []).includes(g);
  const lib = { charRadicalGroups: { 甲: ["玉"], 丙: ["玉"], 庚: ["玉"] }, zodiacs: [], monthTagBonus: {} };
  const t = mini(["甲", "乙", "丙", "丁", "戊", "庚"].map((x) => [x, 5, ["智慧"]]), lib);
  // 只看第一個名字符合 first 的那些批，統計第二個名字各種寫法的比例。rare 的字先當成出現過 4 次，讓第一個名字集中在想看的字。
  const secondName = (rare, first, locks) => {
    const got = []; const m0 = rare.map((ch) => [ch, 4]);
    for (let i = 0; i < 12000; i++) {
      const [a, b] = names(t.pickNames(cond({ meaningOrder: ["智慧"] }), locks || noLock, { seen: new Set(), charUses: new Map(m0) }));
      if (first(a)) got.push(b);
    }
    ok(got.length > 1500, "分散測試的樣本太少", got.length);
    return (f) => got.filter(f).length / got.length;
  };
  // 第一個名字是「甲乙」：之後丙、庚放第一字 ×0.3、放第二字 ×0.6，兩個同部首 ×0.2；丁、戊不受影響
  let share = secondName(["丙", "丁", "戊", "庚"], (a) => a === "甲乙");
  const total = 4 * 0.3 + 4 * 0.6 + 2 * 0.3 * 0.6 * 0.2 + 2;
  near(share((b) => /[丙庚][丁戊]/.test(b)), 4 * 0.3 / total, "同一批同部首、同一個位置要 ×0.3");
  near(share((b) => /[丁戊][丙庚]/.test(b)), 4 * 0.6 / total, "同一批同部首、另一個位置要 ×0.6");
  // 第一個名字是甲丙（兩個都是玉）：庚放哪個位置都遇到兩次，0.3×0.6
  share = secondName(["乙", "丁", "戊", "庚"], (a) => /^[甲丙]{2}$/.test(a));
  near(share((b) => b.includes("庚")), 6 * 0.18 / (6 * 0.18 + 6), "同一批每遇到一個同部首的字就要再乘一次");
  // 鎖定甲：不拿甲去壓丙、庚，甲自己的位置也照樣前後各半
  share = secondName([], (a) => /^甲[乙丁戊]$/.test(a), { surname: null, given: { char: "甲", pos: null } });
  near(share((b) => /[丙庚]/.test(b)), 2 * 0.2 / (2 * 0.2 + 2), "固定字不能拿去壓別的字");
  near(share((b) => b[0] === "甲"), 0.5, "固定字的位置不受分散影響");

  // 真的字庫：帶玉部的名字、同一個位置 3 個以上玉部的批次都要少，寓意照樣全部涵蓋
  const three = ["富貴", "美麗", "勇敢"];
  const draw = (o, runs) => Array.from({ length: runs }, () => batches(cond(o), null, 6)).flat().map(names);
  [["female", 0.54, 0.12], ["male", 0.32, 0.04]].forEach(([gender, maxNames, maxBatches]) => {
    const got = draw({ gender, meaningOrder: three }, 60);
    const jade = got.flat().filter((nm) => Array.from(nm).some((ch) => inGroup(ch, "王玉"))).length / got.flat().length;
    const piled = got.filter((b) => [0, 1].some((p) => b.filter((nm) => inGroup(nm[p], "王玉")).length >= 3)).length / got.length;
    ok(jade < maxNames, "帶玉部的名字太多", [gender, jade]);
    ok(piled < maxBatches, "太多批次有 3 個以上玉部字在同一個位置", [gender, piled]);
    ok(got.flat().every((nm) => three.every((x) => Array.from(nm).some((ch) => info(ch).tags.includes(x)))), "分散部首時寓意仍要全部涵蓋", gender);
    if (SHOW) console.log(gender + " 富貴、美麗、勇敢：帶玉部 " + (jade * 100).toFixed(1) + "%、同一位置 3 個以上 " + (piled * 100).toFixed(1) + "%　" + got.slice(0, 2).map((b) => b.join(" ")).join("／"));
  });
  // 分散之後，生肖偏好的部首仍要明顯變多
  ["dragon", "tiger"].forEach((zodiacId) => ["female", "male"].forEach((gender) => [three, ["平安"]].forEach((meaningOrder) => {
    const favor = EXTRA.zodiacs.find((z) => z.id === zodiacId).favorGroups;
    const rate = (o) => { const all = Array.from(draw(Object.assign({ gender, meaningOrder }, o), 15).flat().join("")); return all.filter((ch) => favor.some((g) => inGroup(ch, g))).length / all.length; };
    const [off, on] = [rate({}), rate({ zodiacId })];
    ok(on > off * 1.15, "分散部首後，生肖偏好的字仍要明顯變多", [zodiacId, gender, meaningOrder, off, on]);
    if (SHOW) console.log([zodiacId, gender, meaningOrder.join("")].join(" ") + "：偏好部首的字 " + (off * 100).toFixed(1) + "% → " + (on * 100).toFixed(1) + "%");
  })));
}

// ---------- 規則 2、3：權重與減半 ----------
{
  const luck = { charRadicalGroups: { 甲: ["好"], 丙: ["壞"] }, zodiacs: [{ id: "z", favorGroups: ["好"], avoidGroups: ["壞"] }], monthTagBonus: {} };
  const t = mini([["甲", 5, ["智慧"]], ["乙", 4, ["智慧"]], ["丙", 2, ["智慧"]]], luck);
  const share = (uses, o) => {
    const got = {};
    for (let i = 0; i < 6000; i++) {
      const m = memory();
      uses.forEach(([k, v]) => m.charUses.set(k, v));
      const k = Array.from(names(t.pickNames(cond(o || { meaningOrder: ["智慧"] }), noLock, m))[0]).sort().join("");
      got[k] = (got[k] || 0) + 1 / 6000;
    }
    return got;
  };
  const key = (a, b) => [a, b].sort().join("");
  let got = share([]); // 權重 (5×4)²、(5×2)²、(4×2)² ＝ 400、100、64
  near(got[key("甲", "乙")], 400 / 564, "權重要是兩字常用度相乘的平方");
  near(got[key("乙", "丙")], 64 / 564, "權重要是兩字常用度相乘的平方");
  got = share([["甲", 2]]); // 甲出現過 2 次：100、25、64
  near(got[key("甲", "乙")], 100 / 189, "出現過的字每次要減半");
  near(got[key("乙", "丙")], 64 / 189, "出現過的字每次要減半");
  got = share([], {}); // 沒選寓意：160000、10000、4096
  near(got[key("甲", "乙")], 160000 / 174096, "沒選寓意時權重要是 4 次方");
  near(got[key("甲", "丙")], 10000 / 174096, "沒選寓意時權重要是 4 次方");
  got = share([], { meaningOrder: ["智慧"], zodiacId: "z" }); // 甲 ×3、丙 ×1/3：1200、100、21.3
  near(got[key("甲", "乙")], 1200 / 1321.33, "雙字名的生肖倍率不對");
  near(got[key("甲", "丙")] , 100 / 1321.33, "雙字名的生肖倍率不對");

  // 單字名：7 個常用度相同的字，第一個抽中甲的機率＝3 ÷ (3 + 1/3 + 5)
  const one = mini(["甲", "乙", "丙", "丁", "戊", "己", "庚"].map((x) => [x, 3, ["智慧"]]), luck);
  let hit = 0;
  for (let i = 0; i < 6000; i++) hit += names(one.pickNames(cond({ nameLength: 1, zodiacId: "z" }), noLock, memory()))[0] === "甲" ? 1 / 6000 : 0;
  near(hit, 3 / (3 + 1 / 3 + 5), "單字名的生肖倍率不對");

  const m = memory();
  const r = batches(cond({ gender: "male" }), null, 3, m);
  const count = {};
  r.forEach((b) => b.chosen.forEach((x) => x.chars.forEach((ch) => { count[ch] = (count[ch] || 0) + 1; })));
  ok(Object.keys(count).every((ch) => m.charUses.get(ch) === count[ch]) && m.charUses.size === Object.keys(count).length, "字的出現次數記錄不對");
  ok(/function resetForm\(\)[\s\S]*?charUses\.clear\(\)[\s\S]*?\n  }\n/.test(src), "清空重填要清掉字的出現次數");
}

// ---------- 規則 3、4、5 與用字變化：所有「性別 × 寓意」連抽 10 次 ----------
// 門檻 [至少幾個不同的字, 單一字最多幾次]：換 300 組亂數看最差的情況，再放寬一點。女生勇敢符合的字最少（42 個），另訂。
const LIMIT = (gender, key) => (key === "" ? [85, 4] : gender === "female" && key === "勇敢" ? [31, 11] : [38, 8]);
["male", "female", "unisex"].forEach((gender) => [""].concat(TAGS).forEach((key) => {
  const c = cond({ gender, meaningOrder: key ? [key] : [] });
  const count = {};
  const all = new Set();
  batches(c, null, 10).forEach((b) => {
    const where = [gender, key || "沒選", names(b)];
    ok(b.chosen.length === 5 && !b.exhausted, "每批要有 5 個名字", where);
    ok(new Set(names(b).join("")).size === 10, "同一批不能重複用字", where);
    b.chosen.forEach((x) => {
      ok(!all.has(x.chars.join("")), "看過的名字又出現", where);
      all.add(x.chars.join(""));
      ok(plainPair(x.chars[0], x.chars[1]), "常用度或同音不符規則", where);
      ok(x.chars.every((ch) => info(ch).tags.length > 0 && (gender === "unisex" || [gender, "neutral"].includes(info(ch).gender))), "性別不符或字沒有寓意", where);
      ok(!key || x.chars.every((ch) => info(ch).tags.includes(key)), "有選寓意時兩個字都要符合", where);
      x.chars.forEach((ch) => { count[ch] = (count[ch] || 0) + 1; });
    });
  });
  const kinds = Object.keys(count).length;
  const most = Math.max(...Object.values(count));
  const [min, max] = LIMIT(gender, key);
  ok(kinds >= min, "連抽 10 次的不同字數太少", [gender, key || "沒選", kinds]);
  ok(most <= max, "連抽 10 次單一字出現太多次", [gender, key || "沒選", most]);
  if (SHOW) console.log(gender + " " + (key || "沒選") + "：" + kinds + " 個不同的字，單一字最多 " + most + " 次");
}));

// ---------- 規則 6：放寬順序 ----------
{
  // 甲乙丙是 1 個好組合圈（同批不重複只湊得出 1 個名字）；丁常用度 1；戊己是符合程度低一層的字。
  const list = [["甲", 5, ["智慧"]], ["乙", 5, ["智慧"]], ["丙", 5, ["智慧"]], ["丁", 1, ["智慧"]], ["戊", 5, ["平安"]], ["己", 5, ["平安"]]];
  const t = mini(list);
  const c = cond({ meaningOrder: ["智慧"] });
  // 小字庫總共不到 150 個組合，會一開始就收進全部層：好組合有 5×4＝20 個
  const m = memory();
  const first = batches(c, null, 4, m, t);
  ok(first.every((b) => b.chosen.length === 5 && !b.exhausted), "抽不滿時要放寬同批不重複來補滿", first.map(names));
  ok(first.slice(0, 2).every((b) => new Set(names(b).slice(0, 2).join("")).size === 4), "還能不重複用字時不該先放寬", first.slice(0, 1).map(names));
  ok(first.every((b) => !names(b).join("").includes("丁")), "還有符合常用度的組合時不該先放寬常用度");
  const later = batches(c, null, 2, m, t);
  ok(later.every((b) => !b.exhausted && names(b).every((nm) => nm.includes("丁"))), "好組合用完後才放寬常用度", later.map(names));
  const again = t.pickNames(c, noLock, m);
  ok(again.exhausted && again.chosen.length === 5, "全部看過一輪要回報，並從看過的補滿", again);
  ok(m.seen.size === 5, "重新起算一輪時只留這一批");

  // 同音：甲、丑同音，正常情況不相配，只剩它們時才出現
  const h = mini([["甲", 5, ["智慧"], "jiǎ"], ["丑", 5, ["智慧"], "jiǎ"], ["乙", 5, ["智慧"], "yǐ"]]);
  const hm = memory();
  const hb = names(h.pickNames(cond({}), noLock, hm));
  ok(hb.slice(0, 4).every((nm) => nm.includes("乙")) && !hb[4].includes("乙"), "同音的兩個字要最後才放寬", hb);

  // 收下一層：真的字庫，鎖定後先用完符合寓意的，才輪到不符合的
  const lock = { surname: null, given: { char: "安", pos: 0 } };
  const c3 = cond({ gender: "female", meaningOrder: ["勇敢"] });
  const brave = core.candidatePool(c3).filter((x) => x.tags.includes("勇敢")).length;
  const order = batches(c3, lock, 14).flatMap((b) => b.chosen.map((x) => info(x.chars[1]).tags.includes("勇敢")));
  ok(order.lastIndexOf(true) === brave - 1 && order.indexOf(false) === brave, "符合寓意的用完才收下一層", [brave, order.lastIndexOf(true), order.indexOf(false)]);
  ok(order.length === 70, "收下一層後要補滿 5 個", order.length);
}

// ---------- 固定字輩 ----------
[["家", "字庫裡的字"], ["乂", "不在字庫的字"], [BASE.chars.find((x) => x.tags.length === 0).char, "沒有寓意的字"]].forEach(([g, what]) => {
  const c = cond({ gender: "male", meaningOrder: ["善良"], useGenerationChar: true, generationChar: g });
  const r = batches(c, null, 10);
  const all = r.flatMap(names);
  ok(r.every((b) => b.chosen.length === 5 && !b.exhausted) && new Set(all).size === 50, "字輩：每批 5 個不重複的名字", what);
  ok(all.every((nm) => nm.includes(g)), "字輩字要在每個名字裡", [what, all.slice(0, 5)]);
  ok(all.some((nm) => nm.startsWith(g)) && all.some((nm) => nm.endsWith(g)), "字輩要前後兩種位置都有", what);
  const others = r.map((b) => names(b).map((nm) => nm.replace(g, "")));
  ok(others.every((o) => new Set(o).size === 5), "字輩：同一批另一個字不能重複", [what, others[0]]);
  ok(others.flat().every((ch) => info(ch).tags.includes("善良") && info(ch).popularity >= 2), "字輩：另一個字要符合寓意", [what, others.flat().filter((ch) => !info(ch).tags.includes("善良"))]);
  [0, 1].forEach((pos) => {
    const l = batches(c, { surname: null, given: { char: g, pos } }, 5).flatMap(names);
    ok(l.length === 25 && l.every((nm) => Array.from(nm)[pos] === g), "字輩鎖定位置", [what, pos, l.slice(0, 5)]);
  });
});

// ---------- 鎖定字：不限位置、首字、末字。鎖的字故意選常用度 1、又不符合寓意的，照樣要找得到 ----------
{
  const rare = BASE.chars.find((x) => x.tags.length === 1 && !x.tags.includes("平安") && x.popularity === 1 && x.gender !== "female").char;
  ["宥", rare].forEach((ch) => [null, 0, 1].forEach((pos) => {
    const c = cond({ gender: "male", meaningOrder: ["平安"] });
    const r = batches(c, { surname: null, given: { char: ch, pos } }, 6);
    const all = r.flatMap(names);
    ok(all.length === 30 && new Set(all).size === 30, "鎖定：每批 5 個不重複的名字", [ch, pos]);
    ok(all.every((nm) => (pos === null ? nm.includes(ch) : nm[pos] === ch)), "鎖定的字不在指定位置", [ch, pos, all.slice(0, 5)]);
    if (pos === null) ok(all.some((nm) => nm[0] === ch) && all.some((nm) => nm[1] === ch), "只鎖字時前後位置都要有", ch);
    ok(all.every((nm) => info(nm.replace(ch, "")).tags.includes("平安")), "鎖定：另一個字要符合寓意", [ch, pos]);
  }));
}

// ---------- 單字名 ----------
["male", "female", "unisex"].forEach((gender) => {
  const c = cond({ gender, nameLength: 1, meaningOrder: ["勇敢"], useGenerationChar: true, generationChar: "家" }); // 切回單字名時字輩可能還留著，不能影響
  const all = batches(c, null, 5).flatMap(names);
  ok(all.length === 25 && new Set(all).size === 25 && all.every((nm) => nm.length === 1), "單字名：每批 5 個不重複的單字", all);
  ok(all.every((ch) => info(ch).tags.includes("勇敢")), "單字名要符合寓意", all);
  if (gender === "female") { // 女生勇敢的字最少：全部用完才往下補，補的時候仍是 5 個
    const plainOne = Object.assign({}, c, { useGenerationChar: false });
    const total = core.candidatePool(plainOne).filter((x) => x.tags.includes("勇敢")).length;
    const r = batches(plainOne, null, Math.ceil(total / 5) + 1);
    const fits = r.flatMap((b) => names(b)).map((ch) => info(ch).tags.includes("勇敢"));
    ok(fits.indexOf(false) === total && r.every((b) => b.chosen.length === 5 && !b.exhausted), "單字名：符合的字用完才往下補", [total, fits.indexOf(false)]);
  }
  const locked = batches(c, { surname: null, given: { char: all[0], pos: null } }, 2);
  ok(locked.every((b) => names(b).join() === all[0]), "單字名鎖定後只剩那個字", locked.map(names));
  ok(batches(cond({ gender, nameLength: 1 }), null, 3).flatMap(names).length === 15, "單字名沒選寓意");
});

// ---------- 單字名有選寓意：一批 5 個分配寓意、替補順序、權重 ----------
{
  const one = (o) => cond(Object.assign({ nameLength: 1 }, o));
  const hasTag = (ch, t) => info(ch).tags.includes(t);
  // 自編字庫：每種寓意 20 個字，每個字只帶一種
  const make = (perTag) => mini(Object.entries(perTag).flatMap(([t, n], i) => Array.from({ length: n }, (_, k) => [String.fromCodePoint(0x4e00 + i * 100 + k), 3, [t]])));
  const plenty = make(Object.fromEntries(TAGS.map((t) => [t, 20])));
  [[1, "11111"], [2, "12121"], [3, "12312"], [4, "12341"], [5, "12345"], [6, "12345"], [9, "12345"]].forEach(([n, want]) => {
    const meaningOrder = TAGS.slice().reverse().slice(0, n); // 倒過來，才看得出是照選的順序
    batches(one({ meaningOrder }), null, 3, null, plenty).forEach((b) => {
      const got = names(b).map((ch) => meaningOrder.indexOf(plenty.charInfo(ch).tags[0]) + 1).join("");
      ok(got === want, "單字名：寓意要照排序輪流分配", [n, got, want]);
    });
  });

  // 替補：美麗只有 1 個字，用完改抽智慧（排最前面），智慧也用完改抽勇敢，最後才抽沒選的平安
  const few = make({ 平安: 8, 智慧: 5, 美麗: 1, 勇敢: 4 });
  const c = one({ meaningOrder: ["智慧", "美麗", "勇敢"] });
  const m = memory();
  const got = batches(c, null, 4, m, few);
  const text = got.map((b) => names(b).map((ch) => few.charInfo(ch).tags[0][0]).join("")).join(" ");
  ok(text.startsWith("智美勇智智 智智勇勇勇 平平平平平 平平平"), "單字名：寓意用完的替補順序不對", text);
  ok(got.map((b) => b.exhausted).join() === "false,false,false,true" && got.every((b) => new Set(names(b)).size === 5), "單字名：全部看過才重新起算，而且仍補滿 5 個", text);
  ok(m.seen.size === 5, "單字名：重新起算後只留這一批", m.seen.size);

  // 權重：常用度平方、生肖倍率、同一批同部首 ×0.2
  const first = (t, o, at) => {
    const count = {};
    for (let i = 0; i < 6000; i++) { const ch = names(t.pickNames(one(o), noLock, memory()))[at]; count[ch] = (count[ch] || 0) + 1 / 6000; }
    return count;
  };
  const luck = { charRadicalGroups: { 甲: ["好"], 丙: ["壞"], 戊: ["好"] }, zodiacs: [{ id: "z", favorGroups: ["好"], avoidGroups: ["壞"] }], monthTagBonus: {} };
  const w = mini([["甲", 3, ["智慧"]], ["乙", 5, ["智慧"]], ["丙", 3, ["智慧"]]], luck);
  near(first(w, { meaningOrder: ["智慧"] }, 0).乙, 25 / 43, "單字名：權重要是常用度的平方");
  near(first(w, { meaningOrder: ["智慧"], zodiacId: "z" }, 0).甲, 27 / 55, "單字名有選寓意時的生肖倍率不對");
  const r = mini([["甲", 3, ["智慧"]], ["戊", 3, ["美麗"]], ["己", 3, ["美麗"]]], luck);
  near(first(r, { meaningOrder: ["智慧", "美麗"] }, 1).戊, 0.2 / 1.2, "單字名：同一批同部首的機率要打折");

  // 真的字庫：選 2 到 5 個寓意的所有組合，每批都要全部涵蓋；選 1 個時全部符合
  const combos = (n, from) => (n === 0 ? [[]] : TAGS.slice(from).flatMap((t, i) => combos(n - 1, from + i + 1).map((rest) => rest.concat(t))));
  ["male", "female", "unisex"].forEach((gender) => [1, 2, 3, 4, 5].forEach((n) => combos(n, 0).forEach((meaningOrder) => {
    batches(one({ gender, meaningOrder }), null, 3).forEach((b) => {
      const chars = names(b);
      ok(meaningOrder.every((t) => chars.some((ch) => hasTag(ch, t))), "單字名：每批都要涵蓋全部選的寓意", [gender, meaningOrder, chars]);
      ok(chars.every((ch) => meaningOrder.some((t) => hasTag(ch, t)) && ["unisex", "neutral"].concat(gender).some((g) => gender === "unisex" || g === info(ch).gender)), "單字名：每個字都要符合寓意與性別", [gender, meaningOrder, chars]);
      ok(new Set(chars).size === 5 && !b.exhausted, "單字名：每批 5 個不重複", [gender, meaningOrder, chars]);
    });
  })));
  ["female", "male"].forEach((gender) => {
    const all = Array.from({ length: 100 }, () => batches(one({ gender, meaningOrder: ["富貴", "美麗", "勇敢"] }), null, 6)).flat().flatMap(names);
    const share = (f) => all.filter(f).length / all.length;
    const [jade, brave] = [share((ch) => (EXTRA.charRadicalGroups[ch] || []).includes("王玉")), share((ch) => hasTag(ch, "勇敢"))];
    if (SHOW) console.log(gender + " 單字 富貴、美麗、勇敢：玉部 " + (jade * 100).toFixed(1) + "%、勇敢 " + (brave * 100).toFixed(1) + "%　" + all.slice(0, 10).join(" "));
    ok(jade < 0.25, "單字名：玉部太多", [gender, jade]);
    ok(brave > 0.18, "單字名：勇敢太少", [gender, brave]);
  });
  const yi = Array.from({ length: 400 }, () => names(core.pickNames(one({ gender: "male", meaningOrder: ["勇敢", "堅毅"] }), noLock, memory())).includes("毅")).filter(Boolean).length / 400;
  ok(yi > 0, "說明區舉的「毅」要抽得到", yi);
  if (SHOW) console.log("男 單字 勇敢、堅毅：一批抽到「毅」" + (yi * 100).toFixed(1) + "%");
}

// ---------- 避開規則：讀音與一般詞語不採用、女生結尾降低機率 ----------
{
  const known = new Set(BASE.chars.flatMap((c) => readings(c.char)));
  ok(AVOID.sounds.length === 299 && avoidWords.size === 931 && AVOID.femaleEndings.join("") === "力勁奮銳廷德霖佑祐", "避開清單的數量不對", [AVOID.sounds.length, avoidWords.size, AVOID.femaleEndings]);
  ok(AVOID.sounds.every((p) => p.split(" ").length === 2 && p.split(" ").every((x) => known.has(x))), "避開的讀音寫法和字庫對不上", AVOID.sounds.filter((p) => !p.split(" ").every((x) => known.has(x))));
  ok(Array.from(avoidWords).every((w) => Array.from(w).length === 2 && Array.from(w).every((ch) => info(ch).pinyin)), "避開的詞語要是字庫裡的兩個字");

  // 固定第一字，把配得出來的名字全部抽過一輪，看名單裡有沒有
  const everyName = new Map();
  const reachable = (nm) => {
    if (!everyName.has(nm[0])) {
      const lock = { surname: null, given: { char: nm[0], pos: 0 } };
      const m = memory();
      const all = new Set();
      for (let r; !(r = core.pickNames(cond({}), lock, m)).exhausted;) names(r).forEach((x) => all.add(x));
      everyName.set(nm[0], all);
    }
    return everyName.get(nm[0]).has(nm);
  };
  "怡菁 宜菁 惠茵 夢怡 孟怡 奕寅 晴鈺 建仁 宸柏 玥菁 岳菁 亞洲 音樂".split(" ").forEach((nm) => ok(!reachable(nm), "這個名字要避開", nm));
  "臻駿 楠薇 馥欣 舒璃 涵修 岳青 玥青 岳志 庭芷 沐妤 欣涵 皓傑 宸綸 宸墨 詩玲 麗卿 俊傑 文靜 怡然 安和 天成 昇華 全福 春雨 文成 建功 安好 清朗 天亮 向陽".split(" ")
    .forEach((nm) => ok(reachable(nm), "這個名字不能被避開", nm));

  // 大量抽樣：不出現清單內的名字，每批照樣 5 個不重複
  const sample = (c, rounds, useCore) => Array.from({ length: rounds }, () => batches(c, null, 5, null, useCore)).flat();
  const clean = (r, what) => r.forEach((b) => {
    const list = names(b);
    ok(list.length === 5 && new Set(list).size === 5, "避開之後每批仍要 5 個不重複的名字", [what, list]);
    ok(!list.some(avoided), "抽到要避開的名字", [what, list.filter(avoided)]);
  });
  ["male", "female", "unisex"].forEach((gender) => [""].concat(TAGS).forEach((t) => clean(sample(cond({ gender, meaningOrder: t ? [t] : [] }), t ? 10 : 4), [gender, t])));

  // 字輩、鎖定：照樣避開，照樣抽滿
  ["庭", "詩", "志", "岳", "廷", "力", "沐", "怡", "夢", "建", "柏", "亞", "乂"].forEach((ch) => ["male", "female"].forEach((gender) => {
    clean(batches(cond({ gender, useGenerationChar: true, generationChar: ch }), null, 10), ["字輩", ch, gender]);
    [null, 0, 1].forEach((pos) => clean(batches(cond({ gender, meaningOrder: ["平安"] }), { surname: null, given: { char: ch, pos } }, 6), ["鎖定", ch, pos, gender]));
  }));

  // 放寬：含固定字的名字全部要避開時照樣給滿；只剩幾個能用時先給那幾個，再放寬補滿
  const lib = (words) => ({ charRadicalGroups: {}, zodiacs: [], monthTagBonus: {}, avoidNames: { sounds: [], words: [words], otherReadings: {}, femaleEndings: [] } });
  const eight = Array.from("甲乙丙丁戊己庚辛", (ch) => [ch, 5, ["智慧"]]);
  const pairsOf = (ch, others) => Array.from(others).flatMap((x) => [ch + x, x + ch]);
  const locked = { surname: null, given: { char: "甲", pos: null } };
  [["字輩", cond({ useGenerationChar: true, generationChar: "甲" }), null], ["鎖定", cond({}), locked]].forEach(([what, c, lock]) => {
    const none = batches(c, lock, 2, null, mini(eight, lib(pairsOf("甲", "乙丙丁戊己庚辛").join(" "))));
    ok(none.every((b) => b.chosen.length === 5 && !b.exhausted) && new Set(none.flatMap(names)).size === 10, "全部要避開時要放寬，照樣抽滿不重複", [what, none.map(names)]);
    const some = batches(c, lock, 1, null, mini(eight, lib(pairsOf("甲", "丙丁戊己庚辛").join(" "))));
    ok(names(some[0]).length === 5 && names(some[0]).filter((nm) => nm.includes("乙")).length === 2, "能用的名字不夠時要先用完，再放寬補滿", [what, names(some[0])]);
    const m = memory(); // 還有 6 個能用：看完一輪要重新起算，不能改給要避開的
    const words = pairsOf("甲", "戊己庚辛");
    const loop = batches(c, lock, 4, m, mini(eight, lib(words.join(" "))));
    ok(loop.every((b) => b.chosen.length === 5 && !names(b).some((nm) => words.includes(nm))) && loop.some((b) => b.exhausted), "還有名字能用時不能放寬", [what, loop.map(names)]);
  });

  // 女生結尾：只有選女、放在最後一字、又不是固定字時 ×0.2
  const soft = mini([["甲", 5, ["智慧"]], ["乙", 5, ["智慧"]], ["丙", 5, ["智慧"]]], Object.assign(lib(""), { avoidNames: { sounds: [], words: [], otherReadings: {}, femaleEndings: ["乙"] } }));
  const firstName = (o, lock, f) => { let n = 0; for (let i = 0; i < 6000; i++) n += f(names(soft.pickNames(cond(o), lock || noLock, memory()))[0]) ? 1 / 6000 : 0; return n; };
  const ends = (nm) => nm[1] === "乙";
  near(firstName({ gender: "female" }, null, ends), 0.4 / 4.4, "女生結尾要 ×0.2");
  near(firstName({ gender: "female" }, null, (nm) => nm[0] === "乙"), 2 / 4.4, "女生結尾的字放第一字不受影響");
  near(firstName({ gender: "male" }, null, ends), 1 / 3, "男生不受女生結尾影響");
  near(firstName({}, null, ends), 1 / 3, "不限性別不受女生結尾影響");
  near(firstName({ gender: "female" }, { surname: null, given: { char: "乙", pos: null } }, ends), 1 / 2, "鎖定的字不受女生結尾影響");
  near(firstName({ gender: "female", useGenerationChar: true, generationChar: "乙" }, null, ends), 1 / 2, "字輩不受女生結尾影響");
  near(firstName({ gender: "female", useGenerationChar: true, generationChar: "甲" }, null, ends), 0.2 / 3.2, "有字輩時另一個字仍適用女生結尾");
  near(firstName({ gender: "female", nameLength: 1 }, null, (nm) => nm === "乙"), 0.2 / 2.2, "單字名也適用女生結尾");
  near(firstName({ gender: "female", nameLength: 1, meaningOrder: ["智慧"] }, null, (nm) => nm === "乙"), 0.2 / 2.2, "單字名也適用女生結尾");

  // 真的字庫：和拿掉女生結尾清單的版本比
  const without = createBabyCore(BASE, Object.assign({}, EXTRA, { avoidNames: Object.assign({}, AVOID, { femaleEndings: [] }) }), NG);
  const rateOf = (gender, useCore) => {
    const all = ["勇敢", "堅毅", "富貴", "善良"].flatMap((t) => sample(cond({ gender, meaningOrder: [t] }), 20, useCore)).flatMap(names);
    return all.filter((nm) => "力勁奮銳廷德霖佑祐".includes(nm[1])).length / all.length;
  };
  const [on, off] = [rateOf("female"), rateOf("female", without)];
  ok(on > 0 && on < off * 0.5, "女生結尾的字要明顯變少但仍抽得到", [on, off]);
  ["male", "unisex"].forEach((gender) => {
    const from = seed;
    const a = rateOf(gender);
    seed = from;
    ok(a === rateOf(gender, without), "男生、不限性別不受女生結尾影響", gender);
  });
  if (SHOW) console.log("女生結尾 9 字：" + (off * 100).toFixed(1) + "% → " + (on * 100).toFixed(1) + "%");
}

// ---------- 頁面示範卡：字義和字庫相同，而且在標示的條件下抽得到 ----------
{
  const demos = read("baby-name", "index.html").split('<p class="hero-demo-label">').slice(1);
  let cards = 0;
  demos.forEach((block) => {
    const label = block.slice(0, block.indexOf("</p>"));
    const order = (label.match(/(?:依序選|寓意選)([「」\u4e00-\u9fff]+)/) || ["", ""])[1].match(/[\u4e00-\u9fff]+/g) || [];
    const zodiac = EXTRA.zodiacs.find((z) => label.includes("生肖" + z.label[0]));
    const c = cond({ gender: label.includes("女") ? "female" : label.includes("男") ? "male" : "unisex", meaningOrder: order, zodiacId: zodiac ? zodiac.id : "", birthMonth: (label.match(/月份 (\d+) 月/) || [])[1] || "" });
    const gen = (label.match(/固定字輩「(.)」/) || [])[1];
    if (gen) Object.assign(c, { useGenerationChar: true, generationChar: gen });
    block.split(/<div class="candidate-name"[^>]*>/).slice(1).forEach((card) => {
      cards += 1;
      const lines = card.match(/candidate-meaning">(.*?)<\/div>/)[1].split("<br>");
      const chars = lines.map((l) => l[0]);
      lines.forEach((l) => ok(l === l[0] + "：" + info(l[0]).meaning, "示範卡字義和字庫不同", l));
      const tags = Array.from(card.matchAll(/candidate-tag">([^<]+)</g), (x) => x[1]);
      ok(tags.join() === Array.from(new Set(chars.flatMap((ch) => info(ch).tags))).join(), "示範卡標籤和字庫不同", [chars, tags]);
      ok(card.slice(1, 3) === chars.join(""), "示範卡名字和字義對不上", chars);
      let hit = !gen && candidates(c).has(chars.join(""));
      for (let i = 0; gen && !hit && i < 400; i++) hit = names(core.pickNames(c, noLock, memory())).includes(chars.join(""));
      ok(!avoided(chars.join("")), "示範卡的名字在避開清單裡", chars.join(""));
      ok(hit, "示範卡的名字在標示條件下抽不到", [label, chars.join("")]);
    });
  });
  ok(cards >= 4, "示範卡數量", cards);
}

luckRatios.then((other) => {
  checks += other.checks;
  failures += other.failures;
  console.log((failures ? "共 " + failures + " 項不符" : "全部通過") + "，檢查 " + checks + " 項");
  process.exitCode = failures ? 1 : 0; // 不用 process.exit，另一個執行緒印的字才來得及出來
});
