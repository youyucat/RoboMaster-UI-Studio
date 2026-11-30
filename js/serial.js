/* ============================================================
 * RM-JIT-UI / serial.js —— Web Serial 闭环
 *
 *  - To Referee: 清屏 + 当前 Frame, 50ms/包
 *  - From Robot: 解析 0x0301, 镜像到画布(View.runtime)
 *  - 纯解析器与 UI 分离, Node 下可直接 feed 测试
 *
 * 注意: 0x0301 本身没有 Frame 字段; 一次只能镜像一屏。
 * ============================================================ */
'use strict';
(function() {
const RMU = window.RMU;
const VALID_LEN = new Set([8, 21, 36, 81, 111, 51]);
const TYPE_KEYS = ['line', 'rect', 'round', 'ellipse', 'arc', 'float', 'int', 'text'];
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
  if (contentId === 0x0100) {
    if (payload.length >= 2) {
      events.push(payload[0] === 2
        ? { type: 'clearAll' }
        : { type: 'clearLayer', layer: payload[1] });
    }
  } else if (contentId === 0x0110) {
    if (payload.length >= 15) {
      const u = unpackFigure(payload.subarray(0, 15), 0);
      if (u && u.operate) {
        const n = Math.min(u.bLen, 30, Math.max(0, payload.length - 15));
        let text = '';
        for (let i = 0; i < n; i++) {
          const ch = payload[15 + i];
          text += (ch >= 32 && ch <= 126) ? String.fromCharCode(ch) : ' ';
        }
        u.fig.text = text;
        events.push({ type: u.operate === 3 ? 'remove' : (u.operate === 1 ? 'add' : 'update'), key: u.key, name: u.name, fig: u.fig });
      }
    }
  } else if (contentId >= 0x0101 && contentId <= 0x0104) {
    const n = contentId === 0x0101 ? 1 : contentId === 0x0102 ? 2 : contentId === 0x0103 ? 5 : 7;
    for (let i = 0; i < n; i++) {
      const off = i * 15;
      if (off + 15 > payload.length) break;
      const u = unpackFigure(payload.subarray(off, off + 15), i);
      if (!u || !u.operate) continue;
      events.push({ type: u.operate === 3 ? 'remove' : (u.operate === 1 ? 'add' : 'update'), key: u.key, name: u.name, fig: u.fig });
    }
  }
  return { sender, receiver, contentId, events, bytes: raw ? raw.length : (6 + payload.length) };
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
    while (this.buf.length >= 7) {
      if (this.buf[0] !== 0xA5) { this.buf = this.buf.subarray(1); continue; }
      const len = u16(this.buf, 1);
      if (!VALID_LEN.has(len)) {
        this.onError('length error ' + len, this.buf);
        this.buf = this.buf.subarray(1);
        continue;
      }
      const total = 9 + len;
      if (this.buf.length < total) break;
      const frame = this.buf.subarray(0, total);
      const crc8 = RMU.crc8(frame.subarray(0, 4));
      const cmd = u16(frame, 5);
      const crc16 = RMU.crc16(frame.subarray(0, 7 + len));
      const got16 = u16(frame, 7 + len);
      if (crc8 !== frame[4] || cmd !== 0x0301 || crc16 !== got16) {
        this.onError(`frame error crc8=${crc8 === frame[4]} cmd=${cmd === 0x0301} crc16=${crc16 === got16}`, frame);
        this.buf = this.buf.subarray(1);
        continue;
      }
      const data = frame.subarray(7, 7 + len);
      const packet = decodePacket(data, frame);
      this.frames++;
      this.onPacket(packet, frame);
      this.buf = this.buf.subarray(total);
    }
    if (this.buf.length > 4096) this.buf = this.buf.subarray(this.buf.length - 4096);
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

class SerialSession {
  constructor(opts) {
    opts = opts || {};
    this.onLog = opts.onLog || (() => {});
    this.onState = opts.onState || (() => {});
    this.onMirror = opts.onMirror || (() => {});
    this.onRecord = opts.onRecord || (() => {});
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
    this.mirror = new Map();
    this.mismatch = 0;
    this.decoder = new SerialDecoder({
      onPacket: (p, raw) => this._onPacket(p, raw),
      onError: (msg, raw) => this.onLog('warn', `解析: ${msg} · ${hex(raw, 12)}`),
    });
  }
  _robotId() {
    if (window.Model && window.Model.s && window.Model.s.project) return window.Model.s.project.robotId || 1;
    return 1;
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
    this.mode = 'web';
    try { if (this.ws) this.ws.close(); } catch (_) {}
    this.ws = null;
    try {
      const nav = (typeof navigator !== 'undefined') ? navigator : null;
      if (!nav || !nav.serial) throw new Error('Web Serial 不可用：需 Chrome/Edge，并使用 https 或 localhost');
      opts = opts || {};
      this.baud = opts.baudRate || 115200;
      this.port = await nav.serial.requestPort();
      await this.port.open({
        baudRate: this.baud,
        dataBits: opts.dataBits || 8,
        stopBits: opts.stopBits || 1,
        parity: opts.parity || 'none',
        flowControl: 'none',
      });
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
      this.readLoop();
    } finally {
      this.connecting = false;
    }
  }
  async connectVirtual(url) {
    if (this.connected || this.connecting) return;
    if (typeof WebSocket === 'undefined') throw new Error('当前环境不支持 WebSocket');
    this.connecting = true;
    this.mode = 'virtual';
    this.virtualUrl = String(url || this.virtualUrl || 'ws://127.0.0.1:8765/ws').trim();
    try {
      const ws = new WebSocket(this.virtualUrl);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('连接超时：先运行 node tools/vserial-bridge.js')), 5000);
        ws.onopen = () => { clearTimeout(timer); resolve(); };
        ws.onerror = () => { clearTimeout(timer); reject(new Error('无法连接虚拟串口桥 ' + this.virtualUrl)); };
      });
      ws.onmessage = ev => {
        const data = ev.data;
        if (data instanceof ArrayBuffer) this.feed(new Uint8Array(data));
        else if (ArrayBuffer.isView(data)) this.feed(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
      };
      ws.onclose = () => {
        if (!this.connected || this.mode !== 'virtual' || this.ws !== ws) return;
        this.connected = false;
        this.writer = null;
        this.ws = null;
        this.stopMirror();
        this.onLog('warn', '虚拟串口桥已断开');
        this._emitState();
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
      this.mode = 'virtual';
      try { if (this.ws) this.ws.close(); } catch (_) {}
      this.ws = null;
      this.writer = null;
      throw e;
    } finally {
      this.connecting = false;
    }
  }
  async readLoop() {
    try {
      while (this.reading && this.reader) {
        const { value, done } = await this.reader.read();
        if (done) break;
        if (value && value.length) this.feed(value);
      }
    } catch (e) {
      if (this.reading) this.onLog('error', '串口读取失败: ' + (e && e.message || e));
    } finally {
      if (this.connected && !this.reading) return; /* disconnect() 会负责收尾 */
      if (this.connected) {
        this.connected = false;
        this.stopMirror();
        this._emitState();
        this.onLog('warn', '串口已断开');
      }
    }
  }
  async disconnect() {
    this.txAbort = true;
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
    try { if (this.reader) await this.reader.cancel(); } catch (_) {}
    try { if (this.reader) this.reader.releaseLock(); } catch (_) {}
    try { if (this.writer) this.writer.releaseLock(); } catch (_) {}
    try { if (this.port) await this.port.close(); } catch (_) {}
    this.reader = null; this.writer = null; this.port = null;
    if (this.connected) {
      this.connected = false;
      this.onLog('info', '串口已断开');
    }
    this._emitState();
  }
  startMirror(force) {
    if (!this.connected && !force) throw new Error('请先连接串口');
    if (this.mirroring) return;
    if (window.Runner && window.Runner.playing) window.Runner.stop();
    if (window.Model) window.Model.select([]);
    this.mirror.clear();
    this.mirroring = true;
    window.__serialMirroring = true;
    if (window.View) window.View.setRuntime([]);
    this.onLog('info', '开始镜像 0x0301; 0x0301 无 Frame 字段, 一次监视一帧');
    this._emitState();
    this.onMirror(0);
  }
  stopMirror() {
    if (!this.mirroring) return;
    this.mirroring = false;
    window.__serialMirroring = false;
    this.mirror.clear();
    if (window.View) window.View.setRuntime(null);
    this.onLog('info', '停止镜像, 回到设计画面');
    this._emitState();
    this.onMirror(0);
  }
  startRecord() {
    if (this.recording) return;
    this.recording = true;
    this.recordChunks = [];
    this.recordEvents = [];
    this.recordCount = 0;
    this.recordStartedAt = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    /* 录制开始时如果已经在镜像，把当前整屏作为 t=0 的快照，回放才能独立还原 */
    if (this.mirroring && this.mirror.size) {
      const frames = RMU.frameToSerialFrames([...this.mirror.values()], this._robotId(), 0);
      for (const frame of frames) {
        const copy = new Uint8Array(frame);
        this.recordChunks.push(copy);
        this.recordEvents.push({ t: 0, b64: bytesToB64(copy) });
        this.recordCount += copy.length;
      }
    }
    this.onLog('info', `开始录制 0x0301 串口数据${this.recordCount ? ` · 初始快照 ${this.recordCount}B` : ''}`);
    this.onRecord(this.recordCount);
    this._emitState();
  }
  captureJson() {
    const last = this.recordEvents.length ? this.recordEvents[this.recordEvents.length - 1].t : 0;
    return {
      version: 1, kind: 'rmui-capture', createdAt: new Date().toISOString(),
      duration: last, bytes: this.recordCount,
      events: this.recordEvents.map(e => ({ t: e.t, b64: e.b64 })),
    };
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
  feed(chunk) {
    if (!chunk || !chunk.length) return;
    if (this.recording) {
      const copy = new Uint8Array(chunk);
      this.recordChunks.push(copy);
      const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      this.recordEvents.push({ t: Math.max(0, Math.round(now - this.recordStartedAt)), b64: bytesToB64(copy) });
      this.recordCount += chunk.length;
      this.onRecord(this.recordCount);
    }
    this.decoder.feed(chunk);
  }
  _onPacket(p, raw) {
    const robotId = this._robotId();
    const clientId = (robotId + 0x100) & 0xffff;
    if (this.filter && (p.sender !== robotId || p.receiver !== clientId)) {
      this.mismatch++;
      if (this.mismatch === 1 || this.mismatch % 100 === 0) {
        this.onLog('warn', `忽略不匹配包 sender=${p.sender} receiver=${p.receiver} (期望 ${robotId}/${clientId}) ×${this.mismatch}`);
      }
      return;
    }
    if (!p.events.length) {
      this.onLog('warn', `RX 0x${p.contentId.toString(16)} ${p.bytes}B: 无事件`);
      return;
    }
    if (!this.mirroring) {
      this.onLog('rx', `RX 0x${p.contentId.toString(16)} ${p.bytes}B · ${p.events.length} 事件 (监视未开启)`);
      return;
    }
    this.onLog('rx', `RX 0x${p.contentId.toString(16)} ${p.bytes}B · ${p.events.length} 事件 · ${hex(raw, 12)}`);
    let changed = false;
    for (const ev of p.events) {
      if (ev.type === 'clearAll') {
        this.mirror.clear(); changed = true;
        this.onLog('del', 'CLEAR ALL');
      } else if (ev.type === 'clearLayer') {
        for (const [k, f] of [...this.mirror]) if (f.layer === ev.layer) this.mirror.delete(k);
        changed = true;
        this.onLog('del', `CLEAR LAYER ${ev.layer}`);
      } else if (ev.type === 'remove') {
        this.mirror.delete(ev.key); changed = true;
        this.onLog('del', `- ${ev.name}`);
      } else {
        const existed = this.mirror.has(ev.key);
        this.mirror.set(ev.key, ev.fig); changed = true;
        this.onLog(existed ? 'upd' : 'add', `${existed ? '~' : '+'} ${ev.name} ${ev.fig.type} L${ev.fig.layer}`);
      }
    }
    if (changed && window.View) {
      window.View.setRuntime([...this.mirror.values()]);
      this.onMirror(this.mirror.size);
    }
  }
  async sendFrame(figs, robotId) {
    if (!this.connected || !this.writer) throw new Error('串口未连接');
    if (this.mirroring) throw new Error('请先停止 From Robot 监视');
    if (window.Runner && window.Runner.playing) window.Runner.stop();
    this.busy = true;
    this.txAbort = false;
    this._emitState();
    try {
      const rid = robotId || this._robotId();
      const seq = this.txSeq;
      const clear = RMU.buildFrame(RMU.buildDeletePayload('all'), rid, seq);
      const packets = RMU.frameToSerialFrames(figs || [], rid, (seq + 1) & 0xff);
      const list = [clear, ...packets];
      this.txSeq = (this.txSeq + list.length) & 0xff;
      const totalBytes = list.reduce((a, f) => a + f.length, 0);
      this.onLog('tx', `TX 开始: ${list.length} 包 / ${totalBytes}B (清屏 + 当前帧)`);
      for (let i = 0; i < list.length; i++) {
        if (this.txAbort) { this.onLog('warn', 'TX 已取消'); break; }
        const frame = list[i];
        await this.writer.write(frame);
        this.onLog('tx', `TX ${i + 1}/${list.length} ${frame.length}B · ${hex(frame, 10)}`);
        this._emitState({ tx: i + 1, txTotal: list.length, txBytes: totalBytes });
        await delay(50);
      }
      this.onLog('info', `TX 完成: ${list.length} 包 / ${totalBytes}B`);
    } finally {
      this.busy = false;
      this._emitState();
    }
  }
}

window.SerialDecoder = SerialDecoder;
window.SerialSession = SerialSession;
window.decodeSerialPacket = decodePacket;
RMU.decodeSerialPacket = decodePacket;
RMU.unpackUiFigure = unpackFigure;

/* ---------------- UI ---------------- */
function initSerialUI() {
  const $ = s => document.querySelector(s);
  const modal = $('#modalSerial');
  if (!modal) return;
  const logBox = $('#serialLog');
  const mini = $('#serialMini');
  const miniStates = $('#serialMiniStates');
  const miniAuto = $('#serialMiniAuto');
  const timelineWrap = $('#serialMiniTimelineWrap');
  const timelineBtn = $('#serialMiniTimeline');
  const timelineMenu = $('#serialMiniTimelineMenu');
  const timelineRecordBtn = $('#timelineRecord');
  const timelinePlayBtn = $('#timelinePlay');
  const timelineClearBtn = $('#timelineClear');
  const timelineExportBtn = $('#timelineExport');
  const recordBtn = $('#serialRecord');
  const recordSave = $('#serialRecordSave');
  const recordJson = $('#serialRecordJson');
  const recordState = $('#serialRecordState');
  const modeSel = $('#serialMode');
  const webFields = $('#serialWebFields');
  const virtualFields = $('#serialVirtualFields');
  const virtualUrl = $('#serialVirtualUrl');
  const serialHint = $('#serialHint');
  const binFile = $('#serialBinFile');
  const elfFile = $('#serialElfFile');
  const hexBox = $('#serialHexBox');
  const hexInput = $('#serialHexInput');
  const session = new SerialSession({
    onLog: (level, text) => appendLog(level, text),
    onState: () => renderState(),
    onMirror: n => {
      $('#serialRx').textContent = session.mirroring ? `镜像 ${n} 图` : '';
      if (mini) $('#serialMiniText').textContent = session.mirroring ? `镜像中 · ${n} 图` : '镜像中';
    },
    onRecord: n => {
      if (recordState) recordState.textContent = session.recording ? `录制中 ${n}B` : (n ? `${n}B` : '');
    },
  });
  window.SerialUI = { session };

  function appendLog(level, text) {
    const line = document.createElement('div');
    line.className = 'serial-line ' + level;
    const d = new Date();
    const ts = d.toLocaleTimeString('zh-CN', { hour12: false });
    line.textContent = `[${ts}] ${text}`;
    const nearBottom = logBox.scrollHeight - logBox.scrollTop - logBox.clientHeight < 24;
    logBox.appendChild(line);
    while (logBox.childElementCount > 500) logBox.removeChild(logBox.firstChild);
    if (nearBottom) logBox.scrollTop = logBox.scrollHeight;
  }
  function applyMode() {
    const virtual = modeSel.value === 'virtual';
    if (webFields) webFields.hidden = virtual;
    if (virtualFields) virtualFields.hidden = !virtual;
    if (serialHint) serialHint.hidden = virtual;
    const connectBtn = $('#serialConnect');
    if (connectBtn) connectBtn.textContent = virtual ? '连接虚拟口' : '连接串口';
    modeSel.disabled = session.connected || session.connecting;
  }
  function parseHexText(text) {
    const clean = String(text || '').replace(/0x/gi, '').replace(/[\s,:-]+/g, '');
    if (!clean || clean.length % 2 || /[^0-9a-f]/i.test(clean)) return null;
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    return out;
  }
  function split0301(bytes) {
    const frames = [];
    let i = 0;
    while (i + 9 <= bytes.length) {
      if (bytes[i] !== 0xA5) { i++; continue; }
      const len = bytes[i + 1] | (bytes[i + 2] << 8);
      const total = 9 + len;
      if (i + total > bytes.length) break;
      frames.push(bytes.subarray(i, i + total));
      i += total;
    }
    return frames.length ? frames : [bytes];
  }
  let replayToken = 0;
  let probeSeq = 0;
  let elfSim = null;
  function stateOptionLabel(o) {
    if (o.text) return o.text;
    if (o.label) return o.label;
    const c = RMU.COLORS.find(x => x.key === o.color);
    return c ? c.label : '状态';
  }
  let autoTimer = null;
  let autoPos = 0;
  function stopAutoDemo() {
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
    if (miniAuto) {
      miniAuto.textContent = '自动演示';
      miniAuto.classList.remove('active');
    }
  }
  function toggleAutoDemo() {
    if (autoTimer) { stopAutoDemo(); return; }
    if (!elfSim || !elfSim.rows || !elfSim.rows.length) return;
    if (miniAuto) {
      miniAuto.textContent = '停止演示';
      miniAuto.classList.add('active');
    }
    autoPos = 0;
    autoTimer = setInterval(() => {
      if (!elfSim || !elfSim.rows.length || !session.mirroring) { stopAutoDemo(); return; }
      const row = elfSim.rows[autoPos % elfSim.rows.length];
      autoPos++;
      row.apply((row.index + 1) % row.field.options.length);
    }, 1200);
  }
  const timeline = { recording: false, playing: false, events: [], initial: {}, startedAt: 0, token: 0 };
  function timelineNow() { return typeof performance !== 'undefined' ? performance.now() : Date.now(); }
  function updateTimelineMenu() {
    if (timelineRecordBtn) timelineRecordBtn.textContent = timeline.recording ? '停止录制时间线' : '开始录制时间线';
    if (timelinePlayBtn) {
      timelinePlayBtn.textContent = timeline.playing ? '停止播放' : '播放时间线';
      timelinePlayBtn.disabled = !timeline.events.length && !timeline.playing;
    }
    if (timelineExportBtn) timelineExportBtn.disabled = !timeline.events.length;
    if (timelineBtn) timelineBtn.textContent = timeline.recording
      ? `时间线 ● ${timeline.events.length}`
      : (timeline.events.length ? `时间线 ${timeline.events.length}` : '时间线');
  }
  function stopTimelinePlay() {
    timeline.playing = false;
    timeline.token++;
    updateTimelineMenu();
  }
  function startTimelineRecord() {
    if (!elfSim) return;
    stopAutoDemo();
    stopTimelinePlay();
    timeline.events = [];
    timeline.initial = {};
    for (const row of elfSim.rows) timeline.initial[row.field.key] = row.index;
    timeline.startedAt = timelineNow();
    timeline.recording = true;
    appendLog('info', `开始录制时间线 · 初始 ${Object.keys(timeline.initial).length} 项`);
    updateTimelineMenu();
  }
  function stopTimelineRecord() {
    if (!timeline.recording) return;
    timeline.recording = false;
    const last = timeline.events.length ? timeline.events[timeline.events.length - 1].t : 0;
    appendLog('info', `时间线录制结束 · ${timeline.events.length} 次切换 / ${last}ms`);
    updateTimelineMenu();
  }
  function clearTimeline() {
    stopTimelineRecord();
    stopTimelinePlay();
    timeline.events = [];
    timeline.initial = {};
    updateTimelineMenu();
    appendLog('info', '时间线已清除');
  }
  async function playTimeline() {
    if (!elfSim || !timeline.events.length) return;
    stopAutoDemo();
    stopTimelineRecord();
    if (!session.mirroring) session.startMirror(true);
    const token = ++timeline.token;
    timeline.playing = true;
    updateTimelineMenu();
    appendLog('info', `播放时间线 · ${timeline.events.length} 次切换`);
    for (const row of elfSim.rows) {
      const idx = timeline.initial[row.field.key];
      if (Number.isFinite(idx) && idx >= 0 && idx < row.field.options.length) row.apply(idx);
    }
    let last = 0;
    for (const ev of timeline.events) {
      if (token !== timeline.token || !session.mirroring) break;
      const wait = Math.max(0, Number(ev.t || 0) - last);
      if (wait) await new Promise(r => setTimeout(r, wait));
      last = Number(ev.t || 0);
      if (token !== timeline.token || !session.mirroring) break;
      const row = elfSim.rows.find(r => r.field.key === ev.field);
      if (row && ev.idx >= 0 && ev.idx < row.field.options.length) row.apply(ev.idx);
    }
    if (token === timeline.token) {
      timeline.playing = false;
      appendLog('info', '时间线播放完成');
      updateTimelineMenu();
    }
  }
  function exportTimeline() {
    if (!timeline.events.length) return;
    const obj = {
      version: 1, kind: 'rmui-timeline', createdAt: new Date().toISOString(),
      initial: timeline.initial, events: timeline.events,
      duration: timeline.events[timeline.events.length - 1].t,
    };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }));
    a.download = `ui-timeline-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    appendLog('info', `导出时间线：${timeline.events.length} 次切换`);
  }
  function clearMiniStates() {
    stopAutoDemo();
    stopTimelineRecord();
    stopTimelinePlay();
    timeline.events = [];
    timeline.initial = {};
    if (miniStates) miniStates.innerHTML = '';
    if (miniAuto) miniAuto.hidden = true;
    if (timelineWrap) timelineWrap.hidden = true;
    if (timelineMenu) timelineMenu.hidden = true;
    elfSim = null;
  }
  function stateIndexFor(field, fig) {
    if (!fig) return 0;
    let idx = field.options.findIndex(o => (!o.text || o.text === fig.text) && (!o.color || o.color === fig.color));
    return idx < 0 ? 0 : idx;
  }
  function feedElfState(field, value, opts) {
    if (!elfSim) return;
    const idx = Number(value);
    const opt = field.options[idx];
    if (!opt) return;
    const base = elfSim.project.frames.default.find(f => f.name === field.target);
    if (!base) return;
    const fig = Object.assign({}, base);
    if (fig.type === 'text' && opt.text) fig.text = opt.text;
    if (opt.color) fig.color = opt.color;
    if (opt.geom) Object.assign(fig, opt.geom);
    if (!session.mirroring) session.startMirror(true);
    const frames = RMU.frameToSerialFrames([fig], Model.s.project.robotId, (elfSim.seq++) & 0xff);
    for (const frame of frames) session.feed(frame);
    if (timeline.recording && (!opts || opts.record !== false)) {
      timeline.events.push({ t: Math.max(0, Math.round(timelineNow() - timeline.startedAt)), field: field.key, idx });
      updateTimelineMenu();
    }
    appendLog('info', `模拟 0x0301 · ${field.label} → ${stateOptionLabel(opt)}`);
  }
  function closeStateMenus() {
    document.querySelectorAll('#serialMiniStates .mini-state-menu, #serialMiniTimelineMenu').forEach(m => { m.hidden = true; });
    document.querySelectorAll('#serialMiniStates .mini-state-btn, #serialMiniTimeline').forEach(b => b.setAttribute('aria-expanded', 'false'));
  }
  function renderMiniStates(project) {
    if (!miniStates) return;
    clearMiniStates();
    const fields = project && project.cLogic && project.cLogic.fields || [];
    if (!fields.length) return;
    if (miniAuto) miniAuto.hidden = false;
    if (timelineWrap) timelineWrap.hidden = false;
    timeline.events = [];
    timeline.initial = {};
    updateTimelineMenu();
    elfSim = { project, fields, seq: 0, rows: [] };
    for (const field of fields.slice(0, 6)) {
      const fig = project.frames.default.find(f => f.name === field.target);
      const idx = stateIndexFor(field, fig);
      const wrap = document.createElement('div');
      wrap.className = 'mini-state';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-sm mini-state-btn';
      btn.setAttribute('aria-haspopup', 'listbox');
      btn.setAttribute('aria-expanded', 'false');
      const short = field.label.replace(/\s*状态$/, '');
      const setBtn = i => { btn.textContent = `${short}: ${stateOptionLabel(field.options[i])}`; };
      setBtn(idx);
      const menu = document.createElement('div');
      menu.className = 'mini-state-menu';
      menu.setAttribute('role', 'listbox');
      menu.hidden = true;
      const items = [];
      let current = idx;
      const apply = (i, opts2) => {
        if (i < 0 || i >= field.options.length) return;
        current = i;
        feedElfState(field, i, opts2);
        setBtn(i);
        items.forEach((x, k) => {
          x.classList.toggle('active', k === i);
          x.setAttribute('aria-selected', k === i ? 'true' : 'false');
        });
      };
      field.options.forEach((o, i) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'mini-state-item' + (i === idx ? ' active' : '');
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', i === idx ? 'true' : 'false');
        item.textContent = stateOptionLabel(o);
        item.addEventListener('click', e => {
          e.stopPropagation();
          stopAutoDemo();
          apply(i);
          menu.hidden = true;
          btn.setAttribute('aria-expanded', 'false');
          btn.focus();
        });
        items.push(item);
        menu.appendChild(item);
      });
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const open = menu.hidden;
        closeStateMenus();
        if (open) {
          menu.hidden = false;
          btn.setAttribute('aria-expanded', 'true');
        }
      });
      wrap.appendChild(btn);
      wrap.appendChild(menu);
      miniStates.appendChild(wrap);
      elfSim.rows.push({ field, get index() { return current; }, apply });
    }
  }
  async function replayCapture(obj, label) {
    if (!obj || obj.kind !== 'rmui-capture' || !Array.isArray(obj.events) || !obj.events.length) {
      throw new Error('不是本工具的带时间戳串口录制');
    }
    clearMiniStates();
    if (session.mirroring) session.stopMirror();
    session.startMirror(true);
    const token = ++replayToken;
    minimize();
    appendLog('info', `按时间轴回放 · ${label} · ${obj.events.length} 段 / ${obj.duration || 0}ms`);
    let last = 0;
    for (const ev of obj.events) {
      if (token !== replayToken || !session.mirroring) break;
      const wait = Math.max(0, Number(ev.t || 0) - last);
      if (wait) await new Promise(r => setTimeout(r, wait));
      last = Number(ev.t || 0);
      if (token !== replayToken || !session.mirroring) break;
      session.feed(b64ToBytes(ev.b64));
    }
    if (token === replayToken) {
      appendLog('info', `时间轴回放完成 · 画布 ${session.mirror.size} 图`);
      renderState();
    }
  }
  async function replayBytes(bytes, label) {
    if (!bytes || !bytes.length) throw new Error('没有可回放的字节');
    clearMiniStates();
    if (session.mirroring) session.stopMirror();
    session.startMirror(true);
    const frames = split0301(bytes);
    const token = ++replayToken;
    minimize();
    appendLog('info', `本地回放 · ${label} · ${bytes.length}B / ${frames.length} 包`);
    for (const frame of frames) {
      if (token !== replayToken || !session.mirroring) break;
      session.feed(frame);
      await new Promise(r => setTimeout(r, 25));
    }
    if (token === replayToken) {
      appendLog('info', `本地回放完成 · 画布 ${session.mirror.size} 图`);
      if (session.mismatch) appendLog('warn', `${session.mismatch} 包被「只接收本机包」过滤；需要时取消勾选`);
      renderState();
    }
  }
  async function probeBridge() {
    const hint = $('#serialBridgeHint');
    if (!hint) return;
    if (session.connected) { hint.textContent = '已连接'; hint.classList.add('ok'); return; }
    const url = virtualUrl.value.trim();
    hint.textContent = '正在检测本机网桥…';
    hint.classList.remove('ok');
    const seq = ++probeSeq;
    const ok = await new Promise(resolve => {
      let settled = false;
      let ws;
      const finish = value => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (ws) {
          ws.onopen = ws.onerror = ws.onclose = null;
          try { ws.close(); } catch (_) {}
        }
        resolve(value);
      };
      const timer = setTimeout(() => finish(false), 1200);
      try { ws = new WebSocket(url); } catch (_) { finish(false); return; }
      ws.onopen = () => finish(true);
      ws.onerror = () => finish(false);
      ws.onclose = () => finish(false);
    });
    if (seq !== probeSeq) return;
    hint.textContent = ok ? '✓ 已发现网桥，可以直接连接；连接后自动开始监视' : '未发现网桥：先运行 node tools/vserial-bridge.js';
    hint.classList.toggle('ok', ok);
  }
  function renderState(st) {
    st = st || {};
    const virtual = modeSel.value === 'virtual';
    const connected = st.connected !== undefined ? st.connected : session.connected;
    $('#serialPortState').textContent = connected
      ? (virtual ? '虚拟串口已连接' : `已连接 · ${session.baud} baud`)
      : (virtual ? '虚拟串口未连接' : '未连接');
    $('#serialPortState').classList.toggle('ok', connected);
    $('#serialConnect').hidden = connected;
    $('#serialDisconnect').hidden = !connected;
    if (mini && !session.mirroring) mini.hidden = true;
    if (mini && session.mirroring && !modal.hidden) mini.hidden = true;
    $('#serialSend').disabled = !connected || session.busy || session.mirroring;
    $('#serialMirror').disabled = !connected;
    $('#serialMirror').textContent = session.mirroring ? '停止监视' : '开始监视';
    $('#serialRobotId').textContent = String(Model.s.project.robotId || 1);
    const bridgeHint = $('#serialBridgeHint');
    if (bridgeHint && virtual && connected) {
      bridgeHint.textContent = session.mirroring ? '✓ 已连接，正在监视' : '✓ 已连接';
      bridgeHint.classList.add('ok');
    }
    if (st.tx && st.txTotal) $('#serialTx').textContent = `${st.tx}/${st.txTotal} 包 · ~${st.txBytes}B`;
    else if (!session.busy) $('#serialTx').textContent = '';
    if (recordBtn) {
      recordBtn.disabled = !(connected || session.mirroring || session.recording);
      recordBtn.textContent = session.recording ? '停止录制' : '开始录制';
    }
    if (recordSave) recordSave.hidden = session.recording || !session.recordCount;
    if (recordJson) recordJson.hidden = session.recording || !session.recordEvents.length;
    if (recordState && session.recording) recordState.textContent = `录制中 ${session.recordCount}B`;
    applyMode();
  }
  function runSelfTest() {
    const out = $('#serialSelfResult');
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

  function open() {
    modal.hidden = false;
    if (mini) mini.hidden = true;
    renderState();
    if (modeSel.value === 'web' && !('serial' in navigator)) {
      appendLog('warn', '当前浏览器不支持 Web Serial; 请用 Chrome/Edge + https/localhost, 或切换到虚拟串口');
    }
    if (modeSel.value === 'virtual') probeBridge();
  }
  function minimize() {
    modal.hidden = true;
    if (mini) mini.hidden = false;
  }
  async function shutdown() {
    session.stopMirror();
    clearMiniStates();
    await session.disconnect();
    modal.hidden = true;
    if (mini) mini.hidden = true;
    window.__serialMirroring = false;
  }
  function bind(id, fn) {
    const el = document.getElementById(id);
    if (el) el.addEventListener('click', fn);
  }
  bind('btnSerial', open);
  bind('serialConnect', async () => {
    probeSeq++;
    try {
      if (modeSel.value === 'virtual') {
        let lastErr = null;
        for (let i = 0; i < 4; i++) {
          try { await session.connectVirtual(virtualUrl.value); lastErr = null; break; }
          catch (e) {
            lastErr = e;
            if (i < 3) {
              appendLog('warn', `网桥未就绪，${i + 1}/3 次重试…`);
              await new Promise(r => setTimeout(r, 1000));
            }
          }
        }
        if (lastErr) throw lastErr;
        if (!session.mirroring) session.startMirror();
        minimize();
      } else {
        await session.connect({
          baudRate: +$('#serialBaud').value,
          dataBits: +$('#serialDataBits').value,
          stopBits: +$('#serialStopBits').value,
          parity: $('#serialParity').value,
        });
      }
    } catch (e) {
      appendLog('error', '连接失败: ' + (e && e.message || e));
    }
    renderState();
  });
  bind('serialDisconnect', async () => {
    await session.disconnect();
    renderState();
    if (modeSel.value === 'virtual') probeBridge();
  });
  bind('serialSend', async () => {
    try {
      await session.sendFrame(Model.curFigs(), Model.s.project.robotId);
    } catch (e) {
      appendLog('error', '发送失败: ' + (e && e.message || e));
    }
    renderState();
  });
  bind('serialMirror', () => {
    try {
      if (session.mirroring) {
        session.stopMirror();
        modal.hidden = false;
        if (mini) mini.hidden = true;
      } else {
        session.startMirror();
        minimize();
      }
    } catch (e) {
      appendLog('error', e.message || String(e));
    }
    renderState();
  });
  bind('serialMiniAuto', toggleAutoDemo);
  if (timelineBtn) {
    timelineBtn.addEventListener('click', e => {
      e.stopPropagation();
      const open = timelineMenu.hidden;
      closeStateMenus();
      if (open) {
        timelineMenu.hidden = false;
        timelineBtn.setAttribute('aria-expanded', 'true');
        updateTimelineMenu();
      }
    });
  }
  if (timelineRecordBtn) timelineRecordBtn.addEventListener('click', e => {
    e.stopPropagation();
    if (timeline.recording) stopTimelineRecord(); else startTimelineRecord();
    timelineMenu.hidden = true;
    timelineBtn.setAttribute('aria-expanded', 'false');
  });
  if (timelinePlayBtn) timelinePlayBtn.addEventListener('click', e => {
    e.stopPropagation();
    timelineMenu.hidden = true;
    timelineBtn.setAttribute('aria-expanded', 'false');
    if (timeline.playing) stopTimelinePlay(); else playTimeline();
  });
  if (timelineClearBtn) timelineClearBtn.addEventListener('click', e => {
    e.stopPropagation();
    clearTimeline();
    timelineMenu.hidden = true;
    timelineBtn.setAttribute('aria-expanded', 'false');
  });
  if (timelineExportBtn) timelineExportBtn.addEventListener('click', e => {
    e.stopPropagation();
    exportTimeline();
    timelineMenu.hidden = true;
    timelineBtn.setAttribute('aria-expanded', 'false');
  });
  bind('serialMiniStop', () => {
    session.stopMirror();
    clearMiniStates();
    if (mini) mini.hidden = true;
    modal.hidden = false;
    renderState();
  });
  bind('serialMiniOpen', () => {
    modal.hidden = false;
    if (mini) mini.hidden = true;
    renderState();
  });
  bind('serialClearLog', () => { logBox.textContent = ''; });
  bind('serialRecord', () => {
    if (session.recording) session.stopRecord();
    else session.startRecord();
    renderState();
  });
  bind('serialRecordSave', () => {
    const bytes = session.recordData();
    if (!bytes.length) return;
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
    a.download = `ui-capture-${stamp}.bin`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    appendLog('info', `下载录制：${bytes.length}B`);
  });
  bind('serialRecordJson', () => {
    const obj = session.captureJson();
    if (!obj.events.length) return;
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ui-capture-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    appendLog('info', `下载时间轴：${obj.events.length} 段 / ${obj.duration}ms`);
  });
  bind('serialSelfTest', runSelfTest);
  bind('serialLoopCurrent', async () => {
    try {
      const figs = Model.curFigs();
      if (!figs.length) throw new Error('当前帧没有图形');
      const bytes = RMU.concatFrames(RMU.frameToSerialFrames(figs, Model.s.project.robotId, 0));
      await replayBytes(bytes, '当前帧');
    } catch (e) {
      appendLog('error', '回放失败: ' + (e && e.message || e));
    }
  });
  bind('serialReplayBin', () => binFile.click());
  binFile.addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (/\.json$/i.test(file.name)) {
        const obj = JSON.parse(await file.text());
        await replayCapture(obj, file.name);
        return;
      }
      let bytes;
      if (/\.(txt|hex)$/i.test(file.name)) {
        bytes = parseHexText(await file.text());
        if (!bytes) throw new Error('文件里没有合法十六进制');
      } else {
        bytes = new Uint8Array(await file.arrayBuffer());
      }
      await replayBytes(bytes, file.name);
    } catch (err) {
      appendLog('error', '回放失败: ' + (err && err.message || err));
    }
  });
  bind('serialReplayElf', () => elfFile.click());
  elfFile.addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const p = RMU.importElf(new Uint8Array(await file.arrayBuffer()), file.name);
      const figs = p.frames.default || [];
      if (!figs.length) throw new Error('ELF 里没有可回放的图形');
      const bytes = RMU.concatFrames(RMU.frameToSerialFrames(figs, Model.s.project.robotId, 0));
      const mode = (p._importInfo && p._importInfo.mode) || 'ELF';
      appendLog('info', `ELF 提取：${figs.length} 图 · ${mode}`);
      await replayBytes(bytes, file.name + ' · ELF');
      renderMiniStates(p);
    } catch (err) {
      appendLog('error', 'ELF 回放失败: ' + (err && err.message || err));
    }
  });
  bind('serialHexToggle', () => {
    if (!hexBox) return;
    hexBox.hidden = !hexBox.hidden;
    if (!hexBox.hidden) hexInput.focus();
  });
  bind('serialHexCancel', () => { if (hexBox) hexBox.hidden = true; });
  bind('serialHexSend', async () => {
    const bytes = parseHexText(hexInput.value);
    if (!bytes) { appendLog('error', 'Hex 格式不对：需要偶数个十六进制字符'); return; }
    if (hexBox) hexBox.hidden = true;
    hexInput.value = '';
    try { await replayBytes(bytes, '粘贴 Hex'); }
    catch (e) { appendLog('error', '回放失败: ' + (e && e.message || e)); }
  });
  bind('serialCopyBridge', async () => {
    const cmd = 'node tools/vserial-bridge.js';
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(cmd);
      else throw new Error('clipboard unavailable');
      appendLog('info', '已复制：' + cmd);
    } catch (_) {
      appendLog('warn', '复制失败，请手动执行：' + cmd);
    }
  });
  bind('serialDownloadLauncher', () => {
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
  });
  if (window.Model) window.Model.on(() => { if (!modal.hidden) renderState(); });
  $('#serialFilter').addEventListener('change', e => {
    session.filter = e.target.checked;
    appendLog('info', e.target.checked ? '只接收本机 ID 包' : '接收所有包');
  });
  modeSel.addEventListener('change', async () => {
    try { localStorage.setItem('rmu_serial_mode', modeSel.value); } catch (_) {}
    if (session.connected) await session.disconnect();
    applyMode();
    renderState();
    appendLog('info', modeSel.value === 'virtual'
      ? '已切换到虚拟串口：先运行 node tools/vserial-bridge.js，再点「连接虚拟口」'
      : '已切换到真实串口：点「连接串口」选择 Web Serial 设备');
    if (modeSel.value === 'virtual') probeBridge();
  });
  virtualUrl.addEventListener('change', () => {
    try { localStorage.setItem('rmu_serial_url', virtualUrl.value.trim()); } catch (_) {}
    if (modeSel.value === 'virtual') probeBridge();
  });
  document.addEventListener('click', e => {
    if (miniStates && !e.target.closest('.mini-state')) closeStateMenus();
  });
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeStateMenus();
  }, true);
  modal.addEventListener('click', e => {
    if (e.target.closest('[data-close]') || e.target.classList.contains('modal-backdrop')) {
      e.preventDefault();
      if (session.mirroring) minimize();
      else shutdown();
    }
  });
  window.addEventListener('keydown', e => {
    if (modal.hidden) {
      if (mini && !mini.hidden && e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        session.stopMirror();
        mini.hidden = true;
        modal.hidden = false;
        renderState();
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (session.mirroring) minimize();
      else shutdown();
      return;
    }
    if (!session.mirroring) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    e.stopPropagation();
    if (['Delete', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
  }, true);
  try {
    const savedMode = localStorage.getItem('rmu_serial_mode');
    if (savedMode === 'virtual') modeSel.value = 'virtual';
    const savedUrl = localStorage.getItem('rmu_serial_url');
    if (savedUrl) virtualUrl.value = savedUrl;
  } catch (_) {}
  applyMode();
  renderState();
}

if (typeof document !== 'undefined' && document.getElementById('modalSerial')) initSerialUI();
})();
