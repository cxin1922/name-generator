/*
  小說取名的抽名字測試：漢字類（古風武俠、現代都市、校園青春、懸疑驚悚）與姓名庫類（西方奇幻、日系輕小說、科幻）（2026-12-25）。
  用法（從專案根目錄執行，需要 Node.js，約 4 到 5 分鐘跑完）：
    node scripts/test_novel_name.js          全部通過才會印「全部通過」
    node scripts/test_novel_name.js --show   另外印出每個「性別 × 氣質或性格」連抽 10 次的用字統計
  做法：抽出 js/novel-name.js 的 NOVEL-CORE（不碰網頁）與 js/shared.js 直接執行，寫法同 test_baby_name.js。
  姓名庫類在後面，同樣抽出 POOL-CORE 執行：先是科幻，再來是西方奇幻與日系輕小說。資料會增減，所以不寫死名字數量。
  權重、減半、放寬順序這些用自編的小字庫檢查，才算得出確切的預期值；其餘用真的字庫。
  亂數固定種子，每次結果相同。任何一項不符就印「不符：」並以結束碼 1 結束。
*/
const fs = require("fs");
const path = require("path");

const ROOT = path.dirname(__dirname);
const read = (...f) => fs.readFileSync(path.join(ROOT, ...f), "utf8").replace(/\r\n/g, "\n");
const src = read("js", "novel-name.js");
const from = src.indexOf("// ===== NOVEL-CORE:START");
const to = src.indexOf("// ===== NOVEL-CORE:END");
if (from < 0 || to < 0) throw new Error("找不到 NOVEL-CORE 標記");
const createNovelCore = new Function(src.slice(from, to) + "\nreturn createNovelCore;")();
const poolEnd = src.indexOf("// ===== POOL-CORE:END");
if (poolEnd < to) throw new Error("找不到 POOL-CORE 標記，或它不在 NOVEL-CORE 後面");
const createPoolCore = new Function(src.slice(from, poolEnd) + "\nreturn createPoolCore;")(); // 兩段一起執行，POOL-CORE 會用到 NOVEL-CORE 的情感取向分數
const page = { addEventListener() {} };
const NG = new Function("window", "document", "localStorage", "sessionStorage", read("js", "shared.js") + "\nreturn NG;")(page, page, {}, {});
const BASE = JSON.parse(read("data", "chars-base.json"));
const PERSONALITIES = JSON.parse(read("data", "novel-extra-gufeng.json")).personalities;
const QUALITIES = Array.from(src.matchAll(/\{ id: "(\w+)", byStyle: \{([^}]+)\}/g), (m) => ({ id: m[1], labels: Array.from(m[2].matchAll(/"([^"]+)"/g), (x) => x[1]) }));
const SCIFI = JSON.parse(read("data", "novel-scifi.json"));
const POOLS = { fantasy: JSON.parse(read("data", "novel-fantasy.json")), japanese: JSON.parse(read("data", "novel-japanese.json")) };
const core = createNovelCore(BASE, NG);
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
const near = (got, want, what) => ok(Math.abs((got || 0) - want) < 0.025, what, { 實際: +(got || 0).toFixed(3), 預期: +want.toFixed(3) });
const same = (got, want, what) => ok(JSON.stringify(got) === JSON.stringify(want), what, { 實際: got, 預期: want });

const cond = (o) => Object.assign({ gender: "unisex", orientation: "", qualities: [], personalities: [], excludeChars: [] }, o);
const memory = () => ({ seen: new Set(), charUses: new Map() });
const noLock = { surname: null, given: null };
const lockOf = (char, pos) => ({ surname: null, given: { char, pos: pos === undefined ? null : pos } });
const names = (r) => r.chosen.map((c) => c.chars.join(""));
function batches(c, locks, count, mem, useCore) {
  const m = mem || memory();
  return Array.from({ length: count }, () => (useCore || core).pickNames(c, locks || noLock, m));
}
const info = (ch) => core.charInfo(ch);
const hits = (ch, c) => c.qualities.filter((q) => info(ch).qualityTags.includes(q)).length + c.personalities.filter((p) => info(ch).personalityTags.includes(p)).length;
const goodPair = (a, b) => a !== b && Math.max(info(a).popularity, info(b).popularity) >= 3 && info(a).pinyin !== info(b).pinyin;
const label = (c) => [c.gender].concat(c.qualities, c.personalities, c.orientation || []).join(" ");

// 自編小字庫：[字, 常用度, 是否符合條件, 性別, 拼音]。條件用 FIT。
const FIT = cond({ qualities: ["q"] });
const mini = (list) => createNovelCore({ chars: list.map(([char, popularity, fit, gender, pinyin]) => ({ char, popularity, gender: gender || "neutral", pinyin: pinyin || char, qualityTags: fit ? ["q"] : [], personalityTags: [], tags: [], meaning: "" })) }, NG);

// 性別條件：該性別加中性；女生選了江湖俠客（fierce_bold）時另外開放 9 個男字（清單寫死在這裡，和程式各寫一份才驗得出來）
const FIERCE = "fierce_bold";
const OPENED = Array.from("烈翔馳騁翱毅燃躍驍");
const genderOk = (x, c) => c.gender === "unisex" || [c.gender, "neutral"].includes(x.gender) || (c.gender === "female" && c.qualities.includes(FIERCE) && OPENED.includes(x.char));

// 主氣質：依序是精明權謀、女生的江湖俠客、理性推理、男生的少年心性，取第一個符合的。有主氣質時改用混搭的抽法。
const SCHEME = "cunning_scheming";
const RATIONAL = "rational_precise";
const YOUTH = "innocent_young";
const leadOf = (c) => (c.qualities.includes(SCHEME) ? SCHEME : c.gender === "female" && c.qualities.includes(FIERCE) ? FIERCE : c.qualities.includes(RATIONAL) ? RATIONAL : c.gender === "male" && c.qualities.includes(YOUTH) ? YOUTH : "");
const avoidOf = (name) => new Function(src.match(new RegExp("const " + name + " = [\\s\\S]*?;\\n"))[0] + "return " + name + ";")();
const AVOIDS = { [SCHEME]: avoidOf("SCHEME_AVOID"), [FIERCE]: avoidOf("FIERCE_AVOID"), [RATIONAL]: avoidOf("RATIONAL_AVOID"), [YOUTH]: avoidOf("YOUTH_AVOID") };
const ABSTRACT = Array.from("理識慎擇縝籌序緯律紀方程銳研諳範準循觀鑑棋周綜詮銓犀謹"); // 理性推理：兩個字都在這組就不出（和程式各寫一份）
// 少年心性的位置限制（和程式各寫一份）：不放第一字、不放最後一字；fixed 是使用者固定的字，不受限制
const NOT_FIRST = "雀果淨笑晴鹿葵童晶真然強平";
const NOT_LAST = "雀果淨笑晴子以亦士品";
const NEVER = Array.from(NOT_FIRST).filter((ch) => NOT_LAST.includes(ch));
const misplaced = (nm, fixed) => (nm.length === 1 ? nm !== fixed && NEVER.includes(nm) : (nm[0] !== fixed && NOT_FIRST.includes(nm[0])) || (nm[1] !== fixed && NOT_LAST.includes(nm[1])));
const isAvoided = (lead, nm) => AVOIDS[lead].has(nm) || (lead === RATIONAL && Array.from(nm).every((ch) => ABSTRACT.includes(ch))) || (lead === YOUTH && misplaced(nm));
const AVOID = AVOIDS[SCHEME];
// 市井百姓不是主氣質，只多了規則：避開清單不分性別；位置限制只限女生（和程式各寫一份），fixed 是使用者固定的字，不受限制
const FOLK = "folk_grassroots";
const FOLK_AVOID = avoidOf("FOLK_AVOID");
const FOLK_FIRST = "開渠常庸花葉楊林和";
const FOLK_LAST = "開渠常庸水";
const FOLK_NEVER = "開渠常庸";
const folkMisplaced = (nm, fixed) => (nm.length === 1 ? nm !== fixed && FOLK_NEVER.includes(nm) : (nm[0] !== fixed && FOLK_FIRST.includes(nm[0])) || (nm[1] !== fixed && FOLK_LAST.includes(nm[1])));
const isFolkBarred = (nm, c, fixed) => c.qualities.includes(FOLK) && (FOLK_AVOID.has(nm) || (c.gender === "female" && folkMisplaced(nm, fixed)));
const isLead = (ch, lead) => info(ch).qualityTags.includes(lead);
const isCommonFor = (ch, lead) => !isLead(ch, lead) && info(ch).tags.length > 0 && info(ch).popularity >= 4;
const isScheme = (ch) => isLead(ch, SCHEME);
const isCommon = (ch) => isCommonFor(ch, SCHEME);
// 有主氣質時應該收進候選的組合：名字 -> 還缺幾項其他選了的條件（兩個字合起來算）
const missingOf = (nm, c) => c.qualities.concat(c.personalities).filter((t) => t !== leadOf(c) && !Array.from(nm).some((ch) => info(ch).qualityTags.concat(info(ch).personalityTags).includes(t))).length;
function leadPairs(c) {
  const lead = leadOf(c);
  const pool = BASE.chars.filter((x) => genderOk(x, c) && !c.excludeChars.includes(x.char)).map((x) => x.char);
  const all = new Map();
  const mixed = (a, b) => isLead(a, lead) && info(a).popularity >= 2 && isCommonFor(b, lead);
  const strong = pool.filter((ch) => isLead(ch, lead));
  const add = (a, b) => { if (!isAvoided(lead, a + b) && !isFolkBarred(a + b, c) && info(a).pinyin !== info(b).pinyin && (mixed(a, b) || mixed(b, a) || (isLead(a, lead) && isLead(b, lead) && goodPair(a, b)))) all.set(a + b, missingOf(a + b, c)); };
  strong.forEach((a) => pool.forEach((b) => { add(a, b); add(b, a); }));
  return all;
}

// 真的字庫裡，某個條件下應該收進候選的組合（全部列出來逐一比對）。有主氣質時只列其他條件全部涵蓋的。
function candidates(c) {
  if (leadOf(c)) return { all: new Map(Array.from(leadPairs(c)).filter(([, missing]) => missing === 0)), lowest: 0 };
  const pool = BASE.chars.filter((x) => genderOk(x, c) && !c.excludeChars.includes(x.char)).map((x) => x.char);
  const layers = new Map();
  pool.forEach((a) => pool.forEach((b) => {
    if (!goodPair(a, b) || isFolkBarred(a + b, c)) return;
    const s = hits(a, c) + hits(b, c);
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

// ---------- 選項與字庫標籤對得上 ----------
{
  ok(QUALITIES.length === 8 && PERSONALITIES.length === 16, "氣質要 8 種、性格要 16 種", [QUALITIES.length, PERSONALITIES.length]);
  const q = QUALITIES.map((x) => x.id);
  const p = PERSONALITIES.map((x) => x.id);
  BASE.chars.forEach((c) => ok(c.qualityTags.every((t) => q.includes(t)) && c.personalityTags.every((t) => p.includes(t)), "字庫有頁面選不到的氣質或性格標籤", c.char));
}

// ---------- 規則 1、2：候選字、符合程度與分層 ----------
{
  same(["澈", "雅", "雲"].map((ch) => core.fitScore(ch, cond({ gender: "male", orientation: "danmei", qualities: ["rational_precise", "scholarly", "noble_elegant"], personalities: ["zheng_zhi"] }))),
    [2, 2, 0], "符合程度要等於命中的氣質與性格數，不含常用度、性別與情感取向");
  [["male", ["cunning_scheming"], []], ["female", ["mysterious_dark"], []], ["male", ["fierce_bold"], ["ba_qi"]], ["female", ["innocent_young"], ["huo_po", "wen_rou"]],
    ["unisex", ["rational_precise"], ["jiao_xia"]], ["unisex", ["fierce_bold"], []], ["female", ["fierce_bold"], []], ["female", ["fierce_bold"], ["jian_yi"]], ["female", ["scholarly"], ["leng_yan"]]].forEach(([gender, qualities, personalities]) => {
    const c = cond({ gender, qualities, personalities });
    const want = candidates(c);
    let atLowest = 0;
    for (let i = 0; i < 40; i++) {
      batches(c, null, 5).forEach((b) => names(b).forEach((nm) => {
        ok(want.all.has(nm), "抽到不在候選層裡的名字", [label(c), nm]);
        if (want.all.get(nm) === want.lowest) atLowest += 1;
      }));
    }
    ok(atLowest > 0, "沒收滿 600 個就停了（最後一層都沒抽到）", label(c));
  });
}

// ---------- 江湖俠客（fierce_bold）：可用字數、只給女生這個氣質開放的男字、只給小說的新字 ----------
{
  const saved = seed; // 這一段抽完還原亂數，後面各段的亂數序列不受影響
  const pool = (gender, qualities, personalities) => core.candidatePool(cond({ gender, qualities: qualities || [], personalities: personalities || [] }));
  const fierce = (gender) => pool(gender, [FIERCE]).filter((x) => x.qualityTags.includes(FIERCE)).length;
  same([fierce("female"), fierce("male"), fierce("unisex")], [49, 117, 120], "江湖俠客：女、男、不限性別的可用字數");
  ok(OPENED.length === 9 && OPENED.every((ch) => info(ch).gender === "male" && info(ch).qualityTags.includes(FIERCE)), "江湖俠客：開放的字在字庫裡要是帶這個標籤的男字");

  // 女生：沒選江湖俠客時一個都不能有（只選性格也一樣），選了就剛好多這 9 個；男生與不限性別只看字庫的 gender
  const plainPool = (gender) => BASE.chars.filter((x) => gender === "unisex" || [gender, "neutral"].includes(x.gender)).map((x) => x.char);
  const chars = (list) => list.map((x) => x.char);
  [[[], []]].concat(QUALITIES.map((q) => [[q.id], []]), PERSONALITIES.map((p) => [[], [p.id]]), [[[FIERCE, SCHEME], []], [["scholarly", SCHEME], []]]).forEach(([q, p]) => {
    ["male", "unisex"].forEach((gender) => same(chars(pool(gender, q, p)), plainPool(gender), "江湖俠客：男生與不限性別的候選不能變"));
    const want = new Set(plainPool("female").concat(q.includes(FIERCE) ? OPENED : []));
    const got = chars(pool("female", q, p));
    ok(got.length === want.size && got.every((ch) => want.has(ch)), "江湖俠客：開放的男字只能在女生選了這個氣質時出現", [q, p]);
  });
  const drawn = (q, orientation) => new Set(batches(cond({ gender: "female", qualities: q, orientation: orientation || "" }), null, 60).flatMap(names).join(""));
  ["", "yanqing", "danmei", "baihe"].forEach((o) => { const d = drawn([FIERCE], o); ok(OPENED.some((ch) => d.has(ch)), "江湖俠客：開放的字要抽得到", o); });
  ok(!OPENED.some((ch) => drawn(["scholarly"]).has(ch)), "江湖俠客：文靜書卷的女生不能抽到開放的字");
  ok(OPENED.some((ch) => drawn([FIERCE, SCHEME]).has(ch)), "江湖俠客：同時選精明權謀時也抽得到開放的字");
  ok(!core.candidatePool(cond({ gender: "female", qualities: [FIERCE], excludeChars: ["烈"] })).some((x) => x.char === "烈"), "江湖俠客：開放的字也要能排除");

  // 俠、傲和多數字搭起來不自然，不開放給女生；男生照常可用
  QUALITIES.forEach((q) => ok(!pool("female", [q.id]).some((x) => "俠傲".includes(x.char)), "江湖俠客：女生不能出現俠、傲", q.id));
  ok(!["俠", "傲"].some((ch) => drawn([FIERCE]).has(ch)), "江湖俠客：女生抽到俠或傲");
  ok(["俠", "傲"].every((ch) => pool("male", [FIERCE]).some((x) => x.char === ch)), "江湖俠客：男生要保留俠、傲");

  // 寶寶取名只收有寓意的字：7 個新字只給小說，另外 4 個寶寶也能用
  const babySrc = read("js", "baby-name.js");
  const baby = new Function(babySrc.slice(babySrc.indexOf("// ===== BABY-CORE:START"), babySrc.indexOf("// ===== BABY-CORE:END")) + "\nreturn createBabyCore;")()(BASE, JSON.parse(read("data", "baby-extra.json")), NG);
  const babyPool = (gender) => chars(baby.candidatePool({ gender, meaningOrder: [], excludeChars: [] }));
  same(["male", "female", "unisex"].map((g) => Array.from("颯隼鉞迅焰熾纓驍越焱屹").filter((ch) => babyPool(g).includes(ch)).join("")), ["驍越焱屹", "越焱屹", "驍越焱屹"], "寶寶取名能用的新字：男、女、不限性別");
  seed = saved;
}

// ---------- 規則 3、5：權重、減半、情感取向倍率 ----------
{
  const key = (a, b) => [a, b].sort().join("");
  const share = (t, c, uses) => {
    const got = {};
    for (let i = 0; i < 6000; i++) {
      const m = memory();
      (uses || []).forEach(([k, v]) => m.charUses.set(k, v));
      const k = key(...names(t.pickNames(c, noLock, m))[0]);
      got[k] = (got[k] || 0) + 1 / 6000;
    }
    return got;
  };
  const t = mini([["甲", 5, 1], ["乙", 4, 1], ["丙", 2, 1]]);
  let got = share(t, FIT); // 20、10、8
  near(got[key("甲", "乙")], 20 / 38, "權重要是兩字常用度相乘");
  near(got[key("乙", "丙")], 8 / 38, "權重要是兩字常用度相乘");
  got = share(t, FIT, [["甲", 2]]); // 甲出現過 2 次：5、2.5、8
  near(got[key("甲", "乙")], 5 / 15.5, "出現過的字每次要減半");
  near(got[key("乙", "丙")], 8 / 15.5, "出現過的字每次要減半");

  const o = mini([["男", 3, 1, "male"], ["中", 3, 1], ["女", 3, 1, "female"]]);
  const odds = (orientation) => share(o, Object.assign({}, FIT, { orientation }));
  got = odds("danmei"); // 男中 3、男女 1、中女 1/3
  near(got[key("男", "中")], 9 / 13, "耽美要偏男生字");
  near(got[key("中", "女")], 1 / 13, "耽美要偏男生字");
  got = odds("baihe");
  near(got[key("中", "女")], 9 / 13, "百合要偏女生字");
  near(got[key("男", "中")], 1 / 13, "百合要偏女生字");
  got = odds("yanqing");
  near(got[key("男", "女")], 1 / 3, "言情不能偏任何性別");
  near(got[key("男", "中")], 1 / 3, "言情不能偏任何性別");

  // 真的字庫：方向正確，另一種性別的字變少但仍抽得到；也不能影響分層
  const ratio = (orientation, qualities) => {
    const n = { male: 0, neutral: 0, female: 0 };
    const c = cond({ orientation, qualities });
    const want = candidates(cond({ qualities })).all;
    for (let i = 0; i < 20; i++) {
      batches(c, null, 10).forEach((b) => names(b).forEach((nm) => {
        ok(want.has(nm), "情感取向不能改變候選範圍", [orientation, nm]);
        Array.from(nm).forEach((ch) => { n[info(ch).gender] += 1 / 2000; });
      }));
    }
    return n;
  };
  [["scholarly"], ["noble_elegant"]].forEach((q) => {
    const off = ratio("", q); const danmei = ratio("danmei", q); const baihe = ratio("baihe", q); const yanqing = ratio("yanqing", q);
    ok(danmei.male > off.male * 1.3 && danmei.female < off.female * 0.7 && danmei.female > 0, "耽美選不限性別時要偏男生字", [q, off, danmei]);
    ok(baihe.female > off.female * 1.3 && baihe.male < off.male * 0.7 && baihe.male > 0, "百合選不限性別時要偏女生字", [q, off, baihe]);
    ok(Math.abs(yanqing.male - off.male) < 0.05 && Math.abs(yanqing.female - off.female) < 0.05, "言情不能改變性別比例", [q, off, yanqing]);
    if (SHOW) console.log("情感取向 " + q[0] + " 男生字／女生字：" + Object.entries({ 不限: off, 言情: yanqing, 耽美: danmei, 百合: baihe }).map(([k, v]) => k + " " + (v.male * 100).toFixed(0) + "%／" + (v.female * 100).toFixed(0) + "%").join("，"));
  });

  const m = memory();
  const count = {};
  batches(cond({ gender: "male", qualities: ["scholarly"] }), null, 3, m).forEach((b) => b.chosen.forEach((x) => x.chars.forEach((ch) => { count[ch] = (count[ch] || 0) + 1; })));
  ok(Object.keys(count).every((ch) => m.charUses.get(ch) === count[ch]) && m.charUses.size === Object.keys(count).length, "字的出現次數記錄不對");
  ok(/function resetForm\(\)[\s\S]*?charUses\.clear\(\)[\s\S]*?\n  }\n/.test(src), "全部清空要清掉字的出現次數");
}

// ---------- 規則 1、3、4 與用字變化：所有「性別 × 氣質」「性別 × 性格」連抽 10 次 ----------
// 門檻 [至少幾個不同的字, 單一字最多幾次]：換 200 組亂數看最差的情況，再放寬一點。
// NARROW 是符合的字比較少的條件，每批都從同一小群字裡抽，另訂門檻。
const NARROW = {
  male: ["rational_precise", "innocent_young", "chun_zhen", "shen_mi", "qing_xiu", "gao_leng", "ba_qi"],
  female: ["rational_precise", "hao_mai", "jian_yi", "leng_yan", "shen_mi", "gao_leng"],
  unisex: ["rational_precise", "mysterious_dark", "leng_yan", "shen_mi", "gao_leng", "ba_qi"],
};
const limitOf = (gender, key) => (key === "" ? [90, 4] : NARROW[gender].includes(key) ? [23, 9] : [48, 11]);
["male", "female", "unisex"].forEach((gender) => [["", ""]].concat(QUALITIES.map((q) => [q.id, ""]), PERSONALITIES.map((p) => ["", p.id])).forEach(([q, p]) => {
  const c = cond({ gender, qualities: q ? [q] : [], personalities: p ? [p] : [] });
  const count = {};
  const all = new Set();
  batches(c, null, 10).forEach((b) => {
    const where = [label(c), names(b)];
    ok(b.chosen.length === 5 && !b.exhausted, "每批要有 5 個名字", where);
    ok(new Set(names(b).join("")).size === 10, "同一批不能重複用字，而且都是雙字名", where);
    b.chosen.forEach((x) => {
      ok(!all.has(x.chars.join("")), "看過的名字又出現", where);
      all.add(x.chars.join(""));
      ok(goodPair(x.chars[0], x.chars[1]), "常用度或同音不符規則", where);
      ok(x.chars.every((ch) => genderOk(info(ch), c)), "性別不符", where);
      ok(!(q || p) || x.chars.some((ch) => hits(ch, c) > 0), "有選條件時至少一個字要符合", where);
      ok(q !== FIERCE || gender === "female" || x.chars.every((ch) => hits(ch, c) > 0), "江湖俠客：男生與不限性別不混搭，兩個字都要符合", where);
      x.chars.forEach((ch) => { count[ch] = (count[ch] || 0) + 1; });
    });
  });
  const kinds = Object.keys(count).length;
  const most = Math.max(...Object.values(count));
  const [min, max] = limitOf(gender, q || p);
  ok(kinds >= min, "連抽 10 次的不同字數太少", [label(c), kinds]);
  ok(most <= max, "連抽 10 次單一字出現太多次", [label(c), most]);
  if (SHOW) console.log(label(c) + "：" + kinds + " 個不同的字，單一字最多 " + most + " 次");
}));

// ---------- 混搭的抽法（精明權謀、女生的江湖俠客、理性推理、男生的少年心性）：一個主氣質的字配常見字為主，涵蓋越多其他條件的越先出 ----------
{
  // 真的字庫：每個名字都要合規則，而且前面沒有更符合、又不重複用字的名字可以抽
  const others = QUALITIES.map((q) => [[q.id], []]).filter(([[q]]) => q !== SCHEME).concat(PERSONALITIES.map((p) => [[], [p.id]]));
  const two = [[["noble_elegant"], ["gao_leng"]], [[], ["ba_qi", "du_she"]], [["folk_grassroots", "fierce_bold"], []], [[], ["hao_mai", "du_she", "yin_yu"]]];
  [["male", SCHEME], ["female", SCHEME], ["unisex", SCHEME], ["female", FIERCE], ["male", RATIONAL], ["female", RATIONAL], ["unisex", RATIONAL], ["male", YOUTH]].forEach(([gender, lead]) => [[[], []]].concat(others, two).filter(([q]) => !q.includes(lead)).forEach(([qualities, personalities]) => {
    const c = cond({ gender, qualities: [lead].concat(qualities), personalities });
    if (leadOf(c) !== lead) return; // 主氣質會變成別的（例如女生的理性推理加江湖俠客），那個氣質的那一輪已經測過
    const pairs = leadPairs(c);
    const seen = new Set();
    batches(c, null, lead === RATIONAL || lead === YOUTH ? 3 : 6).forEach((b) => {
      const where = [label(c), names(b)];
      ok(b.chosen.length === 5 && !b.exhausted && new Set(names(b).join("")).size === 10, "混搭：每批 5 個雙字名，不重複用字", where);
      const used = new Set();
      names(b).forEach((nm) => {
        ok(pairs.has(nm) && !seen.has(nm), "混搭：名字不合規則，或看過的又出現", [where, nm]);
        const missing = pairs.get(nm);
        let better = "";
        if (missing > 0) pairs.forEach((m, x) => { if (m < missing && !seen.has(x) && !used.has(x[0]) && !used.has(x[1])) better = x; });
        ok(!better, "混搭：還有涵蓋更多條件的名字可以抽", [where, nm, better]);
        seen.add(nm);
        Array.from(nm).forEach((ch) => used.add(ch));
      });
    });
  }));

  // 現成的詞與諧音不好的組合：清單裡都是抽得到的組合（字庫改了標籤要跟著刪），鎖定字也不能抽出來
  AVOID.forEach((nm) => {
    const [a, b] = Array.from(nm);
    ok(nm.length === 2 && BASE.chars.some((x) => x.char === a) && BASE.chars.some((x) => x.char === b) && (isScheme(a) || isScheme(b)), "權謀：避開清單裡有抽不到的組合", nm);
  });
  // 女生的江湖俠客：避開清單裡的組合拿掉清單就抽得到，有清單時不管有沒有鎖定字都抽不出來；清單不能影響男生
  const girl = cond({ gender: "female", qualities: [FIERCE] });
  const boy = cond({ gender: "male", qualities: [FIERCE] });
  const girlPool = core.candidatePool(girl).map((x) => x.char);
  const fits = (a, b) => isLead(a, FIERCE) && (isLead(b, FIERCE) ? goodPair(a, b) : info(a).popularity >= 2 && isCommonFor(b, FIERCE)) && info(a).pinyin !== info(b).pinyin;
  AVOIDS[FIERCE].forEach((nm) => {
    const [a, b] = Array.from(nm);
    ok(nm.length === 2 && girlPool.includes(a) && girlPool.includes(b) && (fits(a, b) || fits(b, a)), "江湖俠客：避開清單裡有抽不到的組合", nm);
  });
  ok(["毅玉", "岱瑜", "飛翔"].every((nm) => AVOIDS[FIERCE].has(nm)) && AVOIDS[FIERCE].size > 100, "江湖俠客：避開清單沒有讀到", AVOIDS[FIERCE].size);
  ["荊", "陽", "毅", "岱", "怡", "子"].forEach((ch) => batches(girl, lockOf(ch), 40).flatMap(names)
    .forEach((nm) => ok(!AVOIDS[FIERCE].has(nm), "江湖俠客：抽到要避開的組合", nm)));
  ok(batches(boy, lockOf("翔"), 60).flatMap(names).some((nm) => AVOIDS[FIERCE].has(nm)), "江湖俠客：避開清單不能影響男生"); // 60 批會把可用的組合抽完，不靠運氣
  ok(AVOID.has("樞棋") && AVOID.has("權謀") && AVOID.size > 100, "權謀：避開清單沒有讀到", AVOID.size);
  ["樞", "深", "默", "棋"].forEach((ch) => batches(cond({ qualities: [SCHEME] }), lockOf(ch), 40).flatMap(names)
    .forEach((nm) => ok(!AVOID.has(nm), "權謀：抽到要避開的組合", nm)));

  // 比例：三分之二是混搭（理性推理是五分之四），主氣質的字前後各半。單選、加性格、加另一個氣質、情感取向都一樣。
  // （兩個權謀字又涵蓋全部條件的組合很少時，同一批用完就只剩混搭，比例會高一些，例如女生加霸氣約四分之三。）
  [cond({ gender: "male" }), cond({ gender: "female" }), cond({ gender: "male", personalities: ["gao_leng"] }), cond({ gender: "female", personalities: ["jiao_xia"] }), cond({ gender: "female", qualities: ["noble_elegant"], orientation: "baihe" })].map((c0) => Object.assign({}, c0, { qualities: [SCHEME].concat(c0.qualities) }))
    .concat(girl, Object.assign({}, girl, { orientation: "baihe" }), Object.assign({}, girl, { personalities: ["jian_yi"] }), Object.assign({}, girl, { personalities: ["hao_mai"] }))
    .concat(["male", "female", "unisex"].map((gender) => cond({ gender, qualities: [RATIONAL] })), cond({ gender: "female", qualities: [RATIONAL], orientation: "baihe" }), cond({ gender: "male", qualities: [RATIONAL], personalities: ["wen_ya"] }), cond({ gender: "male", qualities: [YOUTH] }), cond({ gender: "male", qualities: [YOUTH], personalities: ["huo_po"], orientation: "danmei" })).forEach((c) => {
    const lead = leadOf(c);
    const all = Array.from({ length: lead === YOUTH ? 600 : 300 }, () => batches(c, null, 2).flatMap(names)).flat();
    ok(all.every((nm) => Array.from(nm).some((ch) => isLead(ch, lead))), "混搭：至少要有一個主氣質的字", label(c));
    const mixed = all.filter((nm) => !Array.from(nm).every((ch) => isLead(ch, lead)));
    near(mixed.length / all.length, lead === RATIONAL ? 4 / 5 : 2 / 3, "混搭的比例不對 " + label(c));
    ok(Math.abs(mixed.filter((nm) => isLead(nm[0], lead)).length / mixed.length - 0.5) < 0.04, "混搭時前後位置各半", label(c));
    if (SHOW) console.log(label(c) + "：混搭 " + (mixed.length / all.length * 100).toFixed(1) + "%");
  });

  // 沒有一個俠客字帶文雅書卷，所以女生兩個都選時全部是混搭，而且另一個字一定是文雅書卷
  ok(!BASE.chars.some((x) => isLead(x.char, FIERCE) && x.qualityTags.includes("scholarly")), "江湖俠客：字庫有俠客字帶文雅書卷了，下一項要改");
  batches(Object.assign({}, girl, { qualities: [FIERCE, "scholarly"] }), null, 10).flatMap(names).forEach((nm) =>
    ok(Array.from(nm).filter((ch) => isLead(ch, FIERCE)).length === 1 && Array.from(nm).some((ch) => info(ch).qualityTags.includes("scholarly")), "江湖俠客加文雅書卷：要一個俠客字配一個文雅書卷的字", nm));

  // 自編小字庫：[字, 常用度, 標籤, 有沒有寓意, 拼音]，S 是精明權謀
  const S = SCHEME;
  const lib = (list) => createNovelCore({ chars: list.map(([char, popularity, tags, blessed, pinyin]) => ({ char, popularity, gender: "neutral", pinyin: pinyin || char, qualityTags: tags.filter((t) => t !== "p"), personalityTags: tags.filter((t) => t === "p"), tags: blessed ? ["智慧"] : [], meaning: "" })) }, NG);
  const first = (t, c, locks) => names(t.pickNames(c, locks || noLock, memory()));
  const only = cond({ qualities: [S] });
  const rate = (t, c, f, locks) => { let n = 0; for (let i = 0; i < 6000; i++) if (f(first(t, c, locks)[0])) n += 1 / 6000; return n; };
  // 混搭的組合數多很多，比例仍是 2:1；乙常用度 4，仍照常用度加權
  const t = lib([["甲", 3, [S]], ["乙", 4, [S]], ["子", 5, [], 1], ["丑", 5, [], 1], ["寅", 5, [], 1], ["卯", 5, [], 1]]);
  near(rate(t, only, (nm) => /^[甲乙]{2}$/.test(nm)), 1 / 3, "權謀：兩字都是權謀字要占三分之一，不受組合數影響");
  near(rate(t, only, (nm) => /乙/.test(nm) && /[子丑寅卯]/.test(nm)), 2 / 3 * 4 / 7, "權謀：同一種裡照常用度加權");
  near(rate(t, only, (nm) => /^[甲乙]{2}$/.test(nm), lockOf("甲")), 1 / 3, "權謀：鎖定權謀字時比例相同");
  // 不能混搭的字：常用度 1 的權謀字；沒有寓意、常用度 3 以下的常見字。常用度 1、2 的兩個權謀字也不相配
  const u = lib([["甲", 1, [S]], ["乙", 2, [S]], ["丙", 3, [S]], ["子", 5, [], 1], ["丑", 5, [], 0], ["寅", 3, [], 1]]);
  const good = /^([乙丙]子|子[乙丙]|[甲乙]丙|丙[甲乙])$/;
  const m = memory();
  const order = batches(only, noLock, 5, m, u).flatMap((b) => names(b));
  ok(order.slice(0, 8).every((nm) => good.test(nm)) && new Set(order.slice(0, 8)).size === 8, "權謀：合規則的組合用完才放寬", order);
  ok(order.slice(8).every((nm) => /[甲乙丙]/.test(nm) && !good.test(nm)) && new Set(order).size === 25, "權謀：放寬後每個名字仍要有權謀字", order);
  // 共 24 個雙字名（3 個權謀字互配 6 個、配其他 3 字 18 個），再來是 3 個權謀單字名
  ok(order.slice(0, 24).every((nm) => nm.length === 2) && order[24].length === 1, "權謀：雙字名用完才輪到單字名", order);
  const last = u.pickNames(only, noLock, m);
  ok(names(last).slice(0, 2).every((nm) => nm.length === 1 && /[甲乙丙]/.test(nm)) && last.exhausted && last.chosen.length === 5, "權謀：看完一輪要回報並補滿，單字名也要是權謀字", names(last));

  // 其他條件由兩個字合起來涵蓋：甲缺 p，要配帶 p 的子；乙自己有 p，配誰都算
  const v = lib([["甲", 3, [S]], ["乙", 3, [S, "p"]], ["子", 4, ["p"], 1], ["丑", 5, [], 1], ["寅", 5, [], 1]]);
  const withP = cond({ qualities: [S], personalities: ["p"] });
  for (let i = 0; i < 200; i++) {
    ok(/乙|甲子|子甲/.test(first(v, withP)[0]), "權謀：先出涵蓋性格的名字", first(v, withP));
    // 同一批：兩個互不重複的名字最多涵蓋兩個 p；用完為了不重複用字才抽缺 p 的
    const b = first(v, withP);
    ok(!/[丑寅]{2}/.test(b.join(" ")), "權謀：不能為了性格放掉權謀字", b);
  }
  // 兩個條件：一個字涵蓋一項，合起來兩項的排在只涵蓋一項的前面
  const w = lib([["甲", 2, [S, "q"]], ["乙", 5, [S]], ["子", 4, ["p"], 1], ["丑", 5, [], 1]]);
  for (let i = 0; i < 200; i++) ok(/^(甲子|子甲)$/.test(first(w, cond({ qualities: [S, "q"], personalities: ["p"] }))[0]), "權謀：兩個字合起來涵蓋最多的先出");

  // 鎖定：鎖權謀字時另一個字是常見字或權謀字；鎖一般字時另一個字一定是權謀字，也要補上其他條件
  const c = cond({ gender: "male", qualities: [S], personalities: ["gao_leng"] });
  const rare = BASE.chars.find((x) => isScheme(x.char) && x.popularity === 1 && x.gender !== "female").char;
  const girlJian = Object.assign({}, girl, { personalities: ["jian_yi"] });
  const boyYoung = cond({ gender: "male", qualities: [YOUTH], personalities: ["huo_po"] });
  const locked = ["謀", rare, "雲"].map((ch) => [c, ch]).concat(["昀", "宇"].map((ch) => [boyYoung, ch])).concat(["毅", "犀", "雲"].map((ch) => [girlJian, ch])); // 毅是只對女生這個氣質開放的男字，犀常用度 1
  locked.forEach(([c, ch]) => [null, 0, 1].forEach((pos) => {
    const lead = leadOf(c);
    const isScheme = (x) => isLead(x, lead);
    const isCommon = (x) => isCommonFor(x, lead);
    const all = batches(c, lockOf(ch, pos), 6);
    const nms = all.flatMap(names);
    const partners = nms.map((nm) => nm.replace(ch, ""));
    ok(new Set(nms).size === 30 && all.every((b) => new Set(names(b).map((nm) => nm.replace(ch, ""))).size === 5), "混搭鎖定：每批 5 個，另一個字不重複", [ch, pos, nms]);
    ok(nms.every((nm) => (pos === null ? nm.includes(ch) : nm[pos] === ch)), "混搭鎖定：鎖定的字不在指定位置", [ch, pos, nms]);
    ok(partners.every((x) => (isScheme(x) && info(x).popularity >= 2) || (isScheme(ch) && isCommon(x))), "混搭鎖定：另一個字不合規則", [ch, pos, partners]);
    if (isScheme(ch)) ok(partners.some(isScheme) && partners.some(isCommon), "混搭鎖定：主氣質的字與常見字都要抽得到", [ch, pos, partners]);
    const lacking = nms.map((nm) => missingOf(nm, c));
    ok(lacking.every((x, i) => i === 0 || lacking[i - 1] <= x), "混搭鎖定：涵蓋性格的要先出完", [ch, pos, nms]);
  }));

  // 排除字；權謀字全部排除時照一般抽法，仍抽得滿
  const excludeChars = Array.from(new Set(names(core.pickNames(c, noLock, memory())).join("")));
  ok(batches(Object.assign({}, c, { excludeChars }), null, 10).every((b) => b.chosen.length === 5 && names(b).every((nm) => !excludeChars.some((ch) => nm.includes(ch)))), "權謀：排除的字不能出現", excludeChars);
  ok(core.pickNames(cond({ qualities: [S], excludeChars: BASE.chars.filter((x) => isScheme(x.char)).map((x) => x.char) }), noLock, memory()).chosen.length === 5, "權謀字全部排除時仍要抽得滿");

  // 沒選精明權謀時，字庫有沒有這個標籤都不影響結果
  const plain = createNovelCore({ chars: BASE.chars.map((x) => Object.assign({}, x, { qualityTags: x.qualityTags.filter((q) => q !== S) })) }, NG);
  const saved = seed;
  [[[], []]].concat(others, two).forEach(([qualities, personalities], i) => {
    const c2 = cond({ gender: ["male", "female", "unisex"][i % 3], qualities, personalities });
    const run = (x) => { seed = 1000 + i; return batches(c2, i % 4 === 3 ? lockOf("謀") : null, 2, null, x).map(names); };
    same(run(core), run(plain), "沒選精明權謀時結果不能受影響 " + label(c2));
  });

  // ----- 理性推理 -----
  const R = RATIONAL;
  const pick = (gender, more) => cond(Object.assign({ gender, qualities: [R] }, more));
  same(["female", "male", "unisex"].map((g) => core.candidatePool(pick(g)).filter((x) => isLead(x.char, R)).length), [45, 61, 64], "理性推理：女、男、不限性別的可用字數");

  // 優先順序：每個名字都要有主氣質的字
  [[["female", "male", "unisex"], [R, S], S], [["female"], [R, FIERCE], FIERCE], [["male", "unisex"], [R, FIERCE], R], [["female"], [R, FIERCE, S], S], [["female", "male", "unisex"], [R, "scholarly"], R]]
    .forEach(([genders, qualities, lead]) => genders.forEach((gender) => {
      const nms = batches(cond({ gender, qualities }), null, 20).flatMap(names);
      ok(nms.every((nm) => Array.from(nm).some((ch) => isLead(ch, lead))), "主氣質的優先順序不對", [gender, qualities, lead]);
    }));

  // 避開清單與規則：清單裡都是抽得到的組合，沒有和規則重複；鎖定字也抽不出來；沒選理性推理時不受影響
  const all64 = core.candidatePool(pick("unisex")).map((x) => x.char);
  const fitsR = (a, b) => isLead(a, R) && info(a).pinyin !== info(b).pinyin && (isLead(b, R) ? goodPair(a, b) : info(a).popularity >= 2 && isCommonFor(b, R));
  AVOIDS[R].forEach((nm) => {
    const [a, b] = Array.from(nm);
    ok(nm.length === 2 && all64.includes(a) && all64.includes(b) && (fitsR(a, b) || fitsR(b, a)), "理性推理：避開清單裡有抽不到的組合", nm);
    ok(!(ABSTRACT.includes(a) && ABSTRACT.includes(b)), "理性推理：避開清單和規則重複", nm);
  });
  ok(["思緒", "明理", "詩臻"].every((nm) => AVOIDS[R].has(nm)) && AVOIDS[R].size > 100, "理性推理：避開清單沒有讀到", AVOIDS[R].size);
  same(Array.from(src.match(/const RATIONAL_ABSTRACT = new Set\("([^"]+)"\)/)[1]).sort(), ABSTRACT.slice().sort(), "理性推理：規則字組和程式不同");
  ["理", "慎", "思", "犀", "詩"].forEach((ch) => ["male", "female", "unisex"].forEach((g) => batches(pick(g), lockOf(ch), 15).flatMap(names)
    .forEach((nm) => ok(!isAvoided(R, nm), "理性推理：抽到要避開的組合", [g, nm]))));
  ok(batches(cond({ gender: "female", qualities: ["scholarly"] }), lockOf("思"), 20).flatMap(names).some((nm) => isAvoided(R, nm)), "理性推理：避開清單不能影響其他氣質");

  // 女生降低機率：均和甲常用度相同，混搭時均的機率要是甲的 0.3 倍；男生、不限性別、鎖定的字、主氣質是精明權謀時不變
  const soft = lib([["均", 4, [R, S]], ["甲", 4, [R, S]], ["子", 5, [], 1], ["丑", 5, [], 1]]);
  const jun = (c, locks) => { let hit = 0; let n = 0; for (let i = 0; i < 6000; i++) { const nm = first(soft, c, locks)[0]; if (/[子丑]/.test(nm)) { n += 1; if (/均/.test(nm)) hit += 1; } } return hit / n; };
  near(jun(pick("female")), 0.3 / 1.3, "理性推理：女生的均機率要乘 0.3");
  near(jun(pick("male")), 0.5, "理性推理：男生不降低機率");
  near(jun(pick("unisex")), 0.5, "理性推理：不限性別不降低機率");
  near(jun(cond({ gender: "female", qualities: [R, S] })), 0.5, "主氣質是精明權謀時不降低機率");
  near(rate(soft, pick("female"), (nm) => /^[均甲]{2}$/.test(nm), lockOf("均")), 1 / 5, "理性推理：鎖定的字不受降低機率影響");
  const weights = new Function("return " + src.match(/const RATIONAL_SOFTEN = (\{[^}]+\})/)[1])();
  same(weights, { 犀: 0.2, 均: 0.3, 方: 0.3, 程: 0.3, 周: 0.3, 紀: 0.3, 律: 0.3, 銳: 0.3, 序: 0.3, 緯: 0.3, 籌: 0.3, 識: 0.3 }, "理性推理：降低機率的字與倍率");
  // 真的字庫：和拿掉倍率的程式比，這些字合起來要少一半以上，但每個字仍抽得到（犀常用度 1，一般抽法本來就不會出）
  const flat = new Function(src.slice(from, to).replace(/const RATIONAL_SOFTEN = \{[^}]+\}/, "const RATIONAL_SOFTEN = {}") + "\nreturn createNovelCore;")()(BASE, NG);
  const softChars = Object.keys(weights).filter((ch) => info(ch).popularity >= 2);
  const uses = (useCore) => { const text = Array.from({ length: 300 }, () => batches(pick("female"), null, 1, null, useCore).flatMap(names)).flat().join(""); return softChars.map((ch) => text.split(ch).length - 1); };
  const sum = (list) => list.reduce((x, y) => x + y, 0);
  const [softUses, flatUses] = [uses(core), uses(flat)];
  ok(softUses.every((x) => x > 0) && sum(softUses) < sum(flatUses) * 0.5, "理性推理：女生要變少但仍抽得到", { 字: softChars.join(""), 降低: softUses, 不降低: flatUses });

  // 鎖定字與情感取向：每批抽滿、鎖定位置正確、性別條件不變
  ["均", "犀", "雲"].forEach((ch) => [null, 0, 1].forEach((pos) => ["female", "male"].forEach((g) => {
    const got = batches(pick(g, { personalities: ["wen_ya"] }), lockOf(ch, pos), 4);
    ok(got.every((b) => b.chosen.length === 5 && names(b).every((nm) => (pos === null ? nm.includes(ch) : nm[pos] === ch))), "理性推理鎖定：沒抽滿或位置不對", [ch, pos, g]);
  })));
  ["yanqing", "danmei", "baihe"].forEach((orientation) => ["female", "male", "unisex"].forEach((g) => {
    const c3 = pick(g, { orientation });
    ok(batches(c3, null, 6).every((b) => b.chosen.length === 5 && names(b).every((nm) => Array.from(nm).every((ch) => genderOk(info(ch), c3)))), "理性推理加情感取向：沒抽滿或性別不符", [g, orientation]);
  }));

  // 沒選理性推理時，字庫有沒有這個標籤都不影響結果
  const noR = createNovelCore({ chars: BASE.chars.map((x) => Object.assign({}, x, { qualityTags: x.qualityTags.filter((q) => q !== R) })) }, NG);
  [[[], []], [[S], []], [[FIERCE], []]].concat(others, two).filter(([q]) => !q.includes(R)).forEach(([qualities, personalities], i) => {
    const c4 = cond({ gender: ["male", "female", "unisex"][i % 3], qualities, personalities });
    const run = (x) => { seed = 2000 + i; return batches(c4, i % 4 === 3 ? lockOf("理") : null, 2, null, x).map(names); };
    same(run(core), run(noR), "沒選理性推理時結果不能受影響 " + label(c4));
  });

  // 新字：晰寶寶也能用，詳只給小說的男生與不限性別
  const babySrc = read("js", "baby-name.js");
  const baby = new Function(babySrc.slice(babySrc.indexOf("// ===== BABY-CORE:START"), babySrc.indexOf("// ===== BABY-CORE:END")) + "\nreturn createBabyCore;")()(BASE, JSON.parse(read("data", "baby-extra.json")), NG);
  same(["male", "female"].map((g) => ["晰", "詳"].filter((ch) => baby.candidatePool({ gender: g, meaningOrder: [], excludeChars: [] }).some((x) => x.char === ch)).join("")), ["晰", "晰"], "寶寶取名能用的理性推理新字：男、女");
  same(["male", "female", "unisex"].map((g) => ["晰", "詳"].filter((ch) => core.candidatePool(pick(g)).some((x) => x.char === ch)).join("")), ["晰詳", "晰", "晰詳"], "小說能用的理性推理新字：男、女、不限性別");

  // ----- 少年心性（只有男生） -----
  const Y = YOUTH;
  const boyY = cond({ gender: "male", qualities: [Y] });
  const useY = (more) => Object.assign({}, boyY, more);
  same(["female", "male", "unisex"].map((g) => core.candidatePool(cond({ gender: g, qualities: [Y] })).filter((x) => isLead(x.char, Y)).length), [108, 61, 117], "少年心性：女、男、不限性別的可用字數");
  same([avoidOf("YOUTH_NOT_FIRST"), avoidOf("YOUTH_NOT_LAST")].map((x) => Array.from(x).sort()), [NOT_FIRST, NOT_LAST].map((x) => Array.from(x).sort()), "少年心性：位置限制的字和程式不同");

  // 優先順序：排在精明權謀與理性推理之後；男生的江湖俠客不是主氣質，所以仍以少年心性為主
  [[[Y, S], S], [[Y, R], R], [[Y, FIERCE], Y], [[Y, "scholarly"], Y], [[Y, "mysterious_dark"], Y]].forEach(([qualities, lead]) => {
    const nms = batches(cond({ gender: "male", qualities }), null, 20).flatMap(names);
    ok(nms.every((nm) => Array.from(nm).some((ch) => isLead(ch, lead)) && !AVOIDS[lead].has(nm)), "少年心性：主氣質的優先順序不對", [qualities, lead]);
    if (lead === Y) ok(!nms.some((nm) => misplaced(nm)), "少年心性：同時選別的氣質時位置限制仍要有效", [qualities, nms]);
    else ok(nms.some((nm) => nm.includes("晴")), "少年心性不是主氣質時不能套用它的位置限制", qualities);
  });

  // 只限男生：拿掉這個主氣質的程式，在女生、不限性別、以及沒選少年心性的男生，結果完全相同；選了的男生一定不同
  const branch = '    if (cond.gender === "male" && cond.qualities.includes(YOUTH)) return YOUTH;\n';
  ok(src.includes(branch), "少年心性：找不到主氣質的判斷式");
  const without = new Function(src.slice(from, to).replace(branch, "") + "\nreturn createNovelCore;")()(BASE, NG);
  const sameRun = (c, locks) => { const run = (x) => { seed = 3000; return JSON.stringify(batches(c, locks, 2, null, x).map(names)); }; return run(core) === run(without); };
  ["female", "unisex"].forEach((gender) => [[[], []]].concat(others, two).forEach(([qualities, personalities], i) => {
    ok(sameRun(cond({ gender, qualities: [Y].concat(qualities.filter((q) => q !== Y)), personalities }), i % 4 === 3 ? lockOf("晴") : null), "少年心性：不能影響女生與不限性別", [gender, qualities, personalities]);
  }));
  [[[], []]].concat(others, two).filter(([q]) => !q.includes(Y)).forEach(([qualities, personalities]) => ok(sameRun(cond({ gender: "male", qualities, personalities })), "沒選少年心性的男生不能受影響", [qualities, personalities]));
  ok(!sameRun(boyY) && !sameRun(useY({ personalities: ["huo_po"] })), "少年心性：男生要改用混搭的抽法");
  ok(batches(cond({ gender: "female", qualities: [Y] }), null, 40).flatMap(names).some((nm) => nm.includes("晴")), "少年心性：女生仍要抽得到晴");

  // 避開清單：都是抽得到的組合（有位置限制的要固定那個字才抽得到），不影響女生
  const poolY = core.candidatePool(boyY).map((x) => x.char);
  const fitsY = (a, b) => isLead(a, Y) && info(a).pinyin !== info(b).pinyin && (isLead(b, Y) ? goodPair(a, b) : info(a).popularity >= 2 && isCommonFor(b, Y));
  AVOIDS[Y].forEach((nm) => {
    const [a, b] = Array.from(nm);
    ok(nm.length === 2 && poolY.includes(a) && poolY.includes(b) && (fitsY(a, b) || fitsY(b, a)) && (!misplaced(nm, a) || !misplaced(nm, b)), "少年心性：避開清單裡有抽不到的組合", nm);
  });
  ok(["元寶", "暘偉", "陽偉", "暘航"].every((nm) => AVOIDS[Y].has(nm)) && !["初陽", "夏宇", "白羽"].some((nm) => AVOIDS[Y].has(nm)) && AVOIDS[Y].size > 2000, "少年心性：避開清單沒有讀到", AVOIDS[Y].size);
  ok(batches(cond({ gender: "female", qualities: [Y] }), lockOf("曉"), 20).flatMap(names).some((nm) => AVOIDS[Y].has(nm)), "少年心性：避開清單不能影響女生");

  // 位置限制：多抽幾次都不能違反，同時選別的性格與情感取向時也一樣
  [boyY, useY({ personalities: ["huo_po"] }), useY({ personalities: ["chun_zhen", "wen_rou"] }), useY({ orientation: "yanqing" }), useY({ orientation: "danmei" }), useY({ orientation: "baihe" })].forEach((c5) => {
    const got = batches(c5, null, 40);
    ok(got.every((b) => b.chosen.length === 5 && !b.exhausted && new Set(names(b).join("")).size === 10), "少年心性：每批 5 個雙字名，不重複用字", label(c5));
    got.flatMap(names).forEach((nm) => ok(!isAvoided(Y, nm), "少年心性：抽到要避開的組合或位置", [label(c5), nm]));
    ok(got.flatMap(names).every((nm) => Array.from(nm).every((ch) => genderOk(info(ch), c5))), "少年心性：性別不符", label(c5));
  });

  // 固定字：固定的字不受位置限制（晴、果兩個位置都能用），另一個字仍受限制，避開清單照舊有效
  ["晴", "夏", "果", "子", "鹿", "暘", "偉"].forEach((ch) => [null, 0, 1].forEach((pos) => [[], ["gao_leng"]].forEach((personalities) => {
    const got = batches(useY({ personalities }), lockOf(ch, pos), 5);
    const nms = got.flatMap(names);
    ok(got.every((b) => b.chosen.length === 5 && !b.exhausted) && new Set(nms).size === 25, "少年心性鎖定：每批 5 個不重複的名字", [ch, pos, personalities, nms]);
    ok(nms.every((nm) => nm.length === 2 && (pos === null ? nm.includes(ch) : nm[pos] === ch)), "少年心性鎖定：固定的字不在指定位置", [ch, pos, nms]);
    ok(!nms.some((nm) => AVOIDS[Y].has(nm) || misplaced(nm, ch)), "少年心性鎖定：抽到要避開的組合，或另一個字放錯位置", [ch, pos, nms]);
    if (pos === null) ok(nms.some((nm) => nm[0] === ch) && nms.some((nm) => nm[1] === ch), "少年心性鎖定：只固定字時前後都要有", [ch, nms]);
  })));

  // 真的字庫縮到剩 14 個字，抽到用完：位置限制在放寬後仍有效，合規則的雙字名全部出完才輪到單字名，每批都是 5 個
  const few = Array.from("晴果夏曉鹿真子然昇昀暘宇安家");
  const small = useY({ excludeChars: BASE.chars.map((x) => x.char).filter((ch) => !few.includes(ch)) });
  const drain = (c6, locks, fixed) => {
    const usable = few.filter((ch) => ch === fixed || !NEVER.includes(ch));
    const want = usable.flatMap((a) => usable.filter((b) => a !== b && (isLead(a, Y) || isLead(b, Y)) && !misplaced(a + b, fixed) && !AVOIDS[Y].has(a + b) && (!fixed || a === fixed || b === fixed)).map((b) => a + b));
    const alone = usable.filter((ch) => isLead(ch, Y) && (!fixed || ch === fixed));
    const mem = memory();
    const got = [];
    for (let i = 0; i < 60; i++) {
      const b = core.pickNames(c6, locks || noLock, mem);
      ok(b.chosen.length === 5, "少年心性抽到用完：每批仍要 5 個", [fixed, names(b)]);
      ok(!names(b).some((nm) => misplaced(nm, fixed) || AVOIDS[Y].has(nm)), "少年心性抽到用完：放寬後仍不能違反位置限制與避開清單", [fixed, names(b)]);
      got.push(...names(b));
      if (b.exhausted) break;
    }
    same(got.slice(0, want.length).sort(), want.slice().sort(), "少年心性抽到用完：雙字名要先全部出完 " + (fixed || ""));
    same(got.slice(want.length, want.length + alone.length).sort(), alone.slice().sort(), "少年心性抽到用完：再來才是單字名，兩個位置都不放的字不出現 " + (fixed || ""));
  };
  drain(small);
  ["晴", "子", "夏"].forEach((ch) => drain(small, lockOf(ch), ch));

  // 排除字：排除的不出現；少年字全部排除、或只剩兩個位置都不放的字時，照一般抽法仍抽得滿
  const outY = Array.from("昀昇皓朗星陽晨翔夏曉");
  ok(batches(useY({ excludeChars: outY }), null, 20).every((b) => b.chosen.length === 5 && !names(b).some((nm) => misplaced(nm) || outY.some((ch) => nm.includes(ch)))), "少年心性：排除的字不能出現");
  [[], NEVER].forEach((keep) => {
    const excludeChars = BASE.chars.filter((x) => isLead(x.char, Y) && !keep.includes(x.char)).map((x) => x.char);
    ok(batches(useY({ excludeChars }), null, 5).every((b) => b.chosen.length === 5 && !names(b).some((nm) => NEVER.some((ch) => nm.includes(ch)))), "少年心性：能用的少年字都排除時仍要抽得滿", keep);
  });

  // 倍率：曉（少年字）0.4、勇（常見字）0.3；女生、不限性別、主氣質是別的、固定的字都不變
  const softY = lib([["曉", 4, [Y, S]], ["甲", 4, [Y, S]], ["勇", 5, [], 1], ["丑", 5, [], 1]]);
  const part = (c7, ch, other, locks) => { let hit = 0; let n = 0; for (let i = 0; i < 6000; i++) { const nm = first(softY, c7, locks)[0]; if (nm.includes(ch) !== nm.includes(other)) { n += 1; if (nm.includes(ch)) hit += 1; } } return hit / n; };
  const mixedOnly = (g, qualities) => cond({ gender: g, qualities, excludeChars: ["曉"] }); // 只剩甲一個主氣質的字，看另一個字是勇還是丑
  near(part(useY({ excludeChars: ["勇"] }), "曉", "甲"), 0.4 / 1.4, "少年心性：男生的曉機率要乘 0.4");
  near(part(mixedOnly("male", [Y]), "勇", "丑"), 0.3 / 1.3, "少年心性：男生的勇機率要乘 0.3");
  near(part(mixedOnly("male", [Y, S]), "勇", "丑"), 0.5, "主氣質是精明權謀時不套用少年心性的倍率");
  near(part(cond({ gender: "female", qualities: [Y], excludeChars: ["勇"] }), "曉", "甲"), 0.5, "少年心性：女生不降低機率");
  near(part(cond({ gender: "unisex", qualities: [Y], excludeChars: ["勇"] }), "曉", "甲"), 0.5, "少年心性：不限性別不降低機率");
  near(rate(softY, boyY, (nm) => /^[曉甲]{2}$/.test(nm), lockOf("曉")), 1 / 3, "少年心性：固定的字不受倍率影響");
  const weightsY = new Function("return " + src.match(/const YOUTH_SOFTEN = (\{[^}]+\})/)[1])();
  same(weightsY, { 鹿: 0.05, 葵: 0.05, 晶: 0.05, 寶: 0.05, 童: 0.05, 真: 0.1, 新: 0.2, 白: 0.3, 初: 0.4, 夏: 0.4, 曉: 0.4, 清: 0.5, 青: 0.5, 溪: 0.4, 亮: 0.5, 樂: 0.6, 欣: 0.5, 躍: 0.5, 羽: 0.7, 勇: 0.3, 福: 0.3, 榮: 0.3, 強: 0.3, 和: 0.3, 善: 0.3, 品: 0.4, 士: 0.4, 海: 0.5, 平: 0.4 }, "少年心性：降低機率的字與倍率");
  // 真的字庫：和拿掉倍率的程式比，這些字合起來要少一半以上，倍率 0.2 以上的少年字仍抽得到
  const flatY = new Function(src.slice(from, to).replace(/const YOUTH_SOFTEN = \{[^}]+\}/, "const YOUTH_SOFTEN = {}") + "\nreturn createNovelCore;")()(BASE, NG);
  const usesY = (useCore) => { const text = Array.from({ length: 200 }, () => batches(boyY, null, 1, null, useCore).flatMap(names)).flat().join(""); return Object.keys(weightsY).map((ch) => text.split(ch).length - 1); };
  const [lowY, highY] = [usesY(core), usesY(flatY)];
  ok(sum(lowY) < sum(highY) * 0.5 && Object.keys(weightsY).every((ch, i) => weightsY[ch] < 0.2 || !isLead(ch, Y) || lowY[i] > 0), "少年心性：要變少但仍抽得到", { 字: Object.keys(weightsY).join(""), 降低: lowY, 不降低: highY });

  // 新字：暘只給小說的男生與不限性別，寶寶取名不會用到
  same(["male", "female", "unisex"].map((g) => core.candidatePool(cond({ gender: g })).some((x) => x.char === "暘")), [true, false, true], "小說能用暘的性別：男、女、不限性別");
  ok(!["male", "female", "unisex"].some((g) => baby.candidatePool({ gender: g, meaningOrder: [], excludeChars: [] }).some((x) => x.char === "暘")), "寶寶取名不能出現暘");
  seed = saved;
}

// ---------- 市井百姓（folk_grassroots）：不是主氣質，照一般抽法，多了避開清單（不分性別）與女生的位置限制、倍率 ----------
{
  const saved = seed;
  const GENDERS = ["male", "female", "unisex"];
  const pick = (gender, more) => Object.assign(cond({ gender, qualities: [FOLK] }), more);
  const girl = pick("female");
  // 把程式裡的一段換掉再執行，用來確認規則真的有作用
  const changed = (pattern, by) => { const code = src.slice(from, to); ok(pattern.test(code), "市井百姓：找不到要替換的程式", String(pattern)); return new Function(code.replace(pattern, by) + "\nreturn createNovelCore;")(); };
  same(GENDERS.map((g) => core.candidatePool(pick(g)).filter((x) => isLead(x.char, FOLK)).length), [80, 95, 133], "市井百姓：男、女、不限性別的可用字數");
  same([avoidOf("FOLK_NOT_FIRST"), avoidOf("FOLK_NOT_LAST")].map((x) => Array.from(x).sort()), [FOLK_FIRST, FOLK_LAST].map((x) => Array.from(x).sort()), "市井百姓：位置限制的字和程式不同");
  const weights = avoidOf("FOLK_SOFTEN");
  same(weights, Object.fromEntries(Array.from("甘里水濱牧耘群凡培爽稻家林友樸畇楊", (ch) => [ch, 0.1])), "市井百姓：降低機率的字與倍率");

  // 和 docs/research/novel-name/folk/ 的 tsv 相同。docs 不在 git 裡，沒有這個資料夾時略過
  const dir = path.join(ROOT, "docs", "research", "novel-name", "folk");
  if (fs.existsSync(dir)) {
    const rows = (f) => read("docs", "research", "novel-name", "folk", f).trim().split("\n").slice(1).map((l) => l.split("\t"));
    const sorted = (list) => Array.from(list).sort();
    same(sorted(FOLK_AVOID), sorted(rows("avoid.tsv").map((r) => r[0])), "市井百姓：避開清單和 avoid.tsv 不同");
    const pos = rows("position-female.tsv");
    same([1, 2].map((k) => sorted(pos.filter((r) => r[k]).map((r) => r[0]))), [FOLK_FIRST, FOLK_LAST].map(sorted), "市井百姓：位置限制和 position-female.tsv 不同");
    same(sorted(Object.entries(weights).map(String)), sorted(rows("soften-female.tsv").map((r) => r[0] + "," + Number(r[1]))), "市井百姓：倍率和 soften-female.tsv 不同");
    ok(rows("retag.tsv").every((r) => isLead(r[0], FOLK)), "市井百姓：retag.tsv 的字在字庫裡沒有這個氣質");
  } else console.log("略過：沒有 docs/research/novel-name/folk/，市井百姓的規則沒有和 tsv 比對");

  // 避開清單都是抽得到的組合：兩個都是市井字，拿掉清單後各性別都抽得到其中一些
  ok(FOLK_AVOID.size === 594 && FOLK_AVOID.has("惠圓") && FOLK_AVOID.has("榛花") && !FOLK_AVOID.has("惠和"), "市井百姓：避開清單沒有讀到", FOLK_AVOID.size);
  FOLK_AVOID.forEach((nm) => ok(nm.length === 2 && Array.from(nm).every((ch) => isLead(ch, FOLK)) && GENDERS.some((g) => Array.from(nm).every((ch) => genderOk(info(ch), pick(g)))), "市井百姓：避開清單裡有抽不到的組合", nm));
  const noList = changed(/const FOLK_AVOID = new Set/, "const FOLK_AVOID = new Set(); const unusedList = new Set")(BASE, NG);
  GENDERS.forEach((g) => ok(batches(pick(g), null, 60, null, noList).flatMap(names).some((nm) => FOLK_AVOID.has(nm)), "市井百姓：拿掉避開清單後應該抽得到", g));

  // 候選範圍：逐一比對規則 1、2 的候選層
  GENDERS.forEach((g) => { const want = candidates(pick(g)); for (let i = 0; i < 40; i++) batches(pick(g), null, 5).flatMap(names).forEach((nm) => ok(want.all.has(nm), "市井百姓：抽到不在候選層裡的名字", [g, nm])); });

  // 避開清單與位置限制：單選、加性格、加情感取向、和每個別的氣質（含主氣質）並選都有效
  const combos = [[[], [], ""], [[], ["huo_po"], ""], [[], ["wen_rou", "chun_zhen"], ""], [[], [], "yanqing"], [[], [], "danmei"], [[], [], "baihe"]]
    .concat(QUALITIES.filter((q) => q.id !== FOLK).map((q) => [[q.id], [], ""]), [[[SCHEME, RATIONAL], ["gao_leng"], ""], [[FIERCE, YOUTH], [], ""]]);
  GENDERS.forEach((gender) => combos.forEach(([qualities, personalities, orientation]) => {
    const c = cond({ gender, qualities: qualities.concat(FOLK), personalities, orientation });
    const got = batches(c, null, 20);
    ok(got.every((b) => b.chosen.length === 5 && !b.exhausted && new Set(names(b).join("")).size === 10), "市井百姓：每批 5 個雙字名，不重複用字", label(c));
    got.flatMap(names).forEach((nm) => {
      ok(!isFolkBarred(nm, c), "市井百姓：抽到要避開的組合或位置", [label(c), nm]);
      ok(Array.from(nm).every((ch) => genderOk(info(ch), c)), "市井百姓：性別不符", [label(c), nm]);
      const lead = leadOf(c);
      ok(!lead || (Array.from(nm).some((ch) => isLead(ch, lead)) && !isAvoided(lead, nm)), "市井百姓：同時有主氣質時，主氣質的規則也要有效", [label(c), nm]);
    });
  }));

  // 加一個別的氣質或性格：兩個條件都符合的字可能只有一兩個，要收到湊得出夠多不重複用字的名字才停，不能每個名字都是同一個字
  GENDERS.forEach((gender) => QUALITIES.filter((q) => q.id !== FOLK).map((q) => [[q.id], []]).concat(PERSONALITIES.map((p) => [[], [p.id]])).forEach(([qualities, personalities]) => {
    const c = cond({ gender, qualities: [FOLK].concat(qualities), personalities });
    for (let i = 0; i < 3; i++) {
      const got = batches(c, null, 10);
      ok(got.every((b) => b.chosen.length === 5 && !b.exhausted && new Set(names(b).join("")).size === 10), "市井百姓加一個條件：同一批不能重複用字", label(c));
      const text = Array.from(got.flatMap(names).join(""));
      const most = Math.max(...Array.from(new Set(text), (ch) => text.filter((x) => x === ch).length));
      ok(most <= (leadOf(c) ? 11 : 9), "市井百姓加一個條件：連抽 10 次單一字出現太多次", [label(c), most]);
    }
  }));
  // 這個收層條件不影響只選市井百姓，也不影響有固定字的時候
  const noDisjoint = changed(/const MIN_DISJOINT = \d+;/, "const MIN_DISJOINT = 0;")(BASE, NG);
  const sameAs = (c, locks) => { const run = (x) => { seed = 5000; return JSON.stringify(batches(c, locks, 6, null, x).map(names)); }; return run(core) === run(noDisjoint); };
  GENDERS.forEach((g) => ok(sameAs(pick(g), null) && sameAs(pick(g, { qualities: [FOLK, FIERCE] }), lockOf("雲")), "市井百姓：收層條件不能影響只選市井百姓與固定字", g));
  ok(!sameAs(cond({ qualities: [FOLK, FIERCE] }), null), "市井百姓：收層條件對不限性別加江湖俠客要有作用");

  // 位置限制與「兩個位置都不放」只限女生：男生與不限性別照樣抽得到
  ["male", "unisex"].forEach((g) => {
    const nms = batches(pick(g), null, 120).flatMap(names);
    ok(["開", "常", "林", "和"].some((ch) => nms.some((nm) => nm[0] === ch)) && ["開", "常", "水"].some((ch) => nms.some((nm) => nm[1] === ch)), "市井百姓：位置限制不能影響男生與不限性別", g);
  });

  // 固定字：女生固定的字不受位置限制，另一個字仍受限制；避開清單不分性別都有效
  GENDERS.forEach((gender) => ["水", "林", "開", "庸", "福", "稻", "淑", "雲"].forEach((ch) => [null, 0, 1].forEach((pos) => [[], [SCHEME], [RATIONAL], [YOUTH]].forEach((more) => {
    const c = cond({ gender, qualities: [FOLK].concat(more) });
    const got = batches(c, lockOf(ch, pos), 4);
    const nms = got.flatMap(names);
    ok(got.every((b) => b.chosen.length === 5 && !b.exhausted) && new Set(nms).size === 20, "市井百姓鎖定：每批 5 個不重複的名字", [label(c), ch, pos, nms]);
    ok(nms.every((nm) => nm.length === 2 && (pos === null ? nm.includes(ch) : nm[pos] === ch)), "市井百姓鎖定：固定的字不在指定位置", [label(c), ch, pos, nms]);
    ok(!nms.some((nm) => isFolkBarred(nm, c, ch)), "市井百姓鎖定：抽到要避開的組合，或另一個字放錯位置", [label(c), ch, pos, nms]);
    if (pos === null) ok(nms.some((nm) => nm[0] === ch) && nms.some((nm) => nm[1] === ch), "市井百姓鎖定：只固定字時前後都要有", [label(c), ch, nms]);
  }))));

  // 字庫縮到剩 12 個字，抽到用完：放寬後規則仍有效，可以用的雙字名全部出完才輪到單字名；同時選精明權謀時也一樣
  const few = Array.from("水林開稻淑福花芬豐安謀策");
  const excludeChars = BASE.chars.map((x) => x.char).filter((ch) => !few.includes(ch));
  const drain = (c, fixed) => {
    const lead = leadOf(c);
    const usable = few.filter((ch) => ch === fixed || (genderOk(info(ch), c) && !(c.gender === "female" && FOLK_NEVER.includes(ch))));
    const okLead = (nm) => !lead || (Array.from(nm).some((ch) => isLead(ch, lead)) && !isAvoided(lead, nm));
    const want = usable.flatMap((a) => usable.filter((b) => a !== b && (!fixed || a === fixed || b === fixed)).map((b) => a + b)).filter((nm) => okLead(nm) && !isFolkBarred(nm, c, fixed));
    const alone = usable.filter((ch) => (!fixed || ch === fixed) && (!lead || isLead(ch, lead)));
    const mem = memory();
    const got = [];
    for (let i = 0; i < 60; i++) {
      const b = core.pickNames(c, fixed ? lockOf(fixed) : noLock, mem);
      ok(b.chosen.length === 5 && !names(b).some((nm) => isFolkBarred(nm, c, fixed)), "市井百姓抽到用完：每批要 5 個，放寬後規則仍要有效", [label(c), fixed, names(b)]);
      got.push(...names(b));
      if (b.exhausted) break;
    }
    same(got.slice(0, want.length).sort(), want.slice().sort(), "市井百姓抽到用完：雙字名要先全部出完 " + label(c) + (fixed || ""));
    same(got.slice(want.length, want.length + alone.length).sort(), alone.slice().sort(), "市井百姓抽到用完：再來才是單字名 " + label(c) + (fixed || ""));
  };
  GENDERS.forEach((g) => [[], [SCHEME]].forEach((more) => ["", "開", "水", "福"].forEach((fixed) => {
    if (more.length === 0 || !fixed) drain(cond({ gender: g, qualities: [FOLK].concat(more), excludeChars }), fixed);
  })));

  // 倍率：女生的群機率乘 0.1，同時有主氣質時也一樣；男生、不限性別、固定的字、沒選市井百姓時不變
  const soft = createNovelCore({ chars: [["群", [FOLK, SCHEME]], ["甲", [FOLK, SCHEME]], ["丑", []]].map(([char, qualityTags]) => ({ char, popularity: 4, gender: "neutral", pinyin: char, qualityTags, personalityTags: [], tags: ["智慧"], meaning: "" })) }, NG);
  const part = (c) => { let hit = 0; let n = 0; for (let i = 0; i < 6000; i++) { const nm = names(soft.pickNames(c, noLock, memory()))[0]; if (nm.includes("丑")) { n += 1; if (nm.includes("群")) hit += 1; } } return hit / n; };
  near(part(girl), 0.1 / 1.1, "市井百姓：女生的群機率要乘 0.1");
  near(part(cond({ gender: "female", qualities: [SCHEME, FOLK] })), 0.1 / 1.1, "市井百姓：同時有主氣質時倍率也要有效");
  near(part(pick("male")), 0.5, "市井百姓：男生不降低機率");
  near(part(pick("unisex")), 0.5, "市井百姓：不限性別不降低機率");
  near(part(cond({ gender: "female", qualities: [SCHEME] })), 0.5, "沒選市井百姓時不降低機率");
  let fixedHit = 0;
  for (let i = 0; i < 6000; i++) if (names(soft.pickNames(girl, lockOf("群"), memory()))[0].includes("丑")) fixedHit += 1 / 6000;
  near(fixedHit, 0.5, "市井百姓：固定的字不受倍率影響");
  const flat = changed(/const FOLK_SOFTEN = \{[^}]+\}/, "const FOLK_SOFTEN = {}")(BASE, NG);
  const uses = (useCore) => Array.from(Array.from({ length: 200 }, () => batches(girl, null, 1, null, useCore).flatMap(names)).flat().join("")).filter((ch) => weights[ch]).length;
  const [low, high] = [uses(core), uses(flat)];
  ok(low > 0 && low < high * 0.3, "市井百姓：女生要變少但仍抽得到", [low, high]);

  // 沒選市井百姓時，字庫有沒有這個標籤、程式有沒有這些規則，結果都相同
  const without = changed(/const folk = cond\.qualities\.includes\(FOLK\);/, "const folk = false;")({ chars: BASE.chars.map((x) => Object.assign({}, x, { qualityTags: x.qualityTags.filter((q) => q !== FOLK) })) }, NG);
  GENDERS.forEach((gender) => [[[], []]].concat(QUALITIES.filter((q) => q.id !== FOLK).map((q) => [[q.id], []]), PERSONALITIES.map((p) => [[], [p.id]])).forEach(([qualities, personalities], i) => {
    const c = cond({ gender, qualities, personalities });
    const run = (x) => { seed = 4000 + i; return batches(c, i % 3 === 2 ? lockOf("林") : null, 2, null, x).map(names); };
    same(run(core), run(without), "沒選市井百姓時結果不能受影響 " + label(c));
  }));
  seed = saved;
}

// ---------- 規則 6：放寬順序，單字名排最後 ----------
{
  const four = mini([["甲", 5, 1], ["乙", 5, 1], ["丙", 5, 1], ["丁", 5, 1]]);
  const f = batches(FIT, null, 2, null, four);
  ok(f.every((b) => b.chosen.length === 5 && !b.exhausted), "抽不滿時要放寬同批不重複來補滿", f.map(names));
  ok(f.slice(0, 1).every((b) => new Set(names(b).slice(0, 2).join("")).size === 4), "還能不重複用字時不該先放寬", f.map(names));

  // 甲常用度 5，乙丙都是 2：好組合只有帶甲的 4 個，再來是乙丙 2 個，最後才是 3 個單字名
  const t = mini([["甲", 5, 1], ["乙", 2, 1], ["丙", 2, 1]]);
  const m = memory();
  const [one, two] = batches(FIT, null, 2, m, t).map((b) => ({ list: names(b), exhausted: b.exhausted }));
  ok(one.list.length === 5 && one.list.slice(0, 4).every((x) => x.length === 2 && x.includes("甲")) && ["乙丙", "丙乙"].includes(one.list[4]) && !one.exhausted, "帶常用字的組合用完才放寬常用度", one);
  ok(two.list[0].length === 2 && two.list.slice(1, 4).every((x) => x.length === 1), "雙字名全部用完才輪到單字名", two);
  ok(two.exhausted && two.list.length === 5 && m.seen.size === 5, "全部看過一輪要回報，從看過的補滿並重新起算", two);

  const h = mini([["甲", 5, 1, "", "jiǎ"], ["丑", 5, 1, "", "jiǎ"], ["乙", 5, 1, "", "yǐ"]]);
  const hb = names(h.pickNames(FIT, noLock, memory()));
  ok(hb.slice(0, 4).every((nm) => nm.includes("乙")) && !hb[4].includes("乙"), "同音的兩個字要最後才放寬", hb);

  // 符合的字 26 個（650 個組合，超過 600）：全部用完才收下一層
  const letters = "abcdefghijklmnopqrstuvwxyz".split("");
  const wide = mini(letters.map((x) => [x, 3, 1]).concat([["甲", 5, 0], ["乙", 5, 0]]));
  const order = batches(FIT, null, 132, null, wide).flatMap(names);
  const firstLow = order.findIndex((nm) => /[甲乙]/.test(nm));
  ok(firstLow === 650 && order.length === 660 && new Set(order).size === 660, "一層的組合用完才收下一層", firstLow);
}

// ---------- 特殊需求的排除字 ----------
{
  const first = batches(cond({ gender: "male", qualities: ["cunning_scheming"] }), null, 10).flatMap(names).join("");
  const excludeChars = Array.from(new Set(first)).slice(0, 12).concat("乂");
  const r = batches(cond({ gender: "male", qualities: ["cunning_scheming"], excludeChars }), null, 10);
  ok(r.every((b) => b.chosen.length === 5 && names(b).every((nm) => !excludeChars.some((ch) => nm.includes(ch)))), "排除的字不能出現", excludeChars.join(""));
  const left = (n) => cond({ excludeChars: BASE.chars.slice(n).map((c) => c.char) });
  same(names(core.pickNames(left(1), noLock, memory())), [BASE.chars[0].char], "排除到剩一個字時只有單字名");
  same(core.pickNames(left(0), noLock, memory()).chosen, [], "全部排除時沒有名字");
}

// ---------- 鎖定字：不限位置、首字、末字 ----------
{
  // 鎖的字故意選常用度 1、又不符合條件的，照樣要找得到
  const c = cond({ gender: "male", qualities: ["scholarly"] });
  const rare = BASE.chars.find((x) => x.popularity === 1 && x.gender === "neutral" && hits(x.char, c) === 0).char;
  ["雲", rare].forEach((ch) => [null, 0, 1].forEach((pos) => {
    const r = batches(c, lockOf(ch, pos), 6);
    const all = r.flatMap(names);
    const others = r.map((b) => names(b).map((nm) => nm.replace(ch, "")));
    ok(all.length === 30 && new Set(all).size === 30, "鎖定：每批 5 個不重複的名字", [ch, pos]);
    ok(all.every((nm) => (pos === null ? nm.includes(ch) : nm[pos] === ch)), "鎖定的字不在指定位置", [ch, pos, all.slice(0, 5)]);
    if (pos === null) ok(all.some((nm) => nm[0] === ch) && all.some((nm) => nm[1] === ch), "只鎖字時前後位置都要有", ch);
    ok(others.every((o) => new Set(o).size === 5), "鎖定：同一批另一個字不能重複", others[0]);
    ok(others.flat().every((x) => hits(x, c) > 0 && info(x).popularity >= 2 && ["male", "neutral"].includes(info(x).gender)), "鎖定：另一個字要符合條件", [ch, pos, others.flat().filter((x) => hits(x, c) === 0)]);
  }));

  // 符合條件的字用完才收下一層
  const c2 = cond({ gender: "female", personalities: ["leng_yan"] });
  const fit = core.candidatePool(c2).filter((x) => x.char !== "雲" && hits(x.char, c2) > 0).length;
  const order = batches(c2, lockOf("雲", 0), Math.ceil(fit / 5) + 2).flatMap(names).map((nm) => hits(nm[1], c2) > 0);
  ok(fit >= 30 && order.lastIndexOf(true) === fit - 1 && order.indexOf(false) === fit, "鎖定：符合的字用完才收下一層", [fit, order.indexOf(false), order.lastIndexOf(true)]);

  // 鎖定字常用度 1：甲（2）照樣相配；乙（常用度 1）、丙（同音）放寬後才出現；單字名最後，固定在末字時沒有單字名
  const t = mini([["鎖", 1, 0], ["甲", 2, 1], ["乙", 1, 1], ["丙", 5, 1, "", "鎖"]]);
  const at0 = t.pickNames(FIT, lockOf("鎖", 0), memory());
  ok(names(at0)[0] === "鎖甲" && names(at0).slice(1, 3).sort().join() === ["鎖乙", "鎖丙"].sort().join() && names(at0)[3] === "鎖" && names(at0).length === 4 && at0.exhausted, "鎖定：放寬順序", names(at0));
  same(names(t.pickNames(FIT, lockOf("鎖", 1), memory())).sort(), ["甲鎖", "乙鎖", "丙鎖"].sort(), "鎖定在末字時不能有單字名");
}

// ---------- 頁面示範卡：字義和字庫相同，而且在標示的條件下抽得到 ----------
{
  const HANZI = ["古風武俠", "現代都市", "校園青春", "懸疑驚悚"];
  const check = (card, c, what) => {
    const lines = card.match(/candidate-meaning">(.*?)<\/div>/)[1].split("<br>");
    const given = lines.map((l) => l[0]).join("");
    lines.forEach((l) => ok(l === l[0] + "：" + info(l[0]).meaning, "示範卡字義和字庫不同", l));
    ok(card.slice(0, card.indexOf("<")).endsWith(given), "示範卡名字和字義對不上", given);
    const tagged = parse(card.slice(0, card.indexOf("</p>") + 1 || card.length)); // 只看卡片，不看後面的說明
    ok(c.qualities.length + c.personalities.length > 0 && [tagged.qualities, tagged.personalities].join("|") === [c.qualities, c.personalities].join("|"), "示範卡的標籤和條件對不上", what);
    ok(candidates(c).all.has(given), "示範卡的名字在標示條件下抽不到", [what, given]);
  };
  const parse = (text) => cond({
    gender: /｜女/.test(text) ? "female" : /｜男/.test(text) ? "male" : "unisex",
    qualities: QUALITIES.filter((q) => q.labels.some((l) => text.includes("氣質「" + l + "」") || text.includes("氣質：" + l + "<"))).map((q) => q.id),
    personalities: PERSONALITIES.filter((p) => text.includes("性格「" + p.label + "」") || text.includes("性格：" + p.label + "<")).map((p) => p.id),
  });
  let cards = 0;
  read("novel-name", "index.html").split('<p class="hero-demo-label">').slice(1).forEach((block) => {
    const what = block.slice(0, block.indexOf("</p>"));
    if (!HANZI.some((s) => what.startsWith(s))) return;
    cards += 1;
    check(block.split(/<div class="candidate-name"[^>]*>/)[1], parse(what), what);
  });
  ok(cards === 4, "說明區的漢字類示範卡要有 4 張", cards);
  const home = read("index.html").split('<div class="candidate-name">');
  ok(home.length === 2, "首頁示範卡數量", home.length - 1);
  check(home[1], parse(home[1]), "首頁");
}

// ---------- 姓名庫類共用的檢查工具 ----------
const nameOf = (e) => (e.kind === "person" ? e.given : e.name);
const list = (r) => r.chosen.map(nameOf);
const scond = (o) => cond(Object.assign({ nameKinds: [] }, o));
const draw = (c, conds, count, seen) => {
  const s = seen || new Set();
  return Array.from({ length: count }, () => c.pickNames(conds, s, nameOf));
};
const hanzi = (e) => Array.from(new Set(nameOf(e).match(/\p{Script=Han}/gu) || []));
const shares = (r) => { const all = r.chosen.flatMap(hanzi); return new Set(all).size < all.length; };
const fitOf = (e, c) => c.qualities.filter((q) => e.qualityTags.includes(q)).length + c.personalities.filter((p) => e.personalities.includes(p)).length;
// 自編資料：count 個名字，漢字各不相同
let nextChar = 0x4e00;
const make = (count, kind, o) => Array.from({ length: count }, () => {
  const nm = String.fromCharCode(nextChar++);
  return Object.assign({ kind, gender: "neutral", qualityTags: [], personalities: [], identities: [] }, kind === "person" ? { given: nm } : { name: nm }, o);
});
const Q = { qualityTags: ["q"] };
const QP = { qualityTags: ["q"], personalities: ["p"] };

// 應該收進候選的名字：硬性條件篩過，由符合數高的往低排，第一批 5 個會用到的那幾層
function expected(entries, c) {
  const pool = entries.filter((e) => (c.nameKinds.length === 0 || c.nameKinds.includes(e.kind)) && (c.gender === "unisex" || [c.gender, "neutral"].includes(e.gender)) &&
    c.excludeChars.every((ch) => !nameOf(e).includes(ch)));
  const fits = pool.map((e) => fitOf(e, c)).sort((a, b) => b - a);
  const lowest = fits.length ? fits[Math.min(4, fits.length - 1)] : 0;
  return new Set(pool.filter((e) => fitOf(e, c) >= lowest));
}

const lowestOf = (pool, c) => Math.min(...Array.from(pool, (e) => fitOf(e, c)));
// 真資料：每種類型 × 性別 × 單一氣質或性格都抽得滿 5 個，而且第一批就是最符合條件的
function checkFirstBatch(c, entries, conds, what, times) {
  const pool = expected(entries, conds);
  const lowest = lowestOf(pool, conds);
  for (let i = 0; i < times; i++) {
    const r = draw(c, conds, 1)[0];
    ok(new Set(list(r)).size === 5 && !r.exhausted, "姓名庫：抽不滿 5 個", [what, list(r)]);
    ok(r.chosen.every((e) => pool.has(e)) && Array.from(pool).every((e) => fitOf(e, conds) === lowest || r.chosen.includes(e)), "姓名庫：第一批不是最符合條件的名字", [what, list(r)]);
  }
}
// 一直抽到看完一輪：每個候選都出現過，中途不重複
function checkOneRound(c, entries, conds, what) {
  const total = expected(entries, conds).size;
  const seen = new Set();
  const got = [];
  let r = draw(c, conds, 1, seen)[0];
  for (; !r.exhausted && got.length <= total; r = draw(c, conds, 1, seen)[0]) got.push(...list(r));
  ok(new Set(got).size === got.length && got.length === total - (total % 5), "姓名庫：看完一輪之前不能重複，也不能提早結束", [what, got.length, total]);
}
// 說明區的示範卡：身分、性格和資料相同，而且在標示條件下抽得到。shownIs(顯示的姓名, 一筆資料) 判斷是不是同一個名字。
function checkDemoCards(styleLabel, data, shownIs) {
  const KIND_LABELS = { 人名: "person", 代號: "code", 外星名: "alien" };
  const found = [];
  read("novel-name", "index.html").split('<p class="hero-demo-label">').slice(1).forEach((block) => {
    const what = block.slice(0, block.indexOf("</p>"));
    if (!what.startsWith(styleLabel)) return;
    const shown = block.match(/candidate-name"[^>]*>(.*?)</)[1];
    // 取最長的相符名字（科幻資料同時有「夷」和「辛夷」時要認成「辛夷」）
    const e = data.names.filter((x) => shownIs(shown, x)).sort((x, y) => nameOf(y).length - nameOf(x).length)[0];
    if (!e) { ok(false, styleLabel + "示範卡的名字不在資料裡", shown); return; }
    const kind = what.match(/名字類型(?:「[^」]*」)+/);
    const c = scond({
      nameKinds: Object.keys(KIND_LABELS).filter((l) => kind && kind[0].includes("「" + l + "」")).map((l) => KIND_LABELS[l]),
      gender: /｜女/.test(what) ? "female" : /｜男/.test(what) ? "male" : "unisex",
      qualities: QUALITIES.filter((q) => q.labels.some((l) => what.includes("「" + l + "」"))).map((q) => q.id),
      personalities: PERSONALITIES.filter((p) => new RegExp("性格[^、]*「" + p.label + "」").test(what)).map((p) => p.id),
    });
    ok(c.qualities.length + c.personalities.length > 0 && expected(data.names, c).has(e), styleLabel + "示範卡在標示條件下抽不到", [what, shown]);
    const tags = Array.from(block.slice(0, block.indexOf("<p>") + 1 || block.length).matchAll(/candidate-tag">(.*?)</g), (m) => m[1]);
    same(tags.filter((t) => !/：/.test(t)), e.personalities.map((p) => PERSONALITIES.find((x) => x.id === p).label), styleLabel + "示範卡的性格標籤和資料不同");
    same(block.match(/candidate-meaning">(.*?)</)[1], styleLabel + " ・ " + e.identities.map((i) => data.identities.find((x) => x.id === i).label).join("、"), styleLabel + "示範卡的身分和資料不同");
    found.push({ e, shown, block });
  });
  ok(found.length >= 1, "說明區要有" + styleLabel + "示範卡", found.length);
  return found;
}
const fn = (name) => src.match(new RegExp("  function " + name + "\\([\\s\\S]*?\\n  }\\n"))[0]; // 取出頁面程式裡的一個函式

// ---------- 科幻 ----------
{
  const KINDS = ["person", "code", "alien"];

  // 資料格式
  const sciQualities = Array.from(src.matchAll(/\{ id: "(\w+)", byStyle: \{[^}]*scifi: "/g), (m) => m[1]);
  same(sciQualities.length, 7, "科幻的氣質要有 7 種");
  same(new Set(SCIFI.names.map(nameOf)).size, SCIFI.names.length, "科幻資料有重複的名字");
  SCIFI.names.forEach((e) => {
    ok(KINDS.includes(e.kind) && !!nameOf(e) && ["male", "female", "neutral"].includes(e.gender) && !("surname" in e) && (e.kind === "person" ? !("name" in e) : !("given" in e)), "科幻資料的 kind、名字欄位或性別不對", e);
    ok(e.qualityTags.every((q) => sciQualities.includes(q)) && e.personalities.every((p) => PERSONALITIES.some((x) => x.id === p)), "科幻資料有頁面選不到的氣質或性格", e);
    ok(e.identities.length > 0 && e.identities.every((i) => SCIFI.identities.some((x) => x.id === i)), "科幻資料的身分沒有對應的顯示文字", e);
  });

  // 名字類型與性別
  {
    const data = KINDS.flatMap((k) => ["male", "female", "neutral"].flatMap((gender) => make(6, k, { gender })));
    const c = createPoolCore(data);
    [[], ...KINDS.map((k) => [k]), ["person", "alien"], ["code", "alien"], KINDS].forEach((nameKinds) => ["unisex", "male", "female"].forEach((gender) => {
      const got = draw(c, scond({ nameKinds, gender }), 2).flatMap((r) => r.chosen);
      const fromAll = draw(c, scond({ nameKinds, gender }), 60, { has: () => false, add() {}, clear() {} }).flatMap((r) => r.chosen);
      ok(got.length === 10 && got.concat(fromAll).every((e) => nameKinds.length === 0 || nameKinds.includes(e.kind)), "科幻：名字類型不符", [nameKinds, gender]);
      same(new Set(fromAll.map((e) => e.kind)).size, nameKinds.length || 3, "科幻：選到的類型都要抽得到");
      ok(got.concat(fromAll).every((e) => gender === "unisex" || [gender, "neutral"].includes(e.gender)), "科幻：性別不符", [nameKinds, gender]);
      same(new Set(fromAll.map((e) => e.gender)).size, gender === "unisex" ? 3 : 2, "科幻：男或女要加中性，不限要三種都有");
    }));
  }

  // 分層：符合數高的先出完，不夠一批才由下一層補；同一層裡才看類型比例與共用漢字
  {
    const c = scond({ qualities: ["q"], personalities: ["p"] });
    const run = (data, count) => draw(createPoolCore(data), c, count).map((r) => r.chosen.map((e) => fitOf(e, c)).join(""));
    for (let i = 0; i < 40; i++) {
      same(run([...make(30, "person"), ...make(6, "person", Q), ...make(7, "person", QP)], 3), ["22222", "22111", "11100"], "科幻：上一層剩 2 個時下一批要含這 2 個，其餘由下一層補");
      same(run([...make(30, "person"), ...make(3, "person", QP)], 2), ["22200", "00000"], "科幻：完全符合的不到 5 個時要全部出現在第一批");
      same(run([...make(30, "person"), ...make(30, "person", Q), ...make(1, "alien", QP), ...make(7, "code", QP)], 2), ["22222", "22211"], "科幻：類型比例不能讓完全符合的被取代");
      const shared = ["甲－零", "乙－零", "丙－零", "丁－零", "戊－零"].map((name) => ({ kind: "code", name, gender: "neutral", identities: [], ...QP }));
      same(run([...make(30, "person", Q), ...shared], 1), ["22222"], "科幻：完全符合的正好 5 個時，共用漢字也要全部出現在第一批");
    }
    const all = draw(createPoolCore([...make(30, "person"), ...make(20, "person", QP)]), scond({}), 40, { has: () => false, add() {}, clear() {} }).flatMap((r) => r.chosen);
    same(new Set(all.map((e) => fitOf(e, c))).size, 2, "科幻：沒選氣質與性格時全部都是候選");
  }

  // 三類比例：依類型決定，不受各類筆數與符合條件的筆數影響；某類沒有名字時由其他類補
  {
    const ratio = (data, conds) => {
      const c = createPoolCore(data);
      const n = { person: 0, code: 0, alien: 0 };
      for (let i = 0; i < 2000; i++) draw(c, conds, 1)[0].chosen.forEach((e) => { n[e.kind] += 1 / 10000; });
      return n;
    };
    let n = ratio([...make(20, "person"), ...make(60, "code"), ...make(20, "alien")], scond({}));
    near(n.person, 0.7, "科幻：人名要占 70%"); near(n.code, 0.17, "科幻：代號要占 17%"); near(n.alien, 0.13, "科幻：外星名要占 13%");
    n = ratio([...make(20, "person"), ...make(60, "code")], scond({}));
    near(n.person, 70 / 87, "科幻：沒有外星名時由其他類依比例補"); near(n.code, 17 / 87, "科幻：沒有外星名時由其他類依比例補");
    n = ratio([...make(20, "person"), ...make(60, "code"), ...make(20, "alien")], scond({ nameKinds: ["person", "alien"] }));
    near(n.person, 1 / 2, "科幻：自己選兩類時各半"); near(n.alien, 1 / 2, "科幻：自己選兩類時各半");
    n = ratio([...make(20, "person"), ...make(60, "code"), ...make(20, "alien")], scond({ nameKinds: KINDS }));
    KINDS.forEach((k) => near(n[k], 1 / 3, "科幻：三類都選時各三分之一"));
    n = ratio([...make(40, "person", Q), ...make(20, "code")], scond({ nameKinds: ["person", "code"], qualities: ["q"] }));
    same(Math.round(n.person * 1000), 1000, "科幻：自己選兩類時也要先看符合數");
    n = ratio([...make(40, "person"), ...make(20, "code", Q)], scond({ qualities: ["q"] }));
    same(Math.round(n.code * 1000), 1000, "科幻：完全符合的優先，不為了比例去抽不符合的類型");
  }

  // 情感取向：和漢字類相同的倍率，只影響機率
  {
    const c = createPoolCore([...make(1, "person", { gender: "male" }), ...make(1, "person"), ...make(1, "person", { gender: "female" })]);
    const first = (orientation) => {
      const n = { male: 0, neutral: 0, female: 0 };
      for (let i = 0; i < 6000; i++) n[draw(c, scond({ orientation }), 1)[0].chosen[0].gender] += 1 / 6000;
      return n;
    };
    [["danmei", 9, 3, 1], ["baihe", 1, 3, 9], ["yanqing", 1, 1, 1], ["", 1, 1, 1]].forEach(([o, m, x, f]) => {
      const n = first(o);
      const sum = m + x + f;
      near(n.male, m / sum, "科幻：情感取向倍率 " + o); near(n.neutral, x / sum, "科幻：情感取向倍率 " + o); near(n.female, f / sum, "科幻：情感取向倍率 " + o);
    });
  }

  // 同一批不共用漢字（連字號、英數不算），湊不滿才放寬
  {
    const code = (name) => ({ kind: "code", name, gender: "neutral", qualityTags: [], personalities: [], identities: [] });
    const c = createPoolCore(["0X－甲", "0X－乙", "0X－丙", "0X－丁", "0X－戊", "甲－己"].map(code));
    const tight = createPoolCore(["甲－零", "乙－零", "丙－零", "丁－壹", "戊－壹", "己－壹"].map(code));
    for (let i = 0; i < 60; i++) {
      ok(!shares(draw(c, scond({}), 1)[0]), "科幻：還湊得滿時不能共用漢字");
      const r = draw(tight, scond({}), 1)[0];
      ok(r.chosen.length === 5 && !r.exhausted && !shares({ chosen: r.chosen.slice(0, 2) }), "科幻：湊不滿才放寬共用漢字", list(r));
    }
  }

  // 不重複、看完一輪、不到 5 個
  {
    const c = createPoolCore(make(12, "person"));
    const seen = new Set();
    const r = draw(c, scond({}), 3, seen);
    const two = r.slice(0, 2).flatMap(list);
    ok(new Set(two).size === 10 && !r[0].exhausted && !r[1].exhausted, "科幻：看過的名字又出現", two);
    ok(r[2].exhausted && new Set(list(r[2])).size === 5 && list(r[2]).slice(0, 2).every((x) => !two.includes(x)), "科幻：看完一輪要回報，先給剩下沒看過的，再從看過的補滿", list(r[2]));
    same(Array.from(seen).sort(), list(r[2]).sort(), "科幻：看完一輪後要重新起算");
    const few = draw(createPoolCore(make(3, "person")), scond({}), 1)[0];
    ok(few.chosen.length === 3 && few.exhausted, "科幻：真的不到 5 個時有幾個給幾個", list(few));
    same(draw(createPoolCore([]), scond({}), 1)[0].chosen, [], "科幻：沒有候選時不能出錯");
  }

  // 真的資料：每種類型 × 性別 × 單一氣質或性格都抽得滿 5 個，而且都在應收的候選裡
  const sci = createPoolCore(SCIFI.names);
  const kinds = KINDS.filter((k) => SCIFI.names.some((e) => e.kind === k));
  if (!kinds.includes("alien")) console.log("外星名目前沒有資料，略過真資料的外星名檢查");
  [[], ...kinds.map((k) => [k]), ...(kinds.length === 3 ? [["person", "alien"], ["code", "alien"], kinds] : [])].forEach((nameKinds) => ["male", "female", "unisex"].forEach((gender) => {
    [[[], []], ...sciQualities.map((q) => [[q], []]), ...PERSONALITIES.map((p) => [[], [p.id]])].forEach(([qualities, personalities]) => {
      const c = scond({ nameKinds, gender, qualities, personalities });
      const where = [nameKinds.join("+") || "都可以"].concat(label(c)).join(" ");
      checkFirstBatch(sci, SCIFI.names, c, where, nameKinds.length > 1 ? 2 : 10);
      if ((nameKinds.length === 0 || nameKinds.includes("person")) && qualities.length + personalities.length === 0) ok(!shares(draw(sci, c, 1)[0]), "科幻：同一批共用漢字", where);
    });
    // 排除字
    const c = scond({ nameKinds, gender });
    const excludeChars = hanzi(draw(sci, c, 1)[0].chosen[0]).concat("乂");
    ok(draw(sci, Object.assign(c, { excludeChars }), 6).every((r) => r.chosen.length > 0 && list(r).every((nm) => excludeChars.every((ch) => !nm.includes(ch)))), "科幻：排除的字不能出現", excludeChars);
    checkOneRound(sci, SCIFI.names, scond({ nameKinds, gender }), [nameKinds, gender]);
  }));

  // 只有人名加姓；換分類、清空、還原時的名字類型（實際操作另外用瀏覽器檢查）
  const takes = new Function("state", fn("candidateTakesSurname") + "return candidateTakesSurname;");
  same(KINDS.map((kind) => takes({ style: "scifi" })({ kind: "pool", entry: { kind } })), [true, false, false], "科幻：只有人名加姓");
  ok(takes({ style: "japanese" })({ kind: "pool", entry: {} }) && takes({ style: "gufeng" })({ kind: "hanzi" }), "其他分類照樣加姓");
  // 用假的畫面元件執行預選、還原與說明框的程式
  const form = (init) => {
    const state = Object.assign({ gender: "unisex", surnameMode: "random", surnameCustom: "", style: "scifi", nameKinds: [], nameKindsPicked: false, orientation: "", qualities: [], personalities: [], specialRequest: "" }, init);
    const els = {};
    const $ = (sel) => (els[sel] = els[sel] || {});
    const buttons = ["", ...KINDS].map((value) => ({ dataset: { value }, classList: { toggle(_, on) { this.on = on; } } }));
    const $all = (sel) => (sel.includes("nameKind") ? buttons : []);
    const noop = () => {};
    const f = new Function("state", "$", "$all", "document", "renderQualityRow", "updateSurnameRandomHint", "updateStyleAvailability", "updateSpecialRequestHint",
      "let lastCandidates, lastLockMeta;" + ["updateNameKinds", "renderNameKindRow", "nameKindNotice", "restoreSession"].map(fn).join("") + "return { update: updateNameKinds, restore: restoreSession };")(state, $, $all, { querySelector: () => null }, noop, noop, noop, noop);
    const view = () => ({ on: buttons.filter((b) => b.classList.on).map((b) => b.dataset.value).join("+") || "都可以", hidden: $("#name-kind-group").hidden, notice: $("#name-kind-notice").hidden ? "" : $("#name-kind-notice").textContent });
    return { state, f, view };
  };
  [["custom", false, [], "person"], ["compound", false, [], "person"], ["random", false, ["person"], "都可以"], ["none", false, ["person"], "都可以"],
    ["custom", true, [], "都可以"], ["compound", true, ["code", "alien"], "code+alien"], ["random", true, ["person"], "person"]].forEach(([surnameMode, nameKindsPicked, nameKinds, want]) => {
    const t = form({ surnameMode, surnameCustom: "陳", nameKindsPicked, nameKinds });
    t.f.update();
    same(t.view().on, want, "科幻：依姓氏模式預選人名，不覆蓋使用者的選擇 " + [surnameMode, nameKindsPicked]);
  });
  const left = form({ style: "gufeng", surnameMode: "custom", nameKinds: ["code"], nameKindsPicked: true });
  left.f.update();
  same([left.state.nameKinds, left.state.nameKindsPicked, left.view().hidden], [[], false, true], "名字類型只在科幻出現，換分類要回到「都可以」");
  [[{ nameKind: "code" }, "code"], [{ nameKind: "" }, "都可以"], [{}, "都可以"], [{ nameKinds: ["person", "alien"], nameKindsPicked: true }, "person+alien"], [{ nameKinds: [], nameKindsPicked: true }, "都可以"]].forEach(([saved, want]) => {
    const t = form();
    t.f.restore({ state: Object.assign({ style: "scifi", surnameMode: "custom", surnameCustom: "陳" }, saved) });
    same([t.view().on, t.state.nameKindsPicked, t.view().hidden], [want, !!(saved.nameKindsPicked || saved.nameKind), false], "科幻：名字類型還原（含舊紀錄）");
  });
  const hints = Object.fromEntries(Array.from(src.match(/SURNAME_MODE_HINTS = \{([\s\S]*?)\n  \};/)[1].matchAll(/(\w+): "(.*?)",/g), (m) => [m[1], m[2]]));
  same(hints.custom, "科幻的代號（如凱－零七）和外星名不會加上姓氏，其他名字都會。", "第 1 頁自訂輸入的提示");
  ok(hints.compound.endsWith("科幻的代號（如凱－零七）和外星名不會加上姓氏。") && hints.compound.split("不加姓").length === 1, "第 1 頁複姓的提示", hints.compound);
  ["random", "compound", "custom", "none"].forEach((surnameMode) => {
    const hint = {};
    new Function("state", "$", "SURNAME_MODE_HINTS", "CHINESE_SURNAME_STYLES", fn("updateSurnameRandomHint") + "updateSurnameRandomHint();")({ surnameMode, style: "" }, (sel) => (sel.includes("random") ? hint : {}), hints, []);
    same([hint.hidden, hint.textContent], [surnameMode === "none", hints[surnameMode] || ""], "第 1 頁姓氏提示要跟著姓氏模式");
  });
  const notice = new Function(fn("nameKindNotice") + "return nameKindNotice;")();
  [[[], "custom", "姓氏「陳」只會加在人名上，代號和外星名不會有姓氏。"], [KINDS, "compound", "複姓只會加在人名上，代號和外星名不會有姓氏。"],
    [[], "random", "隨機姓氏只會加在人名上，代號和外星名不會有姓氏。"], [["person", "alien"], "custom", "姓氏「陳」只會加在人名上，外星名不會有姓氏。"],
    [["code"], "custom", "代號不會有姓氏，前一頁選的姓氏「陳」用不到。想要有姓氏，請加選「人名」。"],
    [["alien", "code"], "compound", "代號和外星名不會有姓氏，前一頁選的複姓用不到。想要有姓氏，請加選「人名」。"],
    [["alien"], "random", "外星名不會有姓氏。"], [["person"], "custom", ""], [["person"], "random", ""], [[], "none", ""], [["code"], "none", ""]].forEach(([kinds, mode, want]) => same(notice(kinds, mode, "陳"), want, "科幻：姓氏說明框的文字"));
  ["onStyleChange", "clearStep1Fields", "clearStep2Fields", "updateStyleAvailability"].forEach((name) => ok(fn(name).includes("updateNameKinds();"), name + " 要更新名字類型"));

  checkDemoCards("科幻", SCIFI, (shown, x) => (x.kind === "person" ? shown.endsWith(x.given) : shown === x.name)); // 人名卡前面有姓
}

// ---------- 西方奇幻、日系輕小說 ----------
["fantasy", "japanese"].forEach((style) => {
  const NAME = { fantasy: "西方奇幻", japanese: "日系輕小說" }[style];
  const DATA = POOLS[style];
  const free = () => ({ has: () => false, add() {}, clear() {} }); // 不記已看過
  const partOf = (nm) => (style === "fantasy" ? [nm.normalize("NFD")[0].toUpperCase()] : nm.match(/\p{Script=Han}/gu) || []); // 同一批不能重複的部分
  const clash = (r) => { const all = list(r).flatMap((nm) => Array.from(new Set(partOf(nm)))); return new Set(all).size < all.length; };
  // 自編資料：part 是字首字母（奇幻）或漢字（日系），相同就算共用；不給就各不相同
  let serial = 0;
  const one = (part, o) => {
    serial += 1;
    const own = String.fromCharCode(style === "fantasy" ? 65 + (serial % 26) : 0x4e00 + serial);
    const tail = style === "fantasy" ? "x" + serial : part ? String.fromCharCode(0x4e00 + serial) : "";
    return Object.assign({ name: (part || own) + tail, gender: "neutral", qualityTags: [], personalities: [], identities: [] }, o);
  };
  const many = (count, o, part) => Array.from({ length: count }, () => one(part, o));
  const X = style === "fantasy" ? ["A", "B", "C", "D", "F"] : ["翔", "陽", "月", "花", "海"];

  // 資料格式
  const qualities = Array.from(src.matchAll(new RegExp('\\{ id: "(\\w+)", byStyle: \\{[^}]*' + style + ': "', "g")), (m) => m[1]);
  same(qualities.length, 8, NAME + "的氣質要有 8 種");
  same(new Set(DATA.names.map((e) => e.name)).size, DATA.names.length, NAME + "資料有重複的名字");
  DATA.names.forEach((e) => {
    ok(typeof e.name === "string" && ["male", "female", "neutral"].includes(e.gender) && !("kind" in e) && !("given" in e) && !("surname" in e), NAME + "資料的欄位或性別不對", e);
    ok(style === "fantasy" ? /^\p{Script=Latin}[\p{Script=Latin}\p{M}'’ -]*$/u.test(e.name) : /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u.test(e.name) && /^[A-Z][A-Za-z'-]*$/.test(e.reading), NAME + "資料的名字或讀音寫法不對", e);
    ok(e.qualityTags.every((q) => qualities.includes(q)) && e.personalities.every((p) => PERSONALITIES.some((x) => x.id === p)), NAME + "資料有頁面選不到的氣質或性格", e);
    ok([e.qualityTags, e.personalities, e.identities].every((a) => new Set(a).size === a.length), NAME + "資料的標籤重複", e);
    ok(e.identities.length > 0 && e.identities.every((i) => DATA.identities.some((x) => x.id === i)), NAME + "資料的身分沒有對應的顯示文字", e);
  });
  same(new Set(DATA.surnames.map((s) => s.surname)).size, DATA.surnames.length, NAME + "有重複的姓氏");
  ok(DATA.surnames.every((s) => s.surname && (style === "fantasy" || s.reading)), NAME + "的姓氏缺少文字或讀音");

  // 性別是硬性條件：男或女加中性，不限三種都有
  {
    const c = createPoolCore(["male", "female", "neutral"].flatMap((gender) => many(8, { gender })), style);
    ["unisex", "male", "female"].forEach((gender) => {
      const got = draw(c, scond({ gender }), 60, free()).flatMap((r) => r.chosen);
      ok(got.length === 300 && got.every((e) => gender === "unisex" || [gender, "neutral"].includes(e.gender)), NAME + "：性別不符", gender);
      same(new Set(got.map((e) => e.gender)).size, gender === "unisex" ? 3 : 2, NAME + "：男或女要加中性，不限要三種都有");
    });
    const all = draw(c, scond({ gender: "male" }), 4).flatMap((r) => r.chosen); // 16 個可用，第 4 批會看完一輪
    ok(all.every((e) => e.gender !== "female"), NAME + "：名字用完也不能拿另一種性別來補");
  }

  // 分層：完全符合的先出完才由下一層補；不共用漢字或字首只在同一層裡適用
  {
    const c = scond({ qualities: ["q"], personalities: ["p"] });
    const run = (data, count) => draw(createPoolCore(data, style), c, count).map((r) => r.chosen.map((e) => fitOf(e, c)).join(""));
    for (let i = 0; i < 40; i++) {
      same(run([...many(30), ...many(6, Q), ...many(7, QP)], 3), ["22222", "22111", "11100"], NAME + "：上一層剩 2 個時下一批要含這 2 個，其餘由下一層補");
      same(run([...many(30), ...many(3, QP)], 2), ["22200", "00000"], NAME + "：完全符合的不到 5 個時要全部出現在第一批");
      same(run([...many(30, Q), ...many(5, QP, X[0])], 1), ["22222"], NAME + "：完全符合的正好 5 個時，共用漢字或字首也要全部出現在第一批");
    }
  }

  // 同一批不共用漢字或字首，湊不滿才放寬
  {
    const c = createPoolCore([...many(6, {}, X[0]), ...X.slice(1).map((x) => one(x))], style);
    const tight = createPoolCore([...many(4, {}, X[0]), ...many(4, {}, X[1])], style);
    for (let i = 0; i < 60; i++) {
      ok(!clash(draw(c, scond({}), 1)[0]), NAME + "：還湊得滿時不能共用漢字或字首");
      const r = draw(tight, scond({}), 1)[0];
      ok(r.chosen.length === 5 && !r.exhausted && !clash({ chosen: r.chosen.slice(0, 2) }), NAME + "：湊不滿才放寬共用漢字或字首", list(r));
    }
    if (style === "fantasy") {
      const accent = createPoolCore(["Élodie", "Eve", "Bea", "Cora", "Dora", "Flora"].map((name) => Object.assign(one("A"), { name })), style);
      for (let i = 0; i < 40; i++) ok(!clash(draw(accent, scond({}), 1)[0]), "西方奇幻：É 和 E 要算同一個字首");
    }
  }

  // 情感取向：和其他分類相同的倍率，只影響機率
  {
    const c = createPoolCore([one(X[0], { gender: "male" }), one(X[1]), one(X[2], { gender: "female" })], style);
    [["danmei", 9, 3, 1], ["baihe", 1, 3, 9], ["yanqing", 1, 1, 1], ["", 1, 1, 1]].forEach(([orientation, m, x, f]) => {
      const n = { male: 0, neutral: 0, female: 0 };
      for (let i = 0; i < 6000; i++) n[draw(c, scond({ orientation }), 1)[0].chosen[0].gender] += 1 / 6000;
      ["male", "neutral", "female"].forEach((g, i) => near(n[g], [m, x, f][i] / (m + x + f), NAME + "：情感取向倍率 " + orientation));
    });
    const d = createPoolCore([...many(20, { gender: "male" }), ...many(5, Object.assign({ gender: "female" }, Q))], style);
    ok(draw(d, scond({ orientation: "danmei", qualities: ["q"] }), 1)[0].chosen.every((e) => e.gender === "female"), NAME + "：情感取向不能蓋過符合數");
  }

  // 看完一輪、不到 5 個、鎖住整個名字
  {
    const data = many(12);
    const c = createPoolCore(data, style);
    const seen = new Set();
    const r = draw(c, scond({}), 3, seen);
    const two = r.slice(0, 2).flatMap(list);
    ok(new Set(two).size === 10 && !r[0].exhausted && !r[1].exhausted, NAME + "：看過的名字又出現", two);
    ok(r[2].exhausted && new Set(list(r[2])).size === 5 && list(r[2]).slice(0, 2).every((x) => !two.includes(x)), NAME + "：看完一輪要回報，先給剩下沒看過的，再從看過的補滿", list(r[2]));
    same(Array.from(seen).sort(), list(r[2]).sort(), NAME + "：看完一輪後要重新起算");
    const few = draw(createPoolCore(many(3), style), scond({}), 1)[0];
    ok(few.chosen.length === 3 && few.exhausted, NAME + "：真的不到 5 個時有幾個給幾個", list(few));
    draw(c, scond({ lockedName: data[3].name }), 3).forEach((x) => same(list(x), [data[3].name], NAME + "：鎖住整個名字時每批只有這一個"));
  }

  // 真的資料
  const c = createPoolCore(DATA.names, style);
  const thin = [];
  const genders = { male: "男", female: "女", unisex: "不限" };
  Object.keys(genders).forEach((gender) => {
    const singles = [...qualities.map((q) => [[q], []]), ...PERSONALITIES.map((p) => [[], [p.id]])];
    [[[], []], ...singles].forEach(([qs, ps]) => checkFirstBatch(c, DATA.names, scond({ gender, qualities: qs, personalities: ps }), [NAME, gender, qs, ps].join(" "), 10));
    singles.forEach(([qs, ps]) => {
      const conds = scond({ gender, qualities: qs, personalities: ps });
      const count = DATA.names.filter((e) => (gender === "unisex" || [gender, "neutral"].includes(e.gender)) && fitOf(e, conds) > 0).length;
      const text = qs.length ? src.match(new RegExp('id: "' + qs[0] + '", byStyle: \\{[^}]*' + style + ': "([^"]+)"'))[1] : PERSONALITIES.find((p) => p.id === ps[0]).label;
      if (count < 5) thin.push(genders[gender] + text + " " + count);
    });
    // 一個氣質加一個性格連抽 10 批：性別全對，符合數只會往下走
    qualities.forEach((q) => PERSONALITIES.forEach((p) => {
      const conds = scond({ gender, qualities: [q], personalities: [p.id] });
      const got = draw(c, conds, 10).flatMap((r) => r.chosen);
      ok(got.every((e) => gender === "unisex" || [gender, "neutral"].includes(e.gender)), NAME + "：真資料抽到不符的性別", [gender, q, p.id]);
      ok(got.every((e, i) => i === 0 || fitOf(got[i - 1], conds) >= fitOf(e, conds)), NAME + "：符合較少的名字比較早出現", [gender, q, p.id]);
    }));
    const r = draw(c, scond({ gender }), 6);
    ok(r.every((b) => !clash(b)), NAME + "：同一批共用漢字或字首", list(r.find(clash) || r[0]));
    checkOneRound(c, DATA.names, scond({ gender }), [NAME, gender]);
  });
  // 每格（性別 × 單一氣質或性格，男女都含中性）至少 5 個：資料整理完之前只列出，不算失敗
  if (thin.length) console.log("提醒：" + NAME + "有 " + thin.length + " 格不到 5 個名字（不算失敗）：" + thin.join("、"));
  if (style === "japanese") {
    const excludeChars = hanzi(draw(c, scond({}), 1)[0].chosen[0]).concat("乂");
    ok(draw(c, scond({ excludeChars }), 8).every((r) => r.chosen.length === 5 && list(r).every((nm) => excludeChars.every((ch) => !nm.includes(ch)))), "日系輕小說：排除的字不能出現", excludeChars);
  }

  // 姓名順序與讀音：執行頁面組卡片的程式
  const cardOf = (entry, surname) => new Function("state", "STYLE_LABELS", "namePoolByStyle", "extraByStyle", "ORIENTATION_LABELS", fn("candidateTakesSurname") + fn("poolNameOf") + fn("qualityLabelFor") + fn("finalizeCandidate") + "return finalizeCandidate;")(
    { style, qualities: [], personalities: [], orientation: "" }, { [style]: NAME }, POOLS, { gufeng: { personalities: PERSONALITIES } }, {})({ kind: "pool", entry }, 0, surname);
  const s = DATA.surnames[0];
  DATA.names.slice(0, 5).concat(Object.assign({}, DATA.names[0], { gender: "neutral" })).forEach((e) => {
    const card = cardOf(e, s.surname);
    same([card.fullName, card.pinyin], style === "fantasy" ? [e.name + " " + s.surname, ""] : [s.surname + " " + e.name, s.reading + " " + e.reading], NAME + "：姓名順序或讀音不對");
    same([cardOf(e, "").fullName, cardOf(e, "").pinyin], [e.name, e.reading || ""], NAME + "：不加姓時只有名字");
    same(card.meaningSummary, NAME + " ・ " + e.identities.map((i) => DATA.identities.find((x) => x.id === i).label).join("、"), NAME + "：卡片只顯示分類與身分，不顯示性別");
  });

  // 說明區的示範卡
  checkDemoCards(NAME, DATA, (shown, x) => (style === "fantasy" ? shown.startsWith(x.name + " ") : shown.endsWith(" " + x.name))).forEach(({ e, shown, block }) => {
    const s2 = DATA.surnames.find((x) => x.surname === (style === "fantasy" ? shown.slice(e.name.length + 1) : shown.slice(0, -e.name.length - 1)));
    ok(!!s2, NAME + "示範卡的姓氏不在資料裡", shown);
    if (s2 && style === "japanese") same(block.match(/candidate-pinyin"[^>]*>(.*?)</)[1], s2.reading + " " + e.reading, "日系輕小說示範卡的讀音和資料不同");
  });
});

// ---------- 卡片標籤：只標真的符合的氣質與性格 ----------
{
  const allQ = QUALITIES.map((q) => q.id);
  const allP = PERSONALITIES.map((p) => p.id);
  const card = (style, c) => new Function("state", "core", "NG", "STYLE_LABELS", "namePoolByStyle", "extraByStyle", "ORIENTATION_LABELS", "qualityLabelFor", fn("candidateTakesSurname") + fn("poolNameOf") + fn("finalizeCandidate") + "return finalizeCandidate;")(
    { style, qualities: allQ, personalities: allP, orientation: "yanqing" }, core, NG, {}, Object.assign({ scifi: SCIFI }, POOLS), { gufeng: { personalities: PERSONALITIES } }, { yanqing: "言情" }, (id) => id)(c, 0, "").matchedTags;
  const labelOf = (id) => PERSONALITIES.find((p) => p.id === id).label;
  ["俠雲", "幽暗", "安", "乂"].forEach((name) => {
    const infos = Array.from(name).map(info);
    const has = (key, id) => infos.some((i) => (i[key] || []).includes(id));
    same(card("gufeng", { kind: "hanzi", chars: Array.from(name) }), allQ.filter((q) => has("qualityTags", q)).map((q) => "氣質：" + q)
      .concat(allP.filter((p) => has("personalityTags", p)).map((p) => "性格：" + labelOf(p)), "情感取向：言情"), "漢字類卡片只能標真的符合的條件");
  });
  Object.entries(Object.assign({ scifi: SCIFI }, POOLS)).forEach(([style, data]) => data.names.slice(0, 60).forEach((entry) => {
    same(card(style, { kind: "pool", entry }), entry.personalities.map(labelOf).concat(allQ.filter((q) => entry.qualityTags.includes(q)).map((q) => "氣質：" + q), "情感取向：言情"), "姓名庫類卡片只能標真的符合的氣質");
  }));
}

console.log((failures ? "共 " + failures + " 項不符" : "全部通過") + "，檢查 " + checks + " 項");
process.exit(failures ? 1 : 0);
