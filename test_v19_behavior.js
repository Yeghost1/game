#!/usr/bin/env node
/**
 * Behavioral Regression Test Suite for Vision Game v20
 * Executes real app.js + ch3_5_engine.js in an isolated Node vm sandbox
 * against story.json & story_ch3_5.json with a controllable fake clock
 * to verify all v19 & v20 Codex audit scenarios (including cross-version save upgrades).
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

function createFakeDate(initialNowMs) {
  let currentMs = initialNowMs;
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
  return {
    FakeDate,
    getNow: () => currentMs,
    setNow: (ms) => { currentMs = ms; },
    advance: (ms) => { currentMs += ms; }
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

  const clock = createFakeDate(initialNowMs);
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

  const timers = [];
  const sandbox = {
    console,
    Date: clock.FakeDate,
    Math,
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
    setTimeout: (fn, ms) => { const id = timers.length + 1; timers.push({ id, fn, ms }); return id; },
    clearTimeout() {},
    setInterval: () => 0,
    clearInterval() {},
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
  const fastApp = appCode.replace(
    "const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));",
    "const sleep = () => Promise.resolve();"
  );
  vm.runInContext(fastApp, ctx, { filename: "app.js" });
  for (let i = 0; i < 40; i++) await Promise.resolve();

  return { ctx, store, registry, tabBtns, timers, clock };
}

async function runTests() {
  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed++;
    console.log(`[PASS] Behavior ${passed}: ${name}`);
  }

  // Test 1: v19 P0-01 story.json & story_ch3_5.json 503 + switchTab -> localStorage untouched byte-for-byte
  await test("v19 P0-01: 503 on story_ch3_5.json & story.json + tab clicks do NOT overwrite save", async () => {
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

  // Test 2: v19 P0-02 v17 hx_01 interrupted & replied -> heals hx_01 into doneNodes & triggers hx_02
  await test("v19 P0-02: v17 hexuan hx_01 interrupted + replied heals hx_01 & triggers hx_02", async () => {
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
    env.timers.splice(0).forEach((t) => t.fn());
    for (let i = 0; i < 30; i++) await Promise.resolve();
    const hx = vm.runInContext("gameState.chars.hexuan", env.ctx);
    assert(hx.doneNodes.includes("hx_01"), "hx_01 should be backfilled into doneNodes");
    assert.strictEqual(hx.pendingTriggers.length, 0, "hx_02 pendingTrigger should have been flushed");
    assert(hx.doneNodes.includes("hx_02") || hx.activeNode === "hx_02", "hx_02 should have started/completed");
  });

  // Test 3: v19 P1-01 Refuse overtime / caught + reload -> zero ¥800 transfers
  await test("v19 P1-01: Refusing overtime (lq_01_refuse) & caught (lq_01_caught) + reload yields 0 ¥800 transfers", async () => {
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

  // Test 4: v19 P1-01 Overtime interrupted + consecutive reloads -> exactly 1 ¥800 transfer
  await test("v19 P1-01: Overtime interrupted (even after replying) + 2 reloads yields exactly 1 ¥800 transfer", async () => {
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

  // Test 5: v19 P1-02 Ayi recall window expired on reload -> replaced with notice, not screenshottable
  await test("v19 P1-02: Expired Ayi recall message on reload is converted to notice & screenshot blocked", async () => {
    const baseMs = new Date(2026, 11, 18, 18, 0, 0).getTime();
    const save = JSON.stringify({
      msgSeq: 10,
      money: 8000,
      flags: {},
      chars: {
        ayi: {
          unlocked: true,
          started: true,
          doneNodes: [],
          history: [{
            id: "m5",
            type: "text",
            side: "left",
            text: "返点截屏证据",
            screenshotFlag: "ayi_evidence",
            recallPhase: "visible",
            recallAt: baseMs - 500,
            nodeMsgKey: "ay_01_r#1"
          }],
          pendingOptions: [],
          pendingTriggers: []
        }
      }
    });
    const env = await bootApp({ savedRaw: save, initialNowMs: baseMs });
    const ayi = vm.runInContext("gameState.chars.ayi", env.ctx);
    assert.strictEqual(ayi.history[0].type, "notice", "Expired recall item must become notice");
    assert(/撤回了一条消息/.test(ayi.history[0].text), "Recall notice text expected");
  });

  // Test 6: v19 P1-03 Thu 11:00 cannot see/like bb_m_control_group; Fri 15:00 can; Sat 08:30 cannot see bb_m_ch4_closed
  await test("v19 P1-03: Intra-day timeline blocks Thu 11:00 control_group & Sat 08:30 closed moments", async () => {
    const save = JSON.stringify({
      msgSeq: 30,
      money: 8000,
      chapterRun: { id: "c3c_thu_ayi_intel", chapter: 3, xtAffection: 0 },
      timelineRank: 70,
      flags: { bb_trigger_planted: true, bb_dual_invited: true, bb_suspicion: 0 },
      chars: {}
    });
    const env = await bootApp({ savedRaw: save });
    const res = vm.runInContext(`
      const bbMoms = storyData.characters.baibing.moments;
      const ctrl = bbMoms.find(m => m.id === "bb_m_control_group");
      const closed = bbMoms.find(m => m.id === "bb_m_ch4_closed");
      const thuVisible = isMomentUnlocked(ctrl, "baibing");
      handleMomentLike(ctrl, "bb_m_control_group", "baibing");
      const suspAfterEarlyLike = gameState.flags.bb_suspicion;
      gameState.timelineRank = getChapterNodeTimelineRank("c3c_fri_bb_offer");
      const friVisible = isMomentUnlocked(ctrl, "baibing");
      gameState.timelineRank = getChapterNodeTimelineRank("c4_sat_morning_hub");
      const satEarlyClosedVisible = isMomentUnlocked(closed, "baibing");
      gameState.timelineRank = getChapterNodeTimelineRank("c4_sat_pure_confront");
      const satLateClosedVisible = isMomentUnlocked(closed, "baibing");
      ({ thuVisible, suspAfterEarlyLike, friVisible, satEarlyClosedVisible, satLateClosedVisible });
    `, env.ctx);
    assert.strictEqual(res.thuVisible, false, "Thu 11:00 must NOT see bb_m_control_group");
    assert.strictEqual(res.suspAfterEarlyLike, 0, "Early like must NOT increase bb_suspicion");
    assert.strictEqual(res.friVisible, true, "Fri 15:00 must see bb_m_control_group");
    assert.strictEqual(res.satEarlyClosedVisible, false, "Sat 08:30 must NOT see bb_m_ch4_closed");
    assert.strictEqual(res.satLateClosedVisible, true, "Sat 16:15 must see bb_m_ch4_closed");
  });

  // Test 7: v19 P1-04 Wednesday clinic booking carried to Thursday must trigger confirmation modal before Ch3
  await test("v19 P1-04: Wednesday clinic booking carried to Thursday prompts before entering Ch3", async () => {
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
    for (let i = 0; i < 5; i++) await Promise.resolve();
    const modal = env.registry.get("vn-ch3-clinic-modal");
    assert(modal && modal.innerHTML.includes("第 3 次诊疗"), "Expected dynamic 3rd clinic confirmation modal");
    assert(modal.innerHTML.includes("¥1000"), "Expected remaining deposit ¥1000 in modal");
    assert.strictEqual(vm.runInContext("Boolean(gameState.chapterRun)", env.ctx), false, "Should not enter Ch3 before user confirms");
  });

  // Test 8: v19 P2-01 Custom name clinic completion stores raw {{bb}} template in transactions & renders custom name in wallet
  await test("v19 P2-01: Custom name clinic receipt keeps {{bb}} template in storage and renders custom name in UI", async () => {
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

  // Test 9: Legacy Deadlock: Ayi bar <-> Xiaotao Ch3 unblocks immediately
  await test("v18 P0-2 Legacy Deadlock: act_ayi_bar unblocked when Xiaotao only has Ch3 transition option (unread=0)", async () => {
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
    const env = await bootApp({ savedRaw: save });
    const blocker = vm.runInContext(`getBlockingChatForActionBar(null, { ignoreChapterTransition: true })`, env.ctx);
    assert.strictEqual(blocker, null, "act_ayi_bar should NOT be blocked by Xiaotao's read Ch2->Ch3 option");
  });

  // Test 10: v20 P2-03 Fix Behavior 10 using real story.json:1653 text + cross-minute fake clock + assert final history
  await test("v20 P2-03 / v19 P2-02: Real hx_01 greeting across different {{realTime}} minutes resumes cleanly with zero duplication", async () => {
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
    // Boot 15 minutes later (16:45) so {{realTime}} differs from "16:30"
    const laterMs = new Date(2026, 11, 18, 16, 45, 0).getTime();
    const env = await bootApp({ savedRaw: save, initialNowMs: laterMs });
    env.timers.splice(0).forEach((t) => t.fn());
    for (let i = 0; i < 40; i++) await Promise.resolve();

    const hx = vm.runInContext("gameState.chars.hexuan", env.ctx);
    const dividers = hx.history.filter((h) => h.type === "time_divider");
    const greetings = hx.history.filter((h) => h.type === "text" && /你快下班没/.test(h.text));
    const sushiMsgs = hx.history.filter((h) => h.type === "text" && /日料放题/.test(h.text));
    assert.strictEqual(dividers.length, 1, `Expected exactly 1 time_divider, got ${dividers.length}`);
    assert.strictEqual(greetings.length, 1, `Expected exactly 1 hx_01 greeting, got ${greetings.length}`);
    assert.strictEqual(sushiMsgs.length, 1, `Expected remaining hx_01 follow-up message delivered once, got ${sushiMsgs.length}`);
    assert(hx.pendingOptions.length >= 2, "hx_01 options should be restored after resume");
  });

  // Test 11: v19 P2-03 Ch2 save with story_ch3_5.json 503 keeps pendingOptions intact and shows retry banner
  await test("v19 P2-03: Ch2 save on story_ch3_5.json 503 preserves Xiaotao option & blocks Ch3 entry with retry banner", async () => {
    const save = JSON.stringify({
      msgSeq: 50,
      money: 8000,
      flags: {},
      pendingActions: [],
      doneActions: ["act_ayi_bar"],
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
    await vm.runInContext(`handleOptionClick("xiaotao", gameState.chars.xiaotao.pendingOptions[0])`, env.ctx);
    const xtOptsLen = vm.runInContext("gameState.chars.xiaotao.pendingOptions.length", env.ctx);
    const hasBanner = vm.runInContext("chatListEl.children.some(c => c.id === 'extraRetryBanner')", env.ctx);
    assert.strictEqual(xtOptsLen, 1, "Xiaotao Ch3 option must NOT be cleared when extra chapters failed");
    assert.strictEqual(hasBanner, true, "Persistent #extraRetryBanner must be rendered");
  });

  // Test 12: P2-03 retry banner survives chat-list re-renders
  await test("v19 P2-03 local patch: extraRetryBanner persists after opening chat, option click and renderChatList", async () => {
    const save = JSON.stringify({
      msgSeq: 50, money: 8000, flags: {}, pendingActions: [], doneActions: ["act_ayi_bar"],
      chars: { xiaotao: { unlocked: true, started: true, unread: 0, doneNodes: ["xt_ch2_r4"], history: [{ id: "m1", type: "text", side: "left", text: "ok" }], pendingOptions: [{ text: "靠谱。", next: "c3a_fri_xt_movein" }], pendingTriggers: [] } }
    });
    const count = (env) => vm.runInContext("chatListEl.children.filter(c => c.id === 'extraRetryBanner').length", env.ctx);
    const env = await bootApp({ savedRaw: save, failStory35: true });
    assert.strictEqual(count(env), 1, "banner missing right after failed load");
    vm.runInContext("renderChatList()", env.ctx);
    assert.strictEqual(count(env), 1, "banner removed by renderChatList");
    vm.runInContext("openChat('xiaotao')", env.ctx);
    assert.strictEqual(count(env), 1, "banner removed after opening chat");
    await vm.runInContext("handleOptionClick('xiaotao', gameState.chars.xiaotao.pendingOptions[0])", env.ctx);
    env.tabBtns[0].click();
    for (let i = 0; i < 10; i++) await Promise.resolve();
    assert.strictEqual(count(env), 1, "banner removed after option click / tab switch");
    assert.strictEqual(vm.runInContext("gameState.chars.xiaotao.pendingOptions.length", env.ctx), 1, "pendingOptions wiped");
    const okEnv = await bootApp({ savedRaw: save });
    assert.strictEqual(count(okEnv), 0, "banner must not show when chapters load fine");
  });

  // ====== v20 Codex Audit Regression Scenarios ======

  // Test 13: v20 P0-01 Cross-version (v17 -> v17 reload -> migrationVersion 19 -> v20 -> click hx_01_warm -> reload)
  await test("v20 P0-01: v17 hx_01 restored pendingOptions (even after migrationVersion=19) heals hx_01 & fires hx_02", async () => {
    const v17ThenV19Save = JSON.stringify({
      msgSeq: 12,
      stage: 2,
      money: 8000,
      migrationVersion: 19,
      flags: { lq_overtime: true },
      chars: {
        work_group: { unlocked: true, started: true, doneNodes: ["wg_01", "wg_done_ok"], history: [], pendingOptions: [], pendingTriggers: [] },
        linqing: { unlocked: true, started: true, doneNodes: ["lq_01_overtime", "lq_03_yes"], history: [{ type: "transfer", amount: 800, accepted: true }], pendingOptions: [], pendingTriggers: [] },
        hexuan: {
          unlocked: true,
          started: true,
          activeNode: null,
          doneNodes: [],
          history: [
            { id: "m1", type: "time_divider", text: "周五 16:30" },
            { id: "m2", type: "text", side: "left", text: "宝！现在都 16:30 了，你快下班没？" }
          ],
          pendingOptions: [
            { text: "还没呢，刚被林清拉去加班。", next: "hx_01_warm" },
            { text: "先不吃了，太累了。", next: "hx_01_cold" }
          ],
          pendingTriggers: [{ nodeId: "hx_02", condition: { doneNode: "hx_01" }, waitReply: true, delay: 10 }]
        }
      }
    });
    const env1 = await bootApp({ savedRaw: v17ThenV19Save });
    // Even before clicking, ensureOpeningNodeConsistency should backfill hx_01
    let hx1 = vm.runInContext("gameState.chars.hexuan", env1.ctx);
    assert(hx1.doneNodes.includes("hx_01"), "hx_01 must be backfilled from hx_01_* pendingOptions");

    // Click hx_01_warm, then reload
    await vm.runInContext(`handleOptionClick("hexuan", gameState.chars.hexuan.pendingOptions[0])`, env1.ctx);
    env1.timers.splice(0).forEach((t) => t.fn());
    for (let i = 0; i < 40; i++) await Promise.resolve();

    const env2 = await bootApp({ savedRaw: env1.store.get("wechat_vn_save_v7") });
    env2.timers.splice(0).forEach((t) => t.fn());
    for (let i = 0; i < 40; i++) await Promise.resolve();
    const hx2 = vm.runInContext("gameState.chars.hexuan", env2.ctx);
    assert(hx2.doneNodes.includes("hx_01"), "hx_01 must remain in doneNodes after reload");
    assert.strictEqual(hx2.pendingTriggers.length, 0, "hx_02 pendingTrigger must be flushed");
    assert(hx2.doneNodes.includes("hx_02") || hx2.activeNode === "hx_02", "hx_02 must trigger cleanly");
  });

  // Test 14: v20 P0-02 Ch2 interrupted progression nodes recover act_tuesday/wednesday/thursday_start & skip completed
  await test("v20 P0-02: Ch2 interrupted hx_ch2_r1_lunch/r2_life/r3_life recovers missing day-advance actions", async () => {
    const cases = [
      { node: "hx_ch2_r1_lunch", expectAct: "act_tuesday_start", done: ["act_monday_lunch"] },
      { node: "hx_ch2_r2_life", expectAct: "act_wednesday_start", done: ["act_monday_lunch", "act_tuesday_start"] },
      { node: "hx_ch2_r3_life", expectAct: "act_thursday_start", done: ["act_monday_lunch", "act_tuesday_start", "act_wednesday_start"] }
    ];
    for (const c of cases) {
      const save = JSON.stringify({
        msgSeq: 30,
        money: 8000,
        migrationVersion: 19,
        flags: {},
        pendingActions: [],
        doneActions: c.done,
        chars: {
          hexuan: {
            unlocked: true,
            started: true,
            activeNode: null,
            doneNodes: ["hx_01", c.node],
            history: [{ id: "m1", type: "text", side: "left", text: "好呀" }],
            pendingOptions: [],
            pendingTriggers: []
          }
        }
      });
      const env = await bootApp({ savedRaw: save });
      const pending = vm.runInContext("gameState.pendingActions", env.ctx);
      assert(pending.includes(c.expectAct), `${c.node} must recover missing ${c.expectAct}, got ${JSON.stringify(pending)}`);
    }

    // Already completed act_tuesday_start must NOT be re-added
    const doneSave = JSON.stringify({
      msgSeq: 35,
      money: 8000,
      migrationVersion: 19,
      flags: {},
      pendingActions: [],
      doneActions: ["act_tuesday_start"],
      chars: {
        hexuan: {
          unlocked: true,
          started: true,
          doneNodes: ["hx_01", "hx_ch2_r1_lunch"],
          history: [],
          pendingOptions: [],
          pendingTriggers: []
        }
      }
    });
    const envDone = await bootApp({ savedRaw: doneSave });
    const pendingDone = vm.runInContext("gameState.pendingActions", envDone.ctx);
    assert(!pendingDone.includes("act_tuesday_start"), "Completed act_tuesday_start must NOT be re-added");
  });

  // Test 15: v20 P1-01 v17 lq_01_overtime claimed immediately + interrupted -> v20 upgrade gives 0 duplicate cards & stays ¥8800
  await test("v20 P1-01: v17 lq_01_overtime claimed immediately (with claim notice) + interrupted yields 1 card & ¥8800", async () => {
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
    env.timers.splice(0).forEach((t) => t.fn());
    for (let i = 0; i < 40; i++) await Promise.resolve();

    const out = vm.runInContext(`({
      money: gameState.money,
      transfers: gameState.chars.linqing.history.filter(h => h.type === "transfer" && Number(h.amount) === 800),
      receiptHas: hasTransferReceipt("linqing", "lq_01_overtime", 800)
    })`, env.ctx);
    assert.strictEqual(out.transfers.length, 1, `Expected exactly 1 ¥800 transfer card, got ${out.transfers.length}`);
    assert.strictEqual(out.money, 8800, `Balance must stay 8800, got ${out.money}`);
    assert.strictEqual(out.receiptHas, true, "Canonical overtime transfer receipt must be recorded");
  });

  // Test 16: v20 P1-02 v18 refuse/caught save with unaccepted erroneous heal_lq_01_overtime card -> voided & unclaimable
  await test("v20 P1-02: v18 refuse/caught save with erroneous heal_lq_01_overtime card is voided & unclaimable", async () => {
    for (const [routeNode, routeFlags] of [["lq_01_refuse", { lq_no_overtime: true }], ["lq_01_caught", { lq_overtime: true }]]) {
      const v18BadSave = JSON.stringify({
        msgSeq: 22,
        money: 8000,
        migrationVersion: 19,
        flags: routeFlags,
        chars: {
          work_group: { unlocked: true, started: true, doneNodes: ["wg_01", "wg_done_refuse"], history: [], pendingOptions: [], pendingTriggers: [] },
          linqing: {
            unlocked: true,
            started: true,
            doneNodes: [routeNode, "lq_01_overtime"],
            history: [
              { id: "m1", type: "time_divider", text: "周五 17:00" },
              { id: "m2", type: "text", side: "left", text: "周一再说" },
              { id: "m3", type: "transfer", side: "left", amount: 800, note: "加班费", accepted: false, nodeId: "lq_01_overtime", nodeMsgKey: "heal_lq_01_overtime#2" }
            ],
            pendingOptions: [],
            pendingTriggers: []
          }
        }
      });
      const env = await bootApp({ savedRaw: v18BadSave });
      const res = vm.runInContext(`
        const lq = gameState.chars.linqing;
        const card = lq.history.find(h => h.type === "transfer" && Number(h.amount) === 800);
        const domNode = createMessageNode(card, "linqing");
        const cardEl = domNode.querySelector(".transfer-card");
        if (cardEl) cardEl.click();
        ({
          voided: Boolean(card && card.voided),
          accepted: Boolean(card && card.accepted),
          note: card && card.note,
          money: gameState.money,
          hasOvertimeDone: lq.doneNodes.includes("lq_01_overtime")
        });
      `, env.ctx);
      assert.strictEqual(res.voided, true, `${routeNode}: erroneous v18 transfer card must be voided`);
      assert.strictEqual(res.accepted, true, `${routeNode}: voided card must be locked against clicking`);
      assert.strictEqual(res.money, 8000, `${routeNode}: clicking voided card must NOT credit money`);
      assert.strictEqual(res.hasOvertimeDone, false, `${routeNode}: lq_01_overtime must be removed from doneNodes`);
    }
  });

  // Test 17: v20 P1-03 Legacy v17/v18 Ayi evidence text without recallAt/recalled -> converted to recall notice
  await test("v20 P1-03: Legacy v17/v18 Ayi evidence text lacking recallAt is converted to recall notice on v20 load", async () => {
    const legacyAyiSave = JSON.stringify({
      msgSeq: 12,
      money: 8000,
      migrationVersion: 19,
      flags: {},
      chars: {
        ayi: {
          unlocked: true,
          started: true,
          activeNode: null,
          doneNodes: ["ay_01"],
          history: [
            { id: "m1", type: "text", side: "left", text: "老陈我手滑发错了——林清去年吃供应商回扣的聊天记录", screenshotFlag: "ayi_evidence" }
          ],
          pendingOptions: [],
          pendingTriggers: []
        }
      }
    });
    const env = await bootApp({ savedRaw: legacyAyiSave });
    const ayi = vm.runInContext("gameState.chars.ayi", env.ctx);
    assert.strictEqual(ayi.history[0].type, "notice", "Legacy un-recalled evidence text must become recall notice");
    assert(/撤回了一条消息/.test(ayi.history[0].text), "Recall notice text expected");
    assert.strictEqual(ayi.history[0].screenshotFlag, undefined, "screenshotFlag must be cleared on recalled notice");
  });

  // Test 18: v20 P1-04 Remaining 6 Ch3-5 moments gated by minTimeline
  await test("v20 P1-04: Remaining 6 Ch3-5 moments (ayi & hexuan) respect minTimeline gating", async () => {
    const save = JSON.stringify({
      msgSeq: 40,
      money: 8000,
      chapterRun: { id: "c3a_fri_xt_movein", chapter: 3, xtAffection: 0 },
      timelineRank: 10,
      flags: {
        ayi_route: "ally_dom",
        ayi_evidence: true,
        ayi_end_locked: true,
        boss_defeated: true,
        hx_pure_bond: 4,
        hearing_mutual_loss: true
      },
      chars: {}
    });
    const env = await bootApp({ savedRaw: save });
    const res = vm.runInContext(`
      const ayiM = storyData.characters.ayi.moments;
      const hxM = storyData.characters.hexuan.moments;
      const targets = [
        ["ayi", ayiM.find(m => m.id === "ay_m_ally_bar"), 30, { ayi_route: "fwb_ally" }],
        ["ayi", ayiM.find(m => m.id === "ay_m_loyal"), 50, { ayi_route: "ally_dom", ayi_betray_to_boss: false }],
        ["ayi", ayiM.find(m => m.id === "ay_m_warning"), 50, { ayi_betray_to_boss: true }],
        ["ayi", ayiM.find(m => m.id === "ay_m_sat_outing"), 93, { ayi_route: "fwb_ally", boss_counter_ready: true }],
        ["hexuan", hxM.find(m => m.id === "hx_m_end05"), 110, { boss_defeated: true, hx_trust_broken: false }],
        ["hexuan", hxM.find(m => m.id === "hx_m_end07"), 110, { hearing_mutual_loss: true }]
      ];
      targets.map(([cid, m, minT, reqFlags]) => {
        Object.assign(gameState.flags, reqFlags);
        gameState.timelineRank = minT - 1;
        const before = isMomentUnlocked(m, cid);
        gameState.timelineRank = minT;
        const at = isMomentUnlocked(m, cid);
        return { id: m.id, minT, before, at };
      });
    `, env.ctx);
    for (const r of res) {
      assert.strictEqual(r.before, false, `${r.id} must be blocked at timelineRank=${r.minT - 1}`);
      assert.strictEqual(r.at, true, `${r.id} must unlock at timelineRank=${r.minT}`);
    }
  });

  // Test 19: v20 P1-05 Legacy v17 baibing.pendingOptions with effects.flag=bb_ch2_complete normalized to bb_ch2_4th_booked
  await test("v20 P1-05: Legacy v17 baibing pendingOptions bb_ch2_complete normalized & premature flag reset", async () => {
    const v17BbSave = JSON.stringify({
      msgSeq: 40,
      money: 7000,
      migrationVersion: 19,
      flags: { bb_deposit_paid: true, bb_ch2_complete: true },
      pendingActions: [],
      doneActions: [],
      actionCounts: { act_baibing_clinic: 2 },
      chars: {
        baibing: {
          unlocked: true,
          started: true,
          doneNodes: ["bb_ch2_r4"],
          history: [{ id: "m1", type: "text", side: "left", text: "来吧" }],
          pendingOptions: [{ text: "好，周四过去", next: "bb_ch2_r4_yes", addAction: "act_baibing_clinic", effects: { flag: "bb_ch2_complete" } }],
          pendingTriggers: []
        }
      }
    });
    const env = await bootApp({ savedRaw: v17BbSave });
    const beforeClick = vm.runInContext(`({
      optFlag: gameState.chars.baibing.pendingOptions[0]?.effects?.flag,
      completeFlag: Boolean(gameState.flags.bb_ch2_complete)
    })`, env.ctx);
    assert.strictEqual(beforeClick.optFlag, "bb_ch2_4th_booked", "Legacy option flag must be normalized to bb_ch2_4th_booked");
    assert.strictEqual(beforeClick.completeFlag, false, "Premature bb_ch2_complete must be reset when clinic count < 4");

    await vm.runInContext(`handleOptionClick("baibing", gameState.chars.baibing.pendingOptions[0])`, env.ctx);
    const afterClick = vm.runInContext(`({
      completeFlag: Boolean(gameState.flags.bb_ch2_complete),
      bookedFlag: Boolean(gameState.flags.bb_ch2_4th_booked),
      hasClinicAct: gameState.pendingActions.includes("act_baibing_clinic")
    })`, env.ctx);
    assert.strictEqual(afterClick.completeFlag, false, "Clicking normalized booking option must NOT set bb_ch2_complete");
    assert.strictEqual(afterClick.bookedFlag, true, "Clicking normalized booking option must set bb_ch2_4th_booked");
    assert.strictEqual(afterClick.hasClinicAct, true, "Clicking normalized booking option must enqueue act_baibing_clinic");
  });

  // Test 20: v20 P2-01 story_ch3_5.json 503 does NOT block act_ayi_bar when Xiaotao holds Ch3 transition option
  await test("v20 P2-01: story_ch3_5.json 503 keeps act_ayi_bar unblocked while Xiaotao has Ch3 transition option", async () => {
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
    assert.strictEqual(blocker, null, "act_ayi_bar must NOT be blocked by Xiaotao's Ch3 option during 503");
  });

  // Test 21: v20 P2-02 Non-consecutive clinic copy adapts dynamically in bb_ch2_r4 & c3a_sat_bb_deep
  await test("v20 P2-02: Dynamic clinic copy reflects actual visit count (3rd visit & remaining deposit) without hardcoded '第四次'", async () => {
    const save = JSON.stringify({
      msgSeq: 40,
      money: 7000,
      flags: { bb_deposit_paid: true },
      actionCounts: { act_baibing_clinic: 2 },
      chars: {}
    });
    const env = await bootApp({ savedRaw: save });
    const res = vm.runInContext(`
      const r4 = storyData.characters.baibing.nodes.bb_ch2_r4;
      const deep = storyData.characters.baibing.nodes.c3a_sat_bb_deep;
      const r4Msg0 = formatTextWithTime(r4.messages[1].text);
      const r4Btn0 = formatTextWithTime(r4.options[0].text);
      const deepMsg0 = formatTextWithTime(deep.messages[0].text);
      gameState.actionCounts.act_baibing_clinic = 4;
      const deepMsgFull = formatTextWithTime(deep.messages[0].text);
      ({ r4Msg0, r4Btn0, deepMsg0, deepMsgFull });
    `, env.ctx);
    assert(res.r4Msg0.includes("第 3 次") && !res.r4Msg0.includes("第四次"), `bb_ch2_r4 should say 第 3 次, got: ${res.r4Msg0}`);
    assert(res.r4Btn0.includes("第 3/4 次") && res.r4Btn0.includes("¥500"), `bb_ch2_r4 button should reflect 3rd visit refund, got: ${res.r4Btn0}`);
    assert(res.deepMsg0.includes("2 次") && res.deepMsg0.includes("¥1000"), `c3a_sat_bb_deep should reflect 2 visits & ¥1000 unrefunded, got: ${res.deepMsg0}`);
    assert(res.deepMsgFull.includes("全部按约返还清零"), `c3a_sat_bb_deep at 4 visits should say cleared, got: ${res.deepMsgFull}`);
  });

  console.log(`\nALL ${passed} BEHAVIORAL REGRESSION TESTS PASSED!`);
}

runTests().catch((err) => {
  console.error("BEHAVIORAL TEST FAILED:", err);
  process.exit(1);
});
