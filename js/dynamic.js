/* ============================================================
 * RM-JIT-UI / dynamic.js —— 动态 UI 信号与绑定
 *
 * 工程级信号驱动图形属性; 每个图形可绑定一个信号 + 一个效果。
 * 播放时 Runner 用 timeline() 生成更新帧, 与预设 demo 合并。
 * 这是设计期仿真; 下位机 C 代码仍按协议帧发送, 信号值由工程代码提供。
 * ============================================================ */
'use strict';
(function() {
const RMU = window.RMU;
const clone = v => JSON.parse(JSON.stringify(v));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const DEFAULT_SIGNALS = [
  { id: 'heat', name: '枪管热量', min: 0, max: 100, period: 4, wave: 'sine', phase: 0, unit: '%' },
  { id: 'power', name: '底盘功率', min: 0, max: 80, period: 5, wave: 'triangle', phase: 0.2, unit: 'W' },
  { id: 'hp', name: '机器人血量', min: 0, max: 600, period: 7, wave: 'triangle', phase: 0.35, unit: 'HP' },
  { id: 'cap', name: '超级电容', min: 0, max: 255, period: 6, wave: 'sine', phase: 0.5, unit: '' },
];
const WAVES = ['sine', 'triangle', 'saw', 'square'];
const EFFECTS = [
  { key: 'x', label: 'X 坐标' },
  { key: 'y', label: 'Y 坐标' },
  { key: 'x2', label: '终点 X' },
  { key: 'y2', label: '终点 Y' },
  { key: 'r', label: '半径' },
  { key: 'rx', label: '横轴' },
  { key: 'ry', label: '纵轴' },
  { key: 'a1', label: '结束角' },
  { key: 'fontSize', label: '字号' },
  { key: 'text', label: '文本数值' },
  { key: 'color', label: '颜色档位' },
];

function text(v, n) { return String(v == null ? '' : v).trim().slice(0, n); }
function num(v, lo, hi, d) {
  const x = Number(v);
  return Number.isFinite(x) ? clamp(x, lo, hi) : d;
}
function normalize(raw) {
  let list = raw && Array.isArray(raw.signals) ? raw.signals : null;
  if (!list || !list.length) list = clone(DEFAULT_SIGNALS);
  const used = new Set();
  const signals = [];
  for (let i = 0; i < list.length && signals.length < 16; i++) {
    const s = list[i] || {};
    let id = text(s.id, 24).replace(/[^A-Za-z0-9_]/g, '_') || ('sig_' + (i + 1));
    while (used.has(id)) id += '_';
    used.add(id);
    const min = num(s.min, -1000000, 1000000, 0);
    const max = num(s.max, -1000000, 1000000, min + 100);
    signals.push({
      id,
      name: text(s.name, 32) || id,
      min,
      max: max === min ? min + 1 : max,
      period: Math.max(0.2, num(s.period, 0.2, 120, 4)),
      wave: WAVES.includes(s.wave) ? s.wave : 'sine',
      phase: num(s.phase, 0, 1, 0),
      unit: text(s.unit, 12),
    });
  }
  return { signals };
}
function ensure(project) {
  if (!project) return null;
  project.dynamic = normalize(project.dynamic);
  return project.dynamic;
}
function byId(project, id) {
  const dyn = ensure(project);
  return dyn.signals.find(s => s.id === id) || dyn.signals[0] || null;
}
function sample(sig, t) {
  if (!sig) return 0;
  const p = Math.max(0.2, Number(sig.period) || 4);
  let x = ((Number(t) || 0) / p + (Number(sig.phase) || 0)) % 1;
  if (x < 0) x += 1;
  switch (sig.wave) {
    case 'triangle': return 1 - Math.abs(x * 2 - 1);
    case 'saw': return x;
    case 'square': return x < 0.5 ? 1 : 0;
    default: return 0.5 - 0.5 * Math.cos(x * Math.PI * 2);
  }
}
function value(sig, t) {
  if (!sig) return 0;
  return Number(sig.min) + sample(sig, t) * (Number(sig.max) - Number(sig.min));
}
function normalizeDyn(f, project) {
  const d = f && f.dyn && typeof f.dyn === 'object' ? f.dyn : null;
  if (!d) return null;
  const dyn = ensure(project);
  const sig = dyn.signals.find(s => s.id === d.signal) || dyn.signals[0];
  const effect = EFFECTS.some(e => e.key === d.effect) ? d.effect : 'x2';
  return {
    enabled: !!d.enabled,
    signal: sig ? sig.id : '',
    effect,
    min: num(d.min, -1000000, 1000000, 0),
    max: num(d.max, -1000000, 1000000, 100),
    decimals: num(d.decimals, 0, 3, 0),
    colors: Array.isArray(d.colors) && d.colors.length ? d.colors.slice(0, 3).map(x => text(x, 16)) : ['green', 'yellow', 'red'],
  };
}
function baseValue(f, effect) {
  if (['x', 'y', 'x2', 'y2', 'r', 'rx', 'ry', 'a1', 'fontSize'].includes(effect)) {
    if (f[effect] !== undefined) return Number(f[effect]) || 0;
    if (effect === 'x2' && f.x !== undefined) return Number(f.x) + 100;
    if (effect === 'y2' && f.y !== undefined) return Number(f.y) + 100;
  }
  return 0;
}
function apply(f, project, t) {
  const d = f && f.dyn;
  if (!d || !d.enabled) return f;
  const sig = (project.dynamic && project.dynamic.signals || []).find(s => s.id === d.signal)
    || (project.dynamic && project.dynamic.signals || [])[0];
  if (!sig) return f;
  const n = sample(sig, t);
  const sigValue = value(sig, t);
  const min = Number(d.min) || 0;
  const max = Number(d.max) || 0;
  const v = min + n * (max - min);
  const out = Object.assign({}, f);
  if (d.effect === 'color') {
    const colors = Array.isArray(d.colors) && d.colors.length ? d.colors : ['green', 'yellow', 'red'];
    const idx = n < 1 / 3 ? 0 : n < 2 / 3 ? 1 : 2;
    out.color = colors[idx] || 'main';
    return out;
  }
  if (d.effect === 'text') {
    const dec = clamp(Number(d.decimals) || 0, 0, 3);
    if (out.type === 'text') out.text = Number(sigValue).toFixed(dec);
    else if (out.type === 'int') out.value = Math.round(sigValue);
    else if (out.type === 'float') out.value = Number(sigValue.toFixed(3));
    return out;
  }
  if (d.effect === 'a1') out.a1 = ((Math.round(v) % 360) + 360) % 360;
  else if (d.effect === 'fontSize') out.fontSize = Math.max(1, Math.min(RMU.LIMITS.fontSizeMax, Math.round(v)));
  else if (d.effect === 'r') out.r = Math.max(0, Math.min(RMU.LIMITS.radiusMax, Math.round(v)));
  else if (d.effect === 'rx' || d.effect === 'ry' || d.effect === 'x2' || d.effect === 'y2' || d.effect === 'x' || d.effect === 'y') {
    out[d.effect] = Math.max(0, Math.min(RMU.LIMITS.coordMax, Math.round(v)));
  }
  return out;
}
function timeline(project, figs, duration, step) {
  ensure(project);
  const D = Math.max(1000, duration || 5000);
  const S = Math.max(50, step || 100);
  const out = [];
  for (let t = 0; t <= D; t += S) {
    const updates = figs.map(f => apply(f, project, t / 1000));
    out.push({ t, op: 'update', figs: updates });
  }
  return out;
}

RMU.Dynamic = { DEFAULT_SIGNALS, WAVES, EFFECTS, normalize, ensure, byId, sample, value, apply, timeline, baseValue, normalizeDyn };
})();
