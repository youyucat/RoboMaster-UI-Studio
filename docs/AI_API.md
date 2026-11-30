# AI 设计接口（RMDesign API 1.0）

RoboMaster UI-Studio 0.0.1 暴露一套面向 AI 的设计接口。AI 可以读取当前工程、批量添加/修改图形、插入组件、旋转缩放、对齐、绑动态信号、校验协议，并导出 C / `.bin` / `.rmui` / JSON。

接口只操作当前浏览器里的设计工程，不读取本地文件、不执行外部代码，也不会自动发送串口数据。

---

## 推荐：MCP 工具（Agent 直接调用）

仓库已带 MCP 配置：

- ZCode：`.zcode/config.json`
- Claude Code / 兼容客户端：`.mcp.json`

打开本项目后，MCP 客户端会自动启动 `node tools/ai-mcp.js`。然后在网页顶栏 **AI → 连接 AI 网桥**（`ws://127.0.0.1:8770/ws`）。之后 Agent 直接看到这些工具：

| MCP 工具 | 作用 |
|---|---|
| `rmui_state` | 读取工程/帧/图形/选中/信号/校验 |
| `rmui_draw_line` | 画直线 |
| `rmui_draw_rect` | 画矩形 |
| `rmui_draw_circle` | 画正圆 |
| `rmui_draw_ellipse` | 画椭圆 |
| `rmui_draw_arc` | 画圆弧/椭圆弧 |
| `rmui_draw_text` | 写静态字符 |
| `rmui_draw_number` | 写整数/浮点数字 |
| `rmui_add_figure` | 添加任意高级图形对象 |
| `rmui_presets` / `rmui_insert_preset` | 查组件/插组件 |
| `rmui_update` / `rmui_delete` / `rmui_select` | 改/删/选 |
| `rmui_transform` / `rmui_align` | 旋转翻转缩放/对齐 |
| `rmui_batch` | 原子批量绘制，一步撤销 |
| `rmui_bind` / `rmui_signals` | 动态绑定/信号 |
| `rmui_validate` | 协议校验 |
| `rmui_export` | 导出 C/bin/rmui/json/png 到 `.ai-exports/` |
| `rmui_undo` / `rmui_redo` | 撤销/重做 |

MCP 客户端示例（ZCode 配置）：

```json
{
  "mcp": {
    "servers": {
      "rm-ui-studio": {
        "type": "stdio",
        "command": "node",
        "args": ["tools/ai-mcp.js"],
        "env": { "RMUI_MCP_PORT": "8770" }
      }
    }
  }
}
```

> 修改 MCP 配置后需要重启 Agent 会话；网页需要点一次「连接 AI 网桥」。

## 其他接入方式

### A. 页面内 API

打开设计器后，在控制台、Playwright、浏览器扩展或浏览器 AI 中直接调用：

```js
await RMDesign.state()
await RMDesign.add({ type: 'line', x: 100, y: 100, x2: 300, y2: 300, color: 'cyan', layer: 1 })
await RMDesign.preset('hp-bar', { x: 660, y: 940 })
await RMDesign.transform('selected', { type: 'rotate', deg: 90 })
```

### B. 本地 HTTP/WebSocket 网桥（给外部脚本）

MCP server 同时提供 HTTP 入口；项目根目录运行：

```bash
node tools/ai-mcp.js
# HTTP  http://127.0.0.1:8770/command
# WS    ws://127.0.0.1:8770/ws
# 状态  http://127.0.0.1:8770/status
```

外部程序即可：

```bash
curl -X POST http://127.0.0.1:8770/command \
  -H "Content-Type: application/json" \
  -d '{"command":"state"}'
```

网桥只监听 `127.0.0.1`，不会暴露到局域网。它只是把 HTTP 命令转发给已经打开的网页；没有网页连接时返回 503。独立 HTTP 桥 `tools/ai-bridge.js` 仍可用，但不能和 MCP server 同时占用 8770。

---

## 命令总览

| 命令 | 作用 |
|---|---|
| `state` | 读取工程、当前帧、图形、选中、统计、校验、信号 |
| `figures` | 只读取当前帧图形数组 |
| `add` | 添加一个/一组图形 |
| `update` | 修改目标图形字段 |
| `remove` | 删除目标图形 |
| `select` | 设置选中 |
| `presets` | 列出内置/工程/自定义/共享组件 |
| `preset` | 插入组件，可传参数 |
| `move` | 平移 |
| `transform` | 旋转 / 翻转 / 缩放 |
| `align` | 左/右/水平居中/顶/底/垂直居中 |
| `frame` | 切换帧 |
| `addFrame` | 新建帧 |
| `renameFrame` | 重命名帧 |
| `setMeta` | 工程署名 |
| `setRobot` | 机器人 ID |
| `signals` / `setSignals` | 读取/替换动态信号 |
| `bind` / `unbind` | 动态绑定/解绑 |
| `override` | 设置或清除信号固定值 |
| `validate` | 协议校验 |
| `export` | `json` / `rmui` / `bin` / `c` / `png` |
| `batch` | 批量命令，整批一步撤销 |
| `undo` / `redo` | 撤销/重做 |
| `describe` | 完整 JSON schema |

`GET http://127.0.0.1:8770/schema` 或 `RMDesign.describe()` 返回完整说明。

---

## 图形格式

```js
{
  type: 'line' | 'rect' | 'round' | 'ellipse' | 'arc' | 'text' | 'int' | 'float',
  x, y,             // 0~2047，原点左下，Y 向上
  x2, y2,           // line / rect
  r,                // round
  rx, ry,           // ellipse / arc
  a0, a1,           // arc，0°=12 点钟，顺时针
  fontSize,         // text / int / float
  text,             // text，≤30 字节 ASCII
  value,            // int / float，float 以 ×1000 存
  width,            // 1~30
  color,            // main / yellow / green / orange / purple / pink / cyan / black / white / #RRGGBB
  layer             // 0~9
}
```

名称由设计器自动分配（如 `A01`），同一层唯一。每层建议 ≤7 图，协议单包 ≤127B。

---

## 常用示例

### 查询

```js
const s = await RMDesign.state();
console.log(s.project, s.frame, s.selection, s.validation, s.stats);
```

### 添加一个图形

```js
await RMDesign.add({
  type: 'rect', x: 660, y: 940, x2: 1060, y2: 958,
  width: 2, color: 'cyan', layer: 1,
});
```

### 批量添加 + 一步撤销

```js
await RMDesign.batch([
  { command: 'add', args: { type: 'text', x: 660, y: 700, fontSize: 24, text: 'HEAT', color: 'orange', layer: 5 } },
  { command: 'add', args: { type: 'int', x: 800, y: 700, fontSize: 24, value: 42, color: 'orange', layer: 5 } },
]);
// 一次 Ctrl+Z / RMDesign.undo() 可整批撤销
```

### 插入组件

```js
await RMDesign.presets();                 // 查看 id / group / params
await RMDesign.preset('hp-bar', { x: 660, y: 940 });
await RMDesign.preset('crosshair', { x: 960, y: 540, size: 36 });
```

### 修改 / 删除 / 选中

```js
await RMDesign.update('A01', { color: 'green', x: 700 });
await RMDesign.select(['A01', 'A02']);
await RMDesign.remove('A01');
```

### 变换

```js
await RMDesign.transform('selected', { type: 'rotate', deg: 90 });
await RMDesign.transform('selected', { type: 'flip', axis: 'h' }); // h / v
await RMDesign.transform(['A01'], { type: 'scale', sx: 1.2, sy: 1.2 }); // 以包围盒中心
await RMDesign.align('selected', 'hcenter');
```

### 动态绑定

```js
await RMDesign.bind('A01', {
  signal: 'heat', effect: 'x2', min: 700, max: 1060,
});
await RMDesign.bind('A02', {
  signal: 'switch_1', effect: 'state', min: 0, max: 1,
  textMap: { 0: 'OFF', 1: 'ON' },
  colorMap: { 0: 'white', 1: 'green' },
});
```

### 校验与导出

```js
await RMDesign.validate();
const png = await RMDesign.export('png');       // dataUrl
const bin = await RMDesign.export('bin');       // base64 + 字节数
const c = await RMDesign.export('c', { mode: 'mixed', backend: 'raw' });
const files = c.files;                          // rm_ui.h/.c/... 
```

### HTTP 批处理

```bash
curl -X POST http://127.0.0.1:8770/command \
  -H "Content-Type: application/json" \
  -d '{"command":"batch","args":{"commands":[
    {"command":"add","args":{"type":"text","x":660,"y":700,"fontSize":24,"text":"HEAT","color":"orange","layer":5}},
    {"command":"add","args":{"type":"int","x":800,"y":700,"fontSize":24,"value":42,"color":"orange","layer":5}}
  ]}}'
```

---

## 事务与撤销

- 所有写命令都进同一撤销栈。
- `batch` 内的命令作为一批：成功只产生 **一步撤销**；任意一条失败会恢复工程和选中状态。
- `state` / `figures` / `presets` / `validate` / `export` 是只读命令。
- `undo` / `redo` 直接操作设计器历史。

---

## 给 AI 的提示词

```
你是 RoboMaster UI-Studio 的 AI 客户端 UI 设计师。
优先通过接口操作当前画布，不要凭空猜当前状态。
优先使用 MCP 工具 rmui_*；没有 MCP 时再用 RMDesign / HTTP。先调用 state 查看当前帧、图形、选中、信号和校验结果。
批量修改用 batch，整批只占一步撤销；先 state，再 batch，最后 state 复核。
坐标：1920×1080，原点左下，Y 向上；每层建议 ≤7 图；字符 ≤30B ASCII。
组件库优先用 preset：{id, params}。
可用命令：state, add, update, remove, select, preset, presets, move,
transform, align, frame, addFrame, setMeta, setRobot, signals, setSignals,
bind, unbind, validate, export, batch, undo, redo。
完整 schema：RMDesign.describe() 或 GET http://127.0.0.1:8770/schema。
不要删除已有图形，除非用户明确要求。
```

---

## 安全与边界

- 页面 API 只在当前页面上下文可用；网桥只监听 `127.0.0.1`。
- 网桥没有身份验证，任何本机程序都能调用。不需要时请停止网桥。
- 只修改设计工程，不执行任意 JS、不读取本地文件、不发送串口帧。
- AI 不应直接在未确认的情况下删除大量图形；建议先 `state`，批量写入用 `batch`。
- 0x0301 没有全局旋转字段：AI 调用 `transform` 后仍然是烘焙后的协议几何。
