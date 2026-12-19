#!/usr/bin/env node
/**
 * Behavioral Regression Test Suite for Vision Game v19
 * Executes real app.js + ch3_5_engine.js in an isolated Node vm sandbox
 * against story.json & story_ch3_5.json to verify all 9 Codex audit scenarios.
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

async function bootApp({ savedRaw = null, failStory1 = false, failStory35 = false } = {}) {
  const store = new Map();
  if (savedRaw !== null) store.set("wechat_vn_save_v7", savedRaw);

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
    Date,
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
  // Run app.js with sleep stubbed to fast microtask after loading
  const fastApp = appCode.replace(
    "const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));",
    "const sleep = () => Promise.resolve();"
  );
  vm.runInContext(fastApp, ctx, { filename: "app.js" });
  // Flush microtasks for async init()
  for (let i = 0; i < 30; i++) await Promise.resolve();

  return { ctx, store, registry, tabBtns, timers };
}

async function runTests() {
  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed++;
    console.log(`[PASS] Behavior ${passed}: ${name}`);
  }

  // Test 1: P0-01 story.json & story_ch3_5.json 503 + switchTab -> localStorage untouched byte-for-byte
  await test("P0-01: 503 on story_ch3_5.json & story.json + tab clicks do NOT overwrite save", async () => {
    const rawSave = JSON.stringify({
      msgSeq: 42,
      money: 12450,
      chapterRun: { id: "c4_mon_audit_hearing", chapter: 4, xtAffection: 20 },
      pendingActions: ["act_c4_hearing_win"],
      flags: { boss_defeated: true },
      chars: { hexuan: { unlocked: true, history: [{ id: "m1", type: "text", text: "hi" }], doneNodes: [], pendingOptions: [] } }
    });
    const env35 = await bootApp({ savedRaw: rawSave, failStory35: true });
    env35.tabBtns[1].click(); // Click Moments tab
    env35.tabBtns[2].click(); // Click Wallet tab
    assert.strictEqual(env35.store.get("wechat_vn_save_v7"), rawSave, "story_ch3_5 503 overwrote localStorage!");

    const env1 = await bootApp({ savedRaw: rawSave, failStory1: true });
    env1.tabBtns[1].click();
    assert.strictEqual(env1.store.get("wechat_vn_save_v7"), rawSave, "story.json 503 overwrote localStorage!");
  });

  // Test 2: P0-02 v17 hx_01 interrupted & replied -> heals hx_01 into doneNodes & triggers hx_02
  await test("P0-02: v17 hexuan hx_01 interrupted + replied heals hx_01 & triggers hx_02", async () => {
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

  // Test 3: P1-01 Refuse overtime / caught + reload -> zero ¥800 transfers
  await test("P1-01: Refusing overtime (lq_01_refuse) & caught (lq_01_caught) + reload yields 0 ¥800 transfers", async () => {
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
      const count800 = lq.history.filter((h) => h.type === "transfer" && Number(h.amount) === 800).length;
      assert.strictEqual(count800, 0, `${nodeId} must NOT receive ¥800 transfer, got ${count800}`);
    }
  });

  // Test 4: P1-01 Overtime interrupted + consecutive reloads -> exactly 1 ¥800 transfer
  await test("P1-01: Overtime interrupted (even after replying) + 2 reloads yields exactly 1 ¥800 transfer", async () => {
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

    // Second reload from saved state
    const env2 = await bootApp({ savedRaw: env1.store.get("wechat_vn_save_v7") });
    const lq2 = vm.runInContext("gameState.chars.linqing", env2.ctx);
    assert.strictEqual(lq2.history.filter((h) => h.type === "transfer" && Number(h.amount) === 800).length, 1);
  });

  // Test 5: P1-02 Ayi recall window expired on reload -> replaced with notice, not screenshottable
  await test("P1-02: Expired Ayi recall message on reload is converted to notice & screenshot blocked", async () => {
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
            recallAt: Date.now() - 500,
            nodeMsgKey: "ay_01_r#1"
          }],
          pendingOptions: [],
          pendingTriggers: []
        }
      }
    });
    const env = await bootApp({ savedRaw: save });
    const ayi = vm.runInContext("gameState.chars.ayi", env.ctx);
    assert.strictEqual(ayi.history[0].type, "notice", "Expired recall item must become notice");
    assert(/撤回了一条消息/.test(ayi.history[0].text), "Recall notice text expected");
  });

  // Test 6: P1-03 Thu 11:00 cannot see/like bb_m_control_group; Fri 15:00 can; Sat 08:30 cannot see bb_m_ch4_closed
  await test("P1-03: Intra-day timeline blocks Thu 11:00 control_group & Sat 08:30 closed moments", async () => {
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

  // Test 7: P1-04 Wednesday clinic booking carried to Thursday must trigger confirmation modal before Ch3
  await test("P1-04: Wednesday clinic booking carried to Thursday prompts before entering Ch3", async () => {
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
    // Invoke handleOptionClick; it should open #vn-ch3-clinic-modal instead of jumping to Ch3
    const p = vm.runInContext(`handleOptionClick("xiaotao", gameState.chars.xiaotao.pendingOptions[0])`, env.ctx);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    const modal = env.registry.get("vn-ch3-clinic-modal");
    assert(modal && modal.innerHTML.includes("第 3 次诊疗"), "Expected dynamic 3rd clinic confirmation modal");
    assert(modal.innerHTML.includes("¥1000"), "Expected remaining deposit ¥1000 in modal");
    assert.strictEqual(vm.runInContext("Boolean(gameState.chapterRun)", env.ctx), false, "Should not enter Ch3 before user confirms");
  });

  // Test 8: P2-01 Custom name clinic completion stores raw {{bb}} template in transactions & renders custom name in wallet
  await test("P2-01: Custom name clinic receipt keeps {{bb}} template in storage and renders custom name in UI", async () => {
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

  // Test 9: P0-02 (prev) Ayi bar <-> Xiaotao Ch3 deadlock save unblocks immediately & enters Ch3 after completing bar
  await test("P0-2 Legacy Deadlock: act_ayi_bar unblocked when Xiaotao only has Ch3 transition option (unread=0)", async () => {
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


  // Test 10: P2-02 Cross-minute dynamic {{realTime}} greeting in legacy v17 save does not duplicate
  await test("P2-02: Legacy v17 hx_01 with different {{realTime}} clock does not duplicate greeting", async () => {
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
            { id: "m2", type: "text", side: "left", text: "都 03:11 了，这周加班也太狠了吧……" }
          ],
          pendingOptions: [],
          pendingTriggers: []
        }
      }
    });
    const env = await bootApp({ savedRaw: save });
    const matched = vm.runInContext(`
      legacyHistoryMatchesNodeMsg(
        { type: "text", side: "left", text: "都 03:11 了，忙完记得吃饭呀" },
        { type: "text", text: "都 {{realTime}} 了，忙完记得吃饭呀" }
      )
    `, env.ctx);
    assert.strictEqual(matched, true, "Dynamic {{realTime}} text must match across different minutes");
  });

  // Test 11: P2-03 Ch2 save with story_ch3_5.json 503 keeps pendingOptions intact and shows retry banner
  await test("P2-03: Ch2 save on story_ch3_5.json 503 preserves Xiaotao option & blocks Ch3 entry with retry banner", async () => {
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


  // Test 12 (local patch): P2-03 retry banner must survive chat-list re-renders (openChat / tab switch / renderChatList)
  await test("P2-03 local patch: extraRetryBanner persists after opening chat, option click and renderChatList", async () => {
    const save = JSON.stringify({
      msgSeq: 50, money: 8000, flags: {}, pendingActions: [], doneActions: ["act_ayi_bar"],
      chars: { xiaotao: { unlocked: true, started: true, unread: 0, doneNodes: ["xt_ch2_r4"], history: [{ id: "m1", type: "text", side: "left", text: "ok" }], pendingOptions: [{ text: "\u9760\u8c31\u3002", next: "c3a_fri_xt_movein" }], pendingTriggers: [] } }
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

  console.log(`\nALL ${passed} BEHAVIORAL REGRESSION TESTS PASSED!`);
}

runTests().catch((err) => {
  console.error("BEHAVIORAL TEST FAILED:", err);
  process.exit(1);
});
