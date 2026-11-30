# RoboMaster UI-Studio · RoboMaster 裁判系统 UI 设计仿真器

在网页里画出 RoboMaster 客户端上的自定义 UI —— 所见即实机，导出即下位机代码。

![预览](assets/client-bg.png)

## 它能做什么

- **自主绘制**：8 种协议图形（直线/矩形/正圆/椭圆/圆弧/字符/整数/浮点），拖拽创建、手柄编辑、方向键微调、撤销重做、多帧管理；修复了绘制只落点的问题
- **工业工作区**：顶部模式栏（绘制 / 工程 / 图层 / 组件）+ 通用操作栏；左侧内容随模式切换，工程与图层均为 VS Code Explorer 式折叠树（chevron / 文件图标 / 选中行 / 拖拽）；右侧窄属性与校验栏；画布优先布局
- **多工程管理**：工程保存在浏览器工程树中，导入 `.json` / `.rmui` 默认新增工程，不再覆盖当前设计；工程可新建、切换、F2/双击重命名、删除
- **多选与快捷键**：图层树支持 `Ctrl+点击` 逐个加减、`Shift+点击` 连续范围；画布 `Ctrl/Shift+点击` 多选；`Ctrl+S/O/N/Z/Y/A/C/V/D`、`Ctrl+0/1`、`Ctrl+±` 等 Windows 习惯快捷键
- **预设组件库**：45 个按功能分类的比赛组件/整屏预设（准星/发射机构/热量/底盘能量/血量增益/指示灯/比赛信息/场地交互/信息面板/基础图形），每个组件参数可调、部分带动画演示
- **战队同款**：组件设计基于公开战队工程与实战惯例沉淀，覆盖摩擦轮状态、弹速表、枪管热量、缓冲能量、超级电容等真实比赛 UI 需求
- **图片转 Logo**：上传图片 → 三种模式：**彩色色块**（默认·颜色识别：中位切分量化 + 离群特征色救援 → HSV 色相优先映射协议九色 → 多数滤波去噪 → 全局条带网格逐色分段 → 按面积分层）、**实心剪影**（背景色剔除 + 条带无缝填充）、**丝印轮廓**（边界追踪 + Douglas-Peucker 平滑）→ 自动分层分帧（每层 ≤7 图硬约束，超预算自适应收缩）、插图画布中心、可存为趣味组件复用、支持绘制过程动画
- **客户端仿真**：1920×1080 坐标系（原点左下角 Y 向上）、弧线 0°=12 点钟顺时针、协议九色渲染、main 色红蓝自适应、客户端画面背景可换可调透明度
- **协议校验**：名称 3 字节 ASCII、坐标 0~2047、每层 ≤7 图、字符 ≤30 字节——实时校验、点击定位；C 代码生成前额外校验 C 标识符/文本安全/30Hz 带宽预算
- **精确编辑**：拖动/绘制/手柄自动吸附到其他图元边/中心/屏幕中心，显示对齐辅助线（`G` 开关，`Alt` 临时关闭，`Shift` 约束水平/垂直/正方形）；多选后右键可左/中/右/顶/中/底对齐与水平/垂直等距
- **动效仿真**：组件绑定模拟信号（功率爬升/热量累积/血量变化/倒计时…），播放时全组件联动；支持循环播放与 0.5×~4× 变速；RGB 自由选色（导出时自动映射到最近协议色，画布所见即所得）
- **南航 `.rmui` 导入**：保留原始对象名/分组；长名字自动生成唯一 3 字节协议名；只有对象清单、几何为 `null` 的模板会按网格摆放占位对象并提示，不再全部叠在原点
- **战队整机预设**：内置「山海Mas 底盘 UI」整屏预设（河北工业大学山海Mas战队），带整屏说明、逐对象用途与一键套用；插入后按功能分成准星/姿态/超电/按键等 10 个可整体移动的组件组
- **动态 UI**：工程级信号（热量/功率/血量/超电）+ 图形属性绑定；属性面板直接启用、选信号与效果，播放时连续联动；信号与绑定随工程保存
- **RC 串口联动面板**：按 `RM-JIT-RC/components/referee/ui/referee_task.c` 还原 SPIN/FRICT/LOADER/LOAD/TIER、自瞄圆环、热量条/守卫；状态文字/颜色用 `referee_app_status_t` 字段映射；组件库「串口联动」一键载入
- **工程内 C 代码**：工程树「C 代码」打开可编辑工作区，支持静态/动态、文件页签、保存到工程、重新生成、下载；导出 C 时优先使用工程内版本
- **F2 / Explorer 交互**：工程与帧支持 F2 / 双击改名；工程树仅保留工程与帧，图层由顶部模式切换
- **战队署名 / 来源**：顶栏与组件库顶部显示当前工程来源，点击即可编辑战队、作者/来源与备注；署名写入 `.json` / `.rmui` 的 `meta`，并附在生成的 C 代码头注释与 README 中，不进入 0x0301 协议数据（`.bin` 是纯协议帧，不携带署名）
- **串口闭环**：顶栏「串口」→ Web Serial。**To Referee** 自动清屏后按 50ms/包发当前 Frame；**From Robot** 校验长度/CRC8/CRC16，解码 0x0100/0101/0102/0103/0104/0110，镜像 add/update/remove/删除图层/清屏到画布；监视时自动收起面板为浮动条，画布可见。0x0301 没有 Frame 字段，一次监视一屏。串口面板内置**协议回环自检**：当前帧 + 固定 8 类型样例分别按整包和逐字节喂给同一解码器，核对 CRC、包数、图形数、几何/文本/数值。
- **共享组件库**：组件库右上「分享」把选中图形导出为 `.rmuic.json`，「导入」可加载他人组件；公共库读取 `shared/index.json`，GitHub Pages 上所有人可见，收录通过仓库 PR 完成
- **一键导出**：
  - **下位机 C 代码 2.0**：静态（手动 update/remove）与动态（memcmp 自动 diff + 7/5/2/1 拆包）两种模式，多 Frame、文本 30 字节安全、1/2/5/7 自动补齐、头文件 + 源文件 + README + 诊断，`gcc -Wall -Wextra` 可直接编译
  - 串口帧二进制 `.bin`（配合串口助手直发）
  - 南航 RM-UI-Designer `.rmui` v2 格式（格式双向兼容；C 代码语义差异见下方“互操作说明”）
  - 本工具工程 `.json`
- **网页端 / 本地端同源**：零构建、纯静态、`file://` 双击可用；后续用 Tauri 打包即为本地 exe

## 快速开始

```bash
# 任选其一
python -m http.server 8765        # http://127.0.0.1:8765
# 或直接双击 index.html（file:// 亦可运行）
```

操作：`V/L/R/C/E/A/T/I/F` 切工具 · `Del` 删除 · `Ctrl+N/O/S` 新建/导入/保存 · `Ctrl+Z/Y/C/V/D/A` · `Ctrl+0/1` 适配/100% · `Ctrl+±` 缩放 · 方向键微调 · 左键拖拽平移 · Shift+拖拽框选 · 滚轮缩放 · 右键菜单 · `G` 吸附 · `P` 播放 · `F1` 协议速查
多选：图层树 `Ctrl+点击` 加减、`Shift+点击` 范围；画布 `Ctrl/Shift+点击`。右键可对齐/等距，或 `Alt+L/H/R/T/V/B` 对齐、`Alt+D` / `Alt+Shift+D` 等距；`Alt` 临时关闭吸附，`Shift` 约束水平/垂直/正方形。
画布双击文字可直接内联编辑；图层树把图形行拖到其他 `LAYER` 可改图层；均可 `Ctrl+Z` 撤销。

## 协议速查（2026 V2.0.0 / 串口附录 V1.9，2027 延续）

### 串口帧

```
0xA5 | data_length(2) | seq | CRC8 | cmd_id(2)=0x0301 | content_id(2) | sender_id(2) | receiver_id(2) | payload | CRC16(2)
```
- `receiver_id = 机器人 ID + 0x100`（选手端）
- CRC8：多项式 0x31、初值 0xFF（查表）；CRC16：**IBM/ARC 反射** 0xA001、初值 0xFFFF（不是 CCITT！）
- 波特率 115200（User 串口），8N1

### 0x0301 子内容 ID

| ID | 长度 | 内容 |
|---|---|---|
| 0x0100 | 2B | 删除图层（操作 1=指定图层 2=全部） |
| 0x0101/0102/0103/0104 | 15/30/75/105B | 绘制 1/2/5/7 个图形（不足补零） |
| 0x0110 | 45B | 字符串（15B 配置 + 30B 内容） |

### 图形 15 字节位域

```
name[3] | operate(3)|type(3)|layer(4)|color(4)|a(9)|b(9) | width(10)|x(11)|y(11) | c(10)|d(11)|e(11)
```
- type：0 直线 1 矩形 2 正圆 3 椭圆 4 圆弧 5 浮点 6 整数 7 字符
- color：0 main 1 黄 2 绿 3 橙 4 紫 5 粉 6 青 7 黑 8 白
- 坐标原点**屏幕左下角**，右上角 (1920,1080)，字段 11 位（0~2047）
- 弧线角度 **0° 在 12 点钟方向，顺时针**，9 位
- 浮点 = 32 位整数 ÷1000；字符 ≤30 字节 ASCII，字号同时存 a 位段与 width（字号/10）

### 硬约束

单包 ≤7 图 · 整包 ≤127B · 30Hz 上限 · 1000ms 字节预算 3720（雷达/哨兵 5120）· 同层图形名唯一

### 2027 赛季 · 自定义客户端说明

自定义客户端协议（Protobuf v3 + MQTT `192.168.12.1:3333`，图传 UDP:3334 HEVC 60fps 1080p）**没有 UI 绘制消息**——客户端界面由战队代码自行渲染；机器人侧 UI 仍走裁判系统串口 0x0301。本工具导出物均面向串口 UI 通路。协议原文：[官方通信协议手册](https://bbs.robomaster.com/wiki/20204847/811363)；服务端模拟可用开源项目 [RMMock](https://github.com/stydxm/RMMock)。

## 预设组件目录（按功能 · 45 个）

**来源标注（四级）**：
- `官方`（蓝）= 客户端原生 UI / 协议示例的形态（十字准星、血量条、比赛倒计时、胜利点、消息面板）
- <code>CR</code>（橙）= 金陵科技学院CR战队 原创（自瞄锁定框、航向罗盘、环形热量表、超级电容、小陀螺指示、速度矢量条）
- **战队名**（紫）= 复刻自已核实的战队开源工程（见下表，参数取自源码实测值）
- `通用`（灰）= 社区通用形态。诚实原则：能确证归属的标战队名，未署名的开源实现标仓库路径，不编造。

### 战队同款（复刻源）

| 组件 | 来源战队 / 工程 | 复刻依据 |
|---|---|---|
| 漏斗瞄准线 · 超级电容面板 · 操作手状态面板 | **山东理工大学 齐奇战队** 原始设计（[RM论坛 tid=11924](https://bbs.robomaster.com/forum.php?mod=viewthread&tid=11924)）→ **RoboGrinder @ Virginia Tech** 扩展（[Infantry_Client_UI](https://github.com/RoboGrinder-at-Virginia-Tech/Infantry_Client_UI)） | client_ui_task.c 实测坐标 |
| 拨弹盘角度弧 · 弹速偏差游标 · 俯仰弧形刻度盘 · 系统状态框组 | [starliliko/RM2025-Aerial-Robot](https://github.com/starliliko/RM2025-Aerial-Robot)（仓库未署名战队，RM2025 空中机器人电控） | client_ui_fire_control_system.c / client_ui_kinematics_system.c 实测参数 |
| 山海Mas 底盘 UI（整屏） | **河北工业大学山海Mas战队**（用户提供的 Chassis/UI 工程） | Chassis/UI 生成代码还原；42 个可用对象，3 个无源码几何未纳入预设 |

另参考：[吉林大学 TARS_Go 战队 JLUI](https://github.com/RigoLigoRLC/rmuc2024_jlui)（RMUC2024 客户端 UI 库，其「7 图轮转调度 + 字符包交替发送」实践已融入本工具的播放仿真节奏）。

| 分组 | 组件 |
|---|---|
| 准星/瞄具 | 官方·十字准星 · 通用·圆弧准星 · CR·自瞄锁定框 · 通用·云台刻度 · CR·航向罗盘 · 齐奇战队×RoboGrinder·漏斗瞄准线 · RM2025空中机器人·俯仰弧形刻度盘 |
| 发射机构 | 通用·摩擦轮状态灯 · 通用·弹速表 · 通用·剩余弹量 · 通用·射频档位 · 通用·飞镖状态 · RM2025空中机器人·拨弹盘角度弧 · RM2025空中机器人·弹速偏差游标 |
| 热量管理 | 通用·17mm 枪管热量条 · CR·环形热量表 · 通用·冷却值标签 |
| 底盘与能量 | 通用·底盘功率条 · 通用·缓冲能量条 · CR·超级电容 · 通用·底盘模式标签 · 齐奇战队×RoboGrinder·超级电容面板 |
| 血量与增益 | 官方·血量条 · 通用·血量数字 · 通用·等级徽章 · 通用·增益指示灯组 |
| 指示灯组 | 通用·系统指示灯组 · 通用·自瞄指示灯 · CR·小陀螺指示 |
| 比赛信息 | 官方·比赛倒计时 · 通用·比赛阶段 · 官方·胜利点 · 通用·金币 · 通用·能量机关倒计时 |
| 场地交互 | 通用·RFID 交互提示 · 通用·补给区提示 |
| 信息面板 | 官方·消息面板 · 通用·哨兵状态面板 · 通用·方向箭头 · CR·速度矢量条 · RM2025空中机器人·系统状态框组 · 齐奇战队×RoboGrinder·操作手状态面板 |
| 战队整机 | **河北工业大学山海Mas战队·山海Mas 底盘 UI**（整屏 38 个可见对象；带说明与逐对象用途） |
| 串口联动 | **RM-JIT-RC 状态面板**：SPIN/FRICT/LOADER/LOAD/TIER、自瞄圆环、热量条与热量守卫；文本/颜色绑定工程状态信号 |

每个组件标注了对应裁判系统数据来源（0x0201/0x0202/0x0207/0x0208/0x0204/0x0209/0x020A/0x020D…），组件参数即比赛中的实时变化量。组件库与图层在左栏页签切换。

### 山海Mas 底盘 UI（河北工业大学山海Mas战队）

来源：`Project.reconstructed.rmui`，由战队 Chassis/UI 生成代码还原。整屏预设默认取按键空闲态（38 个可见对象）；
勾选「按键激活态」可换成 Q/G/C/视觉的粗环状态。插入后在图层页签可见 10 个功能组，选中任一对象时属性面板显示用途。

| 区域 | 组成 | 作用 / 源码依据 |
|---|---|---|
| 准星 / 朝向 | ZhunXinRound + 4 臂；ChassisAngle | 固定准星；底盘朝向 ±30° 扇区（`Chassis_theta`） |
| 俯仰 | PitchRange / Pitch / PitchZero / PitchFloat | 俯仰量程、当前游标、零位与云台 pitch 数值 |
| 横滚 | RollRange / Roll | 横滚量程与白色游标（`Roll_Position` 映射 725–1195） |
| 平衡腿 | Body / Leg / Wheel / L0Float | 机体、右腿、轮端示意；右腿 L0 腿长 |
| 超级电容 | CAP / CAPRange1–3 / CAPLine1–3 | 0–255 映射到 240°–300° 的青色能量弧与刻度 |
| 速度档 | SpeedText / SpeedRect1 | LOW/MID/HIG 图例与左拨杆档位框 |
| 按键 / 链路 | Q/G/C 双态环、Visual 双态环、Q/G/C 标签、RunRound | Q 键、G 键、C 键/上台阶、视觉触发、链路状态 |
| 上台阶 / 测距 | JumpLine / dis: / dx: | `Jump_Y=325` 参考线；`STP_Distance` 与 `Body.dx` 数值 |

未纳入：`StopRound`、`SpeedRect2/3`——生成代码没有对应初始化/更新或可靠几何，已在预设说明中标注。

## 工程结构

```
index.html            入口（零构建，双击可用）
css/style.css         设计系统实现（docs/design/DESIGN.md）
js/protocol.js        协议核心：位域打包 / CRC / 帧生成 / .rmui 兼容
js/codegen.js         C 代码生成 2.0：静态/动态、多 Frame、文本安全、协议校验
js/projects.js        多工程存储：工程树数据 / 旧版单工程迁移 / 工程切换
js/serial.js          串口闭环：Web Serial / 0x0301 解析 / 画布镜像 / 回环自检
js/model.js           工程状态：撤销栈 / 自动保存 / 多工程 / 校验
js/view.js            仿真画布：协议忠实渲染 + 编辑交互
js/presets.js         43 个内置预设组件（按功能分类）
js/team-presets.js    战队整机预设（山海Mas 底盘 UI，含逐对象用途）
js/rc-presets.js      RM-JIT-RC 串口联动状态面板（状态信号/文本颜色映射）
js/shared.js          共享组件库：索引加载 / 组件文件清洗 / 导入导出
js/main.js            装配：四树 / 菜单 / 导出 / 播放 / 共享组件
shared/index.json     公共共享组件索引（GitHub Pages 同源读取）
shared/README.md      共享组件收录规范与 PR 流程
tests/run.js           协议 / 动态 / .rmui / C 生成回归测试
docs/PROJECT_PLAN.md   产品化计划书（阶段/测试/发布）
docs/RoboMaster-UI-Studio-介绍帖.docx  论坛发布稿（含截图）
docs/TEST_REPORT.md                    测试报告与已知限制
assets/client-bg.png  客户端画面背景（可替换）
docs/design/          设计系统 + 已安装的 AI 设计规范（frontend-design 等 9 项）
```

## 工程与数据

- 顶部「工程」模式下的 Explorer 树保存多个工程；导入 `.json` / 南航 `.rmui` **默认新增工程**，当前设计不会被覆盖。
- 每个工程在树内展开「帧」；图层由顶部「图层」按钮切换。工程切换后自动保存当前工程，帧可新建、F2/双击重命名、删除。
- 自动保存到 `localStorage`（`rmjitui.projects.v2`，旧版 `rmjitui.project.v1` 首次启动自动迁移），状态栏显示最近保存时间；工程主数据每轮写入前保留 `rmjitui.projects.v2.bak` 上一版备份。
- 单个工程仍是普通 `.json`：可导出、导入、再导入为新工程；`.rmui` 继续双向兼容。
- 图层树支持拖拽改层、Ctrl 逐个加减、Shift 连续范围；画布支持 Ctrl/Shift 多选；工程/帧行 F2 改名。

## 共享组件库

- 组件库右上「分享」：选中图形（或整个当前帧）→ 填组件名/战队/来源/说明 → 下载 `.rmuic.json`，同时保存到本地趣味组件。
- 「导入」：加载别人发来的 `.rmuic.json`，立即进入本机趣味组件；导入端会做类型/坐标/文本/数量清洗。
- 公共库：页面启动时读取同源 `shared/index.json`，成功加载后组件库出现「共享组件」分组，所有访问者都能一键插入。
- 收录流程（免费、无需后端）：把组件文件放进 `shared/components/`，在 `shared/index.json` 增加 `{id,name,team,source,desc,file}` 条目，提交 PR。详细规范见 `shared/README.md`。
- 当前公共库为空是正常的：它等待第一位作者提交组件。
- 产品化计划书：[docs/PROJECT_PLAN.md](docs/PROJECT_PLAN.md)；测试报告：[docs/TEST_REPORT.md](docs/TEST_REPORT.md)；论坛发布稿：[docs/RoboMaster-UI-Studio-介绍帖.docx](docs/RoboMaster-UI-Studio-介绍帖.docx)。

## 回归测试

```bash
node tests/run.js
```

覆盖 8 类型拆包/文本包、整包与逐字节解码、动态信号映射、`.rmui` 往返、C 文件齐全、`.bin` 帧长。浏览器侧另做绘制/选择/图层拖拽/F2/工程切换/动态播放/C 编辑器/串口自检/共享组件/3 尺寸布局回归。

## 部署公共站点（免费）

仓库：<https://github.com/youyucat/RoboMaster-UI-Studio>

本项目是纯静态站点，GitHub Pages 已启用为 **main 分支 / 根目录**：

1. 推送到 `main` 后，GitHub Pages 会自动重新构建并发布。
2. 如需切换：仓库 **Settings → Pages → Source = Deploy from a branch → main / (root)**。
3. 站点地址：<https://youyucat.github.io/RoboMaster-UI-Studio/>
4. 共享库自动从 `https://youyucat.github.io/RoboMaster-UI-Studio/shared/index.json` 读取，和站点同源。

免费额度：公开仓库的 GitHub Pages 与 Actions（静态站点）在 GitHub 免费计划内；不需要服务器或数据库。
组件公共收录采用 GitHub PR 审核，避免匿名写入破坏内容。

## 本地 exe 端

代码零依赖、无构建步骤，网页端即本地端。后续打包：

```bash
# Tauri（推荐，体积小性能好）：前端指向本目录，webview 加载 index.html 即可
# Electron：BrowserWindow 加载 file://index.html
```

## 设计说明

界面设计遵循 `docs/design/DESIGN.md`（概念：协议即设计语言——chrome 状态色直接借用协议九色；
色板/字体配对有数据库出处；动效遵循 emil-design-eng 参数体系）。发布前按
design-review 十维度 + taste 质量门截图审查。

## 互操作说明（南航 `.rmui`）

`.rmui` 是**格式层**双向兼容。南航生成器的 3 字节 `figure_name` 不是 ASCII 名字：
静态模式是 `[frame_id, group_id, 组内对象序号]`，动态模式是全帧扁平序号；其 `group` 必须是 C 标识符。
本工具导出时 `name` 优先使用原始显示名（导入对象）或 3 字节协议名，`group` 使用原分组或 `Ungroup`，因此文件可被南航设计器/生成器读取。
本工具还会在 `.rmui` 顶层写入可选的 `meta`（`teamName` / `source` / `note`）用于战队署名。南航设计器会忽略这个未知字段；
本工具重新导入时会读取并在顶栏、组件库与 C 注释中显示。它不影响 `data` / `selected` 的格式兼容性，也不参与任何协议编码。
但两边的 3 字节寻址不同：南航生成器会按它自己的规则重算，**不要把本工具已部署的协议 key 与南航生成代码混用**。
另外，像 `Project.rmui` 这种只有 name/group/type、几何全为 null 的模板，本工具会保留原始名/分组并按网格摆放占位对象，需手动定位。

## 致谢

- [南航 RM-UI-Designer / RM_UI_Generator](https://github.com/bismarckkk/RM-UI-Designer)：协议位域模板、CRC 实现与 `.rmui` 格式参考；本工具的 C 代码生成器为独立实现，并修正了其文本包/多 Frame 等已知问题
- [RoboMaster 官方](https://www.robomaster.com)：裁判系统串口协议附录 / 通信协议手册
- 各战队公开的开源 UI 实践（实战组件形态的调研来源）
