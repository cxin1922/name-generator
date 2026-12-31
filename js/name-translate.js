/*
  中文名字翻譯日文韓文工具邏輯（/name-translate/）。
  規格：docs/specs/name-translate-design.md（結果在第四節，運作邏輯在第五節，韓文規則在第六節，隱私在第八節）。
  資料：data/name-translate.json（由 scripts/build_name_translate.py 產生）、data/char-sounds.json（中文主要讀音），開頁就一起載入。
  NT-CORE 區塊不碰網頁，scripts/test_name_translate.js 會抽出來測試。

  姓名隱私（改這支檔案前先看）：姓、名、讀音選擇、所有結果只放在輸入框、畫面與記憶體。
  不進網址、分頁標題、sessionStorage、localStorage、統計事件、主控台、錯誤訊息，也不依輸入內容決定要載入什麼。
  所以這裡不呼叫 js/shared.js 的 saveSession、收藏與帶名字的分享；瀏覽紀錄只放畫面名稱。
*/

// ===== NT-CORE:START（不碰 DOM，scripts/test_name_translate.js 會抽出這段在 Node 執行） =====

const NT_MAX_SURNAME = 2;
const NT_MAX_GIVEN = 3;

function ntToneless(z) {
  return String(z || "").replace(/[ˊˇˋ˙]/g, "");
}

// 輸入檢查：空白直接去掉；bad 是有非中文字，long 是超過字數。text 是整理後的內容。
function ntCheckInput(raw, max) {
  const all = Array.from(String(raw || "").normalize("NFC").replace(/\s/g, ""));
  const han = all.filter((c) => /^\p{Script=Han}$/u.test(c));
  return { text: han.slice(0, max).join(""), bad: han.length < all.length, long: han.length > max };
}

// ---------- 假名 ----------

function ntToHira(s) {
  return s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

function ntToKata(s) {
  return s.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
}

const NT_ROMAJI = (function () {
  const out = {};
  const rows = {
    "": "アイウエオ", k: "カキクケコ", g: "ガギグゲゴ", s: "サシスセソ", z: "ザジズゼゾ", t: "タチツテト", d: "ダヂヅデド",
    n: "ナニヌネノ", h: "ハヒフヘホ", b: "バビブベボ", p: "パピプペポ", m: "マミムメモ", r: "ラリルレロ",
  };
  Object.keys(rows).forEach((k) => Array.from(rows[k]).forEach((c, i) => { out[c] = k + "aiueo"[i]; }));
  Object.assign(out, {
    シ: "shi", ジ: "ji", チ: "chi", ツ: "tsu", ヂ: "ji", ヅ: "zu", フ: "fu", ヤ: "ya", ユ: "yu", ヨ: "yo", ワ: "wa", ヲ: "o", ン: "n", ヴ: "vu",
  });
  // 拗音
  const yoon = { キ: "ky", ギ: "gy", シ: "sh", ジ: "j", チ: "ch", ニ: "ny", ヒ: "hy", ビ: "by", ピ: "py", ミ: "my", リ: "ry" };
  Object.keys(yoon).forEach((k) => { out[k + "ャ"] = yoon[k] + "a"; out[k + "ュ"] = yoon[k] + "u"; out[k + "ョ"] = yoon[k] + "o"; });
  // 只用在外來語的音
  const small = { ァ: "a", ィ: "i", ゥ: "u", ェ: "e", ォ: "o" };
  const loan = { シ: ["sh", "ェ"], ジ: ["j", "ェ"], チ: ["ch", "ェ"], テ: ["t", "ィ"], デ: ["d", "ィ"], ト: ["t", "ゥ"], ド: ["d", "ゥ"],
    フ: ["f", "ァィェォ"], ツ: ["ts", "ァィェォ"], ウ: ["w", "ィェォ"], ヴ: ["v", "ァィェォ"], イ: ["y", "ェ"], ク: ["kw", "ァィェォ"], グ: ["gw", "ァ"] };
  Object.keys(loan).forEach((k) => Array.from(loan[k][1]).forEach((s) => { out[k + s] = loan[k][0] + small[s]; }));
  return out;
})();
const NT_MACRON = { a: "ā", i: "ī", u: "ū", e: "ē", o: "ō" };

// 一個字的讀音轉赫本式羅馬拼音。native（日文漢字音）時 おう、うう 是長音，寫成 ō、ū；えい、いい 照寫 ei、ii。
// 照中文發音的片假名只有「ー」是長音：オウ 是中文的 ou，不是長音，所以照寫。
function ntRomajiOne(kana, native) {
  const c = Array.from(ntToKata(kana));
  let out = "";
  let double = false;
  for (let i = 0; i < c.length; i++) {
    if (c[i] === "ッ") { double = true; continue; }
    const last = out.slice(-1);
    if (c[i] === "ー" || (native && c[i] === "ウ" && !/[ァィゥェォ]/.test(c[i + 1] || "") && (last === "o" || last === "u"))) {
      out = out.slice(0, -1) + (NT_MACRON[last] || last);
      continue;
    }
    let r = c[i + 1] ? NT_ROMAJI[c[i] + c[i + 1]] : "";
    if (r) i += 1; else r = NT_ROMAJI[c[i]] || "";
    if (double) { r = (r.indexOf("ch") === 0 ? "t" : r.charAt(0)) + r; double = false; }
    out += r;
  }
  return out;
}

function ntCapital(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ---------- 韓文 ----------

const NT_KR_LEAD = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
const NT_KR_LEAD_ROMAN = ["g", "kk", "n", "d", "tt", "r", "m", "b", "pp", "s", "ss", "", "j", "jj", "ch", "k", "t", "p", "h"];
const NT_KR_VOWEL = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ";
const NT_KR_VOWEL_ROMAN = ["a", "ae", "ya", "yae", "eo", "e", "yeo", "ye", "o", "wa", "wae", "oe", "yo", "u", "wo", "we", "wi", "yu", "eu", "ui", "i"];
const NT_KR_TAIL_ROMAN = ["", "k", "k", "k", "n", "n", "n", "t", "l", "k", "m", "l", "l", "l", "p", "l", "m", "p", "p", "t", "t", "ng", "t", "t", "k", "t", "p", "t"];
const NT_KR_TAIL_BEFORE_VOWEL = { 1: "g", 7: "d", 8: "r", 17: "b" }; // ㄱ、ㄷ、ㄹ、ㅂ 在母音前

function ntKrSplit(s) {
  const n = s.charCodeAt(0) - 0xac00;
  return { lead: Math.floor(n / 588), vowel: Math.floor((n % 588) / 28), tail: n % 28 };
}

function ntKrJoin(p) {
  return String.fromCharCode(0xac00 + p.lead * 588 + p.vowel * 28 + p.tail);
}

// 頭音法則（規格 6.1 規則 1 到 3）
function ntInitialLaw(s) {
  const p = ntKrSplit(s);
  const lead = NT_KR_LEAD[p.lead];
  const v = NT_KR_VOWEL[p.vowel];
  if (lead === "ㄹ") p.lead = NT_KR_LEAD.indexOf("ㅑㅕㅖㅛㅠㅣ".indexOf(v) >= 0 ? "ㅇ" : "ㄴ");
  else if (lead === "ㄴ" && "ㅕㅛㅠㅣ".indexOf(v) >= 0) p.lead = NT_KR_LEAD.indexOf("ㅇ");
  return ntKrJoin(p);
}

// 姓或名的本音寫成實際的字：第一字套頭音法則；後面的 렬、률 接在母音或 ㄴ 後面改 열、율（規則 5）。
// 查無讀音的字傳空字串，位置照算。
function ntKrWord(list) {
  const out = [];
  list.forEach((s, i) => {
    const tail = i > 0 && out[i - 1] ? ntKrSplit(out[i - 1]).tail : -1;
    if (!s) out.push("");
    else if (i === 0) out.push(ntInitialLaw(s));
    else if ((s === "렬" || s === "률") && (tail === 0 || tail === 4)) out.push(s === "렬" ? "열" : "율");
    else out.push(s);
  });
  return out;
}

// 韓文羅馬字標記法（規格 6.4）：只看拼字，不反映名字裡的音變。
function ntKrRoman(text) {
  const p = Array.from(text).map(ntKrSplit);
  let out = "";
  p.forEach((x, i) => {
    const prev = p[i - 1];
    const next = p[i + 1];
    out += prev && prev.tail === 8 && x.lead === 5 ? "l" : NT_KR_LEAD_ROMAN[x.lead]; // ㄹㄹ 寫 ll
    out += NT_KR_VOWEL_ROMAN[x.vowel];
    out += (next && next.lead === 11 && NT_KR_TAIL_BEFORE_VOWEL[x.tail]) || NT_KR_TAIL_ROMAN[x.tail];
  });
  return ntCapital(out);
}

// ---------- 查表與翻譯 ----------

// data：data/name-translate.json；soundData：data/char-sounds.json
function createNtCore(data, soundData) {
  const sounds = new Map();
  Object.keys(soundData.sounds).forEach((z) => Array.from(soundData.sounds[z]).forEach((c) => {
    if (!sounds.has(c)) sounds.set(c, z);
  }));
  const ungroup = (table) => {
    const m = new Map();
    Object.keys(table).forEach((k) => {
      const list = k.split(" ");
      Array.from(table[k]).forEach((c) => m.set(c, list));
    });
    return m;
  };
  const map = (o) => new Map(Object.keys(o).map((k) => [k, o[k]]));
  const jpOn = ungroup(data.jpOn);
  const krHanja = ungroup(data.krHanja);
  const syllables = map(data.syllables);
  const zhAlt = map(data.zhAlt);
  const surnames = map(data.surnames);
  const jpSurname = map(data.jpOnSurname);
  const krSurname = map(data.krSurname);
  const krSurnameRoman = map(data.krSurnameRoman);
  const jpShape = map(data.jpShape);
  const jpShapeSame = new Set(Array.from(data.jpShapeSame));
  const jpChecked = new Set(Array.from(data.jpChecked));
  const krChecked = new Set(Array.from(data.krChecked));

  // 把預設音排到第一個
  const front = (list, first) => (first ? [first].concat(list.filter((x) => x !== first)) : list);

  // 中文讀音清單，第一個是預設。whole：整個複姓查到的這個字的注音。
  function zhList(c, isSurname, whole) {
    const list = zhAlt.get(c) || (sounds.has(c) ? [sounds.get(c)] : []);
    const first = whole || (isSurname ? surnames.get(c) : "");
    if (!first) return list;
    // 有姓氏讀音時，一般讀音只有在多音字清單裡才列為可切換；只差聲調的不重複列
    return [first].concat(zhAlt.has(c) ? list.filter((z) => ntToneless(z) !== ntToneless(first)) : []);
  }

  function pickOf(list, i) {
    const n = Number.isInteger(i) && i >= 0 && i < list.length ? i : 0;
    return { list, i: n, value: list.length ? list[n] : "" };
  }

  // 第 at 個字的每個讀音，在目前位置真正會寫成的字；其他字維持目前選的讀音。寫成同一個字的讀音併成一項。
  // forms：[{ text 實際的字, picks 來源讀音是清單的第幾個, on 目前選的是不是這一項 }]
  // rewrite：選到的字和本音不同時是 { from 本音, when 在什麼位置改寫, to 實際的字 }，沒有改寫就是 null
  function krForms(chars, at, surnameLength) {
    const kr = chars[at].kr;
    const start = at < surnameLength ? 0 : surnameLength;
    const part = chars.slice(start, at < surnameLength ? surnameLength : chars.length);
    const forms = [];
    kr.list.forEach((s, n) => {
      const text = ntKrWord(part.map((x, i) => (start + i === at ? s : x.kr.value)))[at - start];
      const same = forms.find((y) => y.text === text);
      if (same) same.picks.push(n); else forms.push({ text, picks: [n], on: false });
    });
    const now = forms.find((y) => y.picks.indexOf(kr.i) >= 0);
    if (!now) return { forms, rewrite: null };
    now.on = true;
    const from = now.picks.map((n) => kr.list[n]);
    const when = at > start ? "接在前一個字後面時" : at < surnameLength ? "放在姓的開頭時" : "放在名字開頭時";
    return { forms, rewrite: from.indexOf(now.text) >= 0 ? null : { from, when, to: now.text } };
  }

  // picks：{ zh, jp, kr }，各是「第幾個字 -> 選了第幾個讀音」，沒有就用預設。
  function translate(surname, given, picks) {
    const p = Object.assign({ zh: {}, jp: {}, kr: {} }, picks);
    const f = Array.from(surname);
    const all = f.concat(Array.from(given));
    const whole = f.length > 1 && surnames.has(surname) ? surnames.get(surname).split(" ") : [];
    const chars = all.map((c, i) => {
      const isSurname = i < f.length;
      const jp = front(jpOn.get(c) || [], isSurname ? jpSurname.get(c) : "");
      const kr = front(krHanja.get(c) || [], isSurname ? krSurname.get(c) : "");
      return {
        c, isSurname,
        zh: pickOf(zhList(c, isSurname, isSurname ? whole[i] : ""), p.zh[i]),
        jp: Object.assign(pickOf(jp, p.jp[i]), { unsure: jp.length > 1 && !jpChecked.has(c) }),
        kr: Object.assign(pickOf(kr, p.kr[i]), { unsure: kr.length > 1 && !krChecked.has(c) }),
      };
    });

    // 把每個字的寫法組成姓、名兩段；有任何一個字沒有寫法就不組，改列 missing 與 found。
    const compose = (partOf, missText, build, romanOf) => {
      const parts = chars.map(partOf);
      const missing = [];
      const found = [];
      chars.forEach((x, i) => {
        if (parts[i]) found.push(romanOf ? { c: x.c, text: parts[i], roman: romanOf(parts[i]) } : { c: x.c, text: parts[i] });
        else {
          const text = x.c + "：" + missText(x);
          if (missing.indexOf(text) < 0) missing.push(text);
        }
      });
      const r = { complete: missing.length === 0, missing, found };
      return r.complete ? Object.assign(r, build(parts.slice(0, f.length), parts.slice(f.length))) : r;
    };
    const join = (a, sep, b) => (a ? a + sep + b : b);
    const spell = (k) => (x) => (x.zh.value && (syllables.get(ntToneless(x.zh.value)) || [])[k]) || "";
    const noZh = (what) => (x) => (x.zh.value ? "查無這個讀音的" + what + "寫法" : "查無中文讀音");
    // 片假名複製時用全形空格（form），日本的銀行表單多半不收「・」
    const names = (a, b) => {
      const kata = [a, b].map((x) => ntToKata(x.join("")));
      const hira = kata.map(ntToHira);
      return {
        kata: join(kata[0], " ", kata[1]), hira: join(hira[0], " ", hira[1]), form: join(kata[0], "\u3000", kata[1]),
      };
    };
    // 名字的三種寫法：text 加短橫、space 分開、solid 相連，外交部都接受
    const latin = (a, b) => {
      const s = ntCapital(a.join(""));
      return { text: join(s, " ", b.map(ntCapital).join("-")), space: join(s, " ", b.map(ntCapital).join(" ")), solid: join(s, " ", ntCapital(b.join(""))) };
    };

    const jpSound = compose(spell(0), noZh("片假名"), names, (t) => ntRomajiOne(t, false));
    const jpHanja = compose((x) => x.jp.value, () => "查無日文漢字讀音", names, (t) => ntRomajiOne(t, true));
    const krRoman = (t) => ntKrRoman(t).toLowerCase();
    const krSound = compose(spell(1), noZh("韓文"), (a, b) => ({ text: a.concat(b).join("") }), krRoman);

    const krUsed = [chars.slice(0, f.length), chars.slice(f.length)].map((part) => ntKrWord(part.map((x) => x.kr.value)));
    krUsed[0].concat(krUsed[1]).forEach((s, i) => { chars[i].kr.used = s; });
    chars.forEach((x, i) => Object.assign(x.kr, krForms(chars, i, f.length)));
    const krHanjaOut = compose((x) => x.kr.used, () => "查無韓國漢字讀音", (a, b) => {
      const s = a.join("");
      const std = s ? ntKrRoman(s) : "";
      const common = krSurnameRoman.get(s) || "";
      return {
        text: s + b.join(""), spaced: f.length > 1 ? s + " " + b.join("") : "",
        surnameRoman: common && common !== std ? { hangul: s, std, common } : null,
      };
    }, krRoman);

    const noLatin = noZh("拼音");
    const pinyin = compose(spell(2), noLatin, latin);
    const wade = compose(spell(3), noLatin, latin);

    const uniq = (list) => list.filter((c, i) => list.indexOf(c) === i);
    const unknown = uniq(all.filter((c) => !jpShape.has(c) && !jpShapeSame.has(c)));
    const changed = uniq(all.filter((c) => jpShape.has(c)));
    const shape = {
      text: all.map((c) => jpShape.get(c) || c).join(""),
      same: unknown.length === 0 && changed.length === 0,
      changed: changed.map((c) => ({ from: c, to: jpShape.get(c) })),
      missing: unknown.map((c) => c + "：沒有查到日本的對應字形"),
    };
    return { surname, given, chars, jpSound, jpHanja, shape, krSound, krHanja: krHanjaOut, pinyin, wade };
  }

  return { translate };
}

// ===== NT-CORE:END =====

(function () {
  if (typeof document === "undefined") return;

  const VIEW_ORDER = ["shared", "step1", "result"]; // 單頁表單，沒有分享視圖
  const TOOL_URL = "https://getnamechop.com/name-translate/"; // 分享固定用這個網址，不讀目前網址
  const NOTE_BAD = "只能填中文字，不能有英文、數字、注音或符號。";
  const NOTE_EMPTY = "請先填名字（不含姓）。";
  const LOAD_TIMEOUT = 15000; // 資料檔 15 秒還沒收完就當成載入失敗，讓「重新載入」出現
  // 各語言標題下的提示
  const HINT = {
    jp: "想讓人叫出接近中文的名字，或表單要填念法，用「照中文發音」；想讓日本人照漢字念，用「照日文漢字音」；想用漢字寫名字，用「日本漢字」。",
    kr: "想保留中文念法，用「音譯」；想要看起來比較像韓國人的名字，用「漢字音」。",
    en: "拼法照外交部的護照拼音對照表。名字可以加短橫、分開或相連；已有護照的話，請照護照上的寫法填。",
  };
  const KINDS = [
    { key: "zh", label: "中文注音", miss: "查無中文讀音", lang: "" },
    { key: "jp", label: "日文音讀", miss: "查無日文漢字讀音", lang: "ja" },
    { key: "kr", label: "韓文漢字音", miss: "查無韓國漢字讀音", lang: "ko" },
  ];

  let core = null;
  let viewHistory = null;
  let currentView = "step1";
  // 以下只存在記憶體
  let current = null; // { surname, given, picks, kana, spelling, result }

  function $(sel) { return document.querySelector(sel); }

  // ---------- 資料 ----------

  function fetchJson(file) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), LOAD_TIMEOUT);
    return fetch("../data/" + file, { signal: stop.signal }).then((r) => {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).finally(() => clearTimeout(timer));
  }

  // 失敗時回傳 false，不丟例外
  function loadData() {
    return Promise.all([fetchJson("name-translate.json"), fetchJson("char-sounds.json")]).then(([data, sounds]) => {
      core = createNtCore(data, sounds);
      return true;
    }).catch(() => false);
  }

  function showDataError(on) {
    const btn = $("#btn-translate");
    $("#data-error").hidden = !on;
    btn.disabled = on;
    btn.textContent = "翻譯名字";
  }

  async function retryData() {
    const retry = $("#btn-retry-data");
    retry.disabled = true;
    retry.textContent = "重新載入中…";
    const ok = await loadData();
    retry.disabled = false;
    retry.textContent = "重新載入";
    showDataError(!ok);
    NG.toast(ok ? "名字資料載入好了，可以翻譯名字" : "還是載入失敗，請檢查網路後再試一次");
  }

  // ---------- 初始化 ----------

  async function init() {
    const btn = $("#btn-translate");
    btn.disabled = true;
    btn.textContent = "名字資料載入中…";
    clearAll();
    bindInput("#nt-surname", NT_MAX_SURNAME, "姓");
    bindInput("#nt-given", NT_MAX_GIVEN, "名");
    $("#nt-form").addEventListener("submit", (e) => {
      e.preventDefault();
      runTranslate();
    });
    $("#btn-edit-form").addEventListener("click", () => viewHistory.backTo("step1"));
    $("#btn-share-tool").addEventListener("click", () => NG.copyText(TOOL_URL, "工具連結已複製，裡面沒有姓名"));
    $("#btn-retry-data").addEventListener("click", retryData);

    // 重新整理後沒有名字，一律回到表單
    viewHistory = NG.createViewHistory({ hasShared: false, render: showView, viewOrder: VIEW_ORDER });
    viewHistory.replace("step1", 0);
    // 從瀏覽器快取返回時頁面會原樣還原，要自己清空
    window.addEventListener("pageshow", (e) => {
      if (!e.persisted) return;
      clearAll();
      showView("step1");
    });

    showDataError(!(await loadData()));
  }

  function clearAll() {
    current = null;
    ["#nt-surname", "#nt-given"].forEach((s) => {
      $(s).value = "";
      markInvalid($(s), false);
    });
    setNote("");
    ["#nt-results", "#nt-chars", "#nt-switch-note"].forEach((s) => { $(s).textContent = ""; });
    $("#result-title").textContent = "翻譯結果";
    // 複製成功的提示會寫出結果，一起清掉
    const toast = document.getElementById("ng-toast");
    if (toast) { toast.textContent = ""; toast.classList.remove("show"); }
  }

  // 只切換畫面。沒有結果卻走到結果那筆瀏覽紀錄時（清空後按下一頁），把那筆改寫成表單。
  function showView(view) {
    if (view !== "result" || !current) {
      const cur = viewHistory.current();
      if (cur && cur.ngView === "result") viewHistory.replace("step1", cur.ngDepth);
      view = "step1";
    }
    currentView = view;
    $("#result-section").hidden = view !== "result";
    $(".form-card").hidden = view === "result";
    NG.scrollToWorkArea($(view === "result" ? "#result-section" : ".form-card"));
  }

  // ---------- 表單 ----------

  function setNote(text) {
    const note = $("#form-note");
    note.textContent = text;
    note.hidden = !text;
  }

  function markInvalid(input, on) {
    input.classList.toggle("field-invalid", on);
    if (on) input.setAttribute("aria-invalid", "true"); else input.removeAttribute("aria-invalid");
  }

  function cleanInput(input, max, what) {
    const r = ntCheckInput(input.value, max);
    if (input.value !== r.text) input.value = r.text;
    const note = r.bad ? NOTE_BAD : r.long ? what + "最多 " + max + " 個字。" : "";
    setNote(note);
    markInvalid(input, !!note);
    return !note;
  }

  // 注音輸入法組字中不檢查，選定字後再檢查與截斷（做法同 js/pen-name.js）。
  function bindInput(sel, max, what) {
    const input = $(sel);
    let composing = false;
    input.addEventListener("compositionstart", () => { composing = true; });
    input.addEventListener("compositionend", () => { composing = false; cleanInput(input, max, what); });
    input.addEventListener("input", () => { if (!composing) cleanInput(input, max, what); });
  }

  function runTranslate() {
    if (!core || !viewHistory) return;
    const surname = $("#nt-surname");
    const given = $("#nt-given");
    if (!cleanInput(surname, NT_MAX_SURNAME, "姓")) { surname.focus(); return; }
    if (!cleanInput(given, NT_MAX_GIVEN, "名")) { given.focus(); return; }
    if (!given.value) {
      setNote(NOTE_EMPTY);
      markInvalid(given, true);
      given.focus();
      return;
    }
    current = { surname: surname.value, given: given.value, picks: { zh: {}, jp: {}, kr: {} }, kana: { jpSound: "kata", jpHanja: "hira" }, spelling: "text", result: null };
    current.result = core.translate(current.surname, current.given, current.picks);
    $("#result-title").textContent = "「" + current.surname + current.given + "」的翻譯結果";
    $("#nt-switch-note").textContent = "";
    render();
    if (currentView !== "result") viewHistory.forward("result");
    showView("result");
    $("#result-title").focus({ preventScroll: true });
  }

  // ---------- 結果 ----------

  // 名字、讀音專用：瀏覽器翻譯頁面時維持原樣（translate="no"）
  function keep(x) {
    x.translate = false;
    return x;
  }
  // 有 lang 的是日文或韓文結果，一律不翻譯
  function el(tag, cls, text, lang) {
    const x = document.createElement(tag);
    if (cls) x.className = cls;
    if (text !== undefined) x.textContent = text;
    if (lang) keep(x).lang = lang;
    return x;
  }

  function button(cls, text, label, onClick) {
    const b = el("button", cls, text);
    b.type = "button";
    if (label) b.setAttribute("aria-label", label);
    b.addEventListener("click", onClick);
    return b;
  }

  function choice(text, on, label, focusKey, onClick, lang) {
    const b = button("option-btn" + (on ? " active" : ""), text, label, onClick);
    b.setAttribute("aria-pressed", String(on));
    b.dataset.focusKey = focusKey;
    if (lang) b.lang = lang;
    return b;
  }

  // 重畫後把焦點放回同一顆按鈕，鍵盤操作才不會跳回頁首
  function render() {
    const active = document.activeElement;
    const key = active && active.dataset ? active.dataset.focusKey : "";
    renderResults();
    renderChars();
    if (key) {
      const again = document.querySelector('[data-focus-key="' + key + '"]');
      if (again) again.focus({ preventScroll: true });
    }
  }

  function card(title) {
    const x = el("div", "candidate-card");
    x.appendChild(el("h4", "nt-card-title", title));
    return x;
  }

  function group(box, title, hint, cards) {
    box.appendChild(el("h3", "nt-group-title", title));
    box.appendChild(el("p", "field-hint", hint));
    const grid = el("div", "candidate-grid");
    cards.forEach((c) => grid.appendChild(c));
    box.appendChild(grid);
  }

  // 大字和它的複製鈕：按鈕左邊是什麼就複製什麼。太長時只在姓和名之間換行。
  // o：{ text, lang, label 按鈕的可讀名稱, copy 複製內容（沒給就是 text）, title 大字上方的小標 }
  function resultLine(x, o) {
    const row = el("div", "nt-line");
    const body = el("div", "nt-line-text");
    if (o.title) body.appendChild(el("div", "nt-reading-label", o.title));
    const name = keep(el("div", "candidate-name nt-name", "", o.lang));
    const cut = o.text.indexOf(" ");
    (cut < 0 ? [o.text] : [o.text.slice(0, cut), o.text.slice(cut + 1)]).forEach((t, i) => {
      if (i > 0) name.appendChild(document.createTextNode(" "));
      name.appendChild(el("span", "nt-name-part", t));
    });
    body.appendChild(name);
    row.appendChild(body);
    row.appendChild(button("icon-btn", "複製", o.label, () => NG.copyText(o.copy || o.text)));
    x.appendChild(row);
  }

  // 有字查無讀音：不組成完整名字，列出查得到的字、缺的字與可以改用的寫法，沒有複製鈕
  function incomplete(x, part, lang, advice) {
    if (part.found.length > 0) {
      const p = el("p", "nt-found", "查得到的字：");
      part.found.forEach((f, i) => {
        p.appendChild(document.createTextNode((i > 0 ? "、" : "") + f.c + " "));
        p.appendChild(keep(el("span", "", f.text, lang)));
      });
      x.appendChild(p);
    }
    part.missing.forEach((t) => x.appendChild(el("p", "nt-missing", t)));
    x.appendChild(el("p", "nt-advice", advice));
  }

  // 每個字一格：漢字、寫法、羅馬拼音。大字連著寫，靠這裡分辨哪個音是哪個字
  function charCells(x, part, lang, convert) {
    const box = el("div", "nt-cells");
    part.found.forEach((f) => {
      const one = el("div", "nt-cell");
      one.appendChild(keep(el("div", "nt-cell-char", f.c)));
      one.appendChild(el("div", "nt-cell-text", convert ? convert(f.text) : f.text, lang));
      one.appendChild(keep(el("div", "nt-cell-roman", f.roman)));
      box.appendChild(one);
    });
    x.appendChild(box);
  }

  function kanaCard(key, title, copyName, advice) {
    const part = current.result[key];
    const x = card(title);
    if (part.complete) {
      const mode = current.kana[key];
      const row = el("div", "option-row nt-switch");
      row.setAttribute("role", "group");
      row.setAttribute("aria-label", title + "，假名");
      [["kata", "片假名"], ["hira", "平假名"]].forEach(([k, name]) => {
        row.appendChild(choice(name, mode === k, "", "kana-" + key + "-" + k, () => { current.kana[key] = k; render(); }));
      });
      x.appendChild(row);
      resultLine(x, { text: part[mode], lang: "ja", label: "複製" + copyName, copy: mode === "kata" ? part.form : part.hira });
      charCells(x, part, "ja", mode === "kata" ? ntToKata : ntToHira);
    } else {
      incomplete(x, part, "ja", advice);
    }
    return x;
  }

  function shapeCard() {
    const s = current.result.shape;
    const x = card("日本漢字");
    resultLine(x, { text: s.text, lang: "ja", label: "複製日本漢字" });
    if (s.same) x.appendChild(el("p", "nt-shape-note", "和台灣字形相同"));
    if (s.changed.length > 0) {
      const p = el("p", "nt-shape-note", "字形不同的字：");
      s.changed.forEach((c, i) => {
        p.appendChild(document.createTextNode((i > 0 ? "、" : "") + c.from + "→"));
        p.appendChild(el("span", "", c.to, "ja"));
      });
      x.appendChild(p);
    }
    s.missing.forEach((t) => x.appendChild(el("p", "nt-missing", t)));
    return x;
  }

  function koreanCard(key, title, copyName, advice) {
    const part = current.result[key];
    const x = card(title);
    if (part.complete) {
      resultLine(x, { text: part.text, lang: "ko", label: "複製" + copyName });
      charCells(x, part, "ko");
      if (part.spaced) {
        const row = el("div", "nt-line");
        const p = el("p", "nt-shape-note nt-line-text", "姓名分開寫：");
        p.appendChild(el("span", "", part.spaced, "ko"));
        row.appendChild(p);
        row.appendChild(button("icon-btn", "複製", "複製分開的寫法，韓文漢字音的姓和名之間有空格", () => NG.copyText(part.spaced)));
        x.appendChild(row);
      }
      if (part.surnameRoman) {
        const p = el("p", "nt-shape-note", "姓氏 ");
        p.appendChild(el("span", "", part.surnameRoman.hangul, "ko"));
        p.appendChild(document.createTextNode("：標準拼音 " + part.surnameRoman.std + "，常見拼法 " + part.surnameRoman.common));
        x.appendChild(p);
      }
    } else {
      incomplete(x, part, "ko", advice);
    }
    return x;
  }

  // 兩種拼音放在同一張卡
  function englishCard() {
    const list = [["pinyin", "漢語拼音"], ["wade", "威妥瑪拼音"]].map(([key, title]) => ({ title, part: current.result[key] }));
    const x = card("英文拼音");
    x.classList.add("nt-card-wide");
    const bad = list.find((y) => !y.part.complete);
    if (bad) {
      incomplete(x, bad.part, "", "可以換成讀音相同的字再查一次。");
    } else {
      if (Array.from(current.given).length > 1) {
        const row = el("div", "option-row nt-switch");
        row.setAttribute("role", "group");
        row.setAttribute("aria-label", "英文拼音，名字的寫法");
        [["text", "短橫"], ["space", "分開"], ["solid", "相連"]].forEach(([k, name]) => {
          row.appendChild(choice(name, current.spelling === k, "", "spelling-" + k, () => { current.spelling = k; render(); }));
        });
        x.appendChild(row);
      }
      list.forEach(({ title, part }) => {
        resultLine(x, { text: part[current.spelling], label: "複製" + title, title });
      });
    }
    return x;
  }

  function renderResults() {
    const r = current.result;
    const box = $("#nt-results");
    box.textContent = "";
    // 建議只推薦這個名字真的組得出來的寫法
    const same = "可以換成讀音相同的字再查一次。";
    const toSound = (ok) => (ok ? "可以改用照中文發音的寫法。" : "可以換成讀音相同的字，改看照中文發音的寫法。");
    group(box, "日文", HINT.jp, [
      kanaCard("jpSound", "照中文發音", "照中文發音的日文", r.jpHanja.complete ? "可以改用照日文漢字音的寫法。" : same),
      kanaCard("jpHanja", "照日文漢字音", "照日文漢字音的日文", toSound(r.jpSound.complete)),
      shapeCard(),
    ]);
    group(box, "韓文", HINT.kr, [
      koreanCard("krSound", "音譯，照中文發音", "韓文音譯", r.krHanja.complete ? "可以改用韓文漢字音的寫法。" : same),
      koreanCard("krHanja", "漢字音，照韓國漢字讀音", "韓文漢字音", r.krSound.complete ? "可以改用韓文音譯。" : "可以換成讀音相同的字，改看韓文音譯。"),
    ]);
    group(box, "英文", HINT.en, [englishCard()]);
  }

  // ---------- 逐字讀音 ----------

  function pickReading(kind, i, n) {
    current.picks[kind][i] = n;
    current.result = core.translate(current.surname, current.given, current.picks);
    render();
    renderSwitchNote(kind);
  }

  // 結果卡片在上方，切換後在旁邊寫出變成什麼，不用捲回去看
  function renderSwitchNote(kind) {
    const r = current.result;
    const p = $("#nt-switch-note");
    p.textContent = "";
    const list = {
      zh: [["照中文發音", r.jpSound, r.jpSound[current.kana.jpSound], "ja"], ["韓文音譯", r.krSound, r.krSound.text, "ko"],
        ["漢語拼音", r.pinyin, r.pinyin[current.spelling], ""], ["威妥瑪拼音", r.wade, r.wade[current.spelling], ""]],
      jp: [["照日文漢字音", r.jpHanja, r.jpHanja[current.kana.jpHanja], "ja"]],
      kr: [["韓文漢字音", r.krHanja, r.krHanja.text, "ko"]],
    }[kind].filter((x) => x[1].complete);
    list.forEach((x, i) => {
      p.appendChild(document.createTextNode((i > 0 ? "；" : "切換後，") + x[0] + "是 "));
      p.appendChild(keep(el("span", "", x[2], x[3])));
    });
  }

  // 例：「樂」原本寫成 락，放在名字開頭時，韓文習慣改寫成 낙。
  function rewriteNote(c, w) {
    const p = el("span", "nt-reading-note", "「" + c + "」原本寫成 ");
    w.from.forEach((s, i) => {
      if (i > 0) p.appendChild(document.createTextNode(" 或 "));
      p.appendChild(el("span", "", s, "ko"));
    });
    p.appendChild(document.createTextNode("，" + w.when + "，韓文習慣改寫成 "));
    p.appendChild(el("span", "", w.to, "ko"));
    p.appendChild(document.createTextNode("。"));
    return p;
  }

  function renderChars() {
    const box = $("#nt-chars");
    box.textContent = "";
    current.result.chars.forEach((x, i) => {
      const c = el("div", "candidate-card nt-char");
      c.appendChild(keep(el("h4", "nt-char-glyph", x.c)));
      KINDS.forEach((k) => {
        const r = x[k.key];
        const row = el("div", "nt-reading");
        row.appendChild(el("span", "nt-reading-label", k.label));
        const body = el("div", "nt-reading-body");
        // 韓文顯示這個位置真正會寫成的字，寫成同一個字的讀音只列一顆
        const items = k.key === "kr" ? r.forms.map((y) => ({ text: y.text, n: y.picks[0], on: y.on })) : r.list.map((text, n) => ({ text, n, on: n === r.i }));
        if (items.length === 0) {
          body.appendChild(el("span", "nt-missing", k.miss));
        } else if (items.length === 1) {
          body.appendChild(keep(el("span", "nt-reading-one", items[0].text, k.lang)));
        } else {
          const opts = el("div", "option-row nt-switch");
          opts.setAttribute("role", "group");
          opts.setAttribute("aria-label", x.c + "的" + k.label);
          items.forEach((y) => opts.appendChild(keep(choice(y.text, y.on, "", "read-" + k.key + "-" + i + "-" + y.n, () => pickReading(k.key, i, y.n), k.lang))));
          body.appendChild(opts);
        }
        if (k.key === "kr" && r.rewrite) body.appendChild(rewriteNote(x.c, r.rewrite));
        if (r.unsure) body.appendChild(el("span", "nt-reading-note", "可能有其他讀法"));
        row.appendChild(body);
        c.appendChild(row);
      });
      box.appendChild(c);
    });
  }

  init();
})();
