# RM-JIT-UI 设计系统 DESIGN.md

> 依据已安装规范产出与维护：
> - [frontend-design（Anthropic 官方）](./skills/../../../frontend-design-SKILL.md)：两遍流程、反 AI 默认审美清单
> - [frontend-design-direction](./skills/frontend-design-direction/SKILL.md)：方向先行、证据契约、状态矩阵、渲染完成门
> - [taste-skill](./skills/taste-skill/SKILL.md)：一个系统、动效纪律、文案规则、 Never 清单
> - [ui-ux-pro-max](./skills/ui-ux-pro-max/SKILL.md)：可检索设计数据库（色板/字体配对均有出处）
> - [emil-design-eng](./skills/emil-design-eng/SKILL.md)：动效决策框架、缓动曲线、按压反馈
> - [design-review](./skills/design-review/SKILL.md) + [frontend-ui-engineering](./skills/frontend-ui-engineering/SKILL.md)：发布前审查维度
> - [web-interface-guidelines（Vercel）](./skills/../../../web-interface-guidelines.md)：质量底线
>
> 改界面之前先读这里；改了设计先改这里。审查模式下按 design-review 十维度输出（阻断/重要/打磨分级）。

## 0. 设计方向（direction-first，五要素）

1. **Purpose**：裁判系统 UI 绘制仿真器 —— 精确绘制、协议约束可视化、所见即实机。
2. **Audience**：战队电控/视觉学生，键盘重度用户，日常与 STM32/串口/坐标打交道，需要扫读校验状态。
3. **Tone**：utilitarian + technical（密集、安静、可扫读的操作台；这是生产工具，不是落地页）。
4. **Memorable detail**：客户端仿真视口的 HUD 框架（角括号+刻度标尺+协议坐标读数）——全站唯一大胆处。
5. **Constraints**：零构建 vanilla JS（file:// 可运行、Tauri 可打包）；中文界面；离线优先。

## 1. 设计概念：协议即设计语言

chrome 视觉与 RoboMaster 客户端 HUD 同源：深色操作台、精密刻度、角标括号、坐标读数。
chrome 直接借用协议色板做状态色（校验通过=协议绿、错误=协议红、队伍=协议红蓝）。
编辑器里的颜色就是协议里的颜色 —— 只属于这个 brief 的设计选择。

## 2. Color tokens（出处：ui-ux-pro-max colors.csv「Financial Dashboard」暗色系 + 协议色）

分层中性色（slate 蓝灰系，**刻意不用**纯 `#0B0B0B` 近黑，也不做单荧光强调主题）：

| token | 值 | 用途 |
|---|---|---|
| `--bg-base` | `#0A101B` | 应用底 |
| `--bg-panel` | `#101827` | 面板 |
| `--bg-panel-2` | `#17202F` | 输入框/内嵌块 |
| `--bg-hover` | `#1D2836` | hover |
| `--line` | `#2A3547` | 1px 边框 |
| `--line-strong` | `#3E4E64` | 强调边框/选中 |
| `--text-hi` | `#F2F6FB` | 主文本（对 panel 对比度 ≥ 12:1） |
| `--text-mid` | `#9FB0C3` | 次文本（≥ 7:1） |
| `--text-low` | `#64798F` | 弱文本（≥ 4.5:1，仅辅助） |

主强调（克制：激活工具、主按钮、播放）：`--accent:#FF5A36`（RM 品牌橙红）`--accent-hover:#FF6D4D` `--accent-dim:#B8432C`。
功能色 = 协议色本体（画布内容用协议原始 RGB，chrome 状态借用）：
`--ok:#A8FF2D`（协议绿）、`--warn:#FFEE46`（协议黄）、`--err:#FF4546`（协议红）、
`--team-red:#FF4546`、`--team-blue:#2FA8DF`。
禁用（对照 frontend-design 五类默认脸 + taste Never 清单自查）：渐变装饰、`rgba(0,0,0,.1)` 卡片投影、
统一圆角、紫色/淡紫（taste 硬禁令）、ALL-CAPS 眉标、`·` 中点串、按钮尾缀 `→`、emoji 当图标（一律 SVG）。

## 3. Typography（出处：ui-ux-pro-max typography.csv「Developer Mono」配对）

- **正文/UI**：`"IBM Plex Sans", "Segoe UI", "Microsoft YaHei", "PingFang SC", system-ui, sans-serif` ——
  数据库配对的 UI 字体 + 中文本地回退（离线可用，在线时加载 Google Fonts）。
- **协议数据**：`"JetBrains Mono", "Cascadia Mono", Consolas, monospace` —— **仅用于**
  坐标读数、字节数、十六进制、协议字段值、代码导出。正文禁等宽（反默认清单）。
- 字号阶：`12 / 13(默认) / 14 / 16(面板标题) / 22(品牌)`，行高 1.4~1.5；标题不加字距不全大写。

## 4. Layout

```
┌────────────────────────── 顶栏 48px ──────────────────────────────┐
│ 品牌 · 帧Tabs · 队伍切换 · RobotID │ 播放/循环/串口/导出/保存         │
├──────────┬──────────────────────────────────────┬─────────────────┤
│ 左栏 232px │        客户端仿真画布 (16:9 主角)      │ 右栏 296px       │
│ 绘制工具   │   HUD 角括号 + 刻度 + 坐标读数         │ 属性检查器       │
│ 预设库     │                                      │ 校验信息         │
│ Logo转换   │                                      │ 图形列表(按图层)  │
├──────────┴──────────────────────────────────────┴─────────────────┤
│ 状态栏 28px: x/y 协议坐标(mono) · 缩放 · 选中 · 7图/包 · 层计数      │
└───────────────────────────────────────────────────────────────────┘
```

- 三区域结构各异（工具列表 / 画布 / 表单检查器），不同质卡片；卡片不套卡片。
- 全部左对齐；数字列右对齐；等宽读数右对齐补零对齐。
- 层级圆角：控件 4px / 面板 6px / 弹窗 10px（三档绑定层级）。
- 无投影；层级用背景明度差 + 1px 边框表达。固定格式区域（工具栏/状态栏/属性行）尺寸稳定不跳动。

## 5. Motion（出处：emil-design-eng 决策框架）

- 缓动：`--ease-out: cubic-bezier(0.23,1,0.32,1)`（进场/悬停），移动/变形用 `--ease-inout: cubic-bezier(0.77,0,0.175,1)`；禁 `ease-in`、禁 `transition: all`。
- 时长：按压 100-160ms（`:active{transform:scale(0.97)}`）；hover/toast 150-200ms；面板/弹窗 200-300ms，弹窗进场 `opacity:0 + scale(0.96)`（**禁止 scale(0)**）；退出比进场快。
- **键盘触发的操作一律无动画**（工具切换 V/L/R…、快捷键导出）；高频操作零动画。
- 列表进场 stagger 30-80ms 非均匀；只动 `transform/opacity`；hover 效果包在 `@media(hover:hover) and (pointer:fine)`。
- 播放仿真属内容运动（用户主动触发），走 100ms/包时间线；`prefers-reduced-motion` 下位移动效全改为透明度。
- 页面加载不做编排动画（工具，不是落地页）。

## 6. 状态契约（direction skill 证据契约，实现时逐条对表）

| 状态 | 触发 | 可见反馈 | 安全下一步 |
|---|---|---|---|
| Empty | 帧内无图形 | 画布中央引导文案 | 「插入预设」/选择工具开始绘制 |
| Loading | Logo 转换/导出大文件 | 按钮内联进度，布局不跳动 | 可取消 |
| Error | 校验失败/导出异常 | 校验列表红项 + 状态栏计数（点击定位） | 修正后自动复检 |
| Partial | 仅有警告（层>7 图等） | 校验列表黄项 | 知情继续 |
| Success | 导出/发送完成 | toast 显示字节数/包数 | 撤销/重发 |
| Permission | Web Serial 不可用 | 说明原因（需 https/localhost） | 退路：下载 .bin 文件 |
| Serial offline | 打开串口面板 | 「未连接」+ 波特率/8N1/机器人 ID | 「连接」或改用 .bin |
| Serial ready | 连接成功 | 「已连接 · baud」；To Referee/From Robot 可用 | 发送/监视/断开 |
| Mirroring | From Robot 开始 | 面板收起为浮动条「镜像中 · N 图」，画布可见 | 「停止」/「面板」 |
| Serial error | CRC/长度/端口异常 | 串口日志黄/红行，标明失败项 | 检查固件/波特率/ID，重连 |
| 不适用 | 移动端触控全功能 | — | 记录原因：本工具面向桌面 |

## 7. 交互质量底线（Vercel 摘要 + frontend-ui-engineering，强制执行）

- 键盘全程可达：`V/L/R/C/E/A/T/I/F` 切工具，`G` 吸附，`Del` 删除，`Ctrl+C/V/D/Z/Y`，`Esc` 取消/停播/关弹窗，`F1` 帮助；多选时 `Alt+L/H/R/T/V/B` 对齐、`Alt+D` / `Alt+Shift+D` 等距；焦点环可见（`outline:2px var(--accent)`），弹窗关焦还原。
- 吸附：拖动/绘制/手柄自动对齐其他图元边/中心与屏幕中心；辅助线用 `--accent` 虚线；`Alt` 临时关闭，`Shift` 约束水平/垂直/正方形。
- 语义化 HTML：动作用 `button`、导航用 `a`、输入必带 `label`；图标按钮有可访问名。
- 命中目标 ≥ 24px（触屏 44px）；画布命中 6px 容差；禁 hover-only 信息。
- 危险操作二次确认；localStorage 自动保存，崩溃可恢复；导出失败不丢数据。
- 文案：动词+宾语（「导出 C 代码」「清空图层 3」）、一概念一名词、错误说明发生了什么与怎么修、空态给下一步。

## 8. 反默认自查记录（frontend-design 第二遍审查）

1. 奶油底+衬线+陶土色 —— 未采用；2. 近黑+单荧光色 —— 未采用（slate 多层 + 多色相功能系统，强调色来自 RM 品牌而非通用荧光绿）；3. 报纸式细线密排 —— 未采用；4. SaaS 同质卡片+软阴影+渐变 —— 未采用（三区域结构各异、无投影）；5. 模板 chrome（全大写眉标/中点串/近黑/滥用等宽/箭头按钮/紫色）—— 未采用；等宽仅用于协议数据（题材内在要求，数据库配对佐证）。

## 9. 发布前质量门（验证阶段执行，留证据于 shots/）

1. 真机截图循环：1440×900 与 1024 宽各截图，对照 taste §5 清单逐行看图。
2. design-review 十维度（层级/字体/间距/色彩对比/动效/组件状态/可访问性/响应式/文案/一致性），输出阻断/重要/打磨分级，修复后复检。
3. 状态契约逐态演练（空帧/校验错误/播放/导出/串口不可用）。
4. 键盘走查：不碰鼠标完成 插入预设→编辑属性→吸附→多选对齐→删除→导出。
5. 串口状态走查：未连接 / 连接 / To Referee / From Robot 浮动条 / 停止恢复设计 / 断开。
