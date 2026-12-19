/**
 * 微信交互文字冒险 · 第 3–5 章增量引擎 (?v=14)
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
  const autoStickerCooldown = {};
  const AUTO_STICKER_PROB = {
    xiaotao: 0.30,
    ayi: 0.22,
    hexuan: 0.20,
    linqing: 0.15,
    work_group: 0.15,
    family_group: 0.15,
    media_group: 0.15,
    baibing: 0.05
  };
  const FORBIDDEN_STICKER_CHATS = new Set(["group_audit", "group_bb_dual"]);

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

  function resolveAutoStickerPool(destId, senderId, gameState) {
    const f = gameState?.flags || {};
    if (destId === "work_group") return "grp_work";
    if (destId === "family_group") return "grp_family";
    if (destId === "media_group") return "grp_react";
    const who = senderId || destId;
    if (who === "xiaotao") {
      const pools = ["xt_laugh", "xt_smug", "xt_taunt", "funny_meme", "flirt_dom"];
      return pools[Math.floor(Math.random() * pools.length)];
    }
    if (who === "ayi") {
      if (f.ayi_betray_to_boss || (f.ayi_resentment || 0) >= 2) return "ayi_warn";
      const pools = ["ayi_tease", "ayi_toast", "ayi_eyeroll", "flirt_dom"];
      return pools[Math.floor(Math.random() * pools.length)];
    }
    if (who === "hexuan") {
      if (f.hx_trust_broken) return "hx_sad";
      const pools = ["hx_happy", "hx_cheer", "hx_sulk", "cute_cozy"];
      return pools[Math.floor(Math.random() * pools.length)];
    }
    if (who === "linqing") {
      const pools = ["lq_watch", "lq_smug", "lq_perfunctory", "boss_passive"];
      return pools[Math.floor(Math.random() * pools.length)];
    }
    if (who === "baibing") {
      const pools = ["bb_calm", "bb_observe", "bb_approve", "cold_quiet"];
      return pools[Math.floor(Math.random() * pools.length)];
    }
    return null;
  }

  function maybeAttachRandomSticker(destId, senderId, nodeId, msg, storyData, gameState, chapterMediaSet, nodeCount) {
    if (!msg || msg.stickerPool || msg.blockedAfter) return null;
    if (msg.sender === "me" || msg.sender === "system") return null;
    if (msg.type && msg.type !== "text") return null;
    if (nodeCount >= 1) return null;
    if (FORBIDDEN_STICKER_CHATS.has(destId)) return null;
    if (nodeId && /^(c5_end|c4_mon_audit|c4_hearing|c4_route_resolver)/.test(nodeId)) return null;
    if (autoStickerCooldown[destId]) {
      autoStickerCooldown[destId] = false;
      return null;
    }
    const prob = AUTO_STICKER_PROB[destId] ?? AUTO_STICKER_PROB[senderId] ?? 0;
    if (!prob || Math.random() >= prob) return null;
    const poolName = resolveAutoStickerPool(destId, senderId, gameState);
    if (!poolName) return null;
    const picked = pickRandomSticker(storyData, poolName);
    if (!picked || (chapterMediaSet && !chapterMediaSet.has(picked.src))) return null;
    autoStickerCooldown[destId] = true;
    return picked;
  }

  /* ==================== 3. 双模监控播放器 (MP4 / 抽帧WebP + 音轨) ==================== */
  let camFadeTimer = null;
  let camFadingAudio = null;

  function stopCamMedia(fadeMs = 0) {
    if (camTimer) { clearInterval(camTimer); camTimer = null; }
    if (camFadeTimer) {
      clearInterval(camFadeTimer);
      camFadeTimer = null;
      if (camFadingAudio) {
        camFadingAudio.pause();
        try { camFadingAudio.currentTime = 0; camFadingAudio.volume = 1; } catch {}
        camFadingAudio = null;
      }
    }
    if (camAudio) {
      const a = camAudio;
      camAudio = null;
      if (fadeMs > 0 && !a.paused) {
        const totalSteps = Math.max(1, Math.round(fadeMs / 40));
        let left = totalSteps;
        const startVol = Number.isFinite(a.volume) ? a.volume : 1;
        camFadingAudio = a;
        camFadeTimer = setInterval(() => {
          left -= 1;
          if (left > 0) {
            try { a.volume = Math.max(0, startVol * (left / totalSteps)); } catch {}
          } else {
            clearInterval(camFadeTimer);
            camFadeTimer = null;
            camFadingAudio = null;
            a.pause();
            try { a.currentTime = 0; a.volume = 1; } catch {}
          }
        }, 40);
      } else {
        a.pause();
        try { a.currentTime = 0; } catch {}
      }
    }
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
      if (window.AudioManager && typeof window.AudioManager.stopNonCam === "function") {
        window.AudioManager.stopNonCam();
      }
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
      const motionCls = camEvent.motion ? " motion-" + camEvent.motion : "";
      img.className = "cam-frame-img" + motionCls;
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
    const appShell = document.querySelector("#optionsBar") || document.body;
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

  /* ==================== 5. 第 5 章终局路由判定 (8 档从高到低 · 方案 A) ==================== */
  function resolveChapter5Node(flags = {}, stats = {}) {
    // 1. 诊所锁线 → END-01A / END-01B / END-02
    if (flags.locked_end_route === "bb_solo" || flags.locked_end_route === "bb_solo_tribute" || flags.locked_end_route === "bb_solo_mommy") {
      return "c5_end01_bb_solo";
    }
    if (flags.locked_end_route === "bb_couple") return "c5_end02_bb_couple";
    // 2. Ch4 主动跪求交权强锁版 → END-03
    if (flags.xt_end_locked === true) return "c5_end03_xt_queen";
    // 3. 胜诉 + 阿艺锁线 → END-06A / END-06B
    if (flags.boss_defeated && !flags.hearing_mutual_loss && flags.ayi_end_locked) return "c5_end06_ayi_boss";
    // 4. 纯爱破局 TE → END-05
    if (flags.boss_defeated && !flags.hearing_mutual_loss && !flags.hx_trust_broken && (flags.hx_pure_bond || 0) >= 3) return "c5_end05_pure_love";
    // 5. 默契让渡 → END-04
    if (flags.boss_compromised && (flags.hx_yield_score || 0) >= 6) return "c5_end04_hx_yield";
    // 6. 失利收留兜底版 → END-03
    const xtAff = Math.max(flags.xt_affection || 0, stats.xtAffection || 0);
    if (flags.xt_route_locked === "queen_slave" && xtAff >= 30) {
      return "c5_end03_xt_queen";
    }
    // 7. 满盘皆输 BE → END-08
    if (flags.job_lost) return "c5_end08_bad_end";
    // 8. 体面退场 NE → END-07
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
        <span>${isOpen ? renderTemplate(item.tag, gameState) : "???"}</span>
      </div>`;
    }).join("");

    mask.innerHTML = `
      <div class="ending-card">
        <div class="ending-watermark">
          <span>ARCHIVE // ${endId} RECORDED</span>
          <span>已解锁 ${unlocked.length} / ${allIds.length}</span>
        </div>
        <span class="ending-badge" style="background:${meta.color};color:#fff;">${renderTemplate(meta.tag, gameState)}</span>
        <h2 class="ending-title">${renderTemplate(meta.title, gameState)}</h2>
        <p class="ending-desc">${renderTemplate(meta.summary, gameState)}</p>
        <div class="ending-stats">
          <div><span>最终余额</span><b>¥${gameState.money ?? 0}</b></div>
          <div><span>当前压力</span><b>${gameState.stress ?? 0}%</b></div>
          <div><span>审计清算结果</span><b>${gameState.flags?.boss_defeated ? "反杀老板" : (gameState.flags?.boss_compromised ? "默契妥协" : "脱离/出局")}</b></div>
          <div><span>后日谈状态</span><b style="color:#f0b429;">暂定（待后续更新）</b></div>
        </div>
        <div class="vn-name-actions">
          <button class="vn-btn vn-btn-secondary" id="end-browse-btn" title="关闭结局卡，继续浏览朋友圈与聊天记录">继续浏览本周目</button>
          <button class="vn-btn vn-btn-primary" id="end-restart-btn">保留图鉴 · 开启二周目</button>
        </div>
        <div class="ending-archive-list">${archiveRows}</div>
      </div>`;

    mask.classList.remove("hidden");
    const browseBtn = document.getElementById("end-browse-btn");
    if (browseBtn) {
      browseBtn.onclick = () => {
        mask.classList.add("hidden");
        if (typeof window.onEndingModalDismissed === "function") window.onEndingModalDismissed();
      };
    }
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
    maybeAttachRandomSticker,
    mountDualCam,
    stopCamMedia,
    hijackChoices,
    resolveChapter5Node,
    showEndingCard,
    getUnlockedEndings
  };
})();

