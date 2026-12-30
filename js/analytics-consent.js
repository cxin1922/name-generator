/*
  英文頁的 Google Analytics 同意視窗與設定（只有英文頁載入，標籤在 partials/en/ga4.html）。
  - 訪客按 Allow 之前不向 Google 發出任何請求。中文頁不受影響，仍由 partials/ga4.html 直接載入。
  - 視窗與設定的 HTML 在 partials/en/header.html，頁尾的 Analytics settings 在 partials/en/footer.html。
  - 說法要和英文隱私權政策一致，改行為時 /en/privacy 要一起改。
*/
(function () {
  var GA_ID = "G-KYNZ1KG69R";
  var GA_COOKIES = ["_ga", "_ga_KYNZ1KG69R"];
  // Google 官方的停用開關：設為 true 後，已經載入的 gtag.js 不再記錄新的事件、不寫 Cookie
  var GA_DISABLE = "ga-disable-" + GA_ID;
  // 存放內容：{"choice":"allow" 或 "deny","date":"ISO 時間"}
  var STORAGE_KEY = "ng_analytics_choice_en";
  var ASK_AGAIN_MONTHS = 6;
  var MESSAGES = {
    allow: "Choice saved. Google Analytics is on for the English pages.",
    deny: "Choice saved. Google Analytics is off for the English pages.",
    notSaved: "Your browser couldn't save this choice, so you may be asked again."
  };

  // 只有正式網域載入統計，本機與其他網域不送（和中文頁相同）
  var isProduction = /^(www\.)?getnamechop\.com$/.test(location.hostname);
  var choice = null;         // 目前的選擇：allow、deny、null（還沒選）
  var unsavedChoice = null;  // 瀏覽器存不住時，只在這一頁有效
  var loaded = false;

  // ---------- 選擇的存取 ----------

  // 選擇的日期加六個月。遇到沒有那一天的月份（8/31 加六個月）取該月最後一天，不會超過六個月。
  function askAgainTime(date) {
    var d = new Date(date.getTime());
    var day = d.getDate();
    d.setMonth(d.getMonth() + ASK_AGAIN_MONTHS);
    if (d.getDate() !== day) d.setDate(0);
    return d.getTime();
  }

  // 沒有存、內容壞掉、日期在未來、滿六個月、讀不到，都當成還沒選
  function readChoice() {
    try {
      var saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (!saved || (saved.choice !== "allow" && saved.choice !== "deny")) return null;
      var date = new Date(saved.date);
      var now = Date.now();
      return date.getTime() <= now && now < askAgainTime(date) ? saved.choice : null;
    } catch (e) {
      return null;
    }
  }

  function saveChoice(value) {
    try {
      var text = JSON.stringify({ choice: value, date: new Date().toISOString() });
      localStorage.setItem(STORAGE_KEY, text);
      return localStorage.getItem(STORAGE_KEY) === text;
    } catch (e) {
      // 新的存不進去時，舊的選擇也不能留著，否則改成不同意後下一頁又會載入
      try { localStorage.removeItem(STORAGE_KEY); } catch (e2) { /* 完全不能用時沒有舊的可刪 */ }
      return false;
    }
  }

  // ---------- Google Analytics ----------

  // gtag.js 會先把事件排隊，隔幾秒或離開頁面時才送。停用開關擋不住已經在排隊的資料（用真的 gtag.js 實測過），
  // 所以在它載入前包住兩個送資料的函式，目前不是「同意」時丟掉送往 Google 的資料。
  // 回傳成功的樣子，gtag.js 才不會改用別的方式重送。只在同意載入過的頁面才會包。
  var GOOGLE_HOST = /(^|\.)(google|google-analytics|googletagmanager|doubleclick)\.[a-z.]+$/;

  function isBlocked(target) {
    if (choice === "allow") return false;
    try {
      return GOOGLE_HOST.test(new URL(target && target.url ? target.url : String(target), location.href).hostname);
    } catch (e) {
      return false;
    }
  }

  function guardRequests() {
    var realFetch = window.fetch;
    var realBeacon = navigator.sendBeacon;
    if (realFetch) {
      window.fetch = function (target) {
        if (isBlocked(target)) return Promise.resolve(new Response(null, { status: 204 }));
        return realFetch.apply(window, arguments);
      };
    }
    if (realBeacon) {
      navigator.sendBeacon = function (target) {
        return isBlocked(target) ? true : realBeacon.apply(navigator, arguments);
      };
    }
  }

  function loadAnalytics() {
    if (loaded || !isProduction) return;
    loaded = true;
    guardRequests();
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag("js", new Date());
    window.gtag("config", GA_ID);
    var script = document.createElement("script");
    script.async = true;
    script.src = "https://www.googletagmanager.com/gtag/js?id=" + GA_ID;
    document.head.appendChild(script);
  }

  // Cookie 放在上層網域（.getnamechop.com），刪除時網域要一樣才刪得掉，所以每一層都試
  function deleteCookies() {
    var parts = location.hostname.split(".");
    var domains = [""];
    for (var i = 0; i < parts.length; i++) domains.push("; domain=" + parts.slice(i).join("."));
    GA_COOKIES.forEach(function (name) {
      domains.forEach(function (domain) {
        document.cookie = name + "=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/" + domain;
      });
    });
  }

  function apply(next) {
    choice = next;
    window[GA_DISABLE] = choice !== "allow";
    if (choice === "allow") loadAnalytics();
    else if (choice === "deny" || loaded) deleteCookies();
    render();
  }

  // ---------- 畫面 ----------

  var root = document.documentElement;
  var banner = document.getElementById("consent-banner");
  var settings = document.getElementById("consent-settings");
  var openItem = document.getElementById("consent-settings-item");
  var openBtn = document.getElementById("consent-settings-open");
  var closeBtn = document.getElementById("consent-settings-close");

  // 視窗固定在畫面底部，把高度告訴 CSS：頁面底部留出空間，右下角的按鈕往上移，都不會被蓋住
  function updateBannerSpace() {
    var open = !!banner && !banner.hidden;
    root.classList.toggle("consent-open", open);
    if (open) root.style.setProperty("--consent-h", banner.offsetHeight + "px");
    else root.style.removeProperty("--consent-h");
  }

  function render() {
    if (banner) banner.hidden = choice !== null;
    updateBannerSpace();
    Array.prototype.forEach.call(document.querySelectorAll("[data-consent-state]"), function (el) {
      el.hidden = el.getAttribute("data-consent-state") !== (choice || "none");
    });
  }

  // 用狀態訊息報讀，不搶焦點。設定開著時，外面的內容報讀不到，所以設定裡另有一個。
  // 存成功的訊息只給報讀軟體；存不住的訊息要看得見，在頁面上顯示 10 秒，在設定裡留到關閉。
  var hideTimer = null;

  function announce(message, visible) {
    clearTimeout(hideTimer);
    if (visible && !(settings && settings.open)) hideTimer = setTimeout(function () { announce("", false); }, 10000);
    Array.prototype.forEach.call(document.querySelectorAll("[data-consent-status]"), function (el) {
      var here = settings && settings.open ? settings.contains(el) : !(settings && settings.contains(el));
      el.classList.toggle("is-visible", here && visible);
      el.textContent = here ? message : "";
    });
  }

  function choose(value) {
    var saved = saveChoice(value);
    unsavedChoice = saved ? null : value;
    apply(value);
    announce(saved ? MESSAGES[value] : MESSAGES.notSaved, !saved);
  }

  Array.prototype.forEach.call(document.querySelectorAll("[data-consent-choice]"), function (btn) {
    btn.addEventListener("click", function () { choose(btn.getAttribute("data-consent-choice")); });
  });

  // 沒有 <dialog> 的舊瀏覽器不顯示入口，那些瀏覽器仍會看到第一次詢問的視窗
  if (settings && openBtn && typeof settings.showModal === "function") {
    openItem.hidden = false;
    openBtn.addEventListener("click", function () {
      announce("", false);
      settings.showModal();
    });
    closeBtn.addEventListener("click", function () { settings.close(); });
    // Esc 由瀏覽器處理，同樣會觸發 close，選擇不變
    settings.addEventListener("close", function () { openBtn.focus(); });
  }

  window.addEventListener("resize", updateBannerSpace);

  // ---------- 其他分頁改了選擇，或從上一頁快取回來 ----------

  function refresh() {
    var next = readChoice() || unsavedChoice;
    if (next !== choice) apply(next);
  }
  window.addEventListener("storage", function (event) {
    if (event.key === STORAGE_KEY || event.key === null) refresh();
  });
  window.addEventListener("pageshow", function (event) {
    if (event.persisted) refresh();
  });

  choice = readChoice();
  window[GA_DISABLE] = choice !== "allow";
  if (choice === "allow") loadAnalytics();
  render();
})();
