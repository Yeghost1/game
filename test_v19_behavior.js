#!/usr/bin/env node
/**
 * Behavioral Regression Test Suite for Vision Game v22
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
  failStory1 = false,
  failStory35 = false,
  initialNowMs = new Date(2026, 11, 18, 16, 30, 0).getTime()
} = {}) {
  const store = new Map();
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
    chars: {}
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
    chars: {}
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
    chars: {}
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
    chars: {}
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
    chars: {}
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
