/*
  寵物名字產生器工具邏輯（/pet-name/）。
  規格：docs/specs/pet-name-design.md 第二、三、五、六、八節；實作紀錄見 docs/research/pet-tool/handoff.md「實作紀錄（2026-12-10）」。
  資料：data/pet-names.json（scripts/build_pet_names.py 產生）。湊字規則、好喊難易度規則照
  docs/research/pet-tool/names/validate_names.py；PET-CORE 區塊由 scripts/check_pet_ease.py 抽出來，
  跟 validate_names.py 的結果逐筆比對。
  單頁表單：物種（批量可複選）、性別、毛色、風格、名字型式、固定字、批量。慢慢挑一次 5 個，批量預設 20 個（2 到 30）。
  PET-GEN 區塊是不碰 DOM 的篩選與抽樣，scripts/test_pet_name.js 會抽出來做模糊測試。
  鎖定（慢慢挑，卡片上每個字都能鎖，最多 2 個）、釘住（批量）、已看過紀錄只存在記憶體，重新整理後不還原。
  共用函式（收藏、分享、瀏覽紀錄、sessionStorage）在 js/shared.js。
*/

// ===== PET-CORE:START（不碰 DOM，scripts/check_pet_ease.py 會抽出這段在 Node 執行比對） =====

const PET_STYLES = ["美食甜點", "可愛萌系", "搞笑反差", "優雅文青", "霸氣酷炫", "洋名外來", "祝福好運"];
const PET_COLORS = ["白", "黑", "橘金", "棕褐", "灰", "花色"];
// 物種：code 是 data/pet-names.json lists.species 的索引（貓 0、狗 1、兔 2、通用 3）。「其他」只用通用池。
const PET_SPECIES = [
  { key: "cat", label: "貓", code: 0 },
  { key: "dog", label: "狗", code: 1 },
  { key: "rabbit", label: "兔", code: 2 },
  { key: "other", label: "其他", code: null },
];
const PET_GENERAL = 3;
const PET_ROLE_BASE = 0;
const PET_ROLE_PREFIX = 1;
const PET_ROLE_SUFFIX = 2;
const PET_GENDER_MALE = 0;
const PET_GENDER_FEMALE = 1;
const PET_GENDER_NEUTRAL = 2;
const PET_EASE_LABELS = ["易喊", "普通", "較難喊"];

// ---------- 好喊難易度（照 validate_names.py 的 ease_of，第二版規則） ----------
const PET_INITIALS = ["zh", "ch", "sh", "b", "p", "m", "f", "d", "t", "n", "l", "g", "k", "h", "j", "q", "x", "r", "z", "c", "s"];
const PET_ZERO = {
  yi: "i", ya: "ia", yo: "io", ye: "ie", yao: "iao", you: "iu", yan: "ian", yin: "in",
  yang: "iang", ying: "ing", yong: "iong", yu: "v", yue: "ve", yuan: "van", yun: "vn",
  wu: "u", wa: "ua", wo: "uo", wai: "uai", wei: "ui", wan: "uan", wen: "un",
  wang: "uang", weng: "ueng",
};
const PET_RETROFLEX_PAIRS = [["z", "zh"], ["c", "ch"], ["s", "sh"]];

// 回傳 [聲母, 韻母]；零聲母（含 y、w 開頭）聲母為空字串。
function petSplitSyllable(s) {
  if (Object.prototype.hasOwnProperty.call(PET_ZERO, s)) return ["", PET_ZERO[s]];
  for (const ini of PET_INITIALS) {
    if (s.indexOf(ini) === 0 && s.length > ini.length) {
      let fin = s.slice(ini.length);
      if ((ini === "j" || ini === "q" || ini === "x") && fin.charAt(0) === "u") fin = "v" + fin.slice(1);
      if (fin === "i" && (ini === "z" || ini === "c" || ini === "s")) fin = "i_apical";
      else if (fin === "i" && (ini === "zh" || ini === "ch" || ini === "sh" || ini === "r")) fin = "i_retroflex";
      return [ini, fin];
    }
  }
  return ["", s];
}

// 英文或日文羅馬拼音：用母音組估算音節，只是估算，沒有比對字典。
function petEnglishSyllables(word) {
  const w = word.toLowerCase();
  const groups = w.match(/[aeiouy]+/g) || [];
  let n = groups.length;
  if (w.slice(-1) === "e" && w.slice(-2) !== "le" && w.slice(-2) !== "ee" && n > 1) n -= 1;
  return Math.max(n, 1);
}

function petIsRetroflexPair(a, b) {
  return PET_RETROFLEX_PAIRS.some(([x, y]) => (a === x && b === y) || (a === y && b === x));
}

// 拗口：連續三個以上音節聲母相同（零聲母不算、同一音節重複不算），或相鄰兩音節平舌翹舌交替。
function petTwister(syllables) {
  const inits = syllables.map((s) => petSplitSyllable(s)[0]);
  for (let i = 0; i < inits.length - 2; i++) {
    if (inits[i] && inits[i] === inits[i + 1] && inits[i + 1] === inits[i + 2] &&
        new Set(syllables.slice(i, i + 3)).size > 1) return true;
  }
  for (let i = 0; i < syllables.length - 1; i++) {
    if (syllables[i] !== syllables[i + 1] && petIsRetroflexPair(inits[i], inits[i + 1])) return true;
  }
  return false;
}

// 回傳 0 易喊、1 普通、2 較難喊。syllables 為空陣列時當英文或日文羅馬拼音算。
function petEaseOf(name, syllables) {
  if (!syllables || syllables.length === 0) {
    const n = petEnglishSyllables(name);
    return n <= 2 ? 0 : (n === 3 ? 1 : 2);
  }
  const n = syllables.length;
  if (n >= 4 || petTwister(syllables)) return 2;
  return n === 3 ? 1 : 0;
}

function petIsCjk(name) {
  return Array.from(name).every((c) => c >= "一" && c <= "鿿");
}

// 名字型式（同 validate_names.py 的 form_of）：疊字、兩字、三字、其他。
function petFormOf(name) {
  if (!petIsCjk(name)) return "其他";
  const chars = Array.from(name);
  if (chars.length === 2 && chars[0] === chars[1]) return "疊字";
  return chars.length === 2 ? "兩字" : (chars.length === 3 ? "三字" : "其他");
}

function petMask(list) {
  return (list || []).reduce((m, i) => m | (1 << i), 0);
}

// 性別合併：其中一方中性就取另一方，偏公加偏母算中性。
function petGenderMerge(a, b) {
  if (a === PET_GENDER_NEUTRAL) return b;
  if (b === PET_GENDER_NEUTRAL || a === b) return a;
  return PET_GENDER_NEUTRAL;
}

// data 是 data/pet-names.json 的內容。回傳 { pool(speciesKey), chars, blocked }。
// 每個名字（entry）：{ name, src, t 風格位元, o 毛色位元, g 性別, parts 組成的字（整組名字為 null）, syl 拼音陣列, ease, m 整組名字的由來 }
// src：whole 整組名字、double 疊字、prefix 小X阿X、suffix X寶、pair 兩字湊。
function createPetCore(data) {
  const chars = (data.chars || []).map((c) => ({
    c: c.c, p: c.p, roles: c.r, species: c.s, t: petMask(c.t), o: petMask(c.o), g: c.g, m: c.m,
  }));
  const names = (data.names || []).map((n) => ({
    n: n.n, syl: n.p ? n.p.split(" ").filter(Boolean) : [], species: n.s, t: petMask(n.t), o: petMask(n.o), g: n.g, m: n.m,
  }));
  const blocked = new Set(data.blocked || []);
  const charByChar = new Map(chars.map((c) => [c.c, c]));
  const cache = new Map();

  function spOk(speciesList, key) {
    const sp = PET_SPECIES.find((s) => s.key === key);
    if (!sp || sp.code === null) return speciesList.indexOf(PET_GENERAL) >= 0;
    return speciesList.indexOf(sp.code) >= 0 || speciesList.indexOf(PET_GENERAL) >= 0;
  }

  function comboEntry(name, src, parts, t, o, g) {
    const syl = parts.map((ch) => {
      const info = charByChar.get(ch);
      return info ? info.p : "";
    });
    return { name, src, t, o, g, parts, syl, ease: petEaseOf(name, syl), m: "" };
  }

  // 規則與順序照 validate_names.py 的 generate()：整組名字先放，同名的湊字結果不覆蓋；排除清單的名字略過。
  function buildPool(key) {
    const out = new Map();
    const add = (entry) => {
      if (blocked.has(entry.name) || out.has(entry.name)) return;
      out.set(entry.name, entry);
    };
    names.forEach((n) => {
      if (!spOk(n.species, key)) return;
      if (blocked.has(n.n)) return;
      out.set(n.n, { name: n.n, src: "whole", t: n.t, o: n.o, g: n.g, parts: null, syl: n.syl, ease: petEaseOf(n.n, n.syl), m: n.m });
    });
    const bases = chars.filter((c) => c.roles.indexOf(PET_ROLE_BASE) >= 0 && spOk(c.species, key));
    const pres = chars.filter((c) => c.roles.indexOf(PET_ROLE_PREFIX) >= 0 && spOk(c.species, key));
    const sufs = chars.filter((c) => c.roles.indexOf(PET_ROLE_SUFFIX) >= 0 && spOk(c.species, key));
    bases.forEach((b) => {
      const x = b.c;
      add(comboEntry(x + x, "double", [x, x], b.t, b.o, b.g));
      pres.forEach((p) => {
        if (p.c !== x) add(comboEntry(p.c + x, "prefix", [p.c, x], b.t, b.o, petGenderMerge(b.g, p.g)));
      });
      sufs.forEach((s) => {
        if (s.c !== x) add(comboEntry(x + s.c, "suffix", [x, s.c], b.t, b.o, petGenderMerge(b.g, s.g)));
      });
    });
    bases.forEach((a) => {
      bases.forEach((b) => {
        if (a === b) return;
        const shared = a.t & b.t;
        if (!shared) return;
        // 毛色：兩字都有毛色時取交集（可能是空的），其中一字沒有毛色就取另一字的。
        const o = a.o && b.o ? (a.o & b.o) : (a.o | b.o);
        add(comboEntry(a.c + b.c, "pair", [a.c, b.c], shared, o, petGenderMerge(a.g, b.g)));
      });
    });
    return { list: Array.from(out.values()), byName: out, bases, pres, sufs };
  }

  function pool(key) {
    if (!cache.has(key)) cache.set(key, buildPool(key));
    return cache.get(key);
  }

  return { pool, chars, charByChar, blocked, spOk };
}

// ===== PET-CORE:END =====

// ===== PET-GEN:START（不碰 DOM：條件篩選、抽樣、批量釘住、單個重抽；scripts/test_pet_name.js 抽出 PET-CORE 與這段做模糊測試） =====

const PET_FORMS = ["any", "double", "prefix", "suffix", "pair", "whole"];
const PET_POSITIONS = ["front", "back", "any"];
// 卡片鎖定的位置：前＝第一個字、中＝三字名字的第二個字、後＝最後一個字。
const PET_LOCK_POS = ["front", "mid", "back"];
const PET_LOCK_POS_LABEL = { front: "前", mid: "中", back: "後" };
const PET_MAX_LOCKS = 2;
const PET_PREFIX_ONLY = ["小", "阿"];
const PET_SUFFIX_BAO = "寶";
const PET_SOURCES = ["whole", "double", "prefix", "suffix", "pair"];
// 風格是偏好不是硬篩選（規格第二節第 13 條）：有選風格時，每批約五分之一的名字來自其他風格。
const PET_OTHER_STYLE_SHARE = 0.2;
// 安全網，同 validate_names.py 的 BANNED_SUBSTRINGS（破折號除外）：名字庫本身已通過檢查，這裡擋的是
// 固定字或鎖定字另外湊出的名字，以及分享網址讀回的名字。
const PET_BANNED = ["死", "病", "屎", "尿", "屁", "雞", "鳥", "屌", "鳩", "鬼", "殺", "毒", "喪", "墓", "癌",
  "賤", "騷", "妓", "婊", "奶奶", "爸爸", "媽媽", "弟弟", "妹妹"];

function petHasBanned(name) {
  return PET_BANNED.some((b) => name.indexOf(b) >= 0);
}

// 名字第 i 個字（共 len 個字）的鎖定位置；四字以上名字的中間字沒有位置可固定，回傳 null。
function petLockPosOf(len, i) {
  if (i === 0) return "front";
  if (i === len - 1) return "back";
  if (len === 3 && i === 1) return "mid";
  return null;
}

// pos：front 第一個字、back 最後一個字、mid 三字名字的第二個字，其他（any、null）＝任何位置。
function petMatchPos(name, ch, pos) {
  const chars = Array.from(name);
  if (pos === "front") return chars[0] === ch;
  if (pos === "back") return chars[chars.length - 1] === ch;
  if (pos === "mid") return chars.length === 3 && chars[1] === ch;
  return chars.indexOf(ch) >= 0;
}

function petMatchGender(e, g) {
  if (g === "male") return e.g === PET_GENDER_MALE || e.g === PET_GENDER_NEUTRAL;
  if (g === "female") return e.g === PET_GENDER_FEMALE || e.g === PET_GENDER_NEUTRAL;
  return true;
}

// 物種清單整理成按鈕順序（貓、狗、兔、其他）、不重複；空的時候用貓；multi 為 false（慢慢挑）只留第一個。
function petNormalizeSpecies(list, multi) {
  const keys = PET_SPECIES.map((s) => s.key).filter((k) => Array.isArray(list) && list.indexOf(k) >= 0);
  if (keys.length === 0) keys.push("cat");
  return multi ? keys : keys.slice(0, 1);
}

// 批量數量：四捨五入成整數、限制在 min 到 max；空白或不是數字時維持原本的數量 prev。回傳 { value, adjusted }。
function petNormalizeCount(raw, prev, min, max) {
  const s = String(raw == null ? "" : raw).trim();
  const n = s === "" ? NaN : Number(s);
  if (!Number.isFinite(n)) return { value: prev, adjusted: true };
  const v = Math.min(max, Math.max(min, Math.round(n)));
  return { value: v, adjusted: v !== n };
}

// 有選風格時，「其他風格」的個數：count×0.2 的整數部分，小數部分當機率多一個。
function petOtherCount(count, styleMask, rnd) {
  if (!styleMask) return 0;
  const x = count * PET_OTHER_STYLE_SHARE;
  return Math.floor(x) + (rnd() < x - Math.floor(x) ? 1 : 0);
}

// core：createPetCore 的結果。pinyinOf(ch)：單字表沒有的字查拼音（查不到回傳空字串）。
function createPetGen(core, pinyinOf) {
  const unionCache = new Map();
  const prefixChars = new Set(core.chars.filter((c) => c.roles.indexOf(PET_ROLE_PREFIX) >= 0).map((c) => c.c));
  const suffixChars = new Set(core.chars.filter((c) => c.roles.indexOf(PET_ROLE_SUFFIX) >= 0).map((c) => c.c));
  const pyOf = (ch) => {
    const info = core.charByChar.get(ch);
    if (info) return info.p;
    return (pinyinOf && pinyinOf(ch)) || "";
  };

  // 名字池：單一物種直接用 core.pool；批量複選物種時取各物種名字池的聯集（不另外湊跨物種的兩字湊，
  // 那些組合沒有經過避雷審查）。
  function poolFor(keys) {
    if (keys.length === 1) return core.pool(keys[0]);
    const id = keys.join(",");
    if (!unionCache.has(id)) {
      const byName = new Map();
      const bases = new Map();
      const pres = new Map();
      const sufs = new Map();
      keys.forEach((k) => {
        const p = core.pool(k);
        p.list.forEach((e) => { if (!byName.has(e.name)) byName.set(e.name, e); });
        p.bases.forEach((c) => bases.set(c.c, c));
        p.pres.forEach((c) => pres.set(c.c, c));
        p.sufs.forEach((c) => sufs.set(c.c, c));
      });
      unionCache.set(id, {
        list: Array.from(byName.values()), byName,
        bases: Array.from(bases.values()), pres: Array.from(pres.values()), sufs: Array.from(sufs.values()),
      });
    }
    return unionCache.get(id);
  }

  function available(p, ch) {
    return p.bases.some((b) => b.c === ch) || p.pres.some((b) => b.c === ch) || p.sufs.some((b) => b.c === ch);
  }

  function traitsOf(ch) {
    const info = core.charByChar.get(ch);
    return info ? { t: info.t, o: info.o, g: info.g } : { t: 0, o: 0, g: PET_GENDER_NEUTRAL };
  }

  // 固定字或鎖定的字不在這些物種的單字表裡時，另外湊出含這個字的名字：疊字、小X阿X、X寶（含X仔、X妞）、
  // 跟每個本體字前後各湊一次的兩字湊；兩個這種字之間也互湊。風格、毛色、性別沿用另一個字的；
  // 這個字本身沒有風格，所以它的疊字、小X、X寶算「其他風格」。排除清單與禁用字串的名字略過。
  function extrasFor(keys, specialChars) {
    const p = poolFor(keys);
    const out = new Map();
    const make = (name, src, parts, t, o, g) => {
      if (core.blocked.has(name) || petHasBanned(name) || out.has(name) || p.byName.has(name)) return;
      const syl = parts.map(pyOf);
      out.set(name, { name, src, t, o, g, parts, syl, ease: petEaseOf(name, syl), m: "" });
    };
    const specials = [];
    specialChars.forEach((ch) => { if (ch && specials.indexOf(ch) < 0) specials.push(ch); });
    const unknown = specials.filter((ch) => !available(p, ch));
    unknown.forEach((ch) => {
      const self = traitsOf(ch);
      make(ch + ch, "double", [ch, ch], self.t, self.o, self.g);
      p.pres.forEach((x) => make(x.c + ch, "prefix", [x.c, ch], self.t, self.o, petGenderMerge(self.g, x.g)));
      p.sufs.forEach((x) => make(ch + x.c, "suffix", [ch, x.c], self.t, self.o, petGenderMerge(self.g, x.g)));
      p.bases.forEach((b) => {
        const t = self.t ? (self.t & b.t) || b.t : b.t;
        const o = self.o && b.o ? (self.o & b.o) : (self.o | b.o);
        const g = petGenderMerge(self.g, b.g);
        make(ch + b.c, "pair", [ch, b.c], t, o, g);
        make(b.c + ch, "pair", [b.c, ch], t, o, g);
      });
    });
    for (let i = 0; i < specials.length; i++) {
      for (let j = i + 1; j < specials.length; j++) {
        const a = specials[i];
        const b = specials[j];
        if (unknown.indexOf(a) < 0 && unknown.indexOf(b) < 0) continue;
        const x = traitsOf(a);
        const y = traitsOf(b);
        const t = x.t && y.t ? (x.t & y.t) || (x.t | y.t) : (x.t | y.t);
        const o = x.o && y.o ? (x.o & y.o) : (x.o | y.o);
        const g = petGenderMerge(x.g, y.g);
        make(a + b, "pair", [a, b], t, o, g);
        make(b + a, "pair", [b, a], t, o, g);
      }
    }
    return Array.from(out.values());
  }

  // 名字型式。小X、阿X與X寶看名字的樣子：兩個中文字，第一個字是小、阿（第二個字不同），
  // 或最後一個字是「寶」（使用者 2026-12-10 決定X寶只算寶結尾），所以寶寶、小寶、元寶都算X寶。
  // 疊字看兩字是否相同；現成名字看來源；兩字是兩字湊，加上X仔、X妞（後綴來源但不是寶結尾）。
  function matchForm(e, form) {
    if (form === "any") return true;
    if (form === "double") return petFormOf(e.name) === "疊字";
    const chars = Array.from(e.name);
    const two = chars.length === 2 && petIsCjk(e.name);
    if (form === "prefix") return e.src === "prefix" || (two && prefixChars.has(chars[0]) && chars[1] !== chars[0]);
    if (form === "suffix") return two && chars[1] === PET_SUFFIX_BAO;
    if (form === "pair") return e.src === "pair" || (e.src === "suffix" && chars[chars.length - 1] !== PET_SUFFIX_BAO);
    return e.src === form;
  }

  // 名字庫字集：單字表的字加上現成名字用到的中文字。分享連結只收每個字都在這個字集裡的名字
  // （英文名字要是名字庫裡的現成名字），使用者自訂固定字湊出的名字不能分享。
  let libChars = null;
  function shareable(name) {
    if (typeof name !== "string" || !name || name.length > 40) return false;
    if (core.blocked.has(name) || petHasBanned(name)) return false;
    if (!petIsCjk(name)) return PET_SPECIES.some((sp) => core.pool(sp.key).byName.has(name));
    if (!libChars) {
      libChars = new Set(core.chars.map((c) => c.c));
      PET_SPECIES.forEach((sp) => core.pool(sp.key).list.forEach((e) => {
        if (e.src === "whole" && petIsCjk(e.name)) Array.from(e.name).forEach((ch) => libChars.add(ch));
      }));
    }
    return Array.from(name).every((ch) => libChars.has(ch));
  }

  function matchLocks(name, locks) {
    return locks.every((l) => petMatchPos(name, l.char, l.pos));
  }

  // cond：{ species: [物種], gender, colorMask, styleMask, form, fixedChar, fixedPos }；locks：[{ char, pos }]。
  // 名字型式、固定字與位置、卡片鎖定一律不放寬。符合的名字不到 need 個時，只依序放寬毛色、性別。
  // 回傳 { list, relaxed: [放寬的欄位名稱] }。
  function candidatesFor(cond, locks, need) {
    const specials = [cond.fixedChar].concat(locks.map((l) => l.char)).filter(Boolean);
    let base = poolFor(cond.species).list;
    if (specials.length > 0) base = base.concat(extrasFor(cond.species, specials));
    const hard = base.filter((e) =>
      matchForm(e, cond.form) &&
      (!cond.fixedChar || petMatchPos(e.name, cond.fixedChar, cond.fixedPos)) &&
      matchLocks(e.name, locks));
    const steps = [
      { label: "毛色", on: cond.colorMask !== 0, test: (e) => (e.o & cond.colorMask) !== 0 },
      { label: "性別", on: cond.gender !== "any", test: (e) => petMatchGender(e, cond.gender) },
    ];
    const relaxed = [];
    const active = steps.filter((s) => s.on);
    const run = () => hard.filter((e) => active.every((s) => s.test(e)));
    let list = run();
    while (list.length < need && active.length > 0) {
      relaxed.push(active.shift().label);
      list = run();
    }
    return { list, relaxed };
  }

  // 從 candidates 抽 count 個不重複的名字（exclude 是本批已經有的名字，抽到的也會加進去）。
  // - 有選風格：每個名字先決定來自「選定風格」或「其他風格」，其他風格約五分之一；某一組沒有名字時由另一組補滿。
  // - 同一組裡先隨機選一種來源（只在有名字的來源之間選），再從那個來源隨機抽，讓五種來源混合出現，
  //   不會被數量最多的兩字湊占滿（規格第五節、第九節第 3 項）。
  // - 排除已看過（seen）：先抽沒看過的；某一組沒看過的抽完了，這一組算看完一輪，清掉這一組的紀錄再抽。
  function sample(candidates, count, styleMask, exclude, seen, rnd) {
    const groups = { pref: [], other: [] };
    candidates.forEach((e) => {
      if (exclude.has(e.name)) return;
      groups[!styleMask || (e.t & styleMask) ? "pref" : "other"].push(e);
    });
    const buckets = {};
    const fill = (g) => {
      buckets[g] = {};
      PET_SOURCES.forEach((s) => { buckets[g][s] = []; });
      groups[g].forEach((e) => {
        if (!seen.has(e.name) && !exclude.has(e.name)) buckets[g][e.src].push(e);
      });
    };
    fill("pref");
    fill("other");
    const hasAny = (g) => PET_SOURCES.some((s) => buckets[g][s].length > 0);
    const groupLeft = (g) => groups[g].some((e) => !exclude.has(e.name));
    let exhausted = false;
    const refill = (g) => {
      if (hasAny(g) || !groupLeft(g)) return;
      exhausted = true;
      groups[g].forEach((e) => seen.delete(e.name));
      fill(g);
    };
    const otherN = petOtherCount(count, styleMask, rnd);
    const slots = [];
    for (let i = 0; i < count; i++) slots.push(i < otherN ? "other" : "pref");
    for (let i = slots.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const tmp = slots[i]; slots[i] = slots[j]; slots[j] = tmp;
    }
    const picked = [];
    for (const slot of slots) {
      let g = slot;
      refill(g);
      if (!hasAny(g)) {
        g = g === "pref" ? "other" : "pref";
        refill(g);
      }
      if (!hasAny(g)) break;
      const srcs = PET_SOURCES.filter((s) => buckets[g][s].length > 0);
      const arr = buckets[g][srcs[Math.floor(rnd() * srcs.length)]];
      const i = Math.floor(rnd() * arr.length);
      const e = arr[i];
      arr[i] = arr[arr.length - 1];
      arr.pop();
      exclude.add(e.name);
      picked.push(e);
    }
    picked.forEach((e) => seen.add(e.name));
    return { picked, exhausted };
  }

  // 產生一批。batch 時釘住（pins，名字的 Set）的名字留在原本的位置（prev 是上一批），其餘換新的；
  // 數量變少放不下的釘住名字解除（從 pins 移除，名字列在 dropped）。慢慢挑時 locks 生效，批量時不套用。
  // 回傳 { entries, relaxed, exhausted, dropped, total 符合條件的名字數 }。
  function generate(opts) {
    const cond = opts.cond;
    const size = opts.size;
    const locks = cond.batch ? [] : opts.locks;
    const prev = opts.prev || [];
    const pins = opts.pins;
    const kept = new Array(size).fill(null);
    const dropped = [];
    if (cond.batch && pins && pins.size > 0) {
      prev.filter((e) => pins.has(e.name)).forEach((e) => {
        let i = prev.indexOf(e);
        if (i >= size || kept[i]) i = kept.indexOf(null);
        if (i < 0) { pins.delete(e.name); dropped.push(e.name); return; }
        kept[i] = e;
      });
    }
    const keptNames = new Set(kept.filter(Boolean).map((e) => e.name));
    const { list, relaxed } = candidatesFor(cond, locks, size);
    const res = sample(list, size - keptNames.size, cond.styleMask, new Set(keptNames), opts.seen, opts.rnd);
    let k = 0;
    const entries = kept.map((e) => e || res.picked[k++] || null).filter(Boolean);
    return { entries, relaxed, exhausted: res.exhausted, dropped, total: list.length };
  }

  // 單個重抽：同樣條件換一個這批沒有的名字。回傳 { entry（沒有可換的時候是 null）, exhausted }。
  function reroll(opts) {
    const cond = opts.cond;
    const locks = cond.batch ? [] : opts.locks;
    const exclude = new Set(opts.entries.map((e) => e.name));
    const { list } = candidatesFor(cond, locks, opts.entries.length);
    const res = sample(list, 1, cond.styleMask, exclude, opts.seen, opts.rnd);
    return { entry: res.picked[0] || null, exhausted: res.exhausted };
  }

  return { poolFor, extrasFor, matchForm, matchLocks, candidatesFor, sample, generate, reroll, shareable, prefixChars, suffixChars };
}

// ===== PET-GEN:END =====

(function () {
  if (typeof document === "undefined") return;

  const TOOL = "pet";
  const SLOW_SIZE = 5;
  const BATCH_MIN = 2;
  const BATCH_MAX = 30;
  const BATCH_DEFAULT = 20;
  const VIEW_ORDER = ["shared", "step1", "result"];
  const GENDERS = ["any", "male", "female"];
  // 農業部〈寵物飼養與照顧指南 犬篇〉六大基本指令的字：過來、坐下、趴下、等一下、跟著走（規格第八節第 2 項）。
  const COMMAND_CHARS = ["來", "過", "坐", "趴", "等", "跟"];
  const POS_DESC = { front: "第一個字", mid: "中間的字（三個字的名字）", back: "最後一個字" };

  let core = null;
  let gen = null;
  let dataPromise = null;
  let charsBase = null;        // 固定字不在單字表時才載入 data/chars-base.json：字 -> { p 去聲調拼音, m 字義 }
  let charsBasePromise = null;

  const state = {
    species: ["cat"], // 慢慢挑只有一個；批量可複選（按鈕順序）
    gender: "any",
    colors: [],      // PET_COLORS 索引
    styles: [],      // PET_STYLES 索引
    form: "any",
    fixedChar: "",
    fixedPos: "front",
    batch: false,
    count: BATCH_DEFAULT,
  };

  let lastEntries = [];        // 目前結果的 entry
  let lastCandidates = [];     // 跟 lastEntries 一一對應的候選物件（收藏、分享用）
  let lastStyleMask = 0;       // 產生這批時選的風格（標「非選定風格」用）
  let lastSpecies = ["cat"];   // 產生這批時的物種（含狗才顯示口令字提醒）
  let lastBatch = false;
  let lastCondKey = "";        // 產生這批時的條件；條件變了就清掉鎖定、釘住與已看過紀錄
  let lastNotices = [];        // 結果上方的說明（放寬條件、名字不夠一批等）
  const locks = [];            // 慢慢挑：鎖定的字，最多 2 個，{ char, pos: null 只鎖字 | front | mid | back }
  const pins = new Set();      // 批量：釘住的名字
  const seenNames = new Set(); // 目前條件下已出現過的名字，只存在記憶體
  let speciesNote = "";        // 物種列下方的說明（批量切回慢慢挑時只保留一個物種）

  let viewHistory = null;
  let currentView = "step1";
  let hasSharedContent = false;
  let generating = false;

  function $(sel) { return document.querySelector(sel); }
  function $all(sel) { return Array.from(document.querySelectorAll(sel)); }

  // ---------- 資料 ----------

  function stripTone(p) {
    return String(p).trim().toLowerCase().normalize("NFD")
      .replace(/[̀-ͯ]/g, (m) => (m === "̈" ? m : ""))
      .normalize("NFC");
  }

  // 載入 data/pet-names.json。失敗（網路、HTTP 錯誤、內容損毀）回傳 false，可以再呼叫一次重試。
  function loadData() {
    if (dataPromise) return dataPromise;
    dataPromise = fetch("../data/pet-names.json")
      .then((r) => {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then((data) => {
        if (!data || !Array.isArray(data.chars) || !Array.isArray(data.names)) throw new Error("資料格式不對");
        const c = createPetCore({ chars: data.chars, names: data.names, blocked: Array.isArray(data.blocked) ? data.blocked : [] });
        if (c.chars.length === 0) throw new Error("沒有資料");
        c.pool("cat"); // 先建預設物種的名字池：資料形狀損毀時在這裡就會出錯（其他物種用到時才建，省載入時間）
        core = c;
        gen = createPetGen(core, (ch) => {
          const base = charsBase && charsBase.get(ch);
          return base ? base.p : "";
        });
        return true;
      })
      .catch(() => {
        dataPromise = null;
        return false;
      });
    return dataPromise;
  }

  function ensureCharsBase() {
    if (charsBasePromise) return charsBasePromise;
    charsBasePromise = fetch("../data/chars-base.json")
      .then((r) => {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then((data) => {
        const map = new Map();
        (data && Array.isArray(data.chars) ? data.chars : []).forEach((c) => {
          if (!c || typeof c.char !== "string" || map.has(c.char)) return;
          const py = typeof c.pinyin === "string" ? stripTone(c.pinyin).split(/\s+/)[0] : "";
          map.set(c.char, { p: /^[a-zü]+$/.test(py) ? py : "", m: typeof c.meaning === "string" ? c.meaning : "" });
        });
        charsBase = map;
      })
      .catch(() => { charsBase = new Map(); });
    return charsBasePromise;
  }

  function charMeaning(ch) {
    const info = core.charByChar.get(ch);
    if (info) return info.m;
    const base = charsBase && charsBase.get(ch);
    return base ? base.m : "";
  }

  function charPinyin(ch) {
    const info = core.charByChar.get(ch);
    if (info) return info.p;
    const base = charsBase && charsBase.get(ch);
    return base ? base.p : "";
  }

  // 分享網址、sessionStorage 讀回的名字：到四個物種的名字池查回完整資料。
  // 查不到的（固定字或鎖定字另外湊出的兩字名字）：
  // - 分享網址（forShare）：每個字都要在名字庫字集裡（gen.shareable），含自訂字的一律丟掉。
  // - sessionStorage（重新整理還原自己的結果）：兩個中文字，疊字，或另一個字是單字表裡的前綴、後綴、本體字。
  // 兩者都不收排除清單與含禁用字串的名字。
  function describeName(name, forShare) {
    if (typeof name !== "string" || !name || name.length > 40) return null;
    if (core.blocked.has(name) || petHasBanned(name)) return null;
    for (const sp of PET_SPECIES) {
      const e = core.pool(sp.key).byName.get(name);
      if (e) return e;
    }
    const chars = Array.from(name);
    if (chars.length !== 2 || !petIsCjk(name)) return null;
    const has = (ch, role) => {
      const info = core.charByChar.get(ch);
      return !!info && info.roles.indexOf(role) >= 0;
    };
    if (forShare) {
      if (!gen.shareable(name)) return null;
    } else {
      const ok = chars[0] === chars[1] || has(chars[0], PET_ROLE_PREFIX) || has(chars[1], PET_ROLE_SUFFIX) ||
        has(chars[0], PET_ROLE_BASE) || has(chars[1], PET_ROLE_BASE);
      if (!ok) return null;
    }
    const src = chars[0] === chars[1] ? "double"
      : has(chars[0], PET_ROLE_PREFIX) ? "prefix" : has(chars[1], PET_ROLE_SUFFIX) ? "suffix" : "pair";
    const syl = chars.map(charPinyin);
    return { name, src, t: 0, o: 0, g: PET_GENDER_NEUTRAL, parts: chars, syl, ease: petEaseOf(name, syl), m: "" };
  }

  // ---------- 條件 ----------

  function maskOf(list) { return list.reduce((m, i) => m | (1 << i), 0); }

  // 產生時實際套用的條件。批量時性別與毛色不套用（規格第三節）。
  function currentCond() {
    return {
      species: state.species.slice(),
      gender: state.batch ? "any" : state.gender,
      colorMask: state.batch ? 0 : maskOf(state.colors),
      styleMask: maskOf(state.styles),
      form: state.form,
      fixedChar: state.fixedChar,
      fixedPos: PET_PREFIX_ONLY.indexOf(state.fixedChar) >= 0 ? "front" : state.fixedPos,
      batch: state.batch,
    };
  }

  function condKey(c) {
    return [c.species.join(","), c.gender, c.colorMask, c.styleMask, c.form, c.fixedChar, c.fixedPos, c.batch ? 1 : 0].join("|");
  }

  // ---------- 抽樣 ----------

  const rnd = () => Math.random();

  // ---------- 初始化 ----------

  async function init() {
    const btn = $("#btn-generate");
    btn.disabled = true;
    btn.textContent = "名字資料載入中…";
    bindForm();
    bindResultActions();
    NG.initFavoritesDrawer(TOOL);
    NG.refreshFavorites();
    $("#btn-retry-data").addEventListener("click", retryData);
    const ok = await loadData();
    if (!ok) {
      // 載入失敗：表單照常可以填，產生按鈕停用，顯示重試。
      core = createPetCore({ chars: [], names: [], blocked: [] });
      gen = createPetGen(core, () => "");
      showDataError(true);
    } else {
      showDataError(false);
    }

    // 網址帶的條件（分享全部的連結會帶）：填回表單。
    applyCondParams(new URLSearchParams(window.location.search));
    syncFormUI();

    let sharedList = [];
    const sharedAll = NG.readSharedAllFromUrl();
    if (sharedAll && sharedAll.length > 0) {
      sharedList = sanitizeCandidates(sharedAll);
    } else {
      const shared = NG.readSharedFromUrl();
      if (shared) sharedList = sanitizeCandidates([shared]);
    }
    hasSharedContent = sharedList.length > 0;
    if (hasSharedContent) renderSharedCandidates(sharedList);
    $("#btn-start-own").addEventListener("click", () => {
      viewHistory.forward("step1");
      showView("step1");
    });
    initViewHistory();
  }

  function showDataError(on) {
    const btn = $("#btn-generate");
    $("#data-error").hidden = !on;
    btn.disabled = on;
    btn.textContent = "產生寵物名字";
  }

  async function retryData() {
    const retry = $("#btn-retry-data");
    retry.disabled = true;
    retry.textContent = "重新載入中…";
    const ok = await loadData();
    retry.disabled = false;
    retry.textContent = "重新載入";
    if (ok) {
      showDataError(false);
      NG.toast("名字資料載入好了，可以產生名字");
    } else {
      NG.toast("還是載入失敗，請檢查網路後再試一次");
    }
  }

  function initViewHistory() {
    viewHistory = NG.createViewHistory({ hasShared: hasSharedContent, render: showView, viewOrder: VIEW_ORDER });
    window.addEventListener("pagehide", saveSession);
    let view = hasSharedContent ? "shared" : "step1";
    let depth = 0;
    const cur = viewHistory.current();
    if (cur) {
      const session = NG.loadSession(TOOL, viewHistory.sid);
      if (session) {
        try {
          restoreSession(session);
        } catch (e) {
          lastEntries = [];
          lastCandidates = [];
        }
        view = VIEW_ORDER.indexOf(cur.ngView) >= 0 ? cur.ngView : "step1";
        depth = cur.ngDepth;
      }
    }
    let fallback = view;
    if (fallback === "result" && lastEntries.length === 0) fallback = "step1";
    if (fallback === "shared" && !hasSharedContent) fallback = "step1";
    if (fallback !== view) { view = fallback; depth = 0; }
    viewHistory.replace(view, depth);
    showView(view);
  }

  // 重新整理時還原表單與上一批名字。鎖定、釘住、已看過紀錄不存（規格第八節：只存在記憶體）。
  function saveSession() {
    if (!viewHistory) return;
    NG.saveSession(TOOL, viewHistory.sid, {
      state,
      last: lastEntries.map((e) => e.name),
      lastStyleMask,
      lastSpecies,
      lastBatch,
      lastNotices,
    });
  }

  function restoreSession(s) {
    const st = s && typeof s.state === "object" && s.state ? s.state : {};
    const params = new URLSearchParams();
    if (Array.isArray(st.species)) params.set("sp", st.species.filter((x) => typeof x === "string").join(","));
    else if (typeof st.species === "string") params.set("sp", st.species);
    if (typeof st.gender === "string") params.set("g", st.gender);
    if (Array.isArray(st.colors)) params.set("c", st.colors.join(","));
    if (Array.isArray(st.styles)) params.set("st", st.styles.join(","));
    if (typeof st.form === "string") params.set("f", st.form);
    if (typeof st.fixedChar === "string") params.set("fx", st.fixedChar);
    if (typeof st.fixedPos === "string") params.set("fp", st.fixedPos);
    if (st.batch === true) params.set("n", String(st.count));
    state.batch = false;
    applyCondParams(params);
    state.count = clampCount(st.count);
    syncFormUI();
    const names = Array.isArray(s.last) ? s.last.slice(0, BATCH_MAX) : [];
    lastEntries = [];
    const used = new Set();
    names.forEach((n) => {
      const e = describeName(n);
      if (e && !used.has(e.name)) { used.add(e.name); lastEntries.push(e); }
    });
    lastStyleMask = Number.isInteger(s.lastStyleMask) ? s.lastStyleMask & 127 : 0;
    const ls = Array.isArray(s.lastSpecies) ? s.lastSpecies : (typeof s.lastSpecies === "string" ? [s.lastSpecies] : state.species);
    lastSpecies = petNormalizeSpecies(ls, true);
    lastBatch = s.lastBatch === true;
    lastNotices = Array.isArray(s.lastNotices) ? s.lastNotices.filter((t) => typeof t === "string").slice(0, 3) : [];
    lastCondKey = condKey(currentCond());
    lastCandidates = lastEntries.map(buildCandidate);
    if (lastEntries.length > 0) renderResults();
  }

  function showView(view) {
    if (view === "result" && lastEntries.length === 0) view = "step1";
    if (view === "shared" && !hasSharedContent) view = "step1";
    if (VIEW_ORDER.indexOf(view) < 0) view = "step1";
    currentView = view;
    if (view === "shared") {
      NG.setSharedViewActive(true);
      $("#result-section").hidden = true;
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    NG.setSharedViewActive(false);
    $(".step-bar").hidden = view === "result";
    if (view === "result") {
      $(".form-card").hidden = true;
      $("#result-section").hidden = false;
      NG.scrollToWorkArea($("#result-section"));
      return;
    }
    $("#result-section").hidden = true;
    $(".form-card").hidden = false;
    NG.scrollToWorkArea($(".form-card"));
  }

  // ---------- 表單 ----------

  function normalizeCount(raw, prev) {
    return petNormalizeCount(raw, prev, BATCH_MIN, BATCH_MAX);
  }

  function clampCount(v) {
    return normalizeCount(v, BATCH_DEFAULT).value;
  }

  function parseIndexList(text, max) {
    if (typeof text !== "string" || !text) return [];
    const out = [];
    text.split(",").forEach((x) => {
      const n = parseInt(x, 10);
      if (Number.isInteger(n) && n >= 0 && n < max && out.indexOf(n) < 0 && String(n) === x.trim()) out.push(n);
    });
    return out;
  }

  // 網址參數：sp 物種（批量可用逗號分隔多個）、g 性別、c 毛色索引、st 風格索引、f 名字型式、fx 固定字、
  // fp 固定字位置、n 批量數量（有 n 就是批量）。不認得的值略過。
  function applyCondParams(params) {
    if (params.has("n")) {
      state.batch = true;
      state.count = clampCount(params.get("n"));
    }
    const sp = params.get("sp");
    if (typeof sp === "string") {
      const list = petNormalizeSpecies(sp.split(","), true);
      const valid = sp.split(",").some((k) => PET_SPECIES.some((s) => s.key === k));
      if (valid) state.species.splice(0, state.species.length, ...petNormalizeSpecies(list, state.batch));
    }
    if (!state.batch && state.species.length > 1) state.species.splice(1);
    const g = params.get("g");
    if (GENDERS.indexOf(g) >= 0) state.gender = g;
    // 原地改陣列：表單按鈕的事件處理持有的是同一個陣列。
    if (params.has("c")) state.colors.splice(0, state.colors.length, ...parseIndexList(params.get("c"), PET_COLORS.length));
    if (params.has("st")) state.styles.splice(0, state.styles.length, ...parseIndexList(params.get("st"), PET_STYLES.length));
    const f = params.get("f");
    if (PET_FORMS.indexOf(f) >= 0) state.form = f;
    const fx = params.get("fx");
    if (typeof fx === "string") state.fixedChar = filterToChineseChars(fx).slice(0, 1);
    const fp = params.get("fp");
    if (PET_POSITIONS.indexOf(fp) >= 0) state.fixedPos = fp;
  }

  function condParams() {
    const p = new URLSearchParams();
    p.set("sp", state.species.join(","));
    if (!state.batch && state.gender !== "any") p.set("g", state.gender);
    if (!state.batch && state.colors.length) p.set("c", state.colors.join(","));
    if (state.styles.length) p.set("st", state.styles.join(","));
    if (state.form !== "any") p.set("f", state.form);
    if (state.fixedChar) {
      p.set("fx", state.fixedChar);
      p.set("fp", currentCond().fixedPos);
    }
    if (state.batch) p.set("n", String(state.count));
    return p;
  }

  function syncSingleRow(sel, value) {
    $all(sel + " .option-btn").forEach((b) => {
      const on = b.dataset.value === value;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
    });
  }

  function syncMultiRow(sel, list) {
    $all(sel + " .option-btn").forEach((b) => {
      const on = list.indexOf(Number(b.dataset.value)) >= 0;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
    });
  }

  function syncSpecies() {
    $all("#species-row .option-btn").forEach((b) => {
      const on = state.species.indexOf(b.dataset.value) >= 0;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
    });
    const note = $("#species-note");
    const text = state.batch ? "批量時物種可以複選，名字會從所選物種一起抽。" : speciesNote;
    note.textContent = text;
    note.hidden = !text;
  }

  // 批量時性別、毛色變灰、寫原因；保留使用者原本選的值，切回慢慢挑時還原（規格第三節）。
  function syncFormUI() {
    syncSpecies();
    syncSingleRow("#form-row", state.form);
    syncMultiRow("#style-row", state.styles);
    $all("#gender-row .option-btn, #color-row .option-btn").forEach((b) => { b.disabled = state.batch; });
    if (state.batch) {
      $all("#gender-row .option-btn, #color-row .option-btn").forEach((b) => {
        b.classList.remove("active");
        b.setAttribute("aria-pressed", "false");
      });
    } else {
      syncSingleRow("#gender-row", state.gender);
      syncMultiRow("#color-row", state.colors);
    }
    $("#gender-lock-note").hidden = !state.batch;
    $("#color-lock-note").hidden = !state.batch;
    $("#batch-toggle").checked = state.batch;
    $("#batch-count-field").hidden = !state.batch;
    $("#batch-count").value = String(state.count);
    $("#fixed-char").value = state.fixedChar;
    syncFixedPos();
  }

  // 「小」「阿」只能放前面（規格、handoff 6.2）：放後面、不限停用並說明。
  function syncFixedPos() {
    const prefixOnly = PET_PREFIX_ONLY.indexOf(state.fixedChar) >= 0;
    const pos = prefixOnly ? "front" : state.fixedPos;
    $all("#fixed-pos-row .option-btn").forEach((b) => {
      b.disabled = !state.fixedChar || (prefixOnly && b.dataset.value !== "front");
    });
    syncSingleRow("#fixed-pos-row", pos);
    const note = $("#fixed-pos-note");
    note.textContent = prefixOnly ? "「" + state.fixedChar + "」是放在名字前面的親暱字，只能放前面。" : "";
    note.hidden = !prefixOnly;
  }

  function setFormEmptyNote(text) {
    const el = $("#form-empty-note");
    el.textContent = text;
    el.hidden = !text;
  }

  function bindForm() {
    $("#species-row").addEventListener("click", (e) => {
      const btn = e.target.closest(".option-btn");
      if (!btn || !PET_SPECIES.some((s) => s.key === btn.dataset.value)) return;
      const key = btn.dataset.value;
      speciesNote = "";
      if (state.batch) {
        const i = state.species.indexOf(key);
        if (i >= 0) {
          if (state.species.length === 1) {
            NG.toast("至少要選一個物種");
            return;
          }
          state.species.splice(i, 1);
        } else {
          state.species.splice(0, state.species.length, ...petNormalizeSpecies(state.species.concat([key]), true));
        }
      } else {
        state.species.splice(0, state.species.length, key);
      }
      syncSpecies();
    });
    $("#gender-row").addEventListener("click", (e) => {
      const btn = e.target.closest(".option-btn");
      if (!btn || btn.disabled || GENDERS.indexOf(btn.dataset.value) < 0) return;
      state.gender = btn.dataset.value;
      syncSingleRow("#gender-row", state.gender);
    });
    const toggleMulti = (rowSel, list, max) => (e) => {
      const btn = e.target.closest(".option-btn");
      if (!btn || btn.disabled) return;
      const v = Number(btn.dataset.value);
      if (!Number.isInteger(v) || v < 0 || v >= max) return;
      const i = list.indexOf(v);
      if (i >= 0) list.splice(i, 1); else list.push(v);
      syncMultiRow(rowSel, list);
    };
    $("#color-row").addEventListener("click", toggleMulti("#color-row", state.colors, PET_COLORS.length));
    $("#style-row").addEventListener("click", toggleMulti("#style-row", state.styles, PET_STYLES.length));
    $("#form-row").addEventListener("click", (e) => {
      const btn = e.target.closest(".option-btn");
      if (!btn || PET_FORMS.indexOf(btn.dataset.value) < 0) return;
      state.form = btn.dataset.value;
      syncSingleRow("#form-row", state.form);
    });
    $("#fixed-pos-row").addEventListener("click", (e) => {
      const btn = e.target.closest(".option-btn");
      if (!btn || btn.disabled || PET_POSITIONS.indexOf(btn.dataset.value) < 0) return;
      state.fixedPos = btn.dataset.value;
      syncFixedPos();
    });
    bindChineseOnlyInput($("#fixed-char"), 1, (v, changed) => {
      state.fixedChar = v;
      syncFixedPos();
      if (changed) NG.toast("固定字只能填一個中文字");
      if (v && core && !core.charByChar.has(v)) ensureCharsBase();
    });
    $("#batch-toggle").addEventListener("change", (e) => {
      state.batch = e.target.checked;
      speciesNote = "";
      if (!state.batch && state.species.length > 1) {
        state.species.splice(1);
        const label = PET_SPECIES.find((s) => s.key === state.species[0]).label;
        speciesNote = "慢慢挑一次只能選一個物種，已保留「" + label + "」。";
      }
      syncFormUI();
    });
    const countInput = $("#batch-count");
    const applyCount = () => {
      const r = normalizeCount(countInput.value, state.count);
      state.count = r.value;
      if (countInput.value !== String(r.value)) countInput.value = String(r.value);
      if (r.adjusted) NG.toast("數量要是 2 到 30 的整數，已設成 " + r.value + " 個");
    };
    countInput.addEventListener("change", applyCount);
    $("#pet-form").addEventListener("submit", (e) => {
      e.preventDefault();
      if (state.batch) applyCount();
      runGeneration();
    });
    $("#btn-reset-form").addEventListener("click", resetForm);
    $("#btn-reset-form-result").addEventListener("click", resetForm);
  }

  function filterToChineseChars(text) {
    return String(text).replace(/[^一-鿿]/g, "");
  }

  // 注音輸入法組字中不過濾，選定字後再過濾與截斷（做法同寶寶取名、英文名字產生器）。
  // onChange(值, 是否有字被濾掉或截斷)。
  function bindChineseOnlyInput(input, maxChars, onChange) {
    let composing = false;
    const apply = () => {
      const filtered = filterToChineseChars(input.value).slice(0, maxChars);
      const changed = filtered !== input.value;
      if (changed) input.value = filtered;
      onChange(filtered, changed);
    };
    input.addEventListener("compositionstart", () => { composing = true; });
    input.addEventListener("compositionend", () => { composing = false; apply(); });
    input.addEventListener("input", () => {
      if (composing) return;
      apply();
    });
  }

  function formHasContent() {
    return state.species.join(",") !== "cat" || state.gender !== "any" || state.colors.length > 0 || state.styles.length > 0 ||
      state.form !== "any" || state.fixedChar !== "" || state.batch || lastEntries.length > 0;
  }

  function clearLocksAndPins() {
    locks.length = 0;
    pins.clear();
  }

  function resetForm() {
    if (!viewHistory) return;
    if (formHasContent() && !window.confirm("確定要清空重新填寫嗎？已選的條件與目前的結果都會被清除。")) return;
    state.species.splice(0, state.species.length, "cat");
    state.gender = "any";
    state.colors.length = 0;
    state.styles.length = 0;
    state.form = "any";
    state.fixedChar = "";
    state.fixedPos = "front";
    state.batch = false;
    state.count = BATCH_DEFAULT;
    speciesNote = "";
    syncFormUI();
    setFormEmptyNote("");
    lastEntries = [];
    lastCandidates = [];
    lastNotices = [];
    lastCondKey = "";
    clearLocksAndPins();
    seenNames.clear();
    $("#candidate-grid").textContent = "";
    NG.clearSession(TOOL, viewHistory.sid);
    viewHistory.backTo("step1");
    NG.toast("已清空，重新開始填寫");
  }

  // ---------- 產生 ----------

  // 固定字或鎖定的字不在單字表時，字義與拼音改查 data/chars-base.json。
  function needsCharsBase() {
    const chars = [state.fixedChar].concat(locks.map((l) => l.char)).filter(Boolean);
    return chars.some((ch) => !core.charByChar.has(ch));
  }

  function bindResultActions() {
    $("#btn-regenerate").addEventListener("click", () => runGeneration());
    $("#btn-edit-form").addEventListener("click", () => viewHistory.backTo("step1"));
    $("#btn-share-all").addEventListener("click", () => {
      if (lastCandidates.length === 0) return;
      // 含自訂字的名字不能分享（解析網址時也會丟掉），略過並提示。
      const ok = lastCandidates.filter((c) => c.shareable);
      const skipped = lastCandidates.length - ok.length;
      if (ok.length === 0) {
        NG.toast("這批名字都含自訂字，無法產生分享連結；可以用「複製」或「複製整批清單」");
        return;
      }
      const url = new URL(NG.buildShareAllUrl(ok.map((c) => ({ name: c.name }))));
      condParams().forEach((v, k) => url.searchParams.set(k, v));
      const msg = "分享連結已複製，貼給朋友就能看到這 " + ok.length + " 個名字和你選的條件";
      NG.copyText(url.toString(), skipped > 0 ? msg + "（有 " + skipped + " 個名字含自訂字，沒有放進連結）" : msg);
    });
    $("#btn-clear-locks").addEventListener("click", () => {
      clearLocksAndPins();
      onLocksChanged();
      NG.toast(lastBatch ? "已解除全部釘住" : "已解除全部鎖定");
    });
    $("#btn-copy-list").addEventListener("click", () => {
      if (lastEntries.length === 0) return;
      NG.copyText(lastEntries.map((e) => e.name).join("\n"), "已複製 " + lastEntries.length + " 個名字，一行一個");
    });
  }

  // 這次產生用到、而且不會放寬的條件名稱。
  function hardCondLabels(cond) {
    const out = [];
    if (cond.form !== "any") out.push("名字型式");
    if (cond.fixedChar) out.push("固定字");
    if (!cond.batch && locks.length > 0) out.push("鎖定的字");
    return out;
  }

  function emptyMessage(cond) {
    if (!cond.batch && locks.length > 0) {
      return "鎖定的字組不出符合條件的名字，可以解除一個鎖定或修改條件。";
    }
    const hard = hardCondLabels(cond);
    return "沒有符合條件的名字。" + (hard.length ? hard.join("、") + "不會自動放寬，請修改" + (hard.length > 1 ? "其中一項。" : "這一項。") : "請修改條件再試一次。");
  }

  async function runGeneration() {
    if (!viewHistory || generating) return;
    generating = true;
    try {
      if (!core || core.chars.length === 0) {
        NG.toast("名字資料還沒載入，請按「重新載入」");
        return;
      }
      if (needsCharsBase()) await ensureCharsBase();
      const cond = currentCond();
      const key = condKey(cond);
      const notices = [];
      if (key !== lastCondKey) {
        if (locks.length > 0 || pins.size > 0) notices.push(lastBatch ? "條件改了，已解除釘住的名字" : "條件改了，已解除鎖定");
        clearLocksAndPins();
        seenNames.clear();
      }
      const size = cond.batch ? state.count : SLOW_SIZE;
      const res = gen.generate({ cond, locks, size, prev: lastEntries, pins, seen: seenNames, rnd });

      if (res.entries.length === 0) {
        const msg = emptyMessage(cond);
        if (currentView === "result" && key === lastCondKey) {
          NG.toast(notices.concat([msg]));
        } else {
          setFormEmptyNote(msg);
          NG.toast(notices.concat([msg]));
        }
        return;
      }
      setFormEmptyNote("");
      if (res.dropped.length > 0) notices.push("數量變少了，有 " + res.dropped.length + " 個釘住的名字已解除");
      const info = [];
      if (res.relaxed.length > 0) info.push("符合條件的名字不到 " + size + " 個，已放寬「" + res.relaxed.join("、") + "」。");
      if (res.entries.length < size) {
        const hard = hardCondLabels(cond);
        info.push("符合條件的名字只有 " + res.total + " 個。" +
          (hard.length ? hard.join("、") + "不會自動放寬，想看更多可以修改" + (hard.length > 1 ? "其中一項。" : "這一項。") : "想看更多可以修改條件。"));
      }
      if (res.exhausted) notices.push("符合目前條件的名字都看過一輪了，接下來會重新出現看過的名字");

      lastEntries = res.entries;
      lastCandidates = res.entries.map(buildCandidate);
      lastStyleMask = cond.styleMask;
      lastSpecies = cond.species.slice();
      lastBatch = cond.batch;
      lastCondKey = key;
      lastNotices = info;
      renderResults();
      const fromForm = currentView !== "result";
      if (fromForm) viewHistory.forward("result");
      showView("result");
      if (fromForm) $("#result-title").focus({ preventScroll: true });
      saveSession();
      if (notices.length > 0) NG.toast(notices.length > 1 ? notices : notices[0]);
    } finally {
      generating = false;
    }
  }

  // 單個名字重抽：同樣條件換一個，不會換成這批已有的名字。釘住的名字重抽後解除釘住。
  async function rerollOne(index) {
    if (!core || generating || index < 0 || index >= lastEntries.length) return;
    const cond = currentCond();
    if (condKey(cond) !== lastCondKey) {
      NG.toast("條件已經改過，請按「再產生一次」用新條件產生");
      return;
    }
    generating = true;
    try {
      if (needsCharsBase()) await ensureCharsBase();
      const old = lastEntries[index];
      const res = gen.reroll({ cond, locks, entries: lastEntries, seen: seenNames, rnd });
      if (!res.entry) {
        NG.toast("符合條件的名字都在這批裡了，沒有其他名字可以換");
        return;
      }
      pins.delete(old.name);
      lastEntries[index] = res.entry;
      lastCandidates[index] = buildCandidate(res.entry);
      renderResults();
      saveSession();
      const msgs = ["已把「" + old.name + "」換成「" + res.entry.name + "」"];
      if (res.exhausted) msgs.push("符合目前條件的名字都看過一輪了，接下來會重新出現看過的名字");
      NG.toast(msgs.length > 1 ? msgs : msgs[0]);
    } finally {
      generating = false;
    }
  }

  // ---------- 卡片內容 ----------

  function styleLabels(mask) {
    return PET_STYLES.filter((_, i) => mask & (1 << i));
  }

  function genderTag(g) {
    if (g === PET_GENDER_MALE) return "偏帥氣";
    if (g === PET_GENDER_FEMALE) return "偏可愛";
    return "";
  }

  // 現成名字附一句由來；湊出來的名字列各字字義（字庫沒有的字不列）。
  function meaningLines(e) {
    if (e.src === "whole") return e.m ? [e.m] : [];
    const lines = [];
    const used = new Set();
    (e.parts || []).forEach((ch) => {
      if (used.has(ch)) return;
      used.add(ch);
      const m = charMeaning(ch);
      if (m) lines.push(ch + "：" + m);
    });
    return lines;
  }

  function hasCommandChar(name) {
    return COMMAND_CHARS.some((c) => name.indexOf(c) >= 0);
  }

  // 候選物件：會被收藏（localStorage）與分享（網址）序列化。meaningSummary、matchedTags 讓 shared.js 的收藏抽屜卡片顯示得出來。
  function buildCandidate(e) {
    const tags = styleLabels(e.t);
    const g = genderTag(e.g);
    if (g) tags.push(g);
    tags.push(PET_EASE_LABELS[e.ease]);
    const lines = meaningLines(e);
    return {
      id: TOOL + "-" + e.name,
      tool: TOOL,
      fullName: e.name,
      name: e.name,
      meaningSummary: lines.length ? lines.join("\n") : "（這個字不在字庫裡，暫無字義說明）",
      matchedTags: tags,
      // 含名字庫以外的字（自訂固定字湊出的名字）時為 false：卡片與收藏抽屜的「分享」按鈕停用。
      shareable: gen.shareable(e.name),
    };
  }

  function sanitizeCandidates(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    const used = new Set();
    list.slice(0, BATCH_MAX * 2).forEach((item) => {
      if (!item || typeof item.name !== "string") return;
      const e = describeName(item.name, true);
      if (!e || used.has(e.name)) return;
      used.add(e.name);
      out.push(buildCandidate(e));
    });
    return out.slice(0, BATCH_MAX);
  }

  // ---------- 鎖定（慢慢挑：卡片上每個字都可以鎖） ----------

  function findLock(ch) {
    for (let i = 0; i < locks.length; i++) if (locks[i].char === ch) return locks[i];
    return null;
  }

  function chipLocked(ch, pos) {
    const l = findLock(ch);
    return !!l && (l.pos === null || l.pos === pos);
  }

  function describeLockList() {
    return locks.map((l) => "「" + l.char + "」" + (l.pos ? "（固定在" + PET_LOCK_POS_LABEL[l.pos] + "）" : "（不限位置）")).join("、");
  }

  function onChipClick(ch, pos) {
    const l = findLock(ch);
    if (l && (l.pos === null || l.pos === pos)) {
      locks.splice(locks.indexOf(l), 1);
      NG.toast("已取消鎖定「" + ch + "」");
    } else if (l) {
      l.pos = null;
      NG.toast("已鎖定「" + ch + "」，不限位置");
    } else {
      if (locks.length >= PET_MAX_LOCKS) {
        NG.toast("最多鎖 " + PET_MAX_LOCKS + " 個字，先取消一個再鎖");
        return;
      }
      locks.push({ char: ch, pos: null });
      NG.toast("已鎖定「" + ch + "」，新一批名字都會有這個字；要連位置一起鎖，打開旁邊的「固定位置」");
    }
    onLocksChanged();
  }

  function onPosToggle(ch, pos) {
    const l = findLock(ch);
    if (!l) return;
    if (l.pos === pos) {
      l.pos = null;
      NG.toast("已取消固定位置，「" + ch + "」可以出現在名字的任何位置");
      onLocksChanged();
      return;
    }
    const other = locks.find((x) => x !== l && x.pos === pos);
    if (other) {
      NG.toast("「" + other.char + "」已經固定在" + PET_LOCK_POS_LABEL[pos] + "，同一個位置不能放兩個字");
      return;
    }
    const cond = currentCond();
    if (cond.fixedChar && cond.fixedChar !== ch && cond.fixedPos === pos) {
      NG.toast("表單的固定字「" + cond.fixedChar + "」已經放在" + PET_LOCK_POS_LABEL[pos] + "，同一個位置不能放兩個字");
      return;
    }
    l.pos = pos;
    NG.toast("已把「" + ch + "」固定在" + PET_LOCK_POS_LABEL[pos] + "，新一批名字的" + POS_DESC[pos] + "都會是「" + ch + "」");
    onLocksChanged();
  }

  // 卡片上的鎖字列：名字每個字一個字塊，鎖了之後旁邊出現「固定位置」開關。英文名字沒有鎖字列。
  function buildLockRow(e) {
    if (!petIsCjk(e.name)) return null;
    const chars = Array.from(e.name);
    const row = document.createElement("div");
    row.className = "pet-lock-row";
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", "鎖定「" + e.name + "」裡的字");
    const label = document.createElement("span");
    label.className = "pet-lock-label";
    label.textContent = "鎖字";
    label.setAttribute("aria-hidden", "true");
    row.appendChild(label);
    chars.forEach((ch, i) => {
      const pos = petLockPosOf(chars.length, i);
      const unit = document.createElement("span");
      unit.className = "pet-lock-unit";
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "icon-btn pet-char-chip";
      chip.textContent = ch;
      chip.dataset.char = ch;
      chip.dataset.pos = pos || "";
      chip.setAttribute("aria-label", "鎖定「" + ch + "」");
      chip.addEventListener("click", () => onChipClick(ch, pos));
      unit.appendChild(chip);
      if (pos) {
        const tog = document.createElement("button");
        tog.type = "button";
        tog.className = "icon-btn lock-pos-btn pet-pos-toggle";
        tog.dataset.char = ch;
        tog.dataset.pos = pos;
        tog.setAttribute("aria-label", "把「" + ch + "」固定在" + PET_LOCK_POS_LABEL[pos]);
        tog.title = "連位置一起鎖：新一批名字的" + POS_DESC[pos] + "都是「" + ch + "」";
        tog.addEventListener("click", () => onPosToggle(ch, pos));
        unit.appendChild(tog);
      }
      row.appendChild(unit);
    });
    return row;
  }

  function onLocksChanged() {
    let msg = "";
    if (lastBatch) {
      const names = lastEntries.filter((e) => pins.has(e.name)).map((e) => e.name);
      if (names.length > 0) msg = "已釘住：" + names.join("、") + "。按「再產生一次」，釘住的名字會留在清單裡，其餘換新的。";
    } else if (locks.length > 0) {
      msg = "已鎖定：" + describeLockList() + "。按「再產生一次」，新一批名字都會有這些字。";
    }
    $("#lock-status").hidden = !msg;
    $("#lock-status-text").textContent = msg;
    $all("#candidate-grid [data-pin]").forEach((b) => {
      const on = pins.has(b.dataset.pin);
      b.classList.toggle("locked", on);
      b.textContent = on ? "已釘住" : "釘住";
      b.setAttribute("aria-pressed", String(on));
    });
    $all("#candidate-grid .pet-char-chip").forEach((b) => {
      const on = chipLocked(b.dataset.char, b.dataset.pos || null);
      b.classList.toggle("locked", on);
      b.setAttribute("aria-pressed", String(on));
    });
    $all("#candidate-grid .pet-pos-toggle").forEach((b) => {
      const ch = b.dataset.char;
      const pos = b.dataset.pos;
      const show = chipLocked(ch, pos);
      const fixed = show && findLock(ch).pos === pos;
      b.hidden = !show;
      b.classList.toggle("locked", fixed);
      b.textContent = fixed ? "固定在" + PET_LOCK_POS_LABEL[pos] : "固定位置";
      b.setAttribute("aria-pressed", String(fixed));
    });
  }

  // ---------- 結果 ----------

  function renderResults() {
    const grid = $("#candidate-grid");
    grid.textContent = "";
    grid.classList.toggle("pet-batch-grid", lastBatch);
    lastCandidates.forEach((c, i) => grid.appendChild(renderCandidateCard(c, lastEntries[i], i)));
    $("#result-title").textContent = "為你找到的 " + lastCandidates.length + " 個名字";
    $("#btn-share-all").textContent = "分享全部 " + lastCandidates.length + " 個名字";

    const box = $("#result-notice");
    box.textContent = "";
    lastNotices.forEach((t) => {
      const p = document.createElement("p");
      p.textContent = t;
      box.appendChild(p);
    });
    box.hidden = lastNotices.length === 0;

    const batchBox = $("#batch-list");
    batchBox.hidden = !lastBatch;
    $("#batch-list-text").value = lastEntries.map((e) => e.name).join("\n");
    $("#batch-list-text").rows = Math.min(6, Math.max(3, lastEntries.length));

    $("#ease-legend-command").hidden = lastSpecies.indexOf("dog") < 0;
    onLocksChanged();
  }

  // entry 只有結果區的卡片會傳（收藏抽屜、分享區的卡片沒有鎖定、釘住、重抽）。
  function renderCandidateCard(c, entry, index) {
    const e = entry || describeName(c.name);
    const card = document.createElement("div");
    card.className = "candidate-card";

    const name = document.createElement("div");
    name.className = "candidate-name";
    name.textContent = c.fullName;
    card.appendChild(name);

    const tagTexts = [];
    if (e) {
      styleLabels(e.t).forEach((s) => tagTexts.push({ text: s, cls: "" }));
      if (entry && lastStyleMask && !(e.t & lastStyleMask)) {
        tagTexts.push({ text: "非選定風格", cls: " candidate-tag-letter-miss" });
      }
      const g = genderTag(e.g);
      if (g) tagTexts.push({ text: g, cls: "" });
      tagTexts.push({ text: PET_EASE_LABELS[e.ease], cls: " candidate-tag-letter-match", title: "喊的難易度：依字數與念起來順不順口分級" });
      if (entry && lastSpecies.indexOf("dog") >= 0 && hasCommandChar(e.name)) {
        tagTexts.push({ text: "和常見口令相近", cls: " candidate-tag-sound-match", title: "叫的時候可能和口令搞混" });
      }
    }

    // 寓意：慢慢挑直接顯示，批量預設收起（規格第六節）。
    const meaning = document.createElement("div");
    meaning.className = "candidate-meaning";
    String(c.meaningSummary).split("\n").forEach((line, idx) => {
      if (idx > 0) meaning.appendChild(document.createElement("br"));
      meaning.appendChild(document.createTextNode(line));
    });
    if (entry && lastBatch) {
      const det = document.createElement("details");
      det.className = "pet-meaning-toggle";
      const sum = document.createElement("summary");
      sum.textContent = e && e.src === "whole" ? "看由來" : "看字義";
      det.appendChild(sum);
      det.appendChild(meaning);
      card.appendChild(det);
    } else {
      card.appendChild(meaning);
    }

    if (tagTexts.length > 0) {
      const tags = document.createElement("div");
      tags.className = "candidate-tags";
      tagTexts.forEach((t) => {
        const tag = document.createElement("span");
        tag.className = "candidate-tag" + t.cls;
        tag.textContent = t.text;
        if (t.title) tag.title = t.title;
        tags.appendChild(tag);
      });
      card.appendChild(tags);
    }

    const actions = document.createElement("div");
    actions.className = "candidate-actions";

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "icon-btn";
    copyBtn.textContent = "複製";
    copyBtn.addEventListener("click", () => NG.copyText(c.fullName));
    actions.appendChild(copyBtn);

    const favBtn = document.createElement("button");
    favBtn.type = "button";
    const isFav = NG.isFavorited(TOOL, c.id);
    favBtn.className = "icon-btn" + (isFav ? " favorited" : "");
    favBtn.dataset.favId = c.id;
    favBtn.textContent = isFav ? "已收藏" : "收藏";
    favBtn.addEventListener("click", () => {
      const nowFav = NG.toggleFavorite(TOOL, c);
      favBtn.classList.toggle("favorited", nowFav);
      favBtn.textContent = nowFav ? "已收藏" : "收藏";
      NG.toast(nowFav ? "已加入收藏" : "已取消收藏");
      NG.refreshFavorites();
    });
    actions.appendChild(favBtn);

    const shareBtn = document.createElement("button");
    shareBtn.type = "button";
    shareBtn.className = "icon-btn";
    shareBtn.textContent = "分享";
    if (c.shareable === false) {
      shareBtn.disabled = true;
      shareBtn.title = "含自訂字，無法產生分享連結";
      shareBtn.setAttribute("aria-label", "分享：含自訂字，無法產生分享連結");
    }
    shareBtn.addEventListener("click", () => {
      if (c.shareable === false) return;
      NG.copyText(NG.buildShareUrl({ name: c.name, fullName: c.fullName }), "分享連結已複製，貼給朋友就能看到「" + c.fullName + "」");
    });
    actions.appendChild(shareBtn);

    let lockRow = null;
    if (entry) {
      const rerollBtn = document.createElement("button");
      rerollBtn.type = "button";
      rerollBtn.className = "icon-btn";
      rerollBtn.textContent = "換一個";
      rerollBtn.title = "只換掉這個名字，其他名字不變";
      rerollBtn.addEventListener("click", () => rerollOne(index));
      actions.appendChild(rerollBtn);

      if (lastBatch) {
        const pinBtn = document.createElement("button");
        pinBtn.type = "button";
        pinBtn.className = "icon-btn";
        pinBtn.dataset.pin = c.name;
        pinBtn.addEventListener("click", () => {
          const on = !pins.has(c.name);
          if (on) pins.add(c.name); else pins.delete(c.name);
          NG.toast(on ? "已釘住「" + c.name + "」，按「再產生一次」時會留在清單裡" : "已取消釘住「" + c.name + "」");
          onLocksChanged();
        });
        actions.appendChild(pinBtn);
      } else {
        lockRow = buildLockRow(e);
      }
    }

    card.appendChild(actions);
    if (lockRow) card.appendChild(lockRow);
    return card;
  }

  function renderSharedCandidates(candidates) {
    const section = $("#shared-section");
    const heading = section.querySelector("h2");
    const grid = $("#shared-candidate-grid");
    heading.textContent = candidates.length > 1
      ? "有人跟你分享了這 " + candidates.length + " 個名字"
      : "有人跟你分享了這個名字";
    grid.textContent = "";
    candidates.forEach((c) => grid.appendChild(renderCandidateCard(c, null, -1)));
  }

  init();
})();
