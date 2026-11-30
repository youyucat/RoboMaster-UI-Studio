#!/usr/bin/env node
/* 把 .bin / hex 字节按 0x0301 帧切分后发到虚拟串口桥的 TCP 端。
 * 用法:
 *   node tools/vserial-send.js ui.bin
 *   node tools/vserial-send.js ui.bin --rate 20 --loop
 *   node tools/vserial-send.js --hex "A5 00 0E 00 01 ..."
 */
'use strict';
const fs = require('node:fs');
const net = require('node:net');

const args = parse(process.argv.slice(2));
const host = args.host || '127.0.0.1';
const port = Number(args.port || 8766);
const rate = Math.max(1, Number(args.rate || 20));
const loop = !!args.loop;

function parse(argv) {
  const out = {};
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--loop') out.loop = true;
    else if (a === '--help' || a === '-h') out.help = true;
    else if (a.startsWith('--')) { out[a.slice(2)] = argv[++i]; }
    else rest.push(a);
  }
  out.file = rest[0] || '';
  return out;
}

function parseHex(text) {
  const clean = String(text || '').replace(/0x/gi, '').replace(/[\s,:-]+/g, '');
  if (!clean || clean.length % 2 || /[^0-9a-f]/i.test(clean)) return null;
  return Buffer.from(clean, 'hex');
}

function splitFrames(buf) {
  const frames = [];
  let i = 0;
  while (i + 9 <= buf.length) {
    if (buf[i] !== 0xA5) { i++; continue; }
    const len = buf[i + 1] | (buf[i + 2] << 8);
    const total = 9 + len;
    if (i + total > buf.length) break;
    frames.push(buf.subarray(i, i + total));
    i += total;
  }
  return frames.length ? frames : [buf];
}

function loadInput() {
  if (args.hex) {
    const data = parseHex(args.hex);
    if (!data) throw new Error('--hex 不是合法十六进制');
    return [data];
  }
  if (!args.file) throw new Error('请提供 .bin 文件或 --hex');
  const buf = fs.readFileSync(args.file);
  if (/\.(txt|hex)$/i.test(args.file)) {
    const data = parseHex(buf.toString('utf8'));
    if (!data) throw new Error('文本文件里没有合法十六进制');
    return [data];
  }
  return splitFrames(buf);
}

async function main() {
  if (args.help) {
    console.log(`用法: node tools/vserial-send.js <ui.bin> [--host 127.0.0.1] [--port 8766] [--rate 20] [--loop]
       node tools/vserial-send.js --hex "A5 00 0E ..."`);
    return;
  }
  const frames = loadInput();
  const total = frames.reduce((n, f) => n + f.length, 0);
  console.log(`准备发送 ${frames.length} 帧 / ${total}B → ${host}:${port} @ ${rate}Hz`);
  const sock = net.createConnection({ host, port });
  await new Promise((resolve, reject) => {
    sock.once('connect', resolve);
    sock.once('error', reject);
  });
  console.log('已连接虚拟串口桥');
  const interval = 1000 / rate;
  const sendOnce = async () => {
    for (const frame of frames) {
      await new Promise((resolve, reject) => {
        sock.write(frame, err => err ? reject(err) : resolve());
      });
      if (frames.length > 1) await new Promise(r => setTimeout(r, interval));
    }
  };
  do {
    await sendOnce();
    if (loop) console.log('一轮发送完成，循环中…');
  } while (loop);
  sock.end();
  console.log('发送完成');
}

main().catch(e => {
  console.error('发送失败:', e.message);
  if (e.code !== 'ENOENT') console.error('请先运行: node tools/vserial-bridge.js');
  process.exit(1);
});
