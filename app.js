const DEBUG_HOUR = null;
const SAVE_KEY = "wechat_vn_save_v7";
const APP_ASSET_VERSION = "40";
const SAVE_MIGRATION_VERSION = 32;
let gameReady = false;
let extraChaptersFailed = false;
let DEBUG_SHOW_HINTS = false;
let guideMode = false;
try { guideMode = localStorage.getItem("wechat_vn_reading") === "guide"; } catch {}
const THEME_KEY = "wechat_vn_theme";
function useDarkTheme(dark) {
  document.body.classList.toggle("dark-mode", dark);
  try { localStorage.setItem(THEME_KEY, dark ? "dark" : "light"); }
  catch { showToast("外观已切换，本次浏览结束后可能无法保留"); }
}
const MONEY_SHOCK_WINDOW_MS = 60 * 1000;
const MONEY_SHOCK_THRESHOLD = 1500;

const viewChat = document.getElementById("viewChat");
const viewMoments = document.getElementById("viewMoments");
const listHeaderTitle = document.getElementById("listHeaderTitle");
const gameTimeBadge = document.getElementById("gameTimeBadge");
const actionBarEl = document.getElementById("actionBar");
const chatListEl = document.getElementById("chatList");
const chatTitleEl = document.getElementById("chatTitle");
const openMomentsBtn = document.getElementById("openMomentsBtn");
const chatBox = document.getElementById("chatBox");
const optionsBar = document.getElementById("optionsBar");
const globalMomentsFeed = document.getElementById("globalMomentsFeed");
const globalPlayerAvatar = document.getElementById("globalPlayerAvatar");
const tabUnreadBadge = document.getElementById("tabUnreadBadge");
const tabMomentsDot = document.getElementById("tabMomentsDot");
const walletAmountEl = document.getElementById("walletAmount");
const walletIncomeEl = document.getElementById("walletIncome");
const walletExpenseEl = document.getElementById("walletExpense");
const ledgerListEl = document.getElementById("ledgerList");
const debugModal = document.getElementById("debugModal");
const debugBody = document.getElementById("debugBody");
const endingModal = document.getElementById("endingModal");
const cutsceneModal = document.getElementById("cutsceneModal");
const cutsceneStage = document.getElementById("cutsceneStage");
const cutsceneMedia = document.getElementById("cutsceneMedia");
const cutsceneCctv = document.getElementById("cutsceneCctv");
const cctvCamLabel = document.getElementById("cctvCamLabel");
const cctvTimeLabel = document.getElementById("cctvTimeLabel");
const cutsceneSpeaker = document.getElementById("cutsceneSpeaker");
const cutsceneText = document.getElementById("cutsceneText");
const cutsceneHint = document.getElementById("cutsceneHint");
const stageIntroCard = document.getElementById("stageIntroCard");
const stageIntroTime = document.getElementById("stageIntroTime");
const stageIntroLoc = document.getElementById("stageIntroLoc");
const stageNotifBanner = document.getElementById("stageNotifBanner");
const stageNotifSender = document.getElementById("stageNotifSender");
const stageNotifBody = document.getElementById("stageNotifBody");
const stagePhoneUi = document.getElementById("stagePhoneUi");
const stageModeTag = document.getElementById("stageModeTag");
const stageAssetTag = document.getElementById("stageAssetTag");
const stageChoicesEl = document.getElementById("stageChoices");
const stageProgressEl = document.getElementById("stageProgress");
const toastEl = document.getElementById("toast");
const stageTimers = { intro: null, override: null, recorder: null, notif: null, voice: null };

let storyData = {};
let activeTab = "contacts";
let activeCharId = null;
let momentsCharId = null;
let msgSeq = 1;
let activeVoice = { audio: null, timer: null, bubbleEl: null };
let toastQueue = [];
let toastTimer = null;
let activeCutscene = null;

const gameState = {
  stage: 1,
  gameTime: "周五 16:30",
  stress: 30,
  money: 8000,
  flags: {},
  endings: [],
  pendingActions: [],
  doneActions: [],
  actionCounts: {},
  transactions: [],
  momentUnlockTimes: {},
  likedMoments: {},
  likeRewarded: {},
  hasUnreadMoment: false,
  timelineRank: 0,
  reachedNodes: [],
  receiptKeys: {},
  migrationVersion: SAVE_MIGRATION_VERSION,
  runId: null,
  saveRevision: 0,
  chars: {}
};
const triggerTimers = {};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ====== 轻量提示条 ======
function showToast(text) {
  if (!text) return;
  toastQueue.push(text);
  if (!toastTimer) playNextToast();
}

function clearPendingToasts() {
  toastQueue = [];
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  if (toastEl && toastEl.classList) {
    toastEl.classList.remove("show");
  }
}

function playNextToast() {
  if (!toastQueue.length) { toastTimer = null; return; }
  toastEl.textContent = toastQueue.shift();
  toastEl.classList.add("show");
  toastTimer = setTimeout(() => {
    toastEl.classList.remove("show");
    toastTimer = setTimeout(playNextToast, 260);
  }, 2200);
}

// ====== 自动存档与读档 ======
const SAVE_LOCK_NAME = `${SAVE_KEY}_lock`;
const SAVE_SYNC_CHANNEL = `${SAVE_KEY}_sync`;
const SAVE_SYNC_DB_NAME = "wechat_vn_sync_v7";
const SAVE_SYNC_STORE_NAME = "meta";
const SAVE_SYNC_META_KEY = "latest";
const TAB_INSTANCE_ID = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
let inChapterUpdate = false;
let pendingChapterDomMsgs = [];
let chapterCommitInFlight = false;
let baseStoryCharIds = [];
let saveCorruptedLocked = false;
let corruptedSaveRaw = null;
let corruptDetectedAt = 0;
let staleTabLocked = false;
let hasPersistedSave = false;
let lastKnownDiskRaw = null;
let saveLockQueue = Promise.resolve(true);
let saveSyncChannel = null;
let saveSyncDbPromise = null;
let isInitializing = false;
let pageInitStartedAt = 0;
let pendingInitMigration = false;
let adoptedConcurrentMigration = false;
let preMigrationAdoptedDiskRaw = null;

function hasWebLocks() {
  return typeof navigator !== "undefined" && Boolean(navigator.locks) && typeof navigator.locks.request === "function";
}

function hasIndexedDB() {
  return typeof indexedDB !== "undefined" && Boolean(indexedDB) && typeof indexedDB.open === "function";
}

const SAVE_WAIT_MS = 10000;
function openSaveSyncDb() {
  if (!hasIndexedDB()) return Promise.resolve(null);
  if (saveSyncDbPromise) return saveSyncDbPromise;
  saveSyncDbPromise = new Promise((resolve,reject) => {
    const timer = setTimeout(() => {
      saveSyncDbPromise = null;
      reject(new Error("等待存档数据库超时"));
    }, SAVE_WAIT_MS);
    try {
      const req = indexedDB.open(SAVE_SYNC_DB_NAME, 1);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(SAVE_SYNC_STORE_NAME)) {
            db.createObjectStore(SAVE_SYNC_STORE_NAME, { keyPath: "key" });
          }
        } catch {}
      };
      req.onsuccess = () => {
        clearTimeout(timer);
        const db = req.result;
        if (db) db.onversionchange = () => { db.close?.(); saveSyncDbPromise = null; };
        resolve(db || null);
      };
      req.onerror = () => { clearTimeout(timer); saveSyncDbPromise = null; resolve(null); };
      req.onblocked = () => { clearTimeout(timer); saveSyncDbPromise = null; reject(new Error("存档数据库被占用")); };
    } catch {
      clearTimeout(timer);
      saveSyncDbPromise = null;
      resolve(null);
    }
  });
  return saveSyncDbPromise;
}

async function idbReadSyncMeta() {
  const db = await openSaveSyncDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SAVE_SYNC_STORE_NAME, "readonly");
      const store = tx.objectStore(SAVE_SYNC_STORE_NAME);
      const req = store.get(SAVE_SYNC_META_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbWriteSyncMeta(record) {
  const db = await openSaveSyncDb();
  if (!db) return false;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (v) => { if (!settled) { settled = true; resolve(v); } };
    try {
      const tx = db.transaction(SAVE_SYNC_STORE_NAME, "readwrite");
      const store = tx.objectStore(SAVE_SYNC_STORE_NAME);
      if (record === null) {
        store.delete(SAVE_SYNC_META_KEY);
      } else {
        store.put({ ...record, key: SAVE_SYNC_META_KEY });
      }
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      finish(false);
    }
  });
}

async function idbAtomicUpdate(decideFn) {
  const db = await openSaveSyncDb();
  if (!db) return { ok: false, noDb: true, decision: null };
  return new Promise((resolve) => {
    let settled = false, tx, decision = null;
    const timer = setTimeout(() => {
      try { tx?.abort?.(); } catch {}
      finish({ok:false, error:new Error("存档事务超时")});
    }, SAVE_WAIT_MS);
    function finish(v) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(v);
    }
    try {
      tx = db.transaction(SAVE_SYNC_STORE_NAME, "readwrite");
      const store = tx.objectStore(SAVE_SYNC_STORE_NAME);
      const req = store.get(SAVE_SYNC_META_KEY);
      req.onsuccess = () => {
        if (settled) return;
        const prevMeta = req.result || null;
        try {
          decision = decideFn(prevMeta);
        } catch (err) {
          decision = { action: "abort", error: err };
          try { if (typeof tx.abort === "function") tx.abort(); } catch {}
          finish({ ok: false, aborted: true, error: err, decision });
          return;
        }
        if (decision && decision.action === "put") {
          store.put({ ...decision.record, key: SAVE_SYNC_META_KEY });
        } else if (decision && decision.action === "delete") {
          store.delete(SAVE_SYNC_META_KEY);
        }
      };
      req.onerror = () => finish({ ok: false, error: req.error, decision });
      tx.oncomplete = () => finish({ ok: true, decision });
      tx.onerror = () => finish({ ok: false, error: tx.error, decision });
      tx.onabort = () => finish({ ok: false, aborted: true, decision });
    } catch (err) {
      finish({ ok: false, error: err, decision });
    }
  });
}

function broadcastSaveSync(type, runId, saveRevision) {
  if (!saveSyncChannel) return;
  try {
    saveSyncChannel.postMessage({ type, tabId: TAB_INSTANCE_ID, runId: runId || null, saveRevision: Number(saveRevision || 0), ts: Date.now() });
  } catch {}
}

function withSaveLock(fn) {
  async function exec() {
    try {
      if (!hasWebLocks()) return await fn();
      // Only cancel a queued request. Never race a running writer against a second writer.
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      let expired = false, timer;
      const timeout = new Promise(resolve => {
        timer = setTimeout(() => {
          expired = true;
          controller?.abort();
          showToast("等待存档锁超时，请检查其他游戏标签页后重试");
          resolve(false);
        }, SAVE_WAIT_MS);
      });
      try {
        const opts = {mode:"exclusive"};
        if (controller) opts.signal = controller.signal;
        const request = navigator.locks.request(SAVE_LOCK_NAME, opts, async () => {
          clearTimeout(timer);
          return expired ? false : fn();
        });
        return await Promise.race([request, timeout]);
      } finally { clearTimeout(timer); }
    } catch (error) {
      console.warn("存档同步失败",error);
      showToast("存档同步失败，请稍后重试");
      return false;
    }
  }
  saveLockQueue = saveLockQueue.then(exec, exec);
  return saveLockQueue;
}

function getIdbSyncConflictReason(meta, opts = {}) {
  if (!meta) return null;
  const ignorePreInitBefore = Number(opts?.ignorePreInitBefore || 0);
  if (ignorePreInitBefore > 0 && meta.writerTabId !== TAB_INSTANCE_ID && Number(meta.ts || 0) < ignorePreInitBefore) {
    return null;
  }
  if (meta.currentRaw === null) {
    if (hasPersistedSave) {
      return "另一个标签页已清空存档或开启了新周目，本次操作未写入。当前旧页面已切换为只读保护。";
    }
    return null;
  }
  if (meta.runId && gameState.runId && meta.runId !== gameState.runId) {
    return "另一个标签页已开启新的周目，本次操作未写入。当前旧页面已切换为只读保护，不会覆盖你的新周目存档。";
  }
  if (Number(meta.saveRevision || 0) > Number(gameState.saveRevision || 0) || (lastKnownDiskRaw !== null && meta.currentRaw !== lastKnownDiskRaw)) {
    return Number(meta.saveRevision || 0) > Number(gameState.saveRevision || 0)
      ? "另一个标签页已抢先保存了更新的游戏进度，本次操作未写入。当前页面已切换为只读保护，请刷新同步最新存档。"
      : "另一个标签页已抢先修改了本地存档，本次操作未写入。当前页面已切换为只读保护，请刷新同步最新存档。";
  }
  return null;
}

function checkIdbSyncConflict(meta, opts = {}) {
  const reason = getIdbSyncConflictReason(meta, opts);
  if (!reason) return false;
  if (typeof meta?.currentRaw === "string" && tryAdoptConcurrentMigration(meta.currentRaw, { requireLiveDiskMatch: true })) {
    return false;
  }
  staleTabLocked = true;
  showStaleTabModal(reason);
  return true;
}

function stripSyncMetaForMigrationCompare(obj) {
  if (!obj || typeof obj !== "object") return obj;
  const copy = { ...obj };
  delete copy.saveRevision;
  delete copy.migrationVersion;
  return copy;
}

function canAdoptConcurrentMigration(candidateRaw) {
  if (!candidateRaw || typeof candidateRaw !== "string") return null;
  // Only adopt when this tab is still on an older migration version or currently running init migration
  if (!pendingInitMigration && Number(gameState.migrationVersion || 0) >= SAVE_MIGRATION_VERSION) return null;
  try {
    const latest = JSON.parse(candidateRaw);
    if (!latest || typeof latest !== "object" || Array.isArray(latest)) return null;
    if (!gameState.runId || latest.runId !== gameState.runId) return null;
    if (Number(latest.migrationVersion || 0) < SAVE_MIGRATION_VERSION) return null;
    const localPayload = buildSavePayload(latest.saveRevision);
    if (stableStringify(stripSyncMetaForMigrationCompare(latest)) !== stableStringify(stripSyncMetaForMigrationCompare(localPayload))) {
      return null;
    }
    return latest;
  } catch {
    return null;
  }
}

function tryAdoptConcurrentMigration(candidateRaw, opts = {}) {
  if (adoptedConcurrentMigration && candidateRaw && candidateRaw === lastKnownDiskRaw) return true;
  const latest = canAdoptConcurrentMigration(candidateRaw);
  if (!latest) return false;
  if (opts && opts.requireLiveDiskMatch) {
    let liveDiskRaw = null;
    try { liveDiskRaw = localStorage.getItem(SAVE_KEY); } catch { return false; }
    if (liveDiskRaw !== candidateRaw || liveDiskRaw === lastKnownDiskRaw) return false;
  }
  preMigrationAdoptedDiskRaw = lastKnownDiskRaw;
  gameState.saveRevision = Number(latest.saveRevision || 0);
  gameState.migrationVersion = Number(latest.migrationVersion || SAVE_MIGRATION_VERSION);
  lastKnownDiskRaw = candidateRaw;
  hasPersistedSave = true;
  pendingInitMigration = false;
  adoptedConcurrentMigration = true;
  return true;
}

async function syncBaselineToIdb(rawStr, runId, saveRevision, initStartedAt) {
  if (!hasIndexedDB() || saveCorruptedLocked || staleTabLocked) return;
  const baselineCutoff = Number(initStartedAt || pageInitStartedAt || 0);
  await withSaveLock(async () => {
    if (saveCorruptedLocked || staleTabLocked) return;
    await idbAtomicUpdate((existing) => {
      let liveDiskRaw = null;
      try { liveDiskRaw = localStorage.getItem(SAVE_KEY); } catch { return { action: "noop" }; }
      if (liveDiskRaw !== rawStr) return { action: "noop" };
      if (existing && existing.writerTabId && existing.writerTabId !== TAB_INSTANCE_ID && Number(existing.ts || 0) >= baselineCutoff && existing.currentRaw !== rawStr) {
        return { action: "noop" };
      }
      return {
        action: "put",
        record: {
          currentRaw: rawStr,
          runId: runId || null,
          saveRevision: Number(saveRevision || 0),
          writerTabId: TAB_INSTANCE_ID,
          ts: Date.now()
        }
      };
    });
  });
}

function generateRunId() {
  return `run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function lockBackgroundInert(activeModal) {
  try {
    if (document.activeElement && typeof document.activeElement.blur === "function") {
      document.activeElement.blur();
    }
    const bodyChildren = Array.from(document.body?.children || []);
    bodyChildren.forEach((el) => {
      if (!el || el === activeModal) return;
      el.inert = true;
      if (typeof el.setAttribute === "function") el.setAttribute("aria-hidden", "true");
    });
    const endingMask = document.getElementById("vn-ending-modal");
    if (endingMask && endingMask !== activeModal) {
      endingMask.inert = true;
      endingMask.classList?.add("hidden");
    }
    const corruptMask = document.getElementById("vn-corrupt-save-modal");
    if (corruptMask && corruptMask !== activeModal) {
      corruptMask.inert = true;
      corruptMask.classList?.add("hidden");
    }
  } catch {}
}

let staleFocusTrapInstalled = false;

function showStaleTabModal(reasonText) {
  clearPendingToasts();
  let mask = document.getElementById("vn-stale-tab-modal");
  if (!mask) {
    mask = document.createElement("div");
    mask.id = "vn-stale-tab-modal";
    mask.className = "vn-modal-mask";
    document.body.appendChild(mask);
  }
  mask.inert = false;
  if (typeof mask.removeAttribute === "function") mask.removeAttribute("aria-hidden");
  mask.innerHTML = `
    <div class="vn-name-card" role="dialog" aria-modal="true">
      <h3>检测到其他标签页已更新存档</h3>
      <p>${reasonText || "另一个标签页已开启新周目或保存了更新进度。为防止旧页面覆盖最新存档，当前页面已切换为只读保护状态。"}</p>
      <div class="vn-name-actions">
        <button class="vn-btn vn-btn-primary" id="vnStaleReloadBtn">重新加载最新进度</button>
      </div>
    </div>`;
  mask.classList.remove("hidden");
  lockBackgroundInert(mask);
  const btn = document.getElementById("vnStaleReloadBtn");
  if (btn) {
    btn.onclick = () => location.reload();
    if (typeof btn.focus === "function") btn.focus();
  }
  if (!staleFocusTrapInstalled && typeof document !== "undefined" && typeof document.addEventListener === "function") {
    staleFocusTrapInstalled = true;
    document.addEventListener("keydown", (e) => {
      if (!staleTabLocked) return;
      const reloadBtn = document.getElementById("vnStaleReloadBtn");
      if (e.key === "Tab") {
        e.preventDefault();
        if (reloadBtn && typeof reloadBtn.focus === "function") reloadBtn.focus();
      } else if (e.key === "Enter" || e.key === " ") {
        if (document.activeElement !== reloadBtn) {
          e.preventDefault();
          if (reloadBtn && typeof reloadBtn.focus === "function") reloadBtn.focus();
        }
      }
    }, true);
  }
}

function checkExternalSaveConflict() {
  if (staleTabLocked) return true;
  if (saveCorruptedLocked) {
    let curRaw = null;
    try { curRaw = localStorage.getItem(SAVE_KEY); } catch { return true; }
    if (curRaw !== corruptedSaveRaw) {
      staleTabLocked = true;
      showStaleTabModal("另一个标签页已清空旧坏档或开启了新周目。当前页面已锁定，避免误删最新存档。");
    }
    return true;
  }
  let diskRaw = null;
  try {
    diskRaw = localStorage.getItem(SAVE_KEY);
  } catch {
    return false;
  }
  if (diskRaw === null) {
    if (hasPersistedSave) {
      staleTabLocked = true;
      showStaleTabModal("另一个标签页已清空存档或开启了新周目。当前旧页面已锁定写入，避免覆盖新周目。");
      return true;
    }
    return false;
  }
  try {
    const disk = JSON.parse(diskRaw);
    if (!disk || typeof disk !== "object" || Array.isArray(disk) || !disk.chars || typeof disk.chars !== "object" || Array.isArray(disk.chars)) {
      staleTabLocked = true;
      showStaleTabModal("检测到本地存档已被其他页面变更为异常结构，当前页面已暂停写入以保护数据。");
      return true;
    }
    const diskRunId = disk.runId || null;
    const diskRev = Number(disk.saveRevision || 0);
    if (diskRunId && gameState.runId && diskRunId !== gameState.runId) {
      staleTabLocked = true;
      showStaleTabModal("另一个标签页已开启新的周目。当前旧页面已切换为只读保护，不会覆盖你的新周目存档。");
      return true;
    }
    if (lastKnownDiskRaw !== null && diskRaw === lastKnownDiskRaw) {
      preMigrationAdoptedDiskRaw = null;
    }
    if (diskRev > Number(gameState.saveRevision || 0) || (lastKnownDiskRaw !== null && diskRaw !== lastKnownDiskRaw)) {
      if (adoptedConcurrentMigration && preMigrationAdoptedDiskRaw !== null && diskRaw === preMigrationAdoptedDiskRaw) return false;
      if (tryAdoptConcurrentMigration(diskRaw)) return false;
      staleTabLocked = true;
      showStaleTabModal(
        diskRev > Number(gameState.saveRevision || 0)
          ? "另一个标签页已抢先保存了更新的游戏进度，本次操作未写入。当前页面已切换为只读保护，请刷新同步最新存档。"
          : "检测到另一个标签页已修改本地存档。当前页面已切换为只读保护，请刷新同步最新存档。"
      );
      return true;
    }
  } catch {
    // Disk save is non-JSON; do not overwrite it from another tab either
    staleTabLocked = true;
    showStaleTabModal("检测到本地存档已被其他页面变更，当前页面已暂停写入以保护数据。");
    return true;
  }
  return false;
}

function stableStringify(val) {
  if (val === null || typeof val !== "object") return JSON.stringify(val);
  if (Array.isArray(val)) return "[" + val.map(stableStringify).join(",") + "]";
  const keys = Object.keys(val).sort();
  const parts = [];
  for (const k of keys) {
    if (val[k] === undefined) continue;
    parts.push(JSON.stringify(k) + ":" + stableStringify(val[k]));
  }
  return "{" + parts.join(",") + "}";
}

function buildSavePayload(revisionOverride) {
  return {
    msgSeq,
    runId: gameState.runId,
    saveRevision: revisionOverride !== undefined ? revisionOverride : gameState.saveRevision,
    names: gameState.names,
    chapterRun: gameState.chapterRun,
    stage: gameState.stage,
    gameTime: gameState.gameTime,
    stress: gameState.stress,
    money: gameState.money,
    flags: gameState.flags,
    endings: gameState.endings,
    pendingActions: gameState.pendingActions,
    doneActions: gameState.doneActions,
    actionCounts: gameState.actionCounts,
    transactions: gameState.transactions,
    momentUnlockTimes: gameState.momentUnlockTimes,
    likedMoments: gameState.likedMoments,
    likeRewarded: gameState.likeRewarded,
    hasUnreadMoment: gameState.hasUnreadMoment,
    timelineRank: gameState.timelineRank || 0,
    reachedNodes: gameState.reachedNodes || [],
    receiptKeys: gameState.receiptKeys || {},
    migrationVersion: gameState.migrationVersion || SAVE_MIGRATION_VERSION,
    chars: gameState.chars
  };
}

function isSavePayloadReloadable(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  if (!payload.chars || typeof payload.chars !== "object" || Array.isArray(payload.chars)) return false;
  if (payload.chapterRun !== undefined && payload.chapterRun !== null) {
    const run = payload.chapterRun;
    if (typeof run !== "object" || Array.isArray(run)) return false;
    const hasValidId = typeof run.id === "string" && run.id.trim().length > 0 && (!storyData?.routes || chapterIndex.has(run.id));
    if (!hasValidId) return false;
    if (run.ending !== undefined && run.ending !== null) {
      if (typeof run.ending !== "string" || !run.ending.trim()) return false;
      if (storyData?.endings && !storyData.endings[run.ending]) return false;
    }
  }
  if (storyData && !isInitializing && !extraChaptersFailed) {
    const v = validateSavedAgainstStory(payload);
    if (!v || !v.ok) {
      console.warn("拦截不可重载的存档写入:", v?.reason || "unknown");
      return false;
    }
  }
  return true;
}

function commitSaveSync() {
  if (!gameReady || saveCorruptedLocked || staleTabLocked) return false;
  if (checkExternalSaveConflict()) return false;
  const prevRunId = gameState.runId;
  const prevRev = Number(gameState.saveRevision || 0);
  try {
    if (!gameState.runId) gameState.runId = generateRunId();
    const nextRev = prevRev + 1;
    const payload = buildSavePayload(nextRev);
    if (!isSavePayloadReloadable(payload)) {
      gameState.runId = prevRunId;
      gameState.saveRevision = prevRev;
      return false;
    }
    const serialized = JSON.stringify(payload);
    localStorage.setItem(SAVE_KEY, serialized);
    gameState.saveRevision = nextRev;
    lastKnownDiskRaw = serialized;
    preMigrationAdoptedDiskRaw = null;
    hasPersistedSave = true;
    broadcastSaveSync("saved", gameState.runId, nextRev);
    return true;
  } catch (err) {
    gameState.runId = prevRunId;
    gameState.saveRevision = prevRev;
    console.warn("存档失败:", err);
    if (!saveGame._lastWarnAt || Date.now() - saveGame._lastWarnAt > 8000) {
      saveGame._lastWarnAt = Date.now();
      showToast("存档写入失败，请检查浏览器存储空间或隐私模式");
    }
    return false;
  }
}

async function commitSaveInternal(opts = {}) {
  if (!gameReady || saveCorruptedLocked || staleTabLocked) return false;
  const isInitMigration = Boolean(opts && opts.isInitMigration);
  const isNewRunInit = Boolean(opts && opts.isNewRunInit);
  if (isInitMigration && (adoptedConcurrentMigration || !pendingInitMigration)) return true;
  const initStartedAt = Number(opts?.initStartedAt || pageInitStartedAt || 0);
  const prevRunId = gameState.runId;
  const prevRev = Number(gameState.saveRevision || 0);

  if (hasIndexedDB()) {
    // E01/E04: Single atomic readwrite IDB transaction (read + verify + conditional put)
    // Guarantees strict cross-tab serialization even under plain HTTP without navigator.locks.
    const txRes = await idbAtomicUpdate((prevMeta) => {
      if (isInitMigration && (adoptedConcurrentMigration || !pendingInitMigration)) {
        return { action: "noop", alreadyAdopted: true };
      }
      const curRev = Number(gameState.saveRevision || 0);
      const curRunId = gameState.runId;
      let liveDiskRaw = null;
      try { liveDiskRaw = localStorage.getItem(SAVE_KEY); } catch {}

      if (isInitMigration) {
        if (liveDiskRaw && liveDiskRaw !== lastKnownDiskRaw && canAdoptConcurrentMigration(liveDiskRaw)) {
          return { action: "noop", adoptRaw: liveDiskRaw, requireLiveDiskMatch: true };
        }
        // Only adopt an IDB migration snapshot when it was written AFTER this tab began init
        // (distinguishing live dual-tab migration from stale pre-init IDB after backup restore).
        const idbLiveConcurrent = prevMeta
          && prevMeta.writerTabId !== TAB_INSTANCE_ID
          && Number(prevMeta.ts || 0) >= initStartedAt
          && typeof prevMeta.currentRaw === "string"
          && prevMeta.currentRaw !== lastKnownDiskRaw;
        if (idbLiveConcurrent && canAdoptConcurrentMigration(prevMeta.currentRaw)) {
          return { action: "noop", adoptRaw: prevMeta.currentRaw, requireLiveDiskMatch: false };
        }
      }

      const allowIgnorePreInit = isInitMigration
        || (isNewRunInit && liveDiskRaw === null && !hasPersistedSave && lastKnownDiskRaw === null);
      const idbConflictReason = getIdbSyncConflictReason(prevMeta, {
        ignorePreInitBefore: allowIgnorePreInit ? initStartedAt : 0
      });
      if (idbConflictReason) {
        return { action: "noop", conflictReason: idbConflictReason };
      }

      // Check localStorage disk baseline synchronously inside the atomic transaction
      if (liveDiskRaw === null) {
        if (hasPersistedSave) {
          return { action: "noop", diskConflict: true };
        }
      } else if (lastKnownDiskRaw !== null && liveDiskRaw !== lastKnownDiskRaw) {
        const isAdoptedIpcLag = adoptedConcurrentMigration
          && preMigrationAdoptedDiskRaw !== null
          && liveDiskRaw === preMigrationAdoptedDiskRaw
          && prevMeta
          && prevMeta.currentRaw === lastKnownDiskRaw;
        if (!isAdoptedIpcLag) {
          return { action: "noop", diskConflict: true };
        }
      } else {
        try {
          const disk = JSON.parse(liveDiskRaw);
          if (!disk || typeof disk !== "object" || Array.isArray(disk) || !disk.chars || typeof disk.chars !== "object" || Array.isArray(disk.chars)) {
            return { action: "noop", diskConflict: true };
          }
          if ((disk.runId && curRunId && disk.runId !== curRunId) || Number(disk.saveRevision || 0) > curRev) {
            return { action: "noop", diskConflict: true };
          }
        } catch {
          return { action: "noop", diskConflict: true };
        }
      }

      const nextRunId = curRunId || generateRunId();
      const nextRev = curRev + 1;
      const savedRunId = gameState.runId;
      gameState.runId = nextRunId;
      let serialized;
      let payloadOk = true;
      try {
        const payload = buildSavePayload(nextRev);
        if (!isSavePayloadReloadable(payload)) {
          payloadOk = false;
        } else {
          serialized = JSON.stringify(payload);
        }
      } finally {
        gameState.runId = savedRunId;
      }
      if (!payloadOk) {
        return { action: "noop", invalidPayload: true };
      }
      return {
        action: "put",
        record: {
          currentRaw: serialized,
          runId: nextRunId,
          saveRevision: nextRev,
          writerTabId: TAB_INSTANCE_ID,
          ts: Date.now()
        },
        prevMeta,
        nextRunId,
        nextRev,
        serialized
      };
    });

    if (txRes.ok && txRes.decision) {
      const dec = txRes.decision;
      if (dec.invalidPayload) return false;
      if (dec.alreadyAdopted) return true;
      if (dec.adoptRaw) {
        if (adoptedConcurrentMigration && dec.adoptRaw === lastKnownDiskRaw) return true;
        if (tryAdoptConcurrentMigration(dec.adoptRaw, { requireLiveDiskMatch: dec.requireLiveDiskMatch })) {
          return true;
        }
        staleTabLocked = true;
        showStaleTabModal("另一个标签页已抢先保存了更新的游戏进度，本次操作未写入。当前页面已切换为只读保护，请刷新同步最新存档。");
        return false;
      }
      if (dec.conflictReason) {
        staleTabLocked = true;
        showStaleTabModal(dec.conflictReason);
        return false;
      }
      if (dec.diskConflict) {
        if (isInitMigration && adoptedConcurrentMigration) {
          let curDisk = null;
          try { curDisk = localStorage.getItem(SAVE_KEY); } catch {}
          if (curDisk === lastKnownDiskRaw || (preMigrationAdoptedDiskRaw !== null && curDisk === preMigrationAdoptedDiskRaw)) {
            return true;
          }
        }
        checkExternalSaveConflict();
        if (!staleTabLocked) {
          staleTabLocked = true;
          showStaleTabModal("检测到另一个标签页已修改本地存档，本次操作未写入。当前页面已切换为只读保护，请刷新同步最新存档。");
        }
        return false;
      }
      if (dec.action === "put") {
        try {
          localStorage.setItem(SAVE_KEY, dec.serialized);
          gameState.runId = dec.nextRunId;
          gameState.saveRevision = dec.nextRev;
          lastKnownDiskRaw = dec.serialized;
          preMigrationAdoptedDiskRaw = null;
          hasPersistedSave = true;
          broadcastSaveSync("saved", dec.nextRunId, dec.nextRev);
          return true;
        } catch (err) {
          gameState.runId = prevRunId;
          gameState.saveRevision = prevRev;
          // Roll back IDB record atomically only if it still holds our failed write
          await idbAtomicUpdate((curMeta) => {
            if (!curMeta || curMeta.writerTabId !== TAB_INSTANCE_ID || curMeta.currentRaw !== dec.serialized) {
              return { action: "noop" };
            }
            if (dec.prevMeta) {
              return { action: "put", record: dec.prevMeta };
            }
            return {
              action: "put",
              record: {
                currentRaw: lastKnownDiskRaw,
                runId: prevRunId || null,
                saveRevision: prevRev,
                writerTabId: TAB_INSTANCE_ID,
                ts: Date.now()
              }
            };
          });
          console.warn("存档失败:", err);
          if (!saveGame._lastWarnAt || Date.now() - saveGame._lastWarnAt > 8000) {
            saveGame._lastWarnAt = Date.now();
            showToast("存档写入失败，请检查浏览器存储空间或隐私模式");
          }
          return false;
        }
      }
    }
    if (!txRes.noDb) {
      console.warn("IndexedDB 同步事务失败:", txRes.error);
      return false;
    }
  }

  // Fallback when IndexedDB is unavailable (e.g., private mode or minimal mock)
  if (isInitMigration && (adoptedConcurrentMigration || !pendingInitMigration)) return true;
  if (isInitMigration) {
    let liveDiskRaw = null;
    try { liveDiskRaw = localStorage.getItem(SAVE_KEY); } catch {}
    if (liveDiskRaw && liveDiskRaw !== lastKnownDiskRaw && tryAdoptConcurrentMigration(liveDiskRaw, { requireLiveDiskMatch: true })) return true;
  }
  if (checkExternalSaveConflict()) return false;
  if (isInitMigration && (adoptedConcurrentMigration || !pendingInitMigration)) return true;

  const liveFallbackRev = Number(gameState.saveRevision || 0);
  const liveFallbackRunId = gameState.runId;
  try {
    if (!gameState.runId) gameState.runId = generateRunId();
    const nextRev = liveFallbackRev + 1;
    const payload = buildSavePayload(nextRev);
    if (!isSavePayloadReloadable(payload)) {
      gameState.runId = liveFallbackRunId;
      gameState.saveRevision = liveFallbackRev;
      return false;
    }
    const serialized = JSON.stringify(payload);
    localStorage.setItem(SAVE_KEY, serialized);
    gameState.saveRevision = nextRev;
    lastKnownDiskRaw = serialized;
    preMigrationAdoptedDiskRaw = null;
    hasPersistedSave = true;
    broadcastSaveSync("saved", gameState.runId, nextRev);
    return true;
  } catch (err) {
    gameState.runId = liveFallbackRunId;
    gameState.saveRevision = liveFallbackRev;
    console.warn("存档失败:", err);
    if (!saveGame._lastWarnAt || Date.now() - saveGame._lastWarnAt > 8000) {
      saveGame._lastWarnAt = Date.now();
      showToast("存档写入失败，请检查浏览器存储空间或隐私模式");
    }
    return false;
  }
}

function saveGame(opts) {
  if (!gameReady || inChapterUpdate || saveCorruptedLocked || staleTabLocked) return Promise.resolve(false);
  if (opts?.isInitMigration && adoptedConcurrentMigration) return Promise.resolve(true);
  if (hasWebLocks() || hasIndexedDB()) {
    return withSaveLock(() => commitSaveInternal(opts));
  }
  return Promise.resolve(commitSaveSync());
}

function loadSavedDataDetailed() {
  let raw = null;
  try {
    raw = localStorage.getItem(SAVE_KEY);
  } catch (err) {
    console.warn("读取存档存储失败:", err);
    return { status: "read_error", data: null, raw: null, error: err };
  }
  if (raw === null) return { status: "empty", data: null, raw: null, error: null };
  if (typeof raw === "string" && raw.trim() === "") {
    return { status: "corrupted", data: null, raw, error: new Error("存档内容为空字符串") };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { status: "corrupted", data: null, raw, error: new Error("存档根结构无效") };
    }
    if (!parsed.chars || typeof parsed.chars !== "object" || Array.isArray(parsed.chars)) {
      return { status: "corrupted", data: null, raw, error: new Error("存档缺少有效的会话数据(chars)") };
    }
    const arrayTopKeys = ["pendingActions", "doneActions", "transactions", "endings", "reachedNodes"];
    for (const k of arrayTopKeys) {
      if (parsed[k] !== undefined && !Array.isArray(parsed[k])) {
        return { status: "corrupted", data: null, raw, error: new Error(`存档字段 ${k} 结构损坏`) };
      }
    }
    if (Array.isArray(parsed.transactions)) {
      if (parsed.transactions.some((tx) => !tx || typeof tx !== "object" || Array.isArray(tx))) {
        return { status: "corrupted", data: null, raw, error: new Error("交易流水 transactions 包含无效项") };
      }
    }
    for (const [cid, chObj] of Object.entries(parsed.chars)) {
      if (!chObj || typeof chObj !== "object" || Array.isArray(chObj)) {
        return { status: "corrupted", data: null, raw, error: new Error(`会话 ${cid} 数据结构无效`) };
      }
      for (const arrKey of ["history", "doneNodes", "pendingOptions", "pendingTriggers"]) {
        if (chObj[arrKey] !== undefined && !Array.isArray(chObj[arrKey])) {
          return { status: "corrupted", data: null, raw, error: new Error(`会话 ${cid}.${arrKey} 结构损坏`) };
        }
      }
      for (const objArrKey of ["history", "pendingOptions", "pendingTriggers"]) {
        if (Array.isArray(chObj[objArrKey]) && chObj[objArrKey].some((el) => !el || typeof el !== "object" || Array.isArray(el))) {
          return { status: "corrupted", data: null, raw, error: new Error(`会话 ${cid}.${objArrKey} 包含空值或非对象项`) };
        }
      }
      if (chObj.history === undefined && (chObj.started || chObj.activeNode || (Array.isArray(chObj.doneNodes) && chObj.doneNodes.length > 0) || (Array.isArray(chObj.pendingOptions) && chObj.pendingOptions.length > 0) || parsed.chapterRun)) {
        return { status: "corrupted", data: null, raw, error: new Error(`会话 ${cid} 缺失 history 数组`) };
      }
      if (Array.isArray(chObj.history) && chObj.history.some((m) => (
        !m || typeof m !== "object" || Array.isArray(m)
        || (m.text !== undefined && typeof m.text !== "string")
      ))) {
        return { status: "corrupted", data: null, raw, error: new Error(`会话 ${cid}.history 包含无效项或非字符串正文`) };
      }
      if (Array.isArray(chObj.pendingOptions) && chObj.pendingOptions.some((o) => typeof o.text !== "string" || !o.text.trim())) {
        return { status: "corrupted", data: null, raw, error: new Error(`会话 ${cid}.pendingOptions 包含缺少文案的无效选项`) };
      }
    }
    if (parsed.chapterRun !== undefined && parsed.chapterRun !== null) {
      if (typeof parsed.chapterRun !== "object" || Array.isArray(parsed.chapterRun)) {
        return { status: "corrupted", data: null, raw, error: new Error("章节状态 chapterRun 结构无效") };
      }
      const hasValidId = typeof parsed.chapterRun.id === "string" && parsed.chapterRun.id.trim().length > 0;
      if (parsed.chapterRun.log !== undefined) {
        if (!Array.isArray(parsed.chapterRun.log)) {
          return { status: "corrupted", data: null, raw, error: new Error("章节日志 chapterRun.log 结构损坏") };
        }
        if (parsed.chapterRun.log.length === 0) {
          return { status: "corrupted", data: null, raw, error: new Error("章节日志 chapterRun.log 为空数组，结构异常") };
        }
      }
      const hasLog = Array.isArray(parsed.chapterRun.log) && parsed.chapterRun.log.length > 0;
      if (Object.keys(parsed.chapterRun).length === 0 || (!hasValidId && !hasLog)) {
        return { status: "corrupted", data: null, raw, error: new Error("章节状态 chapterRun 缺少有效节点或记录") };
      }
      if (hasLog && parsed.chapterRun.log.some((entry) => (
        !entry || typeof entry !== "object" || Array.isArray(entry)
        || typeof entry.sender !== "string" || !entry.sender.trim()
        || typeof entry.text !== "string" || !entry.text.trim()
      ))) {
        return { status: "corrupted", data: null, raw, error: new Error("章节日志 chapterRun.log 包含无效项、缺少发送方或非字符串正文") };
      }
      if (hasLog && !hasValidId && !parsed.chapterRun.ending) {
        return { status: "corrupted", data: null, raw, error: new Error("旧版章节日志缺失有效节点 ID") };
      }
      if (parsed.chapterRun.id !== undefined && !hasValidId) {
        return { status: "corrupted", data: null, raw, error: new Error("章节节点 ID 无效") };
      }
      if (parsed.chapterRun.ending !== undefined && parsed.chapterRun.ending !== null && (typeof parsed.chapterRun.ending !== "string" || !parsed.chapterRun.ending.trim())) {
        return { status: "corrupted", data: null, raw, error: new Error("章节结局编号格式无效") };
      }
      if (hasValidId && Object.keys(parsed.chars).length === 0 && !hasLog) {
        return { status: "corrupted", data: null, raw, error: new Error("章节存档缺失全部会话记录") };
      }
    }
    const hasLegacyChapterLog = Boolean(parsed.chapterRun && Array.isArray(parsed.chapterRun.log) && parsed.chapterRun.log.length > 0);
    if (!hasLegacyChapterLog) {
      const hasProgressEvidence = (Array.isArray(parsed.doneActions) && parsed.doneActions.length > 0)
        || (Array.isArray(parsed.pendingActions) && parsed.pendingActions.length > 0)
        || (Array.isArray(parsed.transactions) && parsed.transactions.some((tx) => tx && tx.id !== "tx_init"))
        || (Array.isArray(parsed.reachedNodes) && parsed.reachedNodes.length > 0)
        || Number(parsed.stage || 1) > 1
        || Number(parsed.saveRevision || 0) > 0
        || (parsed.flags && typeof parsed.flags === "object" && Object.keys(parsed.flags).some((k) => Boolean(parsed.flags[k])));
      if (hasProgressEvidence) {
        const charValues = Object.values(parsed.chars);
        if (charValues.length === 0) {
          return { status: "corrupted", data: null, raw, error: new Error("已有进度的存档缺失全部会话记录(chars)") };
        }
        const hasStrongProgressEvidence = (Array.isArray(parsed.doneActions) && parsed.doneActions.length > 0)
          || (Array.isArray(parsed.reachedNodes) && parsed.reachedNodes.length > 0)
          || Number(parsed.stage || 1) >= 3;
        const hasAnyRealCharProgress = charValues.some((c) => c && Array.isArray(c.history) && c.history.length > 0);
        if (hasStrongProgressEvidence && !hasAnyRealCharProgress) {
          return { status: "corrupted", data: null, raw, error: new Error("已有进度的存档仅含空壳会话记录，缺少对话历史") };
        }
        const hasEmptyShellChar = charValues.some((c) => c && c.history === undefined && c.started === undefined && c.unlocked === undefined);
        if (hasEmptyShellChar) {
          return { status: "corrupted", data: null, raw, error: new Error("已有进度的存档包含空壳会话对象") };
        }
      }
    }
    return { status: "ok", data: parsed, raw, error: null };
  } catch (err) {
    console.warn("解析存档失败:", err);
    return { status: "corrupted", data: null, raw, error: err };
  }
}

function loadSavedData() {
  const res = loadSavedDataDetailed();
  return res.status === "ok" ? res.data : null;
}

function showCorruptedSaveModal(raw, errMsg) {
  let mask = document.getElementById("vn-corrupt-save-modal");
  if (!mask) {
    mask = document.createElement("div");
    mask.id = "vn-corrupt-save-modal";
    mask.className = "vn-modal-mask";
    document.body.appendChild(mask);
  }
  const exactRaw = String(raw ?? "");
  const safeErr = String(errMsg || "JSON 损坏").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  mask.innerHTML = `
    <div class="vn-name-card">
      <h3>本地存档解析异常（已暂停写入以保护原档）</h3>
      <p>检测到存档无法正常解析（${safeErr}）。原始存档已保留，不会被自动覆盖。你可以复制或下载原始备份（完整保留换行符），或确认清空后重开。</p>
      <textarea id="vnCorruptRawBox" readonly style="width:100%;box-sizing:border-box;height:96px;font-size:11px;margin:8px 0 10px;padding:6px;border-radius:6px;background:#101216;color:#e8eaed;border:1px solid #303644;"></textarea>
      <div class="vn-name-actions" style="margin-bottom:8px;">
        <button class="vn-btn vn-btn-secondary" id="vnCorruptCopyBtn">复制原串</button>
        <button class="vn-btn vn-btn-secondary" id="vnCorruptDownloadBtn">下载原始备份 (.json)</button>
      </div>
      <div class="vn-name-actions">
        <button class="vn-btn vn-btn-secondary" id="vnCorruptRetryBtn">重新加载</button>
        <button class="vn-btn vn-btn-primary" id="vnCorruptResetBtn">确认清空并开新局</button>
      </div>
    </div>`;
  const rawBox = document.getElementById("vnCorruptRawBox");
  if (rawBox) rawBox.value = exactRaw;
  mask.classList.remove("hidden");
  const copyBtn = document.getElementById("vnCorruptCopyBtn");
  if (copyBtn) {
    copyBtn.onclick = async () => {
      try {
        if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          await navigator.clipboard.writeText(exactRaw);
          showToast("已按原样复制原始存档");
          return;
        }
      } catch {}
      showToast("无法访问系统剪贴板，请点击“下载原始备份 (.json)”保留原始字节");
    };
  }
  const downloadBtn = document.getElementById("vnCorruptDownloadBtn");
  if (downloadBtn) {
    downloadBtn.onclick = () => {
      try {
        const blob = new Blob([exactRaw], { type: "application/octet-stream" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "wechat_vn_save_backup.json";
        if (document.body && typeof document.body.appendChild === "function") {
          document.body.appendChild(a);
          a.click();
          if (typeof a.remove === "function") a.remove();
        } else {
          a.click();
        }
        setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 1000);
        showToast("已导出原始存档备份文件");
      } catch {
        showToast("导出备份失败，请尝试复制原串");
      }
    };
  }
  const retryBtn = document.getElementById("vnCorruptRetryBtn");
  if (retryBtn) retryBtn.onclick = () => location.reload();
  const resetBtn = document.getElementById("vnCorruptResetBtn");
  if (resetBtn) {
    resetBtn.onclick = () => {
      const doCorruptReset = async () => {
        if (staleTabLocked) {
          showStaleTabModal("另一个标签页已更新存档。当前页面已禁止清空，避免误删最新存档。");
          return false;
        }
        const cutoff = Math.max(Number(corruptDetectedAt || 0), Number(pageInitStartedAt || 0));
        if (hasIndexedDB()) {
          const txRes = await idbAtomicUpdate((meta) => {
            if (meta && meta.writerTabId !== TAB_INSTANCE_ID && Number(meta.ts || 0) >= cutoff && meta.currentRaw !== corruptedSaveRaw) {
              return { action: "noop", conflict: true };
            }
            let curRaw = null;
            try { curRaw = localStorage.getItem(SAVE_KEY); } catch {}
            if (curRaw !== corruptedSaveRaw) {
              return { action: "noop", conflict: true };
            }
            return {
              action: "put",
              record: { currentRaw: null, runId: null, saveRevision: 0, writerTabId: TAB_INSTANCE_ID, ts: Date.now() }
            };
          });
          if (!txRes.ok && !txRes.noDb) { showToast("存档同步失败，已取消清空"); return false; }
          if (txRes.ok && txRes.decision?.conflict) {
            staleTabLocked = true;
            mask.classList.add("hidden");
            showStaleTabModal("另一个标签页已清空旧坏档或开启了新周目。当前页面已禁止清空，避免误删最新存档。");
            return false;
          }
        } else {
          let curRaw = null;
          try { curRaw = localStorage.getItem(SAVE_KEY); } catch {}
          if (curRaw !== corruptedSaveRaw) {
            staleTabLocked = true;
            mask.classList.add("hidden");
            showStaleTabModal("另一个标签页已清空旧坏档或开启了新周目。当前页面已禁止清空，避免误删最新存档。");
            return false;
          }
        }
        saveCorruptedLocked = false;
        corruptedSaveRaw = null;
        staleTabLocked = false;
        hasPersistedSave = false;
        lastKnownDiskRaw = null;
        localStorage.removeItem(SAVE_KEY);
        broadcastSaveSync("reset", null, 0);
        mask.classList.add("hidden");
        location.reload();
        return true;
      };
      if (hasWebLocks() || hasIndexedDB()) {
        withSaveLock(doCorruptReset);
      } else {
        doCorruptReset();
      }
    };
  }
}

function resolveEffectiveChapterOption(opt, stateObj) {
  if (!opt || typeof opt !== "object") return null;
  const matchedVar = Array.isArray(opt.conditionalVariants) && opt.conditionalVariants.length
    ? opt.conditionalVariants.find((v) => !v?.condition || checkConditionForState(stateObj, v.condition))
    : null;
  return matchedVar ? { ...opt, ...matchedVar } : opt;
}

function getAllEffectiveChapterOptionCandidates(opt) {
  if (!opt || typeof opt !== "object") return [];
  const list = [opt];
  if (Array.isArray(opt.conditionalVariants)) {
    opt.conditionalVariants.forEach((v) => {
      if (v && typeof v === "object") list.push({ ...opt, ...v });
    });
  }
  return list;
}

function getTargetFromMergedOption(target) {
  if (!target || typeof target !== "object") return null;
  if (typeof target.triggerEnding === "string" && target.triggerEnding) return { kind: "ending", value: target.triggerEnding };
  if (typeof target.addAction === "string" && target.addAction) return { kind: "action", value: target.addAction };
  if (typeof target.next === "string" && target.next) return { kind: "next", value: target.next };
  return null;
}

function isMergedOptionTargetValid(target) {
  if (!target || typeof target !== "object") return false;
  if (target.triggerEnding !== undefined && target.triggerEnding !== null) {
    return typeof target.triggerEnding === "string" && Boolean(storyData?.endings?.[target.triggerEnding]);
  }
  if (target.addAction !== undefined && target.addAction !== null) {
    return typeof target.addAction === "string" && Boolean(storyData?.actions?.[target.addAction]);
  }
  if (target.next !== undefined && target.next !== null) {
    return typeof target.next === "string" && chapterIndex.has(target.next);
  }
  return false;
}

function isChapterOptionTargetValid(opt, stateObj) {
  return isMergedOptionTargetValid(resolveEffectiveChapterOption(opt, stateObj));
}

function getEffectiveChapterOptionTarget(opt, stateObj) {
  return getTargetFromMergedOption(resolveEffectiveChapterOption(opt, stateObj));
}

function getAllowedEndingsForChapterNode(startNodeId) {
  const allowed = new Set();
  if (typeof startNodeId !== "string" || !startNodeId) return allowed;
  const startEntry = chapterIndex.get(startNodeId);
  if (!startEntry?.node || Number(startEntry.node.chapter || 0) !== 5) return allowed;
  const collectActionEndings = (aid) => {
    const act = storyData?.actions?.[aid];
    if (!act) return;
    if (typeof act.triggerEnding === "string" && act.triggerEnding) allowed.add(act.triggerEnding);
    if (Array.isArray(act.conditionalVariants)) {
      act.conditionalVariants.forEach((v) => { if (typeof v?.triggerEnding === "string" && v.triggerEnding) allowed.add(v.triggerEnding); });
    }
    if (Array.isArray(act.variants)) {
      act.variants.forEach((v) => { if (typeof v?.triggerEnding === "string" && v.triggerEnding) allowed.add(v.triggerEnding); });
    }
  };
  const queue = [startNodeId];
  const visited = new Set();
  while (queue.length) {
    const nid = queue.shift();
    if (!nid || visited.has(nid)) continue;
    visited.add(nid);
    const entry = chapterIndex.get(nid);
    const node = entry?.node;
    if (!node || Number(node.chapter || 0) !== 5) continue;
    if (typeof node.triggerEnding === "string" && node.triggerEnding) allowed.add(node.triggerEnding);
    if (typeof node.addAction === "string" && node.addAction) collectActionEndings(node.addAction);
    if (typeof node.next === "string" && node.next) queue.push(node.next);
    if (Array.isArray(node.branches)) {
      node.branches.forEach((b) => { if (typeof b?.next === "string" && b.next) queue.push(b.next); });
    }
    if (Array.isArray(node.options)) {
      node.options.forEach((o) => {
        if (!o) return;
        getAllEffectiveChapterOptionCandidates(o).forEach((cand) => {
          if (typeof cand.triggerEnding === "string" && cand.triggerEnding) allowed.add(cand.triggerEnding);
          if (typeof cand.addAction === "string" && cand.addAction) collectActionEndings(cand.addAction);
          if (typeof cand.next === "string" && cand.next) queue.push(cand.next);
        });
      });
    }
  }
  return allowed;
}

const BB_HUB_SIBLING_NODES = new Set(["c4_sat_bb_solo", "c4_sat_bb_couple", "c4_sat_bb_escape"]);

function isChapterActionAllowedForState(actionId, stateObj) {
  const act = storyData?.actions?.[actionId];
  if (!act) return false;
  const doneActions = Array.isArray(stateObj?.doneActions) ? stateObj.doneActions : [];
  if (!act.repeatable && doneActions.includes(actionId)) return false;
  if (!checkConditionForState(stateObj, act.condition)) return false;
  if (!stateObj?.chapterRun) {
    // G06: Never allow Ch3-5 chapter actions (with chapterNode) when in Ch1-2 (no chapterRun)
    return !act.chapterNode;
  }
  if (stateObj.chapterRun.ending) return false;
  const runId = stateObj.chapterRun.id;
  if (!act.chapterNode) return false;
  const effectiveNodeId = (act.chapterNode === runId ? runId : null);
  if (!effectiveNodeId) return false;
  const entry = chapterIndex.get(effectiveNodeId);
  const node = entry?.node;
  if (!node) return false;
  if (node.addAction === actionId) return true;
  if (Array.isArray(node.options)) {
    const matchingOpts = node.options.filter((o) => (
      o && (o.addAction === actionId || (Array.isArray(o.conditionalVariants) && o.conditionalVariants.some((v) => v?.addAction === actionId)))
    ));
    if (!matchingOpts.length) return false;
    return matchingOpts.some((o) => {
      if (o.condition && !checkConditionForState(stateObj, o.condition, entry.charId || o.charId || null)) return false;
      const eff = resolveEffectiveChapterOption(o, stateObj);
      return eff?.addAction === actionId;
    });
  }
  return false;
}

function canStageChapterNodeProduceInput(startNodeId, stateObj) {
  const curMoney = Number(stateObj?.money ?? storyData?.initialMoney ?? 8000);
  const visited = new Set();
  let curId = startNodeId;
  while (curId && !visited.has(curId)) {
    visited.add(curId);
    const entry = chapterIndex.get(curId);
    const node = entry?.node;
    if (!node) return false;
    if (node.addAction) {
      return isChapterActionAllowedForState(node.addAction, {
        ...stateObj,
        chapterRun: { ...(stateObj?.chapterRun || {}), id: curId, ending: null }
      });
    }
    if (Array.isArray(node.options)) {
      if (entry.charId) {
        return node.options.some((o) => {
          if (!o || !checkConditionForState(stateObj, o.condition, entry.charId)) return false;
          const needed = getOptionMoneyCost(o);
          const canOverdraft = Boolean(o.allowOverdraft || o.effects?.allowOverdraft || entry.charId === "baibing");
          if (needed > 0 && curMoney < needed && !canOverdraft) return false;
          return isChapterOptionTargetValid(o, stateObj);
        });
      }
      const simState = { ...stateObj, chapterRun: { ...(stateObj?.chapterRun || {}), id: curId, ending: null } };
      return node.options.some((opt) => {
        if (!opt) return false;
        if (opt.condition && !checkConditionForState(stateObj, opt.condition, opt.charId || null)) return false;
        if (opt.charId) {
          const needed = getOptionMoneyCost(opt);
          const canOverdraft = Boolean(opt.allowOverdraft || opt.effects?.allowOverdraft || opt.charId === "baibing");
          if (needed > 0 && curMoney < needed && !canOverdraft) return false;
          return isChapterOptionTargetValid(opt, stateObj);
        }
        if (opt.addAction) {
          return isChapterActionAllowedForState(opt.addAction, simState);
        }
        return false;
      });
    }
    if (node.resolveChapter5 && typeof VN_CH35?.resolveChapter5Node === "function") {
      curId = VN_CH35.resolveChapter5Node(stateObj?.flags || {}, stateObj?.chapterRun || {});
    } else {
      curId = node.branches?.find((b) => !b?.condition || checkConditionForState(stateObj, b.condition))?.next || node.next;
    }
  }
  return false;
}

function collectExpectedChapterNodeTargets(entry) {
  const owners = new Set();
  const nexts = new Set();
  const actions = new Set();
  const endings = new Set();
  const visitedNext = new Set();
  const addNextWithPassthrough = (nid) => {
    if (typeof nid !== "string" || !nid || visitedNext.has(nid)) return;
    visitedNext.add(nid);
    nexts.add(nid);
    const targetEntry = chapterIndex.get(nid);
    const targetNode = targetEntry?.node;
    // Allow legacy saves targeting the destination directly past a 0-input branch/gate node
    if (targetNode && !targetNode.addAction && !Array.isArray(targetNode.options)) {
      if (typeof targetNode.next === "string" && targetNode.next) addNextWithPassthrough(targetNode.next);
      if (Array.isArray(targetNode.branches)) {
        targetNode.branches.forEach((b) => { if (typeof b?.next === "string" && b.next) addNextWithPassthrough(b.next); });
      }
    }
  };
  const addTarget = (obj) => {
    if (!obj || typeof obj !== "object") return;
    if (typeof obj.next === "string" && obj.next) addNextWithPassthrough(obj.next);
    if (typeof obj.addAction === "string" && obj.addAction) actions.add(obj.addAction);
    if (typeof obj.triggerEnding === "string" && obj.triggerEnding) endings.add(obj.triggerEnding);
    if (Array.isArray(obj.conditionalVariants)) {
      obj.conditionalVariants.forEach((v) => addTarget(v));
    }
  };
  const node = entry?.node;
  if (node) {
    if (typeof node.addAction === "string" && node.addAction) actions.add(node.addAction);
    if (Array.isArray(node.options)) {
      if (entry.charId) {
        owners.add(entry.charId);
        node.options.forEach((o) => addTarget(o));
      } else {
        node.options.forEach((o) => {
          if (o?.charId) owners.add(o.charId);
          addTarget(o);
        });
      }
    }
  }
  return { owners, nexts, actions, endings };
}

const LEGAL_CHAPTER_ENTRY_NODE = "c3a_fri_xt_movein";

function isLegalPreChapterTransitionOption(charId, opt, stateObj) {
  if (!opt || typeof opt !== "object") return false;
  if (opt.triggerEnding) return false;
  if (opt.addAction && storyData?.actions?.[opt.addAction]?.chapterNode) return false;
  if (charId !== "xiaotao" || opt.next !== LEGAL_CHAPTER_ENTRY_NODE) return false;
  const fl = stateObj?.flags || {};
  const xtDone = Array.isArray(stateObj?.chars?.xiaotao?.doneNodes) ? stateObj.chars.xiaotao.doneNodes : [];
  const doneActs = Array.isArray(stateObj?.doneActions) ? stateObj.doneActions : [];
  const hasCh2Evidence = Boolean(fl.ch2_day4_started) || xtDone.includes("xt_ch2_r4") || doneActs.includes("act_thursday_start") || Number(stateObj?.stage || 1) >= 4;
  return hasCh2Evidence;
}

function migratePreValidationLegacySave(saved) {
  if (!saved || typeof saved !== "object") return false;
  const run = saved.chapterRun;
  if (!run || run.ending) return false;
  // v37 saved Friday replies pointed straight to Saturday's first appointment.
  if (run.id === "c3c_fri_night_climax" && chapterIndex.has("c3c_fri_last_call")) {
    let changed = false;
    for (const [id, state] of Object.entries(saved.chars || {})) {
      if (!Array.isArray(state?.pendingOptions)) continue;
      for (const opt of state.pendingOptions) {
        if (opt?.charId === id && ["c4_sat_xt_loyalty_gate", "c4_sat_morning_hub"].includes(opt.next) && !opt.addAction && !opt.triggerEnding) {
          opt.next = "c3c_fri_last_call";
          changed = true;
        }
      }
    }
    return changed;
  }
  // H02: Explicit migration for valid v30 saves paused at c3b_mon_xt_rules with the 2 historical options targeting c3b_mon_xt_todo
  if (run.id === "c3b_mon_xt_rules" && chapterIndex.has("c3b_mon_xt_rules_home")) {
    const xt = saved.chars?.xiaotao;
    const opts = Array.isArray(xt?.pendingOptions) ? xt.pendingOptions : [];
    const isHistoricalV30RulesOpts = opts.length === 2
      && opts.every((o) => o && o.next === "c3b_mon_xt_todo" && !o.triggerEnding && !o.addAction)
      && opts.some((o) => o.setFlags?.xt_mode === "queen")
      && opts.some((o) => o.setFlags?.xt_mode === "equal");
    if (isHistoricalV30RulesOpts) {
      run.id = "c3b_mon_xt_rules_home";
      if (Array.isArray(xt.doneNodes) && !xt.doneNodes.includes("c3b_mon_xt_rules_home")) {
        xt.doneNodes.push("c3b_mon_xt_rules_home");
      }
      if (Array.isArray(saved.reachedNodes) && !saved.reachedNodes.includes("c3b_mon_xt_rules_home")) {
        saved.reachedNodes.push("c3b_mon_xt_rules_home");
      }
      return true;
    }
  }
  return false;
}

function getExpectedEndingForSettlementAction(act, stateObj) {
  if (!act) return null;
  if (Array.isArray(act.conditionalVariants) && act.conditionalVariants.length) {
    const matched = act.conditionalVariants.find((v) => !v.condition || checkConditionForState(stateObj, v.condition));
    if (matched && typeof matched.triggerEnding === "string" && matched.triggerEnding) return matched.triggerEnding;
  }
  if (typeof act.triggerEnding === "string" && act.triggerEnding) return act.triggerEnding;
  return null;
}

function validateCoreHistoryEvidence(target) {
  if (!target?.chars || typeof target.chars !== "object") return { ok: true };
  const doneActs = Array.isArray(target.doneActions) ? target.doneActions : [];
  const reached = Array.isArray(target.reachedNodes) ? target.reachedNodes : [];
  const fl = (target.flags && typeof target.flags === "object") ? target.flags : {};
  const hasMultiDayProgress = Number(target.stage || 1) >= 4
    || doneActs.length >= 2
    || reached.length > 0
    || Boolean(fl.ch2_day4_started);
  if (!hasMultiDayProgress) return { ok: true };
  const hasCharRealHistory = (st) => Boolean(st && typeof st === "object" && Array.isArray(st.history) && st.history.length > 0);
  const missingByEvidence = [];
  if ((fl.lq_overtime || fl.lq_offer_accepted) && !hasCharRealHistory(target.chars.linqing)) missingByEvidence.push("linqing");
  if ((fl.hx_cold_once || fl.hx_r3_pure || fl.ch2_pure_start || fl.pure_love_route) && !hasCharRealHistory(target.chars.hexuan)) missingByEvidence.push("hexuan");
  if ((fl.ch2_day4_started || reached.some((n) => String(n).includes("xt"))) && !hasCharRealHistory(target.chars.xiaotao)) missingByEvidence.push("xiaotao");
  if ((fl.bb_deposit_paid || fl.bb_trigger_planted) && !hasCharRealHistory(target.chars.baibing)) missingByEvidence.push("baibing");
  if (missingByEvidence.length >= 2) {
    return { ok: false, reason: `已有进度的存档缺失对应核心会话历史 (${missingByEvidence.join(", ")})` };
  }
  return { ok: true };
}

function simulateLegacyChapterLogImport(savedObj) {
  const clone = JSON.parse(JSON.stringify(savedObj));
  const names = (typeof VN_CH35 !== "undefined" && typeof VN_CH35.buildNameMap === "function")
    ? VN_CH35.buildNameMap(clone.names)
    : (clone.names || {});
  const titles = { "传媒内推对接群": "media_group", "项目一组": "work_group" };
  for (const [key, id] of Object.entries(chapterContacts)) {
    if (names[key]) titles[names[key]] = id;
  }
  for (const id of ["group_audit", "group_bb_dual"]) {
    if (storyData?.characters?.[id]?.name) titles[storyData.characters[id].name] = id;
  }
  let owner = null;
  let unattributedCount = 0;
  let importedMessageCount = 0;
  clone.chars = clone.chars && typeof clone.chars === "object" ? clone.chars : {};
  for (const m of (clone.chapterRun?.log || [])) {
    if (m.sender === "system") {
      const parts = m.text?.match(/^(.+?\d\d:\d\d) · (.+)$/);
      if (parts) {
        owner = titles[parts[2]] || null;
        if (!owner) unattributedCount += 1;
        continue;
      }
      if (m.text?.startsWith("朋友圈 · ")) {
        continue;
      }
    }
    if (!owner && m.sender === "me") {
      const first = { hx: "media_group", xt: "xiaotao", ayi: "ayi", bb: "baibing" }[clone.flags?.c4_first_response];
      if (first && typeof m.text === "string" && m.text.startsWith("先回")) {
        if (!clone.chars[first]) clone.chars[first] = { history: [] };
        if (!Array.isArray(clone.chars[first].history)) clone.chars[first].history = [];
        clone.chars[first].history.push(m);
        importedMessageCount += 1;
        continue;
      }
      unattributedCount += 1;
      continue;
    }
    if (!owner) {
      unattributedCount += 1;
      continue;
    }
    if (!clone.chars[owner]) clone.chars[owner] = { history: [] };
    if (!Array.isArray(clone.chars[owner].history)) clone.chars[owner].history = [];
    clone.chars[owner].history.push(m);
    importedMessageCount += 1;
  }
  if (clone.chapterRun) delete clone.chapterRun.log;
  return { unattributedCount, importedMessageCount, clone };
}

function validateSavedAgainstStory(saved) {
  if (!saved) return { ok: true };
  const hasLegacyChapterLog = Boolean(saved.chapterRun && Array.isArray(saved.chapterRun.log) && saved.chapterRun.log.length > 0);
  if (!hasLegacyChapterLog) {
    const histCheck = validateCoreHistoryEvidence(saved);
    if (!histCheck.ok) return histCheck;
  }
  // H03: Validate pre-chapter (!chapterRun) pendingOptions so forged cross-chapter jumps are rejected
  if (!saved.chapterRun) {
    for (const [cid, st] of Object.entries(saved.chars || {})) {
      if (!st || !Array.isArray(st.pendingOptions) || st.pendingOptions.length === 0) continue;
      for (const o of st.pendingOptions) {
        if (!o || typeof o !== "object") continue;
        if (o.triggerEnding) {
          return { ok: false, reason: `前章会话 (${cid}) 待选不允许直接触发终局 (${o.triggerEnding})` };
        }
        if (o.addAction && storyData?.actions?.[o.addAction]?.chapterNode) {
          return { ok: false, reason: `前章会话 (${cid}) 待选不允许直接指向后章待办 (${o.addAction})` };
        }
        if (o.next && (chapterIndex.has(o.next) || /^c[3-5][a-z]?_/.test(String(o.next)))) {
          if (!isLegalPreChapterTransitionOption(cid, o, saved)) {
            return { ok: false, reason: `前章会话 (${cid}) 包含非法跨章入口 (${o.next})` };
          }
        }
      }
    }
    return { ok: true };
  }
  const run = saved.chapterRun;
  if (run.ending) {
    if (!storyData?.endings?.[run.ending]) {
      return { ok: false, reason: `未知的结局编号 (${run.ending})` };
    }
    // H04: Require valid Ch5 node ID (never allow noNode even with legacy log)
    if (!run.id || !chapterIndex.has(run.id)) {
      return { ok: false, reason: `终局存档 (${run.ending}) 缺少合法的终章节点` };
    }
    const allowedEndings = getAllowedEndingsForChapterNode(run.id);
    if (!allowedEndings.has(run.ending)) {
      return { ok: false, reason: `存档结局 (${run.ending}) 与当前章节节点 (${run.id}) 不匹配` };
    }
    // H04: Verify the specific Ch5 settlement action was completed & matches the active A/B branch
    const settlementEntry = Object.entries(storyData?.actions || {}).find(([, act]) => act && act.chapterNode === run.id && (act.triggerEnding || (Array.isArray(act.conditionalVariants) && act.conditionalVariants.some((v) => v?.triggerEnding))));
    if (settlementEntry) {
      const [settlementAid, settlementAct] = settlementEntry;
      const doneActions = Array.isArray(saved.doneActions) ? saved.doneActions : [];
      if (!doneActions.includes(settlementAid)) {
        return { ok: false, reason: `终局存档 (${run.ending}) 尚未完成对应结算行动 (${settlementAid})` };
      }
      const expectedEnding = getExpectedEndingForSettlementAction(settlementAct, saved);
      if (expectedEnding && expectedEnding !== run.ending) {
        return { ok: false, reason: `终局存档 (${run.ending}) 与当前生效分支 (${expectedEnding}) 冲突` };
      }
    } else if (!hasLegacyChapterLog) {
      return { ok: false, reason: `终局存档 (${run.ending}) 所在节点 (${run.id}) 不是终局结算节点` };
    }
  }
  if (run.id && !chapterIndex.has(run.id) && !run.ending) {
    return { ok: false, reason: `未知的章节节点 (${run.id})` };
  }
  if (hasLegacyChapterLog) {
    // H06: Dry-run legacy log import on clone to verify attribution coverage & post-import integrity
    const sim = simulateLegacyChapterLogImport(saved);
    if (sim.unattributedCount > 0) {
      return { ok: false, reason: `旧版章节日志包含 ${sim.unattributedCount} 条无法归属到会话的记录` };
    }
    const postHistCheck = validateCoreHistoryEvidence(sim.clone);
    if (!postHistCheck.ok) {
      return { ok: false, reason: `旧版章节日志导入后仍缺失核心会话历史` };
    }
    const hasAnyImportedOrExistingHistory = Object.values(sim.clone.chars || {}).some((c) => c && Array.isArray(c.history) && c.history.length > 0);
    if (!hasAnyImportedOrExistingHistory) {
      return { ok: false, reason: `旧版章节日志导入后没有任何有效聊天历史` };
    }
  }
  if (!run.ending && hasLegacyChapterLog) {
    if (!run.id || !chapterIndex.has(run.id) || !canStageChapterNodeProduceInput(run.id, saved)) {
      return { ok: false, reason: `旧版章节日志对应节点 (${run.id || "空"}) 无法生成合法推进入口` };
    }
  }
  if (!run.ending && !hasLegacyChapterLog) {
    const curMoney = Number(saved.money ?? storyData?.initialMoney ?? 8000);
    const doneActions = Array.isArray(saved.doneActions) ? saved.doneActions : [];
    const entry = run.id ? chapterIndex.get(run.id) : null;
    const expected = collectExpectedChapterNodeTargets(entry);
    const charsWithOpts = Object.entries(saved.chars || {}).filter(([, st]) => Array.isArray(st?.pendingOptions) && st.pendingOptions.length > 0);
    if (charsWithOpts.length > 0) {
      for (const [cid, st] of charsWithOpts) {
        if (st.unlocked === false) {
          return { ok: false, reason: `章节待选位于未解锁会话 (${cid})，界面不可达` };
        }
        if (entry?.node) {
          if (expected.owners.size === 0) {
            return { ok: false, reason: `当前节点 (${run.id}) 不应存在阻塞待办的聊天待选 (${cid})` };
          }
          if (!expected.owners.has(cid)) {
            return { ok: false, reason: `章节待选归属会话 (${cid}) 与当前节点 (${run.id}) 不匹配` };
          }
        }
        for (const o of st.pendingOptions) {
          if (!o || typeof o !== "object") continue;
          if (o.next !== undefined && o.next !== null && (typeof o.next !== "string" || !chapterIndex.has(o.next))) {
            return { ok: false, reason: `章节待选指向不存在的节点 (${o.next})` };
          }
          if (o.addAction !== undefined && o.addAction !== null && (typeof o.addAction !== "string" || !storyData?.actions?.[o.addAction])) {
            return { ok: false, reason: `章节待选指向不存在的行动 (${o.addAction})` };
          }
          if (o.triggerEnding !== undefined && o.triggerEnding !== null && (typeof o.triggerEnding !== "string" || !storyData?.endings?.[o.triggerEnding])) {
            return { ok: false, reason: `章节待选指向不存在的结局 (${o.triggerEnding})` };
          }
          const allCandidates = getAllEffectiveChapterOptionCandidates(o);
          for (const cand of allCandidates) {
            if (!isMergedOptionTargetValid(cand)) {
              return { ok: false, reason: `会话 ${cid} 包含无有效去向的章节待选或条件变体` };
            }
            if (entry?.node && Array.isArray(entry.node.options)) {
              const effTarget = getTargetFromMergedOption(cand);
              const targetMatchesNode = effTarget && (
                (effTarget.kind === "next" && expected.nexts.has(effTarget.value))
                || (effTarget.kind === "action" && expected.actions.has(effTarget.value))
                || (effTarget.kind === "ending" && expected.endings.has(effTarget.value))
              );
              if (!targetMatchesNode) {
                return { ok: false, reason: `会话 ${cid} 的章节待选或条件变体目标与当前节点 (${run.id}) 不匹配` };
              }
            }
          }
        }
      }
      const anyActionable = charsWithOpts.some(([cid, st]) => st.unlocked !== false && st.pendingOptions.some((o) => {
        if (!o || !checkConditionForState(saved, o.condition, cid)) return false;
        const needed = getOptionMoneyCost(o);
        const canOverdraft = Boolean(o.allowOverdraft || o.effects?.allowOverdraft || cid === "baibing");
        if (needed > 0 && curMoney < needed && !canOverdraft) return false;
        if (!isChapterOptionTargetValid(o, saved)) return false;
        return true;
      }));
      if (!anyActionable) {
        return { ok: false, reason: "章节待选条件全部失效或余额不足，无可用推进入口" };
      }
    }

    const matchingActions = (saved.pendingActions || []).filter((aid) => storyData.actions?.[aid]?.chapterNode === run.id);
    const executableActions = (saved.pendingActions || []).filter((aid) => isChapterActionAllowedForState(aid, saved));
    if (matchingActions.length > 0 && executableActions.length === 0 && !canStageChapterNodeProduceInput(run.id, saved)) {
      return { ok: false, reason: "当前节点的待办行动已标记完成或条件不满足，无可用推进入口" };
    }
    if (entry?.node?.addAction && !matchingActions.includes(entry.node.addAction) && doneActions.includes(entry.node.addAction)) {
      const act = storyData.actions?.[entry.node.addAction];
      if (act && !act.repeatable) {
        return { ok: false, reason: `当前节点唯一待办 (${entry.node.addAction}) 已完成但未推进` };
      }
    }
    if (charsWithOpts.length && executableActions.length) {
      return {ok:false,reason:"同一剧情节点同时记录了已选择的待办和未完成的回复，无法确定进度"};
    }
    if (charsWithOpts.length === 0 && executableActions.length === 0 && run.id && !canStageChapterNodeProduceInput(run.id, saved)) {
      return { ok: false, reason: `当前节点 (${run.id}) 的全部可推进选项或待办均已完成或条件失效，无可用推进入口` };
    }
  }
  return { ok: true };
}

function resetGame() {
  if (staleTabLocked || checkExternalSaveConflict()) {
    return false;
  }
  const finalizeReset = () => {
    saveCorruptedLocked = false;
    corruptedSaveRaw = null;
    staleTabLocked = false;
    hasPersistedSave = false;
    lastKnownDiskRaw = null;
    localStorage.removeItem(SAVE_KEY);
    broadcastSaveSync("reset", null, 0);
    location.reload();
    return true;
  };
  if (hasWebLocks() || hasIndexedDB()) {
    withSaveLock(async () => {
      if (staleTabLocked) return false;
      if (hasIndexedDB()) {
        const cutoff = Number(pageInitStartedAt || 0);
        const txRes = await idbAtomicUpdate((meta) => {
          const idbReason = getIdbSyncConflictReason(meta, { ignorePreInitBefore: cutoff });
          if (idbReason) {
            return { action: "noop", conflictReason: idbReason };
          }
          let liveDiskRaw = null;
          try { liveDiskRaw = localStorage.getItem(SAVE_KEY); } catch {}
          if (liveDiskRaw === null) {
            if (hasPersistedSave) return { action: "noop", diskConflict: true };
          } else if (lastKnownDiskRaw !== null && liveDiskRaw !== lastKnownDiskRaw) {
            return { action: "noop", diskConflict: true };
          }
          return {
            action: "put",
            record: { currentRaw: null, runId: null, saveRevision: 0, writerTabId: TAB_INSTANCE_ID, ts: Date.now() }
          };
        });
        if (!txRes.ok && !txRes.noDb) { showToast("存档同步失败，已取消清空"); return false; }
        if (txRes.ok && txRes.decision?.conflictReason) {
          staleTabLocked = true;
          showStaleTabModal(txRes.decision.conflictReason);
          return false;
        }
        if (txRes.ok && txRes.decision?.diskConflict) {
          checkExternalSaveConflict();
          if (!staleTabLocked) {
            staleTabLocked = true;
            showStaleTabModal("检测到另一个标签页已修改本地存档，本次清空已取消。当前页面已切换为只读保护。");
          }
          return false;
        }
      } else if (checkExternalSaveConflict()) {
        return false;
      }
      return finalizeReset();
    });
    return true;
  }
  return finalizeReset();
}

// ====== 双轨时间与主题 ======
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

function getGameClockShort() {
  const parts = (gameState.gameTime || "").split(" ");
  return parts.length > 1 ? parts[parts.length - 1] : gameState.gameTime;
}

function updateGameTimeUI() {
  const ch = gameState.chapterRun?.chapter;
  if (gameTimeBadge) gameTimeBadge.textContent = Number.isFinite(ch)
    ? "第" + ch + "章 · " + gameState.gameTime : gameState.gameTime;
}

function resolveClinicDynamicText(str) {
  if (!str || (!str.includes("{{bbC") && !str.includes("{{bbNda") && !str.includes("{{bbTue"))) return str;
  const done = Number(gameState.actionCounts?.act_baibing_clinic || 0);
  const nextVisit = Math.min(4, done + 1);
  const paid = Boolean(gameState.flags?.bb_deposit_paid);
  const ndaSigned = Boolean(gameState.flags?.bb_nda_signed);
  const tueInviteLine = paid
    ? "今晚十点诊室的灯依然为你留着，按时过来拿你的 500 元确定性返现吧。"
    : "之前你尚未预缴常规疗程押金；若今晚愿意先补缴押金开启确定性训练，诊室的灯依然为你留着。";
  const inviteLine = !paid
    ? "之前你一直未预缴常规疗程押金，本周的返现打卡名额已满；下周若决定正式开启疗程，再提前和我预约吧。"
    : (done >= 3
      ? "今晚来拿回最后 500 元，顺便聊聊下一阶段更深层的放松方式。"
      : `今晚来继续第 ${nextVisit} 次常规训练并按约返还 500 元，顺便聊聊下一阶段更深层的放松方式。`);
  const ndaLine = !paid
    ? "若后续决定正式进入私人情绪管理疗程，到时需要签署一份《私人情绪管理补充保密协议》，保护你我双方的隐私边界。"
    : (done >= 3
      ? "今晚是第四次常规打卡。结束前，需要你顺手签一份《私人情绪管理补充保密协议》，保护你我双方的隐私边界。"
      : `今晚是你的第 ${nextVisit} 次常规打卡（集满 4 次可结清全部 ¥2000 预缴押金，并签署《私人情绪管理补充保密协议》）。`);
  const bookBtn = !paid
    ? "【预约周四晚诊所体验】（压力-12）"
    : (done >= 3
      ? "【预约周四晚诊所，拿回最后¥500】（压力-12，完成第一阶段锚定）"
      : `【预约周四晚诊所，返还¥500】（第 ${nextVisit}/4 次，压力-12）`);
  const ch3Summary = done >= 4
    ? "前四次的预缴押金已经全部按约返还清零了。"
    : (paid
      ? `前两章你完成了 ${done} 次常规打卡，已按约返还 ¥${done * 500}，未履约的剩余 ¥${Math.max(0, (4 - done) * 500)} 押金按约视作放弃，常规阶段到此结清。`
      : "常规观察阶段已经告一段落。");
  const ndaSignDesc = ndaSigned
    ? "右下角是他周四签的名字。"
    : "右下角的签名栏还空着，旁边压着一支未拔帽的钢笔。";
  return str
    .replaceAll("{{bbTueInviteLine}}", tueInviteLine)
    .replaceAll("{{bbClinicInviteLine}}", inviteLine)
    .replaceAll("{{bbClinicNdaLine}}", ndaLine)
    .replaceAll("{{bbClinicBookBtn}}", bookBtn)
    .replaceAll("{{bbCh3DepositSummary}}", ch3Summary)
    .replaceAll("{{bbNdaSignDesc}}", ndaSignDesc);
}

function formatTextWithTime(text = "") {
  const { periodText } = getRealTimeInfo();
  const timeStr = getGameClockShort() || getRealTimeInfo().timeStr;
  const expanded = resolveClinicDynamicText(String(text || ""));
  return VN_CH35.renderTemplate(expanded, gameState, () => timeStr)
    .replaceAll("{{realTime}}", timeStr)
    .replaceAll("{{time}}", getGameClockShort())
    .replaceAll("{{gameTime}}", gameState.gameTime)
    .replaceAll("{{period}}", periodText)
    .replaceAll("{{money}}", String(gameState.money));
}

// ====== 经济、账单与短时资金波动压力判定 ======
function checkMoneyShock() {
  const now = Date.now();
  const recent = gameState.transactions.filter(
    (tx) => tx.isReal && !tx.shocked && tx.ts && (now - tx.ts <= MONEY_SHOCK_WINDOW_MS)
  );
  if (!recent.length) return;

  const net = recent.reduce((sum, tx) => sum + (tx.type === "in" ? tx.amount : -tx.amount), 0);

  if (net <= -MONEY_SHOCK_THRESHOLD) {
    const stressAdd = Math.min(20, Math.max(6, Math.round(Math.abs(net) / 250)));
    gameState.stress = Math.min(100, gameState.stress + stressAdd);
    recent.forEach((tx) => { tx.shocked = true; });
    saveGame();
    showToast(!guideMode ? `短时支出 ¥${Math.abs(net)}，余额有点紧了` : `短时大额支出 ¥${Math.abs(net)}，经济焦虑上升（压力 +${stressAdd}）`);
    syncWorldState(true);
  } else if (net >= MONEY_SHOCK_THRESHOLD) {
    const stressSub = Math.min(18, Math.max(6, Math.round(net / 250)));
    gameState.stress = Math.max(0, gameState.stress - stressSub);
    recent.forEach((tx) => { tx.shocked = true; });
    saveGame();
    showToast(!guideMode ? `收到 ¥${net}，手头宽裕了些` : `短时大额入账 ¥${net}，心里踏实不少（压力 -${stressSub}）`);
    syncWorldState(true);
  }
}

function recordTransaction(delta, title, note = "", isReal = true, opts = {}) {
  const num = Number(delta || 0);
  if (num === 0) return;

  const allowOverdraft = Boolean(opts && opts.allowOverdraft);
  const rawNext = gameState.money + num;
  const nextMoney = (num >= 0 || allowOverdraft)
    ? rawNext
    : Math.max(Math.min(0, gameState.money), rawNext);
  const triggeredOverdraft = allowOverdraft && num < 0 && nextMoney < 0;
  gameState.money = nextMoney;

  if (triggeredOverdraft) {
    gameState.stress = Math.min(100, gameState.stress + 10);
  }

  gameState.transactions.unshift({
    id: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title,
    note: triggeredOverdraft ? (note ? `${note} · 信用卡透支` : "信用卡透支") : note,
    amount: Math.abs(num),
    type: num > 0 ? "in" : "out",
    time: gameState.gameTime,
    ts: Date.now(),
    isReal,
    overdraft: triggeredOverdraft,
    shocked: false,
    balanceAfter: gameState.money
  });
  renderWallet();
  saveGame();

  if (triggeredOverdraft) {
    showToast(!guideMode ? `信用卡透支，余额 -¥${Math.abs(gameState.money).toFixed(2)}` : `信用卡透支消费（余额 -¥${Math.abs(gameState.money).toFixed(2)}，压力 +10）`);
  }
  if (isReal) checkMoneyShock();
}

function formatMoneyText(val) {
  const n = Number(val || 0);
  return n < 0 ? `-¥${Math.abs(n).toFixed(2)}` : `¥${n.toFixed(2)}`;
}

function renderWallet() {
  walletAmountEl.textContent = formatMoneyText(gameState.money);
  walletAmountEl.classList.toggle("overdraft", gameState.money < 0);

  let totalIn = 0;
  let totalOut = 0;
  gameState.transactions.forEach((tx) => {
    if (tx.type === "in") totalIn += tx.amount;
    else totalOut += tx.amount;
  });

  walletIncomeEl.textContent = `+¥${totalIn.toFixed(2)}`;
  walletExpenseEl.textContent = `-¥${totalOut.toFixed(2)}`;

  if (!gameState.transactions.length) {
    ledgerListEl.innerHTML = `<div class="ledger-empty">暂无收支记录</div>`;
    return;
  }

  ledgerListEl.innerHTML = gameState.transactions.map((tx) => `
    <div class="ledger-item">
      <div class="ledger-left">
        <div class="ledger-title">${formatTextWithTime(tx.title)}${tx.overdraft ? '<span class="ledger-overdraft-tag">透支 +10压</span>' : ""}</div>
        <div class="ledger-meta">${formatTextWithTime(tx.time)}${tx.note ? ` · ${formatTextWithTime(tx.note)}` : ""}</div>
      </div>
      <div class="ledger-right">
        <div class="ledger-amount ${tx.type}">${tx.type === "in" ? "+" : "-"}¥${tx.amount.toFixed(2)}</div>
        <div class="ledger-balance">余额 ${formatMoneyText(tx.balanceAfter)}</div>
      </div>
    </div>
  `).join("");
}

// ====== 条件判定 ======
function checkConditionForState(stateObj, cond, charId) {
  if (!cond) return true;
  const s = stateObj || {};
  const flags = s.flags || {};
  const chars = s.chars || {};
  const doneActions = Array.isArray(s.doneActions) ? s.doneActions : [];
  if (cond.maxDepth !== undefined && (flags.bb_hypno_depth || 0) > cond.maxDepth) return false;
  if (cond.minDepth && (flags.bb_hypno_depth || 0) < cond.minDepth) return false;
  if (cond.minResentment && (flags.ayi_resentment || 0) < cond.minResentment) return false;
  const targetId = cond.charId || charId;
  const st = chars[targetId];
  const aff = st?.affection ?? 50;
  const stage = s.stage ?? 1;
  const stress = s.stress ?? 30;
  const money = s.money ?? (storyData?.initialMoney ?? 8000);
  if (cond.minStage !== undefined && stage < cond.minStage) return false;
  if (cond.minStress !== undefined && stress < cond.minStress) return false;
  if (cond.maxStress !== undefined && stress > cond.maxStress) return false;
  if (cond.minMoney !== undefined && money < cond.minMoney) return false;
  if (cond.maxMoney !== undefined && money > cond.maxMoney) return false;
  if (cond.minAffection !== undefined && aff < cond.minAffection) return false;
  if (cond.maxAffection !== undefined && aff > cond.maxAffection) return false;
  if (cond.flag && !flags[cond.flag]) return false;
  if (cond.flag2 && !flags[cond.flag2]) return false;
  if (cond.notFlag && flags[cond.notFlag]) return false;
  if (cond.notFlag2 && flags[cond.notFlag2]) return false;
  if (cond.flagEquals) {
    for (const [k, v] of Object.entries(cond.flagEquals)) {
      if (flags[k] !== v) return false;
    }
  }
  if (cond.flagNotEquals) {
    for (const [k, v] of Object.entries(cond.flagNotEquals)) {
      if (flags[k] === v) return false;
    }
  }
  if (cond.minFlag) {
    for (const [k, v] of Object.entries(cond.minFlag)) {
      if ((flags[k] || 0) < v) return false;
    }
  }
  if (cond.maxFlag) {
    for (const [k, v] of Object.entries(cond.maxFlag)) {
      if ((flags[k] || 0) > v) return false;
    }
  }
  if (cond.compareFlags) {
    const l = flags[cond.compareFlags.left] || 0;
    const r = flags[cond.compareFlags.right] || 0;
    const op = cond.compareFlags.op;
    if (op === ">" && !(l > r)) return false;
    if (op === ">=" && !(l >= r)) return false;
    if (op === "<" && !(l < r)) return false;
    if (op === "<=" && !(l <= r)) return false;
    if (op === "==" && !(l === r)) return false;
  }
  if (cond.minCh2Day !== undefined) {
    let curDay = 1;
    if (s.chapterRun) {
      curDay = 99;
    } else {
      if (doneActions.includes("act_thursday_start")) curDay = 4;
      else if (doneActions.includes("act_wednesday_start")) curDay = 3;
      else if (doneActions.includes("act_tuesday_start")) curDay = 2;
      else if (doneActions.includes("act_monday_lunch") || doneActions.includes("act_monday_pure")) curDay = 1;
      const gt = String(s.gameTime || "");
      if (gt.startsWith("周四")) curDay = Math.max(curDay, 4);
      else if (gt.startsWith("周三")) curDay = Math.max(curDay, 3);
      else if (gt.startsWith("周二")) curDay = Math.max(curDay, 2);
    }
    if (curDay < cond.minCh2Day) return false;
  }
  if (cond.minTimeline !== undefined && (s.timelineRank || 0) < cond.minTimeline) return false;
  if (Array.isArray(cond.reachedAnyNode) && cond.reachedAnyNode.length) {
    const reached = s.reachedNodes || [];
    if (!cond.reachedAnyNode.some((nid) => reached.includes(nid))) return false;
  }
  if (cond.endingEquals && s.chapterRun?.ending !== cond.endingEquals) return false;
  if (Array.isArray(cond.endingIn) && !cond.endingIn.includes(s.chapterRun?.ending)) return false;
  if (cond.doneNode && !st?.doneNodes?.includes(cond.doneNode)) return false;
  if (cond.doneAction && !doneActions.includes(cond.doneAction)) return false;
  return true;
}

function checkCondition(cond, charId) {
  return checkConditionForState(gameState, cond, charId);
}

function getTransferIdempotencyKey(charId, itemOrInfo = {}) {
  const amt = Number(itemOrInfo.amount || 0);
  const note = String(itemOrInfo.note || "");
  if (charId === "linqing" && amt === 800 && (itemOrInfo.nodeId === "lq_01_overtime" || /加班|辛苦费/.test(note))) {
    return "transfer_linqing_lq_01_overtime_800";
  }
  return `transfer_${charId}_${itemOrInfo.nodeId || "legacy"}_${amt}_${note}`;
}

function hasTransferReceipt(charId, nodeId, amount, note = "") {
  const amt = Number(amount || 0);
  const key = getTransferIdempotencyKey(charId, { nodeId, amount: amt, note });
  if (gameState.receiptKeys?.[key]) return true;
  if (charId === "linqing" && amt === 800 && (nodeId === "lq_01_overtime" || !nodeId || /加班|辛苦费/.test(note || ""))) {
    const inTx = (gameState.transactions || []).some(
      (tx) => (tx.type === "in" || !tx.type) && Number(tx.amount) === 800 && /加班|辛苦费|转账/.test(`${tx.title || ""}${tx.note || ""}`)
    );
    if (inTx) return true;
    const inHist = (gameState.chars?.linqing?.history || []).some(
      (h) => h && h.type === "transfer" && !h.voided && h.accepted && Number(h.amount) === 800
    );
    if (inHist) return true;
  }
  return false;
}

function formatSavedText(str) {
  if (!str || typeof str !== "string") return "";
  return typeof VN_CH35 !== "undefined" && typeof VN_CH35.renderTemplate === "function"
    ? VN_CH35.renderTemplate(str, gameState)
    : str;
}

function getChapterNodeTimelineRank(nodeId) {
  if (!nodeId || typeof nodeId !== "string") return 0;
  if (nodeId.startsWith("c3a_fri")) return 10;
  if (nodeId.startsWith("c3a_sat")) return 20;
  if (nodeId.startsWith("c3a_sun")) return 30;
  if (nodeId.startsWith("c3b_mon")) return 40;
  if (nodeId.startsWith("c3b_tue")) return 50;
  if (nodeId.startsWith("c3b_wed")) return 60;
  if (nodeId.startsWith("c3c_thu_xt")) return 71;
  if (nodeId.startsWith("c3c_thu")) return 70;
  if (nodeId.startsWith("c3c_fri")) return 80;
  if (nodeId.startsWith("c4_sat_bb_escape") || nodeId.startsWith("c4_sat_bb_solo")) return 95;
  if (nodeId.startsWith("c4_sat_pure")) return 94;
  if (nodeId.startsWith("c4_sat_resort")) return 93;
  if (nodeId.startsWith("c4_sat_ayi")) return 92;
  if (nodeId.startsWith("c4_sat_balcony") || nodeId === "c4_sat_evening_gate") return 96;
  if (nodeId.startsWith("c4_sun_")) return 97;
  if (nodeId.startsWith("c4_sat")) return 90;
  if (nodeId.startsWith("c4_mon") || nodeId.startsWith("c4_hearing") || nodeId === "c4_route_resolver") return 100;
  if (nodeId.startsWith("c5_")) return 110;
  return 0;
}

function parseCh35StoryTimeToMinutes(timeStr, chapterHint = 3) {
  if (!timeStr || typeof timeStr !== "string") return null;
  const m = timeStr.match(/(次周[一二三四五六日]|周[一二三四五六日])\s*(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const dayLabel = m[1];
  const hh = parseInt(m[2], 10);
  const mm = parseInt(m[3], 10);
  let dayIdx = null;
  if (dayLabel === "次周一") dayIdx = 3;
  else if (dayLabel === "次周二") dayIdx = 4;
  else if (dayLabel === "次周三") dayIdx = 5;
  else if (dayLabel === "次周四") dayIdx = 6;
  else if (dayLabel === "次周五") dayIdx = 7;
  else if (dayLabel === "周五") dayIdx = 0;
  else if (dayLabel === "周六") dayIdx = chapterHint >= 4 ? 8 : 1;
  else if (dayLabel === "周日") dayIdx = chapterHint >= 4 ? 9 : 2;
  else if (dayLabel === "周一") dayIdx = 10;
  if (dayIdx === null) return null;
  return dayIdx * 1440 + hh * 60 + mm;
}

function getCurrentCh35TimeMinutes() {
  const rank = gameState.timelineRank || 0;
  const ch = Number.isFinite(gameState.chapterRun?.chapter)
    ? gameState.chapterRun.chapter
    : (rank >= 110 ? 5 : (rank >= 90 ? 4 : 3));
  return parseCh35StoryTimeToMinutes(gameState.gameTime, ch);
}

function parseCh12StoryTimeToMinutes(timeStr) {
  if (!timeStr || typeof timeStr !== "string") return null;
  const m = timeStr.match(/(周[一二三四五六日])\s*(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const dayMap = { "周五": 0, "周六": 1, "周日": 2, "周一": 3, "周二": 4, "周三": 5, "周四": 6 };
  const dayIdx = dayMap[m[1]];
  if (dayIdx === undefined) return null;
  return dayIdx * 1440 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10);
}

function isMomentUnlocked(post, charId) {
  if (!post) return false;
  if (!post.condition) return true;
  if (!checkCondition(post.condition, charId)) return false;
  // V08: Post-ending epilogue moments bound to endingEquals or endingIn unlock as soon as that ending is reached
  const matchesEnding = Boolean(
    (post.condition.endingEquals && gameState.chapterRun?.ending === post.condition.endingEquals) ||
    (Array.isArray(post.condition.endingIn) && post.condition.endingIn.includes(gameState.chapterRun?.ending))
  );
  if (matchesEnding) return true;
  // F5 / V18: Enforce exact Ch3-5 week/day/minute gating
  if (post.condition.minTimeline !== undefined && post.time) {
    const postChapterHint = post.condition.minTimeline >= 90 ? 4 : 3;
    const postMin = parseCh35StoryTimeToMinutes(post.time, postChapterHint);
    const curMin = getCurrentCh35TimeMinutes();
    if (postMin !== null && curMin !== null && curMin < postMin) {
      return false;
    }
  }
  // V18 & C06: Enforce Ch1 & Ch2 intra-day story clock gating for all conditioned moments when still in Ch1-2
  if (!gameState.chapterRun && post.condition && post.condition.minTimeline === undefined && post.time) {
    const postMin = parseCh12StoryTimeToMinutes(post.time);
    const curMin = parseCh12StoryTimeToMinutes(gameState.gameTime);
    if (postMin !== null && curMin !== null && curMin < postMin) {
      return false;
    }
  }
  return true;
}

function refreshCurrentChapterHubActions(opts = {}) {
  const commitSave = opts.commitSave !== false;
  const showToasts = opts.showToasts !== false;
  const run = gameState.chapterRun;
  if (!run?.id || run.ending) return [];
  const entry = chapterIndex.get(run.id);
  if (!entry || entry.charId || !Array.isArray(entry.node?.options)) return [];
  const addedIds = [];
  for (const opt of entry.node.options) {
    if (opt.addAction && !opt.charId && isChapterActionAllowedForState(opt.addAction,gameState)) {
      if (!gameState.pendingActions.includes(opt.addAction)) {
        addPendingAction(opt.addAction, { commitSave: false, showToasts });
        addedIds.push(opt.addAction);
      }
    }
  }
  if (addedIds.length && commitSave) saveGame();
  return addedIds;
}

function syncWorldState(notify = true) {
  syncUnlockedChats(notify);
  syncUnlockedMoments(notify);
  refreshCurrentChapterHubActions();
  renderActionBar();
  flushAllTriggers();
}

// ====== 待办行动栏与全屏演出层（支持自定义按钮文案、多次轮换与返现） ======
function addPendingAction(actionId, opts = {}) {
  const commitSave = opts.commitSave !== false;
  const showToasts = opts.showToasts !== false;
  const act = storyData.actions?.[actionId];
  if (!actionId || !act) return;
  if (gameState.pendingActions.includes(actionId)) return;
  if (!act.repeatable && gameState.doneActions.includes(actionId)) return;

  gameState.pendingActions.push(actionId);
  if (commitSave) saveGame();
  if (!inChapterUpdate && showToasts) {
    renderActionBar();
    showToast(`新增待办：${readingTitle(act)}`);
  }
}

function isChapterTransitionOption(opt) {
  return Boolean(opt && opt.next && (chapterIndex.has(opt.next) || /^c[3-5][a-z]?_/.test(opt.next)));
}

function isOnlyChapterTransitionOptions(st) {
  if (!st || !Array.isArray(st.pendingOptions) || !st.pendingOptions.length) return false;
  return st.pendingOptions.every((opt) => isChapterTransitionOption(opt));
}

function getBlockingChatForActionBar(excludeCharId = null, opts = {}) {
  const ignoreChapterTransition = Boolean(opts.ignoreChapterTransition);
  for (const [id, st] of Object.entries(gameState.chars || {})) {
    if (!st || !st.unlocked || id === excludeCharId) continue;
    const cfg = storyData.characters?.[id];
    if (!cfg) continue;
    const name = formatTextWithTime(cfg.name || id);
    if (st.playing) return { id, name, kind: "playing", shortTag: "输入中", reason: "正在输入消息" };
    const skipChapterTrans = ignoreChapterTransition && !gameState.chapterRun && isOnlyChapterTransitionOptions(st);
    if ((st.unread || 0) > 0 && st.history && st.history.length > 0) {
      if (!skipChapterTrans) return { id, name, kind: "unread", shortTag: "待读", reason: "有未读消息" };
    }
    if (st.pendingOptions && st.pendingOptions.length > 0) {
      if (skipChapterTrans) continue;
      return { id, name, kind: "pending", shortTag: "待回复", reason: "有未选分支" };
    }
  }
  return null;
}

function highlightBlockingChat(charId) {
  if (!charId || typeof chatListEl === "undefined" || !chatListEl) return;
  const el = chatListEl.querySelector(`.chat-item[data-char-id="${charId}"]`);
  if (!el) return;
  if (typeof el.scrollIntoView === "function") {
    try { el.scrollIntoView({ behavior: "smooth", block: "center" }); } catch {}
  }
  el.classList.remove("blocker-highlight");
  void el.offsetWidth;
  el.classList.add("blocker-highlight");
  setTimeout(() => el.classList.remove("blocker-highlight"), 3200);
}

function afterwordFor(ending) {
  const end = storyData.endings?.[ending];
  return gameState.flags.hx_alternate_end && end?.alternate?.epilogue || end?.epilogue;
}

// Afterwords use the same atomic write and history delivery as a chapter choice.
// A detached button from an earlier page cannot advance a second time.
function afterwordIndex(run) {
  return Number.isInteger(run?.afterDay) && run.afterDay >= 0 && run.afterDay <= 3 ? run.afterDay : 0;
}
async function advanceAfterword(ending, index) {
  const run = gameState.chapterRun;
  if (!gameReady || staleTabLocked || saveCorruptedLocked || chapterCommitInFlight ||
      !ending || run?.ending !== ending || index !== afterwordIndex(run)) return false;
  const row = afterwordFor(ending)?.[index];
  if (!row || !storyData.characters[row.charId]) return false;
  const ok = await updateChapter(() => {
    run.endingModalDismissed = true;
    run.afterDay = index + 1;
    if (index === 1) gameState.flags.after_month = true;
    gameState.gameTime = row.time;
    deliverMessages(row.charId,[{sender:row.charId === "family_group" ? "mom" : row.charId, text:row.text}]);
  });
  if (ok && !staleTabLocked && !activeCharId) openChat(row.charId);
  return ok;
}

function readingTitle(act) {
  const title = formatTextWithTime(guideMode ? act.title : act.readingTitle || act.title);
  if (act.chapterNode !== "c4_sat_morning_hub") return title;
  const required = chapterIndex.get(act.next)?.node?.addAction;
  const cost = required && getOptionMoneyCost(storyData.actions[required]);
  return cost ? title + " · ¥" + cost.toLocaleString("en-US") : title;
}

function renderActionBar() {
  const visible = gameState.pendingActions.filter((id) => isChapterActionAllowedForState(id, gameState));

  if (!visible.length) {
    if (gameState.chapterRun?.ending) {
      actionBarEl.classList.remove("hidden");
      const ending = gameState.chapterRun.ending;
      const index = afterwordIndex(gameState.chapterRun);
      const row = afterwordFor(ending)?.[index];
      actionBarEl.innerHTML = `
        <div class="action-card afterword-card">
          <div class="action-info">
            <div class="action-title">${row ? "后日谈 · " + row.time : "后日谈 · 完"}</div>
            <div class="action-meta">${row ? "第 " + (index + 1) + " 封消息" : "聊天与朋友圈已保留"}</div>
          </div>
          <button class="action-go-btn archive-btn" id="reopenEndingBtn">结局档案</button>
          ${row ? '<button class="action-go-btn" id="nextAfterword">查看消息</button>' : ''}
        </div>`;
      const next = row && document.getElementById("nextAfterword");
      if (next) next.onclick = () => advanceAfterword(ending, index);
      const reopenBtn = document.getElementById("reopenEndingBtn");
      if (reopenBtn) reopenBtn.onclick = () => showChapterEnding();
      return;
    }
    actionBarEl.classList.add("hidden");
    actionBarEl.innerHTML = "";
    return;
  }

  const blocker = getBlockingChatForActionBar(null, { ignoreChapterTransition: true });
  actionBarEl.classList.remove("hidden");
  actionBarEl.innerHTML = visible.map((id) => {
    const act = storyData.actions[id];
    const fullLabel = resolveDynamicEndingHintLabel(act.btnText || "赴约", gameState);
    const label = formatTextWithTime(guideMode ? fullLabel : fullLabel.replace(/\s*【确定结局.*$/, ""));
    const lockedCls = blocker ? " locked" : "";
    const btnText = blocker ? `🔒 ${label}` : label;
    return `
      <div class="action-card">
        <div class="action-info">
          <div class="action-title">${readingTitle(act)}</div>
          <div class="action-meta">${act.timeLabel || ""}${act.location ? ` · ${act.location}` : ""}${id === "act_xiaotao_massage" && (gameState.flags.xt_massage_credits || 0) > 1 ? ` · 剩余 ${gameState.flags.xt_massage_credits} 次已付预约` : ""}${id === "act_baibing_clinic" && (gameState.flags.bb_clinic_credits || 0) > 1 ? ` · 剩余 ${gameState.flags.bb_clinic_credits} 次已预约` : ""}${blocker ? ` · ${blocker.shortTag || "待处理"}「${blocker.name}」` : ""}</div>
        </div>
        <button class="action-go-btn${lockedCls}" data-action-id="${id}">${btnText}</button>
      </div>
    `;
  }).join("");

  actionBarEl.querySelectorAll(".action-go-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const curBlocker = getBlockingChatForActionBar(null, { ignoreChapterTransition: true });
      if (curBlocker) {
        btn.classList.remove("shake");
        void btn.offsetWidth;
        btn.classList.add("shake");
        showToast(`请先前往「${curBlocker.name}」${curBlocker.shortTag || "处理"}（${curBlocker.reason}）`);
        highlightBlockingChat(curBlocker.id);
        return;
      }
      startCutscene(btn.dataset.actionId);
    });
  });
}

// ====== Stage Presentation Layer (STAGE_PRESENTATION_SPEC) ======
function splitTextToScreens(rawText, maxChars = 120) {
  const text = String(rawText || "").trim();
  if (!text || text.length <= maxChars) return [text];
  const chunks = [];
  let rest = text;
  while (rest.length > maxChars) {
    let cut = -1;
    const windowStr = rest.slice(0, maxChars);
    for (let i = windowStr.length - 1; i >= Math.floor(maxChars * 0.45); i--) {
      if ("。！？…」；\n".includes(windowStr[i])) {
        cut = i + 1;
        break;
      }
    }
    if (cut < 0) {
      for (let i = windowStr.length - 1; i >= Math.floor(maxChars * 0.5); i--) {
        if ("，、 ".includes(windowStr[i])) {
          cut = i + 1;
          break;
        }
      }
    }
    if (cut < 0) cut = maxChars;
    const openIdx = rest.slice(0, cut).lastIndexOf("{{");
    const closeIdx = rest.slice(0, cut).lastIndexOf("}}");
    if (openIdx > closeIdx) cut = openIdx > 0 ? openIdx : rest.indexOf("}}", openIdx) + 2;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks.filter(Boolean);
}

function clearStageTimers() {
  if (stageTimers.intro) { clearTimeout(stageTimers.intro); stageTimers.intro = null; }
  if (stageTimers.override) { clearInterval(stageTimers.override); stageTimers.override = null; }
  if (stageTimers.recorder) { clearInterval(stageTimers.recorder); stageTimers.recorder = null; }
  if (stageTimers.notif) { clearTimeout(stageTimers.notif); stageTimers.notif = null; }
}

const chapterMedia = new Set(["media/avatar_aunt.png", "media/avatar_ayi.png", "media/avatar_baibing.png", "media/avatar_group_audit.png", "media/avatar_group_bb_dual.png", "media/avatar_group_family.png", "media/avatar_group_media.png", "media/avatar_group_therapy.png", "media/avatar_group_work.png", "media/avatar_hexuan.png", "media/avatar_linqing.png", "media/avatar_mom.png", "media/avatar_player.png", "media/avatar_xiaotao.png", "media/avatar_xiaowang.png", "media/ayi_audit_draft.jpg", "media/ayi_bar_vent.jpg", "media/ayi_boss_record.mp3", "media/ayi_counter_evidence_ss.jpg", "media/ayi_end08_exposed_ss.jpg", "media/ayi_end_door.jpg", "media/ayi_end_trash.jpg", "media/ayi_recall_rebate_ss.jpg", "media/ayi_record_28s_phone.jpg", "media/ayi_report_pack.jpg", "media/ayi_sat_ootd.jpg", "media/ayi_sat_outing.jpg", "media/ayi_self_audit_backup.jpg", "media/ayi_warn_moments_ss.jpg", "media/bb_4c_clinic_entrance.jpg", "media/bb_clinic_afterhours.jpg", "media/bb_clinic_card.jpg", "media/bb_end01a_tribute_tray.jpg", "media/bb_end01b_warm_care.jpg", "media/bb_end_dualchair.jpg", "media/bb_end_tray.jpg", "media/bb_fri_invite.mp3", "media/bb_nda_scan.jpg", "media/bb_tea_incense.jpg", "media/bb_tribute_envelope.jpg", "media/bb_tribute_receipt_3b.jpg", "media/bb_trigger_01.mp3", "media/boss_dinner_invite.jpg", "media/boss_dm_pure_ss.jpg", "media/boss_end_dinner.jpg", "media/boss_expense_proof.jpg", "media/boss_leak_pyq.jpg", "media/cam_ayi_backup_night_f1.webp", "media/cam_ayi_bar.mp4", "media/cam_ayi_bar2_f1.webp", "media/cam_ayi_bar_corridor_f1.webp", "media/cam_ayi_fri_burst_f1.webp", "media/cam_ayi_office_night_f1.webp", "media/cam_ayi_pantry_f1.webp", "media/cam_ayi_sat_outing_f1.webp", "media/cam_bb_3b_night_f1.webp", "media/cam_bb_4a_regress.mp4", "media/cam_bb_4a_regress_f1.webp", "media/cam_bb_4a_tribute.mp4", "media/cam_bb_4a_tribute_f1.webp", "media/cam_bb_4b_arrive_f1.webp", "media/cam_bb_4c_escape_f1.webp", "media/cam_bb_ch2_nda_f1.webp", "media/cam_bb_couple1_f1.webp", "media/cam_bb_deep1_f1.webp", "media/cam_bb_deep2_f1.webp", "media/cam_bb_s1.mp4", "media/cam_bb_s2.mp4", "media/cam_bb_s3.mp4", "media/cam_bb_s4.mp4", "media/cam_bb_solo_lock_f1.webp", "media/cam_end_ayi_06a.mp4", "media/cam_end_ayi_06a_f1.webp", "media/cam_end_ayi_06b.mp4", "media/cam_end_ayi_06b_f1.webp", "media/cam_end_ayi_07_f1.webp", "media/cam_end_ayi_08_f1.webp", "media/cam_end_ayi_office_f1.webp", "media/cam_end_bb_couple_f1.webp", "media/cam_end_bb_couple_pure_f1.webp", "media/cam_end_bb_couple_yield_f1.webp", "media/cam_end_bb_regress.mp4", "media/cam_end_bb_regress_f1.webp", "media/cam_end_bb_solo_f1.webp", "media/cam_end_bb_tribute_f1.webp", "media/cam_end_pure_love_f1.webp", "media/cam_end_xt_queen.mp4", "media/cam_end_yield_f1.webp", "media/cam_hx_cafe_f1.webp", "media/cam_hx_car_f1.webp", "media/cam_lunch_reunion.mp4", "media/cam_resort_corridor_f1.webp", "media/cam_resort_corridor_pure_f1.webp", "media/cam_xt_3a_bedroom_f1.webp", "media/cam_xt_4a_loyalty.mp4", "media/cam_xt_dragon.mp4", "media/cam_xt_foot.mp4", "media/cam_xt_living1.mp4", "media/cam_xt_living2.mp4", "media/cam_xt_movein_f1.webp", "media/cam_xt_oil.mp4", "media/cam_xt_thai.mp4", "media/cg_hexuan_pure.jpg", "media/cg_r01_xt_first_night.webp", "media/cg_r02_xt_thursday_carpet.webp", "media/cg_r02b_xt_first_address.webp", "media/cg_r03_ayi_office_noon.webp", "media/cg_r04_xt_living_lamp.webp", "media/cg_r04b_xt_phone_handover.webp", "media/cg_r05_gf_third_bowl.webp", "media/cg_r06_gf_home_after_win.webp", "media/cg_r07_gf_two_cm.webp", "media/cg_r08_ayi_office_celebration.webp", "media/cg_s01_xt_waiting.webp", "media/cg_work_thu.jpg", "media/cg_work_tue.jpg", "media/cg_work_wed.jpg", "media/cover_ayi.jpg", "media/cover_baibing.jpg", "media/cover_global.jpg", "media/cover_hexuan.jpg", "media/cover_linqing.jpg", "media/cover_xiaotao.jpg", "media/gf_end_block.jpg", "media/gf_end_cheer.mp3", "media/gf_end_pen.jpg", "media/gf_sat_migraine.jpg", "media/gf_sick_leave_ss.jpg", "media/hx_interview_mirror.jpg", "media/moments_ay_ally_bar.jpg", "media/moments_ay_ch1.jpg", "media/moments_ay_ch2.jpg", "media/moments_ay_loyal.jpg", "media/moments_ay_m1.jpg", "media/moments_ay_sat_outing.jpg", "media/moments_ay_warning.jpg", "media/moments_bb_ch1.jpg", "media/moments_bb_ch3a.jpg", "media/moments_bb_ch4_closed.jpg", "media/moments_bb_control_group.jpg", "media/moments_bb_m1.jpg", "media/moments_bb_migratory.jpg", "media/moments_hx_ch2.jpg", "media/moments_hx_end05.jpg", "media/moments_hx_end07.jpg", "media/moments_hx_m1.jpg", "media/moments_hx_meet.jpg", "media/moments_lq_ch2.jpg", "media/moments_lq_m1.jpg", "media/moments_xt_ch1.jpg", "media/moments_xt_ch2.jpg", "media/moments_xt_m1.jpg", "media/stickers/ayi_eye_roll.png", "media/stickers/ayi_side_eye.png", "media/stickers/ayi_smirk.png", "media/stickers/ayi_toast.png", "media/stickers/bb_hush.png", "media/stickers/bb_nod.png", "media/stickers/bb_push_glasses.png", "media/stickers/bb_tea.png", "media/stickers/boss_01.png", "media/stickers/boss_02.png", "media/stickers/boss_03.png", "media/stickers/boss_04.png", "media/stickers/cold_01.png", "media/stickers/cold_02.png", "media/stickers/cold_03.png", "media/stickers/cute_01.png", "media/stickers/cute_02.png", "media/stickers/cute_03.png", "media/stickers/cute_04.png", "media/stickers/cute_05.png", "media/stickers/dom_01.png", "media/stickers/dom_02.png", "media/stickers/dom_03.png", "media/stickers/dom_04.png", "media/stickers/dom_05.png", "media/stickers/funny_01.png", "media/stickers/funny_02.png", "media/stickers/funny_03.png", "media/stickers/funny_04.png", "media/stickers/funny_05.png", "media/stickers/grp_family_hug.png", "media/stickers/grp_family_rose.png", "media/stickers/grp_react_shock.png", "media/stickers/grp_work_ok.png", "media/stickers/grp_work_panic.png", "media/stickers/hx_cheer.png", "media/stickers/hx_happy.png", "media/stickers/hx_pout.png", "media/stickers/hx_sus.png", "media/stickers/hx_wronged.png", "media/stickers/lq_angry.png", "media/stickers/lq_smirk.png", "media/stickers/lq_tea.png", "media/stickers/lq_thumb.png", "media/stickers/mom_01.png", "media/stickers/mom_02.png", "media/stickers/mom_03.png", "media/stickers/work_01.png", "media/stickers/work_02.png", "media/stickers/work_03.png", "media/stickers/work_04.png", "media/stickers/xt_laugh.png", "media/stickers/xt_pout.png", "media/stickers/xt_smug.png", "media/stickers/xt_taunt.png", "media/voice_ayi_ch2_fwb.mp3", "media/voice_bb_ch1_followup.mp3", "media/voice_xt_3a_movein.mp3", "media/voice_xt_3a_queen_morning.mp3", "media/voice_xt_ch1_after.mp3", "media/voice_xt_ch1_invite.mp3", "media/work_audit_notice_ss.jpg", "media/xt_boss_chat_ss.jpg", "media/xt_end_heels.jpg", "media/xt_end_v1.mp3", "media/xt_luggage.jpg", "media/xt_moments_movein.jpg", "media/xt_resort_invite.jpg", "media/xt_spa_room.jpg"]);

function resolveMediaSrc(src) {
  if (!src || typeof src !== "string") return undefined;
  return chapterMedia.has(src) ? src : undefined;
}

const AudioManager = (() => {
  let stageFadeTimer = null;
  let stageFadingAudio = null;
  let sfxAudio = null;

  function stopVoice() {
    const prevOnStop = activeVoice.onStop;
    if (activeVoice.audio) {
      activeVoice.audio.pause();
      try { activeVoice.audio.currentTime = 0; } catch {}
    }
    if (activeVoice.timer) clearTimeout(activeVoice.timer);
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    if (activeVoice.bubbleEl) activeVoice.bubbleEl.classList.remove("playing");
    activeVoice = { audio: null, timer: null, bubbleEl: null, onStop: null };
    if (typeof prevOnStop === "function") {
      try { prevOnStop(); } catch {}
    }
  }

  function stopSfx() {
    if (!sfxAudio) return;
    const a = sfxAudio;
    sfxAudio = null;
    a.pause();
    try { a.currentTime = 0; } catch {}
  }

  function stopStage(fadeMs = 0) {
    if (stageFadeTimer) {
      clearInterval(stageFadeTimer);
      stageFadeTimer = null;
      if (stageFadingAudio) {
        stageFadingAudio.pause();
        try { stageFadingAudio.currentTime = 0; stageFadingAudio.volume = 1; } catch {}
        stageFadingAudio = null;
      }
    }
    if (!stageTimers.voice) return;
    const a = stageTimers.voice;
    stageTimers.voice = null;
    if (fadeMs > 0 && !a.paused) {
      const totalSteps = Math.max(1, Math.round(fadeMs / 40));
      let left = totalSteps;
      const startVol = Number.isFinite(a.volume) ? a.volume : 1;
      stageFadingAudio = a;
      stageFadeTimer = setInterval(() => {
        left -= 1;
        if (left > 0) {
          try { a.volume = Math.max(0, startVol * (left / totalSteps)); } catch {}
        } else {
          clearInterval(stageFadeTimer);
          stageFadeTimer = null;
          stageFadingAudio = null;
          a.pause();
          try { a.currentTime = 0; a.volume = 1; } catch {}
        }
      }, 40);
    } else {
      a.pause();
      try { a.currentTime = 0; } catch {}
    }
  }

  function stopNonCam(fadeMs = 0) {
    stopVoice();
    stopSfx();
    stopStage(fadeMs);
  }

  function stopAll(fadeMs = 0) {
    stopNonCam(fadeMs);
    if (typeof VN_CH35 !== "undefined" && typeof VN_CH35.stopCamMedia === "function") {
      VN_CH35.stopCamMedia(fadeMs);
    }
  }

  function playStage(src) {
    const resolved = resolveMediaSrc(src);
    if (!resolved) return;
    stopVoice();
    stopSfx();
    stopStage(0);
    if (typeof VN_CH35 !== "undefined" && typeof VN_CH35.stopCamMedia === "function") {
      VN_CH35.stopCamMedia(0);
    }
    const a = new Audio(resolved);
    stageTimers.voice = a;
    a.addEventListener("ended", () => {
      if (stageTimers.voice === a) stageTimers.voice = null;
    });
    a.play().catch(() => {});
  }

  function playSfx(src) {
    const resolved = resolveMediaSrc(src);
    if (!resolved) return;
    stopVoice();
    stopSfx();
    const a = new Audio(resolved);
    sfxAudio = a;
    a.addEventListener("ended", () => {
      if (sfxAudio === a) sfxAudio = null;
    });
    a.play().catch(() => {});
  }

  function playVoice({ src, bubbleEl, duration = 5, transcript = "", onStop = null }) {
    if (activeVoice.bubbleEl === bubbleEl) { stopVoice(); return; }
    stopAll(0);
    if (bubbleEl && bubbleEl.classList) bubbleEl.classList.add("playing");

    const fallbackSpeak = () => {
      if (transcript && "speechSynthesis" in window) {
        const utter = new SpeechSynthesisUtterance(formatTextWithTime(transcript));
        utter.lang = "zh-CN";
        utter.onend = stopVoice;
        utter.onerror = stopVoice;
        activeVoice = { audio: null, timer: setTimeout(stopVoice, Math.max(duration * 1000 + 2000, 5000)), bubbleEl, onStop };
        window.speechSynthesis.speak(utter);
      } else {
        activeVoice = { audio: null, timer: setTimeout(stopVoice, duration * 1000), bubbleEl, onStop };
      }
    };

    const resolved = resolveMediaSrc(src);
    if (resolved) {
      const audio = new Audio(resolved);
      activeVoice = { audio, timer: null, bubbleEl, onStop };
      audio.addEventListener("ended", stopVoice);
      audio.play().catch(fallbackSpeak);
    } else {
      fallbackSpeak();
    }
  }

  return { playVoice, stopVoice, playStage, stopStage, playSfx, stopSfx, stopNonCam, stopAll };
})();
window.AudioManager = AudioManager;

function stopStageVoice(fadeMs = 0) {
  AudioManager.stopStage(fadeMs);
}

function normalizeCutsceneSteps(act) {
  const defaultMode = act.stageMode || (act.mode === "cctv" ? "cctv" : "pov");
  const rawList = Array.isArray(act.steps) && act.steps.length
    ? act.steps
    : (act.lines || []).map((ln, i) => ({
        id: `l${i + 1}`,
        speaker: ln.speaker === "旁白" ? "" : (ln.speaker || ""),
        text: ln.text || "",
        condition: ln.condition,
        effect: ln.effect || (i === 0 ? act.defaultEffect : undefined),
        notif: ln.notif,
        media: ln.media,
        voice: ln.voice
      }));

  const normalized = [];
  let inheritedMode = defaultMode;
  let inheritedVariant = act.phoneVariant || null;
  let inheritedMedia = null;

  for (const raw of rawList) {
    if (raw.condition && !checkCondition(raw.condition)) continue;
    const stepMode = raw.stageMode || inheritedMode;
    const phoneVariant = raw.phoneVariant || (stepMode === "phone_ui" ? (inheritedVariant || "recorder") : null);
    inheritedMode = stepMode;
    if (phoneVariant) inheritedVariant = phoneVariant;
    if (raw.media) inheritedMedia = raw.media;

    const pieces = splitTextToScreens(raw.text || "", 120);
    pieces.forEach((piece, idx) => {
      const isLast = idx === pieces.length - 1;
      normalized.push({
        ...raw,
        id: idx === 0 ? (raw.id || `s_${normalized.length}`) : `${raw.id || "s"}_p${idx}`,
        stageMode: stepMode,
        phoneVariant,
        media: idx === 0 ? (raw.media || inheritedMedia) : inheritedMedia,
        voice: idx === 0 ? raw.voice : undefined,
        text: piece,
        choices: isLast ? raw.choices : undefined,
        overrideChoices: isLast ? raw.overrideChoices : undefined,
        end: isLast ? raw.end : undefined
      });
    });
  }
  return normalized;
}

function renderStagePhoneUi(step, act) {
  if (stageTimers.recorder) { clearInterval(stageTimers.recorder); stageTimers.recorder = null; }
  if (step.stageMode !== "phone_ui") {
    stagePhoneUi.classList.add("hidden");
    stagePhoneUi.innerHTML = "";
    return;
  }
  stagePhoneUi.classList.remove("hidden");
  const variant = step.phoneVariant || act.phoneVariant || "recorder";
  if (variant === "recorder") {
    const bars = Array.from({ length: 18 }, (_, i) =>
      `<span class="phone-wave-bar" style="animation-delay:${(i * 0.08).toFixed(2)}s"></span>`
    ).join("");
    stagePhoneUi.innerHTML = `
      <div class="phone-recorder-card">
        <div class="phone-rec-badge">● 录音中 · 暗录模式</div>
        <div class="phone-rec-timer" id="phoneRecTimer">00:06</div>
        <div class="phone-waveform">${bars}</div>
      </div>`;
    let sec = 6;
    stageTimers.recorder = setInterval(() => {
      sec += 1;
      const el = document.getElementById("phoneRecTimer");
      if (el) el.textContent = "00:" + String(sec).padStart(2, "0");
    }, 1000);
  } else if (variant === "lockscreen") {
    const items = (step.lockNotifs || [
      { sender: "{{gf}}", body: "怎么一直不回消息？" },
      { sender: "{{bossTitle}}", body: "周一材料今天务必发我。" }
    ]).map((n) => `<div class="phone-lock-item"><b>${formatTextWithTime(n.sender)}</b>${formatTextWithTime(n.body)}</div>`).join("");
    stagePhoneUi.innerHTML = `
      <div class="phone-lockscreen-card">
        <div class="phone-lock-time">${(act.timeLabel || gameState.gameTime).split(" ").pop() || "21:00"}</div>
        <div class="phone-lock-notifs">${items}</div>
      </div>`;
  } else if (variant === "call") {
    stagePhoneUi.innerHTML = `
      <div class="phone-call-card">
        <div class="phone-call-ring">📞</div>
        <div class="phone-call-name">${formatTextWithTime(step.callName || "{{bossTitle}}")}</div>
        <div class="phone-call-sub">${formatTextWithTime(step.callSub || "语音通话中 · 免提")}</div>
      </div>`;
  }
}

function mountStepMedia(step, act) {
  const m = step.media;
  if (!m) return;
  releaseStageMedia();
  const fallback = m.fallbackColor || act.bgStyle || "radial-gradient(circle at 50% 35%, #243447, #0b0f14)";
  cutsceneMedia.style.background = fallback;

  const missingTag = (path) => {
    if (stageAssetTag) {
      stageAssetTag.textContent = `占位 · ${path || "默认氛围底色"}`;
      stageAssetTag.classList.toggle("hidden", !DEBUG_SHOW_HINTS);
    }
  };

  const mp4Src = m.type === "mp4" ? resolveMediaSrc(m.src) : undefined;
  if (mp4Src) {
    VN_CH35.mountDualCam(cutsceneMedia, { video: mp4Src, desc: act.title }, gameState, () => getRealTimeInfo().timeStr);
    if (stageAssetTag) stageAssetTag.classList.add("hidden");
  } else if (m.type === "webp_frames" && Array.isArray(m.frames)) {
    const valid = m.frames.map((src) => resolveMediaSrc(src)).filter(Boolean);
    if (valid.length) {
      VN_CH35.mountDualCam(cutsceneMedia, { frames: valid, motion: m.motion || "slow_zoom", desc: act.title }, gameState, () => getRealTimeInfo().timeStr);
      if (stageAssetTag) stageAssetTag.classList.add("hidden");
    } else {
      missingTag(m.frames[0]);
    }
  } else {
    missingTag(m.src || (m.frames && m.frames[0]));
  }
}

function openHubPlanPreviewModal(actionId, act) {
  let mask = document.getElementById("vn-hub-preview-modal");
  if (!mask) {
    mask = document.createElement("div");
    mask.id = "vn-hub-preview-modal";
    mask.className = "vn-modal-mask";
    document.body.appendChild(mask);
  }
  const renderPreview = (curId) => {
    const curAct = storyData.actions?.[curId];
    if (!curAct) { mask.classList.add("hidden"); return; }
    const targetNode = curAct.next ? chapterIndex.get(curAct.next)?.node : null;
    const planTime = targetNode?.gameTime || curAct.timeLabel || "周六";
    const others = (gameState.pendingActions || []).filter((id) => id !== curId && storyData.actions?.[id]?.chapterNode === "c4_sat_morning_hub" && isChapterActionAllowedForState(id, gameState));
    mask.innerHTML = "";
    const card = document.createElement("div");
    card.className = "vn-name-card";
    const h = document.createElement("h3");
    h.textContent = "今天先去哪儿？";
    const titleP = document.createElement("p");
    titleP.style.fontWeight = "600";
    titleP.textContent = readingTitle(curAct);
    const metaP = document.createElement("p");
    metaP.style.fontSize = "12px";
    metaP.style.opacity = "0.85";
    metaP.textContent = `${planTime} · 确认后，今天的其他约定将错过。`;
    card.appendChild(h);
    card.appendChild(titleP);
    card.appendChild(metaP);
    if (others.length) {
      const listLabel = document.createElement("div");
      listLabel.style.fontSize = "12px";
      listLabel.style.opacity = "0.75";
      listLabel.style.marginTop = "6px";
      listLabel.textContent = "其他约定";
      card.appendChild(listLabel);
      const list = document.createElement("div");
      list.className = "vn-hub-preview-list";
      others.forEach((oid) => {
        const oAct = storyData.actions[oid];
        const b = document.createElement("button");
        b.type = "button";
        b.className = "vn-hub-preview-alt";
        b.dataset.switchActionId = oid;
        b.textContent = `改去 · ${readingTitle(oAct)}`;
        b.onclick = () => renderPreview(oid);
        list.appendChild(b);
      });
      card.appendChild(list);
    }
    const row = document.createElement("div");
    row.style.display = "flex";
    row.style.gap = "8px";
    row.style.marginTop = "12px";
    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.className = "vn-btn vn-btn-primary";
    confirmBtn.id = "vnHubPreviewConfirmBtn";
    confirmBtn.textContent = "确认赴约前往";
    confirmBtn.onclick = () => {
      mask.classList.add("hidden");
      completeChapterAction(curId, curAct);
    };
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "vn-btn vn-btn-secondary";
    cancelBtn.id = "vnHubPreviewCancelBtn";
    cancelBtn.textContent = "返回保留其他选项";
    cancelBtn.onclick = () => {
      mask.classList.add("hidden");
    };
    row.appendChild(confirmBtn);
    row.appendChild(cancelBtn);
    card.appendChild(row);
    mask.appendChild(card);
  };
  renderPreview(actionId);
  mask.classList.remove("hidden");
}

function startCutscene(actionId) {
  const baseAct = storyData.actions?.[actionId];
  if (!baseAct) return;
  if (baseAct.chapterNode && (!gameState.pendingActions.includes(actionId) || !isChapterActionAllowedForState(actionId, gameState))) {
    showToast("当前节点无法执行该待办");
    renderActionBar();
    return;
  }
  // H14: Preview & allow switching sibling hub plans before committing clinic branch time/messages
  if (gameState.chapterRun?.id === "c4_sat_morning_hub" && BB_HUB_DOCTOR_ACTIONS.has(actionId) && !baseAct.steps && !baseAct.lines) {
    openHubPlanPreviewModal(actionId, baseAct);
    return;
  }

  const condVar = Array.isArray(baseAct.conditionalVariants)
    ? baseAct.conditionalVariants.find((v) => !v.condition || checkCondition(v.condition))
    : null;
  const count = gameState.actionCounts[actionId] || 0;
  const countVar = !condVar && Array.isArray(baseAct.variants) && baseAct.variants.length
    ? baseAct.variants[Math.min(count, baseAct.variants.length - 1)]
    : null;
  const variant = condVar || countVar;
  const act = variant ? { ...baseAct, ...variant } : baseAct;
  if (variant && variant.lines && !variant.steps) {
    if (Array.isArray(baseAct.steps) && baseAct.steps.length && baseAct.stageMode === "phone_ui") {
      const preludeSteps = baseAct.steps.map((s) => {
        const copy = { ...s };
        delete copy.end;
        return copy;
      });
      const lineSteps = variant.lines.map((ln, i) => ({
        id: `v_l${i + 1}`,
        stageMode: "pov",
        speaker: ln.speaker === "旁白" ? "" : (ln.speaker || ""),
        text: ln.text || "",
        condition: ln.condition,
        effect: ln.effect,
        notif: ln.notif,
        media: ln.media,
        voice: ln.voice
      }));
      act.steps = [...preludeSteps, ...lineSteps];
    } else {
      delete act.steps;
    }
  }

  const steps = normalizeCutsceneSteps(act);
  if (act.chapterNode && !act.camEvent && !steps.length) return completeChapterAction(actionId, act);

  if (stageTimers.closeModal) {
    clearTimeout(stageTimers.closeModal);
    stageTimers.closeModal = null;
  }
  cutsceneModal.classList.remove("closing");

  clearStageTimers();
  AudioManager.stopAll(0);

  activeCutscene = {
    actionId,
    act,
    steps,
    index: 0,
    resistCount: 0,
    bufferedEffects: [],
    inIntro: false
  };

  releaseStageMedia();
  cutsceneMedia.style.background = act.bgStyle || "radial-gradient(circle at 50% 35%, #243447, #0b0f14)";

  if (act.camEvent) {
    const cam = { ...act.camEvent, showRecording: (act.stageMode || act.mode) === "cctv" };
    for (const key of ["video", "audio"]) {
      const resolved = resolveMediaSrc(cam[key]);
      if (resolved) cam[key] = resolved;
      else delete cam[key];
    }
    cam.frames = cam.frames?.map((src) => resolveMediaSrc(src)).filter(Boolean);
    VN_CH35.mountDualCam(cutsceneMedia, cam, gameState, () => getRealTimeInfo().timeStr);
  } else if (act.mediaSrc && act.mediaType === "video") {
    const vid = document.createElement("video");
    vid.src = act.mediaSrc;
    vid.autoplay = true;
    vid.loop = true;
    vid.muted = true;
    vid.playsInline = true;
    vid.addEventListener("error", () => vid.remove());
    cutsceneMedia.appendChild(vid);
  } else if (act.mediaSrc) {
    const img = document.createElement("img");
    img.src = act.mediaSrc;
    img.addEventListener("error", () => img.remove());
    cutsceneMedia.appendChild(img);
  }

  cutsceneModal.classList.add("show");

  const intro = act.introCard || ((act.stageMode === "pov" || act.stageMode === "phone_ui")
    ? { time: act.timeLabel || gameState.gameTime, location: act.location || formatTextWithTime(act.title) }
    : null);

  if (intro && stageIntroCard) {
    activeCutscene.inIntro = true;
    stageIntroTime.textContent = formatTextWithTime(intro.time || gameState.gameTime);
    stageIntroLoc.textContent = formatTextWithTime(intro.location || "");
    stageIntroCard.classList.add("show");
    stageTimers.intro = setTimeout(() => {
      if (!activeCutscene) return;
      activeCutscene.inIntro = false;
      stageIntroCard.classList.remove("show");
      renderCutsceneLine();
    }, 600);
  } else {
    renderCutsceneLine();
  }
}

function applyStageChoice(ch) {
  if (!activeCutscene) return;
  if (stageTimers.override) { clearInterval(stageTimers.override); stageTimers.override = null; }

  activeCutscene.bufferedEffects.push(ch);

  if (ch.next) {
    const nextIdx = activeCutscene.steps.findIndex((s) => s.id === ch.next);
    if (nextIdx >= 0) {
      activeCutscene.index = nextIdx;
      activeCutscene.resistCount = 0;
      renderCutsceneLine();
      return;
    }
  }
  activeCutscene.index += 1;
  activeCutscene.resistCount = 0;
  renderCutsceneLine();
}

function renderCutsceneLine() {
  if (!activeCutscene) return;
  if (stageTimers.override) { clearInterval(stageTimers.override); stageTimers.override = null; }

  const { act, steps, index } = activeCutscene;
  const step = steps[index];
  if (!step) {
    finishCutscene();
    return;
  }

  const stepMode = step.stageMode || act.stageMode || (act.mode === "cctv" ? "cctv" : "pov");
  const fx = step.effect || (index === 0 ? act.defaultEffect : "none") || "none";
  cutsceneStage.className = "cutscene-stage mode-" + stepMode + (fx && fx !== "none" ? " fx-" + fx : "");

  if (stepMode === "cctv") {
    cutsceneCctv.classList.remove("hidden");
    cctvCamLabel.textContent = act.camId || "CAM-01";
    cctvTimeLabel.textContent = act.timeLabel || gameState.gameTime;
  } else {
    cutsceneCctv.classList.add("hidden");
  }

  if (stageModeTag) {
    const modeLabels = {
      pov: "POV · 沉浸现场",
      cctv: "CCTV · 监控回放",
      phone_ui: "PHONE_UI · 拟态手机"
    };
    stageModeTag.textContent = modeLabels[stepMode] || "STAGE";
    stageModeTag.classList.toggle("hidden", stepMode === "cctv" || !guideMode);
  }

  if (step.media) mountStepMedia(step, act);
  renderStagePhoneUi(step, act);

  if (stageNotifBanner) {
    if (stageTimers.notif) { clearTimeout(stageTimers.notif); stageTimers.notif = null; }
    if (fx === "phone_buzz" && step.notif) {
      stageNotifSender.textContent = formatTextWithTime(step.notif.sender || "");
      stageNotifBody.textContent = formatTextWithTime(step.notif.body || "");
      stageNotifBanner.classList.add("show");
      stageTimers.notif = setTimeout(() => stageNotifBanner.classList.remove("show"), 3200);
    } else {
      stageNotifBanner.classList.remove("show");
    }
  }

  if (step.voice) {
    AudioManager.playStage(step.voice);
  }

  const spk = formatTextWithTime(step.speaker || "");
  cutsceneSpeaker.textContent = spk;
  cutsceneSpeaker.style.display = spk ? "block" : "none";
  cutsceneText.textContent = formatTextWithTime(step.text || "");
  cutsceneText.classList.toggle("narration", !spk);
  cutsceneText.classList.remove("text-fade-in");
  void cutsceneText.offsetWidth;
  cutsceneText.classList.add("text-fade-in");
  if (stageProgressEl) stageProgressEl.textContent = `${index + 1} / ${steps.length}`;

  const skipBtn = document.getElementById("cutsceneSkipBtn");
  if (skipBtn) {
    const hasUpcomingChoices = steps.slice(index).some((s) => Array.isArray(s.choices) && s.choices.length > 0);
    skipBtn.classList.toggle("hidden", hasUpcomingChoices);
    skipBtn.disabled = hasUpcomingChoices;
  }

  stageChoicesEl.innerHTML = "";
  if (Array.isArray(step.choices) && step.choices.length > 0) {
    cutsceneHint.textContent = "请选择下方回应";
    const ov = step.overrideChoices || null;
    const depth = gameState.flags.bb_hypno_depth || 0;
    const ovActive = ov && (ov.minDepth === undefined || depth >= ov.minDepth);

    step.choices.forEach((ch, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      const isTarget = ovActive && ov.targetIndex === idx;
      const isResist = ovActive && ov.targetIndex !== idx;
      btn.className = "stage-choice-btn" + (isTarget ? " override-target" : "") + (isResist ? " resist-btn" : "");
      const labelHtml = `<span class="choice-label-text">${formatTextWithTime(ch.label || "")}</span>`;
      const hintHtml = DEBUG_SHOW_HINTS && ch.hint ? `<span class="stage-choice-hint">${formatTextWithTime(ch.hint)}</span>` : "";
      const barHtml = isTarget ? `<div class="override-progress" id="overrideBar"></div>` : "";
      btn.innerHTML = labelHtml + hintHtml + barHtml;

      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const clicksNeeded = ovActive ? (ov.resistClicksNeeded || (ov.doubleClickToResist ? 2 : 0)) : 0;
        if (isResist && clicksNeeded > 1) {
          activeCutscene.resistCount += 1;
          const remain = clicksNeeded - activeCutscene.resistCount;
          if (remain > 0) {
            btn.classList.remove("shake");
            void btn.offsetWidth;
            btn.classList.add("shake");
            const lbl = btn.querySelector(".choice-label-text");
            if (lbl) lbl.textContent = `${formatTextWithTime(ch.label || "")}（再连点 ${remain} 次挣脱）`;
            return;
          }
        }
        applyStageChoice(ch);
      });
      stageChoicesEl.appendChild(btn);
    });

    if (ovActive) {
      const totalMs = (ov.countdownSec || 5) * 1000;
      let elapsed = 0;
      const bar = document.getElementById("overrideBar");
      stageTimers.override = setInterval(() => {
        elapsed += 100;
        const pct = Math.max(0, 100 - (elapsed / totalMs) * 100);
        if (bar) bar.style.width = pct + "%";
        if (elapsed >= totalMs) {
          clearInterval(stageTimers.override);
          stageTimers.override = null;
          showToast("呼吸倒计时结束，惯性选择了诱导项");
          applyStageChoice(step.choices[ov.targetIndex]);
        }
      }, 100);
    }
  } else {
    cutsceneHint.textContent = (step.end || index >= steps.length - 1) ? "轻触返回微信 ▸" : "轻触屏幕继续 ▸";
  }
}

function applyBufferedStageChoice(ch, act) {
  if (!ch) return;
  if (ch.setFlags) Object.assign(gameState.flags, ch.setFlags);
  if (ch.incFlags) {
    for (const [k, d] of Object.entries(ch.incFlags)) gameState.flags[k] = (gameState.flags[k] || 0) + d;
  }
  if (ch.effects?.flags) {
    for (const [k, v] of Object.entries(ch.effects.flags)) {
      if (typeof v === "string" && /^[+-]\d+$/.test(v)) gameState.flags[k] = (gameState.flags[k] || 0) + parseInt(v, 10);
      else gameState.flags[k] = v;
    }
  }
  const stressDelta = (ch.stressDelta || 0) + (ch.effects?.stress || 0);
  if (stressDelta) gameState.stress = Math.max(0, Math.min(100, gameState.stress + stressDelta));
  const moneyDelta = (ch.moneyDelta || 0) + (ch.effects?.money || 0);
  if (moneyDelta) {
    recordTransaction(moneyDelta, ch.ledgerTitle || act.title || "现场支出", act.timeLabel || "", false, {
      allowOverdraft: Boolean(ch.allowOverdraft || act.allowOverdraft)
    });
  }
}

function releaseStageMedia() {
  // Removing a video from the DOM alone can leave its download running.
  for (const video of cutsceneMedia.querySelectorAll("video")) {
    video.onerror = null;
    video.pause?.();
    video.removeAttribute?.("src");
    video.load?.();
  }
  cutsceneMedia.innerHTML = "";
}

function finishCutscene() {
  if (!activeCutscene) return;
  const { actionId, act, bufferedEffects } = activeCutscene;
  activeCutscene = null;

  clearStageTimers();
  AudioManager.stopAll(250);
  if (stageIntroCard) stageIntroCard.classList.remove("show");
  if (stageNotifBanner) stageNotifBanner.classList.remove("show");
  if (stagePhoneUi) { stagePhoneUi.classList.add("hidden"); stagePhoneUi.innerHTML = ""; }
  if (stageChoicesEl) stageChoicesEl.innerHTML = "";
  if (cutsceneModal.classList.contains("show")) {
    cutsceneModal.classList.remove("show");
    cutsceneModal.classList.add("closing");
    stageTimers.closeModal = setTimeout(() => {
      stageTimers.closeModal = null;
      cutsceneModal.classList.remove("closing");
      if (!activeCutscene) releaseStageMedia();
    }, 220);
  } else {
    releaseStageMedia();
  }

  if (act.chapterNode) {
    return completeChapterAction(actionId, act, { bufferedEffects: bufferedEffects || [], aftermath: act.aftermath || null });
  }

  for (const ch of bufferedEffects || []) applyBufferedStageChoice(ch, act);

  if (act.aftermath?.advanceTime) {
    gameState.gameTime = act.aftermath.advanceTime;
    updateGameTimeUI();
  }
  if (act.aftermath?.moneyDelta) {
    recordTransaction(act.aftermath.moneyDelta, act.title || "现场结算", "现场余波", false, {
      allowOverdraft: Boolean(act.allowOverdraft)
    });
  }
  if (!gameState.doneActions.includes(actionId)) gameState.doneActions.push(actionId);
  gameState.actionCounts[actionId] = (gameState.actionCounts[actionId] || 0) + 1;
  if (actionId === "act_xiaotao_massage") {
    const curCredits = Math.max(1, Number(gameState.flags.xt_massage_credits || 1));
    const leftCredits = curCredits - 1;
    gameState.flags.xt_massage_credits = leftCredits;
    if (leftCredits <= 0) {
      gameState.pendingActions = gameState.pendingActions.filter((id) => id !== actionId);
    }
  } else if (actionId === "act_baibing_clinic") {
    const doneNow = Number(gameState.actionCounts[actionId] || 0);
    const curCredits = Math.max(1, Number(gameState.flags.bb_clinic_credits || 1));
    const leftCredits = Math.max(0, Math.min(4 - doneNow, curCredits - 1));
    gameState.flags.bb_clinic_credits = leftCredits;
    if (leftCredits <= 0 || doneNow >= 4) {
      gameState.pendingActions = gameState.pendingActions.filter((id) => id !== actionId);
    }
  } else {
    gameState.pendingActions = gameState.pendingActions.filter((id) => id !== actionId);
  }

  if (act.advanceTime) {
    gameState.gameTime = act.advanceTime;
    updateGameTimeUI();
  }
  if (act.advanceStage !== undefined) {
    gameState.stage = Math.max(gameState.stage, act.advanceStage);
  }

  if (act.rewardMoney) {
    const receiptKey = actionId === "act_baibing_clinic"
      ? `clinic_refund_${gameState.actionCounts[actionId]}`
      : `${actionId}_reward_${gameState.actionCounts[actionId]}`;
    gameState.receiptKeys = gameState.receiptKeys || {};
    const allowClinicRefund = actionId !== "act_baibing_clinic" || gameState.actionCounts[actionId] <= 4;
    if (allowClinicRefund && !gameState.receiptKeys[receiptKey]) {
      gameState.receiptKeys[receiptKey] = true;
      recordTransaction(
        Number(act.rewardMoney),
        act.rewardTitle || `返还 · ${act.title}`,
        act.rewardNote || "按约返还",
        true
      );
    }
  }
  if (actionId === "act_baibing_clinic") {
    gameState.flags.bb_ch2_4th_booked = false;
    if ((gameState.actionCounts[actionId] || 0) >= 4) {
      gameState.flags.bb_ch2_complete = true;
    }
  }

  if (act.setFlags) Object.assign(gameState.flags, act.setFlags);
  if (act.incFlags) {
    for (const [k, d] of Object.entries(act.incFlags)) gameState.flags[k] = (gameState.flags[k] || 0) + d;
  }
  applyEffectsObj(act.effects);
  triggerOtherConfig(act.triggerOther);
  saveGame();
  syncWorldState(true);
  if (act.finishToast) showToast(formatTextWithTime(act.finishToast));
}

function buildNdaDocumentPages(readOnly = false) {
  const docNo = "NDA-2026-04";
  const signed = readOnly && gameState.flags?.bb_nda_signed;
  const status = signed ? "已签署" : readOnly ? "待签署" : "待确认落笔";
  return [
    {
      title: "《私人情绪管理补充保密协议》",
      sub: `协议编号：${docNo} · 第 1 页 / 共 4 页`,
      html: `
        <p><strong>甲方（机构方）：</strong>私人情绪管理工作室</p>
        <p><strong>乙方（受训方）：</strong>课程参与者</p>
        <p><strong>第一条【场域与内容保密】</strong></p>
        <p>乙方确认自愿进入甲方诊室接受第一阶段及后续进阶课程。凡在诊室门内进行的评估记录、语音引导、节拍指令、呼吸锚点与个人反馈，均属双方绝对私密事项，乙方不得以录音、录屏、转述或书面形式向任何第三方披露。</p>
      `
    },
    {
      title: "费用返还与行为规范条款",
      sub: `协议编号：${docNo} · 第 2 页 / 共 4 页`,
      html: `
        <p><strong>第二条【预缴费用清零确认】</strong></p>
        <p>乙方此前预缴之人民币 2,000 元行为履约保证金，已按四次到诊节点分批全额返还（每次 ¥500，合计 ¥2,000），双方互无未结费用争议。</p>
        <p><strong>第三条【通讯静默与声音锚点】</strong></p>
        <p>进入诊室后，乙方须按约定将随身通讯设备调至静音并交由甲方暂管；对于甲方设定的特定倒数、响指与语音提示，乙方理解其仅用于辅助情绪降噪与深度放松。</p>
      `
    },
    {
      title: "第三方隔离与进阶课程条款",
      sub: `协议编号：${docNo} · 第 3 页 / 共 4 页`,
      html: `
        <p><strong>第四条【第三方知情限制】</strong></p>
        <p>未经甲方书面同意，乙方不得将诊室地址、诊疗方式或协议原文告知伴侣、直系亲属、同事及上级主管。如因乙方主动泄露导致第三方介入，甲方有权立即中止情绪托管支持。</p>
        <p><strong>第五条【进阶方案准入】</strong></p>
        <p>本协议签署生效后，乙方即取得下周进阶课程（含单人深度脱敏及双人联合方案）的预约资格，具体行程由甲方另行通知。</p>
      `
    },
    {
      title: "补充保密协议 · 签署确认页",
      sub: `协议编号：${docNo} · 第 4 页 / 共 4 页（末页）`,
      html: `
        <p>本人已逐页完整阅览本协议全部五条内容，确认 2,000 元预缴金已全部返还清零，并自愿遵守上述全部保密及进阶课程约定。</p>
        <div class="vn-nda-seal">
          <div>
            <div>甲方签章：机构专用章</div>
            <div>乙方签名：${signed ? "已隐去" : "________________"}</div>
            <div>签署状态：${status}</div>
          </div>
          <svg width="64" height="64" viewBox="0 0 64 64" aria-hidden="true">
            <circle cx="32" cy="32" r="28" fill="none" stroke="#c62828" stroke-width="2.2" stroke-dasharray="3 1.5"/>
            <circle cx="32" cy="32" r="22" fill="none" stroke="#c62828" stroke-width="1"/>
            <text x="32" y="29" text-anchor="middle" fill="#c62828" font-size="9" font-weight="700">情绪管理</text>
            <text x="32" y="41" text-anchor="middle" fill="#c62828" font-size="8" font-weight="700">保密专用章</text>
          </svg>
        </div>
      `
    }
  ];
}

function openNdaAgreementModal(options = {}) {
  const { readOnly = false, onSigned = null } = options;
  const pages = buildNdaDocumentPages(readOnly);
  let pageIdx = 0;
  let mask = document.getElementById("vn-nda-modal");
  if (!mask) {
    mask = document.createElement("div");
    mask.id = "vn-nda-modal";
    mask.className = "vn-modal-mask";
    document.body.appendChild(mask);
  }
  const renderPage = () => {
    const p = pages[pageIdx];
    const isLast = pageIdx === pages.length - 1;
    mask.innerHTML = "";
    const card = document.createElement("div");
    card.className = "vn-nda-card";
    const header = document.createElement("div");
    header.className = "vn-nda-header";
    header.innerHTML = `<span>📄 私人情绪管理补充保密协议</span><span>${pageIdx + 1} / ${pages.length}</span>`;
    const stage = document.createElement("div");
    stage.className = "vn-nda-page-stage";
    stage.id = "vnNdaStage";
    stage.dataset.page = String(pageIdx);
    const prevZone = document.createElement("button");
    prevZone.type = "button";
    prevZone.className = "vn-nda-nav-zone vn-nda-nav-prev";
    prevZone.id = "vnNdaPrevZone";
    if (prevZone.setAttribute) prevZone.setAttribute("aria-label", "上一页");
    prevZone.onclick = () => { if (pageIdx > 0) { pageIdx -= 1; renderPage(); } };
    const nextZone = document.createElement("button");
    nextZone.type = "button";
    nextZone.className = "vn-nda-nav-zone vn-nda-nav-next";
    nextZone.id = "vnNdaNextZone";
    if (nextZone.setAttribute) nextZone.setAttribute("aria-label", "下一页");
    nextZone.onclick = () => { if (pageIdx < pages.length - 1) { pageIdx += 1; renderPage(); } };
    const titleEl = document.createElement("div");
    titleEl.className = "vn-nda-doc-title";
    titleEl.textContent = p.title;
    const subEl = document.createElement("div");
    subEl.className = "vn-nda-doc-sub";
    subEl.textContent = p.sub;
    const bodyEl = document.createElement("div");
    bodyEl.className = "vn-nda-doc-body";
    bodyEl.innerHTML = p.html;
    stage.appendChild(prevZone);
    stage.appendChild(nextZone);
    stage.appendChild(titleEl);
    stage.appendChild(subEl);
    stage.appendChild(bodyEl);
    const hint = document.createElement("div");
    hint.className = "vn-nda-nav-hint";
    hint.innerHTML = `<span>${pageIdx > 0 ? "◀ 点击左侧翻上一页" : "已是首页"}</span><span>${!isLast ? "点击右侧翻下一页 ▶" : "已翻至末页"}</span>`;
    const actionsEl = document.createElement("div");
    actionsEl.className = "vn-nda-sign-actions";
    actionsEl.id = "vnNdaSignActions";
    card.appendChild(header);
    card.appendChild(stage);
    card.appendChild(hint);
    card.appendChild(actionsEl);
    mask.appendChild(card);
    if (actionsEl) {
      if (isLast && !readOnly) {
        const labels = [
          "确认签署（我已逐页阅读全部条款）",
          "确认签署（落笔签名并按捺指印）",
          "确认签署（接受补充保密协议生效）"
        ];
        labels.forEach((lbl) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "vn-nda-sign-btn";
          btn.textContent = lbl;
          btn.onclick = () => {
            mask.classList.add("hidden");
            if (typeof onSigned === "function") onSigned();
          };
          actionsEl.appendChild(btn);
        });
      } else if (readOnly) {
        const closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "vn-btn vn-btn-secondary";
        closeBtn.textContent = "关闭预览";
        closeBtn.onclick = () => mask.classList.add("hidden");
        actionsEl.appendChild(closeBtn);
      }
    }
  };
  renderPage();
  mask.classList.remove("hidden");
}

function tryOpenNdaBeforeFinish() {
  if (activeCutscene && activeCutscene.act?.ndaModal && !activeCutscene._ndaSigned) {
    openNdaAgreementModal({
      readOnly: false,
      onSigned: () => {
        if (activeCutscene) activeCutscene._ndaSigned = true;
        finishCutscene();
      }
    });
    return true;
  }
  return false;
}

cutsceneStage.addEventListener("click", (e) => {
  if (e.target.id === "cutsceneSkipBtn" || e.target.closest("#stageChoices")) return;
  if (!activeCutscene || activeCutscene.inIntro) return;
  const curStep = activeCutscene.steps[activeCutscene.index];
  if (curStep?.choices && curStep.choices.length > 0) return;
  if (curStep?.end || activeCutscene.index >= activeCutscene.steps.length - 1) {
    if (tryOpenNdaBeforeFinish()) return;
    finishCutscene();
    return;
  }
  activeCutscene.index += 1;
  renderCutsceneLine();
});

document.getElementById("cutsceneSkipBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  if (!activeCutscene) return;
  const nextChoiceIdx = activeCutscene.steps.findIndex(
    (s, i) => i >= activeCutscene.index && Array.isArray(s.choices) && s.choices.length > 0
  );
  if (nextChoiceIdx >= 0) {
    activeCutscene.index = nextChoiceIdx;
    renderCutsceneLine();
    return;
  }
  if (tryOpenNdaBeforeFinish()) return;
  finishCutscene();
});

// ====== 动态建群 / 联系人解锁检测 ======
function syncUnlockedChats(notify = true) {
  let changed = false;
  Object.entries(storyData.characters || {}).forEach(([id, cfg]) => {
    const st = gameState.chars[id];
    if (!st || st.unlocked) return;
    if (checkCondition(cfg.unlockCondition, id)) {
      st.unlocked = true;
      st.updatedAt = Date.now();
      st.unread = cfg.initialUnread ?? 1;
      if (cfg.unlockNotice) {
        const noticeFormatted = formatTextWithTime(cfg.unlockNotice);
        st.history.push({ id: `m_${msgSeq++}`, type: "notice", text: noticeFormatted });
        st.lastMsg = formatTextWithTime(cfg.initialPreview || cfg.unlockNotice);
      }
      changed = true;
      if (notify) showToast(`新群聊：${formatTextWithTime(cfg.name)}`);
      if (cfg.autoPlayOnUnlock && cfg.startNode && !st.started && !st.doneNodes.includes(cfg.startNode)) {
        st.pendingTriggers = st.pendingTriggers || [];
        if (!st.pendingTriggers.some((t) => t.nodeId === cfg.startNode)) {
          st.pendingTriggers.push({ nodeId: cfg.startNode, allowBeforeStart: true, waitReply: false, delay: 600, autoUnlockStart: true, fireAt: Date.now() + 600 });
        }
        setTimeout(() => consumeScheduledTrigger(id, cfg.startNode), 600);
      }
    }
  });
  if (changed) {
    renderChatList();
    saveGame();
  }
}

function consumeScheduledTrigger(charId, nodeId) {
  if (!gameReady || gameState.chapterRun) return;
  const st = gameState.chars[charId];
  if (!st || !st.unlocked) return;
  if (st.doneNodes.includes(nodeId) || st.activeNode === nodeId) {
    st.pendingTriggers = (st.pendingTriggers || []).filter((t) => t.nodeId !== nodeId);
    return;
  }
  if (st.playing) return; // The current node drains the queue after it settles.
  const idx = (st.pendingTriggers || []).findIndex((t) => t.nodeId === nodeId);
  if (idx < 0) return;
  st.pendingTriggers.splice(idx, 1);
  st.started = true;
  saveGame();
  playNode(charId, nodeId);
}

// ====== 底部三栏切换 ======
const TAB_TITLES = { contacts: "联系人", moments: "朋友圈", wallet: "余额" };

function switchTab(tabName) {
  if (!gameReady) return;
  activeTab = tabName;
  listHeaderTitle.textContent = TAB_TITLES[tabName] || "微信";

  document.querySelectorAll(".tab-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  });

  document.getElementById("tabContacts").classList.toggle("active", tabName === "contacts");
  document.getElementById("tabMoments").classList.toggle("active", tabName === "moments");
  document.getElementById("tabWallet").classList.toggle("active", tabName === "wallet");

  if (tabName === "moments") {
    const wasUnread = Boolean(gameState.hasUnreadMoment);
    gameState.hasUnreadMoment = false;
    tabMomentsDot.classList.add("hidden");
    if (wasUnread) saveGame();
    renderGlobalMoments();
  } else if (tabName === "wallet") {
    renderWallet();
  }
}

document.querySelectorAll(".tab-item").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

// ====== 朋友圈解锁、点赞情景结算与渲染 ======
function syncUnlockedMoments(markUnread = true, opts = {}) {
  const commitSave = opts.commitSave !== false;
  const updateDom = opts.updateDom !== false;
  let newlyUnlocked = false;
  const now = isInitializing
    ? Math.max(
        ...Object.values(gameState.chars || {}).map((c) => Number(c?.updatedAt || 0)),
        ...Object.values(gameState.momentUnlockTimes || {}).map((t) => Number(t || 0)),
        1700000000000
      )
    : Date.now();
  let offset = 0;

  Object.entries(storyData.characters || {}).forEach(([charId, cfg]) => {
    if (cfg.isGroup) return;
    (cfg.moments || []).forEach((post, idx) => {
      if (!post.condition) return;
      const key = post.id || `${charId}_${idx}`;
      if (isMomentUnlocked(post, charId) && !gameState.momentUnlockTimes[key]) {
        gameState.momentUnlockTimes[key] = now + offset++;
        newlyUnlocked = true;
      }
    });
  });

  if (newlyUnlocked) {
    if (markUnread && activeTab !== "moments") {
      gameState.hasUnreadMoment = true;
      if (updateDom) tabMomentsDot.classList.remove("hidden");
    }
    if (commitSave) saveGame();
    if (updateDom && activeTab === "moments") renderGlobalMoments();
  }
  return newlyUnlocked;
}

function isPlayerLikeEntry(u) {
  if (u === "我" || u === "{{me}}") return true;
  if (typeof u === "string" && !u.includes("{{") && gameState.names?.me) {
    return formatTextWithTime(u) === gameState.names.me;
  }
  return false;
}

async function handleMomentLike(post, postKey, charId) {
  if (!isMomentUnlocked(post, charId) || staleTabLocked || saveCorruptedLocked) return;
  const cfg = storyData.characters[charId];
  const st = gameState.chars[charId];
  const hadLikedKey = Object.prototype.hasOwnProperty.call(gameState.likedMoments, postKey);
  const prevLikedVal = gameState.likedMoments[postKey];
  const wasLiked = prevLikedVal !== undefined
    ? prevLikedVal
    : (post.likes || []).some(isPlayerLikeEntry);

  const nowLiked = !wasLiked;
  gameState.likedMoments[postKey] = nowLiked;

  if (gameState.chapterRun?.ending) {
    const savedOk = await saveGame();
    if (!savedOk || staleTabLocked) {
      if (hadLikedKey) gameState.likedMoments[postKey] = prevLikedVal;
      else delete gameState.likedMoments[postKey];
    } else if (nowLiked) {
      showToast("本周目已达成结局，点赞不再变动通关数值");
    }
    if (activeTab === "moments") renderGlobalMoments();
    if (viewMoments.classList.contains("active") && momentsCharId) {
      renderSingleMomentsFeed(momentsCharId);
    }
    return;
  }

  const prevRewarded = gameState.likeRewarded[postKey];
  const prevAffection = st ? st.affection : 0;
  const prevStress = gameState.stress;
  const prevFlags = { ...gameState.flags };
  let pendingToastText = "";

  if (nowLiked && !gameState.likeRewarded[postKey]) {
    gameState.likeRewarded[postKey] = true;

    let effect = null;
    if (Array.isArray(post.likeEffects)) {
      effect = post.likeEffects.find((e) => checkCondition(e.condition, charId)) || null;
    } else if (post.likeEffect) {
      effect = post.likeEffect;
    } else {
      effect = { affection: 3 };
    }

    if (effect) {
      const parts = [];
      if (effect.affection) {
        st.affection = Math.max(0, Math.min(100, st.affection + effect.affection));
        parts.push(`${cfg.name}好感 ${effect.affection > 0 ? "+" : ""}${effect.affection}`);
      }
      if (effect.stress) {
        gameState.stress = Math.max(0, Math.min(100, gameState.stress + effect.stress));
        parts.push(`压力 ${effect.stress > 0 ? "+" : ""}${effect.stress}`);
      }
      if (effect.flag) gameState.flags[effect.flag] = true;
      if (effect.setFlags) Object.assign(gameState.flags, effect.setFlags);
      if (effect.incFlags) {
        for (const [k, d] of Object.entries(effect.incFlags)) gameState.flags[k] = (gameState.flags[k] || 0) + d;
      }
      if (effect.toast) {
        pendingToastText = formatTextWithTime(effect.toast) + (parts.length ? `（${parts.join("，")}）` : "");
      } else if (parts.length) {
        pendingToastText = `已点赞 · ${parts.join("，")}`;
      }
    }
  }

  const prevPendingActions = Array.isArray(gameState.pendingActions) ? gameState.pendingActions.slice() : [];
  const prevMomentUnlockTimes = { ...(gameState.momentUnlockTimes || {}) };
  const prevHasUnreadMoment = Boolean(gameState.hasUnreadMoment);
  const newlyAddedHubActions = refreshCurrentChapterHubActions({ commitSave: false, showToasts: false });
  syncUnlockedMoments(true, { commitSave: false, updateDom: false });

  const savedOk = await saveGame();
  if (!savedOk || staleTabLocked) {
    if (hadLikedKey) gameState.likedMoments[postKey] = prevLikedVal;
    else delete gameState.likedMoments[postKey];
    if (prevRewarded === undefined) delete gameState.likeRewarded[postKey];
    else gameState.likeRewarded[postKey] = prevRewarded;
    if (st) st.affection = prevAffection;
    gameState.stress = prevStress;
    gameState.flags = prevFlags;
    gameState.pendingActions = prevPendingActions;
    gameState.momentUnlockTimes = prevMomentUnlockTimes;
    gameState.hasUnreadMoment = prevHasUnreadMoment;
    if (activeTab === "moments") renderGlobalMoments();
    if (viewMoments.classList.contains("active") && momentsCharId) {
      renderSingleMomentsFeed(momentsCharId);
    }
    return;
  }

  if (pendingToastText) showToast(pendingToastText);
  newlyAddedHubActions.forEach((aid) => {
    const a = storyData.actions?.[aid];
    if (a) showToast(`新增待办：${formatTextWithTime(a.title)}`);
  });
  if (gameState.hasUnreadMoment && activeTab !== "moments") {
    tabMomentsDot.classList.remove("hidden");
  }
  syncUnlockedChats(true);
  renderActionBar();
  flushAllTriggers();
  if (activeTab === "moments") renderGlobalMoments();
  if (viewMoments.classList.contains("active") && momentsCharId) {
    renderSingleMomentsFeed(momentsCharId);
  }
  if (activeCharId) renderOptions(activeCharId);
}

function buildMomentCard(post, postKey, charId, cfg, clickableAuthor = false) {
  const card = document.createElement("article");
  card.className = "moment-post";

  const isLiked = gameState.likedMoments[postKey] !== undefined
    ? gameState.likedMoments[postKey]
    : (post.likes || []).some(isPlayerLikeEntry);

  const baseLikes = (post.likes || []).filter((u) => !isPlayerLikeEntry(u)).map((u) => formatTextWithTime(u));
  const displayLikes = isLiked ? [...baseLikes, "我"] : baseLikes;

  const imgsHtml = (post.images || []).map((src) => `<img loading="lazy" decoding="async" src="${src}" alt="朋友圈图片" />`).join("");

  const hasLikes = displayLikes.length > 0;
  const hasComments = post.comments && post.comments.length > 0;
  let interactHtml = "";
  if (hasLikes || hasComments) {
    interactHtml = `<div class="moment-interactions">`;
    if (hasLikes) interactHtml += `<div class="moment-likes">♡ ${displayLikes.join("，")}</div>`;
    if (hasComments) {
      interactHtml += `<div class="moment-comments">` +
        post.comments.map((c) => `<div class="moment-comment-item"><span class="moment-comment-user">${formatTextWithTime(c.user)}</span>：${formatTextWithTime(c.text)}</div>`).join("") +
        `</div>`;
    }
    interactHtml += `</div>`;
  }

  card.innerHTML = `
    <div class="moment-post-avatar" style="background-image: url('${cfg.avatar}')"></div>
    <div class="moment-post-body">
      <div class="moment-post-author">${formatTextWithTime(cfg.name)}</div>
      <div class="moment-post-text">${formatTextWithTime(post.text)}</div>
      ${imgsHtml ? `<div class="moment-post-images">${imgsHtml}</div>` : ""}
      <div class="moment-post-meta">
        <span>${formatTextWithTime(post.displayTime || post.time || "刚刚")}</span>
        <button class="moment-like-btn ${isLiked ? "liked" : ""}">${isLiked ? "♥ 已赞" : "♡ 赞"}</button>
      </div>
      ${interactHtml}
    </div>
  `;

  if (clickableAuthor) {
    card.querySelector(".moment-post-avatar").addEventListener("click", () => openMoments(charId));
    card.querySelector(".moment-post-author").addEventListener("click", () => openMoments(charId));
  }

  card.querySelector(".moment-like-btn").addEventListener("click", () => {
    handleMomentLike(post, postKey, charId);
  });

  card.querySelectorAll(".moment-post-images img").forEach((img) => {
    img.addEventListener("click", () => openImagePreview(img.src));
    img.addEventListener("error", () => {
      const ph = document.createElement("div");
      ph.className = "media-placeholder";
      ph.textContent = "朋友圈图片暂时无法显示";
      img.replaceWith(ph);
    });
  });

  return card;
}

function renderGlobalMoments() {
  syncUnlockedMoments(false);
  globalMomentsFeed.innerHTML = "";
  // switchTab renders the feed on entry. Only update unlocks in the background.
  if (activeTab !== "moments") return;

  const allPosts = [];
  Object.entries(storyData.characters || {}).forEach(([charId, cfg]) => {
    if (cfg.isGroup) return;
    (cfg.moments || []).forEach((post, idx) => {
      if (isFeedPrivate(charId) || !isMomentUnlocked(post, charId)) return;
      const postKey = post.id || `${charId}_${idx}`;
      const sortKey = post.condition
        ? (gameState.momentUnlockTimes[postKey] || 1000000 + (post.order || 0))
        : (post.order || 0);
      allPosts.push({ charId, cfg, post, postKey, sortKey });
    });
  });

  allPosts.sort((a, b) => b.sortKey - a.sortKey);

  if (!allPosts.length) {
    globalMomentsFeed.innerHTML = `<div class="moments-empty">暂时还没有朋友圈动态</div>`;
    return;
  }

  allPosts.forEach(({ charId, cfg, post, postKey }) => {
    globalMomentsFeed.appendChild(buildMomentCard(post, postKey, charId, cfg, true));
  });
}

// ====== Tab 1：渲染联系人与群聊列表 ======
function renderChatList() {
  chatListEl.innerHTML = "";
  const charIds = Object.keys(storyData.characters || {}).filter((id) => gameState.chars[id]?.unlocked);
  charIds.sort((a, b) => (gameState.chars[b].updatedAt || 0) - (gameState.chars[a].updatedAt || 0));

  let totalUnread = 0;

  charIds.forEach((charId) => {
    const cfg = storyData.characters[charId];
    const st = gameState.chars[charId];
    const unread = gameState.chapterRun && st.history.find(awaitsReading);
    const count = unread ? 1 : st.unread || 0;
    totalUnread += count;

    const mentionHtml = st.hasMention ? `<span class="at-mention">[有人@我]</span>` : "";

    const item = document.createElement("div");
    item.className = "chat-item";
    item.dataset.charId = charId;
    const pending = st.pendingOptions && st.pendingOptions.length
      ? '<span class="at-mention">[待回复]</span>' : "";
    item.innerHTML = `
      <div class="list-avatar-wrap">
        <div class="list-avatar" style="background-image: url('${cfg.avatar}')"></div>
        ${count > 0 ? `<span class="unread-badge">${count}</span>` : ""}
      </div>
      <div class="chat-item-info">
        <div class="chat-item-top">
          <div class="chat-item-name">${formatTextWithTime(cfg.name)}<span class="chat-item-role">${formatTextWithTime(cfg.role || "")}</span></div>
          <div class="chat-item-time">${st.lastTime || ""}</div>
        </div>
        <div class="chat-item-preview">${pending}${mentionHtml}${formatTextWithTime(unread ? chapterPreview(unread, cfg) : st.lastMsg || "点击开始聊天")}</div>
      </div>
    `;
    item.addEventListener("click", () => openChat(charId));
    chatListEl.appendChild(item);
  });

  // P2-03: keep the persistent Ch3-5 retry banner across chat-list re-renders
  if (extraChaptersFailed && !gameState.chapterRun) {
    const banner = document.createElement("div");
    banner.id = "extraRetryBanner";
    banner.className = "action-card";
    banner.style.margin = "8px 12px";
    banner.innerHTML = `
      <div class="action-info">
        <div class="action-title">第 3–5 章扩展剧情加载失败</div>
        <div class="action-meta">前两章可继续浏览，进入第三章前请先重试加载（本地存档已保留）</div>
      </div>
      <button class="action-go-btn" id="extraRetryBtn">重试加载</button>`;
    chatListEl.prepend(banner);
    banner.querySelector("#extraRetryBtn").addEventListener("click", () => location.reload());
  }

  if (totalUnread > 0) {
    tabUnreadBadge.textContent = totalUnread > 99 ? "99+" : String(totalUnread);
    tabUnreadBadge.classList.remove("hidden");
  } else {
    tabUnreadBadge.classList.add("hidden");
  }
}

// ====== 群聊发言人解析 ======
function resolveSender(chatCfg, sender) {
  if (!sender) {
    return { name: chatCfg.name, avatar: chatCfg.avatar, charId: chatCfg.isGroup ? null : activeCharId };
  }
  if (typeof sender === "string") {
    if (sender === "system") {
      return { name: "系统留存", avatar: chatCfg.avatar, charId: null };
    }
    if (storyData.characters[sender] && !storyData.characters[sender].isGroup) {
      return { name: storyData.characters[sender].name, avatar: storyData.characters[sender].avatar, charId: sender };
    }
    if (chatCfg.members?.[sender]) {
      return { name: chatCfg.members[sender].name, avatar: chatCfg.members[sender].avatar, charId: null };
    }
    return { name: sender, avatar: chatCfg.avatar, charId: null };
  }
  return { name: sender.name || chatCfg.name, avatar: sender.avatar || chatCfg.avatar, charId: sender.charId || null };
}

// ====== 第二层：聊天窗口与记录渲染 ======
function scrollToBottom(smooth = true) {
  chatBox.scrollTo({ top: chatBox.scrollHeight, behavior: smooth ? "smooth" : "auto" });
}

function stopCurrentVoice() {
  AudioManager.stopVoice();
}

function buildRecorderShotCard(meta = {}) {
  const sec = Number(meta.durationSec || 25);
  const mm = String(Math.floor(sec / 60)).padStart(2, "0");
  const ss = String(sec % 60).padStart(2, "0");
  const card = document.createElement("div");
  const hasAudio = Boolean(meta.audioSrc);
  card.className = hasAudio ? "recorder-shot-card playable" : "recorder-shot-card";
  const heights = [6, 12, 18, 10, 22, 16, 24, 14, 20, 9, 17, 23, 13, 19, 11, 15, 8, 12];
  const waveHtml = heights.map((h) => `<span style="height:${h}px"></span>`).join("");
  card.innerHTML = `
    <div class="recorder-shot-top"><span>● REC · 已保存</span><span>${formatTextWithTime(meta.subtitle || "原始音频加密备份")}</span></div>
    <div class="recorder-shot-time">${mm}:${ss}</div>
    <div class="recorder-shot-wave">${waveHtml}</div>
    <div class="recorder-shot-file">${formatTextWithTime(meta.filename || "茶水间备份_原始录音.m4a")}</div>
    ${hasAudio ? `<div class="recorder-shot-play-row"><span class="rec-play-status">▶ 点击播放语音文件</span><span>${sec}"</span></div>` : ""}
    ${meta.transcript ? `<div class="recorder-shot-transcript hidden">${formatTextWithTime(meta.transcript)}</div>` : ""}
  `;
  return card;
}

function openRecorderPreview(meta) {
  let overlay = document.querySelector(".image-preview-overlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.className = "image-preview-overlay";
    overlay.addEventListener("click", () => overlay.classList.remove("show"));
    document.body.appendChild(overlay);
  }
  overlay.innerHTML = "";
  overlay.appendChild(buildRecorderShotCard(meta));
  overlay.classList.add("show");
}

// Saved messages still carry the original asset paths. Resolve those paths to
// anonymous layouts before loading any image, including in the zoomed preview.
const imageDescriptions = new Map();
function attachmentPath(src) {
  return typeof src === "string" ? src.split(/[?#]/, 1)[0].replace(/^.*\/media\//, "media/") : "";
}

function buildStoryAttachment(src) {
  const path = attachmentPath(src);
  const msg = (text, mine = false) => `
    <div class="shot-line${mine ? " mine" : ""}"><div>${text}</div></div>`;
  const note = text => `<p class="shot-note">${text}</p>`;
  const rows = data => `<dl>${data.map(([key,value]) => `<dt>${key}</dt><dd>${value}</dd>`).join("")}</dl>`;
  const expense = () => `<section class="shot-paper"><strong>费用报销凭证</strong>
    <p>消费授权单 · 存档联</p>${rows([
      ["消费日期","周六"], ["付款方式","公司账户（对公转账）"],
      ["消费项目","私人按摩出诊服务"], ["房间类型","别墅套房"],
      ["金额","<b>¥3,000.00</b>"], ["费用类别","业务招待费"]
    ])}</section>`;
  let title = "聊天记录", body, theme = "chat";
  switch (path) {
    case "media/xt_boss_chat_ss.jpg":
      body = note("周一 20:00") + msg("听说最近搬家了？") +
        msg("新室友怎么样？好相处吗？") +
        msg("还行吧，普通上班族，不怎么熟～",true) +
        msg("在哪家公司上班？方便发个小区定位吗？");
      break;
    case "media/xt_resort_invite.jpg":
      body = note("周五 21:30") + msg("明晚有空吗？") +
        msg("晚上八点，度假村，老规矩上门出诊。") +
        msg('<div class="shot-pay">⇄　¥3,000.00<br>转账 · 定金</div>') +
        msg("定金先转过去，到了联系，别声张。");
      break;
    case "media/ayi_warn_moments_ss.jpg":
      title = "朋友圈";
      theme = "post";
      body = `<div class="shot-cover"></div><div class="shot-feed">
        <p>有些账，迟早要一笔一笔算清楚。</p>
        <img alt="倒下的棋子" src="media/moments_ay_warning.jpg">
        <small>次周二 21:00</small><p>♡　2 人赞过</p></div>`;
      break;
    case "media/ayi_end08_exposed_ss.jpg":
      title = "群聊记录";
      body = note("周一 15:00") + note("项目访问权限已撤销") +
        msg("经核查，存在违规获取、传播聊天记录并以此要挟同事的行为，相关情况已记录在案。") +
        msg("情况已经如实向审计组说明了。") +
        note("1 名成员已被移出群聊") + note("企业邮箱与内部系统已暂停使用");
      break;
    case "media/ayi_counter_evidence_ss.jpg":
      body = note("次周三 20:46") + msg("一张返点截图，还想拿来威胁多久？") +
        `<div class="shot-inset">${expense()}</div>` +
        msg("还有这份公款报销凭证，要不要一起看看？",true);
      break;
    case "media/boss_expense_proof.jpg":
      title = "报销记录";
      theme = "document";
      body = expense();
      break;
    case "media/bb_tribute_receipt_3b.jpg":
      title = "转账详情";
      theme = "receipt";
      body = `<div class="shot-pay">⇄　转账成功</div><strong>¥500.00</strong>
        ${note("已收款")}${rows([["转账说明","情绪失控违约罚金 / 诚意押金"],
          ["转账时间","次周二 22:30:48"],["收款时间","次周二 22:31:05"]])}`;
      break;
    case "media/bb_nda_scan.jpg":
      title = "协议预览";
      theme = "document";
      body = `<section class="shot-paper"><strong>私人情绪管理补充保密协议</strong>
        <p>第一条　场域与内容保密</p><p>第二条　预缴费用清零确认</p>
        <p>第三条　通讯静默与声音锚点</p><p>第四条　第三方知情限制</p><p>第五条　进阶方案准入</p>
        <p>共 4 页 · 点击查看全文</p></section>`;
      break;
    case "media/gf_sick_leave_ss.jpg":
      body = note("09:34") + msg("今天早上突发急性偏头痛，身体不适，想申请一天病假，在家休息，望批准，谢谢。",true) +
        msg("病假已批准。好好休息，注意身体。");
      break;
    case "media/work_audit_notice_ss.jpg":
      title = "邮件详情";
      theme = "document";
      body = `<section class="shot-paper"><strong>审计进场通知</strong>
        <p>下周一起对上一年度渠道费用、返点结算及相关报销流程开展专项审计。</p>
        <p>请准备渠道合作合同、返点结算明细、业务招待费及差旅报销凭证、相关审批流程与邮件往来记录。</p>
        <p>审计期间请勿删改、转移任何业务资料。</p></section>`;
      break;
    // Older releases also used these screenshots.
    case "media/ayi_recall_rebate_ss.jpg":
      body = note("上午 10:15") + msg("上季度的底表先整理了一半，放共享盘里了。") + msg("上个月那笔三万的渠道返点别走这张卡，最近在查账。") + note("一条消息已撤回");
      break;
    case "media/boss_dm_pure_ss.jpg":
      body = note("周三 19:42") + msg("最近实习还顺利吗？有问题随时说。") +
        msg("周末有空的话，一起吃个饭聊聊？") + note("以上是打招呼的内容");
      break;
    case "media/boss_leak_pyq.jpg":
      body = note("周六 20:30") + msg("看看这个。") +
        msg('<img class="shot-photo" alt="搬家动态里的客厅" src="media/xt_moments_movein.jpg">') +
        msg("住在这间房子里的另一个人，认识吗？");
      break;
    case "media/gf_end_block.jpg":
      title = "朋友权限";
      body = note("消息和朋友圈") + msg("已加入黑名单") + note("将不再收到新消息");
      break;
    default: return null;
  }
  const card = document.createElement("div");
  card.className = "msg-image story-shot";
  card.dataset.source = path;
  card.innerHTML = `<div class="shot-page ${theme}"><div class="shot-heading">${title}</div>${body}</div>`;
  return card;
}

function openImagePreview(src) {
  let overlay = document.querySelector(".image-preview-overlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.className = "image-preview-overlay";
    overlay.addEventListener("click", () => overlay.classList.remove("show"));
    document.body.appendChild(overlay);
  }
  const card = buildStoryAttachment(src);
  if (card) {
    overlay.innerHTML = "";
    overlay.appendChild(card);
  } else {
    overlay.innerHTML = `<img src="" alt="大图预览" />`;
    overlay.querySelector("img").src = src;
  }
  overlay.classList.add("show");
}

function showEndingCard(ending) {
  if (!ending) return;
  if (ending.id && !gameState.endings.includes(ending.id)) {
    gameState.endings.push(ending.id);
    saveGame();
  }
  document.getElementById("endingTitle").textContent = formatTextWithTime(ending.title || "达成结局");
  document.getElementById("endingSub").textContent = formatTextWithTime(ending.subtitle || "");
  document.getElementById("endingDesc").textContent = formatTextWithTime(ending.desc || "");
  endingModal.classList.add("show");
}

document.getElementById("closeEndingBtn").addEventListener("click", () => {
  endingModal.classList.remove("show");
});

// ====== 社死挑战：实时撤回与后台概率判定 ======
function applyEffectsObj(eff, charId) {
  if (!eff) return;
  const targetId = eff.charId || charId;
  const st = gameState.chars[targetId];
  if (eff.stage !== undefined) gameState.stage = Math.max(gameState.stage, eff.stage);
  if (eff.gameTime) {
    gameState.gameTime = eff.gameTime;
    updateGameTimeUI();
  }
  if (eff.stress) gameState.stress = Math.max(0, Math.min(100, gameState.stress + eff.stress));
  if (eff.affection && st && !storyData.characters[targetId]?.isGroup) {
    st.affection = Math.max(0, Math.min(100, st.affection + eff.affection));
  }
  if (eff.flag) gameState.flags[eff.flag] = true;
  if (eff.flag2) gameState.flags[eff.flag2] = true;
  if (eff.incFlags) {
    for (const [k, d] of Object.entries(eff.incFlags)) gameState.flags[k] = (gameState.flags[k] || 0) + d;
  }
}

function triggerOtherConfig(triggerCfg) {
  if (!triggerCfg) return;
  const list = Array.isArray(triggerCfg) ? triggerCfg : [triggerCfg];
  list.forEach((t) => enqueueTrigger(t.charId, t.nodeId, t));
}

function isPastRecallSafeWindow(elapsedSec, safeSec = 5) {
  return elapsedSec > safeSec;
}

function handlePlayerRecall(charId, msgId) {
  const st = gameState.chars[charId];
  const idx = st?.history?.findIndex((h) => h.id === msgId);
  if (idx === -1 || idx === undefined) return;

  const item = st.history[idx];
  const ch = item.recallChallenge;
  if (!ch || ch.resolved || item.recalled) return;

  const elapsedSec = (Date.now() - ch.sentAt) / 1000;
  if (elapsedSec >= (ch.maxWindowSec || 30)) {
    resolveRecallTimeout(charId, item);
    return;
  }

  item.recalled = true;
  ch.resolved = true;

  const noticeItem = { id: item.id, type: "notice", text: "你撤回了一条消息" };
  st.history[idx] = noticeItem;
  st.lastMsg = "[你撤回了一条消息]";

  if (activeCharId === charId) {
    const oldEl = chatBox.querySelector(`[data-msg-id="${item.id}"]`);
    if (oldEl) oldEl.replaceWith(createMessageNode(noticeItem, charId, false));
  }

  let nextNode = null;
  if (ch.caught) {
    nextNode = ch.onCaughtRecall || ch.onCloseCall || ch.onSafeRecall;
  } else if (!isPastRecallSafeWindow(elapsedSec, ch.safeWindowSec ?? 5)) {
    nextNode = ch.onSafeRecall;
  } else {
    nextNode = ch.onCloseCall || ch.onSafeRecall;
  }

  if (nextNode && !st.doneNodes.includes(nextNode)) {
    st.pendingTriggers = st.pendingTriggers || [];
    if (!st.pendingTriggers.some((t) => t.nodeId === nextNode)) {
      st.pendingTriggers.push({ nodeId: nextNode, allowBeforeStart: true, waitReply: false, delay: 450, recallFollowup: true, fireAt: Date.now() + 450 });
    }
  }

  renderChatList();
  saveGame();

  if (nextNode) setTimeout(() => consumeScheduledTrigger(charId, nextNode), 450);
  syncWorldState(true);
}

function resolveRecallTimeout(charId, item) {
  const ch = item.recallChallenge;
  if (!ch || ch.resolved) return;
  ch.resolved = true;

  if (activeCharId === charId) {
    const btn = chatBox.querySelector(`[data-recall-msg="${item.id}"]`);
    if (btn) btn.remove();
  }

  applyEffectsObj(ch.timeoutEffects, charId);
  triggerOtherConfig(ch.timeoutTriggerOther);
  saveGame();

  if (ch.onTimeout) playNode(charId, ch.onTimeout);
  syncWorldState(true);
}

function expirePendingRecallItems(charId = null) {
  const now = Date.now();
  let changed = false;
  const targets = charId ? [[charId, gameState.chars[charId]]] : Object.entries(gameState.chars || {});
  targets.forEach(([cid, st]) => {
    if (!st || !Array.isArray(st.history)) return;
    const cfg = storyData?.characters?.[cid];
    st.history.forEach((item, idx) => {
      if (item && item.recallPhase === "visible" && item.recallAt && now >= item.recallAt) {
        const senderName = cfg ? resolveSender(cfg, item.recallSender || item.sender).name : "对方";
        const noticeText = `"${senderName}" 撤回了一条消息`;
        st.history[idx] = { id: item.id, type: "notice", text: noticeText, nodeMsgKey: item.nodeMsgKey, recallPhase: "recalled" };
        if (idx === st.history.length - 1) st.lastMsg = "[撤回了一条消息]";
        if (activeCharId === cid) {
          const oldEl = chatBox.querySelector(`[data-msg-id="${item.id}"]`);
          if (oldEl) oldEl.replaceWith(createMessageNode({ type: "notice", text: noticeText }, cid, false));
        }
        changed = true;
      }
    });
  });
  if (changed) {
    renderChatList();
    saveGame();
  }
  return changed;
}

function tickRecallChallenges() {
  if (!gameReady) return;
  expirePendingRecallItems();
  const now = Date.now();
  let dirty = false;

  Object.entries(gameState.chars).forEach(([charId, st]) => {
    (st.history || []).forEach((item) => {
      const ch = item.recallChallenge;
      if (!ch || ch.resolved || item.recalled) return;

      const maxSec = ch.maxWindowSec || 30;
      const safeSec = ch.safeWindowSec ?? 5;
      const intervalSec = ch.checkIntervalSec || 5;
      const elapsedSec = (now - ch.sentAt) / 1000;

      if (elapsedSec >= maxSec) {
        resolveRecallTimeout(charId, item);
        return;
      }

      if (activeCharId === charId) {
        const btn = chatBox.querySelector(`[data-recall-msg="${item.id}"]`);
        if (btn) btn.textContent = `撤回 ${Math.ceil(maxSec - elapsedSec)}s`;
      }

      if (!ch.caught && isPastRecallSafeWindow(elapsedSec, safeSec)) {
        const checksDue = Math.floor((elapsedSec - safeSec) / intervalSec) + 1;
        if (checksDue > (ch.checksDone || 0)) {
          ch.checksDone = checksDue;
          const chance = Math.min(0.92, (ch.baseCatchChance ?? 0.25) + (checksDue - 1) * (ch.chanceStep ?? 0.15));
          if (Math.random() < chance) {
            ch.caught = true;
            if (ch.caughtFlag) gameState.flags[ch.caughtFlag] = true;
            applyEffectsObj(ch.caughtEffects, charId);
            triggerOtherConfig(ch.caughtTriggerOther);
            syncWorldState(true);
          }
          dirty = true;
        }
      }
    });
  });

  if (dirty) saveGame();
}

function createMessageNode(item, charId, animate = false) {
  const cfg = storyData.characters[charId];

  if (item.type === "time_divider") {
    const div = document.createElement("div");
    div.className = `time-divider ${animate ? "animate-in" : ""}`;
    div.textContent = formatSavedText(item.text);
    return div;
  }

  if (item.type === "notice") {
    const div = document.createElement("div");
    div.className = `system-notice ${animate ? "animate-in" : ""}`;
    div.textContent = formatSavedText(item.text);
    return div;
  }

  const side = item.side || "left";
  const msgEl = document.createElement("div");
  msgEl.className = `message ${side} ${animate ? "animate-in" : ""}`;
  msgEl.dataset.msgId = item.id;

  const senderInfo = side === "left" ? resolveSender(cfg, item.sender) : null;
  const avatar = document.createElement("div");
  avatar.className = "avatar";
  avatar.style.backgroundImage = `url("${side === "right" ? storyData.playerAvatar : (item.avatar || senderInfo.avatar)}")`;

  const profileTargetId = side === "left" ? (cfg.isGroup ? senderInfo.charId : charId) : null;
  if (profileTargetId && storyData.characters[profileTargetId] && !storyData.characters[profileTargetId].isGroup) {
    avatar.classList.add("clickable");
    avatar.addEventListener("click", () => openMoments(profileTargetId));
  }
  msgEl.appendChild(avatar);

  let contentHost = msgEl;
  if (side === "left") {
    const col = document.createElement("div");
    col.className = "msg-col";
    if (cfg.isGroup && senderInfo?.name) {
      const nameEl = document.createElement("div");
      nameEl.className = "sender-name";
      nameEl.textContent = senderInfo.name;
      col.appendChild(nameEl);
    }
    msgEl.appendChild(col);
    contentHost = col;
  }

  if (item.type === "transfer") {
    const amount = Number(item.amount || 0);
    const amountText = `¥${amount.toFixed(2)}`;
    const isErroneous = isErroneousOvertimeTransfer(charId, item);
    if (isErroneous && !item.accepted && !item.voided) {
      item.voided = true;
      item.note = "已作废（旧版误发）";
    }
    const isVoided = Boolean(item.voided);
    const isDuplicate = Boolean(item.duplicate);
    const isLocked = isVoided || isDuplicate || Boolean(item.accepted);
    const card = document.createElement("div");
    card.className = `transfer-card ${isLocked ? "accepted" : ""} ${(isVoided || isDuplicate) ? "voided" : ""}`.trim();

    const defaultNote = side === "left"
      ? (item.accepted ? "已收款" : "点击收款")
      : (item.accepted ? "对方已收款" : "转账给对方");
    const iconText = isVoided ? "✕" : (isDuplicate ? "—" : (item.accepted ? "✓" : "⇄"));
    const noteDisplay = isVoided
      ? (item.note || "已作废（旧版误发）")
      : (isDuplicate
        ? (item.note || "重复转账（已作废）")
        : (item.accepted ? (side === "left" ? "已收款" : "对方已收款") : (item.note || defaultNote)));

    card.innerHTML = `
      <div class="transfer-main">
        <div class="transfer-icon">${iconText}</div>
        <div class="transfer-info">
          <div class="transfer-amount">${amountText}</div>
          <div class="transfer-note">${noteDisplay}</div>
        </div>
      </div>
      <div class="transfer-footer">微信转账</div>
    `;

    if (side === "left" && !isLocked) {
      card.addEventListener("click", () => {
        if (item.accepted || item.voided || item.duplicate) return;
        if (gameState.chapterRun?.ending) {
          showToast("本周目已达成结局，历史未领转账已封存");
          return;
        }
        if (isErroneousOvertimeTransfer(charId, item)) {
          item.voided = true;
          item.accepted = false;
          item.note = "已作废（旧版误发）";
          card.classList.add("accepted", "voided");
          card.querySelector(".transfer-icon").textContent = "✕";
          card.querySelector(".transfer-note").textContent = item.note;
          showToast("该笔旧版误发转账已作废");
          saveGame();
          return;
        }
        const txKey = getTransferIdempotencyKey(charId, item);
        gameState.receiptKeys = gameState.receiptKeys || {};
        if (hasTransferReceipt(charId, item.nodeId, amount, item.note)) {
          item.duplicate = true;
          item.accepted = false;
          item.note = "重复转账（已作废）";
          card.classList.add("accepted", "voided");
          card.querySelector(".transfer-icon").textContent = "—";
          card.querySelector(".transfer-note").textContent = item.note;
          showToast("该笔转账已领取，不可重复收款");
          saveGame();
          return;
        }
        gameState.receiptKeys[txKey] = true;
        item.accepted = true;
        card.classList.add("accepted");
        card.querySelector(".transfer-icon").textContent = "✓";
        card.querySelector(".transfer-note").textContent = "已收款";

        const senderName = senderInfo?.name || cfg.name;
        const targetAffId = senderInfo?.charId || charId;
        if (item.acceptEffects) {
          const eff = item.acceptEffects;
          const parts = [];
          if (eff.affection && gameState.chars[targetAffId] && !storyData.characters[targetAffId]?.isGroup) {
            gameState.chars[targetAffId].affection = Math.max(0, Math.min(100, gameState.chars[targetAffId].affection + eff.affection));
            parts.push(`${senderName}好感 ${eff.affection > 0 ? "+" : ""}${eff.affection}`);
          }
          if (eff.stress) {
            gameState.stress = Math.max(0, Math.min(100, gameState.stress + eff.stress));
            parts.push(`压力 ${eff.stress > 0 ? "+" : ""}${eff.stress}`);
          }
          if (eff.flag) gameState.flags[eff.flag] = true;
          if (parts.length) showToast(`已收款 ${amountText} · ${parts.join("，")}`);
        }

        recordTransaction(amount, `收款 · ${senderName}`, item.note || "微信转账", true);
        pushHistory(charId, { type: "notice", text: `你已收取 ${senderName} 的转账 ${amountText}` });
        syncWorldState(true);
        if (activeCharId === charId) renderOptions(charId);
      });
    }
    contentHost.appendChild(card);
  } else if (item.type === "voice") {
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
      if (!item.read) { item.read = true; dotEl.classList.add("read"); saveGame(); }
      AudioManager.playVoice({
        src: item.audio || item.src || "",
        bubbleEl,
        duration,
        transcript: item.transcript || ""
      });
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
    contentHost.appendChild(wrapper);
  } else if (item.type === "image") {
    const recMeta = item.recorderCard || (item.src === "media/ayi_record_28s_phone.jpg"
      ? { durationSec: 25, filename: "茶水间备份_原始录音.m4a", subtitle: "原始音频加密备份" }
      : null);
    if (recMeta) {
      const card = buildRecorderShotCard(recMeta);
      if (recMeta.audioSrc) {
        card.addEventListener("click", () => {
          const statusEl = card.querySelector(".rec-play-status");
          const transEl = card.querySelector(".recorder-shot-transcript");
          if (transEl) transEl.classList.remove("hidden");
          if (card.classList.contains("playing")) {
            AudioManager.stopVoice();
            return;
          }
          if (statusEl) statusEl.textContent = "🔊 正在播放语音文件...";
          AudioManager.playVoice({
            src: recMeta.audioSrc,
            bubbleEl: card,
            duration: recMeta.durationSec || 25,
            transcript: recMeta.transcript || "",
            onStop: () => {
              if (statusEl) statusEl.textContent = "▶ 点击重播语音文件";
            }
          });
        });
      } else {
        card.addEventListener("click", () => openRecorderPreview(recMeta));
      }
      contentHost.appendChild(card);
    } else {
      const makeImgPh = () => {
        const ph = document.createElement("div");
        ph.className = "media-placeholder";
        ph.textContent = "图片暂时无法显示";
        return ph;
      };
      if (!item.src) {
        contentHost.appendChild(makeImgPh());
      } else {
        const card = buildStoryAttachment(item.src);
        const img = card || document.createElement("img");
        if (!card) {
          img.className = "msg-image";
          img.loading = "lazy";
          img.decoding = "async";
          img.alt = imageDescriptions.get(attachmentPath(item.src)) || "聊天图片";
          img.onload = () => { if (img.isConnected && activeCharId === charId) scrollToBottom(false); };
          img.onerror = () => img.replaceWith(makeImgPh());
          img.src = item.src;
        }
        img.addEventListener("click", () => {
          if (attachmentPath(item.src) === "media/bb_nda_scan.jpg") {
            openNdaAgreementModal({ readOnly: true });
          } else {
            openImagePreview(item.src);
          }
        });
        contentHost.appendChild(img);
      }
    }
  } else if (item.type === "video") {
    const makeVidPh = () => {
      const ph = document.createElement("div");
      ph.className = "media-placeholder video-ph";
      ph.innerHTML = `<span>🎬 ${item.placeholder || "待填充短视频"}</span><span class="ph-path">${item.src || "未指定路径"}</span>`;
      return ph;
    };
    if (!item.src) {
      contentHost.appendChild(makeVidPh());
    } else {
      const wrap = document.createElement("div");
      wrap.className = "msg-video-wrap";
      const vid = document.createElement("video");
      vid.src = item.src;
      vid.controls = true;
      vid.playsInline = true;
      vid.preload = "none";
      vid.addEventListener("error", () => wrap.replaceWith(makeVidPh()));
      wrap.appendChild(vid);
      contentHost.appendChild(wrap);
    }
  } else if (item.type === "sticker") {
    const makeStkPh = () => {
      const ph = document.createElement("div");
      ph.className = "sticker-placeholder";
      ph.innerHTML = `😊 ${item.placeholder || "表情包"}<div class="ph-path">${item.src || ""}</div>`;
      return ph;
    };
    if (!item.src) {
      contentHost.appendChild(makeStkPh());
    } else {
      const img = document.createElement("img");
      img.className = "msg-sticker";
      img.loading = "lazy";
      img.src = item.src;
      img.onload = () => { if (img.isConnected && activeCharId === charId) scrollToBottom(false); };
      img.onerror = () => img.replaceWith(makeStkPh());
      contentHost.appendChild(img);
    }
  } else {
    const bubble = document.createElement("div");
    bubble.className = "bubble";
    bubble.textContent = formatSavedText(item.text);
    contentHost.appendChild(bubble);

    const isTimedRecall = isTimedRecallScreenshotFlag(item.screenshotFlag);
    const recallInvalid = isTimedRecall && (!Number.isFinite(item.recallAt) || Date.now() >= item.recallAt);
    const recallExpired = Boolean((item.recallAt && Date.now() >= item.recallAt) || recallInvalid);
    if (side === "left" && item.screenshotFlag && !item.recalled && !recallExpired) {
      const snapBtn = document.createElement("button");
      snapBtn.className = "screenshot-btn";
      snapBtn.textContent = item.screenshotted ? "已截图" : "截图";
      snapBtn.disabled = Boolean(item.screenshotted);
      snapBtn.addEventListener("click", () => {
        const expiredNow = Boolean((item.recallAt && Date.now() >= item.recallAt) || (isTimedRecall && !Number.isFinite(item.recallAt)));
        if (item.screenshotted || item.recalled || expiredNow) return;
        item.screenshotted = true;
        gameState.flags[item.screenshotFlag] = true;
        snapBtn.textContent = "已截图";
        snapBtn.disabled = true;
        showToast(item.screenshotToast || "已截图保存关键证据！");
        saveGame();
        syncWorldState(true);
        if (activeCharId === charId) renderOptions(charId);
      });
      msgEl.appendChild(snapBtn);
    }

    if (side === "right" && item.blocked) {
      const fail = document.createElement("span");
      fail.className = "fail-icon";
      fail.textContent = "!";
      msgEl.appendChild(fail);
    }

    if (side === "right" && item.recallChallenge && !item.recallChallenge.resolved && !item.recalled) {
      const remain = Math.max(1, Math.ceil((item.recallChallenge.maxWindowSec || 30) - (Date.now() - item.recallChallenge.sentAt) / 1000));
      const recallBtn = document.createElement("button");
      recallBtn.className = "recall-action-btn";
      recallBtn.dataset.recallMsg = item.id;
      recallBtn.textContent = `撤回 ${remain}s`;
      recallBtn.addEventListener("click", () => handlePlayerRecall(charId, item.id));
      msgEl.appendChild(recallBtn);
    }
  }
  return msgEl;
}

let lastDelivery = 0;
function pushHistory(charId, item, previewText) {
  const cfg = storyData.characters[charId];
  const st = gameState.chars[charId];
  // A delayed reply from the previous chapter may finish after the transition.
  if (gameState.chapterRun && !inChapterUpdate) return item;
  item.id = item.id || `m_${msgSeq++}`;
  if (inChapterUpdate && gameState.chapterRun) {
    // Keep scripted outgoing lines in order when they follow incoming bubbles.
    if ((item.type !== "time_divider" && item.side !== "right") || awaitsReading(st.history.at(-1))) {
      item._awaitingRead = true;
    }
  }
  st.history.push(item);

  if (previewText) {
    const senderPrefix = (cfg.isGroup && item.side === "left" && item.sender && item.type !== "notice")
      ? `${resolveSender(cfg, item.sender).name}: `
      : "";
    st.lastMsg = `${senderPrefix}${previewText}`;
    st.lastTime = getGameClockShort();
    st.updatedAt = Math.max(Date.now(),lastDelivery + 1);
    lastDelivery = st.updatedAt;
  }

  if (activeCharId === charId) {
    if (inChapterUpdate) {
      pendingChapterDomMsgs.push({ charId, item });
    } else {
      chatBox.appendChild(createMessageNode(item, charId, true));
      scrollToBottom(true);
    }
  } else if (item.side === "left" || item.chapterNotice) {
    st.unread += 1;
    if (item.mentionMe) st.hasMention = true;
  }

  if (!inChapterUpdate) renderChatList();
  saveGame();
  return item;
}

function getOptionMoneyCost(opt) {
  if (!opt) return 0;
  if (opt.transfer && Number(opt.transfer.amount) > 0) return Number(opt.transfer.amount);
  if (Number(opt.cost) > 0) return Number(opt.cost);
  if (opt.effects && Number(opt.effects.money) < 0) return Math.abs(Number(opt.effects.money));
  return 0;
}

function confirmPendingMassageBeforeCh3(credits) {
  return new Promise((resolve) => {
    let mask = document.getElementById("vn-massage-confirm-modal");
    if (!mask) {
      mask = document.createElement("div");
      mask.id = "vn-massage-confirm-modal";
      mask.className = "vn-modal-mask";
      document.body.appendChild(mask);
    }
    mask.innerHTML = `
      <div class="vn-name-card">
        <h3>尚有 ${credits} 次已付费按摩未履约</h3>
        <p>你已为 ${formatTextWithTime("{{xt}}")} 支付了 ${credits} 次 ¥398 按摩预约（共 ¥${credits * 398}）。直接进入第三章将视作放弃剩余预约，无法退费。</p>
        <div class="vn-name-actions">
          <button class="vn-btn vn-btn-secondary" id="vnMassageGoBtn">先去消费按摩</button>
          <button class="vn-btn vn-btn-primary" id="vnMassageForfeitBtn">放弃预约进入第三章</button>
        </div>
      </div>`;
    mask.classList.remove("hidden");
    const closeWith = (val) => { mask.classList.add("hidden"); resolve(val); };
    const goBtn = document.getElementById("vnMassageGoBtn");
    const forfeitBtn = document.getElementById("vnMassageForfeitBtn");
    if (goBtn) goBtn.onclick = () => closeWith("go_massage");
    if (forfeitBtn) forfeitBtn.onclick = () => closeWith("forfeit");
  });
}

function resolveDynamicEndingHintLabel(rawText, stateObj) {
  let s = String(rawText || "");
  if (!s.includes("确定结局")) return s;
  const fl = stateObj?.flags || {};
  if (/END-01(?![AB])/.test(s)) {
    const exact01 = fl.locked_end_route === "bb_solo_mommy" ? "END-01B" : "END-01A";
    s = s.replace(/END-01(?![AB])/g, exact01);
  }
  if (/END-06(?![AB])/.test(s)) {
    const exact06 = fl.ayi_route === "ally_dom" ? "END-06A" : "END-06B";
    s = s.replace(/END-06(?![AB])/g, exact06);
  }
  return s;
}

function readingOption(opt) {
  const full = resolveDynamicEndingHintLabel(opt.text, gameState);
  const action = opt.addAction && storyData.actions[opt.addAction];
  const cost = getOptionMoneyCost(opt) || getOptionMoneyCost(action);
  let label = guideMode ? full : opt.readingText || opt.sendText || full;
  if (!guideMode && /切错窗口/.test(full)) label += "（误发到工作群，30 秒内可撤回）";
  if (!guideMode && /需5秒内/.test(full)) label += "（需已截图）";
  if (cost && !label.replaceAll(",", "").includes("¥" + cost)) label += `  ·  ¥${cost.toLocaleString("en-US")}`;
  return label;
}

const moreReplies = document.getElementById("moreReplies");
function syncReplyHint() {
  if (!moreReplies) return;
  const overflow = optionsBar.scrollHeight - optionsBar.clientHeight - optionsBar.scrollTop;
  moreReplies.hidden = optionsBar.scrollHeight <= optionsBar.clientHeight + 3 || optionsBar.classList.contains("hidden");
  moreReplies.textContent = overflow > 3 ? "还有回复可选 ↓" : "回到第一条回复 ↑";
}
if (moreReplies) {
  moreReplies.onclick = () => {
    const end = optionsBar.scrollHeight - optionsBar.clientHeight;
    optionsBar.scrollTo({top:end - optionsBar.scrollTop > 3 ? end : 0,behavior:"smooth"});
  };
  optionsBar.addEventListener("scroll",syncReplyHint);
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(syncReplyHint).observe(optionsBar);
}
function renderOptions(charId) {
  const wasAtBottom = chatBox.scrollHeight - chatBox.scrollTop - chatBox.clientHeight < 32;
  optionsBar.innerHTML = "";
  optionsBar.scrollTop = 0;
  if (moreReplies) moreReplies.hidden = true;
  const st = gameState.chars[charId];
  if (!st || st.playing || !st.pendingOptions?.length) {
    optionsBar.classList.add("hidden");
    return;
  }

  const available = st.pendingOptions.filter((opt) => checkCondition(opt.condition, charId));
  if (!available.length) {
    optionsBar.classList.add("hidden");
    return;
  }

  optionsBar.classList.remove("hidden");
  available.forEach((opt) => {
    const btn = document.createElement("button");
    btn.className = "option-btn";

    const needed = getOptionMoneyCost(opt);
    const canOverdraft = Boolean(opt.allowOverdraft || opt.effects?.allowOverdraft || charId === "baibing");
    const lackMoney = needed > 0 && gameState.money < needed && !canOverdraft;
    const isMissingChapterOpt = Boolean(extraChaptersFailed && isChapterTransitionOption(opt));

    const displayOptText = readingOption(opt);
    btn.textContent = formatTextWithTime(
      isMissingChapterOpt
        ? `${displayOptText}（第 3–5 章加载失败，请先重试）`
        : (lackMoney ? `${displayOptText}（余额不足，需 ¥${needed}）` : displayOptText)
    );
    btn.disabled = lackMoney || isMissingChapterOpt;

    if (!lackMoney && !isMissingChapterOpt) {
      btn.addEventListener("click", () => handleOptionClick(charId, opt));
      if (isStaggerGateActive(charId)) {
        if (!btn.dataset) btn.dataset = {};
        btn.dataset.staggerLocked = "1";
        btn.disabled = true;
        optionsBar.classList.add("stagger-hidden");
      }
    }
    optionsBar.appendChild(btn);
  });
  syncReplyHint();
  if (wasAtBottom) scrollToBottom(false);
}

// Chapter 3–5 writes a complete transaction, then shows one bubble at a time.
// The old delay field is a first-read marker in saves through v36.1.
function awaitsReading(item) {
  return item?._awaitingRead === true || item?._unseenBatchDelayMs !== undefined;
}

function chapterPreview(item, cfg) {
  const label = { image:"[图片]", voice:"[语音]", sticker:"[动画表情]", transfer:"[转账]" };
  const prefix = cfg.isGroup && item.sender && item.side === "left" && item.type !== "notice"
    ? resolveSender(cfg, item.sender).name + ": " : "";
  return prefix + (label[item.type] || item.text || "新消息");
}

function messagePause(item, previous) {
  const previousLength = previous?.type === "text" ? (previous.text || "").length : 0;
  const reading = Math.min(850, previousLength * 16);
  const gap = previous?.chapterTime && item.chapterTime !== previous.chapterTime ? 500 : 0;
  const typing = item.type === "text" ? Math.min(2300, 850 + (item.text || "").length * 32)
    : item.type === "voice" ? 1250 : 820;
  return Math.max(typing, reading + 640) + gap;
}

let activeStaggerGate = null;

function isStaggerGateActive(charId) {
  return activeStaggerGate?.charId === charId;
}

function clearStaggerOptionGate() {
  const gate = activeStaggerGate;
  if (!gate) return;
  activeStaggerGate = null;
  clearTimeout(gate.timer);
  if (chatTitleEl.dataset) delete chatTitleEl.dataset.typing;
  const follow = chatBox.scrollHeight - chatBox.clientHeight - chatBox.scrollTop < 40;
  optionsBar.classList.remove("stagger-hidden");
  for (const b of Array.from(optionsBar.children || [])) {
    if (b?.dataset?.staggerLocked === "1") {
      delete b.dataset.staggerLocked;
      b.disabled = false;
    }
  }
  syncReplyHint();
  if (follow) scrollToBottom(false);
}

function showOneBubble(gate) {
  if (activeStaggerGate !== gate || gate.charId !== activeCharId) return;
  clearTimeout(gate.timer);
  if (staleTabLocked || saveCorruptedLocked) {
    clearStaggerOptionGate();
    return;
  }
  if (document.hidden || viewMoments.classList.contains("active")) {
    gate.timer = setTimeout(() => showOneBubble(gate), 500);
    return;
  }
  const follow = chatBox.scrollHeight - chatBox.clientHeight - chatBox.scrollTop < 60;
  let item;
  do {
    item = gate.items.shift();
    delete item._awaitingRead;
    delete item._unseenBatchDelayMs;
    delete item._fadeDelayMs;
    chatBox.appendChild(createMessageNode(item, gate.charId, true));
  } while (item.type === "time_divider" && gate.items.length);
  if (follow) scrollToBottom(false);
  // Never repeat branch effects or costs when returning from a different chat.
  if (gameReady && !chapterCommitInFlight) saveGame();
  if (gate.items.length) {
    scheduleBubble(gate, item);
  } else {
    if (chatTitleEl.dataset) delete chatTitleEl.dataset.typing;
    gate.timer = setTimeout(() => {
      if (gate !== activeStaggerGate) return;
      clearStaggerOptionGate();
      gate.onComplete?.();
    }, 380);
  }
}

function scheduleBubble(gate, previous) {
  const next = gate.items.find(item => item.type !== "time_divider") || gate.items[0];
  if (chatTitleEl.dataset) {
    const cfg = storyData.characters[gate.charId];
    if (next.side === "left" && (next.type === "text" || next.type === "voice")) {
      const who = cfg.isGroup ? resolveSender(cfg, next.sender).name : "对方";
      chatTitleEl.dataset.typing = who + (next.type === "voice" ? "正在录音…" : "正在输入…");
    } else delete chatTitleEl.dataset.typing;
  }
  gate.timer = setTimeout(() => showOneBubble(gate), messagePause(next, previous));
}

// A tap in empty chat space advances one line. Playing voice, opening an
// attachment, and reading a previous message must not fast-forward the chat.
chatBox.addEventListener("click", event => {
  const gate = activeStaggerGate;
  if (event.target === chatBox && gate?.items.length) showOneBubble(gate);
});

function presentMessages(charId, items, opening = false) {
  clearStaggerOptionGate();
  const start = items.findIndex(awaitsReading);
  const past = start < 0 ? items : items.slice(0, start);
  for (const item of past) chatBox.appendChild(createMessageNode(item, charId, !opening));
  if (start < 0) return;
  const gate = { charId, items: items.slice(start), timer: null };
  activeStaggerGate = gate;
  optionsBar.classList.add("stagger-hidden");
  if (opening) showOneBubble(gate);
  else scheduleBubble(gate, past.at(-1));
}

function openChat(charId) {
  if (!gameReady) return;
  if (viewChat.dataset) viewChat.dataset.contact = charId;
  expirePendingRecallItems(charId);
  if (activeCharId && activeCharId !== charId) AudioManager.stopNonCam(0);
  activeCharId = charId;
  const cfg = storyData.characters[charId];
  const st = gameState.chars[charId];
  const hadUnreadOrMention = (st.unread || 0) > 0 || Boolean(st.hasMention);
  st.unread = 0;
  st.hasMention = false;

  chatTitleEl.textContent = st.typingText || cfg.name;
  openMomentsBtn.style.visibility = cfg.isGroup ? "hidden" : "visible";

  chatBox.innerHTML = "";
  const clearedStagger = st.history.some(awaitsReading);
  presentMessages(charId, st.history, true);
  if (gameState.chapterRun && (!Array.isArray(st.history) || st.history.length === 0)) {
    const emptyNotice = document.createElement("div");
    emptyNotice.className = "system-notice";
    emptyNotice.textContent = "前两章未展开这段对话";
    chatBox.appendChild(emptyNotice);
  }
  renderOptions(charId);
  scrollToBottom(false);
  renderChatList();

  if (!viewChat.classList.contains("active")) {
    viewChat.classList.add("active");
    history.pushState({ view: "chat", charId }, "");
  }

  if (!gameState.chapterRun && !st.started && cfg.startNode) {
    st.started = true;
    saveGame();
    playNode(charId, cfg.startNode);
  } else {
    if (hadUnreadOrMention && !clearedStagger) saveGame();
    flushTriggers(charId);
  }
}

function closeChat() {
  clearStaggerOptionGate();
  AudioManager.stopNonCam(0);
  activeCharId = null;
  viewChat.classList.remove("active");
  renderActionBar();
  renderChatList();
}

document.getElementById("chatBackBtn").addEventListener("click", () => history.back());
openMomentsBtn.addEventListener("click", () => {
  if (activeCharId && !storyData.characters[activeCharId]?.isGroup) {
    openMoments(activeCharId);
  }
});

// ====== 待触发队列 ======
function enqueueTrigger(charId, nodeId, trigger = {}) {
  const st = gameState.chars[charId];
  if (!st) return;

  const exists = st.pendingTriggers.some((t) => t.nodeId === nodeId);
  if (exists || st.activeNode === nodeId || st.doneNodes.includes(nodeId)) return;

  st.pendingTriggers.push({
    nodeId,
    condition: trigger.condition || null,
    waitReply: trigger.waitReply ?? true,
    allowBeforeStart: trigger.allowBeforeStart ?? false,
    delay: trigger.delay ?? 1200
  });
  saveGame();
  flushTriggers(charId);
}

function flushTriggers(charId) {
  if (gameState.chapterRun) return;
  const cfg = storyData.characters[charId];
  const st = gameState.chars[charId];
  if (!cfg || !st || !st.unlocked || st.playing || triggerTimers[charId]) return;

  st.pendingTriggers = st.pendingTriggers.filter(t=>cfg.nodes?.[t.nodeId] && !st.doneNodes.includes(t.nodeId));
  const idx = st.pendingTriggers.findIndex((t) => {
    if (t.nodeId !== "xt_ch2_r4" && !t.allowBeforeStart && cfg.startNode && !st.doneNodes.includes(cfg.startNode)) return false;
    if (t.waitReply && st.pendingOptions?.length > 0) return false;
    return checkCondition(t.condition, charId);
  });

  if (idx === -1) return;

  const nextTrigger = st.pendingTriggers[idx];
  triggerTimers[charId] = setTimeout(() => {
    delete triggerTimers[charId];
    if (gameState.chapterRun || st.playing) return;
    const realIdx = st.pendingTriggers.indexOf(nextTrigger);
    if (realIdx === -1 || st.doneNodes.includes(nextTrigger.nodeId) ||
        (nextTrigger.waitReply && st.pendingOptions.length) || !checkCondition(nextTrigger.condition,charId)) {
      flushTriggers(charId);
      return;
    }
    st.pendingTriggers.splice(realIdx, 1);
    if (nextTrigger.autoUnlockStart) st.started = true;
    playNode(charId, nextTrigger.nodeId);
    flushTriggers(charId);
  }, nextTrigger.fireAt ? Math.min(nextTrigger.delay ?? 1200, Math.max(0,nextTrigger.fireAt-Date.now())) : nextTrigger.delay);
}

function flushAllTriggers() {
  Object.keys(gameState.chars).forEach((id) => flushTriggers(id));
}

// ====== 剧情播放引擎 ======
function calcTypingTime(rawText, customTime) {
  if (customTime) return Math.min(customTime, 1800);
  const len = formatTextWithTime(rawText).length;
  const jitter = 0.88 + Math.random() * 0.24;
  return Math.min(Math.max((320 + len * 36) * jitter, 450), 1800);
}

function setTypingTitle(charId, text) {
  const st = gameState.chars[charId];
  st.typingText = text;
  if (activeCharId === charId) {
    chatTitleEl.textContent = text || storyData.characters[charId].name;
  }
}

function confirmPendingClinicBeforeCh3(doneCount = 0, remainingCredits = 1) {
  const nextVisit = doneCount + 1;
  const credits = Math.max(1, Number(remainingCredits || 1));
  const bookedRefund = credits * 500;
  const remainDeposit = Math.max(0, (4 - doneCount) * 500);
  const isFinal = nextVisit === 4 && credits === 1;
  const detail = isFinal
    ? `完成后可按约返还最后 ¥500 押金并完成第一阶段协议。若现在直接进入第三章，将视作放弃本次预约，最后 ¥500 押金无法返还。`
    : `你还有 ${credits} 次已预约诊疗待履约（可返还 ¥${bookedRefund}；当前已完成 ${doneCount}/4 次，尚有 ¥${remainDeposit} 预缴押金未返还）。若现在直接进入第三章，将视作放弃剩余预约及未返还押金。`;
  return new Promise((resolve) => {
    let mask = document.getElementById("vn-ch3-clinic-modal");
    if (!mask) {
      mask = document.createElement("div");
      mask.id = "vn-ch3-clinic-modal";
      mask.className = "vn-modal-mask";
      document.body.appendChild(mask);
    }
    mask.innerHTML = `
      <div class="vn-name-card">
        <h3>还有已预约未完成的诊疗</h3>
        <p>你已预约「${formatTextWithTime(`{{bb}}诊所第 ${nextVisit} 次诊疗`)}」，${detail}</p>
        <div class="vn-name-actions">
          <button class="vn-btn vn-btn-primary" id="vn-clinic-go">先去完成诊疗</button>
          <button class="vn-btn vn-btn-ghost" id="vn-clinic-forfeit">放弃押金并进入第三章</button>
        </div>
      </div>`;
    mask.classList.remove("hidden");
    const close = (val) => {
      mask.classList.add("hidden");
      resolve(val);
    };
    mask.querySelector("#vn-clinic-go").onclick = () => close("go_clinic");
    mask.querySelector("#vn-clinic-forfeit").onclick = () => close("forfeit");
  });
}

async function handleOptionClick(charId, opt) {
  if (!gameReady || staleTabLocked || saveCorruptedLocked || isStaggerGateActive(charId)) return;
  if (gameState.chapterRun) return selectChapterOption(charId,opt);
  const isChapterTransition = isChapterTransitionOption(opt);
  if (isChapterTransition && (extraChaptersFailed || !chapterIndex.has(opt.next))) {
    showToast("第 3–5 章扩展剧情尚未加载成功，请先点击重试加载后再进入第三章");
    return;
  }
  if (isChapterTransition) {
    const blocker = getBlockingChatForActionBar(charId);
    if (blocker) {
      showToast(`请先前往「${blocker.name}」${blocker.shortTag || "处理"}（${blocker.reason}），处理后再进入第三章`);
      return;
    }
    const pendingCh2Acts = (gameState.pendingActions || []).filter((id) => {
      const act = storyData.actions?.[id];
      if (!act || act.chapterNode || act.repeatable) return false;
      if (gameState.doneActions.includes(id)) return false;
      return checkCondition(act.condition);
    });
    if (pendingCh2Acts.length > 0) {
      const firstAct = storyData.actions?.[pendingCh2Acts[0]];
      const actTitle = formatTextWithTime(firstAct?.title || "未完成待办");
      showToast(`还有未完成的第二章待办「${actTitle}」，请先处理后再进入第三章`);
      return;
    }
    const clinicDoneCount = gameState.actionCounts.act_baibing_clinic || 0;
    const clinicCredits = Math.max(
      Number(gameState.flags.bb_clinic_credits || 0),
      gameState.pendingActions.includes("act_baibing_clinic") ? 1 : 0
    );
    const hasUnfulfilledClinic = Boolean(
      (gameState.pendingActions.includes("act_baibing_clinic") || Number(gameState.flags.bb_clinic_credits || 0) > 0) &&
      clinicDoneCount < 4 &&
      (gameState.flags.bb_deposit_paid || gameState.flags.bb_ch2_4th_booked)
    );
    if (hasUnfulfilledClinic) {
      const decision = await confirmPendingClinicBeforeCh3(clinicDoneCount, clinicCredits);
      if (decision === "go_clinic") {
        closeChat();
        startCutscene("act_baibing_clinic");
        return;
      }
      if (decision !== "forfeit") return;
      gameState.flags.bb_clinic_credits = 0;
      gameState.flags.bb_clinic_forfeited = true;
      gameState.flags.bb_ch2_4th_booked = false;
      if (clinicDoneCount < 4) gameState.flags.bb_ch2_complete = false;
      gameState.pendingActions = gameState.pendingActions.filter((id) => id !== "act_baibing_clinic");
      saveGame();
    }
    const massageCredits = Number(gameState.flags.xt_massage_credits || 0);
    const hasUnfulfilledMassage = Boolean(gameState.pendingActions.includes("act_xiaotao_massage") && massageCredits > 0);
    if (hasUnfulfilledMassage) {
      const mDec = await confirmPendingMassageBeforeCh3(massageCredits);
      if (mDec === "go_massage") {
        closeChat();
        startCutscene("act_xiaotao_massage");
        return;
      }
      if (mDec !== "forfeit") return;
      gameState.flags.xt_massage_credits = 0;
      gameState.flags.xt_massage_forfeited = true;
      gameState.pendingActions = gameState.pendingActions.filter((id) => id !== "act_xiaotao_massage");
      saveGame();
    }
  }
  const cfg = storyData.characters[charId];
  const st = gameState.chars[charId];
  // F2 / P0-01: ensure opening parent node is marked done when choosing any real opening reply
  if (opt.next) {
    const parentRule = OPENING_NODE_RULES.find((r) => r.charId === charId && getOpeningChildNextSet(r.charId, r.openNode).has(opt.next));
    if (parentRule && !st.doneNodes.includes(parentRule.openNode)) {
      st.doneNodes.push(parentRule.openNode);
    }
  }
  // P1-05: normalize legacy v17 clinic booking option that prematurely set bb_ch2_complete
  if (opt.addAction === "act_baibing_clinic" && opt.effects?.flag === "bb_ch2_complete") {
    opt.effects = { ...opt.effects, flag: "bb_ch2_4th_booked" };
  }
  const neededMoney = getOptionMoneyCost(opt);
  const canOverdraft = Boolean(opt.allowOverdraft || opt.effects?.allowOverdraft || charId === "baibing");
  if (neededMoney > 0 && gameState.money < neededMoney && !canOverdraft) {
    showToast(`余额不足，需 ¥${neededMoney}`);
    renderOptions(charId);
    return;
  }
  // H01 + H03: Validate and run Ch2->Ch3 chapter transition as ONE atomic transaction before mutating state
  if (!gameState.chapterRun && opt.next && !opt.recallChallenge && (chapterIndex.has(opt.next) || /^c[3-5][a-z]?_/.test(String(opt.next)))) {
    if (!isLegalPreChapterTransitionOption(charId, opt, gameState)) {
      showToast("当前对话选项不是合法的跨章入口");
      renderOptions(charId);
      return;
    }
    const replyText = opt.sendText !== undefined ? opt.sendText : (opt.transfer ? "" : opt.text);
    return updateChapter(() => {
      st.pendingOptions = [];
      if (replyText) {
        pushHistory(charId, {
          type: "text",
          side: "right",
          text: formatTextWithTime(replyText),
          blocked: false
        }, formatTextWithTime(replyText));
      }
      if (opt.effects) {
        applyEffectsObj(opt.effects, charId);
        if (opt.effects.money) {
          const m = Number(opt.effects.money);
          recordTransaction(m, m > 0 ? `入账 · ${cfg.name}` : `支出 · ${cfg.name}`, opt.effects.moneyNote || "", false, { allowOverdraft: canOverdraft });
        }
      }
      if (opt.incFlags) {
        for (const [k, d] of Object.entries(opt.incFlags)) gameState.flags[k] = (gameState.flags[k] || 0) + d;
      }
      gameState.flags.pure_love_route ??= !!(gameState.flags.ch2_pure_start || gameState.flags.hx_pure_defend);
      gameState.chapterRun ??= { xtAffection: 0 };
      gameState.chapterRun.ending = null;
      gameState.chapterRun.endingSnapshot = null;
      gameState.pendingActions = [];
      archiveSkippedCh12Chats();
      // Keep the validated v12–37 transition token, including for saved Thursday replies.
      stageChapter(chapterIndex.has("c3a_fri_landing") ? "c3a_fri_landing" : opt.next);
    });
  }

  st.pendingOptions = [];
  renderOptions(charId);

  let sentItem = null;

  if (opt.transfer) {
    const amt = Number(opt.transfer.amount || 0);
    const transferAff = opt.transfer.affection !== undefined
      ? opt.transfer.affection
      : (opt.effects?.affection !== undefined ? 0 : Math.min(15, Math.max(2, Math.floor(amt / 200))));

    if (transferAff !== 0 && !cfg.isGroup) {
      st.affection = Math.max(0, Math.min(100, st.affection + transferAff));
      showToast(!guideMode ? `已转账 ¥${amt}` : `已转账 ¥${amt} · ${cfg.name}好感 ${transferAff > 0 ? "+" : ""}${transferAff}`);
    }

    sentItem = pushHistory(charId, {
      type: "transfer",
      side: "right",
      amount: amt,
      note: opt.transfer.note || "转账给你",
      accepted: opt.transfer.accepted ?? true
    }, `[转账] ¥${amt}`);

    recordTransaction(-amt, `转账给 ${cfg.name}`, opt.transfer.note || "微信转账", true, { allowOverdraft: canOverdraft });
  }

  const replyText = opt.sendText !== undefined ? opt.sendText : (opt.transfer ? "" : opt.text);
  if (replyText) {
    const msgPayload = {
      type: "text",
      side: "right",
      text: formatTextWithTime(replyText),
      blocked: false
    };

    if (opt.recallChallenge) {
      msgPayload.recallChallenge = {
        ...opt.recallChallenge,
        sentAt: Date.now(),
        checksDone: 0,
        caught: false,
        resolved: false
      };
    }

    sentItem = pushHistory(charId, msgPayload, formatTextWithTime(replyText));
  }

  if (opt.cost && !opt.transfer) {
    recordTransaction(-Number(opt.cost), opt.costTitle || `消费 · ${cfg.name}`, opt.costNote || "", true, { allowOverdraft: canOverdraft });
  }

  if (opt.effects) {
    applyEffectsObj(opt.effects, charId);
    if (opt.effects.money) {
      const m = Number(opt.effects.money);
      recordTransaction(m, m > 0 ? `入账 · ${cfg.name}` : `支出 · ${cfg.name}`, opt.effects.moneyNote || "", true, { allowOverdraft: canOverdraft });
    }
    saveGame();
  }

  if (opt.incFlags) {
    for (const [k, d] of Object.entries(opt.incFlags)) gameState.flags[k] = (gameState.flags[k] || 0) + d;
    saveGame();
  }

  if (opt.addAction) {
    if (opt.addAction === "act_xiaotao_massage") {
      gameState.flags.xt_massage_credits = Number(gameState.flags.xt_massage_credits || 0) + 1;
      gameState.flags.xt_massage_forfeited = false;
    } else if (opt.addAction === "act_baibing_clinic") {
      const doneClinic = Number(gameState.actionCounts?.act_baibing_clinic || 0);
      gameState.flags.bb_clinic_credits = Math.min(Math.max(0, 4 - doneClinic), Number(gameState.flags.bb_clinic_credits || 0) + 1);
      gameState.flags.bb_clinic_forfeited = false;
    }
    addPendingAction(opt.addAction);
    saveGame();
  }

  if (opt.blocked && sentItem) {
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

  triggerOtherConfig(opt.triggerOther);
  syncWorldState(true);

  if (opt.next && !opt.recallChallenge) {
    if (chapterIndex.has(opt.next)) return jumpToNode(opt.next);
    playNode(charId, opt.next);
  }
}

function normalizeDynamicTimeText(str) {
  return String(str || "")
    .replace(/\d{1,2}:\d{2}/g, "<TIME>")
    .replace(/(凌晨|清晨|上午|中午|下午|傍晚|晚上|深夜)/g, "<PERIOD>");
}

function legacyHistoryMatchesNodeMsg(h, rawMsg) {
  if (!h) return false;
  const msg = typeof rawMsg === "string" ? { type: "text", text: rawMsg } : (rawMsg || {});
  const type = msg.type || "text";
  if (type === "fake_typing") return true;
  if (type === "time_divider") return h.type === "time_divider";
  if (type === "notice") return h.type === "notice" && formatSavedText(h.text) === formatTextWithTime(msg.text);
  if (type === "recall") {
    if (h.type === "notice" && /撤回了一条消息/.test(h.text || "")) return true;
    if (h.type === "text" && h.side !== "right") {
      if (msg.screenshotFlag && h.screenshotFlag === msg.screenshotFlag) return true;
      return normalizeDynamicTimeText(formatSavedText(h.text)) === normalizeDynamicTimeText(formatTextWithTime(msg.text));
    }
    return false;
  }
  if (h.side === "right") return false;
  if (type === "transfer") return h.type === "transfer" && Number(h.amount) === Number(msg.amount || 0);
  if (type === "voice") return h.type === "voice";
  if (type === "image" || type === "video" || type === "sticker") {
    if (h.type !== type) return false;
    const src = resolveMediaSrc(msg.src);
    return !src || !h.src || h.src === src;
  }
  if (h.type !== "text") return false;
  const expected = formatTextWithTime(msg.text);
  const actual = formatSavedText(h.text);
  if (actual === expected) return true;
  if (/\{\{(realTime|timePeriod)\}\}/.test(msg.text || "")) {
    return normalizeDynamicTimeText(actual) === normalizeDynamicTimeText(expected);
  }
  return false;
}

// v17 saves interrupted mid-node keep activeNode but have no cursor/runId, and their
// delivered messages carry no nodeMsgKey. Match the delivered prefix against the tail of
// history, tag those items, and advance the cursor so the resume neither duplicates nor drops.
function adoptLegacyNodeMessages(st, node, runId) {
  const msgs = node.messages || [];
  // Filter out player transfer-claim notices inserted between node messages (e.g. claiming ¥800 mid-node)
  const hist = (st.history || []).filter((h) => !(h && h.type === "notice" && /^你已收取 .+ 的转账/.test(h.text || "")));
  for (let k = msgs.length; k >= 1; k--) {
    const storedIdx = [];
    for (let i = 0; i < k; i++) {
      const m = typeof msgs[i] === "string" ? { type: "text" } : (msgs[i] || {});
      if (m.type !== "fake_typing") storedIdx.push(i);
    }
    if (!storedIdx.length || hist.length < storedIdx.length) continue;
    const tail = hist.slice(hist.length - storedIdx.length);
    if (storedIdx.every((mi, j) => !tail[j].nodeMsgKey && legacyHistoryMatchesNodeMsg(tail[j], msgs[mi]))) {
      let resumeCursor = k;
      storedIdx.forEach((mi, j) => {
        tail[j].nodeMsgKey = runId + "#" + mi;
        const m = typeof msgs[mi] === "string" ? { type: "text" } : (msgs[mi] || {});
        if (m.type === "recall" && tail[j].type === "text") {
          tail[j].recallPhase = "visible";
          tail[j].recallAt = tail[j].recallAt || Date.now();
          tail[j].recallSender = m.sender;
          resumeCursor = Math.min(resumeCursor, mi);
        }
      });
      st.activeNodeCursor = resumeCursor;
      return;
    }
  }
}

async function playNode(charId, nodeId, resume = false) {
  if (gameState.chapterRun) return;
  if (nodeId === "xt_ch2_r4") gameState.chars[charId].started = true;
  const cfg = storyData.characters[charId];
  const node = cfg?.nodes?.[nodeId];
  const st = gameState.chars[charId];
  if (!node || !st) return;

  if (st.playing) {
    if (st.activeNode !== nodeId) enqueueTrigger(charId,nodeId,{allowBeforeStart:true,delay:0});
    return;
  }
  if ((!node.messages || node.messages.length === 0) && node.branches?.length) {
    const matched = node.branches.find((b) => checkCondition(b.condition, charId));
    if (matched?.next) return playNode(charId, matched.next);
    return;
  }

  st.pendingTriggers = (st.pendingTriggers || []).filter((t) => t.nodeId !== nodeId);
  const savedOptions = st.pendingOptions || [];
  const isResuming = Boolean(resume && st.activeNode === nodeId);
  if (!isResuming && st.doneNodes.includes(nodeId)) return;
  let legacyResume = false;
  if (!isResuming) {
    st.activeNode = nodeId;
    st.activeNodeCursor = 0;
    st.activeNodeSettled = false;
    st.activeNodeRunId = `${nodeId}_${Date.now()}_${msgSeq}`;
  } else {
    legacyResume = !st.activeNodeRunId && !Number.isFinite(st.activeNodeCursor);
    st.activeNodeCursor = Number.isFinite(st.activeNodeCursor) ? st.activeNodeCursor : 0;
    st.activeNodeRunId = st.activeNodeRunId || `${nodeId}_resume_${msgSeq}`;
  }
  const runId = st.activeNodeRunId;
  if (isResuming && legacyResume) adoptLegacyNodeMessages(st, node, runId);
  st.playing = true;
  if (activeCharId === charId) renderOptions(charId);
  saveGame();

  const msgs = node.messages || [];
  const hasNodeMsg = (key, fallbackPred) => st.history.some((h) => h.nodeMsgKey === key || (fallbackPred && fallbackPred(h)));

  for (let i = st.activeNodeCursor; i < msgs.length; i++) {
    if (gameState.chapterRun) return;
    const rawMsg = msgs[i];
    const msg = typeof rawMsg === "string" ? { type: "text", text: rawMsg } : rawMsg;
    const msgKey = `${runId}#${i}`;

    if (msg.type === "time_divider") {
      const txt = formatTextWithTime(msg.text || "{{gameTime}}");
      if (!hasNodeMsg(msgKey)) {
        pushHistory(charId, { type: "time_divider", text: txt, nodeMsgKey: msgKey });
      }
    } else if (msg.type === "notice") {
      const txt = formatTextWithTime(msg.text);
      if (!hasNodeMsg(msgKey)) {
        pushHistory(charId, { type: "notice", text: txt, nodeMsgKey: msgKey });
        await sleep(300);
      }
    } else if (msg.type === "fake_typing") {
      if (!cfg.isGroup) setTypingTitle(charId, "对方正在输入...");
      await sleep(msg.duration || 2200);
      if (!cfg.isGroup) setTypingTitle(charId, null);
      await sleep(msg.gap || 700);
    } else if (msg.type === "recall") {
      let item = st.history.find((h) => h.nodeMsgKey === msgKey);
      const stayMs = msg.stay || (msg.screenshotFlag ? 5000 : 1800);
      if (!item) {
        await sleep(350 + Math.random() * 300);
        if (!cfg.isGroup) setTypingTitle(charId, "对方正在输入...");
        await sleep(calcTypingTime(msg.text, msg.typingTime));
        if (!cfg.isGroup) setTypingTitle(charId, null);

        const text = formatTextWithTime(msg.text);
        item = pushHistory(charId, {
          type: "text",
          side: "left",
          sender: msg.sender,
          text,
          nodeMsgKey: msgKey,
          recallPhase: "visible",
          recallAt: Date.now() + stayMs,
          recallSender: msg.sender,
          screenshotFlag: msg.screenshotFlag || null,
          screenshotToast: msg.screenshotToast || null
        }, text);
        saveGame();
      }
      if (item && item.type === "text" && item.recallPhase !== "recalled") {
        const remain = Math.max(0, (item.recallAt || 0) - Date.now());
        if (remain > 0) await sleep(remain);

        const senderName = resolveSender(cfg, item.recallSender || msg.sender).name;
        const noticeText = `"${senderName}" 撤回了一条消息`;
        const idx = st.history.findIndex((h) => h.id === item.id);
        if (idx !== -1) {
          st.history[idx] = { id: item.id, type: "notice", text: noticeText, nodeMsgKey: msgKey, recallPhase: "recalled" };
        }
        st.lastMsg = "[撤回了一条消息]";
        if (activeCharId === charId) {
          const oldEl = chatBox.querySelector(`[data-msg-id="${item.id}"]`);
          if (oldEl) oldEl.replaceWith(createMessageNode({ type: "notice", text: noticeText }, charId, false));
        }
        renderChatList();
        saveGame();
        await sleep(600);
      }
    } else if (msg.type === "transfer") {
      const amt = Number(msg.amount || 0);
      const noteTxt = formatTextWithTime(msg.note || "请收款");
      const alreadySent = hasNodeMsg(
        msgKey,
        (h) => h.type === "transfer" && h.side === "left" && !h.voided && Number(h.amount) === amt && (!h.nodeId || h.nodeId === nodeId)
      );
      if (!alreadySent && !hasTransferReceipt(charId, nodeId, amt, noteTxt)) {
        await sleep(500);
        pushHistory(charId, {
          type: "transfer",
          side: "left",
          sender: msg.sender,
          amount: amt,
          note: noteTxt,
          acceptEffects: msg.acceptEffects || null,
          accepted: false,
          nodeId,
          nodeMsgKey: msgKey
        }, `[转账] ¥${amt}`);
        await sleep(450);
      }
    } else if (msg.type === "voice") {
      if (!hasNodeMsg(msgKey)) {
        await sleep(350);
        if (!cfg.isGroup) setTypingTitle(charId, "对方正在讲话...");
        await sleep(Math.min((msg.duration || 4) * 320, 2000));
        if (!cfg.isGroup) setTypingTitle(charId, null);
        pushHistory(charId, {
          type: "voice",
          side: "left",
          sender: msg.sender,
          duration: msg.duration || 5,
          audio: resolveMediaSrc(msg.audio || msg.src) || "",
          transcript: msg.transcript || "",
          nodeMsgKey: msgKey
        }, "[语音]");
        await sleep(400);
      }
    } else if (msg.type === "image") {
      if (!hasNodeMsg(msgKey)) {
        await sleep(550);
        pushHistory(charId, { type: "image", side: "left", sender: msg.sender, src: resolveMediaSrc(msg.src), placeholder: msg.placeholder, recorderCard: msg.recorderCard, nodeMsgKey: msgKey }, "[图片]");
        await sleep(450);
      }
    } else if (msg.type === "video") {
      if (!hasNodeMsg(msgKey)) {
        await sleep(550);
        pushHistory(charId, { type: "video", side: "left", sender: msg.sender, src: resolveMediaSrc(msg.src), placeholder: msg.placeholder, nodeMsgKey: msgKey }, "[视频]");
        await sleep(450);
      }
    } else if (msg.type === "sticker") {
      if (!hasNodeMsg(msgKey)) {
        await sleep(400);
        pushHistory(charId, { type: "sticker", side: "left", sender: msg.sender, src: resolveMediaSrc(msg.src), placeholder: msg.placeholder, nodeMsgKey: msgKey }, "[动画表情]");
        await sleep(400);
      }
    } else {
      const text = formatTextWithTime(msg.text);
      if (!hasNodeMsg(msgKey)) {
        await sleep(180 + Math.random() * 180);
        if (!cfg.isGroup) setTypingTitle(charId, "对方正在输入...");
        await sleep(calcTypingTime(msg.text, msg.typingTime));
        if (!cfg.isGroup) setTypingTitle(charId, null);
        pushHistory(charId, {
          type: "text",
          side: "left",
          sender: msg.sender,
          mentionMe: Boolean(msg.mentionMe),
          text,
          nodeMsgKey: msgKey
        }, text);
        await sleep(140 + Math.random() * 140);
      }
    }

    st.activeNodeCursor = i + 1;
    saveGame();
  }

  if (gameState.chapterRun) return;
  st.playing = false;
  if (!st.activeNodeSettled) {
    st.activeNodeSettled = true;
    if (!st.doneNodes.includes(nodeId)) st.doneNodes.push(nodeId);
    if (node.addAction) addPendingAction(node.addAction);
  }
  st.activeNode = null;
  st.activeNodeCursor = 0;
  st.activeNodeRunId = null;

  syncWorldState(true);

  if (node.branches?.length) {
    const matched = node.branches.find((b) => checkCondition(b.condition, charId));
    if (matched?.next) {
      saveGame();
      return playNode(charId, matched.next);
    }
  }

  if (node.options?.length) {
    st.pendingOptions = node.options;
  } else if (node.clearOptions) {
    st.pendingOptions = [];
  } else {
    st.pendingOptions = savedOptions;
  }
  saveGame();
  renderChatList();
  renderActionBar();
  flushTriggers(charId);
  if (activeCharId === charId) renderOptions(charId);

  if (node.ending) {
    await sleep(500);
    showEndingCard(node.ending);
  }
}

// ====== 第三层：单人朋友圈 ======
function isFeedPrivate(charId) {
  return charId === "hexuan" && gameState.chapterRun?.ending === "END-07";
}

function renderSingleMomentsFeed(charId) {
  const cfg = storyData.characters[charId];
  const feedEl = document.getElementById("momentsFeed");
  feedEl.innerHTML = "";

  const visiblePosts = (cfg.moments || [])
    .map((post, idx) => {
      const postKey = post.id || `${charId}_${idx}`;
      const sortKey = post.condition
        ? (gameState.momentUnlockTimes[postKey] || 1000000 + (post.order || 0))
        : (post.order || 0);
      return { post, postKey, sortKey };
    })
    .filter(({ post }) => !isFeedPrivate(charId) && isMomentUnlocked(post, charId))
    .sort((a, b) => b.sortKey - a.sortKey);

  if (!visiblePosts.length) {
    feedEl.innerHTML = `<div class="moments-empty">朋友仅展示最近三天的朋友圈</div>`;
    return;
  }

  visiblePosts.forEach(({ post, postKey }) => {
    feedEl.appendChild(buildMomentCard(post, postKey, charId, cfg, false));
  });
}

function openMoments(charId) {
  const cfg = storyData.characters[charId];
  if (!cfg || cfg.isGroup) return;
  momentsCharId = charId;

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

  renderSingleMomentsFeed(charId);

  document.getElementById("momentsScroll").scrollTop = 0;
  if (!viewMoments.classList.contains("active")) {
    viewMoments.classList.add("active");
    history.pushState({ view: "moments", charId }, "");
  }
}

document.getElementById("momentsBackBtn").addEventListener("click", () => history.back());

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

// ====== 数值调试面板 ======
function renderDebugPanel() {
  debugBody.innerHTML = "";
  const reading = document.createElement("button");
  reading.className = "reading-switch";
  reading.id = "readingMode";
  const paint = () => {
    reading.textContent = guideMode ? "攻略模式 · 显示数值与路线提示" : "沉浸模式 · 显示回复原文与花费";
    reading.title = "点击切换阅读模式";
  };
  paint();
  reading.onclick = () => {
    guideMode = !guideMode;
    try { localStorage.setItem("wechat_vn_reading", guideMode ? "guide" : "read"); }
    catch { showToast("本次已切换，浏览器未能保存偏好"); }
    paint();
    renderActionBar();
    if (activeCharId) renderOptions(activeCharId);
  };
  debugBody.appendChild(reading);
  const theme = document.createElement("button");
  theme.id = "themeMode";
  theme.className = "reading-switch";
  const paintTheme = () => {
    const dark = document.body.classList.contains("dark-mode");
    theme.textContent = dark ? "深色外观 · 不随剧情时间变化" : "浅色外观 · 不随剧情时间变化";
    theme.title = dark ? "切换至浅色" : "切换至深色";
  };
  theme.onclick = () => {
    useDarkTheme(!document.body.classList.contains("dark-mode"));
    paintTheme();
  };
  paintTheme();
  debugBody.appendChild(theme);
  const advanced = document.createElement("details");
  advanced.className = "reading-advanced";
  advanced.innerHTML = "<summary>调整数值与重开游戏</summary>";
  debugBody.appendChild(advanced);

  const moneyRow = document.createElement("div");
  moneyRow.className = "debug-row";
  moneyRow.innerHTML = `
    <label>零钱余额</label>
    <input type="range" min="-10000" max="50000" step="500" value="${Math.max(-10000, Math.min(gameState.money, 50000))}" />
    <span class="debug-val">¥${gameState.money}</span>
  `;
  const moneyInput = moneyRow.querySelector("input");
  const moneyValEl = moneyRow.querySelector(".debug-val");
  moneyInput.addEventListener("input", (e) => { moneyValEl.textContent = `¥${e.target.value}`; });
  moneyInput.addEventListener("change", (e) => {
    const delta = Number(e.target.value) - gameState.money;
    recordTransaction(delta, "数值调试调整", "测试面板", false, { allowOverdraft: true });
    if (activeCharId) renderOptions(activeCharId);
    syncWorldState(true);
  });
  advanced.appendChild(moneyRow);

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
    syncWorldState(true);
  });
  advanced.appendChild(stageRow);

  const stressRow = document.createElement("div");
  stressRow.className = "debug-row";
  stressRow.innerHTML = `
    <label>全局压力值</label>
    <input type="range" min="0" max="100" value="${gameState.stress}" />
    <span class="debug-val">${gameState.stress}</span>
  `;
  const stressValEl = stressRow.querySelector(".debug-val");
  stressRow.querySelector("input").addEventListener("input", (e) => {
    gameState.stress = Number(e.target.value);
    stressValEl.textContent = gameState.stress;
    saveGame();
    if (activeCharId) renderOptions(activeCharId);
    syncWorldState(true);
  });
  advanced.appendChild(stressRow);

  const hintRow = document.createElement("div");
  hintRow.className = "debug-row";
  hintRow.innerHTML = `
    <label>测试期提示 (DEBUG_SHOW_HINTS)</label>
    <button class="vn-btn vn-btn-ghost" id="toggleDebugHintsBtn" style="padding:4px 10px;font-size:12px;">${DEBUG_SHOW_HINTS ? "开启" : "关闭"}</button>
  `;
  hintRow.querySelector("#toggleDebugHintsBtn").addEventListener("click", (e) => {
    DEBUG_SHOW_HINTS = !DEBUG_SHOW_HINTS;
    e.target.textContent = DEBUG_SHOW_HINTS ? "开启" : "关闭";
    if (activeCutscene) renderCutsceneLine();
    showToast("DEBUG_SHOW_HINTS 已设为 " + DEBUG_SHOW_HINTS);
  });
  advanced.appendChild(hintRow);

  Object.entries(storyData.characters || {}).forEach(([id, cfg]) => {
    if (cfg.isGroup) return;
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
      if (activeCharId) renderOptions(activeCharId);
      syncWorldState(true);
    });
    advanced.appendChild(row);
  });

  const resetBtn = document.createElement("button");
  resetBtn.textContent = "清空存档并重新开始";
  resetBtn.style.cssText = "width:100%;margin-top:10px;padding:10px;border:none;border-radius:6px;background:#FA5151;color:#fff;font-size:14px;cursor:pointer;";
  resetBtn.addEventListener("click", () => {
    if (confirm("确定清空所有聊天记录、账单和数值，重新开始吗？")) {
      resetGame();
    }
  });
  advanced.appendChild(resetBtn);
}

document.getElementById("openDebugBtn").addEventListener("click", () => {
  if (!gameReady) return;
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
async function fetchStory(url) {
  const signal = typeof AbortSignal !== "undefined" && AbortSignal.timeout?.(30000);
  return fetch(url,signal ? {signal} : {});
}

async function init() {
  history.replaceState({ view: "list" }, "");
  setInterval(tickRecallChallenges, 1000);
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("storage", (e) => {
      if (e && e.key === SAVE_KEY && !isInitializing && (gameReady || saveCorruptedLocked || hasPersistedSave)) checkExternalSaveConflict();
    });
  }
  if (typeof BroadcastChannel === "function") {
    try {
      saveSyncChannel = new BroadcastChannel(SAVE_SYNC_CHANNEL);
      saveSyncChannel.onmessage = (e) => {
        if (!e?.data || e.data.tabId === TAB_INSTANCE_ID) return;
        if (!isInitializing && (gameReady || saveCorruptedLocked || hasPersistedSave)) checkExternalSaveConflict();
      };
    } catch {}
  }

  let loadingLabel = "主剧情 (story.json)";
  isInitializing = true;
  pageInitStartedAt = Date.now();
  adoptedConcurrentMigration = false;
  preMigrationAdoptedDiskRaw = null;
  try {
    const res = await fetchStory(`story.json?v=${APP_ASSET_VERSION}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    storyData = await res.json();
    baseStoryCharIds = Object.keys(storyData.characters || {});

    // SVG avatars contain single quotes, including in CSS url() attributes.
    const avatarUrl = src => src?.replaceAll("'", "%27");
    storyData.playerAvatar = avatarUrl(storyData.playerAvatar);
    for (const cfg of Object.values(storyData.characters)) cfg.avatar = avatarUrl(cfg.avatar);
    if (globalPlayerAvatar && storyData.playerAvatar) {
      globalPlayerAvatar.style.backgroundImage = `url("${storyData.playerAvatar}")`;
    }

    const initStartedAt = pageInitStartedAt || Date.now();
    const savedResult = loadSavedDataDetailed();
    if (savedResult.status === "corrupted" || savedResult.status === "read_error") {
      saveCorruptedLocked = true;
      corruptedSaveRaw = savedResult.raw;
      corruptDetectedAt = Date.now();
      isInitializing = false;
      showCorruptedSaveModal(savedResult.raw, savedResult.error?.message);
      return;
    }
    const saved = savedResult.data;
    const initialDiskCanonical = saved ? stableStringify(saved) : null;
    if (saved) {
      // D05: Record disk baseline immediately before story_ch3_5.json fetch so single-tab 503 reset works cleanly
      if (saved.runId) gameState.runId = saved.runId;
      gameState.saveRevision = Number(saved.saveRevision || 0);
      hasPersistedSave = true;
      lastKnownDiskRaw = savedResult.raw;
    }
    gameState.chapterRun = saved?.chapterRun;
    if (!saved) await new Promise(resolve => VN_CH35.openNameSetupModal(gameState, resolve));
    gameState.names = VN_CH35.buildNameMap(saved?.names || gameState.names);
    document.getElementById("globalPlayerName").textContent = gameState.names.me;
    // Resolve display labels once. IDs, conditions and media paths stay independent of names.
    for (const cfg of Object.values(storyData.characters)) {
      cfg.name = formatTextWithTime(cfg.name);
      for (const member of Object.values(cfg.members || {})) {
        member.name = formatTextWithTime(member.name);
      }
    }
    try {
      loadingLabel = "第 3–5 章扩展剧情 (story_ch3_5.json)";
      const extra = await fetchStory(`story_ch3_5.json?v=${APP_ASSET_VERSION}`);
      if (!extra.ok) throw new Error(`HTTP ${extra.status}`);
      installChapters(await extra.json());
      extraChaptersFailed = false;
    } catch (error) {
      extraChaptersFailed = true;
      if (saved?.chapterRun) throw error;
      console.error("扩展章节加载失败", error);
      showToast("第 3–5 章加载失败，请点击重试加载");
    }
    // Use current captions, never captions already expanded with names in old saves.
    imageDescriptions.clear();
    for (const cfg of Object.values(storyData.characters)) {
      for (const node of Object.values(cfg.nodes || {})) {
        for (const m of node.messages || []) {
          if (m.type === "image" && m.src && m.placeholder) imageDescriptions.set(m.src, m.placeholder);
        }
      }
    }
    if (saved) {
      migratePreValidationLegacySave(saved);
      const storyValidation = validateSavedAgainstStory(saved);
      if (!storyValidation.ok) {
        saveCorruptedLocked = true;
        corruptedSaveRaw = savedResult.raw;
        corruptDetectedAt = Date.now();
        isInitializing = false;
        gameReady = false;
        showCorruptedSaveModal(savedResult.raw, storyValidation.reason);
        return;
      }
    }
    const now = saved
      ? Math.max(...Object.values(saved.chars || {}).map((c) => Number(c?.updatedAt || 0)), 1700000000000)
      : Date.now();

    if (saved) {
      msgSeq = saved.msgSeq || 1;
      gameState.runId = saved.runId || generateRunId();
      gameState.saveRevision = Number(saved.saveRevision || 0);
      hasPersistedSave = true;
      lastKnownDiskRaw = savedResult.raw;
      gameState.stage = saved.stage ?? 1;
      gameState.gameTime = saved.gameTime || storyData.initialGameTime || "周五 16:30";
      gameState.stress = saved.stress ?? 30;
      gameState.money = saved.money ?? (storyData.initialMoney ?? 8000);
      gameState.flags = saved.flags || {};
      gameState.endings = saved.endings || [];
      gameState.pendingActions = saved.pendingActions || [];
      gameState.doneActions = saved.doneActions || [];
      gameState.actionCounts = saved.actionCounts || {};
      gameState.transactions = saved.transactions || [];
      gameState.momentUnlockTimes = saved.momentUnlockTimes || {};
      gameState.likedMoments = saved.likedMoments || {};
      gameState.likeRewarded = saved.likeRewarded || {};
      gameState.hasUnreadMoment = saved.hasUnreadMoment || false;
      gameState.timelineRank = saved.timelineRank || 0;
      gameState.reachedNodes = saved.reachedNodes || [];
      gameState.receiptKeys = saved.receiptKeys || {};
      gameState.migrationVersion = saved.migrationVersion || 0;
    } else {
      gameState.runId = generateRunId();
      gameState.saveRevision = 0;
      hasPersistedSave = false;
      gameState.gameTime = storyData.initialGameTime || "周五 16:30";
      gameState.money = storyData.initialMoney ?? 8000;
      gameState.transactions = [
        {
          id: "tx_init",
          title: "上月工资结余",
          note: "初始零钱",
          amount: gameState.money,
          type: "in",
          time: "本月1日",
          ts: 0,
          isReal: false,
          shocked: true,
          balanceAfter: gameState.money
        }
      ];
    }

    const interruptedNodes = [];
    Object.entries(storyData.characters).forEach(([id, cfg], idx) => {
      const savedChar = saved?.chars?.[id];
      if (savedChar) {
        savedChar.playing = false;
        savedChar.typingText = null;
        savedChar.unlocked = savedChar.unlocked ?? !cfg.unlockCondition;
        const rawAff = Number(savedChar.affection);
        savedChar.affection = Math.max(0, Math.min(100, Number.isFinite(rawAff) ? rawAff : (cfg.initialAffection ?? 50)));
        savedChar.history = Array.isArray(savedChar.history) ? savedChar.history : [];
        savedChar.doneNodes = savedChar.doneNodes || [];
        savedChar.pendingOptions = Array.isArray(savedChar.pendingOptions) ? savedChar.pendingOptions : [];
        savedChar.pendingTriggers = savedChar.pendingTriggers || [];
        if (!savedChar.history || savedChar.history.length === 0) {
          savedChar.started = false;
          savedChar.activeNode = null;
          savedChar.activeNodeCursor = 0;
        } else if (savedChar.activeNode && !savedChar.activeNodeSettled && !gameState.chapterRun && cfg.nodes?.[savedChar.activeNode]) {
          interruptedNodes.push({ id, nodeId: savedChar.activeNode });
        } else {
          savedChar.activeNode = null;
        }
        gameState.chars[id] = savedChar;
      } else {
        gameState.chars[id] = {
          affection: cfg.initialAffection ?? 50,
          unlocked: !cfg.unlockCondition,
          hasMention: Boolean(cfg.initialMention),
          history: [],
          pendingOptions: [],
          doneNodes: [],
          pendingTriggers: [],
          playing: false,
          typingText: null,
          activeNode: null,
          activeNodeCursor: 0,
          activeNodeSettled: false,
          started: false,
          unread: cfg.initialUnread ?? 1,
          lastMsg: formatTextWithTime(cfg.initialPreview || "点击查看消息"),
          lastTime: getGameClockShort(),
          updatedAt: now - idx * 1000
        };
      }
    });

    if (saved?.chars && typeof saved.chars === "object") {
      for (const [id, savedChar] of Object.entries(saved.chars)) {
        if (!gameState.chars[id] && savedChar && typeof savedChar === "object") {
          gameState.chars[id] = savedChar;
        }
      }
    }

    if (gameState.hasUnreadMoment) {
      tabMomentsDot.classList.remove("hidden");
    }

    const defaultFlags = {
      bb_tribute_score: 0, bb_mommy_score: 0, bb_sessions: 0, bb_suspicion: 0,
      bb_dual_invited: false, bb_escaped: false, bb_nda_signed: false,
      ayi_affection: 0, ayi_resentment: 0, ayi_betrayal_spotted: false, self_audit_backup: false,
      hx_pure_bond: 0, hx_yield_score: 0, hx_lied_about_xt: false, hx_trust_broken: false,
      boss_shield_promised: false, hearing_mutual_loss: false
    };
    for (const [k, v] of Object.entries(defaultFlags)) {
      if (gameState.flags[k] === undefined) gameState.flags[k] = v;
    }
    if (gameState.chapterRun?.id) {
      const rank = getChapterNodeTimelineRank(gameState.chapterRun.id);
      if (rank > (gameState.timelineRank || 0)) gameState.timelineRank = rank;
      if (!gameState.reachedNodes.includes(gameState.chapterRun.id)) gameState.reachedNodes.push(gameState.chapterRun.id);
    }
    if (storyData.routes) restoreChapters();
    healLegacyStuckSaves(interruptedNodes);
    expirePendingRecallItems();
    schedulePendingRecallTimers();
    updateGameTimeUI();
    syncWorldState(false);
    renderChatList();
    renderGlobalMoments();
    renderWallet();
    gameReady = true;
    tickRecallChallenges();
    const needsInitSave = (!extraChaptersFailed || !saved) && (
      !saved
      || !saved.runId
      || Number(saved.saveRevision || 0) < 1
      || stableStringify(buildSavePayload(gameState.saveRevision)) !== initialDiskCanonical
    );
    pendingInitMigration = Boolean(saved && needsInitSave && !adoptedConcurrentMigration);
    isInitializing = false;
    if (needsInitSave && !adoptedConcurrentMigration) {
      await saveGame({ isInitMigration: Boolean(saved), isNewRunInit: !saved, initStartedAt });
      pendingInitMigration = false;
    } else if (saved) {
      await syncBaselineToIdb(savedResult.raw, gameState.runId, gameState.saveRevision, initStartedAt);
    }
    interruptedNodes.forEach(({ id, nodeId }) => playNode(id, nodeId, true));
    if (!gameState.chapterRun) {
      Object.entries(gameState.chars).forEach(([cid, st]) => {
        if (!st?.unlocked || !Array.isArray(st.pendingTriggers)) return;
        st.pendingTriggers.slice().forEach((tr) => {
          if (tr && (tr.autoUnlockStart || tr.recallFollowup || tr.fireAt)) {
            const waitMs = Math.max(0, (tr.fireAt || 0) - Date.now());
            setTimeout(() => consumeScheduledTrigger(cid, tr.nodeId), waitMs);
          }
        });
      });
    }
    if (gameState.chapterRun?.ending && !gameState.chapterRun.endingModalDismissed && storyData.routes && !document.getElementById("vn-ending-modal")) showChapterEnding();
  } catch (err) {
    isInitializing = false;
    pendingInitMigration = false;
    gameReady = false;
    if (lastKnownDiskRaw === null && !hasPersistedSave && !saveCorruptedLocked) {
      try {
        const rawAtErr = localStorage.getItem(SAVE_KEY);
        if (rawAtErr !== null) {
          lastKnownDiskRaw = rawAtErr;
          hasPersistedSave = true;
          const parsedAtErr = JSON.parse(rawAtErr);
          if (parsedAtErr && typeof parsedAtErr === "object" && !Array.isArray(parsedAtErr)) {
            if (parsedAtErr.runId) gameState.runId = parsedAtErr.runId;
            gameState.saveRevision = Number(parsedAtErr.saveRevision || 0);
          }
        }
      } catch {}
    }
    const hasRawSave = (() => { try { return localStorage.getItem(SAVE_KEY) !== null; } catch { return false; } })();
    chatListEl.innerHTML = `
      <div class="moments-empty">
        <div>加载 ${loadingLabel} 失败：${err.message}</div>
        <div style="margin-top:8px;font-size:12px;color:#888;">你的本地存档已保留，请检查网络后重试。</div>
        <div style="display:flex;gap:8px;justify-content:center;margin-top:12px;">
          <button id="vnRetryLoadBtn" class="vn-btn vn-btn-primary" style="max-width:140px;">重新加载</button>
          ${hasRawSave ? `<button id="vnCatchResetBtn" class="vn-btn vn-btn-secondary" style="max-width:160px;">清空存档并开新局</button>` : ""}
        </div>
      </div>`;
    const retryBtn = document.getElementById("vnRetryLoadBtn");
    if (retryBtn) retryBtn.addEventListener("click", () => location.reload());
    const catchResetBtn = document.getElementById("vnCatchResetBtn");
    if (catchResetBtn) catchResetBtn.addEventListener("click", () => resetGame());
    console.error(err);
  }
}

const OPENING_NODE_RULES = [
  { charId: "hexuan", openNode: "hx_01", fallbackNexts: ["hx_01_sweet", "hx_01_warm", "hx_01_cold"] },
  { charId: "ayi", openNode: "ay_01", fallbackNexts: ["ay_02_hide", "ay_02_hold"] },
  { charId: "xiaotao", openNode: "xt_01", fallbackNexts: ["xt_02_book", "xt_02_skip"] },
  { charId: "baibing", openNode: "bb_01", fallbackNexts: ["bb_01_end"] }
];

function getOpeningChildNextSet(charId, openNode) {
  const opts = storyData?.characters?.[charId]?.nodes?.[openNode]?.options || [];
  const set = new Set(opts.map((o) => o?.next).filter(Boolean));
  if (set.size === 0) {
    const rule = OPENING_NODE_RULES.find((r) => r.charId === charId && r.openNode === openNode);
    (rule?.fallbackNexts || []).forEach((n) => set.add(n));
  }
  return set;
}

function isTimedRecallScreenshotFlag(flagName) {
  if (!flagName) return false;
  if (flagName === "ayi_evidence") return true;
  for (const cfg of Object.values(storyData?.characters || {})) {
    for (const node of Object.values(cfg?.nodes || {})) {
      if ((node?.messages || []).some((m) => m?.type === "recall" && m?.screenshotFlag === flagName)) {
        return true;
      }
    }
  }
  return false;
}

function isRefuseOrCaughtOvertimeState() {
  const wg = gameState.chars?.work_group;
  const lq = gameState.chars?.linqing;
  return Boolean(
    wg?.doneNodes?.includes("wg_done_refuse") ||
    gameState.flags?.lq_no_overtime ||
    lq?.doneNodes?.includes("lq_01_refuse") ||
    lq?.doneNodes?.includes("lq_01_caught")
  );
}

function isErroneousOvertimeTransfer(charId, item) {
  if (charId !== "linqing" || !item || item.type !== "transfer") return false;
  if (Number(item.amount || 0) !== 800) return false;
  if (!isRefuseOrCaughtOvertimeState()) return false;
  return Boolean(
    String(item.nodeMsgKey || "").startsWith("heal_lq_01_overtime") ||
    item.nodeId === "lq_01_overtime"
  );
}

function voidErroneousOvertimeTransfers() {
  const lq = gameState.chars?.linqing;
  if (!isRefuseOrCaughtOvertimeState() || !lq || !Array.isArray(lq.history)) return;
  let voidedAny = false;
  lq.history.forEach((h) => {
    if (!h || h.type !== "transfer") return;
    if (h.voided) {
      h.accepted = false;
      return;
    }
    if (!h.accepted && isErroneousOvertimeTransfer("linqing", h)) {
      h.voided = true;
      h.accepted = false;
      h.note = "已作废（旧版误发）";
      voidedAny = true;
    }
  });
  if (voidedAny) {
    lq.doneNodes = (lq.doneNodes || []).filter((nid) => nid !== "lq_01_overtime");
  }
}

function schedulePendingRecallTimers() {
  const now = Date.now();
  Object.entries(gameState.chars || {}).forEach(([cid, st]) => {
    if (!st || !Array.isArray(st.history)) return;
    st.history.forEach((item) => {
      if (item && item.type === "text" && item.recallPhase === "visible" && Number.isFinite(item.recallAt)) {
        const remain = Math.max(0, item.recallAt - now);
        setTimeout(() => {
          expirePendingRecallItems(cid);
        }, remain);
      }
    });
  });
}

function cleanupExpiredAndLegacyRecallItems(interruptedNodes = []) {
  const now = Date.now();
  Object.entries(gameState.chars || {}).forEach(([cid, st]) => {
    if (!st || !Array.isArray(st.history)) return;
    const cfg = storyData?.characters?.[cid];
    const activeEntry = interruptedNodes.find((x) => x.id === cid);
    const activeNodeDef = activeEntry ? cfg?.nodes?.[activeEntry.nodeId] : null;
    const activeCursor = Number.isFinite(st.activeNodeCursor) ? st.activeNodeCursor : 0;

    st.history.forEach((item, idx) => {
      if (!item || item.type !== "text" || item.side !== "left" || !item.screenshotFlag) return;
      if (!isTimedRecallScreenshotFlag(item.screenshotFlag)) return;

      let shouldRecall = false;
      if (Number.isFinite(item.recallAt)) {
        if (now >= item.recallAt) shouldRecall = true;
      } else {
        // Legacy v17/v18 item lacking recallAt: only keep if actively resuming this exact un-passed recall step
        let isActiveUnpassedRecallStep = false;
        if (activeNodeDef && Array.isArray(activeNodeDef.messages)) {
          const recallStepIdx = activeNodeDef.messages.findIndex(
            (m) => m?.type === "recall" && m?.screenshotFlag === item.screenshotFlag
          );
          if (recallStepIdx !== -1 && activeCursor <= recallStepIdx && !st.doneNodes.includes(activeEntry.nodeId)) {
            isActiveUnpassedRecallStep = true;
          }
        }
        if (!isActiveUnpassedRecallStep) {
          shouldRecall = true;
        }
      }

      if (shouldRecall) {
        const senderName = cfg ? resolveSender(cfg, item.recallSender || item.sender).name : "对方";
        const noticeText = `"${senderName}" 撤回了一条消息`;
        st.history[idx] = {
          id: item.id,
          type: "notice",
          text: noticeText,
          nodeMsgKey: item.nodeMsgKey,
          recallPhase: "recalled"
        };
        if (idx === st.history.length - 1) st.lastMsg = "[撤回了一条消息]";
      }
    });
  });
}

function ensureOpeningNodeConsistency(interruptedNodes = []) {
  if (gameState.chapterRun) return;
  const queued = (id, nodeId) => interruptedNodes.some((x) => x.id === id && x.nodeId === nodeId);
  OPENING_NODE_RULES.forEach(({ charId, openNode }) => {
    const st = gameState.chars[charId];
    if (!st || st.doneNodes.includes(openNode) || queued(charId, openNode)) return;
    const nextSet = getOpeningChildNextSet(charId, openNode);
    const hasChildDone = st.doneNodes.some((nid) => nextSet.has(nid));
    const hasOpeningPendingOpt = (st.pendingOptions || []).some((opt) => nextSet.has(opt?.next));
    const hasActiveChild = Boolean(st.activeNode && nextSet.has(st.activeNode));
    if (hasChildDone || hasOpeningPendingOpt || hasActiveChild) {
      st.doneNodes.push(openNode);
    }
  });
}

function ensureCh2ProgressionConsistency(interruptedNodes = []) {
  if (gameState.chapterRun) return;
  const hx = gameState.chars.hexuan;
  if (!hx) return;
  const queued = (nodeId) => interruptedNodes.some((x) => x.id === "hexuan" && x.nodeId === nodeId);
  const hasAct = (id) => gameState.pendingActions.includes(id) || gameState.doneActions.includes(id);

  // Tuesday entry (after act_monday_lunch or act_monday_pure)
  const monLunchDone = gameState.doneActions.includes("act_monday_lunch");
  const monPureDone = gameState.doneActions.includes("act_monday_pure");
  const pastTue = gameState.doneActions.includes("act_wednesday_start") || gameState.doneActions.includes("act_thursday_start");
  if ((monLunchDone || monPureDone) && !hasAct("act_tuesday_start") && !pastTue) {
    if (monPureDone && !queued("hx_ch2_r1_pure")) {
      const hasPureBody = hx.doneNodes.includes("hx_ch2_r1_pure") || hx.history.some((h) => /三人小群/.test(h.text || ""));
      if (hasPureBody) {
        hx.pendingTriggers = (hx.pendingTriggers || []).filter((t) => t.nodeId !== "hx_ch2_r1_pure");
        addPendingAction("act_tuesday_start");
      } else {
        hx.pendingTriggers = (hx.pendingTriggers || []).filter((t) => t.nodeId !== "hx_ch2_r1_pure");
        hx.activeNode = "hx_ch2_r1_pure";
        hx.activeNodeSettled = false;
        interruptedNodes.push({ id: "hexuan", nodeId: "hx_ch2_r1_pure" });
      }
    } else if (monLunchDone && !queued("hx_ch2_r1_lunch")) {
      const hasLunchBody = hx.history.some((h) => /在包间我吓死了/.test(h.text || ""));
      const hasLunchOpts = (hx.pendingOptions || []).some((o) => o?.next === "hx_ch2_r1_end");
      const hasLunchDone = hx.doneNodes.includes("hx_ch2_r1_lunch") || hx.doneNodes.includes("hx_ch2_r1_end");
      if (hasLunchBody || hasLunchDone) {
        hx.pendingTriggers = (hx.pendingTriggers || []).filter((t) => t.nodeId !== "hx_ch2_r1_lunch");
        addPendingAction("act_tuesday_start");
      } else if (hasLunchOpts) {
        hx.pendingTriggers = (hx.pendingTriggers || []).filter((t) => t.nodeId !== "hx_ch2_r1_lunch");
        const lunchNode = storyData.characters?.hexuan?.nodes?.hx_ch2_r1_lunch;
        if (lunchNode) {
          (lunchNode.messages || []).forEach((m, idx) => {
            if (m.type === "text") {
              const txt = formatTextWithTime(m.text);
              if (!hx.history.some((h) => h.type === "text" && formatSavedText(h.text) === txt)) {
                pushHistory("hexuan", { type: "text", side: "left", text: txt, nodeMsgKey: `heal_hx_ch2_r1_lunch#${idx}` }, txt);
              }
            }
          });
        }
        if (!hx.doneNodes.includes("hx_ch2_r1_lunch")) hx.doneNodes.push("hx_ch2_r1_lunch");
        addPendingAction("act_tuesday_start");
      } else {
        hx.pendingTriggers = (hx.pendingTriggers || []).filter((t) => t.nodeId !== "hx_ch2_r1_lunch");
        hx.activeNode = "hx_ch2_r1_lunch";
        hx.activeNodeSettled = false;
        interruptedNodes.push({ id: "hexuan", nodeId: "hx_ch2_r1_lunch" });
      }
    }
  }

  // Wednesday entry (after act_tuesday_start)
  const tueDone = gameState.doneActions.includes("act_tuesday_start");
  const pastWed = gameState.doneActions.includes("act_thursday_start");
  if (tueDone && !hasAct("act_wednesday_start") && !pastWed && !queued("hx_ch2_r2_life")) {
    const r2Evidence =
      hx.doneNodes.includes("hx_ch2_r2_life") ||
      hx.doneNodes.includes("hx_ch2_r2_end") ||
      (hx.pendingOptions || []).some((o) => o?.next === "hx_ch2_r2_end") ||
      hx.history.some((h) => /电影都快开场了/.test(h.text || ""));
    if (r2Evidence) {
      addPendingAction("act_wednesday_start");
    }
  }

  // Thursday entry (after act_wednesday_start)
  const wedDone = gameState.doneActions.includes("act_wednesday_start");
  if (wedDone && !hasAct("act_thursday_start") && !queued("hx_ch2_r3_life")) {
    const r3Evidence =
      hx.doneNodes.includes("hx_ch2_r3_life") ||
      hx.doneNodes.some((nid) => nid.startsWith("hx_ch2_r3_")) ||
      (hx.pendingOptions || []).some((o) => String(o?.next || "").startsWith("hx_ch2_r3_")) ||
      hx.history.some((h) => /今晚咱俩在家点外卖吃吧/.test(h.text || ""));
    if (r3Evidence) {
      addPendingAction("act_thursday_start");
    }
  }
}

function countRealClinicBookings(bbSt) {
  if (!bbSt || !Array.isArray(bbSt.history)) return 0;
  let count = 0;
  for (const h of bbSt.history) {
    if (!h || h.side !== "right") continue;
    if (h.type === "transfer" && Number(h.amount) === 2000) {
      count += 1;
    } else if (h.type === "text") {
      const txt = String(h.text || "");
      if (/准时到|诊室见|来诊所/.test(txt) && !/有点事|改天|不去|明晚再/.test(txt)) {
        count += 1;
      }
    }
  }
  return count;
}

function dedupeAcceptedOvertimeTransfers() {
  const lq = gameState.chars?.linqing;
  if (!lq || !Array.isArray(lq.history)) return;
  const active800 = lq.history.filter((h) => h && h.type === "transfer" && h.side === "left" && Number(h.amount) === 800 && !h.voided);
  if (active800.length <= 1) return;
  const paidTxCount = (gameState.transactions || []).filter((t) => t && t.type === "in" && Number(t.amount) === 800).length;
  const allowedAccepted = Math.max(1, paidTxCount);
  let keptAccepted = 0;
  active800.forEach((h) => {
    if (h.accepted) {
      keptAccepted += 1;
      if (keptAccepted > allowedAccepted) {
        h.duplicate = true;
        h.voided = true;
      }
    }
  });
}

function refreshLegacyPendingOptionNames() {
  // C04: Rebuild conditional Ch3-5 route options (e.g. c3c_fri_night_climax for hostile Ayi) & backfill sendText on pending Ch3-5 options
  const run = gameState.chapterRun;
  if (run?.id && chapterIndex.has(run.id)) {
    const entry = chapterIndex.get(run.id);
    const nodeOpts = entry?.node?.options;
    if (Array.isArray(nodeOpts) && nodeOpts.length > 0) {
      if (!entry.charId) {
        // Route node distributing options to per-character chats (e.g. c3c_fri_night_climax)
        const byChar = new Map();
        nodeOpts.forEach((co) => {
          if (!co || !co.charId) return;
          if (co.condition && !checkCondition(co.condition)) return;
          if (!byChar.has(co.charId)) byChar.set(co.charId, []);
          byChar.get(co.charId).push(co);
        });
        byChar.forEach((freshOpts, targetCid) => {
          const st = gameState.chars?.[targetCid];
          if (st && Array.isArray(st.pendingOptions) && st.pendingOptions.length > 0) {
            st.pendingOptions = freshOpts.map((o) => ({ ...o }));
          }
        });
      } else {
        const st = gameState.chars?.[entry.charId];
        if (st && Array.isArray(st.pendingOptions) && st.pendingOptions.length > 0) {
          const textCounts = new Map();
          st.pendingOptions.forEach((o) => {
            if (!o || typeof o.text !== "string") return;
            const norm = formatTextWithTime(o.text);
            textCounts.set(norm, (textCounts.get(norm) || 0) + 1);
          });
          st.pendingOptions.forEach((opt, optIdx) => {
            if (!opt) return;
            // N04: Match structural fingerprint (next/effects/flags/cost/replyMessages) before text so v26-mangled duplicate-text saves (queenAuto.json) heal cleanly
            const candidates = nodeOpts.filter((co) => {
              if (!co) return false;
              if (opt.next && co.next !== opt.next) return false;
              const sameEffects = stableStringify(opt.effects || {}) === stableStringify(co.effects || {});
              const sameInc = stableStringify(opt.incFlags || {}) === stableStringify(co.incFlags || {});
              const sameSet = stableStringify(opt.setFlags || {}) === stableStringify(co.setFlags || {});
              const sameCost = Number(opt.cost || 0) === Number(co.cost || 0);
              const sameReply = stableStringify(opt.replyMessages || []) === stableStringify(co.replyMessages || []);
              return sameEffects && sameInc && sameSet && sameCost && sameReply;
            });
            let match = null;
            if (candidates.length === 1) {
              match = candidates[0];
            } else {
              const normText = typeof opt.text === "string" ? formatTextWithTime(opt.text) : "";
              const isUniqueText = !!(normText && textCounts.get(normText) === 1);
              if (isUniqueText) {
                const pool = candidates.length > 1 ? candidates : nodeOpts;
                match = pool.find((co) => co && formatTextWithTime(co.text) === normText) || null;
              }
              if (!match && st.pendingOptions.length === nodeOpts.length && nodeOpts[optIdx] && (!opt.next || opt.next === nodeOpts[optIdx].next)) {
                match = nodeOpts[optIdx];
              }
            }
            if (match) {
              if (match.text !== undefined) opt.text = match.text;
              if (match.sendText !== undefined) {
                opt.sendText = match.sendText;
              } else {
                delete opt.sendText;
              }
            }
          });
        }
      }
    }
  }

  Object.entries(gameState.chars || {}).forEach(([cid, st]) => {
    if (!st || !Array.isArray(st.pendingOptions) || !st.pendingOptions.length) return;
    const cfg = storyData.characters?.[cid];
    if (!cfg?.nodes) return;
    // N03: Always re-align hx_ch2_r1_lunch options by full effects/incFlags/cost (heals v25-mangled via25.json saves)
    if (cid === "hexuan" && cfg.nodes.hx_ch2_r1_lunch?.options && st.pendingOptions.some((o) => o && o.next === "hx_ch2_r1_end")) {
      const lunchOpts = cfg.nodes.hx_ch2_r1_lunch.options;
      st.pendingOptions.forEach((opt) => {
        if (!opt || opt.next !== "hx_ch2_r1_end") return;
        const exact = lunchOpts.find((co) =>
          Number(opt.cost || 0) === Number(co.cost || 0) &&
          stableStringify(opt.effects || {}) === stableStringify(co.effects || {}) &&
          stableStringify(opt.incFlags || {}) === stableStringify(co.incFlags || {})
        );
        if (exact) {
          opt.text = exact.text;
          if (exact.sendText !== undefined) opt.sendText = exact.sendText;
        }
      });
    }
    const allNodes = Object.values(cfg.nodes);
    st.pendingOptions.forEach((opt) => {
      if (!opt) return;
      const needsNameRefresh = (typeof opt.sendText === "string" && /姓林的|艺姐/.test(opt.sendText))
        || (typeof opt.text === "string" && /姓林的|艺姐/.test(opt.text));
      const needsLabelRefresh = typeof opt.text === "string" && /私人生活R\d|推进时点\d|双椅伏笔|点开.+节拍语音|关掉语音提醒/.test(opt.text);
      const needsSendTextBackfill = Boolean(gameState.chapterRun) && opt.sendText === undefined && typeof opt.text === "string" && /【[^】]+】|加入黑名单|（-¥/.test(opt.text);
      if (!needsNameRefresh && !needsLabelRefresh && !needsSendTextBackfill) return;
      for (const n of allNodes) {
        if (!Array.isArray(n.options)) continue;
        const match = n.options.find((co) => {
          if (opt.recallChallenge && co.recallChallenge) return true;
          if (opt.addAction && co.addAction === opt.addAction) {
            if (opt.next && co.next !== opt.next) return false;
            if (Boolean(opt.transfer) !== Boolean(co.transfer)) return false;
            if (Number(opt.cost || 0) !== Number(co.cost || 0)) return false;
            return true;
          }
          if (opt.next && co.next === opt.next) {
            if (needsNameRefresh) {
              if (/接水|装糊涂/.test(opt.sendText || "") && /接水/.test(co.sendText || "")) return true;
              if (/嘴巴严|不动声色/.test(opt.sendText || "") && /嘴巴严/.test(co.sendText || "")) return true;
              if (/返点|不该看/.test(opt.sendText || "") && /返点/.test(co.sendText || "")) return true;
            }
            if (needsLabelRefresh || needsSendTextBackfill) {
              // B03: Match full effects, incFlags, setFlags, and cost so distinct options sharing next never collide
              const sameCost = Number(opt.cost || 0) === Number(co.cost || 0);
              const sameEffects = stableStringify(opt.effects || {}) === stableStringify(co.effects || {});
              const sameInc = stableStringify(opt.incFlags || {}) === stableStringify(co.incFlags || {});
              const sameSet = stableStringify(opt.setFlags || {}) === stableStringify(co.setFlags || {});
              if (sameCost && sameEffects && sameInc && sameSet) return true;
            }
          }
          return false;
        });
        if (match) {
          if (match.sendText !== undefined) opt.sendText = match.sendText;
          if (match.text !== undefined) opt.text = match.text;
          break;
        }
      }
      if (typeof opt.text === "string") {
        opt.text = opt.text.replace(/推进时点2/g, "进入第二章").replace(/，私人生活R\d+/g, "").replace(/私人生活R\d+/g, "");
      }
    });
  });
}

function migrateLegacyHistoryEntries() {
  if (!storyData || !gameState?.chars) return;

  // Build V14 option-label -> spoken sendText replacement map dynamically from storyData (no hardcoded names)
  const sendTextMap = new Map();
  // Older saves may contain a rendered choice but no saved name map.
  const legacyGfLabels = [];
  // The v35 label no longer appears in the current choice table.
  const oldDisclosure = "他就是冲着我来的！次卧确实临时借给朋友住了两天，是我没提前告诉你，明天我就让她搬走。";
  sendTextMap.set("【坦白】" + oldDisclosure, oldDisclosure);
  const collectSendTexts = (nodeMap) => {
    if (!nodeMap || typeof nodeMap !== "object") return;
    Object.values(nodeMap).forEach((node) => {
      if (!node || !Array.isArray(node.options)) return;
      node.options.forEach((opt) => {
        if (!opt || !opt.text || !opt.sendText) return;
        const fromText = formatTextWithTime(opt.text);
        const toText = formatTextWithTime(opt.sendText);
        if (fromText && toText && fromText !== toText) {
          sendTextMap.set(fromText, toText);
          const stripped = fromText.replace(/\s*【确定结局[^】]*】\s*/g, "").trim();
          if (stripped && stripped !== toText) {
            sendTextMap.set(stripped, toText);
          }
          if (opt.text.includes("{{gf}}")) {
            const [before, after] = opt.text.split("{{gf}}").map(t => formatTextWithTime(t));
            if (before) legacyGfLabels.push({before, after, toText});
          }
        }
      });
    });
  };
  collectSendTexts(storyData.routes);
  Object.values(storyData.characters || {}).forEach((cfg) => collectSendTexts(cfg?.nodes));

  // Build V20 conditional NPC replacements dynamically from storyData
  const friMsgs = storyData.routes?.c3c_fri_night_climax?.messages || [];
  const ayiAllyMsg = friMsgs.find((m) => m.sender === "ayi" && m.condition?.notFlag === "ayi_betray_to_boss");
  const ayiHostileMsg = friMsgs.find((m) => m.sender === "ayi" && m.condition?.flag === "ayi_betray_to_boss");
  const ayiAllyText = ayiAllyMsg ? formatTextWithTime(ayiAllyMsg.text) : "";
  const ayiHostileText = ayiHostileMsg ? formatTextWithTime(ayiHostileMsg.text) : "";
  const friOpts = storyData.routes?.c3c_fri_night_climax?.options || [];
  const ayiAllyOpt = friOpts.find((o) => o.charId === "ayi" && o.condition?.notFlag === "ayi_betray_to_boss");
  const ayiHostileOpt = friOpts.find((o) => o.charId === "ayi" && o.condition?.flag === "ayi_betray_to_boss");
  const ayiAllyOptText = ayiAllyOpt ? formatTextWithTime(ayiAllyOpt.text) : "";
  const ayiAllyReplyText = ayiAllyOpt?.sendText ? formatTextWithTime(ayiAllyOpt.sendText) : "";
  const ayiHostileReplyText = ayiHostileOpt?.sendText ? formatTextWithTime(ayiHostileOpt.sendText) : "";

  const end07Msgs = storyData.characters?.hexuan?.nodes?.c5_end07_neutral?.messages || [];
  const end07MutualMsg = end07Msgs.find((m) => m.sender === "hexuan" && m.condition?.flag === "hearing_mutual_loss");
  const end07MutualText = end07MutualMsg ? formatTextWithTime(end07MutualMsg.text) : "";
  let end07TargetText = "";
  if (end07MutualText && !gameState.flags?.hearing_mutual_loss) {
    const matched = end07Msgs.find((m) => m.sender === "hexuan" && m.condition && checkCondition(m.condition));
    if (matched?.text) end07TargetText = formatTextWithTime(matched.text);
  }

  Object.entries(gameState.chars).forEach(([cid, st]) => {
    if (!st || !Array.isArray(st.history)) return;
    st.history.forEach((item) => {
      if (!item || typeof item !== "object") return;

      // V07: Migrate persisted system image notices (type: "notice" + src + empty text) into real image messages
      if (item.sender === "system" && item.type === "notice" && item.src && !String(item.text || "").trim()) {
        item.type = "image";
        item.chapterNotice = false;
        item.side = item.side || "left";
        item.src = resolveMediaSrc(item.src);
        if (!st.lastMsg || !String(st.lastMsg).trim()) st.lastMsg = "[图片]";
      }

      // V14: Replace persisted raw option-label player bubbles with spoken sendText
      if (item.side === "right" && item.type === "text" && typeof item.text === "string" && sendTextMap.size > 0) {
        let mapped = sendTextMap.get(item.text) || sendTextMap.get(formatSavedText(item.text));
        if (!mapped && (cid === "hexuan" || cid === "media_group")) {
          const label = item.text.replace(/\s*【确定结局[^】]*】\s*$/u, "").trim();
          for (const {before, after, toText} of legacyGfLabels) {
            const suffix = after.replace(/\s*【确定结局[^】]*】\s*$/u, "");
            if (!label.startsWith(before) || !label.endsWith(suffix)) continue;
            const name = label.slice(before.length, label.length - suffix.length);
            if (/^[^【】\n]{1,12}$/u.test(name)) {
              mapped = toText;
              break;
            }
          }
        }
        if (mapped && mapped !== item.text) {
          const prev = item.text;
          item.text = mapped;
          if (st.lastMsg === prev) st.lastMsg = mapped;
        }
      }

      // V20 (Ayi): If ayi_betray_to_boss is true, replace stale ally Friday invite with hostile branch line
      if (cid === "ayi" && item.side === "left" && item.type === "text" && gameState.flags?.ayi_betray_to_boss && ayiAllyText && ayiHostileText) {
        if (item.text === ayiAllyText || formatSavedText(item.text) === ayiAllyText) {
          const prev = item.text;
          item.text = ayiHostileText;
          if (st.lastMsg === prev) st.lastMsg = ayiHostileText;
        }
      }
      // C04 (Ayi player reply): If ayi_betray_to_boss is true, never let stale ally reply ("明天 11:30 见…") survive
      if (cid === "ayi" && item.side === "right" && item.type === "text" && gameState.flags?.ayi_betray_to_boss && ayiHostileReplyText) {
        const curT = formatSavedText(item.text);
        if ((ayiAllyReplyText && (item.text === ayiAllyReplyText || curT === ayiAllyReplyText)) ||
            (ayiAllyOptText && (item.text === ayiAllyOptText || curT === ayiAllyOptText))) {
          const prev = item.text;
          item.text = ayiHostileReplyText;
          if (st.lastMsg === prev) st.lastMsg = ayiHostileReplyText;
        }
      }

      // N08: Unify persisted rain-ride dashcam notice (21:18–21:38 -> 那二十分钟)
      if (item.type === "notice" && typeof item.text === "string" && item.text.includes("21:18–21:38") && item.text.includes("那十分钟")) {
        const prev = item.text;
        item.text = item.text.replace("那十分钟", "那二十分钟");
        if (st.lastMsg === prev) st.lastMsg = item.text;
      }

      // V20 (Hexuan END-07): If hearing_mutual_loss is false, replace stale mutual-loss line with winning/fallback line
      if (cid === "hexuan" && item.side === "left" && item.type === "text" && end07MutualText && end07TargetText && end07TargetText !== end07MutualText) {
        if (item.text === end07MutualText || formatSavedText(item.text) === end07MutualText) {
          const prev = item.text;
          item.text = end07TargetText;
          if (st.lastMsg === prev) st.lastMsg = end07TargetText;
        }
      }
    });
    if (typeof st.lastMsg === "string" && st.lastMsg.includes("那十分钟")) {
      st.lastMsg = st.lastMsg.replace("那十分钟", "那二十分钟");
    }
  });
}

function healLegacyStuckSaves(interruptedNodes = []) {
  // Always-run idempotent cross-chapter guards (F3, F4, F6, F8, R06, R08, R09, R10) BEFORE chapterRun early return
  voidErroneousOvertimeTransfers();
  dedupeAcceptedOvertimeTransfers();
  cleanupExpiredAndLegacyRecallItems(interruptedNodes);
  refreshLegacyPendingOptionNames();

  // F6 & F8: normalize legacy v17 clinic booking options & correct premature bb_ch2_complete in ALL chapters without fabricating bookings
  const bbSt = gameState.chars.baibing;
  const clinicDone = Number(gameState.actionCounts?.act_baibing_clinic || 0);
  if (bbSt && Array.isArray(bbSt.pendingOptions)) {
    bbSt.pendingOptions.forEach((opt) => {
      if (opt && opt.addAction === "act_baibing_clinic") {
        if (opt.effects?.flag === "bb_ch2_complete") {
          opt.effects.flag = "bb_ch2_4th_booked";
        }
        if (clinicDone < 3 && typeof opt.text === "string" && opt.text.includes("拿回最后¥500")) {
          opt.text = "{{bbClinicBookBtn}}";
        }
      }
    });
  }
  if (gameState.flags.bb_ch2_complete && !gameState.flags.bb_nda_signed && clinicDone < 4) {
    gameState.flags.bb_ch2_complete = false;
  }
  // R09: Update stale legacy bb_ch2_r4 invitation bubbles when still waiting on user choice & clinicDone < 3
  if (bbSt && clinicDone < 3 && Array.isArray(bbSt.pendingOptions) && bbSt.pendingOptions.some((o) => o && o.addAction === "act_baibing_clinic")) {
    (bbSt.history || []).forEach((h) => {
      if (!h || h.side !== "left" || h.type !== "text") return;
      if (typeof h.text === "string" && h.text.includes("最后 500 元")) {
        h.text = formatTextWithTime("周四了，这是本周最后一次确定性训练。{{bbClinicInviteLine}}");
      } else if (typeof h.text === "string" && h.text.includes("今晚是第四次常规打卡")) {
        h.text = formatTextWithTime("{{bbClinicNdaLine}}");
      }
    });
  }
  // R06 & V04: Reconcile real clinic booking credits & remove fabricated v20 4th booking
  if (bbSt && clinicDone < 4) {
    const realBookings = countRealClinicBookings(bbSt);
    if (gameState.pendingActions.includes("act_baibing_clinic") && (bbSt.doneNodes || []).includes("bb_ch2_r4") && realBookings > 0 && realBookings <= clinicDone) {
      gameState.pendingActions = gameState.pendingActions.filter((id) => id !== "act_baibing_clinic");
      gameState.flags.bb_ch2_4th_booked = false;
      gameState.flags.bb_clinic_credits = 0;
    } else if (!gameState.chapterRun && !gameState.flags.bb_clinic_forfeited && realBookings > clinicDone) {
      const owed = Math.min(4, realBookings) - clinicDone;
      const curCredits = gameState.flags.bb_clinic_credits === undefined ? 0 : Number(gameState.flags.bb_clinic_credits || 0);
      if (owed > curCredits) {
        gameState.flags.bb_clinic_credits = owed;
        if (!gameState.pendingActions.includes("act_baibing_clinic")) {
          gameState.pendingActions.push("act_baibing_clinic");
        }
      }
    }
  }
  // R04 & B02: Reconcile paid massage credits for legacy or under-counted saves (e.g. paid4.json, paid_wednesday_start.json)
  if (!gameState.chapterRun && !gameState.flags.xt_massage_forfeited) {
    const paidMassages = (gameState.transactions || []).filter((t) => t && t.type === "out" && Number(t.amount) === 398).length;
    const doneMassages = Number(gameState.actionCounts?.act_xiaotao_massage || 0);
    const owedMassages = Math.max(0, paidMassages - doneMassages);
    const curMassages = gameState.flags.xt_massage_credits === undefined ? 0 : Number(gameState.flags.xt_massage_credits || 0);
    if (owedMassages > curMassages) {
      gameState.flags.xt_massage_credits = owedMassages;
      if (!gameState.pendingActions.includes("act_xiaotao_massage")) {
        gameState.pendingActions.push("act_xiaotao_massage");
      }
    }
  }
  // R01: Heal wg449.json (work_group recalled message but 450ms timer lost on reload)
  if (!gameState.chapterRun) {
    const wg = gameState.chars?.work_group;
    const lq = gameState.chars?.linqing;
    if (wg && (wg.doneNodes || []).includes("wg_01") && !wg.activeNode && !(wg.pendingOptions?.length) && !(wg.pendingTriggers?.length)) {
      const hasRecalledNotice = (wg.history || []).some((h) => h && h.type === "notice" && /撤回了一条消息/.test(h.text || ""));
      const hasFollowupDone = (wg.doneNodes || []).some((n) => /^wg_(recall|done|timeout)/.test(n));
      const lqUntouched = !lq || (!(lq.doneNodes || []).some((n) => /^lq_01/.test(n)) && !(lq.pendingTriggers || []).some((t) => /^lq_01/.test(t.nodeId || "")));
      if (hasRecalledNotice && !hasFollowupDone && lqUntouched && !gameState.flags.lq_overtime && !gameState.flags.lq_no_overtime) {
        if (!interruptedNodes.some((x) => x.id === "work_group")) {
          wg.activeNode = "wg_recall_safe";
          wg.activeNodeSettled = false;
          interruptedNodes.push({ id: "work_group", nodeId: "wg_recall_safe" });
        }
      }
    }
    // R02: Heal unlocked autoPlayOnUnlock groups (couple_therapy_group / media_group) that reloaded within 600ms with only unlock notice
    Object.entries(storyData.characters || {}).forEach(([gid, gcfg]) => {
      if (!gcfg?.autoPlayOnUnlock || !gcfg.startNode) return;
      const gst = gameState.chars?.[gid];
      if (!gst || !gst.unlocked) return;
      const alreadyDone = (gst.doneNodes || []).includes(gcfg.startNode);
      const hasDialogue = (gst.history || []).some((h) => h && h.type !== "notice");
      const hasPending = (gst.pendingTriggers || []).some((t) => t.nodeId === gcfg.startNode);
      const isQueued = interruptedNodes.some((x) => x.id === gid && x.nodeId === gcfg.startNode);
      if (!alreadyDone && !hasDialogue && !gst.activeNode && !(gst.pendingOptions?.length) && !hasPending && !isQueued) {
        gst.started = true;
        gst.activeNode = gcfg.startNode;
        gst.activeNodeSettled = false;
        interruptedNodes.push({ id: gid, nodeId: gcfg.startNode });
      }
    });
  }

  // Older saves can retain the Hexuan question after losing the overtime flag.
  // Recover only from the recorded decision (timeout uses the caught overtime path).
  if (!gameState.chapterRun && !gameState.flags.lq_overtime && !gameState.flags.lq_no_overtime) {
    const hx = gameState.chars.hexuan;
    const boss = gameState.chars.linqing;
    const wg = gameState.chars.work_group;
    if (hx?.pendingOptions?.some(o=>o.next==="hx_02_ok" || o.next==="hx_02_overtime")) {
      const accepted = boss.doneNodes.some(k=>k==="lq_01_overtime" || k==="lq_01_caught") ||
        wg.doneNodes.includes("wg_done_ok") || wg.doneNodes.includes("wg_timeout");
      const declined = boss.doneNodes.includes("lq_01_refuse") || wg.doneNodes.includes("wg_done_refuse");
      if (accepted || declined) {
        gameState.flags[accepted ? "lq_overtime" : "lq_no_overtime"] = true;
        hx.pendingOptions = storyData.characters.hexuan.nodes.hx_02.options;
      }
    }
  }
  // Ch1-2 structural consistency checks (F1, F2)
  ensureOpeningNodeConsistency(interruptedNodes);
  ensureCh2ProgressionConsistency(interruptedNodes);
  migrateLegacyHistoryEntries();

  if (gameState.chapterRun) {
    gameState.migrationVersion = SAVE_MIGRATION_VERSION;
    return;
  }
  const needsLegacyMigration = (gameState.migrationVersion || 0) < SAVE_MIGRATION_VERSION;
  const queued = (id, nodeId) => interruptedNodes.some((x) => x.id === id && x.nodeId === nodeId);

  if (needsLegacyMigration) {
    const wg = gameState.chars.work_group;
    const lq = gameState.chars.linqing;
    const isRefuseOrCaught = isRefuseOrCaughtOvertimeState();

    // P1-01: Heal legacy reload mid-lq_01_overtime (missing ¥800 transfer card) ONLY on verified overtime route
    const lqNode = storyData.characters?.linqing?.nodes?.lq_01_overtime;
    const tookOvertimeRoute = Boolean(
      wg?.doneNodes?.includes("wg_done_ok") &&
      !isRefuseOrCaught
    );
    if (tookOvertimeRoute && lq && lqNode && !lq.doneNodes.includes("lq_01_overtime") && !queued("linqing", "lq_01_overtime")) {
      const has800Transfer = lq.history.some((h) => h.type === "transfer" && Number(h.amount) === 800 && !h.voided);
      const has800Receipt = hasTransferReceipt("linqing", "lq_01_overtime", 800, "周末加班辛苦费");
      const hasTimeDiv = lq.history.some((h) => h.type === "time_divider");
      const alreadyRepliedLq = lq.doneNodes.some((nid) => nid === "lq_03_yes" || nid === "lq_03_no");
      if ((hasTimeDiv || alreadyRepliedLq) && !has800Transfer && !has800Receipt) {
        const msgs = lqNode.messages || [];
        msgs.forEach((m, idx) => {
          if (m.type === "time_divider") return;
          if (m.type === "transfer") {
            pushHistory("linqing", {
              type: "transfer", side: "left", sender: m.sender, amount: Number(m.amount || 800),
              note: formatTextWithTime(m.note || "周末加班辛苦费"), acceptEffects: m.acceptEffects || null,
              accepted: false, nodeId: "lq_01_overtime", nodeMsgKey: `heal_lq_01_overtime#${idx}`
            }, `[转账] ¥${Number(m.amount || 800)}`);
          } else if (m.type === "text" && !alreadyRepliedLq) {
            const txt = formatTextWithTime(m.text);
            if (!lq.history.some((h) => h.type === "text" && formatSavedText(h.text) === txt)) {
              pushHistory("linqing", { type: "text", side: "left", sender: m.sender, text: txt, nodeMsgKey: `heal_lq_01_overtime#${idx}` }, txt);
            }
          }
        });
        lq.doneNodes.push("lq_01_overtime");
      }
    }

    // Heal legacy reload mid-hx_03_meet / hx_03_pure (lost Monday lunch / review entry to Ch2)
    const hx = gameState.chars.hexuan;
    const hasCh2Entry =
      gameState.pendingActions.includes("act_monday_lunch") ||
      gameState.doneActions.includes("act_monday_lunch") ||
      gameState.pendingActions.includes("act_monday_pure") ||
      gameState.doneActions.includes("act_monday_pure");
    if (hx && !hasCh2Entry && (!hx.pendingOptions || hx.pendingOptions.length === 0)) {
      const lastRight = [...(hx.history || [])].reverse().find((h) => h.side === "right" && h.type === "text");
      if (lastRight) {
        const bossRoute = Boolean(gameState.flags.hx_agree_meet || /饭局|引荐|周一/.test(lastRight.text || ""));
        const pureRoute = Boolean(gameState.flags.ch2_pure_start || /复盘|不欠人情|简历一页页|作品集/.test(lastRight.text || ""));
        const targetNode = pureRoute && !bossRoute ? "hx_03_pure" : (bossRoute ? "hx_03_meet" : null);
        if (targetNode && !hx.doneNodes.includes(targetNode) && !queued("hexuan", targetNode)) {
          const nodeObj = storyData.characters?.hexuan?.nodes?.[targetNode];
          if (nodeObj) {
            (nodeObj.messages || []).forEach((m, idx) => {
              if (m.type === "text") {
                const txt = formatTextWithTime(m.text);
                if (!hx.history.some((h) => h.type === "text" && formatSavedText(h.text) === txt)) {
                  pushHistory("hexuan", { type: "text", side: "left", text: txt, nodeMsgKey: `heal_${targetNode}#${idx}` }, txt);
                }
              } else if (m.type === "image") {
                const src = resolveMediaSrc(m.src);
                if (src && !hx.history.some((h) => h.type === "image" && h.src === src)) {
                  pushHistory("hexuan", { type: "image", side: "left", src, placeholder: m.placeholder, nodeMsgKey: `heal_${targetNode}#${idx}` }, "[图片]");
                }
              }
            });
            hx.doneNodes.push(targetNode);
            if (nodeObj.addAction) addPendingAction(nodeObj.addAction);
          }
        }
      }
    }

    gameState.migrationVersion = SAVE_MIGRATION_VERSION;
  }
}

init();

// Chapters 3–5 share the wallet and flags, but keep their own conversation cursor.
const chapterContacts = {xt:"xiaotao",gf:"hexuan",boss:"linqing",ayi:"ayi",bb:"baibing"};
function chapterEffects(entry, owner) {
  const f = gameState.flags, e = entry.effects || {};
  Object.assign(f, entry.setFlags);
  for (const [key,delta] of Object.entries(entry.incFlags || {})) f[key] = (f[key] || 0) + delta;
  gameState.stress = Math.max(0,Math.min(100,gameState.stress + (e.stress || 0)));
  for (const [key,id] of Object.entries(chapterContacts)) {
    const delta = e[key+"Affection"] || 0;
    gameState.chars[id].affection = Math.max(0, Math.min(100, (gameState.chars[id].affection || 0) + delta));
    if (key === "xt") {
      gameState.chapterRun.xtAffection += delta;
      f.xt_affection = gameState.chapterRun.xtAffection;
    }
    if (key === "ayi") f.ayi_affection = (f.ayi_affection || 0) + delta;
  }
  if (e.money) {
    const allowOverdraft = Boolean(
      entry.allowOverdraft ||
      e.allowOverdraft ||
      owner === "baibing" ||
      (entry.chapterNode && /bb_/.test(entry.chapterNode))
    );
    recordTransaction(
      e.money,
      entry.moneyTitle || "剧情收支",
      entry.moneyNote || formatTextWithTime(entry.btnText || entry.text || ""),
      false,
      { allowOverdraft }
    );
  }
}

const chapterIndex = new Map();
// Automatic routes must terminate at an input. Verify before mutating the live story.
function checkAutomaticRoutes(nodes) {
  const done = new Set(), active = new Set();
  function visit(key) {
    if (done.has(key)) return;
    if (active.has(key)) throw Error("剧情自动跳转形成循环 " + key);
    const node = nodes.get(key);
    if (!node) throw Error("找不到剧情节点 " + key);
    if (node.options?.length || node.addAction || node.resolveChapter5) return;
    active.add(key);
    for (const branch of node.branches || []) visit(branch.next);
    if (node.next) visit(node.next);
    if (!node.next && !node.branches?.some(b => !b.condition)) throw Error("缺少默认剧情出口 " + key);
    active.delete(key);
    done.add(key);
  }
  for (const key of nodes.keys()) visit(key);
}

function installChapters(extra) {
  checkAutomaticRoutes(new Map([
    ...Object.entries(extra.routes),
    ...Object.values(extra.characters).flatMap(c=>Object.entries(c.nodes))
  ]));
  for (const [id, extension] of Object.entries(extra.characters)) {
    const cfg = storyData.characters[id] ??= {...extension, avatar:extension.avatar || storyData.characters.work_group.avatar};
    Object.assign(cfg.nodes,extension.nodes);
    if (extension.moments) (cfg.moments ??= []).push(...extension.moments);
    for (const [key,node] of Object.entries(extension.nodes)) chapterIndex.set(key,{charId:id,node});
  }
  for (const [key,node] of Object.entries(extra.routes)) chapterIndex.set(key,{node});
  Object.assign(storyData.actions,extra.actions);
  for (const key of ["routes","endings","stickerPools"]) storyData[key] = extra[key];
  storyData.characters.xiaotao.nodes.xt_ch2_r4.options = [{
    text:"靠谱。你要是遇到麻烦，随时联系我。", next:"c3a_fri_xt_movein"
  }];
}

function chapterRecipient(owner,msg) {
  const sender = chapterContacts[msg.sender] || msg.sender;
  if (msg.charId) return msg.charId;
  if (msg.crossChatBanner || (!storyData.characters[owner]?.isGroup && chapterContacts[msg.sender])) return sender;
  if (!owner && sender==="linqing") return "media_group";
  if (storyData.characters[sender] && !storyData.characters[owner]?.isGroup) return sender;
  return owner;
}

function activateContact(id) {
  const st = gameState.chars[id];
  if (!st.unlocked) {
    st.unlocked = true;
    gameState.flags["joined_"+id] = true;
  }
  st.started = true;
  return st;
}

function deliverMessages(owner,messages=[],nodeId="") {
  let nodeAutoStickers = 0;
  for (const m of messages) {
    if (m.condition && !checkCondition(m.condition)) continue;
    const dest = chapterRecipient(owner,m);
    if (!dest) continue;
    const st = activateContact(dest);
    const last = st.history.at(-1);
    if (last?.chapterTime !== gameState.gameTime) {
      pushHistory(dest,{type:"time_divider",text:gameState.gameTime,chapterTime:gameState.gameTime});
    }
    const sticker = m.stickerPool && !m.placeholder && VN_CH35.pickRandomSticker(storyData,m.stickerPool);
    const type = m.stickerPool ? "sticker" : (m.type || (m.sender === "system" ? "notice" : "text"));
    const text = formatTextWithTime(m.text || m.transcript || "");
    const side = m.sender==="me" ? "right" : m.side || "left";
    const src = sticker?.src || m.src;
    const item = {
      type, text, side, chapterTime:gameState.gameTime, chapterNotice:type==="notice",
      sender:chapterContacts[m.sender] || m.sender, mentionMe:m.mentionMe,
      placeholder:formatTextWithTime(sticker?.placeholder || m.placeholder || ""),
      src:resolveMediaSrc(src),
      recorderCard:m.recorderCard
    };
    if (type==="voice") Object.assign(item,{duration:parseInt(m.duration,10)||5,transcript:text});
    if (type==="transfer") Object.assign(item,{amount:m.amount,note:text,accepted:true});
    if (type==="voice") item.audio = item.src || "";
    const label = {image:"[图片]",voice:"[语音]",transfer:"[转账]",sticker:"[动画表情]"}[type];
    pushHistory(dest,item,label || text);
    if (m.blockedAfter) pushHistory(dest,{type:"notice",text:"对方已拒收消息"});
    const autoSticker = VN_CH35.maybeAttachRandomSticker(dest, item.sender, nodeId, m, storyData, gameState, chapterMedia, nodeAutoStickers);
    if (autoSticker) {
      nodeAutoStickers += 1;
      pushHistory(dest, {
        type: "sticker",
        side: "left",
        sender: item.sender,
        chapterTime: gameState.gameTime,
        src: autoSticker.src,
        placeholder: autoSticker.placeholder || "[动画表情]"
      }, "[动画表情]");
    }
  }
}

function nextChapterId(node) {
  if (node.resolveChapter5) return VN_CH35.resolveChapter5Node(gameState.flags,gameState.chapterRun);
  return node.branches?.find(b=>checkCondition(b.condition))?.next || node.next;
}
function offerChapterOptions(id,options) {
  const st = activateContact(id);
  st.pendingOptions = options;
  st.updatedAt = ++lastDelivery;
  if (activeCharId !== id) st.unread = Math.max(1,st.unread || 0);
}
function stageChapter(id,resume=false) {
  const run = gameState.chapterRun;
  const visited = new Set();
  while (id) {
    if (visited.has(id) || !chapterIndex.has(id)) throw Error("剧情路由循环或节点不存在 "+id);
    visited.add(id);
    const {charId,node} = chapterIndex.get(id);
    run.id = id;
    const tlRank = getChapterNodeTimelineRank(id);
    if (tlRank > (gameState.timelineRank || 0)) gameState.timelineRank = tlRank;
    if (!gameState.reachedNodes.includes(id)) gameState.reachedNodes.push(id);
    if (Number.isFinite(node.chapter)) run.chapter = node.chapter;
    else if (!Number.isFinite(run.chapter)) run.chapter = 3;
    gameState.gameTime = node.gameTime || gameState.gameTime;
    if (!resume) {
      chapterEffects(node, charId);
      deliverMessages(charId,node.messages,id);
      if (charId) {
        const st = activateContact(charId);
        if (!st.doneNodes.includes(id)) st.doneNodes.push(id);
      }
    }
    resume = false;
    if (node.addAction) {
      addPendingAction(node.addAction);
      return;
    }
    if (node.options) {
      if (charId) offerChapterOptions(charId,node.options);
      else for (const opt of node.options) {
        if (opt.condition && !checkCondition(opt.condition)) continue;
        if (opt.charId) offerChapterOptions(opt.charId,[opt]);
        else addPendingAction(opt.addAction);
      }
      return;
    }
    id = nextChapterId(node);
  }
}

// Keep the staged result in memory. Retry only persistence, never the effects or payment.
function offerChapterRetry(retry) {
  if (staleTabLocked || saveCorruptedLocked) return;
  let mask = document.getElementById("vn-save-retry");
  if (!mask) {
    mask = document.createElement("div");
    mask.id = "vn-save-retry";
    mask.className = "vn-modal-mask";
    document.body.appendChild(mask);
  }
  mask.classList.remove("hidden");
  mask.innerHTML = `
    <div class="vn-name-card" role="alertdialog" aria-modal="true">
      <h3>剧情进度尚未保存</h3>
      <p>已回到操作前的进度。请检查浏览器存储空间后重试，重试不会重复扣款。</p>
      <div class="vn-name-actions">
        <button class="vn-btn vn-btn-ghost" id="vnReloadSave">返回游戏</button>
        <button class="vn-btn vn-btn-primary" id="vnRetrySave">重试保存</button>
      </div>
    </div>`;
  const cancel = document.getElementById("vnReloadSave");
  const button = document.getElementById("vnRetrySave");
  const dismiss = () => {
    mask.classList.add("hidden");
    button.onclick = cancel.onclick = null;
  };
  cancel.onclick = dismiss;
  button.onclick = async () => {
    if (button.disabled || staleTabLocked || saveCorruptedLocked) return;
    button.disabled = cancel.disabled = true;
    try {
      if (await retry() || staleTabLocked || saveCorruptedLocked) dismiss();
      else button.textContent = "保存仍失败，再次重试";
    } finally { button.disabled = cancel.disabled = false; }
  };
  button.focus?.();
}

function updateChapter(change) {
  const shouldDeferAsyncRender = !isInitializing && gameReady && (hasWebLocks() || hasIndexedDB());
  const preSnapshot = (!isInitializing && gameReady) ? JSON.parse(JSON.stringify(gameState)) : null;
  const preLastDelivery = lastDelivery;
  const preMsgSeq = msgSeq;
  inChapterUpdate = true;
  pendingChapterDomMsgs = [];
  let queuedDomMsgs = [];
  try {
    for (const st of Object.values(gameState.chars)) {
      st.pendingOptions = [];
      st.playing = false;
      st.activeNode = null;
      st.typingText = null;
    }
    change();
    // G05: Compute newly unlocked moments & unread flag BEFORE the single saveGame() commit
    syncUnlockedMoments(true, { commitSave: false, updateDom: false });
    queuedDomMsgs = pendingChapterDomMsgs.slice();
  } finally {
    pendingChapterDomMsgs = [];
    inChapterUpdate = false;
  }

  let retryState;
  function restoreSnapshot(state, sequence, delivery) {
    for (const key of Object.keys(gameState)) delete gameState[key];
    Object.assign(gameState, state);
    msgSeq = sequence;
    lastDelivery = delivery;
  }
  const rollbackChapterState = () => {
    if (!preSnapshot) return;
    restoreSnapshot(JSON.parse(JSON.stringify(preSnapshot)),preMsgSeq,preLastDelivery);
    if (!staleTabLocked && !saveCorruptedLocked) {
      updateGameTimeUI();
      if (gameState.hasUnreadMoment && activeTab !== "moments") {
        tabMomentsDot.classList.remove("hidden");
      } else {
        tabMomentsDot.classList.add("hidden");
      }
      renderActionBar();
      renderChatList();
      if (activeCharId && gameState.chars[activeCharId]) {
        chatBox.innerHTML = "";
        presentMessages(activeCharId, gameState.chars[activeCharId].history, true);
        renderOptions(activeCharId);
        scrollToBottom(false);
      }
    }
  };

  const finalizeChapterRender = (savedOk) => {
    if (!savedOk || staleTabLocked || saveCorruptedLocked) {
      if (!staleTabLocked && !saveCorruptedLocked && !retryState) {
        retryState = { state: JSON.stringify(gameState), sequence: msgSeq, delivery: lastDelivery };
      }
      rollbackChapterState();
      return false;
    }
    document.getElementById("vn-save-retry")?.classList.add("hidden");
    if (activeCharId && (retryState || isStaggerGateActive(activeCharId))) {
      chatBox.innerHTML = "";
      presentMessages(activeCharId, gameState.chars[activeCharId].history, true);
    } else if (activeCharId && queuedDomMsgs.length) {
      const items = queuedDomMsgs.filter(entry => entry.charId === activeCharId).map(entry => entry.item);
      if (items.length) presentMessages(activeCharId, items);
    }
    updateGameTimeUI();
    if (gameState.hasUnreadMoment && activeTab !== "moments") {
      tabMomentsDot.classList.remove("hidden");
    }
    renderGlobalMoments();
    renderActionBar();
    renderChatList();
    if (activeCharId) {
      chatTitleEl.textContent = storyData.characters[activeCharId].name;
      renderOptions(activeCharId);
      scrollToBottom(false);
    }
    if (gameState.chapterRun?.ending) {
      if (!gameState.chapterRun.endingModalDismissed && !staleTabLocked) showChapterEnding();
      return true;
    }
    const waiting = Object.keys(storyData.characters).filter(id=>gameState.chars[id]?.pendingOptions?.length);
    const current = chapterIndex.get(gameState.chapterRun.id);
    const notice = !current.charId && current.node.messages?.find(m=>m.type==="notice");
    if (notice) showToast(formatTextWithTime(notice.text));
    if (activeCharId && !waiting.includes(activeCharId)) {
      const name = storyData.characters[waiting[0]]?.name;
      const notify = () => showToast(waiting.length>1 ? "多个会话有新消息" : name ? name+" 发来新消息" : "请返回联系人查看待办");
      if (isStaggerGateActive(activeCharId)) activeStaggerGate.onComplete = notify;
      else notify();
    }
    return true;
  };

  if (isInitializing || !gameReady) {
    finalizeChapterRender(true);
    return Promise.resolve(true);
  }
  function persist() {
    if (!shouldDeferAsyncRender) return Promise.resolve(finalizeChapterRender(commitSaveSync()));
    chapterCommitInFlight = true;
    return saveGame().then(finalizeChapterRender).finally(() => {
      chapterCommitInFlight = false;
    });
  }
  return persist().then(ok => {
    if (!ok && retryState) {
      const baseline = stableStringify(gameState);
      offerChapterRetry(() => {
        // Never replace newer progress with a detached retry snapshot.
        if (chapterCommitInFlight || stableStringify(gameState) !== baseline) {
          showToast("进度已变化，请回到对话重新选择");
          return true;
        }
        restoreSnapshot(JSON.parse(retryState.state),retryState.sequence,retryState.delivery);
        return persist();
      });
    }
    return ok;
  });
}
function archiveSkippedCh12Chats() {
  Object.entries(gameState.chars || {}).forEach(([, st]) => {
    if (!st || !st.unlocked) return;
    if ((!st.history || st.history.length === 0) && !st.started) {
      st.unread = 0;
      st.hasMention = false;
      st.pendingTriggers = [];
      st.lastMsg = "（前两章未展开对话）";
    }
  });
}

function captureEndingSnapshot() {
  if (!gameState.chapterRun || gameState.chapterRun.endingSnapshot) return;
  gameState.chapterRun.endingSnapshot = {
    money: gameState.money,
    stress: gameState.stress,
    boss_defeated: Boolean(gameState.flags?.boss_defeated),
    boss_compromised: Boolean(gameState.flags?.boss_compromised)
  };
}

function jumpToNode(id) {
  if (!chapterIndex.has(id)) throw Error("找不到剧情节点 "+id);
  return updateChapter(() => {
    gameState.flags.pure_love_route ??= !!(gameState.flags.ch2_pure_start || gameState.flags.hx_pure_defend);
    gameState.chapterRun ??= { xtAffection: 0 };
    gameState.chapterRun.ending = null;
    gameState.chapterRun.endingSnapshot = null;
    gameState.pendingActions = [];
    archiveSkippedCh12Chats();
    stageChapter(id);
  });
}
function finishChapterStep(owner,entry) {
  chapterEffects(entry, owner);
  deliverMessages(owner,entry.replyMessages);
  if (entry.triggerEnding) {
    gameState.chapterRun.ending = entry.triggerEnding;
    gameState.chapterRun.afterDay = 0;
    delete gameState.flags.after_month;
    gameState.chapterRun.endingModalDismissed = false;
    captureEndingSnapshot();
  }
  else if (entry.addAction) addPendingAction(entry.addAction);
  else stageChapter(entry.next);
}
let choosingChapter = false;
async function selectChapterOption(id,opt) {
  if (choosingChapter || chapterCommitInFlight || !gameState.chars[id].pendingOptions.includes(opt) || !checkCondition(opt.condition,id)) return;
  // G01: Re-validate resolved target against current node whitelist BEFORE mutating state or deducting money
  const resolvedOpt = resolveEffectiveChapterOption(opt, gameState);
  const runEntry = gameState.chapterRun?.id ? chapterIndex.get(gameState.chapterRun.id) : null;
  if (!isMergedOptionTargetValid(resolvedOpt)) {
    showToast("当前选项目标异常，已拦截");
    return;
  }
  if (runEntry?.node && Array.isArray(runEntry.node.options)) {
    const expected = collectExpectedChapterNodeTargets(runEntry);
    const effTarget = getTargetFromMergedOption(resolvedOpt);
    const targetAllowed = effTarget && (
      (effTarget.kind === "next" && expected.nexts.has(effTarget.value))
      || (effTarget.kind === "action" && expected.actions.has(effTarget.value))
      || (effTarget.kind === "ending" && expected.endings.has(effTarget.value))
    );
    if (!targetAllowed) {
      showToast("当前选项目标与章节节点不匹配，已拦截");
      return;
    }
  }
  const neededMoney = getOptionMoneyCost(opt);
  const canOverdraft = Boolean(opt.allowOverdraft || opt.effects?.allowOverdraft || id === "baibing");
  if (neededMoney > 0 && gameState.money < neededMoney && !canOverdraft) {
    showToast(`余额不足，需 ¥${neededMoney}`);
    renderOptions(id);
    return;
  }
  choosingChapter = true;
  try {
    const text = formatTextWithTime(opt.hijackText || opt.sendText || opt.text);
    if (opt.hijackText) {
      const buttons = [...optionsBar.children];
      if (opt.audio) AudioManager.playSfx(opt.audio);
      if (buttons.length) await new Promise(done=>VN_CH35.hijackChoices(buttons,text,done));
    }
    await updateChapter(()=>{
      deliverMessages(id,[{sender:"me",text}]);
      finishChapterStep(id, resolvedOpt);
    });
  } finally { choosingChapter = false; }
}
const BB_HUB_DOCTOR_ACTIONS = new Set(["act_morning_1", "act_morning_2", "act_morning_4"]);
function completeChapterAction(key, act, txOpts = null) {
  if (chapterCommitInFlight || !gameState.chapterRun || !act?.chapterNode || !chapterIndex.has(act.chapterNode)) return;
  if (!gameState.pendingActions.includes(key) || !isChapterActionAllowedForState(key, gameState)) return;
  return updateChapter(() => {
    if (txOpts?.bufferedEffects) {
      for (const ch of txOpts.bufferedEffects) applyBufferedStageChoice(ch, act);
    }
    if (txOpts?.aftermath?.advanceTime) {
      gameState.gameTime = txOpts.aftermath.advanceTime;
    }
    if (txOpts?.aftermath?.moneyDelta) {
      recordTransaction(txOpts.aftermath.moneyDelta, act.title || "现场结算", "现场余波", false, {
        allowOverdraft: Boolean(act.allowOverdraft)
      });
    }
    gameState.pendingActions = gameState.pendingActions.filter((id) => storyData.actions[id]?.chapterNode !== act.chapterNode);
    gameState.doneActions.push(key);
    gameState.actionCounts[key] = (gameState.actionCounts[key] || 0) + 1;
    finishChapterStep(chapterIndex.get(act.chapterNode).charId, act);
  });
}
window.onEndingModalDismissed = () => {
  if (gameState.chapterRun) gameState.chapterRun.endingModalDismissed = true;
  if (activeCharId) history.back();
  syncWorldState(false);
  renderGlobalMoments();
  saveGame();
};
function showChapterEnding() {
  if (staleTabLocked || saveCorruptedLocked) return;
  captureEndingSnapshot();
  VN_CH35.showEndingCard(storyData,gameState.chapterRun.ending,gameState,resetGame);
}

// v13 stored all conversations in one dated log. Import once without replaying effects.
function restoreChapters() {
  const run = gameState.chapterRun;
  lastDelivery = Math.max(Date.now(),...Object.values(gameState.chars).map(st=>st.updatedAt || 0));
  if (!run) {
    gameState.pendingActions = (gameState.pendingActions || []).filter((aid) => !storyData?.actions?.[aid]?.chapterNode);
    const xt = gameState.chars.xiaotao;
    if (gameState.flags.ch2_day4_started && !xt.pendingOptions.length && !xt.playing) {
      if (xt.doneNodes.includes("xt_ch2_r4") || xt.history.some(m=>m.text?.includes("找陌生人合租"))) {
        offerChapterOptions("xiaotao",storyData.characters.xiaotao.nodes.xt_ch2_r4.options);
      } else {
        enqueueTrigger("xiaotao","xt_ch2_r4",{allowBeforeStart:true});
      }
    }
    return;
  }
  archiveSkippedCh12Chats();
  if (!Array.isArray(run.log) || run.log.length === 0) {
    if (run.ending) {
      captureEndingSnapshot();
      return;
    }
    if (run.id && chapterIndex.has(run.id)) {
      gameState.pendingActions = (gameState.pendingActions || []).filter((aid) => isChapterActionAllowedForState(aid, gameState));
      const hasAction = gameState.pendingActions.length > 0;
      const hasOption = Object.values(gameState.chars || {}).some((st) => st && st.unlocked !== false && Array.isArray(st.pendingOptions) && st.pendingOptions.length > 0);
      if (!hasAction && !hasOption) {
        updateChapter(() => stageChapter(run.id, true));
      }
    }
    return;
  }
  const savedTime = gameState.gameTime;
  const titles = {"传媒内推对接群":"media_group","项目一组":"work_group"};
  for (const [key,id] of Object.entries(chapterContacts)) titles[gameState.names[key]] = id;
  for (const id of ["group_audit","group_bb_dual"]) titles[storyData.characters[id].name] = id;
  let owner;
  updateChapter(()=>{
    for (const m of run.log) {
      if (m.sender==="system") {
        const parts = m.text?.match(/^(.+?\d\d:\d\d) · (.+)$/);
        if (parts) {
          gameState.gameTime = parts[1];
          owner = titles[parts[2]];
          continue;
        }
        if (m.text?.startsWith("朋友圈 · ")) {
          gameState.flags.c3a_sun_moments_bomb = true;
          continue;
        }
      }
      if (!owner && m.sender==="me") {
        const first = {hx:"media_group",xt:"xiaotao",ayi:"ayi",bb:"baibing"}[gameState.flags.c4_first_response];
        if (first && typeof m.text === "string" && m.text.startsWith("先回")) deliverMessages(first,[m]);
        continue;
      }
      deliverMessages(owner,[m]);
    }
    delete run.log;
    delete run.title;
    gameState.gameTime = savedTime;
    if (!run.ending) stageChapter(run.id,true);
  });
}


window.VN_APP = {
  SAVE_KEY,
  getState: () => gameState,
  getStory: () => storyData,
  getActiveCutscene: () => activeCutscene,
  getDebugHints: () => DEBUG_SHOW_HINTS,
  setDebugHints: (v) => { DEBUG_SHOW_HINTS = Boolean(v); if (activeCutscene) renderCutsceneLine(); },
  splitTextToScreens,
  getBlockingChatForActionBar,
  recordTransaction,
  startCutscene,
  finishCutscene,
  jumpToNode,
  openChat,
  closeChat,
  openNdaAgreementModal
};
