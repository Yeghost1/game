const DEBUG_HOUR = null; // 改成 2 可模拟凌晨 2 点自动深色模式
const SAVE_KEY = "wechat_vn_save_v1";

const viewChat = document.getElementById("viewChat");
const viewMoments = document.getElementById("viewMoments");
const chatListEl = document.getElementById("chatList");
const chatTitleEl = document.getElementById("chatTitle");
const chatBox = document.getElementById("chatBox");
const optionsBar = document.getElementById("optionsBar");
const debugModal = document.getElementById("debugModal");
const debugBody = document.getElementById("debugBody");

let storyData = {};
let activeCharId = null;
let momentsCharId = null;
let msgSeq = 1;
let activeVoice = { audio: null, timer: null, bubbleEl: null };

// 全局状态：剧情时点 + 压力值 + 标记 + 每个角色的独立聊天记录与好感度
const gameState = {
  stage: 1, // 剧情时点（1=周五下午, 2=周五下班后, 3=深夜）
  stress: 30,
  flags: {},
  chars: {}
};
const triggerTimers = {};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ====== 自动存档与读档 ======
function saveGame() {
  try {
    const payload = {
      msgSeq,
      stage: gameState.stage,
      stress: gameState.stress,
      flags: gameState.flags,
      chars: gameState.chars
    };
    localStorage.setItem(SAVE_KEY, JSON.stringify(payload));
  } catch (err) {
    console.warn("存档失败（可能处于无痕模式或存储已满）:", err);
  }
}

function loadSavedData() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (err) {
    console.warn("读取存档失败，将重新开始:", err);
    return null;
  }
}

function resetGame() {
  localStorage.removeItem(SAVE_KEY);
  location.reload();
}

// ====== 时间与主题 ======
function getRealTimeInfo() {
  const now = new Date();
  const hour = DEBUG_HOUR !== null ? DEBUG_HOUR : now.getHours();
  const minute = String(now.getMinutes()).padStart(2, "0");
  const timeStr = `${String(hour).padStart(2, "0")}:${minute}`;
  let period = "day";
  let periodText = "大白天的";
  if (hour >= 0 && hour < 5) { period = "late_night"; periodText = "大晚上的"; }
  else if (hour >= 5 && hour < 9) { period = "morning"; periodText = "一大早"; }
  else if (hour >= 9 && hour < 18) { period = "workday"; periodText = "这会儿"; }
  else { period = "evening"; periodText = "这么晚了"; }
  return { hour, minute, timeStr, period, periodText };
}

function formatTextWithTime(text = "") {
  const { timeStr, periodText } = getRealTimeInfo();
  return text.replaceAll("{{time}}", timeStr).replaceAll("{{period}}", periodText);
}

function applyThemeByTime() {
  document.body.classList.toggle("dark-mode", getRealTimeInfo().period === "late_night");
}

// 双击列表或聊天顶部标题，手动切换深色模式
document.getElementById("listHeaderTitle").addEventListener("dblclick", () => {
  document.body.classList.toggle("dark-mode");
});
chatTitleEl.addEventListener("dblclick", () => {
  document.body.classList.toggle("dark-mode");
});

// ====== 条件判定（驱动朋友圈、动态签名与触发队列） ======
function checkCondition(cond, charId) {
  if (!cond) return true;
  const st = gameState.chars[charId];
  const aff = st?.affection ?? 50;
  if (cond.minStage !== undefined && gameState.stage < cond.minStage) return false;
  if (cond.minStress !== undefined && gameState.stress < cond.minStress) return false;
  if (cond.maxStress !== undefined && gameState.stress > cond.maxStress) return false;
  if (cond.minAffection !== undefined && aff < cond.minAffection) return false;
  if (cond.maxAffection !== undefined && aff > cond.maxAffection) return false;
  if (cond.flag && !gameState.flags[cond.flag]) return false;
  if (cond.notFlag && gameState.flags[cond.notFlag]) return false;
  if (cond.doneNode && !st?.doneNodes?.includes(cond.doneNode)) return false;
  return true;
}

// ====== 第一层：渲染消息列表 ======
function renderChatList() {
  chatListEl.innerHTML = "";
  const charIds = Object.keys(storyData.characters || {});

  charIds.sort((a, b) => (gameState.chars[b].updatedAt || 0) - (gameState.chars[a].updatedAt || 0));

  charIds.forEach((charId) => {
    const cfg = storyData.characters[charId];
    const st = gameState.chars[charId];

    const item = document.createElement("div");
    item.className = "chat-item";
    item.innerHTML = `
      <div class="list-avatar-wrap">
        <div class="list-avatar" style="background-image: url('${cfg.avatar}')"></div>
        ${st.unread > 0 ? `<span class="unread-badge">${st.unread}</span>` : ""}
      </div>
      <div class="chat-item-info">
        <div class="chat-item-top">
          <div class="chat-item-name">${cfg.name}<span class="chat-item-role">${cfg.role || ""}</span></div>
          <div class="chat-item-time">${st.lastTime || ""}</div>
        </div>
        <div class="chat-item-preview">${st.lastMsg || "点击开始聊天"}</div>
      </div>
    `;
    item.addEventListener("click", () => openChat(charId));
    chatListEl.appendChild(item);
  });
}

// ====== 第二层：聊天窗口与记录渲染 ======
function scrollToBottom(smooth = true) {
  chatBox.scrollTo({
    top: chatBox.scrollHeight,
    behavior: smooth ? "smooth" : "auto"
  });
}

function stopCurrentVoice() {
  if (activeVoice.audio) { activeVoice.audio.pause(); activeVoice.audio.currentTime = 0; }
  if (activeVoice.timer) clearTimeout(activeVoice.timer);
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  if (activeVoice.bubbleEl) activeVoice.bubbleEl.classList.remove("playing");
  activeVoice = { audio: null, timer: null, bubbleEl: null };
}

function openImagePreview(src) {
  let overlay = document.querySelector(".image-preview-overlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.className = "image-preview-overlay";
    overlay.innerHTML = `<img src="" alt="大图预览" />`;
    overlay.addEventListener("click", () => overlay.classList.remove("show"));
    document.body.appendChild(overlay);
  }
  overlay.querySelector("img").src = src;
  overlay.classList.add("show");
}

function createMessageNode(item, charId, animate = false) {
  const cfg = storyData.characters[charId];

  if (item.type === "time_divider") {
    const div = document.createElement("div");
    div.className = `time-divider ${animate ? "animate-in" : ""}`;
    div.textContent = item.text;
    return div;
  }

  if (item.type === "notice") {
    const div = document.createElement("div");
    div.className = `system-notice ${animate ? "animate-in" : ""}`;
    div.textContent = item.text;
    return div;
  }

  const side = item.side || "left";
  const msgEl = document.createElement("div");
  msgEl.className = `message ${side} ${animate ? "animate-in" : ""}`;
  msgEl.dataset.msgId = item.id;

  const avatar = document.createElement("div");
  avatar.className = "avatar";
  avatar.style.backgroundImage = `url("${side === "right" ? storyData.playerAvatar : (item.avatar || cfg.avatar)}")`;
  if (side === "left") {
    avatar.addEventListener("click", () => openMoments(charId));
  }
  msgEl.appendChild(avatar);

  if (item.type === "voice") {
    const duration = item.duration || 5;
    const bubbleWidth = Math.min(72 + duration * 10, 220);
    const wrapper = document.createElement("div");
    wrapper.className = "voice-wrapper";
    wrapper.innerHTML = `
      <div class="voice-row">
        <div class="voice-bubble" style="width: ${bubbleWidth}px">
          <svg class="voice-svg" viewBox="0 0 24 24" width="18" height="18">
            <circle class="arc-1" cx="6" cy="12" r="1.6" fill="currentColor" />
            <path class="arc-2" d="M9.5 8.5 A 5 5 0 0 1 9.5 15.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
            <path class="arc-3" d="M13 5.5 A 9.2 9.2 0 0 1 13 18.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
          </svg>
          <span class="voice-duration">${duration}"</span>
        </div>
        <span class="unread-dot ${item.read ? "read" : ""}"></span>
        ${item.transcript && !item.transcribed ? `<button class="transcribe-btn">转文字</button>` : ""}
      </div>
      ${item.transcript ? `<div class="voice-transcript ${item.transcribed ? "show" : ""}">${formatTextWithTime(item.transcript)}</div>` : ""}
    `;
    const bubbleEl = wrapper.querySelector(".voice-bubble");
    const dotEl = wrapper.querySelector(".unread-dot");
    const transcribeBtn = wrapper.querySelector(".transcribe-btn");
    const transcriptEl = wrapper.querySelector(".voice-transcript");

    bubbleEl.addEventListener("click", () => {
      if (!item.read) {
        item.read = true;
        dotEl.classList.add("read");
        saveGame();
      }
      if (activeVoice.bubbleEl === bubbleEl) { stopCurrentVoice(); return; }
      stopCurrentVoice();
      bubbleEl.classList.add("playing");

      if (item.audio) {
        const audio = new Audio(item.audio);
        activeVoice = { audio, timer: null, bubbleEl };
        audio.addEventListener("ended", stopCurrentVoice);
        audio.play().catch(() => { activeVoice.timer = setTimeout(stopCurrentVoice, duration * 1000); });
      } else if (item.transcript && "speechSynthesis" in window) {
        const utter = new SpeechSynthesisUtterance(formatTextWithTime(item.transcript));
        utter.lang = "zh-CN";
        utter.onend = stopCurrentVoice;
        utter.onerror = stopCurrentVoice;
        activeVoice = { audio: null, timer: setTimeout(stopCurrentVoice, Math.max(duration * 1000 + 2000, 5000)), bubbleEl };
        window.speechSynthesis.speak(utter);
      } else {
        activeVoice = { audio: null, timer: setTimeout(stopCurrentVoice, duration * 1000), bubbleEl };
      }
    });

    if (transcribeBtn && transcriptEl) {
      transcribeBtn.addEventListener("click", async () => {
        transcribeBtn.textContent = "转换中...";
        transcribeBtn.disabled = true;
        await sleep(300);
        item.transcribed = true;
        transcriptEl.classList.add("show");
        transcribeBtn.remove();
        saveGame();
        scrollToBottom(true);
      });
    }
    msgEl.appendChild(wrapper);
  } else if (item.type === "image") {
    const img = document.createElement("img");
    img.className = "msg-image";
    img.src = item.src;
    img.onload = () => scrollToBottom(false);
    img.addEventListener("click", () => openImagePreview(item.src));
    msgEl.appendChild(img);
  } else if (item.type === "sticker") {
    const img = document.createElement("img");
    img.className = "msg-sticker";
    img.src = item.src;
    img.onload = () => scrollToBottom(false);
    msgEl.appendChild(img);
  } else {
    const bubble = document.createElement("div");
    bubble.className = "bubble";
    bubble.textContent = item.text;
    msgEl.appendChild(bubble);
    if (item.blocked) {
      const fail = document.createElement("span");
      fail.className = "fail-icon";
      fail.textContent = "!";
      msgEl.appendChild(fail);
    }
  }
  return msgEl;
}

function pushHistory(charId, item, previewText) {
  const st = gameState.chars[charId];
  item.id = item.id || `m_${msgSeq++}`;
  st.history.push(item);

  if (previewText) {
    st.lastMsg = previewText;
    st.lastTime = getRealTimeInfo().timeStr;
    st.updatedAt = Date.now();
  }

  if (activeCharId === charId) {
    chatBox.appendChild(createMessageNode(item, charId, true));
    scrollToBottom(true);
  } else if (item.side === "left") {
    st.unread += 1;
  }

  renderChatList();
  saveGame();
  return item;
}

function renderOptions(charId) {
  optionsBar.innerHTML = "";
  const st = gameState.chars[charId];
  if (!st || st.playing || !st.pendingOptions?.length) {
    optionsBar.classList.add("hidden");
    return;
  }
  optionsBar.classList.remove("hidden");
  st.pendingOptions.forEach((opt) => {
    const btn = document.createElement("button");
    btn.className = "option-btn";
    btn.textContent = opt.text;
    btn.addEventListener("click", () => handleOptionClick(charId, opt));
    optionsBar.appendChild(btn);
  });
}

function openChat(charId) {
  activeCharId = charId;
  const cfg = storyData.characters[charId];
  const st = gameState.chars[charId];
  st.unread = 0;

  chatTitleEl.textContent = st.typingText || cfg.name;
  chatBox.innerHTML = "";
  st.history.forEach((item) => {
    chatBox.appendChild(createMessageNode(item, charId, false));
  });
  scrollToBottom(false);
  renderOptions(charId);
  renderChatList();

  if (!viewChat.classList.contains("active")) {
    viewChat.classList.add("active");
    history.pushState({ view: "chat", charId }, "");
  }

  if (!st.started && cfg.startNode) {
    st.started = true;
    saveGame();
    playNode(charId, cfg.startNode);
  } else {
    saveGame();
    flushTriggers(charId);
  }
}

function closeChat() {
  stopCurrentVoice();
  activeCharId = null;
  viewChat.classList.remove("active");
  renderChatList();
}

document.getElementById("chatBackBtn").addEventListener("click", () => history.back());
document.getElementById("openMomentsBtn").addEventListener("click", () => {
  if (activeCharId) openMoments(activeCharId);
});

// ====== 待触发队列（按剧情时点与前置条件顺序发出） ======
function enqueueTrigger(charId, nodeId, trigger = {}) {
  const st = gameState.chars[charId];
  if (!st) return;

  const exists = st.pendingTriggers.some((t) => t.nodeId === nodeId);
  if (exists || st.doneNodes.includes(nodeId)) return;

  st.pendingTriggers.push({
    nodeId,
    condition: trigger.condition || null,
    waitReply: trigger.waitReply ?? false,
    allowBeforeStart: trigger.allowBeforeStart ?? false,
    delay: trigger.delay ?? 1200
  });
  saveGame();
  flushTriggers(charId);
}

function flushTriggers(charId) {
  const cfg = storyData.characters[charId];
  const st = gameState.chars[charId];
  if (!cfg || !st || st.playing || triggerTimers[charId]) return;

  const idx = st.pendingTriggers.findIndex((t) => {
    if (!t.allowBeforeStart && cfg.startNode && !st.doneNodes.includes(cfg.startNode)) {
      return false;
    }
    if (t.waitReply && st.pendingOptions?.length > 0) {
      return false;
    }
    return checkCondition(t.condition, charId);
  });

  if (idx === -1) return;

  const nextTrigger = st.pendingTriggers[idx];
  triggerTimers[charId] = setTimeout(() => {
    delete triggerTimers[charId];
    if (st.playing) return;
    const realIdx = st.pendingTriggers.findIndex((t) => t.nodeId === nextTrigger.nodeId);
    if (realIdx !== -1) st.pendingTriggers.splice(realIdx, 1);
    saveGame();
    playNode(charId, nextTrigger.nodeId);
  }, nextTrigger.delay);
}

function flushAllTriggers() {
  Object.keys(gameState.chars).forEach((id) => flushTriggers(id));
}

// ====== 剧情播放引擎 ======
function calcTypingTime(rawText, customTime) {
  if (customTime) return customTime;
  const len = formatTextWithTime(rawText).length;
  const jitter = 0.85 + Math.random() * 0.3;
  return Math.min(Math.max((400 + len * 130) * jitter, 600), 4200);
}

function setTypingTitle(charId, text) {
  const st = gameState.chars[charId];
  st.typingText = text;
  if (activeCharId === charId) {
    chatTitleEl.textContent = text || storyData.characters[charId].name;
  }
}

async function handleOptionClick(charId, opt) {
  const st = gameState.chars[charId];
  st.pendingOptions = [];
  renderOptions(charId);

  const sentItem = pushHistory(charId, {
    type: "text",
    side: "right",
    text: formatTextWithTime(opt.text),
    blocked: false
  }, opt.text);

  if (opt.effects) {
    if (opt.effects.stage !== undefined) {
      gameState.stage = Math.max(gameState.stage, opt.effects.stage);
    }
    if (opt.effects.stress) {
      gameState.stress = Math.max(0, Math.min(100, gameState.stress + opt.effects.stress));
    }
    if (opt.effects.affection) {
      st.affection = Math.max(0, Math.min(100, st.affection + opt.effects.affection));
    }
    if (opt.effects.flag) {
      gameState.flags[opt.effects.flag] = true;
    }
    saveGame();
  }

  if (opt.blocked) {
    await sleep(350);
    sentItem.blocked = true;
    if (activeCharId === charId) {
      const domEl = chatBox.querySelector(`[data-msg-id="${sentItem.id}"]`);
      if (domEl) {
        const fail = document.createElement("span");
        fail.className = "fail-icon";
        fail.textContent = "!";
        domEl.appendChild(fail);
      }
    }
    pushHistory(charId, {
      type: "notice",
      text: opt.blockNotice || "消息已发出，但被对方拒收了。"
    });
    await sleep(700);
  }

  if (opt.triggerOther) {
    const list = Array.isArray(opt.triggerOther) ? opt.triggerOther : [opt.triggerOther];
    list.forEach((t) => enqueueTrigger(t.charId, t.nodeId, t));
  }

  if (opt.next) {
    playNode(charId, opt.next);
  }
  flushAllTriggers();
}

async function playNode(charId, nodeId) {
  const cfg = storyData.characters[charId];
  const node = cfg?.nodes?.[nodeId];
  const st = gameState.chars[charId];
  if (!node || !st) return;

  const savedOptions = st.pendingOptions || [];
  st.playing = true;
  st.activeNode = nodeId;
  if (activeCharId === charId) renderOptions(charId);
  saveGame();

  for (const rawMsg of node.messages || []) {
    const msg = typeof rawMsg === "string" ? { type: "text", text: rawMsg } : rawMsg;

    if (msg.type === "time_divider") {
      pushHistory(charId, { type: "time_divider", text: getRealTimeInfo().timeStr });
    } else if (msg.type === "fake_typing") {
      setTypingTitle(charId, "对方正在输入...");
      await sleep(msg.duration || 2200);
      setTypingTitle(charId, null);
      await sleep(msg.gap || 700);
    } else if (msg.type === "recall") {
      await sleep(350 + Math.random() * 300);
      setTypingTitle(charId, "对方正在输入...");
      await sleep(calcTypingTime(msg.text, msg.typingTime));
      setTypingTitle(charId, null);

      const text = formatTextWithTime(msg.text);
      const item = pushHistory(charId, { type: "text", side: "left", text }, text);
      await sleep(msg.stay || 1800);

      const noticeText = `"${cfg.name}" 撤回了一条消息`;
      const idx = st.history.findIndex((h) => h.id === item.id);
      if (idx !== -1) st.history[idx] = { id: item.id, type: "notice", text: noticeText };
      st.lastMsg = "[撤回了一条消息]";
      if (activeCharId === charId) {
        const oldEl = chatBox.querySelector(`[data-msg-id="${item.id}"]`);
        if (oldEl) oldEl.replaceWith(createMessageNode({ type: "notice", text: noticeText }, charId, false));
      }
      renderChatList();
      saveGame();
      await sleep(600);
    } else if (msg.type === "voice") {
      await sleep(350);
      setTypingTitle(charId, "对方正在讲话...");
      await sleep(Math.min((msg.duration || 4) * 320, 2000));
      setTypingTitle(charId, null);
      pushHistory(charId, {
        type: "voice",
        side: "left",
        duration: msg.duration || 5,
        audio: msg.audio || "",
        transcript: msg.transcript || ""
      }, "[语音]");
      await sleep(400);
    } else if (msg.type === "image") {
      await sleep(550);
      pushHistory(charId, { type: "image", side: "left", src: msg.src }, "[图片]");
      await sleep(450);
    } else if (msg.type === "sticker") {
      await sleep(400);
      pushHistory(charId, { type: "sticker", side: "left", src: msg.src }, "[动画表情]");
      await sleep(400);
    } else {
      await sleep(350 + Math.random() * 350);
      setTypingTitle(charId, "对方正在输入...");
      await sleep(calcTypingTime(msg.text, msg.typingTime));
      setTypingTitle(charId, null);
      const text = formatTextWithTime(msg.text);
      pushHistory(charId, { type: "text", side: "left", text }, text);
      await sleep(250 + Math.random() * 250);
    }
  }

  st.playing = false;
  st.activeNode = null;
  if (!st.doneNodes.includes(nodeId)) st.doneNodes.push(nodeId);

  if (node.options?.length) {
    st.pendingOptions = node.options;
  } else if (node.clearOptions) {
    st.pendingOptions = [];
  } else {
    st.pendingOptions = savedOptions;
  }
  saveGame();
  if (activeCharId === charId) renderOptions(charId);
  flushAllTriggers();
}

// ====== 第三层：个人朋友圈 ======
function openMoments(charId) {
  momentsCharId = charId;
  const cfg = storyData.characters[charId];

  document.getElementById("momentsTopTitle").textContent = `${cfg.name}的朋友圈`;
  document.getElementById("momentsName").textContent = cfg.name;
  document.getElementById("momentsAvatar").style.backgroundImage = `url("${cfg.avatar}")`;
  document.getElementById("momentsCover").style.background = cfg.cover || "linear-gradient(135deg, #2c3e50, #4ca1af)";

  let sig = "";
  if (Array.isArray(cfg.signatures)) {
    const matched = cfg.signatures.filter((s) => checkCondition(s.condition, charId));
    sig = matched.length ? matched[matched.length - 1].text : "";
  } else {
    sig = cfg.signature || "";
  }
  document.getElementById("momentsSignature").textContent = sig;

  const feedEl = document.getElementById("momentsFeed");
  feedEl.innerHTML = "";
  const visiblePosts = (cfg.moments || []).filter((p) => checkCondition(p.condition, charId));

  if (!visiblePosts.length) {
    feedEl.innerHTML = `<div class="moments-empty">朋友仅展示最近三天的朋友圈</div>`;
  } else {
    visiblePosts.forEach((post) => {
      const card = document.createElement("article");
      card.className = "moment-post";

      const imgsHtml = (post.images || [])
        .map((src) => `<img src="${src}" alt="朋友圈图片" />`)
        .join("");

      const hasLikes = post.likes && post.likes.length > 0;
      const hasComments = post.comments && post.comments.length > 0;
      let interactHtml = "";
      if (hasLikes || hasComments) {
        interactHtml = `<div class="moment-interactions">`;
        if (hasLikes) interactHtml += `<div class="moment-likes">♡ ${post.likes.join("，")}</div>`;
        if (hasComments) {
          interactHtml += `<div class="moment-comments">` +
            post.comments.map((c) => `<div class="moment-comment-item"><span class="moment-comment-user">${c.user}</span>：${c.text}</div>`).join("") +
            `</div>`;
        }
        interactHtml += `</div>`;
      }

      card.innerHTML = `
        <div class="moment-post-avatar" style="background-image: url('${cfg.avatar}')"></div>
        <div class="moment-post-body">
          <div class="moment-post-author">${cfg.name}</div>
          <div class="moment-post-text">${formatTextWithTime(post.text)}</div>
          ${imgsHtml ? `<div class="moment-post-images">${imgsHtml}</div>` : ""}
          <div class="moment-post-meta">${post.time || "刚刚"}</div>
          ${interactHtml}
        </div>
      `;

      card.querySelectorAll(".moment-post-images img").forEach((img) => {
        img.addEventListener("click", () => openImagePreview(img.src));
      });
      feedEl.appendChild(card);
    });
  }

  document.getElementById("momentsScroll").scrollTop = 0;
  if (!viewMoments.classList.contains("active")) {
    viewMoments.classList.add("active");
    history.pushState({ view: "moments", charId }, "");
  }
}

document.getElementById("momentsBackBtn").addEventListener("click", () => history.back());

// 监听手机侧滑返回 / 浏览器后退
window.addEventListener("popstate", (e) => {
  const targetView = e.state?.view || "list";

  if (viewMoments.classList.contains("active") && targetView !== "moments") {
    momentsCharId = null;
    viewMoments.classList.remove("active");
    return;
  }

  if (viewChat.classList.contains("active") && targetView === "list") {
    closeChat();
  }
});

// ====== 数值调试面板（含剧情时点与一键重置存档） ======
function renderDebugPanel() {
  debugBody.innerHTML = "";

  const stageRow = document.createElement("div");
  stageRow.className = "debug-row";
  stageRow.innerHTML = `
    <label>剧情时点</label>
    <input type="range" min="1" max="5" value="${gameState.stage}" />
    <span class="debug-val">${gameState.stage}</span>
  `;
  const stageValEl = stageRow.querySelector(".debug-val");
  stageRow.querySelector("input").addEventListener("input", (e) => {
    gameState.stage = Number(e.target.value);
    stageValEl.textContent = gameState.stage;
    saveGame();
    flushAllTriggers();
  });
  debugBody.appendChild(stageRow);

  const stressRow = document.createElement("div");
  stressRow.className = "debug-row";
  stressRow.innerHTML = `
    <label>全局压力值</label>
    <input type="range" min="0" max="100" value="${gameState.stress}" id="dbgStress" />
    <span class="debug-val" id="dbgStressVal">${gameState.stress}</span>
  `;
  stressRow.querySelector("input").addEventListener("input", (e) => {
    gameState.stress = Number(e.target.value);
    document.getElementById("dbgStressVal").textContent = gameState.stress;
    saveGame();
    flushAllTriggers();
  });
  debugBody.appendChild(stressRow);

  Object.entries(storyData.characters || {}).forEach(([id, cfg]) => {
    const row = document.createElement("div");
    row.className = "debug-row";
    const val = gameState.chars[id].affection;
    row.innerHTML = `
      <label>${cfg.name}好感</label>
      <input type="range" min="0" max="100" value="${val}" />
      <span class="debug-val">${val}</span>
    `;
    const valEl = row.querySelector(".debug-val");
    row.querySelector("input").addEventListener("input", (e) => {
      gameState.chars[id].affection = Number(e.target.value);
      valEl.textContent = e.target.value;
      saveGame();
      flushAllTriggers();
    });
    debugBody.appendChild(row);
  });

  const resetBtn = document.createElement("button");
  resetBtn.textContent = "清空存档并重新开始";
  resetBtn.style.cssText = "width:100%;margin-top:10px;padding:10px;border:none;border-radius:6px;background:#FA5151;color:#fff;font-size:14px;cursor:pointer;";
  resetBtn.addEventListener("click", () => {
    if (confirm("确定清空所有聊天记录和数值，重新开始吗？")) {
      resetGame();
    }
  });
  debugBody.appendChild(resetBtn);
}

document.getElementById("openDebugBtn").addEventListener("click", () => {
  renderDebugPanel();
  debugModal.classList.add("show");
});
document.getElementById("closeDebugBtn").addEventListener("click", () => {
  debugModal.classList.remove("show");
});
debugModal.addEventListener("click", (e) => {
  if (e.target === debugModal) debugModal.classList.remove("show");
});

// ====== 启动初始化 ======
async function init() {
  history.replaceState({ view: "list" }, "");
  applyThemeByTime();
  setInterval(applyThemeByTime, 60000);

  try {
    const res = await fetch(`story.json?t=${Date.now()}`);
    if (!res.ok) throw new Error("无法加载 story.json");
    storyData = await res.json();

    const saved = loadSavedData();
    const now = Date.now();

    if (saved) {
      msgSeq = saved.msgSeq || 1;
      gameState.stage = saved.stage ?? 1;
      gameState.stress = saved.stress ?? 30;
      gameState.flags = saved.flags || {};
    }

    Object.entries(storyData.characters).forEach(([id, cfg], idx) => {
      const savedChar = saved?.chars?.[id];
      if (savedChar) {
        savedChar.playing = false;
        savedChar.typingText = null;
        savedChar.doneNodes = savedChar.doneNodes || [];
        savedChar.pendingTriggers = savedChar.pendingTriggers || [];
        if (!savedChar.history || savedChar.history.length === 0) {
          savedChar.started = false;
        } else if (savedChar.activeNode && !savedChar.pendingOptions?.length) {
          savedChar.pendingOptions = cfg.nodes?.[savedChar.activeNode]?.options || [];
        }
        savedChar.activeNode = null;
        gameState.chars[id] = savedChar;
      } else {
        gameState.chars[id] = {
          affection: cfg.initialAffection ?? 50,
          history: [],
          pendingOptions: [],
          doneNodes: [],
          pendingTriggers: [],
          playing: false,
          activeNode: null,
          started: false,
          unread: cfg.initialUnread ?? 1,
          lastMsg: cfg.initialPreview || "点击查看消息",
          lastTime: getRealTimeInfo().timeStr,
          updatedAt: now - idx * 1000
        };
      }
    });

    renderChatList();
    flushAllTriggers();
  } catch (err) {
    chatListEl.innerHTML = `<div class="moments-empty">读取 story.json 失败，请检查文件名与 JSON 格式。</div>`;
    console.error(err);
  }
}

init();
