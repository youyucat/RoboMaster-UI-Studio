/* ============================================================
 * RM-JIT-UI / fwsim.js —— 固件 UI 行为仿真 + 客户端模型
 *
 * 目的：不再只画"某一帧"，而是复现固件在**时间轴**上真正发出的 0x0301 包序列，
 *       再用一个"客户端模型"按客户端规则逐包应用，看最终屏幕上剩下什么。
 *
 * 两块：
 *   1) FwSim  —— 把 UI 工程里的静态/动态图元 + 状态绑定，还原成固件的发送行为：
 *                开机一次性 ADD、状态变化时 CHANGE、周期重发（16 步 / 150ms）。
 *   2) Client —— 客户端模型，规则来自官方协议 + JIT-RM-RC 实车记录：
 *                · ADD 同名 = 覆盖（RC DEV-20261125-06 实车确认）
 *                · CHANGE 只改已存在的图元，找不到就丢包（RC DEV-20261125-06）
 *                · CHANGE 的 color 不生效（RC DEV-20261124-13/14 实车确认）
 *                · 字符显示上限 20 格（DEV-13：21 字符的 [X] 被截）
 *                · 删层 / 清屏
 *   3) 客户端重启会清空本地 UI，固件不重发就永远回不来（DEV-20261125-02）
 * ============================================================ */
'use strict';
(function () {
const RMU = window.RMU = window.RMU || {};

/* 客户端字符显示上限：DEV-20261124-13 实测 21 字符末尾被截，之后统一按 18 字符 */
RMU.CLIENT_MAX_CELLS = 20;
/* 固件 referee_send 每帧固定延时（ms），RC referee.c: kernel_task_delay(34) */
RMU.FW_SEND_BLOCK_MS = 34;
/* 全量重绘节拍（RC referee_ui_redraw_tick: 150ms × 16 步） */
RMU.FW_REDRAW_STEP_MS = 150;

/* ---------------- 客户端模型 ---------------- */
function createClient() {
  return { layers: new Map(), seq: 0, log: [] };   // layers: Map(layer -> Map(name -> fig))
}

function layerOf(c, layer) {
  if (!c.layers.has(layer)) c.layers.set(layer, new Map());
  return c.layers.get(layer);
}

function applyFigure(c, fig, op) {
  const L = layerOf(c, fig.layer);
  const prev = L.get(fig.name);
  if (op === 'add') {
    /* ADD 同名 = 覆盖（保留旧的颜色？不 —— ADD 带完整字段，颜色会更新） */
    L.set(fig.name, Object.assign({}, prev || {}, fig, { _shown: true }));
    return { ok: true, kind: prev ? 'overwrite' : 'create' };
  }
  if (op === 'change') {
    /* CHANGE 找不到目标 → 整包丢弃 */
    if (!prev) return { ok: false, kind: 'dropped' };
    const next = Object.assign({}, prev, fig);
    /* 客户端对 CHANGE 的 color 不敏感 */
    next.color = prev.color;
    next._colorStale = true;
    L.set(fig.name, next);
    return { ok: true, kind: 'change' };
  }
  return { ok: false, kind: 'noop' };
}

const Client = {
  create: createClient,
  /** 应用一个包。pkt = { op:'add'|'change'|'delLayer'|'delAll'|'del', layer?, figs?, t? } */
  apply(c, pkt) {
    const rec = { t: pkt.t, op: pkt.op, results: [] };
    if (pkt.op === 'delAll') { c.layers.clear(); rec.results.push({ ok: true, kind: 'clear' }); }
    else if (pkt.op === 'delLayer') { c.layers.delete(pkt.layer); rec.results.push({ ok: true, kind: 'delLayer' }); }
    else if (pkt.op === 'del') {
      const L = c.layers.get(pkt.layer); if (L) L.delete(pkt.name);
      rec.results.push({ ok: true, kind: 'del' });
    } else {
      for (const f of pkt.figs || []) {
        let op = pkt.op;
        if (op === 'text') op = f._op || 'change';   /* 字符包自带操作码 */
        rec.results.push(Object.assign({ name: f.name }, applyFigure(c, f, op)));
      }
    }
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
  clear(c) { c.layers.clear(); c.log.length = 0; },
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

/**
 * 从 UI 工程推导出"固件会怎么发"：
 *   - 静态图元：开机 ADD 一次
 *   - 动态图元：开机 ADD 一次（建立图元），之后状态变化时 CHANGE
 *   - 周期重发：每 stepMs 重发 1 个图元（模拟 RC 的 16 步全量 ADD 自愈）
 */
function createSession(project, opts) {
  const options = Object.assign({
    stepMs: RMU.FW_REDRAW_STEP_MS,
    blockMs: RMU.FW_SEND_BLOCK_MS,
    redraw: true,
    maxCells: RMU.CLIENT_MAX_CELLS,
    bytes: true,                  // 同时产出真实 0x0301 字节帧（SOF/len/seq/CRC8/CRC16）
    robotId: 3,
  }, opts || {});

  const figs = (project.frames[project.cur] || []).map(f => Object.assign({}, f));
  const statics = figs.filter(f => RMU.figureRole(f) !== 'dynamic');
  const dynamics = figs.filter(f => RMU.figureRole(f) === 'dynamic');

  const client = createClient();
  const packets = [];
  const byteFrames = [];          // 真实 0x0301 字节帧（可选）
  let seq = 0;
  let clock = 0;
  let booted = false;
  let redrawIdx = 0;
  let nextRedrawAt = 0;
  let lastSent = new Map();      // name -> 上一次发出的图元（diff 用）

  const emit = (pkt) => {
    pkt.t = clock;
    packets.push(pkt);
    Client.apply(client, pkt);
    if (pkt.op === 'add' || pkt.op === 'change') for (const f of pkt.figs) lastSent.set(f.name, f);
    /* 真实字节帧：SOF+len+seq+CRC8+cmd_id+content/sender/receiver+payload+CRC16 */
    if (options.bytes) {
      let frames;
      if (pkt.op === 'delAll') frames = [RMU.buildFrame(RMU.buildDeletePayload('all'), options.robotId, seq)];
      else if (pkt.op === 'delLayer') frames = [RMU.buildFrame(RMU.buildDeletePayload('layer', pkt.layer), options.robotId, seq)];
      else frames = RMU.frameToSerialFrames(pkt.figs, options.robotId, seq);
      pkt.frames = frames;
      pkt.byteLen = frames.reduce((a, f) => a + f.length, 0);
      seq = (seq + frames.length) & 0xff;
      for (const f of frames) byteFrames.push(f);
    }
    clock += options.blockMs;     // 每帧固定阻塞
    return pkt;
  };

  /** 把一帧图元按 0x0101/0102/0103/0104 拆包（字符单独成包） */
  function emitGroup(list, op) {
    const gfx = list.filter(f => f.type !== 'text');
    const txt = list.filter(f => f.type === 'text');
    const chunks = [];
    for (const t of txt) chunks.push([t]);
    for (let i = 0; i < gfx.length; i += 7) chunks.push(gfx.slice(i, i + 7));
    const out = [];
    for (const g of chunks) {
      if (!g.length) continue;
      out.push(emit({ op, figs: g.map(f => withOp(f, op === 'change' ? 2 : 1)) }));
    }
    return out;
  }
  function withOp(f, code) { return Object.assign({}, f, { _op: code }); }

  function boot() {
    if (booted) return;
    booted = true;
    emit({ op: 'delAll' });
    emitGroup(figs, 'add');
    nextRedrawAt = clock + options.stepMs;
  }

  /** 状态变化：只发变化了的那几个（真实固件就是这么做的） */
  function update(nextFigs) {
    boot();
    const changed = [];
    for (const f of nextFigs) {
      const prev = lastSent.get(f.name);
      if (!prev) { changed.push(f); continue; }
      if (differs(prev, f)) changed.push(f);
    }
    if (!changed.length) return [];
    return emitGroup(changed, 'change');
  }

  /** 推进时间：按 stepMs 每步重发 1 个图元（内容不变，只是让客户端能自愈） */
  function advance(ms) {
    boot();
    const end = clock + ms;
    const sent = [];
    while (options.redraw && nextRedrawAt <= end) {
      if (nextRedrawAt > clock) clock = nextRedrawAt;
      const f = figs[redrawIdx % Math.max(1, figs.length)];
      redrawIdx++;
      if (f) sent.push(emit({ op: 'add', figs: [withOp(f, 1)] }));
      nextRedrawAt = clock + options.stepMs;
    }
    if (end > clock) clock = end;
    return sent;
  }

  /** 客户端重启/切视角：本地 UI 被清空，之后要靠固件重发慢慢长回来 */
  function reconnect() {
    Client.clear(client);
    return { t: clock, cleared: true };
  }

  return {
    get client() { return client; },
    get packets() { return packets; },
    get clock() { return clock; },
    /** 真实 0x0301 字节帧序列（concatFrames 之后可直接写串口 / 存 .bin） */
    get byteFrames() { return byteFrames; },
    get byteStats() {
      return { packets: byteFrames.length, bytes: byteFrames.reduce((a, f) => a + f.length, 0) };
    },
    get figures() { return Client.figures(client, { maxCells: options.maxCells }); },
    boot, update, advance, reconnect, emitGroup,
    options,
  };
}

function differs(a, b) {
  const keys = ['x', 'y', 'x2', 'y2', 'r', 'rx', 'ry', 'a0', 'a1', 'width', 'fontSize', 'text', 'value', 'color', 'layer'];
  for (const k of keys) if (String(a[k] === undefined ? '' : a[k]) !== String(b[k] === undefined ? '' : b[k])) return true;
  return false;
}

RMU.Client = Client;
RMU.FwSim = { createSession, differs };
})();
