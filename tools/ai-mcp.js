#!/usr/bin/env node
/* ============================================================
 * RM-JIT-UI / tools/ai-mcp.js —— MCP stdio + 页面设计网桥
 *
 * Agent 通过 MCP 调用：
 *   rmui_draw_line / rmui_draw_rect / rmui_draw_circle / ...
 *   rmui_insert_preset / rmui_transform / rmui_batch / rmui_export
 * 本进程同时监听 127.0.0.1:8770/ws，网页「AI → 连接 AI 网桥」后执行。
 *
 * MCP 客户端配置示例见 .zcode/config.json / .mcp.json。
 * 只监听 127.0.0.1，不访问网络。
 * ============================================================ */
'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const readline = require('node:readline');

const HOST = '127.0.0.1';
const ROOT = path.resolve(__dirname, '..');
const args = parseArgs(process.argv.slice(2));
const PORT = Number(process.env.RMUI_MCP_PORT || args.port || 8770);
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MCP_VERSION = '1.0.0';
const PAGE_TIMEOUT = Math.max(3000, Number(args.timeout || 20000));

let pageClient = null;
let pageInfo = null;
let commandSeq = 0;
const pending = new Map();
const startedAt = Date.now();

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) out[key] = true;
    else { out[key] = next; i++; }
  }
  return out;
}
function log(...parts) {
  // MCP stdio: stdout 只能放 JSON-RPC，日志必须走 stderr
  console.error('[rmui-mcp]', ...parts);
}
function reply(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

/* ---------- 页面 WebSocket / HTTP 网桥 ---------- */
function wsFrame(data, opcode = 0x1) {
  const len = data.length;
  let head;
  if (len < 126) { head = Buffer.from([0x80 | opcode, len]); }
  else if (len < 65536) {
    head = Buffer.alloc(4); head[0] = 0x80 | opcode; head[1] = 126; head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.alloc(10); head[0] = 0x80 | opcode; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([head, data]);
}
function wsSend(client, obj) {
  if (!client || !client.socket.writable) return false;
  client.socket.write(wsFrame(Buffer.from(JSON.stringify(obj), 'utf8'), 1));
  return true;
}
function parseWs(client) {
  let buf = client.buf;
  while (buf.length >= 2) {
    const b0 = buf[0], b1 = buf[1];
    const fin = !!(b0 & 0x80), opcode = b0 & 0x0f, masked = !!(b1 & 0x80);
    let len = b1 & 0x7f, off = 2;
    if (len === 126) {
      if (buf.length < 4) break;
      len = buf.readUInt16BE(2); off = 4;
    } else if (len === 127) {
      if (buf.length < 10) break;
      const big = buf.readBigUInt64BE(2);
      if (big > 32n * 1024n * 1024n) { client.socket.destroy(); return; }
      len = Number(big); off = 10;
    }
    const maskLen = masked ? 4 : 0;
    if (buf.length < off + maskLen + len) break;
    let payload = Buffer.from(buf.subarray(off + maskLen, off + maskLen + len));
    if (masked) {
      const mask = buf.subarray(off, off + 4);
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
    }
    buf = buf.subarray(off + maskLen + len);
    client.buf = buf;
    if (opcode === 0x8) { client.socket.end(); return; }
    if (opcode === 0x9) { client.socket.write(wsFrame(payload, 0xA)); continue; }
    if (opcode === 0xA) continue;
    if (!fin) { client.frag = client.frag ? Buffer.concat([client.frag, payload]) : payload; continue; }
    if (client.frag) { payload = Buffer.concat([client.frag, payload]); client.frag = null; }
    if (opcode === 0x1) handlePageText(client, payload.toString('utf8'));
  }
}
function handlePageText(client, text) {
  let msg;
  try { msg = JSON.parse(text); } catch (_) { return; }
  if (msg.type === 'hello') {
    pageClient = client;
    pageInfo = { page: msg.page || '', version: msg.version || '', project: msg.project || '', at: Date.now() };
    log(`页面已连接 · ${pageInfo.page} v${pageInfo.version} · ${pageInfo.project || '未命名工程'}`);
    return;
  }
  if (msg.type === 'ping') { wsSend(client, { type: 'pong' }); return; }
  if (msg.type === 'pong') return;
  if (msg.type === 'result' && msg.id && pending.has(msg.id)) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new Error(msg.error || '页面返回错误'));
  }
}
function callPage(command, commandArgs) {
  if (!pageClient || pageClient.socket.destroyed) {
    return Promise.reject(new Error('网页未连接 MCP 网桥。请打开 RM-JIT-UI 顶栏「AI」→「连接 AI 网桥」（ws://127.0.0.1:' + PORT + '/ws）'));
  }
  const id = 'm' + (++commandSeq);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`页面执行超时 ${PAGE_TIMEOUT}ms`));
    }, PAGE_TIMEOUT);
    pending.set(id, { resolve, reject, timer });
    if (!wsSend(pageClient, { id, command, args: commandArgs || {} })) {
      clearTimeout(timer); pending.delete(id);
      reject(new Error('网页连接已断开'));
    }
  });
}
function json(res, code, body) {
  const text = JSON.stringify(body);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Access-Control-Allow-Origin': '*',
  });
  res.end(text);
}
function readHttpBody(req) {
  return new Promise((resolve, reject) => {
    let body = '', size = 0;
    req.setEncoding('utf8');
    req.on('data', c => {
      size += Buffer.byteLength(c);
      if (size > 1024 * 1024) { reject(new Error('body too large')); req.destroy(); return; }
      body += c;
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}
const bridgeServer = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    return res.end();
  }
  const url = new URL(req.url || '/', `http://${HOST}`);
  try {
    if (req.method === 'GET' && url.pathname === '/status') {
      return json(res, 200, { ok: true, pageConnected: !!pageClient, page: pageInfo, pending: pending.size, uptimeSec: Math.round((Date.now() - startedAt) / 1000), version: MCP_VERSION });
    }
    if (req.method === 'GET' && url.pathname === '/schema') {
      try { return json(res, 200, { ok: true, result: await callPage('describe', {}) }); }
      catch (e) { return json(res, 503, { ok: false, error: e.message }); }
    }
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/help')) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(`RM-JIT-UI MCP bridge\nPOST /command {"command":"state"}\nWS /ws\nMCP tools: rmui_state, rmui_draw_line, rmui_draw_rect, rmui_insert_preset, rmui_batch, ...\n`);
    }
    if (req.method === 'POST' && (url.pathname === '/command' || url.pathname === '/')) {
      const raw = await readHttpBody(req);
      let body;
      try { body = JSON.parse(raw || '{}'); } catch (_) { return json(res, 400, { ok: false, error: 'invalid JSON' }); }
      const command = body.command || body.op || (Array.isArray(body.commands) ? 'batch' : '');
      if (!command) return json(res, 400, { ok: false, error: 'missing command' });
      const commandArgs = body.args || body.params || (Array.isArray(body.commands) ? { commands: body.commands } : body);
      try { return json(res, 200, { ok: true, result: await callPage(command, commandArgs) }); }
      catch (e) { return json(res, 503, { ok: false, error: e.message }); }
    }
    json(res, 404, { ok: false, error: 'not found' });
  } catch (e) {
    json(res, 500, { ok: false, error: e.message });
  }
});
bridgeServer.on('upgrade', (req, socket) => {
  const url = new URL(req.url || '/', `http://${HOST}`);
  if (url.pathname !== '/ws') { socket.destroy(); return; }
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);
  const client = { socket, buf: Buffer.alloc(0), frag: null };
  pageClient = client;
  socket.on('data', c => { client.buf = Buffer.concat([client.buf, c]); parseWs(client); });
  socket.on('close', () => {
    if (pageClient === client) { pageClient = null; pageInfo = null; }
    for (const [id, p] of pending) { clearTimeout(p.timer); p.reject(new Error('页面连接已断开')); pending.delete(id); }
    log('页面已断开');
  });
  socket.on('error', () => {});
});
bridgeServer.on('error', err => log('网桥端口错误:', err.message));
bridgeServer.listen(PORT, HOST, () => {
  log(`MCP 网桥 ${HOST}:${PORT} · ws://${HOST}:${PORT}/ws`);
});

/* ---------- MCP 工具定义 ---------- */
const COLOR = { type: 'string', description: 'main / yellow / green / orange / purple / pink / cyan / black / white / #RRGGBB' };
const LAYER = { type: 'integer', minimum: 0, maximum: 9, description: '图层 0~9' };
const WIDTH = { type: 'integer', minimum: 1, maximum: 30, description: '线宽 1~30' };
const TARGET = { description: '图形名、名称数组、"selected"（默认）或 "all"', anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] };
const POS = { type: 'integer', minimum: 0, maximum: 2047 };

const TOOLS = [
  {
    name: 'rmui_state',
    description: '读取当前工程、帧、全部图形、选中、信号、校验与带宽统计。设计前先调用它。',
    inputSchema: { type: 'object', properties: { figures: { type: 'boolean', description: 'false 时省略图形数组' } } },
  },
  {
    name: 'rmui_draw_line', description: '在当前帧画直线。坐标原点左下，1920×1080。',
    inputSchema: { type: 'object', properties: { x: POS, y: POS, x2: POS, y2: POS, color: COLOR, width: WIDTH, layer: LAYER }, required: ['x', 'y', 'x2', 'y2'] },
  },
  {
    name: 'rmui_draw_rect', description: '画空心矩形。',
    inputSchema: { type: 'object', properties: { x: POS, y: POS, x2: POS, y2: POS, color: COLOR, width: WIDTH, layer: LAYER }, required: ['x', 'y', 'x2', 'y2'] },
  },
  {
    name: 'rmui_draw_circle', description: '画正圆。',
    inputSchema: { type: 'object', properties: { x: POS, y: POS, r: { type: 'integer', minimum: 1, maximum: 1023 }, color: COLOR, width: WIDTH, layer: LAYER }, required: ['x', 'y', 'r'] },
  },
  {
    name: 'rmui_draw_ellipse', description: '画空心椭圆。',
    inputSchema: { type: 'object', properties: { x: POS, y: POS, rx: { type: 'integer', minimum: 1, maximum: 2047 }, ry: { type: 'integer', minimum: 1, maximum: 2047 }, color: COLOR, width: WIDTH, layer: LAYER }, required: ['x', 'y', 'rx', 'ry'] },
  },
  {
    name: 'rmui_draw_arc', description: '画圆弧/椭圆弧。角度 0°=12 点钟，顺时针。',
    inputSchema: { type: 'object', properties: { x: POS, y: POS, rx: { type: 'integer', minimum: 1, maximum: 2047 }, ry: { type: 'integer', minimum: 1, maximum: 2047 }, a0: { type: 'integer', minimum: 0, maximum: 359 }, a1: { type: 'integer', minimum: 0, maximum: 359 }, color: COLOR, width: WIDTH, layer: LAYER }, required: ['x', 'y', 'rx', 'ry', 'a0', 'a1'] },
  },
  {
    name: 'rmui_draw_text', description: '写字符对象（≤30B ASCII）。静态标签用这个。',
    inputSchema: { type: 'object', properties: { x: POS, y: POS, text: { type: 'string', maxLength: 30 }, fontSize: { type: 'integer', minimum: 1, maximum: 511 }, color: COLOR, layer: LAYER }, required: ['x', 'y', 'text'] },
  },
  {
    name: 'rmui_draw_number', description: '画整数或浮点数字对象；float=true 时按 3 位小数显示。',
    inputSchema: { type: 'object', properties: { x: POS, y: POS, value: { type: 'number' }, float: { type: 'boolean' }, fontSize: { type: 'integer', minimum: 1, maximum: 511 }, color: COLOR, layer: LAYER }, required: ['x', 'y', 'value'] },
  },
  {
    name: 'rmui_add_figure', description: '添加任意 0x0301 图形对象（高级）；figure 字段与 API 文档一致。',
    inputSchema: { type: 'object', properties: { figure: { type: 'object', description: 'line/rect/round/ellipse/arc/text/int/float 对象' } }, required: ['figure'] },
  },
  {
    name: 'rmui_insert_preset', description: '插入组件预设，例如 hp-bar / power-bar / heat-bar / crosshair。先 rmui_presets 查看 id 和参数。',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, params: { type: 'object' }, select: { type: 'boolean' } }, required: ['id'] },
  },
  {
    name: 'rmui_presets', description: '列出全部内置/工程/自定义/共享组件及默认参数。', inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'rmui_update', description: '修改图形属性（颜色、坐标、文本、图层等）。',
    inputSchema: { type: 'object', properties: { target: TARGET, patch: { type: 'object', description: '要修改的字段，如 {color:"green",x:700}' } }, required: ['target', 'patch'] },
  },
  {
    name: 'rmui_delete', description: '删除图形。谨慎使用，删除前先确认用户意图。',
    inputSchema: { type: 'object', properties: { target: TARGET }, required: ['target'] },
  },
  {
    name: 'rmui_select', description: '选中图形，供后续变换使用。',
    inputSchema: { type: 'object', properties: { target: TARGET }, required: ['target'] },
  },
  {
    name: 'rmui_transform', description: '旋转/翻转/缩放目标图形。rotate 角度可 360°；flip 轴 h/v；scale 以包围盒中心缩放。',
    inputSchema: { type: 'object', properties: {
      target: TARGET,
      operation: { type: 'string', enum: ['rotate', 'flip', 'scale'] },
      degrees: { type: 'number' },
      axis: { type: 'string', enum: ['h', 'v'] },
      sx: { type: 'number' }, sy: { type: 'number' },
    }, required: ['operation'] },
  },
  {
    name: 'rmui_align', description: '对齐选中/指定图形。',
    inputSchema: { type: 'object', properties: { target: TARGET, mode: { type: 'string', enum: ['left', 'right', 'hcenter', 'top', 'bottom', 'vcenter'] } }, required: ['mode'] },
  },
  {
    name: 'rmui_batch', description: '原子批量命令：数组每项 {command,args}。整批只占一步撤销，适合同一界面的多个图形。',
    inputSchema: { type: 'object', properties: { commands: { type: 'array', items: { type: 'object' } } }, required: ['commands'] },
  },
  {
    name: 'rmui_validate', description: '运行 0x0301 协议校验，返回错误/警告、包数、字节、预算。', inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'rmui_signals', description: '读取工程动态信号。', inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'rmui_bind', description: '给图形绑定动态信号。effect: x/y/x2/y2/r/rx/ry/a0/a1/width/fontSize/text/state/color。',
    inputSchema: { type: 'object', properties: {
      target: TARGET, signal: { type: 'string' }, effect: { type: 'string' },
      min: { type: 'number' }, max: { type: 'number' }, decimals: { type: 'integer', minimum: 0, maximum: 3 },
      textMap: { type: 'object' }, colorMap: { type: 'object' },
    }, required: ['target', 'effect'] },
  },
  {
    name: 'rmui_export', description: '导出工程并写入 .ai-exports/：C 代码 / bin / rmui / json / png。返回文件路径。',
    inputSchema: { type: 'object', properties: {
      format: { type: 'string', enum: ['c', 'bin', 'rmui', 'json', 'png'] },
      mode: { type: 'string', enum: ['mixed', 'static', 'dynamic'] },
      backend: { type: 'string', enum: ['raw', 'payload', 'native'] },
    }, required: ['format'] },
  },
  { name: 'rmui_undo', description: '撤销上一步设计。', inputSchema: { type: 'object', properties: {} } },
  { name: 'rmui_redo', description: '重做。', inputSchema: { type: 'object', properties: {} } },
];

const toolMap = new Map(TOOLS.map(t => [t.name, t]));

/* ---------- 工具调用 ---------- */
async function writeExport(format, result, opts) {
  const dir = path.join(ROOT, '.ai-exports', 'run-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await fs.mkdir(dir, { recursive: true });
  const files = [];
  const write = async (name, data) => {
    const p = path.join(dir, path.basename(name));
    await fs.writeFile(p, data);
    files.push({ path: p, bytes: Buffer.byteLength(data) });
  };
  if (format === 'c') {
    for (const name of Object.keys(result.files || {})) await write(name, result.files[name]);
  } else if (format === 'png') {
    const b64 = String(result.dataUrl || '').replace(/^data:image\/png;base64,/, '');
    await write('ui.png', Buffer.from(b64, 'base64'));
  } else if (format === 'bin') {
    await write('ui.bin', Buffer.from(String(result.base64 || ''), 'base64'));
  } else {
    await write(format === 'rmui' ? 'project.rmui' : 'project.json', JSON.stringify(result.data, null, 2));
  }
  return { dir, files, format, mode: opts.mode || '', backend: opts.backend || '' };
}
async function callTool(name, input) {
  const a = input || {};
  switch (name) {
    case 'rmui_state': return callPage('state', { figures: a.figures !== false });
    case 'rmui_presets': return callPage('presets', {});
    case 'rmui_signals': return callPage('signals', {});
    case 'rmui_validate': return callPage('validate', {});
    case 'rmui_undo': return callPage('undo', {});
    case 'rmui_redo': return callPage('redo', {});
    case 'rmui_select': return callPage('select', { target: a.target });
    case 'rmui_delete': return callPage('remove', { target: a.target });
    case 'rmui_update': return callPage('update', { target: a.target, patch: a.patch });
    case 'rmui_draw_line': return callPage('add', { figure: { type: 'line', x: a.x, y: a.y, x2: a.x2, y2: a.y2, color: a.color, width: a.width, layer: a.layer } });
    case 'rmui_draw_rect': return callPage('add', { figure: { type: 'rect', x: a.x, y: a.y, x2: a.x2, y2: a.y2, color: a.color, width: a.width, layer: a.layer } });
    case 'rmui_draw_circle': return callPage('add', { figure: { type: 'round', x: a.x, y: a.y, r: a.r, color: a.color, width: a.width, layer: a.layer } });
    case 'rmui_draw_ellipse': return callPage('add', { figure: { type: 'ellipse', x: a.x, y: a.y, rx: a.rx, ry: a.ry, color: a.color, width: a.width, layer: a.layer } });
    case 'rmui_draw_arc': return callPage('add', { figure: { type: 'arc', x: a.x, y: a.y, rx: a.rx, ry: a.ry, a0: a.a0, a1: a.a1, color: a.color, width: a.width, layer: a.layer } });
    case 'rmui_draw_text': return callPage('add', { figure: { type: 'text', x: a.x, y: a.y, text: a.text, fontSize: a.fontSize, color: a.color, width: 2, layer: a.layer } });
    case 'rmui_draw_number': return callPage('add', { figure: { type: a.float ? 'float' : 'int', x: a.x, y: a.y, value: a.value, fontSize: a.fontSize, color: a.color, width: 2, layer: a.layer } });
    case 'rmui_add_figure': return callPage('add', { figure: a.figure });
    case 'rmui_insert_preset': return callPage('preset', { id: a.id, params: a.params || {}, select: a.select !== false });
    case 'rmui_transform':
      if (a.operation === 'rotate') return callPage('transform', { target: a.target, op: { type: 'rotate', deg: a.degrees || 0 } });
      if (a.operation === 'flip') return callPage('transform', { target: a.target, op: { type: 'flip', axis: a.axis || 'h' } });
      if (a.operation === 'scale') return callPage('transform', { target: a.target, op: { type: 'scale', sx: a.sx === undefined ? 1 : a.sx, sy: a.sy === undefined ? a.sx : a.sy } });
      throw new Error('operation 必须是 rotate/flip/scale');
    case 'rmui_align': return callPage('align', { target: a.target, mode: a.mode });
    case 'rmui_batch': return callPage('batch', { commands: a.commands || [] });
    case 'rmui_bind': {
      const opt = { signal: a.signal, effect: a.effect, min: a.min, max: a.max, decimals: a.decimals, textMap: a.textMap, colorMap: a.colorMap };
      for (const k of Object.keys(opt)) if (opt[k] === undefined) delete opt[k];
      return callPage('bind', { target: a.target, options: opt });
    }
    case 'rmui_export': {
      const opts = { format: a.format, mode: a.mode, backend: a.backend };
      for (const k of Object.keys(opts)) if (opts[k] === undefined) delete opts[k];
      const result = await callPage('export', opts);
      return writeExport(a.format, result, opts);
    }
    default: throw new Error('未知工具: ' + name);
  }
}
function asContent(result) {
  const text = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
  return { content: [{ type: 'text', text }] };
}
function asError(err) {
  return { content: [{ type: 'text', text: '错误: ' + (err && err.message || String(err)) }], isError: true };
}

/* ---------- MCP stdio JSON-RPC ---------- */
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async line => {
  line = line.trim();
  if (!line) return;
  let msg;
  try { msg = JSON.parse(line); }
  catch (e) { return reply({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
  if (!msg || msg.jsonrpc !== '2.0') return;
  const hasId = Object.prototype.hasOwnProperty.call(msg, 'id');
  if (msg.method === 'initialize') {
    const pv = msg.params && msg.params.protocolVersion ? msg.params.protocolVersion : '2024-11-05';
    return reply({
      jsonrpc: '2.0', id: msg.id,
      result: {
        protocolVersion: pv,
        capabilities: { tools: {} },
        serverInfo: { name: 'rm-ui-studio', version: MCP_VERSION },
      },
    });
  }
  if (msg.method === 'notifications/initialized' || msg.method === 'initialized') return;
  if (msg.method === 'ping') { if (hasId) reply({ jsonrpc: '2.0', id: msg.id, result: {} }); return; }
  if (msg.method === 'tools/list') {
    return reply({ jsonrpc: '2.0', id: msg.id, result: { tools: TOOLS } });
  }
  if (msg.method === 'tools/call') {
    const params = msg.params || {};
    const name = params.name;
    if (!toolMap.has(name)) return reply({ jsonrpc: '2.0', id: msg.id, result: asError(new Error('未知工具: ' + name)) });
    try {
      const result = await callTool(name, params.arguments || {});
      return reply({ jsonrpc: '2.0', id: msg.id, result: asContent(result) });
    } catch (e) {
      return reply({ jsonrpc: '2.0', id: msg.id, result: asError(e) });
    }
  }
  if (hasId) reply({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found: ' + msg.method } });
});
rl.on('close', () => {
  log('stdin 关闭，退出');
  bridgeServer.close();
  process.exit(0);
});
process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));

log(`MCP server ready · ${TOOLS.length} tools · bridge ${HOST}:${PORT}`);
