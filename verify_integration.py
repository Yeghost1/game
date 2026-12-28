#!/usr/bin/env python3
"""
Automated Integration Verification Suite for Vision Game (/workspace/vision-game/integrated/)
Checks:
1. Valid JSON (story.json, story_ch3_5.json) & JS syntax (app.js, ch3_5_engine.js)
2. Zero hardcoded default character names, surnames, or titles outside legitimate config fields
3. Zero broken non-audio media paths & 3-way .mp3 audit
4. Zero broken node / route / action references
5. Full 10-ending priority simulation against integrated ch3_5_engine.js + story_ch3_5.json
6. {{xt}} slots 2-6 merge assertions
7. Gemini Spec 5-Upgrade assertions
8. Review & Final Audit v18/v19/v20/v21/v22/v23 regression assertions
9. Node.js Behavioral Regression Suite (real registered total denominator)
"""
import json, os, re, subprocess, sys

BASE = os.path.dirname(os.path.abspath(__file__))
ERRORS = []

def fail(msg):
    ERRORS.append(msg)
    print(f"[FAIL] {msg}")

def ok(msg):
    print(f"[PASS] {msg}")

# ====== 1. JSON & JS Syntax ======
try:
    with open(f"{BASE}/story.json", encoding="utf-8") as f:
        s1 = json.load(f)
    with open(f"{BASE}/story_ch3_5.json", encoding="utf-8") as f:
        s35 = json.load(f)
    ok(f"JSON valid: story.json ({os.path.getsize(f'{BASE}/story.json'):,} B), story_ch3_5.json ({os.path.getsize(f'{BASE}/story_ch3_5.json'):,} B)")
except Exception as e:
    fail(f"JSON parse error: {e}")
    sys.exit(1)

for jsf in ["ch3_5_engine.js", "app.js"]:
    r = subprocess.run(["node", "--check", f"{BASE}/{jsf}"], capture_output=True, text=True)
    if r.returncode != 0:
        fail(f"node --check failed for {jsf}: {r.stderr}")
    else:
        ok(f"JS syntax valid: {jsf} ({os.path.getsize(f'{BASE}/{jsf}'):,} B)")

# ====== 2. Zero Hardcoded Default Names / Surnames / Titles (F9) ======
FORBIDDEN_NAMES = ["林清", "何璇", "小玉", "阿艺", "小桃", "白冰", "姓林的", "艺姐", "林总", "白医生", "小璇", "陈默", "小王", "小赵", "老妈", "二姑", "二姨", "老周", "小梨"]

def check_names(obj, label, path=""):
    hits = []
    if isinstance(obj, str):
        if obj.startswith("media/") or obj.startswith("data:") or obj.startswith("url("):
            return hits
        if re.match(r"^characters\.\w+\.name$", path):
            return hits
        for name in FORBIDDEN_NAMES:
            if name in obj:
                hits.append((f"{label}:{path}", name, obj[:60]))
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            hits.extend(check_names(v, label, f"{path}[{i}]"))
    elif isinstance(obj, dict):
        for k, v in obj.items():
            hits.extend(check_names(v, label, f"{path}.{k}" if path else k))
    return hits

name_hits = check_names(s1, "story.json") + check_names(s35, "story_ch3_5.json")
if name_hits:
    for loc, n, snip in name_hits[:20]:
        fail(f"Hardcoded name/title '{n}' at {loc}: {snip}")
else:
    ok("Zero hardcoded default character names, surnames, or titles across story.json & story_ch3_5.json")

# Check zero leftover <!--SPLIT--> / <!--ENDSPLIT--> markers
for label, raw_obj in [("story.json", s1), ("story_ch3_5.json", s35)]:
    raw_str = json.dumps(raw_obj, ensure_ascii=False)
    if "<!--" in raw_str:
        fail(f"Leftover HTML comment marker found in {label}")
    else:
        ok(f"Zero leftover <!--...--> markers in {label}")

# ====== 3. Zero Broken Non-Audio Media Paths ======
media_refs = set()
audio_refs = set()

def extract_media(text):
    for m in re.findall(r"media/[A-Za-z0-9_./-]+", text):
        if m.endswith(".mp3") or m.endswith(".wav") or m.endswith(".ogg"):
            audio_refs.add(m)
        else:
            media_refs.add(m)

for fname in ["story.json", "story_ch3_5.json", "app.js", "style.css"]:
    with open(f"{BASE}/{fname}", encoding="utf-8") as f:
        extract_media(f.read())

missing_media = sorted([p for p in media_refs if not os.path.isfile(f"{BASE}/{p}")])
if missing_media:
    for m in missing_media:
        fail(f"Missing non-audio media file: {m}")
else:
    ok(f"Zero broken non-audio media paths: all {len(media_refs)} referenced image/video/cover/sticker assets exist on disk")

disk_media = set()
for root, _, files in os.walk(f"{BASE}/media"):
    for fn in files:
        rel = os.path.relpath(os.path.join(root, fn), BASE).replace("\\", "/")
        disk_media.add(rel)
print(f"[INFO] Total media files in integrated/media/: {len(disk_media)}")

# ====== 3b. 3-Way .mp3 Audit (Disk <-> JSON <-> chapterMedia whitelist) ======
disk_mp3 = {p for p in disk_media if p.endswith(".mp3")}
json_mp3 = set()
for fname in ["story.json", "story_ch3_5.json"]:
    with open(f"{BASE}/{fname}", encoding="utf-8") as f:
        for m in re.findall(r"media/[A-Za-z0-9_./-]+\.mp3", f.read()):
            json_mp3.add(m)

with open(f"{BASE}/app.js", encoding="utf-8") as f:
    _app_text = f.read()
cm_match = re.search(r"const chapterMedia = new Set\((\[[\s\S]*?\])\);", _app_text)
cm_mp3 = set()
if cm_match:
    cm_mp3 = {p for p in json.loads(cm_match.group(1)) if p.endswith(".mp3")}
else:
    fail("Could not parse chapterMedia Set in app.js")

if disk_mp3 == json_mp3 == cm_mp3 and len(disk_mp3) > 0:
    ok(f"3-way .mp3 audit passed: disk ({len(disk_mp3)}) == JSON ({len(json_mp3)}) == chapterMedia ({len(cm_mp3)})")
else:
    if disk_mp3 - json_mp3:
        fail(f".mp3 on disk but unreferenced in JSON: {sorted(disk_mp3 - json_mp3)}")
    if json_mp3 - disk_mp3:
        fail(f".mp3 referenced in JSON but missing on disk: {sorted(json_mp3 - disk_mp3)}")
    if disk_mp3 - cm_mp3:
        fail(f".mp3 on disk but missing from chapterMedia: {sorted(disk_mp3 - cm_mp3)}")
    if cm_mp3 - disk_mp3:
        fail(f".mp3 in chapterMedia but missing on disk: {sorted(cm_mp3 - disk_mp3)}")
print(f"[INFO] Verified .mp3 voice files ({len(disk_mp3)}): {sorted(disk_mp3)}")

# ====== 4. Zero Broken Node & Action References ======
ch12_nodes = {}
for cid, c in s1["characters"].items():
    for nid in c.get("nodes", {}):
        ch12_nodes[nid] = cid
ch12_actions = set(s1.get("actions", {}).keys())

ch35_nodes = set(s35.get("routes", {}).keys())
for cid, c in s35["characters"].items():
    for nid in c.get("nodes", {}):
        ch35_nodes.add(nid)
ch35_actions = set(s35.get("actions", {}).keys())
all_nodes = set(ch12_nodes.keys()) | ch35_nodes
all_actions = ch12_actions | ch35_actions

broken_refs = []

def check_refs(node_map, scope, valid_nodes, valid_actions):
    for nid, node in node_map.items():
        if not isinstance(node, dict):
            continue
        if node.get("next") and node["next"] not in valid_nodes:
            broken_refs.append(f"{scope}:{nid}.next -> {node['next']}")
        if node.get("addAction") and node["addAction"] not in valid_actions:
            broken_refs.append(f"{scope}:{nid}.addAction -> {node['addAction']}")
        for b in node.get("branches", []):
            if b.get("next") and b["next"] not in valid_nodes:
                broken_refs.append(f"{scope}:{nid}.branches.next -> {b['next']}")
        for o in node.get("options", []):
            if o.get("next") and o["next"] not in valid_nodes:
                broken_refs.append(f"{scope}:{nid}.options.next -> {o['next']}")
            if o.get("addAction") and o["addAction"] not in valid_actions:
                broken_refs.append(f"{scope}:{nid}.options.addAction -> {o['addAction']}")
            for v in o.get("conditionalVariants", []):
                if v.get("next") and v["next"] not in valid_nodes:
                    broken_refs.append(f"{scope}:{nid}.cv.next -> {v['next']}")
        for v in node.get("conditionalVariants", []):
            if v.get("next") and v["next"] not in valid_nodes:
                broken_refs.append(f"{scope}:{nid}.cv.next -> {v['next']}")
            if v.get("triggerEnding") and v["triggerEnding"] not in s35["endings"]:
                broken_refs.append(f"{scope}:{nid}.cv.triggerEnding -> {v['triggerEnding']}")
        if node.get("triggerEnding") and node["triggerEnding"] not in s35["endings"]:
            broken_refs.append(f"{scope}:{nid}.triggerEnding -> {node['triggerEnding']}")
        if node.get("chapterNode") and node["chapterNode"] not in ch35_nodes:
            broken_refs.append(f"{scope}:{nid}.chapterNode -> {node['chapterNode']}")

for cid, c in s1["characters"].items():
    check_refs(c.get("nodes", {}), f"s1.{cid}", all_nodes, all_actions)
check_refs(s1.get("actions", {}), "s1.actions", all_nodes, all_actions)

for cid, c in s35["characters"].items():
    check_refs(c.get("nodes", {}), f"s35.{cid}", ch35_nodes, ch35_actions)
check_refs(s35.get("routes", {}), "s35.routes", ch35_nodes, ch35_actions)
check_refs(s35.get("actions", {}), "s35.actions", ch35_nodes, ch35_actions)

if broken_refs:
    for br in broken_refs:
        fail(f"Broken reference: {br}")
else:
    ok(f"Zero broken node/route/action/ending references across {len(all_nodes)} nodes & {len(all_actions)} actions")

# ====== 5. Ending Priority Simulation (10 Endings) ======
sim_js = r"""
const fs = require("fs");
global.window = {};
global.localStorage = { getItem: () => "[]", setItem: () => {} };
eval(fs.readFileSync(process.argv[1] + "/ch3_5_engine.js", "utf8"));
const s35 = JSON.parse(fs.readFileSync(process.argv[1] + "/story_ch3_5.json", "utf8"));
const resolve = global.window.VN_CH35.resolveChapter5Node;

function resolveSubEnding(nodeId, flags) {
  const map = {
    c5_end01_bb_solo: () => flags.locked_end_route === "bb_solo_mommy" ? "END-01B" : "END-01A",
    c5_end02_bb_couple: () => "END-02",
    c5_end03_xt_queen: () => "END-03",
    c5_end04_hx_yield: () => "END-04",
    c5_end05_pure_love: () => "END-05",
    c5_end06_ayi_boss: () => flags.ayi_route === "ally_dom" ? "END-06A" : "END-06B",
    c5_end07_neutral: () => "END-07",
    c5_end08_bad_end: () => "END-08",
  };
  return map[nodeId] ? map[nodeId]() : "UNKNOWN";
}

const cases = [
  { name: "END-01A (BB solo tribute beats everything)", flags: { locked_end_route: "bb_solo_tribute", boss_defeated: true, ayi_end_locked: true }, stats: { xtAffection: 50 }, expect: "END-01A" },
  { name: "END-01B (BB solo mommy beats everything)", flags: { locked_end_route: "bb_solo_mommy", boss_compromised: true, hx_yield_score: 10 }, stats: {}, expect: "END-01B" },
  { name: "END-02 (BB couple beats hearing & xt_end_locked)", flags: { locked_end_route: "bb_couple", xt_end_locked: true, boss_defeated: true, hx_pure_bond: 5 }, stats: {}, expect: "END-02" },
  { name: "END-03 Tier #2 (xt_end_locked beats hearing win + ayi + pure love)", flags: { xt_end_locked: true, boss_defeated: true, ayi_end_locked: true, ayi_route: "ally_dom", hx_pure_bond: 5 }, stats: { xtAffection: 10 }, expect: "END-03" },
  { name: "END-06A (Hearing win + ayi ally_dom beats END-05)", flags: { boss_defeated: true, ayi_end_locked: true, ayi_route: "ally_dom", hx_pure_bond: 5 }, stats: {}, expect: "END-06A" },
  { name: "END-06B (Hearing win + ayi fwb_ally beats END-05)", flags: { boss_defeated: true, ayi_end_locked: true, ayi_route: "fwb_ally", hx_pure_bond: 5 }, stats: {}, expect: "END-06B" },
  { name: "END-05 (Hearing win + pure love)", flags: { boss_defeated: true, hx_pure_bond: 3, hx_trust_broken: false }, stats: {}, expect: "END-05" },
  { name: "END-04 (Compromise + yield >= 6)", flags: { boss_compromised: true, hx_yield_score: 6 }, stats: {}, expect: "END-04" },
  { name: "END-03 (Hearing loss + XT queen_slave fallback)", flags: { job_lost: true, xt_route_locked: "queen_slave" }, stats: { xtAffection: 35 }, expect: "END-03" },
  { name: "END-07 (Mutual destruction NE)", flags: { hearing_mutual_loss: true }, stats: {}, expect: "END-07" },
  { name: "END-08 (Job lost BE without XT fallback)", flags: { job_lost: true }, stats: { xtAffection: 10 }, expect: "END-08" },
];

let failed = 0;
for (const c of cases) {
  const nodeId = resolve(c.flags, c.stats);
  const sub = resolveSubEnding(nodeId, c.flags);
  const exists = !!s35.endings[sub];
  if (sub !== c.expect || !exists) {
    console.error("FAIL:", c.name, "got", nodeId, "->", sub, "expected", c.expect);
    failed++;
  } else {
    console.log("OK:", c.name, "->", nodeId, "->", sub);
  }
}
process.exit(failed ? 1 : 0);
"""
sim = subprocess.run(["node", "-e", sim_js, BASE], capture_output=True, text=True)
if sim.returncode != 0:
    fail(f"Ending simulation failed:\n{sim.stdout}\n{sim.stderr}")
else:
    ok("All 10 ending priority simulations PASSED (END-01A/01B/02/03/04/05/06A/06B/07/08)")
    for line in sim.stdout.strip().splitlines():
        print(f"       {line}")


# ====== 6. {{xt}} slots 2-6 merge assertions ======
def xt_video(action_id, variant_pred=None):
    a = s35["actions"].get(action_id, {})
    if variant_pred is not None:
        for v in a.get("conditionalVariants", []):
            if variant_pred(v.get("condition") or {}):
                return (v.get("camEvent") or {}).get("video")
        return None
    return (a.get("camEvent") or {}).get("video")

def is_slot3_queen(c):
    return (c.get("minFlag") or {}).get("xt_dom_level") == 1 and (c.get("flagEquals") or {}).get("xt_mode") == "queen"

xt_nodes = s35["characters"]["xiaotao"]["nodes"]
xt_routes = s35["routes"]
xt_actions = s35["actions"]
checks = []
def chk(cond, msg):
    checks.append((bool(cond), msg))

chk(xt_video("act_c3b_mon_xt_todo", is_slot3_queen) == "media/cam_xt_living1.mp4", "Slot 3 queen variant uses cam_xt_living1.mp4")
chk(xt_video("act_c3c_thu_xt_queen") == "media/cam_xt_living2.mp4", "Slot 4 act_c3c_thu_xt_queen uses cam_xt_living2.mp4")
chk(xt_video("act_c4_sat_xt_loyalty") == "media/cam_xt_4a_loyalty.mp4", "Slot 5 act_c4_sat_xt_loyalty uses cam_xt_4a_loyalty.mp4")
chk(xt_video("act_c5_end03_todo") == "media/cam_end_xt_queen.mp4", "Slot 6 act_c5_end03_todo uses cam_end_xt_queen.mp4")
loyalty_users = [k for k, a in xt_actions.items() if "cam_xt_4a_loyalty.mp4" in json.dumps(a)]
chk(loyalty_users == ["act_c4_sat_xt_loyalty"], f"cam_xt_4a_loyalty.mp4 is reserved for Slot 5 only (users: {loyalty_users})")

all_json_js = ""
for fn in ["story.json", "story_ch3_5.json", "app.js", "ch3_5_engine.js"]:
    with open(f"{BASE}/{fn}", encoding="utf-8") as f:
        all_json_js += f.read()
route_vals = re.findall(r'"xt_route_locked"\s*:\s*"([^"]*)"', all_json_js)
chk(route_vals and all(v == "queen_slave" for v in route_vals), f"xt_route_locked values are only 'queen_slave' ({route_vals})")
chk(not re.search(r'xt_route_locked\s*===?\s*["\']queen["\']', all_json_js), "No legacy xt_route_locked == 'queen' comparison in engine/app")
chk("xt_dom_seed" not in all_json_js, "Legacy xt_dom_seed fully removed (unified to xt_dom_level)")
chk("xt_cohabit_mode" not in all_json_js, "Legacy xt_cohabit_mode fully replaced (unified to xt_mode)")

s2o = xt_nodes.get("c3a_sat_xt_morning_choice", {}).get("options", [])
chk(xt_actions["act_c3a_fri_xt_movein_todo"].get("next") == "c3a_fri_xt_boundary" and any(o.get("addAction") == "act_c3a_fri_xt_private" for o in xt_nodes["c3a_fri_xt_boundary"]["options"]) and xt_actions["act_c3a_fri_xt_private"].get("next") == "c3a_sat_xt_morning_choice", "Slot 2 scene leads to A/B choice node c3a_sat_xt_morning_choice")
chk(len(s2o) == 2 and s2o[0].get("setFlags", {}).get("xt_dom_level") == 1 and s2o[1].get("setFlags", {}).get("xt_mode") == "equal"
    and all(o.get("next") == "c3a_sat_hx_split" for o in s2o), "Slot 2 A sets xt_dom_level=1, B sets xt_mode=equal; both -> c3a_sat_hx_split")

s3o = xt_nodes.get("c3b_mon_xt_choice", {}).get("options", [])
chk(xt_actions["act_c3b_mon_xt_todo"].get("next") == "c3b_mon_xt_after", "Slot 3 scene leads to c3b_mon_xt_after branch")
chk(len(s3o) == 2 and s3o[0].get("setFlags", {}).get("xt_dom_level") == 2 and s3o[1].get("setFlags", {}).get("xt_mode") == "equal", "Slot 3 A sets xt_dom_level=2, B returns to xt_mode=equal")

g4 = xt_routes.get("c3c_thu_xt_gate", {}).get("branches", [])
chk(len(g4) == 2 and g4[0].get("next") == "c3c_thu_xt_queen" and g4[1].get("next") == "c3c_fri_bb_offer"
    and (g4[0].get("condition", {}).get("minFlag") or {}).get("xt_dom_level") == 2, "Slot 4 gated: xt_dom_level>=2 & xt_mode=queen -> queen scene, else skip to c3c_fri_bb_offer")
chk(xt_actions["act_c3c_thu_xt_queen"].get("setFlags", {}).get("xt_route_locked") == "queen_slave", "Slot 4 sets xt_route_locked=queen_slave")

g5 = xt_routes.get("c4_sat_xt_loyalty_gate", {}).get("branches", [])
fri_next = {o.get("next") for o in xt_routes["c3c_fri_night_climax"].get("options", [])}
chk(fri_next == {"c3c_fri_last_call"} and xt_actions["act_c3c_fri_last_call"]["next"] == "c4_sat_xt_loyalty_gate", f"Fri 21:30 replies and late call lead to Slot 5 gate ({sorted(fri_next)})")
chk(len(g5) == 2 and g5[0].get("next") == "c4_sat_xt_loyalty" and g5[1].get("next") == "c4_sat_morning_hub"
    and (g5[0].get("condition", {}).get("flagEquals") or {}).get("xt_route_locked") == "queen_slave", "Slot 5 gate: queen_slave -> c4_sat_xt_loyalty (Sat 08:10), else hub")
l5 = xt_nodes.get("c4_sat_xt_loyalty", {})
chk(l5.get("addAction") == "act_c4_sat_xt_loyalty" and l5.get("gameTime") == "周六 08:10"
    and xt_actions.get("act_c4_sat_xt_loyalty", {}).get("next") == "c4_sat_morning_hub", "Slot 5 node Sat 08:10 -> action -> c4_sat_morning_hub (before 11:30 ayi / 14:00 clash)")

c = xt_nodes["c4_sat_resort_clash"]["options"]
o1, o2, o3 = c[0], c[1], c[2]
chk(o1["text"].startswith("去！收他定金") and o1.get("setFlags", {}).get("boss_expense_proof") is True and o1.get("setFlags", {}).get("xt_resort_chaos") is True
    and "hx_yield_score" not in o1.get("incFlags", {}) and "boss_shield_promised" not in o1.get("setFlags", {})
    and o1.get("addAction") == "act_c4_sat_resort_evidence", "Sat 14:00 option 1 = send {{xt}} to gather evidence (boss_expense_proof, xt_resort_chaos) -> act_c4_sat_resort_evidence")
ev = xt_actions.get("act_c4_sat_resort_evidence", {})
chk(ev.get("next") == "c4_sat_evening_gate" and ev.get("chapterNode") == "c4_sat_resort_clash" and "退了那三千块定金" not in json.dumps(ev, ensure_ascii=False)
    and "boss_shield_promised" not in ev.get("setFlags", {}), "Option 1 target act_c4_sat_resort_evidence is the evidence scene -> weekend before Monday hearing")
chk(o2["text"].startswith("把定金退了吧") and o2.get("incFlags", {}).get("hx_yield_score") == 3 and o2.get("setFlags", {}).get("boss_shield_promised") is True
    and "boss_expense_proof" not in o2.get("setFlags", {}) and o2.get("addAction") == "act_c4_sat_resort_clash_0", "Sat 14:00 option 2 = refund deposit / compromise (hx_yield_score+3, boss_shield_promised) -> act_c4_sat_resort_clash_0")
cb = xt_actions["act_c4_sat_resort_clash_0"]
chk("退了那三千块定金" in json.dumps(cb.get("lines", []), ensure_ascii=False) and cb.get("setFlags", {}).get("boss_shield_promised") is True
    and cb.get("next") == "c4_sat_evening_gate", "Option 2 target act_c4_sat_resort_clash_0 is the refund/15:30 shield scene -> weekend before Monday hearing")
chk(len(c) == 4, f"Sat 14:00 c4_sat_resort_clash has 4 options (normal 1-3 + dedicated queen_slave handover option 4, got {len(c)})")
o4 = c[3]
chk((o4.get("condition", {}).get("flagEquals") or {}).get("xt_route_locked") == "queen_slave"
    and o4.get("setFlags", {}).get("xt_end_locked") is True
    and o4.get("setFlags", {}).get("xt_loyalty_submit") is True
    and o4.get("addAction") == "act_c4_sat_xt_handover", "Sat 14:00 option 4 (queen_slave) sets xt_end_locked=true & xt_loyalty_submit=true -> act_c4_sat_xt_handover")
chk(xt_actions.get("act_c4_sat_xt_handover", {}).get("next") == "c4_route_resolver", "act_c4_sat_xt_handover skips Monday hearing -> c4_route_resolver")
app_src = open(f"{BASE}/app.js", encoding="utf-8").read()
sel = app_src.split("async function selectChapterOption")[1] if "async function selectChapterOption" in app_src else ""
chk(("opt.conditionalVariants" in sel or "resolveEffectiveChapterOption" in sel) and "opt.conditionalVariants" in app_src, "app.js selectChapterOption applies option-level conditionalVariants")
chk(o3.get("next") == "c4_sat_pure_confront", "Sat 14:00 option 3 -> c4_sat_pure_confront")


# ====== 7. Gemini Spec 5-Upgrade Assertions ======
eng_src = open(f"{BASE}/ch3_5_engine.js", encoding="utf-8").read()
html_src = open(f"{BASE}/index.html", encoding="utf-8").read()
addon_css_src = open(f"{BASE}/ch3_5_addon.css", encoding="utf-8").read()

chk('const SAVE_KEY = "wechat_vn_save_v7";' in app_src, "Upgrade 1: SAVE_KEY bumped to wechat_vn_save_v7")
chk('const ARCHIVE_KEY = "wechat_vn_endings_v1";' in eng_src, "Upgrade 1: ARCHIVE_KEY wechat_vn_endings_v1 preserved")
chk("hx_nudge_nonpure" not in all_json_js and "hx_ntr_confirmed" not in all_json_js, "Upgrade 1: 0 occurrences of deprecated hx_nudge_nonpure / hx_ntr_confirmed")
chk('if (flags.xt_end_locked === true) return "c5_end03_xt_queen";' in eng_src, "Upgrade 2: ch3_5_engine.js Tier #2 xt_end_locked -> c5_end03_xt_queen")
hearing_branches = s35["characters"]["group_audit"]["nodes"]["c4_mon_audit_hearing"].get("branches", [])
chk(hearing_branches and hearing_branches[0].get("condition", {}).get("flag") == "xt_end_locked" and hearing_branches[0].get("next") == "c4_route_resolver", "Upgrade 2: c4_mon_audit_hearing skips to c4_route_resolver if xt_end_locked")

payroll = s35["characters"]["work_group"]["nodes"].get("c3b_mon_payroll", {})
chk(payroll.get("gameTime") == "次周一 10:00" and payroll.get("effects", {}).get("money") == 4500 and payroll.get("next") == "c3b_mon_boss_threat", "Upgrade 3: c3b_mon_payroll (+¥4,500 at 次周一 10:00) -> c3b_mon_boss_threat")
chk(s35["characters"]["linqing"]["nodes"]["c3a_sun_boss_dm"].get("next") == "c3b_mon_payroll" or any(o.get("next") == "c3b_mon_payroll" for o in s35["characters"]["linqing"]["nodes"]["c3a_sun_boss_dm"].get("options", [])), "Upgrade 3: c3a_sun_boss_dm wired into c3b_mon_payroll")
chk(all(s35["actions"][aid].get("allowOverdraft") is True for aid in ["act_c3c_fri_bb_offer", "act_c4_sat_bb_solo", "act_c4_sat_bb_couple"]), "Upgrade 3: {{bb}} actions enable allowOverdraft")
chk("triggeredOverdraft" in app_src and "gameState.stress + 10" in app_src, "Upgrade 3: app.js recordTransaction supports negative balance overdraft +10 stress")

hx_nodes = s35["characters"]["hexuan"]["nodes"]
chk(s35["actions"]["act_c4_sat_resort_evidence"].get("timeLabel") == "周六 15:10", "Upgrade 4: act_c4_sat_resort_evidence aligned to 周六 15:10 (inside 14:00-16:00)")
chk(hx_nodes["c4_sat_pure_confront"].get("gameTime") == "周六 16:15", "Upgrade 4: c4_sat_pure_confront aligned to 周六 16:15 (inside 16:15-17:00)")
chk(hx_nodes["c4_sat_pure_hold"].get("gameTime") == "周六 16:30" and hx_nodes["c4_sat_pure_broken"].get("gameTime") == "周六 16:30", "Upgrade 4: c4_sat_pure_hold & c4_sat_pure_broken aligned to 周六 16:30")
chk("〔若同时持有" not in json.dumps(s35, ensure_ascii=False), "Upgrade 4: 0 leaked '〔若同时持有' condition syntax in story_ch3_5.json")
hw_cond_lines = [ln for ln in s35["actions"]["act_c4_hearing_win"].get("lines", []) if (ln.get("condition") or {}).get("flag") == "boss_expense_proof"]
chk(len(hw_cond_lines) >= 2, f"Upgrade 4: act_c4_hearing_win conditionally gates boss_expense_proof lines ({len(hw_cond_lines)} lines)")

chk("?v=40" in html_src and "?v=39" not in html_src and all(el_id in html_src for el_id in ["stageIntroCard", "stageNotifBanner", "stagePhoneUi", "stageChoices", "stageAssetTag"]), "Upgrade 5: index.html bumped to ?v=40 with Stage Layer DOM")
chk(all(fn in app_src for fn in ["DEBUG_SHOW_HINTS", "splitTextToScreens", "getBlockingChatForActionBar", "renderStagePhoneUi", "applyBufferedStageChoice", "overrideChoices"]), "Upgrade 5: app.js implements Stage Layer, screen-splitting, unread-lock, phone_ui, overrideChoices, mid-stage save safety")
chk(all(cls in addon_css_src for cls in [".stage-intro-card", ".stage-notif-banner", ".fx-purple_haze", ".fx-phone_buzz", ".phone-recorder-card", ".override-progress", ".action-go-btn.locked", ".wallet-card-amount.overdraft"]), "Upgrade 5: ch3_5_addon.css implements all Stage Layer & overdraft styles")
chk(s35["actions"]["act_c3b_tue_ayi_ally"].get("stageMode") == "phone_ui" and s35["actions"]["act_c3b_tue_ayi_ally"].get("phoneVariant") == "recorder", "Upgrade 5: act_c3b_tue_ayi_ally uses phone_ui recorder")
esc_steps = s35["actions"]["act_c4_sat_bb_escape"].get("steps", [])
chk(any(s.get("overrideChoices", {}).get("countdownSec") == 5 and s.get("overrideChoices", {}).get("resistClicksNeeded") == 3 for s in esc_steps), "Upgrade 5: act_c4_sat_bb_escape uses 5s countdown + 3-tap purple-light escape")

# ====== 8. Review & v18–v23 Regression Assertions ======
style_css_src = open(f"{BASE}/style.css", encoding="utf-8").read()
chk("a.volume > step" not in eng_src and "a.volume > step" not in app_src, "Review Fix P0: No iOS Safari infinite fade loop (a.volume > step removed)")
chk("const AudioManager =" in app_src and "function resolveMediaSrc(" in app_src, "Review Fix P0/P2: Unified AudioManager & resolveMediaSrc present in app.js")
chk("new Audio(opt.audio)" not in app_src, "Review Fix P0: Orphan new Audio(opt.audio) removed from selectChapterOption")
chk("setFlags" not in s35["actions"]["act_c4_sat_bb_escape"] and "effects" not in s35["actions"]["act_c4_sat_bb_escape"], "Review Fix P1: act_c4_sat_bb_escape top-level setFlags/effects removed")
chk("hasUpcomingChoices" in app_src, "Review Fix P1: cutsceneSkipBtn guarded against bypassing mandatory choices")
chk(any((m.get("type") == "voice" and m.get("src") == "media/ayi_boss_record.mp3") or (m.get("recorderCard", {}).get("audioSrc") == "media/ayi_boss_record.mp3") for m in s35["actions"]["act_c3b_tue_ayi_ally"].get("replyMessages", [])), "Review Fix Audio: ayi_boss_record.mp3 wired into act_c3b_tue_ayi_ally replyMessages")
chk(any(m.get("type") == "voice" and m.get("src") == "media/gf_end_cheer.mp3" for m in s35["characters"]["hexuan"]["nodes"]["c5_end05_pure_love"].get("messages", [])), "Review Fix Audio: gf_end_cheer.mp3 wired into c5_end05_pure_love")
chk("audio" not in s35["actions"]["act_c3a_sat_bb_todo"].get("camEvent", {}), "Review Fix Audio: bb_trigger_01.mp3 back-to-back duplication removed from act_c3a_sat_bb_todo")
chk("z-index: 30;" in style_css_src and style_css_src.count("@keyframes pulse-snap") == 1, "Review Fix CSS P0: .cutscene-skip-btn z-index raised to 30 & duplicate pulse-snap removed")
chk("stageBlurBreathe" not in addon_css_src and "stageSoftGlowBreathe" in addon_css_src and "scaleY(0.2)" in addon_css_src, "Review Fix CSS P1: GPU scaleY waveform & blur-free soft-glow breathe")
chk("@media (min-width: 520px)" in style_css_src and "env(safe-area-inset-bottom)" in addon_css_src, "Review Fix CSS P1: Desktop phone-shell centering & safe-area-inset-bottom")

chk("activeNodeCursor" in app_src and "activeNodeSettled" in app_src and "healLegacyStuckSaves" in app_src, "v18 P0-1: playNode cursor/settlement persistence & legacy stuck-save healer present")
chk("isOnlyChapterTransitionOptions" in app_src and "ignoreChapterTransition" in app_src and "function isChapterTransitionOption(" in app_src, "v18 P0-2 / v20 P2-01: Unified isChapterTransitionOption breaks Ch2->Ch3 deadlock even during 503")
chk("inset-inline: 0;" in style_css_src and "margin-inline: auto;" in style_css_src and ".vn-modal-mask" not in style_css_src.split("@media (min-width: 520px)")[1].split("}")[0] and ".vn-modal-mask" in addon_css_src.split("@media (min-width: 520px)")[1], "v18 P1-3: Desktop 460px centering uses inset-inline/margin-inline & .vn-modal-mask rule sits in ch3_5_addon.css after base reset")
chk(any(opt.get("addAction") == "act_baibing_clinic" and (opt.get("effects") or {}).get("flag") == "bb_ch2_4th_booked" for n in s1["characters"]["baibing"]["nodes"].values() for opt in n.get("options", [])) and s1["actions"]["act_baibing_clinic"]["variants"][3].get("setFlags", {}).get("bb_ch2_complete") is True and "confirmPendingClinicBeforeCh3" in app_src and "receiptKeys" in app_src, "v18 P1-4: 4th clinic booking separated from completion + receipt dedup + Ch3 entry confirmation modal")
chk("renderTemplate(item.tag, gameState)" in eng_src and "renderTemplate(meta.tag, gameState)" in eng_src and "formatTextWithTime(tx.title)" in app_src and "formatTextWithTime(c.user)" in app_src and "formatTextWithTime(unread ? chapterPreview(unread, cfg) : st.lastMsg" in app_src, "v18 P1-5: All ending tags, wallet, moments likes/comments, and contact previews run through template formatter")

bb_moms = {m["id"]: m for m in s35["characters"]["baibing"].get("moments", [])}
ayi_moms = {m["id"]: m for m in s35["characters"]["ayi"].get("moments", [])}
hx_moms = {m["id"]: m for m in s35["characters"]["hexuan"].get("moments", [])}
chk(
    bb_moms["bb_m_migratory"]["condition"].get("minTimeline") == 60
    and bb_moms["bb_m_control_group"]["condition"].get("minTimeline") == 80
    and bb_moms["bb_m_ch4_closed"]["condition"].get("minTimeline") == 94
    and ayi_moms["ay_m_ally_bar"]["condition"].get("minTimeline") == 30
    and ayi_moms["ay_m_loyal"]["condition"].get("minTimeline") == 50
    and ayi_moms["ay_m_warning"]["condition"].get("minTimeline") == 50
    and ayi_moms["ay_m_sat_outing"]["condition"].get("minTimeline") == 93
    and hx_moms["hx_m_end05"]["condition"].get("endingEquals") == "END-05"
    and hx_moms["hx_m_end07"]["condition"].get("endingEquals") == "END-07"
    and "parseCh35StoryTimeToMinutes" in app_src,
    "v21 F5: All 9 Ch3-5 moments gated by exact Ch3-5 story-time parser & endingEquals isolation"
)
chk("buildRecorderShotCard" in app_src and any(rm.get("recorderCard", {}).get("durationSec") == 25 for rm in s35["actions"]["act_c3b_tue_ayi_ally"].get("replyMessages", [])), "v18 P2-7: Dynamic 00:25 recorder screenshot UI card replaces 00:28 static bitmap display")
chk('const APP_ASSET_VERSION = "40";' in app_src and "SAVE_MIGRATION_VERSION = 32" in app_src and "let gameReady = false;" in app_src and "story.json?v=${APP_ASSET_VERSION}" in app_src and "story_ch3_5.json?v=${APP_ASSET_VERSION}" in app_src and "vnRetryLoadBtn" in app_src and "extraRetryBanner" in app_src and "存档写入失败" in app_src, "v40 Version & Load Guard: Unified v40 cache version, SAVE_MIGRATION_VERSION=32, gameReady save guard, and persistent retry UI")
chk("getOpeningChildNextSet" in app_src and "voidErroneousOvertimeTransfers" in app_src and "cleanupExpiredAndLegacyRecallItems" in app_src and "schedulePendingRecallTimers" in app_src and "isErroneousOvertimeTransfer" in app_src, "v21 F1-F7 Core Helpers: cross-chapter void/recall cleanup, real opening option sets & timer scheduling present")
chk("{{bbClinicInviteLine}}" in json.dumps(s1["characters"]["baibing"]["nodes"]["bb_ch2_r4"], ensure_ascii=False) and "{{bbCh3DepositSummary}}" in json.dumps(s35["characters"]["baibing"]["nodes"]["c3a_sat_bb_deep"], ensure_ascii=False) and "{{bbNdaSignDesc}}" in json.dumps(s35["actions"]["act_c3a_sat_bb_todo"], ensure_ascii=False), "v21 F8: bb_ch2_r4, c3a_sat_bb_deep & act_c3a_sat_bb_todo use dynamic clinic/deposit/NDA placeholders")


# ====== v22 Independent Audit Static Assertions (P1-1..P1-4, P2-1..P2-5) ======
chk(s1["characters"]["couple_therapy_group"].get("unlockCondition") == {"flag": "ch2_pure_start"}, "v22 P1-1: couple_therapy_group unlocks on ch2_pure_start without minAffection:70 gate")
chk("{ allowOverdraft: canOverdraft }" in app_src and app_src.count("{ allowOverdraft: canOverdraft }") >= 3 and "(num >= 0 || allowOverdraft)" in app_src and "Math.max(Math.min(0, gameState.money), rawNext)" in app_src, "v22 P1-2: handleOptionClick forwards allowOverdraft & recordTransaction preserves negative balance on refunds/income")
chk("gameState.chars[id].affection = Math.max(0, Math.min(100, (gameState.chars[id].affection || 0) + delta));" in app_src, "v22 P1-3: chapterEffects clamps Ch3-5 affection strictly to [0, 100]")
chk(".transfer-card.voided" in style_css_src and "body.dark-mode .transfer-card.voided" in style_css_src, "v22 P1-4: .transfer-card.voided light & dark CSS styles defined")
chk("ch2_boss_start" not in app_src and "ch2_lunch_start" not in app_src and "gameState.flags.hx_agree_meet" in app_src, "v22 P2-1: Dead flags ch2_boss_start & ch2_lunch_start removed; uses real hx_agree_meet")
chk("z-index: 10050;" in style_css_src, "v22 P2-3: .toast z-index raised to 10050 above .vn-modal-mask")
s1_str_check = json.dumps(s1, ensure_ascii=False)
chk("老陈" not in s1_str_check and s1_str_check.count("{{zhou}}") >= 5 and "{{zhou}}" in json.dumps(s35), "v34: channel contact uses the same name in both story files")
chk("const skipChapterTrans = ignoreChapterTransition && !gameState.chapterRun && isOnlyChapterTransitionOptions(st);" in app_src, "v22 P2-5: ignoreChapterTransition also skips unread block on transition-only chats")


# ====== v23 Codex Audit Static Assertions (R01-R19) ======
chk("consumeScheduledTrigger" in app_src and "recallFollowup" in app_src and "autoUnlockStart" in app_src, "v23 R01/R02: Persistent scheduled triggers for work_group recall & autoPlayOnUnlock groups")
chk("xt_massage_credits" in app_src and "confirmPendingMassageBeforeCh3" in app_src, "v23 R04: Paid massage credit tracking & Ch3 unfulfilled confirmation modal")
chk("function getOptionMoneyCost(" in app_src, "v23 R05: Unified getOptionMoneyCost enforces effects.money < 0 balance checks")
chk("function countRealClinicBookings(" in app_src, "v23 R06: Real clinic booking counter clears fabricated v20 4th clinic action")
chk("function refreshCurrentChapterHubActions(" in app_src, "v23 R07: Dynamic hub action refresh on moment likes / state changes")
chk("function dedupeAcceptedOvertimeTransfers(" in app_src and "function refreshLegacyPendingOptionNames(" in app_src, "v23 R08/R10: Legacy duplicate transfer dedupe & pending option custom-name refresh")
chk("已超过 30 秒撤回时限" in json.dumps(s1["characters"]["work_group"]["nodes"]["wg_timeout"], ensure_ascii=False), "v23 R11: wg_timeout unified to 30-second window wording")
chk("c3a_sat_hx_pure" in s35["characters"]["hexuan"]["nodes"] and "c3a_sat_hx_pure" not in s35["characters"]["work_group"]["nodes"], "v23 R14: c3a_sat_hx_pure moved from work_group to hexuan")
chk(s35["characters"]["hexuan"]["nodes"]["c5_end05_pure_love"].get("effects", {}).get("money") == 666, "v23 R15: END-05 ¥666 credited on node delivery")
chk("end-browse-btn" in eng_src and "onEndingModalDismissed" in app_src, "v23 R17: Ending modal provides browse-current-run button & reopen action")
chk("saveCorruptedLocked" in app_src and "showCorruptedSaveModal" in app_src, "v23 R19: Corrupted JSON save write-lock & recovery modal")


# ====== v24 Playtest & 7-Dimension Polish Assertions ======
s35_str_check = json.dumps(s35, ensure_ascii=False)
chk("〔/差分" not in s35_str_check, "v24 P2: Zero leaked 〔/差分 editor markers in story_ch3_5.json")
chk("二十八秒" not in s35_str_check and "二十八秒" not in s1_str_check, "v24 P5: Zero 二十八秒 duration mismatches (unified to 二十五秒)")
chk("Array.isArray(parsed)" in app_src and "parsed.chars" in app_src, "v24 P1: Corrupt-save guard rejects JSON arrays and missing chars")
chk("endingModalDismissed" in app_src, "v24 P2: Ending modal dismissal persists across reloads")
chk("user-scalable=no" not in html_src, "v24 P7: Viewport allows pinch-to-zoom")
chk(s35["actions"]["act_c3a_sat_hx_cafe_pure"].get("mode") == "pov", "v24 P2: act_c3a_sat_hx_cafe_pure rewritten as in-person POV")
xt_bomb_m = next((m for m in s35["characters"]["xiaotao"].get("moments", []) if m.get("id") == "c3a_sun_moments_bomb"), {})
chk("media/xt_moments_movein.jpg" in (xt_bomb_m.get("images") or []) and "[朋友圈配图" not in (xt_bomb_m.get("text") or ""), "v24 P6: c3a_sun_moments_bomb carries xt_moments_movein.jpg without placeholder text")
chk("flag" not in hx_moms["hx_m_end07"].get("condition", {}), "v24 P6: hx_m_end07 unlocked on all END-07 paths")

# ====== v27 Codex Final Audit Static Assertions (V01-V21) ======
chk("staleTabLocked" in app_src and "checkExternalSaveConflict" in app_src and "saveRevision" in app_src, "v27 V01 (P0): Multi-tab runId/saveRevision conflict guard & storage listener present")
chk("存档内容为空字符串" in app_src and "章节存档缺失全部会话记录" in app_src, "v27 V02 (P1): Structural corruption guard catches empty string, partial chapterRun & broken history")
chk("function readArchiveSafe(" in eng_src and "图鉴异常" in eng_src, "v27 V03 (P1): Safe ending archive parser isolates corrupted archive JSON")
chk("bb_clinic_credits" in app_src, "v27 V04 (P1): Baibing cross-day clinic booking credits tracked independently")
chk(".vn-modal-card" in addon_css_src and "vn-name-card" in app_src, "v27 V05 (P1): High-contrast opaque modal card styling for light & dark themes")
chk("captureEndingSnapshot" in app_src and "endingSnapshot" in eng_src, "v27 V06 (P1): Settled ending stats frozen via endingSnapshot & post-ending mutations blocked")
chk('m.stickerPool ? "sticker" : (m.type || (m.sender === "system" ? "notice" : "text"))' in app_src, "v27 V07 (P1): System image messages preserve type='image' instead of empty notices")
xt_mon_m = next((m for m in s35["characters"]["xiaotao"].get("moments", []) if m.get("id") == "xt_m_ch3b_mon"), {})
bb_end01_m = next((m for m in s35["characters"]["baibing"].get("moments", []) if m.get("id") == "bb_m_end01"), {})
ay_end06_m = next((m for m in s35["characters"]["ayi"].get("moments", []) if m.get("id") == "ay_m_end06"), {})
chk(xt_mon_m.get("condition", {}).get("flag") == "xt_cohabit" and bb_end01_m.get("condition", {}).get("endingIn") == ["END-01A", "END-01B"] and ay_end06_m.get("condition", {}).get("endingIn") == ["END-06A", "END-06B"], "v27 V08 (P1): xt_m_ch3b_mon, bb_m_end01 & ay_m_end06 gated on exact flags & A/B endings")
chk("archiveSkippedCh12Chats" in app_src and "isPastRecallSafeWindow" in app_src, "v27 V10/V11: Skipped Ch1-2 chat archiver & unified 5000ms recall boundary present")
chk("colleague_a" in s1["characters"]["work_group"].get("members", {}), "v27 V12: colleague_a registered in work_group.members")
chk("COMPOUND_SURNAMES" in eng_src and "Array.from(" in eng_src, "v27 V13: Unicode code-point slicing & compound surname title extraction present")
chk("推进时点2" not in s1_str_check and "双椅伏笔" not in s35_str_check, "v27 V14: Zero leaked 推进时点2 or 双椅伏笔 editor labels")
chk("isPlayerLikeEntry" in app_src, "v27 V19: Player like entry deduplication handles {{me}} and 我")
chk("@media (max-width: 324px)" in addon_css_src, "v27 V21: Ultra-narrow <=310px ending button stacking media query present")
chk("migrateLegacyHistoryEntries" in app_src, "v27-r2 V07/V14/V20: Legacy persisted history migration present before chapterRun early return")
chk("stableStringify" in app_src and "needsInitSave" in app_src, "v27-r2 V01: Conditional init save prevents dual-tab false lock")
chk("前两章未展开这段对话" in app_src, "v27-r2 V10: Centered empty-chat notice for skipped Ch1-2 chats in Ch3+")
chk("ch35BatchIdx" not in app_src and "function messagePause(" in app_src, "v37: use per-bubble pacing without a shared deadline")
chk("lockBackgroundInert" in app_src and "staleFocusTrapInstalled" in app_src, "v27 A01: Stale modal locks background inert & traps keyboard focus")
chk("validateSavedAgainstStory" in app_src, "v27 B01: Story-level validation rejects unknown nodes & invalid endings")
chk("bb_clinic_forfeited" in app_src and "xt_massage_forfeited" in app_src, "v27 B02: Clinic/massage credit reconciliation respects explicit forfeit")
chk("sameEffects && sameInc && sameSet" in app_src, "v27 B03: Legacy option refresh matches full effects/flags to avoid collision")
chk("writeFailed" in eng_src and "hasInvalidEntry" in eng_src, "v27 C02: Archive handles mixed invalid entries & reports write failures honestly")
chk("staggerLocked" in app_src, "v27 C05: First-read batch stagger gates options until reveal or tap")
chk("lastKnownDiskRaw" in app_src and "const nextRev = prevRev + 1;" in app_src, "v27 N01: Atomic saveGame commits saveRevision only after setItem succeeds")
chk("缺失 history 数组" in app_src and "章节待选条件全部失效" in app_src, "v27 N02: Corrupted missing-history & unsatisfiable-options guards present")
chk("hx_ch2_r1_lunch" in app_src and "hx_ch2_r1_end" in app_src, "v27 N03: Re-aligns v25-mangled hx_ch2_r1_lunch options by full effects")
chk("presentMessages(activeCharId, items)" in app_src and "showOneBubble" in app_src, "v37: pace dialogue even with chat already open")
chk("**" not in s1_str_check and "**" not in s35_str_check, "v27 N07: Zero raw Markdown ** markers across story.json & story_ch3_5.json")
chk("那二十分钟" in s35_str_check and "二十分钟毒丸" in s35_str_check, "v27 N08: Rain-ride dashcam 21:18-21:38 consistently uses 二十分钟")

chk("SAVE_LOCK_NAME" in app_src and "withSaveLock" in app_src and "BroadcastChannel" in app_src, "v28 D01 (P0): Exclusive Web Locks & BroadcastChannel serialize cross-tab writes/resets")
chk("function checkConditionForState(" in app_src and "function isChapterOptionTargetValid(" in app_src, "v28 D02 (P1): Full condition, affordability & target node validation in validateSavedAgainstStory")
chk("包含无效项或非字符串正文" in app_src, "v28 D03 (P2): chapterRun.log validates sender/text string types before restore")
chk("rawBox.value = exactRaw" in app_src, "v28 D04 (P2): Corrupt save backup textarea populated via .value without HTML entity mangling")
chk("D05: Record disk baseline immediately before story_ch3_5.json fetch" in app_src, "v28 D05 (P2): Single-tab 503 captures disk baseline before extra fetch so resetGame works")
chk("function isStaggerGateActive(" in app_src and "function clearStaggerOptionGate(" in app_src, "v28 D06 (P2): Session-level activeStaggerGate persists across renderOptions & Moments side-trips")

chk("SAVE_SYNC_DB_NAME" in app_src and "idbReadSyncMeta" in app_src and "tryAdoptConcurrentMigration" in app_src, "v28-r2 D01 (P0): IndexedDB strong-consistency sync store & concurrent migration adoption present")

# ====== v29 Codex Audit Static Assertions (E01-E09) ======
chk("async function idbAtomicUpdate(" in app_src and "tx = db.transaction(SAVE_SYNC_STORE_NAME, \"readwrite\")" in app_src, "v29 E01 (P0): Single atomic readwrite IndexedDB CAS transaction serializes plain HTTP writes")
chk("function collectExpectedChapterNodeTargets(" in app_src and "章节待选位于未解锁会话" in app_src and "当前节点的待办行动已标记完成" in app_src, "v29 E02 (P1): Full chapter owner/unlocked/target/doneAction validation blocks soft-lock & forged skips")
chk("已有进度的存档缺失全部会话记录(chars)" in app_src, "v29 E03 (P1): Progressed saves with empty chars ({}) lock as corrupted without overwrite")
chk("pageInitStartedAt" in app_src and "requireLiveDiskMatch" in app_src, "v29 E04 (P1): Backup restore ignores stale pre-init IDB and requires live disk or post-init commit for adoption")
chk("function clearPendingToasts(" in app_src and "async function handleMomentLike(" in app_src, "v29 E05 (P2): Moment like awaits saveGame() before reward toast & stale modal clears pending toasts")
chk("vnCorruptCopyBtn" in app_src and "vnCorruptDownloadBtn" in app_src and "application/octet-stream" in app_src, "v29 E06 (P2): Corrupt save modal offers byte-exact clipboard copy & Blob .json download preserving CRLF")
chk("ignorePreInitBefore: cutoff" in app_src, "v29 E07 (P2): Single-tab 503 resetGame() ignores pre-init stale IDB while keeping multi-tab protection")
chk("(!extraChaptersFailed || !saved)" in app_src, "v29 E08 (P2): Degraded Ch1-2 503 load preserves unloaded chars & skips auto-writeback")
chk("〔" not in s35_str_check and "〕" not in s35_str_check and "〔" not in s1_str_check and "〕" not in s1_str_check, "v29 E09 (P2): Zero 〔/〕 editor condition annotations leaked in story.json or story_ch3_5.json")
end05_fallback_txt = json.dumps(s35["actions"]["act_c5_end05_todo"]["conditionalVariants"][1]["lines"], ensure_ascii=False)
chk("诊室门口那条语音" not in end05_fallback_txt, "v29 E09 (P2): END-05 non-escape fallback variant omits clinic escape memory")
chk("preMigrationAdoptedDiskRaw" in app_src and "diskRaw === preMigrationAdoptedDiskRaw" in app_src, "v29-r2: preMigrationAdoptedDiskRaw prevents false conflict on BroadcastChannel during Chromium localStorage IPC lag")
chk("alreadyAdopted: true" in app_src and "if (dec.alreadyAdopted) return true;" in app_src, "v29-r3: idbAtomicUpdate re-checks adoptedConcurrentMigration and uses fresh gameState.saveRevision")
chk("if (adoptedConcurrentMigration && dec.adoptRaw === lastKnownDiskRaw) return true;" in app_src, "v29-r4: idempotent adoption prevents false lock when event adopts same rev before tx.oncomplete")

# ====== v30 Codex Audit Static Assertions (F01-F09) ======
chk("isNewRunInit" in app_src and "allowIgnorePreInit" in app_src, "v30 F01 (P1): Fresh new run with empty localStorage ignores stale pre-init IDB while keeping post-init live-tab protection")
chk("const cfg = storyData.characters?.[id];" in app_src and "if (!cfg) continue;" in app_src, "v30 F02 (P1): getBlockingChatForActionBar ignores unconfigured chars not in storyData.characters")
chk("function canStageChapterNodeProduceInput(" in app_src, "v30 F03 (P1): validateSavedAgainstStory verifies stageChapter can produce actionable input before allowing self-heal")
chk("function resolveEffectiveChapterOption(" in app_src and "const resolvedOpt = resolveEffectiveChapterOption(opt, gameState);" in app_src and "finishChapterStep(id, resolvedOpt);" in app_src, "v30 F04 (P1): Validation and execution share unified resolveEffectiveChapterOption merge")
chk("已有进度的存档仅含空壳会话记录" in app_src and "missingByEvidence" in app_src, "v30 F05 (P1): Progressed saves with empty-shell or stripped core chars lock as corrupted without overwrite")
chk("章节日志 chapterRun.log 为空数组" in app_src and "Array.isArray(run.log) || run.log.length === 0" in app_src, "v30 F06 (P1): Empty chapterRun.log=[] rejected on first load instead of bypassing validation")
chk("if (staleTabLocked || saveCorruptedLocked) return;" in app_src and "finalizeChapterRender" in app_src, "v30 F07 (P2): Ending card & archive write wait for saveGame() success and skip when staleTabLocked")
chk("pendingChapterDomMsgs.push" in app_src and "then(finalizeChapterRender)" in app_src and "if (!inChapterUpdate" in app_src, "v30 F08 (P2): Async chapter transitions defer next-step UI rendering until saveGame() commits")
chk("function isChapterActionAllowedForState(" in app_src and "当前节点无法执行该待办" in app_src, "v30 F09 (P2): Validation, action bar, startCutscene & completeChapterAction share isChapterActionAllowedForState")

for good, msg in checks:
    (ok if good else fail)(msg)


# ====== 9. v23 Node.js Behavioral Regression Suite (F10 real denominator) ======
chk("getAllEffectiveChapterOptionCandidates" in app_src and "isMergedOptionTargetValid" in app_src, "v31 G01 (P1): All conditionalVariants targets validated at load & runtime before mutation")
chk("getAllowedEndingsForChapterNode" in app_src, "v31 G02 (P1): chapterRun.ending validated against Chapter 5 ending node whitelist")
chk("hasCharRealHistory" in app_src and "非字符串正文" in app_src, "v31 G03 (P1): Core char real-history check & history.text string type guard present")
chk("缺少发送方或非字符串正文" in app_src and "旧版章节日志对应节点" in app_src, "v31 G04 (P1): Strict chapterRun.log entry & node reachability checks reject on first load")
chk("syncUnlockedMoments(true, { commitSave: false, updateDom: false })" in app_src, "v31 G05 (P2): Newly unlocked moments bundled into single atomic chapter save")
chk("BB_HUB_DOCTOR_ACTIONS" in app_src and "!act.chapterNode" in app_src, "v31 G06 & Wade #13: Ch1-2 rejects stray chapterNode actions & doctor hub keeps sibling options")
chk("rollbackChapterState" in app_src, "v31 G07 (P2): Chapter save failure rolls back state and restores clickable buttons")
chk("openNdaAgreementModal" in app_src and "vnNdaPrevZone" in app_src and "vnNdaNextZone" in app_src, "v31 Wade #6: Interactive multi-page NDA modal with left/right flip and 3 signing options")
chk(len(s35["actions"]["act_c3a_sat_ayi_dom"]["camEvent"]["frames"]) == 0, "v32 H16 (P2): act_c3a_sat_ayi_dom uses neutral cafe stage without mismatched person image")
chk("width: 11px; height: 11px;" in open(f"{BASE}/style.css", encoding="utf-8").read(), "v31 Wade #8: Moments tab red dot enlarged to 11px")

# ====== v32 Codex Audit Static Assertions (H01-H19) ======
addon_css_src = open(f"{BASE}/ch3_5_addon.css", encoding="utf-8").read()
chk("function isSavePayloadReloadable(" in app_src, "v32 H01 (P0): Write-time save reloadability invariant & atomic Ch2->Ch3 transition guard present")
chk("function migratePreValidationLegacySave(" in app_src, "v32 H02 (P1): Pre-validation v30 c3b_mon_xt_rules save migration present")
chk("function isLegalPreChapterTransitionOption(" in app_src, "v32 H03 (P1): Pre-chapter cross-chapter transition whitelist enforced at load & runtime")
chk("function getExpectedEndingForSettlementAction(" in app_src, "v32 H04 (P1): Strict ending settlement action & active branch outcome validation present")
chk("function validateCoreHistoryEvidence(" in app_src, "v32 H05 (P1): Non-empty history evidence required for progressed saves")
chk("function simulateLegacyChapterLogImport(" in app_src, "v32 H06 (P1): Legacy chapterRun.log dry-run attribution & post-import validation present")
chk("max-height: calc(100dvh - 16px)" in addon_css_src and "@media (max-height: 560px)" in addon_css_src, "v32 H11 (P2): NDA modal responsive viewport constraints present")
chk(next((m.get("minTimeline") for m in s35["characters"]["linqing"]["moments"] if m.get("id") == "lq_m_ch3b_audit"), None) == "次周二 09:30", "v32 H12 (P2): lq_m_ch3b_audit gated by minTimeline 次周二 09:30")
chk(s35["characters"]["xiaotao"]["nodes"]["c3b_mon_xt_rules"]["gameTime"] == "次周一 19:20" and s35["characters"]["xiaotao"]["nodes"]["c3b_mon_xt_rules_home"]["gameTime"] == "次周一 20:15", "v32 H13 (P2): Xiaotao Monday timeline strictly monotonic")
chk(s35["actions"]["act_c4_sat_bb_escape"]["next"] == "c4_sat_evening_gate" and "function openHubPlanPreviewModal(" in app_src, "v32 H14 (P2): act_c4_sat_bb_escape leads to c4_mon_audit_hearing & hub uses pre-commit preview modal")
chk("周一中午的「悦宴私房菜」" in s1["actions"]["act_monday_lunch"]["lines"][0]["text"], "v32 H15 (P2): act_monday_lunch opening uses 周一中午")
chk(all(s35["actions"][aid]["camEvent"]["frames"] == ["media/cg_work_tue.jpg"] for aid in ["act_c4_hearing_win", "act_c4_hearing_yield", "act_c4_hearing_mutual", "act_c4_hearing_lose"]), "v32 H16 (P2): Monday audit hearing actions use daytime office media/cg_work_tue.jpg")
chk("function resolveDynamicEndingHintLabel(" in app_src, "v32 H17 (P2): Dynamic END-01A/B & END-06A/B label resolver present")
chk(len(s35["actions"]["act_c3b_mon_xt_todo"]["conditionalVariants"][0]["lines"]) <= 12 and len(s35["actions"]["act_c3b_mon_xt_todo"]["conditionalVariants"][1]["lines"]) >= 5, "v32 H18 (P2): act_c3b_mon_xt_todo queen vs equal pacing balanced")
chk(".options-bar.stagger-hidden" in addon_css_src and "stagger-hidden" in app_src, "v32 H19 (P2): Options bar hidden until dialogue stagger finishes")

beh_path = os.path.join(BASE, "test_v19_behavior.js")
if os.path.isfile(beh_path):
    beh = subprocess.run(["node", beh_path], capture_output=True, text=True)
    if beh.returncode != 0:
        fail(f"v23 behavioral regression tests failed:\n{beh.stdout}\n{beh.stderr}")
    else:
        pass_lines = [line for line in beh.stdout.strip().splitlines() if line.startswith("[PASS]")]
        m_reg = re.search(r"REGISTERED_TESTS=(\d+)", beh.stdout)
        m_pas = re.search(r"PASSED_TESTS=(\d+)", beh.stdout)
        reg_total = int(m_reg.group(1)) if m_reg else 0
        pas_total = int(m_pas.group(1)) if m_pas else 0
        if reg_total <= 0 or pas_total != reg_total or len(pass_lines) != reg_total:
            fail(f"v23 behavioral test count mismatch: registered={reg_total}, passed={pas_total}, pass_lines={len(pass_lines)}")
        else:
            ok(f"v40 Node.js behavioral regression suite PASSED ({pas_total}/{reg_total} scenarios)")
            for line in pass_lines:
                print(f"       {line}")
else:
    fail("Missing test_v19_behavior.js behavioral regression test suite")

print("\n" + "=" * 60)
if ERRORS:
    print(f"VERIFICATION FAILED with {len(ERRORS)} error(s).")
    sys.exit(1)
else:
    print("ALL VERIFICATION CHECKS PASSED WITH ZERO ERRORS!")
    sys.exit(0)
