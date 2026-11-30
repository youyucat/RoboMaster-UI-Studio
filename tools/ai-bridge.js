#!/usr/bin/env node
/* ============================================================
 * RM-JIT-UI / tools/ai-bridge.js —— AI 设计接口本地网桥
 *
 * 浏览器仿真器 --WebSocket--> 本桥 <--HTTP-- AI / 脚本
 *
 * 启动:
 *   node tools/ai-bridge.js
 *   node tools/ai-bridge.js --port 8770
 *
 * 调用:
 *   curl -X POST http://127.0.0.1:8770/command \
 *        -H "Content-Type: application/json" \
 *        -d '{"command":"state"}'
 *
 * 只监听 127.0.0.1；页面需在顶栏「AI」面板里连接。
 * ============================================================ */
'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const os = require('node:os');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const HOST = '127.0.0.1';
const args = parseArgs(process.argv.slice(2));
const PORT = Number(args.port || 8770);
const TIMEOUT = Math.max(2000, Number(args.timeout || 20000));
const MAX_BODY = 1024 * 1024;

let pageClient = null;
let pageInfo = null;
let seq = 0;
let startedAt = Date.now();
const pending = new Map();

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
  const t = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  console.log(`[${t}]`, ...parts);
}
function json(res, code, body) {
  const text = JSON.stringify(body);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
}

/* ---------- WebSocket ---------- */
function wsFrame(data, opcode = 0x1) {
  const len = data.length;
  let head;
  if (len < 126) {
    head = Buffer.alloc(2);
    head[0] = 0x80 | opcode;
    head[1] = len;
  } else if (len < 65536) {
    head = Buffer.alloc(4);
    head[0] = 0x80 | opcode;
    head[1] = 126;
    head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x80 | opcode;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([head, data]);
}
function wsSend(client, data) {
  if (!client || !client.socket.writable) return false;
  client.socket.write(wsFrame(Buffer.from(JSON.stringify(data), 'utf8'), 0x1));
  return true;
}
function parseWs(client) {
  let buf = client.buf;
  while (buf.length >= 2) {
    const b0 = buf[0], b1 = buf[1];
    const fin = !!(b0 & 0x80);
    const opcode = b0 & 0x0f;
    const masked = !!(b1 & 0x80);
    let len = b1 & 0x7f;
    let off = 2;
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
    if (!fin) {
      client.frag = client.frag ? Buffer.concat([client.frag, payload]) : payload;
      continue;
    }
    if (client.frag) { payload = Buffer.concat([client.frag, payload]); client.frag = null; }
    if (opcode === 0x1) handleWsText(client, payload.toString('utf8'));
  }
}
function handleWsText(client, text) {
  let msg;
  try { msg = JSON.parse(text); } catch (_) { return; }
  if (msg.type === 'hello') {
    pageClient = client;
    pageInfo = { page: msg.page || '', version: msg.version || '', project: msg.project || '', at: Date.now() };
    log(`页面已连接: ${pageInfo.page} v${pageInfo.version} · ${pageInfo.project || '未命名工程'}`);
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

function sendCommand(command, commandArgs) {
  if (!pageClient || pageClient.socket.destroyed) {
    return Promise.reject(Object.assign(new Error('浏览器页面尚未连接 AI 网桥；打开顶栏「AI」→ 连接 AI 网桥'), { status: 503 }));
  }
  const id = 'c' + (++seq);
  const payload = { id, command, args: commandArgs || {} };
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(Object.assign(new Error(`命令超时 ${TIMEOUT}ms: ${command}`), { status: 504 }));
    }, TIMEOUT);
    pending.set(id, { resolve, reject, timer });
    if (!wsSend(pageClient, payload)) {
      clearTimeout(timer);
      pending.delete(id);
      reject(Object.assign(new Error('页面连接已断开'), { status: 503 }));
    }
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    let size = 0;
    req.setEncoding('utf8');
    req.on('data', chunk => {
      size += Buffer.byteLength(chunk);
      if (size > MAX_BODY) { reject(new Error('请求体过大 (max 1MB)')); req.destroy(); return; }
      body += chunk;
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}
function commandFromBody(body) {
  if (!body || typeof body !== 'object') throw new Error('JSON 必须是对象');
  if (Array.isArray(body.commands)) return { command: 'batch', args: { commands: body.commands } };
  const command = body.command || body.op || body.action;
  if (!command) throw new Error('缺少 command / op');
  return { command, args: body.args || body.params || body };
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  const url = new URL(req.url || '/', `http://${HOST}`);
  try {
    if (req.method === 'GET' && url.pathname === '/status') {
      return json(res, 200, {
        ok: true,
        pageConnected: !!pageClient,
        page: pageInfo,
        pending: pending.size,
        uptimeSec: Math.round((Date.now() - startedAt) / 1000),
        version: '1.0.0',
      });
    }
    if (req.method === 'GET' && url.pathname === '/schema') {
      const result = await sendCommand('describe', {});
      return json(res, 200, { ok: true, result });
    }
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/help')) {
      const text = [
        'RM-JIT-UI AI bridge',
        `POST http://${HOST}:${PORT}/command`,
        '  {"command":"state"}',
        '  {"command":"add","args":{"type":"line","x":100,"y":100,"x2":300,"y2":300}}',
        '  {"command":"batch","args":{"commands":[...]}}',
        'GET  /status',
        'GET  /schema',
        'WS   /ws  (browser design page)',
      ].join('\n');
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(text);
    }
    if (req.method === 'POST' && (url.pathname === '/command' || url.pathname === '/')) {
      const raw = await readBody(req);
      let body;
      try { body = JSON.parse(raw || '{}'); }
      catch (_) { return json(res, 400, { ok: false, error: '非法 JSON' }); }
      let cmd;
      try { cmd = commandFromBody(body); }
      catch (err) { return json(res, 400, { ok: false, error: err.message }); }
      try {
        const result = await sendCommand(cmd.command, cmd.args);
        return json(res, 200, { ok: true, result });
      } catch (err) {
        return json(res, err.status || 500, { ok: false, error: err.message });
      }
    }
    json(res, 404, { ok: false, error: 'not found' });
  } catch (err) {
    json(res, 500, { ok: false, error: err.message });
  }
});

server.on('upgrade', (req, socket) => {
  const url = new URL(req.url || '/', `http://${HOST}`);
  if (url.pathname !== '/ws') { socket.destroy(); return; }
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  socket.setNoDelay(true);
  const client = { socket, buf: Buffer.alloc(0), frag: null };
  pageClient = client;
  log('WebSocket 页面已连接，等待 hello…');
  socket.on('data', chunk => {
    client.buf = Buffer.concat([client.buf, chunk]);
    parseWs(client);
  });
  socket.on('close', () => {
    if (pageClient === client) { pageClient = null; pageInfo = null; }
    for (const [id, p] of pending) {
      clearTimeout(p.timer);
      p.reject(new Error('页面连接已断开'));
      pending.delete(id);
    }
    log('页面已断开');
  });
  socket.on('error', () => {});
});

server.listen(PORT, HOST, () => {
  const ips = Object.values(os.networkInterfaces()).flat()
    .filter(x => x && x.family === 'IPv4' && !x.internal).map(x => x.address);
  log(`AI 设计网桥已启动 · 仅监听 ${HOST}`);
  log(`HTTP  http://${HOST}:${PORT}/command`);
  log(`WS    ws://${HOST}:${PORT}/ws`);
  log(`状态  http://${HOST}:${PORT}/status`);
  if (ips.length) log(`其他网卡（不会监听）: ${ips.join(', ')}`);
  log('在仿真器顶栏「AI」→「连接 AI 网桥」');
});
