# Sigea world (v4.0.0)

Sigea world 是专为 **手机端 Luker（Android）** 与 **桌面端 SillyTavern** 设计的西吉亚原生跨界伴生吐槽、场内旁路 `</>` 角色打标着色与极简行动选项底栏一体化扩展。

## 安装方式

在手机端 Luker 或桌面端 SillyTavern 的 **扩展 → 安装扩展** 输入框中粘贴仓库地址即可直装：

```text
https://github.com/CNAkria/Sigea-world
```

> 纯莉莉丝无场内引擎的独立存档分支与标签：`release/v3.0-pure-lilith` / `v3.0.0`。

## 双端原生入口

- **手机端 Luker**：顶部栏指南针图标（`#sigea-world-topbar-btn`）居中弹出毛玻璃模态窗，自动适配安全区、触控防系统长按菜单与 Android 软键盘高度变化。
- **桌面端 SillyTavern**：随 `#top-settings-holder` 自动挂载在顶栏或自定义左侧边栏，同时在魔棒菜单（`#extensionsMenu`）与扩展设置抽屉提供快捷入口。
- **单楼层快捷触发**：每条聊天楼层的 `.extraMesButtons` 顶栏自动挂载 `💬`（召唤吐槽）与 `+`（点将插嘴）按钮；最新 AI 楼层底部自动挂载 `#sgb1-acu-options` 极简行动选项底栏与双抽屉（`⚙ 倾向` / `🎨 调色`）。

## v4.0.0 核心特性

1. **同底座双通道物理隔离 · 每楼合并 1 次快通道请求（`modules/fast_channel.js`）**：通道 A（零第四面墙人格的场内结构化快通道）与通道 B（原有伴生吐槽剧场）完全隔离。AI 回复完成后自动合并 1 次副 API 请求同时完成「正文人名/对白/心声 `</>` 语义打标」与「场内行动选项生成」，兼容 OpenAI 推理模型（忽略 `reasoning_content`，默认 `max_tokens: 16384`）与 Google Native（复用 `GOOGLE_SAFETY_FULL`），支持复用主伴生配置或指定独立快通道 API 预设。
2. **两道原文安全硬锁（`modules/tag_projector.js` + `modules/prose_colorizer.js`）**：
   - **硬锁一（逐字剥签校验与分块锚点 LCS 坐标投射）**：严禁用副模型返回文本覆盖主正文；精确匹配时 1:1 映射，标点漂移/漏星号/截断时通过分块锚点 + 字符级 LCS 无损投射回原文坐标，底层 `chat[mesId].mes` 一字不改。
   - **硬锁二（纯旁路持久化与无损 DOM TextNode Range 着色）**：结果按 `swipeId` 存入 `msg.extra.sigeaWorld.fastChannel[swipeId]`，切页 0ms 读取缓存；幂等解包重包 TextNode、跳过受保护卡片/代码块，0px 布局跳动；流式/等待期安全预染严格豁免 19 个单字名与 7 个现代汉语通用双字词，主角（`希恩 / Shion / name1`）锁定 `T3` 永不染色；自动兼容旧存档 `<角色名>` / `⟦SGB1:...⟧` / `<choices>`。
3. **全角色分层配色注册表（`modules/palette_registry.js`）**：完整继承 B1 班 28 人专属配色与分层特效（`T0` 奎茵动态呼吸荧光蓝、`T1` 蕾塞/美月/芙蕾雅/米娜 40% 静态微光、其余 23 人 20% 净光），并整合 423 名西吉亚角色（破晓者/血伶×云顶/壁炉之家/圣王教会/深海猎人等核心主推 `T1` 专属双色，其余按阵营基底色确定性派生 `T2` 净光）；支持在 `🎨 调色` 抽屉置顶调色本楼出场角色并同步至伴生气泡色。
4. **移动端极简行动选项底栏（`modules/option_dock.js`）**：完整迁移 `#sgb1-acu-options` 并自动接管清理旧预设脚本防双底栏冲突；支持折叠胶囊、单/双列切换、填入/直发切换、柔和微光加载条、`🔄 重抽选项`、`🎨 重跑着色`、5 套倾向预设包与 6 槽位自定义编辑。
5. **v3.0.0 纯莉莉丝 5 项完整原味恢复**：战术工具箱三档风格自选（`auto / lilith_orig / narrative`）、大脑皮层正常阅读期概率冒泡（180s 冷却 + 10~60 FP 小事件）与带 `×` 角标的手动关闭漫画气泡、面板私聊顶部 `[🩸 Status]` 状态胶囊回归、虚空核心 7 套全量皮肤（含水墨/复古绿屏终端/重工废土）+ 居中毛玻璃 `ACCESS_CONSOLE` 浮窗 + `feedAcuSummaryToAi` / `injectDashboard` 双开关解耦、以及实体化双默认关闭子开关与好感/理智手动滑块和阶段直达按钮。
