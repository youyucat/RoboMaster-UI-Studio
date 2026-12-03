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
  { id: 'heat', name: '枪管热量', min: 0, max: 100, period: 4, wave: 'sine', phase: 0, unit: '%',
    source: '0x0202 shooter_17mm_barrel_heat + 0x0201 冷却/上限（2027 协议表1-12/1-13；步兵 230/88、哨兵 260、重装 250；每发 17mm +10 热量）' },
  { id: 'power', name: '底盘功率', min: 0, max: 120, period: 5, wave: 'triangle', phase: 0.2, unit: 'W',
    source: 'app 层实时功率；0x0201 chassis_power_limit 是上限（2027：重装 50、步兵 75/90、哨兵 100、RMUL 步兵 120W；0x0202 前 8 字节 Reserved）' },
  { id: 'hp', name: '机器人血量', min: 0, max: 600, period: 7, wave: 'triangle', phase: 0.35, unit: 'HP',
    source: '0x0201 current_HP / maximum_HP（2027 协议表1-12）' },
  { id: 'cap', name: '缓冲能量', min: 0, max: 60, period: 6, wave: 'sine', phase: 0.5, unit: 'J',
    source: '0x0202 buffer_energy（J）；2027 规则 3.3.1.4 缓冲能量上限 60J，超功率先扣缓冲、耗尽后断电 5s' },
];
const WAVES = ['sine', 'triangle', 'saw', 'square', 'step'];
const WAVE_INFO = {
  sine:     { label: '正弦', hint: '平滑往复；适合热量、功率等缓变量' },
  triangle: { label: '三角', hint: '线性上升/下降；适合血量、电量等往复量' },
  saw:      { label: '锯齿', hint: '线性爬升后瞬间归零；适合充能、周期计时' },
  square:   { label: '方波', hint: '在最小值/最大值之间硬切换；适合开关量' },
  step:     { label: '步进', hint: '按“步值”列表逐段切换；适合档位、状态机、开关' },
};
const EFFECTS = [
  { key: 'x', label: 'X 坐标' },
  { key: 'y', label: 'Y 坐标' },
  { key: 'x2', label: '终点 X' },
  { key: 'y2', label: '终点 Y' },
  { key: 'r', label: '半径' },
  { key: 'rx', label: '横轴' },
  { key: 'ry', label: '纵轴' },
  { key: 'a0', label: '起始角' },
  { key: 'a1', label: '结束角' },
  { key: 'width', label: '线宽' },
  { key: 'fontSize', label: '字号' },
  { key: 'text', label: '文本数值' },
  { key: 'state', label: '状态切换（文本/颜色）' },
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
    const steps = Array.isArray(s.steps) && s.steps.length
      ? s.steps.slice(0, 16).map(v => num(v, -1000000, 1000000, min))
      : [min, max];
    const stepLabels = Object.fromEntries(steps.flatMap(value => {
      const label = s.stepLabels && Object.hasOwn(s.stepLabels, value) ? text(s.stepLabels[value], 32) : '';
      return label ? [[value, label]] : [];
    }));
    /* source: 真实工程里的数据来源（裁判系统命令字 + 字段），只用于提示和导出文档。 */
    const source = text(s.source, 160);
    signals.push({
      id,
      name: text(s.name, 32) || id,
      min,
      max: max === min ? min + 1 : max,
      period: Math.max(0.2, num(s.period, 0.2, 120, 4)),
      wave: WAVES.includes(s.wave) ? s.wave : 'sine',
      phase: num(s.phase, 0, 1, 0),
      steps,
      ...(Object.keys(stepLabels).length ? { stepLabels } : {}),
      ...(source ? { source } : {}),
      unit: text(s.unit, 12),
    });
  }
  const overrides = {};
  if (raw && raw.overrides && typeof raw.overrides === 'object') {
    for (const id of Object.keys(raw.overrides)) {
      const v = Number(raw.overrides[id]);
      if (Number.isFinite(v)) overrides[id] = v;
    }
  }
  return { signals, overrides };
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
function stepIndex(sig, t) {
  const steps = sig && Array.isArray(sig.steps) && sig.steps.length ? sig.steps : [sig.min, sig.max];
  const p = Math.max(0.2, Number(sig.period) || 4);
  let x = ((Number(t) || 0) / p + (Number(sig.phase) || 0)) % 1;
  if (x < 0) x += 1;
  return { steps, index: Math.min(steps.length - 1, Math.floor(x * steps.length)) };
}
function sample(sig, t) {
  if (!sig) return 0;
  if (sig.wave === 'step') {
    const { steps, index } = stepIndex(sig, t);
    const min = Number(sig.min) || 0, max = Number(sig.max) || 1;
    return Math.max(0, Math.min(1, (Number(steps[index]) - min) / (max - min || 1)));
  }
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
  if (sig.wave === 'step') {
    const { steps, index } = stepIndex(sig, t);
    return Number(steps[index]);
  }
  return Number(sig.min) + sample(sig, t) * (Number(sig.max) - Number(sig.min));
}
function normalizeMap(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const k of Object.keys(raw).slice(0, 32)) out[k] = text(raw[k], 40);
  return out;
}
/* 协议色校验: 红/蓝不是独立枚举, 0x0301 用 main 表示己方色; 自定义 #RGB 保留给设计预览 */
function normColor(raw) {
  const s = text(raw, 40);
  if (!s) return '';
  if (s[0] === '#') return s;
  if (s === 'red' || s === 'blue') return 'main';
  return RMU.COLOR_INDEX[s] !== undefined ? s : 'main';
}
function normalizeColorMap(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const k of Object.keys(raw).slice(0, 32)) out[k] = normColor(raw[k]);
  return out;
}
const GEOM_KEYS = ['x', 'y', 'x2', 'y2', 'r', 'rx', 'ry', 'a0', 'a1', 'width', 'fontSize'];
function normalizeGeomMap(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const k of Object.keys(raw).slice(0, 32)) {
    const src = raw[k];
    if (!src || typeof src !== 'object') continue;
    const g = {};
    for (const key of GEOM_KEYS) {
      if (src[key] === undefined || src[key] === null) continue;
      const n = Number(src[key]);
      if (Number.isFinite(n)) g[key] = Math.round(n);
    }
    if (Object.keys(g).length) out[k] = g;
  }
  return Object.keys(out).length ? out : null;
}
function normalizeDyn(f, project) {
  const d = f && f.dyn && typeof f.dyn === 'object' ? f.dyn : null;
  if (!d) return null;
  const dyn = ensure(project);
  const id = text(d.signal, 24).replace(/[^A-Za-z0-9_]/g, '_');
  const effect = EFFECTS.some(e => e.key === d.effect) ? d.effect : 'x2';
  return {
    enabled: !!d.enabled,
    signal: id || (!d.enabled ? dyn?.signals[0]?.id || '' : ''),
    effect,
    min: num(d.min, -1000000, 1000000, 0),
    max: num(d.max, -1000000, 1000000, 100),
    decimals: num(d.decimals, 0, 3, 0),
    colors: Array.isArray(d.colors) && d.colors.length ? d.colors.slice(0, 3).map(x => normColor(x)) : ['green', 'yellow', 'orange'],
    textMap: normalizeMap(d.textMap),
    colorMap: normalizeColorMap(d.colorMap),
    geomMap: normalizeGeomMap(d.geomMap),
  };
}
function baseValue(f, effect) {
  if (['x', 'y', 'x2', 'y2', 'r', 'rx', 'ry', 'a0', 'a1', 'width', 'fontSize'].includes(effect)) {
    if (f[effect] !== undefined) return Number(f[effect]) || 0;
    if (effect === 'x2' && f.x !== undefined) return Number(f.x) + 100;
    if (effect === 'y2' && f.y !== undefined) return Number(f.y) + 100;
  }
  return 0;
}
function apply(f, project, t) {
  const d = f && f.dyn;
  if (!d || !d.enabled) return f;
  const sig = (project.dynamic && project.dynamic.signals || []).find(s => s.id === d.signal);
  if (!sig) return f;
  const ov = project.dynamic && project.dynamic.overrides && Object.prototype.hasOwnProperty.call(project.dynamic.overrides, sig.id)
    ? Number(project.dynamic.overrides[sig.id]) : null;
  const hasOverride = ov !== null && Number.isFinite(ov);
  const n = hasOverride ? Math.max(0, Math.min(1, (ov - Number(sig.min)) / ((Number(sig.max) - Number(sig.min)) || 1))) : sample(sig, t);
  const sigValue = hasOverride ? ov : value(sig, t);
  const min = Number(d.min) || 0;
  const max = Number(d.max) || 0;
  const v = min + n * (max - min);
  const out = Object.assign({}, f);
  const key = String(Math.round(sigValue));
  if (d.effect === 'color') {
    if (d.colorMap && typeof d.colorMap[key] === 'string') out.color = normColor(d.colorMap[key]) || 'main';
    else {
      const colors = Array.isArray(d.colors) && d.colors.length ? d.colors : ['green', 'yellow', 'orange'];
      const idx = n < 1 / 3 ? 0 : n < 2 / 3 ? 1 : 2;
      out.color = normColor(colors[idx]) || 'main';
    }
    return out;
  }
  if (d.effect === 'state') {
    if (d.geomMap && d.geomMap[key]) {
      const g = d.geomMap[key];
      for (const k of GEOM_KEYS) {
        if (g[k] === undefined) continue;
        let val = Math.round(Number(g[k]));
        if (!Number.isFinite(val)) continue;
        if (k === 'a0' || k === 'a1') val = ((val % 360) + 360) % 360;
        else if (k === 'width') val = clamp(val, 1, RMU.LIMITS.widthMax);
        else if (k === 'fontSize') val = clamp(val, 1, RMU.LIMITS.fontSizeMax);
        else if (k === 'r') val = clamp(val, 0, RMU.LIMITS.radiusMax);
        else val = clamp(val, 0, RMU.LIMITS.coordMax);
        out[k] = val;
      }
    }
    if (out.type === 'text' && d.textMap && typeof d.textMap[key] === 'string') out.text = d.textMap[key];
    if (d.colorMap && typeof d.colorMap[key] === 'string') out.color = normColor(d.colorMap[key]) || 'main';
    else if (out.type !== 'text' && !d.geomMap) {
      const colors = Array.isArray(d.colors) && d.colors.length ? d.colors : ['green', 'yellow', 'orange'];
      out.color = normColor(colors[n < 1 / 3 ? 0 : n < 2 / 3 ? 1 : 2]) || 'main';
    }
    return out;
  }
  if (d.effect === 'text') {
    const dec = clamp(Number(d.decimals) || 0, 0, 3);
    if (d.textMap && typeof d.textMap[key] === 'string') {
      if (out.type === 'text') out.text = d.textMap[key];
      if (d.colorMap && typeof d.colorMap[key] === 'string') out.color = d.colorMap[key];
    } else if (out.type === 'text') out.text = Number(sigValue).toFixed(dec);
    else if (out.type === 'int') out.value = Math.round(sigValue);
    else if (out.type === 'float') out.value = Number(sigValue.toFixed(3));
    return out;
  }
  if (d.effect === 'a0' || d.effect === 'a1') out[d.effect] = ((Math.round(v) % 360) + 360) % 360;
  else if (d.effect === 'width') out.width = Math.max(1, Math.min(RMU.LIMITS.widthMax, Math.round(v)));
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

function merge(project, signals) {
  const dyn = ensure(project);
  if (!Array.isArray(signals)) return dyn;
  const normalized = normalize({ signals }).signals;
  for (const sig of normalized) {
    if (!dyn.signals.some(s => s.id === sig.id)) dyn.signals.push(sig);
  }
  return dyn;
}

RMU.Dynamic = { DEFAULT_SIGNALS, WAVES, WAVE_INFO, EFFECTS, normalize, ensure, byId, sample, value, apply, timeline, baseValue, normalizeDyn, merge };
})();
