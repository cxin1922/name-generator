// 回到最上方按鈕（文章精選頁、FAQ 頁共用）：捲過第一屏才浮現，點擊捲回頂端。
(function () {
  // 依 <html lang> 取文字，zh-Hant 等都算 zh。首頁、文章精選頁、FAQ 頁沒有載入 shared.js，所以這裡自己放一份。
  // 沒有這個語言的文字時顯示鍵名並報錯，不改用中文。
  var LABELS = { zh: "回到最上方", en: "Back to top" };
  var lang = document.documentElement.lang.toLowerCase().split("-")[0];
  var label = LABELS[lang];
  if (!label) {
    label = "[backToTop]";
    console.error("back-to-top.js 沒有這個語言的文字：" + lang);
  }

  var btn = document.createElement("button");
  btn.type = "button";
  btn.className = "back-to-top";
  btn.setAttribute("aria-label", label);
  btn.title = label;
  btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 14l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  document.body.appendChild(btn);

  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  var ticking = false;

  // 頁面短、捲不到一整個螢幕時，可在 <body> 加 data-back-to-top-after="像素數"，捲過這個距離就出現；沒加就維持捲過第一屏才出現。
  var showAfter = parseInt(document.body.getAttribute("data-back-to-top-after"), 10);

  function update() {
    ticking = false;
    btn.classList.toggle("is-visible", window.scrollY > (showAfter >= 0 ? showAfter : window.innerHeight));
  }

  window.addEventListener("scroll", function () {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(update);
  }, { passive: true });
  window.addEventListener("resize", update);
  window.addEventListener("pageshow", update);

  // 捲回頂端後焦點移到頁面標題，鍵盤使用者不會停在一顆已經隱藏的按鈕上。
  btn.addEventListener("click", function () {
    window.scrollTo({ top: 0, behavior: reduceMotion.matches ? "auto" : "smooth" });
    var heading = document.querySelector("main h1");
    if (heading) {
      heading.setAttribute("tabindex", "-1");
      heading.focus({ preventScroll: true });
    } else {
      btn.blur();
    }
  });

  update();
})();
