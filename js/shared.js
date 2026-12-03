/* ============================================================
 * RM-JIT-UI / shared.js —— 共享组件库
 *
 * 组件文件格式 (.rmuic.json):
 * { version:1, kind:"rmuic", name, category, team, source, desc, figs:[...] }
 *
 * 公共共享库读取同目录 shared/index.json；GitHub Pages 上即全站共享。
 * 没有后端写权限，所以公共收录通过仓库 PR/Issue 完成；本地导入/导出
 * 和趣味组件保存不依赖网络。
 * ============================================================ */
'use strict';
(function() {
const RMU = window.RMU;
const L = RMU.LIMITS;
const clone = v => JSON.parse(JSON.stringify(v));
const TYPES = new Set(['line', 'rect', 'round', 'ellipse', 'arc', 'text', 'int', 'float']);
const num = (v, lo, hi, d = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : d;
};

function text(v, max) { return String(v == null ? '' : v).replace(/[\r\n]+/g, ' ').trim().slice(0, max); }

/* 组件分类与内置组件库分组保持一致 */
const CATEGORIES = ['战队预设', '准星/瞄具', '发射机构', '热量管理', '底盘与能量', '血量与增益', '指示灯组', '比赛信息', '场地交互', '信息面板', '基础图形', '趣味组件'];
function category(v) {
  const s = text(v, 40);
  return CATEGORIES.includes(s) ? s : '';
}

function sanitizeFigure(raw) {
  if (!raw || typeof raw !== 'object' || !TYPES.has(raw.type)) return null;
  const f = {
    type: raw.type,
    x: num(raw.x, 0, L.coordMax),
    y: num(raw.y, 0, L.coordMax),
    layer: num(raw.layer, 0, L.layerMax),
    width: num(raw.width, 1, L.widthMax, 2),
    color: typeof raw.color === 'string' ? raw.color.slice(0, 16) : 'main',
  };
  if (raw.label) f.label = text(raw.label, 60);
  if (raw.group) f.group = text(raw.group, 40);
  if (raw.note) f.note = text(raw.note, 200);
  if (raw._groupKey) f._groupKey = text(raw._groupKey, 24);
  const transform = window.RMTransform;
  if (transform?.matrixOf(raw)) f._matrix = raw._matrix.slice();
  if (transform?.compoundType(raw)) {
    f._shape = raw._shape;
    if (raw._shape === 'arrow') {
      f._shapeAxis = raw._shapeAxis === 'y' ? 'y' : 'x';
      f._shapeReverse = raw._shapeReverse === true;
    }
  }
  if (raw.role === 'static' || raw.role === 'dynamic') f.role = raw.role;
  if (raw.type === 'text' && raw.padTo !== undefined) f.padTo = num(raw.padTo, 0, L.textMax);
  if (raw.type === 'float' && raw.decimals !== undefined) f.decimals = num(raw.decimals, 0, 3);
  switch (raw.type) {
    case 'line':
    case 'rect':
      f.x2 = num(raw.x2, 0, L.coordMax);
      f.y2 = num(raw.y2, 0, L.coordMax);
      break;
    case 'round':
      f.r = num(raw.r, 0, L.radiusMax, 1);
      break;
    case 'ellipse':
    case 'arc':
      f.rx = num(raw.rx, 0, L.coordMax);
      f.ry = num(raw.ry, 0, L.coordMax);
      if (raw.type === 'arc') {
        f.a0 = num(raw.a0 ?? raw.startAngle, 0, 359);
        f.a1 = num(raw.a1 ?? raw.endAngle, 0, 359);
      }
      break;
    case 'text':
      f.fontSize = num(raw.fontSize, 1, L.fontSizeMax, 20);
      f.text = String(raw.text == null ? '' : raw.text).slice(0, L.textMax);
      break;
    case 'int':
    case 'float':
      f.fontSize = num(raw.fontSize, 1, L.fontSizeMax, 20);
      f.value = Number(raw.value ?? raw.number ?? 0) || 0;
      break;
  }
  return f;
}

function sanitizeFigures(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 160).map(sanitizeFigure).filter(Boolean);
}

function parseComponent(obj) {
  if (!obj || typeof obj !== 'object') throw new Error('不是有效的组件文件');
  let figs = obj.figs;
  if (!figs && obj.frames && typeof obj.frames === 'object') {
    const first = Object.keys(obj.frames)[0];
    figs = first ? obj.frames[first] : [];
  }
  figs = sanitizeFigures(figs);
  if (!figs.length) throw new Error('组件里没有可用图形');
  return {
    name: text(obj.name, 40) || '导入组件',
    category: category(obj.category ?? obj.group),
    team: text(obj.teamName ?? obj.team, 60),
    source: text(obj.source, 160),
    desc: text(obj.desc ?? obj.note, 240),
    figs,
  };
}

function makeSharedPreset(comp, index) {
  const figs = sanitizeFigures(comp.figs);
  if (!figs.length) return null;
  const id = 'shared:' + (comp.id || 'c' + index);
  return {
    id,
    name: text(comp.name, 40) || '共享组件 ' + (index + 1),
    group: category(comp.category ?? comp.group) || '共享组件',
    origin: 'shared',
    team: text(comp.team, 60),
    source: text(comp.source, 160),
    desc: text(comp.desc, 240),
    params: [],
    _shared: true,
    build: () => clone(figs),
  };
}

RMU.sharedComponents = [];
RMU.sharedLoadError = '';
RMU.loadSharedComponents = async function() {
  RMU.sharedComponents = [];
  RMU.sharedLoadError = '';
  if (typeof location !== 'undefined' && location.protocol === 'file:') return [];
  try {
    const res = await fetch('shared/index.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const idx = await res.json();
    const list = Array.isArray(idx.components) ? idx.components : [];
    const out = [];
    for (let i = 0; i < list.length; i++) {
      let comp = list[i];
      if (comp && !comp.figs && comp.file) {
        try {
          const fr = await fetch('shared/' + String(comp.file).replace(/^\/+/, ''), { cache: 'no-cache' });
          if (!fr.ok) continue;
          const fileObj = await fr.json();
          comp = Object.assign({}, comp, fileObj);
        } catch (e) { continue; }
      }
      const preset = makeSharedPreset(comp, i);
      if (preset) out.push(preset);
    }
    RMU.sharedComponents = out;
    return out;
  } catch (e) {
    RMU.sharedLoadError = e && e.message || String(e);
    return [];
  }
};

RMU.COMPONENT_CATEGORIES = CATEGORIES;
RMU.normalizeComponentCategory = category;
RMU.parseComponent = parseComponent;
RMU.sanitizeComponentFigures = sanitizeFigures;

/* 从选中/当前帧构造可分享组件；保留内部子组为 _groupKey */
RMU.buildComponentFile = function(name, figs, meta) {
  const groupMap = new Map();
  /* 原图形里的 _group（编辑器内部组）不写入文件，按组映射成可重用 key */
  const source = Array.isArray(figs) ? figs : [];
  const out = [];
  for (let i = 0; i < Math.min(source.length, 160); i++) {
    const sf = sanitizeFigure(source[i]);
    if (!sf) continue;
    if (source[i]._group) {
      if (!groupMap.has(source[i]._group)) groupMap.set(source[i]._group, 'g' + (groupMap.size + 1));
      sf._groupKey = groupMap.get(source[i]._group);
    }
    if (source[i]._preset) delete sf._preset;
    out.push(sf);
  }
  if (!out.length) throw new Error('没有可分享的图形');
  return {
    version: 1,
    kind: 'rmuic',
    name: text(name, 40) || '我的组件',
    category: category(meta && meta.category) || '趣味组件',
    team: text(meta && meta.team, 60),
    source: text(meta && meta.source, 160),
    desc: text(meta && meta.desc, 240),
    createdAt: new Date().toISOString(),
    figs: out,
  };
};

RMU.componentFilename = function(name) {
  const safe = String(name || 'component').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40);
  return safe + '.rmuic.json';
};
})();
