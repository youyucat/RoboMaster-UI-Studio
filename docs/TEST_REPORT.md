# RoboMaster UI-Studio 测试报告

日期：2026-11-30  
环境：Windows 10.0.26200 · Chrome/Edge 内核（ZCode In-app Browser，1280×720 / 1280×560 / 1440×900）· Node v24 · GCC (MinGW)  
代码状态：零构建静态站点，`shared/index.json` 为空索引。

## 1. 自动化回归

命令：

```bash
node tests/run.js
```

结果：**36/36 通过**

| 用例 | 结果 |
|---|---|
| 8 类型 1/2/5/7 拆包 + 文本独立包 | PASS |
| 帧头/CRC8/CRC16 整包解码 | PASS |
| 逐字节流式解析不丢包 | PASS |
| 动态 sine 0/50/100% → 绑定 min/max | PASS |
| 动态 timeline / 文本效果 | PASS |
| 变换: 90° 旋转矩形保持矩形并交换宽高 | PASS |
| 变换: 矩形任意角烘焙为 4 条同组线 | PASS |
| 变换: 非等比缩放正圆转椭圆 | PASS |
| 变换: 圆弧翻转角度与文字告警 | PASS |
| 动态 C 信号 | PASS：生成 signal/norm 注入函数与 int/float setter；`rm_ui_int_set`、`detail_d` 映射 |
| step 状态序列 / 文本颜色映射 / 固定注入 | PASS |
| `.rmui` 导出/导入保留 meta 与图形，不再写红蓝方字段 | PASS |
| 工程不含 team 字段；2027 兵种编号 1/3/4/5/6/7/8/9（含重装） | PASS |
| 五种波形均有中文标签与用途说明 | PASS |
| 组件分类写入/读取/非法分类回退 | PASS |
| 摩擦轮开关灯预设：0/1 信号 + main/green 状态映射 | PASS |
| 混合/静态/动态 C 文件齐全 | PASS |
| 混合模式静态/动态分组、默认模式 | PASS |
| rm_ui.c 反向恢复帧/图形/文本/数值（三种模式） | PASS |
| 南航指针/宏/strcpy 格式反向解析 | PASS |
| referee_ui_*_draw 调用风格（RM-JIT-RC） | PASS |
| C 导入 Change 状态生成动态文本/颜色绑定 | PASS |
| referee_ui_redraw_item 字段状态映射（spin_mode） | PASS |
| 其他工程 switch/case 状态生成控制项 | PASS |
| RoboGrinder 风格 `Char_Draw` 额外 digit 参数 + 注释边界 | PASS |
| C 坐标数组状态机 → `geomMap` 几何状态（OFF/AID/LOCK） | PASS |
| ELF64 / ELF32 完整 0x0301 帧提取 | PASS：CRC8/CRC16 校验，图形/文本恢复 |
| ELF 无帧头 payload / 15B 图形表回退 | PASS：两条兜底路径均可生成图形 |
| 真实 ARM Cortex-M4 ELF（合成帧） | PASS：`.rodata` 中 3 图 / 2 包，机器类型 ARM，模式“整帧” |
| 真实工程 ELF + DWARF（RM-JIT-RC current.elf） | PASS：`referee_my_ui_init` 20 图，sl/ac/ss/sd/hb/hx 坐标与状态文本全部对上 |
| DWARF 初始化调用优先 | PASS：有 DWARF 时不再使用 15B 启发式，避免乱码图形 |
| DWARF 动态状态提取（真实 RM-JIT-RC ELF） | PASS：小陀螺 OFF/VARY/CONST、摩擦轮 ON/OFF、拨弹盘 ON/OFF、发射 SINGLE/AUTO/BURST3/OFF、发射档 ECO/NORMAL/BURST、热量档 4 档 |
| 迷你条动态模拟 | PASS：摩擦轮切 ON → 发送 0x110 文本帧 → 画布 FRICT 变绿并显示 ON [RMB] |
| 迷你条向上弹出层 | PASS：发射档菜单在按钮上方展开，ECO/NORMAL/BURST 三档无遮挡；切 BURST 显示黄色 BURST 12.0/s [X] |
| 动态自动演示 | PASS：轮播小陀螺/摩擦轮等状态，连续发送 0x110，画布同步变化 |
| From Robot 录制 | PASS：录制 60B，停止后下载按钮出现 |
| 非 ELF 文件 | PASS：明确报错，不崩溃 |
| 指定初始化与原始 0x0301 字节数组解析 | PASS |
| `.bin` 帧长与串口帧一致 | PASS |
| 串口原始字节录制/导出 | PASS：2 段 5B 拼接、停止后数据保持 |
| 时间戳捕获 JSON | PASS：2 段事件、总字节 5B、base64 可回读 |
| C 状态场景预设 | PASS：保存「摩擦轮开 + BURST」，切回 OFF/NORMAL 后一键应用恢复 ON/BURST |
| 手动补状态 | PASS：给 hb0 手动添加绿色/黄色状态，信号 steps/max 正确更新 |
| 时间轴录制回放 | PASS：录制含 855B 初始快照 + 1 次状态变化，按 1203ms 回放后 20 图 |
| 状态时间线 | PASS：录制摩擦轮 ON → 706ms → 发射档 BURST，回放后 sd1 绿色 ON、sd4 黄色 BURST |
| 场景刷新持久化 | PASS：刷新后场景与当前覆盖值仍在，sd1 绿色 ON [RMB]、sd4 黄色 BURST |

## 2. C 代码编译

使用 8 类型回归样例工程 + 动态绑定图形/文字，生成静态/动态/混合代码：

```bash
gcc -std=c11 -Wall -Wextra -Werror -c rm_ui.c -I.
```

结果：**静态 / 动态 / 混合均通过；raw / payload / native 三种后端也均通过**（`gcc -std=c11 -Wall -Wextra -Werror`）。0.0.1 生成物额外验证：6 图按 5+1 拆包（无全零图元）、`sizeof(rm_ui_figure_t)=15` / `sizeof(rm_ui_text_t)=45`、`rm_ui_text_set_width` 定宽补空格、`redraw_step/tick/clear_owned` 符号存在、`rm_ui_clear_all` 不再生成。

## 3. 浏览器功能回归

| 功能 | 结果 |
|---|---|
| 8 种工具拖拽绘制（直线/矩形/圆/椭圆/弧/文本/整数/浮点） | PASS，均生成非零图形，撤销恢复 42 图 |
| 三角/菱形/五边/六边/星形/箭头/圆角/自由画笔 | PASS，组合图形按线/弧分组，撤销恢复 |
| 取色器/橡皮擦/协议色板/线宽 | PASS |
| 绘制 bug 修复 | PASS，pointermove 不再因 const 赋值中断 |
| 图层树 Ctrl 逐个加减 / Shift 范围 | PASS |
| 图层树拖拽改层 + 撤销 | PASS，实际拖拽移动成功 |
| 工程/帧 F2 改名 | PASS |
| 工程树导入新工程 / 切回 / 删除 | PASS，当前工程不覆盖 |
| 刷新持久化 | PASS，工程/帧/动态数据保留；`.bak` 存在 |
| 画布内联文字（Enter/Esc/撤销） | PASS |
| 动态绑定播放（y2 250→335→420） | PASS |
| 动态逻辑弹窗打开/信号列表/波形中文说明 | PASS |
| 「+ 开关」创建 0/1 信号并绑定当前图形 | PASS，固定关=己方色预览、固定开=绿、自动恢复循环 |
| 「摩擦轮开关灯」预设插入 | PASS，自动选中灯珠，信号 main/green，播放红→绿 |
| 2027 兵种选择（重装/步兵/空中/哨兵/飞镖/雷达） | PASS，旧 2026 英雄/工程/飞镖/雷达 ID 自动迁移 |
| 自制兵种下拉对齐/选中/键盘焦点 | PASS，菜单与按钮左边缘对齐 |
| 哨兵/雷达 5120B/s、其余 3720B/s 预算显示 | PASS |
| 分享组件直接保存到当前工程组件库 | PASS：战队预设 0→1，刷新后保留，删除后恢复 |
| C 代码作为组件导入并选择分类保存 | PASS：2 图解析→战队预设 |
| C 代码作为工程导入 | PASS：新建工程、2 图、署名保留，删除后回到原工程 |
| 真实 CR/南航 Chassis UI 多文件导入 | PASS：8 文件 16 图；全 24 文件解析 38 图，无未解析宏 |
| RM-JIT-RC UI 目录导入 | PASS：6 文件 20 图；播放 25 步 / 20 运行时对象 |
| ELF 固件作为工程导入 | PASS：`.elf` 创建 3 图工程，工程树/画布/署名提示正常，无控制台异常 |
| ELF 固件作为组件导入 | PASS：复用同一提取器，打开分类确认框 |
| 快速测试回放 ELF | PASS：导入 `current.elf` 后直接镜像 20 图，不新建工程；迷你条生成 4 个动态状态 |
| 播放中导入 C 工程 | PASS：自动停止播放、关闭参考背景、可直接拖拽/双击编辑 |
| 播放中编辑锁定提示 | PASS：光标 not-allowed + toast「播放中不能编辑」 |
| 导入文字点击命中区域 | PASS：点击字高中上部可选中并拖拽 |
| RM-JIT-RC C 状态面板 | PASS：自瞄/小陀螺/摩擦轮/拨弹盘/发射档/射速档 6 项 |
| C 状态选择后画布/播放固定 | PASS：spin_mode=CONST、friction=ON 时 sd0/sd1 保持所选状态 |
| 开源 RoboGrinder 工程导入 | PASS：`client_ui_task.c/.h` + 坐标头文件 → 34 个唯一图形，含瞄准线/状态框/文字/浮点 |
| RoboGrinder C 状态 | PASS：7 项（底盘/小陀螺/CV/枪管/弹舱/CV 反馈/990 颜色），OFF/AID/LOCK 与 NORM/BOOST 按源码坐标移动高亮框 |
| 几何状态刷新后保持 | PASS：信号 ID ≤24 字符，刷新后 `geomMap` 绑定不退化到默认信号 |
| 导入文字等宽格排版 | PASS：字符按 fontSize 步进，状态框与 C 字符串槽位对齐 |
| GitHub Pages 公开站点导入 | PASS：`youyucat.github.io/RoboMaster-UI-Studio` 载入 `?v=20261130cn`，RoboGrinder 34 图 / 7 C 状态 / 默认 NORM 框坐标 1430 正确，无控制台异常 |
| 公开站点虚拟串口 | PASS：`?v=20261130cu` HTTPS 页面连接 `ws://127.0.0.1:8785/ws`，90B 帧经 TCP 网桥镜像 2 图元，无异常 |
| 公开站点快速测试 | PASS：`?v=20261130cu` 直接回放 `.bin`，2 图元上屏、面板自动收起，无控制台异常 |
| 公开站点 ELF 导入 | PASS：`?v=20261130cw` 导入 `.elf` 创建 2 图工程，模式“整帧”，无控制台异常 |
| 导入工程 / 导入组件按钮区分 | PASS |
| 右栏属性独占 + 底部折叠校验/协议 + GitHub Star 入口 | PASS，1280×720 / 1280×560 无横向溢出 |
| 属性面板滚动不遮挡底部统计 | PASS |
| C 编辑器打开/编辑/保存/优先导出 | PASS（测试后已清理自定义代码） |
| C 编辑器混合模式切换/重新生成/导出 | PASS，默认混合，静态/动态仍可选 |
| 串口回环自检 | PASS：当前帧 42 图 / 12 包 / 990B；固定样例 8 图 / 3 包 / 195B |
| 虚拟串口 TCP→WS 镜像 | PASS：网桥 127.0.0.1:8785/8786，90B 有效帧 → 2 图元上屏，日志 `RX 0x0101/0x0110` |
| 虚拟串口一键连接 | PASS：连接后自动开始监视并收起面板，提示「✓ 已连接，正在监视」 |
| 快速测试回放当前帧 | PASS：RoboGrinder 34 图 / 13 包一键镜像，右下迷你条显示「镜像中 · 34 图」 |
| 快速测试 .bin / 粘贴 Hex | PASS：30B `.bin` → 1 图；90B Hex → 2 图，均反馈「本地回放完成」 |
| 一键启动脚本 | PASS：下载内容含 Node 检查、桥文件下载、启动命令；未在干净机器实测 |
| 虚拟串口反向发送 | PASS：仿真器「发送当前帧」→ TCP 客户端收到 14 包 / 1007B |
| 虚拟串口 C 客户端 | PASS：`tools/vserial_tcp.h` MinGW `-Wall -Wextra -Werror` 编译并发送成功 |
| 公开站 HTTPS → ws://127.0.0.1 | PASS：Chrome/Edge 内核允许 localhost WebSocket |
| 组件导出/导入/共享索引 fixture | PASS（fixture 已清理） |
| 工程树 C 代码 / 动态逻辑节点 | PASS |
| PNG 导出 | PASS：1920×1080、透明底、20 图、约 66KB |
| SVG 导出 | PASS：20 图生成 6 条 line、79 个 text 节点，约 13.7KB，可缩放 |
| 工程复制 | PASS：一键生成「current 副本」，帧/场景/代码随工程复制 |
| 工程模板 | PASS：步兵基础 HUD 生成 26 图、准星/血量/功率/热量/弹量，默认信号并入 |
| PWA 安装/缓存 | PASS：manifest + sw 注册成功，scope `/`，缓存 `rmui-v20261130dq`，controller=true |
| C 后端导出 | PASS：raw/payload/native 三种 `rm_ui.h` 均带正确 `RM_UI_BACKEND`，gcc 编译通过 |
| AI 设计 API | PASS：state/add/batch/undo/export 浏览器调用，batch 一步撤销 |
| MCP stdio | PASS：initialize/tools/list 23 个工具；rmui_draw_rect → 页面落图 → state/undo；rmui_export 写 C 文件 |
| AI 本地网桥 | PASS：HTTP `/command` state/batch/preset；未连接页面时 503；只监听 127.0.0.1 |
| AI 接口面板 | PASS：打开/复制提示词/连接网桥/断开/插入示例无控制台异常 |
| GitHub Actions | PASS：`test.yml` 在 push/PR 执行 Node 回归 + Playwright E2E |
| Playwright E2E | PASS：模板 26 图、mixed/payload/native C、9 手柄变换/360° 累计、AI API batch/undo/export、manifest 存在 |
| 1280×560 布局 | PASS，操作栏与弹窗无横向溢出 |
| 控制台未捕获异常 | 0（测试路径） |

## 4. 未覆盖 / 限制

- **真实 Web Serial 硬件**：本环境无裁判系统串口；已做编码→解码回环与逐字节流测试，未做真实波特率/断线/长时压力测试。
- **官方客户端实机**：生成 C 已通过 GCC 三后端，但未在官方客户端实机联调。
- **PWA / Tauri**：PWA manifest、service worker、离线缓存已接入并验证；Tauri / Electron 桌面打包尚未实现。
- **浏览器自动化**：Playwright Chromium E2E 已固化到 `tests/e2e.mjs` 并接入 GitHub Actions；交互式浏览器回归仍用于视觉/长流程检查。
- **共享公共库**：当前 `shared/index.json` 为空，索引/文件加载与清洗已用临时 fixture 验证。

## 5. 数据安全

- 工程主数据：`rmjitui.projects.v2`；写入前保留 `rmjitui.projects.v2.bak`。
- 旧版单工程 `rmjitui.project.v1` 自动迁移。
- 自动保存 400ms 防抖；状态栏显示最近保存时间。
- 导入默认新增工程，不覆盖当前设计。

## 6. 发布前建议

1. 在真实 RoboMaster 串口与官方客户端各做一次一屏 add/update/remove。
2. 用 1920×1080 再走一遍视觉审查。
3. 保持 `node tests/run.js` 与 `npm run test:e2e` 在每次发布前通过。
4. 共享组件库加入首条真实组件并验证 Pages 索引。


## 7. 上线验证

- GitHub 仓库：https://github.com/youyucat/RoboMaster-UI-Studio
- GitHub Pages：https://youyucat.github.io/RoboMaster-UI-Studio/
- Pages 已按 `main` 分支根目录构建成功（HTTP 200）；入口、CSS、JS、`shared/index.json`、介绍帖 docx 均可访问。
- 公开站点实际加载：标题正确、`Model`/`ProjectStore` 初始化、44 个预设、共享索引请求成功、控制台零未捕获异常。
