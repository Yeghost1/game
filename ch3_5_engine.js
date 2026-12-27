/**
 * 微信交互文字冒险 · 第 3–5 章增量引擎 (?v=14)
 * 职责：动态命名 / 随机表情包池 / 双模监控层 / 选项覆写劫持 / Ch4终局路由 / 8结局图鉴
 */
window.VN_CH35 = (() => {
  const ARCHIVE_KEY = "wechat_vn_endings_v1";
  const lastStickerIdx = {};
  let lastStickerSrc = null;
  let camTimer = null;
  let camAudio = null;

  /* ==================== 1. 动态命名与模板引擎 ==================== */
  const COMPOUND_SURNAMES = new Set([
    "欧阳", "上官", "司马", "诸葛", "东方", "皇甫", "尉迟", "公孙",
    "慕容", "长孙", "宇文", "司徒", "司空", "南宫", "夏侯", "端木",
    "百里", "呼延", "令狐", "独孤", "鲜于", "轩辕", "闾丘", "公羊",
    "赫连", "澹台", "太史", "申屠", "宗政", "濮阳", "淳于", "单于",
    "公冶", "乐正", "仲孙", "微生", "羊舌", "第五"
  ]);

  function extractSurname(nameStr) {
    const chars = Array.from(String(nameStr || ""));
    if (chars.length === 0) return "";
    if (chars.length >= 3) {
      const two = chars.slice(0, 2).join("");
      if (COMPOUND_SURNAMES.has(two)) return two;
    }
    return chars[0];
  }

  function lastCodePoint(nameStr) {
    const chars = Array.from(String(nameStr || ""));
    return chars.length ? chars[chars.length - 1] : "";
  }

  // The same keys drive setup, story templates, and save restoration.
  const mainFields = [
    ["me", "你的名字", "陈默"], ["gf", "女友", "何璇"],
    ["boss", "老板", "林清"], ["ayi", "同事", "阿艺"],
    ["xt", "按摩技师", "小桃"], ["bb", "心理医生", "白冰"]
  ];
  const supportingFields = [
    ["planner", "工作群 · 策划", "小王"], ["designer", "工作群 · 设计", "小赵"],
    ["mom", "家族群 · 母亲", "老妈"], ["aunt", "家族群 · 姑姑", "二姑"],
    ["zhou", "渠道联系人", "老周"], ["li", "美甲店店员", "小梨"]
  ];
  const titleFields = [
    ["gfNick", "女友昵称", n => `小${lastCodePoint(n.gf)}`],
    ["bossTitle", "老板敬称", n => `${extractSurname(n.boss)}总`],
    ["bbTitle", "医生敬称", n => `${extractSurname(n.bb)}医生`]
  ];
  const nameFields = [...mainFields, ...supportingFields, ...titleFields];

  function buildNameMap(raw = {}) {
    const names = {};
    for (const [key, , fallback] of nameFields) {
      const v = raw?.[key];
      const clean = typeof v === "string" ? v.replace(/[<>&"'{}\u0000-\u001f\ud800-\udfff]/gu, "").trim() : "";
      names[key] = Array.from(clean).slice(0, 12).join("") ||
        (typeof fallback === "function" ? fallback(names) : fallback);
    }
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
    const idFor = key => "nm-" + key.replace(/[A-Z]/g, c => "-" + c.toLowerCase());
    const input = key => document.getElementById(idFor(key));
    const fields = list => list.map(([key, label, fallback]) => `
      <div class="vn-name-field">
        <label for="${idFor(key)}">${label}</label>
        <input id="${idFor(key)}" type="text" autocomplete="off" spellcheck="false"
               placeholder="${typeof fallback === "string" ? fallback : ""}">
      </div>`).join("");
    let mask = document.getElementById("vn-name-modal");
    if (!mask) {
      mask = document.createElement("div");
      mask.id = "vn-name-modal";
      mask.className = "vn-modal-mask";
      document.body.appendChild(mask);
    }
    mask.innerHTML = `
      <div class="vn-name-card" role="dialog" aria-modal="true" aria-labelledby="nm-title">
        <header>
          <h3 id="nm-title">设置角色姓名</h3>
          <p>留空使用默认名。每项最多 12 个字，本局全程生效。</p>
        </header>
        <div class="vn-name-scroll">
          <fieldset><legend>你和主要联系人</legend>
            <div class="vn-name-grid">${fields(mainFields)}</div>
          </fieldset>
          <details class="vn-more-names"><summary>更多角色与称呼</summary>
          <fieldset><legend>群友和其他角色</legend>
            <div class="vn-name-grid">${fields(supportingFields)}</div>
          </fieldset>
          <fieldset><legend>昵称与敬称 <small>留空根据姓名自动生成</small></legend>
            <div class="vn-name-grid vn-title-grid">${fields(titleFields)}</div>
          </fieldset>
          </details>
        </div>
        <div class="vn-name-actions">
          <button class="vn-btn vn-btn-ghost" id="nm-default-btn">用默认名开始</button>
          <button class="vn-btn vn-btn-primary" id="nm-confirm-btn">确认并进入</button>
        </div>
      </div>`;
    mask.classList.remove("hidden");

    const readFields = list => Object.fromEntries(list.map(([key]) => [key, input(key).value]));
    const preview = () => {
      const auto = buildNameMap(readFields(mainFields));
      for (const [key] of titleFields) input(key).placeholder = auto[key];
    };
    for (const [key] of nameFields) {
      const field = input(key);
      const update = () => {
        const chars = Array.from(field.value);
        if (chars.length > 12) field.value = chars.slice(0, 12).join("");
        preview();
      };
      field.oninput = e => { if (!e.isComposing) update(); };
      field.oncompositionend = update;
    }
    preview();
    const finish = useDefault => {
      if (mask.classList.contains("hidden")) return;
      gameState.names = buildNameMap(useDefault ? {} : readFields(nameFields));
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
    if (pool.length === 1) {
      lastStickerSrc = pool[0]?.src || lastStickerSrc;
      return pool[0];
    }
    const candidates = pool
      .map((item, idx) => ({ item, idx }))
      .filter(({ item, idx }) => idx !== lastStickerIdx[poolName] && (!lastStickerSrc || item?.src !== lastStickerSrc));
    const pickFrom = candidates.length
      ? candidates
      : pool.map((item, idx) => ({ item, idx })).filter(({ idx }) => idx !== lastStickerIdx[poolName]);
    const chosen = pickFrom[Math.floor(Math.random() * pickFrom.length)] || { item: pool[0], idx: 0 };
    lastStickerIdx[poolName] = chosen.idx;
    lastStickerSrc = chosen.item?.src || lastStickerSrc;
    return chosen.item;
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

  function maybeAttachRandomSticker(_destId, _senderId, _nodeId, _msg, _storyData, _gameState, _chapterMediaSet, _nodeCount) {
    // v24: blind sender-only random stickers disabled; curated mood-appropriate stickers live in story JSONs.
    return null;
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
          <div style="color:#ff4d4f;margin-bottom:8px;" ${camEvent.showRecording === false ? "hidden" : ""}>● REC // ${camEvent.watermark || "CAM-LIVE"}</div>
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
    // A confirmed relationship is independent of the ruling at work.
    // Legacy saves without the Sunday conversation still use the original thresholds.
    if (flags.hx_final === "part") return "c5_end07_part";
    if (flags.hx_final === "love") return flags.boss_defeated && !flags.hearing_mutual_loss
      ? "c5_end05_pure_love" : "c5_end05_together";
    if (flags.hx_final === "yield") return flags.boss_compromised
      ? "c5_end04_hx_yield" : "c5_end04_private";
    if (flags.hx_final === "drift") {
      if (flags.xt_route_locked === "queen_slave" && Math.max(flags.xt_affection || 0, stats.xtAffection || 0) >= 30) return "c5_end03_xt_queen";
      return flags.job_lost ? "c5_end08_bad_end" : "c5_end07_neutral";
    }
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
  function readArchiveSafe(validIds = null) {
    let raw = null;
    try {
      raw = localStorage.getItem(ARCHIVE_KEY);
    } catch {
      return { list: [], corrupted: true };
    }
    if (raw === null) return { list: [], corrupted: false };
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return { list: [], corrupted: true };
      const cleaned = [];
      let hasInvalidEntry = false;
      for (const item of parsed) {
        if (typeof item !== "string" || !item.trim()) {
          hasInvalidEntry = true;
          continue;
        }
        if (validIds && !validIds.includes(item)) {
          hasInvalidEntry = true;
          continue;
        }
        if (!cleaned.includes(item)) cleaned.push(item);
      }
      return { list: cleaned, corrupted: hasInvalidEntry };
    } catch {
      return { list: [], corrupted: true };
    }
  }

  function getUnlockedEndings(validIds = null) {
    return readArchiveSafe(validIds).list;
  }

  function unlockEnding(endId, validIds = null) {
    const state = readArchiveSafe(validIds);
    const list = state.list.slice();
    let writeFailed = false;
    if (typeof endId === "string" && (!validIds || validIds.includes(endId)) && !list.includes(endId)) {
      if (state.corrupted) {
        // Keep original corrupted archive untouched; include current ending for read-only display only
        list.push(endId);
      } else {
        const nextList = list.concat(endId);
        try {
          localStorage.setItem(ARCHIVE_KEY, JSON.stringify(nextList));
          list.push(endId);
        } catch (err) {
          writeFailed = true;
          console.warn("结局图鉴写入失败:", err);
        }
      }
    }
    return { list, corrupted: state.corrupted, writeFailed };
  }

  function showEndingCard(storyData, endId, gameState, onRestart) {
    const base = storyData?.endings?.[endId];
    const meta = gameState.flags?.hx_alternate_end && base?.alternate ? {...base, ...base.alternate} : base;
    if (!meta) return;
    const allIds = Object.keys(storyData.endings);
    let archiveRes = { list: [endId], corrupted: false };
    try {
      archiveRes = unlockEnding(endId, allIds);
    } catch (err) {
      console.warn("结局图鉴记录异常:", err);
      archiveRes = { list: [endId], corrupted: true };
    }
    const unlocked = archiveRes.list;
    const snap = gameState.chapterRun?.endingSnapshot || null;
    const settledMoney = snap ? snap.money : (gameState.money ?? 0);
    const settledStress = snap ? snap.stress : (gameState.stress ?? 0);
    const settledDefeated = snap ? snap.boss_defeated : Boolean(gameState.flags?.boss_defeated);
    const settledCompromised = snap ? snap.boss_compromised : Boolean(gameState.flags?.boss_compromised);

    let mask = document.getElementById("vn-ending-modal");
    if (!mask) {
      mask = document.createElement("div");
      mask.id = "vn-ending-modal";
      mask.className = "vn-modal-mask";
      document.body.appendChild(mask);
    }

    const archiveRows = allIds.map((id) => {
      const item = id === endId ? meta : storyData.endings[id];
      const isOpen = unlocked.includes(id);
      return `<div class="ending-archive-item ${isOpen ? "" : "locked"}">
        <span>${id} · ${isOpen ? renderTemplate(item.title, gameState) : "未解锁结局"}</span>
        <span>${isOpen ? renderTemplate(item.tag, gameState) : "???"}</span>
      </div>`;
    }).join("");

    const archiveStatusLabel = archiveRes.corrupted
      ? `图鉴异常（已保留原数据）`
      : (archiveRes.writeFailed
        ? `图鉴写入失败（仅本局达成 · 磁盘 ${unlocked.length} / ${allIds.length}）`
        : `已解锁 ${unlocked.length} / ${allIds.length}`);
    const watermarkTag = archiveRes.writeFailed
      ? `SESSION // ${endId} NOT SAVED`
      : (archiveRes.corrupted ? `SESSION // ${endId} READ-ONLY` : `ARCHIVE // ${endId} RECORDED`);

    mask.innerHTML = `
      <div class="ending-card">
        <div class="ending-watermark">
          <span>${watermarkTag}</span>
          <span>${archiveStatusLabel}</span>
        </div>
        <span class="ending-badge" style="background:${meta.color};color:#fff;">${renderTemplate(meta.tag, gameState)}</span>
        <h2 class="ending-title">${renderTemplate(meta.title, gameState)}</h2>
        <p class="ending-desc">${renderTemplate(meta.summary, gameState)}</p>
        <div class="ending-stats">
          <div><span>最终余额</span><b>¥${settledMoney}</b></div>
          <div><span>通关压力</span><b>${settledStress}%</b></div>
          <div><span>审计清算结果</span><b>${settledDefeated ? "反杀老板" : (settledCompromised ? "默契妥协" : "脱离/出局")}</b></div>
          <div><span>后日谈状态</span><b style="color:#f0b429;">${Number(gameState.chapterRun?.afterDay || 0)} / 3</b></div>
        </div>
        <div class="vn-name-actions">
          <button class="vn-btn vn-btn-secondary" id="end-browse-btn" title="关闭结局卡，继续浏览朋友圈与聊天记录">${gameState.chapterRun?.afterDay >= 3 ? "返回聊天" : "回到聊天，阅读后日谈"}</button>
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
      if (typeof onRestart === "function") {
        const ok = onRestart();
        if (ok === false) return;
      }
      mask.classList.add("hidden");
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

