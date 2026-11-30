#!/usr/bin/env node
/* ============================================================
 * RM-JIT-UI / tools/vserial-bridge.js —— 虚拟串口网桥
 *
 * 不接硬件也能把 0x0301 字节送进仿真器：
 *   测试程序 --TCP--> 127.0.0.1:8766 --> 本桥 --WebSocket--> 浏览器仿真器
 *   浏览器仿真器 --WebSocket--> 本桥 --TCP/COM--> 测试程序
 *
 * 可选：--com COM5 把 com0com 虚拟串口对的一端接进来（需 npm i serialport）。
 * 只监听 127.0.0.1，不暴露到局域网。
 * ============================================================ */
'use strict';
const http = require('node:http');
const net = require('node:net');
const crypto = require('node:crypto');
const os = require('node:os');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const HOST = '127.0.0.1';
const args = parseArgs(process.argv.slice(2));
const WS_PORT = Number(args.ws || args['ws-port'] || 8765);
const TCP_PORT = Number(args.tcp || args['tcp-port'] || 8766);
const COM_PATH = args.com || '';
const COM_BAUD = Number(args.baud || 115200);

const wsClients = new Set();
const tcpClients = new Set();
let comPort = null;
let rxBytes = 0;
let txBytes = 0;
let rxPackets = 0;
let startedAt = Date.now();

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

function hexHead(buf, n = 16) {
  return Array.from(buf.subarray(0, Math.min(n, buf.length)))
    .map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
}

/* ---------- WebSocket 帧 ---------- */
function wsFrame(data, opcode = 0x2) {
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
      len = buf.readUInt16BE(2);
      off = 4;
    } else if (len === 127) {
      if (buf.length < 10) break;
      const big = buf.readBigUInt64BE(2);
      if (big > 16n * 1024n * 1024n) { client.socket.destroy(); return; }
      len = Number(big);
      off = 10;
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
    if (client.frag) {
      payload = Buffer.concat([client.frag, payload]);
      client.frag = null;
    }
    if (opcode === 0x1) {
      handleTextCommand(payload.toString('utf8'), client);
    } else if (opcode === 0x2) {
      receive(payload, client, 'ws');
    }
  }
}

function handleTextCommand(text, client) {
  const s = String(text || '').trim();
  if (!s) return;
  if (s === 'ping') { client.socket.write(wsFrame(Buffer.from('pong'), 0x1)); return; }
  const m = s.match(/^(?:hex:)?\s*((?:0x)?[0-9a-fA-F]{2}(?:[\s,:-]*(?:0x)?[0-9a-fA-F]{2})*)$/);
  if (m) {
    const data = parseHex(m[1]);
    if (data) receive(data, client, 'ws');
  }
}

function parseHex(text) {
  const clean = String(text || '')
    .replace(/0x/gi, '')
    .replace(/[\s,:-]+/g, '');
  if (!clean || clean.length % 2 || /[^0-9a-f]/i.test(clean)) return null;
  const out = Buffer.alloc(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/* ---------- 数据广播 ---------- */
function receive(data, from, source) {
  if (!data || !data.length) return;
  rxBytes += data.length;
  rxPackets++;
  if (source !== 'com') log(`RX ${source} ${data.length}B · ${hexHead(data)}`);
  broadcast(data, from);
}

function broadcast(data, from) {
  for (const c of wsClients) {
    if (c === from || !c.socket.writable) continue;
    c.socket.write(wsFrame(data));
    txBytes += data.length;
  }
  for (const s of tcpClients) {
    if (s === from || !s.writable) continue;
    s.write(data);
    txBytes += data.length;
  }
  if (comPort && comPort.isOpen && from !== 'com') {
    try { comPort.write(data); txBytes += data.length; } catch (e) { log('COM 写入失败:', e.message); }
  }
}

/* ---------- HTTP / WebSocket 服务 ---------- */
const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  const url = new URL(req.url || '/', `http://${HOST}`);
  if (url.pathname === '/status') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      ok: true,
      wsClients: wsClients.size,
      tcpClients: tcpClients.size,
      com: comPort && comPort.isOpen ? COM_PATH : '',
      rxBytes, txBytes, rxPackets,
      uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    }, null, 2));
    return;
  }

  if (url.pathname === '/send') {
    if (req.method === 'GET') {
      const data = parseHex(url.searchParams.get('hex') || '');
      if (!data) { res.writeHead(400); res.end('bad hex'); return; }
      receive(data, null, 'http');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, bytes: data.length }));
      return;
    }
    if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      let body = Buffer.concat(chunks);
      const type = String(req.headers['content-type'] || '');
      if (type.includes('application/json')) {
        try {
          const obj = JSON.parse(body.toString('utf8'));
          if (obj && typeof obj.hex === 'string') body = parseHex(obj.hex);
          else if (obj && typeof obj.text === 'string') body = Buffer.from(obj.text, 'utf8');
        } catch (_) { body = null; }
      } else if (type.startsWith('text/')) {
        body = parseHex(body.toString('utf8')) || Buffer.from(body.toString('utf8'), 'utf8');
      }
      if (!body || !body.length) { res.writeHead(400); res.end('empty or bad body'); return; }
      receive(body, null, 'http');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, bytes: body.length }));
    });
    return;
  }

  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><meta charset="utf-8"><title>RM-JIT-UI 虚拟串口桥</title>
<body style="font:14px/1.7 system-ui;background:#111;color:#ddd;padding:24px">
<h2>RM-JIT-UI 虚拟串口桥</h2>
<p>仿真器 WebSocket：<code>ws://${HOST}:${WS_PORT}/ws</code></p>
<p>测试程序 TCP：<code>${HOST}:${TCP_PORT}</code></p>
<p>HTTP 注入：<code>POST /send</code>（raw / text hex / JSON {"hex":"A5..."}）</p>
<p>状态：<a href="/status" style="color:#6cf">/status</a></p>
<p>连接数：WS ${wsClients.size} · TCP ${tcpClients.size}${comPort && comPort.isOpen ? ' · COM ' + COM_PATH : ''}</p>
</body>`);
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key || String(req.headers.upgrade || '').toLowerCase() !== 'websocket') {
    socket.destroy();
    return;
  }
  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write([
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '', '',
  ].join('\r\n'));
  socket.setNoDelay(true);
  const client = { socket, buf: Buffer.alloc(0), frag: null };
  wsClients.add(client);
  log(`[ws] 仿真器已连接 · 当前 ${wsClients.size}`);
  socket.on('data', chunk => {
    client.buf = Buffer.concat([client.buf, chunk]);
    parseWs(client);
  });
  socket.on('close', () => {
    wsClients.delete(client);
    log(`[ws] 仿真器已断开 · 当前 ${wsClients.size}`);
  });
  socket.on('error', e => log('[ws] 连接异常:', e.message));
});

/* ---------- TCP ---------- */
const tcpServer = net.createServer(sock => {
  tcpClients.add(sock);
  sock.setNoDelay(true);
  log(`[tcp] 测试程序已连接 ${sock.remoteAddress}:${sock.remotePort} · 当前 ${tcpClients.size}`);
  sock.on('data', data => receive(data, sock, 'tcp'));
  sock.on('close', () => {
    tcpClients.delete(sock);
    log(`[tcp] 测试程序已断开 · 当前 ${tcpClients.size}`);
  });
  sock.on('error', e => log('[tcp] 连接异常:', e.message));
});

/* ---------- 可选：COM 虚拟串口对 ---------- */
function initCom() {
  if (!COM_PATH) return;
  let SerialPort;
  try { ({ SerialPort } = require('serialport')); }
  catch (_) {
    log('未安装 serialport，--com 已跳过。需要 COM 模式时在 tools 目录执行：npm install');
    return;
  }
  try {
    comPort = new SerialPort({ path: COM_PATH, baudRate: COM_BAUD, autoOpen: false });
    comPort.open(err => {
      if (err) { log(`COM ${COM_PATH} 打开失败: ${err.message}`); comPort = null; return; }
      log(`[com] ${COM_PATH} @ ${COM_BAUD} 8N1 已打开`);
    });
    comPort.on('data', data => receive(data, 'com', 'com'));
    comPort.on('error', e => log('[com] 异常:', e.message));
    comPort.on('close', () => log(`[com] ${COM_PATH} 已关闭`));
  } catch (e) {
    log(`COM 初始化失败: ${e.message}`);
    comPort = null;
  }
}

function listen() {
  server.listen(WS_PORT, HOST, () => {
    log(`WebSocket  ${HOST}:${WS_PORT}/ws  （仿真器连接这里）`);
    tcpServer.listen(TCP_PORT, HOST, () => {
      log(`TCP        ${HOST}:${TCP_PORT}  （测试程序/脚本连接这里）`);
      log(`HTTP       http://${HOST}:${WS_PORT}/send  （curl 注入）`);
      if (COM_PATH) initCom();
      log('虚拟串口网桥就绪；Ctrl+C 退出');
    });
  });
}

server.on('error', e => {
  console.error('HTTP/WS 端口启动失败:', e.message);
  process.exit(1);
});
tcpServer.on('error', e => {
  console.error('TCP 端口启动失败:', e.message);
  process.exit(1);
});

if (args.help || args.h) {
  console.log(`用法: node tools/vserial-bridge.js [选项]
  --ws  8765      WebSocket 端口（仿真器连接）
  --tcp 8766      TCP 端口（测试程序连接）
  --com COM5      可选，打开 com0com 等虚拟串口对的一端
  --baud 115200   --com 的波特率
示例:
  node tools/vserial-bridge.js
  node tools/vserial-bridge.js --com COM5 --baud 115200`);
  process.exit(0);
}

listen();
