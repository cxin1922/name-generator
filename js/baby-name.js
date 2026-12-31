/*
  寶寶取名工具邏輯。
  對應設計文件 4.1~4.5、第十節（候選產生與排序規則，兩工具共用）。
*/

(function () {
  // 9 個分類（設計文件 4.3，原為 7 個，MVP 使用者體驗後補上「快樂」「堅毅」）。
  const MEANING_CATEGORIES = [
    { key: "智慧", label: "智慧" },
    { key: "健康", label: "健康" },
    { key: "勇敢", label: "勇敢" },
    { key: "善良", label: "善良" },
    { key: "美麗", label: "美麗" },
    { key: "富貴", label: "富貴" },
    { key: "平安", label: "平安" },
    { key: "快樂", label: "快樂" },
    { key: "堅毅", label: "堅毅" },
  ];

  // 同義詞庫（4.3：自由輸入文字時用來比對分類）。
  const SYNONYMS = {
    智慧: ["聰明", "智慧", "聰慧", "靈巧", "睿智", "才智", "穎悟", "博學", "聰穎", "聰明伶俐", "有智慧", "明辨是非", "見識廣博"],
    健康: ["健康", "強壯", "平安健康", "茁壯", "康健", "安康", "活力", "強健", "身體好", "頭好壯壯", "朝氣蓬勃", "神采奕奕"],
    勇敢: ["勇敢", "勇氣", "堅強", "無畏", "剛毅", "果敢", "英勇", "膽識", "不怕困難", "有膽量"],
    善良: ["善良", "溫柔", "仁慈", "善解人意", "慈悲", "和善", "寬厚", "體貼", "心地好", "有愛心"],
    美麗: ["美麗", "漂亮", "優雅", "秀麗", "清秀", "美好", "動人", "氣質好", "好看"],
    富貴: ["富貴", "財富", "富裕", "顯達", "榮華", "富足", "興旺", "顯貴", "有錢", "飛黃騰達", "光耀", "顯耀"],
    平安: ["平安", "順遂", "安穩", "平順", "安康", "順利", "康寧", "吉祥", "一生平安", "順風順水"],
    快樂: ["快樂", "開心", "愉快", "歡樂", "喜樂", "高興", "歡喜", "心情好", "笑口常開", "無憂無慮", "歡欣", "樂觀", "舒心", "自在"],
    堅毅: ["堅毅", "堅強", "毅力", "不屈", "堅韌", "堅定", "不放棄", "百折不撓", "意志堅定", "咬牙撐過去", "越挫越勇", "有韌性", "鬥志"],
  };

  // ===== BABY-CORE:START（抽字邏輯，不碰網頁；scripts/test_baby_name.js 會抽出這一段直接執行）
  // cond：目前的條件，即 state 加上 meaningOrder（寓意排序）與 conflicts（姓氏已經固定時才有，傳入名字的字陣列，true 是和姓氏衝突、不能抽）。memory：{ seen, charUses }，見 runGeneration。
  const BATCH_SIZE = 5;
  const MIN_CANDIDATES = 150; // 雙字名：從最符合條件的一層開始收，收滿這麼多個組合就停。選 1～3 個寓意時，全部都有的組合至少 176 個，不會混進缺寓意的
  const SAME_RADICAL_ODDS = 0.2; // 雙字名的兩個字、單字名同一批的字，部首群組相同時抽中的機率乘上這個數（仍可能出現，但不會整批都是玉部）
  // 雙字名：這一批前面的名字用過同部首的字，再抽到的機率要降低，每遇到一個就乘一次。不然選富貴、美麗時，會整批玉部都在同一個位置。
  const REPEAT_SAME_POSITION_ODDS = 0.3; // 放在同一個位置
  const REPEAT_OTHER_POSITION_ODDS = 0.6; // 放在另一個位置
  const MIN_PARTNERS = 30; // 有字輩或鎖定字時只剩另一個字能變，改成收滿這麼多個字；沿用 600 會把不符合寓意的字也收進來
  const FEMALE_ENDING_ODDS = 0.2; // 選女生時，femaleEndings 的字放在名字最後一字的機率乘上這個數（仍可能出現）

  function createBabyCore(charsBase, babyExtra, NG) {
    // 每個字屬於哪幾個部首群組，用位元表示。只算一次，不要每批重算。
    const groupNames = Array.from(new Set(Object.values(babyExtra.charRadicalGroups).flat()));
    const radicalBits = new Map(Object.entries(babyExtra.charRadicalGroups).map(([ch, groups]) => [ch, groups.reduce((bits, g) => bits | (1 << groupNames.indexOf(g)), 0)]));

    const charMap = new Map(charsBase.chars.map((c) => [c.char, c]));

    function charInfo(ch) {
      const found = charMap.get(ch);
      if (found) return found;
      // 使用者輸入的字輩字若不在字庫裡，視為中性分數（不加分不扣分），仍參與組合（10.1）。
      return { char: ch, pinyin: "", gender: "neutral", tags: [], meaning: "", popularity: 3 };
    }

    // 兩字名不採用的組合：讀音對上 sounds（字有另一個讀音時兩個都比）或就是 words 裡的詞。清單在 baby-extra.json，只算一次。
    // 不在字庫的字沒有讀音可比，不會列進來。沒有清單時（測試的小字庫、瀏覽器還留著舊資料檔）就不避開。
    const avoidLists = babyExtra.avoidNames || { sounds: [], words: [], otherReadings: {}, femaleEndings: [] };
    // 記成表格：第一字編號 × tableSize + 第二字編號，1 是要避開。不在字庫的字共用最後一個編號，那一格都是 0。
    const unknownId = charsBase.chars.length;
    const tableSize = unknownId + 1;
    const charIds = new Map(charsBase.chars.map((c, i) => [c.char, i]));
    const idOf = (ch) => (charIds.has(ch) ? charIds.get(ch) : unknownId);
    const avoidTable = new Uint8Array(tableSize * tableSize);
    const idsByReading = new Map();
    charsBase.chars.forEach((c, i) => [c.pinyin].concat(avoidLists.otherReadings[c.char] || []).forEach((p) => {
      if (!idsByReading.has(p)) idsByReading.set(p, []);
      idsByReading.get(p).push(i);
    }));
    avoidLists.sounds.forEach((pair) => {
      const [first, second] = pair.split(" ").map((p) => idsByReading.get(p) || []);
      first.forEach((a) => second.forEach((b) => { avoidTable[a * tableSize + b] = 1; }));
    });
    avoidLists.words.join(" ").split(" ").forEach((word) => {
      const [a, b] = Array.from(word, idOf);
      if (a < unknownId && b < unknownId) avoidTable[a * tableSize + b] = 1;
    });

    // 這個字放在名字最後一字的機率倍率。
    function endingOdds(ch, cond) {
      return cond.gender === "female" && avoidLists.femaleEndings.includes(ch) ? FEMALE_ENDING_ODDS : 1;
    }

    // 一個字對上哪幾個選了的寓意，用位元表示：第 idx 個寓意是 1 << idx。
    function meaningMask(ch, cond) {
      const tags = charInfo(ch).tags;
      return cond.meaningOrder.reduce((mask, key, idx) => (tags.includes(key) ? mask | (1 << idx) : mask), 0);
    }

    // 雙字名的符合程度：看整個名字涵蓋哪些寓意，同一種只算一次，所以兩個字會互補；一樣時，兩個字都對上寓意的優先。
    // 兩個字的分數直接相加的話，選富貴、美麗、勇敢會整批都是「富貴＋美麗」的玉部字，勇敢抽不到。
    function pairFit(maskA, maskB, cond) {
      const covered = cond.meaningOrder.reduce((sum, key, idx) => sum + ((maskA | maskB) & (1 << idx) ? NG.priorityWeight(idx + 1) : 0), 0);
      return covered * 3 + (maskA ? 1 : 0) + (maskB ? 1 : 0);
    }

    // 兩個字裝不下 4 種以上的寓意：前兩種（FIRST_TWO）每個名字都要有，第 3 種以後在同一批裡輪流，這裡回傳輪流的順序（位元）。
    // 選 3 種以內回傳空的，不用輪流。有固定字時只輪它沒帶到的；前兩種它都沒帶到的話，另一個字光帶前兩種就滿了，也不輪流。
    const FIRST_TWO = 3;
    function rotatingMeanings(cond, fixed, fixedMask) {
      if (cond.meaningOrder.length < 4 || (fixed && !(fixedMask & FIRST_TWO))) return [];
      return cond.meaningOrder.map((key, idx) => 1 << idx).slice(2).filter((bit) => !(fixedMask & bit));
    }

    // 要輪流時的符合程度：前兩種都有又帶到任何一種輪流的寓意，全放在最上層，由 draw 挑這次輪到的；再來是只有前兩種的；其餘照 pairFit。
    function rotatingFit(maskA, maskB, rotation, cond) {
      const covered = maskA | maskB;
      if ((covered & FIRST_TWO) !== FIRST_TWO) return pairFit(maskA, maskB, cond);
      return 100 + (rotation.some((bit) => covered & bit) ? 10 : 0) + (maskA ? 1 : 0) + (maskB ? 1 : 0);
    }

    // 寓意排序對機率的影響：看這個字對上的寓意裡排最前面的那個，權重取平方。沒選寓意或都沒對上時是 1。
    function priorityOdds(mask) {
      for (let idx = 0; mask >> idx; idx++) if (mask & (1 << idx)) return Math.pow(NG.priorityWeight(idx + 1), 2);
      return 1;
    }

    // 生肖與月份只影響抽中的機率：生肖偏好的部首 ×3、避開的部首 ×1/3、月份意象相符 ×1.5。扣分的字變少，但仍抽得到。
    function luckOdds(ch, cond) {
      let odds = 1;
      if (cond.zodiacId) {
        const zodiac = babyExtra.zodiacs.find((z) => z.id === cond.zodiacId);
        const groups = babyExtra.charRadicalGroups[ch] || [];
        if (zodiac.favorGroups.some((g) => groups.includes(g))) odds *= 3;
        if (zodiac.avoidGroups.some((g) => groups.includes(g))) odds /= 3;
      }
      if (cond.birthMonth) {
        const bonus = babyExtra.monthTagBonus[cond.birthMonth];
        if (bonus && charInfo(ch).tags.some((t) => bonus.tags.includes(t))) odds *= 1.5;
      }
      return odds;
    }

    // 寓意分類（tags）留空的字不進寶寶取名候選池：第七輪字庫擴充時為小說取名灰色調角色補的那批字
    // （暗、詭、冥、謀、府…，見 NOTES.md 第十二節／第三十二節），刻意不標任何祝福寓意，不適合新生兒命名。
    // 小說取名（novel-name.js）有自己的候選邏輯，不受影響。
    function candidatePool(cond) {
      return charsBase.chars.filter((c) => c.tags.length > 0 &&
        (cond.gender === "unisex" || c.gender === cond.gender || c.gender === "neutral"));
    }

    // 抽一批名字，回傳 { chosen: [{ chars }], exhausted }，並把結果記進 memory。
    function pickNames(cond, locks, memory) {
      const pick = cond.nameLength === 1 ? pickSingle : pickDouble;
      const seenBefore = cond.conflicts ? Array.from(memory.seen) : [];
      let result = pick(cond, locks, memory);
      if (cond.conflicts && result.chosen.length === 0) {
        // 排除和姓氏衝突的之後一個都不剩，才照沒有姓氏條件抽；已看過的紀錄剛才被清掉，先放回去。
        seenBefore.forEach((name) => memory.seen.add(name));
        result = pick(Object.assign({}, cond, { conflicts: null }), locks, memory);
      }
      result.chosen.forEach((c) => c.chars.forEach((ch) => memory.charUses.set(ch, (memory.charUses.get(ch) || 0) + 1)));
      return result;
    }

    // 單字名：一個名字就是一個字，「排除已看過」已經讓每批都換字，所以不用次數減半。
    // 有選寓意時分配名額（見 drawByMeaning）；沒選寓意時依常用度優先＋隨機（10.2），從前 60 個沒看過的字裡抽。
    function pickSingle(cond, locks, memory) {
      const pool = candidatePool(cond).map((c) => c.char).filter((ch) => NG.charsMatchGivenLock(locks, [ch]) && // 第四十四節：鎖定規則見 shared.js
        !(cond.conflicts && cond.conflicts([ch])));
      const chosen = [];
      const fill = cond.meaningOrder.length > 0 ? drawByMeaning(pool, cond, memory, chosen) : drawByPopularity(pool, cond, memory, chosen);
      fill();
      const exhausted = chosen.length < BATCH_SIZE;
      if (exhausted) {
        memory.seen.clear();
        fill();
      }
      chosen.forEach((ch) => memory.seen.add(ch));
      return { chosen: chosen.map((ch) => ({ chars: [ch] })), exhausted };
    }

    function drawByPopularity(pool, cond, memory, chosen) {
      const items = pool.map((ch) => ({
        ch,
        score: charInfo(ch).popularity + Math.random() * 2,
        turn: Math.pow(Math.random(), 1 / (luckOdds(ch, cond) * endingOdds(ch, cond))), // 加權抽樣：由大到小取，機率就會照倍率
      })).sort((a, b) => b.score - a.score);
      return () => items.filter((x) => !memory.seen.has(x.ch) && !chosen.includes(x.ch))
        .slice(0, 60)
        .sort((a, b) => b.turn - a.turn)
        .slice(0, BATCH_SIZE - chosen.length)
        .forEach((x) => chosen.push(x.ch));
    }

    // 一個字最多兩種寓意，選三種以上就裝不下，所以由一批 5 個名字分攤：照寓意排序輪流，每個名字負責一種。
    // 只看分數高低的話，選富貴、美麗、勇敢會大半是玉部字，勇敢幾乎抽不到。
    // 負責的寓意沒有沒看過的字時，改抽其他選了的寓意（排前面的優先），都沒有才抽不符合的。
    function drawByMeaning(pool, cond, memory, chosen) {
      const order = cond.meaningOrder;
      return () => {
        while (chosen.length < BATCH_SIZE) {
          const left = pool.filter((ch) => !memory.seen.has(ch) && !chosen.includes(ch));
          if (left.length === 0) return;
          const turn = order[chosen.length % order.length];
          const key = [turn].concat(order).find((t) => left.some((ch) => charInfo(ch).tags.includes(t)));
          chosen.push(drawOne(key ? left.filter((ch) => charInfo(ch).tags.includes(key)) : left, cond, chosen));
        }
      };
    }

    // 加權抽一個字：常用度平方 × 生肖月份倍率，和這一批已選的字同部首再打折。
    function drawOne(list, cond, chosen) {
      const used = chosen.reduce((bits, ch) => bits | radicalBits.get(ch), 0);
      const weights = list.map((ch) => Math.pow(charInfo(ch).popularity, 2) * luckOdds(ch, cond) * endingOdds(ch, cond) * (radicalBits.get(ch) & used ? SAME_RADICAL_ODDS : 1));
      let left = Math.random() * weights.reduce((sum, w) => sum + w, 0);
      const at = weights.findIndex((w) => (left -= w) < 0);
      return list[at < 0 ? list.length - 1 : at];
    }

    // 兩個字的索引併成一個整數。用位元而不用乘除：組合有幾十萬個，拆開時快很多。索引各占 12 位元，字庫上限 4096 字。
    const pairCode = (i, j) => (i << 12) | j;
    const firstOf = (code) => code >> 12;
    const secondOf = (code) => code & 4095;

    // 雙字名：依符合程度分層收候選，再依常用度加權抽。一個組合用 pairCode(i, j) 這個整數代表（i、j 是 chars 的索引），
    // 不為每個組合建物件，也不排序；沒選寓意時全部組合有幾十萬個，這樣才不會拖慢手機。
    function pickDouble(cond, locks, memory) {
      const generation = cond.useGenerationChar ? cond.generationChar : "";
      // 固定字：字輩字，或使用者鎖住的字。每個名字都有它，不受常用度、同批不重複、次數減半限制，也可以不在字庫裡。
      const fixed = generation || (locks.given && locks.given.char) || "";
      const chars = candidatePool(cond).map((c) => c.char).filter((ch) => ch !== fixed);
      const fixedAt = fixed ? chars.push(fixed) - 1 : -1;
      const n = chars.length;
      const pop = chars.map((ch) => charInfo(ch).popularity);
      // 沒選寓意時全部組合都在同一層，常用度多乘兩次（4 次方），名字才自然；有選寓意時是平方。
      const power = cond.meaningOrder.length > 0 ? 2 : 4;
      const masks = chars.map((ch) => meaningMask(ch, cond));
      const baseWeight = chars.map((ch, i) => Math.pow(pop[i], power) * luckOdds(ch, cond) * priorityOdds(masks[i]));
      const endings = chars.map((ch) => endingOdds(ch, cond));
      const radicals = Int32Array.from(chars, (ch) => radicalBits.get(ch) || 0);
      const pinyin = chars.map((ch) => charInfo(ch).pinyin || ch);
      const sounds = new Map(); // 讀音 -> 編號，比對幾十萬個組合時比整數比字串快
      const sound = Int32Array.from(pinyin, (p) => sounds.get(p) || sounds.set(p, sounds.size + 1).size);

      const byMask = new Map(); // 對上的寓意相同的字放一起（固定字除外）
      chars.forEach((ch, i) => {
        if (i === fixedAt) return;
        if (!byMask.has(masks[i])) byMask.set(masks[i], []);
        byMask.get(masks[i]).push(i);
      });
      const maskList = Array.from(byMask.keys());
      // 有固定字時，固定字的寓意也算在整個名字裡，另一個字優先補它缺的。
      const fixedMask = fixed ? masks[fixedAt] : 0;
      const rotation = rotatingMeanings(cond, fixed, fixedMask);
      const fitOf = (a, b) => (rotation.length > 0 ? rotatingFit(a, b, rotation, cond) : pairFit(a, b, cond));
      const fitWithFixed = (mask) => fitOf(mask, fixedMask);
      const layerScores = Array.from(new Set(fixed ? maskList.map(fitWithFixed) : maskList.flatMap((a) => maskList.map((b) => fitOf(a, b))))).sort((a, b) => b - a);

      // strict：至少一個字常用度 4 以上、另一個 2 以上，而且兩字讀音（含聲調）不同。
      // 有固定字時，只要求另一個字常用度 2 以上、和固定字不同音。
      const layers = { true: [], false: [] };
      function layer(k, strict) {
        if (layers[strict][k]) return layers[strict][k];
        const codes = [];
        if (fixed) {
          maskList.filter((mask) => fitWithFixed(mask) === layerScores[k]).flatMap((mask) => byMask.get(mask)).forEach((i) => {
            if (strict && (pop[i] < 2 || pinyin[i] === pinyin[fixedAt])) return;
            // 字輩放第一字或第二字的家族都有，兩種位置都收；鎖了位置就只留符合的。
            if (NG.charsMatchGivenLock(locks, [fixed, chars[i]])) codes.push(pairCode(fixedAt, i));
            if (NG.charsMatchGivenLock(locks, [chars[i], fixed])) codes.push(pairCode(i, fixedAt));
          });
        } else {
          maskList.forEach((first) => maskList.forEach((second) => {
            if (fitOf(first, second) !== layerScores[k]) return;
            const seconds = byMask.get(second);
            byMask.get(first).forEach((i) => {
              if (strict && pop[i] < 2) return;
              const least = !strict ? 0 : pop[i] >= 4 ? 2 : 4;
              for (let s = 0; s < seconds.length; s++) {
                const j = seconds[s];
                if (pop[j] < least || i === j || (strict && sound[i] === sound[j])) continue;
                codes.push(pairCode(i, j));
              }
            });
          }));
        }
        layers[strict][k] = codes;
        return codes;
      }

      const charsOf = (code) => [chars[firstOf(code)], chars[secondOf(code)]];
      const nameOf = (code) => charsOf(code).join("");
      const isConflict = (code) => !!cond.conflicts && cond.conflicts(charsOf(code));
      const partnerOf = (code) => (secondOf(code) === fixedAt ? firstOf(code) : secondOf(code)); // 固定字以外的那個字
      const charIndex = new Map(chars.map((ch, i) => [ch, i]));
      const ids = Int32Array.from(chars, idOf);
      const isAvoided = (code) => avoidTable[ids[firstOf(code)] * tableSize + ids[secondOf(code)]] === 1;
      const chosen = [];
      const batchUses = new Array(n).fill(0);
      const spreadOdds = [new Float64Array(n).fill(1), new Float64Array(n).fill(1)]; // 每個字放第一字、第二字的分散倍率，見 spreadRadicals
      let pairWeight = new Float64Array(0); // draw 的暫存，同一批的 5 次共用

      // 前 depth 層裡還沒看過、這一批也還沒選的組合。avoiding：不收要避開的。
      function unseen(depth, strict, avoiding) {
        const seenCodes = new Set(chosen.map((c) => c.code));
        memory.seen.forEach((name) => {
          const [a, b] = Array.from(name);
          if (charIndex.has(a) && charIndex.has(b)) seenCodes.add(pairCode(charIndex.get(a), charIndex.get(b)));
        });
        const codes = [];
        for (let k = 0; k < depth; k++) {
          const list = layer(k, strict);
          for (let x = 0; x < list.length; x++) if (!seenCodes.has(list[x]) && !(avoiding && isAvoided(list[x]))) codes.push(list[x]);
        }
        return codes;
      }

      // 選了一個名字之後，降低同部首的字在這一批再出現的機率。固定字每個名字都有，不壓別的字，自己也不受影響。
      function spreadRadicals(code) {
        [firstOf(code), secondOf(code)].forEach((used, position) => {
          if (used === fixedAt) return;
          for (let i = 0; i < n; i++) {
            if (i === fixedAt || !(radicals[i] & radicals[used])) continue;
            spreadOdds[position][i] *= REPEAT_SAME_POSITION_ODDS;
            spreadOdds[1 - position][i] *= REPEAT_OTHER_POSITION_ODDS;
          }
        });
      }

      // 加權抽一個：權重＝（兩字常用度相乘）的平方（沒選寓意時 4 次方）× 兩字的生肖月份倍率與寓意排序，兩字同部首或和同批前面的名字同部首再打折，選女生時特定的字放第二字也打折，字每出現過一次再減半。回傳它在 codes 的位置，抽不到回傳 -1。
      // need：名字一定要帶到的寓意（位元），0 是不限。
      function draw(codes, distinct, need) {
        const weightFirst = new Float64Array(n); // 這個字放第一字的權重
        const weightSecond = new Float64Array(n); // 放第二字的權重
        for (let i = 0; i < n; i++) {
          if (i === fixedAt) { weightFirst[i] = weightSecond[i] = 1; continue; }
          if (distinct && batchUses[i] > 0) continue;
          const uses = (memory.charUses.get(chars[i]) || 0) + batchUses[i];
          const weight = baseWeight[i] * Math.pow(0.5, Math.min(uses, 60)); // 上限只是避免小到變成 0
          weightFirst[i] = weight * spreadOdds[0][i];
          weightSecond[i] = weight * spreadOdds[1][i] * endings[i];
        }
        const size = codes.length;
        if (pairWeight.length < size) pairWeight = new Float64Array(size);
        const weights = pairWeight; // 每個組合的權重只算一次，下面抽的時候直接查
        let total = 0;
        for (let x = 0; x < size; x++) {
          const code = codes[x];
          const i = firstOf(code);
          const j = secondOf(code);
          const w = need && ((masks[i] | masks[j]) & need) !== need ? 0 : weightFirst[i] * weightSecond[j] * (radicals[i] & radicals[j] ? SAME_RADICAL_ODDS : 1);
          weights[x] = w;
          total += w;
        }
        let left = Math.random() * total;
        let last = -1;
        for (let x = 0; x < size; x++) {
          const w = weights[x];
          if (w === 0) continue;
          last = x;
          left -= w;
          if (left < 0) break;
        }
        return last;
      }

      // 這一批第 position 個名字要帶到的寓意，依序試到抽得到為止：輪到的那種 → 其他輪流的（排前面的優先）→ 只要前兩種 → 不限。
      function needsAt(position) {
        if (rotation.length === 0) return [0];
        return [rotation[position % rotation.length]].concat(rotation).map((bit) => FIRST_TWO | bit).concat(FIRST_TWO, 0);
      }

      // 和姓氏衝突的名字抽到才拿掉重抽，不先檢查全部組合（最多有幾十萬個）。抽到太多次才一次全部拿掉，結果都一樣。
      const MAX_MISSES = 20;
      function dropConflicts(codes) {
        let kept = 0;
        for (let x = 0; x < codes.length; x++) if (!isConflict(codes[x])) codes[kept++] = codes[x];
        codes.length = kept;
      }

      function fill(codes, distinct) {
        let misses = 0;
        while (chosen.length < BATCH_SIZE) {
          let at = -1;
          needsAt(chosen.length).some((need) => (at = draw(codes, distinct, need)) >= 0);
          if (at < 0) return;
          const code = codes[at];
          codes[at] = codes[codes.length - 1];
          codes.pop();
          if (isConflict(code)) {
            misses += 1;
            if (misses === MAX_MISSES) dropConflicts(codes);
            continue;
          }
          const i = firstOf(code);
          chosen.push({ chars: charsOf(code), code });
          batchUses[i] += 1;
          batchUses[secondOf(code)] += 1;
          spreadRadicals(code);
        }
      }

      // 起始層數：收滿門檻為止（看過的和要避開的也算在內，所以同樣條件的候選範圍固定）。
      let firstDepth = 0;
      for (let count = 0; firstDepth < layerScores.length && count < (fixed ? MIN_PARTNERS : MIN_CANDIDATES); firstDepth++) {
        const codes = layer(firstDepth, true);
        count += fixed ? new Set(codes.map(partnerOf)).size : codes.length;
      }

      // 抽不滿時依序放寬：同一批可以重複用字 → 不限常用度與同音 → 再收下一層。
      // （次數減半只影響機率、不會擋掉任何組合，所以不必另外放寬。）
      function fillLayers(avoiding) {
        for (let depth = firstDepth; depth <= layerScores.length && chosen.length < BATCH_SIZE; depth++) {
          const codes = unseen(depth, true, avoiding);
          fill(codes, true);
          fill(codes, false);
          if (chosen.length < BATCH_SIZE) fill(unseen(depth, false, avoiding), false);
        }
      }

      // 避開後全部的組合還湊不滿一批，才拿要避開的來補；只是看完一輪的話不放寬，照下面重新起算。
      function fillWithRelaxing() {
        fillLayers(true);
        if (chosen.length < BATCH_SIZE && usableCount() < BATCH_SIZE) fillLayers(false);
      }

      function usableCount() {
        return layerScores.reduce((sum, score, k) => sum + layer(k, false).filter((code) => !isAvoided(code) && !isConflict(code)).length, 0);
      }

      fillWithRelaxing();
      const exhausted = chosen.length < BATCH_SIZE;
      if (exhausted) {
        // 沒看過的全部用完：跟 NG.sampleExcludingSeen 一樣，清掉已看過紀錄重新起算一輪，不足的從看過的補。
        memory.seen.clear();
        fillWithRelaxing();
      }
      chosen.forEach((c) => memory.seen.add(nameOf(c.code)));
      return { chosen: chosen.map((c) => ({ chars: c.chars })), exhausted };
    }

    return { charInfo, meaningMask, pairFit, luckOdds, candidatePool, pickNames };
  }
  // ===== BABY-CORE:END

  let babyExtra = null;
  let core = null; // createBabyCore 的結果，字庫載入後才有
  let surnameConflicts = null; // NG.createSurnameConflict 的結果，同上

  const state = {
    surnameMode: "random",
    surnameCustom: "",
    // 1 = 兩字全名（單字名）；2 = 三字全名（雙字名）。第四十二節起預設雙字名（HTML 的 active 按鈕、
    // #generation-field 預設顯示要跟這裡一致；全部清空／清除此頁也寫回同一個預設值 DEFAULT_NAME_LENGTH）。
    nameLength: 2,
    useGenerationChar: false,
    generationChar: "",
    gender: "unisex",
    birthMonth: "",
    zodiacId: "",
  };

  const DEFAULT_NAME_LENGTH = 2;

  let meaningSorter = null;
  let currentStep = 1;
  let lastCandidates = [];
  // 第十九輪（NOTES.md 第二十五節）：鎖定單字＋排除已看過。兩者都只存在記憶體，不寫 localStorage。
  // locks 是整批層級的條件（見 shared.js buildLockControl 說明）；lastLockMeta 跟 lastCandidates
  // 一一對應，記錄每張結果卡的字組成與可鎖定單位，不塞進候選物件本身（候選物件會被收藏/分享序列化）。
  const locks = { surname: null, given: null };
  const seenNames = new Set();
  // 每個字在這輪瀏覽出現過幾次（字 -> 次數），出現越多次越不容易再抽中，讓連按「再產生一次」時用字有變化。
  const charUses = new Map();
  // 第三十五節：完整姓名（姓氏|名字）層級的已看過紀錄，只給「名字固定、只換姓氏」情境抽姓氏時比對用
  // （NG.pickSurnamesForFixedName）。每批結果的完整姓名都記進來，包含鎖定前看到的那一批。
  const seenFullNames = new Set();
  let lastLockMeta = [];
  let lockControls = [];
  // 第三十五節：瀏覽器上一頁／下一頁對應表單步驟（NG.createViewHistory）。currentView 是目前畫面：
  // "shared"（分享視圖）／"step1"／"step2"／"result"。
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

  // 失敗時回傳 false，不丟例外
  function loadData() {
    return Promise.all([
      fetchJson("chars-base.json"),
      fetchJson("baby-extra.json"),
      fetchJson("surname-avoid.json"),
    ]).then(([cb, be, sa]) => {
      babyExtra = be;
      core = createBabyCore(cb, be, NG);
      surnameConflicts = NG.createSurnameConflict(sa, (ch) => core.charInfo(ch).pinyin);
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
    const btn = $("#btn-next");
    btn.disabled = true;
    btn.textContent = "名字資料載入中…";
    // 收藏與表單不需要字庫，先啟用：字庫還在載入或載入失敗時也能用，填的內容照樣記到 state。
    NG.initFavoritesDrawer("baby");
    refreshFavoritesSection();
    bindOptionRows();
    bindGenerationField();
    bindBirthSelects();
    bindMeaningField();
    bindStepNav();
    bindResultActions();
    bindResetForm();
    // 還沒載完就重新整理時，瀏覽器會自己填回輸入框，但沒有寫進 state，先統一成預設值。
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
    populateZodiacSelect();
    decorateMonthSelect();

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

  // 第三十五節：決定載入時要顯示哪個畫面。重新整理／上一頁回到本頁（紀錄上已有本頁 state）時，
  // 從 sessionStorage 還原表單與上一批結果，回到原本的畫面；新開的瀏覽一律從頭（分享視圖或步驟 1），
  // 網址上殘留的 ?step= 會被改寫掉。還原不了的畫面往前退（結果→步驟 2；沒有分享內容的分享視圖→步驟 1），
  // 退的時候 ngDepth 歸零，避免底下紀錄跟畫面順序對不上。
  function initViewHistory() {
    viewHistory = NG.createViewHistory({ hasShared: hasSharedContent, render: showView });
    window.addEventListener("pagehide", saveSession);
    let view = hasSharedContent ? "shared" : "step1";
    let depth = 0;
    const cur = viewHistory.current();
    if (cur) {
      const session = NG.loadSession("baby", viewHistory.sid);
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
    NG.saveSession("baby", viewHistory.sid, {
      state,
      meaningOrder: meaningSorter.getOrder(),
      meaningFreeText: $("#meaning-free-text").value,
      lastCandidates,
      lastLockMeta,
    });
  }

  // 把 sessionStorage 的表單內容寫回 state 與畫面（按鈕 active、輸入框、下拉選單、寓意排序）。
  // 鎖定與「已看過」依原本設計只活在記憶體（第二十五節），重新整理後不還原。
  function restoreSession(s) {
    Object.assign(state, s.state || {});
    $all("#baby-form .option-row").forEach((row) => {
      const v = String(state[row.dataset.field]);
      row.querySelectorAll(".option-btn").forEach((b) => b.classList.toggle("active", b.dataset.value === v));
    });
    $("#surname-custom").value = state.surnameCustom || "";
    $("#surname-custom").hidden = state.surnameMode !== "custom";
    $("#generation-field").hidden = state.nameLength !== 2;
    $("#generation-toggle").checked = !!state.useGenerationChar;
    $("#generation-char").value = state.generationChar || "";
    $("#generation-char").hidden = !state.useGenerationChar;
    $("#birth-month").value = state.birthMonth || "";
    $("#zodiac").value = state.zodiacId || "";
    const items = (s.meaningOrder || [])
      .map((k) => MEANING_CATEGORIES.find((c) => c.key === k))
      .filter(Boolean)
      .map((c) => ({ key: c.key, label: c.label }));
    meaningSorter.setItems(items);
    $("#meaning-free-text").value = s.meaningFreeText || "";
    lastCandidates = Array.isArray(s.lastCandidates) ? s.lastCandidates : [];
    lastLockMeta = Array.isArray(s.lastLockMeta) ? s.lastLockMeta : [];
    if (lastCandidates.length > 0) renderCandidates(lastCandidates);
  }

  // 只負責畫面切換，不碰 history（history 由呼叫端或 popstate 處理）。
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
    // 第四十五節：結果頁的「全部清空」原本留在 .step-bar 裡（只隱藏文字），步驟指示文字一消失，
    // 這顆按鈕變成孤零零浮在右邊一整排空白中，跟下面「為你找到的 N 個名字」對不上。改成結果頁
    // 整條 .step-bar 都收起，改用 .result-toolbar 裡新增的 #btn-reset-form-result（跟標題同一列，
    // 左右對齊），兩顆按鈕共用同一個 resetForm，行為完全一樣，只是結果頁換了個位置的按鈕。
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

  // 收藏查看區塊（5.：候選卡收藏/取消收藏時都要呼叫，讓區塊即時同步）。
  // 「我的收藏」按鈕與抽屜由 shared.js 統一渲染，見 NOTES.md 第三十節、第一百零九節。
  function refreshFavoritesSection() {
    NG.refreshFavorites();
  }

  function populateZodiacSelect() {
    const select = $("#zodiac");
    babyExtra.zodiacs.forEach((z) => {
      const opt = document.createElement("option");
      opt.value = z.id;
      opt.textContent = z.label;
      select.appendChild(opt);
    });
  }

  function bindBirthSelects() {
    $("#birth-month").addEventListener("change", (e) => { state.birthMonth = e.target.value; });
    $("#zodiac").addEventListener("change", (e) => { state.zodiacId = e.target.value; });
  }

  function decorateMonthSelect() {
    const select = $("#birth-month");
    Array.from(select.options).forEach((opt) => {
      if (!opt.value) return;
      const bonus = babyExtra.monthTagBonus[opt.value];
      if (bonus) opt.textContent = opt.value + " 月（" + bonus.themeLabel + "）";
    });
  }

  function bindOptionRows() {
    $all(".option-row").forEach((row) => {
      const field = row.dataset.field;
      row.addEventListener("click", (e) => {
        const btn = e.target.closest(".option-btn");
        if (!btn) return;
        row.querySelectorAll(".option-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        const value = btn.dataset.value;

        if (field === "surnameMode") {
          state.surnameMode = value;
          $("#surname-custom").hidden = value !== "custom";
        } else if (field === "nameLength") {
          state.nameLength = Number(value);
          $("#generation-field").hidden = state.nameLength !== 2;
        } else if (field === "gender") {
          state.gender = value;
        }
        refreshStepErrorIfShown();
      });
    });

    bindChineseOnlyInput($("#surname-custom"), 4, (filtered) => {
      state.surnameCustom = filtered.trim();
      refreshStepErrorIfShown();
    });
  }

  // 使用者要求：「自訂輸入姓氏」「固定字輩」這兩個欄位只接受中文字（繁簡皆可），
  // 輸入當下就把不合法字元（英文、數字、符號、emoji 等）濾掉，不是等送出才擋。
  // 只用常用的中日韓統一表意文字範圍 \u4e00-\u9fff，不做生僻字擴展區，這個專案場景夠用。
  function filterToChineseChars(text) {
    return text.replace(/[^\u4e00-\u9fff]/g, "");
  }

  // \u4f7f\u7528\u8005\u56de\u5831\uff08Mac \u6ce8\u97f3\uff09\uff1a\u9019\u5169\u500b\u6b04\u4f4d\u7528\u4e2d\u6587\u8f38\u5165\u6cd5\u5b8c\u5168\u6253\u4e0d\u9032\u53bb\u3002\u6839\u56e0\uff1a\u8f38\u5165\u6cd5\u7d44\u5b57\u671f\u9593
  // \u700f\u89bd\u5668\u6703\u9023\u7e8c\u89f8\u767c input \u4e8b\u4ef6\uff0c\u6b04\u4f4d\u503c\u662f\u300c\u3114\u3123\u02ca\u300d\u9019\u985e\u9084\u6c92\u9078\u5b57\u7684\u4e2d\u9593\u72c0\u614b\uff0c\u539f\u672c\u7684\u5373\u6642
  // \u904e\u6ffe\u6bcf\u6b21\u90fd\u628a\u6ce8\u97f3\u7b26\u865f\u7576\u4e0d\u5408\u6cd5\u5b57\u5143\u6ffe\u6389\uff0c\u7d44\u5b57\u88ab\u6e05\u7a7a\uff0c\u6c38\u9060\u9078\u4e0d\u5230\u5b57\u3002\u4fee\u6cd5\uff1a\u7528
  // compositionstart\uff0fcompositionend \u8ffd\u8e64\u300c\u662f\u5426\u6b63\u5728\u7d44\u5b57\u300d\uff0c\u7d44\u5b57\u4e2d\u7684 input \u4e00\u5f8b\u8df3\u904e\uff0c
  // \u8b93\u8f38\u5165\u6cd5\u81ea\u5df1\u5b8c\u6210\uff1bcompositionend\uff08\u4f7f\u7528\u8005\u9078\u5b9a\u5b57\u7684\u7576\u4e0b\uff09\u7acb\u523b\u88dc\u8dd1\u4e00\u6b21\u5b8c\u6574\u904e\u6ffe\u3002
  // \u975e\u8f38\u5165\u6cd5\u60c5\u5883\uff08\u76f4\u63a5\u6253\u82f1\u6587\u3001\u8cbc\u4e0a\u3001\u522a\u9664\uff09\u6c92\u6709 composition \u4e8b\u4ef6\uff0c\u7dad\u6301\u5373\u6642\u904e\u6ffe\u3002
  // \u5b57\u6578\u4e0a\u9650\u4e5f\u6539\u7531\u9019\u88e1 slice \u63a7\u5236\u3001HTML \u4e0d\u518d\u8a2d maxlength\uff1amaxlength \u7b97\u7684\u662f\u6b04\u4f4d\u88e1\u7684
  // \u5b57\u5143\u6578\uff0c\u7d44\u5b57\u4e2d\u7684\u6ce8\u97f3\u7b26\u865f\u4e5f\u53ef\u80fd\u88ab\u7b97\u9032\u53bb\uff08\u300c\u3110\u3127\u311a\u300d\u5c31 3 \u500b\uff09\uff0c\u4e0a\u9650 1 \u7684\u5b57\u8f29\u6b04\u4f4d
  // \u6709\u88ab\u700f\u89bd\u5668\u539f\u751f\u622a\u65b7\u3001\u7834\u58de\u7d44\u5b57\u7684\u98a8\u96aa\uff1b\u6539\u6210\u9078\u5b9a\u5b57\u4e4b\u5f8c\u624d\u622a\u65b7\uff0c\u5169\u8005\u4e0d\u6703\u4e92\u76f8\u84cb\u6389\u3002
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

  function bindGenerationField() {
    const toggle = $("#generation-toggle");
    const input = $("#generation-char");
    toggle.addEventListener("change", () => {
      state.useGenerationChar = toggle.checked;
      input.hidden = !toggle.checked;
      refreshStepErrorIfShown();
    });
    bindChineseOnlyInput(input, 1, (filtered) => {
      state.generationChar = filtered;
      refreshStepErrorIfShown();
    });
  }

  // 使用者回報：改選「不需要」等動作解決了欄位缺漏，但第 1 頁的錯誤訊息沒有跟著消失，
  // 要再點一次「下一步」才會重新檢查。問題在於 showStepError／hideStepError 原本只在
  // 按鈕點擊當下被呼叫一次，欄位本身變動完全不會觸發重新驗證。修法：只要訊息目前正顯示中，
  // 任何會影響必填判斷的欄位一變動（姓氏模式、自訂姓氏文字、固定字輩開關、字輩文字）就立刻
  // 重新跑一次 validateStep1()，已解決的項目就把訊息收掉，還沒解決的項目則更新成最新內容，
  // 不是等使用者再點一次下一步才後知後覺。訊息目前沒顯示時什麼都不做，不會因為欄位變動
  // 就提前跳出來打斷使用者還在輸入的過程。
  function refreshStepErrorIfShown() {
    const el = $("#step-error");
    if (el.hidden) return;
    const errors = validateStep1();
    if (errors.length === 0) {
      hideStepError();
    } else {
      showStepError(errors);
    }
  }

  function bindMeaningField() {
    const pickRow = $("#meaning-tag-pick");
    MEANING_CATEGORIES.forEach((cat) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tag-pick";
      btn.dataset.key = cat.key;
      btn.textContent = cat.label;
      pickRow.appendChild(btn);
    });

    const selectedRow = $("#meaning-selected");
    meaningSorter = NG.createTagSorter(selectedRow, (order) => {
      pickRow.querySelectorAll(".tag-pick").forEach((btn) => {
        btn.classList.toggle("selected", order.includes(btn.dataset.key));
      });
      $("#meaning-empty-hint").hidden = order.length > 0;
    });
    meaningSorter.setItems([]);

    pickRow.addEventListener("click", (e) => {
      const btn = e.target.closest(".tag-pick");
      if (!btn) return;
      const cat = MEANING_CATEGORIES.find((c) => c.key === btn.dataset.key);
      meaningSorter.toggle({ key: cat.key, label: cat.label });
    });

    const freeText = $("#meaning-free-text");
    const hint = $("#meaning-free-text-hint");
    let debounceTimer = null;
    freeText.addEventListener("input", () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        const value = freeText.value.trim();
        if (!value) { hint.textContent = ""; return; }
        const matched = matchCategoriesFromText(value);
        if (matched.length > 0) {
          matched.forEach((key) => {
            const cat = MEANING_CATEGORIES.find((c) => c.key === key);
            if (!meaningSorter.isSelected(key)) meaningSorter.toggle({ key: cat.key, label: cat.label });
          });
          hint.textContent = "已自動比對到「" + matched.join("、") + "」分類";
        } else {
          hint.textContent = "沒有完全對應的分類，可直接從下方標籤點選";
        }
      }, 400);
    });
  }

  function matchCategoriesFromText(text) {
    const matched = [];
    Object.keys(SYNONYMS).forEach((key) => {
      const hit = SYNONYMS[key].some((word) => text.includes(word) || word.includes(text));
      if (hit) matched.push(key);
    });
    return matched;
  }

  // 回傳第 1 頁目前未滿足的必填項目清單；兩個欄位都沒填時會回傳兩條，
  // 讓 showStepError 一次疊加顯示，不是填一個才看到下一個（見 NOTES.md）。
  // 第四十二節：每條除了文字（text）還帶對應欄位（field），showStepError 會把那個欄位標成印章紅邊框。
  // 固定字輩只在雙字名才檢查：#generation-field 只有雙字名才顯示、抽單字名時也不看字輩；
  // 原本不分字數都檢查，開了字輩再切回單字名，會被一個看不到的欄位擋住（第四十二節順手修正）。
  function validateStep1() {
    const errors = [];
    if (state.surnameMode === "custom" && !state.surnameCustom) {
      errors.push({ text: "已選擇「自訂輸入」，請輸入姓氏，或改選「不需要」", field: "#surname-custom" });
    }
    if (state.nameLength === 2 && state.useGenerationChar && !state.generationChar) {
      errors.push({ text: "已開啟「固定字輩」，請輸入字輩用字，或關閉開關", field: "#generation-char" });
    }
    return errors;
  }

  // 必填驗證訊息顯示在「上一步/下一步」按鈕正下方（#step-error），不是用全站共用、
  // 固定在頁面最底部的 NG.toast——使用者這輪明確要求訊息要出現在按鈕附近，不要讓人
  // 看完提示還要往下滑到頁尾才找得到，見 NOTES.md。
  // 第四十二節：同時把每條錯誤對應的欄位加上 .field-invalid（印章紅邊框）。每次呼叫都先清掉上一輪的標記，
  // 再依這次的 errors 重標，所以 refreshStepErrorIfShown 重新驗證時，已修正的欄位會立刻恢復、不會殘留。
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
    $all("#baby-form .field-invalid").forEach((f) => {
      f.classList.remove("field-invalid");
      f.removeAttribute("aria-invalid");
    });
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
    $("#baby-form").addEventListener("submit", (e) => {
      e.preventDefault();
      if (!viewHistory) return; // 資料還沒載完，在輸入框按 Enter 也會走到這裡
      // 第 1 頁必填已經在「下一步」擋過一次，這裡是防呆（例如瀏覽器上一頁/下一頁回到第 2 頁的情境）。
      const errors = validateStep1();
      if (errors.length > 0) { showStepError(errors); return; }
      hideStepError();
      // 從表單送出＝條件可能變了，舊的鎖定字可能已經不符合新條件（例如改了性別、字數），一律清掉。
      runGeneration({ fromForm: true });
    });
  }

  function goToStep(step, keepPosition) {
    currentStep = step;
    $("#step-1").hidden = step !== 1;
    $("#step-2").hidden = step !== 2;
    $("#btn-prev").hidden = step === 1;
    $("#btn-next").hidden = step === 2;
    $("#btn-generate").hidden = step !== 2;
    $("#step-indicator").textContent = step === 1
      ? "第 1 頁／共 2 頁：基本條件"
      : "第 2 頁／共 2 頁：寓意/祝福";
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
    // 修改條件：退回步驟 1 那筆瀏覽紀錄（第三十五節），之後再往前走會覆蓋掉舊的步驟 2／結果紀錄。
    $("#btn-edit-form").addEventListener("click", () => viewHistory.backTo("step1"));
    // 分享全部：點下去直接複製整批結果的連結（不展開選單）。
    // 社群平台分享改放在頁尾的「分享這個網站」，分享的是工具本身而不是取名結果。
    $("#btn-share-all").addEventListener("click", () => {
      if (lastCandidates.length === 0) return;
      const url = NG.buildShareAllUrl(lastCandidates);
      NG.copyText(url, "分享連結已複製，貼給朋友就能看到這 " + lastCandidates.length + " 個名字");
    });
  }

  // 第三十八節：「清空重填」，第四十二節拆成兩顆：
  // - 「全部清空」（resetForm）：範圍、確認門檻跟原本的「清空重填」完全一樣（兩頁欄位＋結果＋回到步驟 1）。
  // - 「清除此頁」（clearCurrentStep）：只把目前這一頁的欄位寫回預設值；另一頁、結果、鎖定、已看過紀錄都不動，
  //   也留在目前這一頁。確認門檻比照「全部清空」的精神：這一頁本來就是預設值就直接清（不跳對話框），
  //   有任何一項不是預設值才跳 confirm。
  // 頁面分組依 HTML 的 #step-1／#step-2：第 1 頁＝姓氏模式／自訂姓氏／名字字數／固定字輩開關與用字／性別／
  // 出生月份／生肖；第 2 頁＝寓意/祝福已選排序＋自由輸入文字。第 2 頁不依賴第 1 頁的值（沒有跨頁連動），
  // 清其中一頁不會連帶改到另一頁。
  function bindResetForm() {
    $("#btn-reset-form").addEventListener("click", resetForm);
    $("#btn-clear-step").addEventListener("click", clearCurrentStep);
    // 第四十五節：結果頁專用的「全部清空」（跟表單頁的 #btn-reset-form 是兩個 DOM 節點，同一個
    // click 動作），同一個位置只有一顆會顯示（showView 控制 .step-bar／#result-section 的顯示）。
    $("#btn-reset-form-result").addEventListener("click", resetForm);
  }

  function step1HasContent() {
    return (
      state.surnameMode !== "random" ||
      !!state.surnameCustom ||
      state.nameLength !== DEFAULT_NAME_LENGTH ||
      state.useGenerationChar ||
      !!state.generationChar ||
      state.gender !== "unisex" ||
      !!state.birthMonth ||
      !!state.zodiacId
    );
  }

  function step2HasContent() {
    return meaningSorter.getOrder().length > 0 || $("#meaning-free-text").value.trim() !== "";
  }

  function formHasContent() {
    return step1HasContent() || step2HasContent() || lastCandidates.length > 0;
  }

  function clearStep1Fields() {
    state.surnameMode = "random";
    state.surnameCustom = "";
    state.nameLength = DEFAULT_NAME_LENGTH;
    state.useGenerationChar = false;
    state.generationChar = "";
    state.gender = "unisex";
    state.birthMonth = "";
    state.zodiacId = "";

    $all("#baby-form .option-row").forEach((row) => {
      const def = String(state[row.dataset.field]);
      row.querySelectorAll(".option-btn").forEach((b) => b.classList.toggle("active", b.dataset.value === def));
    });
    $("#surname-custom").value = "";
    $("#surname-custom").hidden = true;
    $("#generation-field").hidden = state.nameLength !== 2;
    $("#generation-toggle").checked = false;
    $("#generation-char").value = "";
    $("#generation-char").hidden = true;
    $("#birth-month").value = "";
    $("#zodiac").value = "";
  }

  function clearStep2Fields() {
    meaningSorter.setItems([]);
    $("#meaning-free-text").value = "";
    $("#meaning-free-text-hint").textContent = "";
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

    clearStep1Fields();
    clearStep2Fields();
    hideStepError();

    // 結果、鎖定、已看過紀錄一併清掉（10.3/第二十五節：鎖定/已看過本來就只存在記憶體）。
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
    NG.clearSession("baby", viewHistory ? viewHistory.sid : (window.history.state || {}).ngSid);

    // 回到步驟 1：跟「修改條件」同一套退回瀏覽紀錄的做法（NG.createViewHistory），不是另推一筆新紀錄。
    if (viewHistory) viewHistory.backTo("step1");
    NG.toast("已清空，重新開始填寫");
  }

  // 抽名字之前就已經確定的姓氏：自訂的或鎖住的。空字串＝不需要姓氏，或是要等名字抽好再隨機抽。
  function fixedSurname() {
    if (state.surnameMode === "none") return "";
    if (state.surnameMode === "custom") return state.surnameCustom || "";
    // 隨機模式下使用者鎖住了某一批的姓氏：再產生一次時沿用，不重抽（10.4 的例外，見 NOTES.md 第二十五節）。
    return locks.surname || "";
  }

  // names：這一批的名字（字陣列），隨機抽姓時避開和它們衝突的。
  function pickSurname(names) {
    if (state.surnameMode !== "random" || locks.surname) return fixedSurname();
    return NG.pickSurnameFor(NG.COMMON_SURNAMES, names, surnameConflicts);
  }

  // 這張卡可以鎖哪些單位（規則見 NOTES.md 第二十五節）：
  // - 姓氏：只有「隨機」模式需要鎖（自訂輸入本來就固定、不需要則沒有姓氏）。
  // - 名字的字：雙字名、單字名都開放（第二十二輪，使用者要求拿掉原本「單字名不開放」的限制，見 NOTES.md 第二十八節）。
  //   單字名鎖住那個字＝名字固定：姓氏隨機時只剩「換姓」這個變化（第三十五節起一次出 5 張卡、各配不同姓氏），
  //   姓氏自訂/不需要/已鎖時每批都是同一個名字（1 張），這是數學上必然的結果，不是錯誤；狀態列會另外說明（見 onLocksChanged）。
  //   開啟「固定字輩」時（只有雙字名有），另一個字跟字輩字只會組成 1 個名字，所以只開放鎖「字輩字所在的位置」，
  //   效果是指定字輩放第一字或第二字（沒鎖時兩種位置都會出現）。
  function lockUnitsFor(chars, surname) {
    const units = [];
    if (state.surnameMode === "random" && surname) units.push({ type: "surname", value: surname });
    if (chars.length >= 1) {
      chars.forEach((ch, pos) => {
        // 字輩只對雙字名生效，切回單字名時 state 可能還留著字輩設定，要排除。
        if (state.nameLength === 2 && state.useGenerationChar && state.generationChar && ch !== state.generationChar) return;
        // 第四十四節：字輩模式下每個組合本來就都有字輩字，只鎖字沒有意義，這種單位一鎖就連位置一起鎖（fixPos）。
        const isGenUnit = state.nameLength === 2 && state.useGenerationChar && state.generationChar && ch === state.generationChar;
        units.push(isGenUnit ? { type: "given", pos, char: ch, fixPos: true } : { type: "given", pos, char: ch });
      });
    }
    return units;
  }

  function runGeneration(opts) {
    const fromForm = !!(opts && opts.fromForm);
    if (fromForm) {
      locks.surname = null;
      locks.given = null;
    }
    const meaningOrder = meaningSorter.getOrder();
    const surnameNow = fixedSurname();
    const conflicts = surnameNow ? (chars) => surnameConflicts(surnameNow, chars) : null;
    // 沒看過的名字優先，全部看過一輪才會重複（第十九輪起的規則），抽字規則見 BABY-CORE。
    const { chosen, exhausted } = core.pickNames(
      Object.assign({}, state, { meaningOrder, conflicts }), locks, { seen: seenNames, charUses }
    );
    // 單字名鎖住那個字之後只剩 1 個組合，每次再產生一次都會「看完一輪」，這句提示會每次都跳、反而像出錯；
    // 這個情境改由鎖定狀態列說明（見 onLocksChanged），這裡不跳。
    if (exhausted && !fromForm && !isSingleNameLocked()) {
      NG.toast("符合目前條件的名字都看過一輪了，接下來可能會出現看過的名字");
    }

    // 第三十五節：單字名鎖字＋隨機姓氏沒鎖＝名字固定、只剩姓氏能變，改成一次出 5 張卡、每張各抽一個不同姓氏
    // （取代第二十二輪「每批只剩 1 張、只換姓」）。其他情況維持整批同一個姓氏（10.4）。
    let picked = chosen;
    let surnames;
    if (isSurnameOnlyVarying() && chosen.length > 0) {
      const [clean, rest] = [false, true].map((bad) => NG.COMMON_SURNAMES.filter((s) => surnameConflicts(s, chosen[0].chars) === bad));
      const r = NG.pickSurnamesForFixedName(clean.concat(rest.slice(0, Math.max(0, 5 - clean.length))), chosen[0].chars.join(""), seenFullNames, 5);
      surnames = r.surnames;
      picked = surnames.map(() => chosen[0]);
      if (r.exhausted) NG.toast("這個名字能搭配的姓氏都看過一輪了，接下來可能會出現看過的姓名");
    } else {
      const surname = pickSurname(chosen.map((c) => c.chars));
      surnames = chosen.map(() => surname);
    }
    lastCandidates = picked.map((combo, i) => buildCandidateObject(combo.chars, surnames[i], i));
    lastLockMeta = picked.map((combo, i) => ({ chars: combo.chars, units: lockUnitsFor(combo.chars, surnames[i]) }));
    picked.forEach((combo, i) => seenFullNames.add(NG.fullNameKey(surnames[i], combo.chars.join(""))));

    renderCandidates(lastCandidates);
    // 從步驟 2 產生結果＝往前一步，推一筆瀏覽紀錄；在結果頁按「再產生一次」不推（第三十五節）。
    if (currentView !== "result") viewHistory.forward("result");
    showView("result");
    saveSession();
  }

  // 任何一張卡改了鎖定：整批卡片的鎖定按鈕狀態、結果區下方的狀態列一起更新。
  function isSingleNameLocked() {
    return state.nameLength === 1 && !!locks.given;
  }

  // 名字固定、只剩姓氏能變（第三十五節）：單字名鎖字、姓氏隨機、姓氏沒鎖。
  function isSurnameOnlyVarying() {
    return isSingleNameLocked() && state.surnameMode === "random" && !locks.surname;
  }

  // 單字名鎖字（第二十二輪）：名字只剩這一個字。狀態列多補一句說明，讓使用者知道這是鎖定造成的。
  // 第三十五節：姓氏隨機沒鎖時改成一次出 5 個不同姓氏，說明文字跟著改；姓氏也固定時仍是每批同一個名字（1 張）。
  function onLocksChanged() {
    lockControls.forEach((ctrl) => ctrl.refresh());
    const text = NG.describeLocks(locks, state.nameLength === 1 ? 1 : undefined);
    let msg = text ? "已鎖定：" + text + "。按「再產生一次」，新一批都會保留。" : "";
    if (text && isSingleNameLocked()) {
      msg += isSurnameOnlyVarying()
        ? "單字名鎖住這個字後名字固定，再產生一次會一次給 5 個不同的隨機姓氏搭配這個名字；想看其他名字請按「全部解除」。"
        : "單字名鎖住這個字、姓氏又不是隨機（或已鎖定），姓名完全固定，再產生一次每批都只會是同一個名字；想看其他名字請按「全部解除」。";
    }
    $("#lock-status").hidden = !text;
    $("#lock-status-text").textContent = msg;
  }

  function buildCandidateObject(chars, surname, index) {
    const infos = chars.map((ch) => core.charInfo(ch));
    const givenName = chars.join("");
    const fullName = surname + givenName;
    // 拼音／威妥瑪拼音含姓氏（2026-11 新增，見 NOTES.md 第二十四節）：以前這裡只拼給名字部分，
    // 使用者實測發現「自訂輸入」姓氏以外的隨機姓氏完全沒有拼音，只有給名字字庫裡的字才有。
    // NG.buildRomanizedName 會先查姓氏羅馬拼音表，查不到（例如自訂輸入）就只回傳給名字部分，
    // 不是整個留空。
    const { pinyin, wadeGiles } = NG.buildRomanizedName(surname, infos);
    const meaningSummary = infos
      .filter((i) => i.meaning)
      .map((i) => i.char + "：" + i.meaning)
      .join("\n");
    const matchedTags = Array.from(new Set(infos.flatMap((i) => i.tags)));

    return {
      id: "baby-" + fullName + "-" + Date.now() + "-" + index,
      tool: "baby",
      fullName,
      surname,
      givenName,
      pinyin,
      wadeGiles,
      meaningSummary,
      matchedTags,
    };
  }

  function renderCandidates(candidates) {
    const grid = $("#candidate-grid");
    grid.innerHTML = "";
    lockControls = [];
    candidates.forEach((c, i) => grid.appendChild(renderCandidateCard(c, lastLockMeta[i])));
    // 按鈕文字跟著實際數量，不寫死「5 個」（第二十二輪；第三十五節起只有姓名完全固定時才會是 1 個）。
    // 第二十三輪：結果區標題（HTML 預設寫死「5 個」）也一併依實際數量更新。
    $("#result-title").textContent = "為你找到的 " + candidates.length + " 個名字";
    $("#btn-share-all").textContent = "分享全部 " + candidates.length + " 個名字";
    onLocksChanged();
  }

  // lockMeta 只有結果區的卡片會傳（收藏抽屜、分享區的卡片不能鎖定，因為它們不屬於「下一次再產生」的那一批）。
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
      // 威妥瑪拼音（簡化式）跟在漢語拼音後面用「・」分隔；查不到威妥瑪拼音時
      // （例如自訂輸入姓氏、字輩用字不在字庫裡）就只顯示漢語拼音，不留空白或寫 undefined。
      py.textContent = c.wadeGiles ? c.pinyin + " ・ " + c.wadeGiles : c.pinyin;
      card.appendChild(py);
    }

    const meaning = document.createElement("div");
    meaning.className = "candidate-meaning";
    const meaningText = c.meaningSummary || "（字輩用字不在字庫收錄範圍內，暫無字義說明）";
    meaningText.split("\n").forEach((line, idx) => {
      if (idx > 0) meaning.appendChild(document.createElement("br"));
      meaning.appendChild(document.createTextNode(line));
    });
    card.appendChild(meaning);

    if (c.matchedTags.length > 0) {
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
    favBtn.className = "icon-btn" + (NG.isFavorited("baby", c.id) ? " favorited" : "");
    favBtn.dataset.favId = c.id;
    favBtn.textContent = NG.isFavorited("baby", c.id) ? "已收藏" : "收藏";
    favBtn.addEventListener("click", () => {
      const nowFav = NG.toggleFavoriteWithToast("baby", c, favBtn);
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
