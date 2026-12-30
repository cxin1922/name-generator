/*
  中文名字翻譯日文韓文的邏輯測試（2026-12-24）。
  用法（從專案根目錄執行，需要 Node.js）：
    node scripts/test_name_translate.js                平行跑完全部段落，全部通過才會印「全部段落通過」
    node scripts/test_name_translate.js --part=段落    只跑一段：rules（規則與樣本）、wade（取名工具的威妥瑪拼法）、privacy（隱私）、bulk（大量，可加 --shard=1/4）
    node scripts/test_name_translate.js --show         印出 11 個樣本，與用固定種子抽的 10 個姓名榜組合
  做法：抽出 js/name-translate.js 的 NT-CORE（不碰網頁），逐項驗收 docs/specs/name-translate-design.md 第十二節 1 到 9。
  大量測試的預期值在這裡直接查資料檔另外算一次，不用頁面程式的函式。
  任何一項不符就印「不符：」並以結束碼 1 結束。名字都是虛構的，或是姓名榜的名加常見姓。
*/
const fs = require("fs");
const path = require("path");

const ROOT = path.dirname(__dirname);
const read = (...f) => fs.readFileSync(path.join(ROOT, ...f), "utf8");
const src = read("js", "name-translate.js").replace(/\r\n/g, "\n");
const a = src.indexOf("// ===== NT-CORE:START");
const b = src.indexOf("// ===== NT-CORE:END");
if (a < 0 || b < 0) throw new Error("找不到 NT-CORE 標記");
const NT = new Function(src.slice(a, b) + "\nreturn { createNtCore, ntCheckInput, ntRomajiOne, ntKrRoman, ntKrWord, ntInitialLaw, ntToHira, ntToKata, ntToneless };")();
const DATA = JSON.parse(read("data", "name-translate.json"));
const SOUNDS = JSON.parse(read("data", "char-sounds.json"));
const COMMON = JSON.parse(read("data", "common-names.json"));
const core = NT.createNtCore(DATA, SOUNDS);
const romaji = (k, native) => { const x = NT.ntRomajiOne(k, native); return x.charAt(0).toUpperCase() + x.slice(1); };

const cells = (x) => x.found.map((f) => f.roman).join(" ");
const flag = (k) => (process.argv.find((x) => x.startsWith("--" + k + "=")) || "").split("=")[1] || "";
const PART = flag("part");
const SHOW = process.argv.includes("--show");
const JOBS = ["rules", "wade", "privacy", "bulk --shard=1/4", "bulk --shard=2/4", "bulk --shard=3/4", "bulk --shard=4/4"];
if (PART && !["rules", "wade", "privacy", "bulk"].includes(PART)) { console.log("沒有這個段落：" + PART); process.exit(1); }

let checks = 0;
let failures = 0;
function ok(cond, what, detail) {
  checks += 1;
  if (cond) return;
  failures += 1;
  if (failures <= 40) console.log("不符：" + what + (detail === undefined ? "" : " " + JSON.stringify(detail)));
}
const eq = (got, want, what) => ok(JSON.stringify(got) === JSON.stringify(want), what, { 得到: got, 應是: want });

const TOP100 = Array.from(COMMON.surnames.single).slice(0, 100);
function rankedNames() { // 各版姓名榜的名：前 100 名、單名、疊字、各年代，加上全名榜去掉姓的部分
  const out = new Set();
  Object.values(COMMON.ed).forEach((e) => {
    ["given", "single", "redup"].forEach((t) => { if (e[t]) ["m", "f"].forEach((g) => e[t][g].forEach((r) => out.add(r[0]))); });
    e.decades.forEach((d) => ["m", "f"].forEach((g) => d[g].forEach((r) => out.add(r[0]))));
    ["m", "f"].forEach((g) => e.full[g].forEach((r) => out.add(Array.from(r[0]).slice(1).join(""))));
    e.unisex.forEach((r) => out.add(Array.from(r[0]).slice(1).join("")));
  });
  return Array.from(out);
}

const SAMPLES = [["沈", "知夏"], ["梁", "承野"], ["梁", "玥言"], ["林", "澤宇"], ["李", "柔安"], ["歐陽", "予晴"],
  ["吳", "彥禾"], ["顏", "啟嵐"], ["曾", "樂"], ["", "沐恩"], ["何", "予律"]];

function describe(s, g) {
  const r = core.translate(s, g);
  const part = (x, f) => (x.complete ? f(x) : "不組成（" + x.missing.join("、") + "；查得到：" + x.found.map((y) => y.c + y.text).join("、") + "）");
  return [s + g, part(r.jpSound, (x) => x.kata + "／" + x.hira + "［" + cells(x) + "］"), part(r.jpHanja, (x) => x.hira + "／" + x.kata + "［" + cells(x) + "］"),
    r.shape.text + (r.shape.same ? "（和台灣字形相同）" : "") + (r.shape.missing.length ? "（" + r.shape.missing.join("、") + "）" : ""),
    part(r.krSound, (x) => x.text + "［" + cells(x) + "］"),
    part(r.krHanja, (x) => x.text + (x.spaced ? "／" + x.spaced : "") + "［" + cells(x) + "］" + (x.surnameRoman ? "姓：標準 " + x.surnameRoman.std + "、常見 " + x.surnameRoman.common : "")),
    part(r.pinyin, (x) => x.text), part(r.wade, (x) => x.text)].join(" | ");
}

if (SHOW) {
  SAMPLES.forEach(([s, g]) => console.log(describe(s, g)));
  let seed = 20261224;
  const rnd = () => { // mulberry32
    seed = (seed + 0x6D2B79F5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const names = rankedNames();
  console.log("== 種子 " + seed + " 抽的 10 個");
  for (let i = 0; i < 10; i++) console.log(describe(TOP100[Math.floor(rnd() * 100)], names[Math.floor(rnd() * names.length)]));
  process.exit(0);
}

if (!PART) {
  const { spawn } = require("child_process");
  const start = Date.now();
  Promise.all(JOBS.map((p) => new Promise((done) => {
    let out = "";
    const c = spawn(process.execPath, [__filename].concat(("--part=" + p).split(" ")));
    c.stdout.on("data", (d) => { out += d; });
    c.stderr.on("data", (d) => { out += d; });
    c.on("close", (code) => { console.log("######## " + p + "\n" + out.trim()); done(code); });
  }))).then((codes) => {
    const bad = JOBS.filter((_, i) => codes[i] !== 0);
    console.log("\n" + (bad.length ? "有段落不符：" + bad.join("、") : "全部段落通過") + "，" + ((Date.now() - start) / 1000).toFixed(1) + " 秒");
    process.exit(bad.length ? 1 : 0);
  });
  return;
}

// 任何輸出裡都不該有的字樣；字串不可空白
function walk(o, where, name) {
  if (typeof o === "string") { ok(o.trim() !== "" && !/undefined|null|NaN|\[object/.test(o), "空白或 undefined", [name, where, o]); return; }
  ok(o !== undefined, "undefined", [name, where]);
  if (o && typeof o === "object") Object.keys(o).forEach((k) => {
    const v = o[k];
    if (v === "" && ((k === "surname") || k === "spaced" || ((k === "value" || k === "used") && o.list && o.list.length === 0) )) return;
    if (v === null && (k === "surnameRoman" || k === "rewrite")) return; // 沒有常見拼法、韓文沒有改寫
    walk(v, where + "." + k, name);
  });
}

if (PART === "rules") {
  // ---------- 1 資料 ----------
  const used = new Map();
  Object.keys(SOUNDS.sounds).forEach((z) => used.set(NT.ntToneless(z), z));
  Object.values(DATA.zhAlt).forEach((l) => l.forEach((z) => used.set(NT.ntToneless(z), z)));
  Object.values(DATA.surnames).forEach((l) => l.split(" ").forEach((z) => used.set(NT.ntToneless(z), z)));
  const blank = [];
  used.forEach((_, z) => {
    const s = DATA.syllables[z];
    ok(s && s.length === 4, "音節表缺少", z);
    if (s) s.forEach((v, i) => { if (!v) blank.push(z + ["片假名", "韓文", "漢語拼音", "威妥瑪"][i]); });
  });
  eq(blank.sort(), ["ㄈㄧㄠ片假名", "ㄌㄩㄢ片假名", "ㄧㄞ片假名"].sort(), "音節表沒有寫法的格子");
  console.log("== 音節 " + used.size + " 個，沒有寫法的：" + blank.join("、"));
  // 英文拼法照外交部對照表：只用英文字母，沒有撇和兩點；名字有三種寫法
  Object.entries(DATA.syllables).forEach(([z, s]) => ok(/^[a-z]+$/.test(s[2]) && /^[a-z]+$/.test(s[3]), "拼音有英文字母以外的符號", [z, s[2], s[3]]));
  [["邱", "澤宇", ["Qiu Ze-Yu", "Qiu Ze Yu", "Qiu Zeyu", "Chiu Tse-Yu", "Chiu Tse Yu", "Chiu Tseyu"]],
    ["歐陽", "予晴", ["Ouyang Yu-Qing", "Ouyang Yu Qing", "Ouyang Yuqing", "Ouyang Yu-Ching", "Ouyang Yu Ching", "Ouyang Yuching"]],
    ["", "沐恩", ["Mu-En", "Mu En", "Muen", "Mu-En", "Mu En", "Muen"]], ["呂", "樂", ["Lu Le", "Lu Le", "Lu Le", "Lu Le", "Lu Le", "Lu Le"]]]
    .forEach(([s, g, want]) => { const r = core.translate(s, g); eq([r.pinyin.text, r.pinyin.space, r.pinyin.solid, r.wade.text, r.wade.space, r.wade.solid], want, "英文三種寫法 " + s + g); });
  // 每個音節的假名與韓文都轉得出羅馬拼音，沒有漏掉的假名
  Object.entries(DATA.syllables).forEach(([z, s]) => {
    if (s[0]) {
      const r = romaji(s[0], false);
      ok(/^[A-Zāīūēōa-zĀĪŪĒŌ]+$/.test(r) && r.length >= Array.from(s[0].replace(/[ーァィゥェォャュョ]/g, "")).length, "片假名轉不出羅馬拼音", [z, s[0], r]);
      eq(romaji(NT.ntToHira(s[0]), false), r, "切成平假名後羅馬拼音改變 " + s[0]);
      eq(NT.ntToKata(NT.ntToHira(s[0])), s[0], "假名來回轉換 " + s[0]);
    }
    ok(/^[A-Z][a-z]*$/.test(NT.ntKrRoman(s[1])), "韓文轉不出羅馬拼音", [z, s[1]]);
  });
  Object.keys(DATA.jpOn).forEach((k) => k.split(" ").forEach((r) => ok(/^[A-ZĀĪŪĒŌ][a-zāīūēō]*$/.test(romaji(r, true)), "音讀轉不出羅馬拼音", r)));

  // ---------- 樣本逐欄 ----------
  const table = fs.existsSync(path.join(ROOT, "docs", "research", "name-translate-tool", "samples_raw.md"))
    ? read("docs", "research", "name-translate-tool", "samples_raw.md").split(/\r?\n/).filter((l) => l.startsWith("|")).slice(2).map((l) => l.split("|").slice(1, -1).map((x) => x.trim())) : [];
  eq(table.length, SAMPLES.length, "樣本筆數");
  const colName = ["名字", "照中文發音", "照漢字音", "日本漢字", "韓文音譯", "韓文漢字音", "漢語拼音", "威妥瑪"];
  // 每個字的羅馬拼音：依赫本式與韓國羅馬字標記法人工寫出
  const ROMAN = {
    沈知夏: ["shen jī shia", "shin chi ka", "seon jeu sya", "sim ji ha"], 梁承野: ["rian chon ie", "ryō shō ya", "ryang cheong ye", "yang seung ya"],
    梁玥言: ["rian yue ien", "ryō getsu gen", "ryang we yen", "yang eon"], 林澤宇: ["rin zō yū", "rin taku u", "rin jjeo wi", "im taek u"],
    李柔安: ["rī rou an", "ri jū an", "ri reou an", "i yu an"], 歐陽予晴: ["ou yan yū chin", "ō yō yo sei", "eou yang wi ching", "gu yang yeo cheong"],
    吳彥禾: ["ū ien hō", "go gen ka", "u yen heo", "o eon hwa"], 顏啟嵐: ["ien chī ran", "gan kei ran", "yen chi ran", "an gye ram"],
    曾樂: ["zon rō", "sō raku", "jjeong reo", "jeung nak"], 沐恩: ["mū en", "moku on", "mu eon", "mok eun"], 何予律: ["hō yū ryū", "ka yo ritsu", "heo wi rwi", "ha yeo yul"],
  };
  SAMPLES.forEach(([s, g], i) => {
    const r = core.translate(s, g);
    const got = [s + g, r.jpSound.kata, r.jpHanja.hira, r.shape.text, r.krSound.text, r.krHanja.complete ? r.krHanja.text : "不組成完整名字", r.pinyin.text, r.wade.text];
    colName.forEach((c, k) => eq(got[k], table[i] && table[i][k], "樣本 " + s + g + " " + c));
    eq([r.jpSound, r.jpHanja, r.krSound, r.krHanja].map(cells), ROMAN[s + g], "樣本 " + s + g + " 羅馬拼音");
    walk(r, "", s + g);
    eq(r.jpSound.hira, NT.ntToHira(r.jpSound.kata), "平假名用空格分開 " + s + g);
    eq(r.jpSound.form, r.jpSound.kata.replace(" ", "\u3000"), "片假名複製用全形空格 " + s + g);
    eq(r.jpHanja.kata, NT.ntToKata(r.jpHanja.hira), "漢字音片假名用空格 " + s + g);
  });
  const shen = core.translate("沈", "知夏");
  eq([shen.jpSound.hira, shen.jpSound.form, shen.jpHanja.kata, shen.shape.same], ["しぇん じーしあ", "シェン　ジーシア", "シン チカ", true], "規格 9.1");
  const ouyang = core.translate("歐陽", "予晴");
  eq([ouyang.krHanja.text, ouyang.krHanja.spaced], ["구양여청", "구양 여청"], "複姓分開寫");
  eq(shen.krHanja.spaced, "", "單姓沒有分開寫");

  // ---------- 2 音譯（規格 6.3 每一列） ----------
  Object.entries({ ㄓ: "즈", ㄔ: "츠", ㄕ: "스", ㄖ: "르", ㄗ: "쯔", ㄘ: "츠", ㄙ: "쓰", ㄧㄢ: "옌", ㄌㄧㄢ: "롄", ㄧㄡ: "유", ㄌㄧㄡ: "류", ㄩㄝ: "웨", ㄒㄩㄝ: "쉐",
    ㄨㄟ: "웨이", ㄏㄨㄟ: "후이", ㄨㄣ: "원", ㄙㄨㄣ: "쑨", ㄨㄥ: "웡", ㄏㄨㄥ: "훙", ㄐㄧㄚ: "자", ㄐㄧㄝ: "제", ㄑㄩㄥ: "충", ㄐㄧㄡ: "주", ㄑㄧㄡ: "추" })
    .forEach(([z, k]) => eq(DATA.syllables[z] && DATA.syllables[z][1], k, "音譯 " + z));
  Object.entries({ 知: "즈", 言: "옌", 玥: "웨", 恩: "언", 夏: "샤" }).forEach(([c, k]) => eq(core.translate("", c).krSound.text, k, "音譯 " + c));
  eq([core.translate("梁", "安").krSound.text, core.translate("梁", "安").krHanja.text], ["량안", "양안"], "音譯不套頭音法則");

  // ---------- 3 頭音法則 ----------
  const kr = (s, g) => core.translate(s, g).krHanja.text;
  [["梁", "安", "양안", "姓第一字"], ["李", "安", "이안", "姓第一字"], ["歐陽", "安", "구양안", "複姓第一字"], ["", "律安", "율안", "名第一字"], ["", "樂", "낙", "單字名"],
    ["", "安李", "안리", "名第二字照本音"], ["沈", "安安李", "심안안리", "名第三字照本音"], ["張李", "安", "장리안", "姓第二字照本音"], ["李李", "李李", "이리이리", "姓名各自從頭算"],
    ["何", "予律", "하여율", "律接母音"], ["何", "安律", "하안율", "律接ㄴ"], ["何", "承律", "하승률", "律接ㅇ照本音"], ["何", "予烈", "하여열", "烈接母音"], ["何", "承烈", "하승렬", "烈接ㅇ照本音"]]
    .forEach(([s, g, want, what]) => eq(kr(s, g), want, "頭音法則 " + what + " " + s + g));
  Object.entries({ 녀: "여", 뇨: "요", 뉴: "유", 니: "이", 랴: "야", 려: "여", 례: "예", 료: "요", 류: "유", 리: "이", 라: "나", 래: "내", 로: "노", 뢰: "뇌", 루: "누", 르: "느", 림: "임", 량: "양", 룡: "용", 나: "나", 심: "심" })
    .forEach(([x, y]) => eq(NT.ntInitialLaw(x), y, "頭音法則表 " + x));

  // ---------- 韓文按鈕顯示的字 ----------
  // 每一項寫成「字」或「字*」（選取中），後面是來源讀音的編號
  const forms = (s, g, i, picks) => core.translate(s, g, picks).chars[i].kr.forms.map((x) => x.text + (x.on ? "*" : "") + x.picks.join(""));
  const rewrite = (s, g, i, picks) => { const x = core.translate(s, g, picks).chars[i].kr.rewrite; return x && [x.from.join(" 或 "), x.when, x.to]; };
  const FIRST = "放在名字開頭時", SURNAME = "放在姓的開頭時", AFTER = "接在前一個字後面時";
  [["曾", "樂", 1, ["낙*0", "악1", "요2"], ["락", FIRST, "낙"], "樂在名第一字"], ["曾", "安樂", 2, ["락*0", "악1", "요2"], null, "樂在名第二字"],
    ["李", "安", 0, ["이*0"], ["리", SURNAME, "이"], "李姓"], ["張李", "安", 1, ["리*0"], null, "姓第二字"], ["沈", "安", 0, ["심*0", "침1"], null, "沈姓沒有改寫"],
    ["何", "予烈", 2, ["열*0"], ["렬", AFTER, "열"], "烈接母音"], ["何", "安烈", 2, ["열*0"], ["렬", AFTER, "열"], "烈接ㄴ"], ["何", "承烈", 2, ["렬*0"], null, "烈接ㅇ"],
    ["何", "予率", 2, ["율*0", "솔1"], ["률", AFTER, "율"], "率接母音"],
    ["", "拏安", 0, ["나*01"], null, "合併 拏"], ["", "諾安", 0, ["낙*01"], null, "合併 諾"], ["", "寧安", 0, ["영*01"], ["녕 或 령", FIRST, "영"], "合併 寧"],
    ["", "怒安", 0, ["노*01"], null, "合併 怒"], ["", "鬧安", 0, ["요*01"], ["뇨 或 료", FIRST, "요"], "合併 鬧"], ["", "異安", 0, ["이*01"], null, "合併 異"],
    ["寧", "安", 0, ["영*01"], ["녕 或 령", SURNAME, "영"], "合併 寧當姓"], ["", "安寧", 1, ["녕*0", "령1"], null, "寧在名第二字不合併"], ["", "玥", 0, [], null, "查無讀音"]]
    .forEach(([s, g, i, want, note, what]) => { eq(forms(s, g, i), want, "韓文按鈕 " + what); eq(rewrite(s, g, i), note, "韓文改寫 " + what); });
  eq([forms("曾", "樂", 1, { kr: { 1: 1 } }), rewrite("曾", "樂", 1, { kr: { 1: 1 } })], [["낙0", "악*1", "요2"], null], "選到沒有改寫的讀音");
  eq([forms("", "寧安", 0, { kr: { 0: 1 } }), rewrite("", "寧安", 0, { kr: { 0: 1 } })], [["영*01"], ["녕 或 령", FIRST, "영"]], "選到合併的第二個來源");
  // 前一個字換了讀音，後面的字跟著算：樂的 락 收尾是 ㄱ，요 是母音
  eq([forms("", "安樂烈", 2), forms("", "安樂烈", 2, { kr: { 1: 2 } })], [["렬*0"], ["열*0"]], "其他字照目前選的讀音");
  const krMulti = Object.keys(DATA.krHanja).filter((k) => k.includes(" ")).flatMap((k) => Array.from(DATA.krHanja[k]));
  const merged = new Set();
  let shownForms = 0;
  krMulti.forEach((c) => [[c, "安", 0], ["", c + "安", 0], ["沈", "安" + c, 2], ["何", "予" + c, 2], ["何", "承" + c, 2]].forEach(([s, g, i]) => {
    const kr0 = core.translate(s, g).chars[i].kr;
    eq(kr0.forms.flatMap((x) => x.picks).sort((x, y) => x - y), kr0.list.map((_, n) => n), "每個讀音剛好在一顆 " + s + g);
    eq(new Set(kr0.forms.map((x) => x.text)).size, kr0.forms.length, "按鈕的字沒有重複 " + s + g);
    if (kr0.forms.length < kr0.list.length) merged.add(c);
    kr0.forms.forEach((x) => x.picks.forEach((n) => {
      const r1 = core.translate(s, g, { kr: { [i]: n } });
      const k1 = r1.chars[i].kr;
      eq([r1.krHanja.found[i].text, Array.from(r1.krHanja.text)[i], k1.used], [x.text, x.text, x.text], "按鈕的字就是選了之後用的字 " + s + g + n);
      eq(k1.forms.filter((y) => y.on).map((y) => y.text), [x.text], "選取的按鈕 " + s + g + n);
      eq(k1.rewrite, x.picks.some((m) => kr0.list[m] === x.text) ? null : { from: x.picks.map((m) => kr0.list[m]), when: i === 2 ? AFTER : s ? SURNAME : FIRST, to: x.text }, "改寫說明 " + s + g + n);
      shownForms += 1;
    }));
  }));
  eq([krMulti.length, Array.from(merged).sort()], [174, Array.from("拏諾寧怒鬧異").sort()], "多讀音字數與會合併的字");
  console.log("== 韓文按鈕 " + krMulti.length + " 字 " + shownForms + " 種");

  // ---------- 4 姓氏讀音 ----------
  const zh = (s, g, i) => core.translate(s, g).chars[i].zh.value;
  eq([zh("沈", "安", 0), zh("", "沈", 0)], ["ㄕㄣˇ", "ㄔㄣˊ"], "沈當姓與當名");
  eq([zh("曾", "安", 0), zh("單", "安", 0), zh("樂", "樂", 0), zh("樂", "樂", 1)], ["ㄗㄥ", "ㄕㄢˋ", "ㄩㄝˋ", "ㄌㄜˋ"], "當姓讀音不同");
  eq([zh("冼", "安", 0), zh("朴", "安", 0), zh("", "朴", 0)], ["ㄒㄧㄢˇ", "ㄆㄧㄠˊ", "ㄆㄨˊ"], "冼、朴當姓讀音");
  eq([zh("諸葛", "安", 1), zh("葛", "安", 0)], ["ㄍㄜˊ", "ㄍㄜˇ"], "先查整個複姓");
  eq([zh("沈曾", "安", 0), zh("沈曾", "安", 1)], ["ㄕㄣˇ", "ㄗㄥ"], "表裡沒有的兩字姓逐字查");
  eq([kr("金", "安"), core.translate("", "金").chars[0].kr.list.length > 1], ["김안", true], "金當姓");
  eq(core.translate("呂", "安").jpHanja.hira, "りょ あん", "呂當姓的日文音讀");
  // 教育部辭典「姓」義項的讀音（2026-12-24 抽出）；温、黄、鐘、凃辭典沒有姓的義項，用一般讀音
  const MOE = "陳ㄔㄣˊ 林ㄌㄧㄣˊ 黃ㄏㄨㄤˊ 張ㄓㄤ 李ㄌㄧˇ 王ㄨㄤˊ 吳ㄨˊ 劉ㄌㄧㄡˊ 蔡ㄘㄞˋ 楊ㄧㄤˊ 許ㄒㄩˇ 鄭ㄓㄥˋ 謝ㄒㄧㄝˋ 洪ㄏㄨㄥˊ 郭ㄍㄨㄛ 邱ㄑㄧㄡ 曾ㄗㄥ 廖ㄌㄧㄠˋ 賴ㄌㄞˋ 徐ㄒㄩˊ 周ㄓㄡ 葉ㄧㄝˋ 蘇ㄙㄨ 莊ㄓㄨㄤ 江ㄐㄧㄤ 呂ㄌㄩˇ 何ㄏㄜˊ 蕭ㄒㄧㄠ 羅ㄌㄨㄛˊ 高ㄍㄠ 潘ㄆㄢ 簡ㄐㄧㄢˇ 朱ㄓㄨ 鍾ㄓㄨㄥ 游ㄧㄡˊ 彭ㄆㄥˊ 詹ㄓㄢ 施ㄕ 胡ㄏㄨˊ 沈ㄕㄣˇ 余ㄩˊ 盧ㄌㄨˊ 梁ㄌㄧㄤˊ 趙ㄓㄠˋ 顏ㄧㄢˊ 柯ㄎㄜ 翁ㄨㄥ 魏ㄨㄟˋ 孫ㄙㄨㄣ 戴ㄉㄞˋ 范ㄈㄢˋ 方ㄈㄤ 宋ㄙㄨㄥˋ 鄧ㄉㄥˋ 杜ㄉㄨˋ 侯ㄏㄡˊ 傅ㄈㄨˋ 曹ㄘㄠˊ 薛ㄒㄩㄝ 阮ㄖㄨㄢˇ 丁ㄉㄧㄥ 卓ㄓㄨㄛˊ 馬ㄇㄚˇ 温ㄨㄣ 董ㄉㄨㄥˇ 藍ㄌㄢˊ 古ㄍㄨˇ 石ㄕˊ 紀ㄐㄧˋ 唐ㄊㄤˊ 蔣ㄐㄧㄤˇ 姚ㄧㄠˊ 連ㄌㄧㄢˊ 歐ㄡ 馮ㄈㄥˊ 程ㄔㄥˊ 湯ㄊㄤ 田ㄊㄧㄢˊ 康ㄎㄤ 黄ㄏㄨㄤˊ 姜ㄐㄧㄤ 白ㄅㄞˊ 汪ㄨㄤ 尤ㄧㄡˊ 鄒ㄗㄡ 黎ㄌㄧˊ 巫ㄨ 鐘ㄓㄨㄥ 涂ㄊㄨˊ 龔ㄍㄨㄥ 嚴ㄧㄢˊ 韓ㄏㄢˊ 袁ㄩㄢˊ 金ㄐㄧㄣ 童ㄊㄨㄥˊ 陸ㄌㄨˋ 柳ㄌㄧㄡˇ 凃ㄊㄨˊ 夏ㄒㄧㄚˋ 邵ㄕㄠˋ".split(" ");
  eq(MOE.map((x) => x[0]), TOP100, "前 100 大姓名單");
  MOE.forEach((x) => eq(zh(x[0], "安", 0), x.slice(1), "姓氏讀音 " + x[0]));

  // 姓氏拼法
  const sr = (s) => { const x = core.translate(s, "安").krHanja.surnameRoman; return x && [x.std, x.common]; };
  eq([sr("李"), sr("沈"), sr("梁"), sr("鄭"), sr("歐陽"), sr("")], [["I", "Lee"], ["Sim", "Shim"], null, null, null, null], "姓氏拼法只列和標準不同的");

  // ---------- 5 切換互不影響 ----------
  const flat = (r) => ({ zh: [r.jpSound, r.krSound, r.pinyin, r.wade], jp: r.jpHanja, kr: r.krHanja, shape: r.shape });
  const multi = [];
  const probe = Array.from(new Set(DATA.jpChecked + Object.keys(DATA.zhAlt).join("") + DATA.krChecked));
  probe.forEach((c) => [["", c], [c, "安"], ["沈", "知" + c]].forEach(([s, g]) => {
    const base = core.translate(s, g);
    const f0 = flat(base);
    base.chars.forEach((x, i) => ["zh", "jp", "kr"].forEach((k) => {
      eq(new Set(x[k].list).size, x[k].list.length, "讀音清單有重複 " + c);
      for (let n = 1; n < x[k].list.length; n++) {
        const f1 = flat(core.translate(s, g, { [k]: { [i]: n } }));
        ["zh", "jp", "kr", "shape"].filter((o) => o !== k).forEach((o) => ok(JSON.stringify(f1[o]) === JSON.stringify(f0[o]), "切換" + k + "影響到" + o, [s + g, i, n]));
        // 漢字音的兩個本音套頭音法則後可能同字（낙、락），其他一定會變
        const same = k === "kr" && core.translate(s, g, { kr: { [i]: n } }).chars[i].kr.used === x.kr.used;
        const whole = k === "zh" ? true : f0[k].complete;
        ok(same || !whole || JSON.stringify(f1[k]) !== JSON.stringify(f0[k]), "切換" + k + "沒有作用", [s + g, i, n]);
        multi.push(1);
      }
    }));
  }));
  console.log("== 切換 " + multi.length + " 種");
  eq(core.translate("沈", "知夏", { jp: { 2: 1 } }).jpHanja.hira, "しん ちげ", "規格 9.1 第 7 點");
  eq(core.translate("", "樂樂", { zh: { 1: 1 } }).pinyin.text, "Le-Yue", "同一個字在不同位置各自切換");
  Object.entries(DATA.zhAlt).forEach(([c, l]) => eq(core.translate("", c).chars[0].zh.list, l, "中文多音字 " + c));

  // ---------- 6 查無讀音 ----------
  [["梁", "玥言", "krHanja", "玥：查無韓國漢字讀音"], ["", "婕安", "krHanja", "婕：查無韓國漢字讀音"], ["凃", "安", "jpHanja", "凃：查無日文漢字讀音"], ["", "棻", "jpHanja", "棻：查無日文漢字讀音"]]
    .forEach(([s, g, k, m]) => {
      const r = core.translate(s, g);
      eq([r[k].complete, r[k].missing, r[k].text, r[k].kata], [false, [m], undefined, undefined], "查無讀音 " + s + g);
      ok(r.jpSound.complete && r.krSound.complete && r.pinyin.complete, "其他寫法要組得出來", s + g);
    });
  eq(core.translate("梁", "玥言").krHanja.found, [{ c: "梁", text: "양", roman: "yang" }, { c: "言", text: "언", roman: "eon" }], "只列查得到的字");
  eq(core.translate("", "玥玥").krHanja.missing.length, 1, "同一個字只提示一次");
  const rare = "\u{2A6B2}"; // 擴充 B 區的字，資料檔沒有
  const rr = core.translate("沈", rare + "安");
  eq([rr.jpSound.missing, rr.pinyin.missing, rr.jpHanja.missing, rr.krHanja.missing, rr.shape.missing, rr.shape.same],
    [[rare + "：查無中文讀音"], [rare + "：查無中文讀音"], [rare + "：查無日文漢字讀音"], [rare + "：查無韓國漢字讀音"], [rare + "：沒有查到日本的對應字形"], false], "擴充區罕見字");
  walk(rr, "", "擴充區");
  const noKana = Object.keys(SOUNDS.sounds).filter((z) => ["ㄧㄞ", "ㄌㄩㄢ", "ㄈㄧㄠ"].includes(NT.ntToneless(z))).map((z) => Array.from(SOUNDS.sounds[z])[0]);
  ok(noKana.length > 0, "沒有找到片假名空白的字");
  noKana.forEach((c) => {
    const r = core.translate("", c);
    eq([r.jpSound.missing, r.krSound.complete, r.pinyin.complete], [[c + "：查無這個讀音的片假名寫法"], true, true], "有讀音沒有片假名 " + c);
  });

  // ---------- 7 字形 ----------
  "顏啟尚".split("").forEach((c) => ok(core.translate("", c).krHanja.complete, "查得到韓文讀音", c));
  eq(core.translate("吳", "彥澤").shape.text, "呉彦沢", "日本字形");
  const unknown = Object.values(SOUNDS.sounds).join("");
  let n0 = 0;
  Array.from(new Set(unknown)).forEach((c) => {
    const sh = core.translate("", c).shape;
    const state = DATA.jpShape[c] ? "diff" : DATA.jpShapeSame.includes(c) ? "same" : "none";
    if (state === "none") n0 += 1;
    ok(sh.same === (state === "same") && sh.missing.length === (state === "none" ? 1 : 0) && sh.changed.length === (state === "diff" ? 1 : 0) && sh.text === (DATA.jpShape[c] || c), "字形三態", [c, state]);
  });
  console.log("== 沒有日本字形資料 " + n0 + " 字");

  // ---------- 「可能有其他讀法」 ----------
  const jpAll = {};
  Object.entries(DATA.jpOn).forEach(([k, v]) => Array.from(v).forEach((c) => { jpAll[c] = k.split(" ").length; }));
  Object.keys(jpAll).forEach((c) => eq(core.translate("", c).chars[0].jp.unsure, jpAll[c] > 1 && !DATA.jpChecked.includes(c), "日文可能有其他讀法 " + c));
  Object.entries(DATA.krHanja).forEach(([k, v]) => Array.from(v).forEach((c) => eq(core.translate("", c).chars[0].kr.unsure, k.includes(" ") && !DATA.krChecked.includes(c), "韓文可能有其他讀法 " + c)));

  // ---------- 8 輸入 ----------
  const input = (s, m) => { const r = NT.ntCheckInput(s, m); return [r.text, r.bad, r.long]; };
  [["", 2, ["", false, false]], ["歐陽", 2, ["歐陽", false, false]], ["樂", 3, ["樂", false, false]], ["沐恩", 3, ["沐恩", false, false]], ["知夏安", 3, ["知夏安", false, false]],
    ["知夏安安", 3, ["知夏安", false, true]], ["歐陽安", 2, ["歐陽", false, true]], ["Amy", 3, ["", true, false]], ["知夏A", 3, ["知夏", true, false]], ["ㄓ夏", 3, ["夏", true, false]],
    ["1夏", 3, ["夏", true, false]], ["夏。", 3, ["夏", true, false]], ["かな", 3, ["", true, false]], ["하", 3, ["", true, false]], [" 知　夏 ", 3, ["知夏", false, false]],
    [rare + "夏", 3, [rare + "夏", false, false]], [rare + rare + rare, 3, [rare + rare + rare, false, false]], ["\u3400", 3, ["\u3400", false, false]], [undefined, 3, ["", false, false]]]
    .forEach(([s, m, want]) => eq(input(s, m), want, "輸入 " + s));
  ["安", "知夏", "知夏安"].forEach((g) => ["", "沈", "歐陽"].forEach((s) => {
    const r = core.translate(s, g);
    walk(r, "", s + g);
    ok(!/^[ \u3000]/.test(r.jpSound.kata + r.jpSound.form) && !/^ /.test(r.pinyin.text) && !JSON.stringify(r).includes("・"), "沒填姓時前面多了分隔", s + g);
  }));

  // ---------- 羅馬拼音對照 ----------
  // 日文漢字音
  [["りょう", "Ryō"], ["しん", "Shin"], ["しゅう", "Shū"], ["くう", "Kū"], ["せい", "Sei"], ["けい", "Kei"], ["つう", "Tsū"], ["ちょう", "Chō"], ["じゃく", "Jaku"], ["ひゃく", "Hyaku"],
    ["ふ", "Fu"], ["ぎょく", "Gyoku"], ["い", "I"], ["おう", "Ō"], ["ゆう", "Yū"], ["きつ", "Kitsu"], ["にゅう", "Nyū"], ["がっ", "Ga"]]
    .forEach(([k, r]) => eq(romaji(k, true), r, "赫本式 " + k));
  eq([romaji("ざっし", true), romaji("まっちゃ", true), romaji("がっこう", true)], ["Zasshi", "Matcha", "Gakkō"], "赫本式促音");
  // 片假名（照中文發音）
  [["ジー", "Jī"], ["シェン", "Shen"], ["ティエン", "Tien"], ["ディン", "Din"], ["トゥー", "Tū"], ["ドゥオ", "Duo"], ["ファン", "Fan"], ["フェイ", "Fei"], ["フォン", "Fon"], ["ウォン", "Won"], ["ウェイ", "Wei"],
    ["ツァイ", "Tsai"], ["ツォン", "Tson"], ["チャオ", "Chao"], ["ジュエン", "Juen"], ["リュー", "Ryū"], ["ホアン", "Hoan"], ["ロウ", "Rou"], ["ニュエ", "Nyue"], ["グワン", "Guwan"], ["シュー", "Shū"], ["ション", "Shon"]]
    .forEach(([k, r]) => { eq(romaji(k, false), r, "片假名 " + k); eq(romaji(NT.ntToHira(k), false), r, "平假名 " + k); });
  // 韓文
  [["심", "Sim"], ["지하", "Jiha"], ["이", "I"], ["구양", "Guyang"], ["백", "Baek"], ["옥천", "Okcheon"], ["합덕", "Hapdeok"], ["호법", "Hobeop"], ["구미", "Gumi"], ["영동", "Yeongdong"], ["칠곡", "Chilgok"],
    ["임실", "Imsil"], ["울릉", "Ulleung"], ["복남", "Boknam"], ["빛나", "Bitna"], ["정민", "Jeongmin"], ["최", "Choe"], ["희", "Hui"], ["승렬", "Seungryeol"], ["택림", "Taekrim"], ["원", "Won"], ["쩌위", "Jjeowi"], ["설희", "Seolhui"], ["율안", "Yuran"], ["광희", "Gwanghui"]]
    .forEach(([k, r]) => eq(NT.ntKrRoman(k), r, "韓文羅馬字 " + k));
}

// ---------- 取名工具的威妥瑪拼法：共用字庫與姓氏表要和音節表一致 ----------
if (PART === "wade") {
  // 只去掉四個聲調符號；音節表照外交部對照表，ü 寫成 u（呂 lu、略 lue）
  const plain = (p) => p.normalize("NFD").replace(/[\u0300\u0301\u0304\u030c]/g, "").normalize("NFC").toLowerCase().replace(/ü/g, "u");
  const wadeOf = new Map();
  Object.entries(DATA.syllables).forEach(([z, [, , py, wg]]) => {
    ok(!wadeOf.has(py) || wadeOf.get(py) === wg, "同一個漢語拼音有兩種威妥瑪", [z, py, wadeOf.get(py), wg]);
    wadeOf.set(py, wg);
  });
  const check = (where, c, pinyin, wade) => {
    if (typeof pinyin !== "string" || !pinyin || typeof wade !== "string" || !wade) { ok(false, where + "缺少拼音", [c, pinyin, wade]); return; }
    const want = wadeOf.get(plain(pinyin));
    if (want === undefined) { ok(false, where + "的拼音在音節表找不到", [c, pinyin, wade]); return; }
    ok(wade.toLowerCase() === want, where + "的威妥瑪和音節表不同", { 字: c, 拼音: pinyin, 現在: wade, 應是: want });
  };
  const chars = JSON.parse(read("data", "chars-base.json")).chars;
  chars.forEach((c) => check("chars-base.json ", c.char, c.pinyin, c.wadeGiles));
  const shared = read("js", "shared.js").replace(/\r\n/g, "\n");
  const block = shared.match(/const SURNAME_ROMANIZATION = (\{\n[\s\S]*?\n  \});/);
  if (!block) throw new Error("shared.js 找不到 SURNAME_ROMANIZATION");
  const surnames = Object.entries(new Function("return " + block[1])());
  surnames.forEach(([c, e]) => check("shared.js 姓氏表 ", c, e.py, e.wg));
  // 筆數變少代表沒讀完整；之後擴充字庫不用改這裡
  ok(chars.length >= 550 && surnames.length >= 84, "檢查的筆數變少", [chars.length, surnames.length]);
  console.log("== 威妥瑪拼法：字庫 " + chars.length + " 字、姓氏 " + surnames.length + " 字");
}

if (PART === "privacy") {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "");
  [/localStorage/, /sessionStorage/, /indexedDB/, /document\.cookie/, /console\./, /\bgtag\b/, /dataLayer/, /sendBeacon/, /XMLHttpRequest/, /WebSocket/, /EventSource/, /new Image\b/, /innerHTML/, /outerHTML/, /insertAdjacentHTML/,
    /document\.write/, /document\.title/, /\blocation\b/, /pushState|replaceState/, /window\.open/, /window\.name/, /postMessage/, /saveSession/, /toggleFavorite/, /buildShare/, /encodeURI/, /\.search\b/, /\.hash\b/, /\.src\b/, /\.href\b/]
    .forEach((re) => ok(!re.test(code), "程式不可以有 " + re));
  // 請求只有開頁載入的兩份固定檔案；唯一的例外物件只寫狀態碼；瀏覽紀錄只放固定畫面名稱
  eq(code.match(/fetch\([^)]*\)/g), ['fetch("../data/" + file, { signal: stop.signal })'], "fetch 只有一處");
  // 15 秒沒收完就中止；讀內容也算在內，完成或失敗都清掉計時器
  const load = code.slice(code.indexOf("function fetchJson"), code.indexOf("function loadData"));
  ok(/LOAD_TIMEOUT = 15000;/.test(code) && /const timer = setTimeout\(\(\) => stop\.abort\(\), LOAD_TIMEOUT\);/.test(load) && /return r\.json\(\);\s*\}\)\.finally\(\(\) => clearTimeout\(timer\)\);/.test(load), "載入逾時");
  eq(code.match(/fetchJson\("[^)]*\)/g), ['fetchJson("name-translate.json")', 'fetchJson("char-sounds.json")'], "載入的檔案固定");
  eq(code.match(/loadData\(\)/g).length, 3, "loadData 只在定義、開頁、重試用到");
  eq(code.match(/new Error\([^;]*;/g), ['new Error("HTTP " + r.status);'], "錯誤只寫代碼");
  eq((code.match(/viewHistory\.(forward|replace|backTo)\([^)]*\)/g) || []).filter((x) => !/^viewHistory\.(forward|replace|backTo)\("(step1|result)"(, 0|, cur\.ngDepth)?\)$/.test(x)), [], "瀏覽紀錄只放畫面名稱");
  ok(/copyText\(TOOL_URL,/.test(code) && /TOOL_URL = "https:\/\/getnamechop\.com\/name-translate\/"/.test(code), "分享固定網址");

  const html = read("name-translate", "index.html").replace(/\r\n/g, "\n");
  const inputs = html.match(/<input[^>]*>/g);
  eq(inputs.length, 2, "兩個輸入框");
  inputs.forEach((x) => ok(!/\sname=/.test(x) && /autocomplete="off"/.test(x) && /spellcheck="false"/.test(x), "輸入框屬性", x));
  const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
  ok(main.includes('href="https://www.boca.gov.tw/sp-natr-singleform-1.html" target="_blank" rel="noopener noreferrer"'), "外交部連結");
  const visible = main.replace(/<!--[\s\S]*?-->/g, "") + code;
  [/你/, /—/, /正確的片假名/, /官方寫法/, /在日本要改成/, /NHK/].forEach((re) => ok(!re.test(visible.replace("你可能也需要…", "")), "頁面文字不可以有 " + re));
  // 規格逐字文字
  const T = ["中文名字翻譯日文韓文｜片假名、平假名與韓文寫法一次看｜取個好名 NameChop"];
  ok(html.includes("<title>" + T[0] + "</title>"), "標題");
  // 下方說明的示範卡片：去掉標籤後的每一段文字，都要和工具真正算出的結果一樣
  const guide = main.slice(main.indexOf('tool-guide"'), main.indexOf('class="tool-crosslinks"'));
  const shown = [];
  for (let at = guide.indexOf('<div class="candidate-card'); at >= 0; at = guide.indexOf('<div class="candidate-card', at + 1)) {
    let depth = 0;
    let end = at;
    for (const m of guide.slice(at).matchAll(/<(\/?)div\b[^>]*>/g)) { depth += m[1] ? -1 : 1; if (depth === 0) { end = at + m.index + m[0].length; break; } }
    shown.push(guide.slice(at, end));
  }
  const textOf = (h) => h.split("\n").map((l) => l.replace(/<[^>]+>/g, "").trim()).filter(Boolean);
  const activeOf = (h) => Array.from(h.matchAll(/class="option-btn active"[^>]*>([^<]+)</g)).map((m) => m[1]);
  const lin = core.translate("林", "澤宇"), yue = core.translate("曾", "樂", { zh: { 1: 1 } });
  const kana = ["片假名", "平假名"];
  const cellText = (x) => x.found.flatMap((f) => [f.c, f.text, f.roman]);
  const le = yue.chars[1];
  const roman = lin.krHanja.surnameRoman;
  eq([le.zh.value, le.kr.rewrite !== null, roman !== null, lin.shape.changed.length, lin.shape.missing.length], ["ㄩㄝˋ", true, true, 1, 0], "示範名字的前提");
  eq(shown.map(textOf), [
    ["照中文發音"].concat(kana, lin.jpSound.kata, cellText(lin.jpSound)),
    ["照日文漢字音"].concat(kana, lin.jpHanja.hira, cellText(lin.jpHanja)),
    ["日本漢字", lin.shape.text, "字形不同的字：" + lin.shape.changed.map((x) => x.from + "→" + x.to).join("、")],
    ["音譯，照中文發音", lin.krSound.text].concat(cellText(lin.krSound)),
    ["漢字音，照韓國漢字讀音", lin.krHanja.text].concat(cellText(lin.krHanja), "姓氏 " + roman.hangul + "：標準拼音 " + roman.std + "，常見拼法 " + roman.common),
    ["英文拼音", "短橫", "分開", "相連", "漢語拼音", lin.pinyin.text, "威妥瑪拼音", lin.wade.text],
    ["樂", "中文注音"].concat(le.zh.list, "日文音讀", le.jp.list, "韓文漢字音", le.kr.forms.map((x) => x.text), "「樂」原本寫成 " + le.kr.rewrite.from.join(" 或 ") + "，" + le.kr.rewrite.when + "，韓文習慣改寫成 " + le.kr.rewrite.to + "。"),
    ["照中文發音"].concat(kana, yue.jpSound.kata, cellText(yue.jpSound)),
  ], "說明區的示範卡片");
  eq(shown.map(activeOf), [["片假名"], ["平假名"], [], [], [], ["短橫"], [le.zh.value, le.jp.value, le.kr.used], ["片假名"]], "示範卡片選取的按鈕");
  // 說明文字裡提到的寫法，也要和工具算出的結果一樣
  const prose = guide.replace(/<[^>]+>/g, "");
  const given = (x) => x.split(" ")[1];
  ["「澤宇」就從" + given(lin.jpSound.kata) + "變成" + given(lin.jpHanja.hira), "「" + lin.shape.changed[0].from + "」在日本常寫成「" + lin.shape.changed[0].to + "」",
    "「林」就從" + lin.krSound.found[0].text + "變成" + lin.krHanja.found[0].text, "韓國常見的拼法 " + roman.common + "。", "「樂」可以念" + le.zh.list.join("，也可以念")]
    .forEach((w) => ok(prose.includes(w), "說明文字提到的寫法", w));
  ok(!/<button|<h[456]|\sstyle=|\srole=|aria-pressed|data-focus-key/.test(guide), "示範卡片只是圖示，沒有真的按鈕與互動屬性");
  const spec = path.join(ROOT, "docs", "specs", "name-translate-design.md");
  ok(fs.existsSync(spec), "找不到規格");
  const md = fs.readFileSync(spec, "utf8").replace(/\r\n/g, "\n");
  const rows = (from, to) => md.slice(md.indexOf(from), md.indexOf(to)).split("\n").filter((l) => l.startsWith("| ")).slice(1).map((l) => l.split("|")[2].trim());
  const words = rows("## 二、頁面文字", "## 三、欄位");
  const diffs = rows("### 4.2", "### 4.3");
  eq([words.length, diffs.length], [6, 3], "規格表格列數");
  words.forEach((w) => ok(html.includes(">" + w + "<"), "規格第二節文字", w));
  diffs.forEach((w) => ok(code.includes('"' + w + '"'), "規格 4.2 句子", w));
  ["請先填名字（不含姓）。", "只能填中文字，不能有英文、數字、注音或符號。"].forEach((w) => ok(md.includes(w) && code.includes('"' + w + '"'), "錯誤提示", w));
  ok(["GA4", "HEADER", "FOOTER"].every((k) => {
    // 語言切換的「中文」連回各頁自己，比對前先換成同一個值
    const cut = (h) => h.slice(h.indexOf("SHARED:" + k + ":START"), h.indexOf("SHARED:" + k + ":END")).replace(/<a href="[^"]*" lang="zh-Hant" hreflang="zh-Hant"/, '<a href="SELF" lang="zh-Hant" hreflang="zh-Hant"');
    return cut(html).length > 50 && cut(html) === cut(read("common-name", "index.html").replace(/\r\n/g, "\n"));
  }), "共用區塊和菜市場名查詢頁相同");
  if (html.includes('class="lang-switch"')) ok(html.includes('<a href="/name-translate/" lang="zh-Hant" hreflang="zh-Hant"'), "語言切換的中文連回本頁");
}

if (PART === "bulk") {
  const [part, total] = (flag("shard") || "1/1").split("/").map(Number);
  const names = rankedNames();
  const index = (table) => { const m = new Map(); Object.keys(table).forEach((k) => Array.from(table[k]).forEach((c) => m.set(c, k.split(" ")[0]))); return m; };
  const zy = index(SOUNDS.sounds);
  const on = index(DATA.jpOn);
  const han = index(DATA.krHanja);
  const law = (s) => { // 用拆開的字母另外算一次
    const j = Array.from(s.normalize("NFD"));
    const yi = "ᅣᅧᅨᅭᅲᅵ".includes(j[1]);
    if (j[0] === "ᄅ") j[0] = yi ? "ᄋ" : "ᄂ";
    else if (j[0] === "ᄂ" && "ᅧᅭᅲᅵ".includes(j[1])) j[0] = "ᄋ";
    return j.join("").normalize("NFC");
  };
  const word = (l) => l.reduce((o, s, i) => o + (i === 0 ? law(s) : "렬률".includes(s) && /[\u1161-\u1175\u11AB]$/.test(o.normalize("NFD")) ? { 렬: "열", 률: "율" }[s] : s), "");
  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  let made = 0;
  const lack = { jpSound: 0, jpHanja: 0, krHanja: 0 };
  TOP100.forEach((s, si) => {
    if (si % total !== part - 1) return;
    names.forEach((g) => {
      const c = Array.from(g);
      const r = core.translate(s, g);
      const again = JSON.stringify(core.translate(s, g));
      ok(JSON.stringify(r) === again, "兩次結果不同", s + g);
      const syl = [DATA.surnames[s] || (DATA.zhAlt[s] || [zy.get(s)])[0]].concat(c.map((x) => (DATA.zhAlt[x] || [zy.get(x)])[0])).map((z) => DATA.syllables[z.replace(/[ˊˇˋ˙]/g, "")]);
      const want = [syl[0][0] + " " + syl.slice(1).map((x) => x[0]).join(""), syl.map((x) => x[1]).join(""), cap(syl[0][2]) + " " + syl.slice(1).map((x) => cap(x[2])).join("-"), cap(syl[0][3]) + " " + syl.slice(1).map((x) => cap(x[3])).join("-")];
      ok(JSON.stringify([r.jpSound.kata, r.krSound.text, r.pinyin.text, r.wade.text]) === JSON.stringify(want), "照中文發音的寫法", [s + g, want]);
      const jp = [DATA.jpOnSurname[s] || on.get(s)].concat(c.map((x) => on.get(x)));
      ok(jp.every(Boolean) ? r.jpHanja.hira === jp[0] + " " + jp.slice(1).join("") : !r.jpHanja.complete && r.jpHanja.hira === undefined, "日文漢字音", [s + g, jp]);
      const kr = [DATA.krSurname[s] || han.get(s)].concat(c.map((x) => han.get(x)));
      ok(kr.every(Boolean) ? r.krHanja.text === law(kr[0]) + word(kr.slice(1)) : !r.krHanja.complete && r.krHanja.text === undefined, "韓文漢字音", [s + g, kr]);
      [r.jpSound, r.jpHanja, r.krSound, r.krHanja].forEach((x) => { if (x.complete) ok(x.found.length === c.length + 1 && x.found.every((f) => typeof f.roman === "string" && /^[a-zāīūēō]+$/.test(f.roman)), "每個字的羅馬拼音", [s + g, x.found]); });
      walk(r, "", s + g);
      Object.keys(lack).forEach((k) => { if (!r[k].complete) lack[k] += 1; });
      made += 1;
    });
  });
  console.log("== " + names.length + " 個名 × " + made / names.length + " 個姓＝" + made + " 組；不組成完整名字：照中文發音 " + lack.jpSound + "、日文漢字音 " + lack.jpHanja + "、韓文漢字音 " + lack.krHanja);
}

console.log((failures ? "共 " + failures + " 項不符" : "這一段通過") + "，檢查 " + checks + " 項");
process.exit(failures ? 1 : 0);
