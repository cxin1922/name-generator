// 讓 iOS Safari 正確觸發 :active 樣式（iOS Safari 對 <a> 預設不會在輕點時套用 :active，
// 除非頁面有綁定任一個 touch 事件監聽器；這個空監聽器只是為了打開這個開關）。
document.addEventListener("touchstart", function () {}, { passive: true });

// 頁首下拉選單：桌面版「取名工具」與手機版「選單」共用這套邏輯（全站共用，script 標籤在 partials/header.html，由 sync_shared_chrome.py 同步到每一頁）。
// 點擊展開／收合；點選單外面、焦點離開選單、按 Escape 都會收合（Escape 會把焦點送回按鈕）。
// 鍵盤：在按鈕上 Enter／Space 展開並聚焦第一項，↓ 同上，↑ 聚焦最後一項；
// 選單內 ↑↓ 循環移動、Home／End 跳到頭尾，Tab 照一般順序往下走、離開選單就收合。
(function () {
  var dropdowns = document.querySelectorAll(".nav-dropdown");

  Array.prototype.forEach.call(dropdowns, function (dropdown) {
    var toggle = dropdown.querySelector(".nav-dropdown-toggle");
    var menu = dropdown.querySelector(".nav-dropdown-menu");
    if (!toggle || !menu) return;

    function items() {
      return Array.prototype.slice.call(menu.querySelectorAll('[role="menuitem"]'));
    }

    function isOpen() {
      return toggle.getAttribute("aria-expanded") === "true";
    }

    function open() {
      menu.hidden = false;
      toggle.setAttribute("aria-expanded", "true");
    }

    function close(returnFocus) {
      if (!isOpen()) return;
      menu.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
      if (returnFocus) toggle.focus();
    }

    function focusItem(index) {
      var list = items();
      if (!list.length) return;
      list[(index + list.length) % list.length].focus();
    }

    toggle.addEventListener("click", function (event) {
      if (isOpen()) {
        close(false);
        return;
      }
      open();
      // event.detail 為 0 代表是鍵盤（Enter／Space）觸發的 click，焦點移到第一項；滑鼠、觸控點擊不搶焦點
      if (event.detail === 0) focusItem(0);
    });

    toggle.addEventListener("keydown", function (event) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        open();
        focusItem(0);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        open();
        focusItem(-1);
      }
    });

    menu.addEventListener("keydown", function (event) {
      var list = items();
      var index = list.indexOf(document.activeElement);
      if (event.key === "ArrowDown") {
        event.preventDefault();
        focusItem(index + 1);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        focusItem(index - 1);
      } else if (event.key === "Home") {
        event.preventDefault();
        focusItem(0);
      } else if (event.key === "End") {
        event.preventDefault();
        focusItem(-1);
      }
    });

    dropdown.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && isOpen()) {
        event.preventDefault();
        close(true);
      }
    });

    // 焦點移出整個下拉區塊（例如 Tab 走過最後一項）就收合
    dropdown.addEventListener("focusout", function (event) {
      if (event.relatedTarget && !dropdown.contains(event.relatedTarget)) close(false);
    });

    document.addEventListener("click", function (event) {
      if (!dropdown.contains(event.target)) close(false);
    });
  });
})();
