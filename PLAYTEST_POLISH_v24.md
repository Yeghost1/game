# Vision Game v24 实跑与 7 维度打磨总结

- **版本标识**：`APP_ASSET_VERSION = "24"` / `SAVE_MIGRATION_VERSION = 24` / `index.html ?v=24`（保留 `SAVE_KEY = "wechat_vn_save_v7"`、`ARCHIVE_KEY = "wechat_vn_endings_v1"`）
- **基线来源**：v23 真机无头浏览器全流程实跑（从第一章点通至结局、损坏存档/透支/低余额打车/移动端与桌面端版面核验）+ 7 维度只读全量审计（`GB34_readonly_audit_v23.md`）
- **不可变红线**：`media/`（210 个文件含 11 个 `.mp3`）与 `/workspace/vision-game/live/` 零改动；全库零硬编码默认人名（仅使用 9 个标准占位符）。

---

## 按优先级汇总的 v24 修复项（1 → 7）

### 1. 剧情卡死与防误解（最高优先级）
- **损坏存档边界加固（`app.js`）**：`loadSavedDataDetailed` 现严格拦截合法 JSON 数组（如 `[1,2]`）、基础类型、`null` 以及缺少有效 `chars` 对象的存档；触发写入锁并弹出恢复弹窗，原存档字符串不被覆盖。
- **阻塞会话清晰区分与定位（`app.js` / `style.css`）**：
  - `getBlockingChatForActionBar` 细分阻塞类型为「待读」（`unread > 0`）、「待回复」（`pendingOptions.length > 0`）与「输入中」（`playing`），不再一律笼统提示「待读」。
  - 第一、二章与第三至五章聊天列表统一为存在未选分支的会话展示 `[待回复]` 标签；点击被锁定的待办按钮时自动滚动并高亮闪烁对应阻塞会话；第二章→第三章入口拦截提示同步标明具体会话与阻塞原因。
- **清理死代码动作（`story_ch3_5.json`）**：经全局零引用确认后，移除未挂载的 `act_c3a_sat_hx_yield_0` 与 `act_c3b_wed_hx_discord_2`。

### 2. 功能与交互
- **清除 6 处演出残留编辑标记（`story_ch3_5.json`）**：移除 `act_c3b_tue_ayi_ally`、`act_c3a_sat_ayi_dom`、`act_c4_sat_ayi_prep` 中的全部 `〔/差分 …〕` 文本。
- **修复纯爱线咖啡馆演出连贯性（`story_ch3_5.json`）**：重写 `act_c3a_sat_hx_cafe_pure`（由复制监控视角改为第一人称 `mode: "pov"`、按钮「推门入座」），与前置选项「到了，我这就推门进去坐{{gf}}旁边。」完全衔接。
- **修复 390px 移动端结局弹窗按钮换行（`ch3_5_addon.css`）**：为 `#vn-ending-modal .vn-name-actions .vn-btn` 增加 `white-space: nowrap` 与移动端字号/间距适配，「继续浏览本周目」与「保留图鉴 · 开启二周目」同排单行展示（实测 390×844 下两按钮高度均为 37px）。
- **持久化「继续浏览本周目」状态（`app.js`）**：点击「继续浏览本周目」时写入 `chapterRun.endingModalDismissed = true` 并保存，刷新页面后保持浏览态不再重复弹窗；待办栏「查看结局档案」按钮仍可随时重新打开。
- **去重时间前缀与设计术语（`story.json` / `story_ch3_5.json`）**：移除 `c3c_fri_night_climax` 消息正文重复的 `【21:30】`–`【21:33】` 前缀；将 21 处选项中的作者视角标签（如「私人生活R1」「第N轮调教」「绿奴线」「伏笔」「女王线」等）改写为自然的角色视角文案。
- **Toast 层级说明（`style.css`）**：`verify_integration.py`（`v22 P2-3`）明确断言 `.toast` `z-index: 10050`，本次保持完全合规未回退。

### 3. 交互过长 / 过短节奏平衡
- **压缩 7 段超长演出（`story_ch3_5.json`）**：合并 `act_c3b_tue_ayi_ally`、`act_c3a_sat_ayi_fwb_0`、`act_c5_end06_ayi_boss`、`act_c4_sat_ayi_prep`、`act_c5_end08_todo`、`act_c5_end04_hx_yield`、`act_c3a_sat_bb_todo` 中相邻同发言人的碎片短行，完整保留全部剧情与台词，将屏数从 **44–55 屏**压降至 **15–24 屏**。
- **补厚关键分支演出与过薄节点（`story_ch3_5.json`）**：`act_c4_sat_resort_evidence` 从 **6 屏**扩展至 **14 屏**；为 `c3b_mon_xt_choice`（原 0 条消息）与 `c3a_sat_xt_morning_choice` 补齐小桃自然发言；充实 `c5_end07_neutral` 与 `c5_end08_bad_end` 结局收束消息。
- **拆分超长气泡（`story.json`）**：将 `bb_ch2_r1` 109 字单条气泡自然拆分为 2 条微信消息。

### 4. 表情包分布与活人感
- **第一、二章补齐精选表情（`story.json`）**：在 `hexuan`、`xiaotao`、`ayi`、`linqing`、`family_group`、`work_group` 的 7 个自然契合节点加入精选表情（仅用现有 `media/stickers/` 素材），消除前两章纯文字、第三章突兀跳变的风格断层。
- **关闭盲目随机表情，改为语境确定性投放（`ch3_5_engine.js` / `story_ch3_5.json`）**：`maybeAttachRandomSticker` 改为返回 `null`，彻底杜绝背叛/劫持/审计/严肃结局节点随机蹦出搞笑表情；修正 `c3c_thu_ayi_enemy` 的 `boss_passive` → `ayi_warn`；启用全部 4 个原先闲置的表情池（`hx_suspicious`、`lq_angry`、`bb_hush`、`xt_sulk`）及 `hx_cheer`、`ayi_toast`。

### 5. 语音条平衡（不改 `media/`）
- **统一录音时长文案（`story_ch3_5.json`）**：全部 6 处「二十八秒」统一修正为「二十五秒」，与实际 25.4s 音频和 25" 语音条标注一致。
- **减少 `bb_trigger_01.mp3` 重复触发（`story_ch3_5.json`）**：从 4 处收敛至 2 处核心节点（周六语音消息 `act_c3a_sat_bb_todo` + END-01 劫持高潮 `c5_end01_bb_solo`），避免短时间内听觉疲劳。

### 6. 朋友圈频次与剧情关联
- **修复 `c3a_sun_moments_bomb`（`story_ch3_5.json`）**：挂载现有配图 `media/xt_moments_movein.jpg`，清除正文残留占位字 `[朋友圈配图: …]`，补齐点赞反馈与小桃评论。
- **修复 `hx_m_end07` 解锁条件（`story_ch3_5.json`）**：移除 `hearing_mutual_loss` 限制，确保所有进入 END-07 的路径均可看到该动态。
- **丰富互动与时间线（`story.json` / `story_ch3_5.json`）**：将 4 条冻结的「刚刚」替换为具体剧情时间；为 11 条关键动态补充自然 NPC 评论/点赞；新增 5 条剧情与结局关联动态（`xt_m_ch3b_mon`、`lq_m_ch4_resort`、`xt_m_end03`、`bb_m_end01`、`ay_m_end06`，均使用已有合规配图或纯文字）。

### 7. 整体游玩体验
- **统一聊天节奏（`app.js` / `style.css`）**：将第一、二章 `calcTypingTime` 延迟从最高 4.2s（均值 ~4.6s）收紧至 0.45s–1.8s；为第三至五章连续多条投递增加轻量级错峰淡入动效（纯视觉 CSS 延迟，不破坏刷新原子性与回归测试）。
- **允许移动端双指缩放（`index.html`）**：移除 viewport 中的 `maximum-scale=1.0, user-scalable=no`。

---

## 改动前后关键指标对比

| 指标 | v23 | v24 |
|---|---|---|
| 自动化行为回归测试（`test_v19_behavior.js`） | 40 / 40 | **44 / 44**（新增 4 项 v24 专项回归） |
| 静态集成校验（`verify_integration.py`） | 0 报错 | **0 报错**（新增 8 项 v24 静态断言） |
| 演出残留标记 `〔/差分 …〕` | 6 处 | **0 处** |
| 录音时长不一致（「二十八秒」） | 6 处 | **0 处**（统一为「二十五秒」） |
| 选项作者术语标签 | 21 处 | **0 处** |
| 7 段最长演出屏数 | 44–55 屏 | **15–24 屏**（剧情文本 100% 保留） |
| `act_c4_sat_resort_evidence` 屏数 | 6 屏 | **14 屏** |
| 第一、二章表情包数量 | 0 张 | **7 张**（精选语境投放） |
| 第三至五章盲目随机表情 | 开启（严肃节点误贴） | **关闭**（改为语境确定性配置） |
| `bb_trigger_01.mp3` 重复触发 | 4 次 | **2 次** |
| 朋友圈总条数 / 含评论动态数 | 24 条 / 1 条 | **29 条 / 16 条** |
| 390px 结局按钮换行 | 「目」单字换行 | **单行齐平（37px / 37px）** |

---

## 验证结果

1. **语法与集成测试**：`node --check app.js && node --check ch3_5_engine.js && node --check test_v19_behavior.js` 通过；`node test_v19_behavior.js` **44/44 PASS**；`python3 verify_integration.py` **0 报错 PASS**。
2. **真机无头 Chromium 冒烟测试（390×844 移动端）**：
   - 0 console error、0 pageerror、0 HTTP 404、0 破图。
   - 结局弹窗「继续浏览本周目」与「保留图鉴 · 开启二周目」同排单行（37px 高）；点击「继续浏览本周目」后刷新保持关闭，且待办栏保留「查看结局档案」入口。
   - 损坏存档 `[1,2]` 正常弹出恢复弹窗并原样保留 `[1,2]`。
   - 朋友圈 `c3a_sun_moments_bomb` 正常加载 `media/xt_moments_movein.jpg`，无占位文本残留。
3. **资产与环境完整性**：`media/` 210 个文件 SHA-256 与基线 100% 一致；`/workspace/vision-game/live/` 未改动；无残留临时 HTTP 服务进程。
