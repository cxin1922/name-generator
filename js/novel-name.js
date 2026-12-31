/*
  小說角色取名工具邏輯。
  對應設計文件 5.1~5.5、第十節（候選產生與排序規則，兩工具共用）。
  小說分類從 5 類擴為 7 類（見設計文件 5.2，2026-09 改版）：新增校園青春、懸疑驚悚，科幻正式建置資料庫，日系正名為日系輕小說。

  資料形狀差異（見第七節）：
  - 古風武俠／現代都市／校園青春／懸疑驚悚：引用共用漢字庫 chars-base.json ＋ 專屬疊加層（性格標籤清單）。校園青春、懸疑驚悚角色多半也用現代/古典漢語人名，比照現代都市做法沿用共用字庫（見 NOTES.md）。
  - 西方奇幻／日系輕小說／科幻：獨立姓名庫（novel-fantasy.json / novel-japanese.json / novel-scifi.json），資料形狀不同，無法共用。科幻姓名庫的形狀判斷記錄在 NOTES.md。

  2026-09 第五輪改版：「身分」欄位改名「角色氣質」，拿掉單選職業清單，改成 8 個共通氣質
  （尊貴雅致／市井草根／文雅書卷／剛猛豪邁／神秘莫測／純真青澀／精明權謀／理性精密，設計文件 7.2 節定案）
  的可複選標籤，跟「性格標籤」同一種互動元件。使用者選的是氣質本身（底層代碼），只是每個小說分類
  換一套貼合語感的說法（設計文件 5.2.1 表格，見下方 QUALITIES）。原本「身分→氣質」的間接換算
  （novel-extra-*.json 的 identities[].quality）已不再由表單邏輯讀取，改成使用者選的氣質代碼直接比對
  候選字/候選姓名的 qualityTags／quality 欄位。identities[] 陣列本身保留在資料檔裡（設計文件 5.2 節：
  這套職業查證知識仍是有效的世界觀內容，供之後寫字庫標籤/文章參考），但不再驅動表單渲染或評分。
  - 漢字類分類：chars-base.json 每個字的 qualityTags 這輪從 6 個氣質擴充覆核到 8 個（新增
    cunning_scheming／rational_precise，mysterious_dark 僅改顯示名稱為「神秘莫測」，代碼與既有標記不變），
    詳見 NOTES.md 覆蓋率統計。
  - 音譯姓名庫（西方奇幻/日系/科幻）：這輪新增 qualityTags 欄位到每筆姓名（先前身分改氣質前，
    這三份資料本來沒有氣質欄位，靠身分 id 直接比對；身分欄位拿掉後改成跟漢字類一致的
    「使用者選氣質代碼→比對候選 qualityTags」邏輯，判斷方式與覆蓋率記錄見 NOTES.md）。

  2026-11 第八輪：姓氏欄位補齊設計文件 10.4 節定案的「自訂/不需要/隨機」三模式（原本只有自由文字輸入，
  缺口與理由見 NOTES.md 第十三節第 56 點），並新增複姓資料池 COMPOUND_SURNAMES 供「隨機」模式使用
  （只對 HANZI_STYLES 生效，POOL_STYLES 見 updateSurnameRandomHint 說明）。查證來源、抽選比例判斷、
  實測結果見 NOTES.md 第十三節。

  2026-11 第二十一輪：西方奇幻／日系輕小說新增各自的姓氏庫（novel-fantasy.json／novel-japanese.json 的
  surnames 陣列），「隨機」模式改成可以選這兩類、從各自的姓氏庫抽姓，依文化慣例組合：日系「姓 名」、
  西幻「名 姓」（見 finalizeCandidate）。「複姓」是中文姓氏概念，這兩類停用。判斷理由見 NOTES.md 第二十七節。

  2026-11 第二十二輪：科幻跟漢字類共用中文姓氏池（CHINESE_SURNAME_STYLES），隨機／複姓／自訂輸入／不需要
  四種模式都能選，見 NOTES.md 第二十八節。

  2026-12：novel-scifi.json 每筆用 kind 分成 person 人名（given，只有名）、code 代號、alien 外星名（name）。
  表單多一個只在科幻出現的「名字類型」；只有人名會加姓（candidateTakesSurname）。
  三個姓名庫分類（西方奇幻／日系輕小說／科幻）都用 POOL-CORE 抽名字：性別是硬性條件，最符合條件的先出完，
  再由符合較少的補。名字類型與它的比例只有科幻有。原本「分數前 30%」的抽法已移除。
*/

(function () {
  const STYLE_LABELS = {
    gufeng: "古風武俠",
    modern: "現代都市",
    campus: "校園青春",
    fantasy: "西方奇幻",
    japanese: "日系輕小說",
    scifi: "科幻",
    mystery: "懸疑驚悚",
  };

  const HANZI_STYLES = ["gufeng", "modern", "campus", "mystery"];
  const POOL_STYLES = ["fantasy", "japanese", "scifi"];
  // 有自己姓氏庫（資料檔 surnames 陣列）的音譯/日系分類，「隨機」模式從這裡抽姓（第二十一輪，見 NOTES.md 第二十七節）。
  // 科幻不在內：人名用的是中文姓氏，沒有自己的姓氏庫，見下方 CHINESE_SURNAME_STYLES。
  const SURNAME_POOL_STYLES = ["fantasy", "japanese"];
  // 科幻的人名跟漢字類共用中文姓氏池（隨機抽 COMMON_SURNAMES＋25% 複姓、複姓模式抽 COMPOUND_SURNAMES）。
  const CHINESE_SURNAME_STYLES = HANZI_STYLES.concat(["scifi"]);

  // 這張候選卡會不會套用姓氏：科幻只有人名會，代號與外星名不論哪種姓氏模式都不加姓；其他分類都會。
  function candidateTakesSurname(c) {
    return state.style !== "scifi" || c.entry.kind === "person";
  }

  // 各姓氏模式下第 2 頁要停用的分類：隨機不停用任何分類（第二十二輪起科幻也開放）；
  // 複姓是中文姓氏概念，停用西方奇幻／日系輕小說（科幻的人名是中文姓名，可以用）。
  function disabledStylesFor(mode) {
    if (mode === "compound") return POOL_STYLES.filter((s) => !CHINESE_SURNAME_STYLES.includes(s));
    return [];
  }

  const ORIENTATION_LABELS = {
    yanqing: "言情",
    danmei: "耽美",
    baihe: "百合",
  };

  // 角色氣質：8 個共通氣質代碼，byStyle 是設計文件 5.2.1 表格逐格抄錄的「換一套說法」。
  // byStyle 值為 null 代表該小說分類「不提供」這個氣質（5.2.1 表格的三格不提供組合），
  // 渲染按鈕、切換分類保留/靜默取消選取時都要看這個值。
  const QUALITIES = [
    { id: "noble_elegant", byStyle: { gufeng: "皇室貴族", modern: "豪門世家", campus: "校園風雲", fantasy: "貴族血統", japanese: "偶像光環", scifi: "上流菁英", mystery: null } },
    { id: "folk_grassroots", byStyle: { gufeng: "市井百姓", modern: "市井日常", campus: "平凡日常", fantasy: "平民出身", japanese: "社畜日常", scifi: "平民日常", mystery: "市井日常" } },
    { id: "fierce_bold", byStyle: { gufeng: "江湖俠客", modern: "江湖狠角色", campus: "熱血陽光", fantasy: "騎士豪氣", japanese: "熱血硬派", scifi: "戰鬥豪氣", mystery: "強悍幹練" } },
    { id: "cunning_scheming", byStyle: { gufeng: "官場謀略", modern: "心機算計", campus: "心機小聰明", fantasy: "宮廷心機", japanese: "腹黑心機", scifi: "權謀心計", mystery: "幕後黑手" } },
    { id: "scholarly", byStyle: { gufeng: "書香文人", modern: "溫文書卷", campus: "文靜書卷", fantasy: "學者風範", japanese: "文藝青年", scifi: null, mystery: null } },
    { id: "mysterious_dark", byStyle: { gufeng: "神秘莫測", modern: "神秘難測", campus: "邊緣神秘", fantasy: "魔法神秘", japanese: "異世界神秘", scifi: "異質神秘", mystery: "陰暗詭譎" } },
    { id: "innocent_young", byStyle: { gufeng: "少年心性", modern: "青澀學生", campus: "純真青澀", fantasy: "冒險新手", japanese: "純真青澀", scifi: "純真新兵", mystery: "純真青澀" } },
    { id: "rational_precise", byStyle: { gufeng: "推理探案", modern: "理性精英", campus: "理科學霸", fantasy: "縝密智識", japanese: "理性宅系", scifi: "理性精密", mystery: "理性推理" } },
  ];

  function qualityLabelFor(qualityId, style) {
    const q = QUALITIES.find((x) => x.id === qualityId);
    if (!q) return null;
    return q.byStyle[style] || null;
  }

  // 複姓資料池：小說取名專用（2026-11 新增），只在「隨機姓氏」模式、且小說分類屬於
  // 中文漢字類（HANZI_STYLES：古風武俠／現代都市／校園青春／懸疑驚悚）時使用。
  // 刻意放在 novel-name.js、不並入 shared.js 的 COMMON_SURNAMES：COMMON_SURNAMES 是寶寶取名
  // 與小說取名共用的「寫實單姓」池，寶寶取名是給真實新生兒命名的工具，不應該隨機跑出歐陽、
  // 司馬這類現實中極罕見的複姓；複姓只對小說（尤其古風武俠）有古風/角色辨識度的加分，是
  // 小說取名專屬需求，放在這裡職責更清楚，也不會不小心被 baby-name.js 引用到。
  // 20 個皆為真實歷史複姓，非自創，查證來源與理由見 NOTES.md：
  // 歐陽、司馬、諸葛、上官、皇甫、司徒（現代仍常見，《百家姓》收錄、現今真實有人使用）；
  // 令狐、宇文、長孫、尉遲、公孫、東方、夏侯、慕容、赫連、万俟、澹臺、鍾離、軒轅、端木
  // （歷史文獻/《通志‧氏族略》有據，現代使用人數極少或幾乎只見於古籍／武俠小說，但確有史實依據，非自創）。
  // 擴充自原本 20 個，新增 11 個（申屠、賀蘭、完顏、公冶、宗政、濮陽、淳于、司空、巫馬、東郭、南宮），
  // 查證來源見 NOTES.md：皆為《百家姓》/中文維基「複姓」條目記載、歷史上真實存在的雙字姓，非自創。
  const COMPOUND_SURNAMES = [
    "歐陽", "司馬", "諸葛", "上官", "皇甫", "令狐", "宇文", "長孫", "尉遲", "公孫",
    "東方", "夏侯", "司徒", "慕容", "赫連", "万俟", "澹臺", "鍾離", "軒轅", "端木",
    "申屠", "賀蘭", "完顏", "公冶", "宗政", "濮陽", "淳于", "司空", "巫馬", "東郭", "南宮"
  ];

  // 複姓佔隨機結果 25%（判斷依據見 NOTES.md）：現實裡單姓仍是大宗，複姓比例設太高會顯得失真；
  // 但要讓使用者玩個 20～30 次就看得到複姓出現，機率不能低到幾乎看不到，25% 大約每抽 4 次見 1 次，
  // 介於使用者指示的 20~30% 區間中點，是刻意取的整數，不是隨便拍的數字。
  const COMPOUND_SURNAME_RATE = 0.25;

  // names：這一批的名字（字陣列），避開和它們衝突的姓。先照上面的比例決定單姓或複姓，再從裡面抽。
  function randomNovelSurname(names) {
    const pool = Math.random() < COMPOUND_SURNAME_RATE ? COMPOUND_SURNAMES : NG.COMMON_SURNAMES;
    return NG.pickSurnameFor(pool, names, surnameConflicts);
  }

  // ===== NOVEL-CORE:START（漢字類的抽字邏輯，不碰網頁；scripts/test_novel_name.js 會抽出這一段直接執行）
  // 寫法跟 js/baby-name.js 的 BABY-CORE 相同，規則不同的地方是符合程度、常用度門檻與權重。
  // cond：目前的條件，即 state 加上 excludeChars（特殊需求要避開的字）與 conflicts（姓氏已經固定時才有，傳入名字的字陣列，true 是和姓氏衝突、不能抽）。memory：{ seen, charUses }，見 runGeneration。
  const BATCH_SIZE = 5;
  const MIN_CANDIDATES = 600; // 從最符合條件的一層開始收，收滿這麼多個組合就停
  const MIN_PARTNERS = 30; // 鎖定字時只剩另一個字能變，改成收滿這麼多個字；沿用 600 會把不符合條件的字也收進來
  const MIN_DISJOINT = 10; // 選了市井百姓時，收進來的組合要湊得出這麼多個互不重複用字的名字

  // 有四種情形會以一個氣質當「主氣質」，改用混搭的抽法：選了「精明權謀」（字多半偏暗）、選女生又選了「江湖俠客」（字多半剛硬）、選了「理性推理」（字多半抽象）、
  // 選男生又選了「少年心性」（字少，很多像形容詞）。兩個字都用這種字不像人名，所以多數名字改成「一個主氣質的字＋一個常見名字用字」。同時符合時依上面的順序取一個，其餘算其他條件。
  // 常見名字用字＝不帶主氣質、有寓意、常用度 4 以上。沒有主氣質時照一般抽法。
  const SCHEME = "cunning_scheming";
  const FIERCE = "fierce_bold";
  const isFierceGirl = (cond) => cond.gender === "female" && cond.qualities.includes(FIERCE);
  const RATIONAL = "rational_precise";
  const YOUTH = "innocent_young";
  function leadOf(cond) {
    if (cond.qualities.includes(SCHEME)) return SCHEME;
    if (isFierceGirl(cond)) return FIERCE;
    if (cond.qualities.includes(RATIONAL)) return RATIONAL;
    if (cond.gender === "male" && cond.qualities.includes(YOUTH)) return YOUTH;
    return "";
  }
  const LEAD_MIXED = { [SCHEME]: 2, [FIERCE]: 2, [RATIONAL]: 4, [YOUTH]: 2 }; // 混搭是「兩字都是主氣質的字」的幾倍，先照這個比例決定要哪一種，再從裡面抽
  // 選了精明權謀時不出的組合：前一段是現成的詞，後一段是諧音不好（例如「樞棋」像輸棋、「深蘊」像身孕）。
  const SCHEME_AVOID = new Set((
    "周瑜 傾家 傾心 圖文 圖書 圖畫 圖謀 圖鑑 圖騰 平衡 平權 均衡 均權 君權 強權 航權 品鑑 巧妙 巧言 奇妙 奇巧 奇景 奇觀 奇偉 奇珍 奇文 奇志 奇策 奇謀 希奇 " +
    "清奇 微妙 微微 微言 微文 美妙 美觀 幽默 幽靈 幽深 幽微 幽美 幽靜 幽思 幽遠 幽雅 弈棋 心機 心靈 敏銳 明媚 柔媚 明鏡 星圖 景觀 書畫 書策 棋品 棋子 棋藝 " +
    "樂觀 雅觀 宏觀 達觀 靜觀 觀念 觀音 觀書 樞機 機子 機宜 機巧 機心 機敏 機智 機謀 機靈 靈機 權宜 權家 權略 權衡 權謀 權奇 謀略 謀士 策士 策略 策畫 策書 " +
    "策文 策立 辯士 強辯 巧辯 沉思 沉靜 沉默 沉心 靜默 默念 默書 默然 默識 默思 深信 深念 深思 深沉 深淵 深藏 深言 深語 深遠 深邃 深文 淵源 潛心 潛藏 珍藏 " +
    "珍奇 隱藏 隱含 隱士 隱晦 隱語 隱然 隱逸 隱微 蘊含 蘊涵 蘊藏 含蘊 藏書 藏文 藏青 藏語 斂藏 略圖 略微 略語 畫圖 畫家 籌建 籌略 籌策 籌謀 縱容 縱深 縱然 " +
    "縱觀 縱言 鏡子 鑑識 靈敏 靈巧 智謀 智略 智識 卓識 志略 遠略 遠謀 海圖 玄機 玄妙 妙語 妙品 妙策 凝練 練達 晨練 媚子" + " " +
    "樞棋 樞奇 樞琦 樞琪 樞祺 樞淇 樞弈 樞盈 樞嘉 樞佳 福樞 蘊樞 韞樞 深蘊 深韞 沉詩 權詩 銓詩 詩靈 詩辯 詩謨 瓏子 碩觀 楓觀 陽微 揚微 茵謀 音謀 茵擇 音擇 " +
    "安藏 諳藏 海藏 晦藏 惠藏 慧藏 卉藏 藏深 玥馭 淵馭 斂馭 練馭 晴馭 思馭 碩馭 蔚鏡 楠權 冠機 子機 機靖 機騰 御棠 含欣 晦弈 周喆 玄念 識靈"
  ).split(" "));

  // 選女生又選了江湖俠客時不出的組合：前 47 個是現成的詞，後面是和不好聽的詞同音（例如「毅玉」像抑鬱、「岱瑜」像帶魚），對照教育部辭典挑選。
  const FIERCE_AVOID = new Set((
    "凱子 飛語 飛文 飛子 飛書 越子 纓子 翎子 陽文 陽平 陽韻 英文 英語 馳爽 爽然 明旌 凌晨 念力 靈力 智力 心力 思力 毅力 敏銳 銳敏 敏捷 迅捷 飛翔 翱翔 飛馳 飛躍 飛越 馳騁 騁馳 奮飛 卓越 屹立 奮然 柔韌 清爽 舒爽 爽心 焰心 菁英 " +
    "宣揚 揚言 洛陽 怡荊 宜荊 儀荊 怡旌 宜旌 儀旌 玉荊 昱荊 鈺荊 毓荊 玉旌 昱旌 鈺旌 毓旌 茵荊 音荊 茵旌 音旌 荊子 荊梓 旌子 旌梓 婷荊 廷荊 庭荊 亭荊 婷旌 廷旌 庭旌 亭旌 玥荊 玥旌 躍菁 躍晶 躍荊 躍旌 越菁 越晶 越荊 越旌 荊琪 " +
    "荊琦 荊祺 荊淇 旌琪 旌琦 旌祺 旌淇 承荊 承旌 陽微 陽薇 陽葳 揚微 揚薇 揚葳 陽茉 揚茉 夏力 力吉 熾麗 熾莉 熾立 奮之 韌莘 婷翎 廷翎 庭翎 亭翎 婷凌 廷凌 庭凌 亭凌 翎棠 凌棠 翎蔚 凌蔚 毅之 翊之 羿之 屹之 捷之 翎馳 凌馳 玲馳 " +
    "靈馳 韌詩 雁詩 焱詩 焰詩 迅晴 迅潔 迅婕 維岱 唯岱 毅玉 毅昱 毅鈺 毅毓 翊玉 翊昱 翊鈺 翊毓 羿玉 羿昱 羿鈺 羿毓 屹玉 屹昱 屹鈺 屹毓 捷和 君烈 均烈 思烈 瀾瑋 瀾緯 捷馳 潔馳 婕馳 捷斐 捷玉 捷昱 捷鈺 捷毓 躍玉 躍昱 躍鈺 躍毓 " +
    "越玉 越昱 越鈺 越毓 鳶晴 鳶玉 鳶昱 鳶鈺 鳶毓 鳶嘉 鳶家 鳶佳 明鳶 茗鳶 辰鳶 晨鳶 宸鳶 涵鳶 晗鳶 莘鳶 捷媛 媛奮 烈品 卓烈 夏烈 瑜烈 妤烈 榆烈 渝烈 詩捷 夏捷 迪毅 迪翊 迪羿 迪屹 茜毅 倩毅 茜翊 倩翊 茜羿 倩羿 茜屹 倩屹 璃毅 " +
    "璃翊 璃羿 璃屹 毅蔚 翊蔚 羿蔚 屹蔚 軒驍 萱驍 瑄驍 宣驍 驍筱 珊驍 雁品 焱品 焰品 笙雁 笙焱 笙焰 韌淑 韌書 韌舒 暉炘 涵炘 晗炘 璃炘 詩翎 詩凌 荊夏 旌夏 雁星 焱星 焰星 烈晏 烈雁 烈莘 飛雯 熾莘 熾蓓 楠翱 茜炘 倩炘 毅楠 翊楠 " +
    "羿楠 屹楠 岱瑜 岱妤 岱榆 岱渝 琪岱 琦岱 祺岱 淇岱 笙岱 蓓岱 岱棠 力之 力青 力清 熙毅 晞毅 希毅 溪毅 熙翊 晞翊 希翊 溪翊 犀毅 犀翊 犀羿 熙羿 晞羿 希羿 溪羿 熙屹 晞屹 希屹 溪屹 翎陽 翎揚 玲陽 靈陽 玲揚 靈揚 凌陽 凌揚 珊陽 " +
    "珊揚 飛凰 菲凰 霏凰 凰瑜 凰妤 凰榆 凰渝 凰善 凰楓 荊吉 旌吉 荊瑜 荊妤 荊榆 荊渝 旌瑜 旌妤 旌榆 旌渝 飛詩 飛瑜 飛妤 飛榆 飛渝 飛苡 飛以 飛茉 冠瀾 瀾璐 陽玉 陽昱 陽鈺 陽毓 揚玉 揚昱 揚鈺 揚毓 翱瑜 翱妤 翱榆 翱渝 翱棠 茉勁 " +
    "蔚勁 念荊 念旌 蔚荊 蔚旌 棠炘 文銳 雯銳 力如 力儒 苡荊 以荊 苡旌 以旌 勁然 靖燃 靜燃 啟飛 飛梓 烈寧 烈凝 詠馳 玉馳 昱馳 鈺馳 毓馳 景翎 景凌 玥奮 躍奮 越奮 蓓奮 莘奮 騫明 騫茗 躍蔚 越蔚 躍吉 越吉 驍詩 驍樺 驍吉 驍妍 驍言 " +
    "筱炘 凌如 翎如 詩勁 力瑋 力緯 岱子 馳子 心爽 雅力"
  ).split(" "));

  // 主氣質是理性推理時不出的組合：現成的詞、諧音不好或連起來像片語。和下面兩項一樣由 docs/research/novel-name/rational/ 的 tsv 決定，build.py 會核對。
  const RATIONAL_AVOID = new Set((
    "肅慎 立政 謹肅 倫紀 程子 書理 憲書 政海 航政 紀德 微觀 佐理 依循 俊敏 倫序 儀範 凝思 吉達 品理 啟明 啟智 善政 妙方 妙理 安詳 宏達 宣明 容觀 寧靜 平明 平準 廉宜 廉政 廉明 廉潔 弈棋 德政 心智 心靜 思維 恬靜 慎思 慎言 慎微 憬然 憲政 懿範 捷音 文思 文理 文靜 方子 方家 方音 明君 明德 明志 明文 明晨 明晰 明智 明朗 明澈 明理 明達 明鑑 昭明 景觀 智勇 智士 智識 曉星 清明 清晰 清曉 清湛 清澄 湛然 澄心 澄明 " +
    "澄澈 理家 理容 真詮 睿智 知曉 知言 福慧 秉承 穎敏 穎秀 端子 端方 端然 端緒 端雅 端麗 緒言 籌建 聰慧 聰明 聰穎 肅靜 衡平 觀海 言明 詩律 詳文 詳明 謹言 賢哲 賢慧 賢明 賢達 達德 達理 達識 銳敏 銳志 銳士 雲端 靈慧 靜心 靜美 靜言 音準 騰達 卓識 德律 依序 倫理 周書 品鑑 哲理 唯識 啟程 均勻 均衡 安靜 宏觀 家政 平均 平方 平衡 平靜 序文 序言 建政 心律 心思 心理 心緒 思念 思緒 擇吉 敏捷 敏銳 方士 方志 方言 " +
    "明亮 明星 明知 明言 智慧 棋品 棋子 棋藝 樂律 樂理 樂觀 清廉 清澈 清理 清靜 準星 澄清 理念 理智 真理 真知 知心 知識 知青 知音 立憲 立方 端陽 範文 紀元 紀念 美觀 聰敏 航程 衡陽 觀念 觀音 詩序 語序 達成 達觀 遠方 遠程 雅觀 靈敏 靜觀 音律 音程 韻律 觀書 詳言 詳和 詳安 研文 棋書 棋言 知理 知書 知恩 睿知 思慎 靜思 靜音 靜和 觀心 觀星 觀雲 觀美 觀雪 擇善 擇言 清慎 敏言 曉以 緒文 智語 方心 方陽 方信 周知 " +
    "周瑜 周嘉 周明 家紀 秉文 秉心 詮言 達文 達安 達雅 達心 信達 文達 書達 棋文 澄海 思理 理思 明思 智思 端言 律言 律書 律文 籌書 籌思 銳智 英銳 銳文 捷書 言律 言序 言紀 衡文 文衡 諳然 語詳 詳夢 詳平 詳慎 吉詳 文詳 律詩 弈蔚 棋士 淇識 琦識 祺識 琪識 微鑑 唯鑑 薇鑑 維鑑 婕識 捷識 傑識 杰識 潔識 陽緯 揚緯 陽聰 揚聰 詩明 詩智 詩縝 詩識 詩聰 詩綜 詩理 晏識 諺識 晶棋 菁棋 捷和 煜識 鈺識 昱識 玉識 毓識 青識 " +
    "清識 倫憲 晰笙 晰昇 璃弈 亭智 庭智 廷智 婷智 祐智 宥智 侑智 佑智 熙範 溪範 希範 晞範 晉紀 慎妍 菲理 霏理 慧茵 慧音 慧璐 盛範 晟範 媛研 紀媛 紀笙 紀昇 紀品 瑤研 漢縝 翰縝 瀚縝 識瑾 識秉 士秉 識士 士識 夏鑑 笙竣 昇竣 吉縝 綜煜 綜鈺 綜昱 綜玉 綜毓 濤弈 濤範 冠範 平憬 晰羿 晰弈 晰奕 晰懿 晰亦 晰逸 晰熠 晰藝 晰毅 熙弈 犀弈 溪弈 希弈 晞弈 晰洛 籌迪 籌媛 迪識 迪弈 範羿 範弈 範奕 範懿 範亦 範逸 範熠 範藝 " +
    "範毅 範晉 範惠 範慧 範卉 範婉 範和 樺秉 皓捷 澔捷 昊捷 浩捷 涵湛 晗湛 海研 健明 鑑明 鑑茗 鑑銘 建明 鑑渝 鑑妤 鑑榆 鑑瑜 捷斐 捷媛 捷煜 捷鈺 捷昱 捷玉 捷毓 紀渝 紀妤 紀榆 紀瑜 晉範 晉識 吉政 晶研 菁研 廉渝 廉妤 廉榆 廉瑜 璃鑑 璃晰 璃識 理渝 理妤 理榆 理瑜 楠觀 楠識 詮詩 銓詩 棋渝 棋妤 棋榆 棋瑜 青鑑 清鑑 啟廉 啟識 啟詳 識煜 識鈺 識昱 識玉 識毓 識棠 識言 識妍 識羿 識弈 識奕 識懿 識亦 識逸 識熠 識藝 " +
    "識毅 詩衡 詩捷 詩靜 詩詮 詩銓 詩慎 詩憲 詩研 詩弈 詩臻 思濤 蔚靜 蔚研 蔚政 微範 唯範 薇範 維範 微紀 唯紀 薇紀 維紀 微憲 唯憲 薇憲 維憲 緯渝 緯妤 緯榆 緯瑜 婉範 夏範 賢範 憲秉 軒湛 瑄湛 宣湛 萱湛 玥秉 樂秉 晏湛 諺湛 耀範 研政 言政 妍政 燁湛 羿紀 弈紀 奕紀 懿紀 亦紀 逸紀 熠紀 藝紀 毅紀 宜範 怡範 宜研 儀研 怡研 宜智 儀智 怡智 煜憬 鈺憬 昱憬 玉憬 毓憬 韻棋 渝鑑 妤鑑 榆鑑 瑜鑑 渝範 妤範 榆範 瑜範 渝棋 " +
    "妤棋 榆棋 瑜棋 渝識 妤識 榆識 瑜識 渝緯 妤緯 榆緯 瑜緯 渝憲 妤憲 榆憲 瑜憲 茵慧 音慧 茵思 音思 茵穎 音穎 湛範 湛福 湛莉 湛麗 湛立 知璃 擇楠 柏秉 熙識 溪識 希識 晞識 惠縝 慧縝 卉縝 廉子 廉梓 觀思 方棠 羿識 弈識 弈士 奕識 懿識 亦識 逸識 熠識 藝識 毅識 羿知 弈之 弈知 奕知 懿知 亦知 逸知 熠知 藝知 毅知 弈煜 弈鈺 弈昱 弈玉 弈毓 識菲 識霏 笙理 昇理 莘紀 馨紀 芯紀 欣紀 歆紀 心紀 曉健 曉鑑 曉建 筱鑑 捷之 " +
    "碩觀 茵擇 音擇 識靈 文銳 夏捷 周喆 楓觀 雯銳 家觀 觀家 品準 準品 佐士 士準 佐海 循宣 識祐 鑑英 知端 端知 緯唯 維緯 明識 智祥 倫程 心慎 慎心 思信 緒志 均佑 序知 犀知 籌文 德研 智儒 儒曉 強曉 緒強 緯強 暉曉 祥詮 福棋 慎福 慎康 康慎 思擇 均以 以均 肅臻 臻筑 筑詮 律海 律智 智律 律臻 娜序 序娜 研曉 捷籌 籌捷 樂紀 紀樂 縝樂 樂縝 立澈 立準 準立 臻達 達臻 臻知 知臻 臻慎 慎臻 臻縝 縝臻 觀邦 邦觀 秉擇 擇秉 " +
    "秉唯 秉均 均秉 均政 政均 盛曉 慎羽 羽慎 諳濤 諳樂 樂諳 諳聰 聰諳 識榛 識凱 識淑 耀識 鵬識 擇家 家擇 棋樺 弈亞 弈冠 冠弈 憲緒 緒憲 子籌 吉籌 均詳 詳均 均綜 綜均 亞詳 亞謹 然曉 律妙 妙律 品思 緒律 律緒 勻志 籌靖 捷亞 慎潤 勻亞 識青 祐端 識秀 律宏 平諳"
  ).split(" "));
  // 兩個字都在這組時像詞語片段，也不出。
  const RATIONAL_ABSTRACT = new Set("理識慎擇縝籌序緯律紀方程銳研諳範準循觀鑑棋周綜詮銓犀謹");
  // 主氣質是理性推理、選女生時，這些字偏硬或像姓氏，機率乘上這個倍率；使用者鎖定的字不受影響。
  const RATIONAL_SOFTEN = { 犀: 0.2, 均: 0.3, 方: 0.3, 程: 0.3, 周: 0.3, 紀: 0.3, 律: 0.3, 銳: 0.3, 序: 0.3, 緯: 0.3, 籌: 0.3, 識: 0.3 };

  // 主氣質是少年心性（只有男生）時的規則，由 docs/research/novel-name/youthful/ 的 tsv 決定，build.py 會核對。
  // 不出的組合數量多，為了縮小檔案改成分組寫：每組第一個字是名字的第一字，後面每個字各配成一個組合，例如「甲乙丙」是甲乙、甲丙。
  const YOUTH_AVOID = new Set((
    "之亮初夏寶新昇星暢曉樂清燦白躍青 予芃鹿 亞寶昕曉青 亦夏寶昱晶真葵鹿 亮之予亞佳信健元冠初勇君和啟善夏子安家容寶希平康強念忻思揚敏新旭昀昇明昕星昱昶晨景晶暉暘暢曈曉曦書朗栩棠榮樂樺欣歆沐海淳清源溪漢澈澤然煥煦熙熠燦瑾璞白皓真福禾立童羽翌芃葵藝融言詠躍達陽雨雲霈青韶 以亮初夏新星暢曉清燦白躍青 佳寶樂禾 信忻新昕昱曉欣皓陽 偉曉 健亮晶曉朗笑 傑夏昱晶暉果禾 儒初曈果栩煦禾童 元初夏寶晶樂沐溪白禾童陽鹿 冠曉沐鹿 凱樂 " +
    "初之亞亦亮佳信健傑冠勇勳吉君和品善嘉均士夏奕宣家容寶平庭廷建強志念忻思懿成承捷敏文新昇昊明昭昱昶景晶暢曉書朗杰棠榮樂欣歆毅毓洛浩海淇淨清溪漢澔濤瀚煜煥熠燁燦琦白皓盛真祺福秉立童笙羿翌翰航英莘華葵藝融誠豪賢躍逸達邦鈺銘雨霈青靖鹿 勇亮初夏新星暢曉朗樂清燦白躍青 勳亮初夏新星暢曉樂清燦白躍青 卓晶 吉寶新昇星曉樂煥禾 君曉 和亮初夏奕帆新星暢曉朗果樂清煦熠燦白翌躍青 品亮初夏新星暢曉樂清燦白躍青 哲奕熠翌 唯初新昇真笑 啟初淨白 " +
    "善亮初夏新星暢曉果樂清燦白笑羽躍青 喆奕熠翌 嘉寶欣禾 坤樂 士亮初夏新星昱晴暢曉樂淨清燦白躍青 夏丞之予亞亦亮佳信健傑元冠初勇吉君和品啟善嘉士奕子家寶平庭康廷建強德念忻思懿成承捷敏文新昇明昱晉晏晟景晴晶暢曉書杰梓棠楓榮樂欣歆毅毓洛海清溪漢然煜熠燦白盛真福禹秉立童維羿翌耀莘華葵蔚藝誠諺賢躍逸達鈺雨雲鹿 奕之健元士夏容建志念昱景智榮樺毓源煜立蔚融言鈺 子夏寶新晶童葵鹿 宇寶芃鹿 安寶樂溪童陽 宏亮揚 宣揚 家寶星晶朗樂童鹿 宸昱 容葵 寧笑 " +
    "寶丞之予亞亦亮佑佳侑信健傑儒元初君和善喬嘉士夏奕子宇安宥家帆希平建強懿成承捷新昀昇昊星昱晏晗晞晟晨景晶暘暢曈曉曦書朗杰栩桐梓棠楓榆榛樂欣歆毅毓沐浩海涵淳清溪澔然煜煦熠燦璞白皓真磊祐禾立童笙羽羿翌耀臻航芃莘華葵蔚藝融言詠誠躍逸鈺陽雨雲青韶鹿 帆亦品士奕宣忻懿文新旭昕星昱晏楠欣歆毅毓煜煦熠碩立羿翌莘藝言諺逸邦鈺雲 希亦士夏奕寶建懿成捷昇星書柏毅洛熠立童笑笙羿翌藝逸鹿 平帆希晞曦樂溪熙白陽鹿 庭晶 康揚星曉朗樂熙青 廷晶 建亮初希新晶曉樂沐溪白真禾童笑陽鹿 " +
    "弘揚晶 彬亮初夏新星暢曉果樂清燦白躍青 德陽 志昱晶曈朗清煥禾童 念晶白 忻傑吉士帆德志捷文昇晴晶智暉杰淨然白笙雀靖騰鹿 思奕昇昱晨熠羽翌 懿夏昱 成初夏新晶曉果沐淳真童鹿 捷夏昱晶暉果禾 揚偉士帆文明昱智暉樺毓煜瑋緯羽耀航言豪鈺 敏真 文新星晶樂白童葵青鹿 斌亮初夏新星暢曉果樂清燦白躍青 " +
    "新之予亞亮信健傑儒元冠初勇吉君和唯善士夏安家容寶帆希平康建強德志念思成捷文旭昇星昭昶景晴晶智暉暢曈曉書朗杰栩桐棠榛榮樂沐海淨淳清源溪漢然煦熙熠燦璞白盛真福禾秉立童笙翌航芃英華葵藝衡言詠躍達雀雨雲青靖韶騰鴻鹿 旭夏星曉書沐海航 昀儒 昇丞俊健元吉士宸寧峻帆建思成承揚昱晏晟晨曉書棠樂樺毓源煜燁立笑耀莘言誠諺豪辰鈺陽雲駿騰鹿 明亮初夏寶新星晨晶暢曈朗樂沐淨清澈白禾童青 昕傑吉士寶帆德志捷文昇晴晶智暉杰淨白笙雀靖騰鹿 " +
    "星亞亮冠勇君和善士子宇家寶平建強敏文新晶書楓榮海淇漢琦白真祺福立童航華蔚藝辰達雨雲青鹿 昭沐煥 昱傑士念捷景晶杰棠濤立 晉亮初夏昇晴晶果清笑陽 晏星昱晴樂躍 晗亮信旭昱晴毓煜煦笑鈺 晞亦士夏奕懿昇書柏毅洛熠白立笑笙羿翌藝逸 晨倫初吉寶志思新星昱晴晶智柏楓毓清煜白真童鈺青鹿 晴之予傑元初吉奕宇志思懿捷文昱景智書朗杰樺毅毓海源煜熠禹羽羿翌蔚藝迪逸鈺雨靖 " +
    "晶丞亞亮健傑叡吉和哲唯喆夏奕宸建志忻懿成承捷文新明昕晉晏晟晨智曉書杰梓棠楓榆欣歆毅淇淳渝漢瀚熠燁琦瑜瑞白睿祺福禾立維羿翌翰英莘華蔚藝言誠諺賢辰逸銘 智星昱晶曈煥禾童青 暉冠君均夏宸忻新昕晉晨晶棠欣歆沐漢濤瀚白翰芃莘豪辰達鵬 暘亮偉元士寶文星昱晨晶暉曉樂樺毓溪煜瑋緯耀航言豪達鈺青 暢予亞冠勇君和善家平強念敏文明曉書榛榮樂海然真福臻藝言達銘雨 曈予亦健元冠君均士奕宗德志懿文昇明晴智曉棠榛樂樺毅淇源熠燁琦璞真祺笑笙羿翌臻航莘藝言逸銘鹿 " +
    "曉予亞亮佳健傑卓吉和品喬嘉士子宇宏家宸平建弘思捷文昊明星晉晨暢曈杰桐梓樺泓浩淨清澔燁白皓真禹立童羽辰雨雲青靖鴻鹿 曦亦士夏奕懿新昇書柏毅洛熠立笑笙羿翌藝逸 書初寶新晶樂白童葵鹿 朗亮勇君和善家平強文明星晴曉書榮福豪逸雨青 杰夏昱晶暉果禾 果之毅洛海然真 柏初晴果樂沐禾躍 栩昇曉然立莘 桐奕昇晴樂清熠璞真笑翌鹿 棠昶果 楓初帆晗白 楠寶昇星曈童笑 榆夏昇星昶淳白笑 榛晴晶淳雀 榮亮初夏新星暢曉樂清燦白葵躍陽青 " +
    "樂亞亮健元冠勇君和品善士夏子安家寶平強忻敏文新昇昕星昱晶暢曉書榮欣歆毅毓海煜真福秉立童莘華藝言迪達鈺雨鹿 樺昇昱淨白 欣傑吉士寶帆德志捷文昇晴晶智暉杰樂淨然白笙航言躍雀靖騰鹿 歆帆昇晴晶暉淨白雀鹿 毅夏昱 毓晶 沐亦亮健元初吉士夏奕容寶建彬志懿斌新旭明星智榮樺毅淨源濤然煦熠真立羿翌藝融逸銘雲靖鹿 洛晨葵陽鹿 海亮初夏寶揚新星暢曉樂清燦白葵躍陽青鹿 涵亮旭昱晴煦笑 淨吉君平晉樺燁立莘蔚霈 淳品安捷文晴曉榛樺淨熙白真立臻青靖 " +
    "清亞亮佳信健傑冠初君唯善嘉士夏子宣家平庭廷建強德捷揚文新昇明星晨景暢曈曉書杰柏桐梓榆樂沐海淨淳渝源溪漢澈瑜白真福立童笙維羽莘華言賢迪遠邦靖 渝夏昇星昶淳白笑 源溪禾 溪之亦亮士夏奕懿文昇曉書柏毅洛清源熠白立笑笙羿翌藝言逸陽雲青鹿 漢初夏奕星曉清溪熠翌陽青 潤曉 澈丞亮健君均夏寶念思成承文明晟曉樂煥燁立莘誠達 濤初奕忻新昇昕昱欣熠翌 瀚夏奕清熠翌青 煜晶 煥傑啟士容忻捷新昕景曉杰榮欣歆淨然白耀莘融青靖 煦書沐航莘 熙亦士夏奕懿昇書柏毅洛熠立笑笙羿翌藝逸 " +
    "熠之健元士夏容建志念昱景智曉榮樺毓源煜立蔚融言鈺 燁夏晶暉果沐笑羽 燦亞亮冠勇君和善坤家平強敏星曉書榮海然福藝雨 瑋寶童 瑜夏昇星昶淳白笑 璞予亦健善奕懿毅濤熠白福立羿翌葵藝逸雲 白之予亞亮以佳信偉健冠初勇卓吉君和啟善均士夏子家寶希平建強念思成承揚敏文斐新旭昇明昱晞景晶智暉曈曉曦書朗果桐梓棠榆榛榮樂樺毓海淇淳清渝溪漢濤瀚煜煥煦熙熠燁燦琦瑜瑞瑾璞皓盛真祥祺福秉立童翰耀英莘華葵藝衡詠誠諺躍達邦鈺銘陽雨雲霈青韶 皓士強捷晉樂白立 盛夏曉 " +
    "真儒元君宇平志成晶智書樺淳言誠 碩亮曉果 磊曉白 福亮初夏寶希新昇昕星晞晨暢曉曦朗樂清溪熙燦白躍陽青鹿 禹芃鹿 禾丞之亦亮以佳健傑儒吉唯嘉士奕子家帆平建懿成承文晟暢曉果梓毅淇澤熠琦瑾祺福立維羿翌莘蔚藝誠逸達 秉曉 立初夏新星晶曉樂沐澈真鹿 童元冠君均奕宗德志懿文昇明星智棠榛樂樺毅淇源熠燁琦璞真祺笙羿翌臻航莘藝言逸銘鹿 笑予元奕宇容懿昱暉梓楓樺毅毓淇源煜熠燁琦祺福禹秉立羽羿翌藝逸鈺雨 笙帆昱晨樂笑鹿 維新昇笑 羽亮冠士寶思明晶書樂白童芃言鵬鹿 羿夏昱 " +
    "翌之予健元初士夏容建志念明昱晨景晴智榮樺毓源煜立蔚融言鈺 翰夏奕清熠翌青 耀亮昱昶沐笑 臻晴晶淳雀 航亮初夏新星暢曉樂清燦白躍青 芃健曉立 英寶 莘夏帆昇晴晶暉淨白雀鹿 華亮初夏寶揚新星晨暢曉樂清燦白躍陽青 葵偉善寧星瑋緯 蔚昇星晶淨 藝夏寶新星昱晶樂童青 融新葵 衡陽 言亮初夏新星暢曉樂清燦白笑躍青 諺星昱晴樂躍 豪昇真 " +
    "躍之予亞亮佳信倫健傑儒元冠初勇吉君和哲啟善喬嘉均士夏家容寶希平康建強念忻思恩成承揚敏新昀昇明昕星昱昶晉晏晗晨景晶暘暢曈曉曦書朗栩楠榛榮樂欣歆毓沐海淨淳清溪漢潤澈然煜煥煦熙熠燦瑾璞白皓盛真福禾秉立童笙翌芃莘葵蔚藝融衡言詠誠諺豪賢達遠邦鈺陽雨雲霈青靖韶 辰星昱 迪奕昇熠翌 逸夏昱樂 達亮初夏新星暢曉樂欣清燦白躍青 遠亮初夏揚新星暢曉樂清燦白躍青 鈺晶白 銘夏寶曈沐禾童 陽亮信偉元初士夏寶平文明星昱晨晶暉曉樂樺毓溪煜瑋緯耀航言豪達鈺青 " +
    "雀之佑侑信喬宥容寶平昇榮樺祐立笙英融躍 雨亮寶昇晴晶暢果樂白翌芃葵躍青鹿 雲晶樂溪白陽雀鹿 青亞佳信健傑冠勇君和唯善嘉士夏子家帆平庭廷建強捷敏文新昇星暢曈曉曦書杰果柏桐梓楓榆榮樂沐海淨淳渝溪瑜白真福禾立童笙維羽莘葵藝言賢迪邦銘陽雀雨雲靖鹿 靖鹿 韶樂涵 騰笑躍 鵬亮初夏新星暢曉樂清燦白躍青 鹿丞冠吉容志思成承明昶晟景智楓榆榮淇渝琦瑜祺芃融誠銘靖鵬"
  ).split(" ").flatMap((group) => Array.from(group.slice(1), (last) => group[0] + last)));
  // 放在這個位置幾乎都不像名字的字，例如「然」放第一字像虛詞。使用者固定的字不受限制，因為那是使用者自己選的。
  const YOUTH_NOT_FIRST = new Set("雀果淨笑晴鹿葵童晶真然強平");
  const YOUTH_NOT_LAST = new Set("雀果淨笑晴子以亦士品");
  // 偏女性、像上一代的名字或容易成詞的字，機率乘上這個倍率；使用者固定的字不受影響。
  const YOUTH_SOFTEN = { 鹿: 0.05, 葵: 0.05, 晶: 0.05, 寶: 0.05, 童: 0.05, 真: 0.1, 新: 0.2, 白: 0.3, 初: 0.4, 夏: 0.4, 曉: 0.4, 清: 0.5, 青: 0.5, 溪: 0.4, 亮: 0.5, 樂: 0.6, 欣: 0.5, 躍: 0.5, 羽: 0.7, 勇: 0.3, 福: 0.3, 榮: 0.3, 強: 0.3, 和: 0.3, 善: 0.3, 品: 0.4, 士: 0.4, 海: 0.5, 平: 0.4 };

  // 選了市井百姓時的規則，由 docs/research/novel-name/folk/ 的 tsv 決定，build.py 會核對。它不是主氣質，抽法不變；同時有別的主氣質時這些規則也有效。
  // 不出的組合不分性別，分組寫法同 YOUTH_AVOID。
  const FOLK = "folk_grassroots";
  const FOLK_AVOID = new Set((
    "惠圓園杏稻 荷福蘭花桃陶園葉稻里林甘 禾福蘭花桃陶園葉稻里林甘 淑牧家葉里梨爽 美圓園葉榕 栗榛花桃園杏葉稻萊梨林枝織 麗稻萊枝織 繡花 秀林 霞稻 豐栗平萍牧琴勤芹素滿嬌圓園香甘 華蕎泉葉甘孝 玉栗家稻里穗 榛栗牧花桃園杏珠葉稻里梨林甘 珍牧杏珠里甘 貞牧杏珠里甘 安麗平泉培棉 " +
    "平豐華安牧芬菊素芳凡圓園里林 萍豐華安牧芬菊素芳凡圓園里林 順栗豐杏稻里 福和荷禾麗栗華平萍玲苓菱菊彩孝 牧玉娟琴勤芹素香 耘彩林 雲彩林 畇彩林 家琴勤芹素燕花園香珠葉樸稻里謠 芬和荷禾珍貞榛家蘭菊芳泉里梨甘紅孝枝織 玲牧梅花圓園杏穗楊 苓牧梅花圓園杏葉林穗楊 菱牧梅花圓園杏葉林穗楊 " +
    "英玲苓菱素花桃陶里 娟牧 芹花園彩葉樸稻林 琴彩樸稻 勤彩樸稻 蘭牧園葉林甘芽 梅福牧友園杏彩葉樸里林 菊花園葉林 月栗玉桃陶泉葉樸里楊 友栗家喜稻萊孝 素牧嬌杏彩萊 芳香 蓮和荷禾花園蕎葉棉里林 凡燕 喜慶里孝芽 滿家芬月圓園孝 燕玉福 桃栗玉榛家圓園杏葉里梨林紅芽 陶玉家花圓園里梨紅 " +
    "嬌和荷禾友桂 桂福圓園杏葉濱林楊 銀豐玉桂圓園杏柳紅孝 圓豐華友素滿萊林枝織 園豐華友素滿萊林枝織 杏惠栗玉榛福桃嬌銀園葉梨林紅 香春燕花嬌彩葉濱稻里翠 鳳培梨林 娥枝織榕 珠家玲苓菱花圓園甘翠芽 彩花桃陶里紅 蕎牧花園葉稻林翠 泉麗栗家琴勤芹菊素 水麗栗平萍琴勤芹喜滿花桃陶銀杏珠彩泉濱稻里梨林紅楊 " +
    "柳琴花園葉林枝芽 濱里林 培玉里孝楊 樸素 棉花桃園葉稻林枝芽楊 稻禾麗栗榛家芹喜花園香彩蕎葉棉林穗芽 萊麗栗福家圓園林 里和荷禾順福家英杏彩培榕 梨和荷禾栗榛家群桃圓園杏葉林孝 甘和荷禾蘭梅菊喜泉林孝枝織翠 紅栗素花桃陶杏葉 孝順福友素芳慶滿花圓園稻 枝菊圓園珠葉稻梨 織菊圓園珠葉棉稻梨 爽杏翠 " +
    "榕和荷禾花園葉林枝芽 翠梅杏葉梨 穗花稻 芽銀彩蕎 謠蘭"
  ).split(" ").flatMap((group) => Array.from(group.slice(1), (last) => group[0] + last)));
  // 以下只在選女生時有作用：放在這個位置不像女生名字的字，以及當女生名字少見、機率乘上倍率的字。使用者固定的字不受影響。
  const FOLK_NOT_FIRST = new Set("開渠常庸花葉楊林和");
  const FOLK_NOT_LAST = new Set("開渠常庸水");
  const FOLK_SOFTEN = { 甘: 0.1, 里: 0.1, 水: 0.1, 濱: 0.1, 牧: 0.1, 耘: 0.1, 群: 0.1, 凡: 0.1, 培: 0.1, 爽: 0.1, 稻: 0.1, 家: 0.1, 林: 0.1, 友: 0.1, 樸: 0.1, 畇: 0.1, 楊: 0.1 };

  const LEAD_AVOID = { [SCHEME]: SCHEME_AVOID, [FIERCE]: FIERCE_AVOID, [RATIONAL]: RATIONAL_AVOID, [YOUTH]: YOUTH_AVOID };
  const isAvoided = (lead, a, b) => LEAD_AVOID[lead].has(a + b) || (lead === RATIONAL && RATIONAL_ABSTRACT.has(a) && RATIONAL_ABSTRACT.has(b));
  // 降低機率的字：主氣質 -> 性別 -> 倍率，沒列到的不降低。
  const LEAD_SOFTEN = { [RATIONAL]: { female: RATIONAL_SOFTEN }, [YOUTH]: { male: YOUTH_SOFTEN } };
  const softenOf = (lead, gender) => (LEAD_SOFTEN[lead] || {})[gender] || {};

  // 選女生又選了江湖俠客時另外開放的男字：女俠也常用這些字，但女生選其他氣質時不適合，所以只在這個條件開放，字庫的 gender 不改。
  const FIERCE_OPEN = new Set("烈翔馳騁翱毅燃躍驍");

  // 情感取向（言情/耽美/百合）加分項。見 NOTES.md 的判斷記錄：
  // 耽美／百合在定義上就是男男／女女配對，這是配對類型的結構性事實，不是憑空發明的語意連結；
  // 但單一漢字的字義（如「智」「勇」）跟「言情/耽美/百合」這種關係類型之間沒有可查證的語意關聯，
  // 勉強做親和度對應表會流於臆測，因此改用「候選的性別跟情感取向的性別傾向」做加分，
  // 而非對每個字/名字做情感取向語意標註。言情不分性別，一律給同樣的分數（等於沒有影響）。
  // 這個分數只影響抽中的機率，見 orientationOdds（漢字類）與 POOL-CORE 的 oddsOf（姓名庫類）。
  function orientationScore(orientation, candidateGender) {
    if (orientation === "yanqing") return 1;
    const favored = { danmei: "male", baihe: "female" }[orientation];
    if (!favored) return 0;
    if (candidateGender === favored) return 2;
    return candidateGender === "neutral" ? 1 : 0;
  }

  function createNovelCore(charsBase, NG) {
    const charMap = new Map(charsBase.chars.map((c) => [c.char, c]));

    function charInfo(ch) {
      return charMap.get(ch) ||
        { char: ch, pinyin: "", gender: "neutral", tags: [], personalityTags: [], qualityTags: [], meaning: "", popularity: 3 };
    }

    // 符合程度：這個字命中幾個使用者選的氣質與性格（逐字標註欄位，設計文件 7.2 節），用來分層。
    // 常用度與情感取向不算在內，另外當抽中的權重用。
    function fitScore(ch, cond) {
      const info = charInfo(ch);
      return cond.qualities.filter((q) => (info.qualityTags || []).includes(q)).length +
        cond.personalities.filter((p) => (info.personalityTags || []).includes(p)).length;
    }

    // 情感取向只影響抽中的機率（姓名庫類用相同的倍率，見 POOL-CORE）：加 2 分的 ×3、加 1 分的不變、不加分的 ×1/3。言情每個字都加 1 分，等於不影響。
    function orientationOdds(ch, cond) {
      return cond.orientation ? Math.pow(3, orientationScore(cond.orientation, charInfo(ch).gender) - 1) : 1;
    }

    // 選男或女時只用該性別加中性的字，不限性別用全部；特殊需求要避開的字一律不進候選。
    function candidatePool(cond) {
      const open = isFierceGirl(cond);
      return charsBase.chars.filter((c) => !cond.excludeChars.includes(c.char) &&
        (cond.gender === "unisex" || c.gender === cond.gender || c.gender === "neutral" || (open && FIERCE_OPEN.has(c.char))));
    }

    // 抽一批名字，回傳 { chosen: [{ chars }], exhausted }，並把結果記進 memory。
    // 排除和姓氏衝突的之後一個都不剩，才照沒有姓氏條件抽；已看過的紀錄這時被清掉了，先放回去。
    function pickNames(cond, locks, memory) {
      const seenBefore = cond.conflicts ? Array.from(memory.seen) : [];
      const result = pickBatch(cond, locks, memory);
      if (!cond.conflicts || result.chosen.length > 0) return result;
      seenBefore.forEach((name) => memory.seen.add(name));
      return pickBatch(Object.assign({}, cond, { conflicts: null }), locks, memory);
    }

    // 依符合程度分層收候選，再依常用度加權抽。一個組合用 i * n + j 這個整數代表（i、j 是 chars 的索引），
    // 不為每個組合建物件，也不排序；沒選氣質與性格時全部組合超過一百萬個，這樣才不會拖慢手機。
    // i 等於 j 代表單字名。
    function pickBatch(cond, locks, memory) {
      // 固定字：使用者鎖住的字。每個名字都有它，不受常用度、同批不重複、次數減半限制。
      const fixed = (locks.given && locks.given.char) || "";
      const lead = leadOf(cond);
      const notFirst = (ch) => lead === YOUTH && ch !== fixed && YOUTH_NOT_FIRST.has(ch);
      const notLast = (ch) => lead === YOUTH && ch !== fixed && YOUTH_NOT_LAST.has(ch);
      const folk = cond.qualities.includes(FOLK);
      const folkGirl = folk && cond.gender === "female";
      const folkNotFirst = (ch) => folkGirl && ch !== fixed && FOLK_NOT_FIRST.has(ch);
      const folkNotLast = (ch) => folkGirl && ch !== fixed && FOLK_NOT_LAST.has(ch);
      const isFolkBarred = (a, b) => folk && (FOLK_AVOID.has(a + b) || folkNotFirst(a) || folkNotLast(b));
      // 兩個位置都不能放的字直接不進候選，單字名也就不會用到。
      const chars = candidatePool(cond).map((c) => c.char)
        .filter((ch) => ch !== fixed && !(notFirst(ch) && notLast(ch)) && !(folkNotFirst(ch) && folkNotLast(ch)));
      const fixedAt = fixed ? chars.push(fixed) - 1 : -1;
      const n = chars.length;
      const pop = chars.map((ch) => charInfo(ch).popularity);
      const soften = softenOf(lead, cond.gender);
      const baseWeight = chars.map((ch, i) => pop[i] * orientationOdds(ch, cond) * (soften[ch] || 1) * ((folkGirl && FOLK_SOFTEN[ch]) || 1));
      const pinyin = chars.map((ch) => charInfo(ch).pinyin || ch);

      // 有主氣質時（候選字裡一個主氣質的字都沒有就照一般抽法）：每個名字至少一個主氣質的字，
      // 其他選了的氣質與性格看兩個字合起來涵蓋幾項，涵蓋越多的層越先出。needs 的每個位元代表一項。
      const isLead = chars.map((ch) => (charInfo(ch).qualityTags || []).includes(lead));
      const useLead = isLead.includes(true);
      const others = cond.qualities.filter((q) => q !== lead).concat(cond.personalities);
      const needs = chars.map((ch) => {
        const own = (charInfo(ch).qualityTags || []).concat(charInfo(ch).personalityTags || []);
        return others.reduce((bits, t, k) => (own.includes(t) ? bits | (1 << k) : bits), 0);
      });
      const isCommon = chars.map((ch, i) => !isLead[i] && pop[i] >= 4 && (charInfo(ch).tags || []).length > 0);

      // 一次分好全部的層，第 k 層是「還缺 k 項」的組合。strict 時兩字不能同音，而且：
      // 混搭要主氣質的字常用度 2 以上配常見字；兩個都是主氣質的字時至少一個常用度 3 以上；有固定字時，另一個字要是常用度 2 以上的主氣質的字或常見字。
      function leadLayers(strict) {
        const out = others.map(() => []).concat([[]]);
        const fits = (i, j) => {
          if (pinyin[i] === pinyin[j]) return false;
          if (fixed) {
            const p = i === fixedAt ? j : i;
            return isCommon[p] || (isLead[p] && pop[p] >= 2);
          }
          return isLead[j] ? Math.max(pop[i], pop[j]) >= 3 : pop[i] >= 2 && isCommon[j];
        };
        const add = (i, j, missing) => {
          if (isAvoided(lead, chars[i], chars[j]) || notFirst(chars[i]) || notLast(chars[j]) || isFolkBarred(chars[i], chars[j])) return;
          if (!fixed || NG.charsMatchGivenLock(locks, [chars[i], chars[j]])) out[missing].push(i * n + j);
        };
        for (let i = 0; i < n; i++) {
          if (!isLead[i]) continue;
          for (let j = 0; j < n; j++) {
            if (i === j || (fixed && i !== fixedAt && j !== fixedAt) || (strict && !fits(i, j))) continue;
            const both = needs[i] | needs[j];
            const missing = others.filter((t, k) => !(both & (1 << k))).length;
            add(i, j, missing);
            if (!isLead[j]) add(j, i, missing); // 兩個都是主氣質的字時，反過來的順序會在 i、j 對調時收到
          }
        }
        return out;
      }

      const byFit = new Map(); // 符合程度 -> 字的索引（固定字除外）
      chars.forEach((ch, i) => {
        if (i === fixedAt) return;
        const fit = fitScore(ch, cond);
        if (!byFit.has(fit)) byFit.set(fit, []);
        byFit.get(fit).push(i);
      });
      const fits = Array.from(byFit.keys());
      const layerScores = Array.from(new Set(fixed ? fits : fits.flatMap((a) => fits.map((b) => a + b)))).sort((a, b) => b - a);

      // strict：至少一個字常用度 3 以上，而且兩字讀音（含聲調）不同。
      // 有固定字時，只要求另一個字常用度 2 以上、和固定字不同音。
      const layers = { true: [], false: [] };
      function layer(k, strict) {
        if (useLead && !layers[strict].length) layers[strict] = leadLayers(strict);
        if (layers[strict][k]) return layers[strict][k];
        const codes = [];
        if (fixed) {
          byFit.get(layerScores[k]).forEach((i) => {
            if (strict && (pop[i] < 2 || pinyin[i] === pinyin[fixedAt])) return;
            // 只鎖字時前後兩種位置都收；鎖了位置就只留符合的（第四十四節，規則見 shared.js）。
            if (NG.charsMatchGivenLock(locks, [fixed, chars[i]]) && !isFolkBarred(fixed, chars[i])) codes.push(fixedAt * n + i);
            if (NG.charsMatchGivenLock(locks, [chars[i], fixed]) && !isFolkBarred(chars[i], fixed)) codes.push(i * n + fixedAt);
          });
        } else {
          fits.forEach((fit) => {
            const seconds = byFit.get(layerScores[k] - fit);
            if (!seconds) return;
            byFit.get(fit).forEach((i) => {
              const least = strict && pop[i] < 3 ? 3 : 0;
              for (let s = 0; s < seconds.length; s++) {
                const j = seconds[s];
                if (pop[j] < least || i === j || (strict && pinyin[i] === pinyin[j]) || isFolkBarred(chars[i], chars[j])) continue;
                codes.push(i * n + j);
              }
            });
          });
        }
        layers[strict][k] = codes;
        return codes;
      }

      // 單字名：雙字名全部用完才輪到。鎖定字時只有那個字本身（固定在末字時沒有）。
      function singles() {
        return chars.map((ch, i) => i * n + i)
          .filter((code, i) => (!useLead || isLead[i]) && (fixed ? i === fixedAt && NG.charsMatchGivenLock(locks, [fixed]) : true));
      }

      const charsOf = (code) => Array.from(new Set([Math.floor(code / n), code % n]), (i) => chars[i]);
      const isConflict = (code) => !!cond.conflicts && cond.conflicts(charsOf(code));
      const partnerOf = (code) => (code % n === fixedAt ? Math.floor(code / n) : code % n); // 固定字以外的那個字
      const charIndex = new Map(chars.map((ch, i) => [ch, i]));
      const chosen = [];
      const batchUses = new Array(n).fill(0);

      // 這幾組候選裡還沒看過、這一批也還沒選的組合。
      function unseen(lists) {
        const seenCodes = new Set(chosen.map((c) => c.code));
        memory.seen.forEach((name) => {
          const [a, b = a] = Array.from(name);
          if (charIndex.has(a) && charIndex.has(b)) seenCodes.add(charIndex.get(a) * n + charIndex.get(b));
        });
        const codes = [];
        lists.forEach((list) => {
          for (let x = 0; x < list.length; x++) if (!seenCodes.has(list[x])) codes.push(list[x]);
        });
        return codes;
      }
      const firstLayers = (depth, strict) => layerScores.slice(0, depth).map((s, k) => layer(k, strict));

      // 加權抽一個：權重＝兩字常用度相乘 × 兩字的情感取向倍率（有些主氣質再乘 LEAD_SOFTEN 的倍率，女生的市井百姓再乘 FOLK_SOFTEN 的倍率），字每出現過一次再減半。回傳它在 codes 的位置，抽不到回傳 -1。
      // 有主氣質時，混搭與兩字都是主氣質的字各自的總權重先調成 LEAD_MIXED 的比例；其中一種沒有了就全部由另一種出。
      function draw(codes, distinct) {
        const weight = new Float64Array(n);
        for (let i = 0; i < n; i++) {
          if (i === fixedAt) { weight[i] = 1; continue; }
          if (distinct && batchUses[i] > 0) continue;
          const uses = (memory.charUses.get(chars[i]) || 0) + batchUses[i];
          weight[i] = baseWeight[i] * Math.pow(0.5, Math.min(uses, 60)); // 上限只是避免小到變成 0
        }
        const rawWeight = (code) => {
          const i = (code / n) | 0;
          return weight[i] * weight[code - i * n];
        };
        let weightOf = rawWeight;
        if (useLead) {
          const kindOf = (code) => (isLead[(code / n) | 0] && isLead[code % n] ? "both" : "mixed");
          const sum = { mixed: 0, both: 0 };
          codes.forEach((code) => { sum[kindOf(code)] += rawWeight(code); });
          weightOf = (code) => {
            const w = rawWeight(code);
            const kind = kindOf(code);
            return w && (w / sum[kind]) * (kind === "mixed" ? LEAD_MIXED[lead] : 1);
          };
        }
        let total = 0;
        for (let x = 0; x < codes.length; x++) total += weightOf(codes[x]);
        let left = Math.random() * total;
        let last = -1;
        for (let x = 0; x < codes.length; x++) {
          const w = weightOf(codes[x]);
          if (w === 0) continue;
          last = x;
          left -= w;
          if (left < 0) break;
        }
        return last;
      }

      // 和姓氏衝突的名字抽到才拿掉重抽，不先檢查全部組合（最多有上百萬個）。抽到太多次才一次全部拿掉，結果都一樣。
      const MAX_MISSES = 20;
      function dropConflicts(codes) {
        let kept = 0;
        for (let x = 0; x < codes.length; x++) if (!isConflict(codes[x])) codes[kept++] = codes[x];
        codes.length = kept;
      }

      function fill(codes, distinct) {
        let misses = 0;
        while (chosen.length < BATCH_SIZE) {
          const at = draw(codes, distinct);
          if (at < 0) return;
          const code = codes[at];
          codes[at] = codes[codes.length - 1];
          codes.pop();
          if (isConflict(code)) {
            misses += 1;
            if (misses === MAX_MISSES) dropConflicts(codes);
            continue;
          }
          const picked = charsOf(code);
          chosen.push({ chars: picked, code });
          picked.forEach((ch) => { batchUses[charIndex.get(ch)] += 1; });
        }
      }

      // 起始層數：收滿門檻為止（看過的也算在內，所以同樣條件的候選範圍固定）。
      // 選了市井百姓又沒有固定字時，還要湊得出 MIN_DISJOINT 個互不重複用字的名字：符合所有條件的字只有一兩個時，光是它們配其他字就能收滿，每個名字都會有同一個字。
      // 湊法是照順序看，兩個字都還沒用過就算一個，不求最多。
      let firstDepth = 0;
      let disjoint = folk && !fixed ? 0 : MIN_DISJOINT;
      const paired = new Uint8Array(n);
      for (let count = 0; !useLead && firstDepth < layerScores.length && (count < (fixed ? MIN_PARTNERS : MIN_CANDIDATES) || disjoint < MIN_DISJOINT); firstDepth++) {
        const codes = layer(firstDepth, true);
        count += fixed ? new Set(codes.map(partnerOf)).size : codes.length;
        for (let x = 0; x < codes.length && disjoint < MIN_DISJOINT; x++) {
          const i = Math.floor(codes[x] / n);
          const j = codes[x] % n;
          if (paired[i] || paired[j]) continue;
          paired[i] = paired[j] = 1;
          disjoint += 1;
        }
      }

      // 抽不滿時依序放寬：同一批可以重複用字 → 不限常用度與同音 → 再收下一層 → 單字名。
      // （次數減半只影響機率、不會擋掉任何組合，所以不必另外放寬。）
      // 有主氣質時不收滿門檻，一層一層抽：先用涵蓋最多的，為了不重複用字才往下一層找；全部的層都湊不滿才照同樣的順序放寬。
      function fillWithRelaxing() {
        if (useLead) {
          [[true, true], [true, false], [false, false]].forEach(([strict, distinct]) => {
            for (let k = 0; k <= others.length && chosen.length < BATCH_SIZE; k++) fill(unseen([layer(k, strict)]), distinct);
          });
          if (chosen.length < BATCH_SIZE) fill(unseen([singles()]), false);
          return;
        }
        for (let depth = firstDepth; depth <= layerScores.length && chosen.length < BATCH_SIZE; depth++) {
          const codes = unseen(firstLayers(depth, true));
          fill(codes, true);
          fill(codes, false);
          if (chosen.length < BATCH_SIZE) fill(unseen(firstLayers(depth, false)), false);
        }
        if (chosen.length < BATCH_SIZE) fill(unseen([singles()]), false);
      }

      fillWithRelaxing();
      const exhausted = chosen.length < BATCH_SIZE;
      if (exhausted) {
        // 沒看過的全部用完：跟 NG.sampleExcludingSeen 一樣，清掉已看過紀錄重新起算一輪，不足的從看過的補。
        memory.seen.clear();
        fillWithRelaxing();
      }
      chosen.forEach((c) => {
        memory.seen.add(c.chars.join(""));
        c.chars.forEach((ch) => memory.charUses.set(ch, (memory.charUses.get(ch) || 0) + 1));
      });
      return { chosen: chosen.map((c) => ({ chars: c.chars })), exhausted };
    }

    return { charInfo, fitScore, orientationOdds, candidatePool, pickNames };
  }
  // ===== NOVEL-CORE:END

  // ===== POOL-CORE:START（姓名庫類的抽名字邏輯：西方奇幻、日系輕小說、科幻。不碰網頁；scripts/test_novel_name.js 會抽出這一段直接執行）
  // 需要和 NOVEL-CORE 一起執行：共用 BATCH_SIZE 與 orientationScore。
  // names：姓名庫資料檔的 names；style：小說分類代碼。cond：state 加上 excludeChars 與 lockedName（鎖住的整個名字，沒鎖是空字串）；
  // conflicts 同 NOVEL-CORE，只用在科幻的人名；
  // nameKinds 是選了的名字類型（person／code／alien），空陣列＝都可以。只有科幻的資料有 kind，其他分類的 nameKinds 一定是空陣列。
  const SCIFI_KIND_WEIGHTS = { person: 70, code: 17, alien: 13 }; // 選「都可以」時，同一層裡每個位置先照這個比例決定類型；自己選了類型時，選到的各類機率相同

  // 顯示用的名字，不含姓。科幻的人名放在 given，其他都放在 name。
  function poolNameOf(entry) {
    return entry.kind === "person" ? entry.given : entry.name;
  }

  // 同一批盡量不重複的部分：西方奇幻是字首字母（É 視為 E），其他是名字裡的漢字。
  function batchPartsOf(entry, style) {
    const name = poolNameOf(entry);
    return style === "fantasy" ? [name.normalize("NFD")[0].toUpperCase()] : name.match(/\p{Script=Han}/gu) || [];
  }

  function createPoolCore(names, style) {
    // 名字類型、性別、特殊需求的排除字、鎖住的名字都是硬性條件。選男或女時用該性別加中性，不限性別用全部。
    function candidatePool(cond) {
      return names.filter((e) => (cond.nameKinds.length === 0 || cond.nameKinds.includes(e.kind)) &&
        (cond.gender === "unisex" || e.gender === cond.gender || e.gender === "neutral") &&
        (!cond.lockedName || poolNameOf(e) === cond.lockedName) &&
        !cond.excludeChars.some((ch) => poolNameOf(e).includes(ch)));
    }

    // 符合數：命中幾個選了的氣質與性格。
    function fitScore(entry, cond) {
      return cond.qualities.filter((q) => entry.qualityTags.includes(q)).length +
        cond.personalities.filter((p) => entry.personalities.includes(p)).length;
    }

    function pickOne(list, weightOf) {
      let left = list.reduce((sum, x) => sum + weightOf(x), 0) * Math.random();
      return list.find((x) => (left -= weightOf(x)) < 0) || list[list.length - 1];
    }

    // 抽一批，回傳 { chosen: [entry], exhausted }，並把抽到的名字記進 seen（Set，存 keyOf 的結果）。
    function pickNames(cond, seen, keyOf) {
      const layers = []; // 符合數由高往低，每層是一組名字
      const pool = candidatePool(cond);
      const usable = cond.conflicts ? pool.filter((e) => e.kind !== "person" || !cond.conflicts(Array.from(e.given))) : pool;
      (usable.length > 0 ? usable : pool).forEach((e) => { // 全部都和姓氏衝突時才照常給
        const fit = fitScore(e, cond);
        (layers[fit] = layers[fit] || []).push(e);
      });
      const sorted = layers.filter(Boolean).reverse();
      const chosen = [];
      const partsOf = (e) => batchPartsOf(e, style);
      const oddsOf = (e) => (cond.orientation ? Math.pow(3, orientationScore(cond.orientation, e.gender) - 1) : 1);

      // 科幻先決定類型，再從該類型抽名字；已經沒有名字的類型不參加，機率由其他類型依比例分掉。
      // 西方奇幻與日系輕小說沒有類型，等於整層一起抽。
      function fill(candidates, distinct) {
        while (chosen.length < BATCH_SIZE) {
          const used = new Set(distinct ? chosen.flatMap(partsOf) : []);
          const rest = candidates.filter((e) => !chosen.includes(e) && !partsOf(e).some((ch) => used.has(ch)));
          if (rest.length === 0) return;
          const kind = pickOne(Array.from(new Set(rest.map((e) => e.kind))), (k) => (cond.nameKinds.length ? 1 : SCIFI_KIND_WEIGHTS[k] || 1));
          chosen.push(pickOne(rest.filter((e) => e.kind === kind), oddsOf));
        }
      }

      // 一層一層抽：這一層沒看過的全部用上還不滿一批，才由下一層補。
      // 不共用漢字（或字首字母）與類型比例都只在同一層裡適用，不會為了它們改抽較不符合的名字。
      function fillWithRelaxing() {
        sorted.forEach((layer) => {
          const unseen = layer.filter((e) => !seen.has(keyOf(e)));
          fill(unseen, true);
          fill(unseen, false);
        });
      }

      fillWithRelaxing();
      const exhausted = chosen.length < BATCH_SIZE;
      if (exhausted) {
        // 沒看過的全部用完：清掉已看過紀錄重新起算一輪，不足的從看過的補。
        seen.clear();
        fillWithRelaxing();
      }
      chosen.forEach((e) => seen.add(keyOf(e)));
      return { chosen, exhausted };
    }

    return { candidatePool, fitScore, pickNames };
  }
  // ===== POOL-CORE:END

  let core = null; // createNovelCore 的結果，字庫載入後才有
  let surnameConflicts = null; // NG.createSurnameConflict 的結果，同上
  const poolCores = {}; // fantasy / japanese / scifi -> createPoolCore 的結果，同上
  const extraByStyle = {}; // gufeng / modern / campus / mystery -> {identities（保留供內容參考，表單/評分已不讀取）, personalities}
  const namePoolByStyle = {}; // fantasy / japanese / scifi -> {identities（同上，保留參考）, names}

  const state = {
    gender: "unisex",
    surnameMode: "random", // 姓氏顯示規則：random／compound／custom／none，compound 是新增的第四種模式（固定從複姓池抽，見 NOTES.md）
    surnameCustom: "",
    style: "",
    nameKinds: [], // 名字類型（只有科幻有，可複選）：空陣列＝都可以，person 人名／code 代號／alien 外星名
    nameKindsPicked: false, // 使用者自己按過名字類型（包含「都可以」）；沒按過才由系統依姓氏模式預選，見 updateNameKinds
    orientation: "", // 情感取向（選填，單選）：言情/耽美/百合，獨立於小說分類之外，見 NOTES.md
    qualities: [], // 角色氣質：可複選（第五輪改版，見 NOTES.md），存的是氣質代碼，不是顯示文字
    personalities: [],
    specialRequest: "",
  };

  let currentStep = 1;
  let lastCandidates = [];
  // 第十九輪（NOTES.md 第二十五節）：鎖定單字＋排除已看過，做法跟 baby-name.js 一致，只存在記憶體。
  const locks = { surname: null, given: null };
  const seenNames = new Set();
  // 每個字在這輪瀏覽出現過幾次（字 -> 次數，只有漢字類會記），出現越多次越不容易再抽中，讓連按「再產生一次」時用字有變化。
  const charUses = new Map();
  // 第三十五節：完整姓名（姓氏|名字）層級的已看過紀錄，給「名字固定、只換姓氏」情境抽姓氏時比對（同 baby-name.js）。
  const seenFullNames = new Set();
  let lastLockMeta = [];
  let lockControls = [];
  // 第三十五節：瀏覽器上一頁／下一頁對應表單步驟（NG.createViewHistory），做法同 baby-name.js。
  let viewHistory = null;
  let currentView = "step1";
  let hasSharedContent = false;
  const LOAD_TIMEOUT = 15000; // 資料檔 15 秒還沒收完就當成載入失敗，讓「重新載入」出現
  function $(sel) { return document.querySelector(sel); }
  function $all(sel) { return Array.from(document.querySelectorAll(sel)); }

  // 已經載好或還在載的資料檔。重試時只重抓失敗的，網路慢的時候每重試一次都會有進度。
  const dataFiles = {};

  function fetchJson(file) {
    if (!dataFiles[file]) {
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), LOAD_TIMEOUT);
      dataFiles[file] = fetch("../data/" + file, { cache: "no-store", signal: stop.signal }).then((r) => {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      }).catch((e) => {
        delete dataFiles[file];
        throw e;
      }).finally(() => clearTimeout(timer));
    }
    return dataFiles[file];
  }

  // 失敗時回傳 false，不丟例外
  function loadData() {
    return Promise.all([
      fetchJson("chars-base.json"),
      fetchJson("novel-extra-gufeng.json"),
      fetchJson("novel-extra-modern.json"),
      fetchJson("novel-extra-campus.json"),
      fetchJson("novel-extra-mystery.json"),
      fetchJson("novel-fantasy.json"),
      fetchJson("novel-japanese.json"),
      fetchJson("novel-scifi.json"),
      fetchJson("surname-avoid.json"),
    ]).then(([cb, gufeng, modern, campus, mystery, fantasy, japanese, scifi, surnameAvoid]) => {
      core = createNovelCore(cb, NG);
      surnameConflicts = NG.createSurnameConflict(surnameAvoid, (ch) => core.charInfo(ch).pinyin);
      extraByStyle.gufeng = gufeng;
      extraByStyle.modern = modern;
      extraByStyle.campus = campus;
      extraByStyle.mystery = mystery;
      namePoolByStyle.fantasy = fantasy;
      namePoolByStyle.japanese = japanese;
      namePoolByStyle.scifi = scifi;
      POOL_STYLES.forEach((style) => { poolCores[style] = createPoolCore(namePoolByStyle[style].names, style); });
      return true;
    }).catch(() => false);
  }

  function showDataError(on) {
    const btn = $("#btn-next");
    $("#data-error").hidden = !on;
    btn.disabled = on;
    btn.textContent = "下一步";
  }

  async function retryData() {
    const retry = $("#btn-retry-data");
    retry.disabled = true;
    retry.textContent = "重新載入中…";
    const ok = await loadData();
    retry.disabled = false;
    retry.textContent = "重新載入";
    showDataError(!ok);
    if (ok) onDataReady();
    NG.toast(ok ? "名字資料載入好了，可以繼續填寫" : "還是載入失敗，請檢查網路後再試一次");
  }

  async function init() {
    const nextBtn = $("#btn-next");
    nextBtn.disabled = true;
    nextBtn.textContent = "名字資料載入中…";
    // 收藏與表單不需要字庫，先啟用：字庫還在載入或載入失敗時也能用，填的內容照樣記到 state。
    NG.initFavoritesDrawer("novel");
    refreshFavoritesSection();
    bindSingleSelect("gender", (v) => { state.gender = v; });
    bindSingleSelect("style", onStyleChange);
    document.querySelector('.option-row[data-field="nameKind"]').addEventListener("click", (e) => {
      const btn = e.target.closest(".option-btn");
      if (!btn) return;
      if (btn.dataset.value) toggleInArray(state.nameKinds, btn.dataset.value); else state.nameKinds = [];
      state.nameKindsPicked = true;
      renderNameKindRow();
    });
    bindSingleSelect("orientation", (v) => { state.orientation = v; });

    bindSingleSelect("surnameMode", (v) => {
      state.surnameMode = v;
      $("#novel-surname-custom").hidden = v !== "custom";
      updateSurnameRandomHint();
      updateStyleAvailability();
      updateNameKinds();
      refreshStepErrorIfShown();
    });
    $("#novel-surname-custom").addEventListener("input", (e) => {
      state.surnameCustom = e.target.value.trim();
      renderNameKindRow();
      refreshStepErrorIfShown();
    });
    $("#special-request").addEventListener("input", (e) => { state.specialRequest = e.target.value; });

    bindStepNav();
    bindResultActions();
    bindResetForm();
    // 表單先統一成預設值：還沒載完就重新整理時，瀏覽器會自己填回輸入框，但沒有寫進 state。
    // 姓氏提示、分類停用狀態、氣質的「請先選擇小說分類」提示也在這裡一起畫好（HTML 預設是隱藏或空白）。
    clearStep1Fields();
    clearStep2Fields();
    $("#btn-start-own").addEventListener("click", () => {
      viewHistory.forward("step1");
      showView("step1");
    });
    $("#btn-retry-data").addEventListener("click", retryData);

    const ok = await loadData();
    showDataError(!ok);
    if (ok) onDataReady();
  }

  // 資料載入成功後才能做的事。第一次載入或重試成功時執行，只會跑一次。
  function onDataReady() {
    // 性格標籤清單不隨小說分類改變（見 currentPersonalityList），只需渲染一次；
    // 放進 onStyleChange 裡重複渲染是這次修的 bug 之一：每次切風格都重畫這個區塊，
    // 會把使用者已經點選的性格標籤一併清空（見 NOTES.md）。
    renderPersonalityRow();

    let sharedList = null;
    const sharedAll = NG.readSharedAllFromUrl();
    if (sharedAll && sharedAll.length > 0) {
      sharedList = sharedAll;
    } else {
      const shared = NG.readSharedFromUrl();
      if (shared) sharedList = [shared];
    }
    if (sharedList) renderSharedCandidates(sharedList);
    hasSharedContent = !!sharedList;

    initViewHistory();
  }

  // 第三十五節：載入時決定畫面、重新整理時還原表單，邏輯同 baby-name.js 的 initViewHistory。
  function initViewHistory() {
    viewHistory = NG.createViewHistory({ hasShared: hasSharedContent, render: showView });
    window.addEventListener("pagehide", saveSession);
    let view = hasSharedContent ? "shared" : "step1";
    let depth = 0;
    const cur = viewHistory.current();
    if (cur) {
      const session = NG.loadSession("novel", viewHistory.sid);
      if (session && formHasContent()) {
        // 重新整理後，資料還沒載完就已經重新填寫：以現在填的為準，不拿之前的內容蓋掉。
        if (cur.ngView !== "shared") view = "step1";
      } else if (session) {
        restoreSession(session);
        view = cur.ngView;
        depth = cur.ngDepth;
      }
    }
    let fallback = view;
    if (fallback === "result" && lastCandidates.length === 0) fallback = "step2";
    if (fallback === "shared" && !hasSharedContent) fallback = "step1";
    if (fallback !== view) { view = fallback; depth = 0; }
    viewHistory.replace(view, depth);
    showView(view, true); // 載入期間就能填表單，載完不能把正在填的人拉走
  }

  function saveSession() {
    NG.saveSession("novel", viewHistory.sid, { state, lastCandidates, lastLockMeta });
  }

  // 把 sessionStorage 的表單內容寫回 state 與畫面。鎖定與「已看過」只活在記憶體，不還原（同 baby-name.js）。
  function restoreSession(s) {
    const saved = s.state || {};
    Object.keys(state).forEach((k) => {
      if (saved[k] === undefined) return;
      state[k] = Array.isArray(state[k]) ? (Array.isArray(saved[k]) ? saved[k].slice() : []) : saved[k];
    });
    // 改成複選以前的紀錄：nameKind 是一個字串，有值就是使用者自己選的。
    if (saved.nameKinds === undefined && saved.nameKind) {
      state.nameKinds = [saved.nameKind];
      state.nameKindsPicked = true;
    }
    ["gender", "surnameMode", "style", "orientation"].forEach((field) => {
      const row = document.querySelector('.option-row[data-field="' + field + '"]');
      if (!row) return;
      row.querySelectorAll(".option-btn").forEach((b) => b.classList.toggle("active", b.dataset.value === String(state[field])));
    });
    $("#novel-surname-custom").value = state.surnameCustom || "";
    $("#novel-surname-custom").hidden = state.surnameMode !== "custom";
    $("#special-request").value = state.specialRequest || "";
    renderNameKindRow();
    renderQualityRow();
    $all("#personality-row .option-btn").forEach((b) => b.classList.toggle("active", state.personalities.includes(b.dataset.value)));
    updateSurnameRandomHint();
    updateStyleAvailability();
    updateSpecialRequestHint();
    lastCandidates = Array.isArray(s.lastCandidates) ? s.lastCandidates : [];
    lastLockMeta = Array.isArray(s.lastLockMeta) ? s.lastLockMeta : [];
    if (lastCandidates.length > 0) renderCandidates(lastCandidates);
  }

  // 只負責畫面切換，不碰 history（同 baby-name.js）。
  // keepPosition：留在表單時不捲動；結果與分享畫面照常捲動。
  function showView(view, keepPosition) {
    if (view === "result" && lastCandidates.length === 0) view = "step2";
    if (view === "shared" && !hasSharedContent) view = "step1";
    currentView = view;
    if (view === "shared") {
      NG.setSharedViewActive(true);
      $("#result-section").hidden = true;
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    // 使用者已經在自己取名（表單或自己的結果），分享區塊整個隱藏（第三十五節）。
    NG.setSharedViewActive(false);
    // 第四十五節（同 baby-name.js）：結果頁的「全部清空」原本留在 .step-bar 裡只隱藏文字，
    // 變成孤零零浮在右邊一整排空白中，跟下面「為你找到的 N 個名字」對不上。改成結果頁整條
    // .step-bar 都收起，改用 .result-toolbar 裡新增的 #btn-reset-form-result（跟標題同一列）。
    $(".step-bar").hidden = view === "result";
    if (view === "result") {
      $(".form-card").hidden = true;
      $("#result-section").hidden = false;
      NG.scrollToWorkArea($("#result-section"));
      return;
    }
    $("#result-section").hidden = true;
    $(".form-card").hidden = false;
    hideStepError();
    goToStep(view === "step2" ? 2 : 1, keepPosition);
  }

  // 「我的收藏」按鈕與抽屜由 shared.js 統一渲染，見 NOTES.md 第三十節、第一百零九節。
  function refreshFavoritesSection() {
    NG.refreshFavorites();
  }

  function bindSingleSelect(field, onChange) {
    const row = document.querySelector('.option-row[data-field="' + field + '"]');
    row.addEventListener("click", (e) => {
      const btn = e.target.closest(".option-btn");
      if (!btn) return;
      row.querySelectorAll(".option-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      onChange(btn.dataset.value);
    });
  }

  function onStyleChange(value) {
    state.style = value;
    // 只有「角色氣質」的顯示文字依小說分類連動；性格標籤／特殊需求／情感取向是使用者已填的資料，
    // 不依賴小說分類，不應該被清空（上一輪修的 bug，原本連性格標籤都被重置，見 NOTES.md）。
    // 角色氣質本身：第四十四節改回整批清空（取代第五輪「部分保留、只換文字」的做法）。
    // 原因：同一個氣質代碼跨分類換文字時，有些說法語感落差太大，使用者實測發現「江湖狠角色」
    // （modern）切到校園青春會變成「熱血陽光」，兩者氣質完全不同調，保留選取反而是誤導使用者
    // 以為換了分類還選的是同一種方向；改分類時全部清空、要求重選，比較不會讓使用者誤會。
    state.qualities = [];
    updateNameKinds();
    renderQualityRow();
    updateSpecialRequestHint();
    updateSurnameRandomHint();
    refreshStepErrorIfShown();
  }

  // 「名字類型」只在科幻出現；換成其他分類就收起並回到「都可以」。
  // 使用者沒自己按過類型時，姓氏是「自訂輸入」「複姓」就預選「人名」，免得抽到不加姓的代號或外星名，
  // 以為姓氏沒套用；改回隨機或不需要就回到「都可以」。小說分類或姓氏模式改變時呼叫。
  function updateNameKinds() {
    if (state.style !== "scifi") state.nameKindsPicked = false;
    if (!state.nameKindsPicked) {
      const wantsSurname = state.surnameMode === "custom" || state.surnameMode === "compound";
      state.nameKinds = state.style === "scifi" && wantsSurname ? ["person"] : [];
    }
    renderNameKindRow();
  }

  function renderNameKindRow() {
    $("#name-kind-group").hidden = state.style !== "scifi";
    $all('.option-row[data-field="nameKind"] .option-btn').forEach((b) => {
      b.classList.toggle("active", b.dataset.value ? state.nameKinds.includes(b.dataset.value) : state.nameKinds.length === 0);
    });
    const text = nameKindNotice(state.nameKinds, state.surnameMode, state.surnameCustom);
    $("#name-kind-notice").textContent = text;
    $("#name-kind-notice").hidden = !text;
  }

  // 有設姓氏、又可能抽到不加姓的代號或外星名時的說明；不需要說明時回傳空字串。
  function nameKindNotice(kinds, mode, custom) {
    const has = (kind) => kinds.length === 0 || kinds.includes(kind);
    const without = [has("code") && "代號", has("alien") && "外星名"].filter(Boolean).join("和");
    if (!without || mode === "none") return "";
    const surname = { custom: "姓氏「" + custom + "」", compound: "複姓", random: "隨機姓氏" }[mode];
    if (has("person")) return surname + "只會加在人名上，" + without + "不會有姓氏。";
    if (mode === "random") return without + "不會有姓氏。";
    return without + "不會有姓氏，前一頁選的" + surname + "用不到。想要有姓氏，請加選「人名」。";
  }

  // 姓氏模式的說明：隨機模式講每個分類各用哪一套姓氏庫，複姓模式講哪些分類下一頁會停用，
  // 自訂輸入講科幻哪些名字不加姓；「不需要」沒有提示。停用規則見 disabledStylesFor。
  // 文字放在這裡而不是寫死在 HTML，避免兩個模式共用一句話講不清楚。
  // 姓氏欄位在表單第 1 頁、小說分類在第 2 頁，兩者任一變動都會呼叫 updateSurnameRandomHint 更新提示。
  const SURNAME_MODE_HINTS = {
    random: "隨機姓氏會依小說分類換一套姓氏庫：古風武俠／現代都市／校園青春／懸疑驚悚／科幻抽中文姓氏，日系輕小說抽日本姓氏（如佐藤 美咲），西方奇幻抽西式家族姓氏（如 Elowen Blackwood）。科幻的代號（如凱－零七）和外星名不加姓。",
    compound: "複姓是中文姓氏才有的概念，只套用在古風武俠／現代都市／校園青春／懸疑驚悚／科幻，選「複姓」時下一頁西方奇幻／日系輕小說會停用無法點選，想要這兩類請改選「隨機」「自訂輸入」或「不需要」。科幻的代號（如凱－零七）和外星名不會加上姓氏。",
    custom: "科幻的代號（如凱－零七）和外星名不會加上姓氏，其他名字都會。",
  };

  function updateSurnameRandomHint() {
    const hint = $("#novel-surname-random-hint");
    const compoundHint = $("#novel-surname-compound-hint");
    if (hint) {
      hint.textContent = SURNAME_MODE_HINTS[state.surnameMode] || "";
      hint.hidden = !hint.textContent;
    }
    // 複姓說明只在「複姓」模式、且小說分類用中文姓氏（CHINESE_SURNAME_STYLES）時顯示；
    // 西方奇幻／日系輕小說已經由上面那句提示涵蓋，兩句同時顯示會互相矛盾。
    if (compoundHint) compoundHint.hidden = !(state.surnameMode === "compound" && CHINESE_SURNAME_STYLES.includes(state.style));
  }

  // 「複姓」對西方奇幻／日系輕小說沒有效果，讓這兩類還能點選、點了卻沒套用姓氏，容易讓人以為功能壞掉，
  // 所以直接停用按鈕，不是只顯示提示文字。停用範圍由 disabledStylesFor 依模式決定。
  function updateStyleAvailability() {
    const row = document.querySelector('.option-row[data-field="style"]');
    if (!row) return;
    const disabledStyles = disabledStylesFor(state.surnameMode);
    let activeCleared = false;
    row.querySelectorAll(".option-btn").forEach((btn) => {
      btn.disabled = disabledStyles.includes(btn.dataset.value);
      if (btn.disabled && btn.classList.contains("active")) {
        btn.classList.remove("active");
        activeCleared = true;
      }
    });
    if (activeCleared) {
      state.style = "";
      updateNameKinds();
      renderQualityRow();
      updateSpecialRequestHint();
      updateSurnameRandomHint();
      NG.toast("「複姓」不支援西方奇幻／日系輕小說這兩類，已清空小說分類，請重新選擇");
    }
  }

  // 特殊需求排除邏輯（extractExcludeChars）只能擷取中文字，西方奇幻的候選是純英文姓名
  // （見資料檔 novel-fantasy.json），打中文字完全不會命中、也不會有任何提示（既有 bug，
  // 見設計文件第十三節 C 組第 5 項、NOTES.md）。日系輕小說／科幻的候選本身是中文/漢字
  // （novel-japanese.json 的 name 欄位是漢字、reading 才是羅馬拼音；novel-scifi.json
  // 全部是中文），排除邏輯對這兩個分類原本就有效，不受這個限制，不需要加提示。
  // 修法選「加提示讓使用者知道限制」而非「改比對英文字母片段」：使用者輸入特殊需求
  // 時打的通常是中文描述（例如「避免出現智這個字」），就算讓程式額外比對輸入裡的英文字母
  // 片段，也只能處理使用者剛好打了英文單字這種罕見情境，解不了真正常見的情境（打中文），
  // 還會多一套「什麼算命中片段」的模糊規則、增加維護負擔，不符合「好維護、不過度複雜」
  // 的原則，所以改用提示文字讓使用者理解限制，而不是默默失效。見 NOTES.md。
  function updateSpecialRequestHint() {
    const hint = $("#special-request-hint");
    if (!hint) return;
    hint.hidden = state.style !== "fantasy";
  }

  function currentPersonalityList() {
    // 性格標籤 16 個，不隨小說分類改變、七個分類共用同一組（見資料檔 _meta 說明），
    // 所以不像 renderQualityRow 需要依 state.style 切換文字，選字庫載入後就固定，
    // 讓 renderPersonalityRow 只需在 init 呼叫一次（見 onStyleChange 附近的說明與 NOTES.md）。
    return extraByStyle.gufeng ? extraByStyle.gufeng.personalities : [];
  }

  // 可複選（5.1、5.2.1 定案，第五輪改版）：角色氣質是使用者跨類型共通的氣場組合，
  // 例如都市總裁可以同時是「豪門世家」＋「心機算計」，跟性格標籤一樣用同一種可複選標籤元件。
  // 只顯示目前小說分類「有提供」的氣質（byStyle 值非 null），5.2.1 表格三格「不提供」的組合
  // 在對應分類底下不出現按鈕。
  function renderQualityRow() {
    const row = $("#quality-row");
    row.innerHTML = "";
    if (!state.style) {
      row.innerHTML = '<p class="field-hint">' + qualityEmptyHint() + '</p>';
      return;
    }
    const available = QUALITIES.filter((q) => q.byStyle[state.style]);
    available.forEach((q) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "option-btn" + (state.qualities.includes(q.id) ? " active" : "");
      btn.dataset.value = q.id;
      btn.textContent = q.byStyle[state.style];
      btn.addEventListener("click", () => {
        btn.classList.toggle("active");
        toggleInArray(state.qualities, q.id);
      });
      row.appendChild(btn);
    });
    if (available.length === 0) {
      row.innerHTML = '<p class="field-hint">' + qualityEmptyHint() + '</p>';
    }
  }

  function qualityEmptyHint() {
    return "請先選擇小說分類";
  }

  function renderPersonalityRow() {
    const row = $("#personality-row");
    row.innerHTML = "";
    currentPersonalityList().forEach((p) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "option-btn";
      btn.dataset.value = p.id;
      btn.textContent = p.label;
      btn.addEventListener("click", () => {
        btn.classList.toggle("active");
        toggleInArray(state.personalities, p.id);
      });
      row.appendChild(btn);
    });
    if (currentPersonalityList().length === 0) {
      row.innerHTML = '<p class="field-hint">' + qualityEmptyHint() + '</p>';
    }
  }

  function toggleInArray(arr, value) {
    const idx = arr.indexOf(value);
    if (idx >= 0) arr.splice(idx, 1); else arr.push(value);
  }

  // 第 1 頁（姓氏）目前未滿足的必填項目；目前只有一項，但仍回傳陣列而不是單一字串，
  // 跟 baby-name.js 的 validateStep1 保持同一種介面，之後第 1 頁如果再加必填欄位，
  // 疊加顯示的邏輯不用改。
  // 第四十二節：每條除了文字（text）還帶對應欄位（field），showStepError 會把那個欄位標成印章紅邊框（同 baby-name.js）。
  function validateStep1() {
    const errors = [];
    if (state.surnameMode === "custom" && !state.surnameCustom) {
      errors.push({ text: "已選擇「自訂輸入」，請輸入姓氏，或改選「不需要」", field: "#novel-surname-custom" });
    }
    return errors;
  }

  // 目前畫面上看得到的那一頁該檢查哪些項目：第 1 頁只檢查姓氏；第 2 頁除了姓氏（防呆，
  // 理論上已經在「下一步」擋過一次）還要加上小說分類必填。用 currentStep 判斷，
  // 不是固定檢查全部項目，避免使用者還在第 1 頁、小說分類根本還看不到時就被念。
  function validateCurrentStep() {
    const errors = validateStep1();
    if (currentStep === 2 && !state.style) {
      errors.push({ text: "請先選擇小說分類", field: '.option-row[data-field="style"]' });
    }
    return errors;
  }

  // 必填驗證訊息顯示在「上一步/下一步」按鈕正下方（#step-error），不是用全站共用、
  // 固定在頁面最底部的 NG.toast，跟 baby-name.js 同樣的使用者回饋、同樣的做法。
  // 第四十二節：同時把對應欄位加上 .field-invalid（輸入框印章紅邊框；小說分類那一排按鈕邊框換色），
  // 每次呼叫都先清掉上一輪的標記再依這次的 errors 重標，已修正的欄位在 refreshStepErrorIfShown 時立刻恢復。
  function showStepError(errors) {
    const el = $("#step-error");
    el.textContent = errors.map((e) => e.text).join("\n");
    el.hidden = false;
    clearFieldInvalid();
    errors.forEach((e) => {
      const f = e.field && $(e.field);
      if (!f) return;
      f.classList.add("field-invalid");
      f.setAttribute("aria-invalid", "true");
    });
  }

  function hideStepError() {
    $("#step-error").hidden = true;
    clearFieldInvalid();
  }

  function clearFieldInvalid() {
    $all("#novel-form .field-invalid").forEach((f) => {
      f.classList.remove("field-invalid");
      f.removeAttribute("aria-invalid");
    });
  }

  // 跟 baby-name.js 同樣的修法：欄位變動當下就重新檢查，已顯示的錯誤訊息如果已經被解決
  // 就立刻收掉，不用等使用者再點一次下一步或送出（見 NOTES.md）。訊息目前沒顯示時不做任何事。
  // 2026-11 使用者實測發現：原本這裡只重新檢查 validateStep1()，選了小說分類之後，
  // 第 2 頁靠送出表單跳出來的「請先選擇小說分類」訊息完全沒反應——因為小說分類的檢查
  // 寫死在 submit 事件裡、沒有被這個函式涵蓋到。改成呼叫 validateCurrentStep()，
  // 同一個函式依目前頁數涵蓋兩頁各自的必填項目，不是只顧第 1 頁。
  function refreshStepErrorIfShown() {
    const el = $("#step-error");
    if (el.hidden) return;
    const errors = validateCurrentStep();
    if (errors.length === 0) {
      hideStepError();
    } else {
      showStepError(errors);
    }
  }

  function bindStepNav() {
    $("#btn-next").addEventListener("click", () => {
      const errors = validateStep1();
      if (errors.length > 0) { showStepError(errors); return; }
      hideStepError();
      viewHistory.forward("step2");
      showView("step2");
    });
    // 上一步：退回步驟 1 那筆瀏覽紀錄（不是再推一筆），跟瀏覽器上一頁同一個效果。
    $("#btn-prev").addEventListener("click", () => { hideStepError(); viewHistory.backTo("step1"); });
    $("#novel-form").addEventListener("submit", (e) => {
      e.preventDefault();
      if (!viewHistory) return; // 資料還沒載完，在輸入框按 Enter 也會走到這裡
      // 第 1 頁的必填已經在「下一步」擋過，這裡只補第 2 頁（小說分類）跟防呆重複檢查。
      const errors = validateCurrentStep();
      if (errors.length > 0) { showStepError(errors); return; }
      hideStepError();
      // 從表單送出＝條件可能變了（例如換了小說分類），舊的鎖定一律清掉，跟 baby-name.js 一致。
      runGeneration({ fromForm: true });
    });
  }

  function goToStep(step, keepPosition) {
    if (step === 2 && !state.style) {
      // 允許先看到欄位，但小說分類為必填，離開表單前會再擋一次
    }
    currentStep = step;
    $("#step-1").hidden = step !== 1;
    $("#step-2").hidden = step !== 2;
    $("#btn-prev").hidden = step === 1;
    $("#btn-next").hidden = step === 2;
    $("#btn-generate").hidden = step !== 2;
    $("#step-indicator").textContent = step === 1
      ? "第 1 頁／共 2 頁：角色基本資料"
      : "第 2 頁／共 2 頁：小說分類與角色設定";
    if (!keepPosition) NG.scrollToWorkArea($("#step-indicator"));
  }

  function bindResultActions() {
    $("#btn-regenerate").addEventListener("click", () => runGeneration({ fromForm: false }));
    $("#btn-clear-locks").addEventListener("click", () => {
      locks.surname = null;
      locks.given = null;
      onLocksChanged();
      NG.toast("已解除全部鎖定");
    });
    // 修改條件：退回步驟 1 那筆瀏覽紀錄（第三十五節）。
    $("#btn-edit-form").addEventListener("click", () => viewHistory.backTo("step1"));
    // 分享全部：點下去直接複製整批結果的連結（不展開選單）。
    // 社群平台分享改放在頁尾的「分享這個網站」，分享的是工具本身而不是取名結果。
    $("#btn-share-all").addEventListener("click", () => {
      if (lastCandidates.length === 0) return;
      const url = NG.buildShareAllUrl(lastCandidates);
      NG.copyText(url, "分享連結已複製，貼給朋友就能看到這 " + lastCandidates.length + " 個名字");
    });
  }

  // 第三十八節：「清空重填」，第四十二節拆成「全部清空」（resetForm，範圍與確認門檻不變）＋
  // 「清除此頁」（clearCurrentStep，只清目前這一頁、結果與另一頁都保留），做法同 baby-name.js。
  // 頁面分組依 HTML 的 #step-1／#step-2：第 1 頁＝性別／姓氏模式／自訂姓氏；
  // 第 2 頁＝小說分類／名字類型（科幻）／情感取向／角色氣質／性格標籤／特殊需求。
  // 跨頁連動只有一條：第 1 頁「複姓」會停用第 2 頁的西方奇幻／日系輕小說（updateStyleAvailability）。
  // 清第 1 頁＝姓氏模式回到「隨機」，只會把停用的分類重新開放，不會清掉第 2 頁已選的分類；
  // 清第 2 頁不碰姓氏模式，停用狀態維持原樣（所以這裡不像 resetForm 先把 disabled 全部打開）。
  function bindResetForm() {
    $("#btn-reset-form").addEventListener("click", resetForm);
    $("#btn-clear-step").addEventListener("click", clearCurrentStep);
    // 第四十五節：結果頁專用的「全部清空」（跟表單頁的 #btn-reset-form 是兩個 DOM 節點，同一個
    // click 動作），同一個位置只有一顆會顯示（showView 控制 .step-bar／#result-section 的顯示）。
    $("#btn-reset-form-result").addEventListener("click", resetForm);
  }

  function step1HasContent() {
    return (
      state.gender !== "unisex" ||
      state.surnameMode !== "random" ||
      !!state.surnameCustom
    );
  }

  function step2HasContent() {
    return (
      !!state.style ||
      !!state.orientation ||
      state.qualities.length > 0 ||
      state.personalities.length > 0 ||
      state.specialRequest.trim() !== ""
    );
  }

  function formHasContent() {
    return step1HasContent() || step2HasContent() || lastCandidates.length > 0;
  }

  function syncOptionRows(fields) {
    fields.forEach((field) => {
      const row = document.querySelector('.option-row[data-field="' + field + '"]');
      if (!row) return;
      row.querySelectorAll(".option-btn").forEach((b) => b.classList.toggle("active", b.dataset.value === String(state[field])));
    });
  }

  function clearStep1Fields() {
    state.gender = "unisex";
    state.surnameMode = "random";
    state.surnameCustom = "";
    syncOptionRows(["gender", "surnameMode"]);
    $("#novel-surname-custom").value = "";
    $("#novel-surname-custom").hidden = true;
    updateSurnameRandomHint();
    updateStyleAvailability();
    updateNameKinds();
  }

  function clearStep2Fields() {
    state.style = "";
    state.orientation = "";
    state.qualities = [];
    state.personalities = [];
    state.specialRequest = "";
    syncOptionRows(["style", "orientation"]);
    updateNameKinds();
    $("#special-request").value = "";
    renderQualityRow();
    renderPersonalityRow();
    updateSurnameRandomHint();
    updateSpecialRequestHint();
  }

  function clearCurrentStep() {
    const step = currentStep;
    const hasContent = step === 1 ? step1HasContent() : step2HasContent();
    if (hasContent && !window.confirm("確定要清除第 " + step + " 頁的內容嗎？另一頁已填的條件和目前的結果都會保留。")) return;
    if (step === 1) clearStep1Fields(); else clearStep2Fields();
    hideStepError();
    NG.toast("已清除第 " + step + " 頁的內容");
  }

  function resetForm() {
    if (formHasContent() && !window.confirm("確定要清空重新填寫嗎？已填寫的條件與目前的結果都會被清除。")) return;

    $all('.option-row[data-field="style"] .option-btn').forEach((b) => { b.disabled = false; });
    clearStep1Fields();
    clearStep2Fields();
    hideStepError();

    lastCandidates = [];
    lastLockMeta = [];
    lockControls = [];
    locks.surname = null;
    locks.given = null;
    seenNames.clear();
    seenFullNames.clear();
    charUses.clear();
    $("#candidate-grid").innerHTML = "";
    $("#lock-status").hidden = true;

    // 清掉 sessionStorage 裡這個頁面實例存的表單狀態，不然清空後重新整理又會還原回剛才的選項。
    // 資料還沒載完時 viewHistory 還沒建立，識別碼從瀏覽紀錄讀（重新整理的情況才會有）。
    NG.clearSession("novel", viewHistory ? viewHistory.sid : (window.history.state || {}).ngSid);

    // 回到步驟 1：跟「修改條件」同一套退回瀏覽紀錄的做法（NG.createViewHistory），不是另推一筆新紀錄。
    if (viewHistory) viewHistory.backTo("step1");
    NG.toast("已清空，重新開始填寫");
  }

  function extractExcludeChars(text) {
    if (!text) return [];
    const matches = text.match(/[一-鿿]/g);
    return matches ? Array.from(new Set(matches)) : [];
  }

  // 抽名字之前就已經確定的中文姓：自訂的或鎖住的。空字串＝不需要姓氏、分類不用中文姓，或是要等名字抽好再隨機抽。
  function fixedChineseSurname() {
    if (state.surnameMode === "none" || !CHINESE_SURNAME_STYLES.includes(state.style)) return "";
    return (state.surnameMode === "custom" ? state.surnameCustom : locks.surname) || "";
  }

  function conflictsNow() {
    const surname = fixedChineseSurname();
    return surname ? (chars) => surnameConflicts(surname, chars) : null;
  }

  // chosen：這一批抽到的名字，隨機抽中文姓時避開和它們衝突的。
  function pickSurname(chosen) {
    if (state.surnameMode === "none") return "";
    if (state.surnameMode === "custom") return state.surnameCustom || "";
    // 使用者鎖住了某一批的隨機／複姓姓氏：再產生一次時沿用（10.4 的例外，見 NOTES.md 第二十五節）。
    // 鎖定一定來自同一個分類的上一批（從表單送出會清空鎖定），不會出現中文姓配到日系名的情況。
    const isHanzi = HANZI_STYLES.includes(state.style);
    const hasOwnSurnamePool = SURNAME_POOL_STYLES.includes(state.style);
    // 隨機：漢字類抽中文姓氏池，西方奇幻／日系輕小說抽各自資料檔的姓氏庫（第二十一輪）。
    // 複姓：只對中文姓氏分類生效。
    // 科幻跟漢字類共用中文姓氏池；整批抽一個姓，代號與外星名在 finalizeCandidate 不套用
    // （candidateTakesSurname），所以同一批裡人名有姓、代號與外星名維持原樣。
    if (state.surnameMode === "random" && hasOwnSurnamePool) {
      if (locks.surname) return locks.surname;
      const pool = namePoolByStyle[state.style].surnames;
      return pool[Math.floor(Math.random() * pool.length)].surname;
    }
    if (!isHanzi && state.style !== "scifi") return "";
    if (locks.surname) return locks.surname;
    const names = chosen.filter(candidateTakesSurname).map((c) => c.chars || Array.from(c.entry.given));
    if (state.surnameMode === "compound") return NG.pickSurnameFor(COMPOUND_SURNAMES, names, surnameConflicts);
    return randomNovelSurname(names);
  }

  // 這張卡可以鎖哪些單位（規則見 NOTES.md 第二十五節）：
  // - 姓氏：只有「隨機」「複姓」模式、而且這批真的有套姓氏（漢字類分類）才需要鎖。
  // - 名字的字：只有漢字類分類（候選是逐字組合出來的）。小說取名的漢字組合本來就混著單字名與雙字名，
  //   單字名鎖住那個字之後，新一批會是「含這個字的單字或雙字名」（第四十四節起預設不限位置），仍有足夠組合，所以單字名也開放。
  // - 西方奇幻／日系輕小說／科幻是整筆姓名庫，名字不是逐字組合出來的，沒有「字位」可鎖，不顯示鎖定按鈕。
  // 第二十一輪：西方奇幻／日系輕小說在「隨機」模式也會抽姓，比照 10.3「隨機姓氏可以鎖」開放只鎖姓氏
  // （名字仍是整筆條目、沒有字位可鎖），所以這兩類在隨機模式下卡片會出現只有「姓「佐藤」」一個選項的鎖定按鈕。
  // 科幻的人名卡在隨機/複姓模式會出現只有「姓」一個選項的鎖定按鈕；代號與外星名沒有套姓，不顯示鎖定按鈕。
  // 第二十三輪：西方奇幻／日系輕小說的名字開放「整個名字」當一個單位鎖（{type:"given_pool", value: entry.name}，
  // 兩份姓名庫內 name 都不重複，可直接當比對值）。比照寶寶取名單字名鎖字：名字固定後，
  // 姓氏隨機時只換姓（第三十五節起一次出 5 張、各配不同姓氏）、姓氏不隨機或已鎖時每批都是同一張（見 isSurnameOnlyVarying／onLocksChanged）。
  // 姓氏自訂/不需要時也開放（跟寶寶取名單字名一致），所以這兩類每張卡都會有鎖定按鈕。科幻不在此範圍。
  function lockUnitsFor(c, surname) {
    const units = [];
    if ((state.surnameMode === "random" || state.surnameMode === "compound") && surname && candidateTakesSurname(c)) {
      units.push({ type: "surname", value: surname });
    }
    if (c.kind === "pool" && SURNAME_POOL_STYLES.includes(state.style)) {
      units.push({ type: "given_pool", value: c.entry.name });
      return units;
    }
    if (c.kind !== "hanzi") return units;
    c.chars.forEach((ch, pos) => units.push({ type: "given", pos, char: ch }));
    return units;
  }

  // 西方奇幻／日系輕小說鎖住整個名字：只剩這一筆條目，每批必然只有 1 張卡、每次都「看完一輪」。
  function isPoolNameLocked() {
    return !!locks.given && locks.given.pool !== undefined;
  }

  function runGeneration(opts) {
    const fromForm = !!(opts && opts.fromForm);
    if (fromForm) {
      locks.surname = null;
      locks.given = null;
    }
    const excludeChars = extractExcludeChars(state.specialRequest);
    // 從本次瀏覽還沒看過的名字裡抽 5 個，池子用完才允許重複。漢字類與姓名庫類的抽法不同。
    const pick = HANZI_STYLES.includes(state.style) ? pickHanziNames : pickPoolNames;
    const { chosen, exhausted } = pick(excludeChars);
    // 鎖住整個名字時每次都會窮盡，這句提示會每按一次就跳、像出錯，改由鎖定狀態列說明（同寶寶取名單字名）。
    if (exhausted && !fromForm && !isPoolNameLocked()) {
      NG.toast("符合目前條件的名字都看過一輪了，接下來可能會出現看過的名字");
    }

    // 整批 5 個候選用同一個隨機姓氏（10.4 節：不是每個候選各自隨機不同姓氏），
    // 這裡每次呼叫 runGeneration（含「再產生一次」）都重新抽一次，符合 10.4 節規則（姓氏被鎖定時除外）。
    // 第三十五節：西方奇幻／日系輕小說鎖整個名字＋隨機姓氏沒鎖＝名字固定、只剩姓氏能變，
    // 改成一次出 5 張卡、每張從該分類的姓氏庫各抽一個不同姓氏（取代第二十三輪「每批只剩 1 張、只換姓」）。
    const givenKeyOf = (c) => c.kind + ":" + c.rawText;
    let picked = chosen;
    let surnames;
    if (isSurnameOnlyVarying() && chosen.length > 0) {
      const pool = namePoolByStyle[state.style].surnames.map((s) => s.surname);
      const r = NG.pickSurnamesForFixedName(pool, givenKeyOf(chosen[0]), seenFullNames, 5);
      surnames = r.surnames;
      picked = surnames.map(() => chosen[0]);
      if (r.exhausted) NG.toast("這個名字能搭配的姓氏都看過一輪了，接下來可能會出現看過的姓名");
    } else {
      const surname = pickSurname(chosen);
      surnames = chosen.map(() => surname);
    }
    const finalCandidates = picked.map((c, i) => finalizeCandidate(c, i, surnames[i]));
    lastCandidates = finalCandidates;
    lastLockMeta = picked.map((c, i) => ({ chars: c.chars || [], units: lockUnitsFor(c, surnames[i]) }));
    picked.forEach((c, i) => seenFullNames.add(NG.fullNameKey(surnames[i], givenKeyOf(c))));

    renderCandidates(finalCandidates);
    // 從步驟 2 產生結果＝往前一步，推一筆瀏覽紀錄；在結果頁按「再產生一次」不推（第三十五節）。
    if (currentView !== "result") viewHistory.forward("result");
    showView("result");
    saveSession();
  }

  // 名字固定、只剩姓氏能變（第三十五節）：西方奇幻／日系輕小說鎖整個名字、姓氏隨機、姓氏沒鎖。
  function isSurnameOnlyVarying() {
    return isPoolNameLocked() && state.surnameMode === "random" && !locks.surname &&
      SURNAME_POOL_STYLES.includes(state.style);
  }

  // 任何一張卡改了鎖定：整批卡片的鎖定按鈕狀態、結果區下方的狀態列一起更新。
  function onLocksChanged() {
    lockControls.forEach((ctrl) => ctrl.refresh());
    const text = NG.describeLocks(locks);
    let msg = text ? "已鎖定：" + text + "。按「再產生一次」，新一批都會保留。" : "";
    if (text && isPoolNameLocked()) {
      // 第三十五節：姓氏隨機沒鎖時一次出 5 個不同姓氏；姓氏也固定時姓名完全固定，仍是每批 1 張。
      msg += isSurnameOnlyVarying()
        ? "鎖住整個名字後名字固定，再產生一次會一次給 5 個不同的隨機姓氏搭配這個名字；想看其他名字請按「全部解除」。"
        : "鎖住整個名字、姓氏又不是隨機（或已鎖定），姓名完全固定，再產生一次每批都只會是同一個名字；想看其他名字請按「全部解除」。";
    }
    $("#lock-status").hidden = !text;
    $("#lock-status-text").textContent = msg;
  }

  // 漢字類（古風武俠／現代都市／校園青春／懸疑驚悚）：抽法見 NOVEL-CORE。
  function pickHanziNames(excludeChars) {
    const r = core.pickNames(Object.assign({}, state, { excludeChars, conflicts: conflictsNow() }), locks, { seen: seenNames, charUses });
    return {
      chosen: r.chosen.map((c) => ({ kind: "hanzi", chars: c.chars, rawText: c.chars.join("") })),
      exhausted: r.exhausted,
    };
  }

  // 姓名庫類（西方奇幻／日系輕小說／科幻）：抽法見 POOL-CORE。
  function pickPoolNames(excludeChars) {
    const cond = Object.assign({}, state, { excludeChars, conflicts: conflictsNow(), lockedName: isPoolNameLocked() ? locks.given.pool : "" });
    const r = poolCores[state.style].pickNames(cond, seenNames, (entry) => "pool:" + poolNameOf(entry));
    return { chosen: r.chosen.map((entry) => ({ kind: "pool", entry, rawText: poolNameOf(entry) })), exhausted: r.exhausted };
  }

  function finalizeCandidate(c, index, surname) {
    const styleLabel = STYLE_LABELS[state.style];
    if (c.kind === "hanzi") {
      const infos = c.chars.map((ch) => core.charInfo(ch));
      const givenName = c.chars.join("");
      const fullName = (surname || "") + givenName;
      // 拼音／威妥瑪拼音含姓氏（2026-11 新增，見 NOTES.md 第二十四節）：只對漢字類分類
      // （古風武俠／現代都市／校園青春／懸疑驚悚）有意義，西方奇幻/日系輕小說/科幻用的是
      // 音譯姓名庫（entry.reading），不是漢語拼音系統，不適用，那個分支維持原樣不動。
      const { pinyin, wadeGiles } = NG.buildRomanizedName(surname, infos);
      const meaningSummary = infos.filter((i) => i.meaning).map((i) => i.char + "：" + i.meaning).join("\n");
      const extra = extraByStyle[state.style];
      const matchedTags = [];
      // 只標名字裡至少一個字真的帶有的氣質與性格，不是把使用者選的全部照印。
      state.qualities.filter((qId) => infos.some((i) => (i.qualityTags || []).includes(qId))).forEach((qId) => {
        const label = qualityLabelFor(qId, state.style);
        if (label) matchedTags.push("氣質：" + label);
      });
      state.personalities.filter((id) => infos.some((i) => (i.personalityTags || []).includes(id))).forEach((id) => {
        const label = extra.personalities.find((x) => x.id === id).label;
        matchedTags.push("性格：" + label);
      });
      if (state.orientation) {
        matchedTags.push("情感取向：" + ORIENTATION_LABELS[state.orientation]);
      }
      return {
        id: "novel-" + fullName + "-" + Date.now() + "-" + index,
        tool: "novel",
        fullName,
        pinyin,
        wadeGiles,
        meaningSummary: meaningSummary || "（" + styleLabel + " ・ " + fullName + "）",
        matchedTags,
      };
    }

    const entry = c.entry;
    // 姓名順序依文化慣例（第二十一輪，見 NOTES.md 第二十七節）：
    // - 西方奇幻：「名 姓」，半形空格（Elowen Blackwood），跟原本自訂輸入的語序一致。
    // - 日系輕小說：「姓 名」，半形空格（佐藤 美咲）；原本自訂輸入是中文式緊貼（佐藤美咲），一併改成有空格，
    //   讓隨機與自訂兩種來源的日系姓名長得一樣。讀音同樣依「姓 名」順序組成「Sato Misaki」。
    // - 科幻：人名是「姓氏模式給的姓＋名」，中文式緊貼（陳知微），「不需要」時只顯示名字（跟漢字類一致）。
    //   代號與外星名整串照原樣，永遠不加姓。
    let fullName;
    let reading = entry.reading || "";
    if (state.style === "scifi") {
      fullName = (candidateTakesSurname(c) && surname ? surname : "") + poolNameOf(entry);
    } else if (state.style === "fantasy") {
      fullName = entry.name + (surname ? " " + surname : "");
    } else if (state.style === "japanese") {
      fullName = surname ? surname + " " + entry.name : entry.name;
      const found = surname ? (namePoolByStyle.japanese.surnames || []).find((s) => s.surname === surname) : null;
      // 自訂輸入的姓氏查不到讀音時，只顯示名字的讀音（跟漢字類自訂姓氏查無拼音的降級方式一致）。
      if (found && reading) reading = found.reading + " " + reading;
    } else {
      fullName = (surname || "") + entry.name;
    }
    const identityLabels = entry.identities.map((id) => {
      const found = namePoolByStyle[state.style].identities.find((x) => x.id === id);
      return found ? found.label : id;
    });
    const personalityLabels = entry.personalities.map((id) => {
      const found = extraByStyle.gufeng.personalities.find((x) => x.id === id);
      return found ? found.label : id;
    });
    // 性格列出這筆名字自己的；氣質只標使用者選了、而且這筆名字真的帶有的。
    state.qualities.filter((qId) => entry.qualityTags.includes(qId)).forEach((qId) => {
      const label = qualityLabelFor(qId, state.style);
      if (label) personalityLabels.push("氣質：" + label);
    });
    if (state.orientation) {
      personalityLabels.push("情感取向：" + ORIENTATION_LABELS[state.orientation]);
    }
    return {
      id: "novel-" + fullName + "-" + Date.now() + "-" + index,
      tool: "novel",
      fullName,
      pinyin: reading,
      meaningSummary: styleLabel + " ・ " + identityLabels.join("、"),
      matchedTags: personalityLabels,
    };
  }

  function renderCandidates(candidates) {
    const grid = $("#candidate-grid");
    grid.innerHTML = "";
    lockControls = [];
    candidates.forEach((c, i) => grid.appendChild(renderCandidateCard(c, lastLockMeta[i])));
    // 第二十三輪：標題與分享按鈕依實際數量顯示，不寫死「5 個」（第三十五節起只有姓名完全固定時才會是 1 個）。
    $("#result-title").textContent = "為你找到的 " + candidates.length + " 個名字";
    $("#btn-share-all").textContent = "分享全部 " + candidates.length + " 個名字";
    onLocksChanged();
  }

  // lockMeta 只有結果區的卡片會傳（收藏抽屜、分享區的卡片不能鎖定）。
  function renderCandidateCard(c, lockMeta) {
    const card = document.createElement("div");
    card.className = "candidate-card";

    const name = document.createElement("div");
    name.className = "candidate-name";
    name.translate = false; // 瀏覽器翻譯頁面時，名字與讀音維持原樣（translate="no"）
    name.textContent = c.fullName;
    card.appendChild(name);

    if (c.pinyin) {
      const py = document.createElement("div");
      py.className = "candidate-pinyin";
      py.translate = false;
      // 威妥瑪拼音只有漢字類分類（古風武俠/現代都市/校園青春/懸疑驚悚）才會有值，
      // 音譯姓名庫（西方奇幻/日系/科幻）的 c.pinyin 本來就是 entry.reading，沒有 c.wadeGiles。
      py.textContent = c.wadeGiles ? c.pinyin + " ・ " + c.wadeGiles : c.pinyin;
      card.appendChild(py);
    }

    const meaning = document.createElement("div");
    meaning.className = "candidate-meaning";
    const meaningText = c.meaningSummary || "";
    meaningText.split("\n").forEach((line, idx) => {
      if (idx > 0) meaning.appendChild(document.createElement("br"));
      meaning.appendChild(document.createTextNode(line));
    });
    card.appendChild(meaning);

    if (c.matchedTags && c.matchedTags.length > 0) {
      const tags = document.createElement("div");
      tags.className = "candidate-tags";
      c.matchedTags.forEach((t) => {
        const tag = document.createElement("span");
        tag.className = "candidate-tag";
        tag.textContent = t;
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
    favBtn.className = "icon-btn" + (NG.isFavorited("novel", c.id) ? " favorited" : "");
    favBtn.dataset.favId = c.id;
    favBtn.textContent = NG.isFavorited("novel", c.id) ? "已收藏" : "收藏";
    favBtn.addEventListener("click", () => {
      const nowFav = NG.toggleFavoriteWithToast("novel", c, favBtn);
      favBtn.classList.toggle("favorited", nowFav);
      favBtn.textContent = nowFav ? "已收藏" : "收藏";
      refreshFavoritesSection();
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

    let lockPanel = null;
    if (lockMeta && lockMeta.units.length > 0) {
      const ctrl = NG.buildLockControl(lockMeta.units, lockMeta.chars.length, locks, onLocksChanged);
      actions.appendChild(ctrl.button);
      lockPanel = ctrl.panel;
      lockControls.push(ctrl);
    }

    card.appendChild(actions);
    if (lockPanel) card.appendChild(lockPanel);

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
    candidates.forEach((c) => grid.appendChild(renderCandidateCard(c)));
    // 分享區塊的顯示/隱藏與表單收合改由 showView("shared") 負責（第三十五節），這裡只填內容。
  }

  init();
})();
