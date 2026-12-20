# Vision Game 全量集成报告（INTEGRATION_REPORT）

- **集成目录**：`/workspace/vision-game/integrated/`（独立完整目录，未改动 `/workspace/vision-game/live/`）
- **生成时间**：2026-12-18 (America/Denver)
- **缓存版本**：`?v=15`（`index.html` 与 `app.js` 已统一升级）

---

## 一、交付文件与体积清单

| 文件 | 大小 | 说明 |
|---|---:|---|
| `index.html` | 7.6 KB | 已升级资源缓存参数至 `?v=15` |
| `style.css` | 27.8 KB | 已挂载全局朋友圈封面 `media/cover_global.jpg` |
| `ch3_5_addon.css` | 4.8 KB | 第 3–5 章增量样式（完整同步自线上） |
| `ch3_5_engine.js` | 14.3 KB | 升级 55 表情包自动随机引擎、10 子结局优先路由 `resolveChapter5Node` |
| `app.js` | 88.9 KB | 写入全部 199 个 `chapterMedia` 白名单、扩展 `checkCondition`、支持 `conditionalVariants` 双/多分支演出、同步 `ayi_affection` 与默认 Flag 初始化 |
| `story.json` | 102.7 KB | 第 1–2 章全量升级：15 个头像、5 张角色朋友圈封面、Ch1–2 朋友圈配图、聊天证据截图、CCTV 视频、Ch2 周四 `{{bb}}` 保密协议铺垫、`{{xt}}` 槽位 1 |
| `story_ch3_5.json` | 391.5 KB | 第 3–5 章全量升级：四条主线定稿剧本（36 段完整沉浸演出）、31 个表情包池（含全部 55 张表情包）、10 个子结局图鉴 |
| `media/` | 199 个文件 | 含 15 头像、6 封面、55 表情包（`stickers/`）、聊天图/截图、朋友圈配图、监控静帧与 `.mp4` 循环 |
| `verify_integration.py` | — | 全自动校验脚本（退出码 0，零报错） |

---

## 二、四条主线与旧版差异修复摘要

1. **医生线（`{{bb}}` · 6 个槽位 + 4C 逃生）**：
   - 完整接入 `bb_slots_1_2.md` + `bb_slots_3_6.md` 全部 6 个槽位（供金 / 退行双线差分，双人情侣线纯爱 / 放权差分）及 27 个新增素材。
   - 全部修正为**反向付费**（3A `-¥1000`、3B `c3b_tue_bb_hijack` `-¥500` 彻底清除旧版 `+¥200`、3C `-¥1500`、4A `-¥2500`、4B `-¥2800`）。
   - 统一新变量（`bb_tribute_score`、`bb_mommy_score`、`bb_sessions`、`bb_suspicion`、`bb_dual_invited`、`bb_escaped`、`bb_nda_signed`）；对齐 Ch4 周六 `18:00`、4B 周六 `08:40/09:30` 偏头痛病假前置、4C 周六 `17:30` 清醒脱身（`bb_suspicion >= 2`）、`END-01A` / `END-01B` 与 `END-02` 双底色终局；接入 4 条新增朋友圈（含「候鸟」「对照组」`bb_suspicion +1`）。
2. **阿艺线（`{{ayi}}` · 6 个槽位）**：
   - 完整接入 `ayi_slots_1_2.md` + `ayi_slots_3_4.md` 全部 6 个槽位（1A / 1B / 2 / 3 / 4A `END-06A` / 4B `END-06B`）及 22 个新增素材。
   - 补齐 1A `验收{{ayi}}` 线下演出与高压羞辱反水伏笔；修正 1B 时间（`19:00–21:00`）与机位（`CAM-04 BAR BOOTH`）；修正槽位 2 时间（`14:15`）与 5 秒撤回暗号「茶水间，带耳机」，并按 `ayi_evidence` 正确分流 `ally_dom` / `fwb_ally`；统一 `ayi_affection`；补齐周二 `21:00` 警告朋友圈与周三 `19:00–21:15` `self_audit_backup` 自救窗口；修正周五齐爆顺序（`21:30 boss → 21:31 xt → 21:32 ayi → 21:33 bb`）与槽位 3 措辞（「先提前庆功？」）；拆分 `END-06A` / `END-06B`。
3. **`{{gf}}` × `{{boss}}` 主线（6 个槽位）**：
   - 完整接入 `gf_boss_slots_1_2.md` + `gf_boss_slots_3_6.md` 全部 6 个槽位。
   - 补齐周六 `10:30` 咖啡馆（`CAM-06`）与周三 `21:18–21:40` 雨夜顺风车（`CAM-07`）双线演出；移除 `c4_sat_resort_clash` 暴露的「（纯爱路线）」标签并避免重复加分；实现周一 `10:00` 听证会四态清算（反杀 / 妥协 / 反水自救两败俱伤 / 彻底崩盘，群名统一为 `【项目一组】`）。
   - 严格固化结局编号：**`END-04` = 放权/屈服 808 包厢**，**`END-05` = 纯爱 True End**（含 `{{ayi}}` ¥666 红包与 `bb_escaped`【破除心锚】彩蛋），并完整实装 `END-07` 与 `END-08`（含红字移群与解散提示）。
   - 修正 `resolveChapter5Node` 结局优先级：`END-01A/01B/02 > 听证会胜出 END-06A/06B > END-05 > 妥协 END-04 > 听证会败诉兜底 END-03 (xt_route_locked == "queen_slave") > END-07 > END-08`。
4. **小桃线（`{{xt}}` · 槽位 1–6）**：
   - 完整接入 `xt_slots_1_2.md` 槽位 1（Ch2 抓龙筋理疗）与槽位 2（Ch3A `CAM-05 HOME BEDROOM` + `cam_xt_3a_bedroom_f1.webp`）。
   - 完整接入 `xt_slots_3_6.md` 槽位 3–6（详见第五节），统一 `xt_route_locked = "queen_slave"`。

---

## 三、自动化校验结果（`verify_integration.py`）

- **JSON / JS 校验**：`story.json`、`story_ch3_5.json` 解析通过；`ch3_5_engine.js`、`app.js` 均通过 `node --check`。
- **硬编码默认人名**：正文/选项/旁白/朋友圈/提示条中 **0 处**（仅 `characters.<id>.name` 保留默认配置字段）。
- **残留注释标记**：`<!--...-->` **0 处**。
- **非音频媒体路径**：全部 **199 / 199** 个图片/视频/封面/表情包路径均已引用且磁盘存在，**0 处断链**。
- **节点与待办引用**：145 个节点与 49 个行动/演出全部闭环，**0 处断链**。
- **10 子结局优先路由模拟**：`END-01A`、`END-01B`、`END-02`、`END-03`、`END-04`、`END-05`、`END-06A`、`END-06B`、`END-07`、`END-08` **10/10 全部通过**。

---

## 四、后续可选项（非阻塞）

1. **小桃线槽位 5 选项 B**：目前映射到周六 14:00 选项 2（退定金 / 妥协线），待 Wade 确认是否在女王线中单独拆出选项（见第五节）。
2. **TTS 语音条（`.mp3`）**：当前剧本中共引用 4 条待配音 `.mp3`（`media/bb_trigger_01.mp3`、`media/bb_fri_invite.mp3`、`media/ayi_boss_record.mp3`、`media/xt_end_v1.mp3`），另有 `outputs/media/VOICE_PLACEMENT_PLAN.md` 规划的 P0/P1 语音池；目前浏览器会自动回退文字转写与 TTS，音频产出后放入 `integrated/media/` 并加入 `chapterMedia` 即可即刻生效。

---

## 五、小桃线（`{{xt}}`）槽位 3–6 合入与 6 项修复（2026-12-18 22:40 UTC+8）

**修改文件**（仅 `integrated/`，`live/` 未改动，md5 校验一致）：`story_ch3_5.json`、`app.js`、`ch3_5_engine.js`、`verify_integration.py`、`INTEGRATION_REPORT.md`。合并前备份：`/workspace/xtmerge/integrated_backup_pre.tgz`。

**规模变化**：`story_ch3_5.json` 行动/演出 39 → 41；含 `lines` 的演出（含差分）48 → 52；节点（角色节点 + 路由）58 → 64。全剧（含第 1–2 章）节点 139 → 145，行动 47 → 49。媒体文件仍为 199 个，无新增。

### 槽位合入
- **槽位 2（3A）A/B**：`act_c3a_fri_xt_movein_todo` 结束后进入新增节点 `c3a_sat_xt_morning_choice`（周六 08:00）。A「你继续……听你的。」→ `xt_dom_level = 1`；B「……谁说的。这次换我来。」→ `xt_dom_level = 0`、`xt_mode = "equal"`；两条都接 `c3a_sat_hx_split`。
- **槽位 3（次周一 20:00 → 21:00）**：`c3b_mon_xt_rules` 前补入 5 句前情微信；`act_c3b_mon_xt_todo` 用 `conditionalVariants`：`xt_dom_level >= 1` 且 `xt_mode == "queen"` 时播放槽位 3 正文（34 段，1279 字，`cam_xt_living1.mp4`），否则保留原踩背画面。演出后经路由 `c3b_mon_xt_after`：女王轨进入新增 `c3b_mon_xt_choice`，A → `xt_dom_level = 2`、压力 -30；B → `xt_mode = "equal"`；平等轨直接去 `c3b_tue_ayi_fork`。
- **槽位 4（次周四 21:00）**：新增路由 `c3c_thu_xt_gate`，`xt_dom_level >= 2` 且 `xt_mode == "queen"` 才进入 `c3c_thu_xt_queen`，否则跳到 `c3c_fri_bb_offer`（平等轨不再播槽位 4–6）。前情微信换成稿件 5 句；正文 39 段（1154 字）；演后补 5 条微信 + 系统提示；`stress -100`（清零）、`xt_route_locked = "queen_slave"`。
- **槽位 5（周六 08:10）**：周五 21:30 四个选项改指向新增路由 `c4_sat_xt_loyalty_gate`；`xt_route_locked == "queen_slave"` 时进入新增 `c4_sat_xt_loyalty`（周六 08:10，邀约截图 `xt_resort_invite.jpg` + 4 句微信）→ 新增 `act_c4_sat_xt_loyalty`（`cam_xt_4a_loyalty.mp4`，27 段，914 字）→ 08:25 微信 → `c4_sat_morning_hub`（08:30），早于 11:30 阿艺线与 14:00 抉择；非女王轨直接进 hub。
- **槽位 6（END-03）**：`act_c5_end03_todo` 正文换成槽位 6 全文（40 段，1226 字），保留 `cam_end_xt_queen.mp4` 与 `triggerEnding: END-03`。

### 6 项修复
1. **槽位 4 视频**：`act_c3c_thu_xt_queen` 由 `cam_xt_4a_loyalty.mp4` 改回 `cam_xt_living2.mp4`（文件存在且在 `chapterMedia` 白名单），机位 `CAM-05 HOME NIGHT VISION`。
2. **槽位 5 节点**：已新增（见上）。
3. **周六 14:00 选项对调**：选项 1「去！收他定金，到了度假村给我拍他的消费单据和动向！」→ `xt_resort_chaos = true`、`boss_expense_proof = true`，新增演出 `act_c4_sat_resort_evidence`（`CAM-08 RESORT CORRIDOR`，周六 15:30）→ 周一听证会；选项 2「把定金退了吧，别去搅局。我在家等周一听证会，也别惹{{boss}}不痛快。」→ `hx_yield_score +3`、`boss_shield_promised = true` → `act_c4_sat_resort_clash_0`（15:30 兜底承诺，正文即退定金）→ 周一听证会；选项 3 → `c4_sat_pure_confront`。14:00 微信改为稿件文案。
4. **槽位 5 选项 B**：映射到 14:00 选项 2。选项 2 增加 `conditionalVariants`：仅当 `xt_route_locked == "queen_slave"` 时额外设 `xt_loyalty_submit = true` 并追加 {{xt}} 回复「行，听你的，不去了。工资卡的事，周一再说。」；妥协线走向与效果不变。为此 `app.js` 的 `selectChapterOption` 增加了选项级 `conditionalVariants` 支持。**待 Wade 确认**：保持此映射，或在女王线的 14:00 单独拆出「跪地递工资卡求她推单」选项。
5. **槽位 2 A/B**：已接入（见上）。
6. **变量统一**：`xt_cohabit_mode` → `xt_mode`（值仍为 `"queen"` / `"equal"`，表示合租模式，不是路线锁）；`xt_dom_seed` 原本只写不读，已删除，统一使用 `xt_dom_level`；`xt_route_locked` 只有 `"queen_slave"`，引擎 `resolveChapter5Node` 去掉了对旧值 `"queen"` 的兼容。

### 校验
- `verify_integration.py` 新增第 6 组断言（槽位 3/4/5/6 视频、loyalty 视频只用于槽位 5、路线锁值、旧变量名、槽位 2/3/4/5 接线、14:00 选项与效果/目标一致、选项 B 映射），全部通过，退出码 0。
- `node --check app.js` / `ch3_5_engine.js` 通过。
- 无头 Chrome 实测：女王轨（槽位 2A → 3A → 4 → 5 → 14:00 选项 2 得 `xt_loyalty_submit`）与选项 1 取证、平等轨（槽位 2B、槽位 3B 后跳过槽位 4/5）、END-03 结局卡，均按预期流转，无 JS 报错。


---

## Gemini 规范落地升级（`?v=16` / `wechat_vn_save_v7`）

- **备份归档**：`/workspace/xtmerge/integrated_backup_pre_gemini_spec.tgz`（升级前全量备份，`/workspace/vision-game/live/` 100% 未改动）。
- **5 项升级落盘**：
  1. **存档键与废弃变量清理**：`app.js` 存档键升级为 `wechat_vn_save_v7`，跨周目图鉴 `wechat_vn_endings_v1` 保持不变；全量移除 `story.json` 中 3 处废弃的 `hx_nudge_nonpure` / `hx_ntr_confirmed`，改为标准 `incFlags.hx_yield_score`。
  2. **END-03 双档位 8 级终局表（方案 A）**：`ch3_5_engine.js` `resolveChapter5Node` 升级为 8 档优先级（`1. 诊所锁线 → 2. xt_end_locked 主动交权 END-03 → 3. 胜诉+阿艺 END-06A/B → 4. 纯爱 END-05 → 5. 放权 END-04 → 6. 失利收留兜底 END-03 → 7. BE END-08 → 8. NE END-07`）；`story_ch3_5.json` 周六 14:00 `c4_sat_resort_clash` 拆出第 4 选项（仅 `xt_route_locked == "queen_slave"` 可见，写 `xt_end_locked = true` / `xt_loyalty_submit = true`，触发 `act_c4_sat_xt_handover` 直跳 `c4_route_resolver` 跳过听证会）。
  3. **现金流兜底（方案 A）**：新增 Ch3B 次周一 10:00 节点 `c3b_mon_payroll`（固定入账 `+¥4,500`，衔接 `c3a_sun_boss_dm` → `c3b_mon_boss_threat`）；`recordTransaction` 与 `{{bb}}` 医生线全扣款点位支持 `allowOverdraft` 信用卡透支（余额可负、负余额与透支标签高亮、每次透支压力 `+10`）。
  4. **周六栖云同地错峰 & 听证会条件清洗**：`act_c4_sat_resort_evidence` 对齐 `周六 15:10`，`c4_sat_pure_confront` 对齐 `周六 16:15`，`c4_sat_pure_hold/broken` 及演出对齐 `周六 16:30`（严格落在 16:15–17:00，不与 08:10 / 11:30 / 14:00–16:00 / 17:30 / 18:00 冲突）；移除 `act_c4_hearing_win` 字面条件语法 `〔若同时持有 boss_expense_proof〕`，改为行级 `condition: { flag: "boss_expense_proof" }` 动态显隐。
  5. **Stage Presentation Layer（`STAGE_PRESENTATION_SPEC.md`）**：`index.html` 升 `?v=16`，接入 `steps[]` + 60–120 字自动拆屏（`splitTextToScreens`）、`0.6s` 黑场时间地点转场卡、`pov` / `cctv` / `phone_ui`（`recorder` 波形录音机 / `lockscreen` / `call`）、6 种氛围特效与 `phone_buzz` 微信横幅打断、`act_c4_sat_bb_escape` 5 秒倒计时 + 连点 3 次击碎紫光挣脱（`overrideChoices`）、顶部待办未读锁（`getBlockingChatForActionBar`）、播片中途存档安全（效果缓冲至退场落盘）、音频淡出合规、`DEBUG_SHOW_HINTS` 总开关及 `第undefined章` 继承防护。
- **全量校验结果**：
  - `node --check ch3_5_engine.js && node --check app.js`：退出码 `0`。
  - `python3 /workspace/vision-game/integrated/verify_integration.py`：退出码 `0`（146 节点、50 动作、199 媒体资源、11 组 8 级终局优先级仿真、全部 5 项 Gemini 升级断言与小桃槽位断言全过）。
  - 无头 Chrome CDP 端到端实测（9 项场景）：退出码 `0`，Console/Page JS 报错 `0`。
