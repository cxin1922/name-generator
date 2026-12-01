/*
  英文名字產生器（第一階段）工具邏輯。
  規格：docs/specs/english-name-design.md 第五節、第八節。
  單頁表單：性別（硬篩選）＋開頭字母（可複選，加分條件），每批固定 5 個。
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
    2: "近百年常見",
  };
  // 單頁表單沒有 step2，傳給 NG.createViewHistory 讓「修改條件」「全部清空」退回正確的紀錄筆數。
  const VIEW_ORDER = ["shared", "step1", "result"];

  let names = [];          // [{ name, gender, popularity }]
  let byName = new Map();  // name -> 資料列

  const state = { gender: DEFAULT_GENDER, letters: [] };

  let lastCandidates = [];   // 收藏、分享用的候選物件（不含字母符合與否）
  let lastLetterMatch = [];  // 跟 lastCandidates 一一對應：true／false；沒選字母時為 null
  // 本次瀏覽已出現過的名字，只存在記憶體。輪完時只移除「該層」的名字，不整個清空，
  // 避免字母符合層與補滿層互相清掉對方的紀錄。
  const seenNames = new Set();

  let viewHistory = null;
  let currentView = "step1";
  let hasSharedContent = false;

  function $(sel) { return document.querySelector(sel); }
  function $all(sel) { return Array.from(document.querySelectorAll(sel)); }

  // ---------- 資料 ----------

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

  // ---------- 初始化 ----------

  async function init() {
    buildLetterButtons();
    bindForm();
    bindResultActions();
    NG.initFavoritesDrawer(TOOL);
    NG.refreshFavorites();

    try {
      const data = await fetch("../data/english-names.json").then((r) => {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      });
      names = (data && Array.isArray(data.names) ? data.names : []).filter(isValidEntry);
    } catch (e) {
      names = [];
    }
    byName = new Map(names.map((n) => [n.name, n]));
    if (names.length === 0) {
      $("#btn-generate").disabled = true;
      NG.toast("名單載入失敗，請重新整理頁面");
    }
    refreshLetterAvailability(false);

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

  // 重新整理／上一頁回到本頁時，從 sessionStorage 還原表單與上一批結果；新開的瀏覽從頭開始。
  function initViewHistory() {
    viewHistory = NG.createViewHistory({ hasShared: hasSharedContent, render: showView, viewOrder: VIEW_ORDER });
    window.addEventListener("pagehide", saveSession);
    let view = hasSharedContent ? "shared" : "step1";
    let depth = 0;
    const cur = viewHistory.current();
    if (cur) {
      const session = NG.loadSession(TOOL, viewHistory.sid);
      if (session) {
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
    showView(view);
  }

  function saveSession() {
    if (!viewHistory) return;
    NG.saveSession(TOOL, viewHistory.sid, {
      state,
      lastCandidates: lastCandidates.map((c) => ({ name: c.name })),
      lastLetterMatch,
    });
  }

  function restoreSession(s) {
    const st = s && s.state ? s.state : {};
    state.gender = GENDERS.indexOf(st.gender) >= 0 ? st.gender : DEFAULT_GENDER;
    state.letters = Array.isArray(st.letters)
      ? st.letters.filter((l, i, arr) => LETTERS.indexOf(l) >= 0 && arr.indexOf(l) === i)
      : [];
    syncGenderButtons();
    refreshLetterAvailability(false);
    lastCandidates = sanitizeCandidates(s.lastCandidates);
    const flags = Array.isArray(s.lastLetterMatch) ? s.lastLetterMatch : [];
    lastLetterMatch = lastCandidates.map((c, i) => (typeof flags[i] === "boolean" ? flags[i] : null));
    if (lastCandidates.length > 0) renderCandidates();
  }

  // 只負責畫面切換，不碰 history。
  function showView(view) {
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
    NG.scrollToWorkArea($(".form-card"));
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
    $("#english-form").addEventListener("submit", (e) => {
      e.preventDefault();
      runGeneration();
    });
    $("#btn-reset-form").addEventListener("click", resetForm);
    $("#btn-reset-form-result").addEventListener("click", resetForm);
  }

  function formHasContent() {
    return state.gender !== DEFAULT_GENDER || state.letters.length > 0 || lastCandidates.length > 0;
  }

  // 全部是預設值直接清；有內容才確認。清表單、結果、已看過紀錄與 sessionStorage，收藏保留。
  function resetForm() {
    if (!viewHistory) return;
    if (formHasContent() && !window.confirm("確定要清空重新填寫嗎？已選的條件與目前的結果都會被清除。")) return;
    state.gender = DEFAULT_GENDER;
    state.letters = [];
    syncGenderButtons();
    refreshLetterAvailability(false);
    $("#letter-notice").textContent = "";
    $("#letter-notice").hidden = true;
    lastCandidates = [];
    lastLetterMatch = [];
    seenNames.clear();
    $("#candidate-grid").innerHTML = "";
    NG.clearSession(TOOL, viewHistory.sid);
    viewHistory.backTo("step1");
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

  function runGeneration() {
    if (names.length === 0 || !viewHistory) return;
    const { entries, matchFlags, notices } = sampleBatch(state.gender, state.letters.slice());
    lastCandidates = entries.map(buildCandidate);
    lastLetterMatch = matchFlags;
    renderCandidates();
    if (currentView !== "result") viewHistory.forward("result");
    showView("result");
    saveSession();
    if (notices.length > 0) NG.toast(notices);
  }

  function renderCandidates() {
    const grid = $("#candidate-grid");
    grid.innerHTML = "";
    lastCandidates.forEach((c, i) => grid.appendChild(renderCandidateCard(c, lastLetterMatch[i])));
    $("#result-title").textContent = "為你找到的 " + lastCandidates.length + " 個名字";
    $("#btn-share-all").textContent = "分享全部 " + lastCandidates.length + " 個名字";
  }

  // letterMatch：true／false 時標示字母符合與否（只在本次結果）；null／undefined 不標示（分享區）。
  function renderCandidateCard(c, letterMatch) {
    const card = document.createElement("div");
    card.className = "candidate-card";

    const name = document.createElement("div");
    name.className = "candidate-name";
    name.textContent = c.fullName;
    card.appendChild(name);

    const pop = document.createElement("div");
    pop.className = "candidate-meaning";
    pop.textContent = c.meaningSummary;
    card.appendChild(pop);

    const tagTexts = [];
    if (c.gender === "neutral") tagTexts.push({ text: "中性", cls: "" });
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
    candidates.forEach((c) => grid.appendChild(renderCandidateCard(c, null)));
  }

  init();
})();
