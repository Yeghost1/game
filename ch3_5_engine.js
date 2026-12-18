/**
 * 微信交互文字冒险 · 第 3–5 章增量引擎 (?v=13)
 * 职责：动态命名 / 随机表情包池 / 双模监控层 / 选项覆写劫持 / Ch4终局路由 / 8结局图鉴
 */
window.VN_CH35 = (() => {
  const ARCHIVE_KEY = "wechat_vn_endings_v1";
  const lastStickerIdx = {};
  let camTimer = null;
  let camAudio = null;

  /* ==================== 1. 动态命名与模板引擎 ==================== */
  function buildNameMap(raw = {}) {
    const clean = (v, fallback) => (v && v.trim()) ? v.trim().replace(/[<>&"']/g, "").slice(0, 12) || fallback : fallback;
    const names = {
      me:   clean(raw.me, "陈默"),
      boss: clean(raw.boss, "林清"),
      gf:   clean(raw.gf, "何璇"),
      ayi:  clean(raw.ayi, "阿艺"),
      xt:   clean(raw.xt, "小桃"),
      bb:   clean(raw.bb, "白冰")
    };
    names.bossTitle = clean(raw.bossTitle, `${names.boss[0]}总`);
    names.gfNick    = clean(raw.gfNick, `小${names.gf.slice(-1)}`);
    names.bbTitle   = clean(raw.bbTitle, `${names.bb[0]}医生`);
    return names;
  }

  function renderTemplate(text, gameState, getRealTimeFn) {
    if (typeof text !== "string") return "";
    const names = gameState.names || buildNameMap();
    const vars = {
      ...names,
      realTime: typeof getRealTimeFn === "function" ? getRealTimeFn() : new Date().toTimeString().slice(0, 5)
    };
    return text.replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] !== undefined ? vars[k] : `{{${k}}}`));
  }

  function openNameSetupModal(gameState, onConfirm) {
    let mask = document.getElementById("vn-name-modal");
    if (!mask) {
      mask = document.createElement("div");
      mask.id = "vn-name-modal";
      mask.className = "vn-modal-mask";
      mask.innerHTML = `
        <div class="vn-name-card">
          <h3>微信档案初始化</h3>
          <p>可自定义角色姓名（留空则使用默认名，敬称将自动生成）</p>
          <div class="vn-name-grid">
            <div class="vn-name-field"><label>你的名字</label><input id="nm-me" placeholder="陈默"></div>
            <div class="vn-name-field"><label>老板</label><input id="nm-boss" placeholder="林清"></div>
            <div class="vn-name-field"><label>女友</label><input id="nm-gf" placeholder="何璇"></div>
            <div class="vn-name-field"><label>同事</label><input id="nm-ayi" placeholder="阿艺"></div>
            <div class="vn-name-field"><label>技师 / 室友</label><input id="nm-xt" placeholder="小桃"></div>
            <div class="vn-name-field"><label>心理医生</label><input id="nm-bb" placeholder="白冰"></div>
          </div>
          <div class="vn-name-actions">
            <button class="vn-btn vn-btn-ghost" id="nm-default-btn">用默认名开始</button>
            <button class="vn-btn vn-btn-primary" id="nm-confirm-btn">确认并进入</button>
          </div>
        </div>`;
      document.body.appendChild(mask);
    }
    mask.classList.remove("hidden");

    const finish = (useDefault) => {
      const raw = useDefault ? {} : {
        me:   document.getElementById("nm-me").value,
        boss: document.getElementById("nm-boss").value,
        gf:   document.getElementById("nm-gf").value,
        ayi:  document.getElementById("nm-ayi").value,
        xt:   document.getElementById("nm-xt").value,
        bb:   document.getElementById("nm-bb").value
      };
      gameState.names = buildNameMap(raw);
      mask.classList.add("hidden");
      if (typeof onConfirm === "function") onConfirm(gameState.names);
    };

    document.getElementById("nm-default-btn").onclick = () => finish(true);
    document.getElementById("nm-confirm-btn").onclick = () => finish(false);
  }

  /* ==================== 2. 情绪表情包随机池 ==================== */
  function pickRandomSticker(storyData, poolName) {
    const pool = storyData?.stickerPools?.[poolName];
    if (!pool || pool.length === 0) return null;
    if (pool.length === 1) return pool[0];
    let idx;
    do {
      idx = Math.floor(Math.random() * pool.length);
    } while (idx === lastStickerIdx[poolName]);
    lastStickerIdx[poolName] = idx;
    return pool[idx];
  }

  /* ==================== 3. 双模监控播放器 (MP4 / 抽帧WebP + 音轨) ==================== */
  function stopCamMedia() {
    if (camTimer) { clearInterval(camTimer); camTimer = null; }
    if (camAudio) { camAudio.pause(); camAudio = null; }
  }

  function mountDualCam(containerEl, camEvent, gameState, getRealTimeFn) {
    stopCamMedia();
    containerEl.innerHTML = "";

    const descText = renderTemplate(camEvent.desc || "", gameState, getRealTimeFn);
    const makeFallback = () => {
      stopCamMedia();
      containerEl.innerHTML = `
        <div class="cam-placeholder-box">
          <div style="color:#ff4d4f;margin-bottom:8px;">● REC // ${camEvent.watermark || "CAM-LIVE"}</div>
          <div style="font-size:13px;color:#c9d1d9;max-width:480px;line-height:1.7;">${descText}</div>
        </div>`;
    };

    // 独立环境音 / 语音轨
    if (camEvent.audio) {
      camAudio = new Audio(camEvent.audio);
      camAudio.loop = !!camEvent.audioLoop;
      camAudio.play().catch(() => {});
    }

    // 模式 A：4090 / Grok MP4 视频模式
    if (camEvent.video) {
      const video = document.createElement("video");
      video.src = camEvent.video;
      video.autoplay = true;
      video.loop = true;
      video.muted = !camEvent.videoSound;
      video.playsInline = true;
      video.style.cssText = "width:100%;height:100%;object-fit:cover;";
      video.onerror = makeFallback;
      containerEl.appendChild(video);
      return;
    }

    // 模式 B：6.3 Astra 多帧 WebP + CSS 监控微动效模式
    if (Array.isArray(camEvent.frames) && camEvent.frames.length > 0) {
      const stage = document.createElement("div");
      stage.className = "cam-frame-stage";
      const img = document.createElement("img");
      img.className = "cam-frame-img";
      img.src = camEvent.frames[0];
      img.onerror = makeFallback;
      stage.appendChild(img);
      containerEl.appendChild(stage);

      if (camEvent.frames.length > 1) {
        let i = 0;
        camTimer = setInterval(() => {
          img.classList.add("flicker");
          setTimeout(() => {
            i = (i + 1) % camEvent.frames.length;
            img.src = camEvent.frames[i];
            img.classList.remove("flicker");
          }, 140);
        }, camEvent.frameInterval || 1600);
      }
      return;
    }

    makeFallback();
  }

  /* ==================== 4. 白冰触发词选项劫持 (overrideChoices) ==================== */
  function hijackChoices(choiceButtons, targetText, onComplete) {
    const appShell = document.querySelector("#chapterView") || document.body;
    appShell.classList.remove("vignette-hypno-pulse");
    void appShell.offsetWidth;
    appShell.classList.add("vignette-hypno-pulse");

    choiceButtons.forEach((btn) => {
      btn.disabled = true;
      btn.classList.add("hijacked");
      let charIdx = 0;
      btn.textContent = "";
      const typer = setInterval(() => {
        charIdx++;
        btn.textContent = targetText.slice(0, charIdx);
        if (charIdx >= targetText.length) {
          clearInterval(typer);

          if (btn === choiceButtons[0] && typeof onComplete === "function") onComplete(btn);
        }
      }, 36);
    });
  }

  /* ==================== 5. 第 4 章终局路由判定 (直通第 5 章 8 结局) ==================== */
  function resolveChapter5Node(flags = {}, stats = {}) {
    if (flags.locked_end_route === "bb_solo") return "c5_end01_bb_solo";
    if (flags.locked_end_route === "bb_couple") return "c5_end02_bb_couple";
    if (flags.boss_compromised && (flags.hx_yield_score || 0) >= 6) return "c5_end04_hx_yield";
    if (flags.boss_defeated && flags.ayi_end_locked) return "c5_end06_ayi_boss";
    if (flags.boss_defeated && !flags.hx_trust_broken && (flags.hx_pure_bond || 0) >= 3) return "c5_end05_pure_love";
    if (flags.xt_route_locked === "queen" && (stats.xtAffection || 0) >= 30) return "c5_end03_xt_queen";
    if (flags.job_lost) return "c5_end08_bad_end";
    return "c5_end07_neutral";
  }

  /* ==================== 6. 多结局结算卡片与跨周目图鉴 (后日谈暂定) ==================== */
  function getUnlockedEndings() {
    try {
      return JSON.parse(localStorage.getItem(ARCHIVE_KEY) || "[]");
    } catch { return []; }
  }

  function unlockEnding(endId) {
    const list = getUnlockedEndings();
    if (!list.includes(endId)) {
      list.push(endId);
      localStorage.setItem(ARCHIVE_KEY, JSON.stringify(list));
    }
    return list;
  }

  function showEndingCard(storyData, endId, gameState, onRestart) {
    const meta = storyData?.endings?.[endId];
    if (!meta) return;
    const unlocked = unlockEnding(endId);
    const allIds = Object.keys(storyData.endings);

    let mask = document.getElementById("vn-ending-modal");
    if (!mask) {
      mask = document.createElement("div");
      mask.id = "vn-ending-modal";
      mask.className = "vn-modal-mask";
      document.body.appendChild(mask);
    }

    const archiveRows = allIds.map((id) => {
      const item = storyData.endings[id];
      const isOpen = unlocked.includes(id);
      return `<div class="ending-archive-item ${isOpen ? "" : "locked"}">
        <span>${id} · ${isOpen ? renderTemplate(item.title, gameState) : "未解锁结局"}</span>
        <span>${isOpen ? item.tag : "???"}</span>
      </div>`;
    }).join("");

    mask.innerHTML = `
      <div class="ending-card">
        <div class="ending-watermark">
          <span>ARCHIVE // ${endId} RECORDED</span>
          <span>已解锁 ${unlocked.length} / ${allIds.length}</span>
        </div>
        <span class="ending-badge" style="background:${meta.color};color:#fff;">${meta.tag}</span>
        <h2 class="ending-title">${renderTemplate(meta.title, gameState)}</h2>
        <p class="ending-desc">${renderTemplate(meta.summary, gameState)}</p>
        <div class="ending-stats">
          <div><span>最终余额</span><b>¥${gameState.money ?? 0}</b></div>
          <div><span>当前压力</span><b>${gameState.stress ?? 0}%</b></div>
          <div><span>审计清算结果</span><b>${gameState.flags?.boss_defeated ? "反杀老板" : (gameState.flags?.boss_compromised ? "默契妥协" : "脱离/出局")}</b></div>
          <div><span>后日谈状态</span><b style="color:#f0b429;">暂定（待后续更新）</b></div>
        </div>
        <div class="vn-name-actions">
          <button class="vn-btn vn-btn-disabled" disabled title="后日谈剧本修改中">后日谈（开发中）</button>
          <button class="vn-btn vn-btn-primary" id="end-restart-btn">保留图鉴 · 开启二周目</button>
        </div>
        <div class="ending-archive-list">${archiveRows}</div>
      </div>`;

    mask.classList.remove("hidden");
    document.getElementById("end-restart-btn").onclick = () => {
      mask.classList.add("hidden");
      if (typeof onRestart === "function") onRestart();
    };
  }

  return {
    buildNameMap,
    renderTemplate,
    openNameSetupModal,
    pickRandomSticker,
    mountDualCam,
    stopCamMedia,
    hijackChoices,
    resolveChapter5Node,
    showEndingCard,
    getUnlockedEndings
  };
})();

