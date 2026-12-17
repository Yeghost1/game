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
  const charIds = Object
