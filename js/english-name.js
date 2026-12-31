/*
  英文名字產生器工具邏輯。
  規格：docs/specs/english-name-design.md 第五節、第八節、第九節（第九節與第五節衝突時以第九節為準）。
  單頁表單：性別（硬篩選）＋開頭字母（可複選，加分條件）＋中文名字（選填，發音比對，加分條件），每批固定 5 個。
  中文名字只在瀏覽器內處理：存在記憶體與 sessionStorage，不寫進網址、收藏或分享連結。
  共用函式（收藏、分享、瀏覽紀錄、sessionStorage）在 js/shared.js。
*/

(function () {
  const TOOL = "english";
  const BATCH_SIZE = 5;
  const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
  const GENDERS = ["any", "male", "female"];
  const GENDER_LABEL = { any: "不限", male: "男", female: "女" };
  const DEFAULT_GENDER = "any";
  const POPULARITY_TEXT = {
    5: "美國近年前 50 名",
    4: "美國近年第 51 到 100 名",
    3: "美國近年第 101 到 200 名",
    2: "美國近年第 201 到 500 名",
    1: "近百年常見",
  };
  // 單頁表單沒有 step2，傳給 NG.createViewHistory 讓「修改條件」「全部清空」退回正確的紀錄筆數。
  const VIEW_ORDER = ["shared", "step1", "result"];

  const ZH_MAX_CHARS = 3;
  // 發音比對等級：2 發音接近、1 開頭音相近、0 發音不接近、-1 沒有發音資料。
  const LEVEL_CLOSE = 2;
  const LEVEL_NEAR = 1;
  const LEVEL_NONE = 0;
  const LEVEL_NO_DATA = -1;
  // 有填中文名時，同一級、對到同一個字的名字裡，聲音最像的前幾個先出，其餘照常見度排。
  const SOUND_TOP = 5;
  const SYLLABLE_RE = /^[a-zü]+$/;
  const KK_RE = /^[A-Za-zɑæʌəɔɛɝɚɪʊʃʒθðŋˈˌ]{1,40}$/;

  let names = [];          // [{ name, gender, popularity, zhSound? }]
  let byName = new Map();  // name -> 資料列

  const state = { gender: DEFAULT_GENDER, letters: [], zhName: "" };

  let lastCandidates = [];   // 收藏、分享用的候選物件（不含字母符合與否、發音比對結果）
  let lastLetterMatch = [];  // 跟 lastCandidates 一一對應：true／false；沒選字母時為 null
  let lastSoundTags = [];    // 跟 lastCandidates 一一對應：{ level, ch }；這批沒有做發音比對時為 null
  let lastSummary = null;    // 結果上方的發音比對說明 { noMatch: [字], noClose }；這批沒有做發音比對時為 null

  // 中文字 -> 去聲調拼音陣列（多數只有一個；少數多音字有兩個），由 data/char-sounds.json 的注音轉成。
  // 第一次用到中文名字欄位時才載入。
  let charMap = null;
  let charMapPromise = null;
  let charMapFailed = false;
  let generating = false;
  // 本次瀏覽已出現過的名字，只存在記憶體。輪完時只移除「該層」的名字，不整個清空，
  // 避免字母符合層與補滿層互相清掉對方的紀錄。
  const seenNames = new Set();

  let viewHistory = null;
  let currentView = "step1";
  let hasSharedContent = false;
  const LOAD_TIMEOUT = 15000; // 資料檔 15 秒還沒收完就當成載入失敗，讓「重新載入」出現

  function $(sel) { return document.querySelector(sel); }
  function $all(sel) { return Array.from(document.querySelectorAll(sel)); }

  // ---------- 資料 ----------

  // 已經載好或還在載的資料檔。重試時只重抓失敗的，網路慢的時候每重試一次都會有進度。
  const dataFiles = {};

  function fetchJson(file) {
    if (!dataFiles[file]) {
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), LOAD_TIMEOUT);
      dataFiles[file] = fetch("../data/" + file, { signal: stop.signal }).then((r) => {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      }).catch((e) => {
        delete dataFiles[file];
        throw e;
      }).finally(() => clearTimeout(timer));
    }
    return dataFiles[file];
  }

  function isValidEntry(n) {
    return n && typeof n.name === "string" && /^[A-Za-z]+$/.test(n.name) &&
      (n.gender === "male" || n.gender === "female" || n.gender === "neutral") &&
      Object.prototype.hasOwnProperty.call(POPULARITY_TEXT, n.popularity);
  }

  function firstLetter(name) {
    return name.charAt(0).toUpperCase();
  }

  function genderPool(gender) {
    if (gender === "male") return names.filter((n) => n.gender === "male" || n.gender === "neutral");
    if (gender === "female") return names.filter((n) => n.gender === "female" || n.gender === "neutral");
    return names.slice();
  }

  function availableLetters(gender) {
    return new Set(genderPool(gender).map((n) => firstLetter(n.name)));
  }

  // 候選物件：會被收藏（localStorage）與分享（網址）序列化，所以不放字母符合與否。
  // meaningSummary 放常見度說明、matchedTags 放「中性」，讓 shared.js 的收藏抽屜卡片也顯示得出來。
  function buildCandidate(entry) {
    return {
      id: TOOL + "-" + entry.name,
      tool: TOOL,
      fullName: entry.name,
      name: entry.name,
      gender: entry.gender,
      popularity: entry.popularity,
      meaningSummary: POPULARITY_TEXT[entry.popularity] || "",
      matchedTags: entry.gender === "neutral" ? ["中性"] : [],
    };
  }

  // 分享網址、sessionStorage 讀回來的資料只取 name，再到名單裡查回完整資料；
  // 缺欄位、型別不對或名單裡沒有的名字一律略過。
  function sanitizeCandidates(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    const used = new Set();
    list.forEach((item) => {
      if (!item || typeof item.name !== "string") return;
      const entry = byName.get(item.name);
      if (!entry || used.has(entry.name)) return;
      used.add(entry.name);
      out.push(buildCandidate(entry));
    });
    return out;
  }

  function isValidSound(s) {
    return Array.isArray(s) && s.length > 0 && s.every((x) => typeof x === "string" && SYLLABLE_RE.test(x));
  }

  // ---------- 發音比對（規則同 docs/research/english-name/phase2/match_proto.py 與 display.py） ----------

  const INITIALS = ["zh", "ch", "sh", "b", "p", "m", "f", "d", "t", "n", "l", "g", "k", "h", "j", "q", "x", "r", "z", "c", "s"];
  // 聲母相近的組合與分數：j 與 zh 英語都是 /dʒ/（Ju- 譯朱、Ji- 譯吉），算 1；j、zh、q 之間 0.8；
  // s 與 sh 不少人不分，0.8。分數 0.8 以上都算「開頭音相近」。
  const INITIAL_GROUPS = [[["j", "zh"], 1], [["j", "zh", "q"], 0.8], [["s", "sh"], 0.8]];
  const APICAL = new Set(["zh", "ch", "sh", "r", "z", "c", "s"]);

  const ZHUYIN_INITIALS = {
    "ㄅ": "b", "ㄆ": "p", "ㄇ": "m", "ㄈ": "f", "ㄉ": "d", "ㄊ": "t", "ㄋ": "n", "ㄌ": "l", "ㄍ": "g", "ㄎ": "k", "ㄏ": "h",
    "ㄐ": "j", "ㄑ": "q", "ㄒ": "x", "ㄓ": "zh", "ㄔ": "ch", "ㄕ": "sh", "ㄖ": "r", "ㄗ": "z", "ㄘ": "c", "ㄙ": "s",
  };
  // 注音韻母 -> [接在聲母後面的拼音, 沒有聲母時的拼音]
  const ZHUYIN_FINALS = {
    "ㄚ": ["a", "a"], "ㄛ": ["o", "o"], "ㄜ": ["e", "e"], "ㄞ": ["ai", "ai"], "ㄟ": ["ei", "ei"], "ㄠ": ["ao", "ao"],
    "ㄡ": ["ou", "ou"], "ㄢ": ["an", "an"], "ㄣ": ["en", "en"], "ㄤ": ["ang", "ang"], "ㄥ": ["eng", "eng"], "ㄦ": ["er", "er"],
    "ㄧ": ["i", "yi"], "ㄧㄚ": ["ia", "ya"], "ㄧㄛ": ["io", "yo"], "ㄧㄝ": ["ie", "ye"], "ㄧㄞ": ["iai", "yai"],
    "ㄧㄠ": ["iao", "yao"], "ㄧㄡ": ["iu", "you"], "ㄧㄢ": ["ian", "yan"], "ㄧㄣ": ["in", "yin"], "ㄧㄤ": ["iang", "yang"],
    "ㄧㄥ": ["ing", "ying"],
    "ㄨ": ["u", "wu"], "ㄨㄚ": ["ua", "wa"], "ㄨㄛ": ["uo", "wo"], "ㄨㄞ": ["uai", "wai"], "ㄨㄟ": ["ui", "wei"],
    "ㄨㄢ": ["uan", "wan"], "ㄨㄣ": ["un", "wen"], "ㄨㄤ": ["uang", "wang"], "ㄨㄥ": ["ong", "weng"],
    "ㄩ": ["ü", "yu"], "ㄩㄝ": ["üe", "yue"], "ㄩㄢ": ["üan", "yuan"], "ㄩㄣ": ["ün", "yun"], "ㄩㄥ": ["iong", "yong"],
  };

  // 注音轉成不含聲調的漢語拼音（splitSyllable 吃的寫法）；轉不了回傳空字串。
  function zhuyinToPinyin(zhuyin) {
    let rest = String(zhuyin).replace(/[˙ˊˇˋ]/g, "");
    const initial = ZHUYIN_INITIALS[rest.charAt(0)] || "";
    if (initial) rest = rest.slice(1);
    // ㄓㄔㄕㄖㄗㄘㄙ 單獨成音節時，拼音補 i。
    if (rest === "") return APICAL.has(initial) ? initial + "i" : "";
    if (!Object.prototype.hasOwnProperty.call(ZHUYIN_FINALS, rest)) return "";
    const [afterInitial, alone] = ZHUYIN_FINALS[rest];
    if (!initial) return alone;
    // j、q、x 後面的 ü 寫成 u。
    const umlautAsU = initial === "j" || initial === "q" || initial === "x";
    return initial + (umlautAsU ? afterInitial.replace("ü", "u") : afterInitial);
  }

  // 拼音音節拆成 [聲母, 韻母]：y、w 開頭還原成零聲母加介音，j、q、x 後的 u 還原成 ü。
  function splitSyllable(syl) {
    syl = syl.replace(/v/g, "ü");
    if (syl.charAt(0) === "y") {
      const rest = syl.slice(1);
      if (rest.charAt(0) === "u") return ["", "ü" + rest.slice(1)];
      if (rest.charAt(0) === "i") return ["", rest];
      if (rest === "ou") return ["", "iu"];
      if (rest === "ong") return ["", "iong"];
      return ["", "i" + rest];
    }
    if (syl.charAt(0) === "w") {
      const rest = syl.slice(1);
      if (rest === "u") return ["", "u"];
      const map = { ei: "ui", en: "un", eng: "ueng" };
      return ["", map[rest] || "u" + rest];
    }
    for (const ini of INITIALS) {
      if (syl.indexOf(ini) === 0) {
        let rime = syl.slice(ini.length);
        if ((ini === "j" || ini === "q" || ini === "x") && rime.charAt(0) === "u") rime = "ü" + rime.slice(1);
        return [ini, rime];
      }
    }
    return ["", syl];
  }

  // 拿掉介音、ng 當 n：判斷韻母「相近」用。
  function rimeCore(r) {
    const special = { in: "in", ing: "in", "ün": "ün", iong: "on", ong: "on", i: "i", "ü": "ü" };
    if (Object.prototype.hasOwnProperty.call(special, r)) return special[r];
    r = ({ ui: "uei", iu: "iou", un: "uen" })[r] || r;
    if (r.length > 1 && "iuü".indexOf(r.charAt(0)) >= 0) r = r.slice(1);
    if (r.slice(-2) === "ng") r = r.slice(0, -1);
    const last = { o: "e", ou: "o", ong: "on" };
    return Object.prototype.hasOwnProperty.call(last, r) ? last[r] : r;
  }

  function initialScore(a, b) {
    if (a === b) return 1;
    let best = 0;
    for (const [g, score] of INITIAL_GROUPS) {
      if (g.indexOf(a) >= 0 && g.indexOf(b) >= 0 && score > best) best = score;
    }
    return best;
  }

  function isIorU(x) { return x === "i" || x === "ü"; }

  // 韻母相似度：一樣 1；只差介音或 n/ng 0.6；只差鼻音韻尾 0.4；ai 與 ei 0.3。
  function rimeScore(a, b, ia, ib) {
    if (APICAL.has(ia) && a === "i") a = "-i";
    if (APICAL.has(ib) && b === "i") b = "-i";
    if (a === b) return 1;
    if ((a === "-i" && b === "e") || (a === "e" && b === "-i")) return 0.6;
    if (a === "-i" || b === "-i") return 0;
    if (rimeCore(a) === rimeCore(b)) return 0.6;
    if (isIorU(a) && isIorU(b)) return 0.6;
    // ü 與 u 只差圓唇的前後，英語聽起來接近（君 jun 對 June、Julian），算 0.6。
    const flat = (r) => r.replace(/ü/g, "u");
    if (flat(a) === flat(b)) return 0.6;
    const strip = (r) => (r.slice(-2) === "ng" ? r.slice(0, -2) : r.slice(-1) === "n" ? r.slice(0, -1) : r);
    const sa = strip(a);
    const sb = strip(b);
    if (sa !== a || sb !== b) {
      if (rimeCore(sa) === rimeCore(sb) || flat(sa) === flat(sb)) return 0.4;
      // i 與 ü 只剩前高元音相同，比 u 與 ü 遠（君 jun 對 Jim 比對 Julian 遠）。
      if (isIorU(sa) && isIorU(sb)) return 0.2;
    }
    const ca = rimeCore(a);
    const cb = rimeCore(b);
    if ((ca === "ai" && cb === "ei") || (ca === "ei" && cb === "ai")) return 0.3;
    return 0;
  }

  // 字音表：sounds 是「注音 -> 讀這個音的字」，alt 是兩種唸法都算的少數字「字 -> 另外的注音」。
  function buildCharMap(data) {
    const map = new Map();
    const add = (ch, zhuyin) => {
      const py = zhuyinToPinyin(zhuyin);
      if (!SYLLABLE_RE.test(py)) return;
      const list = map.get(ch);
      if (!list) map.set(ch, [py]);
      else if (list.indexOf(py) < 0) list.push(py);
    };
    const sounds = (data && data.sounds) || {};
    Object.keys(sounds).forEach((zhuyin) => {
      if (typeof sounds[zhuyin] !== "string") return;
      Array.from(sounds[zhuyin]).forEach((ch) => add(ch, zhuyin));
    });
    const alt = (data && data.alt) || {};
    Object.keys(alt).forEach((ch) => {
      if (Array.isArray(alt[ch])) alt[ch].forEach((zhuyin) => add(ch, zhuyin));
    });
    return map;
  }

  function ensureCharMap() {
    if (charMapPromise) return charMapPromise;
    charMapPromise = fetchJson("char-sounds.json")
      .then((data) => {
        charMap = buildCharMap(data);
      })
      .catch(() => {
        charMapFailed = true;
      });
    return charMapPromise;
  }

  // 拆出中文名字裡查得到讀音的字（usable，保留在名字裡的位置）與查不到的字（missing，不重複）。
  // readings 是這個字每個讀音拆成的 [聲母, 韻母]。
  function analyzeZhName(text) {
    const usable = [];
    const missing = [];
    Array.from(text).forEach((ch, idx) => {
      const pinyins = charMap ? charMap.get(ch) : undefined;
      if (pinyins) {
        usable.push({ ch, idx, readings: pinyins.map((py) => splitSyllable(py)) });
      } else if (missing.indexOf(ch) < 0) {
        missing.push(ch);
      }
    });
    return { usable, missing };
  }

  // 名字裡任一個字對英文名第一個音節。firsts 是這個英文名第一個音節可用的讀法
  // （多數只有一個；R、Z、TH 開頭的名字見資料檔的 firstSounds），每個字取結果最好的讀法。
  // 中文多音字（readings 有兩個以上）同樣每個讀音都比，取該字結果最好的那個。
  // 回傳 { level, ch, first }：
  // level 取各字最高；對到的字在同一級裡優先名字的第一個字，其次聲母加韻母分數高者，再其次位置在前者。
  // first 表示名字的第一個字在這一級對得上（同一級裡排前面）。
  // 兩邊都沒有聲母時（例如怡、雅、宇對母音開頭的英文名），「開頭音相近」還要第一個音同類：
  // 韻母第一個字母 i、ü、u、a、o、e 相同才算。「發音接近」的判定不受影響。
  // levels 是名字裡每個字各自的等級（跟 zhChars 一一對應）。
  function matchSound(zhChars, firsts) {
    const syllables = firsts.map(splitSyllable);
    let best = null;
    const levels = [];
    zhChars.forEach((z) => {
      let level = LEVEL_NONE;
      let score = 0;
      z.readings.forEach(([ini, rime]) => {
        syllables.forEach(([ei, er], i) => {
          const si = initialScore(ini, ei);
          const sr = rimeScore(rime, er, ini, ei);
          // 第二個以後是另加的讀法（Z、R 對 ㄖ 本來就只是接近），韻母完全一樣才算發音接近。
          const closeAt = i === 0 ? 0.6 : 1;
          let lv = si >= 0.8 ? (sr >= closeAt ? LEVEL_CLOSE : LEVEL_NEAR) : LEVEL_NONE;
          if (lv === LEVEL_NEAR && ini === "" && ei === "" && rime.charAt(0) !== er.charAt(0)) lv = LEVEL_NONE;
          const total = Math.round((si + sr) * 100) / 100;
          if (lv > level || (lv === level && total > score)) {
            level = lv;
            score = total;
          }
        });
      });
      levels.push(level);
      const cand = { level, ch: z.ch, idx: z.idx, score };
      if (!best || cand.level > best.level ||
          (cand.level === best.level && best.idx !== 0 && (cand.idx === 0 || cand.score > best.score))) {
        best = cand;
      }
    });
    if (!best || best.level === LEVEL_NONE) return { level: LEVEL_NONE, ch: "", first: false, levels };
    return { level: best.level, ch: best.ch, first: best.idx === 0, levels, score: best.score };
  }

  // ---------- 抽樣 ----------

  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  // 常見度高到低，同級隨機。
  function byPopularityThenRandom(list) {
    return shuffle(list.slice()).sort((a, b) => b.popularity - a.popularity);
  }

  // 從 layer 取 count 個：先取沒看過的（orderFn 決定順序），不足時這一層算輪完一輪：
  // 只從 seenNames 移除這一層的名字，再從這一層其餘名字補。exclude 是本批已選的名字。
  function takeFromLayer(layer, count, orderFn, exclude) {
    const picked = [];
    let exhausted = false;
    if (count <= 0 || layer.length === 0) return { picked, exhausted };
    const unseen = orderFn(layer.filter((n) => !seenNames.has(n.name) && !exclude.has(n.name)));
    for (const n of unseen) {
      if (picked.length >= count) break;
      picked.push(n);
    }
    if (picked.length < count) {
      exhausted = true;
      layer.forEach((n) => seenNames.delete(n.name));
      const pickedSet = new Set(picked.map((n) => n.name));
      const rest = orderFn(layer.filter((n) => !pickedSet.has(n.name) && !exclude.has(n.name)));
      for (const n of rest) {
        if (picked.length >= count) break;
        picked.push(n);
      }
    }
    return { picked, exhausted };
  }

  // 回傳 { entries, matchFlags, notices }。
  // - 沒選字母：性別名單平均抽樣，先抽沒看過的。
  // - 有選字母且符合的 <= 5：符合的全部列出，其餘從不符合的名字抽沒看過的（常見度高到低，同級隨機）。
  // - 有選字母且符合的 > 5：只出符合的，先輪完沒看過的，不足時從新一輪補滿。
  function sampleBatch(gender, letters) {
    const pool = genderPool(gender);
    const exclude = new Set();
    const notices = [];
    if (letters.length === 0) {
      const r = takeFromLayer(pool, BATCH_SIZE, shuffle, exclude);
      if (r.exhausted) notices.push("符合目前條件的名字都看過一輪了，接下來可能會出現看過的名字");
      r.picked.forEach((n) => seenNames.add(n.name));
      return { entries: r.picked, matchFlags: r.picked.map(() => null), notices };
    }
    const letterSet = new Set(letters);
    const matched = pool.filter((n) => letterSet.has(firstLetter(n.name)));
    const others = pool.filter((n) => !letterSet.has(firstLetter(n.name)));
    let entries;
    let matchFlags;
    if (matched.length <= BATCH_SIZE) {
      const head = shuffle(matched.slice());
      head.forEach((n) => exclude.add(n.name));
      const r = takeFromLayer(others, BATCH_SIZE - head.length, byPopularityThenRandom, exclude);
      if (r.exhausted) notices.push("其他字母開頭的名字都看過一輪了，接下來補上的名字可能會重複");
      entries = head.concat(r.picked);
      matchFlags = head.map(() => true).concat(r.picked.map(() => false));
    } else {
      const r = takeFromLayer(matched, BATCH_SIZE, shuffle, exclude);
      if (r.exhausted) notices.push("你選的字母開頭的名字都看過一輪了，接下來會重新一輪");
      entries = r.picked;
      matchFlags = r.picked.map(() => true);
    }
    entries.forEach((n) => seenNames.add(n.name));
    return { entries, matchFlags, notices };
  }

  // 有中文名字（至少一個字查得到拼音）時的抽樣。字母可有可無。
  // 級別：發音接近且字母符合、發音接近、開頭音相近且字母符合、開頭音相近、只符合字母、其他；
  // 前四級裡再分「名字的第一個字對到」與否，第一個字對到的排前面。沒選字母時字母那幾級不存在。
  // 同一級裡、對到同一個字的名字，前 SOUND_TOP 個照聲音相似分數（聲母加韻母）高到低排，同分常見度高的先；
  // 其餘照常見度高到低，同常見度隨機。分數排後面的名字差別很小，照常見度排比較實用。
  // - 符合任一條件的 <= 5：全部列出（依級別），其餘從不符合的名字抽沒看過的（常見度高到低，同級隨機）。
  // - 符合任一條件的 > 5：只出符合的，依級別先出沒看過的；全部看過一輪才重新一輪。
  //   名字有兩個以上的字都有候選時，替非主要的字保留名額：只有一個非主要的字時留 2 個（主要的字 3 個），
  //   有兩個時各留 1 個，都用該字沒看過的最佳候選（不限常見度）。
  //   其餘名額先給主要的字沒看過的名字，不夠才從所有符合的名字補。
  // summary：給結果上方說明用。noMatch 是目前性別下完全對不到的字，noClose 是沒有任何發音接近、但有開頭音相近。
  function sampleWithSound(gender, letters, zhChars) {
    const pool = genderPool(gender);
    const hasLetters = letters.length > 0;
    const letterSet = new Set(letters);
    const info = new Map();
    const charHit = zhChars.map(() => false);
    let anyClose = false;
    let anyNear = false;
    pool.forEach((n) => {
      const sound = n.zhSound
        ? matchSound(zhChars, n.firstSounds || [n.zhSound[0]])
        : { level: LEVEL_NO_DATA, ch: "", first: false, levels: [] };
      sound.levels.forEach((lv, i) => { if (lv >= LEVEL_NEAR) charHit[i] = true; });
      if (sound.level === LEVEL_CLOSE) anyClose = true;
      if (sound.level === LEVEL_NEAR) anyNear = true;
      const letter = hasLetters ? letterSet.has(firstLetter(n.name)) : null;
      let tier;
      if (sound.level === LEVEL_CLOSE) tier = letter ? 0 : 1;
      else if (sound.level === LEVEL_NEAR) tier = letter ? 2 : 3;
      else tier = letter ? 4 : 5;
      const layer = tier * 2 + (tier <= 3 && !sound.first ? 1 : 0);
      info.set(n.name, { sound, letter, layer, top: false });
    });
    // 同一級（含第一個字對到與否）、對到同一個字的名字，聲音相似分數最高的前 SOUND_TOP 個標成 top。
    // 同分看常見度，再隨機。
    const groups = new Map();
    shuffle(pool.slice()).forEach((n) => {
      const i = info.get(n.name);
      if (i.sound.level < LEVEL_NEAR) return;
      const key = i.layer + "|" + i.sound.ch;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(n);
    });
    groups.forEach((list) => {
      list.sort((a, b) => info.get(b.name).sound.score - info.get(a.name).sound.score || b.popularity - a.popularity)
        .slice(0, SOUND_TOP)
        .forEach((n) => { info.get(n.name).top = true; });
    });
    const noMatch = [];
    zhChars.forEach((z, i) => {
      const hitSomewhere = zhChars.some((y, j) => y.ch === z.ch && charHit[j]);
      if (!hitSomewhere && noMatch.indexOf(z.ch) < 0) noMatch.push(z.ch);
    });
    const summary = { noMatch, noClose: !anyClose && anyNear };

    const layerOf = (n) => info.get(n.name).layer;
    const OTHER_LAYER = 10;
    const matched = pool.filter((n) => layerOf(n) < OTHER_LAYER);
    const others = pool.filter((n) => layerOf(n) >= OTHER_LAYER);
    // 同一級裡：top 的先出，top 之間照分數高到低、同分常見度高的先；其餘照常見度高到低。
    const withinLayer = (a, b) => {
      const ia = info.get(a.name);
      const ib = info.get(b.name);
      if (ia.top !== ib.top) return ia.top ? -1 : 1;
      if (ia.top && ia.sound.score !== ib.sound.score) return ib.sound.score - ia.sound.score;
      return b.popularity - a.popularity;
    };
    const byLayer = (a, b) => layerOf(a) - layerOf(b) || withinLayer(a, b);
    const byLayerThenPopularity = (list) => shuffle(list.slice()).sort(byLayer);
    const exclude = new Set();
    const notices = [];
    let entries;
    if (matched.length <= BATCH_SIZE) {
      const head = byLayerThenPopularity(matched);
      head.forEach((n) => exclude.add(n.name));
      const r = takeFromLayer(others, BATCH_SIZE - head.length, byPopularityThenRandom, exclude);
      if (r.exhausted) notices.push("其他名字都看過一輪了，接下來補上的名字可能會重複");
      entries = head.concat(r.picked);
    } else {
      // 各字的候選：卡片上「對到」的就是這個字的名字。主要的字是排序最前面那個名字對到的字
      // （優先看沒看過的），其他有候選的字是非主要的字。
      const chars = [];
      zhChars.forEach((z) => { if (chars.indexOf(z.ch) < 0) chars.push(z.ch); });
      const withCands = chars.filter((ch) => matched.some((n) => info.get(n.name).sound.ch === ch));
      const unseenMatched = byLayerThenPopularity(matched.filter((n) => !seenNames.has(n.name)));
      const lead = unseenMatched[0] || byLayerThenPopularity(matched)[0];
      const mainCh = info.get(lead.name).sound.ch;
      const otherChars = withCands.filter((ch) => ch !== mainCh).slice(0, 2);
      const quota = otherChars.length === 1 ? 2 : 1;
      const reserved = [];
      otherChars.forEach((ch) => {
        const cands = byLayerThenPopularity(matched.filter((n) => info.get(n.name).sound.ch === ch &&
          !seenNames.has(n.name)));
        for (let i = 0; i < quota; i++) {
          const best = cands.find((n) => reserved.indexOf(n) < 0);
          if (best) reserved.push(best);
        }
      });
      reserved.forEach((n) => exclude.add(n.name));
      const chosen = reserved.slice();
      unseenMatched.forEach((n) => {
        if (chosen.length >= BATCH_SIZE || exclude.has(n.name) || info.get(n.name).sound.ch !== mainCh) return;
        chosen.push(n);
        exclude.add(n.name);
      });
      const r = takeFromLayer(matched, BATCH_SIZE - chosen.length, byLayerThenPopularity, exclude);
      if (r.exhausted) notices.push("符合條件的名字都看過一輪了，接下來會重新一輪");
      entries = chosen.concat(r.picked).sort(byLayer);
    }
    entries.forEach((n) => seenNames.add(n.name));
    return {
      entries,
      matchFlags: entries.map((n) => info.get(n.name).letter),
      soundTags: entries.map((n) => {
        const s = info.get(n.name).sound;
        return { level: s.level, ch: s.ch };
      }),
      summary,
      notices,
    };
  }

  // ---------- 初始化 ----------

  async function init() {
    const btn = $("#btn-generate");
    btn.disabled = true;
    btn.textContent = "名字資料載入中…";
    buildLetterButtons();
    bindForm();
    bindResultActions();
    NG.initFavoritesDrawer(TOOL);
    NG.refreshFavorites();
    $("#btn-start-own").addEventListener("click", () => {
      viewHistory.forward("step1");
      showView("step1");
    });
    $("#btn-retry-data").addEventListener("click", retryData);

    const ok = await loadData();
    showDataError(!ok);
    if (ok) onDataReady();
  }

  // 失敗時回傳 false，不丟例外
  async function loadData() {
    // 取自 Wiktionary 的讀音另放一個檔（CC BY-SA 4.0）；載入失敗時這些名字當作沒有發音資料。
    const wiktPromise = fetchJson("english-name-sounds-wiktionary.json").catch(() => null);
    try {
      const data = await fetchJson("english-names.json");
      names = (data && Array.isArray(data.names) ? data.names : []).filter(isValidEntry).map((n) => {
        const entry = { name: n.name, gender: n.gender, popularity: n.popularity };
        if (isValidSound(n.zhSound)) entry.zhSound = n.zhSound.slice();
        if (isValidSound(n.firstSounds)) entry.firstSounds = n.firstSounds.slice();
        if (typeof n.kk === "string" && KK_RE.test(n.kk)) entry.kk = n.kk;
        return entry;
      });
    } catch (e) {
      names = [];
    }
    if (names.length === 0) return false;
    byName = new Map(names.map((n) => [n.name, n]));
    const wikt = await wiktPromise;
    (wikt && Array.isArray(wikt.names) ? wikt.names : []).forEach((w) => {
      const entry = w && typeof w.name === "string" ? byName.get(w.name) : null;
      if (entry && !entry.zhSound && isValidSound(w.zhSound)) entry.zhSound = w.zhSound.slice();
      if (entry && !entry.kk && typeof w.kk === "string" && KK_RE.test(w.kk)) entry.kk = w.kk;
    });
    return true;
  }

  function showDataError(on) {
    const btn = $("#btn-generate");
    $("#data-error").hidden = !on;
    btn.disabled = on;
    btn.textContent = "產生英文名字";
  }

  async function retryData() {
    const retry = $("#btn-retry-data");
    retry.disabled = true;
    retry.textContent = "重新載入中…";
    // 讀音資料也失敗過就一起重抓，不然已經填好的中文名字不會拿來比對。
    if (charMapFailed) {
      charMapFailed = false;
      charMapPromise = null;
      updateZhNotice();
      if (state.zhName) ensureCharMap().then(updateZhNotice);
    }
    const ok = await loadData();
    retry.disabled = false;
    retry.textContent = "重新載入";
    showDataError(!ok);
    if (ok) onDataReady();
    NG.toast(ok ? "名字資料載入好了，可以產生名字" : "還是載入失敗，請檢查網路後再試一次");
  }

  // 資料載入成功後才能做的事。第一次載入或重試成功時執行，只會跑一次。
  function onDataReady() {
    // 載入期間選的字母，如果目前的性別沒有這個開頭的名字會被取消，要說明。
    refreshLetterAvailability(true);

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

    initViewHistory();
  }

  // 重新整理／上一頁回到本頁時，從 sessionStorage 還原表單與上一批結果；新開的瀏覽從頭開始。
  function initViewHistory() {
    viewHistory = NG.createViewHistory({ hasShared: hasSharedContent, render: showView, viewOrder: VIEW_ORDER });
    window.addEventListener("pagehide", saveSession);
    let view = hasSharedContent ? "shared" : "step1";
    let depth = 0;
    const cur = viewHistory.current();
    if (cur) {
      const session = NG.loadSession(TOOL, viewHistory.sid);
      if (session && (formHasContent() || $("#zh-name-input").value)) {
        // 重新整理後，資料還沒載完就已經重新填寫：以現在填的為準，不拿之前的內容蓋掉。
        // 輸入法選字中的字還沒寫進 state，所以另外看輸入框。
        if (cur.ngView !== "shared") view = "step1";
      } else if (session) {
        restoreSession(session);
        view = VIEW_ORDER.indexOf(cur.ngView) >= 0 ? cur.ngView : "step1";
        depth = cur.ngDepth;
      }
    }
    let fallback = view;
    if (fallback === "result" && lastCandidates.length === 0) fallback = "step1";
    if (fallback === "shared" && !hasSharedContent) fallback = "step1";
    if (fallback !== view) { view = fallback; depth = 0; }
    viewHistory.replace(view, depth);
    showView(view, true); // 載入期間就能填表單，載完不能把正在填的人拉走
  }

  function saveSession() {
    if (!viewHistory) return;
    NG.saveSession(TOOL, viewHistory.sid, {
      state,
      lastCandidates: lastCandidates.map((c) => ({ name: c.name })),
      lastLetterMatch,
      lastSoundTags,
      lastSummary,
    });
  }

  function restoreSession(s) {
    const st = s && s.state ? s.state : {};
    state.gender = GENDERS.indexOf(st.gender) >= 0 ? st.gender : DEFAULT_GENDER;
    state.letters = Array.isArray(st.letters)
      ? st.letters.filter((l, i, arr) => LETTERS.indexOf(l) >= 0 && arr.indexOf(l) === i)
      : [];
    state.zhName = typeof st.zhName === "string" ? filterToChineseChars(st.zhName).slice(0, ZH_MAX_CHARS) : "";
    syncGenderButtons();
    refreshLetterAvailability(false);
    $("#zh-name-input").value = state.zhName;
    if (state.zhName) ensureCharMap().then(updateZhNotice);
    lastCandidates = sanitizeCandidates(s.lastCandidates);
    const flags = Array.isArray(s.lastLetterMatch) ? s.lastLetterMatch : [];
    lastLetterMatch = lastCandidates.map((c, i) => (typeof flags[i] === "boolean" ? flags[i] : null));
    const tags = Array.isArray(s.lastSoundTags) ? s.lastSoundTags : [];
    lastSoundTags = lastCandidates.map((c, i) => sanitizeSoundTag(tags[i]));
    lastSummary = lastCandidates.length > 0 ? sanitizeSummary(s.lastSummary) : null;
    if (lastCandidates.length > 0) renderCandidates();
  }

  // sessionStorage 讀回的結果上方說明：字必須在目前的中文名字裡。
  function sanitizeSummary(sm) {
    if (!sm || typeof sm !== "object") return null;
    const zh = Array.from(state.zhName);
    const noMatch = Array.isArray(sm.noMatch)
      ? sm.noMatch.filter((ch, i, arr) => typeof ch === "string" && zh.indexOf(ch) >= 0 && arr.indexOf(ch) === i)
      : [];
    return { noMatch, noClose: sm.noClose === true };
  }

  // 結果上方看得見的說明：某個字完全對不到、或整批沒有發音接近時才顯示。
  function renderSummary() {
    const box = $("#sound-summary");
    const lines = [];
    if (lastSummary) {
      if (lastSummary.noMatch.length > 0) lines.push(quoteChars(lastSummary.noMatch) + "在名單裡找不到發音相近的名字。");
      if (lastSummary.noClose) lines.push("名單裡沒有跟你的中文名字發音接近的名字，下面先列開頭音相近的名字。");
    }
    box.textContent = "";
    lines.forEach((t) => {
      const p = document.createElement("p");
      p.textContent = t;
      box.appendChild(p);
    });
    box.hidden = lines.length === 0;
  }

  // sessionStorage 讀回的發音標示：等級要合法；有對到的字時，那個字必須在目前的中文名字裡。
  function sanitizeSoundTag(t) {
    if (!t || typeof t !== "object") return null;
    const level = t.level;
    if (level === LEVEL_CLOSE || level === LEVEL_NEAR) {
      if (typeof t.ch !== "string" || Array.from(t.ch).length !== 1 || Array.from(state.zhName).indexOf(t.ch) < 0) return null;
      return { level, ch: t.ch };
    }
    if (level === LEVEL_NONE || level === LEVEL_NO_DATA) return { level, ch: "" };
    return null;
  }

  // 只負責畫面切換，不碰 history。
  // keepPosition：留在表單時不捲動；結果與分享畫面照常捲動。
  function showView(view, keepPosition) {
    if (view === "result" && lastCandidates.length === 0) view = "step1";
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
    if (!keepPosition) NG.scrollToWorkArea($(".form-card"));
  }

  // ---------- 表單 ----------

  function buildLetterButtons() {
    const row = $("#letter-row");
    LETTERS.forEach((l) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "option-btn letter-btn";
      btn.dataset.value = l;
      btn.textContent = l;
      btn.setAttribute("aria-pressed", "false");
      row.appendChild(btn);
    });
  }

  function syncGenderButtons() {
    $all("#gender-row .option-btn").forEach((b) => {
      const on = b.dataset.value === state.gender;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
    });
  }

  // 依目前性別停用沒有名字的字母。announce 為 true 時，若有已選字母因此被取消，顯示說明。
  function refreshLetterAvailability(announce) {
    const avail = names.length > 0 ? availableLetters(state.gender) : null;
    const removed = [];
    $all("#letter-row .letter-btn").forEach((b) => {
      const l = b.dataset.value;
      const disabled = !!avail && !avail.has(l);
      b.disabled = disabled;
      b.title = disabled ? "選「" + GENDER_LABEL[state.gender] + "」時名單裡沒有 " + l + " 開頭的名字" : "";
      if (disabled && state.letters.indexOf(l) >= 0) {
        state.letters.splice(state.letters.indexOf(l), 1);
        removed.push(l);
      }
      const on = state.letters.indexOf(l) >= 0;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
    });
    const notice = $("#letter-notice");
    if (announce && removed.length > 0) {
      notice.textContent = "已取消 " + removed.join("、") + "：選「" + GENDER_LABEL[state.gender] +
        "」時名單裡沒有" + (removed.length > 1 ? "這些" : "這個") + "字母開頭的名字。";
      notice.hidden = false;
    } else if (announce || !avail) {
      notice.textContent = "";
      notice.hidden = true;
    }
  }

  function bindForm() {
    $("#gender-row").addEventListener("click", (e) => {
      const btn = e.target.closest(".option-btn");
      if (!btn || GENDERS.indexOf(btn.dataset.value) < 0) return;
      state.gender = btn.dataset.value;
      syncGenderButtons();
      refreshLetterAvailability(true);
    });
    $("#letter-row").addEventListener("click", (e) => {
      const btn = e.target.closest(".letter-btn");
      if (!btn || btn.disabled) return;
      const l = btn.dataset.value;
      const idx = state.letters.indexOf(l);
      if (idx >= 0) state.letters.splice(idx, 1); else state.letters.push(l);
      btn.classList.toggle("active", idx < 0);
      btn.setAttribute("aria-pressed", String(idx < 0));
    });
    const zhInput = $("#zh-name-input");
    zhInput.addEventListener("focus", () => { ensureCharMap(); });
    bindChineseOnlyInput(zhInput, ZH_MAX_CHARS, (filtered) => {
      state.zhName = filtered;
      if (filtered) ensureCharMap().then(updateZhNotice);
      updateZhNotice();
    });
    $("#english-form").addEventListener("submit", (e) => {
      e.preventDefault();
      runGeneration();
    });
    $("#btn-reset-form").addEventListener("click", resetForm);
    $("#btn-reset-form-result").addEventListener("click", resetForm);
  }

  // 只接受中日韓統一表意文字 一-鿿（同寶寶取名頁）。
  function filterToChineseChars(text) {
    return String(text).replace(/[^一-鿿]/g, "");
  }

  // 注音等輸入法組字中（compositionstart 到 compositionend）不過濾，選定字後再過濾與截斷字數，
  // 避免把還沒選字的注音符號濾掉。直接打字、貼上、刪除沒有 composition 事件，即時過濾。做法同寶寶取名頁。
  function bindChineseOnlyInput(input, maxChars, onChange) {
    let composing = false;
    const apply = () => {
      const filtered = filterToChineseChars(input.value).slice(0, maxChars);
      if (filtered !== input.value) input.value = filtered;
      onChange(filtered);
    };
    input.addEventListener("compositionstart", () => { composing = true; });
    input.addEventListener("compositionend", () => { composing = false; apply(); });
    input.addEventListener("input", () => {
      if (composing) return;
      apply();
    });
  }

  function quoteChars(list) {
    return "「" + list.join("、") + "」";
  }

  // 中文名字欄位下方的說明：讀音查不到的字點名提示。資料還沒載入完成時先不顯示。
  function zhNoticeText() {
    if (!state.zhName) return "";
    if (charMapFailed) return "發音比對資料載入失敗，這次不會依中文名字比對，請重新整理頁面再試。";
    if (!charMap) return "";
    const { usable, missing } = analyzeZhName(state.zhName);
    if (missing.length === 0) return "";
    if (usable.length === 0) {
      return quoteChars(missing) + "的讀音查不到，這次不會依中文名字找發音相近的名字。";
    }
    return quoteChars(missing) + "的讀音查不到，會用其餘的字比對。";
  }

  function updateZhNotice() {
    const notice = $("#zh-name-notice");
    const text = zhNoticeText();
    notice.textContent = text;
    notice.hidden = text === "";
  }

  function formHasContent() {
    return state.gender !== DEFAULT_GENDER || state.letters.length > 0 || state.zhName !== "" ||
      lastCandidates.length > 0;
  }

  // 全部是預設值直接清；有內容才確認。清表單、結果、已看過紀錄與 sessionStorage，收藏保留。
  function resetForm() {
    if (formHasContent() && !window.confirm("確定要清空重新填寫嗎？已選的條件與目前的結果都會被清除。")) return;
    state.gender = DEFAULT_GENDER;
    state.letters = [];
    state.zhName = "";
    syncGenderButtons();
    refreshLetterAvailability(false);
    $("#letter-notice").textContent = "";
    $("#letter-notice").hidden = true;
    $("#zh-name-input").value = "";
    updateZhNotice();
    lastCandidates = [];
    lastLetterMatch = [];
    lastSoundTags = [];
    lastSummary = null;
    seenNames.clear();
    $("#candidate-grid").innerHTML = "";
    renderSummary();
    // 資料還沒載完時 viewHistory 還沒建立，識別碼從瀏覽紀錄讀（重新整理的情況才會有）。
    NG.clearSession(TOOL, viewHistory ? viewHistory.sid : (window.history.state || {}).ngSid);
    if (viewHistory) viewHistory.backTo("step1");
    NG.toast("已清空，重新開始填寫");
  }

  // ---------- 結果 ----------

  function bindResultActions() {
    $("#btn-regenerate").addEventListener("click", runGeneration);
    $("#btn-edit-form").addEventListener("click", () => viewHistory.backTo("step1"));
    $("#btn-share-all").addEventListener("click", () => {
      if (lastCandidates.length === 0) return;
      const url = NG.buildShareAllUrl(lastCandidates);
      NG.copyText(url, "分享連結已複製，貼給朋友就能看到這 " + lastCandidates.length + " 個名字");
    });
  }

  // 等字音表。還沒載完時，按下的那顆按鈕停用並寫出載入中，不然看起來像沒反應。
  async function waitCharMap() {
    if (charMap || charMapFailed) return;
    const btn = $(currentView === "result" ? "#btn-regenerate" : "#btn-generate");
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = "名字資料載入中…";
    await ensureCharMap();
    btn.disabled = false;
    btn.textContent = label;
  }

  // 有填中文名字時先等字音表載入，再決定這批要不要做發音比對；沒填時跟第一階段的抽樣完全相同。
  async function runGeneration() {
    if (names.length === 0 || !viewHistory || generating) return;
    generating = true;
    try {
      const pre = [];
      let zhChars = null;
      if (state.zhName) {
        await waitCharMap();
        updateZhNotice();
        if (charMapFailed) {
          pre.push("發音比對資料載入失敗，這次沒有依中文名字比對");
        } else {
          const { usable, missing } = analyzeZhName(state.zhName);
          if (usable.length === 0) {
            pre.push(quoteChars(missing) + "的讀音查不到，這次沒有依中文名字比對");
          } else {
            zhChars = usable;
            if (missing.length > 0) pre.push(quoteChars(missing) + "的讀音查不到，已用其餘的字比對");
          }
        }
      }
      const result = zhChars
        ? sampleWithSound(state.gender, state.letters.slice(), zhChars)
        : sampleBatch(state.gender, state.letters.slice());
      lastCandidates = result.entries.map(buildCandidate);
      lastLetterMatch = result.matchFlags;
      lastSoundTags = result.soundTags || lastCandidates.map(() => null);
      lastSummary = result.summary || null;
      renderCandidates();
      if (currentView !== "result") viewHistory.forward("result");
      showView("result");
      saveSession();
      const notices = pre.concat(result.notices);
      if (notices.length > 0) NG.toast(notices);
    } finally {
      generating = false;
    }
  }

  function renderCandidates() {
    const grid = $("#candidate-grid");
    grid.innerHTML = "";
    lastCandidates.forEach((c, i) => grid.appendChild(renderCandidateCard(c, lastLetterMatch[i], lastSoundTags[i])));
    renderSummary();
    $("#result-title").textContent = "為你找到的 " + lastCandidates.length + " 個名字";
    $("#btn-share-all").textContent = "分享全部 " + lastCandidates.length + " 個名字";
  }

  // letterMatch：true／false 時標示字母符合與否（只在本次結果）；null／undefined 不標示（分享區）。
  // soundTag：{ level, ch } 時標示發音比對結果（只在本次結果）；null／undefined 不標示。
  function renderCandidateCard(c, letterMatch, soundTag) {
    const card = document.createElement("div");
    card.className = "candidate-card";

    const name = document.createElement("div");
    name.className = "candidate-name";
    name.translate = false; // 瀏覽器翻譯頁面時，名字與讀音維持原樣（translate="no"）
    name.textContent = c.fullName;
    card.appendChild(name);

    // KK 音標由名單資料查回，不放進候選物件，所以收藏與分享網址不帶它。
    const entry = byName.get(c.name);
    if (entry && entry.kk) {
      const kk = document.createElement("div");
      kk.className = "candidate-kk";
      kk.translate = false;
      kk.textContent = "[" + entry.kk + "]";
      kk.title = "KK 音標";
      card.appendChild(kk);
    }

    const pop = document.createElement("div");
    pop.className = "candidate-meaning";
    pop.textContent = c.meaningSummary;
    card.appendChild(pop);

    const tagTexts = [];
    if (c.gender === "neutral") tagTexts.push({ text: "中性", cls: "" });
    if (soundTag) {
      if (soundTag.level === LEVEL_CLOSE || soundTag.level === LEVEL_NEAR) {
        tagTexts.push({ text: soundTag.level === LEVEL_CLOSE ? "發音接近" : "開頭音相近", cls: " candidate-tag-sound-match" });
        tagTexts.push({ text: "對到：" + soundTag.ch, cls: " candidate-tag-sound-match" });
      } else if (soundTag.level === LEVEL_NONE) {
        tagTexts.push({ text: "發音不接近", cls: " candidate-tag-sound-miss" });
      } else if (soundTag.level === LEVEL_NO_DATA) {
        tagTexts.push({ text: "沒有發音資料", cls: " candidate-tag-sound-miss" });
      }
    }
    if (letterMatch === true) tagTexts.push({ text: "符合你選的字母", cls: " candidate-tag-letter-match" });
    if (letterMatch === false) tagTexts.push({ text: "不是你指定的字母開頭", cls: " candidate-tag-letter-miss" });
    if (tagTexts.length > 0) {
      const tags = document.createElement("div");
      tags.className = "candidate-tags";
      tagTexts.forEach((t) => {
        const tag = document.createElement("span");
        tag.className = "candidate-tag" + t.cls;
        tag.textContent = t.text;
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
      const nowFav = NG.toggleFavoriteWithToast(TOOL, c, favBtn);
      favBtn.classList.toggle("favorited", nowFav);
      favBtn.textContent = nowFav ? "已收藏" : "收藏";
      NG.refreshFavorites();
    });
    actions.appendChild(favBtn);

    const shareBtn = document.createElement("button");
    shareBtn.type = "button";
    shareBtn.className = "icon-btn";
    shareBtn.textContent = "分享";
    shareBtn.addEventListener("click", () => {
      NG.copyText(NG.buildShareUrl(c), "分享連結已複製，貼給朋友就能看到「" + c.fullName + "」");
    });
    actions.appendChild(shareBtn);

    card.appendChild(actions);
    return card;
  }

  function renderSharedCandidates(candidates) {
    const section = $("#shared-section");
    const heading = section.querySelector("h2");
    const grid = $("#shared-candidate-grid");
    heading.textContent = candidates.length > 1
      ? "有人跟你分享了這 " + candidates.length + " 個名字"
      : "有人跟你分享了這個名字";
    grid.innerHTML = "";
    candidates.forEach((c) => grid.appendChild(renderCandidateCard(c, null, null)));
  }

  init();
})();
