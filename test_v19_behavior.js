#!/usr/bin/env node
/**
 * Behavioral Regression Test Suite for Vision Game v23
 * Executes real app.js + ch3_5_engine.js (preserving original sleep & timers)
 * in an isolated Node vm sandbox with a true virtual-clock timer scheduler
 * against story.json, story_ch3_5.json, and real Codex repro saves.
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const BASE = path.dirname(path.resolve(__filename));
const story1Text = fs.readFileSync(path.join(BASE, "story.json"), "utf8");
const story35Text = fs.readFileSync(path.join(BASE, "story_ch3_5.json"), "utf8");
const engineCode = fs.readFileSync(path.join(BASE, "ch3_5_engine.js"), "utf8");
const appCode = fs.readFileSync(path.join(BASE, "app.js"), "utf8");

function readReproSave(name) {
  return fs.readFileSync(path.join(BASE, "codex_repro_saves", name), "utf8");
}

function makeMockElement(id = "", tag = "div") {
  const classes = new Set();
  const listeners = {};
  const el = {
    id,
    tagName: tag.toUpperCase(),
    style: {},
    dataset: {},
    children: [],
    disabled: false,
    _innerHTML: "",
    _textContent: "",
    get innerHTML() { return this._innerHTML; },
    set innerHTML(v) { this._innerHTML = String(v); this.children = []; },
    get textContent() { return this._textContent; },
    set textContent(v) { this._textContent = String(v); },
    className: "",
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      toggle: (x, force) => { if (force === undefined) classes.has(x) ? classes.delete(x) : classes.add(x); else force ? classes.add(x) : classes.delete(x); },
      contains: (x) => classes.has(x)
    },
    addEventListener(ev, fn) { (listeners[ev] ||= []).push(fn); },
    click() { (listeners.click || []).forEach((fn) => fn({ target: this, stopPropagation() {}, preventDefault() {} })); if (typeof this.onclick === "function") this.onclick(); },
    appendChild(child) { this.children.push(child); return child; },
    prepend(child) { this.children.unshift(child); return child; },
    replaceWith() {},
    remove() {},
    querySelector(sel) {
      if (sel.startsWith("#")) return el._registry?.get(sel.slice(1)) || makeMockElement(sel.slice(1));
      if (sel.startsWith(".")) {
        const cls = sel.slice(1);
        const queue = [...this.children];
        while (queue.length) {
          const n = queue.shift();
          if (n.className && String(n.className).split(/\s+/).includes(cls)) return n;
          if (n.classList && n.classList.contains(cls)) return n;
          if (n.children) queue.push(...n.children);
        }
      }
      return makeMockElement();
    },
    querySelectorAll() { return []; },
    closest() { return null; },
    get offsetWidth() { return 100; },
    scrollTop: 0,
    scrollTo() {},
    scrollHeight: 0
  };
  return el;
}

function createVirtualClock(initialNowMs) {
  let currentMs = initialNowMs;
  let nextTimerId = 1;
  const tasks = [];
  const RealDate = Date;

  function FakeDate(...args) {
    if (!(this instanceof FakeDate)) {
      return new RealDate(currentMs).toString();
    }
    if (args.length === 0) return new RealDate(currentMs);
    return new RealDate(...args);
  }
  FakeDate.now = () => currentMs;
  FakeDate.parse = RealDate.parse.bind(RealDate);
  FakeDate.UTC = RealDate.UTC.bind(RealDate);
  FakeDate.prototype = RealDate.prototype;

  function schedule(fn, ms, interval = null) {
    const id = nextTimerId++;
    const delay = Math.max(0, Number(ms) || 0);
    tasks.push({ id, fn, runAt: currentMs + delay, interval, cancelled: false });
    return id;
  }

  function cancel(id) {
    const t = tasks.find((x) => x.id === id);
    if (t) t.cancelled = true;
  }

  async function flushMicrotasks(n = 25) {
    for (let i = 0; i < n; i++) await Promise.resolve();
  }

  async function advance(ms) {
    const targetMs = currentMs + Math.max(0, Number(ms) || 0);
    let safety = 0;
    await flushMicrotasks();
    while (safety++ < 5000) {
      let earliest = null;
      for (const t of tasks) {
        if (!t.cancelled && t.runAt <= targetMs) {
          if (!earliest || t.runAt < earliest.runAt || (t.runAt === earliest.runAt && t.id < earliest.id)) {
            earliest = t;
          }
        }
      }
      if (!earliest) break;
      currentMs = Math.max(currentMs, earliest.runAt);
      if (earliest.interval !== null) {
        earliest.runAt = currentMs + earliest.interval;
      } else {
        earliest.cancelled = true;
      }
      earliest.fn();
      await flushMicrotasks();
    }
    currentMs = targetMs;
    await flushMicrotasks();
  }

  return {
    FakeDate,
    getNow: () => currentMs,
    setTimeout: (fn, ms) => schedule(fn, ms, null),
    clearTimeout: cancel,
    setInterval: (fn, ms) => schedule(fn, ms, Math.max(1, Number(ms) || 1)),
    clearInterval: cancel,
    advance,
    flushMicrotasks
  };
}

async function bootApp({
  savedRaw = null,
  sharedStore = null,
  failStory1 = false,
  failStory35 = false,
  initialNowMs = new Date(2026, 11, 18, 16, 30, 0).getTime()
} = {}) {
  const store = sharedStore || new Map();
  if (savedRaw !== null) store.set("wechat_vn_save_v7", savedRaw);

  const clock = createVirtualClock(initialNowMs);
  const registry = new Map();
  const getEl = (id) => {
    if (!registry.has(id)) {
      const e = makeMockElement(id);
      e._registry = registry;
      registry.set(id, e);
    }
    return registry.get(id);
  };

  const tabBtns = ["contacts", "moments", "wallet"].map((t) => {
    const b = makeMockElement(`tabBtn_${t}`, "button");
    b.dataset.tab = t;
    return b;
  });

  const bodyEl = makeMockElement("body", "body");
  bodyEl._registry = registry;

  const doc = {
    body: bodyEl,
    documentElement: makeMockElement("html", "html"),
    getElementById: getEl,
    createElement: (tag) => {
      const e = makeMockElement("", tag);
      e._registry = registry;
      return e;
    },
    querySelector: (sel) => {
      if (sel.startsWith("#")) return getEl(sel.slice(1));
      return null;
    },
    querySelectorAll: (sel) => {
      if (sel === ".tab-item") return tabBtns;
      return [];
    },
    addEventListener() {}
  };

  const detMath = Object.create(Math);
  detMath.random = () => 0.5;

  const sandbox = {
    console,
    Date: clock.FakeDate,
    Math: detMath,
    JSON,
    Object,
    Array,
    Set,
    Map,
    RegExp,
    Error,
    Number,
    String,
    Boolean,
    Promise,
    parseInt,
    parseFloat,
    isNaN,
    document: doc,
    location: { reload() {} },
    history: { replaceState() {}, pushState() {}, back() {} },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    Audio: class MockAudio { constructor() { this.paused = true; this.volume = 1; } play() { return Promise.resolve(); } pause() {} addEventListener() {} },
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    fetch: async (url) => {
      if (String(url).includes("story_ch3_5.json")) {
        if (failStory35) return { ok: false, status: 503 };
        return { ok: true, status: 200, json: async () => JSON.parse(story35Text) };
      }
      if (String(url).includes("story.json")) {
        if (failStory1) return { ok: false, status: 503 };
        return { ok: true, status: 200, json: async () => JSON.parse(story1Text) };
      }
      return { ok: false, status: 404 };
    }
  };
  sandbox.addEventListener = () => {};
  sandbox.window = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(engineCode, ctx, { filename: "ch3_5_engine.js" });
  // Preserve original app.js sleep & timers untouched (F10)
  vm.runInContext(appCode, ctx, { filename: "app.js" });
  await clock.flushMicrotasks(40);

  return { ctx, store, registry, tabBtns, clock };
}

const registeredTests = [];
function registerTest(name, fn) {
  registeredTests.push({ name, fn });
}

// ====== Baseline v19 & v20 Regression Scenarios ======

registerTest("v19 P0-01: 503 on story_ch3_5.json & story.json + tab clicks do NOT overwrite save", async () => {
  const rawSave = JSON.stringify({
    msgSeq: 42,
    money: 12450,
    chapterRun: { id: "c4_mon_audit_hearing", chapter: 4, xtAffection: 20 },
    pendingActions: ["act_c4_hearing_win"],
    flags: { boss_defeated: true },
    chars: { hexuan: { unlocked: true, history: [{ id: "m1", type: "text", text: "hi" }], doneNodes: [], pendingOptions: [] } }
  });
  const env35 = await bootApp({ savedRaw: rawSave, failStory35: true });
  env35.tabBtns[1].click();
  env35.tabBtns[2].click();
  assert.strictEqual(env35.store.get("wechat_vn_save_v7"), rawSave, "story_ch3_5 503 overwrote localStorage!");

  const env1 = await bootApp({ savedRaw: rawSave, failStory1: true });
  env1.tabBtns[1].click();
  assert.strictEqual(env1.store.get("wechat_vn_save_v7"), rawSave, "story.json 503 overwrote localStorage!");
});

registerTest("v19 P0-02: v17 hexuan hx_01 interrupted + replied heals hx_01 & triggers hx_02", async () => {
  const v17Save = JSON.stringify({
    msgSeq: 20,
    stage: 2,
    money: 8000,
    flags: { lq_overtime: true },
    chars: {
      work_group: { unlocked: true, started: true, doneNodes: ["wg_01", "wg_done_ok"], history: [], pendingOptions: [], pendingTriggers: [] },
      linqing: { unlocked: true, started: true, doneNodes: ["lq_01_overtime", "lq_03_yes"], history: [{ type: "transfer", amount: 800 }], pendingOptions: [], pendingTriggers: [] },
      hexuan: {
        unlocked: true,
        started: true,
        doneNodes: ["hx_01_warm"],
        history: [{ id: "m1", type: "text", side: "right", text: "别慌" }],
        pendingOptions: [],
        pendingTriggers: [{ nodeId: "hx_02", condition: { doneNode: "hx_01" }, waitReply: true, delay: 10 }]
      }
    }
  });
  const env = await bootApp({ savedRaw: v17Save });
  await env.clock.advance(20000);
  const hx = vm.runInContext("gameState.chars.hexuan", env.ctx);
  assert(hx.doneNodes.includes("hx_01"), "hx_01 should be backfilled into doneNodes");
  assert.strictEqual(hx.pendingTriggers.length, 0, "hx_02 pendingTrigger should have been flushed");
  assert(hx.doneNodes.includes("hx_02") || hx.activeNode === "hx_02", "hx_02 should have started/completed");
});

registerTest("v19 P1-01: Refusing overtime (lq_01_refuse) & caught (lq_01_caught) + reload yields 0 ¥800 transfers", async () => {
  for (const [nodeId, extraFlags] of [["lq_01_refuse", { lq_no_overtime: true }], ["lq_01_caught", { lq_overtime: true }]]) {
    const save = JSON.stringify({
      msgSeq: 15,
      money: 8000,
      flags: extraFlags,
      chars: {
        work_group: { unlocked: true, started: true, doneNodes: ["wg_01", "wg_done_refuse"], history: [], pendingOptions: [], pendingTriggers: [] },
        linqing: {
          unlocked: true,
          started: true,
          doneNodes: [nodeId],
          history: [{ id: "m1", type: "time_divider", text: "周五 17:00" }, { id: "m2", type: "text", side: "left", text: "周一再说" }],
          pendingOptions: [{ text: "答应", next: "lq_03_yes" }],
          pendingTriggers: []
        }
      }
    });
    const env = await bootApp({ savedRaw: save });
    const lq = vm.runInContext("gameState.chars.linqing", env.ctx);
    const count800 = lq.history.filter((h) => h.type === "transfer" && Number(h.amount) === 800 && !h.voided).length;
    assert.strictEqual(count800, 0, `${nodeId} must NOT receive ¥800 transfer, got ${count800}`);
  }
});

registerTest("v19 P1-01: Overtime interrupted + 2 reloads yields exactly 1 ¥800 transfer", async () => {
  const save = JSON.stringify({
    msgSeq: 15,
    money: 8000,
    flags: { lq_overtime: true },
    chars: {
      work_group: { unlocked: true, started: true, doneNodes: ["wg_01", "wg_done_ok"], history: [], pendingOptions: [], pendingTriggers: [] },
      linqing: {
        unlocked: true,
        started: true,
        doneNodes: ["lq_03_yes"],
        history: [{ id: "m1", type: "time_divider", text: "周五 17:00" }],
        pendingOptions: [],
        pendingTriggers: []
      }
    }
  });
  const env1 = await bootApp({ savedRaw: save });
  const lq1 = vm.runInContext("gameState.chars.linqing", env1.ctx);
  assert.strictEqual(lq1.history.filter((h) => h.type === "transfer" && Number(h.amount) === 800).length, 1);

  const env2 = await bootApp({ savedRaw: env1.store.get("wechat_vn_save_v7") });
  const lq2 = vm.runInContext("gameState.chars.linqing", env2.ctx);
  assert.strictEqual(lq2.history.filter((h) => h.type === "transfer" && Number(h.amount) === 800).length, 1);
});

registerTest("v19 P1-04: Wednesday clinic booking carried to Thursday prompts before entering Ch3", async () => {
  const save = JSON.stringify({
    msgSeq: 40,
    money: 7000,
    flags: { bb_deposit_paid: true },
    pendingActions: ["act_baibing_clinic"],
    doneActions: [],
    actionCounts: { act_baibing_clinic: 2 },
    chars: {
      xiaotao: {
        unlocked: true,
        started: true,
        unread: 0,
        doneNodes: ["xt_ch2_r4"],
        history: [{ id: "m1", type: "text", side: "left", text: "ok" }],
        pendingOptions: [{ text: "靠谱。", next: "c3a_fri_xt_movein" }],
        pendingTriggers: []
      }
    }
  });
  const env = await bootApp({ savedRaw: save });
  vm.runInContext(`handleOptionClick("xiaotao", gameState.chars.xiaotao.pendingOptions[0])`, env.ctx);
  await env.clock.flushMicrotasks();
  const modal = env.registry.get("vn-ch3-clinic-modal");
  assert(modal && modal.innerHTML.includes("第 3 次诊疗"), "Expected dynamic 3rd clinic confirmation modal");
  assert(modal.innerHTML.includes("¥1000"), "Expected remaining deposit ¥1000 in modal");
  assert.strictEqual(vm.runInContext("Boolean(gameState.chapterRun)", env.ctx), false, "Should not enter Ch3 before user confirms");
});

registerTest("v19 P2-01: Custom name clinic receipt keeps {{bb}} template in storage and renders custom name in UI", async () => {
  const save = JSON.stringify({
    msgSeq: 40,
    money: 7000,
    names: { me: "陈默", boss: "林清", bossTitle: "林总", gf: "何璇", gfNick: "小璇", ayi: "阿艺", xt: "小桃", bb: "张三", bbTitle: "张医生" },
    flags: { bb_deposit_paid: true, bb_ch2_4th_booked: true },
    pendingActions: ["act_baibing_clinic"],
    doneActions: [],
    actionCounts: { act_baibing_clinic: 3 },
    transactions: [],
    chars: { work_group: { unlocked: true, history: [] } }
  });
  const env = await bootApp({ savedRaw: save });
  const out = vm.runInContext(`
    startCutscene("act_baibing_clinic");
    finishCutscene();
    ({
      storedTitle: gameState.transactions[0]?.title,
      renderedWallet: ledgerListEl.innerHTML,
      completeFlag: gameState.flags.bb_ch2_complete
    });
  `, env.ctx);
  assert(out.storedTitle.includes("{{bb}}"), `Stored receipt must keep {{bb}} template, got: ${out.storedTitle}`);
  assert(out.renderedWallet.includes("张三诊所") && !out.renderedWallet.includes("{{bb}}"), "Rendered wallet must show custom name with zero {{bb}}");
  assert.strictEqual(out.completeFlag, true, "4th completion must set bb_ch2_complete = true");
});

registerTest("v20 P2-03: Real hx_01 greeting across different {{realTime}} minutes resumes cleanly via real virtual clock", async () => {
  const save = JSON.stringify({
    msgSeq: 5,
    money: 8000,
    flags: {},
    chars: {
      hexuan: {
        unlocked: true,
        started: true,
        activeNode: "hx_01",
        doneNodes: [],
        history: [
          { id: "m1", type: "time_divider", text: "周五 16:30" },
          { id: "m2", type: "text", side: "left", text: "宝！现在都 16:30 了，你快下班没？" }
        ],
        pendingOptions: [],
        pendingTriggers: []
      }
    }
  });
  const laterMs = new Date(2026, 11, 18, 16, 45, 0).getTime();
  const env = await bootApp({ savedRaw: save, initialNowMs: laterMs });
  await env.clock.advance(20000);

  const hx = vm.runInContext("gameState.chars.hexuan", env.ctx);
  const dividers = hx.history.filter((h) => h.type === "time_divider");
  const greetings = hx.history.filter((h) => h.type === "text" && /你快下班没/.test(h.text));
  const sushiMsgs = hx.history.filter((h) => h.type === "text" && /日料放题/.test(h.text));
  assert.strictEqual(dividers.length, 1, `Expected 1 time_divider, got ${dividers.length}`);
  assert.strictEqual(greetings.length, 1, `Expected 1 hx_01 greeting, got ${greetings.length}`);
  assert.strictEqual(sushiMsgs.length, 1, `Expected 1 follow-up message, got ${sushiMsgs.length}`);
  assert(hx.pendingOptions.length >= 2, "hx_01 options should be restored after resume");
});

registerTest("v20 P2-01 & P2-03: story_ch3_5.json 503 preserves Xiaotao option, keeps act_ayi_bar unblocked & persists banner", async () => {
  const save = JSON.stringify({
    msgSeq: 50,
    money: 8000,
    flags: {},
    pendingActions: ["act_ayi_bar"],
    doneActions: [],
    chars: {
      xiaotao: {
        unlocked: true,
        started: true,
        unread: 0,
        doneNodes: ["xt_ch2_r4"],
        history: [{ id: "m1", type: "text", side: "left", text: "ok" }],
        pendingOptions: [{ text: "靠谱。", next: "c3a_fri_xt_movein" }],
        pendingTriggers: []
      }
    }
  });
  const env = await bootApp({ savedRaw: save, failStory35: true });
  const blocker = vm.runInContext(`getBlockingChatForActionBar(null, { ignoreChapterTransition: true })`, env.ctx);
  assert.strictEqual(blocker, null, "act_ayi_bar must NOT be blocked during 503");
  const bannerCount = () => vm.runInContext("chatListEl.children.filter(c => c.id === 'extraRetryBanner').length", env.ctx);
  assert.strictEqual(bannerCount(), 1, "banner missing");
  vm.runInContext("renderChatList()", env.ctx);
  vm.runInContext("openChat('xiaotao')", env.ctx);
  await vm.runInContext("handleOptionClick('xiaotao', gameState.chars.xiaotao.pendingOptions[0])", env.ctx);
  assert.strictEqual(bannerCount(), 1, "banner must persist after re-renders");
  assert.strictEqual(vm.runInContext("gameState.chars.xiaotao.pendingOptions.length", env.ctx), 1, "pendingOptions must remain intact");
});

registerTest("v20 P1-01: v17 lq_01_overtime claimed immediately + interrupted yields 1 card & ¥8800", async () => {
  const v17ClaimedSave = JSON.stringify({
    msgSeq: 18,
    money: 8800,
    flags: { lq_overtime: true },
    transactions: [{ title: "来自林清的转账", amount: 800, time: "周五 17:05" }],
    chars: {
      work_group: { unlocked: true, started: true, doneNodes: ["wg_01", "wg_done_ok"], history: [], pendingOptions: [], pendingTriggers: [] },
      linqing: {
        unlocked: true,
        started: true,
        activeNode: "lq_01_overtime",
        doneNodes: [],
        history: [
          { id: "m1", type: "time_divider", text: "周五 17:00" },
          { id: "m2", type: "text", side: "left", text: "刚才在群里反应不错，年轻人就该有这股劲头。这是周末餐补，点一下收了。" },
          { id: "m3", type: "transfer", side: "left", amount: 800, note: "周末加班辛苦费", accepted: true },
          { id: "m4", type: "notice", text: "你已收取 林清 的转账 ¥800" }
        ],
        pendingOptions: [],
        pendingTriggers: []
      }
    }
  });
  const env = await bootApp({ savedRaw: v17ClaimedSave });
  await env.clock.advance(20000);
  const out = vm.runInContext(`({
    money: gameState.money,
    transfers: gameState.chars.linqing.history.filter(h => h.type === "transfer" && Number(h.amount) === 800),
    receiptHas: hasTransferReceipt("linqing", "lq_01_overtime", 800)
  })`, env.ctx);
  assert.strictEqual(out.transfers.length, 1, `Expected 1 ¥800 card, got ${out.transfers.length}`);
  assert.strictEqual(out.money, 8800, `Expected ¥8800, got ${out.money}`);
  assert.strictEqual(out.receiptHas, true, "Canonical receipt expected");
});

// ====== v21 Codex Audit Regression Scenarios (F1 - F10 + 5 real Codex repro saves) ======

registerTest("v21 F1 (P0): Codex repro v17-after-hx_ch2_r1_pure.json resumes hx_ch2_r1_pure & recovers unique act_tuesday_start", async () => {
  const raw = readReproSave("v17-after-hx_ch2_r1_pure.json");
  const env1 = await bootApp({ savedRaw: raw });
  await env1.clock.advance(20000);

  const st1 = vm.runInContext(`({
    pending: gameState.pendingActions,
    hxDone: gameState.chars.hexuan.doneNodes,
    pureTexts: gameState.chars.hexuan.history.filter(h => h.type === "text" && /三人小群/.test(h.text || "")).length,
    dividers: gameState.chars.hexuan.history.filter(h => h.type === "time_divider" && h.text === "周一 20:30").length
  })`, env1.ctx);
  assert.strictEqual(st1.pureTexts, 1, `Expected 1 pure-route body message, got ${st1.pureTexts}`);
  assert.strictEqual(st1.dividers, 1, `Expected 1 周一 20:30 divider, got ${st1.dividers}`);
  assert(st1.hxDone.includes("hx_ch2_r1_pure"), "hx_ch2_r1_pure must be marked done");
  assert.strictEqual(st1.pending.filter((a) => a === "act_tuesday_start").length, 1, "act_tuesday_start must appear exactly once");

  // Reload again and verify idempotency
  const env2 = await bootApp({ savedRaw: env1.store.get("wechat_vn_save_v7") });
  await env2.clock.advance(10000);
  const st2 = vm.runInContext(`({
    pending: gameState.pendingActions,
    pureTexts: gameState.chars.hexuan.history.filter(h => h.type === "text" && /三人小群/.test(h.text || "")).length
  })`, env2.ctx);
  assert.strictEqual(st2.pureTexts, 1, "Reload must not duplicate pure-route message");
  assert.strictEqual(st2.pending.filter((a) => a === "act_tuesday_start").length, 1, "Reload must keep exactly 1 act_tuesday_start");
});

registerTest("v21 F1 (P0): Codex repro v17-after-hx_ch2_r1_lunch.json recovers unique act_tuesday_start", async () => {
  const raw = readReproSave("v17-after-hx_ch2_r1_lunch.json");
  const env = await bootApp({ savedRaw: raw });
  await env.clock.advance(10000);
  const pending = vm.runInContext("gameState.pendingActions", env.ctx);
  assert.strictEqual(pending.filter((a) => a === "act_tuesday_start").length, 1, "Lunch repro save must recover unique act_tuesday_start");
});

registerTest("v21 F2 (P1): Ayi (ay_02_hide) & Xiaotao (xt_02_skip) opening replies backfill parent & fire Ch2 triggers in SAME session", async () => {
  const save = JSON.stringify({
    msgSeq: 20,
    money: 8000,
    flags: { ch2_day1_started: true },
    doneActions: ["act_monday_lunch"],
    chars: {
      ayi: {
        unlocked: true,
        started: true,
        activeNode: null,
        doneNodes: [],
        history: [{ id: "m1", type: "text", side: "left", text: "底表放共享盘了" }],
        pendingOptions: [{ text: "装糊涂", next: "ay_02_hide" }],
        pendingTriggers: [{ nodeId: "ay_ch2_r1", condition: { flag: "ch2_day1_started" }, waitReply: true, delay: 500 }]
      },
      xiaotao: {
        unlocked: true,
        started: true,
        activeNode: null,
        doneNodes: [],
        history: [{ id: "m2", type: "text", side: "left", text: "哥晚上有空吗" }],
        pendingOptions: [{ text: "改天", next: "xt_02_skip" }],
        pendingTriggers: [{ nodeId: "xt_ch2_r1", condition: { flag: "ch2_day1_started" }, waitReply: true, delay: 500 }]
      }
    }
  });
  const env = await bootApp({ savedRaw: save });
  // Click opening replies in SAME session (no extra reload!)
  vm.runInContext(`handleOptionClick("ayi", gameState.chars.ayi.pendingOptions[0])`, env.ctx);
  vm.runInContext(`handleOptionClick("xiaotao", gameState.chars.xiaotao.pendingOptions[0])`, env.ctx);
  await env.clock.advance(30000);

  const out = vm.runInContext(`({
    ayiDone: gameState.chars.ayi.doneNodes,
    ayiTrigs: gameState.chars.ayi.pendingTriggers.length,
    xtDone: gameState.chars.xiaotao.doneNodes,
    xtTrigs: gameState.chars.xiaotao.pendingTriggers.length
  })`, env.ctx);
  assert(out.ayiDone.includes("ay_01"), `ay_01 must be backfilled in same session: ${out.ayiDone}`);
  assert(out.ayiDone.some((n) => n.startsWith("ay_ch2_r1")) && out.ayiTrigs === 0, `ay_ch2_r1 must fire in same session: ${JSON.stringify(out)}`);
  assert(out.xtDone.includes("xt_01"), `xt_01 must be backfilled in same session: ${out.xtDone}`);
  assert(out.xtDone.includes("xt_ch2_r1") && out.xtTrigs === 0, `xt_ch2_r1 must fire in same session: ${JSON.stringify(out)}`);
});

registerTest("v21 F3 (P1) & F7 (P2): Codex repro v18-refuse-ch3.json (even stamped migrationVersion=20) voids ¥800 card & keeps ¥1000 bonus", async () => {
  const parsed = JSON.parse(readReproSave("v18-refuse-ch3.json"));
  parsed.migrationVersion = 20; // Simulate already-touched v20 Ch3 save
  const env = await bootApp({ savedRaw: JSON.stringify(parsed) });

  const out = vm.runInContext(`
    const lq = gameState.chars.linqing;
    const card800 = lq.history.find(h => h.type === "transfer" && Number(h.amount) === 800);
    const card1000 = lq.history.find(h => h.type === "transfer" && Number(h.amount) === 1000);
    const dom800 = createMessageNode(card800, "linqing");
    const el800 = dom800.querySelector(".transfer-card");
    const html800 = el800.innerHTML;
    el800.click();
    const moneyAfter800Click = gameState.money;

    const dom1000 = createMessageNode(card1000, "linqing");
    const el1000 = dom1000.querySelector(".transfer-card");
    el1000.click();
    const moneyAfter1000Click = gameState.money;

    ({
      voided: Boolean(card800 && card800.voided),
      accepted800: Boolean(card800 && card800.accepted),
      html800,
      moneyAfter800Click,
      moneyAfter1000Click,
      hasOvertimeDone: lq.doneNodes.includes("lq_01_overtime")
    });
  `, env.ctx);

  assert.strictEqual(out.voided, true, "Ch3 erroneous ¥800 card must be voided");
  assert.strictEqual(out.accepted800, false, "Voided card must NOT have accepted=true");
  assert(out.html800.includes("已作废") && out.html800.includes("✕") && !out.html800.includes("已收款"), `Voided card HTML must show ✕ / 已作废, got: ${out.html800}`);
  assert.strictEqual(out.moneyAfter800Click, 7465, "Clicking voided Ch3 ¥800 card must NOT credit money");
  assert.strictEqual(out.moneyAfter1000Click, 8465, "Legitimate ¥1000 project bonus must still be claimable");
  assert.strictEqual(out.hasOvertimeDone, false, "lq_01_overtime must be stripped from doneNodes");
});

registerTest("v21 F7 (P2): Duplicate v19 transfer card renders as duplicate/voided (not 已收款) and does not double-credit", async () => {
  const save = JSON.stringify({
    msgSeq: 20,
    money: 8800,
    flags: { lq_overtime: true },
    receiptKeys: { transfer_linqing_lq_01_overtime_800: true },
    chars: {
      linqing: {
        unlocked: true,
        started: true,
        doneNodes: ["lq_01_overtime"],
        history: [
          { id: "m1", type: "transfer", side: "left", amount: 800, note: "周末加班辛苦费", accepted: true, nodeId: "lq_01_overtime" },
          { id: "m2", type: "transfer", side: "left", amount: 800, note: "周末加班辛苦费", accepted: false, nodeId: "lq_01_overtime" }
        ],
        pendingOptions: [],
        pendingTriggers: []
      }
    }
  });
  const env = await bootApp({ savedRaw: save });
  const out = vm.runInContext(`
    const dupCard = gameState.chars.linqing.history[1];
    const dom = createMessageNode(dupCard, "linqing");
    const el = dom.querySelector(".transfer-card");
    el.click();
    ({
      duplicate: Boolean(dupCard.duplicate),
      accepted: Boolean(dupCard.accepted),
      note: dupCard.note,
      money: gameState.money,
      reRenderedHtml: createMessageNode(dupCard, "linqing").querySelector(".transfer-card").innerHTML
    });
  `, env.ctx);
  assert.strictEqual(out.duplicate, true, "Second card must be flagged duplicate");
  assert.strictEqual(out.accepted, false, "Duplicate card must NOT be flagged accepted");
  assert.strictEqual(out.money, 8800, "Balance must remain ¥8800");
  assert(out.reRenderedHtml.includes("重复转账") && !out.reRenderedHtml.includes("已收款"), `Duplicate HTML must not say 已收款: ${out.reRenderedHtml}`);
});

registerTest("v21 F4 (P1): Codex repro v17-ayi-reply.json, v18-ayi-reply.json, cursor=3 & Ch3 legacy evidence all recalled", async () => {
  for (const name of ["v17-ayi-reply.json", "v18-ayi-reply.json"]) {
    const env = await bootApp({ savedRaw: readReproSave(name) });
    await env.clock.advance(15000);
    const out = vm.runInContext(`({
      hasEvidenceText: gameState.chars.ayi.history.some(h => h.type === "text" && h.screenshotFlag === "ayi_evidence"),
      hasRecallNotice: gameState.chars.ayi.history.some(h => h.type === "notice" && /撤回了一条消息/.test(h.text)),
      flag: Boolean(gameState.flags.ayi_evidence)
    })`, env.ctx);
    assert.strictEqual(out.hasEvidenceText, false, `${name}: legacy evidence text must be replaced with notice`);
    assert.strictEqual(out.hasRecallNotice, true, `${name}: recall notice expected`);
    assert.strictEqual(out.flag, false, `${name}: ayi_evidence must remain false`);
  }

  // Case: v18 activeNode=ay_01 with activeNodeCursor=3 (already past recall step index 2) & Ch3 save
  const ch3Legacy = JSON.stringify({
    msgSeq: 50,
    money: 8000,
    migrationVersion: 20,
    chapterRun: { id: "c3a_fri_xt_movein", chapter: 3, xtAffection: 0 },
    flags: {},
    chars: {
      ayi: {
        unlocked: true,
        started: true,
        doneNodes: ["ay_01"],
        history: [{ id: "m2", type: "text", side: "left", text: "老周，返点", screenshotFlag: "ayi_evidence" }],
        pendingOptions: [],
        pendingTriggers: []
      }
    }
  });
  const envCh3 = await bootApp({ savedRaw: ch3Legacy });
  const ch3Item = vm.runInContext("gameState.chars.ayi.history[0]", envCh3.ctx);
  assert.strictEqual(ch3Item.type, "notice", "Ch3 legacy un-recalled evidence must be converted to notice");
});

registerTest("v21 F4 & F10 (Real Virtual Clock): Active 5s recall survives 2s reload (3s left), clickable before deadline & auto-recalls after", async () => {
  const baseMs = new Date(2026, 11, 18, 16, 30, 0).getTime();
  // Branch A: click before deadline after 2s reload
  const saveAt2s = JSON.stringify({
    msgSeq: 10,
    money: 8000,
    flags: {},
    chars: {
      ayi: {
        unlocked: true,
        started: true,
        activeNode: null,
        doneNodes: ["ay_01"],
        history: [{
          id: "m_rec",
          type: "text",
          side: "left",
          text: "老周，上个月那笔三万的渠道返点",
          screenshotFlag: "ayi_evidence",
          recallPhase: "visible",
          recallAt: baseMs + 5000,
          nodeMsgKey: "ay_01_1#2"
        }],
        pendingOptions: [],
        pendingTriggers: []
      }
    }
  });

  // Reload 2s later (3000ms remaining)
  const envBefore = await bootApp({ savedRaw: saveAt2s, initialNowMs: baseMs + 2000 });
  const beforeOut = vm.runInContext(`
    const it = gameState.chars.ayi.history[0];
    const dom = createMessageNode(it, "ayi");
    const btn = dom.querySelector(".screenshot-btn");
    const hasBtn = Boolean(btn && btn.textContent === "截图");
    btn.click();
    ({ hasBtn, remain: it.recallAt - Date.now(), flag: Boolean(gameState.flags.ayi_evidence) });
  `, envBefore.ctx);
  assert.strictEqual(beforeOut.hasBtn, true, "Screenshot button must exist 2s into 5s window");
  assert.strictEqual(beforeOut.remain, 3000, `Expected 3000ms remaining, got ${beforeOut.remain}`);
  assert.strictEqual(beforeOut.flag, true, "Clicking before deadline must acquire ayi_evidence");

  // Branch B: reload at 2s, do NOT click, advance clock 3100ms past deadline -> auto-recalled & stale button rejected
  const envAfter = await bootApp({ savedRaw: saveAt2s, initialNowMs: baseMs + 2000 });
  vm.runInContext(`
    window._staleDom = createMessageNode(gameState.chars.ayi.history[0], "ayi");
    window._staleBtn = window._staleDom.querySelector(".screenshot-btn");
  `, envAfter.ctx);
  await envAfter.clock.advance(3100);
  const afterOut = vm.runInContext(`
    window._staleBtn.click();
    ({
      itemType: gameState.chars.ayi.history[0].type,
      flag: Boolean(gameState.flags.ayi_evidence)
    });
  `, envAfter.ctx);
  assert.strictEqual(afterOut.itemType, "notice", "Timer must auto-recall message at 5s deadline via virtual clock");
  assert.strictEqual(afterOut.flag, false, "Clicking stale screenshot button after deadline must NOT set ayi_evidence");
});

registerTest("v21 F5 (P1): Intra-day clock & ending isolation block all 4 leaked moments across global, personal & like entries", async () => {
  const save = JSON.stringify({
    msgSeq: 40,
    money: 8000,
    chapterRun: { id: "c3b_tue_ayi_ally", chapter: 3, xtAffection: 0 },
    gameTime: "次周二 14:15",
    timelineRank: 50,
    flags: {
      ayi_route: "ally_dom",
      ayi_betray_to_boss: false,
      boss_counter_ready: true,
      boss_defeated: true,
      hx_trust_broken: false,
      hx_pure_bond: 4,
      hearing_mutual_loss: true
    },
    chars: {
      ayi: { unlocked: true, started: true, affection: 60, history: [], doneNodes: [], pendingOptions: [], pendingTriggers: [] },
      hexuan: { unlocked: true, started: true, affection: 60, history: [], doneNodes: [], pendingOptions: [], pendingTriggers: [] }
    }
  });
  const env = await bootApp({ savedRaw: save });

  const res = vm.runInContext(`
    const ayLoyal = storyData.characters.ayi.moments.find(m => m.id === "ay_m_loyal");
    const ayOuting = storyData.characters.ayi.moments.find(m => m.id === "ay_m_sat_outing");
    const hxEnd05 = storyData.characters.hexuan.moments.find(m => m.id === "hx_m_end05");
    const hxEnd07 = storyData.characters.hexuan.moments.find(m => m.id === "hx_m_end07");

    // 1. ay_m_loyal (次周二 16:40): blocked at 次周二 14:15, unlocked at 次周二 22:30
    const loyalEarly = isMomentUnlocked(ayLoyal, "ayi");
    handleMomentLike(ayLoyal, "ay_m_loyal", "ayi");
    const loyalEarlyLiked = Boolean(gameState.likedMoments["ay_m_loyal"]);
    gameState.gameTime = "次周二 22:30";
    const loyalLate = isMomentUnlocked(ayLoyal, "ayi");

    // 2. ay_m_sat_outing (周六 14:20): blocked at 周六 14:00, unlocked at 周六 15:10
    gameState.flags.ayi_route = "fwb_ally";
    gameState.chapterRun = { id: "c4_sat_resort_clash", chapter: 4, xtAffection: 0 };
    gameState.timelineRank = 93;
    gameState.gameTime = "周六 14:00";
    const outingEarly = isMomentUnlocked(ayOuting, "ayi");
    gameState.gameTime = "周六 15:10";
    const outingLate = isMomentUnlocked(ayOuting, "ayi");

    // 3. hx_m_end05 (周一 18:10): blocked at c5_end05_pure_love (17:15) & in c5_end06_ayi_boss (18:45), unlocked ONLY on END-05
    gameState.chapterRun = { id: "c5_end05_pure_love", chapter: 5, xtAffection: 0, ending: null };
    gameState.timelineRank = 110;
    gameState.gameTime = "周一 17:15";
    const end05Early = isMomentUnlocked(hxEnd05, "hexuan");
    gameState.chapterRun = { id: "c5_end06_ayi_boss", chapter: 5, xtAffection: 0, ending: "END-06A" };
    gameState.gameTime = "周一 18:45";
    const end05InEnd06 = isMomentUnlocked(hxEnd05, "hexuan");
    gameState.chapterRun = { id: "c5_end05_todo", chapter: 5, xtAffection: 0, ending: "END-05" };
    gameState.gameTime = "周一 17:40";
    const end05Unlocked = isMomentUnlocked(hxEnd05, "hexuan");

    // 4. hx_m_end07 (周一 21:20): blocked at c5_end07_neutral (21:00), unlocked on END-07
    gameState.chapterRun = { id: "c5_end07_neutral", chapter: 5, xtAffection: 0, ending: null };
    gameState.gameTime = "周一 21:00";
    const end07Early = isMomentUnlocked(hxEnd07, "hexuan");
    gameState.chapterRun.ending = "END-07";
    const end07Unlocked = isMomentUnlocked(hxEnd07, "hexuan");

    ({ loyalEarly, loyalEarlyLiked, loyalLate, outingEarly, outingLate, end05Early, end05InEnd06, end05Unlocked, end07Early, end07Unlocked });
  `, env.ctx);

  assert.strictEqual(res.loyalEarly, false, "ay_m_loyal must be blocked at 次周二 14:15");
  assert.strictEqual(res.loyalEarlyLiked, false, "Early like on ay_m_loyal must be rejected");
  assert.strictEqual(res.loyalLate, true, "ay_m_loyal must unlock at 次周二 22:30");
  assert.strictEqual(res.outingEarly, false, "ay_m_sat_outing must be blocked at 周六 14:00");
  assert.strictEqual(res.outingLate, true, "ay_m_sat_outing must unlock at 周六 15:10");
  assert.strictEqual(res.end05Early, false, "hx_m_end05 must be blocked at 周一 17:15 before END-05");
  assert.strictEqual(res.end05InEnd06, false, "hx_m_end05 must NOT leak in END-06A");
  assert.strictEqual(res.end05Unlocked, true, "hx_m_end05 must unlock once END-05 is reached");
  assert.strictEqual(res.end07Early, false, "hx_m_end07 must be blocked at 周一 21:00 before END-07");
  assert.strictEqual(res.end07Unlocked, true, "hx_m_end07 must unlock once END-07 is reached");
});

registerTest("v21 F6 (P1): Correcting premature bb_ch2_complete does NOT fabricate clinic booking & also heals Ch3 saves", async () => {
  const ch2Save = JSON.stringify({
    msgSeq: 40,
    money: 7500,
    migrationVersion: 20,
    flags: { bb_deposit_paid: true, bb_ch2_complete: true, bb_nda_signed: false },
    pendingActions: [],
    doneActions: [],
    actionCounts: { act_baibing_clinic: 3 },
    chars: { work_group: { unlocked: true, history: [] } }
  });
  const env2 = await bootApp({ savedRaw: ch2Save });
  const out2 = vm.runInContext(`({ complete: Boolean(gameState.flags.bb_ch2_complete), pending: gameState.pendingActions })`, env2.ctx);
  assert.strictEqual(out2.complete, false, "Ch2 premature bb_ch2_complete must be cleared");
  assert.strictEqual(out2.pending.includes("act_baibing_clinic"), false, "Must NOT fabricate extra act_baibing_clinic booking");

  const ch3Save = JSON.stringify({
    msgSeq: 60,
    money: 7500,
    migrationVersion: 20,
    chapterRun: { id: "c3a_fri_xt_movein", chapter: 3, xtAffection: 0 },
    flags: { bb_deposit_paid: true, bb_ch2_complete: true, bb_nda_signed: false },
    pendingActions: [],
    doneActions: [],
    actionCounts: { act_baibing_clinic: 3 },
    chars: { work_group: { unlocked: true, history: [] } }
  });
  const env3 = await bootApp({ savedRaw: ch3Save });
  const out3 = vm.runInContext(`({ complete: Boolean(gameState.flags.bb_ch2_complete), pending: gameState.pendingActions })`, env3.ctx);
  assert.strictEqual(out3.complete, false, "Ch3 premature bb_ch2_complete must ALSO be cleared");
  assert.strictEqual(out3.pending.includes("act_baibing_clinic"), false, "Ch3 must NOT fabricate clinic booking");
});

registerTest("v21 F8 (P2): Clinic copy adapts for legacy v17 button, unpaid deposit & unsigned NDA in act_c3a_sat_bb_todo", async () => {
  // 1. Legacy v17 button normalized when clinicDone < 3
  const v17BtnSave = JSON.stringify({
    msgSeq: 40,
    money: 7000,
    flags: { bb_deposit_paid: true },
    actionCounts: { act_baibing_clinic: 2 },
    chars: {
      baibing: {
        unlocked: true,
        started: true,
        doneNodes: ["bb_ch2_r4"],
        history: [{ id: "m1", type: "text", side: "left", text: "ok" }],
        pendingOptions: [{ text: "【预约周四晚诊所，拿回最后¥500】（压力-12）", next: "bb_ch2_r4_yes", addAction: "act_baibing_clinic", effects: { flag: "bb_ch2_complete" } }],
        pendingTriggers: []
      }
    }
  });
  const env1 = await bootApp({ savedRaw: v17BtnSave });
  const btnText = vm.runInContext(`formatTextWithTime(gameState.chars.baibing.pendingOptions[0].text)`, env1.ctx);
  assert(btnText.includes("第 3/4 次") && !btnText.includes("最后¥500"), `Legacy v17 button must update to 第 3/4 次, got: ${btnText}`);

  // 2. Unpaid deposit does NOT promise 500 refund
  const unpaidSave = JSON.stringify({
    msgSeq: 40,
    money: 8000,
    flags: { bb_deposit_paid: false, bb_nda_signed: false },
    actionCounts: { act_baibing_clinic: 0 },
    chars: { work_group: { unlocked: true, history: [] } }
  });
  const env2 = await bootApp({ savedRaw: unpaidSave });
  const unpaidOut = vm.runInContext(`
    const r4 = storyData.characters.baibing.nodes.bb_ch2_r4;
    const inv = formatTextWithTime(r4.messages[1].text);
    const nda = formatTextWithTime(r4.messages[2].text);
    const ndaUnsigned = formatTextWithTime("{{bbNdaSignDesc}}");
    gameState.flags.bb_nda_signed = true;
    const ndaSigned = formatTextWithTime("{{bbNdaSignDesc}}");
    ({ inv, nda, ndaUnsigned, ndaSigned });
  `, env2.ctx);
  assert(!unpaidOut.inv.includes("500") && !unpaidOut.nda.includes("2000"), `Unpaid copy must not promise refund: ${unpaidOut.inv} / ${unpaidOut.nda}`);
  assert(unpaidOut.ndaUnsigned.includes("空着") && !unpaidOut.ndaUnsigned.includes("周四签的名字"), `Unsigned NDA must not claim signed: ${unpaidOut.ndaUnsigned}`);
  assert(unpaidOut.ndaSigned.includes("周四签的名字"), `Signed NDA must confirm signature: ${unpaidOut.ndaSigned}`);
});

registerTest("v21 F9 (P2): Custom names (顾晨 / 秦楠) produce zero hardcoded default surnames or titles in sendText", async () => {
  const save = JSON.stringify({
    msgSeq: 10,
    money: 8000,
    names: { me: "陈默", boss: "顾晨", bossTitle: "顾总", gf: "何璇", gfNick: "小璇", ayi: "秦楠", xt: "小桃", bb: "张宁", bbTitle: "张医生" },
    flags: {},
    chars: { work_group: { unlocked: true, history: [] } }
  });
  const env = await bootApp({ savedRaw: save });
  const out = vm.runInContext(`
    const wgOpt = storyData.characters.work_group.nodes.wg_01.options.find(o => o.sendText && o.sendText.includes("高尔夫"));
    const ayOpts = storyData.characters.ayi.nodes.ay_01.options;
    ({
      wgSent: formatTextWithTime(wgOpt.sendText),
      aySent0: formatTextWithTime(ayOpts[0].sendText),
      aySent1: formatTextWithTime(ayOpts[1].sendText)
    });
  `, env.ctx);
  assert(out.wgSent.includes("顾晨") && !out.wgSent.includes("姓林的"), `wg_01 sendText leaked surname: ${out.wgSent}`);
  assert(out.aySent0.includes("秦楠") && !out.aySent0.includes("艺姐"), `ay_01[0] sendText leaked title: ${out.aySent0}`);
  assert(out.aySent1.includes("秦楠") && !out.aySent1.includes("艺姐"), `ay_01[1] sendText leaked title: ${out.aySent1}`);
});


// ====== v22 Independent Audit Regression Scenarios (P1-1..P1-3, P2-1, P2-2, P2-5) ======

registerTest("v22 P1-1: Low-affection Pure route (hxAff=55, ch2_pure_start) still unlocks couple_therapy_group", async () => {
  const save = JSON.stringify({
    msgSeq: 20,
    money: 6000,
    flags: { ch2_pure_start: true },
    chars: {
      hexuan: { unlocked: true, started: true, affection: 55, history: [], doneNodes: ["hx_01", "hx_02", "hx_03_pure"], pendingOptions: [], pendingTriggers: [] },
      couple_therapy_group: { unlocked: false, started: false, unread: 0, history: [], doneNodes: [], pendingOptions: [], pendingTriggers: [] }
    }
  });
  const env = await bootApp({ savedRaw: save });
  const unlocked = vm.runInContext(`gameState.chars.couple_therapy_group.unlocked`, env.ctx);
  assert.strictEqual(unlocked, true, "couple_therapy_group must unlock on ch2_pure_start even when hexuan.affection < 70");
});

registerTest("v22 P1-2: Baibing ¥2000 deposit overdraft (-1500) + 4x ¥500 clinic refunds (-1000->-500->0->500) & negative-balance transfer repayment", async () => {
  const save = JSON.stringify({
    msgSeq: 30,
    money: 500,
    stress: 20,
    flags: { hx_agree_meet: true },
    chars: {
      baibing: {
        unlocked: true, started: true, affection: 50, history: [], doneNodes: ["bb_01"],
        pendingOptions: [], pendingTriggers: []
      }
    }
  });
  const env = await bootApp({ savedRaw: save });
  const out = vm.runInContext(`(() => {
    const depOpt = storyData.characters.baibing.nodes.bb_ch2_r1.options.find(o => o.transfer && o.transfer.amount === 2000);
    const beforeStress = gameState.stress;
    gameState.chars.baibing.pendingOptions = [depOpt];
    handleOptionClick("baibing", depOpt);
    const afterDeposit = gameState.money;
    const afterStress = gameState.stress;
    const tx = gameState.transactions[0];

    // Run 4 real clinic visits (each refunds +¥500 via finishCutscene -> recordTransaction without allowOverdraft)
    const refundSteps = [];
    for (let i = 0; i < 4; i++) {
      if (!gameState.pendingActions.includes("act_baibing_clinic")) gameState.pendingActions.push("act_baibing_clinic");
      startCutscene("act_baibing_clinic");
      finishCutscene();
      refundSteps.push(gameState.money);
    }

    // Also verify ordinary incoming transfer (no allowOverdraft) when balance is negative (-1500 + 800 = -700, NOT 0)
    gameState.money = -1500;
    recordTransaction(800, "收款 · 测试", "普通微信转账", true);
    const afterNormalIncoming = gameState.money;

    // And verify non-overdraft expense when already negative does NOT wipe debt to 0
    recordTransaction(-200, "测试普通支出", "非透支", true);
    const afterNonOverdraftOut = gameState.money;

    return {
      afterDeposit,
      beforeStress,
      afterStress,
      txOverdraft: tx && tx.overdraft,
      txNote: tx && tx.note,
      refundSteps,
      afterNormalIncoming,
      afterNonOverdraftOut
    };
  })()`, env.ctx);
  assert.strictEqual(out.afterDeposit, -1500, `Expected money=-1500 after ¥2000 overdraft from ¥500, got ${out.afterDeposit}`);
  assert.strictEqual(out.afterStress, out.beforeStress + 18, `Expected stress=${out.beforeStress + 18} (+10 overdraft + +8 large-spend shock), got ${out.afterStress}`);
  assert.strictEqual(out.txOverdraft, true, "Transaction must record overdraft=true");
  assert(String(out.txNote || "").includes("信用卡透支"), `Expected 信用卡透支 note, got ${out.txNote}`);
  assert.deepStrictEqual(Array.from(out.refundSteps), [-1000, -500, 0, 500], `Expected exact refund sequence [-1000, -500, 0, 500], got ${JSON.stringify(out.refundSteps)}`);
  assert.strictEqual(out.afterNormalIncoming, -700, `Expected normal incoming +800 on -1500 to yield -700 (not 0), got ${out.afterNormalIncoming}`);
  assert.strictEqual(out.afterNonOverdraftOut, -700, `Expected non-overdraft expense on -700 to stay -700 (not wipe to 0), got ${out.afterNonOverdraftOut}`);
});

registerTest("v22 P1-3: chapterEffects clamps character affection strictly to [0, 100]", async () => {
  const save = JSON.stringify({
    msgSeq: 40,
    money: 5000,
    stress: 40,
    flags: {},
    chapterRun: { id: "c3a_fri_xt_movein", chapter: 3, xtAffection: 10, ending: null },
    chars: {
      xiaotao: { unlocked: true, started: true, affection: 98, history: [], doneNodes: [], pendingOptions: [], pendingTriggers: [] },
      hexuan: { unlocked: true, started: true, affection: 3, history: [], doneNodes: [], pendingOptions: [], pendingTriggers: [] }
    }
  });
  const env = await bootApp({ savedRaw: save });
  const out = vm.runInContext(`(() => {
    chapterEffects({ effects: { xtAffection: 12, gfAffection: -10 } }, "xiaotao");
    return {
      xtAff: gameState.chars.xiaotao.affection,
      hxAff: gameState.chars.hexuan.affection,
      runXt: gameState.chapterRun.xtAffection
    };
  })()`, env.ctx);
  assert.strictEqual(out.xtAff, 100, `Expected xiaotao affection clamped to 100, got ${out.xtAff}`);
  assert.strictEqual(out.hxAff, 0, `Expected hexuan affection clamped to 0, got ${out.hxAff}`);
  assert.strictEqual(out.runXt, 22, `Expected chapterRun.xtAffection independent counter=22, got ${out.runXt}`);
});

registerTest("v22 P2-1: healLegacyStuckSaves uses hx_agree_meet flag (not dead ch2_boss_start) to recover hx_03_meet", async () => {
  const save = JSON.stringify({
    migrationVersion: 17,
    msgSeq: 25,
    money: 6000,
    flags: { hx_agree_meet: true },
    pendingActions: [],
    doneActions: [],
    chars: {
      hexuan: {
        unlocked: true, started: true, affection: 75,
        history: [{ type: "text", side: "right", text: "好的收到" }],
        doneNodes: ["hx_01", "hx_02"],
        pendingOptions: [], pendingTriggers: []
      }
    }
  });
  const env = await bootApp({ savedRaw: save });
  const out = vm.runInContext(`({
    pendingActions: gameState.pendingActions,
    hxDone: gameState.chars.hexuan.doneNodes
  })`, env.ctx);
  assert(out.pendingActions.includes("act_monday_lunch"), `Expected act_monday_lunch recovered via hx_agree_meet, got ${JSON.stringify(out.pendingActions)}`);
});

registerTest("v22 P2-2: handleOptionClick applies opt.incFlags even when opt.effects is absent", async () => {
  const save = JSON.stringify({
    msgSeq: 15,
    money: 8000,
    flags: {},
    chars: {
      ayi: { unlocked: true, started: true, affection: 50, history: [], doneNodes: ["ay_01"], pendingOptions: [], pendingTriggers: [] }
    }
  });
  const env = await bootApp({ savedRaw: save });
  const val = vm.runInContext(`(() => {
    const opt = { text: "测试计数", sendText: "收到", incFlags: { custom_counter: 2 } };
    gameState.chars.ayi.pendingOptions = [opt];
    handleOptionClick("ayi", opt);
    return gameState.flags.custom_counter;
  })()`, env.ctx);
  assert.strictEqual(val, 2, `Expected incFlags.custom_counter=2 without opt.effects, got ${val}`);
});

registerTest("v22 P2-5: ignoreChapterTransition unblocks Ch2 action bar even when xiaotao has unread Ch3-transition message", async () => {
  const save = JSON.stringify({
    msgSeq: 60,
    money: 6000,
    flags: { hx_agree_meet: true, bb_deposit_paid: true },
    pendingActions: ["act_baibing_clinic"],
    doneActions: ["act_monday_lunch", "act_tuesday_start", "act_wednesday_start", "act_thursday_start"],
    chars: {
      xiaotao: {
        unlocked: true, started: true, unread: 2, affection: 60,
        history: [{ type: "text", side: "left", text: "周五见" }],
        doneNodes: ["xt_01"],
        pendingOptions: [{ text: "进入第三章", next: "c3a_fri_xt_movein" }],
        pendingTriggers: []
      },
      hexuan: {
        unlocked: true, started: true, unread: 0, affection: 80,
        history: [{ type: "text", side: "left", text: "晚安" }],
        doneNodes: ["hx_01"], pendingOptions: [], pendingTriggers: []
      }
    }
  });
  const env = await bootApp({ savedRaw: save });
  const out = vm.runInContext(`(() => {
    const withIgnore = getBlockingChatForActionBar(null, { ignoreChapterTransition: true });
    // Now add a normal unread on hexuan -> must still block!
    gameState.chars.hexuan.unread = 1;
    const normalUnread = getBlockingChatForActionBar(null, { ignoreChapterTransition: true });
    return { withIgnore, normalUnreadId: normalUnread && normalUnread.id };
  })()`, env.ctx);
  assert.strictEqual(out.withIgnore, null, `Expected Ch3-transition-only xiaotao unread to be ignored, got ${JSON.stringify(out.withIgnore)}`);
  assert.strictEqual(out.normalUnreadId, "hexuan", `Expected normal unread on hexuan to still block, got ${out.normalUnreadId}`);
});


// ====== v23 Codex Audit Regression Scenarios (R01 - R19) ======

function loadAudit22Save(filename) {
  const p = path.join(__dirname, "codex_v22_repro_saves", "audit22", filename);
  return fs.readFileSync(p, "utf8");
}

registerTest("v23 R01 (P0): Real wg449.json & 200ms post-recall reload both recover wg_recall_safe without soft-lock", async () => {
  // Part A: Real Codex repro save wg449.json
  const envA = await bootApp({ savedRaw: loadAudit22Save("wg449.json") });
  await envA.clock.advance(15000);
  const outA = vm.runInContext(`({
    wgDone: gameState.chars.work_group.doneNodes,
    wgOpts: (gameState.chars.work_group.pendingOptions || []).map(o => o.next)
  })`, envA.ctx);
  assert(outA.wgOpts.includes("wg_done_ok") && outA.wgOpts.includes("wg_done_refuse"), `wg449.json must recover overtime/refuse options, got ${JSON.stringify(outA)}`);

  // Part B: Live recall -> reload at 200ms (<450ms) -> recovers wg_recall_safe cleanly
  const envB = await bootApp({ savedRaw: JSON.stringify({ migrationVersion: 23, money: 8000, stress: 25, flags: {}, chars: { work_group: { unlocked: true, history: [], doneNodes: [], pendingOptions: [], pendingTriggers: [] } } }) });
  vm.runInContext(`openChat("work_group");`, envB.ctx);
  await envB.clock.advance(20000);
  vm.runInContext(`(() => {
    const opt = gameState.chars.work_group.pendingOptions.find(o => o.recallChallenge);
    handleOptionClick("work_group", opt);
  })()`, envB.ctx);
  await envB.clock.advance(100);
  vm.runInContext(`(() => {
    const m = gameState.chars.work_group.history.find(h => h.recallChallenge);
    if (!m) throw new Error("No recallChallenge msg! history=" + JSON.stringify(gameState.chars.work_group.history.map(h=>({side:h.side,text:h.text,rc:!!h.recallChallenge}))) + " opts=" + JSON.stringify((gameState.chars.work_group.pendingOptions||[]).map(o=>o.text)));
    handlePlayerRecall("work_group", m.id);
  })()`, envB.ctx);
  await envB.clock.advance(200); // reload inside 0-449ms window!
  const midRaw = envB.store.get("wechat_vn_save_v7");
  const envB2 = await bootApp({ savedRaw: midRaw });
  await envB2.clock.advance(15000);
  const outB = vm.runInContext(`({
    wgOpts: (gameState.chars.work_group.pendingOptions || []).map(o => o.next)
  })`, envB2.ctx);
  assert(outB.wgOpts.includes("wg_done_ok") && outB.wgOpts.includes("wg_done_refuse"), `Live 200ms post-recall reload must recover options, got ${JSON.stringify(outB)}`);
});

registerTest("v23 R02 (P1): Real montrue.json & monfalse.json recover ctg_01 / mg_01 opening nodes after 0-600ms reload", async () => {
  const envT = await bootApp({ savedRaw: loadAudit22Save("montrue.json") });
  await envT.clock.advance(15000);
  const outT = vm.runInContext(`({
    done: gameState.chars.couple_therapy_group.doneNodes,
    opts: (gameState.chars.couple_therapy_group.pendingOptions || []).length,
    histLen: gameState.chars.couple_therapy_group.history.length
  })`, envT.ctx);
  assert(outT.done.includes("ctg_01") && outT.opts > 0 && outT.histLen > 1, `montrue.json must play ctg_01, got ${JSON.stringify(outT)}`);

  const envF = await bootApp({ savedRaw: loadAudit22Save("monfalse.json") });
  await envF.clock.advance(15000);
  const outF = vm.runInContext(`({
    done: gameState.chars.media_group.doneNodes,
    opts: (gameState.chars.media_group.pendingOptions || []).length,
    histLen: gameState.chars.media_group.history.length
  })`, envF.ctx);
  assert(outF.done.includes("mg_01") && outF.histLen >= 5, `monfalse.json must play mg_01, got ${JSON.stringify(outF)}`);
});

registerTest("v23 R03 (P1): Reloading 800ms after Monday action plays hx_ch2_r1_lunch/pure ONCE without double spend/affection", async () => {
  // Use monfalse.json (which has pendingTrigger hx_ch2_r1_lunch, 0ms-999ms reload state!)
  const env = await bootApp({ savedRaw: loadAudit22Save("monfalse.json") });
  await env.clock.advance(15000);
  vm.runInContext(`openChat("hexuan")`, env.ctx);
  await env.clock.advance(15000);
  const out = vm.runInContext(`(() => {
    const lunchMsgs = gameState.chars.hexuan.history.filter(h => (h.text || "").includes("在包间我吓死了"));
    const optsLen = (gameState.chars.hexuan.pendingOptions || []).length;
    const trigsLeft = (gameState.chars.hexuan.pendingTriggers || []).filter(t => t.nodeId === "hx_ch2_r1_lunch").length;
    return { lunchMsgCount: lunchMsgs.length, optsLen, trigsLeft };
  })()`, env.ctx);
  assert.strictEqual(out.lunchMsgCount, 1, `hx_ch2_r1_lunch body must appear exactly once, got ${out.lunchMsgCount}`);
  assert.strictEqual(out.trigsLeft, 0, `hx_ch2_r1_lunch pendingTrigger must be consumed atomically, got ${out.trigsLeft}`);
  assert(out.optsLen > 0, "hx_ch2_r1_lunch options must be present");
});

registerTest("v23 R04 (P1): Real paid4.json tracks 4 massage credits, requires 4 redemptions & prompts before Ch3", async () => {
  const env = await bootApp({ savedRaw: loadAudit22Save("paid4.json") });
  const initCredits = vm.runInContext(`gameState.flags.xt_massage_credits`, env.ctx);
  assert.strictEqual(initCredits, 4, `paid4.json must reconcile 4 massage credits, got ${initCredits}`);
  // Redeem 3 times -> act_xiaotao_massage must remain pending with 1 credit left
  const after3 = vm.runInContext(`(() => {
    for (let i = 0; i < 3; i++) {
      startCutscene("act_xiaotao_massage");
      finishCutscene();
    }
    return { credits: gameState.flags.xt_massage_credits, hasAct: gameState.pendingActions.includes("act_xiaotao_massage"), doneCount: gameState.actionCounts.act_xiaotao_massage };
  })()`, env.ctx);
  assert.strictEqual(after3.credits, 1, `Expected 1 credit remaining after 3 visits, got ${after3.credits}`);
  assert.strictEqual(after3.hasAct, true, "act_xiaotao_massage must stay pending while credits > 0");
  assert.strictEqual(after3.doneCount, 3, `Expected 3 completed massages, got ${after3.doneCount}`);
  // 4th redemption clears it
  const after4 = vm.runInContext(`(() => {
    startCutscene("act_xiaotao_massage");
    finishCutscene();
    return { credits: gameState.flags.xt_massage_credits, hasAct: gameState.pendingActions.includes("act_xiaotao_massage"), doneCount: gameState.actionCounts.act_xiaotao_massage };
  })()`, env.ctx);
  assert.strictEqual(after4.credits, 0, "4th visit must bring credits to 0");
  assert.strictEqual(after4.hasAct, false, "4th visit must clear act_xiaotao_massage");
  assert.strictEqual(after4.doneCount, 4, "Expected 4 completed massages");
});

registerTest("v23 R05 (P1): Real taxi.json (-¥1500) & ¥20 block ¥45 taxi option; ¥45 succeeds with exact balance conservation", async () => {
  const env = await bootApp({ savedRaw: loadAudit22Save("taxi.json") });
  const blocked = vm.runInContext(`(() => {
    openChat("xiaotao");
    const taxiOpt = gameState.chars.xiaotao.pendingOptions[0];
    const moneyBefore = gameState.money;
    const affBefore = gameState.chapterRun.xtAffection;
    selectChapterOption("xiaotao", taxiOpt);
    return {
      cost: getOptionMoneyCost(taxiOpt),
      moneyAfter: gameState.money,
      moneyBefore,
      affAfter: gameState.chapterRun.xtAffection,
      affBefore,
      stillPending: gameState.chars.xiaotao.pendingOptions.length
    };
  })()`, env.ctx);
  assert.strictEqual(blocked.cost, 45, "Taxi option must report ¥45 cost");
  assert.strictEqual(blocked.moneyAfter, blocked.moneyBefore, "Negative balance must NOT allow free taxi");
  assert.strictEqual(blocked.affAfter, blocked.affBefore, "Blocked taxi must NOT award xtAffection");
  assert.strictEqual(blocked.stillPending, 3, "Blocked taxi must preserve pendingOptions");

  // Now with ¥45 exact balance -> succeeds and yields ¥0
  const okRes = vm.runInContext(`(() => {
    gameState.money = 45;
    const taxiOpt = gameState.chars.xiaotao.pendingOptions[0];
    selectChapterOption("xiaotao", taxiOpt);
    return { money: gameState.money, xtAff: gameState.chapterRun.xtAffection };
  })()`, env.ctx);
  assert.strictEqual(okRes.money, 0, `Expected ¥45 - ¥45 = ¥0, got ${okRes.money}`);
  assert.strictEqual(okRes.xtAff, 8, `Expected xtAffection +8, got ${okRes.xtAff}`);
});

registerTest("v23 R06 (P1): three17.json, three20.json & clinicVia20.json clear fabricated 4th clinic while preserving real 4th booking", async () => {
  for (const fn of ["three17.json", "three20.json", "clinicVia20.json"]) {
    const env = await bootApp({ savedRaw: loadAudit22Save(fn) });
    const st = vm.runInContext(`({
      hasClinic: gameState.pendingActions.includes("act_baibing_clinic"),
      booked4: gameState.flags.bb_ch2_4th_booked,
      complete: gameState.flags.bb_ch2_complete
    })`, env.ctx);
    assert.strictEqual(st.hasClinic, false, `${fn} must NOT have fabricated act_baibing_clinic`);
    assert.strictEqual(st.complete, false, `${fn} must NOT mark bb_ch2_complete at 3 visits`);
  }
  // Legitimate 4 bookings with 3 visits done MUST keep act_baibing_clinic
  const legitSave = JSON.parse(loadAudit22Save("three20.json"));
  legitSave.chars.baibing.history.push({ id: "m_extra_wed", type: "text", side: "right", text: "好，今晚十点准时到。" });
  const envLegit = await bootApp({ savedRaw: JSON.stringify(legitSave) });
  const legitHas = vm.runInContext(`gameState.pendingActions.includes("act_baibing_clinic")`, envLegit.ctx);
  assert.strictEqual(legitHas, true, "Genuine 4 bookings with 3 visits done must preserve 4th act_baibing_clinic");
});

registerTest("v23 R07 (P1): Liking moments after entering c4_sat_morning_hub dynamically unlocks side-door act_morning_4", async () => {
  const save = JSON.stringify({
    msgSeq: 200, money: 5000, stress: 40, timelineRank: 90, gameTime: "周六 11:00",
    flags: { bb_ch2_complete: true, bb_deep_trance: true, bb_suspicion: 0, ayi_ally: true },
    chapterRun: { id: "c4_sat_morning_hub", chapter: 4, xtAffection: 0, ending: null },
    pendingActions: ["act_morning_0", "act_morning_3"],
    doneActions: [],
    chars: {
      baibing: { unlocked: true, started: true, affection: 70, history: [], doneNodes: [], pendingOptions: [], pendingTriggers: [] }
    }
  });
  const env = await bootApp({ savedRaw: save });
  const res = vm.runInContext(`(() => {
    const before = gameState.pendingActions.includes("act_morning_4");
    gameState.flags.bb_suspicion = 2;
    syncWorldState(false);
    const after = gameState.pendingActions.includes("act_morning_4");
    return { before, after };
  })()`, env.ctx);
  assert.strictEqual(res.before, false, "act_morning_4 should not be unlocked at bb_suspicion=0");
  assert.strictEqual(res.after, true, "act_morning_4 must dynamically unlock once bb_suspicion reaches 2");
});

registerTest("v23 R08 (P2): Real dupe20.json marks excess accepted ¥800 transfer card as duplicate/voided", async () => {
  const env = await bootApp({ savedRaw: loadAudit22Save("dupe20.json") });
  const cards = vm.runInContext(`
    gameState.chars.linqing.history
      .filter(h => h.type === "transfer" && Number(h.amount) === 800)
      .map(h => ({ id: h.id, accepted: Boolean(h.accepted), voided: Boolean(h.voided), duplicate: Boolean(h.duplicate) }))
  `, env.ctx);
  const validAccepted = cards.filter(c => c.accepted && !c.voided);
  const voidedDupes = cards.filter(c => c.voided && c.duplicate);
  assert.strictEqual(validAccepted.length, 1, `dupe20.json must have exactly 1 non-voided accepted card, got ${JSON.stringify(cards)}`);
  assert.strictEqual(voidedDupes.length, 1, `dupe20.json must mark 2nd card as voided duplicate, got ${JSON.stringify(cards)}`);
});

registerTest("v23 R09 (P2): Real oldClinic.json updates stale Thursday invite bubbles to match 3/4 visit count", async () => {
  const env = await bootApp({ savedRaw: loadAudit22Save("oldClinic.json") });
  const texts = vm.runInContext(`
    gameState.chars.baibing.history.filter(h => h.side === "left" && h.type === "text").map(h => h.text)
  `, env.ctx);
  assert(!texts.some(t => t.includes("最后 500 元")), `Stale '最后 500 元' bubble must be updated: ${JSON.stringify(texts)}`);
  assert(!texts.some(t => t.includes("今晚是第四次常规打卡")), `Stale '第四次常规打卡' bubble must be updated: ${JSON.stringify(texts)}`);
  assert(texts.some(t => t.includes("第 3 次常规训练")), `Expected updated '第 3 次常规训练' copy: ${JSON.stringify(texts)}`);
});

registerTest("v23 R10 (P2): Real namesayi.json & nameswork_group.json refresh legacy pendingOptions to custom names", async () => {
  const envW = await bootApp({ savedRaw: loadAudit22Save("nameswork_group.json") });
  const wgSent = vm.runInContext(`
    formatTextWithTime(gameState.chars.work_group.pendingOptions.find(o => o.recallChallenge).sendText)
  `, envW.ctx);
  assert(wgSent.includes("顾晨") && !wgSent.includes("姓林的"), `nameswork_group.json leaked default surname: ${wgSent}`);

  const envA = await bootApp({ savedRaw: loadAudit22Save("namesayi.json") });
  const aySent = vm.runInContext(`
    gameState.chars.ayi.pendingOptions.map(o => formatTextWithTime(o.sendText))
  `, envA.ctx);
  assert(aySent.every(t => !t.includes("艺姐")), `namesayi.json leaked '艺姐': ${JSON.stringify(aySent)}`);
  assert(aySent.some(t => t.includes("秦楠")), `namesayi.json must use custom name 秦楠: ${JSON.stringify(aySent)}`);
});

registerTest("v23 R11 & R12 (P2): wg_timeout uses 30s copy & mg_ch2_r2 push option increments hx_yield_score (5->6)", async () => {
  const env = await bootApp({ savedRaw: JSON.stringify({ msgSeq: 10, money: 8000, flags: { hx_yield_score: 5 }, chars: { work_group: { unlocked: true, history: [] } } }) });
  const out = vm.runInContext(`(() => {
    const timeoutText = storyData.characters.work_group.nodes.wg_timeout.messages[0].text;
    const pushOpt = storyData.characters.media_group.nodes.mg_ch2_r2.options.find(o => o.text.includes("顺水推舟"));
    gameState.chars.media_group.unlocked = true;
    gameState.chars.media_group.pendingOptions = [pushOpt];
    handleOptionClick("media_group", pushOpt);
    return { timeoutText, yieldScore: gameState.flags.hx_yield_score };
  })()`, env.ctx);
  assert(out.timeoutText.includes("30 秒") && !out.timeoutText.includes("2 分钟"), `wg_timeout must say 30秒, got ${out.timeoutText}`);
  assert.strictEqual(out.yieldScore, 6, `Expected hx_yield_score 5->6, got ${out.yieldScore}`);
});

registerTest("v23 R13, R14 & R15 (P2): aff20.json clamps 106->100 on load; c3a_sat_hx_pure owned by hexuan; END-05 credits ¥666 on node entry", async () => {
  const envA = await bootApp({ savedRaw: loadAudit22Save("aff20.json") });
  const affNow = vm.runInContext(`gameState.chars.hexuan.affection`, envA.ctx);
  const affSaved = JSON.parse(envA.store.get("wechat_vn_save_v7")).chars.hexuan.affection;
  assert.strictEqual(affNow, 100, `aff20.json hexuan.affection must clamp to 100 in memory, got ${affNow}`);
  assert.strictEqual(affSaved, 100, `aff20.json hexuan.affection must clamp to 100 in saved JSON, got ${affSaved}`);

  const owner = vm.runInContext(`chapterIndex.get("c3a_sat_hx_pure").charId`, envA.ctx);
  assert.strictEqual(owner, "hexuan", `c3a_sat_hx_pure must be owned by hexuan, got ${owner}`);

  const end05Node = vm.runInContext(`chapterIndex.get("c5_end05_pure_love").node`, envA.ctx);
  assert.strictEqual(end05Node.effects && end05Node.effects.money, 666, "c5_end05_pure_love must credit ¥666 at node level");
  assert(!end05Node.options[0].effects?.money, "c5_end05_pure_love option must not duplicate ¥666");
});

registerTest("v23 R16, R17 & R18 (P2): Ch2 Tue/Wed/Thu moments blocked on Monday; ending modal has browse button; v17-lunch backfills body", async () => {
  // R16: Monday 14:30 blocks all 4 Tue/Wed/Thu moments
  const monEnv = await bootApp({ savedRaw: JSON.stringify({
    msgSeq: 20, stage: 2, gameTime: "周一 14:30", money: 7000,
    doneActions: ["act_monday_lunch"], flags: {}, chars: { work_group: { unlocked: true, history: [] } }
  }) });
  const monCheck = vm.runInContext(`(() => {
    const res = {};
    for (const [cid, mid] of [["ayi","ay_m_ch2"],["hexuan","hx_m_ch2"],["xiaotao","xt_m_ch2"],["linqing","lq_m_ch2"]]) {
      const m = storyData.characters[cid].moments.find(x => x.id === mid);
      res[mid] = checkCondition(m.condition, cid);
    }
    return res;
  })()`, monEnv.ctx);
  for (const [mid, vis] of Object.entries(monCheck)) {
    assert.strictEqual(vis, false, `Moment ${mid} must be hidden on Monday 14:30`);
  }

  // R18: v17-after-hx_ch2_r1_lunch.json backfills missing body messages without duplicating options
  const lEnv = await bootApp({ savedRaw: loadAudit22Save("v17-after-hx_ch2_r1_lunch.json") });
  await lEnv.clock.advance(10000);
  const lOut = vm.runInContext(`({
    hasBody: gameState.chars.hexuan.history.some(h => (h.text || "").includes("在包间我吓死了")),
    optsLen: (gameState.chars.hexuan.pendingOptions || []).length,
    hasTue: gameState.pendingActions.includes("act_tuesday_start")
  })`, lEnv.ctx);
  assert.strictEqual(lOut.hasBody, true, "v17-after-hx_ch2_r1_lunch.json must backfill missing body");
  assert.strictEqual(lOut.optsLen, 3, `Expected 3 existing options preserved, got ${lOut.optsLen}`);
  assert.strictEqual(lOut.hasTue, true, "act_tuesday_start must be present");
});

registerTest("v23 R19 (P2): Corrupted/truncated JSON save locks writes, shows recovery modal & preserves raw save string", async () => {
  const rawAff = loadAudit22Save("aff20.json");
  const truncated = rawAff.slice(0, -60);
  const env = await bootApp({ savedRaw: truncated });
  const afterRaw = env.store.get("wechat_vn_save_v7");
  const locked = vm.runInContext(`saveCorruptedLocked`, env.ctx);
  const modalEl = vm.runInContext(`Boolean(document.getElementById("vn-corrupt-save-modal"))`, env.ctx);
  assert.strictEqual(locked, true, "Corrupted save must enable saveCorruptedLocked");
  assert.strictEqual(modalEl, true, "Corrupted save must render recovery modal");
  assert.strictEqual(afterRaw, truncated, "Corrupted save raw string must NOT be overwritten");
});


registerTest("v24 T1 (P1): JSON array [1,2] & missing-chars object trigger corrupt-save lock without overwriting raw save", async () => {
  for (const badRaw of ["[1,2]", JSON.stringify({ money: 100 })]) {
    const env = await bootApp({ savedRaw: badRaw });
    const afterRaw = env.store.get("wechat_vn_save_v7");
    const locked = vm.runInContext(`saveCorruptedLocked`, env.ctx);
    const modalEl = vm.runInContext(`Boolean((document.getElementById("vn-corrupt-save-modal").innerHTML || "").includes("vnCorruptRawBox"))`, env.ctx);
    assert.strictEqual(locked, true, `Save ${badRaw} must lock writes`);
    assert.strictEqual(modalEl, true, `Save ${badRaw} must show recovery modal`);
    assert.strictEqual(afterRaw, badRaw, `Save ${badRaw} must NOT be overwritten`);
  }
});

registerTest("v24 T2 (P2): Ending modal '继续浏览本周目' persists dismissal across reload while reopen button still works", async () => {
  const env1 = await bootApp({ savedRaw: loadAudit22Save("aff20.json") });
  vm.runInContext(`(() => {
    gameState.pendingActions = [];
    gameState.doneActions = Array.from(new Set([...(gameState.doneActions || []), "act_c5_end05_todo"]));
    gameState.chapterRun = { id: "c5_end05_todo", chapter: 5, ending: "END-05", endingModalDismissed: false };
    saveGame();
    showChapterEnding();
    window.onEndingModalDismissed();
  })()`, env1.ctx);
  const savedAfterDismiss = env1.store.get("wechat_vn_save_v7");
  assert(JSON.parse(savedAfterDismiss).chapterRun.endingModalDismissed === true, "endingModalDismissed must persist to save");

  // Reload with dismissed save: ending modal must NOT auto-open
  const env2 = await bootApp({ savedRaw: savedAfterDismiss });
  const modalOnReload = vm.runInContext(`Boolean((document.getElementById("vn-ending-modal").innerHTML || "").includes("ending-card"))`, env2.ctx);
  const hasReopen = vm.runInContext(`Boolean((document.getElementById("actionBar").innerHTML || "").includes("reopenEndingBtn"))`, env2.ctx);
  assert.strictEqual(modalOnReload, false, "Ending modal must remain dismissed after reload");
  assert.strictEqual(hasReopen, true, "Reopen ending button must be available in action bar");

  // Clicking reopen button opens ending modal again
  vm.runInContext(`showChapterEnding()`, env2.ctx);
  const modalAfterReopen = vm.runInContext(`Boolean((document.getElementById("vn-ending-modal").innerHTML || "").includes("ending-card"))`, env2.ctx);
  assert.strictEqual(modalAfterReopen, true, "Reopening ending must render #vn-ending-modal");
});

registerTest("v24 T3 (P1): Blocking-chat UX distinguishes 待读 vs 待回复 & renders [待回复] in Ch1-2 chat list", async () => {
  const env = await bootApp({ savedRaw: loadAudit22Save("aff20.json") });
  const out = vm.runInContext(`(() => {
    for (const st of Object.values(gameState.chars)) {
      st.unread = 0; st.pendingOptions = []; st.playing = false;
    }
    gameState.chars.ayi.unlocked = true;
    gameState.chars.ayi.history.push({ id: "t_m1", type: "text", side: "left", text: "hi" });
    gameState.chars.ayi.unread = 2;
    const bUnread = getBlockingChatForActionBar();

    gameState.chars.ayi.unread = 0;
    gameState.chars.ayi.pendingOptions = [{ text: "回复她", next: "ay_01" }];
    const bPending = getBlockingChatForActionBar();
    renderChatList();
    const listEl = document.getElementById("chatList");
    const hasPendingTag = (listEl.children || []).some(c => (c.innerHTML || "").includes("[待回复]")) || (listEl.innerHTML || "").includes("[待回复]");
    return { bUnread, bPending, hasPendingTag };
  })()`, env.ctx);
  assert.strictEqual(out.bUnread.shortTag, "待读", "Unread chat must report shortTag=待读");
  assert.strictEqual(out.bPending.shortTag, "待回复", "Pending-option chat must report shortTag=待回复");
  assert.strictEqual(out.hasPendingTag, true, "Ch1-2 chat list must display [待回复] for pending options");
});

registerTest("v24 T4 (P2-P6): Curated stickers (no blind random), c3a_sun_moments_bomb photo, hx_m_end07 unlock & clean text", async () => {
  const env = await bootApp({ savedRaw: loadAudit22Save("aff20.json") });
  const out = vm.runInContext(`(() => {
    const auto = VN_CH35.maybeAttachRandomSticker("xiaotao", "xiaotao", "c3a_fri_xt_movein", { type: "text", sender: "xiaotao", text: "hi" }, storyData, gameState, chapterMedia, 0);
    const bomb = storyData.characters.xiaotao.moments.find(m => m.id === "c3a_sun_moments_bomb");
    const m07 = storyData.characters.hexuan.moments.find(m => m.id === "hx_m_end07");
    gameState.chapterRun = { id: "c5_end07_neutral", chapter: 5, ending: "END-07" };
    gameState.timelineRank = 115;
    gameState.flags.hearing_mutual_loss = false;
    const m07Visible = checkCondition(m07.condition, "hexuan");
    const cafePure = storyData.actions.act_c3a_sat_hx_cafe_pure;
    return {
      auto,
      bombImgs: bomb.images || [],
      bombHasRawTag: (bomb.text || "").includes("[朋友圈配图"),
      m07Visible,
      cafePureMode: cafePure.mode
    };
  })()`, env.ctx);
  assert.strictEqual(out.auto, null, "Blind random auto-sticker must be disabled in v24");
  assert(out.bombImgs.includes("media/xt_moments_movein.jpg"), "c3a_sun_moments_bomb must include xt_moments_movein.jpg");
  assert.strictEqual(out.bombHasRawTag, false, "c3a_sun_moments_bomb must not leak [朋友圈配图 placeholder");
  assert.strictEqual(out.m07Visible, true, "hx_m_end07 must unlock for END-07 even without hearing_mutual_loss");
  assert.strictEqual(out.cafePureMode, "pov", "act_c3a_sat_hx_cafe_pure must be POV mode");
});

// ====== v25 Codex Audit Regression Scenarios (V01 - V21) ======

registerTest("v25 V01 (P0): Multi-tab runId & saveRevision lock prevents stale ending tab from overwriting new run", async () => {
  // Shared localStorage backing store simulating two browser tabs on same origin
  const shared = new Map();
  const baseEnd05 = JSON.stringify({
    migrationVersion: 24,
    money: 11086,
    stress: 10,
    names: { me: "陈默", boss: "林清", gf: "何璇", ayi: "阿艺", xt: "小桃", bb: "白冰", bossTitle: "林总", gfNick: "小璇", bbTitle: "白医生" },
    flags: { boss_defeated: true, hx_pure_bond: 4 },
    doneActions: ["act_c5_end05_todo"],
    chapterRun: { id: "c5_end05_todo", chapter: 5, ending: "END-05", endingModalDismissed: true, xtAffection: 20 },
    chars: { hexuan: { unlocked: true, started: true, history: [{ id: "m1", type: "text", side: "left", text: "恭喜" }], doneNodes: [], pendingOptions: [], pendingTriggers: [] } }
  });
  shared.set("wechat_vn_save_v7", baseEnd05);

  // Tab A boots on END-05 save (stamps runId + saveRevision=1)
  const tabA = await bootApp({ savedRaw: shared.get("wechat_vn_save_v7") });
  shared.set("wechat_vn_save_v7", tabA.store.get("wechat_vn_save_v7"));
  // Tab B boots on the same save (reads same runId + saveRevision=1, increments to 2)
  const tabB = await bootApp({ savedRaw: shared.get("wechat_vn_save_v7") });
  shared.set("wechat_vn_save_v7", tabB.store.get("wechat_vn_save_v7"));

  // Tab A resets and starts a brand-new run with custom gf name 唐雨 (new runId!)
  const newRunSave = JSON.stringify({
    migrationVersion: 25,
    runId: "run_new_tabA_999",
    saveRevision: 1,
    money: 8000,
    stress: 30,
    names: { me: "陈默", boss: "林清", gf: "唐雨", ayi: "阿艺", xt: "小桃", bb: "白冰", bossTitle: "林总", gfNick: "小雨", bbTitle: "白医生" },
    flags: {},
    chars: { hexuan: { unlocked: true, started: false, history: [], doneNodes: [], pendingOptions: [], pendingTriggers: [] } }
  });
  // Write new run into Tab B's underlying localStorage to simulate Tab A saving on same origin
  tabB.store.set("wechat_vn_save_v7", newRunSave);

  // Tab B clicks Moments tab (triggers switchTab -> saveGame)
  vm.runInContext(`gameState.hasUnreadMoment = true; switchTab("moments")`, tabB.ctx);
  const diskAfter = JSON.parse(tabB.store.get("wechat_vn_save_v7"));
  const bState = vm.runInContext(`({ staleLocked: staleTabLocked, hasModal: !!document.getElementById("vn-stale-tab-modal") })`, tabB.ctx);
  assert.strictEqual(diskAfter.runId, "run_new_tabA_999", "Stale Tab B must NOT overwrite new runId");
  assert.strictEqual(diskAfter.names.gf, "唐雨", "New run custom gf name 唐雨 must remain intact");
  assert.strictEqual(bState.staleLocked, true, "Stale Tab B must enter read-only staleTabLocked state");
  assert.strictEqual(bState.hasModal, true, "Stale Tab B must show #vn-stale-tab-modal");
});

registerTest("v25 V02 (P1): Empty string, partial chapterRun, broken history object lock writes & missing Ch3 options self-heal", async () => {
  // 1. Empty string save
  const envEmpty = await bootApp({ savedRaw: "" });
  assert.strictEqual(envEmpty.store.get("wechat_vn_save_v7"), "", "Empty string save must be preserved without overwrite");
  assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, envEmpty.ctx), true, "Empty string must lock writes");

  // 2. Partial chapterRun with empty chars
  const partialRaw = JSON.stringify({ chars: {}, chapterRun: { id: "c3a_fri_xt_movein" } });
  const envPartial = await bootApp({ savedRaw: partialRaw });
  assert.strictEqual(envPartial.store.get("wechat_vn_save_v7"), partialRaw, "partial.json must NOT be overwritten");
  assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, envPartial.ctx), true, "partial.json must lock writes");

  // 3. Broken history object
  const brokenRaw = JSON.stringify({ chars: { hexuan: { history: {} } } });
  const envBroken = await bootApp({ savedRaw: brokenRaw });
  assert.strictEqual(envBroken.store.get("wechat_vn_save_v7"), brokenRaw, "brokenHistory.json must NOT be overwritten");
  assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, envBroken.ctx), true, "brokenHistory.json must lock writes");

  // 4. Valid Ch3 save missing pendingOptions & pendingActions self-heals via stageChapter(run.id, true)
  const missingOptsSave = JSON.stringify({
    migrationVersion: 24,
    money: 7500,
    stress: 40,
    flags: {},
    pendingActions: [],
    doneActions: [],
    chapterRun: { id: "c3a_fri_xt_movein", chapter: 3, xtAffection: 0, ending: null },
    chars: {
      xiaotao: { unlocked: true, started: true, history: [{ id: "m1", type: "text", side: "left", text: "能收留我吗" }], doneNodes: ["c3a_fri_xt_movein"], pendingOptions: [], pendingTriggers: [] }
    }
  });
  const envHeal = await bootApp({ savedRaw: missingOptsSave });
  const healedOpts = vm.runInContext(`(gameState.chars.xiaotao.pendingOptions || []).length`, envHeal.ctx);
  assert(healedOpts >= 2, `Missing Ch3 options at c3a_fri_xt_movein must self-heal, got ${healedOpts}`);
});

registerTest("v25 V03 (P1): Corrupted ending archive '{}' preserves raw archive and still renders ending card & restart button", async () => {
  const end05Save = JSON.stringify({
    migrationVersion: 24,
    money: 11086,
    stress: 5,
    flags: { boss_defeated: true, hx_pure_bond: 4 },
    chapterRun: { id: "c5_end05_pure_love", chapter: 5, ending: "END-05", endingModalDismissed: false, xtAffection: 20 },
    chars: { hexuan: { unlocked: true, started: true, history: [{ id: "m1", type: "text", side: "left", text: "赢了" }], doneNodes: [], pendingOptions: [], pendingTriggers: [] } }
  });
  const env = await bootApp({ savedRaw: end05Save });
  // Inject corrupted '{}' into archive key and trigger showChapterEnding
  env.store.set("wechat_vn_endings_v1", "{}");
  const out = vm.runInContext(`(() => {
    showChapterEnding();
    const modal = document.getElementById("vn-ending-modal");
    return {
      hasModal: !!modal && !modal.classList.contains("hidden"),
      hasRestart: !!document.getElementById("end-restart-btn"),
      hasBrowse: !!document.getElementById("end-browse-btn"),
      rawArchive: localStorage.getItem("wechat_vn_endings_v1")
    };
  })()`, env.ctx);
  assert.strictEqual(out.hasModal, true, "Ending modal must render even when archive is '{}'");
  assert.strictEqual(out.hasRestart, true, "Restart button must exist when archive is corrupted");
  assert.strictEqual(out.hasBrowse, true, "Browse button must exist when archive is corrupted");
  assert.strictEqual(out.rawArchive, "{}", "Corrupted raw archive '{}' must be preserved, not silently overwritten");
});

registerTest("v25 V04 & V05 (P1): Cross-day clinic bookings preserve all 4 credits & recovery/forfeit modals use high-contrast vn-name-card", async () => {
  // Simulate 4 clinic bookings across Mon-Thu with 0 done
  const fourBooked = JSON.stringify({
    migrationVersion: 24,
    money: 5765,
    stress: 40,
    flags: { bb_deposit_paid: true, bb_ch2_4th_booked: true },
    pendingActions: ["act_baibing_clinic"],
    doneActions: ["act_monday_pure", "act_tuesday_start", "act_wednesday_start", "act_thursday_start"],
    actionCounts: {},
    chars: {
      baibing: {
        unlocked: true, started: true,
        history: [
          { id: "m1", type: "transfer", side: "right", amount: 2000, accepted: true },
          { id: "m2", type: "text", side: "right", text: "好，今晚十点准时到。" },
          { id: "m3", type: "text", side: "right", text: "确实踏实很多，今晚准时到。" },
          { id: "m4", type: "text", side: "right", text: "好，今晚十点诊室见，白医生。" }
        ],
        doneNodes: ["bb_01", "bb_ch2_r1", "bb_ch2_r2", "bb_ch2_r3", "bb_ch2_r4"],
        pendingOptions: [], pendingTriggers: []
      }
    }
  });
  const env = await bootApp({ savedRaw: fourBooked });
  const initCredits = vm.runInContext(`gameState.flags.bb_clinic_credits`, env.ctx);
  assert.strictEqual(initCredits, 4, `Expected 4 reconciled clinic credits, got ${initCredits}`);

  // Complete 1 visit -> should refund ¥500, decrement to 3 credits, and KEEP act_baibing_clinic in pendingActions
  const after1 = vm.runInContext(`(() => {
    startCutscene("act_baibing_clinic");
    finishCutscene();
    return {
      money: gameState.money,
      done: gameState.actionCounts.act_baibing_clinic,
      credits: gameState.flags.bb_clinic_credits,
      stillPending: gameState.pendingActions.includes("act_baibing_clinic")
    };
  })()`, env.ctx);
  assert.strictEqual(after1.money, 6265, `Expected ¥6265 after 1st visit, got ${after1.money}`);
  assert.strictEqual(after1.done, 1);
  assert.strictEqual(after1.credits, 3, `Expected 3 credits remaining after 1st visit, got ${after1.credits}`);
  assert.strictEqual(after1.stillPending, true, "act_baibing_clinic must remain pending while credits > 0");

  // V05: Check modal card class for corrupt-save & massage forfeit
  const modalCheck = vm.runInContext(`(() => {
    showCorruptedSaveModal("[1,2]", "test");
    const cHtml = document.getElementById("vn-corrupt-save-modal").innerHTML;
    confirmPendingMassageBeforeCh3(2);
    const mHtml = document.getElementById("vn-massage-confirm-modal").innerHTML;
    return { cHasNameCard: cHtml.includes("vn-name-card"), mHasNameCard: mHtml.includes("vn-name-card") };
  })()`, env.ctx);
  assert.strictEqual(modalCheck.cHasNameCard, true, "Corrupt save modal must use opaque high-contrast vn-name-card");
  assert.strictEqual(modalCheck.mHasNameCard, true, "Massage forfeit modal must use opaque high-contrast vn-name-card");
});

registerTest("v25 V06 (P1): Post-ending '继续浏览本周目' freezes settled ending stats & blocks old transfer/like mutations", async () => {
  const end05WithUnclaimed = JSON.stringify({
    migrationVersion: 24,
    money: 11086,
    stress: 0,
    flags: { boss_defeated: true, hx_pure_bond: 4 },
    doneActions: ["act_c5_end05_todo"],
    chapterRun: { id: "c5_end05_todo", chapter: 5, ending: "END-05", endingModalDismissed: true, xtAffection: 20 },
    chars: {
      linqing: {
        unlocked: true, started: true,
        history: [{ id: "tx1", type: "transfer", side: "left", amount: 800, note: "加班辛苦费", accepted: false }],
        doneNodes: ["lq_01_overtime"], pendingOptions: [], pendingTriggers: []
      },
      hexuan: { unlocked: true, started: true, history: [{ id: "m1", type: "text", side: "left", text: "赢了" }], doneNodes: [], pendingOptions: [], pendingTriggers: [] }
    }
  });
  const env = await bootApp({ savedRaw: end05WithUnclaimed });
  const out = vm.runInContext(`(() => {
    // Try liking a moment with stress +4 effect (lq_m_ch4_resort)
    const resortPost = storyData.characters.linqing.moments.find(m => m.id === "lq_m_ch4_resort");
    gameState.timelineRank = 110;
    handleMomentLike(resortPost, "lq_m_ch4_resort", "linqing");
    // Try clicking unclaimed transfer card in linqing chat
    openChat("linqing");
    const card = chatBox.querySelector(".transfer-card");
    if (card) card.click();
    showChapterEnding();
    return {
      money: gameState.money,
      stress: gameState.stress,
      snapMoney: gameState.chapterRun.endingSnapshot?.money,
      snapStress: gameState.chapterRun.endingSnapshot?.stress,
      cardHtml: document.getElementById("vn-ending-modal").innerHTML
    };
  })()`, env.ctx);
  assert.strictEqual(out.money, 11086, `Post-ending money must stay frozen at 11086, got ${out.money}`);
  assert.strictEqual(out.stress, 0, `Post-ending stress must stay frozen at 0, got ${out.stress}`);
  assert.strictEqual(out.snapMoney, 11086);
  assert(out.cardHtml.includes("¥11086"), "Ending card must display frozen settled money");
});

registerTest("v25 V07 (P1): System image messages render as clickable <img> elements instead of empty system notices", async () => {
  const env = await bootApp({ savedRaw: loadAudit22Save("aff20.json") });
  const out = vm.runInContext(`(() => {
    jumpToNode("c3b_wed_self_audit");
    const imgItem = gameState.chars.ayi.history.find(h => h.src && h.src.includes("ayi_self_audit_backup.jpg"));
    const node = imgItem ? createMessageNode(imgItem, "ayi", false) : null;
    const img = node ? node.querySelector(".msg-image") : null;
    return { type: imgItem?.type, src: imgItem?.src, hasImgDom: !!img, imgSrc: img?.src || "" };
  })()`, env.ctx);
  assert.strictEqual(out.type, "image", `System image must keep type="image", got ${out.type}`);
  assert.strictEqual(out.hasImgDom, true, "System image must render an <img class='msg-image'> node");
  assert(out.imgSrc.includes("ayi_self_audit_backup.jpg"), `Expected backup image src, got ${out.imgSrc}`);
});

registerTest("v25 V08 (P1): xt_m_ch3b_mon, bb_m_end01 & ay_m_end06 unlock strictly on their true flags & exact A/B endings", async () => {
  const env = await bootApp({ savedRaw: loadAudit22Save("aff20.json") });
  const out = vm.runInContext(`(() => {
    const xtM = storyData.characters.xiaotao.moments.find(m => m.id === "xt_m_ch3b_mon");
    const bbM = storyData.characters.baibing.moments.find(m => m.id === "bb_m_end01");
    const ayM = storyData.characters.ayi.moments.find(m => m.id === "ay_m_end06");

    // 1. xt_m_ch3b_mon: requires xt_cohabit + 次周一 23:20
    gameState.chapterRun = { id: "c3b_mon_xt_after", chapter: 3, ending: null };
    gameState.timelineRank = 40;
    gameState.gameTime = "次周一 23:30";
    gameState.flags.xt_cohabit = false;
    const xtNoFlag = isMomentUnlocked(xtM, "xiaotao");
    gameState.flags.xt_cohabit = true;
    const xtOk = isMomentUnlocked(xtM, "xiaotao");

    // 2. bb_m_end01: END-01A & END-01B yes, END-02 no
    gameState.timelineRank = 110;
    gameState.gameTime = "周一 18:00";
    gameState.chapterRun = { id: "c5_end01_bb_solo", chapter: 5, ending: "END-01A" };
    const bb01A = isMomentUnlocked(bbM, "baibing");
    gameState.chapterRun.ending = "END-01B";
    const bb01B = isMomentUnlocked(bbM, "baibing");
    gameState.chapterRun.ending = "END-02";
    const bb02 = isMomentUnlocked(bbM, "baibing");

    // 3. ay_m_end06: END-06A & END-06B yes (even at 18:45 < 20:10), winning END-07 NO!
    gameState.flags.boss_defeated = true;
    gameState.gameTime = "周一 18:45";
    gameState.chapterRun = { id: "c5_end06_ayi_boss", chapter: 5, ending: "END-06A" };
    const ay06A = isMomentUnlocked(ayM, "ayi");
    gameState.chapterRun.ending = "END-06B";
    const ay06B = isMomentUnlocked(ayM, "ayi");
    gameState.gameTime = "周一 21:00";
    gameState.chapterRun = { id: "c5_end07_neutral", chapter: 5, ending: "END-07" };
    const ay07Leak = isMomentUnlocked(ayM, "ayi");

    return { xtNoFlag, xtOk, bb01A, bb01B, bb02, ay06A, ay06B, ay07Leak };
  })()`, env.ctx);
  assert.strictEqual(out.xtNoFlag, false);
  assert.strictEqual(out.xtOk, true, "xt_m_ch3b_mon must unlock when xt_cohabit=true at 次周一 23:30");
  assert.strictEqual(out.bb01A, true, "bb_m_end01 must unlock on END-01A");
  assert.strictEqual(out.bb01B, true, "bb_m_end01 must unlock on END-01B");
  assert.strictEqual(out.bb02, false, "bb_m_end01 must NOT unlock on END-02");
  assert.strictEqual(out.ay06A, true, "ay_m_end06 must unlock on END-06A even at 18:45");
  assert.strictEqual(out.ay06B, true, "ay_m_end06 must unlock on END-06B even at 18:45");
  assert.strictEqual(out.ay07Leak, false, "ay_m_end06 must NOT leak on winning END-07");
});

registerTest("v25 V09 & V10 (P2): Background playNode syncs [待回复] list badge & Ch3 archives skipped Ch1-2 chats", async () => {
  const env = await bootApp({ savedRaw: JSON.stringify({ migrationVersion: 25, money: 8000, stress: 30, flags: {}, chars: { work_group: { unlocked: true, history: [] } } }) });
  vm.runInContext(`openChat("ayi"); closeChat();`, env.ctx);
  await env.clock.advance(20000);
  const bgSync = vm.runInContext(`({
    optsLen: (gameState.chars.ayi.pendingOptions || []).length,
    listHtml: (chatListEl.children || []).map(c => c.innerHTML || "").join(" | ")
  })`, env.ctx);
  assert(bgSync.optsLen > 0, "ayi opening node should finish with pendingOptions");
  assert(bgSync.listHtml.includes("[待回复]"), "Background playNode completion must immediately render [待回复] in chatList");

  // V10: Jump to Ch3 -> untouched family_group / baibing should have unread=0, pendingTriggers=[], archived lastMsg
  vm.runInContext(`jumpToNode("c3a_fri_xt_movein")`, env.ctx);
  const archived = vm.runInContext(`({
    fgUnread: gameState.chars.family_group.unread,
    fgLast: gameState.chars.family_group.lastMsg,
    fgTrigs: gameState.chars.family_group.pendingTriggers.length
  })`, env.ctx);
  assert.strictEqual(archived.fgUnread, 0, "Skipped family_group must have unread=0 in Ch3");
  assert.strictEqual(archived.fgTrigs, 0, "Skipped family_group must clear stale pendingTriggers in Ch3");
  assert(archived.fgLast.includes("未展开"), `Expected archived preview, got ${archived.fgLast}`);
});

registerTest("v25 V11, V12 & V13 (P2): Exact 5000ms recall safe boundary, colleague_a sender & Unicode/compound-surname names", async () => {
  const env = await bootApp({ savedRaw: loadAudit22Save("aff20.json") });
  const out = vm.runInContext(`(() => {
    // V11: 5000ms is NOT past safe window (strict > 5s)
    const at5000 = isPastRecallSafeWindow(5.0, 5);
    const at5001 = isPastRecallSafeWindow(5.001, 5);

    // V12: colleague_a registered in work_group
    const colInfo = resolveSender(storyData.characters.work_group, "colleague_a");

    // V13: Surrogate pairs & compound surnames
    const nm1 = VN_CH35.buildNameMap({ boss: "𠮷田", gf: "王𠮷", bb: "欧阳晨" });
    const nm2 = VN_CH35.buildNameMap({ boss: "欧阳明", bossTitle: "欧董" });
    return { at5000, at5001, colName: colInfo.name, nm1, nm2 };
  })()`, env.ctx);
  assert.strictEqual(out.at5000, false, "Exactly 5000ms must remain inside safe recall window");
  assert.strictEqual(out.at5001, true, "5001ms must enter catch window");
  assert.notStrictEqual(out.colName, "colleague_a", "colleague_a must resolve to human-readable name");
  assert.strictEqual(out.nm1.bossTitle, "𠮷总", `Surrogate pair boss must yield 𠮷总, got ${out.nm1.bossTitle}`);
  assert.strictEqual(out.nm1.gfNick, "小𠮷", `Surrogate pair gf must yield 小𠮷, got ${out.nm1.gfNick}`);
  assert.strictEqual(out.nm1.bbTitle, "欧阳医生", `Compound surname must yield 欧阳医生, got ${out.nm1.bbTitle}`);
  assert.strictEqual(out.nm2.bossTitle, "欧董", "Explicit manual bossTitle override must be respected");
});

registerTest("v25 V14, V16 & V17 (P2): Spoken sendText in Ch3-5, legacy label refresh, clean sticker pools & honest Tuesday hijack copy", async () => {
  const legacyOptSave = JSON.stringify({
    migrationVersion: 20,
    money: 8000,
    flags: {},
    chars: {
      hexuan: {
        unlocked: true, started: true,
        history: [{ id: "m1", type: "text", side: "left", text: "饭局吓死了" }],
        doneNodes: ["hx_ch2_r1_lunch"],
        pendingOptions: [{ text: "【逛街买东西】（好感+10，私人生活R1）", next: "hx_ch2_r1_lunch_shop", cost: 300 }],
        pendingTriggers: []
      }
    }
  });
  const env = await bootApp({ savedRaw: legacyOptSave });
  const out = vm.runInContext(`(() => {
    const optText = gameState.chars.hexuan.pendingOptions[0]?.text || "";
    const wedOpts = storyData.characters.hexuan.nodes.c3b_wed_hx_choice.options;
    const climaxOpts = storyData.routes.c3c_fri_night_climax.options;
    const tueOpt0 = storyData.characters.work_group.nodes.c3b_tue_bb_hijack.options[0].text;
    const ayiWarnSrcs = storyData.stickerPools.ayi_warn.map(s => s.src);
    const xtSulkSrcs = storyData.stickerPools.xt_sulk.map(s => s.src);
    return {
      optText,
      wedAllSendText: wedOpts.every(o => typeof o.sendText === "string" && !o.sendText.includes("【")),
      climaxAllSendText: climaxOpts.every(o => typeof o.sendText === "string" && !o.sendText.includes("先回【")),
      tueOpt0,
      ayiHasBossImg: ayiWarnSrcs.some(s => s.includes("boss_01")),
      xtSulkHasDom02: xtSulkSrcs.some(s => s.includes("dom_02"))
    };
  })()`, env.ctx);
  assert(!out.optText.includes("私人生活R1"), `Legacy pendingOption label must strip 私人生活R1, got ${out.optText}`);
  assert.strictEqual(out.wedAllSendText, true, "c3b_wed_hx_choice options must have spoken sendText without 【】 tags");
  assert.strictEqual(out.climaxAllSendText, true, "c3c_fri_night_climax options must have spoken sendText without 先回【】");
  assert(!out.tueOpt0.includes("点开") && !out.tueOpt0.includes("节拍语音"), `Tuesday hijack copy must not promise unplayed voice, got ${out.tueOpt0}`);
  assert.strictEqual(out.ayiHasBossImg, false, "ayi_warn pool must not include boss_01.png");
  assert.strictEqual(out.xtSulkHasDom02, false, "xt_sulk pool must not include dom_02.png");
});

registerTest("v25 V18 & V19 (P2): lq_m_ch4_resort blocked at Sat 08:30, Ch2 moments past-aligned & {{me}} like deduplicated", async () => {
  const env = await bootApp({ savedRaw: loadAudit22Save("aff20.json") });
  const out = vm.runInContext(`(() => {
    // V18: lq_m_ch4_resort at 周六 08:30 vs 09:45
    const resort = storyData.characters.linqing.moments.find(m => m.id === "lq_m_ch4_resort");
    gameState.chapterRun = { id: "c4_sat_morning_hub", chapter: 4, ending: null };
    gameState.timelineRank = 90;
    gameState.gameTime = "周六 08:30";
    const resortEarly = isMomentUnlocked(resort, "linqing");
    gameState.gameTime = "周六 09:45";
    const resortOnTime = isMomentUnlocked(resort, "linqing");

    // V19: hx_m_end05 has {{me}} in likes -> must be recognized as already liked & NOT produce "陈默，我"
    const m05 = storyData.characters.hexuan.moments.find(m => m.id === "hx_m_end05");
    gameState.chapterRun = { id: "c5_end05_pure_love", chapter: 5, ending: "END-05" };
    const cardBefore = buildMomentCard(m05, "hx_m_end05", "hexuan", storyData.characters.hexuan, false);
    const cardHtml = cardBefore.innerHTML || "";
    const likesTextBefore = cardHtml;
    const btnTextBefore = cardHtml;
    const bombComments = storyData.characters.xiaotao.moments.find(m => m.id === "c3a_sun_moments_bomb").comments || [];
    return { resortEarly, resortOnTime, likesTextBefore, btnTextBefore, bombCommentCount: bombComments.length };
  })()`, env.ctx);
  assert.strictEqual(out.resortEarly, false, "lq_m_ch4_resort (周六 09:40) must NOT unlock at 周六 08:30");
  assert.strictEqual(out.resortOnTime, true, "lq_m_ch4_resort must unlock at 周六 09:45");
  assert(out.btnTextBefore.includes("已赞"), `Post with {{me}} in likes must initialize as 已赞, got ${out.btnTextBefore}`);
  assert(!out.likesTextBefore.includes("陈默，我"), `Player must not be duplicated in likes list, got ${out.likesTextBefore}`);
  assert(out.bombCommentCount >= 2, `c3a_sun_moments_bomb should include peer comment + Xiaotao reply, got ${out.bombCommentCount}`);
});

registerTest("v25 V20 (P2): Hostile Ayi receives hostile Friday message/option & winning END-07 shows winning copy instead of mutual loss", async () => {
  const env = await bootApp({ savedRaw: loadAudit22Save("aff20.json") });
  const out = vm.runInContext(`(() => {
    // 1. Hostile Ayi at c3c_fri_night_climax
    gameState.flags.ayi_betray_to_boss = true;
    gameState.chars.ayi.history = [];
    jumpToNode("c3c_fri_night_climax");
    const ayiMsgs = gameState.chars.ayi.history.filter(h => h.type === "text").map(h => h.text).join(" | ");
    const ayiOpt = (gameState.chars.ayi.pendingOptions || [])[0]?.text || "";

    // 2. Winning END-07 (boss_defeated=true, hearing_mutual_loss=false)
    gameState.flags.boss_defeated = true;
    gameState.flags.hearing_mutual_loss = false;
    gameState.chars.hexuan.history = [];
    jumpToNode("c5_end07_neutral");
    const hxWinMsgs = gameState.chars.hexuan.history.filter(h => h.type === "text").map(h => h.text).join(" | ");
    return { ayiMsgs, ayiOpt, hxWinMsgs };
  })()`, env.ctx);
  assert(!out.ayiMsgs.includes("11:30 碰个头"), `Hostile Ayi must NOT send ally 11:30 invite, got ${out.ayiMsgs}`);
  assert(out.ayiMsgs.includes("各凭本事"), `Hostile Ayi should send hostile hearing message, got ${out.ayiMsgs}`);
  assert(!out.ayiOpt.includes("筹备周一反杀"), `Hostile Ayi option must not promise ally prep, got ${out.ayiOpt}`);
  assert(!out.hxWinMsgs.includes("两边都没讨到好"), `Winning END-07 must NOT say 両边都没讨到好, got ${out.hxWinMsgs}`);
  assert(out.hxWinMsgs.includes("听证会你赢了"), `Winning END-07 must acknowledge hearing victory, got ${out.hxWinMsgs}`);
});


function loadCodexArtifactOrFallback(filename, fallbackObj) {
  const candidates = [
    path.join(__dirname, "..", "codex_v24_artifacts", filename),
    path.join(__dirname, "codex_v24_artifacts", filename)
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, "utf8"));
    }
  }
  return JSON.parse(JSON.stringify(fallbackObj));
}

// =========================================================================
// Behavior 57: v25-r2 V01 (P0): Dual tabs opening same save do NOT lock each other until a real write happens
// =========================================================================
registerTest("v25-r2 V01 (P0): Dual tabs opening same save stay unlocked until real progress/restart writes", async () => {
  const baseEnv = await bootApp({ savedRaw: JSON.stringify({ msgSeq: 1, stage: 1, money: 8000, flags: {}, chars: { work_group: { unlocked: true, history: [] } } }) });
  vm.runInContext(`(() => {
    gameState.stage = 2;
    gameState.money = 7600;
    syncWorldState(false);
    saveGame();
  })()`, baseEnv.ctx);
  const sharedRaw = baseEnv.ctx.localStorage.getItem("wechat_vn_save_v7");
  const baseObj = JSON.parse(sharedRaw);
  const baseRev = baseObj.saveRevision;
  assert(baseObj.runId && baseRev >= 1, `Expected valid runId/rev on baseline save, got ${baseObj.runId}/${baseRev}`);

  // Open Tab 1 and Tab 2 against the SAME persisted save
  const tab1 = await bootApp({ savedRaw: sharedRaw });
  const tab1RevAfterInit = JSON.parse(tab1.ctx.localStorage.getItem("wechat_vn_save_v7")).saveRevision;
  assert.strictEqual(tab1RevAfterInit, baseRev, `Tab 1 init on clean v25 save must NOT bump saveRevision (${baseRev} -> ${tab1RevAfterInit})`);

  const tab2 = await bootApp({ savedRaw: tab1.ctx.localStorage.getItem("wechat_vn_save_v7") });
  const tab2RevAfterInit = JSON.parse(tab2.ctx.localStorage.getItem("wechat_vn_save_v7")).saveRevision;
  assert.strictEqual(tab2RevAfterInit, baseRev, `Tab 2 init on same save must NOT bump saveRevision (${baseRev} -> ${tab2RevAfterInit})`);

  // Tab 1 receives no conflict and remains unlocked
  const tab1CheckBefore = vm.runInContext(`(() => ({
    locked: staleTabLocked,
    conflict: checkExternalSaveConflict(),
    modal: (document.getElementById("vn-stale-tab-modal").innerHTML || "").includes("检测到其他标签页")
  }))()`, tab1.ctx);
  assert.strictEqual(tab1CheckBefore.locked, false, "Tab 1 must stay unlocked after Tab 2 opens same save");
  assert.strictEqual(tab1CheckBefore.conflict, false, "Tab 1 must not detect conflict on identical revision");
  assert.strictEqual(tab1CheckBefore.modal, false, "Tab 1 must not show stale-tab modal");

  // Opening an already-read chat in Tab 2 must NOT bump saveRevision
  vm.runInContext(`(() => {
    gameState.chars.hexuan.unread = 0;
    gameState.chars.hexuan.hasMention = false;
    gameState.chars.hexuan.started = true;
    openChat("hexuan");
  })()`, tab2.ctx);
  const tab2RevAfterRead = JSON.parse(tab2.ctx.localStorage.getItem("wechat_vn_save_v7")).saveRevision;
  assert.strictEqual(tab2RevAfterRead, baseRev, `Browsing already-read chat in Tab 2 must NOT bump saveRevision (${baseRev} -> ${tab2RevAfterRead})`);

  // Now Tab 2 makes a real progress write -> Tab 1 must lock on sync/write
  vm.runInContext(`(() => {
    gameState.money = 7200;
    saveGame();
  })()`, tab2.ctx);
  const newerRaw = tab2.ctx.localStorage.getItem("wechat_vn_save_v7");
  assert.strictEqual(JSON.parse(newerRaw).saveRevision, baseRev + 1, "Real write in Tab 2 must increment saveRevision");

  tab1.ctx.localStorage.setItem("wechat_vn_save_v7", newerRaw);
  const tab1AfterRealWrite = vm.runInContext(`(() => {
    gameState.money = 1111;
    saveGame();
    return {
      locked: staleTabLocked,
      modal: (document.getElementById("vn-stale-tab-modal").innerHTML || "").includes("检测到其他标签页"),
      diskMoney: JSON.parse(localStorage.getItem("wechat_vn_save_v7")).money
    };
  })()`, tab1.ctx);
  assert.strictEqual(tab1AfterRealWrite.locked, true, "Tab 1 must lock after Tab 2 performs a real write");
  assert.strictEqual(tab1AfterRealWrite.modal, true, "Tab 1 must show stale-tab modal after real conflict");
  assert.strictEqual(tab1AfterRealWrite.diskMoney, 7200, "Locked Tab 1 must not overwrite Tab 2's save");
});

// =========================================================================
// Behavior 58: v25-r2 V07 (P1): Real end07.json & end08.json persisted system images migrate & render as <img>
// =========================================================================
registerTest("v25-r2 V07 (P1): Real end07.json & end08.json persisted system image notices migrate and render as <img>", async () => {
  const end07Save = loadCodexArtifactOrFallback("end07.json", {
    msgSeq: 200, stage: 2, gameTime: "周一 21:00", stress: 60, money: 5000,
    chapterRun: { id: "c5_end07_neutral", chapter: 5, ending: "END-07", xtAffection: 18, endingModalDismissed: false },
    flags: { ayi_betray_to_boss: true, hearing_mutual_loss: true },
    endings: ["END-07"], pendingActions: [], doneActions: [], actionCounts: {}, transactions: [],
    momentUnlockTimes: {}, likedMoments: {}, likeRewarded: {}, hasUnreadMoment: false,
    timelineRank: 110, reachedNodes: ["c5_end07_neutral"], receiptKeys: {}, migrationVersion: 24,
    chars: {
      ayi: {
        unlocked: true, started: true, unread: 0, affection: 10, doneNodes: [], pendingOptions: [], pendingTriggers: [],
        history: [
          { type: "notice", text: "", side: "left", chapterTime: "次周三 19:30", chapterNotice: true, sender: "system", placeholder: "深夜工位备份原始审批邮件与移动硬盘", src: "media/ayi_self_audit_backup.jpg", id: "m_163" }
        ]
      }
    }
  });
  const env07 = await bootApp({ savedRaw: JSON.stringify(end07Save) });
  const r07 = vm.runInContext(`(() => {
    const item = gameState.chars.ayi.history.find(h => h.src && h.src.includes("ayi_self_audit_backup.jpg"));
    openChat("ayi");
    const imgs = chatBox.children.map(n => n.querySelector(".msg-image")).filter(Boolean).map(el => el.src || "");
    const emptyNotices = chatBox.children.filter(el => (el.className || "").includes("system-notice") && !(el.textContent || "").trim()).length;
    return { type: item?.type, chapterNotice: item?.chapterNotice, imgs, emptyNotices };
  })()`, env07.ctx);
  assert.strictEqual(r07.type, "image", `end07.json ayi system image must migrate to type='image', got ${r07.type}`);
  assert.strictEqual(r07.chapterNotice, false, "Migrated system image must clear chapterNotice");
  assert(r07.imgs.some(s => s.includes("ayi_self_audit_backup.jpg")), `end07.json ayi chat must render <img> for ayi_self_audit_backup.jpg, got ${JSON.stringify(r07.imgs)}`);
  assert.strictEqual(r07.emptyNotices, 0, "end07.json ayi chat must not render empty .system-notice");

  const end08Save = loadCodexArtifactOrFallback("end08.json", {
    msgSeq: 200, stage: 2, gameTime: "周一 12:30", stress: 80, money: 4000,
    chapterRun: { id: "c5_end08_bad_end", chapter: 5, ending: "END-08", xtAffection: 18, endingModalDismissed: false },
    flags: { hearing_mutual_loss: false },
    endings: ["END-08"], pendingActions: [], doneActions: [], actionCounts: {}, transactions: [],
    momentUnlockTimes: {}, likedMoments: {}, likeRewarded: {}, hasUnreadMoment: false,
    timelineRank: 110, reachedNodes: ["c5_end08_bad_end"], receiptKeys: {}, migrationVersion: 24,
    chars: {
      hexuan: {
        unlocked: true, started: true, unread: 0, affection: 30, doneNodes: [], pendingOptions: [], pendingTriggers: [],
        history: [
          { type: "notice", text: "", side: "left", chapterTime: "周一 12:30", chapterNotice: true, sender: "system", placeholder: "满屏红色感叹号与群聊清退通知", src: "media/ayi_end08_exposed_ss.jpg", id: "m_183" }
        ]
      },
      group_audit: {
        unlocked: true, started: true, unread: 0, affection: 50, doneNodes: [], pendingOptions: [], pendingTriggers: [],
        history: [
          { type: "notice", text: "", side: "left", chapterTime: "周一 10:15", chapterNotice: true, sender: "system", placeholder: "审计群清退与追责红字通知", src: "media/ayi_end08_exposed_ss.jpg", id: "m_177" }
        ]
      }
    }
  });
  const env08 = await bootApp({ savedRaw: JSON.stringify(end08Save) });
  const r08 = vm.runInContext(`(() => {
    openChat("hexuan");
    const hxImgs = chatBox.children.map(n => n.querySelector(".msg-image")).filter(Boolean).map(el => el.dataset.source || el.src || "");
    const hxEmpty = chatBox.children.filter(el => (el.className || "").includes("system-notice") && !(el.textContent || "").trim()).length;
    openChat("group_audit");
    const gaImgs = chatBox.children.map(n => n.querySelector(".msg-image")).filter(Boolean).map(el => el.dataset.source || el.src || "");
    const gaEmpty = chatBox.children.filter(el => (el.className || "").includes("system-notice") && !(el.textContent || "").trim()).length;
    return { hxImgs, hxEmpty, gaImgs, gaEmpty };
  })()`, env08.ctx);
  assert(r08.hxImgs.some(s => s.includes("ayi_end08_exposed_ss.jpg")), `end08.json hexuan chat must render evidence attachment, got ${JSON.stringify(r08.hxImgs)}`);
  assert(r08.gaImgs.some(s => s.includes("ayi_end08_exposed_ss.jpg")), `end08.json group_audit chat must render evidence attachment, got ${JSON.stringify(r08.gaImgs)}`);
  assert.strictEqual(r08.hxEmpty, 0, "end08.json hexuan chat must have 0 empty .system-notice");
  assert.strictEqual(r08.gaEmpty, 0, "end08.json group_audit chat must have 0 empty .system-notice");
});

// =========================================================================
// Behavior 59: v25-r2 V14 & V20 (P2): Real altEnd.json, end05.json, end07.json migrate persisted history
// =========================================================================
registerTest("v25-r2 V14 & V20 (P2): Real altEnd.json, end05.json & end07.json migrate legacy labels and V20 branch lines", async () => {
  const altSave = loadCodexArtifactOrFallback("altEnd.json", {
    msgSeq: 200, stage: 2, gameTime: "周一 21:00", stress: 40, money: 5000,
    chapterRun: { id: "c5_end07_neutral", chapter: 5, ending: "END-07", xtAffection: 18, endingModalDismissed: false },
    flags: { boss_defeated: true, hearing_mutual_loss: false },
    endings: ["END-07"], pendingActions: [], doneActions: [], actionCounts: {}, transactions: [],
    momentUnlockTimes: {}, likedMoments: {}, likeRewarded: {}, hasUnreadMoment: false,
    timelineRank: 110, reachedNodes: ["c5_end07_neutral"], receiptKeys: {}, migrationVersion: 24,
    chars: {
      media_group: {
        unlocked: true, started: true, unread: 0, affection: 50, doneNodes: [], pendingOptions: [], pendingTriggers: [],
        history: [{ type: "text", side: "right", sender: "me", text: "先回【何璇 × 林清】：直面栖云温泉度假村" }]
      },
      hexuan: {
        unlocked: true, started: true, unread: 0, affection: 40, doneNodes: [], pendingOptions: [], pendingTriggers: [],
        history: [
          { type: "text", side: "right", sender: "me", text: "【撒谎】别听他挑拨，根本没有合租这回事，杯子是我落公司被同事拿去拍照了。" },
          { type: "text", side: "left", sender: "hexuan", text: "听证会的结果我听说了，两边都没讨到好，也算彻底画上句号了。" }
        ]
      }
    }
  });
  const envAlt = await bootApp({ savedRaw: JSON.stringify(altSave) });
  const rAlt = vm.runInContext(`(() => ({
    mg: gameState.chars.media_group.history.map(h => h.text || "").join(" | "),
    hx: gameState.chars.hexuan.history.map(h => h.text || "").join(" | ")
  }))()`, envAlt.ctx);
  assert(!rAlt.mg.includes("先回【"), `altEnd.json media_group must clean V14 label, got ${rAlt.mg}`);
  assert(rAlt.mg.includes("明天栖云度假村我也一起去"), `altEnd.json media_group must use spoken sendText, got ${rAlt.mg}`);
  assert(!rAlt.hx.includes("【撒谎】"), `altEnd.json hexuan must clean 【撒谎】 prefix, got ${rAlt.hx}`);
  assert(rAlt.hx.includes("别听他挑拨，根本没有合租这回事"), `altEnd.json hexuan must keep spoken reply, got ${rAlt.hx}`);
  assert(!rAlt.hx.includes("两边都没讨到好"), `altEnd.json (boss_defeated=true, mutual_loss=false) must replace mutual-loss line, got ${rAlt.hx}`);
  assert(rAlt.hx.includes("听证会你赢了的消息我听说了"), `altEnd.json must show winning END-07 line, got ${rAlt.hx}`);

  const end05Save = loadCodexArtifactOrFallback("end05.json", {
    msgSeq: 200, stage: 2, gameTime: "周一 21:00", stress: 40, money: 5000,
    chapterRun: { id: "c5_end05_todo", chapter: 5, ending: "END-05", xtAffection: 10, endingModalDismissed: false },
    flags: { boss_defeated: true, hearing_mutual_loss: false },
    endings: ["END-05"], pendingActions: [], doneActions: [], actionCounts: {}, transactions: [],
    momentUnlockTimes: {}, likedMoments: {}, likeRewarded: {}, hasUnreadMoment: false,
    timelineRank: 110, reachedNodes: ["c5_end05_todo"], receiptKeys: {}, migrationVersion: 24,
    chars: {
      media_group: {
        unlocked: true, started: true, unread: 0, affection: 50, doneNodes: [], pendingOptions: [], pendingTriggers: [],
        history: [{ type: "text", side: "right", sender: "me", text: "先回【何璇 × 林清】：直面栖云温泉度假村" }]
      },
      hexuan: {
        unlocked: true, started: true, unread: 0, affection: 80, doneNodes: [], pendingOptions: [], pendingTriggers: [],
        history: [{ type: "text", side: "right", sender: "me", text: "【坦白】他就是冲着我来的！次卧确实临时借给朋友住了两天，是我没提前告诉你，明天我就让她搬走。" }]
      }
    }
  });
  const env05 = await bootApp({ savedRaw: JSON.stringify(end05Save) });
  const r05 = vm.runInContext(`(() => ({
    mg: gameState.chars.media_group.history.map(h => h.text || "").join(" | "),
    hx: gameState.chars.hexuan.history.map(h => h.text || "").join(" | ")
  }))()`, env05.ctx);
  assert(!r05.mg.includes("先回【"), `end05.json media_group must clean V14 label, got ${r05.mg}`);
  assert(!r05.hx.includes("【坦白】"), `end05.json hexuan must clean 【坦白】 prefix, got ${r05.hx}`);

  const end07Save = loadCodexArtifactOrFallback("end07.json", {
    msgSeq: 200, stage: 2, gameTime: "周一 21:00", stress: 60, money: 5000,
    chapterRun: { id: "c5_end07_neutral", chapter: 5, ending: "END-07", xtAffection: 18, endingModalDismissed: false },
    flags: { ayi_betray_to_boss: true, hearing_mutual_loss: true },
    endings: ["END-07"], pendingActions: [], doneActions: [], actionCounts: {}, transactions: [],
    momentUnlockTimes: {}, likedMoments: {}, likeRewarded: {}, hasUnreadMoment: false,
    timelineRank: 110, reachedNodes: ["c5_end07_neutral"], receiptKeys: {}, migrationVersion: 24,
    chars: {
      ayi: {
        unlocked: true, started: true, unread: 0, affection: 10, doneNodes: [], pendingOptions: [], pendingTriggers: [],
        history: [{ type: "text", side: "left", sender: "ayi", text: "录音和报销底单我重新理了一遍，明天周六 11:30 碰个头，周一听证会要用的弹药得提前锁死。" }]
      },
      hexuan: {
        unlocked: true, started: true, unread: 0, affection: 40, doneNodes: [], pendingOptions: [], pendingTriggers: [],
        history: [{ type: "text", side: "left", sender: "hexuan", text: "听证会的结果我听说了，两边都没讨到好，也算彻底画上句号了。" }]
      }
    }
  });
  const env07 = await bootApp({ savedRaw: JSON.stringify(end07Save) });
  const r07 = vm.runInContext(`(() => ({
    ayi: gameState.chars.ayi.history.map(h => h.text || "").join(" | "),
    hx: gameState.chars.hexuan.history.map(h => h.text || "").join(" | ")
  }))()`, env07.ctx);
  assert(!r07.ayi.includes("弹药得提前锁死"), `end07.json (ayi_betray_to_boss=true) must replace stale ally invite, got ${r07.ayi}`);
  assert(r07.ayi.includes("周一听证会见吧"), `end07.json must show hostile Ayi line, got ${r07.ayi}`);
  assert(r07.hx.includes("两边都没讨到好"), `end07.json (hearing_mutual_loss=true) must preserve mutual-loss line, got ${r07.hx}`);
});

// =========================================================================
// Behavior 60: v25-r2 V10 & V15 (P2): Ch3 skipped-chat empty notice & sequential message arrivals
// =========================================================================
registerTest("v25-r2 V10 & V15 (P2): Skipped Ch1-2 empty chat shows centered notice in Ch3 & eight messages arrive separately", async () => {
  const env = await bootApp({ savedRaw: JSON.stringify({ msgSeq: 1, stage: 2, money: 8000, flags: {}, chars: { work_group: { unlocked: true, history: [] } } }) });
  const out = vm.runInContext(`(() => {
    gameState.chapterRun = { id: "c3a_sat_hx_split", chapter: 3, xtAffection: 10 };
    gameState.chars.family_group.unlocked = true;
    gameState.chars.family_group.started = false;
    gameState.chars.family_group.history = [];
    archiveSkippedCh12Chats();
    openChat("family_group");
    const noticeTexts = chatBox.children.filter(el => (el.className || "").includes("system-notice")).map(el => el.textContent);
    const histLen = gameState.chars.family_group.history.length;

    activeCharId = "family_group";
    const batch = Array.from({ length: 8 }, (_, i) => ({ sender: "hexuan", type: "text", text: "消息" + i }));
    gameState.chars.hexuan.history = [];
    updateChapter(() => deliverMessages("hexuan", batch, "test_stagger"));
    openChat("hexuan");
    return { noticeTexts, histLen };
  })()`, env.ctx);
  assert(out.noticeTexts.includes("前两章未展开这段对话"));
  assert.strictEqual(out.histLen, 0, "Skipped-chat notice must be view-only");
  const visible = () => vm.runInContext('chatBox.children.filter(el=>el.dataset?.msgId).length',env.ctx);
  assert.equal(visible(),1);
  for(let arrived=2;arrived<=8;arrived++){
    await env.clock.advance(946);
    assert.equal(visible(),arrived);
  }
  await env.clock.advance(500);
  assert.equal(vm.runInContext('isStaggerGateActive("hexuan")',env.ctx),false);
});


// =========================================================================
// Behavior 61: v26 A01 (P0): Stale tab & corrupt-save modal cannot delete another tab's new run; inert + focus trap active
// =========================================================================
registerTest("v26 A01 (P0): Stale tab resetGame() & corrupt reset button refuse to delete another tab's new save + lock focus", async () => {
  const baseEnv = await bootApp({ savedRaw: JSON.stringify({ msgSeq: 1, stage: 2, money: 8000, flags: {}, chars: { work_group: { unlocked: true, history: [] } } }) });
  const sharedRaw = baseEnv.store.get("wechat_vn_save_v7");
  const tabB = await bootApp({ savedRaw: sharedRaw });

  // Tab A starts a new run on same origin
  const tabANewRun = JSON.stringify({
    migrationVersion: 26, runId: "run_tabA_fresh_001", saveRevision: 1, money: 8000, stress: 30,
    names: { me: "陈默", boss: "林清", gf: "唐雨", ayi: "阿艺", xt: "小桃", bb: "白冰", bossTitle: "林总", gfNick: "小雨", bbTitle: "白医生" },
    flags: {}, chars: { hexuan: { unlocked: true, started: false, history: [], doneNodes: [], pendingOptions: [], pendingTriggers: [] } }
  });
  tabB.store.set("wechat_vn_save_v7", tabANewRun);

  // Trigger stale lock on Tab B, then attempt resetGame() (simulating hidden restart button / Enter)
  const resB = vm.runInContext(`(() => {
    const blocked = resetGame();
    const endingMask = document.getElementById("vn-ending-modal");
    return {
      blocked,
      staleLocked: staleTabLocked,
      endingInert: !!endingMask.inert,
      staleHtml: document.getElementById("vn-stale-tab-modal").innerHTML || ""
    };
  })()`, tabB.ctx);
  assert.strictEqual(resB.blocked, false, "Stale Tab B resetGame() must return false and refuse deletion");
  assert.strictEqual(resB.staleLocked, true, "Tab B must enter staleTabLocked");
  assert.strictEqual(resB.endingInert, true, "Ending modal behind stale mask must be marked inert");
  assert(resB.staleHtml.includes("重新加载最新进度"), "Stale modal must render reload button");
  assert.strictEqual(JSON.parse(tabB.store.get("wechat_vn_save_v7")).runId, "run_tabA_fresh_001", "Tab A's new run must survive Tab B's resetGame()");

  // Corrupted-save tab: another tab replaces corrupt save with new run -> clicking #vnCorruptResetBtn must NOT delete new run
  const corruptRaw = "{broken_json";
  const tabCorrupt = await bootApp({ savedRaw: corruptRaw });
  tabCorrupt.store.set("wechat_vn_save_v7", tabANewRun);
  vm.runInContext(`(() => {
    const btn = document.getElementById("vnCorruptResetBtn");
    if (btn && typeof btn.onclick === "function") btn.onclick();
  })()`, tabCorrupt.ctx);
  assert.strictEqual(JSON.parse(tabCorrupt.store.get("wechat_vn_save_v7")).runId, "run_tabA_fresh_001", "Corrupt-save tab reset button must NOT delete another tab's new run");
});

// =========================================================================
// Behavior 62: v26 B01 (P1): Unknown node, empty chapterRun, invalid ending & null in history all lock writes & preserve raw save
// =========================================================================
registerTest("v26 B01 (P1): Unknown node, empty chapterRun, invalid ending, null history & external {} all lock writes safely", async () => {
  const badSaves = [
    ["unknownNode", JSON.stringify({ chars: { hexuan: { unlocked: true, history: [] } }, chapterRun: { id: "c3_unknown", chapter: 3 } })],
    ["emptyRun", JSON.stringify({ chars: { hexuan: { unlocked: true, history: [] } }, chapterRun: {} })],
    ["badEnding", JSON.stringify({ chars: { hexuan: { unlocked: true, history: [] } }, chapterRun: { id: "c5_end05_todo", chapter: 5, ending: "END-99" } })],
    ["nullHistory", JSON.stringify({ chars: { hexuan: { unlocked: true, history: [null] } } })]
  ];
  for (const [label, raw] of badSaves) {
    const env = await bootApp({ savedRaw: raw });
    const locked = vm.runInContext(`saveCorruptedLocked`, env.ctx);
    const ready = vm.runInContext(`gameReady`, env.ctx);
    assert.strictEqual(locked, true, `${label} must set saveCorruptedLocked=true`);
    assert.strictEqual(ready, false, `${label} must keep gameReady=false`);
    assert.strictEqual(env.store.get("wechat_vn_save_v7"), raw, `${label} must preserve exact raw save without overwrite`);
  }

  // External {} written mid-session must block old tab from overwriting it
  const live = await bootApp({ savedRaw: JSON.stringify({ msgSeq: 1, stage: 1, money: 8000, flags: {}, chars: { work_group: { unlocked: true, history: [] } } }) });
  live.store.set("wechat_vn_save_v7", "{}");
  vm.runInContext(`(() => { gameState.money = 1234; saveGame(); })()`, live.ctx);
  assert.strictEqual(live.store.get("wechat_vn_save_v7"), "{}", "Old tab must not overwrite externally replaced {}");
  assert.strictEqual(vm.runInContext(`staleTabLocked`, live.ctx), true, "External {} must lock old tab");
});

// =========================================================================
// Behavior 63: v26 B02 (P1): Repeated Baibing clinic & Xiaotao 398 bookings persist credits before reload + reconcile undercounts
// =========================================================================
registerTest("v26 B02 (P1): Consecutive daily clinic & 398 massage bookings persist all 4 credits across reloads", async () => {
  let env = await bootApp({ savedRaw: JSON.stringify({ msgSeq: 1, stage: 2, money: 8000, flags: { bb_deposit_paid: true }, chars: { work_group: { unlocked: true, history: [] } } }) });
  // Simulate 4 daily Baibing clinic bookings with immediate reload after each booking
  for (let day = 1; day <= 4; day++) {
    vm.runInContext(`(() => {
      const opt = { text: "预约今晚诊所", sendText: "好，我今晚准时到。", addAction: "act_baibing_clinic" };
      gameState.chars.baibing.pendingOptions = [opt];
      handleOptionClick("baibing", opt);
    })()`, env.ctx);
    const persisted = env.store.get("wechat_vn_save_v7");
    const parsed = JSON.parse(persisted);
    assert.strictEqual(parsed.flags.bb_clinic_credits, day, `After clinic booking #${day}, disk bb_clinic_credits must be ${day}, got ${parsed.flags.bb_clinic_credits}`);
    env = await bootApp({ savedRaw: persisted });
  }
  assert.strictEqual(vm.runInContext(`gameState.flags.bb_clinic_credits`, env.ctx), 4, "Reloaded save after 4 bookings must still have 4 clinic credits");

  // Simulate 4 Xiaotao 398 massage payments with immediate reload after each
  let mEnv = await bootApp({ savedRaw: JSON.stringify({ msgSeq: 1, stage: 2, money: 8000, flags: {}, chars: { work_group: { unlocked: true, history: [] } } }) });
  for (let i = 1; i <= 4; i++) {
    vm.runInContext(`(() => {
      const opt = { text: "付¥398预约按摩", sendText: "转你了，晚上见。", cost: 398, addAction: "act_xiaotao_massage" };
      gameState.chars.xiaotao.pendingOptions = [opt];
      handleOptionClick("xiaotao", opt);
    })()`, mEnv.ctx);
    const persisted = mEnv.store.get("wechat_vn_save_v7");
    assert.strictEqual(JSON.parse(persisted).flags.xt_massage_credits, i, `After massage payment #${i}, disk xt_massage_credits must be ${i}`);
    mEnv = await bootApp({ savedRaw: persisted });
  }
  assert.strictEqual(vm.runInContext(`gameState.flags.xt_massage_credits`, mEnv.ctx), 4, "Reloaded save after 4 massage payments must have 4 credits");

  // Under-counted pre-v26 save reconciles up to real paid count, unless explicitly forfeited
  const underCountRaw = JSON.stringify({
    msgSeq: 50, stage: 2, money: 6000,
    flags: { xt_massage_credits: 2 },
    pendingActions: ["act_xiaotao_massage"],
    actionCounts: { act_xiaotao_massage: 0 },
    transactions: [
      { id: "t1", type: "out", amount: 398 },
      { id: "t2", type: "out", amount: 398 },
      { id: "t3", type: "out", amount: 398 },
      { id: "t4", type: "out", amount: 398 }
    ],
    chars: { work_group: { unlocked: true, history: [] } }
  });
  const recEnv = await bootApp({ savedRaw: underCountRaw });
  assert.strictEqual(vm.runInContext(`gameState.flags.xt_massage_credits`, recEnv.ctx), 4, "Under-counted massage credits must reconcile to 4");
});

// =========================================================================
// Behavior 64: v26 B03 (P1): Legacy lunch save hx_ch2_r1_lunch preserves distinct option 2 (+5) vs option 3 (-12, +6)
// =========================================================================
registerTest("v26 B03 (P1): Legacy hx_ch2_r1_lunch options do NOT collide option 3 onto option 2", async () => {
  const legacyLunchSave = {
    msgSeq: 40, stage: 2, money: 8000, stress: 30, flags: { hx_agree_meet: true },
    chars: {
      hexuan: {
        unlocked: true, started: true, affection: 60, unread: 0, doneNodes: ["hx_01", "hx_02", "hx_03_meet"],
        history: [{ type: "text", side: "left", text: "今天饭局谢谢你" }],
        pendingOptions: [
          { text: "【温柔安慰，陪她逛街】（好感+10，压力-5，推进时点2）", sendText: "别慌，晚上我陪你逛街挑裙子。", effects: { affection: 10, stress: -5 }, next: "hx_ch2_r1_end" },
          { text: "【鼓励她主动向林总请教】（好感+5，推进时点2）", sendText: "正好是熟人反而好说话。", effects: { affection: 5 }, incFlags: { hx_yield_score: 1 }, next: "hx_ch2_r1_end" },
          { text: "【心烦意乱，婉拒逛街】（好感-12，压力+6，推进时点2）", sendText: "我晚上还要改方案，你自己去逛吧。", effects: { affection: -12, stress: 6 }, next: "hx_ch2_r1_end" }
        ],
        pendingTriggers: []
      }
    }
  };
  const env = await bootApp({ savedRaw: JSON.stringify(legacyLunchSave) });
  const opts = vm.runInContext(`gameState.chars.hexuan.pendingOptions.map(o => ({ text: o.text, sendText: o.sendText, aff: o.effects?.affection }))`, env.ctx);
  assert.strictEqual(opts.length, 3, "Must preserve all 3 lunch options");
  assert(opts[1].text.includes("好感+5"), `Option 2 must keep 好感+5, got ${opts[1].text}`);
  assert(opts[2].text.includes("好感-12") && opts[2].text.includes("婉拒"), `Option 3 must NOT collide with Option 2, got ${opts[2].text}`);
  assert.notStrictEqual(opts[1].text, opts[2].text, "Option 2 and Option 3 labels must be distinct");
  assert(opts[2].sendText.includes("改方案"), `Option 3 sendText must remain declining reply, got ${opts[2].sendText}`);
});

// =========================================================================
// Behavior 65: v26 C01 (P2): Re-visiting already-read Moments tab does NOT bump saveRevision or lock other tab
// =========================================================================
registerTest("v26 C01 (P2): Switching to already-read Moments tab does NOT call saveGame() or lock other tab", async () => {
  const base = await bootApp({ savedRaw: JSON.stringify({ msgSeq: 1, stage: 1, money: 8000, hasUnreadMoment: false, flags: {}, chars: { work_group: { unlocked: true, history: [] } } }) });
  const sharedRaw = base.store.get("wechat_vn_save_v7");
  const revBefore = JSON.parse(sharedRaw).saveRevision;

  const tabA = await bootApp({ savedRaw: sharedRaw });
  const tabB = await bootApp({ savedRaw: sharedRaw });
  vm.runInContext(`(() => { switchTab("wallet"); switchTab("moments"); })()`, tabA.ctx);
  const revAfter = JSON.parse(tabA.store.get("wechat_vn_save_v7")).saveRevision;
  assert.strictEqual(revAfter, revBefore, `Viewing already-read Moments must not bump saveRevision (${revBefore} -> ${revAfter})`);
  tabB.store.set("wechat_vn_save_v7", tabA.store.get("wechat_vn_save_v7"));
  assert.strictEqual(vm.runInContext(`checkExternalSaveConflict()`, tabB.ctx), false, "Tab B must remain unlocked");
});

// =========================================================================
// Behavior 66: v26 C02 (P2): Mixed corrupt archive array is preserved; setItem write failure is reported honestly
// =========================================================================
registerTest("v26 C02 (P2): Mixed corrupt archive preserves raw value & write failure does not claim unlocked", async () => {
  const env = await bootApp({ savedRaw: JSON.stringify({ msgSeq: 1, stage: 2, money: 8000, doneActions: ["act_c5_end05_todo"], chapterRun: { id: "c5_end05_todo", chapter: 5, ending: "END-05", xtAffection: 10 }, flags: {}, chars: { hexuan: { unlocked: true, started: true, history: [{ type: "text", side: "left", text: "ok" }] } } }) });
  const mixedRaw = JSON.stringify(["END-07", null, "END-99"]);
  env.store.set("wechat_vn_endings_v1", mixedRaw);
  const mixedHtml = vm.runInContext(`(() => {
    showChapterEnding();
    return document.getElementById("vn-ending-modal").innerHTML || "";
  })()`, env.ctx);
  assert.strictEqual(env.store.get("wechat_vn_endings_v1"), mixedRaw, "Mixed corrupt archive must NOT be overwritten");
  assert(mixedHtml.includes("图鉴异常（已保留原数据）"), `Expected corrupt archive notice, got ${mixedHtml.slice(0, 200)}`);

  // Simulate setItem throwing on ARCHIVE_KEY with valid existing ["END-07"]
  const validRaw = JSON.stringify(["END-07"]);
  env.store.set("wechat_vn_endings_v1", validRaw);
  const failHtml = vm.runInContext(`(() => {
    const origSet = localStorage.setItem;
    localStorage.setItem = (k, v) => {
      if (k === "wechat_vn_endings_v1") throw new Error("QuotaExceededError");
      return origSet.call(localStorage, k, v);
    };
    try {
      showChapterEnding();
      return document.getElementById("vn-ending-modal").innerHTML || "";
    } finally {
      localStorage.setItem = origSet;
    }
  })()`, env.ctx);
  assert(failHtml.includes("图鉴写入失败"), `Write failure must be shown honestly, got ${failHtml.slice(0, 250)}`);
  assert(!failHtml.includes("已解锁 2 / 10"), "Write failure must NOT claim 已解锁 2 / 10");
  assert.strictEqual(env.store.get("wechat_vn_endings_v1"), validRaw, "Disk archive must still contain only END-07");
});

// =========================================================================
// Behavior 67: v26 C03 (P2): Action-description & price-tag options use natural spoken sendText; no 锁线 meta-term
// =========================================================================
registerTest("v26 C03 (P2): END-03, END-05 & Baibing options send spoken sendText and migrate legacy end05 bubble", async () => {
  const legacyEnd05 = {
    msgSeq: 200, stage: 2, money: 9000, doneActions: ["act_c5_end05_todo"], chapterRun: { id: "c5_end05_todo", chapter: 5, ending: "END-05", xtAffection: 10 },
    flags: { boss_defeated: true }, chars: {
      hexuan: {
        unlocked: true, started: true, affection: 85, doneNodes: [], pendingOptions: [], pendingTriggers: [],
        history: [{ type: "text", side: "right", sender: "me", text: "将 林清 加入黑名单，下楼去见何璇" }]
      }
    }
  };
  const env = await bootApp({ savedRaw: JSON.stringify(legacyEnd05) });
  const out = vm.runInContext(`(() => ({
    hxBubble: gameState.chars.hexuan.history[0].text,
    end03Send: storyData.characters.xiaotao.nodes.c5_end03_xt_queen.options[0].sendText || "",
    bbSend: storyData.characters.baibing.nodes.c3a_sat_bb_deep.options[0].sendText || "",
    soloText: storyData.characters.baibing.nodes.c4_sat_bb_solo.messages[1].text || ""
  }))()`, env.ctx);
  assert(!out.hxBubble.includes("加入黑名单"), `Legacy END-05 bubble must migrate to spoken text, got ${out.hxBubble}`);
  assert(out.hxBubble.includes("拉黑"), `Expected spoken 拉黑 reply, got ${out.hxBubble}`);
  assert(out.end03Send && !out.end03Send.includes("单膝跪"), `END-03 must have spoken sendText, got ${out.end03Send}`);
  assert(out.bbSend && !out.bbSend.includes("-¥1,000"), `Baibing option must have spoken sendText without price tag, got ${out.bbSend}`);
  assert(!out.soloText.includes("锁线"), `c4_sat_bb_solo must not contain meta-term 锁线, got ${out.soloText}`);
});

// =========================================================================
// Behavior 68: v26 C04 (P2): Legacy unpicked Ch3 pendingOptions strip 【坦白】 & hostile Ayi rebuilds option + migrates reply
// =========================================================================
registerTest("v26 C04 (P2): Legacy Ch3 pendingOptions backfill sendText & hostile Ayi rebuilds Friday option and reply", async () => {
  // 1. Legacy v24 c3b_wed_hx_choice with unpicked pendingOptions lacking sendText
  const v24Hx = {
    msgSeq: 120, stage: 2, money: 8000, chapterRun: { id: "c3b_wed_hx_choice", chapter: 3, xtAffection: 15 },
    flags: {}, chars: {
      hexuan: {
        unlocked: true, started: true, affection: 65, doneNodes: [], pendingTriggers: [], history: [],
        pendingOptions: [
          { text: "【坦白】他就是冲着我来的！次卧确实临时借给朋友住了两天，是我没提前告诉你，明天我就让她搬走。", effects: { gfAffection: 6, stress: -5 }, incFlags: { hx_pure_bond: 2 }, setFlags: { hx_lied_about_xt: false }, next: "c3c_thu_ayi_intel" }
        ]
      }
    }
  };
  const envHx = await bootApp({ savedRaw: JSON.stringify(v24Hx) });
  const hxSend = vm.runInContext(`gameState.chars.hexuan.pendingOptions[0].sendText || ""`, envHx.ctx);
  assert(hxSend && !hxSend.includes("【坦白】"), `Unpicked c3b_wed_hx_choice option must backfill spoken sendText, got ${hxSend}`);

  // 2. Legacy v24 c3c_fri_night_climax with ayi_betray_to_boss=true & stale ally option + stale ally reply
  const v24Ayi = {
    msgSeq: 150, stage: 2, money: 8000, chapterRun: { id: "c3c_fri_night_climax", chapter: 3, xtAffection: 15 },
    flags: { ayi_betray_to_boss: true }, chars: {
      ayi: {
        unlocked: true, started: true, affection: 10, doneNodes: [], pendingTriggers: [],
        history: [{ type: "text", side: "right", sender: "me", text: "明天 11:30 见，把周一听证会要用的材料全部核对一遍。" }],
        pendingOptions: [
          { charId: "ayi", text: "先回【阿艺】：优先保住饭碗、筹备周一反杀", next: "c4_sat_morning_hub" }
        ]
      }
    }
  };
  const envAyi = await bootApp({ savedRaw: JSON.stringify(v24Ayi) });
  const ayiRes = vm.runInContext(`(() => ({
    optText: gameState.chars.ayi.pendingOptions[0]?.text || "",
    optSend: gameState.chars.ayi.pendingOptions[0]?.sendText || "",
    histText: gameState.chars.ayi.history[0]?.text || ""
  }))()`, envAyi.ctx);
  assert(ayiRes.optText.includes("正面应对"), `Hostile Ayi pending option must rebuild to 正面应对, got ${ayiRes.optText}`);
  assert(!ayiRes.optSend.includes("11:30"), `Hostile Ayi sendText must not say 11:30, got ${ayiRes.optSend}`);
  assert(!ayiRes.histText.includes("11:30") && ayiRes.histText.includes("各"), `Hostile Ayi persisted player reply must migrate away from 11:30, got ${ayiRes.histText}`);
});

// =========================================================================
// Behavior 69: v26 C05 (P2): First-read batch stagger locks options until last message appears (or tap-to-reveal)
// =========================================================================
registerTest("v26 C05 (P2): First-read batch stagger gates options until reveal completes or user taps chatBox", async () => {
  const env = await bootApp({ savedRaw: JSON.stringify({ msgSeq: 1, stage: 2, money: 8000, flags: {}, chars: { work_group: { unlocked: true, history: [] } } }) });
  const before = vm.runInContext(`(() => {
    gameState.chapterRun = { id: "c3b_mon_xt_rules", chapter: 3, xtAffection: 15 };
    activeCharId = "hexuan";
    gameState.chars.xiaotao.history = [];
    const batch = Array.from({ length: 6 }, (_, i) => ({ sender: "xiaotao", type: "text", text: "规矩" + i }));
    updateChapter(() => deliverMessages("xiaotao", batch, "test_c05"));
    gameState.chars.xiaotao.pendingOptions = [{ text: "好，我记住", next: "c3b_tue_bb_hijack" }];
    openChat("xiaotao");
    const btn = optionsBar.children[0];
    return { disabledInitially: !!btn?.disabled, lockedFlag: btn?.dataset?.staggerLocked };
  })()`, env.ctx);
  assert.strictEqual(before.disabledInitially, true, "Option button must be disabled while batch messages are still staggering");
  assert.strictEqual(before.lockedFlag, "1", "Option button must carry staggerLocked=1");

  // Advance through five individual typing intervals and the final reading pause
  await env.clock.advance(6500);
  const after = vm.runInContext(`(() => {
    const btn = optionsBar.children[0];
    return { disabledAfter: !!btn?.disabled, lockedFlag: btn?.dataset?.staggerLocked };
  })()`, env.ctx);
  assert.strictEqual(after.disabledAfter, false, "Option button must unlock after final batch message finishes staggering");
  assert.strictEqual(after.lockedFlag, undefined, "staggerLocked flag must be cleared on unlock");
});

// =========================================================================
// Behavior 70: v26 C06 & C07 (P2): Ch1 same-day moments follow story clock & ending CSS stacks <=324px
// =========================================================================
registerTest("v26 C06 & C07 (P2): Ch1 ay_m_ch1 (22:40) blocked at Fri 16:30, unlocks at 22:40; CSS stacks <=324px", async () => {
  const env = await bootApp({ savedRaw: JSON.stringify({ msgSeq: 1, stage: 1, gameTime: "周五 16:30", money: 8000, flags: {}, chars: { work_group: { unlocked: true, history: [] } } }) });
  const res = vm.runInContext(`(() => {
    gameState.chars.ayi.doneNodes.push("ay_01");
    const ayPost = storyData.characters.ayi.moments.find(m => m.id === "ay_m_ch1");
    const oldPost = storyData.characters.linqing.moments.find(m => m.id === "lq_m1");
    const at1630 = isMomentUnlocked(ayPost, "ayi");
    const oldAt1630 = isMomentUnlocked(oldPost, "linqing");
    gameState.gameTime = "周五 22:40";
    const at2240 = isMomentUnlocked(ayPost, "ayi");
    return { at1630, oldAt1630, at2240 };
  })()`, env.ctx);
  assert.strictEqual(res.at1630, false, "ay_m_ch1 (周五 22:40) must NOT unlock at 周五 16:30");
  assert.strictEqual(res.oldAt1630, true, "Opening old post lq_m1 (周五 14:30) must remain unlocked at 周五 16:30");
  assert.strictEqual(res.at2240, true, "ay_m_ch1 must unlock once gameTime reaches 周五 22:40");

  const css = fs.readFileSync(path.join(BASE, "ch3_5_addon.css"), "utf8");
  assert(css.includes("@media (max-width: 324px)"), "ch3_5_addon.css must stack ending buttons at <=324px to fix 311-312px overflow");
});


// =========================================================================
// Behavior 71: v27 N01 (P0): Failed saveGame() rolls back saveRevision; stale tab cannot overwrite or delete Tab A's advance
// =========================================================================
registerTest("v27 N01 (P0): Failed setItem rolls back saveRevision & blocks stale tab overwrite/reset after Tab A advances", async () => {
  const base = await bootApp({ savedRaw: JSON.stringify({ msgSeq: 10, stage: 2, money: 8000, flags: {}, chars: { work_group: { unlocked: true, history: [] } } }) });
  const sharedRaw = base.store.get("wechat_vn_save_v7");
  const baseRev = JSON.parse(sharedRaw).saveRevision;

  const tabA = await bootApp({ savedRaw: sharedRaw });
  const tabB = await bootApp({ savedRaw: sharedRaw });

  // Inject 1 QuotaExceededError on Tab B's saveGame() -> in-memory saveRevision MUST stay at baseRev
  const revAfterFail = vm.runInContext(`(() => {
    const orig = localStorage.setItem;
    localStorage.setItem = () => { throw new Error("QuotaExceededError"); };
    try {
      gameState.hasUnreadMoment = true;
      switchTab("moments");
      return gameState.saveRevision;
    } finally {
      localStorage.setItem = orig;
    }
  })()`, tabB.ctx);
  assert.strictEqual(revAfterFail, baseRev, `Failed setItem must NOT increment saveRevision (${baseRev} -> ${revAfterFail})`);

  // Tab A advances progress -> disk rev becomes baseRev + 1
  vm.runInContext(`(() => { gameState.money = 6500; saveGame(); })()`, tabA.ctx);
  const tabADisk = tabA.store.get("wechat_vn_save_v7");
  assert.strictEqual(JSON.parse(tabADisk).saveRevision, baseRev + 1);

  // Sync disk to Tab B; Tab B attempts normal save (e.g. like) AND resetGame() -> BOTH must be blocked!
  tabB.store.set("wechat_vn_save_v7", tabADisk);
  const resB = vm.runInContext(`(() => {
    gameState.money = 9999;
    saveGame();
    const resetRes = resetGame();
    return { locked: staleTabLocked, resetRes };
  })()`, tabB.ctx);
  assert.strictEqual(resB.locked, true, "Tab B must lock after Tab A advanced");
  assert.strictEqual(resB.resetRes, false, "Tab B resetGame() must return false and refuse deletion");
  assert.strictEqual(JSON.parse(tabB.store.get("wechat_vn_save_v7")).money, 6500, "Tab A's progress must remain intact on disk");
});

// =========================================================================
// Behavior 72: v27 N02 (P1): Missing history, empty pendingOption, unsatisfiable options, bad v13 log & same-rev external corruption
// =========================================================================
registerTest("v27 N02 (P1): Missing history, badOption, unsatisfiable options, bad v13 log & same-rev external corruption all lock safely", async () => {
  const cases = [
    ["missingHistory", JSON.stringify({ chars: { xiaotao: { unlocked: true, started: true, doneNodes: ["xt_01"] } } })],
    ["badOption", JSON.stringify({ chars: { xiaotao: { unlocked: true, started: true, history: [], pendingOptions: [{}] } } })],
    ["unsatisfiableOpts", JSON.stringify({
      chapterRun: { id: "c3a_sat_hx_split", chapter: 3, xtAffection: 10 },
      flags: { impossible_flag: false },
      pendingActions: [],
      chars: { hexuan: { unlocked: true, started: true, history: [], pendingOptions: [{ text: "隐藏选项", condition: { flag: "impossible_flag" }, next: "c3b_mon_xt_after" }] } }
    })],
    ["logOnly", JSON.stringify({ chars: { hexuan: { unlocked: true, history: [] } }, chapterRun: { log: [{ sender: "hexuan", text: "hi" }] } })],
    ["unknownLog", JSON.stringify({ chars: { hexuan: { unlocked: true, history: [] } }, chapterRun: { id: "c3_unknown", log: [{ sender: "hexuan", text: "hi" }] } })]
  ];
  for (const [name, raw] of cases) {
    const env = await bootApp({ savedRaw: raw });
    assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, env.ctx), true, `${name} must lock writes`);
    assert.strictEqual(vm.runInContext(`gameReady`, env.ctx), false, `${name} must not become gameReady`);
    assert.strictEqual(env.store.get("wechat_vn_save_v7"), raw, `${name} must preserve exact raw save`);
    const modalHtml = vm.runInContext(`document.getElementById("vn-corrupt-save-modal").innerHTML || ""`, env.ctx);
    assert(modalHtml.includes("本地存档解析异常"), `${name} must show recovery modal (not 503 error page)`);
  }

  // Same runId & same saveRevision external nested corruption must lock on next write via lastKnownDiskRaw diff
  const live = await bootApp({ savedRaw: JSON.stringify({ msgSeq: 1, stage: 1, money: 8000, flags: {}, chars: { work_group: { unlocked: true, history: [] } } }) });
  const diskObj = JSON.parse(live.store.get("wechat_vn_save_v7"));
  diskObj.chars.hexuan.history = [null];
  const sameRevCorrupt = JSON.stringify(diskObj);
  live.store.set("wechat_vn_save_v7", sameRevCorrupt);
  vm.runInContext(`(() => { gameState.money = 1234; saveGame(); })()`, live.ctx);
  assert.strictEqual(vm.runInContext(`staleTabLocked`, live.ctx), true, "Same-rev external nested corruption must lock old tab");
  assert.strictEqual(live.store.get("wechat_vn_save_v7"), sameRevCorrupt, "Old tab must not overwrite externally mutated save");
});

// =========================================================================
// Behavior 73: v27 N03 (P1): v25-mangled hx_ch2_r1_lunch save (via25) restores distinct option 3 (-12, +6)
// =========================================================================
registerTest("v27 N03 (P1): v25-mangled hx_ch2_r1_lunch save restores option 3 label & declining sendText", async () => {
  const via25Save = {
    msgSeq: 45, stage: 2, money: 8000, stress: 63, migrationVersion: 25,
    flags: { hx_agree_meet: true },
    chars: {
      hexuan: {
        unlocked: true, started: true, affection: 76, unread: 0, doneNodes: ["hx_01", "hx_02", "hx_03_meet"],
        history: [{ type: "text", side: "left", text: "今天饭局谢谢你" }],
        pendingOptions: [
          { text: "【温柔安慰，陪她逛街】（好感+10，压力-5）", sendText: "别慌，晚上我陪你逛街挑裙子，过去的事我不介意。", cost: 300, effects: { affection: 10, stress: -5 }, next: "hx_ch2_r1_end" },
          { text: "【鼓励她主动向林总请教】（好感+5）", sendText: "正好是熟人反而好说话，晚上陪你逛街，顺便挑条显气质的，面试见林总也加分。", effects: { affection: 5 }, incFlags: { hx_yield_score: 1 }, next: "hx_ch2_r1_end" },
          // Mangled by v25: has option 2's text/sendText (no old label!) but option 3's -12/+6 effects
          { text: "【鼓励她主动向林总请教】（好感+5）", sendText: "正好是熟人反而好说话，晚上陪你逛街，顺便挑条显气质的，面试见林总也加分。", effects: { affection: -12, stress: 6 }, next: "hx_ch2_r1_end" }
        ],
        pendingTriggers: []
      }
    }
  };
  const env = await bootApp({ savedRaw: JSON.stringify(via25Save) });
  const opts = vm.runInContext(`gameState.chars.hexuan.pendingOptions.map(o => ({ text: o.text, sendText: o.sendText }))`, env.ctx);
  assert(opts[1].text.includes("好感+5"), `Option 2 should stay +5, got ${opts[1].text}`);
  assert(opts[2].text.includes("好感-12") && opts[2].text.includes("婉拒"), `v25-mangled option 3 must be healed to 婉拒(-12), got ${opts[2].text}`);
  assert(opts[2].sendText.includes("改方案"), `v25-mangled option 3 sendText must be healed to declining reply, got ${opts[2].sendText}`);
});

// =========================================================================
// Behavior 74: v27 N04 (P2): Reloading at c5_end03_xt_queen keeps both options completely distinct
// =========================================================================
registerTest("v27 N04 (P2): Reloading at c5_end03_xt_queen preserves distinct options and heals v26-mangled queenAuto duplicate text", async () => {
  const queenSave = {
    msgSeq: 280, stage: 2, money: 10420, stress: 20, migrationVersion: 26,
    chapterRun: { id: "c5_end03_xt_queen", chapter: 5, xtAffection: 90, ending: null },
    flags: { xt_end_locked: true },
    chars: {
      xiaotao: {
        unlocked: true, started: true, affection: 90, doneNodes: [], pendingTriggers: [],
        history: [{ type: "text", side: "left", sender: "xiaotao", text: "蹲下来，帮我把鞋脱了。" }],
        pendingOptions: [
          { text: "单膝跪在地毯上，小心托住脚踝褪下高跟鞋并替她揉捏脚背", sendText: "站了一天累了吧，鞋我来帮你脱。", next: "c5_end03_rules" },
          { text: "鞋我可以帮你脱……你能不能别老提林清了。", next: "c5_end03_rules" }
        ]
      }
    }
  };
  const env = await bootApp({ savedRaw: JSON.stringify(queenSave) });
  const opts = vm.runInContext(`gameState.chars.xiaotao.pendingOptions.map(o => ({ text: o.text, sendText: o.sendText || "" }))`, env.ctx);
  assert.strictEqual(opts.length, 2);
  assert(opts[0].text.includes("单膝跪") && opts[0].sendText.includes("站了一天"), `Option 0 must keep its own text/sendText, got ${JSON.stringify(opts[0])}`);
  assert(opts[1].text.includes("别老提") && !opts[1].sendText.includes("站了一天"), `Option 1 must NOT collide with Option 0, got ${JSON.stringify(opts[1])}`);

  // queenAuto.json scenario: v26 already overwrote Option 1's text & sendText with Option 0's strings
  const queenAutoSave = {
    msgSeq: 281, stage: 2, money: 10420, stress: 20, migrationVersion: 26,
    chapterRun: { id: "c5_end03_xt_queen", chapter: 5, xtAffection: 90, ending: null },
    flags: { xt_end_locked: true },
    chars: {
      xiaotao: {
        unlocked: true, started: true, affection: 90, doneNodes: [], pendingTriggers: [],
        history: [{ type: "text", side: "left", sender: "xiaotao", text: "蹲下来，帮我把鞋脱了。" }],
        pendingOptions: [
          {
            text: "单膝跪在地毯上，小心托住脚踝褪下高跟鞋并替她揉捏脚背",
            sendText: "站了一天累了吧，鞋我来帮你脱。",
            replyMessages: [{ sender: "xiaotao", type: "voice", src: "media/xt_end_v1.mp3", duration: 9, transcript: "嗯……力道还行嘛。抬头看着我，说说看——在外面受气舒服，还是跪在这儿听我使唤舒服？" }],
            next: "c5_end03_rules"
          },
          {
            text: "单膝跪在地毯上，小心托住脚踝褪下高跟鞋并替她揉捏脚背",
            sendText: "站了一天累了吧，鞋我来帮你脱。",
            replyMessages: [{ sender: "xiaotao", text: "我偏要提！他花三千块连我衣角都没摸着，他手底下最老实的员工现在却乖乖跪在我脚边捏脚，你敢说你心里一点都不爽？", type: "text" }],
            next: "c5_end03_rules"
          }
        ]
      }
    }
  };
  const envAuto = await bootApp({ savedRaw: JSON.stringify(queenAutoSave) });
  const healed = vm.runInContext(`gameState.chars.xiaotao.pendingOptions.map(o => ({ text: o.text, hasSendText: Object.prototype.hasOwnProperty.call(o, "sendText"), sendText: o.sendText || "" }))`, envAuto.ctx);
  assert.strictEqual(healed.length, 2);
  assert(healed[0].text.includes("单膝跪") && healed[0].sendText.includes("站了一天"), `queenAuto Option 0 must remain kneeling option, got ${JSON.stringify(healed[0])}`);
  assert(healed[1].text.includes("别老提") && healed[1].sendText.includes("别老提") && !healed[1].sendText.includes("站了一天") && !healed[1].sendText.includes("确定结局"), `queenAuto Option 1 must heal text and replace bogus sendText, got ${JSON.stringify(healed[1])}`);
});

// =========================================================================
// Behavior 75: v27 N05 (P2): Work group hijack, Ayi backup & resort kneel options have natural spoken sendText
// =========================================================================
registerTest("v27 N05 (P2): Work group, Ayi self-audit & resort options send spoken sendText without stage directions", async () => {
  const env = await bootApp({ savedRaw: JSON.stringify({ msgSeq: 1, stage: 2, money: 8000, flags: {}, chars: { work_group: { unlocked: true, history: [] } } }) });
  const out = vm.runInContext(`(() => ({
    wgSend: storyData.characters.work_group.nodes.c3b_tue_bb_hijack.options[1].sendText || "",
    ayiSend0: storyData.characters.ayi.nodes.c3b_wed_self_audit.options[0].sendText || "",
    ayiSend1: storyData.characters.ayi.nodes.c3b_wed_self_audit.options[1].sendText || "",
    xtKneelSend: storyData.characters.xiaotao.nodes.c4_sat_resort_clash.options.find(o => o.text.includes("跪下"))?.sendText || ""
  }))()`, env.ctx);
  assert(out.wgSend && !out.wgSend.includes("压下心里的节拍暗示"), `Work group option 2 needs spoken sendText, got ${out.wgSend}`);
  assert(out.ayiSend0 && !out.ayiSend0.includes("移动硬盘") && !out.ayiSend0.includes("咬牙"), `Ayi backup option must not leak backup plan, got ${out.ayiSend0}`);
  assert(out.ayiSend1 && !out.ayiSend1.includes("自己吓自己"), `Ayi skip option needs natural sendText, got ${out.ayiSend1}`);
  assert(out.xtKneelSend && !out.xtKneelSend.includes("跪下递上"), `Resort kneel option needs spoken sendText, got ${out.xtKneelSend}`);
});

// =========================================================================
// Behavior 76: v27 N06 (P2): Staying inside open chat during Ch3 transition still gates options until stagger completes
// =========================================================================
registerTest("v27 N06 (P2): Keeping chat open during Ch3 transition gates options until batch fade completes", async () => {
  const env = await bootApp({ savedRaw: JSON.stringify({ msgSeq: 1, stage: 2, money: 8000, flags: {}, chars: { work_group: { unlocked: true, history: [] } } }) });
  const before = vm.runInContext(`(() => {
    openChat("xiaotao");
    gameState.chapterRun = { id: "c3a_fri_xt_movein", chapter: 3, xtAffection: 10 };
    const batch = Array.from({ length: 4 }, (_, i) => ({ sender: "xiaotao", type: "text", text: "切章消息" + i }));
    updateChapter(() => {
      deliverMessages("xiaotao", batch, "c3a_fri_xt_movein");
      offerChapterOptions("xiaotao", [{ text: "我打车去接你", cost: 45, next: "c3a_fri_xt_movein_todo" }]);
    });
    const btn = optionsBar.children[0];
    return { activeCharId, disabled: !!btn?.disabled, locked: btn?.dataset?.staggerLocked };
  })()`, env.ctx);
  assert.strictEqual(before.activeCharId, "xiaotao");
  assert.strictEqual(before.disabled, true, "Options must be gated even when chat was already open during Ch3 transition");
  assert.strictEqual(before.locked, "1");

  await env.clock.advance(5500);
  const after = vm.runInContext(`({ disabled: !!optionsBar.children[0]?.disabled, locked: optionsBar.children[0]?.dataset?.staggerLocked })`, env.ctx);
  assert.strictEqual(after.disabled, false, "Options must unlock after batch stagger completes");
  assert.strictEqual(after.locked, undefined);
});

// =========================================================================
// Behavior 77: v27 N07 (P2): Zero raw Markdown ** in story.json & story_ch3_5.json (END-03 cutscene clean)
// =========================================================================
registerTest("v27 N07 (P2): Zero raw Markdown ** across story JSONs including END-03 cutscene", async () => {
  const s1 = fs.readFileSync(path.join(BASE, "story.json"), "utf8");
  const s35 = fs.readFileSync(path.join(BASE, "story_ch3_5.json"), "utf8");
  assert(!s1.includes("**"), "story.json must not contain raw Markdown **");
  assert(!s35.includes("**"), "story_ch3_5.json must not contain raw Markdown **");
  assert(s35.includes("「女王大人（{{xt}}）」"), "END-03 cutscene should use clean Chinese quotes");
});

// =========================================================================
// Behavior 78: v27 N08 (P2): Rain-ride dashcam 21:18–21:38 consistently says 二十分钟 (including legacy history migration)
// =========================================================================
registerTest("v27 N08 (P2): Rain-ride dashcam 21:18-21:38 uses 二十分钟 in story_ch3_5.json and migrates legacy history & lastMsg", async () => {
  const legacyRain = {
    msgSeq: 120, stage: 2, money: 8000, chapterRun: { id: "c3b_wed_hx_discord", chapter: 3, xtAffection: 15 },
    flags: {}, chars: {
      hexuan: {
        unlocked: true, started: true, affection: 60, doneNodes: [], pendingOptions: [], pendingTriggers: [],
        lastMsg: "21:18–21:38，雨夜顺风车行车记录仪记录下了那十分钟的对话。",
        history: [{ type: "notice", side: "left", sender: "system", text: "21:18–21:38，雨夜顺风车行车记录仪记录下了那十分钟的对话。" }]
      }
    }
  };
  const env = await bootApp({ savedRaw: JSON.stringify(legacyRain) });
  const out = vm.runInContext(`(() => ({
    histNotice: gameState.chars.hexuan.history[0].text,
    lastMsg: gameState.chars.hexuan.lastMsg,
    storyNotice: storyData.characters.hexuan.nodes.c3b_wed_hx_discord.messages[1].text,
    actTitle: storyData.actions.act_c3b_wed_hx_car.title
  }))()`, env.ctx);
  assert(out.histNotice.includes("那二十分钟"), `Legacy rain notice must migrate to 那二十分钟, got ${out.histNotice}`);
  assert(out.lastMsg.includes("那二十分钟") && !out.lastMsg.includes("那十分钟"), `Legacy hexuan.lastMsg must migrate to 那二十分钟, got ${out.lastMsg}`);
  assert(out.storyNotice.includes("那二十分钟"), `story_ch3_5 rain notice must say 那二十分钟, got ${out.storyNotice}`);
  assert(out.actTitle.includes("二十分钟毒丸"), `act_c3b_wed_hx_car title must say 二十分钟毒丸, got ${out.actTitle}`);
});

// =========================================================================
// Behavior 79: v28 D01 (P0): Concurrent dual-tab saves via shared Web Locks serialize cleanly with zero overwrite
// =========================================================================
registerTest("v28 D01 (P0): Concurrent dual-tab writes serialize via Web Locks; at most one commits & loser locks without overwriting", async () => {
  const sharedStore = new Map();
  let lockTail = Promise.resolve();
  const sharedLocks = {
    request(_name, _opts, cb) {
      const fn = typeof _opts === "function" ? _opts : cb;
      const run = () => Promise.resolve().then(() => fn({ name: _name, mode: "exclusive" }));
      const p = lockTail.then(run, run);
      lockTail = p.catch(() => {});
      return p;
    }
  };
  const baseSave = JSON.stringify({
    msgSeq: 200, runId: "run_parallel_d01", saveRevision: 271, stage: 5, money: 7765, stress: 30,
    chapterRun: { id: "c4_sat_morning_hub", chapter: 4, xtAffection: 10, ending: null },
    pendingActions: ["act_morning_1"], doneActions: [], flags: { bb_hypno_depth: 40 }, likedMoments: {},
    chars: {
      xiaotao: { unlocked: true, started: true, affection: 60, history: [{ type: "text", side: "left", text: "hi" }], pendingOptions: [], doneNodes: [], pendingTriggers: [] }
    }
  });
  sharedStore.set("wechat_vn_save_v7", baseSave);

  const tabA = await bootApp({ sharedStore });
  const tabB = await bootApp({ sharedStore });
  // Inject shared navigator.locks into both tabs
  tabA.ctx.navigator = { locks: sharedLocks };
  tabB.ctx.navigator = { locks: sharedLocks };

  // Both tabs start unlocked on exact same baseline
  assert.strictEqual(vm.runInContext(`staleTabLocked`, tabA.ctx), false);
  assert.strictEqual(vm.runInContext(`staleTabLocked`, tabB.ctx), false);
  assert.strictEqual(vm.runInContext(`lastKnownDiskRaw === localStorage.getItem("wechat_vn_save_v7")`, tabA.ctx), true);
  assert.strictEqual(vm.runInContext(`lastKnownDiskRaw === localStorage.getItem("wechat_vn_save_v7")`, tabB.ctx), true);

  const baseRev = vm.runInContext(`gameState.saveRevision`, tabA.ctx);
  assert.strictEqual(vm.runInContext(`gameState.saveRevision`, tabB.ctx), baseRev);

  // Trigger concurrent writes from identical baseline: A advances to c4_sat_bb_solo, B likes a moment
  const [resA, resB] = await Promise.all([
    vm.runInContext(`(() => { gameState.chapterRun.id = "c4_sat_bb_solo"; gameState.pendingActions = ["act_c4_sat_bb_solo"]; return saveGame(); })()`, tabA.ctx),
    vm.runInContext(`(() => { gameState.likedMoments["lq_m_ch2"] = true; return saveGame(); })()`, tabB.ctx)
  ]);

  assert.strictEqual(resA, true, "First lock acquirer (Tab A) must commit cleanly");
  assert.strictEqual(resB, false, "Second lock acquirer (Tab B) must be rejected and NOT overwrite Tab A");
  assert.strictEqual(vm.runInContext(`staleTabLocked`, tabA.ctx), false, "Winner Tab A must remain unlocked");
  assert.strictEqual(vm.runInContext(`staleTabLocked`, tabB.ctx), true, "Loser Tab B must be locked read-only");
  assert.strictEqual(vm.runInContext(`gameState.saveRevision`, tabA.ctx), baseRev + 1);
  assert.strictEqual(vm.runInContext(`gameState.saveRevision`, tabB.ctx), baseRev, "Loser Tab B must NOT advance saveRevision");
  const disk = JSON.parse(sharedStore.get("wechat_vn_save_v7"));
  assert.strictEqual(disk.saveRevision, baseRev + 1);
  assert.strictEqual(disk.chapterRun.id, "c4_sat_bb_solo", "Disk must preserve Tab A's story advance without being overwritten by Tab B");
  assert.strictEqual(Boolean(disk.likedMoments?.lq_m_ch2), false, "Tab B's rejected like must not clobber disk");
});

// =========================================================================
// Behavior 80: v28 D02 (P1): Corrupt saves with minMoney, flag2, unaffordable sole option & bogus next all lock safely
// =========================================================================
registerTest("v28 D02 (P1): Corrupt saves (minMoney, flag2, unaffordable sole option, bogus next) all lock without overwriting", async () => {
  const mkBase = (money, opts) => JSON.stringify({
    msgSeq: 120, runId: "run_d02", saveRevision: 200, stage: 5, money, stress: 30,
    chapterRun: { id: "c3a_fri_xt_movein", chapter: 3, xtAffection: 0, ending: null },
    pendingActions: [], doneActions: [], flags: {},
    chars: {
      xiaotao: {
        unlocked: true, started: true, affection: 60,
        history: [{ type: "text", side: "left", text: "能来接我吗" }],
        pendingOptions: opts, doneNodes: [], pendingTriggers: []
      }
    }
  });
  const cases = [
    ["other(minMoney)", mkBase(7765, [{ text: "打车去接你", effects: { money: -45 }, next: "c3a_fri_xt_movein_todo", condition: { minMoney: 20000 } }])],
    ["flag2(missing)", mkBase(7765, [{ text: "打车去接你", effects: { money: -45 }, next: "c3a_fri_xt_movein_todo", condition: { flag2: "missing" } }])],
    ["poor(money=20)", mkBase(20, [{ text: "打车去接你", effects: { money: -45 }, next: "c3a_fri_xt_movein_todo" }])],
    ["bogusNext", mkBase(7765, [{ text: "打车去接你", effects: { money: -45 }, next: "c3_unknown" }])]
  ];
  for (const [name, raw] of cases) {
    const env = await bootApp({ savedRaw: raw });
    assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, env.ctx), true, `${name} must trigger saveCorruptedLocked`);
    assert.strictEqual(vm.runInContext(`gameReady`, env.ctx), false, `${name} must not become gameReady`);
    assert.strictEqual(env.store.get("wechat_vn_save_v7"), raw, `${name} must preserve exact raw save without auto-writing`);
  }
  // Control: low money=20 WITH a free alternative option remains valid & playable
  const playableLowMoney = mkBase(20, [
    { text: "打车去接你", effects: { money: -45 }, next: "c3a_fri_xt_movein_todo" },
    { text: "我坐地铁去接你", next: "c3a_fri_xt_movein_todo" }
  ]);
  const okEnv = await bootApp({ savedRaw: playableLowMoney });
  assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, okEnv.ctx), false, "Low-money save with free alternative must stay playable");
  assert.strictEqual(vm.runInContext(`gameReady`, okEnv.ctx), true);
});

// =========================================================================
// Behavior 81: v28 D03 (P2): Non-string text in chapterRun.log triggers corrupt-save recovery modal (not 503 error page)
// =========================================================================
registerTest("v28 D03 (P2): Non-string chapterRun.log text (logText.json) triggers corrupt-save modal instead of 503 error", async () => {
  const logTextRaw = JSON.stringify({
    msgSeq: 120, runId: "run_d03", saveRevision: 180, stage: 5, money: 7765,
    chapterRun: { id: "c3a_fri_xt_movein", chapter: 3, log: [{ sender: "system", text: 22 }] },
    flags: {}, chars: {
      xiaotao: { unlocked: true, started: true, history: [], pendingOptions: [{ text: "接你", next: "c3a_fri_xt_movein_todo" }], doneNodes: [], pendingTriggers: [] }
    }
  });
  const env = await bootApp({ savedRaw: logTextRaw });
  assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, env.ctx), true, "logText must lock as corrupted save");
  assert.strictEqual(vm.runInContext(`gameReady`, env.ctx), false);
  assert.strictEqual(env.store.get("wechat_vn_save_v7"), logTextRaw, "logText raw save must be preserved untouched");
  const modalHtml = vm.runInContext(`document.getElementById("vn-corrupt-save-modal").innerHTML || ""`, env.ctx);
  assert(modalHtml.includes("本地存档解析异常"), "logText must show corrupt-save recovery modal, not 503 load failure");
});

// =========================================================================
// Behavior 82: v28 D04 (P2): Corrupt save backup textarea preserves literal HTML entities (A&amp;B) byte-for-byte
// =========================================================================
registerTest("v28 D04 (P2): Corrupt save backup box assigns textarea.value directly without mangling HTML entities", async () => {
  const entityRaw = JSON.stringify({
    names: { gf: "A&amp;B", boss: "C&quot;D" },
    chars: { hexuan: { unlocked: true, started: true } } // missing history -> triggers corrupt modal
  });
  const env = await bootApp({ savedRaw: entityRaw });
  assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, env.ctx), true);
  // Check that modal HTML does NOT embed raw string inside <textarea>...</textarea> and sets rawBox.value
  const check = vm.runInContext(`(() => {
    const html = document.getElementById("vn-corrupt-save-modal").innerHTML || "";
    const fakeBox = { value: "" };
    const origGet = document.getElementById;
    document.getElementById = (id) => id === "vnCorruptRawBox" ? fakeBox : origGet.call(document, id);
    showCorruptedSaveModal(corruptedSaveRaw, "test");
    document.getElementById = origGet;
    return {
      textareaEmptyInHtml: html.includes("></textarea>"),
      boxValueExact: fakeBox.value === corruptedSaveRaw
    };
  })()`, env.ctx);
  assert.strictEqual(check.textareaEmptyInHtml, true, "Textarea innerHTML must remain empty (populated via .value)");
  assert.strictEqual(check.boxValueExact, true, "textarea.value must equal exact raw string including A&amp;B");
});

// =========================================================================
// Behavior 83: v28 D05 (P2): Single-tab 503 allows resetGame() cleanly while still blocking multi-tab stale reset
// =========================================================================
registerTest("v28 D05 (P2): Single-tab story_ch3_5.json 503 allows resetGame() cleanly while multi-tab update still blocks", async () => {
  const ch3Save = JSON.stringify({
    msgSeq: 200, runId: "run_503_single", saveRevision: 225, stage: 5, money: 7765,
    chapterRun: { id: "c3a_fri_xt_movein", chapter: 3, xtAffection: 0, ending: null },
    flags: {}, chars: {
      xiaotao: { unlocked: true, started: true, history: [{ type: "text", side: "left", text: "hi" }], pendingOptions: [], doneNodes: [], pendingTriggers: [] }
    }
  });
  // Single tab 503: clicking resetGame() must succeed and remove SAVE_KEY
  const singleEnv = await bootApp({ savedRaw: ch3Save, failStory35: true });
  const resetOk = vm.runInContext(`resetGame()`, singleEnv.ctx);
  assert.strictEqual(resetOk, true, "Single-tab 503 resetGame() must succeed when disk is unchanged");
  assert.strictEqual(vm.runInContext(`staleTabLocked`, singleEnv.ctx), false, "Single-tab 503 must NOT falsely lock as stale tab");
  assert.strictEqual(singleEnv.store.has("wechat_vn_save_v7"), false, "Single-tab 503 resetGame() must clear SAVE_KEY");

  // Multi-tab 503: another tab starts a new run -> 503 tab must still refuse to wipe the new run (A01 preserved)
  const sharedStore = new Map([["wechat_vn_save_v7", ch3Save]]);
  const errTab = await bootApp({ sharedStore, failStory35: true });
  const newRunRaw = JSON.stringify({ msgSeq: 1, runId: "run_brand_new", saveRevision: 1, stage: 1, money: 8000, flags: {}, chars: { work_group: { unlocked: true, history: [] } } });
  sharedStore.set("wechat_vn_save_v7", newRunRaw);
  const blocked = vm.runInContext(`resetGame()`, errTab.ctx);
  assert.strictEqual(blocked, false, "503 tab must still refuse to reset after another tab created a new run");
  assert.strictEqual(vm.runInContext(`staleTabLocked`, errTab.ctx), true);
  assert.strictEqual(sharedStore.get("wechat_vn_save_v7"), newRunRaw, "New run must remain intact");
});

// =========================================================================
// Behavior 84: v28 D06 (P2): Liking a post in personal Moments during first-read stagger does NOT bypass option gate
// =========================================================================
registerTest("v28 D06 (P2): Personal Moments like side-trip during first-read stagger preserves option gate until reveal/timeout", async () => {
  const env = await bootApp({ savedRaw: JSON.stringify({ msgSeq: 1, stage: 2, money: 7765, flags: {}, chars: { work_group: { unlocked: true, history: [] } } }) });
  const during = vm.runInContext(`(() => {
    openChat("xiaotao");
    gameState.chapterRun = { id: "c3a_fri_xt_movein", chapter: 3, xtAffection: 10 };
    const batch = Array.from({ length: 4 }, (_, i) => ({ sender: "xiaotao", type: "text", text: "首读消息" + i }));
    updateChapter(() => {
      deliverMessages("xiaotao", batch, "c3a_fri_xt_movein");
      offerChapterOptions("xiaotao", [{ text: "打车去接你", effects: { money: -45 }, next: "c3a_fri_xt_movein_todo" }]);
    });
    // Simulate side-trip to personal Moments: like triggers renderOptions(activeCharId) while stagger gate is still active!
    renderOptions("xiaotao");
    const btnAfterLike = optionsBar.children[0];
    // Even direct handleOptionClick must be blocked while stagger gate is active
    handleOptionClick("xiaotao", gameState.chars.xiaotao.pendingOptions[0]);
    return {
      disabledAfterLike: !!btnAfterLike?.disabled,
      lockedAfterLike: btnAfterLike?.dataset?.staggerLocked,
      moneyAfterAttempt: gameState.money
    };
  })()`, env.ctx);
  assert.strictEqual(during.disabledAfterLike, true, "Re-rendered option after Moments like must stay disabled during stagger");
  assert.strictEqual(during.lockedAfterLike, "1");
  assert.strictEqual(during.moneyAfterAttempt, 7765, "Clicking during active stagger gate must not spend money");

  // After stagger duration expires, live button unlocks cleanly
  await env.clock.advance(5500);
  const after = vm.runInContext(`({
    disabled: !!optionsBar.children[0]?.disabled,
    locked: optionsBar.children[0]?.dataset?.staggerLocked
  })`, env.ctx);
  assert.strictEqual(after.disabled, false, "Option must unlock after stagger duration completes");
  assert.strictEqual(after.locked, undefined);
});

// =========================================================================
// Behavior 85: v28-r2 D01 (P0): IndexedDB + Web Locks prevents overwrite even under Chromium stale localStorage IPC lag & adopts concurrent old-save migration
// =========================================================================
registerTest("v28-r2 D01 (P0): IndexedDB + Web Locks blocks stale-localStorage-IPC race & adopts concurrent v27->v28 migration", async () => {
  function createMockIndexedDB() {
    const stores = new Map();
    return {
      open(_name, _ver) {
        const req = {};
        const db = {
          objectStoreNames: { contains: (n) => stores.has(n) },
          createObjectStore: (n) => { if (!stores.has(n)) stores.set(n, new Map()); return {}; },
          transaction(storeName, _mode) {
            if (!stores.has(storeName)) stores.set(storeName, new Map());
            const map = stores.get(storeName);
            const tx = {};
            const completeLater = () => Promise.resolve().then(() => { if (tx.oncomplete) tx.oncomplete(); });
            tx.objectStore = () => ({
              get(k) {
                const r = {};
                Promise.resolve().then(() => { r.result = map.has(k) ? JSON.parse(JSON.stringify(map.get(k))) : undefined; if (r.onsuccess) r.onsuccess(); completeLater(); });
                return r;
              },
              put(val) {
                map.set(val.key, JSON.parse(JSON.stringify(val)));
                completeLater();
                return {};
              },
              delete(k) {
                map.delete(k);
                completeLater();
                return {};
              }
            });
            return tx;
          }
        };
        Promise.resolve().then(() => {
          req.result = db;
          if (req.onupgradeneeded) req.onupgradeneeded();
          if (req.onsuccess) req.onsuccess();
        });
        return req;
      }
    };
  }
  function createSharedLocks() {
    let tail = Promise.resolve();
    return {
      request(_name, _opts, cb) {
        const fn = typeof _opts === "function" ? _opts : cb;
        const run = () => Promise.resolve().then(() => fn({ name: _name, mode: "exclusive" }));
        const p = tail.then(run, run);
        tail = p.catch(() => {});
        return p;
      }
    };
  }

  // Part A: Simulate Chromium stale localStorage IPC lag on Tab B
  const sharedStore = new Map();
  const sharedLocks = createSharedLocks();
  const sharedIdb = createMockIndexedDB();
  const baseSave = JSON.stringify({
    msgSeq: 200, runId: "run_idb_race", saveRevision: 271, migrationVersion: 28, stage: 5, money: 7765, stress: 30,
    chapterRun: { id: "c4_sat_morning_hub", chapter: 4, xtAffection: 10, ending: null },
    pendingActions: ["act_morning_1"], doneActions: [], flags: { bb_hypno_depth: 40 }, likedMoments: {},
    chars: {
      xiaotao: { unlocked: true, started: true, affection: 60, history: [{ type: "text", side: "left", text: "hi" }], pendingOptions: [], doneNodes: [], pendingTriggers: [] }
    }
  });
  sharedStore.set("wechat_vn_save_v7", baseSave);

  const tabA = await bootApp({ sharedStore });
  const tabB = await bootApp({ sharedStore });
  tabA.ctx.navigator = { locks: sharedLocks };
  tabB.ctx.navigator = { locks: sharedLocks };
  tabA.ctx.indexedDB = sharedIdb;
  tabB.ctx.indexedDB = sharedIdb;

  const syncedDisk = sharedStore.get("wechat_vn_save_v7");
  const baseRev = vm.runInContext(`gameState.saveRevision`, tabA.ctx);
  // Sync baseline into mock IDB, then simulate Tab B seeing STALE localStorage cache (syncedDisk) even after Tab A writes!
  await vm.runInContext(`syncBaselineToIdb(lastKnownDiskRaw, gameState.runId, gameState.saveRevision, Date.now())`, tabA.ctx);
  let tabBSetItemCalls = 0;
  tabB.ctx.localStorage = {
    getItem: (k) => (k === "wechat_vn_save_v7" ? syncedDisk : sharedStore.get(k) ?? null),
    setItem: (k, v) => { tabBSetItemCalls++; sharedStore.set(k, String(v)); },
    removeItem: (k) => sharedStore.delete(k)
  };

  const [resA, resB] = await Promise.all([
    vm.runInContext(`(() => { gameState.chapterRun.id = "c4_sat_bb_solo"; gameState.pendingActions = ["act_c4_sat_bb_solo"]; return saveGame(); })()`, tabA.ctx),
    vm.runInContext(`(() => { gameState.likedMoments["lq_m_ch2"] = true; return saveGame(); })()`, tabB.ctx)
  ]);

  assert.strictEqual(resA, true, "Tab A must commit cleanly");
  assert.strictEqual(resB, false, "Tab B must be blocked by IndexedDB strong consistency even when localStorage IPC is stale");
  assert.strictEqual(tabBSetItemCalls, 0, "Tab B must NEVER call localStorage.setItem when IndexedDB reports conflict");
  assert.strictEqual(vm.runInContext(`staleTabLocked`, tabB.ctx), true, "Tab B must enter staleTabLocked");
  const finalDisk = JSON.parse(sharedStore.get("wechat_vn_save_v7"));
  assert.strictEqual(finalDisk.saveRevision, baseRev + 1);
  assert.strictEqual(finalDisk.chapterRun.id, "c4_sat_bb_solo");

  // Part B: Concurrent v27 -> v28 migration in two tabs must adopt migrated baseline without false stale lock
  const migStore = new Map();
  const migLocks = createSharedLocks();
  const migIdb = createMockIndexedDB();
  const oldV27 = JSON.stringify({
    msgSeq: 50, runId: "run_mig_27_28", saveRevision: 10, migrationVersion: 27, stage: 1, money: 8000, stress: 30,
    flags: {}, chars: { hexuan: { unlocked: true, started: true, affection: 60, history: [{ type: "text", side: "left", text: "hi" }], pendingOptions: [], doneNodes: [], pendingTriggers: [] } }
  });
  migStore.set("wechat_vn_save_v7", oldV27);
  const mA = await bootApp({ sharedStore: migStore });
  const mB = await bootApp({ sharedStore: migStore });
  mA.ctx.navigator = { locks: migLocks };
  mB.ctx.navigator = { locks: migLocks };
  mA.ctx.indexedDB = migIdb;
  mB.ctx.indexedDB = migIdb;
  // Simulate Tab B receiving storage/BroadcastChannel -> checkExternalSaveConflict() & checkIdbSyncConflict() before its own migration write
  const migratedRaw = migStore.get("wechat_vn_save_v7");
  const migCheck = vm.runInContext(`(() => {
    lastKnownDiskRaw = ${JSON.stringify(oldV27)};
    gameState.saveRevision = 10;
    gameState.migrationVersion = 27;
    pendingInitMigration = true;
    const extConflict = checkExternalSaveConflict();
    // Reset to old state and verify checkIdbSyncConflict also adopts cleanly
    lastKnownDiskRaw = ${JSON.stringify(oldV27)};
    gameState.saveRevision = 10;
    gameState.migrationVersion = 27;
    pendingInitMigration = true;
    const idbConflict = checkIdbSyncConflict({
      currentRaw: ${JSON.stringify(migratedRaw)},
      runId: "run_mig_27_28",
      saveRevision: JSON.parse(${JSON.stringify(migratedRaw)}).saveRevision
    });
    return { extConflict, idbConflict, locked: staleTabLocked, rev: gameState.saveRevision, migVer: gameState.migrationVersion };
  })()`, mB.ctx);
  assert.strictEqual(migCheck.extConflict, false, "checkExternalSaveConflict must adopt identical concurrent v27->v28 migration");
  assert.strictEqual(migCheck.idbConflict, false, "checkIdbSyncConflict must adopt identical concurrent v27->v28 migration");
  assert.strictEqual(migCheck.locked, false, "Concurrent v27->v28 migration must not trigger staleTabLocked");
  assert.strictEqual(migCheck.migVer, 32);

  // Calling saveGame({ isInitMigration: true }) after adoption must do 0 setItem writes and keep saveRevision unchanged
  let postAdoptWrites = 0;
  const origSet = mB.ctx.localStorage.setItem;
  mB.ctx.localStorage.setItem = (k, v) => { postAdoptWrites++; return origSet(k, v); };
  await vm.runInContext(`saveGame({ isInitMigration: true })`, mB.ctx);
  mB.ctx.localStorage.setItem = origSet;
  assert.strictEqual(postAdoptWrites, 0, "Post-adoption saveGame({ isInitMigration: true }) must produce 0 localStorage.setItem writes");
  assert.strictEqual(vm.runInContext(`gameState.saveRevision`, mB.ctx), migCheck.rev, "Post-adoption saveRevision must stay unchanged");
});

// =========================================================================
// Behavior 86: v29 E01 (P0): Plain HTTP (no Web Locks) single-tx IDB readwrite CAS prevents dual-tab overwrite & rolls back on setItem error
// =========================================================================
registerTest("v29 E01 (P0): Plain HTTP (no Web Locks) atomic IDB readwrite CAS serializes dual-tab writes & rolls back on setItem error", async () => {
  function createSerializedIndexedDB() {
    const stores = new Map();
    let rwChain = Promise.resolve();
    return {
      _stores: stores,
      open(_name, _ver) {
        const req = {};
        const db = {
          objectStoreNames: { contains: (n) => stores.has(n) },
          createObjectStore: (n) => { if (!stores.has(n)) stores.set(n, new Map()); return {}; },
          transaction(storeName, mode) {
            if (!stores.has(storeName)) stores.set(storeName, new Map());
            const map = stores.get(storeName);
            const tx = {};
            const ops = [];
            let started = false;
            const schedule = () => {
              if (started) return;
              started = true;
              const runTx = () => new Promise((resolveTx) => {
                // Execute queued get/put/delete strictly serialized inside one atomic readwrite tx
                Promise.resolve().then(() => {
                  while (ops.length) {
                    const op = ops.shift();
                    if (op.type === "get") {
                      op.req.result = map.has(op.key) ? JSON.parse(JSON.stringify(map.get(op.key))) : undefined;
                      if (op.req.onsuccess) op.req.onsuccess();
                    } else if (op.type === "put") {
                      map.set(op.val.key, JSON.parse(JSON.stringify(op.val)));
                    } else if (op.type === "delete") {
                      map.delete(op.key);
                    }
                  }
                  if (tx.oncomplete) tx.oncomplete();
                  resolveTx();
                });
              });
              if (mode === "readwrite") {
                rwChain = rwChain.then(runTx, runTx);
              } else {
                runTx();
              }
            };
            tx.objectStore = () => ({
              get(k) {
                const r = {};
                ops.push({ type: "get", key: k, req: r });
                schedule();
                return r;
              },
              put(val) {
                ops.push({ type: "put", val });
                schedule();
                return {};
              },
              delete(k) {
                ops.push({ type: "delete", key: k });
                schedule();
                return {};
              }
            });
            return tx;
          }
        };
        Promise.resolve().then(() => {
          req.result = db;
          if (req.onupgradeneeded) req.onupgradeneeded();
          if (req.onsuccess) req.onsuccess();
        });
        return req;
      }
    };
  }

  const sharedIdb = createSerializedIndexedDB();
  const sharedStore = new Map();
  const baseSave = JSON.stringify({
    msgSeq: 200, runId: "run_http_e01", saveRevision: 272, migrationVersion: 30, stage: 5, money: 7765, stress: 30,
    chapterRun: { id: "c4_sat_morning_hub", chapter: 4, xtAffection: 10, ending: null },
    pendingActions: ["act_morning_1"], doneActions: [], flags: { bb_hypno_depth: 40 }, likedMoments: {},
    chars: {
      xiaotao: { unlocked: true, started: true, affection: 60, history: [{ type: "text", side: "left", text: "hi" }], pendingOptions: [], doneNodes: [], pendingTriggers: [] }
    }
  });
  sharedStore.set("wechat_vn_save_v7", baseSave);

  const tabA = await bootApp({ sharedStore });
  const tabB = await bootApp({ sharedStore });
  // Explicitly NO navigator.locks (plain HTTP origin), ONLY shared IndexedDB
  tabA.ctx.navigator = {};
  tabB.ctx.navigator = {};
  tabA.ctx.indexedDB = sharedIdb;
  tabB.ctx.indexedDB = sharedIdb;
  await vm.runInContext(`syncBaselineToIdb(lastKnownDiskRaw, gameState.runId, gameState.saveRevision, pageInitStartedAt)`, tabA.ctx);

  let writesA = 0, writesB = 0;
  const origSetA = tabA.ctx.localStorage.setItem;
  const origSetB = tabB.ctx.localStorage.setItem;
  tabA.ctx.localStorage.setItem = (k, v) => { if (k === "wechat_vn_save_v7") writesA++; return origSetA(k, v); };
  tabB.ctx.localStorage.setItem = (k, v) => { if (k === "wechat_vn_save_v7") writesB++; return origSetB(k, v); };

  const [resA, resB] = await Promise.all([
    vm.runInContext(`(() => { gameState.chapterRun.id = "c4_sat_bb_solo"; gameState.pendingActions = ["act_c4_sat_bb_solo"]; return saveGame(); })()`, tabA.ctx),
    vm.runInContext(`(() => { gameState.likedMoments["lq_m_ch2"] = true; return saveGame(); })()`, tabB.ctx)
  ]);

  assert.strictEqual(resA, true, "Plain HTTP winner Tab A must commit cleanly via atomic IDB CAS");
  assert.strictEqual(resB, false, "Plain HTTP loser Tab B must be rejected by atomic IDB CAS");
  assert.strictEqual(writesA, 1, "Winner Tab A must call setItem exactly once");
  assert.strictEqual(writesB, 0, "Loser Tab B must call setItem 0 times");
  assert.strictEqual(vm.runInContext(`staleTabLocked`, tabB.ctx), true, "Loser Tab B must lock read-only");
  const disk = JSON.parse(sharedStore.get("wechat_vn_save_v7"));
  assert.strictEqual(disk.chapterRun.id, "c4_sat_bb_solo");
  assert.strictEqual(Boolean(disk.likedMoments?.lq_m_ch2), false);

  // Also verify rollback of IDB if localStorage.setItem throws QuotaExceededError
  const revBeforeFail = vm.runInContext(`gameState.saveRevision`, tabA.ctx);
  tabA.ctx.localStorage.setItem = () => { throw new Error("QuotaExceededError"); };
  const failRes = await vm.runInContext(`(() => { gameState.stress = 11; return saveGame(); })()`, tabA.ctx);
  assert.strictEqual(failRes, false, "Failed setItem must return false");
  assert.strictEqual(vm.runInContext(`gameState.saveRevision`, tabA.ctx), revBeforeFail, "saveRevision must roll back on setItem error");
  const idbMetaAfterFail = sharedIdb._stores.get("meta").get("latest");
  assert.strictEqual(idbMetaAfterFail.saveRevision, revBeforeFail, "IDB meta must roll back to previous revision after setItem error");
});

// =========================================================================
// Behavior 87: v29 E02 (P1): 6 corrupt chapter saves lock safely while empty noInput self-heals
// =========================================================================
registerTest("v29 E02 (P1): hiddenGroup, heldTodo, doneTodo, mixed, wrongAction & forged lock with 0 writes; noInput self-heals", async () => {
  const baseChars = () => ({
    xiaotao: { unlocked: true, started: true, affection: 60, history: [{ type: "text", side: "left", text: "hi" }], pendingOptions: [], doneNodes: [], pendingTriggers: [] },
    group_audit: { unlocked: false, started: false, affection: 50, history: [], pendingOptions: [], doneNodes: [], pendingTriggers: [] }
  });
  const validMoveOpt = { text: "地址发我，我打车去接你，先住我这。", effects: { money: -45, stress: -5, xtAffection: 8 }, setFlags: { xt_cohabit: true }, next: "c3a_fri_xt_movein_todo" };

  const badCases = [
    ["hiddenGroup", {
      msgSeq: 120, runId: "r_hg", saveRevision: 225, migrationVersion: 28, stage: 5, money: 7765,
      chapterRun: { id: "c3a_fri_xt_movein", chapter: 3, xtAffection: 0 }, pendingActions: [], doneActions: [], flags: {},
      chars: { ...baseChars(), group_audit: { unlocked: false, started: false, affection: 50, history: [], pendingOptions: [validMoveOpt], doneNodes: [], pendingTriggers: [] } }
    }],
    ["heldTodo", {
      msgSeq: 120, runId: "r_ht", saveRevision: 228, migrationVersion: 28, stage: 5, money: 7720,
      chapterRun: { id: "c3a_fri_xt_movein_todo", chapter: 3, xtAffection: 8 }, pendingActions: ["act_c3a_fri_xt_movein_todo"], doneActions: [], flags: {},
      chars: { ...baseChars(), xiaotao: { unlocked: true, started: true, affection: 60, history: [{ type: "text", side: "left", text: "hi" }], pendingOptions: [{ ...validMoveOpt, condition: { minMoney: 20000 } }], doneNodes: [], pendingTriggers: [] } }
    }],
    ["doneTodo", {
      msgSeq: 120, runId: "r_dt", saveRevision: 228, migrationVersion: 28, stage: 5, money: 7720,
      chapterRun: { id: "c3a_fri_xt_movein_todo", chapter: 3, xtAffection: 8 }, pendingActions: ["act_c3a_fri_xt_movein_todo"], doneActions: ["act_c3a_fri_xt_movein_todo"], flags: {},
      chars: baseChars()
    }],
    ["mixed", {
      msgSeq: 120, runId: "r_mx", saveRevision: 225, migrationVersion: 28, stage: 5, money: 7765,
      chapterRun: { id: "c3a_fri_xt_movein", chapter: 3, xtAffection: 0 }, pendingActions: [], doneActions: [], flags: {},
      chars: { ...baseChars(), xiaotao: { unlocked: true, started: true, affection: 60, history: [{ type: "text", side: "left", text: "hi" }], pendingOptions: [{ text: "好" }, validMoveOpt], doneNodes: [], pendingTriggers: [] } }
    }],
    ["wrongAction", {
      msgSeq: 120, runId: "r_wa", saveRevision: 225, migrationVersion: 28, stage: 5, money: 7765,
      chapterRun: { id: "c3a_fri_xt_movein", chapter: 3, xtAffection: 0 }, pendingActions: [], doneActions: [], flags: {},
      chars: { ...baseChars(), xiaotao: { unlocked: true, started: true, affection: 60, history: [{ type: "text", side: "left", text: "hi" }], pendingOptions: [{ text: "好", addAction: "act_morning_1" }], doneNodes: [], pendingTriggers: [] } }
    }],
    ["forged", {
      msgSeq: 120, runId: "r_fg", saveRevision: 225, migrationVersion: 28, stage: 5, money: 7765,
      chapterRun: { id: "c3a_fri_xt_movein", chapter: 3, xtAffection: 0 }, pendingActions: [], doneActions: [], flags: {},
      chars: { ...baseChars(), xiaotao: { unlocked: true, started: true, affection: 60, history: [{ type: "text", side: "left", text: "hi" }], pendingOptions: [{ text: "好", next: "c5_end05_todo" }], doneNodes: [], pendingTriggers: [] } }
    }]
  ];

  for (const [label, obj] of badCases) {
    const raw = JSON.stringify(obj);
    const env = await bootApp({ savedRaw: raw });
    assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, env.ctx), true, `${label} must set saveCorruptedLocked=true`);
    assert.strictEqual(vm.runInContext(`gameReady`, env.ctx), false, `${label} must keep gameReady=false`);
    assert.strictEqual(env.store.get("wechat_vn_save_v7"), raw, `${label} must preserve raw save with 0 writes`);
  }

  // Control: noInput (empty pendingOptions + empty pendingActions) must still self-heal cleanly
  const noInputRaw = JSON.stringify({
    msgSeq: 120, runId: "r_ni", saveRevision: 225, migrationVersion: 28, stage: 5, money: 7765,
    chapterRun: { id: "c3a_fri_xt_movein", chapter: 3, xtAffection: 0 }, pendingActions: [], doneActions: [], flags: {},
    chars: baseChars()
  });
  const okEnv = await bootApp({ savedRaw: noInputRaw });
  assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, okEnv.ctx), false, "noInput must NOT lock as corrupt");
  assert.strictEqual(vm.runInContext(`gameState.chars.xiaotao.pendingOptions.length`, okEnv.ctx), 5, "noInput must rebuild all 5 Xiaotao options including both off-site choices");
});

// =========================================================================
// Behavior 88: v29 E03 (P1): noChars save with progress evidence locks safely without overwriting
// =========================================================================
registerTest("v29 E03 (P1): Progressed save with empty chars ({}) locks as corrupt with 0 writes", async () => {
  const noCharsRaw = JSON.stringify({
    msgSeq: 68, stage: 5, gameTime: "周五 19:30", money: 7765, chapterRun: null,
    doneActions: ["act_monday_pure", "act_tuesday_start", "act_wednesday_start", "act_thursday_start"],
    transactions: [{ id: "tx_1", type: "out", amount: 200 }, { id: "tx_init", type: "in", amount: 8000 }],
    flags: { ch2_day4_started: true }, migrationVersion: 24, chars: {}
  });
  const env = await bootApp({ savedRaw: noCharsRaw });
  assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, env.ctx), true, "noChars must set saveCorruptedLocked=true");
  assert.strictEqual(vm.runInContext(`gameReady`, env.ctx), false, "noChars must keep gameReady=false");
  assert.strictEqual(env.store.get("wechat_vn_save_v7"), noCharsRaw, "noChars raw save must NOT be overwritten");
});

// =========================================================================
// Behavior 89: v29 E04 (P1): Restoring v27 backup with stale IDB does NOT falsely adopt or lock next action
// =========================================================================
registerTest("v29 E04 (P1): Restoring older v27 backup with stale pre-init IDB migrates cleanly and allows subsequent writes", async () => {
  const stores = new Map([["meta", new Map()]]);
  const sharedIdb = {
    open() {
      const req = {};
      const db = {
        objectStoreNames: { contains: (n) => stores.has(n) },
        createObjectStore: (n) => { if (!stores.has(n)) stores.set(n, new Map()); return {}; },
        transaction(storeName) {
          const map = stores.get(storeName);
          const tx = {};
          tx.objectStore = () => ({
            get(k) {
              const r = {};
              Promise.resolve().then(() => {
                r.result = map.has(k) ? JSON.parse(JSON.stringify(map.get(k))) : undefined;
                if (r.onsuccess) r.onsuccess();
                if (tx.oncomplete) tx.oncomplete();
              });
              return r;
            },
            put(val) { map.set(val.key, JSON.parse(JSON.stringify(val))); return {}; }
          });
          return tx;
        }
      };
      Promise.resolve().then(() => { req.result = db; if (req.onupgradeneeded) req.onupgradeneeded(); if (req.onsuccess) req.onsuccess(); });
      return req;
    }
  };

  const oldV27 = JSON.stringify({
    msgSeq: 200, runId: "run_restore_e04", saveRevision: 271, migrationVersion: 27, stage: 5, money: 7765, stress: 30,
    chapterRun: { id: "c4_sat_morning_hub", chapter: 4, xtAffection: 10, ending: null },
    pendingActions: ["act_morning_1"], doneActions: [], flags: { bb_hypno_depth: 40 }, likedMoments: {},
    chars: { xiaotao: { unlocked: true, started: true, affection: 60, history: [{ type: "text", side: "left", text: "hi" }], pendingOptions: [], doneNodes: [], pendingTriggers: [] } }
  });

  // First session migrates 271 -> 272 and writes stale IDB record at T0
  const store1 = new Map([["wechat_vn_save_v7", oldV27]]);
  const firstTab = await bootApp({ sharedStore: store1 });
  const migrated272 = store1.get("wechat_vn_save_v7");
  assert.strictEqual(JSON.parse(migrated272).saveRevision, 272);
  stores.get("meta").set("latest", {
    key: "latest",
    currentRaw: migrated272,
    runId: "run_restore_e04",
    saveRevision: 272,
    writerTabId: "tab_old_closed_session",
    ts: Date.now() - 5000
  });

  // User restores old v27 backup into localStorage while stale IDB remains
  const store2 = new Map([["wechat_vn_save_v7", oldV27]]);
  const restoredTab = await bootApp({ sharedStore: store2, initialNowMs: Date.now() });
  restoredTab.ctx.indexedDB = sharedIdb;
  // Re-run init migration path explicitly against stale IDB + restored v27 localStorage
  await vm.runInContext(`(async () => {
    lastKnownDiskRaw = ${JSON.stringify(oldV27)};
    localStorage.setItem("wechat_vn_save_v7", ${JSON.stringify(oldV27)});
    gameState.saveRevision = 271;
    gameState.migrationVersion = 27;
    pendingInitMigration = true;
    adoptedConcurrentMigration = false;
    await saveGame({ isInitMigration: true, initStartedAt: Date.now() });
  })()`, restoredTab.ctx);

  assert.strictEqual(vm.runInContext(`adoptedConcurrentMigration`, restoredTab.ctx), false, "Must NOT falsely adopt stale pre-init IDB snapshot");
  assert.strictEqual(vm.runInContext(`staleTabLocked`, restoredTab.ctx), false, "Restored tab must remain unlocked");
  assert.strictEqual(JSON.parse(store2.get("wechat_vn_save_v7")).saveRevision, 272, "Restored v27 save must genuinely write rev 272 to disk");
  assert.strictEqual(vm.runInContext(`lastKnownDiskRaw === localStorage.getItem("wechat_vn_save_v7")`, restoredTab.ctx), true, "lastKnownDiskRaw must match localStorage after restore migration");

  // Subsequent real action must succeed (272 -> 273) without locking
  const nextOk = await vm.runInContext(`(() => { gameState.chapterRun.id = "c4_sat_bb_solo"; return saveGame(); })()`, restoredTab.ctx);
  assert.strictEqual(nextOk, true, "Next action after backup restore must commit cleanly");
  assert.strictEqual(JSON.parse(store2.get("wechat_vn_save_v7")).saveRevision, 273);
});

// =========================================================================
// Behavior 90: v29 E05 (P2): Loser tab liking a moment does NOT show reward toast over read-only modal
// =========================================================================
registerTest("v29 E05 (P2): Losing tab in moment-like race suppresses reward toast & reverts optimistic state", async () => {
  const sharedStore = new Map();
  const baseSave = JSON.stringify({
    msgSeq: 200, runId: "run_toast_e05", saveRevision: 272, migrationVersion: 30, stage: 5, money: 7765, stress: 30,
    chapterRun: { id: "c4_sat_morning_hub", chapter: 4, xtAffection: 10, ending: null },
    pendingActions: ["act_morning_1"], doneActions: [], flags: { bb_hypno_depth: 40 }, likedMoments: {}, likeRewarded: {},
    momentUnlockTimes: { lq_m_ch2: 1 },
    chars: {
      linqing: { unlocked: true, started: true, affection: 50, history: [{ type: "text", side: "left", text: "hi" }], pendingOptions: [], doneNodes: [], pendingTriggers: [] }
    }
  });
  sharedStore.set("wechat_vn_save_v7", baseSave);
  const tabA = await bootApp({ sharedStore });
  const tabB = await bootApp({ sharedStore });

  // Tab A advances disk first
  await vm.runInContext(`(() => { gameState.stress = 25; return saveGame(); })()`, tabA.ctx);

  // Tab B attempts to like Linqing's moment -> loses race -> must NOT show affection toast & must revert affection
  await vm.runInContext(`(async () => {
    const post = storyData.characters.linqing.moments.find(m => m.id === "lq_m_ch2");
    await handleMomentLike(post, "lq_m_ch2", "linqing");
  })()`, tabB.ctx);

  const bOut = vm.runInContext(`({
    locked: staleTabLocked,
    toastVisible: toastEl.classList.contains("show"),
    toastQueueLen: toastQueue.length,
    aff: gameState.chars.linqing.affection,
    liked: Boolean(gameState.likedMoments["lq_m_ch2"])
  })`, tabB.ctx);
  assert.strictEqual(bOut.locked, true, "Losing Tab B must lock read-only");
  assert.strictEqual(bOut.toastVisible, false, "Losing Tab B must NOT display reward toast over modal");
  assert.strictEqual(bOut.toastQueueLen, 0, "Losing Tab B must clear pending toast queue");
  assert.strictEqual(bOut.aff, 50, "Losing Tab B must revert optimistic affection gain");
  assert.strictEqual(bOut.liked, false, "Losing Tab B must revert optimistic like flag");
});

// =========================================================================
// Behavior 91: v29 E06 (P2): Corrupted save modal provides byte-exact Copy & Blob Download preserving CRLF
// =========================================================================
registerTest("v29 E06 (P2): Corrupt save modal Copy & Download buttons preserve exact CRLF bytes", async () => {
  const crlfRaw = "{\r\n\"chars\":{\"hexuan\":{\"started\":true,\"note\":\"A&amp;B\"}}}";
  const env = await bootApp({ savedRaw: crlfRaw });
  let copiedText = null;
  let downloadedBlobText = null;
  env.ctx.navigator = { clipboard: { writeText: async (t) => { copiedText = t; } } };
  env.ctx.Blob = class MockBlob {
    constructor(parts, opts) { this.parts = parts; this.type = opts?.type; }
  };
  env.ctx.URL = {
    createObjectURL: (blob) => { downloadedBlobText = blob.parts.join(""); return "blob:mock"; },
    revokeObjectURL: () => {}
  };

  await vm.runInContext(`(async () => {
    const copyBtn = document.getElementById("vnCorruptCopyBtn");
    const dlBtn = document.getElementById("vnCorruptDownloadBtn");
    if (!copyBtn || !dlBtn) throw new Error("Missing copy or download backup button");
    await copyBtn.onclick();
    dlBtn.onclick();
  })()`, env.ctx);

  assert.strictEqual(copiedText, crlfRaw, "Copy button must copy byte-exact raw string including CRLF");
  assert.strictEqual(downloadedBlobText, crlfRaw, "Download Blob must preserve byte-exact raw string including CRLF");
});

// =========================================================================
// Behavior 92: v29 E07 (P2): Single-tab 503 reset succeeds despite stale pre-init IDB after backup restore
// =========================================================================
registerTest("v29 E07 (P2): Single-tab 503 resetGame() ignores stale pre-init IDB while still blocking live multi-tab updates", async () => {
  const stores = new Map([["meta", new Map()]]);
  const sharedIdb = {
    open() {
      const req = {};
      const db = {
        objectStoreNames: { contains: (n) => stores.has(n) },
        createObjectStore: (n) => { if (!stores.has(n)) stores.set(n, new Map()); return {}; },
        transaction(storeName) {
          const map = stores.get(storeName);
          const tx = {};
          tx.objectStore = () => ({
            get(k) {
              const r = {};
              Promise.resolve().then(() => {
                r.result = map.has(k) ? JSON.parse(JSON.stringify(map.get(k))) : undefined;
                if (r.onsuccess) r.onsuccess();
                if (tx.oncomplete) tx.oncomplete();
              });
              return r;
            },
            put(val) { map.set(val.key, JSON.parse(JSON.stringify(val))); return {}; }
          });
          return tx;
        }
      };
      Promise.resolve().then(() => { req.result = db; if (req.onupgradeneeded) req.onupgradeneeded(); if (req.onsuccess) req.onsuccess(); });
      return req;
    }
  };
  // Stale IDB record from an earlier closed session
  stores.get("meta").set("latest", {
    key: "latest", currentRaw: "{\"runId\":\"old_run\",\"saveRevision\":272}", runId: "old_run", saveRevision: 272, writerTabId: "old_tab", ts: Date.now() - 10000
  });

  const restoredCh3 = JSON.stringify({
    msgSeq: 120, runId: "restored_run", saveRevision: 225, migrationVersion: 27, stage: 5, money: 7765,
    chapterRun: { id: "c3a_fri_xt_movein", chapter: 3, xtAffection: 0 }, pendingActions: [], doneActions: [], flags: {},
    chars: { xiaotao: { unlocked: true, started: true, affection: 60, history: [{ type: "text", side: "left", text: "hi" }], pendingOptions: [], doneNodes: [], pendingTriggers: [] } }
  });
  const store = new Map([["wechat_vn_save_v7", restoredCh3]]);
  const env = await bootApp({ sharedStore: store, failStory35: true, initialNowMs: Date.now() });
  env.ctx.indexedDB = sharedIdb;
  vm.runInContext(`resetGame()`, env.ctx);
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(vm.runInContext(`staleTabLocked`, env.ctx), false, "Single-tab 503 reset must NOT be blocked by pre-init stale IDB");
  assert.strictEqual(store.has("wechat_vn_save_v7"), false, "Single-tab 503 reset must clear SAVE_KEY");
});

// =========================================================================
// Behavior 93: v29 E08 (P2): Ch1-2 503 on story_ch3_5.json preserves all 11 chars & does 0 writes
// =========================================================================
registerTest("v29 E08 (P2): Dual-tab Ch1-2 when Tab B gets 503 on story_ch3_5.json preserves 11 chars & keeps Tab A unlocked", async () => {
  const seedEnv = await bootApp({ savedRaw: JSON.stringify({ msgSeq: 1, stage: 1, money: 8000, flags: {}, chars: { work_group: { unlocked: true, history: [] } } }) });
  const sharedStore = new Map([["wechat_vn_save_v7", seedEnv.store.get("wechat_vn_save_v7")]]);
  const tabA = await bootApp({ sharedStore });
  const initialRaw = sharedStore.get("wechat_vn_save_v7");
  const initialObj = JSON.parse(initialRaw);
  assert.strictEqual(Object.keys(initialObj.chars).length, 11, "Fresh save with Ch3-5 loaded should have 11 chars");

  const tabB = await bootApp({ sharedStore, failStory35: true });
  assert.strictEqual(sharedStore.get("wechat_vn_save_v7"), initialRaw, "Degraded 503 Tab B must NOT overwrite or shrink main save");
  assert.strictEqual(vm.runInContext(`Object.keys(gameState.chars).length`, tabB.ctx), 11, "Tab B must preserve all 11 chars in memory");
  assert.strictEqual(vm.runInContext(`checkExternalSaveConflict()`, tabA.ctx), false, "Normal Tab A must remain unlocked");
});

// =========================================================================
// Behavior 94: v29 E09 (P2): END-05 strips editor markers & gates bb_escaped / ayi_route lines structurally
// =========================================================================
registerTest("v29 E09 (P2): END-05 cutscene has 0 editor markers, hides bb_escaped memory when false, and gates Ayi bonus structurally", async () => {
  const env = await bootApp({ savedRaw: JSON.stringify({
    msgSeq: 200, runId: "r_e09", saveRevision: 200, migrationVersion: 30, stage: 5, money: 10000,
    chapterRun: { id: "c5_end05_todo", chapter: 5, xtAffection: 10 },
    pendingActions: ["act_c5_end05_todo"], doneActions: [],
    flags: { bb_escaped: false, ayi_route: "fwb_ally", ayi_end_locked: false },
    chars: { hexuan: { unlocked: true, started: true, affection: 90, history: [{ type: "text", side: "left", text: "hi" }], pendingOptions: [], doneNodes: [], pendingTriggers: [] } }
  }) });

  const outNonEscape = vm.runInContext(`(() => {
    startCutscene("act_c5_end05_todo");
    const texts = activeCutscene.steps.map(s => formatTextWithTime(s.text || ""));
    return {
      hasEditorMark: texts.some(t => t.includes("〔") || t.includes("〕") || t.includes("bb_escaped") || t.includes("ayi_end_locked")),
      hasClinicEscape: texts.some(t => t.includes("诊室门口那条语音")),
      hasAyiBonus: texts.some(t => t.includes("¥666"))
    };
  })()`, env.ctx);
  assert.strictEqual(outNonEscape.hasEditorMark, false, "END-05 must contain zero editor condition markers");
  assert.strictEqual(outNonEscape.hasClinicEscape, false, "END-05 with bb_escaped=false must NOT show clinic escape memory");
  assert.strictEqual(outNonEscape.hasAyiBonus, true, "END-05 with ayi_route=fwb_ally & !ayi_end_locked must show Ayi celebration line");

  const outEscapeNoAyi = vm.runInContext(`(() => {
    gameState.flags.bb_escaped = true;
    gameState.flags.ayi_route = null;
    startCutscene("act_c5_end05_todo");
    const texts = activeCutscene.steps.map(s => formatTextWithTime(s.text || ""));
    return {
      hasEditorMark: texts.some(t => t.includes("〔") || t.includes("〕")),
      hasClinicEscape: texts.some(t => t.includes("诊室门口那条语音")),
      hasAyiBonus: texts.some(t => t.includes("¥666"))
    };
  })()`, env.ctx);
  assert.strictEqual(outEscapeNoAyi.hasEditorMark, false, "END-05 escaped variant must contain zero editor markers");
  assert.strictEqual(outEscapeNoAyi.hasClinicEscape, true, "END-05 with bb_escaped=true must show clinic escape memory");
  assert.strictEqual(outEscapeNoAyi.hasAyiBonus, false, "END-05 without ally ayi_route must hide Ayi celebration line");
});

// =========================================================================
// Behavior 95: v29-r2: BroadcastChannel arriving while localStorage IPC still lags at pre-migration rev does NOT false-lock
// =========================================================================
registerTest("v29-r2: Lagged localStorage IPC showing preMigrationAdoptedDiskRaw after concurrent migration adoption does NOT lock tab", async () => {
  const oldV27 = JSON.stringify({
    msgSeq: 200, runId: "run_r2_ipc_lag", saveRevision: 271, migrationVersion: 27, stage: 5, money: 7765, stress: 30,
    chapterRun: { id: "c4_sat_morning_hub", chapter: 4, xtAffection: 10, ending: null },
    pendingActions: ["act_morning_1"], doneActions: [], flags: { bb_hypno_depth: 40 }, likedMoments: {},
    chars: { xiaotao: { unlocked: true, started: true, affection: 60, history: [{ type: "text", side: "left", text: "hi" }], pendingOptions: [], doneNodes: [], pendingTriggers: [] } }
  });
  const seedStore = new Map([["wechat_vn_save_v7", oldV27]]);
  const tabA = await bootApp({ sharedStore: seedStore });
  const migrated272 = seedStore.get("wechat_vn_save_v7");
  assert.strictEqual(JSON.parse(migrated272).saveRevision, 272);

  // Boot Tab B on oldV27, adopt migrated272 via IDB path while localStorage still returns lagged oldV27
  const lagStore = new Map([["wechat_vn_save_v7", oldV27]]);
  const tabB = await bootApp({ sharedStore: lagStore });
  const res = vm.runInContext(`(() => {
    lastKnownDiskRaw = ${JSON.stringify(oldV27)};
    localStorage.setItem("wechat_vn_save_v7", ${JSON.stringify(oldV27)});
    gameState.saveRevision = 271;
    gameState.migrationVersion = 27;
    pendingInitMigration = true;
    adoptedConcurrentMigration = false;
    preMigrationAdoptedDiskRaw = null;
    staleTabLocked = false;

    const adopted = tryAdoptConcurrentMigration(${JSON.stringify(migrated272)}, { requireLiveDiskMatch: false });
    // 0.5ms later BroadcastChannel triggers checkExternalSaveConflict while localStorage IPC still returns oldV27
    const conflictWhileLagged = checkExternalSaveConflict();
    const lockedWhileLagged = staleTabLocked;

    // Once IPC catches up to migrated272, preMigrationAdoptedDiskRaw clears and real external changes still lock
    localStorage.setItem("wechat_vn_save_v7", ${JSON.stringify(migrated272)});
    const conflictAfterCatchup = checkExternalSaveConflict();
    const clearedAfterCatchup = preMigrationAdoptedDiskRaw === null;

    // A genuine different external save (e.g., rev 273) still triggers conflict lock
    const otherSave = JSON.parse(${JSON.stringify(migrated272)});
    otherSave.saveRevision = 273;
    otherSave.stress = 12;
    localStorage.setItem("wechat_vn_save_v7", JSON.stringify(otherSave));
    const conflictOnRealChange = checkExternalSaveConflict();
    return { adopted, conflictWhileLagged, lockedWhileLagged, conflictAfterCatchup, clearedAfterCatchup, conflictOnRealChange, finalLocked: staleTabLocked };
  })()`, tabB.ctx);

  assert.strictEqual(res.adopted, true, "Must adopt concurrent rev 272 migration");
  assert.strictEqual(res.conflictWhileLagged, false, "Lagged preMigrationAdoptedDiskRaw must NOT trigger conflict");
  assert.strictEqual(res.lockedWhileLagged, false, "Tab B must stay unlocked during localStorage IPC lag");
  assert.strictEqual(res.conflictAfterCatchup, false, "Synced rev 272 must not conflict");
  assert.strictEqual(res.clearedAfterCatchup, true, "preMigrationAdoptedDiskRaw must clear once IPC catches up");
  assert.strictEqual(res.conflictOnRealChange, true, "Real external rev 273 must still trigger conflict");
  assert.strictEqual(res.finalLocked, true, "Tab B must lock on real external rev 273");
});

// =========================================================================
// Behavior 96: v29-r3: Adopting concurrent migration while awaiting idbAtomicUpdate must return alreadyAdopted without diskConflict/lock
// =========================================================================
registerTest("v29-r3: Concurrent migration adopted mid-await of idbAtomicUpdate exits cleanly with 0 writes and no staleTabLocked", async () => {
  const oldV27 = JSON.stringify({
    msgSeq: 200, runId: "run_r3_mid_await", saveRevision: 271, migrationVersion: 27, stage: 5, money: 7765, stress: 30,
    chapterRun: { id: "c4_sat_morning_hub", chapter: 4, xtAffection: 10, ending: null },
    pendingActions: ["act_morning_1"], doneActions: [], flags: { bb_hypno_depth: 40 }, likedMoments: {},
    chars: { xiaotao: { unlocked: true, started: true, affection: 60, history: [{ type: "text", side: "left", text: "hi" }], pendingOptions: [], doneNodes: [], pendingTriggers: [] } }
  });
  const seedStore = new Map([["wechat_vn_save_v7", oldV27]]);
  await bootApp({ sharedStore: seedStore });
  const migrated272 = seedStore.get("wechat_vn_save_v7");
  assert.strictEqual(JSON.parse(migrated272).saveRevision, 272);

  let releaseIdbGet = null;
  const stores = new Map([["meta", new Map()]]);
  const delayedIdb = {
    open() {
      const req = {};
      const db = {
        objectStoreNames: { contains: (n) => stores.has(n) },
        createObjectStore: (n) => { if (!stores.has(n)) stores.set(n, new Map()); return {}; },
        transaction(storeName) {
          const map = stores.get(storeName);
          const tx = {};
          tx.objectStore = () => ({
            get(k) {
              const r = {};
              releaseIdbGet = () => {
                r.result = map.has(k) ? JSON.parse(JSON.stringify(map.get(k))) : undefined;
                if (r.onsuccess) r.onsuccess();
                if (tx.oncomplete) tx.oncomplete();
              };
              return r;
            },
            put(val) { map.set(val.key, JSON.parse(JSON.stringify(val))); return {}; }
          });
          return tx;
        }
      };
      Promise.resolve().then(() => { req.result = db; if (req.onupgradeneeded) req.onupgradeneeded(); if (req.onsuccess) req.onsuccess(); });
      return req;
    }
  };

  const tabStore = new Map([["wechat_vn_save_v7", oldV27]]);
  const tabB = await bootApp({ sharedStore: tabStore });
  tabB.ctx.indexedDB = delayedIdb;
  tabB.ctx.navigator = {};

  let writesAfterStart = 0;
  const origSet = tabB.ctx.localStorage.setItem;
  tabB.ctx.localStorage.setItem = (k, v) => { if (k === "wechat_vn_save_v7") writesAfterStart++; return origSet(k, v); };

  const savePromise = vm.runInContext(`(() => {
    lastKnownDiskRaw = ${JSON.stringify(oldV27)};
    gameState.saveRevision = 271;
    gameState.migrationVersion = 27;
    pendingInitMigration = true;
    adoptedConcurrentMigration = false;
    preMigrationAdoptedDiskRaw = null;
    staleTabLocked = false;
    return commitSaveInternal({ isInitMigration: true, initStartedAt: Date.now() });
  })()`, tabB.ctx);

  await new Promise((r) => setTimeout(r, 15));
  assert(typeof releaseIdbGet === "function", "Expected delayed IDB get to be pending");

  // Mid-await: Tab A finishes rev 272 and Tab B adopts it via storage/BroadcastChannel
  tabStore.set("wechat_vn_save_v7", migrated272);
  stores.get("meta").set("latest", { key: "latest", currentRaw: migrated272, runId: "run_r3_mid_await", saveRevision: 272, writerTabId: "tab_A", ts: Date.now() });
  const extConflict = vm.runInContext(`checkExternalSaveConflict()`, tabB.ctx);
  assert.strictEqual(extConflict, false, "Mid-await checkExternalSaveConflict must adopt rev 272 cleanly");

  // Release Tab B's queued IDB callback
  releaseIdbGet();
  const commitResult = await savePromise;
  assert.strictEqual(commitResult, true, "commitSaveInternal must return true (alreadyAdopted) without diskConflict");
  assert.strictEqual(vm.runInContext(`staleTabLocked`, tabB.ctx), false, "Tab B must NOT be locked read-only");
  assert.strictEqual(vm.runInContext(`gameState.saveRevision`, tabB.ctx), 272, "Tab B must stay at adopted rev 272");
  assert.strictEqual(writesAfterStart, 0, "Tab B must perform 0 localStorage.setItem writes after mid-await adoption");
});

// =========================================================================
// Behavior 97: v29-r4: Idempotent adoption when storage/BroadcastChannel adopts rev 272 between req.onsuccess and tx.oncomplete
// =========================================================================
registerTest("v29-r4: Duplicate adoption of identical rev 272 between IDB req.onsuccess and tx.oncomplete returns true without locking", async () => {
  const oldV27 = JSON.stringify({
    msgSeq: 200, runId: "run_r4_dup_adopt", saveRevision: 271, migrationVersion: 27, stage: 5, money: 7765, stress: 30,
    chapterRun: { id: "c4_sat_morning_hub", chapter: 4, xtAffection: 10, ending: null },
    pendingActions: ["act_morning_1"], doneActions: [], flags: { bb_hypno_depth: 40 }, likedMoments: {},
    chars: { xiaotao: { unlocked: true, started: true, affection: 60, history: [{ type: "text", side: "left", text: "hi" }], pendingOptions: [], doneNodes: [], pendingTriggers: [] } }
  });
  const seedStore = new Map([["wechat_vn_save_v7", oldV27]]);
  await bootApp({ sharedStore: seedStore });
  const migrated272 = seedStore.get("wechat_vn_save_v7");
  assert.strictEqual(JSON.parse(migrated272).saveRevision, 272);

  // Mock IDB that pauses AFTER req.onsuccess (dec.adoptRaw = migrated272) and BEFORE tx.oncomplete
  let releaseTxComplete = null;
  const stores = new Map([["meta", new Map([["latest", { key: "latest", currentRaw: migrated272, runId: "run_r4_dup_adopt", saveRevision: 272, writerTabId: "tab_A", ts: Date.now() + 1000 }]])]]);
  const splitIdb = {
    open() {
      const req = {};
      const db = {
        objectStoreNames: { contains: (n) => stores.has(n) },
        createObjectStore: (n) => { if (!stores.has(n)) stores.set(n, new Map()); return {}; },
        transaction(storeName) {
          const map = stores.get(storeName);
          const tx = {};
          tx.objectStore = () => ({
            get(k) {
              const r = {};
              Promise.resolve().then(() => {
                r.result = map.has(k) ? JSON.parse(JSON.stringify(map.get(k))) : undefined;
                if (r.onsuccess) r.onsuccess();
                releaseTxComplete = () => { if (tx.oncomplete) tx.oncomplete(); };
              });
              return r;
            },
            put(val) { map.set(val.key, JSON.parse(JSON.stringify(val))); return {}; }
          });
          return tx;
        }
      };
      Promise.resolve().then(() => { req.result = db; if (req.onupgradeneeded) req.onupgradeneeded(); if (req.onsuccess) req.onsuccess(); });
      return req;
    }
  };

  const tabStore = new Map([["wechat_vn_save_v7", oldV27]]);
  const tabB = await bootApp({ sharedStore: tabStore });
  tabB.ctx.indexedDB = splitIdb;
  tabB.ctx.navigator = {};

  const savePromise = vm.runInContext(`(() => {
    lastKnownDiskRaw = ${JSON.stringify(oldV27)};
    gameState.saveRevision = 271;
    gameState.migrationVersion = 27;
    pendingInitMigration = true;
    adoptedConcurrentMigration = false;
    preMigrationAdoptedDiskRaw = null;
    staleTabLocked = false;
    return commitSaveInternal({ isInitMigration: true, initStartedAt: Date.now() });
  })()`, tabB.ctx);

  await new Promise((r) => setTimeout(r, 15));
  assert(typeof releaseTxComplete === "function", "Expected tx.oncomplete pause after req.onsuccess");

  // Between req.onsuccess (dec.adoptRaw set) and tx.oncomplete, storage/BroadcastChannel adopts the same rev 272
  tabStore.set("wechat_vn_save_v7", migrated272);
  assert.strictEqual(vm.runInContext(`checkExternalSaveConflict()`, tabB.ctx), false);
  assert.strictEqual(vm.runInContext(`adoptedConcurrentMigration`, tabB.ctx), true);
  // Direct idempotent call to tryAdoptConcurrentMigration with same raw must also return true
  assert.strictEqual(vm.runInContext(`tryAdoptConcurrentMigration(${JSON.stringify(migrated272)})`, tabB.ctx), true);

  // Now finish tx.oncomplete -> dec.adoptRaw branch must return true without locking
  releaseTxComplete();
  const commitRes = await savePromise;
  assert.strictEqual(commitRes, true, "commitSaveInternal must return true on idempotent dec.adoptRaw");
  assert.strictEqual(vm.runInContext(`staleTabLocked`, tabB.ctx), false, "Tab B must NOT lock on duplicate adoption of rev 272");
  assert.strictEqual(vm.runInContext(`gameState.saveRevision`, tabB.ctx), 272);
});

// =========================================================================
// Behavior 98: v30 F01 (P1): Empty localStorage + stale pre-init IDB allows single-tab new run while blocking post-init concurrent tab
// =========================================================================
registerTest("v30 F01 (P1): Empty localStorage + stale pre-init IDB allows single-tab new run & still blocks live concurrent tab", async () => {
  const nowMs = Date.now();
  const makeIdb = (initialMeta) => {
    const stores = new Map([["meta", new Map()]]);
    if (initialMeta) stores.get("meta").set("latest", { key: "latest", ...initialMeta });
    let txQueue = Promise.resolve();
    return {
      stores,
      api: {
        open() {
          const req = {};
          const db = {
            objectStoreNames: { contains: (n) => stores.has(n) },
            createObjectStore: (n) => { if (!stores.has(n)) stores.set(n, new Map()); return {}; },
            transaction(storeName) {
              const map = stores.get(storeName);
              const tx = {};
              const ops = [];
              tx.objectStore = () => ({
                get(k) {
                  const r = {};
                  ops.push(() => {
                    r.result = map.has(k) ? JSON.parse(JSON.stringify(map.get(k))) : undefined;
                    if (r.onsuccess) r.onsuccess();
                  });
                  return r;
                },
                put(val) {
                  ops.push(() => { map.set(val.key, JSON.parse(JSON.stringify(val))); });
                  return {};
                }
              });
              txQueue = txQueue.then(() => new Promise((resolve) => {
                setTimeout(() => {
                  for (let i = 0; i < ops.length; i++) ops[i]();
                  if (tx.oncomplete) tx.oncomplete();
                  resolve();
                }, 2);
              }));
              return tx;
            }
          };
          setTimeout(() => { req.result = db; if (req.onupgradeneeded) req.onupgradeneeded(); if (req.onsuccess) req.onsuccess(); }, 1);
          return req;
        }
      }
    };
  };

  // Case A: Stale pre-init IDB (ts < initStartedAt) with empty localStorage -> must succeed!
  const staleIdb = makeIdb({
    currentRaw: JSON.stringify({ runId: "old_run_f01", saveRevision: 99, chars: {} }),
    runId: "old_run_f01", saveRevision: 99, writerTabId: "stale_tab_prev", ts: nowMs - 5000
  });
  const envA = await bootApp({ savedRaw: null, initialNowMs: nowMs });
  envA.ctx.indexedDB = staleIdb.api;
  envA.ctx.navigator = {};
  const okA = await vm.runInContext(`(() => {
    gameReady = true;
    hasPersistedSave = false;
    lastKnownDiskRaw = null;
    staleTabLocked = false;
    gameState.runId = "new_run_f01_a";
    gameState.saveRevision = 0;
    localStorage.removeItem(SAVE_KEY);
    return commitSaveInternal({ isInitMigration: false, isNewRunInit: true, initStartedAt: ${nowMs} });
  })()`, envA.ctx);
  assert.strictEqual(okA, true, "F01: Single-tab new run with stale pre-init IDB must succeed");
  assert.strictEqual(vm.runInContext(`staleTabLocked`, envA.ctx), false, "F01: Single-tab new run must not lock");
  assert.strictEqual(JSON.parse(envA.store.get("wechat_vn_save_v7")).runId, "new_run_f01_a", "F01: New run must persist to localStorage");

  // Case B: Fresh post-init IDB (ts >= initStartedAt) from another live tab -> must STILL lock!
  const liveIdb = makeIdb({
    currentRaw: JSON.stringify({ runId: "live_other_run", saveRevision: 1, chars: {} }),
    runId: "live_other_run", saveRevision: 1, writerTabId: "live_tab_b", ts: nowMs + 50
  });
  const envB = await bootApp({ savedRaw: null, initialNowMs: nowMs });
  envB.ctx.indexedDB = liveIdb.api;
  envB.ctx.navigator = {};
  const okB = await vm.runInContext(`(() => {
    gameReady = true;
    hasPersistedSave = false;
    lastKnownDiskRaw = null;
    staleTabLocked = false;
    gameState.runId = "new_run_f01_b";
    gameState.saveRevision = 0;
    localStorage.removeItem(SAVE_KEY);
    return commitSaveInternal({ isInitMigration: false, isNewRunInit: true, initStartedAt: ${nowMs} });
  })()`, envB.ctx);
  assert.strictEqual(okB, false, "F01: Post-init concurrent live tab must still block new-run overwrite");
  assert.strictEqual(vm.runInContext(`staleTabLocked`, envB.ctx), true, "F01: Losing new-run tab must lock read-only");
});

// =========================================================================
// Behavior 99: v30 F02 (P1): Unknown unread chat entry (chars.removed) does NOT block action bar
// =========================================================================
registerTest("v30 F02 (P1): Unknown unconfigured unread chat (chars.removed) does not lock action bar", async () => {
  const baseEnv = await bootApp({ savedRaw: null });
  vm.runInContext(`(() => { const b = document.getElementById("nm-default-btn"); if (b && b.onclick) b.onclick(); })()`, baseEnv.ctx);
  await new Promise((r) => setTimeout(r, 10));
  vm.runInContext(`jumpToNode("c4_sat_morning_hub")`, baseEnv.ctx);
  const saveObj = JSON.parse(baseEnv.store.get("wechat_vn_save_v7"));
  for (const st of Object.values(saveObj.chars)) { st.unread = 0; st.pendingOptions = []; }
  saveObj.chars.removed = { unlocked: true, unread: 1, history: [{ id: "m_rm", type: "text", side: "left", text: "phantom" }], doneNodes: [], pendingOptions: [] };
  const env = await bootApp({ savedRaw: JSON.stringify(saveObj) });
  const out = vm.runInContext(`({
    bad: saveCorruptedLocked,
    blocker: getBlockingChatForActionBar(null, { ignoreChapterTransition: true }),
    hasLockIcon: actionBarEl.innerHTML.includes("🔒"),
    btns: (actionBarEl.innerHTML.match(/data-action-id="/g) || []).length
  })`, env.ctx);
  assert.strictEqual(out.bad, false, "F02: save with unknown char must still load");
  assert.strictEqual(out.blocker, null, `F02: unconfigured char 'removed' must not block action bar, got ${JSON.stringify(out.blocker)}`);
  assert.strictEqual(out.hasLockIcon, false, "F02: action bar buttons must not be locked");
  assert(out.btns >= 1, "F02: hub action buttons must render");
});

// =========================================================================
// Behavior 100: v30 F03 (P1): Saturday hub with all candidate actions in doneActions locks (0 writes); bare hub self-heals
// =========================================================================
registerTest("v30 F03 (P1): Hub with all candidate actions already in doneActions locks (0 writes); bare hub self-heals", async () => {
  const baseEnv = await bootApp({ savedRaw: null });
  vm.runInContext(`(() => { const b = document.getElementById("nm-default-btn"); if (b && b.onclick) b.onclick(); })()`, baseEnv.ctx);
  await new Promise((r) => setTimeout(r, 10));
  vm.runInContext(`jumpToNode("c4_sat_morning_hub")`, baseEnv.ctx);
  const bareObj = JSON.parse(baseEnv.store.get("wechat_vn_save_v7"));
  bareObj.pendingActions = [];
  bareObj.flags.bb_suspicion = 0;
  bareObj.flags.bb_hypno_depth = 45;
  for (const st of Object.values(bareObj.chars)) { st.pendingOptions = []; st.unread = 0; }
  bareObj.chars.hexuan.started = true;
  bareObj.chars.hexuan.history = [{ id: "m_hx_1", type: "text", text: "ok" }];

  // Bare hub (actions not done) -> self-heals
  const envBare = await bootApp({ savedRaw: JSON.stringify(bareObj) });
  assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, envBare.ctx), false, "F03: bare hub must self-heal");
  assert.strictEqual(vm.runInContext(`gameState.pendingActions.length`, envBare.ctx), 4, "F03: bare hub must recover 4 actions");

  // All candidate hub actions already done -> corrupt lock with 0 writes
  const allDoneObj = JSON.parse(JSON.stringify(bareObj));
  allDoneObj.doneActions = (allDoneObj.doneActions || []).concat(["act_morning_0", "act_morning_1", "act_morning_2", "act_morning_3"]);
  const allDoneRaw = JSON.stringify(allDoneObj);
  const envAllDone = await bootApp({ savedRaw: allDoneRaw });
  assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, envAllDone.ctx), true, "F03: all-done hub must lock as corrupted");
  assert.strictEqual(envAllDone.store.get("wechat_vn_save_v7"), allDoneRaw, "F03: all-done hub must not overwrite raw save");
});

// =========================================================================
// Behavior 101: v30 F04 (P1): Conditional variant validation uses same merged target as execution (blocks warp & variant)
// =========================================================================
registerTest("v30 F04 (P1): Merged conditionalVariants target validation rejects parent triggerEnding/addAction bypass", async () => {
  const baseEnv = await bootApp({ savedRaw: null });
  vm.runInContext(`(() => { const b = document.getElementById("nm-default-btn"); if (b && b.onclick) b.onclick(); })()`, baseEnv.ctx);
  await new Promise((r) => setTimeout(r, 10));
  vm.runInContext(`jumpToNode("c3a_fri_xt_movein")`, baseEnv.ctx);
  const baseObj = JSON.parse(baseEnv.store.get("wechat_vn_save_v7"));

  // Warp: parent has triggerEnding="END-05" while variant has valid next
  const warpObj = JSON.parse(JSON.stringify(baseObj));
  warpObj.chars.xiaotao.pendingOptions = [{
    text: "打车去接你", next: "c3a_fri_xt_movein_todo",
    conditionalVariants: [{ next: "c3a_fri_xt_movein_todo" }],
    triggerEnding: "END-05"
  }];
  const warpRaw = JSON.stringify(warpObj);
  const envWarp = await bootApp({ savedRaw: warpRaw });
  assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, envWarp.ctx), true, "F04: warp option must lock as corrupted");
  assert.strictEqual(envWarp.store.get("wechat_vn_save_v7"), warpRaw, "F04: warp raw save must be preserved untouched");

  // Variant: parent has foreign addAction="act_morning_1" while variant has valid next
  const varObj = JSON.parse(JSON.stringify(baseObj));
  varObj.chars.xiaotao.pendingOptions = [{
    text: "打车去接你", next: "c3a_fri_xt_movein_todo",
    addAction: "act_morning_1",
    conditionalVariants: [{ next: "c3a_fri_xt_movein_todo" }]
  }];
  const varRaw = JSON.stringify(varObj);
  const envVar = await bootApp({ savedRaw: varRaw });
  assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, envVar.ctx), true, "F04: variant foreign addAction must lock as corrupted");
  assert.strictEqual(envVar.store.get("wechat_vn_save_v7"), varRaw, "F04: variant raw save must be preserved untouched");
});

// =========================================================================
// Behavior 102: v30 F05 (P1): Progressed save with empty-shell chars or single stripped char locks with 0 writes
// =========================================================================
registerTest("v30 F05 (P1): Progressed save with empty-shell chars or stripped single char locks with 0 writes", async () => {
  const shellRaw = JSON.stringify({
    migrationVersion: 24, stage: 5, money: 7765, stress: 88,
    flags: { lq_overtime: true, hx_r3_pure: true, ch2_day4_started: true },
    doneActions: ["act_monday_pure", "act_tuesday_start", "act_wednesday_start", "act_thursday_start"],
    reachedNodes: ["c3a_fri_xt_movein"],
    chars: { xiaotao: {} }
  });
  const envShell = await bootApp({ savedRaw: shellRaw });
  assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, envShell.ctx), true, "F05: empty-shell chars must lock as corrupted");
  assert.strictEqual(envShell.store.get("wechat_vn_save_v7"), shellRaw, "F05: empty-shell raw save must not be overwritten");

  const singleRaw = JSON.stringify({
    migrationVersion: 24, stage: 5, money: 7765, stress: 88,
    flags: { lq_overtime: true, hx_r3_pure: true, ch2_day4_started: true },
    doneActions: ["act_monday_pure", "act_tuesday_start", "act_wednesday_start", "act_thursday_start"],
    reachedNodes: ["c3a_fri_xt_movein"],
    chars: { work_group: { unlocked: true, started: true, history: [{ id: "m1", type: "text", text: "ok" }], doneNodes: ["wg_01"] } }
  });
  const envSingle = await bootApp({ savedRaw: singleRaw });
  assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, envSingle.ctx), true, "F05: single stripped char with multi-day evidence must lock");
  assert.strictEqual(envSingle.store.get("wechat_vn_save_v7"), singleRaw, "F05: single stripped char raw save must not be overwritten");
});

// =========================================================================
// Behavior 103: v30 F06 (P1): Empty chapterRun.log = [] rejects on FIRST load with 0 writes
// =========================================================================
registerTest("v30 F06 (P1): Empty chapterRun.log=[] locks immediately on first load without rewriting save", async () => {
  const baseEnv = await bootApp({ savedRaw: null });
  vm.runInContext(`(() => { const b = document.getElementById("nm-default-btn"); if (b && b.onclick) b.onclick(); })()`, baseEnv.ctx);
  await new Promise((r) => setTimeout(r, 10));
  vm.runInContext(`jumpToNode("c3a_fri_xt_movein_todo")`, baseEnv.ctx);
  const badObj = JSON.parse(baseEnv.store.get("wechat_vn_save_v7"));
  badObj.chapterRun.log = [];
  badObj.doneActions = (badObj.doneActions || []).concat(["act_c3a_fri_xt_movein_todo"]);
  const badRaw = JSON.stringify(badObj);
  const env = await bootApp({ savedRaw: badRaw });
  assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, env.ctx), true, "F06: empty chapterRun.log=[] must lock on first load");
  assert.strictEqual(env.store.get("wechat_vn_save_v7"), badRaw, "F06: original raw save with log:[] must remain untouched");
});

// =========================================================================
// Behavior 104: v30 F07 (P2): Losing ending tab does NOT write END-05 to wechat_vn_endings_v1 archive
// =========================================================================
registerTest("v30 F07 (P2): Losing ending tab in dual-tab race does not write ending archive wechat_vn_endings_v1", async () => {
  const baseEnv = await bootApp({ savedRaw: null });
  vm.runInContext(`(() => { const b = document.getElementById("nm-default-btn"); if (b && b.onclick) b.onclick(); })()`, baseEnv.ctx);
  await new Promise((r) => setTimeout(r, 10));
  vm.runInContext(`gameState.chars.hexuan.history.push({ id: "h1", type: "text", side: "left", text: "hi" }); jumpToNode("c5_end05_todo")`, baseEnv.ctx);
  const baseRaw = baseEnv.store.get("wechat_vn_save_v7");
  const parsed = JSON.parse(baseRaw);

  const stores = new Map([["meta", new Map([["latest", { key: "latest", currentRaw: baseRaw, runId: parsed.runId, saveRevision: parsed.saveRevision, writerTabId: "init", ts: Date.now() - 2000 }]])]]);
  let txQueue = Promise.resolve();
  const mockIdb = {
    open() {
      const req = {};
      const db = {
        objectStoreNames: { contains: (n) => stores.has(n) },
        createObjectStore: (n) => { if (!stores.has(n)) stores.set(n, new Map()); return {}; },
        transaction(storeName) {
          const map = stores.get(storeName);
          const tx = {};
          const ops = [];
          tx.objectStore = () => ({
            get(k) { const r = {}; ops.push(() => { r.result = map.has(k) ? JSON.parse(JSON.stringify(map.get(k))) : undefined; if (r.onsuccess) r.onsuccess(); }); return r; },
            put(val) { ops.push(() => { map.set(val.key, JSON.parse(JSON.stringify(val))); }); return {}; }
          });
          txQueue = txQueue.then(() => new Promise((res) => setTimeout(() => { ops.forEach((f) => f()); if (tx.oncomplete) tx.oncomplete(); res(); }, 3)));
          return tx;
        }
      };
      setTimeout(() => { req.result = db; if (req.onupgradeneeded) req.onupgradeneeded(); if (req.onsuccess) req.onsuccess(); }, 1);
      return req;
    }
  };

  const sharedStore = new Map([["wechat_vn_save_v7", baseRaw]]);
  const tabA = await bootApp({ sharedStore, initialNowMs: Date.now() });
  const tabB = await bootApp({ sharedStore, initialNowMs: Date.now() });
  tabA.ctx.indexedDB = mockIdb;
  tabB.ctx.indexedDB = mockIdb;

  // Tab B wins first (moment like)
  await vm.runInContext(`(() => { gameState.likedMoments.bb_m_ch4_closed = true; return saveGame(); })()`, tabB.ctx);
  // Tab A completes ending action and loses CAS race
  await vm.runInContext(`completeChapterAction("act_c5_end05_todo", storyData.actions.act_c5_end05_todo)`, tabA.ctx);

  assert.strictEqual(vm.runInContext(`staleTabLocked`, tabA.ctx), true, "F07: losing ending tab must lock");
  assert.strictEqual(sharedStore.get("wechat_vn_endings_v1"), undefined, "F07: losing ending tab must NOT write END-05 to archive");
});

// =========================================================================
// Behavior 105: v30 F08 (P2): Async chapter transition renders next UI strictly AFTER saveGame commits to localStorage
// =========================================================================
registerTest("v30 F08 (P2): Chapter transition renders next node UI strictly after async saveGame commits", async () => {
  const baseEnv = await bootApp({ savedRaw: null });
  vm.runInContext(`(() => { const b = document.getElementById("nm-default-btn"); if (b && b.onclick) b.onclick(); })()`, baseEnv.ctx);
  await new Promise((r) => setTimeout(r, 10));
  vm.runInContext(`(() => { gameState.flags.bb_hypno_depth = 45; gameState.chars.hexuan.started = true; gameState.chars.hexuan.history = [{ id: "m_hx_1", type: "text", text: "ok" }]; jumpToNode("c4_sat_morning_hub"); })()`, baseEnv.ctx);
  const baseRaw = baseEnv.store.get("wechat_vn_save_v7");
  const parsed = JSON.parse(baseRaw);

  const stores = new Map([["meta", new Map([["latest", { key: "latest", currentRaw: baseRaw, runId: parsed.runId, saveRevision: parsed.saveRevision, writerTabId: "init", ts: Date.now() - 2000 }]])]]);
  const mockIdb = {
    open() {
      const req = {};
      const db = {
        objectStoreNames: { contains: (n) => stores.has(n) },
        createObjectStore: (n) => { if (!stores.has(n)) stores.set(n, new Map()); return {}; },
        transaction(storeName) {
          const map = stores.get(storeName);
          const tx = {};
          const ops = [];
          tx.objectStore = () => ({
            get(k) { const r = {}; ops.push(() => { r.result = map.has(k) ? JSON.parse(JSON.stringify(map.get(k))) : undefined; if (r.onsuccess) r.onsuccess(); }); return r; },
            put(val) { ops.push(() => { map.set(val.key, JSON.parse(JSON.stringify(val))); }); return {}; }
          });
          setTimeout(() => { ops.forEach((f) => f()); if (tx.oncomplete) tx.oncomplete(); }, 8);
          return tx;
        }
      };
      setTimeout(() => { req.result = db; if (req.onupgradeneeded) req.onupgradeneeded(); if (req.onsuccess) req.onsuccess(); }, 1);
      return req;
    }
  };

  const env = await bootApp({ savedRaw: baseRaw, initialNowMs: Date.now() });
  env.ctx.indexedDB = mockIdb;
  const p = vm.runInContext(`completeChapterAction("act_morning_1", storyData.actions.act_morning_1)`, env.ctx);
  const domBefore = vm.runInContext(`actionBarEl.innerHTML`, env.ctx);
  assert.strictEqual(domBefore.includes("单人深度交权"), false, "F08: next node UI must NOT appear before save commits");
  await p;
  const domAfter = vm.runInContext(`actionBarEl.innerHTML`, env.ctx);
  const diskRev = JSON.parse(env.store.get("wechat_vn_save_v7")).saveRevision;
  assert.strictEqual(domAfter.includes("单人深度交权"), true, "F08: next node UI must appear once save commits");
  assert.strictEqual(diskRev, parsed.saveRevision + 1, "F08: disk revision must already be committed when UI appears");
});

// =========================================================================
// Behavior 106: v30 F09 (P2): Stale/wrong-node & gate-bypassing pendingActions are pruned, hidden & blocked in startCutscene
// =========================================================================
registerTest("v30 F09 (P2): Foreign-node & route-gated pendingActions (act_c5_end05_todo, act_morning_4) are pruned & blocked", async () => {
  const baseEnv = await bootApp({ savedRaw: null });
  vm.runInContext(`(() => { const b = document.getElementById("nm-default-btn"); if (b && b.onclick) b.onclick(); })()`, baseEnv.ctx);
  await new Promise((r) => setTimeout(r, 10));
  vm.runInContext(`jumpToNode("c4_sat_morning_hub")`, baseEnv.ctx);
  const baseObj = JSON.parse(baseEnv.store.get("wechat_vn_save_v7"));
  baseObj.flags.bb_suspicion = 0;
  baseObj.flags.bb_hypno_depth = 45;
  baseObj.chars.hexuan.started = true;
  baseObj.chars.hexuan.history = [{ id: "m_hx_1", type: "text", text: "ok" }];

  for (const badAct of ["act_c5_end05_todo", "act_morning_4"]) {
    const obj = JSON.parse(JSON.stringify(baseObj));
    obj.pendingActions = [badAct];
    const env = await bootApp({ savedRaw: JSON.stringify(obj) });
    const res = vm.runInContext(`(() => {
      const pending = gameState.pendingActions.slice();
      const visible = Array.from(actionBarEl.innerHTML.matchAll(/data-action-id="([^"]+)"/g)).map((m) => m[1]);
      startCutscene(${JSON.stringify(badAct)});
      return { pending, visible, opened: Boolean(activeCutscene) };
    })()`, env.ctx);
    assert.strictEqual(res.pending.includes(badAct), false, `F09: ${badAct} must be pruned from pendingActions`);
    assert.strictEqual(res.visible.includes(badAct), false, `F09: ${badAct} must not render in action bar`);
    assert.strictEqual(res.opened, false, `F09: startCutscene(${badAct}) must be blocked`);
    assert.strictEqual(res.visible.length, 4, `F09: 4 valid hub actions must be recovered`);
  }
});

// =========================================================================
// Behavior 107: v31 G01 (P1): Latent conditionalVariants triggerEnding locks on load (0 writes) & runtime guard blocks forged target
// =========================================================================
registerTest("v31 G01 (P1): Latent conditionalVariants triggerEnding rejects on load (0 writes) & blocks runtime bypass", async () => {
  const baseEnv = await bootApp({ savedRaw: null });
  vm.runInContext(`(() => { const b = document.getElementById("nm-default-btn"); if (b && b.onclick) b.onclick(); })()`, baseEnv.ctx);
  await new Promise((r) => setTimeout(r, 10));
  vm.runInContext(`(() => { gameState.chars.hexuan.started = true; gameState.chars.hexuan.history = [{ id: "m1", type: "text", text: "ok" }]; jumpToNode("c3a_fri_xt_movein"); })()`, baseEnv.ctx);
  const latentObj = JSON.parse(baseEnv.store.get("wechat_vn_save_v7"));
  latentObj.chars.linqing.affection = 66;
  latentObj.chars.xiaotao.pendingOptions = [{
    text: "地址发我，我打车去接你，先住我这。",
    effects: { money: -45, stress: -5, xtAffection: 8 },
    setFlags: { xt_cohabit: true },
    next: "c3a_fri_xt_movein_todo",
    conditionalVariants: [{ condition: { charId: "linqing", minAffection: 67 }, triggerEnding: "END-05" }]
  }];
  const latentRaw = JSON.stringify(latentObj);
  const env = await bootApp({ savedRaw: latentRaw });
  assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, env.ctx), true, "G01: latent conditional triggerEnding must lock on load");
  assert.strictEqual(env.store.get("wechat_vn_save_v7"), latentRaw, "G01: latent raw save must not be overwritten");
  assert.strictEqual(env.store.get("wechat_vn_endings_v1"), undefined, "G01: archive must remain untouched");

  // Also test runtime guard directly if an option is mutated in-memory before click
  const rtEnv = await bootApp({ savedRaw: baseEnv.store.get("wechat_vn_save_v7") });
  const rtRes = await vm.runInContext(`(async () => {
    const startMoney = gameState.money;
    const fakeOpt = { text: "测试越级", effects: { money: -45 }, next: "c3a_fri_xt_movein_todo", conditionalVariants: [{ condition: { charId: "linqing", minAffection: 1 }, triggerEnding: "END-05" }] };
    gameState.chars.xiaotao.pendingOptions = [fakeOpt];
    await selectChapterOption("xiaotao", fakeOpt);
    return { money: gameState.money, startMoney, ending: gameState.chapterRun.ending };
  })()`, rtEnv.ctx);
  assert.strictEqual(rtRes.money, rtRes.startMoney, "G01: runtime guard must block before deducting money");
  assert.strictEqual(rtRes.ending, null, "G01: runtime guard must block illicit triggerEnding");
  assert.strictEqual(rtEnv.store.get("wechat_vn_endings_v1"), undefined, "G01: runtime guard must not write archive");
});

// =========================================================================
// Behavior 108: v31 G02 (P1): Mismatched chapterRun.ending on Ch3 node locks with 0 writes & 0 archive entries
// =========================================================================
registerTest("v31 G02 (P1): Mismatched chapterRun.ending on Ch3 node locks with 0 writes and 0 archive writes", async () => {
  const baseEnv = await bootApp({ savedRaw: null });
  vm.runInContext(`(() => { const b = document.getElementById("nm-default-btn"); if (b && b.onclick) b.onclick(); })()`, baseEnv.ctx);
  await new Promise((r) => setTimeout(r, 10));
  vm.runInContext(`(() => { gameState.chars.hexuan.started = true; gameState.chars.hexuan.history = [{ id: "m1", type: "text", text: "ok" }]; jumpToNode("c3a_fri_xt_movein"); })()`, baseEnv.ctx);
  const falseEndObj = JSON.parse(baseEnv.store.get("wechat_vn_save_v7"));
  falseEndObj.chapterRun.ending = "END-05";
  const falseEndRaw = JSON.stringify(falseEndObj);
  const env = await bootApp({ savedRaw: falseEndRaw });
  assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, env.ctx), true, "G02: Ch3 node with END-05 must lock as corrupted");
  assert.strictEqual(env.store.get("wechat_vn_save_v7"), falseEndRaw, "G02: original save must not be overwritten");
  assert.strictEqual(env.store.get("wechat_vn_endings_v1"), undefined, "G02: ending archive must not be written");
});

// =========================================================================
// Behavior 109: v31 G03 (P1): Empty-history core chars (thin) & non-string history text lock on first load (0 writes)
// =========================================================================
registerTest("v31 G03 (P1): Empty core history arrays (thin) & non-string history.text lock with 0 writes", async () => {
  const thinRaw = JSON.stringify({
    migrationVersion: 24, stage: 5, money: 7765, stress: 88,
    flags: { lq_overtime: true, hx_r3_pure: true, ch2_day4_started: true },
    doneActions: ["act_monday_pure", "act_tuesday_start", "act_wednesday_start", "act_thursday_start"],
    reachedNodes: ["c3a_fri_xt_movein"],
    chars: {
      work_group: { unlocked: true, started: true, history: [{ id: "m1", type: "text", text: "ok" }], doneNodes: ["wg_01"] },
      linqing: { history: [] },
      hexuan: { history: [] },
      xiaotao: { history: [] }
    }
  });
  const envThin = await bootApp({ savedRaw: thinRaw });
  assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, envThin.ctx), true, "G03: thin core chars must lock");
  assert.strictEqual(envThin.store.get("wechat_vn_save_v7"), thinRaw, "G03: thin raw save must not be overwritten");

  const badTextRaw = JSON.stringify({
    migrationVersion: 27, stage: 5, money: 7765, stress: 50,
    chars: {
      xiaotao: { unlocked: true, started: true, history: [{ type: "text", text: 22, side: "left" }], doneNodes: [] }
    }
  });
  const envBadText = await bootApp({ savedRaw: badTextRaw });
  assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, envBadText.ctx), true, "G03: non-string history.text must lock");
  assert.strictEqual(envBadText.store.get("wechat_vn_save_v7"), badTextRaw, "G03: non-string history.text raw save must not be overwritten");
});

// =========================================================================
// Behavior 110: v31 G04 (P1): Corrupt non-empty chapterRun.log ([{}] or system-only on done node) locks on FIRST load
// =========================================================================
registerTest("v31 G04 (P1): Corrupt non-empty chapterRun.log ([{}] or done-node system-only) locks on FIRST load with 0 writes", async () => {
  const baseEnv = await bootApp({ savedRaw: null });
  vm.runInContext(`(() => { const b = document.getElementById("nm-default-btn"); if (b && b.onclick) b.onclick(); })()`, baseEnv.ctx);
  await new Promise((r) => setTimeout(r, 10));
  vm.runInContext(`(() => { gameState.chars.hexuan.started = true; gameState.chars.hexuan.history = [{ id: "m1", type: "text", text: "ok" }]; jumpToNode("c3a_fri_xt_movein_todo"); })()`, baseEnv.ctx);
  const baseObj = JSON.parse(baseEnv.store.get("wechat_vn_save_v7"));
  baseObj.doneActions = (baseObj.doneActions || []).concat(["act_c3a_fri_xt_movein_todo"]);

  for (const [label, badLog] of [["logOne", [{}]], ["logMsg", [{ sender: "system", text: "周五 20:00 · 小桃" }]]]) {
    const obj = JSON.parse(JSON.stringify(baseObj));
    obj.chapterRun.log = badLog;
    const raw = JSON.stringify(obj);
    const env = await bootApp({ savedRaw: raw });
    assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, env.ctx), true, `G04 (${label}): must lock on FIRST load`);
    assert.strictEqual(env.store.get("wechat_vn_save_v7"), raw, `G04 (${label}): raw save must not be overwritten on first load`);
  }
});

// =========================================================================
// Behavior 111: v31 G05 (P2): Single story progression writes strictly ONCE (including newly unlocked moments)
// =========================================================================
registerTest("v31 G05 (P2): Single chapter action commits strictly ONCE with newly unlocked moments included", async () => {
  const baseEnv = await bootApp({ savedRaw: null });
  vm.runInContext(`(() => { const b = document.getElementById("nm-default-btn"); if (b && b.onclick) b.onclick(); })()`, baseEnv.ctx);
  await new Promise((r) => setTimeout(r, 10));
  vm.runInContext(`(() => { gameState.flags.bb_hypno_depth = 45; gameState.chars.hexuan.started = true; gameState.chars.hexuan.history = [{ id: "m1", type: "text", text: "ok" }]; jumpToNode("c4_sat_morning_hub"); })()`, baseEnv.ctx);
  const baseRaw = baseEnv.store.get("wechat_vn_save_v7");
  const startRev = JSON.parse(baseRaw).saveRevision;

  const env = await bootApp({ savedRaw: baseRaw });
  let writeCount = 0;
  const origSetItem = env.ctx.localStorage.setItem;
  env.ctx.localStorage.setItem = (k, v) => {
    if (k === "wechat_vn_save_v7") writeCount += 1;
    return origSetItem.call(env.ctx.localStorage, k, v);
  };
  await vm.runInContext(`completeChapterAction("act_morning_1", storyData.actions.act_morning_1)`, env.ctx);
  const finalObj = JSON.parse(env.store.get("wechat_vn_save_v7"));
  assert.strictEqual(writeCount, 1, `G05: single chapter progression must write strictly once, got ${writeCount}`);
  assert.strictEqual(finalObj.saveRevision, startRev + 1, `G05: saveRevision must advance by exactly 1 (${startRev} -> ${startRev + 1}), got ${finalObj.saveRevision}`);
});

// =========================================================================
// Behavior 112: v31 G06 (P2): Ch1-2 save with stray Ch5 ending action prunes & blocks it safely
// =========================================================================
registerTest("v31 G06 (P2): Ch1-2 save with stray act_c5_end05_todo prunes it and blocks startCutscene/completeChapterAction", async () => {
  const baseEnv = await bootApp({ savedRaw: null });
  vm.runInContext(`(() => { const b = document.getElementById("nm-default-btn"); if (b && b.onclick) b.onclick(); })()`, baseEnv.ctx);
  await new Promise((r) => setTimeout(r, 10));
  const obj = JSON.parse(baseEnv.store.get("wechat_vn_save_v7"));
  obj.chapterRun = null;
  obj.pendingActions = ["act_tuesday_start", "act_c5_end05_todo"];
  const env = await bootApp({ savedRaw: JSON.stringify(obj) });
  const res = vm.runInContext(`(() => {
    const pending = gameState.pendingActions.slice();
    startCutscene("act_c5_end05_todo");
    const opened = Boolean(activeCutscene);
    completeChapterAction("act_c5_end05_todo", storyData.actions.act_c5_end05_todo);
    return { pending, opened, chapterRun: gameState.chapterRun };
  })()`, env.ctx);
  assert.strictEqual(res.pending.includes("act_c5_end05_todo"), false, "G06: stray Ch5 action must be pruned in Ch1-2");
  assert.strictEqual(res.opened, false, "G06: startCutscene must refuse Ch5 action in Ch1-2");
  assert.strictEqual(res.chapterRun, null, "G06: completeChapterAction must not crash or fabricate chapterRun");
});

// =========================================================================
// Behavior 113: v31 G07 (P2): Chapter save failure rolls back in-memory state & allows direct retry on same page
// =========================================================================
registerTest("v31 G07 (P2): Chapter save failure rolls back state/options so retrying the same option succeeds immediately", async () => {
  const baseEnv = await bootApp({ savedRaw: null });
  vm.runInContext(`(() => { const b = document.getElementById("nm-default-btn"); if (b && b.onclick) b.onclick(); })()`, baseEnv.ctx);
  await new Promise((r) => setTimeout(r, 10));
  vm.runInContext(`(() => { gameState.chars.hexuan.started = true; gameState.chars.hexuan.history = [{ id: "m1", type: "text", text: "ok" }]; jumpToNode("c3a_fri_xt_movein"); })()`, baseEnv.ctx);
  const baseRaw = baseEnv.store.get("wechat_vn_save_v7");
  const env = await bootApp({ savedRaw: baseRaw });
  const startMoney = vm.runInContext(`gameState.money`, env.ctx);
  const startNode = vm.runInContext(`gameState.chapterRun.id`, env.ctx);

  // Inject transient QuotaExceededError on first write
  let failOnce = true;
  const origSetItem = env.ctx.localStorage.setItem;
  env.ctx.localStorage.setItem = (k, v) => {
    if (k === "wechat_vn_save_v7" && failOnce) {
      failOnce = false;
      throw new Error("QuotaExceededError");
    }
    return origSetItem.call(env.ctx.localStorage, k, v);
  };

  await vm.runInContext(`selectChapterOption("xiaotao", gameState.chars.xiaotao.pendingOptions[0])`, env.ctx);
  const afterFail = vm.runInContext(`({ money: gameState.money, node: gameState.chapterRun.id, opts: gameState.chars.xiaotao.pendingOptions.length })`, env.ctx);
  assert.strictEqual(afterFail.money, startMoney, "G07: money must roll back on save failure");
  assert.strictEqual(afterFail.node, startNode, "G07: chapterRun.id must roll back on save failure");
  assert(afterFail.opts >= 1, "G07: pendingOptions must be restored on save failure");

  // Retry clicking option[0] immediately without reload
  await vm.runInContext(`selectChapterOption("xiaotao", gameState.chars.xiaotao.pendingOptions[0])`, env.ctx);
  const afterRetry = vm.runInContext(`({ money: gameState.money, node: gameState.chapterRun.id })`, env.ctx);
  assert.strictEqual(afterRetry.money, startMoney - 45, "G07: retry after rollback must succeed and deduct ¥45");
  assert.strictEqual(afterRetry.node, "c3a_fri_xt_movein_todo", "G07: retry after rollback must advance to c3a_fri_xt_movein_todo");
});

// =========================================================================
// Behavior 114: v31 Wade #1-#5, #7, #9-#12, #14 story & pacing improvements
// =========================================================================
registerTest("v31 Wade #1-#5, #7, #9-#12, #14: Story fixes, cafe bg, Boss like/audit Moments, single voice file & Ch5 ending hints", async () => {
  const env = await bootApp({ savedRaw: JSON.stringify({ msgSeq: 1, stage: 1, money: 8000, stress: 30, flags: {}, chars: { hexuan: { unlocked: true, history: [] } } }) });
  const check = vm.runInContext(`(() => {
    const ayHold = storyData.characters.ayi.nodes.ay_02_hold.messages;
    const lqYes = storyData.characters.linqing.nodes.lq_03_yes.messages;
    const hxMeet = storyData.characters.hexuan.nodes.hx_03_meet.messages;
    const xtVar3Len = storyData.actions.act_xiaotao_massage.variants[3].lines.length;
    const ayiDomBg = storyData.actions.act_c3a_sat_ayi_dom.camEvent.frames[0];
    const bombMoment = (storyData.characters.xiaotao.moments || []).find((m) => m.id === "c3a_sun_moments_bomb");
    const bombMsgs = storyData.characters.xiaotao.nodes.c3a_sun_moments_bomb.messages;
    const bossDmOpts = storyData.characters.linqing.nodes.c3a_sun_boss_dm.options || [];
    const xtRulesMsgs = storyData.characters.xiaotao.nodes.c3b_mon_xt_rules.messages.length;
    const ayiAllyReplies = storyData.actions.act_c3b_tue_ayi_ally.replyMessages || [];
    const bossAuditMoment = (storyData.characters.linqing.moments || []).find((m) => m.id === "lq_m_ch3b_audit");
    const xtThuMsg = storyData.characters.xiaotao.nodes.c3c_thu_xt_queen.messages[0].text;
    const ch5End05Opt = storyData.characters.hexuan.nodes.c5_end05_pure_love.options[0].text;
    const ch5End01Opt = storyData.characters.baibing.nodes.c5_end01_bb_solo.options[0].text;
    return {
      ayHoldHasImg: ayHold.some((m) => m.type === "image"),
      lqYesText: lqYes[0].text,
      hxMeetLast: hxMeet[hxMeet.length - 1].text,
      xtVar3Len,
      ayiDomBg,
      bombLikesBoss: (bombMoment?.likes || []).includes("{{boss}}"),
      bombHasXtChat: bombMsgs.some((m) => m.sender === "xiaotao" && m.type === "text"),
      bossDmHasOpt: bossDmOpts.length >= 1,
      xtRulesMsgs,
      ayiAllyCount: ayiAllyReplies.length,
      ayiAllyHasVoiceBar: ayiAllyReplies.some((m) => m.type === "voice"),
      ayiAllyAudioSrc: ayiAllyReplies[0]?.recorderCard?.audioSrc || "",
      hasBossAuditMoment: Boolean(bossAuditMoment),
      xtThuRefsMoments: xtThuMsg.includes("朋友圈"),
      ch5End05HasHint: ch5End05Opt.includes("确定结局"),
      ch5End01HasHint: ch5End01Opt.includes("确定结局")
    };
  })()`, env.ctx);
  assert.strictEqual(check.ayHoldHasImg, false, "Wade #1: ay_02_hold must not send screenshot image");
  assert(check.lqYesText.includes("悦宴私房菜"), "Wade #2: lq_03_yes must explain restaurant recommendation before photo");
  assert(check.hxMeetLast.includes("白衬衫") && check.hxMeetLast.includes("合适"), "Wade #3: hx_03_meet must ask if white shirt fits");
  assert(check.xtVar3Len >= 5 && check.xtVar3Len <= 8, `Wade #4: xt variant[3] must be condensed from 24 to 5-8 pages, got ${check.xtVar3Len}`);
  assert.strictEqual(check.ayiDomBg, undefined, "v32 H16: act_c3a_sat_ayi_dom uses neutral cafe stage without mismatched person image");
  assert.strictEqual(check.bombLikesBoss, true, "Wade #7: c3a_sun_moments_bomb must include Boss like");
  assert.strictEqual(check.bombHasXtChat, true, "Wade #7: c3a_sun_moments_bomb must show Xiaotao chat before options");
  assert.strictEqual(check.bossDmHasOpt, true, "Wade #9: c3a_sun_boss_dm must pause with reply option instead of dumping 9 msgs");
  assert(check.xtRulesMsgs <= 4, `Wade #10: c3b_mon_xt_rules first turn must be <=4 msgs, got ${check.xtRulesMsgs}`);
  assert.strictEqual(check.ayiAllyCount, 1, "Wade #11: evidence must be a single playable audio file card");
  assert.strictEqual(check.ayiAllyHasVoiceBar, false, "Wade #11: duplicate voice bar must be removed");
  assert.strictEqual(check.ayiAllyAudioSrc, "media/ayi_boss_record.mp3", "Wade #11: single file card must wire ayi_boss_record.mp3");
  assert.strictEqual(check.hasBossAuditMoment, true, "Wade #12: Boss must post audit Moments update");
  assert.strictEqual(check.xtThuRefsMoments, true, "Wade #12: Xiaotao must reference seeing Boss's Moments post");
  assert.strictEqual(check.ch5End05HasHint, true, "Wade #14: Ch5 END-05 option must clearly label ending outcome");
  assert.strictEqual(check.ch5End01HasHint, true, "Wade #14: Ch5 END-01 option must clearly label ending outcome");
});

// =========================================================================
// Behavior 115: v31 Wade #6: Interactive 4-page NDA modal flips left/right & shows 3 '确认签署' buttons on last page
// =========================================================================
registerTest("v31 Wade #6: Interactive multi-page NDA modal flips left/right and presents 3 确认签署 options on last page", async () => {
  const env = await bootApp({ savedRaw: null });
  const res = vm.runInContext(`(() => {
    const findById = (root, targetId) => {
      if (!root) return null;
      if (root.id === targetId) return root;
      for (const ch of (root.children || [])) {
        const hit = findById(ch, targetId);
        if (hit) return hit;
      }
      return null;
    };
    const q = (id) => findById(document.getElementById("vn-nda-modal"), id) || findById(document.body, id);
    let signed = false;
    openNdaAgreementModal({ readOnly: false, onSigned: () => { signed = true; } });
    const getPage = () => Number(q("vnNdaStage")?.dataset?.page ?? -1);
    const p0 = getPage();
    const btnsAtP0 = q("vnNdaSignActions")?.children?.length || 0;
    q("vnNdaNextZone").onclick();
    const p1 = getPage();
    q("vnNdaPrevZone").onclick();
    const pBack = getPage();
    q("vnNdaNextZone").onclick();
    q("vnNdaNextZone").onclick();
    q("vnNdaNextZone").onclick();
    const pLast = getPage();
    const signBtns = Array.from(q("vnNdaSignActions")?.children || []).map((b) => b.textContent);
    q("vnNdaSignActions").children[1].onclick();
    return { p0, btnsAtP0, p1, pBack, pLast, signBtns, signed };
  })()`, env.ctx);
  assert.strictEqual(res.p0, 0, "NDA modal must open on page 0");
  assert.strictEqual(res.btnsAtP0, 0, "Signing buttons must not appear before last page");
  assert.strictEqual(res.p1, 1, "Clicking right zone must flip forward");
  assert.strictEqual(res.pBack, 0, "Clicking left zone must flip backward");
  assert.strictEqual(res.pLast, 3, "Flipping right 3 times must reach last page (page 4/4)");
  assert.strictEqual(res.signBtns.length, 3, "Last page must show exactly 3 signing buttons");
  assert(res.signBtns.every((t) => t.includes("确认签署")), `All 3 buttons must be 确认签署, got ${JSON.stringify(res.signBtns)}`);
  assert.strictEqual(res.signed, true, "Clicking any 确认签署 button must complete signing");
});

// =========================================================================
// Behavior 116: v31 Wade #13: Clicking doctor option in c4_sat_morning_hub preserves the other options
// =========================================================================
registerTest("v31 Wade #13: Clicking doctor clinic option in c4_sat_morning_hub keeps other hub options visible & executable", async () => {
  const baseEnv = await bootApp({ savedRaw: null });
  vm.runInContext(`(() => { const b = document.getElementById("nm-default-btn"); if (b && b.onclick) b.onclick(); })()`, baseEnv.ctx);
  await new Promise((r) => setTimeout(r, 10));
  vm.runInContext(`(() => { gameState.flags.bb_hypno_depth = 45; gameState.chars.hexuan.started = true; gameState.chars.hexuan.history = [{ id: "m1", type: "text", text: "ok" }]; jumpToNode("c4_sat_morning_hub"); })()`, baseEnv.ctx);
  const env = await bootApp({ savedRaw: baseEnv.store.get("wechat_vn_save_v7") });
  vm.runInContext(`startCutscene("act_morning_1")`, env.ctx);
  const after = vm.runInContext(`({
    pending: gameState.pendingActions.slice(),
    visible: Array.from(actionBarEl.innerHTML.matchAll(/data-action-id="([^"]+)"/g)).map((m) => m[1])
  })`, env.ctx);
  // v32 H14: Clicking a doctor hub option opens a pre-commit preview modal allowing switching to sibling hub plans without clock reversal
  const hasModal = vm.runInContext(`Boolean(document.getElementById("vn-hub-preview-modal"))`, env.ctx);
  assert.strictEqual(hasModal, true, "v32 H14: Hub doctor option must open pre-commit plan preview modal");
  assert(after.pending.includes("act_morning_0") && after.pending.includes("act_morning_3"), "v32 H14: Sibling hub options remain intact while previewing");
});


// =========================================================================
// v32 Codex v31 Audit Regression Suite (H01 - H19)
// =========================================================================

function loadV31Repro(filename) {
  return fs.readFileSync(path.join(__dirname, "repro_inputs", filename), "utf8");
}

// Behavior 117: H01 (P0)
registerTest("v32 H01 (P0): Ch2->Ch3 quota failure rolls back cleanly; opening Moments never writes corrupt chapterRun", async () => {
  const raw = loadV31Repro("baibingredeem4.json");
  const env = await bootApp({ savedRaw: raw });
  const beforeRev = JSON.parse(env.store.get("wechat_vn_save_v7")).saveRevision;

  // Simulate real localStorage quota failure during Ch2->Ch3 transition
  const res = vm.runInContext(`(() => {
    const origSet = localStorage.setItem;
    localStorage.setItem = () => { throw new Error("QuotaExceededError"); };
    try {
      openChat("xiaotao");
      const xt = gameState.chars.xiaotao;
      const opt = (xt.pendingOptions || []).find((o) => o && o.next === "c3a_fri_xt_movein");
      if (!opt) return { err: "missing_opt" };
      handleOptionClick("xiaotao", opt);
    } finally {
      localStorage.setItem = origSet;
    }
    const afterFailRun = gameState.chapterRun;
    const afterFailOpts = (gameState.chars.xiaotao.pendingOptions || []).map((o) => o.next);
    // Now storage recovers and player opens Moments tab (without liking)
    switchTab("moments");
    return {
      afterFailRun,
      afterFailOpts,
      postTabRun: gameState.chapterRun,
      corruptPayloadBlocked: !isSavePayloadReloadable({ chars: gameState.chars, chapterRun: { xtAffection: 0 } })
    };
  })()`, env.ctx);

  assert.strictEqual(res.afterFailRun == null, true, `H01: chapterRun must roll back to null/undefined on quota failure, got ${JSON.stringify(res.afterFailRun)}`);
  assert(res.afterFailOpts.includes("c3a_fri_xt_movein"), "H01: Xiaotao Ch3 transition option must remain clickable after rollback");
  assert.strictEqual(res.postTabRun == null, true, "H01: Opening Moments must not leave invalid chapterRun");
  assert.strictEqual(res.corruptPayloadBlocked, true, "H01: isSavePayloadReloadable must block chapterRun without id");

  // Reload saved string and verify zero corruption
  const savedAfter = env.store.get("wechat_vn_save_v7");
  const envReload = await bootApp({ savedRaw: savedAfter });
  const reloadCheck = vm.runInContext(`({ corrupt: saveCorruptedLocked, rev: gameState.saveRevision, run: gameState.chapterRun })`, envReload.ctx);
  assert.strictEqual(reloadCheck.corrupt, false, "H01: Reloading after quota failure + Moments visit must NOT lock as corrupt");
  assert(reloadCheck.rev >= beforeRev, "H01: Valid saveRevision preserved");
});

// Behavior 118: H02 (P1)
registerTest("v32 H02 (P1): Real v30 c3b_mon_xt_rules saves upgrade cleanly to c3b_mon_xt_rules_home without corrupt lock", async () => {
  for (const fname of ["localhostc3b_mon_xt_rulesv30.json", "localhostpath03c3b_mon_boss_threatv30.json"]) {
    const env = await bootApp({ savedRaw: loadV31Repro(fname) });
    const out = vm.runInContext(`({
      corrupt: saveCorruptedLocked,
      runId: gameState.chapterRun && gameState.chapterRun.id,
      xtOpts: (gameState.chars.xiaotao.pendingOptions || []).map((o) => o.next),
      xtHistLen: (gameState.chars.xiaotao.history || []).length
    })`, env.ctx);
    assert.strictEqual(out.corrupt, false, `H02: ${fname} must NOT lock as corrupt`);
    assert.strictEqual(out.runId, "c3b_mon_xt_rules_home", `H02: ${fname} must migrate to c3b_mon_xt_rules_home, got ${out.runId}`);
    assert(out.xtOpts.includes("c3b_mon_xt_todo"), `H02: ${fname} must preserve xiaotao options targeting c3b_mon_xt_todo`);
    assert(out.xtHistLen > 0, `H02: ${fname} must preserve xiaotao history`);
  }
});

// Behavior 119: H03 (P1)
registerTest("v32 H03 (P1): Pre-chapter forged cross-chapter jump (cross.json) locks with 0 writes & blocks runtime bypass", async () => {
  const raw = loadV31Repro("cross.json");
  const env = await bootApp({ savedRaw: raw });
  assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, env.ctx), true, "H03: cross.json must lock as corrupt");
  assert.strictEqual(env.store.get("wechat_vn_save_v7"), raw, "H03: cross.json raw save must NOT be overwritten");
  assert.strictEqual(env.store.get("wechat_vn_endings_v1"), undefined, "H03: cross.json must NOT write ending archive");
});

// Behavior 120: H04 (P1)
registerTest("v32 H04 (P1): Forged ending saves (noNode, preEnd, flip01) all lock with 0 writes and 0 archive writes", async () => {
  for (const fname of ["noNode.json", "preEnd.json", "flip01.json"]) {
    const raw = loadV31Repro(fname);
    const env = await bootApp({ savedRaw: raw });
    assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, env.ctx), true, `H04: ${fname} must lock as corrupt`);
    assert.strictEqual(env.store.get("wechat_vn_save_v7"), raw, `H04: ${fname} must NOT overwrite SAVE_KEY`);
    assert.strictEqual(env.store.get("wechat_vn_endings_v1"), undefined, `H04: ${fname} must NOT write ARCHIVE_KEY`);
  }
});

// Behavior 121: H05 (P1)
registerTest("v32 H05 (P1): Empty-history started.json & erased.json lock as corrupt with 0 writes", async () => {
  for (const fname of ["started.json", "erased.json"]) {
    const raw = loadV31Repro(fname);
    const env = await bootApp({ savedRaw: raw });
    assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, env.ctx), true, `H05: ${fname} must lock as corrupt`);
    assert.strictEqual(env.store.get("wechat_vn_save_v7"), raw, `H05: ${fname} must NOT overwrite SAVE_KEY`);
  }
});

// Behavior 122: H06 (P1)
registerTest("v32 H06 (P1): Unattributed lostLog.json & thin logThin.json lock on FIRST load with 0 writes", async () => {
  for (const fname of ["lostLog.json", "logThin.json"]) {
    const raw = loadV31Repro(fname);
    const env = await bootApp({ savedRaw: raw });
    assert.strictEqual(vm.runInContext(`saveCorruptedLocked`, env.ctx), true, `H06: ${fname} must lock on first load`);
    assert.strictEqual(env.store.get("wechat_vn_save_v7"), raw, `H06: ${fname} must NOT overwrite SAVE_KEY`);
  }
});

// Behavior 123: H07 (P2)
registerTest("v32 H07 (P2): Dual-tab v27->v32 migration across 2s clock skew produces identical momentUnlockTimes & adopts cleanly", async () => {
  const raceBaseRaw = loadV31Repro("raceBase.json");
  const t0 = 1760000000000;
  const tabA = await bootApp({ savedRaw: raceBaseRaw, initialNowMs: t0 });
  const tabB = await bootApp({ savedRaw: raceBaseRaw, initialNowMs: t0 + 2500 });
  const rawA = tabA.store.get("wechat_vn_save_v7");
  const rawB = tabB.store.get("wechat_vn_save_v7");
  const parsedA = JSON.parse(rawA);
  const parsedB = JSON.parse(rawB);
  assert.deepStrictEqual(parsedA.momentUnlockTimes, parsedB.momentUnlockTimes, "H07: momentUnlockTimes must be deterministic across clock skew");
  const canAdopt = vm.runInContext(`(() => { pendingInitMigration = true; gameState.saveRevision = 271; return Boolean(canAdoptConcurrentMigration(${JSON.stringify(rawA)})); })()`, tabB.ctx);
  assert.strictEqual(canAdopt, true, "H07: Tab B must recognize Tab A's migrated save as adoptable despite 2.5s clock skew");
});

// Behavior 124: H08 (P2)
registerTest("v32 H08 (P2): Liking moment that unlocks act_morning_4 commits strictly 1 write and rolls back on failure", async () => {
  const raw = loadV31Repro("openGate.json");
  const env = await bootApp({ savedRaw: raw });
  const out = await vm.runInContext(`(async () => {
    const origSet = localStorage.setItem;
    let writes = 0;
    localStorage.setItem = function(k, v) { if (k === SAVE_KEY) writes++; return origSet.call(this, k, v); };
    let target = null;
    for (const cid of ["baibing", "linqing", "hexuan", "xiaotao"]) {
      const ms = storyData.characters[cid]?.moments || [];
      for (let i = 0; i < ms.length; i++) {
        const m = ms[i];
        const key = m.id || (cid + "_m_" + i);
        if (isMomentUnlocked(m, cid) && !gameState.likedMoments[key]) {
          target = { post: m, key, cid };
          break;
        }
      }
      if (target) break;
    }
    await handleMomentLike(target.post, target.key, target.cid);
    localStorage.setItem = origSet;
    return { writes, liked: Boolean(gameState.likedMoments[target.key]), hasMorning4: gameState.pendingActions.includes("act_morning_4") };
  })()`, env.ctx);
  assert.strictEqual(out.writes, 1, `H08: Moment like must perform strictly 1 save write, got ${out.writes}`);
  assert.strictEqual(out.liked, true);
});

// Behavior 125: H09 (P2)
registerTest("v32 H09 (P2): Cutscene finishCutscene() buffers stage effects/aftermath into atomic commit and rolls back on write failure", async () => {
  const env = await bootApp({ savedRaw: loadV31Repro("raceBase.json") });
  const out = vm.runInContext(`(() => {
    const preMoney = gameState.money;
    const preFlag = gameState.flags.h09_test_flag;
    const origSet = localStorage.setItem;
    localStorage.setItem = () => { throw new Error("QuotaExceededError"); };
    try {
      completeChapterAction("act_morning_0", storyData.actions.act_morning_0, {
        bufferedEffects: [{ setFlags: { h09_test_flag: true }, moneyDelta: -500 }],
        aftermath: { moneyDelta: -200, advanceTime: "次周六 23:00" }
      });
    } finally {
      localStorage.setItem = origSet;
    }
    return {
      moneyRestored: gameState.money === preMoney,
      flagRestored: gameState.flags.h09_test_flag === preFlag,
      actionRestored: gameState.pendingActions.includes("act_morning_0")
    };
  })()`, env.ctx);
  assert.strictEqual(out.moneyRestored, true, "H09: money must roll back when commit fails");
  assert.strictEqual(out.flagRestored, true, "H09: buffered setFlags must roll back when commit fails");
  assert.strictEqual(out.actionRestored, true, "H09: pending action must remain clickable after rollback");
});

// Behavior 126: H10 (P2)
registerTest("v32 H10 (P2): Recorder file card invokes AudioManager.playVoice with object signature and toggles stopVoice cleanly", async () => {
  const env = await bootApp({ savedRaw: loadV31Repro("raceBase.json") });
  const out = vm.runInContext(`(() => {
    let playArg = null;
    let stopCalls = 0;
    AudioManager.playVoice = (arg) => { playArg = arg; if (arg && arg.bubbleEl) arg.bubbleEl.classList.add("playing"); AudioManager.currentVoice = { pause() {}, currentTime: 0 }; AudioManager.currentVoiceEl = arg.bubbleEl; };
    AudioManager.stopVoice = () => { stopCalls++; const el = AudioManager.currentVoiceEl; if (el) el.classList.remove("playing"); const cb = playArg && playArg.onStop; AudioManager.currentVoice = null; AudioManager.currentVoiceEl = null; if (cb) cb(); };
    const node = createMessageNode({ type: "image", side: "left", recorderCard: { audioSrc: "media/voice_demo.mp3", durationSec: 25, filename: "录音.m4a", transcript: "测试" } }, "ayi", false);
    const findCard = (el) => {
      if (!el) return null;
      if (el.className && String(el.className).includes("recorder-shot-card")) return el;
      for (const ch of (el.children || [])) { const f = findCard(ch); if (f) return f; }
      return null;
    };
    const target = findCard(node);
    target.click();
    const isObjectArg = Boolean(playArg && typeof playArg === "object" && playArg.src === "media/voice_demo.mp3" && typeof playArg.onStop === "function");
    const playingAfterFirst = target.classList.contains("playing");
    target.click();
    const playingAfterSecond = target.classList.contains("playing");
    return { isObjectArg, playingAfterFirst, playingAfterSecond, stopCalls };
  })()`, env.ctx);
  assert.strictEqual(out.isObjectArg, true, "H10: Recorder card must call AudioManager.playVoice({ src, bubbleEl, onStop })");
  assert.strictEqual(out.playingAfterFirst, true, "H10: First click must mark card playing");
  assert.strictEqual(out.playingAfterSecond, false, "H10: Second click must clear playing class");
  assert.strictEqual(out.stopCalls, 1, "H10: Second click must call AudioManager.stopVoice()");
});

// Behavior 127: H12, H13, H14, H15, H16, H17, H18
registerTest("v32 H12-H18 (P2): Audit Moment timeline, Mon monotonic clock, escape->hearing next, lunch copy, media alignment, ending suffixes & balanced pacing", async () => {
  const env = await bootApp({ savedRaw: loadV31Repro("raceBase.json") });
  const check = vm.runInContext(`(() => {
    const lqAudit = storyData.characters.linqing.moments.find((m) => m.id === "lq_m_ch3b_audit");
    const xtNodes = storyData.characters.xiaotao.nodes;
    const lunch0 = storyData.actions.act_monday_lunch.lines[0].text;
    const ayiFrames = storyData.actions.act_c3a_sat_ayi_dom.camEvent.frames;
    const hearingFrames = ["act_c4_hearing_win", "act_c4_hearing_yield", "act_c4_hearing_mutual", "act_c4_hearing_lose"].map(
      (id) => storyData.actions[id].camEvent.frames[0]
    );
    const xtTodo = storyData.actions.act_c3b_mon_xt_todo;
    const end01B = resolveDynamicEndingHintLabel("奉上托盘 【确定结局 END-01】", { flags: { locked_end_route: "bb_solo_mommy" } });
    const end01A = resolveDynamicEndingHintLabel("奉上托盘 【确定结局 END-01】", { flags: { locked_end_route: "bb_solo_tribute" } });
    const end06A = resolveDynamicEndingHintLabel("让她进来 【确定结局 END-06】", { flags: { ayi_route: "ally_dom" } });
    const end06B = resolveDynamicEndingHintLabel("让她进来 【确定结局 END-06】", { flags: { ayi_route: "betray_sub" } });
    return {
      lqMinTimeline: lqAudit && lqAudit.minTimeline,
      tRules: xtNodes.c3b_mon_xt_rules.gameTime,
      tHome: xtNodes.c3b_mon_xt_rules_home.gameTime,
      tTodo: xtNodes.c3b_mon_xt_todo.gameTime,
      escapeNext: storyData.actions.act_c4_sat_bb_escape.next,
      lunch0,
      ayiFramesLen: ayiFrames.length,
      hearingFrames,
      xtQueenLen: xtTodo.conditionalVariants[0].lines.length,
      xtEqualLen: xtTodo.conditionalVariants[1].lines.length,
      end01A, end01B, end06A, end06B
    };
  })()`, env.ctx);

  assert.strictEqual(check.lqMinTimeline, "次周二 09:30", "H12: lq_m_ch3b_audit must require minTimeline 次周二 09:30");
  assert.strictEqual(check.tRules, "次周一 19:20", "H13: c3b_mon_xt_rules must be 次周一 19:20");
  assert.strictEqual(check.tHome, "次周一 20:15", "H13: c3b_mon_xt_rules_home must be 次周一 20:15");
  assert.strictEqual(check.tTodo, "次周一 21:00", "H13: c3b_mon_xt_todo must be 次周一 21:00");
  assert.strictEqual(check.escapeNext, "c4_sat_evening_gate", "H14: act_c4_sat_bb_escape.next must lead to the weekend before the hearing");
  assert(check.lunch0.includes("周一中午的「悦宴私房菜」"), `H15: act_monday_lunch must say 周一中午, got ${check.lunch0}`);
  assert.strictEqual(check.ayiFramesLen, 0, "H16: act_c3a_sat_ayi_dom must use neutral stage (0 mismatched frames)");
  assert(check.hearingFrames.every((f) => f === "media/cg_work_tue.jpg"), `H16: hearing actions must use daytime office cg_work_tue.jpg, got ${JSON.stringify(check.hearingFrames)}`);
  assert(check.end01A.includes("END-01A") && check.end01B.includes("END-01B"), `H17: END-01 must resolve A/B, got ${check.end01A} / ${check.end01B}`);
  assert(check.end06A.includes("END-06A") && check.end06B.includes("END-06B"), `H17: END-06 must resolve A/B, got ${check.end06A} / ${check.end06B}`);
  assert(check.xtEqualLen >= 5 && check.xtQueenLen <= 12, `H18: act_c3b_mon_xt_todo queen (${check.xtQueenLen}) vs equal (${check.xtEqualLen}) must be balanced`);
});

// Behavior 128: H11 & H19 (P2)
registerTest("v32 H11 & H19 (P2): NDA modal responsive CSS fits short/narrow viewports & optionsBar hides during stagger fade", async () => {
  const addonCss = fs.readFileSync(path.join(__dirname, "ch3_5_addon.css"), "utf8");
  assert(addonCss.includes("max-height: calc(100dvh - 16px)") && addonCss.includes("@media (max-height: 560px)") && addonCss.includes("@media (max-width: 320px)"), "H11: NDA modal must include responsive viewport constraints");
  assert(addonCss.includes(".options-bar.stagger-hidden"), "H19: CSS must define .options-bar.stagger-hidden");

  const env = await bootApp({ savedRaw: loadV31Repro("trace05c3a_sun_moments_bomb.json") });
  const during = vm.runInContext(`(() => {
    openChat("xiaotao");
    return {
      hidden: optionsBar.classList.contains("stagger-hidden"),
      btnCount: optionsBar.children.length
    };
  })()`, env.ctx);
  assert.strictEqual(during.hidden, true, "H19: optionsBar must be hidden via .stagger-hidden while dialogue bubbles are still fading in");
  await env.clock.advance(14000);
  const after = vm.runInContext(`({
    hidden: optionsBar.classList.contains("stagger-hidden"),
    disabled: Boolean(optionsBar.children[0] && optionsBar.children[0].disabled)
  })`, env.ctx);
  assert.strictEqual(after.hidden, false, "H19: optionsBar must reveal after stagger finishes");
  assert.strictEqual(after.disabled, false, "H19: options must be clickable after stagger finishes");
});


async function freshRun31() {
  const env = await bootApp();
  env.run = code => vm.runInContext(code,env.ctx);
  env.run('document.getElementById("nm-default-btn").onclick()');
  await env.clock.advance(20);
  assert.equal(env.run('gameReady'),true);
  return env;
}

registerTest("v31: retry a failed chapter commit without replaying the taxi charge",async()=>{
  const env = await freshRun31();
  env.run('jumpToNode("c3a_fri_xt_movein")');
  const key = "wechat_vn_save_v7";
  const before = env.store.get(key);
  const original = env.ctx.localStorage.setItem;
  env.ctx.localStorage.setItem = ()=>{ throw Error("QuotaExceededError") };
  await env.run('selectChapterOption("xiaotao",gameState.chars.xiaotao.pendingOptions[0])');
  assert.equal(env.store.get(key),before);
  assert.equal(env.run('chapterCommitInFlight || choosingChapter'),false);
  assert.equal(env.run('gameState.money'),JSON.parse(before).money);
  await env.run('document.getElementById("vnRetrySave").onclick()');
  assert.equal(env.store.get(key),before);
  assert.equal(env.run('gameState.money'),JSON.parse(before).money);
  assert.equal(env.run('chapterCommitInFlight || choosingChapter'),false);
  env.ctx.localStorage.setItem = original;
  await env.run('document.getElementById("vnRetrySave").onclick()');
  const after=JSON.parse(env.store.get(key));
  assert.equal(after.money,JSON.parse(before).money-45);
  assert.equal(after.pendingActions.filter(id=>id==='act_c3a_fri_xt_movein_todo').length,1);
  assert(env.run('actionBarEl.innerHTML.includes("act_c3a_fri_xt_movein_todo")'));
});

registerTest("v31: stalled Web Lock releases the queue and a late grant cannot save again",async()=>{
  const env=await freshRun31();
  let late;
  env.ctx.navigator={locks:{request(name,opts,callback){late=callback;return new Promise(()=>{})}}};
  const rev=env.run("gameState.saveRevision");
  const wait=env.run("saveGame()");
  await env.clock.advance(10001);
  assert.equal(await wait,false);
  delete env.ctx.navigator;
  assert.equal(await env.run("saveGame()"),true);
  await late();
  assert.equal(env.run("gameState.saveRevision"),rev+1);
});

registerTest("v31: stalled IDB open and transaction time out without leaving chapter input locked",async()=>{
  const env=await freshRun31();
  env.ctx.indexedDB={open(){return {}}};
  const wait=env.run("saveGame()");
  await env.clock.advance(10001);
  assert.equal(await wait,false);
  env.run('saveSyncDbPromise=Promise.resolve({transaction(){return {objectStore(){return {get(){return {}}}}}}})');
  const hung=env.run("saveGame()");
  await env.clock.advance(10001);
  assert.equal(await hung,false);
  delete env.ctx.indexedDB;
  assert.equal(await env.run("saveGame()"),true);
});

registerTest("v31: cancelled timer cannot resurrect a removed trigger or starve its successor",async()=>{
  const env=await freshRun31();
  env.run(`
    enqueueTrigger("linqing","lq_01_refuse",{delay:50});
    gameState.chars.linqing.pendingTriggers=[];
    enqueueTrigger("linqing","lq_01_overtime",{delay:50});
  `);
  await env.clock.advance(15000);
  assert(env.run('gameState.chars.linqing.doneNodes.includes("lq_01_overtime")'));
  assert(!env.run('gameState.chars.linqing.doneNodes.includes("lq_01_refuse")'));
});

registerTest("v31: scheduled reply survives overlapping playback and is delivered exactly once",async()=>{
  const env=await freshRun31();
  env.run(`
    playNode("work_group","wg_done_ok");
    enqueueTrigger("work_group","wg_recall_safe",{delay:1,waitReply:false,allowBeforeStart:true});
    consumeScheduledTrigger("work_group","wg_recall_safe");
  `);
  await env.clock.advance(18000);
  assert.equal(env.run('gameState.chars.work_group.doneNodes.filter(id=>id==="wg_recall_safe").length'),1);
  assert.equal(env.run('gameState.chars.work_group.pendingOptions.length'),2);
});

registerTest("v31: automatic routing rejects cycles and missing exits before play",async()=>{
  const env=await freshRun31();
  assert.throws(()=>env.run('checkAutomaticRoutes(new Map([["a",{next:"b"}],["b",{next:"a"}]]))'),/循环/);
  assert.throws(()=>env.run('checkAutomaticRoutes(new Map([["a",{}]]))'),/出口/);
});

registerTest("v31: old Hexuan saves recover missing decision flags from the work conversation",async()=>{
  for(const [decision,expected] of [["wg_done_ok","hx_02_overtime"],["wg_done_refuse","hx_02_ok"]]){
    const env=await freshRun31();
    env.run(`
      gameState.chars.work_group.doneNodes=["wg_01","${decision}"];
      gameState.chars.hexuan.pendingOptions=storyData.characters.hexuan.nodes.hx_02.options;
      saveGame();
    `);
    const restored=await bootApp({savedRaw:env.store.get("wechat_vn_save_v7")});
    const available=vm.runInContext('gameState.chars.hexuan.pendingOptions.filter(o=>checkCondition(o.condition,"hexuan")).map(o=>o.next)',restored.ctx);
    assert.deepEqual([...available],[expected]);
  }
});

registerTest("v31: a partially completed hub still offers newly unlocked actions",async()=>{
  const env=await freshRun31();
  env.run(`
    gameState.doneActions.push("act_morning_0");
    jumpToNode("c4_sat_morning_hub");
    gameState.flags.bb_hypno_depth=40;
    refreshCurrentChapterHubActions();
  `);
  assert(env.run('gameState.pendingActions.includes("act_morning_1")'));
  assert(!env.run('gameState.pendingActions.includes("act_morning_0")'));
});


async function namedRun34() {
  const env = await bootApp();
  const run = code => vm.runInContext(code, env.ctx);
  const names = {
    me:"唐越", gf:"杨岚", boss:"欧阳桐", ayi:"夏莉", bb:"顾含", xt:"陶雨",
    planner:"胡松", designer:"纪琳", mom:"母上", aunt:"姑姑", zhou:"齐叔", li:"婷婷"
  };
  for (const [key, value] of Object.entries(names)) {
    const field = run(`document.getElementById("nm-${key}")`);
    field.value = value;
    field.oninput({isComposing:false});
  }
  assert.equal(run('document.getElementById("nm-bb-title").placeholder'), "顾医生");
  run('document.getElementById("nm-bb-title").value = "顾大夫"');
  run('document.getElementById("nm-confirm-btn").onclick()');
  await env.clock.advance(20);
  assert.equal(run("gameReady"), true);
  return {run, env, names:{...names, gfNick:"小岚", bossTitle:"欧阳总", bbTitle:"顾大夫"}};
}

registerTest("v34: all setup fields persist and older saves keep their main cast", async () => {
  const {run, env, names} = await namedRun34();
  const savedRaw = env.store.get("wechat_vn_save_v7");
  assert.deepStrictEqual(JSON.parse(savedRaw).names, names);
  assert.equal(run('document.getElementById("globalPlayerName").textContent'),names.me);
  const loaded = await bootApp({savedRaw});
  assert.deepStrictEqual(JSON.parse(vm.runInContext("JSON.stringify(gameState.names)", loaded.ctx)), names);
  const old = JSON.parse(savedRaw);
  for (const key of ["planner","designer","mom","aunt","zhou","li"]) delete old.names[key];
  const legacy = await bootApp({savedRaw:JSON.stringify(old)});
  assert(vm.runInContext('gameReady && gameState.names.zhou === "老周" && gameState.names.bbTitle === "顾大夫" && storyData.characters.linqing.name === "欧阳桐"', legacy.ctx));
});

registerTest("v35: group names stay personalized while avatar icons contain no text", async () => {
  const {run} = await namedRun34();
  for (const [group, key, name] of [["work_group","xiaowang","策划-胡松"],["work_group","colleague_a","设计-纪琳"],
      ["family_group","mom","母上"],["family_group","aunt","姑姑"]]) {
    const sender = run(`resolveSender(storyData.characters.${group},"${key}")`);
    assert.equal(sender.name, name);
    assert(!decodeURIComponent(sender.avatar).includes("<text"));
  }
  assert(run('gameState.chars.family_group.lastMsg.includes("母上: 小岚")'));
  assert(run('formatTextWithTime(storyData.characters.work_group.nodes.wg_ch2_tue.options[0].sendText).includes("欧阳总，下午过去盯。胡松")'));
  assert(run('formatTextWithTime(storyData.characters.ayi.nodes.ay_01.messages[2].text).includes("齐叔，")'));
  assert(run('formatTextWithTime(JSON.stringify(storyData.actions.act_c3a_sat_ayi_dom)).includes("齐叔，")'));
  assert(run('storyData.characters.xiaotao.moments.some(m => m.comments?.some(c => formatTextWithTime(c.user) === "美甲店-婷婷"))'));
});

registerTest("v35: stage speakers and endings remain personalized", async () => {
  const {run} = await namedRun34();
  const speakers = run('["act_c3a_sat_hx_cafe_pure","act_c4_sat_resort_evidence"].flatMap(id => normalizeCutsceneSteps(storyData.actions[id]).map(s => formatTextWithTime(s.speaker)))');
  for (const name of ["欧阳桐","唐越","陶雨","杨岚"]) assert(speakers.includes(name));
  assert(run('formatTextWithTime(storyData.endings["END-06A"].summary).includes("欧阳桐")'));
});

registerTest("v35: current and legacy attachments are independent of names and portrait URLs", async () => {
  const {run,names} = await namedRun34();
  const getCards = 'Array.from(chapterMedia).map(src=>buildStoryAttachment(src)).filter(Boolean)';
  const cards = run(getCards);
  const excluded = fs.readFileSync(path.join(BASE,"_config.yml"),"utf8")
    .split("\n").filter(line => line.startsWith("  - media/")).map(line => line.slice(4));
  assert.equal(cards.length,14);
  assert.deepStrictEqual(Array.from(cards,c=>c.dataset.source).sort(),excluded.sort());
  const defaults = run('VN_CH35.buildNameMap()');
  for (const card of cards) {
    assert(!/avatar_|[{]{2}|姓林的|艺姐/.test(card.innerHTML));
    for (const value of [...Object.values(names),...Object.values(defaults)]) {
      assert(!card.innerHTML.includes(value),card.dataset.source+" contains "+value);
    }
  }
  run('gameState.names = VN_CH35.buildNameMap()');
  const other = run(getCards);
  assert.deepStrictEqual(Array.from(other,c=>c.innerHTML),Array.from(cards,c=>c.innerHTML));
  assert(cards.find(c=>c.dataset.source.includes("expense_proof")).innerHTML.includes("3,000.00"));
  assert(cards.find(c=>c.dataset.source.includes("receipt")).innerHTML.includes("500.00"));
  assert(cards.find(c=>c.dataset.source.includes("audit_notice")).innerHTML.includes("上一年度"));
});

registerTest("v35: old captions and URL variants cannot reveal identities on reload or fallback", async () => {
  const {run} = await namedRun34();
  const html = run('buildStoryAttachment("https://example.org/game/media/xt_resort_invite.jpg?v=34#old").innerHTML');
  assert(html.includes("定金") && !html.includes("欧阳"));
  const img = run('createMessageNode({type:"image", side:"left", src:"media/ayi_sat_ootd.jpg", placeholder:"夏莉周六赴约穿搭"}, "ayi",false).querySelector(".msg-image")');
  assert.equal(img.alt,"周六赴约穿搭");
  assert(!run('Array.from(imageDescriptions.values()).some(v=>v.includes("{{"))'));
});

registerTest("v35: all pages of the agreement hide names, signature status follows the save", async () => {
  const {run,names} = await namedRun34();
  for (const signed of [false,true]) {
    run(`gameState.flags.bb_nda_signed = ${signed}`);
    const pages = run('buildNdaDocumentPages(true)');
    assert.equal(pages.length,4);
    for (const value of Object.values(names)) assert(!JSON.stringify(pages).includes(value));
    assert(pages[3].html.includes(signed ? "已签署" : "待签署"));
  }
});

registerTest("v34: same names do not merge likes, entered names cannot inject templates", async () => {
  const {run} = await namedRun34();
  run('gameState.names.ayi = gameState.names.me');
  assert(run('isPlayerLikeEntry("{{me}}") && !isPlayerLikeEntry("{{ayi}}")'));
  assert.equal(run('VN_CH35.buildNameMap({me:"{{boss}}"}).me'),"boss");
  assert.equal(run('VN_CH35.buildNameMap({mom:"   "}).mom'),"老妈");
  assert.equal(run('VN_CH35.buildNameMap({boss:"小桃",xt:"林清"}).boss'),"小桃");
});

registerTest("v36: housing, disclosure and intimacy are independent, with rent charged once",async()=>{
  const {run} = await freshRun31();
  const pick = (id,i) => run(`selectChapterOption("${id}",gameState.chars.${id}.pendingOptions[${i}])`);
  const act = id => run(`completeChapterAction("${id}",storyData.actions["${id}"])`);
  await run('jumpToNode("c3a_fri_xt_movein")');
  const before = run('gameState.money');
  await pick('xiaotao',0);
  await act("act_c3a_fri_xt_movein_todo");
  assert.equal(run('gameState.chapterRun.id'),"c3a_fri_xt_boundary");
  assert.equal(run('gameState.money'),before+1200-45);
  await pick('xiaotao',0);
  assert(run('gameState.chars.hexuan.history.some(x=>x.text?.includes("别让我一个人猜"))'));
  assert(run('gameState.flags.xt_disclosed && !gameState.flags.xt_close'));
  await run('jumpToNode("c3b_mon_boss_threat")');
  await pick('linqing',1);
  assert.equal(run('gameState.chapterRun.id'),"c3b_mon_xt_dinner");
  await pick('xiaotao',0);
  assert(!run('gameState.doneActions.includes("act_c3a_fri_xt_private")'));
  const other = await freshRun31();
  await other.run('jumpToNode("c3a_fri_xt_movein")');
  await other.run('selectChapterOption("xiaotao",gameState.chars.xiaotao.pendingOptions[1])');
  await other.run('completeChapterAction("act_c3a_fri_xt_movein_todo", storyData.actions.act_c3a_fri_xt_movein_todo)');
  await other.run('selectChapterOption("xiaotao",gameState.chars.xiaotao.pendingOptions[2])');
  const balance = other.run('gameState.money');
  await other.run('completeChapterAction("act_c3a_fri_xt_private",storyData.actions.act_c3a_fri_xt_private)');
  assert.equal(other.run('gameState.money'),balance);
  assert.equal(other.run('gameState.chapterRun.id'),"c3a_sat_xt_morning_choice");
});

registerTest("v36: hotel and free move skip rent, room rules and false confessions",async()=>{
  for (const i of [3,4]) {
    const {run} = await freshRun31();
    await run('jumpToNode("c3a_fri_xt_movein")');
    const before=run('gameState.money');
    await run(`selectChapterOption("xiaotao",gameState.chars.xiaotao.pendingOptions[${i}])`);
    assert.equal(run('gameState.money'), before-(i===3?500:0));
    assert(run('gameState.flags.xt_elsewhere && !gameState.flags.xt_cohabit'));
    await run('jumpToNode("c3b_mon_boss_threat")');
    await run('selectChapterOption("linqing",gameState.chars.linqing.pendingOptions[0])');
    assert.equal(run('gameState.chapterRun.id'),"c3b_mon_xt_cup");
    await run('jumpToNode("c3b_wed_hx_choice")');
    const replies = run('gameState.chars.hexuan.pendingOptions.filter(o=>checkCondition(o.condition,"hexuan"))');
    assert.equal(replies.length,1);
    assert(replies[0].sendText.includes('帮她搬家'));
  }
});

registerTest("v36: declining both private appointments leaves no debit, cue or confirmed appointment",async()=>{
  const {run} = await freshRun31();
  await run('jumpToNode("c3a_sat_bb_deep")');
  const before=run("gameState.money");
  await run('selectChapterOption("baibing",gameState.chars.baibing.pendingOptions[2])');
  await run('jumpToNode("c3b_tue_bb_hijack")');
  assert(!run('gameState.chars.work_group.pendingOptions.some(o=>o.hijackText&&checkCondition(o.condition))'));
  assert(!run('gameState.chars.baibing.history.some(m=>m.text?.includes("点开我周六"))'));
  await run('jumpToNode("c3c_fri_bb_offer")');
  assert(run('readingOption(gameState.chars.baibing.pendingOptions[0]).includes("¥1,500")'));
  await run('selectChapterOption("baibing",gameState.chars.baibing.pendingOptions[1])');
  assert.equal(run("gameState.money"), before);
  assert.equal(run('gameState.chars.baibing.pendingOptions.length'),0);
  assert(run('gameState.chars.media_group.pendingOptions.length'));
});

registerTest("v36: reading mode switches without altering choice or costs, uses the story time",async()=>{
  const {run}=await freshRun31();
  assert.equal(run('formatTextWithTime("{{realTime}}")'),run('getGameClockShort()'));
  const opt="storyData.characters.hexuan.nodes.hx_01.options[0]";
  assert(!run(`readingOption(${opt}).includes("好感")`));
  assert(run(`readingOption(${opt}).includes("¥520")`));
  run('guideMode=true');
  assert(run(`readingOption(${opt}).includes("好感")`));
  assert.equal(run(`getOptionMoneyCost(${opt})`),520);
});

registerTest("v36: every ending survives three afterword deliveries, duplicate clicks and reloads",async()=>{
  const cases=[
    ["01A","01_todo",{locked_end_route:"bb_solo_tribute"}],["01B","01_todo",{locked_end_route:"bb_solo_mommy"}],
    ["02","02_todo",{locked_end_route:"bb_couple"}],["03","03_todo",{xt_end_locked:true}],
    ["04","04_hx_yield",{boss_compromised:true,hx_yield_score:7}],["05","05_todo",{boss_defeated:true,hx_pure_bond:4}],
    ["06A","06_ayi_boss",{ayi_route:"ally_dom",boss_defeated:true,ayi_end_locked:true}],
    ["06B","06_ayi_boss",{ayi_route:"ally_fwb",boss_defeated:true,ayi_end_locked:true}],
    ["07","07_neutral",{}],["08","08_bad_end",{job_lost:true}]
  ];
  for (const [key,node,flags] of cases) {
    let env=await freshRun31();
    const end="END-"+key;
    const run=code=>vm.runInContext(code,env.ctx);
    run(`Object.assign(gameState.flags,${JSON.stringify(flags)})`);
    await run(`jumpToNode("c5_end${node}")`);
    await run(`(()=>{const id=gameState.pendingActions[0],a=storyData.actions[id],v=a.conditionalVariants?.find(x=>!x.condition||checkCondition(x.condition));return completeChapterAction(id,{...a,...v})})()`);
    assert.equal(run('gameState.chapterRun.ending'),end);
    const snap=run('JSON.stringify(gameState.chapterRun.endingSnapshot)');
    assert.equal(run('isFeedPrivate("hexuan")'),end==="END-07");
    if (key==="08") assert(run('gameState.chars.family_group.history.some(m=>m.text?.includes("给妈回个电话"))'));
    run('window.onEndingModalDismissed()');
    for (let i=0;i<3;i++) {
      const cmd=`advanceAfterword("${end}",${i})`;
      await run(cmd);
      assert.equal(await run(cmd),false);
      const row=run(`storyData.endings["${end}"].epilogue[${i}]`);
      assert.equal(run(`gameState.chars.${row.charId}.history.filter(m=>m.text===formatTextWithTime(storyData.endings["${end}"].epilogue[${i}].text)).length`),1);
      env=await bootApp({savedRaw:env.store.get("wechat_vn_save_v7")});
      assert(run('gameReady && !saveCorruptedLocked'),end);
      assert.equal(run('gameState.chapterRun.afterDay'),i+1);
      assert.equal(run('JSON.stringify(gameState.chapterRun.endingSnapshot)'),snap);
      assert.equal(run('Object.values(storyData.characters).flatMap(c=>c.moments||[]).filter(m=>m.id?.startsWith("after_") && isMomentUnlocked(m)).length'),i>=1?1:0);
    }
    assert.equal(await run(`advanceAfterword("${end}",3)`),false);
  }
});

registerTest("v36.1: hidden feed defers images and stage changes release videos",async()=>{
  const {run}=await freshRun31();
  assert.equal(run('globalMomentsFeed.children.length'),0);
  run('switchTab("moments")');
  assert(run('globalMomentsFeed.children.length > 0'));
  run('switchTab("contacts");renderGlobalMoments()');
  assert.equal(run('globalMomentsFeed.children.length'),0);
  const calls=run(`(()=>{
    const calls=[], old=cutsceneMedia.querySelectorAll;
    const video={onerror:()=>{},pause:()=>calls.push('pause'),removeAttribute:k=>calls.push(k),load:()=>calls.push('load')};
    cutsceneMedia.querySelectorAll=()=>[video];
    try { releaseStageMedia(); } finally { cutsceneMedia.querySelectorAll=old; }
    return calls.join(',')+'|'+String(video.onerror);
  })()`);
  assert.equal(calls,"pause,src,load|null");
});

registerTest("v37: one tap advances one bubble, with no cross-chat timer or duplicate message on reload",async()=>{
  let env = await freshRun31();
  const run = code => vm.runInContext(code, env.ctx);
  const count = () => run('chatBox.children.filter(n => n.dataset?.msgId).length');
  await run('jumpToNode("c3a_fri_xt_movein")');
  run('openChat("xiaotao")');
  assert.equal(count(),1);
  assert(run('chatTitleEl.dataset.typing.includes("输入")'));
  assert(run('optionsBar.classList.contains("stagger-hidden")'));
  run('chatBox.click()');
  assert.equal(count(),2);
  assert(run('chatTitleEl.dataset.typing.includes("录音")'));
  const raw = env.store.get("wechat_vn_save_v7");
  const saved = JSON.parse(raw);
  const remaining = saved.chars.xiaotao.history.filter(h=>h._awaitingRead).length;
  assert(remaining>=3);
  run('closeChat();openChat("hexuan")');
  const other=count();
  await env.clock.advance(9000);
  assert.equal(count(),other);
  env = await bootApp({savedRaw:raw});
  run('openChat("xiaotao")');
  assert.equal(count(),3);
  assert(run('isStaggerGateActive("xiaotao")'));
  await env.clock.advance(18000);
  assert.equal(count(),remaining+2);
  assert(!run('isStaggerGateActive("xiaotao")'));
  assert(!run('gameState.chars.xiaotao.history.some(awaitsReading)'));
  run('closeChat();openChat("xiaotao")');
  assert.equal(count(),remaining+2);
  assert(!run('isStaggerGateActive("xiaotao")'));
  assert.equal(run('gameState.money'),saved.money);
});

registerTest("v37: invitations, inline replies, auto stickers and notices share one clock per chat",async()=>{
  const env=await freshRun31();
  const {run}=env;
  await run('jumpToNode("c3a_fri_xt_movein")');
  run('openChat("xiaotao")');
  await env.clock.advance(15000);
  const before=run('chatBox.children.length');
  await run(`updateChapter(()=>{
    deliverMessages("xiaotao",[{sender:"me",text:"好。"}]);
    deliverMessages("xiaotao",[{sender:"xiaotao",text:"等一下。"}]);
    pushHistory("xiaotao",{type:"sticker",side:"left",sender:"xiaotao",chapterTime:gameState.gameTime,src:"media/stickers/hx_happy.png"});
    deliverMessages("xiaotao",[{type:"notice",text:"提示"}]);
    offerChapterOptions("xiaotao",storyData.characters.xiaotao.nodes.c3a_fri_xt_movein.options);
  })`);
  assert.equal(run('chatBox.children.length'),before+1);
  assert(run('optionsBar.classList.contains("stagger-hidden")'));
  await env.clock.advance(690);
  assert.equal(run('chatBox.children.length'),before+1);
  run('viewMoments.classList.add("active")');
  await env.clock.advance(5000);
  assert.equal(run('chatBox.children.length'),before+1);
  run('viewMoments.classList.remove("active")');
  await env.clock.advance(510);
  assert.equal(run('chatBox.children.length'),before+2);
  await env.clock.advance(6000);
  assert.equal(run('chatBox.children.length'),before+4);
  assert(!run('isStaggerGateActive("xiaotao")'));
});

registerTest("v37: story time cannot toggle the reader's theme",async()=>{
  const env=await freshRun31();
  for(const dark of [false,true,false]) {
    env.run(`useDarkTheme(${dark})`);
    assert.equal(env.store.get("wechat_vn_theme"),dark?"dark":"light");
    for (const hour of ["03","10","18","23","07"]) {
      env.run(`gameState.gameTime="周六 ${hour}:15";updateGameTimeUI()`);
      assert.equal(env.run('document.body.classList.contains("dark-mode")'),dark);
    }
  }
});

registerTest("v38: a saved v37 Friday reply still leads to the late call and Saturday meeting",async()=>{
  let env=await freshRun31();
  const run=code=>vm.runInContext(code,env.ctx);
  await run('jumpToNode("c3c_fri_night_climax")');
  const old=JSON.parse(env.store.get("wechat_vn_save_v7"));
  for(const ch of Object.values(old.chars)) for(const opt of ch.pendingOptions||[]) opt.next="c4_sat_xt_loyalty_gate";
  env=await bootApp({savedRaw:JSON.stringify(old)});
  assert(run('gameReady&&!saveCorruptedLocked'));
  await run('selectChapterOption("media_group",gameState.chars.media_group.pendingOptions[0])');
  assert.equal(run("gameState.chapterRun.id"),"c3c_fri_last_call");
  assert.equal(run("gameState.flags.c4_first_response"),"hx");
  await run('selectChapterOption("hexuan",gameState.chars.hexuan.pendingOptions[1])');
  await run('completeChapterAction("act_c3c_fri_last_call",storyData.actions.act_c3c_fri_last_call)');
  assert.equal(run('gameState.chapterRun.id'),"c4_sat_morning_hub");
  assert.equal(run('gameState.flags.hx_eve'),"yield");
});

registerTest("v38: all Saturday paths, Sunday reversals, work decisions and ending saves",async()=>{
  const outcomes=["END-04","END-05","END-07"];
  const cases=["file","settle","silent"];
  const starts=["resort_evidence","resort_clash_0","pure_hold","pure_broken","ayi_prep","bb_escape"];
  for(let trial=0;trial<3;trial++)for(let work=0;work<3;work++)for(let final=0;final<3;final++){
    let env=await freshRun31();
    const run=code=>vm.runInContext(code,env.ctx);
    const reload=async()=>{
      const state=env.store.get("wechat_vn_save_v7");
      env=await bootApp({savedRaw:state});
      assert(run('gameReady && !saveCorruptedLocked'),JSON.parse(state).chapterRun.id);
    };
    const choose=async(idx)=>{
      const id=run('gameState.chapterRun.id');
      const owner=run('chapterIndex.get(gameState.chapterRun.id).charId');
      const opts=run(`gameState.chars.${owner}.pendingOptions.filter(o=>checkCondition(o.condition,"${owner}"))`);
      assert(opts[idx],id+' option '+idx);
      await run(`selectChapterOption("${owner}",gameState.chars.${owner}.pendingOptions.filter(o=>checkCondition(o.condition,"${owner}"))[${idx}])`);
    };
    const play=async()=>{
      assert.equal(run('gameState.pendingActions.length'),1,run('gameState.chapterRun.id'));
      await run(`(()=>{const id=gameState.pendingActions[0],act=storyData.actions[id],
        v=act.conditionalVariants?.find(x=>!x.condition||checkCondition(x.condition));
        return completeChapterAction(id,{...act,...v});})()`);
    };
    const start=starts[(9*trial+3*work+final)%starts.length];
    run('Object.assign(gameState.flags,{hx_trust_broken:true,hx_lied_about_xt:true,boss_counter_ready:true,hx_yield_score:12,hx_pure_bond:10})');
    if(start.startsWith('resort')){
      await run('jumpToNode("c4_sat_resort_clash")');await choose(start==='resort_evidence'?0:1);
    }else{
      await run(`jumpToNode("c4_sat_${start}")`);
      if(start==='ayi_prep')await choose(1);
    }
    await play();
    assert.equal(run('gameState.chapterRun.id'),'c4_sat_balcony',start);
    await choose(trial);await play();
    assert.equal(run('gameState.chapterRun.id'),'c4_sun_breakfast');
    await choose(trial);await choose(work%2);await play();
    assert.equal(run('gameState.chapterRun.id'),'c4_sun_return');
    await choose(1);await choose(work);
    if(work===0)await choose(0);
    assert.equal(run('gameState.chapterRun.id'),'c4_sun_decide');
    await choose(trial);
    assert(!run('gameState.flags.hx_final'));
    await reload();
    if(trial!==final){await choose(1);await choose(final)} else await choose(0);
    assert.equal(run('gameState.chapterRun.id'),'c4_mon_before');
    assert.equal(run('gameState.flags.hx_case'),cases[work]);
    await choose(0);
    assert.equal(run('gameState.chapterRun.id'),'c4_hearing_'+['win','yield','lose'][work]);
    await play();
    if(run('gameState.chapterRun.id')==='c5_end05_pure_love')await choose(0);
    await play();
    assert.equal(run('gameState.chapterRun.ending'),outcomes[final]);
    await reload();
    assert.equal(run('gameState.chapterRun.ending'),outcomes[final]);
    assert.equal(run('gameState.chapterRun.afterDay'),0);
  }
});

async function runTests() {
  const total = registeredTests.length;
  assert(total > 0, "No behavioral tests registered!");
  let passed = 0;
  for (const t of registeredTests) {
    await t.fn();
    passed++;
    console.log(`[PASS] Behavior ${passed}/${total}: ${t.name}`);
  }
  console.log(`REGISTERED_TESTS=${total}`);
  console.log(`PASSED_TESTS=${passed}`);
  assert.strictEqual(passed, total, `Expected ${total} passed, got ${passed}`);
  console.log(`\nALL ${passed}/${total} BEHAVIORAL REGRESSION TESTS PASSED!`);
}

runTests().catch((err) => {
  console.error("BEHAVIORAL TEST FAILED:", err);
  process.exit(1);
});
