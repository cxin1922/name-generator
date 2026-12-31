/*
  菜市場名查詢（/common-name/）工具邏輯。
  規格：docs/research/caishichang-tool/proposal.md 第三之二、三之三節（使用者 2026-12-08 確認的版本）。
  資料：data/common-names.json，由 docs/research/caishichang-tool/build_common_names.py 產生。
  查詢全部在瀏覽器內完成。姓氏、名字分兩欄輸入，不自動拆姓。目前的查詢記在網址 # 後面（#q=名字&s=姓氏&g=…&v=…），方便分享；# 後面的內容不會送到伺服器。
  畫面分「表單」（表單、排行表、說明區）與「結果」兩個，照其他工具頁用 NG.createViewHistory（js/shared.js）切換，
  瀏覽器上一頁／下一頁也能切；帶 # 參數的網址直接開到結果畫面。
  排行表的 <button class="cn-name-btn"> 由建置腳本寫進 HTML，這裡用事件委派處理點擊。
*/

(function () {
  "use strict";

  const DATA_URL = "../data/common-names.json";
  const SOUNDS_URL = "../data/char-sounds.json"; // 字音表：選了「連同音名字一起查」才載入
  const TREND_EDITIONS = ["105", "107", "112"]; // 名次變化圖固定由舊到新
  const TREND_YEARS = { "105": 105, "107": 107, "112": 112 };
  const DEFAULT_EDITION = "112";
  const MAX_GIVEN = 3;
  const MAX_SURNAME = 2;
  const LIST_LIMIT = 12; // 用字段落最多列幾個名字
  const GENDERS = ["m", "f"];
  const GW = { m: "男生", f: "女生" };
  const ZHUYIN_RE = /[㄀-ㄯㆠ-ㆿˊˇˋ˙]/;
  const HAN_RE = /^\p{Script=Han}+$/u;
  const SPACE_RE = /[\s　]+/g;

  const $ = (id) => document.getElementById(id);
  const form = $("cn-form");
  const input = $("cn-input");
  const errorEl = $("cn-input-error");
  const surnameInput = $("cn-surname");
  const surnameErrorEl = $("cn-surname-error");
  const genderRow = $("cn-gender-row");
  const matchRow = $("cn-match-row");
  const editionSel = $("cn-edition");
  const loadingEl = $("cn-loading");
  const resultEl = $("cn-result");
  const titleEl = $("cn-result-title");
  const splitEl = $("cn-split");
  const cardsEl = $("cn-cards");
  const shareBtn = $("cn-share");
  const sourceEl = $("cn-result-source");
  const editBtn = $("btn-edit-form");

  const state = { gender: "any", match: "exact", edition: DEFAULT_EDITION, query: null };
  const TOOL = "common-name";
  const VIEW_ORDER = ["shared", "step1", "result"]; // 單頁表單、沒有分享視圖（分享連結直接開結果）
  const formCard = form.closest(".form-card");
  const rankingEl = $("cn-ranking");
  const guideEl = document.querySelector(".tool-guide");
  let viewHistory = null;
  let currentView = "step1";
  let focusFormOnShow = false;
  let data = null;
  let idx = null;
  let loadPromise = null;
  let soundMap = null; // 字 -> 主要讀音（注音含聲調）
  let altMap = null; // 字 -> 其他也算同音的讀音陣列（只有白名單內兩種唸法都常聽到的字，例如柏、濤），沒有的字不在裡面
  let soundPromise = null;

  // ---------- 工具函式 ----------

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // 「台」「臺」視為同一個字：查表一律用正規化後的字串當鍵，顯示時用官方資料裡的寫法。
  function norm(s) {
    return String(s).replace(/台/g, "臺");
  }

  function fmt(n) {
    return Number(n).toLocaleString("en-US");
  }

  // 「民國70年至79年」->「民國70至79年」
  function shortDecade(label) {
    return label.replace("年至", "至");
  }

  function edName(v) {
    return v + " 年版";
  }

  function gendersShown() {
    return state.gender === "any" ? GENDERS : [state.gender];
  }

  function genderPhrase(gs) {
    return gs.map((g) => GW[g]).join("、");
  }

  // 出處統一放在結果區最下方一行：各卡片查資料時呼叫 useSource 記下用到的版本，render 最後再組成一行。
  const usedEditions = new Set();

  function useSource(v) {
    usedEditions.add(v);
    return "";
  }

  function sourcesHtml() {
    const parts = ["112", "107", "105"].filter((v) => usedEditions.has(v)).map((v) => {
      const ed = data.ed[v];
      return esc(edName(v)) + "（" + esc(ed.published) + "出版，資料基準日民國" + esc(ed.basis) +
        '，<a href="' + esc(ed.url) + '" target="_blank" rel="noopener">官方 PDF</a>）';
    });
    return "出處：內政部《" + esc(data.book) + "》" + parts.join("、") + "。";
  }

  // ---------- 資料 ----------

  function pairsToMap(list) {
    const m = new Map();
    list.forEach((row, i) => m.set(norm(row[0]), { rank: i + 1, count: row[1], name: row[0] }));
    return m;
  }

  function buildIndex(d) {
    const out = { ed: {} };
    Object.keys(d.ed).forEach((v) => {
      const e = d.ed[v];
      const x = {};
      ["given", "full", "single", "redup"].forEach((t) => {
        if (!e[t]) return;
        x[t] = { m: pairsToMap(e[t].m), f: pairsToMap(e[t].f) };
      });
      x.unisex = new Map();
      e.unisex.forEach((row, i) => x.unisex.set(norm(row[0]), { rank: i + 1, total: row[1], male: row[2], female: row[3], name: row[0] }));
      out.ed[v] = x;
    });
    const s = d.surnames;
    out.surname1 = new Set(Array.from(s.single).map(norm));
    out.surname2 = new Map(s.double.map((row) => [norm(row[0]), row[1]]));
    return out;
  }

  function loadData() {
    if (!loadPromise) {
      loadPromise = fetch(DATA_URL)
        .then((r) => {
          if (!r.ok) throw new Error("HTTP " + r.status);
          return r.json();
        })
        .then((d) => {
          data = d;
          idx = buildIndex(d);
          return d;
        });
    }
    return loadPromise;
  }

  // 字音表：{ sounds: { "ㄧˊ": "宜怡…" }, alt: { "柏": ["ㄅㄛˊ"] } }，載入後翻成「字 -> 主要讀音」與「字 -> 其他讀音」
  function loadSounds() {
    if (!soundPromise) {
      soundPromise = fetch(SOUNDS_URL)
        .then((r) => {
          if (!r.ok) throw new Error("HTTP " + r.status);
          return r.json();
        })
        .then((d) => {
          const m = new Map();
          Object.keys(d.sounds).forEach((zy) => Array.from(d.sounds[zy]).forEach((ch) => m.set(ch, zy)));
          const a = new Map();
          Object.keys(d.alt || {}).forEach((ch) => a.set(ch, d.alt[ch]));
          altMap = a;
          soundMap = m;
          return m;
        })
        .catch((e) => {
          soundPromise = null; // 下次查詢可以再試
          throw e;
        });
    }
    return soundPromise;
  }

  // 一串字的讀音。查得到回傳 { zy: [主要讀音…], sets: [該字所有算同音的讀音…] }，有字查不到回傳 { missing: 那個字 }
  function soundsOf(text) {
    const zy = [];
    const sets = [];
    for (const ch of Array.from(text)) {
      const s = soundMap.get(ch);
      if (!s) return { missing: ch };
      zy.push(s);
      const alt = altMap && altMap.get(ch);
      sets.push(alt ? [s].concat(alt) : [s]);
    }
    return { zy, sets };
  }

  // 同音：字數相同，而且每個位置兩字的讀音（主要讀音加又音、語音）至少有一個相同
  function sameSoundSets(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!a[i].some((z) => b[i].indexOf(z) >= 0)) return false;
    }
    return true;
  }

  // 只靠又音才同音的位置要說明，例如「柏也唸ㄅㄞˇ，與「百」同音」；兩字相同或主要讀音相同的位置不說明。
  // a 是查詢的名字、b 是列出的名字（都不含姓）。用到又音的字是「又音裡有對方主要讀音」的那個字；多個位置用「；」連接，沒有要說明的回傳空字串。
  function altNote(a, b) {
    const x = Array.from(a);
    const y = Array.from(b);
    const out = [];
    for (let i = 0; i < x.length && i < y.length; i++) {
      const p = x[i];
      const q = y[i];
      if (norm(p) === norm(q)) continue;
      const sp = soundMap.get(p);
      const sq = soundMap.get(q);
      if (sp === sq) continue;
      const ap = (altMap && altMap.get(p)) || [];
      const aq = (altMap && altMap.get(q)) || [];
      if (ap.indexOf(sq) >= 0) out.push(p + "也唸" + sq + "，與「" + q + "」同音");
      else if (aq.indexOf(sp) >= 0) out.push(q + "也唸" + sp + "，與「" + p + "」同音");
    }
    return out.join("；");
  }

  // ---------- 輸入檢查 ----------

  // 共用的字元檢查；what 是「名字」或「姓氏」，max 是字數上限。
  function checkField(raw, what, max, example) {
    const s = String(raw || "").replace(SPACE_RE, "");
    if (!s) return { text: "" };
    if (ZHUYIN_RE.test(s)) return { error: what + "看起來是注音，請改成中文字，例如「" + example + "」。" };
    if (!HAN_RE.test(s)) return { error: what + "只能填中文字，不能有英文、數字或符號。" };
    if (Array.from(s).length > max) return { error: what + "最多 " + max + " 個字。" };
    return { text: s };
  }

  function checkGiven(raw) {
    const r = checkField(raw, "名字", MAX_GIVEN, "怡君");
    if (!r.error && !r.text) return { error: "請先填名字（不含姓）。" };
    return r;
  }

  function checkSurname(raw) {
    return checkField(raw, "姓氏", MAX_SURNAME, "陳");
  }

  function isKnownSurname(s) {
    const k = norm(s);
    return Array.from(s).length === 1 ? idx.surname1.has(k) : idx.surname2.has(k);
  }

  // ---------- 各段結果 ----------
  // 版面（第八十七節第 398 點改版）：先一張「有多常見」結論卡，直接回答使用者想知道的事；
  // 接著依關心程度排：排名變化、哪個出生年代最常取、收合的更多資訊（用字、男女通用）。
  // 限制說明不混在各段正文裡，集中在結果最下方的註記；版本、基準日只出現在出處那一行。

  const notes = new Set();
  const NOTE_TEXT = {
    alive: "人數是統計當時還在世、設有戶籍的人，不是歷年來取過這個名字的總人數。",
    cap: "官方只公布前 100 名（疊字名字是前 20 名）的人數。不在名單裡的名字沒有確切人數，這裡用名單最後一名的人數當上限，所以寫「至多」。",
    trend: "排名變化只比名次、不比人數，因為年紀較大的名字，人數會隨死亡、遷出逐年變少。",
    decade: "每個出生年代只公布前 10 名，沒列出的年代就是沒進前 10 名。",
    f112: "民國 112 年的統計裡，民國 10 至 49 年出生的女生人數比 107 年明顯變多，書中沒有說明原因，這幾個年代不適合拿來跟 107 年比較。",
    redup: "疊字名字排行只有民國 112 年有統計。",
    chars: "用字是本站依前 100 名名單數出來的，只算出現在幾個名字裡，不是全國用字統計。",
    unisex: "男女通用姓名是男生、女生人數各占 40% 至 60% 的姓名。",
    homo: "讀音相同是指每個字的讀音（含聲調）都一樣；少數兩種唸法都常聽到的字（例如「柏」唸ㄅㄛˊ或ㄅㄞˇ）兩種都算。其他多音字只取一種常見唸法，可能跟你的唸法不同；讀音以教育部《重編國語辭典修訂本》為準，辭典沒收的字參考數位發展部，CNS11643中文標準交換碼全字庫網站，另參考 Unicode Unihan 資料庫。",
  };
  const NOTE_ORDER = ["alive", "cap", "unisex", "trend", "decade", "f112", "redup", "homo"]; // chars 放在收合區裡；unisex 只在結論卡用到時列在這裡

  function cardHtml(id, heading, body, extraClass) {
    return '<section class="cn-card' + (extraClass ? " " + extraClass : "") + '" id="' + id + '"><h3>' + esc(heading) + "</h3>" + body + "</section>";
  }

  function statHtml(numHtml, label) {
    return '<div class="cn-stat"><span class="cn-stat-num">' + numHtml + '</span><span class="cn-stat-label">' + esc(label) + "</span></div>";
  }

  const rankNum = (r) => "<small>第</small>" + r + "<small>名</small>";
  const countNum = (c) => fmt(c) + "<small>人</small>";

  function isRedup(given) {
    const a = Array.from(given);
    return a.length === 2 && a[0] === a[1];
  }

  function lookupGiven(given, v) {
    const mode = Array.from(given).length === 1 ? "single" : "given";
    const lists = data.ed[v][mode];
    const res = {};
    GENDERS.forEach((g) => {
      res[g] = { hit: idx.ed[v][mode][g].get(norm(given)), last: lists[g][lists[g].length - 1] };
    });
    return { mode, word: mode === "single" ? "單名" : "名字", res };
  }

  function lookupRedup(given) {
    if (!isRedup(given)) return null;
    const lists = data.ed["112"].redup;
    const res = {};
    GENDERS.forEach((g) => {
      res[g] = { hit: idx.ed["112"].redup[g].get(norm(given)), last: lists[g][lists[g].length - 1] };
    });
    return res;
  }

  // 各性別進過前 10 名的出生年代
  function decadeHits(given, v) {
    const out = {};
    GENDERS.forEach((g) => {
      out[g] = [];
      data.ed[v].decades.forEach((d) => {
        const i = d[g].findIndex((row) => norm(row[0]) === norm(given));
        if (i >= 0) out[g].push({ label: shortDecade(d.label), key: d.key, rank: i + 1, count: d[g][i][1] });
      });
    });
    return out;
  }

  function bestOf(hits) {
    return hits.reduce((a, b) => (b.rank < a.rank || (b.rank === a.rank && b.count > a.count) ? b : a));
  }

  // 「有多常見」：名字本身（不含姓）。回傳 { html, usedDecadeLead }
  function givenCard(given, v, info, redup, dec) {
    const gs = gendersShown();
    const found = gs.filter((g) => info.res[g].hit);
    const redupFound = redup ? gs.filter((g) => redup[g].hit) : [];
    let lead = "";
    let stats = "";
    const extra = [];
    let usedDecadeLead = false;
    useSource(v);
    notes.add("alive");

    if (found.length) {
      lead = "「" + esc(given) + "」" + found.map((g) => {
        const r = info.res[g].hit.rank;
        return r === 1 ? "是全國最多" + GW[g] + "用的" + info.word : "在全國" + GW[g] + info.word + "裡排第 " + r + " 名";
      }).join("，也") + "。";
      found.forEach((g) => {
        const h = info.res[g].hit;
        stats += statHtml(rankNum(h.rank), GW[g] + info.word + "排名") + statHtml(countNum(h.count), "全國叫「" + given + "」的" + GW[g]);
      });
    } else if (redupFound.length) {
      // 疊字名字沒進一般前 100 名、但在疊字排行裡：疊字排行就是最直接的答案
      useSource("112");
      if (v !== "112") notes.add("redup");
      lead = "「" + esc(given) + "」" + redupFound.map((g) => {
        const r = redup[g].hit.rank;
        return r === 1 ? "是全國最多" + GW[g] + "用的疊字名字" : "在全國" + GW[g] + "疊字名字裡排第 " + r + " 名";
      }).join("，也") + "。";
      redupFound.forEach((g) => {
        const h = redup[g].hit;
        stats += statHtml(rankNum(h.rank), GW[g] + "疊字名字排名") + statHtml(countNum(h.count), "全國叫「" + given + "」的" + GW[g]);
      });
      extra.push("一般名字的前 100 名裡沒有「" + esc(given) + "」，疊字名字另有一份排行。");
    } else {
      notes.add("cap");
      lead = "「" + esc(given) + "」未進前 100 名，官方沒有公布人數。";
      extra.push("全國叫這個名字的" + gs.map((g) => GW[g] + "至多 <strong>" + fmt(info.res[g].last[1]) + "</strong> 人").join("、") + "（此為第 100 名的人數）。");
      const hitGs = gs.filter((g) => dec[g].length);
      if (hitGs.length) {
        notes.add("decade");
        const parts = hitGs.map((g) => {
          const b = bestOf(dec[g]);
          return b.label + "出生的" + GW[g] + "裡，它排第 <strong>" + b.rank + "</strong> 名（" + fmt(b.count) + " 人）";
        });
        extra.push("不過在" + parts.join("；在") + "。");
        usedDecadeLead = true;
      }
    }

    // 有填性別、但名字在另一個性別的名單裡：提示改選，不另外列一大段
    if (state.gender !== "any") {
      const other = state.gender === "m" ? "f" : "m";
      const oh = info.res[other].hit;
      if (!found.length && oh) {
        extra.push("「" + esc(given) + "」在全國" + GW[other] + info.word + "裡排第 " + oh.rank + " 名，性別改選「不限」或「" + (other === "m" ? "男" : "女") + "」就會列出來。");
      }
    }

    // 疊字名字也進了一般前 100 名時，疊字排行當補充一句
    if (found.length && redupFound.length) {
      useSource("112");
      if (v !== "112") notes.add("redup");
      extra.push("在疊字名字裡" + redupFound.map((g) => GW[g] + "排第 " + redup[g].hit.rank + " 名").join("、") + "。");
    }

    if (Array.from(given).length === 3) {
      extra.push('<span class="cn-tip">常見名字前 100 名都是兩個字。如果第一個字是姓，請把它填到「姓氏」欄再查一次。</span>');
    }

    let body = '<p class="cn-lead">' + lead + "</p>";
    if (stats) body += '<div class="cn-stats">' + stats + "</div>";
    body += extra.map((t) => "<p>" + t + "</p>").join("");
    return { html: cardHtml("cn-card-given", "「" + given + "」這個名字有多常見", body, "cn-verdict"), usedDecadeLead };
  }

  // 「有多常見」：全名（有填姓氏才有）。男女通用另外收在「更多資訊」。
  function fullCard(surname, given, v) {
    const full = surname + given;
    const gs = gendersShown();
    const lists = data.ed[v].full;
    const found = gs.filter((g) => idx.ed[v].full[g].get(norm(full)));
    let usedUnisex = false;
    let lead;
    let stats = "";
    const extra = [];
    useSource(v);
    notes.add("alive");
    if (found.length) {
      lead = "「" + esc(full) + "」" + found.map((g) => {
        const r = idx.ed[v].full[g].get(norm(full)).rank;
        return r === 1 ? "是全國同名同姓最多的" + GW[g] + "姓名" : "在全國同名同姓最多的" + GW[g] + "姓名裡排第 " + r + " 名";
      }).join("，也") + "。";
      found.forEach((g) => {
        const h = idx.ed[v].full[g].get(norm(full));
        stats += statHtml(rankNum(h.rank), GW[g] + "同名同姓排名") + statHtml(countNum(h.count), "全國叫「" + full + "」的" + GW[g]);
      });
    } else if (idx.ed[v].unisex.get(norm(full))) {
      const u = idx.ed[v].unisex.get(norm(full));
      notes.add("unisex");
      usedUnisex = true;
      lead = "「" + esc(full) + "」" + (u.rank === 1 ? "是全國男女都有人用、人數最多的同名同姓姓名" : "在全國男女都有人用的同名同姓姓名裡排第 " + u.rank + " 名") + "。";
      stats += statHtml(rankNum(u.rank), "男女通用姓名排名") + statHtml(countNum(u.total), "全國叫「" + full + "」的人");
      extra.push("其中男生 " + fmt(u.male) + " 人、女生 " + fmt(u.female) + " 人。");
    } else {
      notes.add("cap");
      lead = "「" + esc(full) + "」未進前 100 名，官方沒有公布人數。";
      extra.push("全國叫這個名字的" + gs.map((g) => GW[g] + "至多 <strong>" + fmt(lists[g][lists[g].length - 1][1]) + "</strong> 人").join("、") + "（此為第 100 名的人數）。");
    }
    const tips = [];
    if (!isKnownSurname(surname)) tips.push("「" + surname + "」不在官方的姓氏統計裡，請確認有沒有打錯字；這裡仍照你填的姓查詢。");
    if (tips.length) extra.push('<span class="cn-tip">' + esc(tips.join("")) + "</span>");
    let body = '<p class="cn-lead">' + lead + "</p>";
    if (stats) body += '<div class="cn-stats">' + stats + "</div>";
    body += extra.map((t) => "<p>" + t + "</p>").join("");
    return { html: cardHtml("cn-card-full", "「" + full + "」同名同姓有多少人", body, "cn-verdict"), usedUnisex };
  }

  // 「讀音相同的名字」：只在選了「連同音名字一起查」時出現。逐字比對注音（含聲調），每個字的主要讀音與又音、語音都算（sameSoundSets），只看所選版本的前 100 名。
  // 名字榜列出讀音相同的名字；有填姓氏時，同名同姓榜另外列出同姓、名字讀音相同的姓名。
  function homoCard(surname, given, v, info) {
    const heading = "讀音相同的名字";
    if (!soundMap) return cardHtml("cn-card-homo", heading, "<p>字音表載入失敗，請重新整理頁面再試一次。</p>");
    const mine = soundsOf(given);
    if (mine.missing) {
      return cardHtml("cn-card-homo", heading, "<p>字音表裡查不到「" + esc(mine.missing) + "」的讀音，所以沒有列出讀音相同的名字。</p>");
    }
    useSource(v);
    notes.add("homo");
    const gs = gendersShown();
    const sameSound = (s) => {
      const r = soundsOf(s);
      return !r.missing && sameSoundSets(mine.sets, r.sets);
    };
    const byGiven = {};
    const byFull = {};
    const sl = Array.from(surname).length;
    gs.forEach((g) => {
      byGiven[g] = [];
      data.ed[v][info.mode][g].forEach((row, i) => {
        if (norm(row[0]) !== norm(given) && sameSound(row[0])) byGiven[g].push({ name: row[0], s: "", n: row[0], rank: i + 1, count: row[1], note: altNote(given, row[0]) });
      });
      byFull[g] = [];
      if (!surname) return;
      data.ed[v].full[g].forEach((row, i) => {
        const a = Array.from(row[0]);
        const rest = a.slice(sl).join("");
        if (norm(a.slice(0, sl).join("")) === norm(surname) && norm(rest) !== norm(given) && sameSound(rest)) {
          byFull[g].push({ name: row[0], s: a.slice(0, sl).join(""), n: rest, rank: i + 1, count: row[1], note: altNote(given, rest) });
        }
      });
    });
    const section = (title, byG) => {
      let h = '<p class="cn-lead-sm">' + esc(title) + "</p>";
      gs.forEach((g) => {
        const rows = byG[g];
        if (rows.length) {
          // 名字連到它自己的查詢結果：名字榜的名字不帶姓，同名同姓榜的姓名帶姓；性別用它所在的榜，版本與比對範圍沿用目前的
          h += (gs.length > 1 ? '<p class="cn-homo-sound">' + GW[g] + "：如下</p>" : "") + '<ul class="cn-homo-list">' +
            rows.map((r) => '<li><a class="cn-homo-link" translate="no" href="' + esc(location.pathname + queryHash(r.s, r.n, g)) + '" data-s="' + esc(r.s) +
              '" data-n="' + esc(r.n) + '" data-g="' + g + '"><strong>' + esc(r.name) + "</strong></a> <small>第 " + r.rank + " 名，" + fmt(r.count) + " 人</small>" +
              (r.note ? "<br><small>（" + esc(r.note) + "）</small>" : "") + "</li>").join("") + "</ul>";
        } else if (gs.length > 1) {
          h += '<p class="cn-homo-sound">' + GW[g] + "：沒有</p>";
        }
      });
      return h;
    };
    const anyGiven = gs.some((g) => byGiven[g].length);
    const anyFull = gs.some((g) => byFull[g].length);
    let body = '<p class="cn-lead">「' + esc(given) + "」唸作 " + esc(mine.zy.join(" ")) + "。</p>";
    if (!anyGiven && !anyFull) {
      body += "<p>前 100 名裡沒有其他讀音相同的" + (surname ? "名字或姓名" : "名字") + "。</p>";
    } else {
      body += anyGiven ? section("名字榜（不含姓）", byGiven) : "<p>名字榜前 100 名裡沒有其他讀音相同的名字。</p>";
      if (surname) {
        body += anyFull ? section("同名同姓榜（" + surname + "姓）", byFull)
          : "<p>同名同姓榜前 100 名裡，沒有姓「" + esc(surname) + "」而且讀音相同的姓名。</p>";
      }
    }
    return cardHtml("cn-card-homo", heading, body);
  }

  function trendSvg(given, g, ranks) {
    const W = 340, H = 180, L = 56, R = 24, T = 20, PH = 118; // 高度壓低，手機上不要留太多白
    const PW = W - L - R;
    const x = (v) => L + ((TREND_YEARS[v] - 105) / 7) * PW;
    const y = (rank) => T + ((rank - 1) / 99) * PH;
    let s = '<svg class="cn-trend-svg" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' +
      esc("「" + given + "」" + GW[g] + "排名：" + TREND_EDITIONS.map((v) => "民國 " + v + " 年" + (ranks[v] ? "第 " + ranks[v].rank + " 名" : "沒進前 100 名")).join("，")) + '">';
    [1, 25, 50, 75, 100].forEach((r) => {
      s += '<line class="cn-trend-grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(r) + '" y2="' + y(r) + '"/>';
      s += '<text class="cn-trend-axis" x="' + (L - 8) + '" y="' + (y(r) + 4) + '" text-anchor="end">第' + r + "名</text>";
    });
    for (let i = 0; i < TREND_EDITIONS.length - 1; i++) {
      const a = TREND_EDITIONS[i], b = TREND_EDITIONS[i + 1];
      if (ranks[a] && ranks[b]) {
        s += '<line class="cn-trend-line" x1="' + x(a) + '" y1="' + y(ranks[a].rank) + '" x2="' + x(b) + '" y2="' + y(ranks[b].rank) + '"/>';
      }
    }
    TREND_EDITIONS.forEach((v) => {
      const cx = x(v);
      const anchor = v === "105" ? "start" : v === "112" ? "end" : "middle";
      const lx = v === "105" ? cx - 4 : v === "112" ? cx + 4 : cx;
      s += '<text class="cn-trend-xlabel" x="' + lx + '" y="' + (T + PH + 26) + '" text-anchor="' + anchor + '">' + v + " 年</text>";
      if (ranks[v]) {
        const cy = y(ranks[v].rank);
        const ly = cy < T + 16 ? cy + 18 : cy - 10;
        s += '<circle class="cn-trend-dot" cx="' + cx + '" cy="' + cy + '" r="4.5"/>';
        s += '<text class="cn-trend-label" x="' + cx + '" y="' + ly + '" text-anchor="' + anchor + '">第' + ranks[v].rank + "名</text>";
      } else {
        s += '<line class="cn-trend-miss-line" x1="' + cx + '" x2="' + cx + '" y1="' + T + '" y2="' + (T + PH) + '"/>';
      }
    });
    return s + "</svg>";
  }

  // 一句話講排名怎麼變
  function trendSentence(ranks) {
    const have = TREND_EDITIONS.filter((v) => ranks[v]);
    const miss = TREND_EDITIONS.filter((v) => !ranks[v]);
    if (have.length === 1) {
      return "只有民國 " + have[0] + " 年進了前 100 名（第 " + ranks[have[0]].rank + " 名），" + miss.join("、") + " 年都沒進。";
    }
    const a = have[0], b = have[have.length - 1];
    const ra = ranks[a].rank, rb = ranks[b].rank;
    let s;
    if (have.every((v) => ranks[v].rank === ra)) s = "三次統計都排第 " + ra + " 名。";
    else if (rb < ra) s = "從民國 " + a + " 年的第 " + ra + " 名升到 " + b + " 年的第 " + rb + " 名。";
    else if (rb > ra) s = "從民國 " + a + " 年的第 " + ra + " 名降到 " + b + " 年的第 " + rb + " 名。";
    else s = "民國 " + a + " 年、" + b + " 年都排第 " + ra + " 名。";
    if (miss.length) s += miss.join("、") + " 年沒進前 100 名。";
    return s;
  }

  function trendCard(given, info) {
    const per = [];
    gendersShown().forEach((g) => {
      const ranks = {};
      TREND_EDITIONS.forEach((v) => {
        const hit = idx.ed[v][info.mode][g].get(norm(given));
        if (hit) ranks[v] = hit;
      });
      if (Object.keys(ranks).length) per.push({ g, ranks });
    });
    if (!per.length) return "";
    TREND_EDITIONS.forEach(useSource);
    notes.add("trend");
    const label = (g) => (per.length > 1 ? GW[g] + "：" : "");
    let body = "";
    per.forEach(({ g, ranks }) => {
      const n = Object.keys(ranks).length;
      body += '<div class="cn-trend"><p class="cn-lead-sm">' + label(g) + esc(trendSentence(ranks)) + "</p>" +
        (n >= 2 ? trendSvg(given, g, ranks) : "") + "</div>";
    });
    return cardHtml("cn-card-trend", "這幾年排名有沒有變", '<div class="cn-trend-wrap">' + body + "</div>");
  }

  function decadeCard(given, v, dec, skipLead) {
    const gs = gendersShown().filter((g) => dec[g].length);
    if (!gs.length) return "";
    useSource(v);
    notes.add("decade");
    // 112 年女性民國 10 至 49 年出生人數的口徑問題：只有進榜年代落在這段時才註記
    if (v === "112" && gs.indexOf("f") >= 0 && dec.f.some((c) => { const y = Number((c.label.match(/民國(\d+)/) || [])[1]); return y >= 10 && y <= 40; })) notes.add("f112");
    let body = "";
    gs.forEach((g) => {
      const b = bestOf(dec[g]);
      if (!skipLead) {
        body += '<p class="cn-lead-sm">' + (gs.length > 1 ? GW[g] + "：" : "") + "在" + esc(b.label) + "出生的" + GW[g] + "裡排第 <strong>" + b.rank + "</strong> 名，是排名最高的年代。</p>";
      } else if (gs.length > 1) {
        body += '<p class="cn-lead-sm">' + GW[g] + "</p>";
      }
      body += '<ol class="cn-decade-grid">' + dec[g].map((c) =>
        '<li class="cn-decade-cell is-hit"><span class="cn-decade-label">' + esc(c.label) + '</span><span class="cn-decade-rank">第 ' + c.rank +
        ' 名</span><span class="cn-decade-count">' + fmt(c.count) + " 人</span></li>").join("") + "</ol>";
    });
    return cardHtml("cn-card-decade", "哪個年代出生的人最常取", body);
  }

  function nameList(names) {
    if (names.length <= LIST_LIMIT) return names.join("、");
    return names.slice(0, LIST_LIMIT).join("、") + " 等";
  }

  // 收合的「更多資訊」：用字、男女通用姓名
  function moreBlock(given, full, v, open, skipUnisex) {
    const e = data.ed[v];
    const gs = gendersShown();
    const uniq = [];
    Array.from(given).forEach((ch) => {
      if (!uniq.some((u) => norm(u) === norm(ch))) uniq.push(ch);
    });
    const u = full && !skipUnisex ? idx.ed[v].unisex.get(norm(full)) : null;
    let body = u ? '<h4 class="cn-more-title">名字裡的字常不常見</h4>' : "";
    uniq.forEach((ch) => {
      const names = [];
      gs.forEach((g) => e.given[g].forEach((row) => {
        if (norm(row[0]).indexOf(norm(ch)) >= 0 && names.indexOf(row[0]) < 0) names.push(row[0]);
      }));
      body += '<div class="cn-char"><p class="cn-char-head"><span class="cn-char-glyph" translate="no">' + esc(ch) + "</span>" +
        (names.length ? "出現在 <strong>" + names.length + "</strong> 個常見名字裡</p>" + '<p class="cn-char-names" translate="no">' + esc(nameList(names)) + "</p>"
          : "沒有出現在前 100 名的" + genderPhrase(gs) + "名字裡</p>") + "</div>";
    });
    useSource(v);
    body += '<p class="cn-more-note">' + esc(NOTE_TEXT.chars) + "</p>";
    if (u) {
      body += '<h4 class="cn-more-title">男女都有人用的姓名</h4><p>「' + esc(full) + "」在男女通用的同名同姓姓名裡排第 <strong>" + u.rank +
        "</strong> 名，男生 " + fmt(u.male) + " 人、女生 " + fmt(u.female) + ' 人。</p><p class="cn-more-note">' + esc(NOTE_TEXT.unisex) + "</p>";
    }
    return '<details class="cn-more"' + (open ? " open" : "") + '><summary>更多資訊：名字裡的字' + (u ? "、男女通用姓名" : "") +
      "</summary>" + body + "</details>";
  }

  function notesHtml() {
    const items = NOTE_ORDER.filter((k) => notes.has(k)).map((k) => "<li>" + esc(NOTE_TEXT[k]) + "</li>");
    return items.length ? '<ul class="cn-footnotes">' + items.join("") + "</ul>" : "";
  }

  // ---------- 查詢流程 ----------

  function setFieldError(inputEl, errEl, msg) {
    errEl.textContent = msg || "";
    errEl.hidden = !msg;
    inputEl.classList.toggle("field-invalid", !!msg);
    if (msg) inputEl.setAttribute("aria-invalid", "true");
    else inputEl.removeAttribute("aria-invalid");
  }

  // 改網址 # 參數時要保留 history.state（createViewHistory 記的 ngView／ngDepth／ngSid），不能傳 null。
  // 查詢條件寫成 # 參數；比對範圍、資料版本沿用目前的選擇
  function queryHash(surname, given, gender) {
    const params = new URLSearchParams();
    params.set("q", given);
    if (surname) params.set("s", surname);
    if (gender !== "any") params.set("g", gender);
    if (state.match === "homo") params.set("h", "1");
    if (state.edition !== DEFAULT_EDITION) params.set("v", state.edition);
    return "#" + params.toString();
  }

  function writeHash(q) {
    const base = location.pathname + location.search;
    if (!q) {
      if (location.hash) history.replaceState(history.state, "", base);
      return;
    }
    history.replaceState(history.state, "", base + queryHash(q.surname, q.given, state.gender));
  }

  // 在所有版本的名單裡找跟輸入（台／臺視為相同）一致的名字，回傳官方寫法；找不到就照輸入。
  function officialGiven(given) {
    const k = norm(given);
    for (const v of Object.keys(idx.ed)) {
      for (const t of ["given", "single", "redup"]) {
        const tbl = idx.ed[v][t];
        if (!tbl) continue;
        for (const g of GENDERS) {
          const hit = tbl[g].get(k);
          if (hit) return hit.name;
        }
      }
      for (const d of data.ed[v].decades) {
        for (const g of GENDERS) {
          const row = d[g].find((r) => norm(r[0]) === k);
          if (row) return row[0];
        }
      }
    }
    return given;
  }

  function officialFull(full) {
    const k = norm(full);
    for (const v of Object.keys(idx.ed)) {
      for (const g of GENDERS) {
        const hit = idx.ed[v].full[g].get(k);
        if (hit) return hit.name;
      }
      const u = idx.ed[v].unisex.get(k);
      if (u) return u.name;
    }
    return full;
  }

  function render(q) {
    usedEditions.clear();
    notes.clear();
    const v = state.edition;
    const given = officialGiven(q.given);
    const fullOfficial = q.surname ? officialFull(q.surname + q.given) : "";
    const surname = q.surname ? Array.from(fullOfficial).slice(0, Array.from(q.surname).length).join("") : "";
    const full = surname + given;
    const shown = q.surname ? full : given;
    titleEl.textContent = "「" + shown + "」的查詢結果";
    shareBtn.textContent = "分享「" + shown + "」的查詢結果";

    // 上方小字只在台／臺換成官方寫法時出現
    const typed = q.surname + q.given;
    splitEl.textContent = shown !== typed ? "「台」「臺」視為同一個字，結果照官方資料寫作「" + shown + "」。" : "";
    splitEl.hidden = !splitEl.textContent;

    const info = lookupGiven(given, v);
    const redup = lookupRedup(given);
    const dec = decadeHits(given, v);
    const gc = givenCard(given, v, info, redup, dec);
    const parts = [];
    let fc = null;
    if (q.surname) {
      fc = fullCard(surname, given, v);
      parts.push(fc.html);
    }
    parts.push(gc.html);
    if (state.match === "homo") parts.push(homoCard(surname, given, v, info));
    parts.push(trendCard(given, info));
    parts.push(decadeCard(given, v, dec, gc.usedDecadeLead));
    // 名字不在任何名單裡時，用字是唯一的線索，預設展開
    const nothingElse = !gendersShown().some((g) => info.res[g].hit || dec[g].length || (redup && redup[g].hit));
    parts.push(moreBlock(given, q.surname ? full : "", v, nothingElse, fc && fc.usedUnisex));
    cardsEl.innerHTML = parts.join("");
    sourceEl.innerHTML = notesHtml() + '<p class="cn-source">' + sourcesHtml() + "</p>";
    resultEl.hidden = false;
  }

  // 只負責畫面切換，不碰 history（比照 english-name 的 showView）。
  // 結果畫面只顯示結果；表單畫面顯示表單、排行表、說明區。
  function showView(view) {
    if (view !== "result" || !state.query) view = "step1";
    currentView = view;
    const isResult = view === "result";
    formCard.hidden = isResult;
    if (rankingEl) rankingEl.hidden = isResult;
    if (guideEl) guideEl.hidden = isResult;
    resultEl.hidden = !isResult;
    NG.scrollToWorkArea(isResult ? resultEl : formCard);
    if (isResult) {
      titleEl.focus({ preventScroll: true });
    } else if (focusFormOnShow) {
      focusFormOnShow = false;
      input.focus({ preventScroll: true });
    }
  }

  // opts.restoreDepth：重新整理停在結果畫面時，改寫目前這筆紀錄，不再多推一筆。
  function runQuery(rawSurname, rawGiven, opts) {
    const sr = checkSurname(rawSurname);
    const gr = checkGiven(rawGiven);
    setFieldError(surnameInput, surnameErrorEl, sr.error);
    setFieldError(input, errorEl, gr.error);
    if (sr.error || gr.error) {
      if (currentView === "result") viewHistory.backTo("step1");
      return;
    }
    const q = { surname: sr.text, given: gr.text };
    loadingEl.hidden = !!data && (state.match !== "homo" || !!soundMap);
    // 字音表只有選了同音才載入；載入失敗不擋住原本的查詢，同音卡片會自己說明
    Promise.all([loadData(), state.match === "homo" ? loadSounds().catch(() => null) : null])
      .then(() => {
        loadingEl.hidden = true;
        state.query = q;
        render(q);
        if (opts && typeof opts.restoreDepth === "number") viewHistory.replace("result", opts.restoreDepth);
        else if (currentView !== "result") viewHistory.forward("result");
        writeHash(q);
        showView("result");
      })
      .catch(() => {
        loadingEl.hidden = true;
        setFieldError(input, errorEl, "資料載入失敗，請重新整理頁面再試一次。");
        if (currentView === "result") viewHistory.backTo("step1");
      });
  }

  function setGender(g) {
    state.gender = g;
    genderRow.querySelectorAll(".option-btn").forEach((b) => {
      const on = b.dataset.value === g;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function setMatch(m) {
    state.match = m === "homo" ? "homo" : "exact";
    matchRow.querySelectorAll(".option-btn").forEach((b) => {
      const on = b.dataset.value === state.match;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function setEdition(v) {
    state.edition = v;
    editionSel.value = v;
  }

  // ---------- 事件 ----------

  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    runQuery(surnameInput.value, input.value);
  });

  input.addEventListener("input", () => {
    if (!errorEl.hidden) setFieldError(input, errorEl, "");
  });

  surnameInput.addEventListener("input", () => {
    if (!surnameErrorEl.hidden) setFieldError(surnameInput, surnameErrorEl, "");
  });

  genderRow.addEventListener("click", (ev) => {
    const btn = ev.target.closest(".option-btn");
    if (!btn) return;
    setGender(btn.dataset.value);
  });

  matchRow.addEventListener("click", (ev) => {
    const btn = ev.target.closest(".option-btn");
    if (!btn) return;
    setMatch(btn.dataset.value);
  });

  editionSel.addEventListener("change", () => {
    setEdition(editionSel.value);
  });

  // 排行表點名字：帶入名字、清空姓氏、用那個名字的性別與最新版查詢，切到結果畫面
  document.addEventListener("click", (ev) => {
    const btn = ev.target.closest(".cn-name-btn");
    if (!btn) return;
    input.value = btn.dataset.name;
    surnameInput.value = "";
    setGender(btn.dataset.gender);
    setEdition(DEFAULT_EDITION);
    runQuery("", btn.dataset.name);
  });

  // 「讀音相同的名字」裡的名字：一般點擊直接在頁面內查那個名字；Ctrl、Cmd、Shift 或中鍵點擊照瀏覽器預設（開新分頁）
  document.addEventListener("click", (ev) => {
    const a = ev.target.closest("a.cn-homo-link");
    if (!a || ev.button !== 0 || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey) return;
    ev.preventDefault();
    input.value = a.dataset.n;
    surnameInput.value = a.dataset.s;
    setGender(a.dataset.g);
    runQuery(a.dataset.s, a.dataset.n);
  });

  const rankToggle = $("cn-rank-toggle");
  if (rankToggle && rankingEl) {
    rankToggle.addEventListener("click", () => {
      const open = rankingEl.classList.toggle("is-expanded");
      rankToggle.setAttribute("aria-expanded", open ? "true" : "false");
      rankToggle.textContent = open ? "只顯示前 30 名" : "顯示全部 100 名";
      if (!open) rankingEl.scrollIntoView({ block: "start" });
    });
  }

  // 修改條件：比照其他工具頁的 #btn-edit-form，退回表單畫面（等同瀏覽器上一頁），已填的姓氏、名字保留，聚焦名字欄。
  editBtn.addEventListener("click", () => {
    focusFormOnShow = true;
    viewHistory.backTo("step1");
  });

  // 分享：比照其他工具的「分享全部 N 個名字」，用 shared.js 的 NG.copyText 複製網址並跳同款提示。
  // 網址只留路徑與 # 參數（去掉 ?step=result），對方開啟時直接到結果畫面。
  shareBtn.addEventListener("click", () => {
    const shown = titleEl.textContent.replace(/的查詢結果$/, "");
    NG.copyText(location.origin + location.pathname + location.hash, "分享連結已複製，貼給朋友就能看到" + shown + "的查詢結果");
  });

  // ---------- 開頁 ----------

  function readHash() {
    if (!location.hash || location.hash.length < 2) return null;
    const p = new URLSearchParams(location.hash.slice(1));
    const q = p.get("q");
    if (!q) return null;
    const g = p.get("g");
    const v = p.get("v");
    return {
      q,
      s: p.get("s") || "",
      g: g === "m" || g === "f" ? g : "any",
      h: p.get("h") === "1",
      v: TREND_EDITIONS.indexOf(v) >= 0 ? v : DEFAULT_EDITION,
    };
  }

  function saveSession() {
    if (!viewHistory) return;
    NG.saveSession(TOOL, viewHistory.sid, {
      surname: surnameInput.value,
      given: input.value,
      gender: state.gender,
      match: state.match,
      edition: state.edition,
    });
  }

  function restoreSession(s) {
    if (!s) return;
    if (typeof s.surname === "string") surnameInput.value = s.surname.slice(0, 10);
    if (typeof s.given === "string") input.value = s.given.slice(0, 10);
    setGender(s.gender === "m" || s.gender === "f" ? s.gender : "any");
    setMatch(s.match);
    setEdition(TREND_EDITIONS.indexOf(s.edition) >= 0 ? s.edition : DEFAULT_EDITION);
  }

  function applyHash(h) {
    input.value = h.q;
    surnameInput.value = h.s;
    setGender(h.g);
    setMatch(h.h ? "homo" : "exact");
    setEdition(h.v);
  }

  setEdition(editionSel.value || DEFAULT_EDITION);
  loadData().catch(() => {});
  // 兩個畫面高度差很多，瀏覽器自動還原的捲動位置常停在說明區或排行表中間；改由 showView 自己捲到畫面頂端。
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  viewHistory = NG.createViewHistory({ hasShared: false, render: showView, viewOrder: VIEW_ORDER });
  window.addEventListener("pagehide", saveSession);
  const cur = viewHistory.current();
  const initial = readHash();
  if (cur) {
    // 重新整理，或從別頁按上一頁回到本頁
    restoreSession(NG.loadSession(TOOL, viewHistory.sid));
    if (cur.ngView === "result" && initial) {
      applyHash(initial);
      runQuery(initial.s, initial.q, { restoreDepth: cur.ngDepth });
    } else {
      viewHistory.replace("step1", cur.ngView === "step1" ? cur.ngDepth : 0);
      showView("step1");
    }
  } else if (initial) {
    // 分享連結：先把這筆記成表單畫面，再推一筆結果，按上一頁會回到表單
    applyHash(initial);
    viewHistory.replace("step1", 0);
    runQuery(initial.s, initial.q);
  } else {
    viewHistory.replace("step1", 0);
  }
})();
