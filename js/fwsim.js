/* ============================================================
 * RM-JIT-UI / fwsim.js —— 固件 UI 行为仿真 + 客户端模型
 *
 * 目的：不再只画"某一帧"，而是复现固件在**时间轴**上真正发出的 0x0301 包序列，
 *       再用一个"客户端模型"按客户端规则逐包应用，看最终屏幕上剩下什么。
 *
 * 两块：
 *   1) FwSim  —— 按时隙发送 UI 工程当前值的 0x0301 字节帧。部署模式按名称
 *                分开发送 DELETE 和 ADD，诊断模式发送 CHANGE 并可开启周期 ADD。
 *   2) Client —— 客户端模型，规则来自官方协议 + JIT-RM-RC 实车记录：
 *                · ADD 同名 = 覆盖（RC DEV-20261125-06 实车确认）
 *                · CHANGE 只改已存在的图元，找不到就丢包（RC DEV-20261125-06）
 *                · CHANGE 的 color 不生效（RC DEV-20261124-13/14 实车确认）
 *                · 字符显示上限 20 格（DEV-13：21 字符的 [X] 被截）
 *                · 删层 / 清屏
 *   客户端重启会清空本地 UI（DEV-20261125-02），由所选发送模式恢复图元。
 * ============================================================ */
'use strict';
(function () {
const RMU = window.RMU = window.RMU || {};

/* 客户端字符显示上限：DEV-20261124-13 实测 21 字符末尾被截，之后统一按 18 字符 */
RMU.CLIENT_MAX_CELLS = 20;
/* 固件 referee_send 每帧固定延时（ms），RC referee.c: kernel_task_delay(34) */
RMU.FW_SEND_BLOCK_MS = 34;
/* 全量重绘节拍（RC v12 referee_task.c：200ms 采样 + 300ms 自愈，每拍最多 1 包） */
RMU.FW_REDRAW_STEP_MS = 300;

/* ---------------- 客户端模型 ---------------- */
function createClient() {
  return { layers: new Map(), log: [] };
}

function layerOf(c, layer) {
  if (!c.layers.has(layer)) c.layers.set(layer, new Map());
  return c.layers.get(layer);
}

function clientEvents(pkt) {
  if (pkt.events) return pkt.events;
  if (pkt.op === 'delAll') return [{ type: 'clearAll' }];
  if (pkt.op === 'delLayer') return [{ type: 'clearLayer', layer: pkt.layer }];
  const figs = pkt.figs || (pkt.op === 'del' ? [{ name: pkt.name, layer: pkt.layer }] : []);
  return figs.map(fig => ({ type: { change: 'update', del: 'remove' }[pkt.op] || pkt.op, key: fig.name, name: fig.name, fig }));
}

function applyEvent(c, ev) {
  if (ev.type === 'clearAll') { c.layers.clear(); return { ok: true, kind: 'clear' }; }
  if (ev.type === 'clearLayer') { c.layers.delete(ev.layer); return { ok: true, kind: 'delLayer' }; }
  const layer = ev.fig.layer;
  const prev = c.layers.get(layer)?.get(ev.key);
  if (ev.type === 'remove') {
    c.layers.get(layer)?.delete(ev.key);
    return { ok: true, name: ev.name, kind: 'del' };
  }
  if (ev.type === 'add') {
    layerOf(c, layer).set(ev.key, { ...ev.fig, _shown: true });
    return { ok: true, name: ev.name, kind: prev ? 'overwrite' : 'create' };
  }
  const next = { ...prev, ...ev.fig, color: prev.color };
  const colorIgnored = prev.color !== ev.fig.color;
  const textTail = ev.fig.type === 'text' && prev.type === 'text' ? prev.text.slice(ev.fig.text.length) : '';
  if (textTail) next.text += textTail;
  if (colorIgnored) next._colorStale = true;
  layerOf(c, layer).set(ev.key, next);
  return { ok: true, name: ev.name, kind: 'change', colorIgnored, textTail: textTail.length };
}

const Client = {
  create: createClient,
  /** 按包应用解码后的事件。缺少 CHANGE 目标时保留收包前画面。 */
  apply(c, pkt) {
    const events = clientEvents(pkt);
    const missing = new Set();
    const presence = new Map();
    for (const ev of events) {
      if (!ev.fig) continue;
      const key = `${ev.fig.layer}:${ev.key}`;
      if (ev.type === 'update' && !(presence.get(key) ?? c.layers.get(ev.fig.layer)?.has(ev.key))) missing.add(ev);
      if (ev.type === 'add' || ev.type === 'remove') presence.set(key, ev.type === 'add');
    }
    const reason = missing.size ? 'missing-target' : null;
    const results = missing.size
      ? events.map(ev => ({ ok: false, name: ev.name, kind: missing.has(ev) ? 'dropped' : 'packet-dropped' }))
      : events.map(ev => applyEvent(c, ev));
    const rec = { t: pkt.t, op: pkt.op, results, reason };
    c.log.push(rec);
    if (c.log.length > 400) c.log.shift();
    return rec;
  },
  /** 客户端当前画面（按层号升序 = 客户端覆盖顺序，大层在上） */
  figures(c, opts) {
    const out = [];
    const keys = [...c.layers.keys()].sort((a, b) => a - b);
    for (const k of keys) for (const f of c.layers.get(k).values()) out.push(RMU.clientVisible(f, opts));
    return out;
  },
  clear(c) { c.layers.clear(); },
};

/** 按客户端规则裁剪一个图元（目前只有字符截断） */
RMU.clientVisible = function (f, opts) {
  if (f.type !== 'text') return f;
  const max = (opts && opts.maxCells) || RMU.CLIENT_MAX_CELLS;
  let text = String(f.text || '');
  if (text.length > max) text = text.slice(0, max);
  return Object.assign({}, f, { text, _clipped: text.length !== String(f.text || '').length });
};

/* ---------------- 固件发送行为 ---------------- */

/** 按仿真的时钟、包间隔和字节预算发送字节，客户端只接收解码器输出。 */
function createSession(project, opts) {
  const options = Object.assign({
    stepMs: RMU.FW_REDRAW_STEP_MS,
    blockMs: RMU.FW_SEND_BLOCK_MS,
    redraw: true,
    clearOnBoot: true,
    updatePolicy: 'change',
    maxCells: RMU.CLIENT_MAX_CELLS,
    robotId: project.robotId || 1,
    frame: project.cur,
  }, opts || {});
  options.blockMs = Math.max(RMU.FW_SEND_BLOCK_MS, Number.isFinite(options.blockMs) ? options.blockMs : RMU.FW_SEND_BLOCK_MS);
  options.stepMs = Math.max(options.blockMs, Number.isFinite(options.stepMs) ? options.stepMs : RMU.FW_REDRAW_STEP_MS);
  const senderId = options.senderId ?? options.robotId;
  const receiverId = options.receiverId ?? (senderId + 0x100);
  if (![senderId, receiverId].every(id => Number.isInteger(id) && id >= 0 && id <= 0xFFFF)) {
    throw new Error('发送方和接收方 ID 必须为 0～65535 的整数');
  }
  const seasonBudget = [7, 9].includes(options.robotId % 100) ? 5120 : 3720;
  const byteBudget = Number.isFinite(options.byteBudget) ? Math.max(120, Math.min(seasonBudget, options.byteBudget)) : seasonBudget;
  options.senderId = senderId;
  options.receiverId = receiverId;
  options.byteBudget = byteBudget;
  const snapshot = JSON.parse(JSON.stringify(project));
  const sourceFigs = snapshot.frames[options.frame] || [];
  const projectFigures = RMU.projectFigures || (list => list);
  const figs = projectFigures(sourceFigs);
  if (RMU.Dynamic) RMU.Dynamic.ensure(snapshot);
  const dynamicNames = figs.filter(f => RMU.figureRole(f) === 'dynamic').map(f => f.name);
  const keys = figs.map(f => f.name);
  const initial = new Map(figs.map(f => [f.name, f]));
  const evaluate = options.sample || (t => sourceFigs.map(f => RMU.figureRole(f) === 'dynamic' && RMU.Dynamic
    ? RMU.Dynamic.apply(f, snapshot, t / 1000) : f));
  const packets = [];
  const byteFrames = [];
  const captureEvents = [];
  const stream = new RMU.ClientStream({ address: { senderId, receiverId }, maxCells: options.maxCells });
  const recent = [];
  const lastSent = new Map();
  let recentBytes = 0;
  let totalBytes = 0;
  let seq = 0;
  let clock = 0;
  let booted = false;
  let clearPending = options.clearOnBoot;
  let bootNames = keys.slice();
  let replacing = [];
  let redrawIdx = 0;
  let nextRedrawAt = options.stepMs;
  let nextSlot = 0;
  let preferText = false;
  let changeIdx = 0;
  let manual = null;

  function emit(t, op, batch) {
    const code = { add: 1, change: 2, del: 3 }[op];
    const encoded = batch.map(f => ({ ...f, _op: code }));
    const pack = op === 'delAll' ? RMU.buildDeletePayload('all') : RMU.frameToPackets(encoded, senderId)[0];
    const frame = RMU.buildFrame(pack, senderId, seq, receiverId);
    while (recent.length && recent[0].t <= t - 1000) recentBytes -= recent.shift().bytes;
    if (recentBytes + frame.length > byteBudget) return null;
    recent.push({ t, bytes: frame.length });
    recentBytes += frame.length;
    seq = (seq + 1) & 0xff;
    byteFrames.push(frame);
    totalBytes += frame.length;
    captureEvents.push({ t, raw: frame });
    stream.feed(frame, t);
    const packet = { t, op, figs: encoded, frames: [frame], byteLen: frame.length, trace: stream.trace.at(-1) };
    packets.push(packet);
    for (const f of batch) {
      if (op === 'del') lastSent.delete(f.name);
      else lastSent.set(f.name, wireValue(f));
    }
    if (batch.length) preferText = batch[0].type !== 'text';
    return packet;
  }

  function batchNames(names, values) {
    const text = names.find(name => values.get(name).type === 'text');
    const gfx = names.filter(name => values.get(name).type !== 'text');
    if (text && (preferText || !gfx.length)) return [text];
    const count = [7, 5, 2, 1].find(n => n <= gfx.length);
    return gfx.slice(0, count || 0);
  }

  function slot(t) {
    if (clearPending) {
      const packet = emit(t, 'delAll', []);
      if (packet) clearPending = false;
      return packet;
    }
    const values = new Map(initial);
    for (const f of projectFigures(manual || evaluate(t))) if (initial.has(f.name)) values.set(f.name, f);
    if (bootNames.length) {
      const batch = batchNames(bootNames, values);
      const packet = emit(t, 'add', batch.map(name => values.get(name)));
      if (packet) {
        bootNames = bootNames.filter(name => !batch.includes(name));
        if (!bootNames.length) nextRedrawAt = t + options.stepMs;
      }
      return packet;
    }
    if (replacing.length) {
      const packet = emit(t, 'add', replacing.map(name => values.get(name)));
      if (packet) replacing = [];
      return packet;
    }
    if (options.redraw && keys.length && t >= nextRedrawAt) {
      const packet = emit(t, 'add', [values.get(keys[redrawIdx])]);
      if (packet) {
        redrawIdx = (redrawIdx + 1) % keys.length;
        nextRedrawAt = t + options.stepMs;
      }
      return packet;
    }
    const order = dynamicNames.slice(changeIdx).concat(dynamicNames.slice(0, changeIdx));
    const dirty = order.filter(name => wireValue(values.get(name)) !== lastSent.get(name));
    const batch = batchNames(dirty, values);
    if (!batch.length) return null;
    const op = options.updatePolicy === 'replace' ? 'del' : 'change';
    const packet = emit(t, op, batch.map(name => values.get(name)));
    if (packet) {
      changeIdx = (dynamicNames.indexOf(batch.at(-1)) + 1) % dynamicNames.length;
      if (op === 'del') replacing = batch;
    }
    return packet;
  }

  function boot() {
    if (booted) return;
    booted = true;
    slot(0);
    nextSlot = options.blockMs;
  }
  function update(nextFigs) {
    manual = nextFigs.map(f => ({ ...f }));
    boot();
  }
  function advance(ms) {
    const previous = packets.length;
    boot();
    const duration = Number(ms);
    const end = clock + (Number.isFinite(duration) ? Math.max(0, duration) : 0);
    while (nextSlot <= end) {
      slot(nextSlot);
      nextSlot += options.blockMs;
    }
    clock = end;
    return packets.slice(previous);
  }
  function reconnect() {
    boot();
    captureEvents.push({ t: clock, kind: 'reset' });
    stream.reset(clock);
    if (options.updatePolicy === 'replace') {
      bootNames = keys.slice();
      lastSent.clear();
      replacing = [];
    }
    return { t: clock, cleared: true };
  }

  return {
    client: stream.client,
    stream, trace: stream.trace,
    get packets() { return packets; },
    get clock() { return clock; },
    get byteFrames() { return byteFrames; },
    get byteStats() { return { packets: byteFrames.length, bytes: totalBytes }; },
    get figures() { return stream.figures; },
    capture: () => RMU.makeCapture(captureEvents, totalBytes, { source: 'simulation', frame: options.frame, senderId, receiverId }),
    boot, update, advance, reconnect,
    options,
  };
}

function wireValue(f) {
  const figure = RMU.encodeFigure(f).join(',');
  return f.type === 'text' ? figure + ';' + RMU.textBytes(RMU.textPayload(f)).join(',') : figure;
}

RMU.Client = Client;
RMU.FwSim = { createSession };
})();
