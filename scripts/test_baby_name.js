/*
  寶寶取名的抽字測試（2026-12-25）。
  用法（從專案根目錄執行，需要 Node.js，幾秒內跑完）：
    node scripts/test_baby_name.js          全部通過才會印「全部通過」
    node scripts/test_baby_name.js --show   另外印出每個「性別 × 寓意」連抽 10 次的用字統計
  做法：抽出 js/baby-name.js 的 BABY-CORE（不碰網頁）與 js/shared.js 直接執行。
  權重、減半、放寬順序這些用自編的小字庫檢查，才算得出確切的預期值；其餘用真的字庫。
  亂數固定種子，每次結果相同。任何一項不符就印「不符：」並以結束碼 1 結束。
*/
const fs = require("fs");
const path = require("path");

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

// 自編小字庫：[字, 常用度, 寓意, 拼音]
const mini = (list, extra) => createBabyCore({ chars: list.map(([char, popularity, tags, pinyin]) => ({ char, popularity, tags, pinyin: pinyin || char, gender: "neutral", meaning: "" })) }, extra || EXTRA, NG);

// 真的字庫裡，某個條件下應該收進候選的組合（全部列出來逐一比對）
function candidates(c) {
  const pool = core.candidatePool(c).map((x) => x.char);
  const fit = new Map(pool.map((ch) => [ch, core.fitScore(ch, c)]));
  const layers = new Map();
  pool.forEach((a) => pool.forEach((b) => {
    if (!plainPair(a, b)) return;
    const s = fit.get(a) + fit.get(b);
    if (!layers.has(s)) layers.set(s, new Set());
    layers.get(s).add(a + b);
  }));
  const all = new Map();
  let lowest = null;
  for (const s of Array.from(layers.keys()).sort((x, y) => y - x)) {
    layers.get(s).forEach((k) => all.set(k, s));
    lowest = s;
    if (all.size >= 600) break;
  }
  return { all, lowest };
}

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
  ok(BASE.chars.filter((c) => c.tags.length === 0).length < 60, "沒有寓意的字變多了，寶寶取名抽不到這些字", BASE.chars.filter((c) => c.tags.length === 0).length);
  ok(BASE._meta.tagCategories.every((t) => src.includes('{ key: "' + t + '", label: "' + t + '" }')), "頁面的寓意選項和字庫不同");
  ok(core.candidatePool(cond({})).length === BASE.chars.filter((c) => c.tags.length > 0).length, "沒有寓意的字不能進寶寶取名候選");
  Object.keys(EXTRA.charRadicalGroups).forEach((ch) => ok(seen.has(ch), "生肖部首表有字庫沒有的字", ch));
}

// ---------- 規則 1：符合程度與分層 ----------
{
  const t = mini([["甲", 5, ["智慧"]], ["乙", 1, ["智慧", "美麗"]], ["丙", 3, ["平安"]]]);
  const c = cond({ meaningOrder: ["智慧", "美麗", "平安"] });
  ok(JSON.stringify(["甲", "乙", "丙"].map((x) => t.fitScore(x, c))) === "[3,5,1]", "符合程度要等於寓意權重，不含常用度", ["甲", "乙", "丙"].map((x) => t.fitScore(x, c)));
  const dragon = EXTRA.zodiacs.find((z) => z.id === "dragon" || z.label.includes("龍"));
  const tiger = EXTRA.zodiacs.find((z) => z.label.includes("虎"));
  const near2 = (ch, o, want, what) => ok(Math.abs(core.luckOdds(ch, cond(o)) - want) < 1e-9, what, [ch, core.luckOdds(ch, cond(o))]);
  near2("澄", {}, 1, "沒選生肖月份時倍率是 1");
  near2("澄", { zodiacId: dragon.id }, 3, "生肖偏好的部首要 ×3");
  near2("銘", { zodiacId: tiger.id }, 1 / 3, "生肖避開的部首要 ×1/3");
  near2("菁", { birthMonth: "6" }, 1.5, "月份意象相符要 ×1.5");
  ok(core.fitScore("澄", cond({ zodiacId: dragon.id, birthMonth: "9" })) === 0, "生肖與月份不能影響分層");

  [cond({ gender: "female", meaningOrder: ["勇敢"] }), cond({ gender: "male", meaningOrder: ["平安"] }),
    cond({ gender: "female", meaningOrder: ["智慧", "美麗", "平安"] }), cond({ gender: "male", zodiacId: dragon.id }),
    cond({ gender: "female", birthMonth: "6" }), cond({ gender: "male", meaningOrder: ["平安", "健康"], zodiacId: dragon.id, birthMonth: "3" })].forEach((c2) => {
    const want = candidates(c2);
    let atLowest = 0;
    for (let i = 0; i < 60; i++) {
      batches(c2, null, 5).forEach((b) => names(b).forEach((nm) => {
        ok(want.all.has(nm), "抽到不在候選層裡的名字", [c2.gender, c2.meaningOrder, nm]);
        if (want.all.get(nm) === want.lowest) atLowest += 1;
      }));
    }
    ok(atLowest > 0, "沒收滿 600 個就停了（最後一層都沒抽到）", c2.meaningOrder);
  });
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

  // 真的字庫：選了生肖或月份，加分字變多、扣分字變少但仍抽得到
  const ratio = (o) => {
    const zodiac = EXTRA.zodiacs.find((z) => z.id === (o.zodiacId || o.look));
    const c = cond(Object.assign({}, o, { look: undefined }));
    const inGroup = (ch, list) => (EXTRA.charRadicalGroups[ch] || []).some((g) => list.includes(g));
    let all = 0; let good = 0; let bad = 0; let month = 0;
    // 雙字名沒選寓意時每批要看幾十萬個組合，次數少一點，不然測試太久
    for (let i = 0; i < (c.nameLength === 2 && !c.meaningOrder.length ? 12 : 30); i++) {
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
  // 小字庫總共不到 600 個組合，會一開始就收進全部層：好組合有 5×4＝20 個
  const m = memory();
  const first = batches(c, null, 4, m, t);
  ok(first.every((b) => b.chosen.length === 5 && !b.exhausted), "抽不滿時要放寬同批不重複來補滿", first.map(names));
  ok(first.every((b) => new Set(names(b).slice(0, 2).join("")).size === 4), "還能不重複用字時不該先放寬", first.slice(0, 1).map(names));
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
    block.split('<div class="candidate-name">').slice(1).forEach((card) => {
      cards += 1;
      const lines = card.match(/candidate-meaning">(.*?)<\/div>/)[1].split("<br>");
      const chars = lines.map((l) => l[0]);
      lines.forEach((l) => ok(l === l[0] + "：" + info(l[0]).meaning, "示範卡字義和字庫不同", l));
      const tags = Array.from(card.matchAll(/candidate-tag">([^<]+)</g), (x) => x[1]);
      ok(tags.join() === Array.from(new Set(chars.flatMap((ch) => info(ch).tags))).join(), "示範卡標籤和字庫不同", [chars, tags]);
      ok(card.slice(1, 3) === chars.join(""), "示範卡名字和字義對不上", chars);
      let hit = !gen && candidates(c).all.has(chars.join(""));
      for (let i = 0; gen && !hit && i < 400; i++) hit = names(core.pickNames(c, noLock, memory())).includes(chars.join(""));
      ok(hit, "示範卡的名字在標示條件下抽不到", [label, chars.join("")]);
    });
  });
  ok(cards >= 4, "示範卡數量", cards);
}

console.log((failures ? "共 " + failures + " 項不符" : "全部通過") + "，檢查 " + checks + " 項");
process.exit(failures ? 1 : 0);
