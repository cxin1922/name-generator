/*
  筆名產生器工具邏輯（/pen-name/）。
  規格：docs/specs/pen-name-design.md（取名邏輯在第四之一節，使用細節在第五節，隱私在第七節）。
  資料：data/pen-names.json、pen-exclude.json 一開始就載入；poem-names.json 選了詩詞出處才載入；
  name-chars.json、char-synonyms.json、char-sounds.json 選「從本名變化」才載入（指定的字查不到讀音時也會載入前後兩份）。
  都由 scripts/build_pen_names.py 產生（char-sounds.json 是菜市場名查詢既有的檔案）。
  PEN-CORE 區塊不碰網頁，scripts/test_pen_name.js 會抽出來測試。

  本名隱私（改這支檔案前先看）：姓、名、「像人名」指定的姓只放在輸入框與記憶體，不進 sessionStorage、localStorage、
  網址與主控台。從本名變化的結果不存 sessionStorage；候選物件（收藏、分享會序列化的那個）不能有由來、本名、變化方式，
  由來另外放在 originByName，只存在記憶體。
*/

// ===== PEN-CORE:START（不碰 DOM，scripts/test_pen_name.js 會抽出這段在 Node 執行） =====

const PEN_STYLES = ["文青", "古風", "可愛", "搞笑", "霸氣", "中二"];
const PEN_GAG = 3; // 搞笑：只用做好的詞，不現場組字
const PEN_FORMS = ["any", "person", "word", "double"];
const PEN_POEM_KINDS = ["詩經", "楚辭", "唐詩", "宋詞"];
const PEN_WAYS = ["any", "keep", "sound", "mean"];
const PEN_WAY_LABELS = { keep: "保留部分字", sound: "換同音字", mean: "換成意思相近的字" };
const PEN_SIZE = 5;
const PEN_LIVE = 3;
const PEN_TYPE_WORD = 0;
const PEN_TYPE_GIVEN = 1;
const PEN_TYPE_FIXED = 2;
const PEN_TYPE_DOUBLE = 3;
const PEN_POS_FRONT = 0;
const PEN_POS_BACK = 1;
// 「小阿老」加在字前面時的說明；「小」在單字表裡已經有。
const PEN_PREFIX_MEANING = { 阿: "親近的稱呼", 老: "熟人之間親近的稱呼" };
const PEN_PREFIXES = [["小", "ㄒㄧㄠˇ"], ["阿", "ㄚ"], ["老", "ㄌㄠˇ"]];

function penToneless(z) {
  return String(z || "").replace(/[ˊˇˋ˙]/g, "");
}

function penIsCjk(s) {
  return /^[一-鿿]+$/.test(s);
}

function penHasDouble(name) {
  const c = Array.from(name);
  return c.some((x, i) => i > 0 && x === c[i - 1]);
}

function penShuffle(arr, rnd) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  return arr;
}

// 資料整理與檢查。names：data/pen-names.json；exclude：data/pen-exclude.json。
function createPenCore(names, exclude) {
  const words = names.words.map((w) => ({
    name: w[0], z: w[1].split(" "), type: w[2], styles: w[3], m: w[4], surLen: w[5] || 0, double: penHasDouble(w[0]),
  }));
  const wordByName = new Map(words.map((w) => [w.name, w]));
  const chars = names.chars.map((c) => ({ c: c[0], z: c[1], styles: c[2], pos: c[3], m: c[4] }));
  // 同一個字可能屬於兩種風格（例如「川」），合併成一筆查讀音與位置；字義取第一筆。
  const charInfo = new Map();
  chars.forEach((c) => {
    const old = charInfo.get(c.c);
    if (!old) { charInfo.set(c.c, Object.assign({}, c)); return; }
    old.styles |= c.styles;
    if (old.pos !== c.pos) old.pos = 2;
  });
  const surnames = new Map(Object.keys(names.surnames).map((s) => [s, names.surnames[s].split(" ")]));

  const nameChars = new Map(); // 適合當名字的字：字 -> { z, m }
  const synonyms = new Map();  // 字 -> [{ c, m }]
  const sounds = new Map();    // 字音表：字 -> [主要讀音, 其他讀音…]
  const poems = [];
  const poemByName = new Map();

  const exNames = new Set(exclude.names);
  const exCommon = new Set(exclude.common);
  const exExact = new Set(exclude.exact);
  const exSound = new Set(exclude.sound);
  const exAllow = new Set(exclude.allow);
  const surRules = new Map();
  exclude.surname.forEach(([s, rule]) => {
    const star = rule.slice(-1) === "＊";
    const key = star ? rule.slice(0, -1) : rule;
    if (!surRules.has(s)) surRules.set(s, []);
    surRules.get(s).push({ key, star, sound: /^[ㄅ-ㄩ]/.test(key) });
  });

  function addNameChars(data) {
    data.chars.forEach((c) => nameChars.set(c[0], { z: c[1], m: c[2] }));
  }
  function addSynonyms(data) {
    data.chars.forEach((c) => synonyms.set(c[0], Array.from(c[1]).map((x, i) => ({ c: x, m: c[2][i] }))));
  }
  function addSounds(data) {
    Object.keys(data.sounds).forEach((z) => Array.from(data.sounds[z]).forEach((c) => {
      if (!sounds.has(c)) sounds.set(c, [z]);
    }));
    Object.keys(data.alt || {}).forEach((c) => {
      if (sounds.has(c)) sounds.get(c).push(...data.alt[c]);
    });
  }
  function addPoems(data) {
    if (poems.length > 0) return;
    data.poems.forEach((p) => {
      const e = { name: p[0], z: p[1].split(" "), kind: p[2], title: p[3], author: p[4], quote: p[5], m: p[6], styles: p[7], double: penHasDouble(p[0]) };
      poems.push(e);
      if (!poemByName.has(e.name)) poemByName.set(e.name, e);
    });
  }

  function reading(ch) {
    const a = charInfo.get(ch) || nameChars.get(ch);
    if (a) return a.z;
    const s = sounds.get(ch);
    return s ? s[0] : "";
  }
  function charMeaning(ch) {
    const a = charInfo.get(ch) || nameChars.get(ch);
    return a ? a.m : PEN_PREFIX_MEANING[ch] || "";
  }
  function surnameReading(s) {
    if (surnames.has(s)) return surnames.get(s);
    return Array.from(s).map((c) => (surnames.has(c) ? surnames.get(c)[0] : reading(c)));
  }

  // 剛好等於禁用的詞，或念起來剛好是禁用的音
  function partBanned(part, z) {
    return exExact.has(part) || exSound.has(z.map(penToneless).join(" "));
  }

  // 規格第四之一節「檢查」與 6.3、6.4：知名創作者、菜市場名、不雅、別的東西、姓名連起來不好聽。
  // 只看字串與讀音，不管名字怎麼來的，所以分享連結讀進來的名字用同一套規則。
  // 三個字以上時，去掉第一個字（四個字以上另外去掉前兩個字）的部分也比對一次，等於檢查姓後面的名。
  function check(name, z) {
    if (exAllow.has(name)) return true;
    if (exNames.has(name)) return false;
    if (exclude.contains.some((w) => name.indexOf(w) >= 0)) return false;
    const c = Array.from(name);
    const t = z.map(penToneless);
    for (let i = 0; i < 3; i++) {
      if (i > 0 && c.length - i < 2) break;
      const part = c.slice(i).join("");
      // 前兩個字要真的是複姓，後面才算「去掉姓之後的名」；「微涼家豪」這種名字不是
      const isGiven = i < 2 || surnames.has(c[0] + c[1]);
      if ((isGiven && exCommon.has(part)) || partBanned(part, z.slice(i))) return false;
    }
    for (let n = 1; n <= 2 && n < c.length; n++) {
      const rules = surRules.get(c.slice(0, n).join(""));
      if (!rules) continue;
      const rest = c.slice(n).join("");
      const hit = rules.some((r) => (r.sound ? t[n] === r.key : (r.star ? rest.indexOf(r.key) === 0 : rest === r.key)));
      if (hit) return false;
    }
    return true;
  }

  function charBanned(ch) {
    return exclude.chars.indexOf(ch) >= 0;
  }

  return {
    words, wordByName, chars, charInfo, surnames, single: names.single, compound: names.compound,
    nameChars, synonyms, sounds, poems, poemByName,
    addNameChars, addSynonyms, addSounds, addPoems,
    reading, charMeaning, surnameReading, check, partBanned, charBanned,
  };
}

// 名字（entry）：{ name, z 注音陣列, src: live 現場組 | word 做好的詞 | poem 詩詞 | change 本名變化, styles 風格位元,
//   person 有沒有姓, given 去掉姓的部分, lines 意思（每行一句）, kind 詩詞類別, miss 沒符合的條件 }
function createPenGen(core) {
  const rotation = new Map(); // 風格輪替：選了哪些風格 -> { order, i }

  // ---------- 意思 ----------

  function charLines(chars, meaningOf) {
    const used = new Set();
    const out = [];
    chars.forEach((ch) => {
      if (used.has(ch)) return;
      used.add(ch);
      const m = (meaningOf && meaningOf(ch)) || core.charMeaning(ch);
      if (m) out.push(ch + "：" + m);
    });
    return out;
  }

  function poemLines(p) {
    const source = p.author === "佚名" ? "《" + PEN_POEM_KINDS[p.kind] + "》〈" + p.title + "〉" : p.author + "〈" + p.title + "〉";
    return [p.m, source + "：「" + p.quote + "」"];
  }

  // ---------- 材料 ----------
  // base：{ g 名字本體（不含隨機配的姓）, z, styles, lines, src, sur 要配幾個字的姓（0 不用配）, fixed 固定姓名自己的姓 }

  function styleBit(i) { return 1 << i; }

  // 名（1 或 2 個字）要湊成 len 個字，需要幾個字的姓；湊不出來回傳 0。
  function surLenFor(givenLen, len, userSur) {
    const n = len - givenLen;
    if (userSur) return n === userSur.length ? n : 0;
    if (n === 1) return 1;
    return n === 2 && givenLen === 2 ? 2 : 0;
  }

  function liveBases(style, len, shape, cond, frontWant, anyStyle) {
    const out = [];
    const want = cond.want;
    const bit = styleBit(style);
    const canFront = (c) => c.pos !== PEN_POS_BACK;
    const canBack = (c) => c.pos !== PEN_POS_FRONT;
    const wantInfo = want ? core.charInfo.get(want) || { c: want, z: core.reading(want), styles: 0, pos: 2, m: core.charMeaning(want) } : null;
    const pool = core.chars.filter((c) => c.styles & bit);
    // 名字裡只有指定的字時，風格跟著那個字；選了風格但那個字不屬於它，就不算符合。
    const wantFits = !!want && (anyStyle || cond.styles.length === 0 || (wantInfo.styles & bit) !== 0);
    const pair = (sur) => {
      const add = (a, b) => {
        const g = a.c + b.c;
        if (a.c === b.c || core.wordByName.has(g)) return;
        out.push({ g, z: [a.z, b.z], styles: bit, lines: charLines([a.c, b.c], (ch) => (ch === a.c ? a.m : b.m)), src: "live", sur });
      };
      if (!want) {
        pool.filter(canFront).forEach((a) => pool.filter(canBack).forEach((b) => add(a, b)));
      } else if (frontWant) {
        if (canFront(wantInfo)) pool.filter(canBack).forEach((b) => add(wantInfo, b));
      } else if (canBack(wantInfo)) {
        pool.filter(canFront).forEach((a) => add(a, wantInfo));
      }
    };
    const repeat = (n, sur) => {
      const add = (c, styles) => {
        const g = c.c.repeat(n);
        if (n === 2 && core.wordByName.has(g)) return;
        out.push({ g, z: new Array(n).fill(c.z), styles, lines: charLines([c.c], () => c.m), src: "live", sur, onlyWant: c.c === want });
      };
      if (want) { if (wantFits) add(wantInfo, wantInfo.styles); return; }
      pool.filter((c) => (n === 2 ? c.pos === 2 : canBack(c))).forEach((c) => add(c, bit));
    };
    if (shape === "word") {
      if (len === 2) pair(0);
    } else if (shape === "person") {
      const one = surLenFor(1, len, cond.surname);
      const two = surLenFor(2, len, cond.surname);
      if (one) repeat(1, one);
      if (two) pair(two);
    } else if (shape === "double") {
      if (len === 2) repeat(2, 0);
      else repeat(2, surLenFor(2, len, ""));
    }
    return out;
  }

  function wordBases(style, len, shape, cond) {
    const bit = styleBit(style);
    const out = [];
    core.words.forEach((w) => {
      if (!(w.styles & bit)) return;
      if (cond.want && w.name.indexOf(cond.want) < 0) return;
      const n = w.z.length;
      const base = { g: w.name, z: w.z, styles: w.styles, lines: [w.m], src: "word", sur: 0 };
      if (shape === "word") {
        // 形式不限時，做好的疊字（糰糰、熠熠）也抽得到；「兩字相同就擋」只針對現場組的名字
        if (n === len && (w.type === PEN_TYPE_WORD || (w.type === PEN_TYPE_DOUBLE && cond.form === "any"))) out.push(base);
      } else if (shape === "person") {
        if (w.type === PEN_TYPE_GIVEN) {
          base.sur = surLenFor(n, len, cond.surname);
          if (base.sur) out.push(base);
        } else if (w.type === PEN_TYPE_FIXED && n === len) {
          base.fixed = w.name.slice(0, w.surLen);
          if (cond.surname && cond.surname !== base.fixed) return;
          out.push(base);
        }
      } else if (shape === "double" && w.double && w.type === PEN_TYPE_GIVEN) {
        base.sur = surLenFor(n, len, ""); // 疊字的名（等等）要配姓
        if (base.sur) out.push(base);
      } else if (shape === "double" && w.double && n === len) {
        if (w.type === PEN_TYPE_FIXED) base.fixed = w.name.slice(0, w.surLen);
        out.push(base);
      }
    });
    return out;
  }

  function poemBases(kind, len, shape, cond) {
    const out = [];
    core.poems.forEach((p) => {
      if (p.kind !== kind || (cond.want && p.name.indexOf(cond.want) < 0)) return;
      const n = p.z.length;
      const base = { g: p.name, z: p.z, styles: p.styles, lines: poemLines(p), src: "poem", sur: 0, kind };
      if (shape === "word") {
        if (n === len && (!p.double || cond.form === "any")) out.push(base);
      } else if (shape === "double") {
        if (!p.double) return;
        if (n !== len) {
          if (n !== 2) return;
          base.sur = surLenFor(2, len, "");
        }
        if (n === len || base.sur) out.push(base);
      } else if (n === 2) {
        base.sur = surLenFor(2, len, cond.surname);
        if (base.sur) out.push(base);
      }
    });
    return out;
  }

  // ---------- 從一組材料挑一個 ----------
  // ctx：這一批已經用掉的名字、字、姓。盡量不重複用字；同一個姓、同一個名不重複（使用者指定姓、名字只有指定的字時例外）。

  function build(base, sur) {
    return {
      name: sur + base.g, z: sur ? core.surnameReading(sur).concat(base.z) : base.z, src: base.src, styles: base.styles,
      person: !!(sur || base.fixed), given: base.fixed ? base.g.slice(base.fixed.length) : base.g, sur: sur || base.fixed || "",
      lines: base.lines, kind: base.kind,
    };
  }

  function choose(bases, cond, ctx, seenOk, seen, rnd) {
    const list = penShuffle(bases.slice(), rnd);
    let best = null;
    let bestScore = Infinity;
    for (let i = 0; i < list.length && bestScore > 0; i++) {
      const b = list[i];
      if (!b.onlyWant && ctx.givens.has(b.g)) continue;
      if (b.fixed && !cond.surname && ctx.surnames.has(b.fixed)) continue;
      let surs = [""];
      if (b.sur) surs = cond.surname ? [cond.surname] : penShuffle((b.sur === 1 ? core.single : core.compound).slice(), rnd);
      const doubleOk = penHasDouble(b.g) && (cond.form !== "word" && (b.src !== "live" || cond.form !== "any"));
      let e = null;
      for (const s of surs) {
        if (s && !cond.surname && ctx.surnames.has(s)) continue;
        // 姓的最後一個字和名的第一個字相同（例如雷雷川），也算相鄰兩字相同
        if (s && s.charAt(s.length - 1) === b.g.charAt(0)) continue;
        const x = build(b, s);
        if (ctx.names.has(x.name) || (!seenOk && seen.has(x.name))) continue;
        if (penHasDouble(x.name) && !doubleOk) continue;
        if (s && core.wordByName.has(x.name)) continue; // 配姓後剛好等於做好的詞（高＋崖）
        if (!core.check(x.name, x.z)) continue;
        e = x;
        break;
      }
      if (!e) continue;
      let score = 0;
      new Set(Array.from(e.name)).forEach((ch) => {
        if (ch !== cond.want && !(cond.surname && cond.surname.indexOf(ch) >= 0) && ctx.chars.has(ch)) score += 1;
      });
      if (seen.has("名|" + e.given)) score += 0.5;
      if (score < bestScore) { best = e; bestScore = score; }
    }
    return best;
  }

  function addToCtx(ctx, e) {
    ctx.names.add(e.name);
    ctx.givens.add(e.given);
    if (e.sur) ctx.surnames.add(e.sur);
    Array.from(e.name).forEach((ch) => ctx.chars.add(ch));
  }

  // ---------- 每批的安排 ----------

  // 字數不限時，每批大約 3 個二字、1 到 2 個三字，偶爾四字（規格第五節 9-5）。
  function planLens(allowed, rnd) {
    if (allowed.length === 1) return new Array(PEN_SIZE).fill(allowed[0]);
    if (allowed.indexOf(2) < 0) return penShuffle([3, 3, 3, 3, 4], rnd); // 指定複姓：三字、四字
    const r = rnd();
    const last = r < 0.6 ? 3 : (r < 0.8 && allowed.indexOf(4) >= 0 ? 4 : 2);
    return penShuffle([2, 2, 2, 3, last], rnd);
  }

  // 風格輪替：不限就是六種輪流，每批用 5 種、缺的那種輪流換；複選時輪流用選到的風格。
  function nextStyles(list, count, rnd) {
    const key = list.join(",");
    if (!rotation.has(key)) rotation.set(key, { order: penShuffle(list.slice(), rnd), i: 0 });
    const r = rotation.get(key);
    const out = [];
    for (let k = 0; k < count; k++) out.push(r.order[(r.i + k) % r.order.length]);
    r.i = (r.i + count) % r.order.length;
    return out;
  }

  function formOk(e, form) {
    if (form === "person") return e.person;
    if (form === "double") return penHasDouble(e.name);
    if (form === "word") return !e.person && !penHasDouble(e.name);
    return true;
  }

  function markMiss(e, cond) {
    const miss = [];
    if (cond.poem < 0 && cond.styles.length > 0 && !cond.styles.some((s) => e.styles & styleBit(s))) miss.push("風格");
    if (!formOk(e, cond.form)) miss.push("形式");
    if (cond.len && Array.from(e.name).length !== cond.len) miss.push("字數");
    e.miss = miss;
    return e;
  }

  // cond：{ styles: [索引], len: 0 不限 | 2 | 3 | 4, form, poem: -1 不限 | 詩詞類別索引, want, surname }
  // 回傳 { entries, exhausted }。seen 是已看過的名字（Set，只存在記憶體）。
  function generate(input, seen, rnd) {
    const cond = Object.assign({}, input);
    if (cond.form !== "person") cond.surname = "";
    let lens = cond.len ? [cond.len] : [2, 3, 4];
    if (cond.surname) {
      // 單姓湊不出四字、複姓湊不出二字：直接改給三字，卡片會標「不是選的字數」（規格第五節 1-3）
      const can = cond.surname.length === 2 ? [3, 4] : [2, 3];
      lens = lens.filter((n) => can.indexOf(n) >= 0);
      if (lens.length === 0) lens = [3];
    }
    const shapes = cond.form === "any" ? ["word", "person"] : [cond.form];
    const usePoem = cond.poem >= 0;
    const allStyles = PEN_STYLES.map((_, i) => i);
    const picked = cond.styles.length > 0 ? allStyles.filter((s) => cond.styles.indexOf(s) >= 0) : allStyles;

    const slots = usePoem ? planPoem() : planMixed();
    const ctx = { names: new Set(), chars: new Set(), surnames: new Set(), givens: new Set() };
    let exhausted = false;
    const result = new Array(slots.length).fill(null);

    // 放寬順序：風格、形式、字數（規格第五節 1-1）。詩詞出處、想放進的字不放寬。
    // 每一階先找沒看過的，再用看過的，還是不夠才放寬下一項。
    // 風格不限時，某種風格沒看過的用完了，先用其他風格沒看過的補（同一批風格可能重複），都看過才重複名字。
    const steps = [];
    for (let level = 0; level <= 3; level++) {
      steps.push([level, false]);
      if (level === 0 && cond.styles.length === 0) steps.push([1, false]);
      steps.push([level, true]);
    }
    steps.forEach(([level, seenOk]) => {
      if (!result.every(Boolean)) {
        slots.forEach((slot, i) => {
          if (result[i]) return;
          const e = findFor(slot, level, seenOk);
          if (!e) return;
          if (seenOk && seen.has(e.name)) exhausted = true;
          result[i] = e;
          addToCtx(ctx, e);
        });
      }
    });

    const entries = penShuffle(result.filter(Boolean), rnd).map((e) => markMiss(e, cond));
    if (exhausted) seen.clear();
    entries.forEach((e) => { seen.add(e.name); seen.add("名|" + e.given); });
    return { entries, exhausted };

    function hasWords(style) {
      return lens.some((n) => shapes.some((sh) => wordBases(style, n, sh, cond).length > 0));
    }

    function planMixed() {
      const wordsOnly = cond.form === "word" && lens.every((n) => n > 2);
      const others = picked.filter((s) => s !== PEN_GAG);
      let seq = nextStyles(picked, PEN_SIZE, rnd);
      if (others.length > 0) {
        // 搞笑只能用做好的詞，一批最多 2 個（全用做好的詞的條件除外）；多出來的換成其他風格
        const maxGag = !hasWords(PEN_GAG) ? 0 : (wordsOnly ? PEN_SIZE : PEN_SIZE - PEN_LIVE);
        const spare = penShuffle(others.filter((s) => seq.indexOf(s) < 0), rnd);
        const extra = penShuffle(others.slice(), rnd);
        let gag = 0;
        let k = 0;
        seq = seq.map((s) => {
          if (s !== PEN_GAG) return s;
          gag += 1;
          if (gag <= maxGag) return s;
          return spare.length ? spare.pop() : extra[k++ % extra.length];
        });
      }
      const out = seq.map((style) => ({ style, src: "live" }));
      if (wordsOnly || others.length === 0) {
        out.forEach((s) => { s.src = "word"; });
      } else {
        let need = PEN_SIZE - PEN_LIVE;
        out.forEach((s) => { if (s.style === PEN_GAG) { s.src = "word"; need -= 1; } });
        // 做好的詞優先分給有詞可用的風格（指定了字的時候，有些風格沒有含那個字的詞）
        const rest = penShuffle(out.filter((s) => s.src === "live"), rnd)
          .map((s) => ({ s, w: hasWords(s.style) ? 0 : 1 })).sort((a, b) => a.w - b.w);
        rest.slice(0, need).forEach((x) => { x.s.src = "word"; });
      }
      const plan = planLens(lens, rnd);
      if (cond.form === "word" && lens.length > 1) {
        // 像詞語的現場組字只有二字，三字、四字分給做好的詞
        const long = plan.filter((n) => n > 2);
        out.forEach((s) => { s.len = s.src === "word" && long.length ? long.pop() : 2; });
      } else {
        out.forEach((s, i) => { s.len = plan[i]; });
      }
      const frontWant = rnd() < 0.5; // 想放進的字這一批固定放前面或後面
      out.forEach((s) => {
        s.frontWant = frontWant;
        s.shape = shapes[0];
        if (cond.form !== "any") return;
        const wordShare = s.src === "live" ? (s.len === 2 ? 0.75 : 0) : (s.len === 4 ? 0.8 : 0.55);
        s.shape = rnd() < wordShare ? "word" : "person";
      });
      return out;
    }

    function planPoem() {
      return planLens(lens, rnd).map((len) => ({ len, shape: shapes[0] }));
    }

    function findFor(slot, level, seenOk) {
      const lenList = [slot.len].concat(lens.filter((n) => n !== slot.len));
      if (level >= 3) [2, 3, 4].forEach((n) => { if (lenList.indexOf(n) < 0) lenList.push(n); });
      const shapeList = [slot.shape].concat(shapes.filter((s) => s !== slot.shape));
      if (level >= 2) ["word", "person"].forEach((s) => { if (shapeList.indexOf(s) < 0) shapeList.push(s); });
      if (usePoem) {
        // 不限形式時直接用詩句裡的字，不配姓
        const poemShapes = cond.form === "any" ? ["word"] : shapeList;
        // 風格只影響先後：先找符合風格的，沒有才用其他的
        for (const styled of cond.styles.length ? [true, false] : [false]) {
          for (const len of lenList) {
            for (const shape of poemShapes) {
              const bases = poemBases(cond.poem, len, shape, cond).filter((b) => !styled || cond.styles.some((s) => b.styles & styleBit(s)));
              const e = choose(bases, cond, ctx, seenOk, seen, rnd);
              if (e) return e;
            }
          }
        }
        return null;
      }
      const styleList = [slot.style];
      const usedStyles = new Set(slots.map((s, i) => (result[i] ? result[i].slotStyle : s.style)));
      picked.forEach((s) => {
        if (styleList.indexOf(s) >= 0) return;
        if (cond.styles.length === 0 && level === 0 && usedStyles.has(s)) return; // 不限：每種風格最多 1 個
        styleList.push(s);
      });
      if (level >= 1) allStyles.forEach((s) => { if (styleList.indexOf(s) < 0) styleList.push(s); });
      const srcs = slot.src === "live" ? ["live", "word"] : ["word", "live"];
      for (const style of styleList) {
        for (const src of srcs) {
          if (src === "live" && style === PEN_GAG) continue;
          for (const len of lenList) {
            for (const shape of shapeList) {
              const fronts = src === "live" && cond.want ? [slot.frontWant, !slot.frontWant] : [true];
              for (const front of fronts) {
                const bases = src === "word" ? wordBases(style, len, shape, cond) : liveBases(style, len, shape, cond, front, level >= 1);
                const e = choose(bases, cond, ctx, seenOk, seen, rnd);
                if (e) { e.slotStyle = style; return e; }
              }
            }
          }
        }
      }
      return null;
    }
  }

  // ---------- 從本名變化 ----------

  // 名字裡一個字的同音字（不看聲調，含其他讀音）；只從適合當名字的字裡找。
  function soundAlternatives(ch) {
    const own = core.reading(ch);
    const list = new Set([own].concat(core.sounds.get(ch) || []).filter(Boolean).map(penToneless));
    const out = [];
    core.nameChars.forEach((info, c) => {
      if (c !== ch && list.has(penToneless(info.z))) out.push({ c, m: info.m, same: info.z === own });
    });
    return out;
  }

  // 名字接上兩字詞時，跨在接縫上的兩個字、三個字也要過禁用詞與諧音檢查（core.check 只看整個名字和後段）。
  function seamOk(chars, z, seam) {
    for (let i = 0; i < seam; i++) {
      for (let n = 2; n <= 3; n++) {
        if (i + n <= seam || i + n > chars.length) continue;
        if (core.partBanned(chars.slice(i, i + n).join(""), z.slice(i, i + n))) return false;
      }
    }
    return true;
  }

  // 留姓換新名字用的現場組字：和「幫我想一個」的姓＋兩字名用同一套組法，不用本名裡的字。
  // 同一組字符合好幾種風格時合併成一筆。
  function liveGivens(surname, full) {
    const found = new Map();
    PEN_STYLES.forEach((_, s) => {
      if (s === PEN_GAG) return;
      liveBases(s, surname.length + 2, "person", { want: "", styles: [], surname }, true).forEach((b) => {
        if (Array.from(b.g).some((c) => full.indexOf(c) >= 0) || core.wordByName.has(surname + b.g)) return;
        const old = found.get(b.g);
        if (old) old.styles |= b.styles; else found.set(b.g, b);
      });
    });
    return Array.from(found.values());
  }

  // 列出所有可能的結果：[{ name, z, way, sub 寫法, given, sur, origin 由來, hint 是否提醒容易認出來, fresh 換上的新字, lines,
  //   styles 新配上的字詞的風格位元（0 是沒有風格的寫法）, word 與 side 只有「名字＋兩字詞」有：接上的詞、詞放前面或後面,
  //   live 只有「留姓換新名字」有：新名字是現場組的 }]
  function changeCandidates(surname, given) {
    const full = surname + given;
    const g = Array.from(given);
    const surZ = surname ? core.surnameReading(surname) : [];
    const gz = g.map(core.reading);
    const out = [];
    const used = new Set();
    const allowDouble = penHasDouble(given);
    const add = (withSur, chars, z, way, sub, origin, more) => {
      const extra = more || {};
      const name = (withSur ? surname : "") + chars.join("");
      const n = Array.from(name).length;
      if (n < 2 || n > 5 || used.has(name) || (surname ? name.indexOf(full) >= 0 : name === full)) return; // 沒填姓時，填的名就是本名
      if (penHasDouble(name) && sub !== "double" && !extra.stacked && !allowDouble) return;
      const allZ = (withSur ? surZ : []).concat(z);
      if (!core.check(name, allZ)) return;
      used.add(name);
      out.push(Object.assign({ name, z: allZ, way, sub, origin, given: chars.join(""), sur: withSur ? surname : "", fresh: [], hint: false, lines: null, styles: 0 }, extra));
    };

    // 換字：一次換一個字或兩個字，帶姓或不帶姓。回傳名字裡沒有字可換的字。
    const swap = (way, altsOf, say) => {
      const alts = g.map(altsOf);
      const emit = (idx, picks) => {
        const c = g.slice();
        const z = gz.slice();
        idx.forEach((i, k) => { c[i] = picks[k].c; z[i] = core.reading(picks[k].c); });
        const origin = idx.map((i, k) => say(g[i], picks[k])).join("，");
        const meanings = new Map(picks.map((p) => [p.c, p.m]));
        [false, true].forEach((withSur) => {
          if (withSur && !surname) return;
          const lines = charLines((withSur ? Array.from(surname) : []).concat(c), (ch) => meanings.get(ch));
          add(withSur, c, z, way, idx.length + (withSur ? "s" : ""), origin, { lines, fresh: picks.map((p) => p.c) });
        });
      };
      for (let i = 0; i < g.length; i++) {
        alts[i].forEach((a) => emit([i], [a]));
        for (let j = i + 1; j < g.length; j++) alts[i].forEach((a) => alts[j].forEach((b) => emit([i, j], [a, b])));
      }
      return g.filter((_, i) => alts[i].length === 0);
    };
    const lackSound = swap("sound", soundAlternatives, (a, p) => "「" + a + "」換成" + (p.same ? "同音的" : "聲調不同的同音字") + "「" + p.c + "」");
    const lackMean = swap("mean", (ch) => core.synonyms.get(ch) || [], (a, p) => "「" + a + "」換成意思相近的「" + p.c + "」");

    // 保留部分字：七種寫法。留一字配新字、留姓換新名字、名字＋兩字詞會配上新的字詞，有風格；其他的沒有
    if (surname) add(false, g, gz, "keep", "noSurname", "去掉姓", { hint: true });
    if (g.length >= 2) {
      g.forEach((ch, i) => {
        const c = g.filter((_, k) => k !== i);
        const z = gz.filter((_, k) => k !== i);
        if (surname) add(true, c, z, "keep", "drop", "去掉「" + ch + "」");
        add(false, c, z, "keep", "drop", surname ? "去掉姓和「" + ch + "」" : "去掉「" + ch + "」");
      });
    }
    const uniq = Array.from(new Set(g));
    uniq.concat(surname.length === 1 && uniq.indexOf(surname) < 0 ? [surname] : []).forEach((ch) => {
      const cz = g.indexOf(ch) >= 0 ? core.reading(ch) : surZ[0];
      PEN_PREFIXES.forEach(([p, pz]) => add(false, [p, ch], [pz, cz], "keep", "prefix", "前面加「" + p + "」", { fresh: [p] }));
    });
    uniq.forEach((ch) => {
      const cz = core.reading(ch);
      core.chars.forEach((x) => {
        const origin = "留下「" + ch + "」，配上「" + x.c + "」";
        const extra = (list) => ({ fresh: [x.c], styles: core.charInfo.get(x.c).styles, lines: charLines(list, (y) => (y === x.c ? x.m : "")) });
        if (x.pos !== PEN_POS_BACK) add(false, [x.c, ch], [x.z, cz], "keep", "pair", origin, extra([x.c, ch]));
        if (x.pos !== PEN_POS_FRONT) add(false, [ch, x.c], [cz, x.z], "keep", "pair", origin, extra([ch, x.c]));
      });
      add(false, [ch, ch], [cz, cz], "keep", "double", "把「" + ch + "」疊起來");
    });
    if (surname) {
      core.words.forEach((w) => {
        if (w.type !== PEN_TYPE_GIVEN) return;
        add(true, Array.from(w.name), w.z, "keep", "newGiven", "留下姓「" + surname + "」，換新名字", { fresh: Array.from(w.name), lines: [w.m], styles: w.styles, stacked: w.double });
      });
      liveGivens(surname, full).forEach((b) => {
        add(true, Array.from(b.g), b.z, "keep", "newGiven", "留下姓「" + surname + "」，換新名字", { fresh: Array.from(b.g), lines: b.lines, styles: b.styles, live: true });
      });
    }
    // 名字＋兩字詞：一個字的名先疊起來，三個字的名不做；詞不能有本名裡的字
    if (g.length <= 2) {
      const stacked = g.length === 1;
      const own = stacked ? [g[0], g[0]] : g;
      const ownZ = stacked ? [gz[0], gz[0]] : gz;
      const lead = stacked ? "把「" + g[0] + "」疊起來，" : "名字";
      core.words.forEach((w) => {
        const c = Array.from(w.name);
        if (w.type !== PEN_TYPE_WORD || c.length !== 2 || c.some((x) => full.indexOf(x) >= 0)) return;
        [["back", own.concat(c), ownZ.concat(w.z), lead + (stacked ? "再" : "") + "接上「" + w.name + "」"],
          ["front", c.concat(own), w.z.concat(ownZ), lead + (stacked ? "前面再" : "前面") + "接上「" + w.name + "」"]].forEach(([side, cs, z, origin]) => {
          if (!seamOk(cs, z, 2)) return;
          add(false, cs, z, "keep", "nameWord", origin, { hint: true, fresh: c, lines: [w.name + "：" + w.m], styles: w.styles, word: w.name, side, stacked });
        });
      });
    }
    out.forEach((e) => { if (!e.lines) e.lines = charLines(Array.from(e.name)); });
    return { list: out, lackSound, lackMean };
  }

  // way：any | keep | sound | mean。opts：{ styles: [索引], len: 0 不限 | 2 | 3 | 4 }；
  // all 是 changeCandidates 的結果，只有測試會傳（同一個本名連抽很多批時省時間），頁面不留著本名的候選清單。
  // 回傳 { entries, exhausted, notices }。entries 的 origin、hint、way、tagStyles 只給畫面用，不能存。
  // 條件不夠時的先後：先放寬風格，再放寬字數（卡片標「不是選的字數」），最後才換別的變化方式。
  function generateChange(surname, given, way, seen, rnd, opts) {
    const len = (opts && opts.len) || 0;
    // 換同音字、近義字沒有風格
    const styles = (way === "any" || way === "keep") && opts && opts.styles ? opts.styles : [];
    const all = (opts && opts.all) || changeCandidates(surname, given);
    const groups = { keep: [], sound: [], mean: [] };
    all.list.forEach((e) => groups[e.way].push(e));
    const ways = ["keep", "sound", "mean"];
    const names = new Set();
    const chars = new Set();
    const usedWords = new Set(); // 「名字＋兩字詞」這一批用過的詞
    const subCount = new Map();
    const count = (key) => subCount.get(key) || 0;
    const picked = [];
    let exhausted = false;

    const lenOk = (e) => !len || e.z.length === len;
    const styled = (e) => e.styles > 0;
    const inPicked = (e) => styles.some((s) => e.styles & styleBit(s));
    // 名字＋兩字詞：每批最多 1 個；選四字時不限個數，但詞不能重複
    const wordOk = (e) => !e.word || (len === 4 ? !usedWords.has(e.word) : usedWords.size === 0);

    // step：{ ways 依序試的方式, seenOk 可不可以用看過的, fit 風格條件, near 放寬字數（取最接近的） }
    const take = (w, step) => {
      let list = groups[w].filter((e) => !names.has(e.name) && (step.seenOk || !seen.has(e.name)) && wordOk(e) &&
        (!step.fit || step.fit(e)) && (step.near || lenOk(e)));
      if (list.length === 0) return null;
      if (step.near) {
        const gap = (e) => Math.abs(e.z.length - len);
        const min = Math.min(...list.map(gap));
        list = list.filter((e) => gap(e) === min);
      }
      // 先選寫法（用得少的優先），再從那種寫法挑，讓結果不會被數量最多的寫法占滿
      const subs = penShuffle(Array.from(new Set(list.map((e) => e.sub))), rnd).sort((a, b) => count(w + a) - count(w + b));
      let pool = penShuffle(list.filter((e) => e.sub === subs[0]), rnd);
      // 留姓換新名字：現場組的和做好的名大約 3 比 2，一邊用完就用另一邊
      if (subs[0] === "newGiven") {
        const wantLive = rnd() < PEN_LIVE / PEN_SIZE;
        const part = pool.filter((e) => !!e.live === wantLive);
        if (part.length > 0) pool = part;
      }
      // 名字＋兩字詞：詞放前面、放後面輪流，次數相同時先用剩下比較多的那種
      if (subs[0] === "nameWord") {
        const left = (side) => pool.filter((e) => e.side === side).length;
        const front = left("front");
        const back = left("back");
        const order = (count("front") - count("back")) || (back - front);
        pool.sort((a, b) => (a.side === b.side ? 0 : (a.side === "front" ? order : -order)));
      }
      return pool.find((e) => !e.fresh.some((c) => chars.has(c)) && e.side === pool[0].side) || pool[0];
    };
    const fill = (steps) => {
      for (const step of steps) {
        for (const w of step.ways) {
          const e = take(w, step);
          if (!e) continue;
          if (seen.has(e.name)) {
            exhausted = true;
            // 有選風格或字數時，只讓用完的那一組重新開始，其他還沒看過的不受影響
            if (styles.length > 0 || len) step.ways.forEach((v) => groups[v].forEach((x) => {
              if (!x.word === !e.word && (!step.fit || step.fit(x)) && (step.near || lenOk(x))) seen.delete(x.name);
            }));
          }
          names.add(e.name);
          e.fresh.forEach((c) => chars.add(c));
          if (e.word) usedWords.add(e.word);
          [w + e.sub, e.side].forEach((key) => { if (key) subCount.set(key, count(key) + 1); });
          picked.push(e);
          return true;
        }
      }
      return false;
    };
    const any = () => penShuffle(ways.slice(), rnd);
    const nears = len ? [false, true] : [false];
    const steps = (getWays, fits) => nears.flatMap((near) => fits.map(([fit, seenOk]) => ({ ways: getWays(), fit, seenOk, near })));

    let plan;
    if (styles.length > 0) {
      // 有選風格：4 個用會配上新字詞的寫法，1 個用沒有風格的寫法，不夠時互補；還是不夠才用其他風格（卡片會標示）
      const scope = way === "any" ? any : () => [way];
      const plain = (e) => !styled(e);
      const other = (e) => styled(e) && !inPicked(e);
      const rest = [[other, false], [other, true]];
      plan = nextStyles(styles, PEN_SIZE - 1, rnd).map((s) => steps(scope, [[(e) => (e.styles & styleBit(s)) !== 0, false],
        [inPicked, false], [inPicked, true], [plain, false], [plain, true]].concat(rest)));
      plan.push(steps(scope, [[plain, false], [inPicked, false], [plain, true], [inPicked, true]].concat(rest)));
    } else if (way === "any") {
      // 不限：這個方式沒看過的用完，就換其他方式沒看過的，全部看過才重複。
      plan = any().concat([0, 1].map(() => ways[Math.floor(rnd() * 3)])).map((w) => [{ ways: [w], seenOk: false }]);
    } else {
      // 指定方式：先用這個方式（包括看過的），真的不夠才用其他方式補（規格第五節 1-6）。
      plan = new Array(PEN_SIZE).fill(0).map(() => steps(() => [way], [[null, false], [null, true]]));
    }
    const later = plan.filter((s) => !fill(s));
    later.forEach(() => fill(steps(any, [[null, false], [null, true]])));

    const notices = [];
    const total = Array.from(given).length;
    const lack = way === "mean" ? all.lackMean : (way === "sound" ? all.lackSound : []);
    const kind = way === "mean" ? "近義字" : "同音字";
    const lackText = Array.from(new Set(lack)).map((c) => "「" + c + "」").join("、");
    if (lack.length > 0 && lack.length < total) notices.push(lackText + "沒有收錄" + kind + "，已改換另一個字。");
    if (lack.length === total && lack.length > 0) notices.push(lackText + "沒有收錄" + kind + "，改用其他變化方式。");
    else if (way !== "any" && picked.some((e) => e.way !== way)) notices.push(PEN_WAY_LABELS[way] + "的名字不到 " + PEN_SIZE + " 個，其他的用別的變化方式補上。");
    const styleShort = styles.length > 0 && picked.filter(inPicked).length < PEN_SIZE - 1;
    const gagNoSurname = styleShort && !surname && styles.length === 1 && styles[0] === PEN_GAG;
    if (styleShort && !gagNoSurname) notices.push("選的風格配得出的名字不夠，其他的用不分風格的寫法補上。");
    const fitsWay = (e) => (way === "any" || e.way === way) && lenOk(e);
    if (len && !surname && !all.list.some(fitsWay) && changeCandidates(core.single[0], given).list.some(fitsWay)) {
      notices.push("沒有填姓，做不出" + { 2: "二", 3: "三", 4: "四" }[len] + "字的名字，補上姓就可以。");
    } else if (gagNoSurname) {
      notices.push("沒有填姓，搞笑的名字比較少，補上姓會有更多。");
    }
    if (exhausted && styles.length === 0 && !len) seen.clear();
    picked.forEach((e) => seen.add(e.name));
    const entries = penShuffle(picked, rnd).map((e) => ({
      name: e.name, z: e.z, src: "change", styles: 0, person: !!e.sur, given: e.given, sur: e.sur, lines: e.lines,
      miss: (styles.length > 0 && styled(e) && !inPicked(e) ? ["風格"] : []).concat(lenOk(e) ? [] : ["字數"]),
      origin: e.origin, hint: e.hint, way: e.way, tagStyles: styles.length > 0 ? e.styles : 0,
    }));
    return { entries, exhausted, notices };
  }

  // ---------- 只有名字時查回資料（分享連結、重新整理） ----------
  // 只收 2 到 5 個中文字，並過一次檢查；不合格回傳 null。查得到就附意思或出處，查不到只列各字的意思。
  // skipPoem：重新整理時，原本不是詩詞來源的名字不要換成同名的詩詞卡片。
  function describe(name, skipPoem) {
    if (typeof name !== "string" || !penIsCjk(name) || name.length < 2 || name.length > 5) return null;
    const c = Array.from(name);
    if (c.some(core.charBanned)) return null;
    const make = (z, src, styles, given, sur, lines, kind) => (core.check(name, z)
      ? { name, z, src, styles, person: !!sur, given, sur, lines, kind, miss: [] } : null);
    const whole = skipPoem ? null : core.poemByName.get(name);
    if (whole) return make(whole.z, "poem", whole.styles, name, "", poemLines(whole), whole.kind);
    const word = core.wordByName.get(name);
    if (word && word.type !== PEN_TYPE_GIVEN) {
      return make(word.z, "word", word.styles, name.slice(word.surLen), name.slice(0, word.surLen), [word.m]);
    }
    // 名字接上兩字詞（從本名變化的一種寫法）：詞的讀音和意思照詞語庫，和卡片上一致
    if (c.length === 4 && !core.surnames.has(c[0] + c[1])) {
      for (const at of [2, 0]) {
        const w = core.wordByName.get(name.slice(at, at + 2));
        if (!w || w.type !== PEN_TYPE_WORD) continue;
        const rest = c.slice(2 - at, 4 - at).map(core.reading);
        return make(at === 2 ? rest.concat(w.z) : w.z.concat(rest), "live", 0, name, "", [w.name + "：" + w.m]);
      }
    }
    // 姓＋名：複姓先比對。二字名只有在第一個字是收錄的姓、而且兩個字不都是現場組字的字時，才當成姓
    let n = 0;
    if (c.length >= 3 && core.surnames.has(c[0] + c[1])) n = 2;
    else if (core.surnames.has(c[0]) && (c.length > 2 || !(core.charInfo.has(c[0]) && core.charInfo.has(c[1])))) n = 1;
    if (n > 0) {
      const sur = c.slice(0, n).join("");
      const rest = c.slice(n);
      const given = rest.join("");
      const surZ = core.surnameReading(sur);
      const p = skipPoem ? null : core.poemByName.get(given);
      if (p) return make(surZ.concat(p.z), "poem", p.styles, given, sur, poemLines(p), p.kind);
      const w = core.wordByName.get(given);
      if (w && w.type === PEN_TYPE_GIVEN) return make(surZ.concat(w.z), "word", w.styles, given, sur, [w.m]);
      return make(surZ.concat(rest.map(core.reading)), "live", sharedStyles(rest), given, sur, charLines(rest));
    }
    return make(c.map(core.reading), "live", sharedStyles(c), name, "", charLines(c));
  }

  function sharedStyles(chars) {
    return chars.reduce((m, ch) => m & (core.charInfo.has(ch) ? core.charInfo.get(ch).styles : 0), 63);
  }

  return { generate, generateChange, changeCandidates, describe, wordBases, liveBases, poemBases };
}

// ===== PEN-CORE:END =====

(function () {
  if (typeof document === "undefined") return;

  const TOOL = "pen";
  const VIEW_ORDER = ["shared", "step1", "result"];
  const STYLE_HINT_CHANGE = "可複選。選了風格，新配上的字詞會照這個感覺挑，另外留 1 個不分風格的變化。";
  const MISS_NOTICE = "完全符合條件的名字不夠 " + PEN_SIZE + " 個，補上的名字有標出哪一項不同。";
  const MISS_LABELS = { 風格: "不是選的風格", 形式: "不是選的形式", 字數: "不是選的字數" };

  let core = null;
  let gen = null;

  // 可以存進 sessionStorage 的條件。姓、名、指定的姓不在這裡，見檔頭說明。
  const state = { mode: "think", styles: [], len: 0, form: "any", poem: -1, want: "" };
  // 只存在記憶體
  const secret = { surname: "", given: "", personSurname: "", way: "any" };
  const originByName = new Map(); // 這一批的由來：名字 -> { text, hint, tags 風格標籤 }

  let lastEntries = [];
  let lastCandidates = [];
  let lastNotices = [];
  let lastPrivate = false; // 這批結果用到本名或指定的姓：不存 sessionStorage
  const seenNames = new Set();
  const seenChange = new Set();

  let viewHistory = null;
  let currentView = "step1";
  let hasSharedContent = false;
  let generating = false;

  function $(sel) { return document.querySelector(sel); }
  function $all(sel) { return Array.from(document.querySelectorAll(sel)); }
  const rnd = () => Math.random();

  // ---------- 資料 ----------

  const loading = {}; // 檔名 -> Promise（失敗會清掉，可以重試）

  function fetchJson(file) {
    if (!loading[file]) {
      loading[file] = fetch("../data/" + file).then((r) => {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      }).catch((e) => {
        delete loading[file];
        throw e;
      });
    }
    return loading[file];
  }

  // 以下載入函式失敗時回傳 false，不丟例外。
  function loadCore() {
    return Promise.all([fetchJson("pen-names.json"), fetchJson("pen-exclude.json")]).then(([names, exclude]) => {
      if (!core) {
        const c = createPenCore(names, exclude);
        gen = createPenGen(c);
        core = c;
      }
      return true;
    }).catch(() => false);
  }

  function loadPoems() {
    return fetchJson("poem-names.json").then((d) => { core.addPoems(d); return true; }).catch(() => false);
  }

  // 讀音與字義（指定的字、分享進來的字查不到時用）
  function loadCharData() {
    return Promise.all([fetchJson("name-chars.json"), fetchJson("char-sounds.json")]).then(([n, s]) => {
      if (core.nameChars.size === 0) core.addNameChars(n);
      if (core.sounds.size === 0) core.addSounds(s);
      return true;
    }).catch(() => false);
  }

  function loadChangeData() {
    const syn = fetchJson("char-synonyms.json").then((d) => {
      if (core.synonyms.size === 0) core.addSynonyms(d);
      return true;
    }).catch(() => false);
    return Promise.all([loadCharData(), syn]).then((r) => r.every(Boolean));
  }

  // ---------- 初始化 ----------

  async function init() {
    const btn = $("#btn-generate");
    btn.disabled = true;
    btn.textContent = "名字資料載入中…";
    ["#own-surname", "#own-given", "#person-surname"].forEach((s) => { $(s).value = ""; });
    bindForm();
    bindResultActions();
    NG.initFavoritesDrawer(TOOL);
    NG.refreshFavorites();
    $("#btn-retry-data").addEventListener("click", retryData);
    const ok = await loadCore();
    showDataError(!ok);
    syncFormUI();

    if (ok) {
      const list = NG.readSharedAllFromUrl();
      const items = list && list.length > 0 ? list : [NG.readSharedFromUrl()];
      const names = items.map((x) => (x && typeof x.name === "string" ? x.name : "")).filter(Boolean).slice(0, 10);
      const entries = await describeAll(names);
      hasSharedContent = entries.length > 0;
      if (hasSharedContent) renderShared(entries);
    }
    $("#btn-start-own").addEventListener("click", () => {
      viewHistory.forward("step1");
      showView("step1");
    });
    await initViewHistory();
  }

  // 名字查回資料：先載入詩詞；有查不到讀音的字再載入字音表。
  // notPoem（選填）：這些名字不查詩詞。
  async function describeAll(names, notPoem) {
    if (names.length === 0) return [];
    await loadPoems();
    if (names.some((n) => Array.from(n).some((c) => !core.charInfo.has(c)))) await loadCharData();
    const out = [];
    names.forEach((n) => {
      const e = gen.describe(n, !!notPoem && notPoem.has(n));
      if (e && !out.some((x) => x.name === e.name)) out.push(e);
    });
    return out;
  }

  function showDataError(on) {
    const btn = $("#btn-generate");
    $("#data-error").hidden = !on;
    btn.disabled = on;
    btn.textContent = "產生筆名";
  }

  async function retryData() {
    const retry = $("#btn-retry-data");
    retry.disabled = true;
    retry.textContent = "重新載入中…";
    const ok = await loadCore();
    retry.disabled = false;
    retry.textContent = "重新載入";
    showDataError(!ok);
    NG.toast(ok ? "名字資料載入好了，可以產生筆名" : "還是載入失敗，請檢查網路後再試一次");
  }

  async function initViewHistory() {
    const history = NG.createViewHistory({ hasShared: hasSharedContent, render: showView, viewOrder: VIEW_ORDER });
    let view = hasSharedContent ? "shared" : "step1";
    let depth = 0;
    const cur = history.current();
    if (cur) {
      const session = NG.loadSession(TOOL, history.sid);
      if (session) {
        try {
          await restoreSession(session);
        } catch (e) {
          lastEntries = [];
          lastCandidates = [];
        }
        view = VIEW_ORDER.indexOf(cur.ngView) >= 0 ? cur.ngView : "step1";
        depth = cur.ngDepth;
      }
    }
    if ((view === "result" && lastEntries.length === 0) || (view === "shared" && !hasSharedContent)) { view = "step1"; depth = 0; }
    viewHistory = history; // 還原完才開放產生與存檔
    window.addEventListener("pagehide", saveSession);
    viewHistory.replace(view, depth);
    showView(view);
  }

  // 只存白名單內的條件；用到本名或指定姓的結果不存（規格第五節 5、第七節 7.2）。
  function saveSession() {
    if (!viewHistory) return;
    NG.saveSession(TOOL, viewHistory.sid, {
      state: { mode: state.mode, styles: state.styles, len: state.len, form: state.form, poem: state.poem, want: state.want },
      last: lastPrivate ? [] : lastEntries.map((e) => ({ name: e.name, src: e.src, styles: e.styles, miss: e.miss })),
      notices: lastPrivate ? [] : lastNotices,
    });
  }

  async function restoreSession(s) {
    const st = s && typeof s.state === "object" && s.state ? s.state : {};
    if (st.mode === "change") state.mode = "change";
    if (Array.isArray(st.styles)) state.styles = PEN_STYLES.map((_, i) => i).filter((i) => st.styles.indexOf(i) >= 0);
    if ([2, 3, 4].indexOf(st.len) >= 0) state.len = st.len;
    if (PEN_FORMS.indexOf(st.form) >= 0) state.form = st.form;
    if (Number.isInteger(st.poem) && st.poem >= 0 && st.poem < PEN_POEM_KINDS.length) state.poem = st.poem;
    if (typeof st.want === "string") state.want = onlyChinese(st.want).slice(0, 1);
    $("#want-char").value = state.want;
    syncFormUI();
    const last = Array.isArray(s.last) ? s.last.filter((x) => x && typeof x.name === "string").slice(0, PEN_SIZE) : [];
    if (last.length === 0 || !core) return;
    lastEntries = await describeAll(last.map((x) => x.name), new Set(last.filter((x) => x.src !== "poem").map((x) => x.name)));
    lastEntries.forEach((e) => {
      const x = last.find((y) => y.name === e.name);
      if (Number.isInteger(x.styles)) e.styles = x.styles & 63;
      if (Array.isArray(x.miss)) e.miss = x.miss.filter((m) => MISS_LABELS[m]);
    });
    lastNotices = Array.isArray(s.notices) ? s.notices.filter((t) => typeof t === "string").slice(0, 3) : [];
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

  function onlyChinese(text) {
    return String(text).replace(/[^一-鿿]/g, "");
  }

  // 注音輸入法組字中不過濾，選定字後再過濾與截斷（做法同其他工具頁）。
  function bindChineseOnlyInput(sel, maxChars, onChange, message) {
    const input = $(sel);
    let composing = false;
    const apply = () => {
      const filtered = onlyChinese(input.value).slice(0, maxChars);
      if (filtered !== input.value) {
        input.value = filtered;
        NG.toast(message);
      }
      input.classList.remove("field-invalid");
      setNote("");
      onChange(filtered);
    };
    input.addEventListener("compositionstart", () => { composing = true; });
    input.addEventListener("compositionend", () => { composing = false; apply(); });
    input.addEventListener("input", () => { if (!composing) apply(); });
  }

  function syncRow(sel, isOn) {
    $all(sel + " .option-btn").forEach((b) => {
      const on = isOn(b.dataset.value);
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
    });
  }

  function syncFormUI() {
    const change = state.mode === "change";
    syncRow("#mode-row", (v) => v === state.mode);
    syncRow("#style-row", (v) => (v === "any" ? state.styles.length === 0 : state.styles.indexOf(Number(v)) >= 0));
    const noTwo = twoBlocked();
    syncRow("#len-row", (v) => Number(v) === activeLen());
    $('#len-row [data-value="2"]').setAttribute("aria-disabled", String(noTwo));
    $("#len-hint").hidden = !noTwo;
    syncRow("#form-row", (v) => v === state.form);
    syncRow("#poem-row", (v) => Number(v) === state.poem);
    syncRow("#way-row", (v) => v === secret.way);
    $("#think-fields").hidden = change;
    // 風格與字數兩種取法共用；換同音字、近義字沒有風格，收起風格欄但保留選擇
    $("#style-field").hidden = change && !wayHasStyle();
    const hint = $("#style-hint");
    if (!hint.dataset.think) hint.dataset.think = hint.textContent;
    hint.textContent = change ? STYLE_HINT_CHANGE : hint.dataset.think;
    $('#style-row [data-value="any"]').title = change ? "新配上的字詞不分風格" : "一批 5 個來自 5 種不同風格";
    $("#change-fields").hidden = !change;
    $("#person-surname-field").hidden = state.form !== "person";
  }

  // 從本名變化只選搞笑時，做不出二字的名字：搞笑沒有單字可以配，新名字都是兩個字，加上姓就是三個字。
  function twoBlocked() {
    return state.mode === "change" && wayHasStyle() && state.styles.length === 1 && state.styles[0] === PEN_GAG;
  }

  // 實際生效的字數。原本選的二字留在 state.len，換掉搞笑或取法後會恢復。
  function activeLen() {
    return state.len === 2 && twoBlocked() ? 0 : state.len;
  }

  function wayHasStyle() {
    return secret.way === "any" || secret.way === "keep";
  }

  function setNote(text) {
    const note = $("#form-empty-note");
    note.textContent = text;
    note.hidden = !text;
  }

  function bindRow(sel, onPick) {
    $(sel).addEventListener("click", (e) => {
      const btn = e.target.closest(".option-btn");
      if (!btn) return;
      onPick(btn.dataset.value);
      setNote("");
      syncFormUI();
    });
  }

  function bindForm() {
    bindRow("#mode-row", (v) => {
      state.mode = v === "change" ? "change" : "think";
      if (state.mode === "change" && core) loadChangeData(); // 先載入，按產生時不用等
    });
    bindRow("#style-row", (v) => {
      if (v === "any") { state.styles = []; return; }
      const n = Number(v);
      const i = state.styles.indexOf(n);
      if (i >= 0) state.styles.splice(i, 1); else state.styles.push(n);
    });
    bindRow("#len-row", (v) => {
      if (v === "2" && twoBlocked()) { NG.toast("搞笑沒有二字的變化"); return; }
      state.len = Number(v);
    });
    bindRow("#form-row", (v) => { state.form = PEN_FORMS.indexOf(v) >= 0 ? v : "any"; });
    bindRow("#poem-row", (v) => {
      state.poem = Number(v);
      if (state.poem >= 0 && core) loadPoems();
    });
    bindRow("#way-row", (v) => { secret.way = PEN_WAYS.indexOf(v) >= 0 ? v : "any"; });
    bindChineseOnlyInput("#want-char", 1, (v) => { state.want = v; }, "想放進的字只收 1 個中文字");
    bindChineseOnlyInput("#person-surname", 2, (v) => { secret.personSurname = v; }, "姓只收中文字，最多 2 個字");
    bindChineseOnlyInput("#own-surname", 2, (v) => { secret.surname = v; }, "姓只收中文字，最多 2 個字");
    bindChineseOnlyInput("#own-given", 3, (v) => { secret.given = v; }, "名只收中文字，最多 3 個字");
    $("#pen-form").addEventListener("submit", (e) => {
      e.preventDefault();
      runGeneration();
    });
    $("#btn-reset-form").addEventListener("click", resetForm);
    $("#btn-reset-form-result").addEventListener("click", resetForm);
  }

  function formHasContent() {
    return state.mode !== "think" || state.styles.length > 0 || state.len !== 0 || state.form !== "any" || state.poem >= 0 ||
      state.want !== "" || secret.surname !== "" || secret.given !== "" || secret.personSurname !== "" || lastEntries.length > 0;
  }

  function resetForm() {
    if (!viewHistory) return;
    if (formHasContent() && !window.confirm("確定要清空重新填寫嗎？已選的條件與目前的結果都會被清除。")) return;
    Object.assign(state, { mode: "think", styles: [], len: 0, form: "any", poem: -1, want: "" });
    Object.assign(secret, { surname: "", given: "", personSurname: "", way: "any" });
    ["#want-char", "#person-surname", "#own-surname", "#own-given"].forEach((s) => {
      $(s).value = "";
      $(s).classList.remove("field-invalid");
    });
    syncFormUI();
    setNote("");
    lastEntries = [];
    lastCandidates = [];
    lastNotices = [];
    lastPrivate = false;
    originByName.clear();
    seenNames.clear();
    seenChange.clear();
    $("#candidate-grid").textContent = "";
    NG.clearSession(TOOL, viewHistory.sid);
    viewHistory.backTo("step1");
    NG.toast("已清空，重新開始填寫");
  }

  // ---------- 產生 ----------

  function bindResultActions() {
    $("#btn-regenerate").addEventListener("click", () => runGeneration());
    $("#btn-edit-form").addEventListener("click", () => viewHistory.backTo("step1"));
    $("#btn-share-all").addEventListener("click", () => {
      if (lastCandidates.length === 0) return;
      const url = NG.buildShareAllUrl(lastCandidates.map((c) => ({ name: c.name })));
      NG.copyText(url, "分享連結已複製，貼給朋友就能看到這 " + lastCandidates.length + " 個筆名");
    });
  }

  function stop(text, sel) {
    setNote(text);
    NG.toast(text);
    if (sel) {
      $(sel).classList.add("field-invalid");
      $(sel).focus();
    }
  }

  async function runGeneration() {
    if (!viewHistory || !core || generating) return;
    generating = true;
    try {
      const made = state.mode === "change" ? await makeChange() : await makeThink();
      if (!made) return;
      const res = made.res;
      setNote("");
      lastEntries = res.entries;
      lastCandidates = res.entries.map(buildCandidate);
      lastPrivate = made.isPrivate;
      lastNotices = made.notices;
      originByName.clear();
      res.entries.forEach((e) => {
        if (e.src === "change") originByName.set(e.name, { text: (e.way === "keep" ? PEN_WAY_LABELS.keep + "：" : "") + e.origin, hint: e.hint, tags: styleNames(e.tagStyles) });
      });
      renderResults();
      const fromForm = currentView !== "result";
      if (fromForm) viewHistory.forward("result");
      showView("result");
      if (fromForm) $("#result-title").focus({ preventScroll: true });
      saveSession();
      if (res.exhausted) NG.toast(made.exhaustedText || "符合目前條件的名字都看過一輪了，接下來會重新出現看過的名字");
    } finally {
      generating = false;
    }
  }

  async function makeChange() {
    if (!secret.given) return stop("要先填名，才能從本名變化。", "#own-given");
    if (!(await loadChangeData())) return stop("名字資料載入失敗，請檢查網路後再試一次。");
    const res = gen.generateChange(secret.surname, secret.given, secret.way, seenChange, rnd, { styles: state.styles.slice(), len: activeLen() });
    if (res.entries.length === 0) return stop("這個名字沒有適合的變化，可以補上姓，或換另一種變化方式。");
    const notices = res.notices.slice();
    if (res.entries.some((e) => e.miss.length > 0)) notices.push(MISS_NOTICE);
    // 名字接上兩字詞的每批最多 1 個，所以選了風格時，提示出現時可能還有這種名字沒看過
    const exhaustedText = state.styles.length > 0 && wayHasStyle() ? "選的風格大多看過了，接下來會重新出現看過的名字" : "";
    return { res, notices, isPrivate: true, exhaustedText };
  }

  async function makeThink() {
    const cond = {
      styles: state.styles.slice(), len: state.len, form: state.form, poem: state.poem, want: state.want,
      surname: state.form === "person" ? secret.personSurname : "",
    };
    if (cond.want && core.charBanned(cond.want)) return stop("這個字沒有適合的名字，換一個試試。", "#want-char");
    if (cond.poem >= 0 && !(await loadPoems())) return stop("詩詞資料載入失敗，請檢查網路後再試一次。");
    const unknownSurname = Array.from(cond.surname).some((c) => !core.surnames.has(c) && !core.charInfo.has(c));
    if (unknownSurname || (cond.want && !core.charInfo.has(cond.want))) await loadCharData();
    const res = gen.generate(cond, seenNames, rnd);
    const what = (cond.poem >= 0 ? PEN_POEM_KINDS[cond.poem] + "裡" : "") + (cond.want ? "有「" + cond.want + "」" : "符合條件") + "的名字";
    if (res.entries.length === 0) {
      return stop(cond.poem >= 0 ? what + "找不到，換一個字或換一種出處試試。" : "這個字沒有適合的名字，換一個試試。", cond.want ? "#want-char" : "");
    }
    const notices = [];
    if (res.entries.some((e) => e.miss.length > 0)) notices.push(MISS_NOTICE);
    if (res.entries.length < PEN_SIZE) notices.push(what + "只找到 " + res.entries.length + " 個。");
    return { res, notices, isPrivate: cond.surname !== "" };
  }

  // ---------- 卡片 ----------

  function styleNames(bits) {
    return PEN_STYLES.filter((_, i) => bits & (1 << i));
  }

  function tagsOf(e) {
    if (e.src === "poem") return [PEN_POEM_KINDS[e.kind]]; // 詩詞只標出處，不標風格
    return styleNames(e.styles);
  }

  // 候選物件：會被收藏（localStorage）序列化，不能放由來、本名、變化方式。
  // 從本名變化的風格標籤也不放進來（會透露用了哪種寫法），畫面上的標籤改從 originByName 拿。
  // pinyin 欄位放注音，收藏抽屜（js/shared.js 的 renderFavoriteCard）會顯示它。
  function buildCandidate(e) {
    return {
      id: TOOL + "-" + e.name,
      tool: TOOL,
      fullName: e.name,
      name: e.name,
      pinyin: e.z.every(Boolean) ? e.z.join(" ") : "",
      meaningSummary: e.lines.length ? e.lines.join("\n") : "（這些字還沒有收錄字義）",
      matchedTags: tagsOf(e),
    };
  }

  function el(tag, cls, text) {
    const x = document.createElement(tag);
    if (cls) x.className = cls;
    if (text !== undefined) x.textContent = text;
    return x;
  }

  // 名字、讀音專用：瀏覽器翻譯頁面時維持原樣（translate="no"）
  function keep(x) {
    x.translate = false;
    return x;
  }

  function actionBtn(text, onClick) {
    const b = el("button", "icon-btn", text);
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
  }

  // miss（沒符合的條件）、origin（由來）只有結果區的卡片會有。
  function renderCard(c, miss, origin) {
    const card = el("div", "candidate-card");
    card.appendChild(keep(el("div", "candidate-name", c.fullName)));
    if (c.pinyin) card.appendChild(keep(el("div", "candidate-pinyin", c.pinyin)));
    const meaning = el("div", "candidate-meaning");
    const lines = c.meaningSummary.split("\n");
    if (origin) lines.unshift(origin.text + (origin.hint ? "（熟人容易認出來）" : ""));
    lines.forEach((line, i) => {
      if (i > 0) meaning.appendChild(document.createElement("br"));
      meaning.appendChild(document.createTextNode(line));
    });
    card.appendChild(meaning);
    const styleTags = c.matchedTags.concat(origin ? origin.tags : []);
    if (styleTags.length > 0 || miss.length > 0) {
      const tags = el("div", "candidate-tags");
      styleTags.forEach((t) => tags.appendChild(el("span", "candidate-tag", t)));
      miss.forEach((m) => tags.appendChild(el("span", "candidate-tag candidate-tag-letter-miss", MISS_LABELS[m])));
      card.appendChild(tags);
    }
    const actions = el("div", "candidate-actions");
    actions.appendChild(actionBtn("複製", () => NG.copyText(c.fullName)));
    const isFav = NG.isFavorited(TOOL, c.id);
    const fav = actionBtn(isFav ? "已收藏" : "收藏", () => {
      NG.toggleFavoriteWithToast(TOOL, c, fav);
      NG.refreshFavorites(); // 會同步所有帶 data-fav-id 的按鈕
    });
    fav.dataset.favId = c.id;
    fav.classList.toggle("favorited", isFav);
    actions.appendChild(fav);
    actions.appendChild(actionBtn("分享", () => {
      NG.copyText(NG.buildShareUrl({ name: c.name }), "分享連結已複製，貼給朋友就能看到「" + c.fullName + "」");
    }));
    // 用按鈕開新分頁，不用連結標籤（規格第七節 7.2）
    actions.appendChild(actionBtn("查查有沒有人用", () => {
      window.open("https://www.google.com/search?q=" + encodeURIComponent("\"" + c.fullName + "\""), "_blank", "noopener,noreferrer");
    }));
    card.appendChild(actions);
    return card;
  }

  function renderResults() {
    const grid = $("#candidate-grid");
    grid.textContent = "";
    lastCandidates.forEach((c, i) => grid.appendChild(renderCard(c, lastEntries[i].miss, originByName.get(c.name))));
    $("#result-title").textContent = "為你找到的 " + lastCandidates.length + " 個筆名";
    $("#btn-share-all").textContent = "分享全部 " + lastCandidates.length + " 個筆名";
    const box = $("#result-notice");
    box.textContent = "";
    lastNotices.forEach((t) => box.appendChild(el("p", "", t)));
    box.hidden = lastNotices.length === 0;
  }

  function renderShared(entries) {
    $("#shared-section h2").textContent = entries.length > 1 ? "有人跟你分享了這 " + entries.length + " 個筆名" : "有人跟你分享了這個筆名";
    const grid = $("#shared-candidate-grid");
    grid.textContent = "";
    entries.forEach((e) => grid.appendChild(renderCard(buildCandidate(e), [], null)));
  }

  init();
})();
