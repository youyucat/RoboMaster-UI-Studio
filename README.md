# RoboMaster UI-Studio

**RoboMaster 裁判系统 0x0301 UI 设计器 + 客户端仿真器。**  
在浏览器里画出客户端 UI，按真实协议校验、播放、导出 C；也把别人的 C 工程 / ELF 固件导进来，按真实 0x0301 帧跑起来。

[在线使用](https://youyucat.github.io/RoboMaster-UI-Studio/) · [详细图文教程](docs/post/RoboMaster-UI-Studio-%E4%BB%8B%E7%BB%8D%E5%B8%96.md) · [论坛帖子](https://bbs.robomaster.com/article/2290091?source=8) · [测试报告](docs/TEST_REPORT.md)

> 这是免费开源的社区工具。如果它帮你少调了一晚上串口，欢迎去 [GitHub 仓库](https://github.com/youyucat/RoboMaster-UI-Studio) 点一个免费的小星星。

![设计工作区总览](docs/post/images/design-01-overview.png)

## 两个核心能力

### 1. 设计

从空白画布或模板开始，画 0x0301 支持的图形，管理图层和帧，绑定动态信号，实时校验协议，导出可编译的 C 代码和多种中间格式。

- 1920×1080、原点左下、Y 向上、圆弧 0°=12 点钟顺时针的真实客户端坐标系
- 8 种协议图形 + 三角/菱形/五边/六边/星形/箭头/圆角/自由画笔
- 拖拽绘制、8 向缩放手柄（4 边 + 4 角）、旋转手柄、任意角旋转与水平/垂直翻转、吸附/对齐辅助线、多选、框选、撤销重做、方向键微调
- 选中后拖角自由改宽高（`Shift` 等比）、拖边单向缩放（默认保留线宽，避免能量条越拉越粗）；`Q` 旋转工具或 `Space`+拖拽 360° 跟手旋转（`Shift` 15° 吸附）；右键 ±90°/180°/45°/翻转；左栏有左转/右转/水平翻/垂直翻按钮
- 0~9 图层，拖拽改层，`Ctrl+点击` 逐个加减，`Shift+点击` 连续范围
- 工程级动态信号：正弦/三角/锯齿/方波/步进 + 文本/颜色/几何属性绑定
- 44 个按功能分类的比赛组件，支持工程内组件库与分类分享
- 名称 3 字节、坐标范围、每层 7 图、文本 30B、C 标识符、30Hz 带宽实时校验
- 多帧、工程模板、参考背景、PNG/SVG、`.bin`、南航 `.rmui`、工程 JSON

### 2. 仿真

仿真器不是只播放设计器自己生成的图。它按 0x0301 解码，所以别人的 C 工程、ELF、`.bin`、串口抓包、Hex 都能进来。

- **C 工程导入**：本工具 `rm_ui.c`、南航 RM_UI_Generator、结构体初始化、原始 0x0301 数组、`referee_ui_*_draw` 调用、RoboGrinder 坐标状态机
- **C 状态模拟**：从 `app.*`、三元表达式、`switch/case`、状态枚举 + 坐标数组提取真实模式；默认固定为 C 初始化状态，不乱轮播
- **ELF 固件导入**：优先 DWARF 初始化绘制调用，其次完整 0x0301 帧、无帧头 payload、15B 图形表
- **快速测试**：回放当前帧、`.bin`、ELF、粘贴 Hex，不需要串口和网桥
- **动态状态条**：小陀螺/摩擦轮/拨弹盘/发射/发射档/热量档，点选即发真实 0x0301 帧
- **场景预设 / 手动补状态 / 自动演示 / 时间线**：复现“摩擦轮开 + BURST”等组合，录状态序列并原速回放
- **真实串口**：Web Serial，To Referee 发送，From Robot 镜像 add/update/remove/清屏
- **虚拟串口**：浏览器 WebSocket ↔ 本机网桥 ↔ TCP/COM/HTTP，无需接线
- **录制回放**：原始 `.bin` + 带时间戳 `.json`，t=0 快照，按原节奏回放
- **协议回环自检**：当前帧 + 固定样例，整包/逐字节喂同一解码器，核对 CRC、包数、图形和文本

## 快速开始

### 在线

<https://youyucat.github.io/RoboMaster-UI-Studio/>

零构建静态站点，支持 PWA 安装和离线打开。

### 本地

```bash
python -m http.server 8642
# 打开 http://127.0.0.1:8642/
```

也可直接双击 `index.html` 以 `file://` 运行。虚拟串口网桥需要 Node.js 18+：

```bash
node tools/vserial-bridge.js
# WebSocket 127.0.0.1:8765/ws
# TCP       127.0.0.1:8766
# HTTP      http://127.0.0.1:8765/send
```

### 五分钟走一遍

1. 顶部 **工程 → 模板 → 步兵基础 HUD**，生成 26 图示例。
2. 顶部 **绘制**，用 `L/R/C/E/A/T/I/F` 或左侧形状改图。
3. 选中血量条，右侧属性改坐标、颜色、图层；看底部校验和带宽。
4. **工程 → 动态逻辑**，改“枪管热量”的波形/周期；选中图形 → 启用信号驱动。
5. 点 **播放**，看循环和变速；点 **C 代码** 看生成物。
6. **导出 ▾ → 下位机 C 代码 · 混合**（推荐），或 `.bin` / PNG / SVG / `.rmui` / JSON。
7. 顶部 **串口 → 快速测试 → 回放当前帧**，看解码后的客户端效果。

## 设计工作流

### 模板与工程

工程模式左侧是 Explorer 式树：多工程、帧、C 代码、C 状态、动态逻辑。导入 `.json` / `.rmui` / C / ELF 默认**新增工程**，不覆盖当前设计。

![工程模板](docs/post/images/design-02-templates.png)

- 新建 / 复制 / 模板 / 加帧
- 双击或 `F2` 改工程名/帧名
- 自动保存到 `localStorage`，保留上一版 `.bak`
- 顶栏来源入口填写战队/作者/备注，写入 `.json`、`.rmui` 的 `meta` 和 C 注释，不进入 0x0301 数据

### 绘制与编辑

![绘制工具](docs/post/images/design-03-drawing.png)

常用快捷键：

```text
V 选择   T 字符   L 直线   R 矩形   C 正圆   E 椭圆   A 圆弧   I 整数   F 浮点
Del 删除   Ctrl+Z/Y 撤销/重做   Ctrl+0 适配   Ctrl+1 100%   Ctrl+± 缩放
G 吸附   P 播放   F1 协议速查
Shift 约束水平/垂直/正方形   Alt 临时关闭吸附
```

- 左键拖空白平移，滚轮缩放，`Shift+拖拽` 框选
- 画布 `Ctrl/Shift+点击` 多选；图层树 `Ctrl+点击` 加减、`Shift+点击` 范围
- 右键对齐/等距/复制/删除；`Alt+L/H/R/T/V/B` 对齐，`Alt+D` 等距
- 画布双击文字内联编辑；图层树拖行改层

### 属性与图层

![属性面板](docs/post/images/design-04-property.png)

![图层管理](docs/post/images/design-05-layers.png)

每个属性都直接对应协议字段：名称、图层、坐标、半径/横纵轴、起止角、字号、数值、颜色、线宽。颜色支持协议九色和自定义 RGB；自定义色导出时映射到最近协议色。`Main` 是枚举 0，由客户端按己方颜色渲染。

### 动态 UI

![动态逻辑](docs/post/images/design-07-dynamic-logic.png)

工程级信号有最小值、最大值、周期、单位、步值、固定值。波形：

| 波形 | 行为 | 用途 |
|---|---|---|
| `sine` | 平滑往复 | 热量、功率 |
| `triangle` | 线性升降 | 血量、电量 |
| `saw` | 爬升后归零 | 充能、计时 |
| `square` | 最小/最大硬切 | 闪烁、开关 |
| `step` | 按步值逐段 | 档位、状态机 |

绑定效果支持 X/Y、终点、半径、横轴/纵轴、起止角、线宽、字号、文本数值、状态切换（文本/颜色）、颜色档位。

状态开关：

1. 选中图形 → 属性面板 **+ 开关**；
2. 自动创建 0/1 步进信号，效果“状态切换”，默认 `0:main, 1:green`；
3. 固定值预览“关/己方色”“开/绿色”；清除后播放轮换；
4. 同一信号可绑多个图形，让灯珠和 `OFF/ON` 文字一起变。

状态文本示例：

```text
0:OFF [RMB], 1:ON [RMB]
```

### 组件库与分享

![组件库](docs/post/images/design-06-components.png)

![分享组件](docs/post/images/design-10-share-component.png)

- 44 个预设，按准星/发射/热量/底盘能量/血量增益/指示灯/比赛信息/场地交互/信息面板分类
- 来源分 `官方` / `CR` / `战队名` / `通用`，能确证归属的才标战队，不编造
- 选中图形或整组 → **分享组件** → 选分类、填名称/战队/来源/说明
- 保存到当前工程组件库，随工程 JSON 保存；可下载 `.rmuic.json` 发给队友
- **导入组件**支持 `.rmuic.json`、C（多选 `.c/.h`）、ELF

### 校验、C 代码与导出

![工程内 C 代码](docs/post/images/design-08-code-editor.png)

![导出菜单](docs/post/images/design-09-export.png)

工程树 **C 代码** 可查看/编辑 `rm_ui.h`、`rm_ui.c`、`rm_ui_port.h`、`README.md`、`CMakeLists.txt` 和诊断；保存到工程后，导出优先使用工程内版本。

导出格式：

| 格式 | 用途 |
|---|---|
| C 代码 · 混合 | **推荐**，静态只发一次 + 动态 diff |
| C 代码 · 静态 | 手动 `update/remove` 整组发送 |
| C 代码 · 动态 | 全量 `memcmp` diff + 拆包 |
| `.bin` | 一屏完整 0x0301 帧 |
| PNG | 1920×1080 透明底 |
| SVG | 矢量，文字/线条/弧线可缩放 |
| `.rmui` | 南航设计器格式层兼容 |
| `.json` | 完整工程（帧/图层/动态/组件/场景/代码/署名） |

## 仿真工作流

### 导入 C 工程

![导入 C 工程](docs/post/images/sim-01-c-import.png)

**工程 → 导入工程**，选择 `.c/.h`（可多选）。导入器支持：

- 本工具 `rm_ui.c`
- 南航 RM_UI_Generator 指针 + 宏 + `strcpy`
- 静态/点号/指定初始化结构体
- 原始 0x0301 字节数组
- `referee_ui_*_draw(...)` 调用
- 通用三元表达式 / `switch/case`
- RoboGrinder `Char_Draw` + 坐标数组状态机

导入后自动关闭参考背景、退出播放，图形可拖拽、双击编辑。文本按裁判系统等宽字符格排版。

### C 状态：按代码里的真实模式切换

![C 状态模拟](docs/post/images/sim-02-c-state.png)

工程树 **C 状态** 会列出从代码提取的字段，例如底盘 `NORM/BOOST`、小陀螺 `FOLL/SPIN`、CV `OFF/AID/LOCK`、枪管 `OFF/AUTO/SEMI`、弹舱 `OFF/OPEN`。

- 选择模式后画布立即切换；播放时固定所选模式
- **全部自动** 仅用于逐个查看，不是固件逻辑
- **场景预设** 保存“摩擦轮开 + BURST”等组合，一键应用
- **手动补状态** 给 DWARF/C 没覆盖的图形添加文本/颜色状态
- 状态变量 + 坐标数组切换高亮框时，生成 `geomMap`，按 C 坐标移动

### 导入 ELF

![导入 ELF](docs/post/images/sim-03-elf-import.png)

支持 `.elf / .axf / .out`。提取顺序：

1. 完整 0x0301 帧（CRC8/CRC16 全对才采用）
2. DWARF `DW_TAG_GNU_call_site` 初始化绘制调用
3. 无帧头 payload（0x0101/0102/0103/0104/0110）
4. 15B 图形表启发式（仅 stripped 固件，带警告）

只取绘制调用最多的初始化函数，避免混入运行时状态。需要 `-g`。真实 ARM Cortex-M4 工程已验证恢复 20 图，坐标/颜色/状态文本全部对上。

ELF 导入不执行固件、不反编译 C。没有 DWARF 或运行时拼装的 UI，请用完整帧、串口抓包、`.bin` 回放或 C 源码。

### 快速测试 ELF / 自动演示 / 时间线

![ELF 快速测试](docs/post/images/sim-04-elf-quick.png)

![自动演示](docs/post/images/sim-05-auto-demo.png)

![时间线](docs/post/images/sim-07-timeline.png)

- **串口 → 快速测试 → 回放 ELF**：不建工程，直接镜像
- 迷你条出现 6 个状态，点选发真实 0x0301 帧；菜单向上弹出
- **自动演示**轮播状态；**时间线**录制切换顺序/间隔，原速回放并导出 JSON
- 时间线记录的是操作序列，不是执行固件逻辑

### 串口、虚拟串口与录制

![串口闭环](docs/post/images/sim-06-serial-panel.png)

![串口录制](docs/post/images/sim-08-serial-record.png)

**真实串口**：Web Serial，115200 8N1。To Referee 先 0x0100 清屏再按 50ms/包发当前 Frame；From Robot 校验长度/CRC 并镜像 add/update/remove/清屏。

**虚拟串口**：串口面板选“虚拟串口”，下载一键启动 `.bat`，或：

```bash
node tools/vserial-bridge.js
```

点 **连接虚拟口** 自动监视并收起面板。测试程序可以通过：

- TCP `127.0.0.1:8766`
- com0com 虚拟 COM 对
- HTTP `POST http://127.0.0.1:8765/send`

把 0x0301 原始字节送进浏览器；仿真器“发送当前帧”也会反向写到 TCP/COM。

**快速测试**四个按钮（当前帧 / `.bin` / ELF / Hex）完全不需要网桥。**录制**会保存原始 `.bin` 和带时间戳 `.json`，t=0 快照让回放从整屏开始。

**协议自检**用当前帧 + 固定样例，整包和逐字节喂同一解码器，核对 CRC、包数、图形数、文本。

## AI 设计接口

顶栏 **AI** 打开接口面板。AI 可以直接读取画布、批量加图形、套组件、变换、排布、绑动态、校验和导出；所有写操作进入同一撤销栈，`batch` 整批只占一步撤销。

```js
await RMDesign.state()
await RMDesign.preset('hp-bar', { x: 660, y: 940 })
await RMDesign.batch([
  { command: 'add', args: { type: 'text', x: 660, y: 700, fontSize: 24, text: 'HEAT', color: 'orange', layer: 5 } },
  { command: 'add', args: { type: 'int', x: 800, y: 700, fontSize: 24, value: 42, color: 'orange', layer: 5 } },
])
await RMDesign.export('c', { mode: 'mixed' })
```

Agent 直接通过 **MCP** 调用工具：仓库自带 `.zcode/config.json` 与 `.mcp.json`，客户端会自动启动 `node tools/ai-mcp.js`。网页顶栏 **AI → 连接 AI 网桥** 后，Agent 可调用 `rmui_draw_line`、`rmui_draw_rect`、`rmui_insert_preset`、`rmui_batch`、`rmui_export` 等 20+ 个工具，不需要自己写 JS。

MCP 同时提供 HTTP 入口，脚本也可以直接调用：

```bash
node tools/ai-mcp.js
curl -X POST http://127.0.0.1:8770/command \
  -H "Content-Type: application/json" \
  -d '{"command":"state"}'
```

网桥只监听 `127.0.0.1`。完整 MCP 工具、图形字段、示例和安全说明见 [docs/AI_API.md](docs/AI_API.md)。

## C 代码生成（v0.0.1）

### 三种模式

| 模式 | 行为 |
|---|---|
| **混合（推荐）** | 静态图形/文字只在 `init/remove` 发；整数/浮点/绑定对象在 `update` 里 `memcmp` diff |
| 静态 | `update` 整组重发，手动控制 |
| 动态 | 全量 diff + 拆包 |

`POWER:` 是静态文字，`35` 是整数对象；改 `35` 只发 `35`。协议不支持替换同一个字符串的局部内容，所以静态标签和动态数值必须拆成两个对象。

### 三种后端

`rm_ui_port.h` 通过 `RM_UI_BACKEND` 选择：

- **raw**：生成完整帧（含 CRC8/CRC16），实现 `RM_UI_WRITE(buf, len)`
- **payload**：生成内容头 + payload，实现 `RM_UI_SEND_CONTENT(content_id, payload, len)`
- **native**：结构化对象，实现 `RM_UI_NATIVE_FIGURE` / `RM_UI_NATIVE_TEXT`

### 生命周期

```c
void rm_ui_<frame>_init(void);
void rm_ui_<frame>_update(void);
void rm_ui_<frame>_remove(void);
void rm_ui_<frame>_clear_owned(void);
void rm_ui_<frame>_redraw_step(void);
void rm_ui_<frame>_redraw_all(void);
uint8_t rm_ui_<frame>_tick(uint32_t now_ms);
```

- `clear_owned()` 只删本帧对象，不整层清空
- `redraw_step()` 每次补发 1 个 ADD，重连后逐步自愈
- `tick(now_ms)` 34ms 门限，返回本次发包数
- 按 7/5/2/1 拆包，3/4/6 图不补零
- `shown` 状态避免未显示就 remove
- `rm_ui_seq_set()` 同步序列号
- `rm_ui_text_set_width()` 定宽补空格、UTF-8 安全、不用 `printf`
- line/rect/circle/ellipse/arc 类型化 setter
- `_Static_assert` 保证 15B 图形 / 45B 文本
- 源工程哈希 + 对象清单，无时间戳，可复现

生成文件：`rm_ui.h`、`rm_ui.c`、`rm_ui_port.h`、`README.md`、`CMakeLists.txt`。三模式 × 三后端均通过：

```bash
gcc -std=c11 -Wall -Wextra -Werror -c rm_ui.c -I.
```

### 实机动态信号

设计器里的动态绑定是**播放预览**；实机不会自己动。生成 C 会为每个用到的信号生成注入函数：

```c
rm_ui_<frame>_signal_<id>(float value);       /* 按信号真实范围，如热量 0~100 */
rm_ui_<frame>_signal_<id>_norm(uint16_t n1000); /* 或 0~1000 归一化 */
rm_ui_<frame>_tick(now_ms);                   /* 注入后发送变化 */
```

例如：

```c
rm_ui_default_signal_heat(75.0f);
rm_ui_default_tick(now_ms);
```

数字对象使用 `rm_ui_int_set(&obj, 35)` / `rm_ui_float_set(&obj, 1.234f)`；不要再写不存在的 `.value` 字段。设计器的信号范围、状态文本/颜色映射会一起编译进这些函数。

## 2027 协议速查

### 机器人 ID

| ID | 兵种 |
|---|---|
| 1 | 重装 |
| 2 | 保留 |
| 3 / 4 / 5 | 步兵 |
| 6 | 空中 |
| 7 | 哨兵 |
| 8 | 飞镖 |
| 9 | 雷达 |
| 10 / 11 | 基地 / 前哨（非机器人兵种） |

蓝方 ID +100。设计器只列机器人兵种；旧 2026 工程自动迁移。

### 串口帧

```text
0xA5 | data_length(2) | seq | CRC8 | cmd_id(2)=0x0301 | content_id(2)
     | sender_id(2) | receiver_id(2) | payload | CRC16(2)
```

- `receiver_id = 机器人 ID + 0x100`
- CRC8：多项式 `0x31`、初值 `0xFF`
- CRC16：**IBM/ARC 反射** `0xA001`、初值 `0xFFFF`（不是 CCITT）
- 115200、8N1

### 子内容

| ID | 长度 | 内容 |
|---|---|---|
| 0x0100 | 2B | 删除图层（1=指定，2=全部） |
| 0x0101 / 0102 / 0103 / 0104 | 15 / 30 / 75 / 105B | 绘制 1/2/5/7 个图形 |
| 0x0110 | 45B | 字符串（15B 配置 + 30B 内容） |

### 15B 图形

```text
name[3] | operate(3) | type(3) | layer(4) | color(4) | a(9) | b(9)
        | width(10) | x(11) | y(11) | c(10) | d(11) | e(11)
```

- type：0 直线、1 矩形、2 正圆、3 椭圆、4 圆弧、5 浮点、6 整数、7 字符
- color：0 main、1 黄、2 绿、3 橙、4 紫、5 粉、6 青、7 黑、8 白
- 原点左下，右上 (1920,1080)，11 位
- 圆弧 0° 在 12 点钟，顺时针
- 浮点：32 位整数 = 值 × 1000，按 **10 / 11 / 11** 拆进 `c` `d` `e`；**小数位数存在 `b`（end_angle）**，漏写只会显示整数
- 整数：32 位，同样 10/11/11 拆分，无小数位
- 字符：≤30 字节 ASCII；**等宽字格，格宽 = 字号**（`LOADER` 6 字符 × 15 = 90，值列紧接在 `150+90=240`）；`a` 存字号，`b` 存字符串长度
- 建议 字号 : 线宽 = 10 : 1

### 静态 / 动态

真实固件把所有图元分成两类，工具按同一语义建模：

| | 怎么发 | 典型对象 | 工具里的表现 |
|---|---|---|---|
| **静态** | init 里发一次 `ADD`，之后永不更新 | 标签文字（`SPIN` / `POWER`）、准线、边框、刻度 | 属性面板「运行行为 = 静态」；播放时不被驱动；`静/动` 视图里压暗 |
| **动态** | init 里先 `ADD` 建立图元，运行期按名字 `CHANGE` | 射速、功率、摩擦轮开关、热量数字、进度条填充 | 属性面板「运行行为 = 动态」；可绑信号播放；打 `D` 标 |

两条硬规则：

1. **动态字符必须定宽**。客户端 `CHANGE` 只覆盖新串长度，短串会残留旧字符（真实固件用
   `referee_ui_status_text()` 统一补到 18 字符）。工具里用属性面板的「定宽(字符)」，
   导入 C 时会自动从 `*_status_len = N` 读出来。
2. **颜色不能靠 `CHANGE`**。客户端对 `CHANGE` 的 color 不敏感，换色必须删层重画 —— 所以
   自瞄圆环这类图元会被判为动态。

图层面板每行带 `静/动` 前缀；点顶部 **静/动** 按钮进入角色视图：静态压暗、动态保留并打 `D`。

### 硬约束

- 单包 ≤7 图（**协议不限每层数量**，层号只有 0~9）
- 整包 ≤127B，payload ≤112B
- 30Hz 上限
- 1000ms 字节预算：普通 3720B，哨兵/雷达 5120B
- 同帧图形名唯一

2027 自定义客户端（Protobuf v3 + MQTT + 图传）没有 UI 绘制消息；客户端界面由战队代码渲染，机器人侧 UI 仍走 0x0301。本工具面向串口 UI 通路。

## 工程、存储与隐私

- 工程保存在浏览器 `localStorage`：`rmjitui.projects.v2`
- 每次写入前保留 `rmjitui.projects.v2.bak`
- 旧版 `rmjitui.project.v1` 自动迁移
- 自动保存 400ms 防抖，状态栏显示最近保存时间
- 最多 60 个工程；重要工程请导出 `.json` 备份
- 纯前端，不上传工程；公共组件库只在启动时读取同源 `shared/index.json`
- 导入默认新增工程，不覆盖当前设计

## 测试与质量

- Node 回归 **36/36**：拆包/文本包、CRC、逐字节流、动态、`.rmui`、兵种、C 导入、ELF/DWARF、录制、时间线、三后端、缩放/旋转/翻转
- Playwright Chromium E2E：模板 26 图、混合/payload/native C、9 手柄变换、AI API 批量/导出
- GCC：三模式 × 三后端 `-Wall -Wextra -Werror` 全部通过
- 浏览器回归：绘制、多选、图层拖拽、F2、动态播放、C 编辑器、串口自检、虚拟串口、RoboGrinder 34 图/7 状态、ELF 20 图、PNG/SVG、PWA
- GitHub Actions：push/PR 自动跑 Node + E2E

```bash
npm install
npm test
npm run test:e2e
```

已知边界：

- C 导入是静态解析，不执行宏/函数指针/运行时逻辑
- ELF 只静态提取，不执行固件；stripped/优化后可能只能靠抓包
- 自动演示/时间线不是执行固件逻辑
- 真实 Web Serial 硬件长时联调、官方客户端实机 add/update/remove 仍需验证
- 颜色以客户端实际渲染为准；`Main` 由己方颜色决定
- 0x0301 没有全局角度字段：矩形任意角旋转会烘焙为 4 条线，椭圆/椭圆弧任意角用折线近似，字符/数字只移动锚点、字形保持正向
- 公共组件库当前为空，等待社区提交

详见 [docs/TEST_REPORT.md](docs/TEST_REPORT.md)、[docs/ELF_IMPORT.md](docs/ELF_IMPORT.md)、[docs/VIRTUAL_SERIAL.md](docs/VIRTUAL_SERIAL.md)。

## 仓库结构

```text
index.html              入口（零构建，双击可用）
css/style.css           设计系统与布局
js/protocol.js          位域打包 / CRC / 帧生成 / .rmui
js/codegen.js           C 代码生成（v0.0.1）
js/model.js             工程状态 / 撤销 / 自动保存 / 校验
js/view.js              仿真画布与编辑交互
js/transform.js         缩放/旋转/翻转与协议几何烘焙
js/ai-api.js            AI 设计 API / MCP 网桥客户端
js/presets.js           44 个预设组件
js/projects.js          多工程存储
js/cimport.js           C 反向导入
js/clogic.js            C 状态提取与场景
js/elf.js               ELF 解析/提取
js/elfdwarf.js          DWARF 调用点恢复
js/serial.js            串口/虚拟串口/录制/时间线
js/main.js              装配、菜单、导出、组件库
tools/vserial-bridge.js 虚拟串口网桥
tools/vserial-send.js   .bin 发送器
tools/vserial_tcp.h     C socket 发送头文件
tools/ai-mcp.js         MCP stdio 工具 + 页面 WS/HTTP 网桥
tools/ai-bridge.js      独立 HTTP/WS 网桥（可选）
tests/run.js            Node 回归
tests/e2e.mjs           Playwright 冒烟
docs/                   设计/测试/导入/AI 接口说明
docs/post/              图文教程与截图
shared/                 可选公共组件库
```

## 组件来源

来源分四级：`官方`、`CR`（金陵科技学院 CR 战队原创）、`战队名`（复刻自已核实的公开工程）、`通用`。能确证归属的才标战队；未署名的开源实现标仓库路径；不编造。

已核实的开源参考：

- [RoboGrinder @ Virginia Tech Infantry_Client_UI](https://github.com/RoboGrinder-at-Virginia-Tech/Infantry_Client_UI) — 步兵 UI，C 导入/坐标状态机验证
- [starliliko/RM2025-Aerial-Robot](https://github.com/starliliko/RM2025-Aerial-Robot) — 空中机器人 UI（仓库未署名战队）
- [吉林大学 TARS_Go JLUI](https://github.com/RigoLigoRLC/rmuc2024_jlui) — 7 图轮转/字符包交替实践参考
- 齐奇战队原始设计（RM 论坛公开帖）与 RoboGrinder 扩展

## 南航 `.rmui` 互操作

`.rmui` 是格式层双向兼容。导入保留原始对象名/分组；长名字生成唯一 3 字节协议名；几何为 `null` 的模板按网格摆放占位对象；可选顶层 `meta` 记录战队/来源/备注，南航设计器会忽略。

但两边的 3 字节寻址规则不同，**不要把本工具已部署的协议 key 和南航生成代码混用**。C 代码语义也有差异。

## 致谢与许可

- [南京航空航天大学 RM-UI-Designer / RM_UI_Generator](https://github.com/bismarckkk/RM-UI-Designer)：协议位域、CRC 与 `.rmui` 格式参考；本工具 C 生成器为独立实现，并修正了文本包/多 Frame 等已知问题
- RoboMaster 官方裁判系统通信协议手册
- 各战队公开的开源 UI 实践
- 金陵科技学院 CR 战队原创组件与测试支持

本项目使用 **GPL-3.0**。欢迎提 Issue、PR、分享组件，或点一个免费的小星星：

**<https://github.com/youyucat/RoboMaster-UI-Studio>**
