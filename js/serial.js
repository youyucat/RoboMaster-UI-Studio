/* ============================================================
 * RM-JIT-UI / serial.js —— Web Serial 闭环
 *
 *  - To Referee: 发送当前帧图元，每包间隔 50ms
 *  - From Robot: 解析 0x0301, 镜像到画布(View.runtime)
 *  - 纯解析器与 UI 分离, Node 下可直接 feed 测试
 *
 * 注意: 0x0301 本身没有 Frame 字段; 一次只能镜像一屏。
 * ============================================================ */
'use strict';
(function() {
const RMU = window.RMU;
const VALID_LEN = new Set([8, 21, 36, 81, 111, 51]);
const PAYLOAD_LENGTH = new Map([[0x0100, 2], [0x0101, 15], [0x0102, 30], [0x0103, 75], [0x0104, 105], [0x0110, 45]]);
const TYPE_KEYS = ['line', 'rect', 'round', 'ellipse', 'arc', 'float', 'int', 'text'];
const MAX_REPLAY_BYTES = 8 * 1024 * 1024;
const MAX_REPLAY_EVENTS = 100000;
const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const delay = ms => new Promise(r => setTimeout(r, ms));
const hex = (b, n = 16) => Array.from(b.subarray(0, Math.min(n, b.length)))
  .map(x => x.toString(16).padStart(2, '0').toUpperCase()).join(' ');

function nameOf(b, idx) {
  const chars = [b[0], b[1], b[2]].map(c => (c >= 32 && c <= 126 ? String.fromCharCode(c) : '?')).join('').trim();
  return chars || ('R' + String(idx % 100).padStart(2, '0'));
}

function colorOf(idx) {
  const c = RMU.COLORS[idx];
  return c ? c.key : 'main';
}

/* 15 字节图形 → 本工具图形对象 */
function unpackFigure(b, idx) {
  if (!b || b.length < 15) return null;
  const w1 = u32(b, 3), w2 = u32(b, 7), w3 = u32(b, 11);
  const operate = w1 & 7;
  const type = (w1 >>> 3) & 7;
  const layer = (w1 >>> 6) & 0xf;
  const color = (w1 >>> 10) & 0xf;
  const a = (w1 >>> 14) & 0x1ff;
  const bLen = (w1 >>> 23) & 0x1ff;
  const width = w2 & 0x3ff;
  const x = (w2 >>> 10) & 0x7ff;
  const y = (w2 >>> 21) & 0x7ff;
  const c = w3 & 0x3ff;
  const d = (w3 >>> 10) & 0x7ff;
  const e = (w3 >>> 21) & 0x7ff;
  const typeKey = TYPE_KEYS[type];
  if (!typeKey) return null;
  const name = nameOf(b, idx);
  const key = `${b[0].toString(16)}-${b[1].toString(16)}-${b[2].toString(16)}`;
  const fig = { name, type: typeKey, layer, color: colorOf(color), width, x, y, _rxKey: key };
  if (typeKey === 'line' || typeKey === 'rect') { fig.x2 = d; fig.y2 = e; }
  else if (typeKey === 'round') { fig.r = c; }
  else if (typeKey === 'ellipse') { fig.rx = d; fig.ry = e; }
  else if (typeKey === 'arc') { fig.rx = d; fig.ry = e; fig.a0 = a; fig.a1 = bLen; }
  else if (typeKey === 'float') {
    fig.fontSize = a;
    fig.value = ((c | (d << 10) | (e << 21)) | 0) / 1000;
  } else if (typeKey === 'int') {
    fig.fontSize = a;
    fig.value = (c | (d << 10) | (e << 21)) | 0;
  } else if (typeKey === 'text') {
    fig.fontSize = a;
    fig.text = '';
    fig.cell = true;
  }
  return { operate, key, name, fig, bLen };
}

/* 解析 content_id + sender + receiver + payload */
function decodePacket(data, raw) {
  if (!data || data.length < 6) return { sender: 0, receiver: 0, contentId: 0, events: [] };
  const contentId = u16(data, 0);
  const sender = u16(data, 2);
  const receiver = u16(data, 4);
  const payload = data.subarray(6);
  const events = [];
  const payloadLength = PAYLOAD_LENGTH.get(contentId);
  let reason = !payloadLength ? 'unsupported-content' : payload.length !== payloadLength ? 'payload-length' : null;
  if (reason) return { sender, receiver, contentId, events, bytes: raw ? raw.length : data.length, seq: raw?.[3], reason };
  if (contentId === 0x0100) {
    if (payload.length >= 2) {
      if (payload[0] === 2) events.push({ type: 'clearAll' });
      else if (payload[0] === 1) events.push({ type: 'clearLayer', layer: payload[1] });
      else reason = 'unsupported-operation';
    }
  } else if (contentId === 0x0110) {
    if (payload.length >= 15) {
      const u = unpackFigure(payload.subarray(0, 15), 0);
      if (u && u.operate >= 1 && u.operate <= 3 && u.fig.type === 'text') {
        const n = Math.min(u.bLen, 30, Math.max(0, payload.length - 15));
        let text = '';
        for (let i = 0; i < n; i++) {
          const ch = payload[15 + i];
          text += (ch >= 32 && ch <= 126) ? String.fromCharCode(ch) : ' ';
        }
        u.fig.text = text;
        events.push({ type: u.operate === 3 ? 'remove' : (u.operate === 1 ? 'add' : 'update'), key: u.key, name: u.name, fig: u.fig });
      } else reason = 'unsupported-operation';
    }
  } else if (contentId >= 0x0101 && contentId <= 0x0104) {
    const n = contentId === 0x0101 ? 1 : contentId === 0x0102 ? 2 : contentId === 0x0103 ? 5 : 7;
    for (let i = 0; i < n; i++) {
      const off = i * 15;
      if (off + 15 > payload.length) break;
      const u = unpackFigure(payload.subarray(off, off + 15), i);
      if (!u || !u.operate) continue;
      if (u.operate > 3 || u.fig.type === 'text') { reason = 'unsupported-operation'; break; }
      events.push({ type: u.operate === 3 ? 'remove' : (u.operate === 1 ? 'add' : 'update'), key: u.key, name: u.name, fig: u.fig });
    }
  }
  for (const event of events) {
    if (event.fig) event.fig._senderId = sender;
  }
  return { sender, receiver, contentId, events, bytes: raw ? raw.length : data.length, seq: raw?.[3], reason };
}

class SerialDecoder {
  constructor(opts) {
    opts = opts || {};
    this.buf = new Uint8Array(0);
    this.onPacket = opts.onPacket || (() => {});
    this.onError = opts.onError || (() => {});
    this.frames = 0;
    this.bytes = 0;
  }
  feed(chunk) {
    if (!chunk || !chunk.length) return;
    this.bytes += chunk.length;
    const merged = new Uint8Array(this.buf.length + chunk.length);
    merged.set(this.buf, 0);
    merged.set(chunk, this.buf.length);
    this.buf = merged;
    while (this.buf.length >= 5) {
      if (this.buf[0] !== 0xA5) { this.buf = this.buf.subarray(1); continue; }
      const offset = this.bytes - this.buf.length;
      const len = u16(this.buf, 1);
      const header = this.buf.subarray(0, 5);
      if (RMU.crc8(header.subarray(0, 4)) !== header[4]) {
        this.onError('frame error crc8=false', header, 'crc8', offset + 5);
        this.buf = this.buf.subarray(1);
        continue;
      }
      if (this.buf.length < 7) break;
      const cmd = u16(this.buf, 5);
      if (len > 119 || (cmd === 0x0301 && !VALID_LEN.has(len))) {
        this.onError('length error ' + len, this.buf.subarray(0, 7), 'length', offset + 7);
        this.buf = this.buf.subarray(1);
        continue;
      }
      const total = 9 + len;
      if (this.buf.length < total) break;
      const frame = this.buf.subarray(0, total);
      const crc16 = RMU.crc16(frame.subarray(0, 7 + len));
      const got16 = u16(frame, 7 + len);
      if (crc16 !== got16) {
        this.onError('frame error crc16=false', frame, 'crc16', offset + total);
        this.buf = this.buf.subarray(1);
        continue;
      }
      this.buf = this.buf.subarray(total);
      if (cmd !== 0x0301) continue;
      const data = frame.subarray(7, 7 + len);
      const packet = decodePacket(data, frame);
      this.frames++;
      this.onPacket(packet, frame, offset + total);
    }
    if (this.buf.length > 4096) this.buf = this.buf.subarray(this.buf.length - 4096);
  }
}

/* 三种预览来源共用同一解码器、地址过滤和客户端状态。 */
class ClientStream {
  constructor({ address = () => null, onTrace = () => {}, onFigures = () => {}, maxCells } = {}) {
    this.address = address;
    this.onTrace = onTrace;
    this.onFigures = onFigures;
    this.maxCells = maxCells;
    this.client = RMU.Client.create();
    this.trace = [];
    this.stats = { accepted: 0, rejected: 0, bytes: 0 };
    this.t = 0;
    this.silent = false;
    this.origin = null;
    this.decoder = new SerialDecoder({
      onPacket: (packet, raw) => this.apply(packet, raw),
      onError: (message, raw, reason) => this.record({ reason, message, seq: raw[3], raw }),
    });
  }
  get figures() { return RMU.Client.figures(this.client, { maxCells: this.maxCells }); }
  feed(chunk, t = this.t) {
    this.t = t;
    this.stats.bytes += chunk.length;
    this.decoder.feed(chunk);
  }
  finish() {
    const remaining = this.decoder.buf;
    const start = remaining.indexOf(0xA5);
    if (start >= 0) this.record({ reason: 'truncated', seq: remaining[start + 3], raw: remaining.subarray(start) });
    this.decoder.buf = new Uint8Array(0);
  }
  reset(t = this.t, keepTrace = true) {
    this.t = t;
    this.decoder.buf = new Uint8Array(0);
    RMU.Client.clear(this.client);
    if (keepTrace) this.record({ local: true, op: 'reset' });
    else {
      this.trace.length = 0;
      this.client.log.length = 0;
      this.stats.accepted = this.stats.rejected = this.stats.bytes = 0;
    }
    if (!this.silent) this.onFigures(this.figures);
  }
  apply(packet, raw) {
    const { sender, receiver, contentId, seq, events } = packet;
    const address = typeof this.address === 'function' ? this.address(packet) : this.address;
    const op = events[0]?.type;
    const rec = { sender, receiver, contentId, seq, op, raw, results: [] };
    if (address && (sender !== address.senderId || receiver !== address.receiverId)) rec.reason = 'address';
    else if (packet.reason || !events.length) rec.reason = packet.reason || 'no-operation';
    else Object.assign(rec, RMU.Client.apply(this.client, { events, op, t: this.t }));
    this.record(rec);
    if (!rec.reason && !this.silent) this.onFigures(this.figures);
  }
  record(rec) {
    const row = { ...rec, t: this.t, ok: !rec.reason, byteLen: rec.raw?.length ?? 0 };
    if (rec.raw) row.raw = new Uint8Array(rec.raw);
    if (this.origin) row.origin = this.origin;
    if (rec.reason) this.stats.rejected++;
    else if (!rec.local) this.stats.accepted++;
    this.trace.push(row);
    if (this.trace.length > 500) this.trace.shift();
    if (!this.silent) this.onTrace(row);
    return row;
  }
}

function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return typeof btoa === 'function' ? btoa(s) : Buffer.from(bytes).toString('base64');
}
function b64ToBytes(text) {
  if (typeof atob === 'function') {
    const s = atob(text);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(text, 'base64'));
}

function makeCapture(events, bytes, meta) {
  return {
    version: 1, kind: 'rmui-capture', createdAt: new Date().toISOString(),
    duration: events.at(-1)?.t || 0, bytes, meta,
    events: events.map(ev => ev.kind === 'reset' ? { t: ev.t, kind: 'reset' }
      : { t: ev.t, kind: ev.kind, b64: ev.b64 || bytesToB64(ev.raw) }),
  };
}

function readCapture(obj) {
  if (obj?.kind !== 'rmui-capture' || !Array.isArray(obj.events) || !obj.events.length) {
    throw new Error('需要带时间戳的 0x0301 记录');
  }
  if (obj.events.length > MAX_REPLAY_EVENTS) throw new Error('回放记录超过 100000 段');
  let last = 0;
  let size = 0;
  const events = obj.events.map(ev => {
    if (!ev || !Number.isFinite(ev.t) || ev.t < last) throw new Error('记录时间必须按非递减顺序排列');
    last = ev.t;
    if (ev.kind === 'reset') return { t: ev.t, kind: 'reset' };
    if (typeof ev.b64 !== 'string' || !ev.b64) throw new Error('记录缺少报文字节');
    size += Math.floor(ev.b64.length * 3 / 4) - (ev.b64.endsWith('==') ? 2 : ev.b64.endsWith('=') ? 1 : 0);
    if (size > MAX_REPLAY_BYTES) throw new Error('回放报文超过 8 MiB');
    return { t: ev.t, kind: ev.kind === 'snapshot' ? ev.kind : undefined, raw: b64ToBytes(ev.b64) };
  });
  const { senderId, receiverId } = obj.meta || {};
  const address = [senderId, receiverId].every(id => Number.isInteger(id) && id >= 0 && id <= 0xFFFF)
    ? { senderId, receiverId } : null;
  const duration = Number.isFinite(obj.duration) && obj.duration >= last ? obj.duration : last;
  return { events, address, duration, filter: obj.meta?.filter !== false };
}

/* 用流式解码器识别每个包的终点。原始文件中的噪声和无效帧仍随字节保留。 */
function indexReplay(input, { address = null, interval = 34 } = {}) {
  const rawFile = input instanceof Uint8Array;
  const step = Number.isFinite(interval) && interval > 0 ? interval : 34;
  const events = rawFile ? [{ t: 0, raw: input }] : input;
  if (events.length > MAX_REPLAY_EVENTS) throw new Error('回放记录超过 100000 段');
  const size = events.reduce((sum, ev) => sum + (ev.raw?.length || 0), 0);
  if (!size && !events.some(ev => ev.kind === 'reset')) throw new Error('没有可回放的字节');
  if (size > MAX_REPLAY_BYTES) throw new Error('回放报文超过 8 MiB');
  const bytes = rawFile ? input : RMU.concatFrames(events.filter(ev => ev.raw).map(ev => ev.raw));
  const indexed = [];
  let globalOffset = 0;
  let segmentOffset = 0;
  let recorded = 0;
  let current = { t: 0 };
  const push = ev => {
    if (indexed.length >= MAX_REPLAY_EVENTS) throw new Error('回放报文超过 100000 段');
    indexed.push(ev);
  };
  const mark = end => {
    if (end <= recorded) return;
    const t = rawFile ? indexed.length * step : current.t;
    push({ t, kind: current.kind, raw: bytes.subarray(segmentOffset + recorded, segmentOffset + end) });
    recorded = end;
  };
  const decoder = () => new SerialDecoder({
    onPacket: (packet, raw, end) => {
      if (!address && !packet.reason && packet.events.length) address = { senderId: packet.sender, receiverId: packet.receiver };
      mark(end);
    },
    onError: (message, raw, reason, end) => mark(end),
  });
  let indexer = decoder();
  for (const event of events) {
    if (event.kind === 'reset') {
      mark(indexer.bytes);
      push({ t: event.t, kind: 'reset' });
      indexer = decoder();
      segmentOffset = globalOffset;
      recorded = 0;
    } else {
      current = event;
      const end = globalOffset + event.raw.length;
      indexer.feed(bytes.subarray(globalOffset, end));
      globalOffset = end;
    }
  }
  mark(indexer.bytes);
  return { events: indexed, address };
}

/* 合成区间起始状态，并保留原始三字节标识，供区间内 CHANGE 查找。 */
function replaySnapshot(stream, address) {
  const frames = [];
  for (const layer of stream.client.layers.values()) for (const fig of layer.values()) {
    const pack = fig.type === 'text' ? RMU.buildStringPayload(fig) : RMU.buildFigurePayload([RMU.encodeFigure(fig)]);
    if (fig._rxKey) pack.payload.set(fig._rxKey.split('-').map(byte => parseInt(byte, 16)));
    const config = new DataView(pack.payload.buffer, pack.payload.byteOffset, pack.payload.byteLength);
    let bits = (config.getUint32(3, true) & ~(15 << 6)) | fig.layer << 6;
    if (fig.type === 'arc') bits = (bits & 0x3fff) | (fig.a0 << 14) | (fig.a1 << 23);
    config.setUint32(3, bits, true);
    const sender = fig._senderId ?? address?.senderId ?? 1;
    const receiver = address?.senderId === sender ? address.receiverId : sender + 0x100;
    frames.push({ t: 0, kind: 'snapshot', raw: RMU.buildFrame(pack, sender, frames.length, receiver) });
  }
  if (stream.decoder.buf.length) frames.push({ t: 0, kind: 'snapshot', raw: stream.decoder.buf });
  return frames;
}

function createReplay(input, options = {}) {
  const { events, address } = indexReplay(input, options);
  const filter = options.filter !== false;
  const duration = Math.max(Number.isFinite(options.duration) ? options.duration : 0, events.at(-1).t);
  let index = 0;
  let position = 0;
  function apply(stream, ev) {
    if (ev.kind === 'reset') stream.reset(ev.t);
    else {
      stream.origin = ev.kind;
      stream.feed(ev.raw, ev.t);
      stream.origin = null;
    }
  }
  function step(stream) {
    if (index >= events.length) return false;
    const ev = events[index++];
    position = ev.t;
    apply(stream, ev);
    if (index === events.length) stream.finish();
    return true;
  }
  function advance(stream, t, limit = Infinity) {
    const target = Number.isFinite(t) ? Math.min(duration, Math.max(0, t)) : position;
    let count = 0;
    while (index < events.length && events[index].t <= target && count++ < limit) step(stream);
    if (index === events.length || events[index].t > target) position = target;
  }
  function rewind(stream) {
    index = position = 0;
    stream.reset(0, false);
  }
  function seek(stream, t) {
    stream.silent = true;
    try {
      if (t <= position) rewind(stream);
      advance(stream, t);
    } finally { stream.silent = false; }
    stream.onFigures(stream.figures);
  }
  function exportRange(start, end) {
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || end > duration) {
      throw new Error('请选择有效的起止范围');
    }
    const selected = events.filter(ev => ev.t >= start && ev.t <= end);
    const before = new ClientStream({ address: filter ? address : null });
    before.silent = true;
    for (const ev of events) {
      if (ev.t >= start) break;
      apply(before, ev);
    }
    const initial = replaySnapshot(before, address);
    if (!selected.length && !initial.length) throw new Error('所选范围没有包或起始画面');
    const rawBytes = selected.reduce((sum, ev) => sum + (ev.raw?.length || 0), 0);
    const snapshotBytes = initial.reduce((sum, ev) => sum + ev.raw.length, 0);
    if (rawBytes + snapshotBytes > MAX_REPLAY_BYTES || selected.length + initial.length > MAX_REPLAY_EVENTS) {
      throw new Error('选段与起始快照超过回放容量，请缩小范围');
    }
    const meta = { source: 'selection', ...address, filter, range: { start, end }, snapshotEvents: initial.length };
    const result = makeCapture(initial.concat(selected.map(ev => ({ ...ev, t: ev.t - start }))), rawBytes, meta);
    result.duration = end - start;
    return result;
  }
  return { events, address, filter, duration, get position() { return position; }, get index() { return index; },
    step, advance, rewind, seek, exportRange };
}

const now = () => typeof performance !== 'undefined' ? performance.now() : Date.now();

class SerialSession {
  constructor(opts) {
    opts = opts || {};
    this.onLog = opts.onLog || (() => {});
    this.onState = opts.onState || (() => {});
    this.onMirror = opts.onMirror || (() => {});
    this.onRecord = opts.onRecord || (() => {});
    this.onTrace = opts.onTrace || (() => {});
    this.recording = false;
    this.recordChunks = [];
    this.recordEvents = [];
    this.recordCount = 0;
    this.recordStartedAt = 0;
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.connected = false;
    this.busy = false;
    this.connecting = false;
    this.mirroring = false;
    this.reading = false;
    this.txAbort = false;
    this.txSeq = 0;
    this.baud = 115200;
    this.mode = 'web';
    this.virtualUrl = 'ws://127.0.0.1:8765/ws';
    this.ws = null;
    this.filter = true;
    this.address = opts.address || null;
    this.captureAddress = null;
    this.captureFilter = true;
    this.source = null;
    this.mirrorStartedAt = 0;
    this.connectionVersion = 0;
    this.mismatch = 0;
    this.stream = new ClientStream({
      address: packet => this._packetAddress(packet),
      onTrace: row => {
        if (row.reason === 'address') this.mismatch++;
        this.onTrace(row);
      },
      onFigures: figures => {
        if (!this.mirroring) return;
        if (window.View) window.View.setRuntime(figures);
        this.onMirror(figures.length);
      },
    });
    this.decoder = this.stream.decoder;
  }
  get figures() { return this.stream.figures; }
  get trace() { return this.stream.trace; }
  _robotId() {
    if (window.Model && window.Model.s && window.Model.s.project) return window.Model.s.project.robotId || 1;
    return 1;
  }
  _packetAddress(packet) {
    if (!this.filter) return null;
    if (this.address) return this.address;
    if (this.source === 'file') {
      if (packet.reason || !packet.events.length) return null;
      this.address = { senderId: packet.sender, receiverId: packet.receiver };
      this.onLog('info', `回放地址 ${packet.sender} → ${packet.receiver}`);
      return this.address;
    }
    const senderId = this._robotId();
    return { senderId, receiverId: senderId + 0x100 };
  }
  _emitState(extra) {
    this.onState(Object.assign({
      connected: this.connected, busy: this.busy, mirroring: this.mirroring, baud: this.baud,
      recording: this.recording, recordCount: this.recordCount,
    }, extra || {}));
  }
  async connect(opts) {
    if (this.connected || this.connecting) return;
    this.connecting = true;
    const version = ++this.connectionVersion;
    this.mode = 'web';
    try { if (this.ws) this.ws.close(); } catch (_) {}
    this.ws = null;
    try {
      const nav = (typeof navigator !== 'undefined') ? navigator : null;
      if (!nav || !nav.serial) throw new Error('Web Serial 不可用：需 Chrome/Edge，并使用 https 或 localhost');
      opts = opts || {};
      this.baud = opts.baudRate || 115200;
      const port = await nav.serial.requestPort();
      if (version !== this.connectionVersion) return;
      await port.open({
        baudRate: this.baud,
        dataBits: opts.dataBits || 8,
        stopBits: opts.stopBits || 1,
        parity: opts.parity || 'none',
        flowControl: 'none',
      });
      if (version !== this.connectionVersion) { await port.close(); return; }
      this.port = port;
      this.reader = this.port.readable.getReader();
      this.writer = this.port.writable.getWriter();
      this.connected = true;
      this.reading = true;
      this.txAbort = false;
      this.txSeq = 0;
      this.mismatch = 0;
      this.decoder.buf = new Uint8Array(0);
      this.onLog('info', `串口已连接 · ${this.baud} baud · 8N1`);
      this._emitState();
      this.readLoop(version, this.reader);
    } finally {
      if (version === this.connectionVersion) { this.connecting = false; this._emitState(); }
    }
  }
  async connectVirtual(url) {
    if (this.connected || this.connecting) return;
    if (typeof WebSocket === 'undefined') throw new Error('当前环境不支持 WebSocket');
    this.connecting = true;
    const version = ++this.connectionVersion;
    this.mode = 'virtual';
    this.virtualUrl = String(url || this.virtualUrl || 'ws://127.0.0.1:8765/ws').trim();
    try {
      const ws = new WebSocket(this.virtualUrl);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
      await new Promise((resolve, reject) => {
        const finish = err => {
          clearTimeout(timer);
          ws.onopen = ws.onerror = ws.onclose = null;
          if (err) reject(err); else resolve();
        };
        const timer = setTimeout(() => finish(new Error('连接超时：先运行 node tools/vserial-bridge.js')), 5000);
        this.cancelConnect = () => finish();
        ws.onopen = () => finish();
        ws.onerror = () => finish(new Error('无法连接虚拟串口桥 ' + this.virtualUrl));
        ws.onclose = () => finish(new Error('虚拟串口桥在连接完成前关闭'));
      });
      if (version !== this.connectionVersion) return;
      ws.onmessage = ev => {
        if (version !== this.connectionVersion || this.source === 'file') return;
        const data = ev.data;
        if (data instanceof ArrayBuffer) this.feed(new Uint8Array(data));
        else if (ArrayBuffer.isView(data)) this.feed(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
      };
      ws.onclose = () => {
        if (!this.connected || this.mode !== 'virtual' || this.ws !== ws) return;
        this.disconnect();
      };
      this.writer = {
        write: async data => {
          if (!this.ws || this.ws.readyState !== 1) throw new Error('虚拟串口未连接');
          this.ws.send(data);
        },
      };
      this.connected = true;
      this.txAbort = false;
      this.txSeq = 0;
      this.mismatch = 0;
      this.decoder.buf = new Uint8Array(0);
      this.onLog('info', `虚拟串口已连接 · ${this.virtualUrl} · TCP 端 8766`);
      this._emitState();
    } catch (e) {
      if (version !== this.connectionVersion) return;
      this.mode = 'virtual';
      try { if (this.ws) this.ws.close(); } catch (_) {}
      this.ws = null;
      this.writer = null;
      throw e;
    } finally {
      if (version === this.connectionVersion) { this.cancelConnect = null; this.connecting = false; this._emitState(); }
    }
  }
  async readLoop(version, reader) {
    try {
      while (this.reading && version === this.connectionVersion) {
        const { value, done } = await reader.read();
        if (done) break;
        if (version === this.connectionVersion && this.reading && this.source !== 'file' && value && value.length) this.feed(value);
      }
    } catch (e) {
      if (version === this.connectionVersion && this.reading) this.onLog('error', '串口读取失败: ' + (e && e.message || e));
    } finally {
      if (version === this.connectionVersion && this.reading) await this.disconnect();
    }
  }
  async disconnect() {
    this.connectionVersion++;
    this.connecting = false;
    if (this.cancelConnect) { this.cancelConnect(); this.cancelConnect = null; }
    this.txAbort = true;
    this.busy = false;
    this.reading = false;
    if (this.recording) this.stopRecord();
    this.stopMirror();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = null;
      ws.onmessage = null;
      try { ws.close(); } catch (_) {}
    }
    const { reader, writer, port } = this;
    this.reader = null; this.writer = null; this.port = null;
    if (this.connected) {
      this.connected = false;
      this.onLog('info', '串口已断开');
    }
    this._emitState();
    try { if (reader) await reader.cancel(); } catch (_) {}
    try { if (reader) reader.releaseLock(); } catch (_) {}
    try { if (writer) writer.releaseLock(); } catch (_) {}
    try { if (port) await port.close(); } catch (_) {}
  }
  startMirror(force) {
    if (!this.connected && !force) throw new Error('请先连接串口');
    if (this.mirroring) return;
    if (window.Runner && window.Runner.playing) window.Runner.stop();
    this.mirroring = true;
    this.mirrorStartedAt = now();
    this.mismatch = 0;
    window.__serialMirroring = true;
    this.stream.reset(0, false);
    this._emitState();
  }
  stopMirror() {
    if (!this.mirroring) return;
    this.mirroring = false;
    window.__serialMirroring = false;
    if (window.View) window.View.setRuntime(this.source ? [] : null);
    this._emitState();
    this.onMirror(0);
  }
  startRecord() {
    if (this.recording) return;
    this.recording = true;
    this.recordChunks = [];
    this.recordEvents = [];
    this.recordCount = 0;
    this.recordStartedAt = now();
    this.captureFilter = this.filter;
    this.captureAddress = this.filter ? this._packetAddress({ events: [] }) : null;
    /* 录制开始时如果已经在镜像，把当前整屏作为 t=0 的快照，回放才能独立还原 */
    if (this.mirroring) this.recordEvents = replaySnapshot(this.stream, this.captureAddress);
    this.onLog('info', `开始录制 0x0301 串口数据${this.recordCount ? ` · 初始快照 ${this.recordCount}B` : ''}`);
    this.onRecord(this.recordCount);
    this._emitState();
  }
  captureJson() {
    return makeCapture(this.recordEvents, this.recordCount, { source: 'serial', ...this.captureAddress, filter: this.captureFilter });
  }
  recordData() {
    const out = new Uint8Array(this.recordCount);
    let off = 0;
    for (const c of this.recordChunks) { out.set(c, off); off += c.length; }
    return out;
  }
  stopRecord() {
    if (!this.recording && !this.recordChunks.length) return new Uint8Array(0);
    this.recording = false;
    this.onLog('info', `录制结束：${this.recordCount}B`);
    this.onRecord(this.recordCount);
    this._emitState();
    return this.recordData();
  }
  feed(chunk, t) {
    if (!chunk || !chunk.length) return;
    if (this.recording) {
      const copy = new Uint8Array(chunk);
      this.recordChunks.push(copy);
      this.recordEvents.push({ t: Math.max(0, Math.round(now() - this.recordStartedAt)), raw: copy });
      this.recordCount += chunk.length;
      this.onRecord(this.recordCount);
    }
    if (this.mirroring) this.stream.feed(chunk, t ?? Math.round(now() - this.mirrorStartedAt));
  }
  async sendFrame(figs, robotId) {
    if (!this.connected || !this.writer) throw new Error('串口未连接');
    if (this.mirroring) throw new Error('请先停止 From Robot 监视');
    if (window.Runner && window.Runner.playing) window.Runner.stop();
    this.busy = true;
    this.txAbort = false;
    const version = this.connectionVersion;
    const writer = this.writer;
    this._emitState();
    try {
      const rid = robotId?.senderId ?? robotId ?? this._robotId();
      const clientId = robotId?.receiverId ?? (rid + 0x100);
      const seq = this.txSeq;
      const list = RMU.frameToPackets(figs || [], rid).map((p, i) => RMU.buildFrame(p, rid, (seq + i) & 0xff, clientId));
      this.txSeq = (this.txSeq + list.length) & 0xff;
      const totalBytes = list.reduce((a, f) => a + f.length, 0);
      this.onLog('tx', `TX 开始: ${list.length} 包 / ${totalBytes}B · ${rid} → ${clientId}`);
      for (let i = 0; i < list.length; i++) {
        if (this.txAbort || version !== this.connectionVersion) return;
        const frame = list[i];
        await writer.write(frame);
        if (version !== this.connectionVersion) return;
        this.onLog('tx', `TX ${i + 1}/${list.length} ${frame.length}B · ${hex(frame, 10)}`);
        this._emitState({ tx: i + 1, txTotal: list.length, txBytes: totalBytes });
        await delay(50);
      }
      this.onLog('info', `TX 完成: ${list.length} 包 / ${totalBytes}B`);
    } finally {
      if (version === this.connectionVersion) { this.busy = false; this._emitState(); }
    }
  }
}

window.SerialDecoder = SerialDecoder;
window.SerialSession = SerialSession;
window.decodeSerialPacket = decodePacket;
RMU.decodeSerialPacket = decodePacket;
RMU.unpackUiFigure = unpackFigure;
RMU.ClientStream = ClientStream;
RMU.makeCapture = makeCapture;
RMU.readCapture = readCapture;
RMU.createReplay = createReplay;


/* ---------------- 记录回放与串口面板 ---------------- */
function initSerialUI() {
  const $ = id => document.getElementById(id);
  const logBox = $('serialLog');
  const mode = $('serialMode');
  const url = $('serialVirtualUrl');
  const fileInput = $('serialBinFile');
  const hexBox = $('serialHexBox');
  const hexInput = $('serialHexInput');
  let source = null;
  let epoch = 0;
  let replay = null;
  let replayFrame = 0;
  let transportCleanup = Promise.resolve();

  const session = new SerialSession({
    onLog: appendLog,
    onTrace: appendTrace,
    onState: renderState,
    onMirror: n => { $('serialRx').textContent = session.mirroring ? '客户端 ' + n + ' 图' : ''; },
    onRecord: n => { $('serialRecordState').textContent = session.recording ? '录制中 ' + n + ' B' : (n ? n + ' B' : ''); },
  });
  window.SerialUI = { session, activate, stopPreview };

  function appendTrace(row) {
    const op = { add: 'ADD', update: 'CHANGE', remove: 'DELETE', clearAll: 'CLEAR ALL', clearLayer: 'CLEAR LAYER', reset: '客户端重连' }[row.op] || '0x0301';
    const reason = { address: '地址不匹配', crc8: 'CRC8 错误', crc16: 'CRC16 错误', length: '包长度错误', truncated: '报文未收完', 'missing-target': 'CHANGE 找不到目标，整包丢弃', 'unsupported-content': '未支持的子内容 ID', 'unsupported-operation': '未支持的操作', 'payload-length': '子内容长度不匹配', 'no-operation': '无有效操作' }[row.reason] || row.reason;
    const fields = [row.t + ' ms', op, row.seq === undefined ? '' : 'seq ' + row.seq,
      row.sender === undefined ? '' : row.sender + ' → ' + row.receiver, row.raw ? row.byteLen + ' B' : '',
      (row.results || []).map(result => result.name).filter(Boolean).join(' '), reason,
      row.origin === 'snapshot' ? '合成快照' : '',
      row.results?.some(result => result.colorIgnored) ? '保留原颜色' : '',
      row.results?.some(result => result.textTail) ? '保留旧文本尾部' : ''];
    appendLog(row.ok ? 'rx' : 'warn', fields.filter(Boolean).join(' · '), row.raw);
  }

  function bind(id, handler) { $(id).addEventListener('click', handler); }
  function appendLog(level, text, raw) {
    const line = document.createElement(raw ? 'details' : 'div');
    line.className = 'serial-line ' + level;
    if (raw) {
      const summary = document.createElement('summary');
      const bytes = document.createElement('code');
      summary.textContent = text;
      bytes.textContent = hex(raw, raw.length);
      line.append(summary, bytes);
    } else line.textContent = text;
    const nearBottom = logBox.scrollHeight - logBox.scrollTop - logBox.clientHeight < 24;
    logBox.append(line);
    while (logBox.childElementCount > 500) logBox.firstChild.remove();
    if (nearBottom) logBox.scrollTop = logBox.scrollHeight;
  }
  function parseHex(text) {
    if (text.length > MAX_REPLAY_BYTES * 6) throw new Error('Hex 文本过长');
    const clean = String(text || '').replace(/0x/gi, '').replace(/[\s,:-]+/g, '');
    if (!clean || clean.length % 2 || /[^0-9a-f]/i.test(clean)) throw new Error('请输入偶数个十六进制字符');
    if (clean.length / 2 > MAX_REPLAY_BYTES) throw new Error('回放报文超过 8 MiB');
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    return out;
  }
  function download(filename, data, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type }));
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function liveAddress() {
    const senderInput = $('serialSenderId');
    const receiverInput = $('serialReceiverId');
    const senderId = Number(senderInput.value || window.Model.s.project.robotId || 1);
    const receiverId = Number(receiverInput.value || (senderId + 0x100));
    if (senderInput.validity.badInput || receiverInput.validity.badInput) throw new Error('ID 格式有误');
    if (![senderId, receiverId].every(id => Number.isInteger(id) && id >= 0 && id <= 0xFFFF)) {
      throw new Error('发送方和接收方 ID 必须为 0～65535 的整数');
    }
    return { senderId, receiverId };
  }

  function renderAddress() {
    const status = $('serialAddressState');
    const sender = $('serialSenderId');
    const receiver = $('serialReceiverId');
    sender.disabled = receiver.disabled = source === 'serial' && (session.mirroring || session.connecting);
    $('serialFilter').disabled = source === 'serial' && session.recording;
    try {
      const { senderId, receiverId } = session.mirroring && source === 'serial' ? session.address : liveAddress();
      const route = '发送 ' + senderId + ' → 接收 ' + receiverId;
      status.textContent = $('serialFilter').checked ? route : '接收所有地址 · ' + route;
    } catch (error) { status.textContent = error.message; }
  }
  function renderState(st = {}) {
    const connected = session.connected;
    const virtual = mode.value === 'virtual';
    $('serialPortState').textContent = connected ? (virtual ? '网桥已连接' : '串口已连接 · ' + session.baud + ' baud')
      : session.connecting ? '连接中…' : '未连接';
    $('serialPortState').classList.toggle('ok', connected);
    $('serialConnect').hidden = connected;
    $('serialConnect').disabled = session.connecting;
    $('serialDisconnect').hidden = !connected;
    $('serialSend').disabled = !connected || session.busy || session.mirroring;
    $('serialMirror').disabled = !connected;
    $('serialMirror').textContent = session.mirroring ? '停止监视' : '开始监视';
    $('serialRobotId').textContent = String(window.Model.s.project.robotId || 1);
    $('serialRecord').disabled = !session.mirroring;
    $('serialRecord').textContent = session.recording ? '停止录制' : '开始录制';
    $('serialRecordSave').hidden = session.recording || !session.recordCount;
    $('serialRecordJson').hidden = session.recording || !session.recordEvents.length;
    if (st.tx && st.txTotal) $('serialTx').textContent = st.tx + '/' + st.txTotal + ' 包 · ' + st.txBytes + ' B';
    else if (!session.busy) $('serialTx').textContent = '';
    $('serialWebFields').hidden = virtual;
    $('serialVirtualFields').hidden = !virtual;
    $('serialHint').hidden = virtual;
    $('serialConnect').textContent = virtual ? '连接网桥' : '连接串口';
    $('serialBridgeHint').textContent = connected && virtual ? '已连接' : '启动网桥后连接';
    mode.disabled = session.connected || session.connecting;
    renderAddress();
    renderReplay();
  }
  function renderReplay() {
    $('replayControls').hidden = !replay || source !== 'file';
    $('serialMiniStop').disabled = !replay || source !== 'file';
    if (!replay || source !== 'file') return;
    const atEnd = replay.index === replay.events.length && replay.position === replay.duration;
    $('replayPlay').textContent = replayFrame ? '暂停' : atEnd ? '重新播放' : '继续播放';
    $('replayStep').disabled = replay.index === replay.events.length;
    const slider = $('replaySeek');
    slider.max = replay.duration;
    slider.value = replay.position;
    $('replayState').textContent = `${Math.round(replay.position)} / ${Math.round(replay.duration)} ms · ${replay.index}/${replay.events.length}`;
  }
  function pauseReplay() {
    if (replayFrame) cancelAnimationFrame(replayFrame);
    replayFrame = 0;
  }
  function abortReplay() {
    pauseReplay();
    const loaded = !!replay;
    replay = null;
    session.stopMirror();
    if (loaded) session.stream.reset(0, false);
    if (source === 'file' && window.View) window.View.setRuntime([]);
    renderState();
  }
  function stopPreview() {
    if (!source) return;
    epoch++;
    source = null;
    session.source = null;
    abortReplay();
    transportCleanup = session.disconnect();
  }
  function activate(next) {
    if (source && next !== source) stopPreview();
    source = next;
    session.source = next;
    session.address = null;
    session.filter = next === 'file' || $('serialFilter').checked;
    if (next === 'serial' && mode.value === 'web' && !('serial' in navigator)) {
      appendLog('warn', '当前浏览器不支持 Web Serial，可切换到本机网桥。');
    }
    renderState();
  }
  function startPlayback() {
    if (!replay || replayFrame) return;
    if (replay.index === replay.events.length && replay.position === replay.duration) replay.rewind(session.stream);
    const start = now() - replay.position;
    const tick = () => {
      replay.advance(session.stream, now() - start, 128);
      if (replay.position === replay.duration && replay.index === replay.events.length) {
        replayFrame = 0;
        appendLog('info', `回放完成 · 客户端 ${session.figures.length} 图`);
      } else replayFrame = requestAnimationFrame(tick);
      renderReplay();
    };
    replayFrame = requestAnimationFrame(tick);
    renderReplay();
  }
  function openReplay(input, label, options) {
    if (source !== 'file') return;
    const next = createReplay(input, options);
    abortReplay();
    replay = next;
    session.address = replay.address;
    session.filter = replay.filter;
    $('replayFrom').max = $('replayTo').max = replay.duration;
    $('replayFrom').value = 0;
    $('replayTo').value = replay.duration;
    $('replayExportState').textContent = '';
    session.startMirror(true);
    appendLog('info', label);
    if (!replay.filter) appendLog('info', '回放所有地址（记录时未筛选）');
    else if (replay.address) appendLog('info', `回放地址 ${replay.address.senderId} → ${replay.address.receiverId}`);
    startPlayback();
  }
  function playRaw(bytes, label) {
    openReplay(bytes, `${label} · ${bytes.length} B · 模拟间隔 34 ms`);
  }

  bind('serialConnect', async () => {
    const activeEpoch = epoch;
    try {
      await transportCleanup;
      if (epoch !== activeEpoch || source !== 'serial') return;
      session.address = liveAddress();
      session.filter = $('serialFilter').checked;
      if (mode.value === 'virtual') await session.connectVirtual(url.value);
      else await session.connect({
        baudRate: Number($('serialBaud').value), dataBits: Number($('serialDataBits').value),
        stopBits: Number($('serialStopBits').value), parity: $('serialParity').value,
      });
      if (epoch === activeEpoch && source === 'serial' && session.connected && mode.value === 'virtual') session.startMirror();
    } catch (error) { if (epoch === activeEpoch) appendLog('error', error.message || String(error)); }
    if (epoch === activeEpoch) renderState();
  });
  bind('serialDisconnect', () => {
    epoch++;
    transportCleanup = session.disconnect();
    if (source === 'serial' && window.View) window.View.setRuntime([]);
  });
  bind('serialMirror', () => {
    try {
      if (session.mirroring) {
        if (session.recording) session.stopRecord();
        session.stopMirror();
        if (window.View) window.View.setRuntime([]);
      } else {
        session.address = liveAddress();
        session.startMirror();
      }
    } catch (error) { appendLog('error', error.message || String(error)); }
  });
  bind('serialSend', async () => {
    try { await session.sendFrame(window.Model.curFigs(), liveAddress()); }
    catch (error) { if (source === 'serial') appendLog('error', error.message || String(error)); }
  });
  bind('serialRecord', () => { if (session.recording) session.stopRecord(); else session.startRecord(); });
  bind('serialRecordSave', () => {
    const bytes = session.recordData();
    if (bytes.length) download('0x0301-capture.bin', bytes, 'application/octet-stream');
  });
  bind('serialRecordJson', () => {
    const capture = session.captureJson();
    if (capture.events.length) download('0x0301-capture.json', JSON.stringify(capture, null, 2), 'application/json');
  });
  bind('serialClearLog', () => { logBox.textContent = ''; });
  bind('serialMiniStop', () => { epoch++; abortReplay(); });
  bind('replayPlay', () => {
    if (replayFrame) { pauseReplay(); renderReplay(); }
    else startPlayback();
  });
  bind('replayStep', () => {
    pauseReplay();
    if (replay) replay.step(session.stream);
    renderReplay();
  });
  $('replaySeek').addEventListener('input', e => {
    if (!replay) return;
    pauseReplay();
    $('replayPlay').textContent = '继续播放';
    $('replayState').textContent = `${Math.round(e.target.valueAsNumber)} / ${Math.round(replay.duration)} ms`;
  });
  $('replaySeek').addEventListener('change', e => {
    if (!replay) return;
    pauseReplay();
    replay.seek(session.stream, e.target.valueAsNumber);
    appendLog('info', `定位至 ${Math.round(replay.position)} ms`);
    session.trace.slice(-20).forEach(appendTrace);
    renderReplay();
  });
  bind('replayExport', () => {
    if (!replay) return;
    const start = $('replayFrom').valueAsNumber;
    const end = $('replayTo').valueAsNumber;
    const status = $('replayExportState');
    try {
      const clip = replay.exportRange(start, end);
      download(`0x0301-range-${start}-${end}ms.json`, JSON.stringify(clip), 'application/json');
      status.textContent = `${start}–${end} ms · 已导出`;
    } catch (error) { status.textContent = error.message; }
  });
  bind('serialReplayBin', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    const reading = ++epoch;
    try {
      const maxSize = /\.(json|txt|hex)$/i.test(file.name) ? MAX_REPLAY_BYTES * 4 : MAX_REPLAY_BYTES;
      if (file.size > maxSize) throw new Error('回放文件过大');
      if (/\.json$/i.test(file.name)) {
        const obj = JSON.parse(await file.text());
        if (reading !== epoch || source !== 'file') return;
        const record = readCapture(obj);
        openReplay(record.events, file.name + ' · 按记录时间回放', record);
        return;
      }
      const bytes = /\.(txt|hex)$/i.test(file.name) ? parseHex(await file.text()) : new Uint8Array(await file.arrayBuffer());
      if (reading === epoch && source === 'file') playRaw(bytes, file.name);
    } catch (error) { if (reading === epoch) appendLog('error', '回放失败 · ' + error.message); }
  });
  bind('serialHexToggle', () => {
    hexBox.hidden = !hexBox.hidden;
    if (!hexBox.hidden) hexInput.focus();
  });
  bind('serialHexCancel', () => { hexBox.hidden = true; });
  bind('serialHexSend', async () => {
    epoch++;
    try {
      const bytes = parseHex(hexInput.value);
      hexBox.hidden = true;
      playRaw(bytes, '粘贴 Hex');
    } catch (error) { if (source === 'file') appendLog('error', error.message); }
  });
  bind('serialSelfTest', runSelfTest);
  $('serialFilter').addEventListener('change', e => {
    session.filter = e.target.checked;
    if (source === 'serial' && session.mirroring) session.stream.reset(session.stream.t);
    renderAddress();
  });
  $('serialSenderId').addEventListener('input', renderAddress);
  $('serialReceiverId').addEventListener('input', renderAddress);
  mode.addEventListener('change', () => {
    try { localStorage.setItem('rmu_serial_mode', mode.value); } catch (_) {}
    renderState();
  });
  url.addEventListener('change', () => {
    try { localStorage.setItem('rmu_serial_url', url.value.trim()); } catch (_) {}
  });
  bind('serialCopyBridge', async () => {
    const cmd = 'node tools/vserial-bridge.js';
    try { await navigator.clipboard.writeText(cmd); appendLog('info', '已复制 ' + cmd); }
    catch (_) { appendLog('info', cmd); }
  });
  bind('serialDownloadLauncher', downloadLauncher);
  if (window.Model) window.Model.on(() => { if (source === 'serial') renderState(); });
  try {
    if (localStorage.getItem('rmu_serial_mode') === 'virtual') mode.value = 'virtual';
    const stored = localStorage.getItem('rmu_serial_url');
    if (stored) url.value = stored;
  } catch (_) {}
  renderState();


  function runSelfTest() {
    const out = $('serialSelfResult');
    out.className = 'serial-selftest-result';
    try {
      const current = Model.curFigs();
      const fixture = [
        { name: 'T01', type: 'line', x: 100, y: 200, x2: 400, y2: 260, width: 3, color: 'main', layer: 0 },
        { name: 'T02', type: 'rect', x: 500, y: 300, x2: 640, y2: 380, width: 2, color: 'yellow', layer: 1 },
        { name: 'T03', type: 'round', x: 300, y: 600, r: 24, width: 4, color: 'green', layer: 2 },
        { name: 'T04', type: 'ellipse', x: 700, y: 700, rx: 40, ry: 20, width: 2, color: 'purple', layer: 0 },
        { name: 'T05', type: 'arc', x: 900, y: 500, rx: 60, ry: 40, a0: 30, a1: 120, width: 3, color: 'cyan', layer: 0 },
        { name: 'T06', type: 'text', x: 1200, y: 300, fontSize: 20, text: 'CRC TEST', width: 2, color: 'white', layer: 0 },
        { name: 'T07', type: 'int', x: 1400, y: 400, fontSize: 16, value: -123, width: 2, color: 'pink', layer: 0 },
        { name: 'T08', type: 'float', x: 1400, y: 500, fontSize: 16, value: 1.234, width: 2, color: 'orange', layer: 0 },
      ];
      const rid = Model.s.project.robotId || 1;
      function checkSet(name, figs) {
        const frames = RMU.frameToSerialFrames(figs, rid, 17);
        const bytes = RMU.concatFrames(frames);
        const read = chunks => {
          let packets = 0, events = [], errs = [];
          const dec = new SerialDecoder({
            onPacket: p => { packets++; events.push(...p.events); },
            onError: msg => errs.push(msg),
          });
          for (const c of chunks) dec.feed(c);
          return { packets, events, errs };
        };
        const whole = read([bytes]);
        const split = read(Array.from(bytes, b => Uint8Array.of(b)));
        const issues = [];
        if (whole.errs.length || split.errs.length) issues.push('CRC/长度错误');
        if (whole.packets !== frames.length) issues.push(`整包解析 ${whole.packets}/${frames.length}`);
        if (split.packets !== frames.length) issues.push(`逐字节解析 ${split.packets}/${frames.length}`);
        if (whole.events.length !== figs.length) issues.push(`事件 ${whole.events.length}/${figs.length}`);
        const byName = new Map(whole.events.map(e => [e.name, e]));
        for (const f of figs) {
          const ev = byName.get(f.name);
          if (!ev) { issues.push(`缺少 ${f.name}`); continue; }
          if (ev.fig.type !== f.type) issues.push(`${f.name} 类型`);
          if (f.type === 'text' && ev.fig.text !== String(f.text || '').slice(0, 30)) issues.push(`${f.name} 文本`);
          if (f.type === 'line' && (ev.fig.x !== f.x || ev.fig.y !== f.y || ev.fig.x2 !== f.x2 || ev.fig.y2 !== f.y2)) issues.push(`${f.name} 几何`);
          if (f.type === 'round' && (ev.fig.x !== f.x || ev.fig.y !== f.y || ev.fig.r !== f.r)) issues.push(`${f.name} 几何`);
          if (f.type === 'int' && ev.fig.value !== f.value) issues.push(`${f.name} 数值`);
        }
        return { name, figs: figs.length, frames: frames.length, bytes: bytes.length, issues };
      }
      const runs = [];
      if (current.length) runs.push(checkSet('当前帧', current));
      runs.push(checkSet('固定样例', fixture));
      const bad = runs.filter(r => r.issues.length);
      if (bad.length) {
        out.classList.add('err');
        out.textContent = ['未通过', ...bad.map(r => `${r.name}: ${r.issues.slice(0, 3).join(' / ')}`)].join(String.fromCharCode(10));
        appendLog('error', '协议自检失败: ' + bad.map(r => r.name + ' ' + r.issues[0]).join('; '));
        return;
      }
      out.classList.add('ok');
      out.textContent = ['通过', ...runs.map(r => `${r.name} ${r.figs}图 / ${r.frames}包 / ${r.bytes}B`)].join(String.fromCharCode(10));
      appendLog('info', `协议回环自检通过: ${runs.map(r => r.name + ' ' + r.frames + '包').join(' · ')}`);
    } catch (e) {
      out.classList.add('err');
      out.textContent = '自检异常: ' + (e && e.message || e);
      appendLog('error', '协议自检异常: ' + (e && e.message || e));
    }
  }

  function downloadLauncher() {
    const raw = 'https://raw.githubusercontent.com/youyucat/RoboMaster-UI-Studio/main/tools/vserial-bridge.js';
    const bridgeUrl = location.protocol === 'file:' ? raw : new URL('tools/vserial-bridge.js', location.href).href;
    const lines = [
      '@echo off',
      'chcp 65001 >nul',
      'title RM UI vserial bridge',
      'setlocal',
      'where node >nul 2>nul',
      'if errorlevel 1 (',
      '  echo Node.js 18+ is required: https://nodejs.org/',
      '  start "" "https://nodejs.org/"',
      '  pause',
      '  exit /b 1',
      ')',
      'set "DIR=%LOCALAPPDATA%\\RMUI"',
      'if not exist "%DIR%" mkdir "%DIR%"',
      'echo Downloading vserial bridge...',
      `powershell -NoProfile -ExecutionPolicy Bypass -Command "Invoke-WebRequest -UseBasicParsing -Uri '${bridgeUrl}' -OutFile '%DIR%\\vserial-bridge.js'"`,
      'if errorlevel 1 (',
      '  echo Failed to download vserial-bridge.js',
      '  pause',
      '  exit /b 1',
      ')',
      'echo Starting bridge on 127.0.0.1:8765 ...',
      'node "%DIR%\\vserial-bridge.js"',
      'pause',
    ];
    const blob = new Blob([lines.join('\r\n') + '\r\n'], { type: 'application/octet-stream' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '启动虚拟串口.bat';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    appendLog('info', '已下载「启动虚拟串口.bat」：双击运行后回到这里点「连接虚拟口」。需要 Node.js 18+');
  }
}

if (typeof document !== 'undefined' && document.getElementById('modalSerial')) initSerialUI();
})();
