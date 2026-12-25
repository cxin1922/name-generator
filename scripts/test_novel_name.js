/*
  小說取名漢字類（古風武俠、現代都市、校園青春、懸疑驚悚）的抽字測試（2026-12-25）。
  用法（從專案根目錄執行，需要 Node.js，約 1 分鐘內跑完）：
    node scripts/test_novel_name.js          全部通過才會印「全部通過」
    node scripts/test_novel_name.js --show   另外印出每個「性別 × 氣質或性格」連抽 10 次的用字統計
  做法：抽出 js/novel-name.js 的 NOVEL-CORE（不碰網頁）與 js/shared.js 直接執行，寫法同 test_baby_name.js。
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
const page = { addEventListener() {} };
const NG = new Function("window", "document", "localStorage", "sessionStorage", read("js", "shared.js") + "\nreturn NG;")(page, page, {}, {});
const BASE = JSON.parse(read("data", "chars-base.json"));
const PERSONALITIES = JSON.parse(read("data", "novel-extra-gufeng.json")).personalities;
const QUALITIES = Array.from(src.matchAll(/\{ id: "(\w+)", byStyle: \{([^}]+)\}/g), (m) => ({ id: m[1], labels: Array.from(m[2].matchAll(/"([^"]+)"/g), (x) => x[1]) }));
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

// 真的字庫裡，某個條件下應該收進候選的組合（全部列出來逐一比對）
function candidates(c) {
  const pool = BASE.chars.filter((x) => (c.gender === "unisex" || [c.gender, "neutral"].includes(x.gender)) && !c.excludeChars.includes(x.char)).map((x) => x.char);
  const layers = new Map();
  pool.forEach((a) => pool.forEach((b) => {
    if (!goodPair(a, b)) return;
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
    ["unisex", ["rational_precise"], ["jiao_xia"]], ["female", ["scholarly"], ["leng_yan"]]].forEach(([gender, qualities, personalities]) => {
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
  female: ["rational_precise", "folk_grassroots", "hao_mai", "jian_yi", "leng_yan", "shen_mi", "gao_leng"],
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
      ok(x.chars.every((ch) => gender === "unisex" || [gender, "neutral"].includes(info(ch).gender)), "性別不符", where);
      ok(!(q || p) || x.chars.some((ch) => hits(ch, c) > 0), "有選條件時至少一個字要符合", where);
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
    check(block.split('<div class="candidate-name">')[1], parse(what), what);
  });
  ok(cards === 4, "說明區的漢字類示範卡要有 4 張", cards);
  const home = read("index.html").split('<div class="candidate-name">');
  ok(home.length === 2, "首頁示範卡數量", home.length - 1);
  check(home[1], parse(home[1]), "首頁");
}

console.log((failures ? "共 " + failures + " 項不符" : "全部通過") + "，檢查 " + checks + " 項");
process.exit(failures ? 1 : 0);
