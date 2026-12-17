// 调试开关：改成 2 可模拟凌晨 2 点（触发深夜分支+自动深色模式），正式发布保持 null
const DEBUG_HOUR = null;

const headerEl = document.getElementById("header");
const chatBox = document.getElementById("chatBox");
const optionsBar = document.getElementById("optionsBar");

let storyData = {};
let currentNpcAvatar = "";
let currentNpcName = "对方";
let isPlaying = false;
let activeVoice = { audio: null, timer: null, bubbleEl: null };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ====== 现实时间与深色模式 ======
function getRealTimeInfo() {
  const now = new Date();
  const hour = DEBUG_HOUR !== null ? DEBUG_HOUR : now.getHours();
  const minute = String(now.getMinutes()).padStart(2, "0");
  const timeStr = `${String(hour).padStart(2, "0")}:${minute}`;

  let period = "day";
  let periodText = "大白天的";
  if (hour >= 0 && hour < 5) {
    period = "late_night";
    periodText = "大晚上的";
  } else if (hour >= 5 && hour < 9) {
    period = "morning";
    periodText = "一大早";
  } else if (hour >= 9 && hour < 18) {
    period = "workday";
    periodText = "这会儿";
  } else {
    period = "evening";
    periodText = "这么晚了";
  }

  return { hour, minute, timeStr, period, periodText };
}

function formatTextWithTime(text) {
  const { timeStr, periodText } = getRealTimeInfo();
  return text
    .replaceAll("{{time}}", timeStr)
    .replaceAll("{{period}}", periodText);
}

function applyThemeByTime() {
  const { period } = getRealTimeInfo();
  document.body.classList.toggle("dark-mode", period === "late_night");
}

// 双击顶部标题栏可手动切换深色/浅色模式
headerEl.addEventListener("dblclick", () => {
  document.body.classList.toggle("dark-mode");
});

// ====== 基础渲染工具 ======
function scrollToBottom() {
  chatBox.scrollTo({
    top: chatBox.scrollHeight,
    behavior: "smooth"
  });
}

function createAvatarEl(side, customUrl) {
  const avatar = document.createElement("div");
  avatar.className = "avatar";

  const defaultUrl =
    side === "right"
      ? storyData.avatars?.player
      : currentNpcAvatar || storyData.avatars?.npc;

  const finalUrl = customUrl || defaultUrl;
  if (finalUrl) {
    avatar.style.backgroundImage = `url("${finalUrl}")`;
  }
  return avatar;
}

function appendTimeDivider() {
  const { timeStr } = getRealTimeInfo();
  const div = document.createElement("div");
  div.className = "time-divider";
  div.textContent = timeStr;
  chatBox.appendChild(div);
  scrollToBottom();
}

function appendMessage(side, text, customAvatar) {
  const msgEl = document.createElement("div");
  msgEl.className = `message ${side}`;

  const avatar = createAvatarEl(side, customAvatar);
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.textContent = formatTextWithTime(text);

  msgEl.append(avatar, bubble);
  chatBox.appendChild(msgEl);
  scrollToBottom();
  return msgEl;
}

// ====== 拟真打字时间计算 ======
function calcTypingTime(rawText, customTime) {
  if (customTime) return customTime;
  const len = formatTextWithTime(rawText).length;
  const jitter = 0.85 + Math.random() * 0.3; // ±15% 随机波动
  const duration = (450 + len * 140) * jitter;
  return Math.min(Math.max(duration, 650), 4500);
}

// ====== 语音条 & 内置 TTS ======
function stopCurrentVoice() {
  if (activeVoice.audio) {
    activeVoice.audio.pause();
    activeVoice.audio.currentTime = 0;
  }
  if (activeVoice.timer) {
    clearTimeout(activeVoice.timer);
  }
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  if (activeVoice.bubbleEl) {
    activeVoice.bubbleEl.classList.remove("playing");
  }
  activeVoice = { audio: null, timer: null, bubbleEl: null };
}

function appendVoiceMessage(msg) {
  const duration = msg.duration || 5;
  const bubbleWidth = Math.min(72 + duration * 10, 220);

  const msgEl = document.createElement("div");
  msgEl.className = "message left";

  const avatar = createAvatarEl("left", msg.avatar);
  const wrapper = document.createElement("div");
  wrapper.className = "voice-wrapper";
  wrapper.innerHTML = `
    <div class="voice-row">
      <div class="voice-bubble" style="width: ${bubbleWidth}px">
        <svg class="voice-svg" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <circle class="arc-1" cx="6" cy="12" r="1.6" fill="currentColor" />
          <path class="arc-2" d="M9.5 8.5 A 5 5 0 0 1 9.5 15.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
          <path class="arc-3" d="M13 5.5 A 9.2 9.2 0 0 1 13 18.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
        </svg>
        <span class="voice-duration">${duration}"</span>
      </div>
      <span class="unread-dot"></span>
      ${msg.transcript ? `<button class="transcribe-btn">转文字</button>` : ""}
    </div>
    ${msg.transcript ? `<div class="voice-transcript">${formatTextWithTime(msg.transcript)}</div>` : ""}
  `;

  msgEl.append(avatar, wrapper);

  const bubbleEl = wrapper.querySelector(".voice-bubble");
  const dotEl = wrapper.querySelector(".unread-dot");
  const transcribeBtn = wrapper.querySelector(".transcribe-btn");
  const transcriptEl = wrapper.querySelector(".voice-transcript");

  bubbleEl.addEventListener("click", () => {
    dotEl.classList.add("read");
    if (activeVoice.bubbleEl === bubbleEl) {
      stopCurrentVoice();
      return;
    }
    stopCurrentVoice();
    bubbleEl.classList.add("playing");

    if (msg.audio) {
      const audio = new Audio(msg.audio);
      activeVoice = { audio, timer: null, bubbleEl };
      audio.addEventListener("ended", stopCurrentVoice);
      audio.play().catch(() => {
        activeVoice.timer = setTimeout(stopCurrentVoice, duration * 1000);
      });
    } else if (msg.transcript && "speechSynthesis" in window) {
      const utter = new SpeechSynthesisUtterance(formatTextWithTime(msg.transcript));
      utter.lang = "zh-CN";
      utter.rate = msg.rate || 1.0;
      utter.pitch = msg.pitch || 1.0;
      utter.onend = stopCurrentVoice;
      utter.onerror = stopCurrentVoice;

      activeVoice = {
        audio: null,
        timer: setTimeout(stopCurrentVoice, Math.max(duration * 1000 + 2000, 5000)),
        bubbleEl
      };
      window.speechSynthesis.speak(utter);
    } else {
      activeVoice = {
        audio: null,
        timer: setTimeout(stopCurrentVoice, duration * 1000),
        bubbleEl
      };
    }
  });

  if (transcribeBtn && transcriptEl) {
    transcribeBtn.addEventListener("click", async () => {
      transcribeBtn.textContent = "转换中...";
      transcribeBtn.disabled = true;
      await sleep(350);
      transcriptEl.classList.add("show");
      transcribeBtn.remove();
      scrollToBottom();
    });
  }

  chatBox.appendChild(msgEl);
  scrollToBottom();
  return msgEl;
}

// ====== 图片 & 表情包 & 大图预览 ======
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

function appendImageMessage(msg, side = "left") {
  const msgEl = document.createElement("div");
  msgEl.className = `message ${side}`;

  const avatar = createAvatarEl(side, msg.avatar);
  const img = document.createElement("img");
  img.className = "msg-image";
  img.src = msg.src;
  img.alt = msg.alt || "图片";
  img.onload = scrollToBottom;
  img.addEventListener("click", () => openImagePreview(msg.src));

  msgEl.append(avatar, img);
  chatBox.appendChild(msgEl);
  scrollToBottom();
  return msgEl;
}

function appendStickerMessage(msg, side = "left") {
  const msgEl = document.createElement("div");
  msgEl.className = `message ${side}`;

  const avatar = createAvatarEl(side, msg.avatar);
  const img = document.createElement("img");
  img.className = "msg-sticker";
  img.src = msg.src;
  img.alt = msg.alt || "表情包";
  img.onload = scrollToBottom;

  msgEl.append(avatar, img);
  chatBox.appendChild(msgEl);
  scrollToBottom();
  return msgEl;
}

// ====== 拉黑拒收 ======
async function markMessageBlocked(msgEl, noticeText = "消息已发出，但被对方拒收了。") {
  await sleep(350);
  const failIcon = document.createElement("span");
  failIcon.className = "fail-icon";
  failIcon.textContent = "!";
  msgEl.appendChild(failIcon);

  const noticeEl = document.createElement("div");
  noticeEl.className = "system-notice";
  noticeEl.textContent = noticeText;
  chatBox.appendChild(noticeEl);
  scrollToBottom();
}

// ====== 剧情播放引擎 ======
async function showTyping(duration, npcName) {
  headerEl.textContent = "对方正在输入...";
  await sleep(duration);
  headerEl.textContent = npcName;
}

function hideOptions() {
  optionsBar.innerHTML = "";
  optionsBar.classList.add("hidden");
}

function showOptions(options = []) {
  optionsBar.innerHTML = "";
  if (!options.length) {
    optionsBar.classList.add("hidden");
    return;
  }
  optionsBar.classList.remove("hidden");
  options.forEach((opt) => {
    const btn = document.createElement("button");
    btn.className = "option-btn";
    btn.textContent = opt.text;
    btn.addEventListener("click", () => handleOptionClick(opt));
    optionsBar.appendChild(btn);
  });
}

async function handleOptionClick(opt) {
  if (opt.restart) {
    chatBox.innerHTML = "";
    stopCurrentVoice();
    playNode("start");
    return;
  }

  hideOptions();
  const msgEl = appendMessage("right", opt.text);

  if (opt.blocked) {
    await markMessageBlocked(msgEl, opt.blockNotice);
    await sleep(900);
  }

  if (opt.next) {
    playNode(opt.next);
  }
}

async function playSingleMessage(msg, npcName) {
  if (typeof msg === "string") {
    msg = { type: "text", text: msg };
  }

  switch (msg.type) {
    case "time_divider":
      appendTimeDivider();
      break;

    case "fake_typing":
      await showTyping(msg.duration || 2500, npcName);
      await sleep(msg.gap || 800);
      break;

    case "recall": {
      await sleep(350 + Math.random() * 350);
      const typingTime = calcTypingTime(msg.text, msg.typingTime);
      await showTyping(typingTime, npcName);
      const msgEl = appendMessage("left", msg.text, msg.avatar);
      await sleep(msg.stay || 1800);

      const noticeEl = document.createElement("div");
      noticeEl.className = "system-notice";
      noticeEl.textContent = `"${npcName}" 撤回了一条消息`;
      msgEl.replaceWith(noticeEl);
      scrollToBottom();
      await sleep(700);
      break;
    }

    case "voice": {
      await sleep(350 + Math.random() * 350);
      headerEl.textContent = "对方正在讲话...";
      await sleep(Math.min((msg.duration || 4) * 350, 2200));
      headerEl.textContent = npcName;
      appendVoiceMessage(msg);
      await sleep(450);
      break;
    }

    case "image":
      await sleep(600);
      appendImageMessage(msg, "left");
      await sleep(600);
      break;

    case "sticker":
      await sleep(450);
      appendStickerMessage(msg, "left");
      await sleep(450);
      break;

    case "text":
    default: {
      await sleep(350 + Math.random() * 450);
      const typingTime = calcTypingTime(msg.text, msg.typingTime);
      await showTyping(typingTime, npcName);
      appendMessage("left", msg.text, msg.avatar);
      await sleep(300 + Math.random() * 300);
      break;
    }
  }
}

async function playNode(nodeId) {
  const node = storyData[nodeId];
  if (!node) return;

  if (node.timeBranch) {
    const { period } = getRealTimeInfo();
    const targetId = node.timeBranch[period] || node.timeBranch.default;
    return playNode(targetId);
  }

  isPlaying = true;
  currentNpcName = node.npcName || "对方";
  currentNpcAvatar = node.avatar || storyData.avatars?.npc || "";
  headerEl.textContent = currentNpcName;

  hideOptions();

  for (const msg of node.messages || []) {
    await playSingleMessage(msg, currentNpcName);
  }

  isPlaying = false;
  showOptions(node.options);
}

// ====== 离开网页时长检测 ======
function checkAbsence() {
  const lastTime = localStorage.getItem("vn_last_active");
  const now = Date.now();
  localStorage.setItem("vn_last_active", now);
  if (!lastTime) return null;

  const diffMinutes = Math.floor((now - Number(lastTime)) / 60000);
  if (diffMinutes >= 60) {
    return `你居然晾了我 ${Math.floor(diffMinutes / 60)} 个小时……`;
  } else if (diffMinutes >= 5) {
    return `刚才干嘛去了，一转眼 ${diffMinutes} 分钟没回我。`;
  }
  return null;
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    applyThemeByTime();
    if (!isPlaying) {
      const reaction = checkAbsence();
      if (reaction) appendMessage("left", reaction);
    }
  }
});

// ====== 启动入口 ======
async function init() {
  applyThemeByTime();
  setInterval(applyThemeByTime, 60000);
  localStorage.setItem("vn_last_active", Date.now());

  try {
    const res = await fetch("story.json");
    if (!res.ok) throw new Error("无法加载 story.json");
    storyData = await res.json();
    playNode("start");
  } catch (err) {
    headerEl.textContent = "加载失败";
    appendMessage("left", "剧情文件读取失败，请检查 story.json 文件名和 JSON 格式。");
    console.error(err);
  }
}

init();
