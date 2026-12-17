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

// 全局状态：压力值 + 标记 + 每个角色的独立聊天记录与好感度
const gameState = {
  stress: 30,
  flags: {},
  chars: {}
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ====== 自动存档与读档 ======
function saveGame() {
  try {
    const payload = {
      msgSeq,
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

// ====== 条件判定（驱动朋友圈与动态签名） ======
function checkCondition(cond, charId) {
  if (!cond) return true;
  const aff = gameState.chars[charId]?.affection ?? 50;
  if (cond.minStress !== undefined && gameState.stress < cond.minStress) return false;
  if (cond.maxStress !== undefined && gameState.stress > cond.maxStress) return false;
  if (cond.minAffection !== undefined && aff < cond.minAffection) return false;
  if (cond.maxAffection !== undefined && aff > cond.maxAffection) return false;
  if (cond.flag && !gameState.flags[cond.flag]) return false;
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
        item.
