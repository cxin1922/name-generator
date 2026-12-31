/*
  英文名轉中文名工具邏輯（/en/chinese-name-generator/）。
  規格：docs/specs/chinese-name-design.md（取名規則在第三節，畫面在第四節，隱私在第七節）。
  演算法的標準答案是 docs/research/chinese-name-tool/scripts/run.py 與 sound.py，改規則時兩邊要一起改，
  再跑 scripts/test_chinese_name.js 對照。資料由 scripts/build_cn_names.py 產生。
  CN-CORE 區塊不碰網頁，測試會抽出來在 Node 執行。

  隱私（改這支檔案前先看）：英文姓名、近似音節、是否估音、哪裡像本名、對到的意思，只放在輸入框與記憶體，
  不進 sessionStorage、localStorage、網址、分享連結、收藏與主控台。候選物件（收藏會整筆存起來的那個）只由中文名查出來，
  哪裡像與對到的意思另外放在 whyByName。資料按下按鈕才載入，而且整份載入，不依輸入分段。
*/

// ===== CN-CORE:START（不碰 DOM，scripts/test_chinese_name.js 會抽出這段在 Node 執行） =====

const CN_SIZE = 3;
const CN_STRONG = "Strong & brave";
const CN_FILES = {
  english: "char-english.json", simplified: "char-simplified.json", famous: "famous-names.json", chars: "cn-name-chars.json",
  surnames: "cn-name-surnames.json", given: "cn-name-given.json", sounds: "cn-name-sounds.json", avoid: "cn-name-avoid.json",
  hints: "cn-syllable-hints.json", baby: "baby-extra.json", surnameAvoid: "surname-avoid.json", penExclude: "pen-exclude.json",
};
const CN_VOWELS = new Set("AA AE AH AO AW AY EH ER EY IH IY OW OY UH UW".split(" "));

// ---------- 英文名的近似音節：字典沒有的名字才依拼字估音（移植 sound.py 與 zh_sound.py） ----------

const createCnGuess = function () {
  const words = (s) => s.split(" ");
  const TABLE = new Set(words("a ai an ang ao zha cha zhai chai zhan chan zhang chang zhao chao zhe che zhei zhen chen zheng cheng ji qi jia qia jiang qiang jiao qiao jie " +
    "qie jian qian zhi chi jin qin jing qing jiu qiu jiong qiong zhuo chuo zhou chou zhu chu zhua chua zhuai chuai zhuan chuan zhuang chuang zhui " +
    "chui zhun chun zhong chong ju qu juan quan jue que jun qun e ei en er fa fan fang fei fen feng fo fou fu ha hai han hang hao hei hen heng he " +
    "hou xi xia xiang xiao xie xian xin xing xiu xiong xu xuan xue xun hu hua huai huan huang hui hun hong huo yi ran rang rao re ren reng ri ruo " +
    "rou ru ruan rui run rong ga ka gai kai gan kan gang kang gao kao gei gen ken geng keng ge ke gou kou gu ku gua kua guai kuai guan kuan guang " +
    "kuang gui kui gun kun gong kong guo kuo la lai lan lang lao le lei leng li lia liang liao lie lian lin ling liu lo luo lou lu luan lun long " +
    "lü lüe lün ma mai man mang mao me mei men meng mi miao mie mian min ming miu mo mou mu na nai nan nang nao ne nei nen neng ni nia niang niao " +
    "nie nian nin ning niu nuo nou nu nuan nun nong nü nüe ou ba pa bai pai ban pan bang pang bao pao bei pei ben pen beng peng bi pi biao piao " +
    "bie pie bian pian bin pin bing ping bo po pou bu pu sa sai san sang sao se sei sen seng sha shai shan shang shao she shei shen sheng shi " +
    "shou shu shua shuai shuan shuang shui shun shong shuo suo sou si su suan sui sun song da ta dai tai dan tan dang tang dao tao de te dei den " +
    "deng teng di ti diang diao tiao die tie dian tian ding ting diu duo tuo dou tou za ca zai cai zan can zang cang zao cao ze ce zei zen cen " +
    "zeng ceng zuo cuo zou cou zu cu zuan cuan zui cui zun cun zong cong du tu duan tuan dui tui dun tun dong tong zi ci wa wai wan wang wei wen " +
    "weng wo wu ya yan yang yao ye yin ying you yong yu yuan yue yun"));
  const LABIAL = new Set(["B", "P", "M", "F", "V", "W"]);
  const PALATAL = new Set(["SH", "CH", "JH", "ZH"]);
  // 子音單獨成音節時用的音節
  const SINGLE = {
    T: "te", D: "de", K: "ke", G: "ge", P: "pu", B: "bu", F: "fu", V: "fu", S: "si", Z: "si", TH: "si", DH: "de", SH: "xi", ZH: "ri",
    CH: "qi", JH: "qi", M: "mu", N: "en", NG: "en", L: "er", R: "er", W: "wu", Y: "yi", HH: "",
  };
  // 子音當聲母時的拼音；第二個用在 i、ü 開頭的韻母前
  const INITIAL = {
    B: ["b", "b"], P: ["p", "p"], D: ["d", "d"], T: ["t", "t"], G: ["g", "j"], K: ["k", "q"], M: ["m", "m"], N: ["n", "n"],
    L: ["l", "l"], R: ["l", "l"], F: ["f", "f"], V: ["f", "f"], W: ["w", "w"], HH: ["h", "x"], Y: ["y", "y"], S: ["s", "x"],
    Z: ["z", "x"], TH: ["s", "x"], DH: ["d", "d"], SH: ["sh", "x"], CH: ["ch", "q"], JH: ["zh", "j"], ZH: ["r", "r"], NG: ["n", "n"],
  };
  const RARE = new Set(words("den dei sei shei diang shong lo nia lia kei zhei nen cen zen nou pou fou lüe lün nüe re me"));
  const NASAL = {
    "AA N": "an", "AA M": "an", "AA NG": "ang", "AE N": "an", "AE M": "an", "AE NG": "ang", "AO N": "ang", "AO NG": "ang", "AW N": "ang",
    "EH N": "en", "EH M": "en", "EH NG": "eng", "IH N": "in", "IH M": "in", "IH NG": "ing", "IY N": "in", "IY M": "in", "IY NG": "ing",
    "UW N": "un", "UH N": "un",
  };
  const NASAL_ALT = {
    an: ["an", "en"], en: ["en", "eng", "an"], in: ["in", "ing", "en"], ing: ["ing", "eng"], ang: ["ang", "eng"], eng: ["eng", "ang"], un: ["un", "en"],
  };
  const Y_MEDIAL = {
    a: "ia", e: "ie", ai: "ia", ei: "ie", an: "ian", en: "ian", ang: "iang", eng: "iang", u: "iu", ou: "iu", uo: "iao", ao: "iao", o: "iao",
    i: "i", in: "in", ing: "ing",
  };
  const ZERO = {
    i: "yi", in: "yin", ing: "ying", ia: "ya", ie: "ye", ian: "yan", iang: "yang", iao: "yao", iu: "you", u: "wu", uo: "wo", un: "wen", o: "ou",
  };
  const AFTER_Y = {
    a: "ya", e: "ye", ai: "ya", ei: "ye", an: "yan", en: "yan", ang: "yang", eng: "ying", i: "yi", in: "yin", ing: "ying", u: "you", ou: "you",
    uo: "you", o: "you", ao: "yao", er: "ye",
  };
  const AFTER_W = { i: "wei", in: "wen", ing: "weng", e: "wo", u: "wu", ou: "wo", uo: "wo", o: "wo", un: "wen", eng: "weng", ie: "wei" };
  // 每個音素常見的拼法，用來找出音節來自哪些字母
  const SPELL = {};
  Object.entries({
    AA: "a o ah au aa ar", AE: "a ai", AH: "a e i o u y ia ou ea eo ah ie", AO: "o a au aw oa ough oo ou", AW: "ou ow au", AY: "i y ie ai ay igh ei uy ey eye",
    EH: "e a ea ai ay ae", ER: "er ir ur or ar re yr our ear r", EY: "a ai ay ei ey ea ae e", IH: "i e y ee a ie", IY: "ee ea i y e ie ey ei",
    OW: "o ow oa oe ough eau", OY: "oi oy", UH: "oo u ou", UW: "u oo ou ew ue ui o", B: "b bb", CH: "ch tch t c cc", D: "d dd ed", DH: "th", F: "f ff ph",
    G: "g gg gh gu", HH: "h wh j", JH: "j g dg ge dge d gg", K: "c k ck ch cc q qu cqu kh x", L: "l ll le", M: "m mm mb mn", N: "n nn kn gn ne", NG: "ng n",
    P: "p pp", R: "r rr wr rh re", S: "s ss c sc ce z x ps se", SH: "sh ch s ss t c sch x", T: "t tt th ed pt te", TH: "th", V: "v f ph w vv ve bh mh",
    W: "w u wh o", Y: "y i j u ll", Z: "z s zz x se", ZH: "s z g j ge",
  }).forEach(([k, v]) => { SPELL[k] = new Set(words(v)); });
  const RULES = words("tch=CH sch=SH ough=OW augh=AO eigh=EY igh=AY dge=JH chr=K,R sh=SH ch=CH ph=F th=TH wh=W ck=K gh=G kn=N wr=R rh=R qu=K,W ng=NG " +
    "ee=IY ea=IY ie=IY ey=IY ei=AY ai=EY ay=EY au=AO aw=AO oa=OW ow=OW ou=UW oo=UW oy=OY oi=OY ew=UW ue=UW ui=UW eu=UW ae=EY oe=OW " +
    "ya=Y,AA yo=Y,OW yu=Y,UW ye=Y,EH ia=IY,AH io=IY,OW").map((x) => x.split("="));
  const LETTER = { b: "B", d: "D", f: "F", h: "HH", j: "JH", k: "K", l: "L", m: "M", n: "N", p: "P", q: "K", r: "R", s: "S", t: "T", v: "V", w: "W", y: "Y", z: "Z" };

  // 拼字 -> 音素（母音後面的 1、0 是重音）
  function phones(w) {
    const word = w.length > 3 ? w.replace(/(.)\1/g, "$1") : w;
    const n = word.length;
    const vowel = (c) => c !== undefined && c !== "" && "aeiou".includes(c);
    const vowelY = (c) => c !== undefined && c !== "" && "aeiouy".includes(c);
    const out = [];
    let i = 0;
    while (i < n) {
      const c = word[i];
      const r = word.slice(i);
      const nx = word[i + 1] || "";
      if (i === n - 1 && c === "e" && n > 3 && !vowelY(word[i - 1])) break;
      const hit = RULES.find(([a]) => r.startsWith(a) && !(a[0] === "y" && i > 0 && !vowel(word[i - 1])));
      if (hit) {
        out.push(...hit[1].split(","));
        i += hit[0].length;
        continue;
      }
      if (vowel(c) || (c === "y" && i > 0)) {
        const magic = r.length === 3 && r[2] === "e" && !vowelY(r[1]);
        if (nx === "r" && (r.length === 2 || !vowelY(r[2])) && c !== "y") {
          out.push(...({ a: ["AA", "R"], o: ["AO", "R"] }[c] || ["ER"]));
          i += 2;
          continue;
        }
        if (i === n - 1) out.push({ a: "AH", i: "IY", o: "OW", u: "UW", y: "IY", e: "IY" }[c]);
        else if (magic) out.push({ a: "EY", e: "IY", i: "AY", o: "OW", u: "UW", y: "AY" }[c]);
        else out.push({ a: "AA", e: "EH", i: "IH", o: nx && r.length > 2 && vowel(r[2]) ? "OW" : "AA", u: "UW", y: "IH" }[c]);
      } else if (c === "c") out.push(nx && "eiy".includes(nx) ? "S" : "K");
      else if (c === "g") out.push(nx && "eiy".includes(nx) ? "JH" : "G");
      else if (c === "x") out.push(...(i === 0 ? ["Z"] : ["K", "S"]));
      else out.push(LETTER[c]);
      i += 1;
    }
    if (out.length && !out.some((x) => CN_VOWELS.has(x))) out.push("AH");
    let first = true;
    return out.map((x) => {
      if (!CN_VOWELS.has(x)) return x;
      const stress = first ? "1" : "0";
      first = false;
      return x + stress;
    });
  }

  // 每個音素對應到名字裡的哪幾個字母（最小成本對齊）
  function align(phs, w) {
    const n = phs.length;
    const m = w.length;
    const cost = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(99));
    const back = Array.from({ length: n + 1 }, () => new Array(m + 1));
    cost[0][0] = 0;
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= m; j++) {
        const c = cost[i][j];
        if (c >= 99) continue;
        if (j < m && c + 1 < cost[i][j + 1]) { cost[i][j + 1] = c + 1; back[i][j + 1] = [i, j, ""]; }
        if (i >= n) continue;
        if (c + 1.5 < cost[i + 1][j]) { cost[i + 1][j] = c + 1.5; back[i + 1][j] = [i, j, ""]; }
        for (let len = 1; len <= 4 && j + len <= m; len++) {
          const x = w.slice(j, j + len);
          const k = c + (SPELL[phs[i]].has(x) ? 0.01 : 2.2 * len);
          if (k < cost[i + 1][j + len]) { cost[i + 1][j + len] = k; back[i + 1][j + len] = [i, j, x]; }
        }
      }
    }
    const out = new Array(n).fill("");
    let i = n;
    let j = m;
    while (i !== 0 || j !== 0) {
      if (!back[i][j]) break; // 名字太長、成本超過上限時對不到，字母留空
      const [a, b, x] = back[i][j];
      if (a < i) out[a] = x;
      i = a;
      j = b;
    }
    return out;
  }

  // 拼字裡的母音字母群依序對到音標的母音，對不齊就不用
  function vowelHints(word, count) {
    const groups = [];
    let cur = "";
    for (let i = 0; i < word.length; i++) {
      const c = word[i];
      if ("aeiou".includes(c) || (c === "y" && i > 0 && !(i + 1 < word.length && "aeiou".includes(word[i + 1])))) cur += c;
      else if (cur) { groups.push(cur); cur = ""; }
    }
    if (cur) groups.push(cur);
    if (groups.length === count) return groups;
    if (word.endsWith("e") && word.length > 2 && !"aeiouy".includes(word[word.length - 2]) && groups.length - 1 === count) return groups.slice(0, -1);
    return null;
  }

  function rimes(vowel, stress, onset, nasal, final) {
    if (nasal) {
      const r = vowel === "AH" ? (nasal === "NG" ? (stress ? "ang" : "eng") : (stress ? "an" : "en")) : NASAL[vowel + " " + nasal];
      if (r) return [NASAL_ALT[r], true];
    }
    const none = onset === null;
    if (vowel === "AA") return [["a"], false];
    if (vowel === "AE") return [none ? ["ai", "a"] : ["a"], false];
    if (vowel === "AH") return [stress || final ? ["a"] : ["e", "a"], false];
    if (vowel === "AO" || vowel === "AW") return [["ao", "uo"], false];
    if (vowel === "AY") return [["ai"], false];
    if (vowel === "EH" || vowel === "EY") {
      if (none) return [["ai", "ei"], false];
      if (PALATAL.has(onset)) return [["ie", "ai"], false];
      return [LABIAL.has(onset) || onset === "N" || onset === "L" ? ["ei", "ai"] : ["ai", "ei"], false];
    }
    if (vowel === "ER") return [none ? ["er"] : ["e", "o", "u"], false];
    if (vowel === "IH" || vowel === "IY") return [["i"], false];
    if (vowel === "OW" || vowel === "OY") {
      if (none) return [["ou", "ao"], false];
      if (onset === "JH") return [["iao"], false];
      return [LABIAL.has(onset) ? ["o", "uo"] : ["uo", "ou", "o"], false];
    }
    return [["u", "ou"], false]; // UH、UW
  }

  function spell(initial, rime) {
    if (initial === "") return ZERO[rime] || rime;
    if (initial === "y") return AFTER_Y[rime] || "y" + rime;
    if (initial === "w") return AFTER_W[rime] || "w" + rime;
    return initial + rime;
  }

  // 回傳 [音節, 有沒有用掉鼻音韻尾]
  function syllable(onset, onsetY, vowel, stress, nasal, final, o) {
    const opt = o || {};
    let [cand, used] = rimes(vowel, stress, onset, nasal, final);
    const hint = opt.hint;
    if (hint && hint.length === 1 && vowel === "AH" && !stress && onset !== null && !PALATAL.has(onset)) {
      if (used) {
        if ("iy".includes(hint)) cand = ["in", "ing", "en"];
      } else if (hint === "a") cand = ["a"];
      else if (hint === "o" && !["G", "K", "HH"].includes(onset)) cand = LABIAL.has(onset) ? ["o", "uo"] : ["uo", "o"];
      else if ("iy".includes(hint)) cand = ["i"];
      else if (hint === "u") cand = ["u"];
    }
    if ((onset === "F" || onset === "V") && vowel === "AH" && !stress && !used && hint === "e" && cand[0] === "e") cand = ["u"];
    if (opt.beforeR && vowel === "AO" && onset !== null && !used) {
      if (onset === "JH") cand = ["iao"];
      else if (["G", "K", "HH"].includes(onset)) cand = ["e", "uo"];
      else cand = ["uo", "o", "ao"];
    }
    if (onset === null && opt.aeNasal) cand = ["an"];
    if (onset === null && opt.wordInitial && vowel === "AH" && !stress && !used) cand = ["a"];
    if (opt.firstO && vowel === "AA" && onset !== null && !used) cand = ["uo", "o", "ao"];
    if (onset === null && opt.oHint && (vowel === "AA" || vowel === "AO" || (vowel === "OW" && !stress))) cand = ["ao"];
    if (onset === null && opt.hiatus && (cand[0] === "a" || cand[0] === "e")) return ["ya", false];
    if (PALATAL.has(onset) && cand[0] === "e") cand = ["ie"].concat(cand);
    if (onset === "JH" && cand[0] === "a") cand = ["ia"].concat(cand);
    if (onsetY) cand = cand.map((r) => Y_MEDIAL[r] || r);
    for (const rime of cand.concat(["e", "o", "u", "a", "i"])) {
      let s;
      if (onset === null) s = spell("", rime);
      else if (onset === "R" && (vowel === "EY" || vowel === "EH") && !used) s = "rui";
      else if ((onset === "L" || onset === "R") && rime === "en") s = "lun";
      else if (onset === "JH" && rime === "iao") s = "qiao";
      else if (onset === "V") s = spell("ai".includes(rime[0]) || rime === "ei" ? "w" : "f", rime);
      else {
        let ini = "iü".includes(rime[0]) || rime === "ie" ? INITIAL[onset][1] : INITIAL[onset][0];
        if (onset === "JH" && rime[0] === "u") ini = "zh";
        s = spell(ini, rime);
        if (!TABLE.has(s) && (ini === "f" || ini === "w") && rime === "i") s = ini + "ei";
      }
      if (TABLE.has(s) && !RARE.has(s)) return [s, used];
    }
    const s = spell("", cand[0]);
    return [TABLE.has(s) ? s : "e", used];
  }

  // 音素 -> 音節。每個音節記下聲母 on、母音 v 與 args；只是補上去的 yi、ya 沒有這些
  function convert(phs, word) {
    const seq = phs.map((p) => [p.replace(/\d/, ""), /\d$/.test(p) ? p.slice(-1) : null]);
    const at = [];
    seq.forEach(([p], i) => { if (CN_VOWELS.has(p)) at.push(i); });
    const result = [];
    const single = (c) => { if (SINGLE[c]) result.push({ t: SINGLE[c], on: c, v: null }); };
    if (at.length === 0) {
      seq.forEach(([p]) => single(p));
      return result;
    }
    const firstVowel = Array.from(word).find((c) => "aeiouy".includes(c)) || "";
    const hints = word ? vowelHints(word, at.length) : null;
    let pos = 0;
    at.forEach((vi, k) => {
      const cons = seq.slice(pos, vi).map((x) => x[0]);
      let onset = null;
      let onsetY = false;
      if (cons.length) {
        let extra = cons.slice(0, -1);
        onset = cons[cons.length - 1];
        if (cons.length >= 2 && onset === "Y") {
          onset = cons[cons.length - 2];
          onsetY = true;
          extra = cons.slice(0, -2);
        }
        extra.forEach((c) => { if (!(c === "R" && result.length)) single(c); });
      }
      if (onset === "HH" && onsetY) onset = "Y";
      const prevEnd = k > 0 ? at[k - 1] + 1 : -1;
      const vowel = seq[vi][0];
      const stressed = seq[vi][1] === "1" || seq[vi][1] === "2";
      const last = k + 1 === at.length;
      const next = last ? seq.length : at[k + 1];
      const between = seq.slice(vi + 1, next).map((x) => x[0]);
      let coda = [];
      if (last) { coda = between; pos = next; }
      else if (between.length >= 2 && between[between.length - 1] === "Y") { coda = between.slice(0, -2); pos = next - 2; }
      else if (between.length) { coda = between.slice(0, -1); pos = next - 1; }
      else pos = next;
      const isNasal = (c) => c === "N" || c === "M" || c === "NG";
      let nasal = isNasal(coda[0]) ? coda[0] : null;
      if (coda[0] === "R") nasal = isNasal(coda[1]) && (vowel === "AA" || vowel === "AO") ? coda[1] : null;
      const final = last && coda.length === 0;
      const put = (r, args) => { if (r) result.push({ t: r, on: args[0], v: args[2], args }); };
      let merged = false;
      if (onsetY && !(vowel === "AH" && !stressed)) {
        const trial = syllable(onset, true, vowel, stressed, nasal, final)[0];
        merged = INITIAL[onset][1] + "iu" === trial || trial.endsWith("iu");
      }
      let used = false;
      if (onsetY && !nasal && !merged) {
        put(syllable(onset, false, "IY", true, null, false)[0], [onset, false, "IY", true]);
        if (vowel === "AH" && !stressed) {
          if (final) result.push({ t: "ya" });
        } else {
          const r = syllable("Y", false, vowel, stressed, nasal, final);
          used = r[1];
          put(r[0], ["Y", false, vowel, stressed]);
        }
      } else {
        const r = syllable(onset, onsetY, vowel, stressed, nasal, final, {
          oHint: k === 0 && word.startsWith("o"),
          hiatus: onset === null && k > 0 && prevEnd === vi,
          aeNasal: k === 0 && vowel === "AE" && !nasal && (between[between.length - 1] === "N" || between[between.length - 1] === "M"),
          firstO: k === 0 && firstVowel === "o",
          wordInitial: k === 0,
          hint: hints ? hints[k] : null,
          beforeR: between[0] === "R",
        });
        used = r[1];
        put(r[0], [onset, onsetY, vowel, stressed]);
      }
      if (vowel === "OY") result.push({ t: "yi" });
      const rest = coda.slice();
      if (used) rest.splice(rest.indexOf(nasal), 1);
      rest.forEach((c) => { if (c !== "R") single(c); });
    });
    return result;
  }

  // ER 後面接母音時拆開（Zachary 的「瑞、利」）
  function splitEr(phs) {
    const out = [];
    phs.forEach((p, i) => {
      if (p.slice(0, 2) === "ER" && i + 1 < phs.length && CN_VOWELS.has(phs[i + 1].slice(0, 2))) out.push("AH" + p.slice(2), "R");
      else out.push(p);
    });
    return out;
  }

  /** w：只有 a 到 z 的名字。每個音節：t 音節、alt 其他寫法、on 聲母音素、letters 整個音節的字母、onl 開頭音的字母、w 權重、n 第幾個、v 母音 */
  return function guess(w) {
    const phs = splitEr(phones(w));
    const pl = phs.map((p) => p.replace(/\d/g, ""));
    const al = align(pl, w);
    const out = [];
    let ptr = 0;
    const find = (from, ok) => { for (let k = from; k < pl.length; k++) if (ok(pl[k])) return k; return -1; };
    convert(phs, w).forEach((s) => {
      if (s.on === undefined) {
        if (out.length) out.push({ t: s.t, alt: [], on: "", letters: ptr ? al[ptr - 1] : "", onl: "", w: 0.7, n: out.length + 1, v: "AH" });
        return;
      }
      const want = s.on || s.v;
      let j = find(ptr, (p) => p === want);
      if (j < 0 && s.on === "Y") j = find(ptr, (p) => p === "Y" || p === "HH");
      if (j < 0) j = Math.min(ptr, pl.length - 1);
      const alt = [];
      let onl;
      let letters;
      if (s.v) {
        let v = find(j, (p) => CN_VOWELS.has(p));
        if (v < 0) v = j;
        onl = s.on && pl[j] === s.on ? al[j] : "";
        letters = al.slice(j, v + 1).join("");
        ptr = v + 1;
        const nasal = pl[v + 1];
        if ((nasal === "N" || nasal === "M" || nasal === "NG") && !/ng?$/.test(s.t)) {
          const t = syllable(s.args[0], s.args[1], s.args[2], s.args[3], nasal, false)[0];
          if (/ng?$/.test(t) && t !== s.t) alt.push(t + ":" + letters + al[v + 1]);
        } else if (/ng?$/.test(s.t) && v + 1 < pl.length) letters += al[v + 1];
      } else {
        onl = letters = al[j];
        ptr = j + 1;
      }
      if (s.on === "R") {
        const r = s.t[0] === "l" ? "r" + s.t.slice(1) : s.t;
        const more = new Set([r]);
        if (s.v === "EY" || s.v === "EH") { more.add("rui"); more.add("ruan"); }
        Array.from(more).sort().forEach((x) => { if (TABLE.has(x) && x !== s.t) alt.push(x + ":" + letters); });
      }
      out.push({ t: s.t, alt, on: s.on || "", letters, onl, w: s.v ? 1 : 0.5, n: out.length + 1, v: s.v || "" });
    });
    return out;
  };
};

/** data：各 JSON 的內容，鍵名見 CN_FILES */
function createCnCore(data) {
  const guess = createCnGuess();
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const MEANINGS = data.chars.meanings;

  // ---------- 資料整理 ----------

  const TONES = "\u0304\u0301\u030c\u0300";
  const toneOf = (p) => { for (const c of p.normalize("NFD")) if (TONES.includes(c)) return TONES.indexOf(c) + 1; return 5; };
  const baseOf = (p) => Array.from(p.normalize("NFD")).filter((c) => !TONES.includes(c)).join("").normalize("NFC");
  const initialOf = (p) => /^(zh|ch|sh|[bpmfdtnlgkhjqxrzcsyw]?)/.exec(baseOf(p))[0];
  const two = (r) => (Array.isArray(r) ? r : [r, r]);
  const other = data.baby.avoidNames.otherReadings;
  const charReadings = data.surnameAvoid.charReadings;

  function entry(c, x, isSurname) {
    const rd = two(x.r);
    const all = new Set(rd);
    [other, charReadings].forEach((d) => { if (!isSurname && own(d, c)) all.add(d[c]); });
    return {
      c,
      en: isSurname ? x.label : data.english.chars[c],
      simp: own(data.simplified.chars, c) ? data.simplified.chars[c] : c,
      rd,
      base: rd.map(baseOf),
      tone: rd.map(toneOf),
      ini: rd.map(initialOf),
      all: Array.from(all, (r) => [r, baseOf(r)]),
      zy: x.z.replace(/[ˊˇˋ˙]/g, ""),
      strokes: x.s,
      means: (x.m || []).map((i) => MEANINGS[i]),
      less: !!x.less,
      only: !!x.only,
    };
  }
  const chars = new Map(Object.entries(data.chars.chars).map(([c, x]) => [c, entry(c, x, false)]));
  const surnames = new Map(Object.entries(data.surnames.surnames).map(([c, x]) => [c, entry(c, x, true)]));
  const rank = Array.from(surnames.keys());
  const COMMON = Array.from(data.surnames.common);
  const pairs = new Map();
  Object.entries(data.given.given).forEach(([k, text]) => {
    for (let i = 0; i < text.length; i += 2) pairs.set(text.slice(i, i + 2), { pg: k[0], q: k[1] === "A" ? 0 : 1 });
  });
  const famous = new Set();
  Object.values(data.famous.names).forEach((list) => list.forEach((x) => famous.add(x.split("|").pop())));
  const lists = (d) => new Map(Object.entries(d).map(([k, v]) => [k, new Set(v.split(","))]));
  const av = data.avoid;
  const avSur = lists(av.surname);
  const avSur0 = lists(av.surnameToneless);
  const avGiven = new Set(av.given);
  const avNames = new Set(av.givenNames);
  const avGiven0 = new Set(av.givenToneless);
  const avAllow = new Set(av.allow);
  const avFull = new Set(av.full);
  const avFull0 = new Set(av.fullToneless);
  const avTranslit = new Set(av.translit);
  const badSounds = new Set(data.baby.avoidNames.sounds);
  const px = data.penExclude;
  const pxSound = new Set(px.sound);
  const pxExact = new Set(px.exact);
  const triples = new Map(Object.entries(data.surnameAvoid.triples).map(([k, v]) => [k, new Set(v.split(","))]));
  const exceptions = data.sounds.exceptions;
  const names = data.sounds.names;

  // ---------- 英文名的音節 ----------

  const TRANSLATE = { ø: "o", ß: "ss", æ: "ae", œ: "oe", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i" };
  function clean(s) {
    return s.toLowerCase().replace(/[øßæœłđðþı]/g, (c) => TRANSLATE[c]).normalize("NFD").replace(/[^a-z]/g, "");
  }

  /** 回傳 { syl, guessed }。guessed：查不到，依拼字推測 */
  function sounds(name) {
    const w = clean(name);
    if (!w) return { syl: [], guessed: false };
    if (!own(names, w)) return { syl: guess(w), guessed: true };
    const syl = names[w].split("/").map((x, i) => {
      const f = x.split(",");
      const get = (k) => f[k] || "";
      return { t: f[0], letters: get(1), onl: get(2), on: get(3), v: get(4), w: { "": 1, 1: 0.5, 2: 0.7 }[get(5)], alt: f.slice(6).filter(Boolean), n: i + 1 };
    });
    return { syl, guessed: false };
  }

  // ---------- 像不像（initialScore、rimeScore 沿用 js/english-name.js） ----------

  function splitPinyin(text) {
    const b = text.replace(/v/g, "ü");
    let r = b.slice(1);
    if (b[0] === "y") {
      if (r[0] === "u") return ["", "ü" + r.slice(1)];
      if (r[0] === "i") return ["", r];
      return ["", { ou: "iu", ong: "iong" }[r] || "i" + r];
    }
    if (b[0] === "w") return ["", { u: "u", ei: "ui", en: "un", eng: "ueng" }[r] || "u" + r];
    const i = initialOf(b);
    r = b.slice(i.length);
    if (["j", "q", "x"].includes(i) && r[0] === "u") r = "ü" + r.slice(1);
    return [i, r];
  }
  function initialScore(a, b) {
    const is = (x, y) => (a === x && b === y) || (a === y && b === x);
    if (a === b || is("j", "zh")) return 1;
    const g = ["j", "zh", "q", "ch"];
    return (g.includes(a) && g.includes(b)) || is("s", "sh") ? 0.8 : 0;
  }
  function coreRime(rime) {
    const fixed = { in: "in", ing: "in", ün: "ün", iong: "on", ong: "on", i: "i", ü: "ü" };
    if (own(fixed, rime)) return fixed[rime];
    let r = { ui: "uei", iu: "iou", un: "uen" }[rime] || rime;
    if (r.length > 1 && "iuü".includes(r[0])) r = r.slice(1);
    if (r.endsWith("ng")) r = r.slice(0, -1);
    return { o: "e", ou: "o" }[r] || r;
  }
  const APICAL = new Set(["zh", "ch", "sh", "r", "z", "c", "s"]);
  function rimeScore(x, y, ix, iy) {
    const a = APICAL.has(ix) && x === "i" ? "-i" : x;
    const b = APICAL.has(iy) && y === "i" ? "-i" : y;
    if (a === b) return 1;
    if ((a === "-i" && b === "e") || (a === "e" && b === "-i")) return 0.6;
    if (a === "-i" || b === "-i") return 0;
    const high = (r) => r === "i" || r === "ü";
    return coreRime(a) === coreRime(b) || (high(a) && high(b)) || a.replace(/ü/g, "u") === b.replace(/ü/g, "u") ? 0.6 : 0;
  }
  // 拼音 p 對英文音節 t：2 很像、1 只有開頭像、0 不像
  function level(p, t, on, v) {
    const [ip, rp] = splitPinyin(p);
    const [it, rt] = splitPinyin(t);
    if (on === "R" && ip === "r") return it === "r" && rimeScore(rp, rt, ip, it) >= 0.6 ? 2 : 1; // 站內把英文 r 當 l，這裡另認 r 開頭的字
    if (initialScore(ip, it) < 0.8) return 0;
    if (ip === "" && it === "") {
      if (t === "ya" && on !== "Y") return p === "ya" ? 2 : 0; // 字尾的 a 只認「雅、亞」
      if (["EH", "EY", "IH"].includes(v) && p === "an") return 0; // e 的音不說成像「安」
      if (t === "yi") return rp === "i" ? 2 : rp === "in" || rp === "ing" ? 1 : 0;
      if (rp[0] !== rt[0]) return (t === "a" || t === "an") && p === "ya" ? 1 : 0;
    }
    return rimeScore(rp, rt, ip, it) >= 0.6 ? 2 : 1;
  }
  // 這個字對得上的每個音節：{ lv 程度, n 第幾個, letters 字母, w 權重, x 音節, t 對上的寫法, full 整個音節的字母 }；後三個只給說明用
  function matches(info, syls) {
    const out = [];
    syls.forEach((x) => {
      if (x.t === "er") return;
      let best = 0;
      let letters = "";
      let hit = "";
      new Set(info.base).forEach((p) => {
        [x.t + ":" + x.letters].concat(x.alt).forEach((v) => {
          const [t, let_] = v.split(":");
          const lv = level(p, t, x.on, x.v);
          if (lv > best) { best = lv; letters = let_; hit = t; }
        });
      });
      if (!best) return;
      if (x.w < 1 && x.on === "N") best = 1;
      if (best === 1 && x.onl) letters = x.onl;
      letters = letters || x.letters;
      const full = letters;
      if (x.n === 1) letters = letters.slice(0, 1).toUpperCase() + letters.slice(1);
      out.push({ lv: best, n: x.n, letters, w: x.w, x, t: hit, full });
    });
    return out;
  }

  // ---------- 防擋 ----------

  // 回傳擋下的理由（只給測試看），可以用就回傳空字串。s 是中文姓，沒有姓就是空字串。
  function check(s, g) {
    const sur = s ? surnames.get(s) : null;
    const [a, b] = [chars.get(g[0]), chars.get(g[1])];
    if (g[0] === g[1] || (s && g.includes(s))) return "疊字";
    const simp = a.simp + b.simp;
    if (famous.has(simp) || (sur && famous.has(sur.simp + simp))) return "名人或虛構人物";
    const any = (fn) => a.all.some((x) => b.all.some((y) => fn(x, y)));
    if (any((x, y) => badSounds.has(x[0] + " " + y[0]))) return "不雅或負面諧音";
    if (avNames.has(g) || any((x, y) => avGiven.has(x[0] + " " + y[0]))) return "負面、好笑或商品同音";
    if (!avAllow.has(g) && any((x, y) => avGiven0.has(x[1] + " " + y[1]))) return "負面、好笑或商品同音";
    if (pxSound.has(a.zy + " " + b.zy) || px.contains.some((w) => (s + g).includes(w)) || pxExact.has(g)) return "不雅或負面諧音";
    if (avTranslit.has(g)) return "像音譯";
    if (s) {
      if (!sur || !avSur.has(s)) return "姓沒有諧音資料";
      const rs = new Set(sur.rd);
      const first = avSur.get(s);
      if (a.all.some((x) => first.has(x[0]) || rs.has(x[0]))) return "姓名諧音";
      const first0 = avSur0.get(s);
      if (first0 && a.all.some((x) => first0.has(x[1]))) return "姓名諧音（不計聲調）";
      if (sur.base.some((r) => any((x, y) => avFull0.has(r + " " + x[1] + " " + y[1])))) return "姓名諧音（不計聲調）";
      if (sur.rd.some((r) => triples.has(r) && any((x, y) => triples.get(r).has(x[0] + " " + y[0])))) return "姓名諧音";
      if (sur.rd.some((r) => any((x, y) => avFull.has(r + " " + x[0] + " " + y[0])))) return "姓名諧音";
      for (const [who, r] of px.surname) {
        if (who !== s) continue;
        if ((r.endsWith("＊") && g[0] === r[0]) || g === r || (r[0] >= "ㄅ" && r[0] <= "ㄩ" && a.zy === r.replace(/＊/g, ""))) return "姓名諧音";
      }
      for (const k of [0, 1]) {
        if (sur.tone[k] === a.tone[k] && a.tone[k] === b.tone[k]) return "拗口：三字同聲調";
        if (sur.ini[k] === a.ini[k] && a.ini[k] === b.ini[k]) return "拗口：三字同聲母";
        if (sur.base[k] === b.base[k]) return "拗口：姓和末字同音";
      }
    }
    for (const k of [0, 1]) if (a.base[k] === b.base[k]) return "拗口：兩字同音";
    return "";
  }
  const checked = new Map();
  function blocked(s, g) {
    const key = s + g;
    if (!checked.has(key)) checked.set(key, check(s, g));
    return checked.get(key);
  }

  // ---------- 姓 ----------

  // 英文姓能配的中文姓，依適合順序：對照表，再找開頭音相近的好用姓、中間音相近的好用姓，都沒有才用常見姓。
  // type：close、start、middle、rhyme、near、same（見 cn-name-surnames.json），none 是和他的姓無關的常見姓
  function surnamesFor(last) {
    const k = clean(last);
    if (own(data.surnames.english, k)) return data.surnames.english[k].map(([s, letters, type]) => ({ s, letters, type }));
    const { syl } = sounds(last);
    const c = [];
    for (let i = 0; i < Math.min(3, syl.length); i++) {
      surnames.forEach((info, s) => {
        if (info.less || info.only || !avSur.has(s)) return;
        if (s === "許" && (syl[i].on === "S" || syl[i].on === "Z")) return; // s、z 不說成像許
        const m = matches(info, [syl[i]])[0];
        if (m) c.push({ i, lv: m.lv, rank: rank.indexOf(s), s, letters: m.letters, type: i > 0 ? "middle" : m.lv === 2 ? "close" : "start" });
      });
      if (i === 0 && new Set(c.map((x) => x.s)).size >= 2) break;
      if (i > 0 && c.length) break;
    }
    c.sort((x, y) => x.i - y.i || y.lv - x.lv || x.rank - y.rank);
    const out = c.filter((x, i) => c.findIndex((y) => y.s === x.s) === i).slice(0, 3).map(({ s, letters, type }) => ({ s, letters, type }));
    return out.length ? out : COMMON.map((s) => ({ s, letters: "", type: "none" }));
  }

  // ---------- 排序與挑選 ----------

  // 用英文名算出的固定順序，讓同分的名字不要每次都是同一批
  function fnv(text) {
    let h = 2166136261;
    for (const b of new TextEncoder().encode(text)) h = Math.imul(h ^ b, 16777619) >>> 0;
    return h;
  }
  const hasMeaning = (c, mean, pg) => chars.get(c).means.includes(mean) || (mean === CN_STRONG && pg === "F" && data.chars.femaleStrong.includes(c));

  // 兩個字對到不同的音節，取總分最高的配法
  function pairScore(a, b) {
    const val = (m) => m.w * (m.lv === 1 ? 1 : 2) + (m.n === 1 ? 0.5 : 0);
    let best = { v: 0, x: null, y: null };
    a.concat([null]).forEach((x) => {
      b.concat([null]).forEach((y) => {
        if (x && y && x.n === y.n) return;
        const v = (x ? val(x) : 0) + (y ? val(y) : 0) + (x && y && x.n < y.n ? 0.3 : 0);
        if (v > best.v) best = { v, x, y };
      });
    });
    return best;
  }
  function compareKeys(a, b) {
    for (let i = 0; i < a.key.length; i++) if (a.key[i] !== b.key[i]) return a.key[i] - b.key[i];
    return a.g < b.g ? -1 : a.g > b.g ? 1 : 0;
  }
  // 排好的候選。sur：能配的姓，依順序用第一個沒被擋的；null 是不配姓
  function rows(first, gender, mean, sur) {
    const { syl } = sounds(first);
    const found = new Map(Array.from(chars, ([c, info]) => [c, matches(info, syl)]));
    const usable = new Set();
    found.forEach((list) => list.forEach((m) => usable.add(m.n)));
    const ok = { F: "FN", M: "MN", A: "FMN" }[gender];
    const key0 = clean(first);
    const out = [];
    pairs.forEach(({ pg, q }, g) => {
      if (!ok.includes(pg)) return;
      const from = (sur || [{ s: "", letters: "", type: "" }]).find((x) => !blocked(x.s, g));
      if (!from) return;
      const { v, x, y } = pairScore(found.get(g[0]), found.get(g[1]));
      const n = (x ? 1 : 0) + (y ? 1 : 0);
      const me = mean ? Array.from(g).some((c) => hasMeaning(c, mean, pg)) : false;
      let lay; // 放寬程度：0 沒放寬、1 放寬一項、2 名的音完全沒對上
      if (mean) lay = n && me ? 0 : n ? 1 : 2;
      else lay = n === 2 || (n === 1 && usable.size === 1) ? 0 : n ? 1 : 2;
      const [a, b] = [chars.get(g[0]), chars.get(g[1])];
      const info = from.s ? surnames.get(from.s) : null;
      const differ = [a, b].concat(info ? [info] : []).filter((c) => c.rd[0] !== c.rd[1]).length;
      out.push({
        s: from.s, from, g, lay, q, pg, m: [x, y], me,
        key: [lay, q, info && info.less ? 1 : 0, (pg !== "N") === (gender === "A") ? 1 : 0, differ, from.type === "near" ? 1 : 0,
          -Math.trunc(v), a.strokes + b.strokes > 30 ? 1 : 0, fnv(key0 + g)],
      });
    });
    return out.sort(compareKeys);
  }

  const isTop = (o) => o.q === 0 && !(o.s && surnames.get(o.s).less);
  const soundKey = (g) => chars.get(g[0]).base[1] + " " + chars.get(g[1]).base[1];
  // 從排好的 pool 取一個：不重複、不和 picks 同音，盡量不共用字。lead：這是首選，要自然度高、姓屬好用
  function pickOne(pool, seen, picks, lead) {
    const same = new Set(picks.map((p) => soundKey(p.g)));
    const left = pool.filter((o) => !seen.has(o.g) && !same.has(soundKey(o.g)));
    const used = picks.map((p) => p.g).join("");
    const times = (c, text) => text.split(c).length - 1;
    let c = null;
    for (let lay = 0; lay < 3 && !c; lay++) {
      const q = left.filter((o) => o.lay === lay);
      c = q.find((o) => !Array.from(o.g).some((z) => used.includes(z))) ||
        q.find((o) => Array.from(o.g).filter((z) => used.includes(z)).length === 1 && Array.from(used + o.g).every((z) => times(z, used + o.g) <= 2)) || null;
    }
    c = c || left[0] || null;
    if (lead && c && !isTop(c)) {
      // 這一層沒有合格的首選：先留意思、放寬名的音；沒有才留音、放寬意思
      const f = left.filter((o) => isTop(o) && o.lay > c.lay);
      c = f.find((o) => o.from.type && o.from.type !== "none" && o.from.type !== "common" && o.me) || f[0] || c;
    }
    return c;
  }

  /** 檢查並整理輸入。回傳 { error, field } 或 { prep }；prep 含英文姓名，只能放在記憶體 */
  function prepare(input) {
    const notLatin = (s) => /[^\p{Script=Latin}\P{L}]/u.test(s);
    const first = input.first.trim();
    const last = input.last.trim();
    if (!first) return { error: "empty", field: "first" };
    const f = first.split(/[\s\-‐‑–]+/)[0];
    if (notLatin(first) || !clean(f)) return { error: "latin", field: "first" };
    const l = last.split(/[-‐‑–]+/)[0].trim();
    if (last && (notLatin(last) || !clean(l))) return { error: "latin", field: "last" };
    const gender = ["F", "M"].includes(input.gender) ? input.gender : "A";
    const means = input.means.filter((m) => MEANINGS.includes(m) && !(gender === "M" && m === "Flowers")).slice(0, 2);
    const prep = {
      first: f, last: l, gender, means, mode: l ? "last" : input.common ? "common" : "given",
      part: f !== first, lastPart: l !== last, guessed: sounds(f).guessed, b: 0, cache: new Map(),
      sur: l ? surnamesFor(l) : null,
      start: fnv(clean(f)) % COMMON.length,
    };
    prep.key = JSON.stringify([f, l, gender, means, prep.mode]);
    return { prep };
  }

  // 第 k 個位置的候選；常見姓模式每個位置各配一個姓
  function poolFor(prep, mean, surname) {
    const key = surname + "|" + mean;
    if (!prep.cache.has(key)) {
      prep.cache.set(key, rows(prep.first, prep.gender, mean, surname ? [{ s: surname, letters: "", type: "common" }] : prep.sur));
    }
    return prep.cache.get(key);
  }

  /** 下一批 3 個。seen：看過的名（不含姓），由呼叫端持有。回傳 { picks, exhausted } */
  function nextBatch(prep, seen) {
    const b = prep.b;
    prep.b += 1;
    const means = prep.means.length ? prep.means : [""];
    const meanAt = (k) => means[(k + b) % means.length];
    const surnameAt = (k) => (prep.mode === "common" ? COMMON[(prep.start + b * CN_SIZE + k) % COMMON.length] : "");
    const picks = [];
    const missing = [];
    const add = (o) => { picks.push(o); seen.add(o.g); };
    for (let k = 0; k < CN_SIZE; k++) {
      let c = pickOne(poolFor(prep, meanAt(k), surnameAt(k)), seen, picks, picks.length === 0);
      // 這個常見姓配得上的都看過了，改用這一批沒用到的姓
      for (let j = CN_SIZE; !c && prep.mode === "common" && j < COMMON.length; j++) {
        if (picks.some((p) => p.s === surnameAt(j))) continue;
        c = pickOne(poolFor(prep, meanAt(k), surnameAt(j)), seen, picks, picks.length === 0);
      }
      if (c) add(c);
      else missing.push(k);
    }
    if (missing.length === 0) return { picks, exhausted: false };
    // 看完一輪：剩下沒看過的照樣給，不足的從頭開始取。首選仍要自然度高、姓屬好用
    seen.clear();
    picks.forEach((o) => seen.add(o.g));
    const lead = picks.length > 0 && isTop(picks[0]);
    const fills = [];
    missing.forEach((k) => {
      const all = picks.concat(fills);
      let c = null;
      for (let j = k; !c && j < k + COMMON.length; j++) {
        if (prep.mode === "common" && all.some((p) => p.s === surnameAt(j))) continue;
        c = pickOne(poolFor(prep, meanAt(k), surnameAt(j)), seen, all, !lead && fills.length === 0);
      }
      if (c) { fills.push(c); seen.add(c.g); }
    });
    return { picks: lead ? picks.concat(fills) : fills.slice(0, 1).concat(picks, fills.slice(1)), exhausted: true };
  }

  // ---------- 卡片內容 ----------

  const cap = (s) => s.slice(0, 1).toUpperCase() + s.slice(1);
  // 後面的音節是 a、o、e 開頭時加隔音符號，例如 Zǐ'ān
  const joinPinyin = (list) => cap(list.map((p, i) => (i > 0 && /^[aoe]/.test(baseOf(p)) ? "'" : "") + p).join(""));

  /** 只由中文名查出來的內容，收藏與分享都用這份。不合格的名字回傳 null（分享網址可能是別人自編的） */
  function card(name) {
    if (typeof name !== "string" || !/^[\u4e00-\u9fff]{2,3}$/.test(name)) return null;
    const s = name.length === 3 ? name[0] : "";
    const g = name.slice(-2);
    if (!pairs.has(g) || (s && !surnames.has(s)) || blocked(s, g)) return null;
    const list = Array.from(g, (c) => chars.get(c));
    const all = s ? [surnames.get(s)].concat(list) : list;
    // 兩岸相同只給一個，不同給 [大陸, 台灣]
    const both = (fn) => { const r = [fn(0), fn(1)]; return r[0] === r[1] ? [r[0]] : r; };
    const hint = (x, k) => data.hints.hints[x.base[k]];
    return {
      name, surname: s, given: g, simplified: all.map((x) => x.simp).join(""),
      pinyin: both((k) => (s ? cap(all[0].rd[k]) + " " : "") + joinPinyin(list.map((x) => x.rd[k]))),
      sounds: both((k) => (s ? hint(all[0], k) + " " : "") + list.map((x) => hint(x, k)).join("-")),
      chars: all.map((x) => ({ c: x.c, pinyin: both((k) => x.rd[k]), en: x.en })),
      gender: pairs.get(g).pg,
    };
  }

  // 說明裡顯示的英文名與字母。發音檔查不到的輸入不重複顯示，字母也只留開頭音（可能是不雅的字）
  function shownName(typed, field) {
    const w = clean(typed);
    const known = own(names, w) || (field === "last" && own(data.surnames.english, w));
    return { w, known, text: known ? cap(typed) : "your " + field + " name" };
  }
  // ---------- 哪裡像：說明不可以比實際準 ----------
  // 選字時音近就算（英文 r 配 l、v 配 w），說明要分三種：子音相同寫 echoes；子音不同但常拿來代替寫 used here for；差太遠不寫。
  // 每一對的判斷見 docs/specs/chinese-name-design.md 4.3。鍵是英文音，值是拼音聲母。
  const SAME = {
    B: "b", P: "p", M: "m", F: "f", D: "d", T: "t", N: "n", L: "l", G: "g", K: "k", HH: "h",
    JH: "j zh", CH: "q ch", SH: "x sh", S: "s", R: "r", W: "w", Y: "y",
  };
  const STAND_IN = {
    R: "l", V: "f w", TH: "s", DH: "d", S: "x sh", SH: "s", Z: "z s", HH: "x", JH: "q ch", CH: "j zh",
    B: "p", K: "g", N: "l", // 這三個只有姓會用到（Brown 配彭、Clark 配高、Nelson 配林）
  };
  const SOUND_LABEL = {
    l: "an L", f: "an F", w: "a W", s: "an S", d: "a D", x: "an SH", sh: "an SH", z: "a DZ", q: "a CH", ch: "a CH", j: "a J", zh: "a J", p: "a P", g: "a G",
  };
  const within = (table, key, ini) => own(table, key) && table[key].split(" ").includes(ini);

  // 這個音節開頭的英文子音。發音檔只記 R、Y、S、Z、N，其餘由近似音節和拼字推回去；分不出來回傳空字串
  const HARD_G = /^g(ae|e[aer]|i[bdflprtv]|is[^e])|algie|berg|engel|.gee$|gis$|gill$|yogi|ingem|login|marget|montag|emogene/;
  function consonant(x, t, w) {
    if (x.on) return x.on;
    const o = x.onl;
    if (!o) return "";
    if (t === "er") return o[0] === "l" ? "L" : ""; // 音節尾的 l
    const i = splitPinyin(t)[0];
    if (i === "j" || i === "zh") {
      if (/^g/.test(o) && /^(ji|jin|jing|jiu)$/.test(t)) return o === "g" && !HARD_G.test(w) ? "JH" : "G"; // Gina 和 Gilbert 的 g 不同音
      return "JH";
    }
    if (i === "q" || i === "ch") {
      if (/^(k|q|ck)/.test(o)) return "K";
      if (/^(j|g|dg|d)/.test(o)) return "JH";
      return /^(ch|c|cc)$/.test(o) && /^(qi|qin|qiu)$/.test(t) ? "" : "CH"; // Archie 和 Chiara 的 ch 不同音
    }
    if (i === "x" || i === "sh" || i === "s") {
      if (/^th/.test(o) || w.startsWith("fatima")) return "TH";
      if (i === "x" && (/^(h|j|wh)/.test(o) || w.startsWith("xim"))) return "HH";
      return i === "s" ? "" : "SH";
    }
    if (i === "f") return /^(v|bh|mh|w)/.test(o) || w.startsWith("stephen") ? "V" : "F";
    if (t[0] === "w") return /^(w|u|o)/.test(o) ? "W" : "V";
    if (i === "d") return /^th/.test(o) ? "DH" : "D";
    if (i === "n") return /g/.test(o) ? "" : "N";
    return { b: "B", p: "P", m: "M", t: "T", l: "L", g: "G", k: "K", h: "HH" }[i] || "";
  }

  // info 是字或姓的資料，m 是 matches() 的一筆。回傳接在中文字後面的英文，不能說就回傳 null
  function echoText(info, m, who, isSurname) {
    const { t } = m;
    // Hughes、Hugo 的發音檔只記到 h 後面的 y，補回開頭的 h
    const x = m.x.n === 1 && m.x.on === "Y" && who.w[0] === "h" ? Object.assign({}, m.x, { on: "HH", onl: "h" }) : m.x;
    const show = (letters) => {
      let out = letters.length > 1 && !/^(ge|ce)$/.test(letters) ? letters.replace(/([^aeiouy])e$/, "$1") : letters;
      if (!who.known || out === who.w) out = (/^[^aeiouy]+/.exec(out) || [out[0]])[0]; // 不重複整個輸入
      return x.n === 1 ? cap(out) : out;
    };
    const same = (letters) => " echoes the " + show(letters) + " in " + who.text;
    const standIn = (label, letters) => " has " + label + " sound, used here for the " + show(letters) + " in " + who.text;
    if (!x.onl && !x.on) {
      if (info.base[0] !== info.base[1]) return null;
      const p = info.base[0];
      const letters = m.full.toLowerCase();
      if (!letters) return null;
      if (isSurname) {
        if (p === "ou" && letters[0] === "o") return same("o");
        // 葉配 Evans、顏配 Anderson：前面多了 y 的音，照近似唸法寫
        return p[0] === "y" && /^[ea]/.test(letters) ? standIn("a " + data.hints.hints[p].toUpperCase(), letters) : null;
      }
      if (t === "ya") return p === "ya" && who.known && /[iey]ah?$/.test(who.w) ? same(letters) : null; // Julia 的 a 前面有 y 的音，Joshua 沒有
      if (x.w < 1) return null;
      if (t === "yi") return m.lv < 2 ? null : x.v === "IH" ? standIn("an EE", letters) : same(letters);
      if (p === "ai") return t === "ai" && !x.v && /^(i|y|ei|ey|ay|ai)/.test(letters) ? same(letters) : null; // 只有 Isaac 這種 eye 的音
      return (p === "an" || p === "en") && p === t && /n[ne]?$/.test(letters) ? same(letters) : null;
    }
    if (!x.onl) return null;
    const en = consonant(x, t, who.w);
    if (en === "N" && x.w < 1) return info.base[0] === "en" ? same(x.onl) : null; // Shane 字尾的 n，恩的結尾有這個音
    // 兩岸讀音的開頭音不同時（玟、晟），兩個都要說得通
    const kinds = info.ini.map((i) => (within(SAME, en, i) ? 2 : within(STAND_IN, en, i) ? 1 : 0));
    const kind = Math.min(...kinds);
    if (!kind) return null;
    const [ini, rime] = splitPinyin(info.base[0]);
    if (en === "Y" && !/^([yij]|ll)/.test(x.onl)) return null;
    if (kind === 1) {
      if (en === "Z" && ini === "s" && /^s/.test(x.onl)) return null; // 同樣寫 s，說了反而看不懂
      return info.ini[0] === info.ini[1] ? standIn(SOUND_LABEL[info.ini[0]], x.onl) : null;
    }
    // 整個音節都像才寫出整段字母，只限 an、en、in、un 配上真的有 n 的拼法；其餘只寫開頭的音
    const whole = m.lv === 2 && info.base[0] === info.base[1] && ["an", "en", "in", "un"].includes(rime) && splitPinyin(t)[1] === rime && /n[ne]?$/.test(m.full.toLowerCase());
    return same(whole ? m.full.toLowerCase() : x.onl);
  }

  // 姓對照表只記中文姓和字母，找回是英文姓的哪個音節
  function surnameMatch(last, from) {
    const { syl } = sounds(last);
    const low = from.letters.toLowerCase();
    const x = from.type === "middle"
      ? syl.find((y) => y.n > 1 && y.onl && low.startsWith(y.onl)) || syl.find((y) => y.n > 1 && y.onl && y.onl.startsWith(low))
      : syl[0];
    if (!x) return low ? { lv: 2, x: { t: surnames.get(from.s).base[0], letters: low, onl: low.match(/^[^aeiou]*/)[0], on: "", v: "", w: 1, alt: [], n: 2 }, t: surnames.get(from.s).base[0], full: low } : null; // Owens 的 wen 沒有自己的開頭音
    const m = matches(surnames.get(from.s), [x])[0];
    return m || { lv: 1, x, t: x.t, full: x.letters || low };
  }

  // 英文拼法本來就是這個中文姓。只收華人通行的拼法；Nguyen、Tran、Kim 是越南與韓國的姓，不算
  const SPELLINGS = {
    陳: "chen chan", 林: "lin lam", 黃: "huang hwang wong", 張: "zhang chang cheung", 李: "li lee", 王: "wang wong", 吳: "wu ng", 劉: "liu lau",
    楊: "yang yeung", 周: "zhou chou chow", 許: "xu hsu", 孫: "sun", 高: "gao kao", 郭: "guo kuo kwok", 羅: "luo lo", 何: "he ho",
    馬: "ma", 唐: "tang", 宋: "song sung", 沈: "shen", 馮: "feng fung", 鍾: "zhong chung", 田: "tian", 潘: "pan",
    程: "cheng", 江: "jiang chiang", 盧: "lu lo", 陸: "lu", 葉: "ye yeh yip", 蘇: "su", 魏: "wei", 方: "fang fong",
    洪: "hong hung", 韓: "han", 梁: "liang leung", 彭: "peng", 康: "kang", 白: "bai pai", 金: "jin", 丁: "ding ting",
    戴: "dai tai", 鄧: "deng tang teng", 溫: "wen", 顏: "yan yen", 邵: "shao", 詹: "zhan", 石: "shi shih",
  };

  /** 為什麼選這個名字：哪裡像本名、對到的意思。含英文名，只能放在記憶體 */
  function why(prep, o) {
    const echoes = [];
    const add = (c, text) => { if (text) echoes.push({ c, text }); };
    if (prep.mode === "last") {
      const who = shownName(prep.last, "last");
      if (own(SPELLINGS, o.s) && SPELLINGS[o.s].split(" ").includes(who.w)) add(o.s, " is a Chinese family name often spelled " + cap(prep.last) + ".");
      else if (!["none", "same"].includes(o.from.type)) {
        const m = surnameMatch(prep.last, o.from);
        if (m) add(o.s, echoText(surnames.get(o.s), m, who, true));
      }
    }
    const who = shownName(prep.first, "first");
    Array.from(o.g).forEach((c, i) => { if (o.m[i]) add(c, echoText(chars.get(c), o.m[i], who, false)); });
    const meanings = [];
    prep.means.forEach((mean) => {
      Array.from(o.g).forEach((c) => { if (hasMeaning(c, mean, o.pg)) meanings.push({ mean, c, en: chars.get(c).en }); });
    });
    return { echoes, meanings, commonSurname: prep.mode === "common" ? "chosen" : prep.mode === "last" && o.from.type === "none" ? "noMatch" : "" };
  }

  /** 只用了輸入的第一部分時的說明；發音檔查不到的不重複顯示 */
  function usedParts(prep) {
    const out = [];
    if (prep.part) {
      const who = shownName(prep.first, "first");
      out.push(who.known ? "We used " + who.text + ", the first part of your name." : "We used the first part of your name.");
    }
    if (prep.lastPart) {
      const who = shownName(prep.last, "last");
      out.push(who.known ? "We used " + who.text + ", the first part of your last name." : "We used the first part of your name.");
    }
    return Array.from(new Set(out));
  }

  return { MEANINGS, prepare, nextBatch, card, why, usedParts, consonant, matchesFor: (c, name) => matches(chars.get(c), sounds(name).syl), sounds, blocked, surnamesFor, clean, pairs, surnames, isTop, soundKey };
}

// ===== CN-CORE:END =====

(function () {
  if (typeof document === "undefined") return;

  const TOOL = "chinese";
  const VIEW_ORDER = ["shared", "step1", "result"];
  const NAME_INPUTS = { first: "#first-name", last: "#last-name" };
  const ERRORS = { empty: "Enter your first name.", latin: "Please use the English spelling of your name." };
  const GENDER_NOTES = { F: "Usually a woman's name", M: "Usually a man's name", N: "Works for any gender" };
  const SURNAME_NOTES = {
    chosen: "A common Chinese family name, not based on your name.",
    noMatch: "A common Chinese family name.",
  };
  const PLACES = ["Mainland China", "Taiwan"];

  // 可以存進 sessionStorage 的只有這三項；姓名只在輸入框裡，見檔頭說明
  const state = { gender: "A", means: [], common: false };
  // 以下只存在記憶體
  let core = null;
  let prep = null; // 這次的條件，含英文姓名
  let picks = [];
  let exhausted = false;
  const whyByName = new Map(); // 中文名 -> 哪裡像、對到的意思
  const seen = new Set();
  let runId = 0; // 載入途中按了清除就作廢
  let sid = "";
  let currentView = "step1";
  let voice = null;

  const $ = (sel) => document.querySelector(sel);
  const $all = (sel) => Array.from(document.querySelectorAll(sel));

  // ---------- 資料：按下按鈕才載入，整份載入 ----------

  let loading = null;
  function loadCore() {
    if (core) return Promise.resolve(core);
    if (!loading) {
      const keys = Object.keys(CN_FILES);
      loading = Promise.all(keys.map((k) => fetch("/data/" + CN_FILES[k]).then((r) => {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      }))).then((list) => {
        core = createCnCore(Object.fromEntries(keys.map((k, i) => [k, list[i]])));
        return core;
      }).catch((e) => {
        loading = null; // 再按一次會重試
        throw e;
      });
    }
    return loading;
  }

  function setBusy(on) {
    const btn = $("#btn-generate");
    btn.disabled = on;
    btn.textContent = on ? "Loading…" : "Get my Chinese name";
  }

  // ---------- 表單 ----------

  function syncForm() {
    const male = state.gender === "M";
    if (male) state.means = state.means.filter((m) => m !== "Flowers");
    $all("#gender-row .option-btn").forEach((b) => setPressed(b, b.dataset.value === state.gender));
    $all("#meaning-row .option-btn").forEach((b) => {
      const on = state.means.includes(b.dataset.value);
      setPressed(b, on);
      b.disabled = (male && b.dataset.value === "Flowers") || (!on && state.means.length >= 2);
    });
    $("#meaning-limit").hidden = state.means.length < 2;
    $("#common-surname").checked = state.common;
    $("#common-surname-field").hidden = $("#last-name").value.trim() !== "";
  }

  function setPressed(btn, on) {
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-pressed", String(on));
  }

  function setError(field, text) {
    const input = $(NAME_INPUTS[field]);
    const box = $(NAME_INPUTS[field] + "-error");
    box.textContent = text;
    box.hidden = !text;
    input.classList.toggle("field-invalid", !!text);
    if (text) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  }

  function saveState() {
    NG.saveSession(TOOL, sid, { gender: state.gender, means: state.means, common: state.common });
  }

  function restoreState() {
    const s = NG.loadSession(TOOL, sid);
    if (!s || typeof s !== "object") return;
    if (["A", "F", "M"].includes(s.gender)) state.gender = s.gender;
    const known = $all("#meaning-row .option-btn").map((b) => b.dataset.value);
    if (Array.isArray(s.means)) state.means = known.filter((m) => s.means.includes(m)).slice(0, 2);
    state.common = s.common === true;
  }

  function bindForm() {
    $("#gender-row").addEventListener("click", (e) => {
      const btn = e.target.closest(".option-btn");
      if (!btn) return;
      state.gender = btn.dataset.value;
      syncForm();
      saveState();
    });
    $("#meaning-row").addEventListener("click", (e) => {
      const btn = e.target.closest(".option-btn");
      if (!btn) return;
      const at = state.means.indexOf(btn.dataset.value);
      if (at >= 0) state.means.splice(at, 1);
      else if (state.means.length < 2) state.means.push(btn.dataset.value);
      syncForm();
      saveState();
    });
    $("#common-surname").addEventListener("change", (e) => {
      state.common = e.target.checked;
      saveState();
    });
    Object.keys(NAME_INPUTS).forEach((field) => {
      $(NAME_INPUTS[field]).addEventListener("input", () => {
        setError(field, "");
        syncForm();
      });
    });
    $("#chinese-name-form").addEventListener("submit", (e) => {
      e.preventDefault();
      generate();
    });
    $("#btn-reset-form").addEventListener("click", clearAll);
    $("#btn-reset-form-result").addEventListener("click", clearAll);
    $("#btn-start-own").addEventListener("click", () => {
      viewHistory.forward("step1");
      showView("step1");
    });
    $("#btn-more").addEventListener("click", () => {
      if (prep) showBatch();
    });
    $("#btn-edit-form").addEventListener("click", () => viewHistory.backTo("step1"));
    $("#btn-share-all").addEventListener("click", () => {
      if (picks.length === 0) return;
      NG.copyText(shareAllUrl(), NG.uiText("shareCopied", { name: picks.map((o) => o.s + o.g).join(", ") }));
    });
    $("#btn-copy-all").addEventListener("click", () => {
      if (picks.length === 0) return;
      const blocks = picks.map((o) => nameText(core.card(o.s + o.g)));
      NG.copyText([...blocks, shareAllUrl()].join("\n\n"), "Copied " + picks.length + " names with pinyin and meanings");
    });
  }

  function clearAll() {
    runId += 1;
    Object.assign(state, { gender: "A", means: [], common: false });
    Object.keys(NAME_INPUTS).forEach((field) => {
      $(NAME_INPUTS[field]).value = "";
      setError(field, "");
    });
    prep = null;
    picks = [];
    exhausted = false;
    whyByName.clear();
    seen.clear();
    setBusy(false);
    $("#data-error").hidden = true;
    $("#candidate-grid").textContent = "";
    $("#result-notice").textContent = "";
    syncForm();
    NG.clearSession(TOOL, sid);
    viewHistory.backTo("step1");
  }

  // ---------- 產生 ----------

  async function generate() {
    if ($("#btn-generate").disabled) return;
    const input = {
      first: $("#first-name").value, last: $("#last-name").value,
      gender: state.gender, means: state.means.slice(), common: state.common,
    };
    Object.keys(NAME_INPUTS).forEach((field) => setError(field, ""));
    if (!input.first.trim()) { // 不用等資料載入
      setError("first", ERRORS.empty);
      $("#first-name").focus();
      return;
    }
    const id = ++runId;
    $("#data-error").hidden = true;
    if (!core) setBusy(true);
    try {
      await loadCore();
    } catch (e) {
      if (id !== runId) return;
      setBusy(false);
      $("#data-error").hidden = false;
      $("#btn-generate").focus();
      return;
    }
    if (id !== runId) return;
    setBusy(false);
    const r = core.prepare(input);
    if (r.error) {
      setError(r.field, ERRORS[r.error]);
      $(NAME_INPUTS[r.field]).focus();
      return;
    }
    // 條件沒變就接著下一批
    if (!prep || prep.key !== r.prep.key) prep = r.prep;
    showBatch();
  }

  function showBatch() {
    const r = core.nextBatch(prep, seen);
    picks = r.picks;
    exhausted = r.exhausted;
    renderResults();
    if (currentView !== "result") viewHistory.forward("result"); // 在結果畫面換下一批不推新紀錄
    showView("result");
    $("#result-title").focus({ preventScroll: true });
  }

  // ---------- 畫面切換：分享、表單、結果一次只顯示一種，做法和其他產生器相同 ----------

  function showView(view) {
    if (view === "result" && picks.length === 0) view = "step1";
    if (view === "shared" && !historyOpts.hasShared) view = "step1";
    if (!VIEW_ORDER.includes(view)) view = "step1";
    // 結果已清空卻按「下一頁」回到結果那筆紀錄：把紀錄改成表單，之後 Edit choices 才不會退到它
    const cur = viewHistory.current();
    if (cur && cur.ngView !== view) viewHistory.replace(view, cur.ngDepth);
    currentView = view;
    NG.setSharedViewActive(view === "shared");
    $("#result-section").hidden = view !== "result";
    if (view === "shared") {
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    $(".step-bar").hidden = view === "result";
    $(".form-card").hidden = view === "result";
    NG.scrollToWorkArea($(view === "result" ? "#result-section" : ".form-card"));
  }

  // ---------- 卡片 ----------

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
  // 中文字與拼音都用這個產生，一律不翻譯
  function langEl(tag, lang, text, cls) {
    const x = keep(el(tag, cls, text));
    x.lang = lang;
    return x;
  }
  const hant = (text) => langEl("span", "zh-Hant", text);
  const latin = (text) => langEl("span", "zh-Latn-pinyin", text);

  // 候選物件：收藏會整筆存進 localStorage，只放由中文名查出來的內容，不能放英文姓名、哪裡像、對到的意思
  function buildCandidate(c) {
    const place = (list) => (list.length === 1 ? list[0] : list.map((x, i) => PLACES[i] + ": " + x).join("\n"));
    const lines = c.chars.map((x) => x.c + " (" + x.pinyin.join(" / ") + "): " + x.en);
    if (c.surname) lines.unshift("Family name: " + c.surname, "Given name: " + c.given);
    else lines.unshift("Given name: " + c.given);
    if (c.simplified !== c.name) lines.unshift("Simplified: " + c.simplified);
    lines.push("Sounds roughly like: " + Array.from(new Set(c.sounds)).join(" / "));
    return {
      id: TOOL + "-" + c.name, tool: TOOL, fullName: c.name, name: c.name,
      pinyin: place(c.pinyin).replace("\n", " / "), meaningSummary: lines.join("\n"), matchedTags: [],
    };
  }

  // 這一批的分享網址，只帶中文名
  function shareAllUrl() {
    return NG.buildShareAllUrl(picks.map((o) => ({ name: o.s + o.g })));
  }

  // Copy all 裡一個名字的純文字。會貼給別人看，只用由中文名查出來的內容，不寫大略唸法，也不能放 why（會帶出英文姓名）
  function nameText(c) {
    const pinyin = c.pinyin.length === 1 ? c.pinyin[0] : c.pinyin.map((x, i) => PLACES[i] + " " + x).join(" / ");
    return [
      c.name + (c.simplified !== c.name ? " (Simplified: " + c.simplified + ")" : ""),
      "Pinyin: " + pinyin,
      ...c.chars.map((x) => x.c + ": " + x.en),
    ].join("\n");
  }

  function actionBtn(text, nameId, onClick) {
    const b = el("button", "icon-btn", text);
    b.type = "button";
    b.setAttribute("aria-describedby", nameId);
    b.addEventListener("click", onClick);
    return b;
  }

  function row(list, label, values) {
    const box = el("div", "cng-row");
    box.appendChild(el("dt", "", label));
    values.forEach((v) => {
      const dd = el("dd");
      dd.appendChild(v);
      box.appendChild(dd);
    });
    list.appendChild(box);
  }
  // 兩岸相同寫一個，不同就各標地區
  function byPlace(list, make) {
    if (list.length === 1) return [make(list[0])];
    return list.map((x, i) => {
      const box = el("span");
      box.append(el("span", "cng-place", PLACES[i]), " ", make(x));
      return box;
    });
  }

  // 瀏覽器不讓網站儲存或額度已滿時的訊息。分兩行傳給 toast，顯示時間才夠讀完
  const FAV_FAILED = {
    save: ["Couldn't save this name.", "Your browser didn't allow this site to store it."],
    remove: ["Couldn't remove this name from your saved names.", "Your browser didn't allow the change."],
  };

  let cardNo = 0;
  // why：哪裡像與對到的意思，只有自己產生的結果才有；isLead：這一批的首選
  function renderCard(c, why, isLead) {
    const nameId = "chinese-name-" + (cardNo += 1);
    const card = el("article", "candidate-card cng-card");
    card.setAttribute("aria-labelledby", nameId);
    const different = c.simplified !== c.name;

    const head = el("div", "cng-head");
    if (isLead) head.appendChild(el("p", "cng-pick", "Our pick"));
    if (different) head.appendChild(el("p", "cng-label", "Traditional"));
    const big = el("div", "cng-name" + (c.surname ? "" : " cng-given-only"));
    const title = langEl("h3", "zh-Hant", undefined, "candidate-name");
    title.id = nameId;
    if (c.surname) title.appendChild(el("span", "cng-surname", c.surname));
    title.appendChild(el("span", "", c.given));
    big.appendChild(title);
    const parts = el("p", "cng-parts");
    if (c.surname) parts.append(el("span", "", "Family name"), " ");
    parts.appendChild(el("span", "", "Given name"));
    big.appendChild(parts);
    head.appendChild(big);
    if (why && why.commonSurname) head.appendChild(el("p", "cng-surname-note", SURNAME_NOTES[why.commonSurname]));
    card.appendChild(head);

    const facts = el("dl", "cng-facts");
    if (different) row(facts, "Simplified", [langEl("span", "zh-Hans", c.simplified, "cng-simplified")]);
    row(facts, "Pinyin", byPlace(c.pinyin, latin));
    row(facts, "Sounds roughly like", byPlace(c.sounds, (t) => keep(el("span", "", t))));
    card.appendChild(facts);

    card.appendChild(el("h4", "cng-label", "What each character means"));
    const chars = el("ul", "cng-chars");
    c.chars.forEach((x) => {
      const li = el("li");
      const text = el("span", "cng-char-text");
      byPlace(x.pinyin, latin).forEach((p) => { p.classList.add("cng-char-pinyin"); text.appendChild(p); });
      text.appendChild(el("span", "", x.en));
      li.append(hant(x.c), text);
      chars.appendChild(li);
    });
    card.appendChild(chars);

    if (why && why.echoes.length + why.meanings.length > 0) {
      card.appendChild(el("h4", "cng-label", "Why it was chosen"));
      const list = el("ul", "cng-why");
      why.echoes.forEach((x) => {
        const li = el("li");
        li.append(hant(x.c), x.text);
        list.appendChild(li);
      });
      why.meanings.forEach((x) => {
        const li = el("li");
        li.append("You chose " + x.mean + ": ", hant(x.c), " means " + x.en);
        list.appendChild(li);
      });
      card.appendChild(list);
    }

    const tags = el("div", "candidate-tags");
    tags.appendChild(el("span", "candidate-tag", GENDER_NOTES[c.gender]));
    card.appendChild(tags);

    const saved = buildCandidate(c);
    const actions = el("div", "candidate-actions");
    const listen = actionBtn("Listen", nameId, () => speak(c));
    listen.dataset.listen = "";
    listen.hidden = !voice;
    actions.appendChild(listen);
    const copy = (label, text) => actions.appendChild(actionBtn(label, nameId, () => NG.copyText(text, "Copied")));
    if (different) {
      copy("Copy traditional", c.name);
      copy("Copy simplified", c.simplified);
    } else copy(NG.uiText("copy"), c.name);
    const isFav = NG.isFavorited(TOOL, saved.id);
    const fav = actionBtn(NG.uiText(isFav ? "favAdded" : "favAdd"), nameId, () => {
      const wasSaved = fav.classList.contains("favorited");
      const on = NG.toggleFavorite(TOOL, saved);
      // 寫入失敗時 toggleFavorite 照樣回傳切換後的狀態，所以讀回來確認真的有存進去
      const done = NG.isFavorited(TOOL, saved.id) === on;
      NG.toast(done ? NG.uiText(on ? "favAddedToast" : "favRemovedToast") : FAV_FAILED[wasSaved ? "remove" : "save"]);
      NG.refreshFavorites(); // 會同步所有帶 data-fav-id 的按鈕
    });
    fav.dataset.favId = saved.id;
    fav.classList.toggle("favorited", isFav);
    actions.appendChild(fav);
    actions.appendChild(actionBtn(NG.uiText("share"), nameId, () => {
      NG.copyText(NG.buildShareUrl({ name: c.name }), NG.uiText("shareCopied", { name: c.name }));
    }));
    card.appendChild(actions);
    return card;
  }

  function renderResults() {
    const grid = $("#candidate-grid");
    grid.textContent = "";
    whyByName.clear();
    picks.forEach((o, i) => {
      const c = core.card(o.s + o.g);
      whyByName.set(c.name, core.why(prep, o));
      grid.appendChild(renderCard(c, whyByName.get(c.name), i === 0));
    });
    $("#btn-share-all").textContent = "Share all " + picks.length;
    $("#btn-share-all").hidden = picks.length < 2;
    $("#btn-copy-all").textContent = "Copy all " + picks.length;
    $("#btn-copy-all").hidden = picks.length < 2;
    const notices = [];
    if (exhausted) notices.push("You've seen every name for these choices, so names will start to repeat.");
    notices.push(prep.mode === "given"
      ? "This is a given name only. Add your last name, or choose a common Chinese family name, to get a full name."
      : "In Chinese, the family name comes first.");
    notices.push(...core.usedParts(prep));
    if (prep.guessed) notices.push("We guessed how your name sounds from its spelling.");
    const box = $("#result-notice");
    box.textContent = "";
    notices.forEach((t) => box.appendChild(el("p", "", t)));
  }

  // ---------- 聽發音：只用裝置本機的中文語音，不把名字送到網路上的語音服務 ----------

  function findVoice() {
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
    const local = window.speechSynthesis.getVoices().filter((v) => v.localService === true);
    const by = (lang) => local.find((v) => v.lang.replace("_", "-").toLowerCase() === lang);
    voice = by("zh-tw") || by("zh-cn") || null;
    $all("[data-listen]").forEach((b) => { b.hidden = !voice; });
  }

  function speak(c) {
    if (!voice) return;
    const u = new SpeechSynthesisUtterance(/tw$/i.test(voice.lang) ? c.name : c.simplified);
    u.voice = voice;
    u.lang = voice.lang.replace("_", "-");
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  }

  // ---------- 分享連結：只收兩或三個中文字，每個名字都重新檢查，內容由資料查回，沒通過的不顯示 ----------

  function sharedNames() {
    const all = NG.readSharedAllFromUrl();
    const items = all && all.length > 0 ? all.slice(0, CN_SIZE) : [NG.readSharedFromUrl()];
    const names = items.map((x) => (x && typeof x.name === "string" ? x.name : "")).filter((n) => /^[\u4e00-\u9fff]{2,3}$/.test(n));
    return Array.from(new Set(names));
  }

  async function openShared(names) {
    setBusy(true); // 載入完會換成分享畫面，這時先不讓人產生
    try {
      await loadCore();
    } catch (e) {
      $("#data-error").hidden = false;
      return;
    } finally {
      setBusy(false);
    }
    const cards = names.map((n) => core.card(n)).filter(Boolean);
    if (cards.length === 0) return;
    historyOpts.hasShared = true;
    $("#shared-section h2").textContent = cards.length > 1 ? "Chinese names shared with you" : "A Chinese name shared with you";
    $("#shared-grid").classList.toggle("cng-shared-one", cards.length === 1);
    cards.forEach((c) => $("#shared-grid").appendChild(renderCard(c, null, false)));
  }

  // ---------- 開頁 ----------

  const historyOpts = { hasShared: false, viewOrder: VIEW_ORDER, render: showView };
  const viewHistory = NG.createViewHistory(historyOpts);
  sid = viewHistory.sid;

  async function init() {
    // 重新整理或按上一頁回來時才還原三項選項，新開的頁面從空白開始。姓名與結果沒有存，一律回到表單
    const cur = viewHistory.current();
    if (cur) restoreState();
    Object.values(NAME_INPUTS).forEach((sel) => { $(sel).value = ""; });
    bindForm();
    syncForm();
    NG.initFavoritesDrawer(TOOL);
    NG.refreshFavorites();
    findVoice();
    if (window.speechSynthesis && window.speechSynthesis.addEventListener) window.speechSynthesis.addEventListener("voiceschanged", findVoice);
    const names = sharedNames();
    if (names.length > 0) await openShared(names);
    let view = historyOpts.hasShared ? "shared" : "step1";
    let depth = 0;
    if (cur && cur.ngView === "step1") { view = "step1"; depth = cur.ngDepth; }
    if (cur && cur.ngView === "result") view = "step1";
    viewHistory.replace(view, depth);
    showView(view);
  }

  init();
})();
