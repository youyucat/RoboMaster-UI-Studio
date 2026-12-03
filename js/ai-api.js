/* ============================================================
 * RM-JIT-UI / ai-api.js —— AI 可直接调用的设计接口
 *
 * 页面内: window.RMDesign.execute('add', {...})
 * 本地桥: POST http://127.0.0.1:8770/command {"command":"add","args":{...}}
 *
 * 所有写操作走同一撤销栈；batch() 内整批只占一步撤销。
 * 该接口只改设计工程，不执行外部代码、不读取本地文件。
 * ============================================================ */
'use strict';
(function() {
const RMU = window.RMU;
const Model = window.Model;
const L = RMU.LIMITS;
const VERSION = '1.0.0';
const clone = v => JSON.parse(JSON.stringify(v));
const num = (v, lo, hi) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : null;
};
const COLORS = new Set(['main', 'yellow', 'green', 'orange', 'purple', 'pink', 'cyan', 'black', 'white']);
const TYPE_SET = new Set(RMU.FIG_TYPES || ['line', 'rect', 'round', 'ellipse', 'arc', 'text', 'int', 'float']);

function fail(msg) { throw new Error(String(msg)); }
function currentName() {
  const rec = Model.currentProject && Model.currentProject();
  return rec ? rec.name : '';
}
function namesOf(target) {
  if (target === undefined || target === null || target === 'selected') return Model.s.selected.slice();
  if (target === 'all' || target === '*') return Model.curFigs().map(f => f.name);
  if (typeof target === 'string') return [target];
  if (Array.isArray(target)) return target.filter(x => typeof x === 'string');
  if (typeof target === 'object' && Array.isArray(target.names)) return target.names.filter(x => typeof x === 'string');
  fail('target 必须是图形名、名称数组、selected 或 all');
}
function figuresOf(target) {
  const names = namesOf(target);
  const figs = Model.curFigs();
  const out = [];
  for (const n of names) {
    const f = figs.find(x => x.name === n);
    if (!f) fail(`找不到图形「${n}」`);
    out.push(f);
  }
  if (!out.length) fail('没有选中图形');
  return out;
}
function figureInfo(f) {
  const o = clone(f);
  const b = window.RMTransform ? RMTransform.figBounds(f) : null;
  if (b) o.bounds = b;
  if (f.type === 'text') o.display = String(f.text || '');
  else if (f.type === 'int') o.display = String(Math.round(f.value || 0));
  else if (f.type === 'float') o.display = String(Number(Number(f.value || 0).toFixed(3)));
  return o;
}
function selectionInfo() {
  return Model.s.selected.map(n => {
    const f = Model.getFigure(n);
    return f ? { name: f.name, type: f.type, layer: f.layer } : null;
  }).filter(Boolean);
}
function validateNow() {
  const items = RMU.validateFrame(Model.curFigs());
  return {
    ok: !items.some(x => x.level === 'error'),
    errors: items.filter(x => x.level === 'error').length,
    warnings: items.filter(x => x.level === 'warn').length,
    items,
  };
}
function cleanColor(c, fallback) {
  if (typeof c !== 'string' || !c) return fallback || 'main';
  if (COLORS.has(c)) return c;
  if (/^#[0-9a-fA-F]{6}$/.test(c)) return c.toLowerCase();
  fail(`非法颜色「${c}」；可用 ${[...COLORS].join('/')} 或 #RRGGBB`);
}
function cleanPatch(raw, fig) {
  if (!raw || typeof raw !== 'object') fail('patch 必须是对象');
  const p = {};
  for (const key of ['x', 'y']) if (raw[key] !== undefined) p[key] = num(raw[key], 0, L.coordMax);
  if (raw.layer !== undefined) p.layer = num(raw.layer, 0, L.layerMax);
  if (raw.width !== undefined) p.width = num(raw.width, 1, L.widthMax);
  if (raw.color !== undefined) p.color = cleanColor(raw.color);
  if (raw.fontSize !== undefined) p.fontSize = num(raw.fontSize, 1, L.fontSizeMax);
  if (raw.text !== undefined) p.text = String(raw.text).slice(0, L.textMax);
  if (raw.value !== undefined) {
    const v = Number(raw.value);
    if (!Number.isFinite(v)) fail('value 必须是数字');
    p.value = v;
  }
  if (raw.x2 !== undefined) p.x2 = num(raw.x2, 0, L.coordMax);
  if (raw.y2 !== undefined) p.y2 = num(raw.y2, 0, L.coordMax);
  if (raw.r !== undefined) p.r = num(raw.r, 0, L.radiusMax);
  if (raw.rx !== undefined) p.rx = num(raw.rx, 0, L.coordMax);
  if (raw.ry !== undefined) p.ry = num(raw.ry, 0, L.coordMax);
  if (raw.a0 !== undefined) p.a0 = num(raw.a0, 0, 359);
  if (raw.a1 !== undefined) p.a1 = num(raw.a1, 0, 359);
  if (raw.dyn !== undefined) p.dyn = raw.dyn ? clone(raw.dyn) : null;
  for (const [k, v] of Object.entries(p)) if (v === null) fail(`字段 ${k} 必须是合法数字`);
  if (!Object.keys(p).length) fail('patch 没有可写字段');
  return p;
}
function applyPatch(f, patch) {
  for (const key of Object.keys(patch)) {
    if (['x2', 'y2'].includes(key) && !['line', 'rect'].includes(f.type)) fail(`${key} 不适用于 ${f.type}`);
    if (key === 'r' && f.type !== 'round') fail('r 只适用于 round');
    if (['rx', 'ry'].includes(key) && !['ellipse', 'arc'].includes(f.type)) fail(`${key} 不适用于 ${f.type}`);
    if (['a0', 'a1'].includes(key) && f.type !== 'arc') fail(`${key} 只适用于 arc`);
    if (['text'].includes(key) && f.type !== 'text') fail('text 只适用于 text');
    if (['fontSize'].includes(key) && !['text', 'int', 'float'].includes(f.type)) fail(`fontSize 不适用于 ${f.type}`);
    if (key === 'value' && !['int', 'float'].includes(f.type)) fail('value 只适用于 int/float');
    f[key] = patch[key];
  }
  if (f.dyn && RMU.Dynamic) f.dyn = RMU.Dynamic.normalizeDyn(f, Model.s.project);
}
function allPresets() {
  const out = [];
  for (const p of RMU.PRESETS || []) out.push(p);
  for (const c of (Model.s.project.components || [])) {
    out.push({
      id: 'project:' + c.name, name: c.name, group: c.category || '当前工程', origin: 'project',
      desc: c.note || '', params: [], build: () => clone(c.figs || []),
    });
  }
  if (RMU.customPresets && RMU.customPresets.list) {
    for (const c of RMU.customPresets.list()) {
      const m = c.meta || {};
      out.push({
        id: 'custom:' + c.name, name: c.name, group: m.category || '趣味组件', origin: 'custom',
        desc: m.note || '', params: [], build: () => clone(c.figs || []),
      });
    }
  }
  for (const p of (RMU.sharedComponents || [])) out.push(p);
  return out;
}
function presetInfo(p) {
  const params = {};
  for (const x of p.params || []) params[x.key] = x.def;
  return {
    id: p.id, name: p.name, group: p.group || '', origin: p.origin || '',
    desc: p.desc || '', params,
  };
}
function findPreset(idOrName) {
  const key = String(idOrName || '');
  return allPresets().find(p => p.id === key) || allPresets().find(p => p.name === key) || null;
}
function presetDefaults(p) {
  const params = {};
  for (const x of p.params || []) params[x.key] = x.def;
  return params;
}

/* 写操作事务: 整批只留一步撤销; 失败恢复工程和选中状态 */
function act(fn, opts) {
  const beforeProject = JSON.stringify(Model.s.project);
  const beforeSelection = Model.s.selected.slice();
  const beforeHistory = Model._history.length;
  const beforeFuture = Model._future.slice();
  Model.pushHistory();
  try {
    const result = fn();
    if (Model._history.length > beforeHistory + 1) Model._history.splice(beforeHistory + 1);
    Model.scheduleSave();
    Model.emit(Object.assign({ changed: true, redraw: true, selection: true, structure: true }, opts || {}));
    return result;
  } catch (err) {
    Model.s.project = JSON.parse(beforeProject);
    Model.s.selected = beforeSelection;
    Model._history.length = beforeHistory;
    Model._future = beforeFuture;
    Model.scheduleSave();
    Model.emit({ changed: true, redraw: true, selection: true, structure: true });
    throw err;
  }
}
function addFigures(input) {
  const list = Array.isArray(input) ? input : [input];
  if (!list.length) fail('add 至少需要一个图形');
  if (list.length > 160) fail('一次最多添加 160 个图形');
  const clean = RMU.sanitizeComponentFigures(list);
  if (!clean.length) fail('没有合法图形；type 必须是 line/rect/round/ellipse/arc/text/int/float');
  let created;
  if (clean.length === 1) created = [Model.addFigure(clean[0])];
  else created = Model.insertFigures(clean);
  return created;
}
function bindFigures(figs, opt) {
  if (!RMU.Dynamic) fail('动态模块未加载');
  const dyn = RMU.Dynamic.ensure(Model.s.project);
  let sig = null;
  if (opt.signal) sig = dyn.signals.find(s => s.id === opt.signal || s.name === opt.signal);
  if (!sig) sig = dyn.signals[0];
  if (!sig) fail('工程没有动态信号，请先 setSignals');
  const effect = opt.effect || (figs[0].type === 'text' ? 'text' : figs[0].type === 'round' ? 'r' : 'x2');
  const base = RMU.Dynamic.baseValue(figs[0], effect);
  const d = {
    enabled: opt.enabled !== false,
    signal: sig.id,
    effect,
    min: opt.min !== undefined ? Number(opt.min) : base,
    max: opt.max !== undefined ? Number(opt.max) : base + 100,
    decimals: opt.decimals !== undefined ? Number(opt.decimals) : 0,
    colors: opt.colors || ['green', 'yellow', 'orange'],
    textMap: opt.textMap || undefined,
    colorMap: opt.colorMap || undefined,
    geomMap: opt.geomMap || undefined,
  };
  for (const f of figs) {
    f.dyn = RMU.Dynamic.normalizeDyn(Object.assign({}, f, { dyn: d }), Model.s.project);
  }
  return { signal: sig.id, effect, figures: figs.map(f => f.name) };
}

/* 内部命令: 调用方负责事务/校验 */
function exec(command, args) {
  args = args || {};
  switch (command) {
    case 'state': {
      const p = Model.s.project;
      const figures = args.figures === false ? [] : Model.curFigs().map(figureInfo);
      return {
        apiVersion: VERSION,
        project: currentName(),
        robotId: p.robotId, frame: p.cur, frames: Object.keys(p.frames),
        meta: clone(p.meta || {}),
        selection: selectionInfo(),
        figures,
        stats: Model.protoSummary(),
        validation: validateNow(),
        signals: RMU.Dynamic ? clone(RMU.Dynamic.ensure(p).signals) : [],
      };
    }
    case 'figures': return Model.curFigs().map(figureInfo);
    case 'describe': return describe();
    case 'add': {
      const figs = addFigures(args.figure || args.figures || args);
      return { created: figs.map(figureInfo), selected: figs.map(f => f.name) };
    }
    case 'update': {
      const figs = figuresOf(args.target);
      const patch = cleanPatch(args.patch || args, figs[0]);
      for (const f of figs) applyPatch(f, patch);
      return { updated: figs.map(figureInfo), count: figs.length };
    }
    case 'remove': {
      const names = figuresOf(args.target).map(f => f.name);
      Model.removeFigures(names);
      return { removed: names, count: names.length };
    }
    case 'select':
      Model.select(namesOf(args.target));
      return { selected: Model.s.selected.slice() };
    case 'clearSelection':
      Model.select([]);
      return { selected: [] };
    case 'presets': return allPresets().map(presetInfo);
    case 'preset': {
      const p = findPreset(args.id || args.preset || args.name);
      if (!p) fail('找不到组件预设');
      const params = Object.assign(presetDefaults(p), args.params || {});
      const figs = (typeof p.build === 'function' ? p.build(params) : clone(p.figs || [])).map(f => {
        const c = clone(f); delete c.name; return c;
      });
      if (!figs.length) fail('预设没有生成图形');
      const created = Model.insertFigures(figs);
      if (p.signals && RMU.Dynamic) RMU.Dynamic.merge(Model.s.project, p.signals);
      let selectedNames = created.map(f => f.name);
      if (args.select === false) selectedNames = [];
      else if (p.selectRole) {
        const target = created.find(f => f._role === p.selectRole);
        if (target) selectedNames = [target.name];
      }
      Model.select(selectedNames);
      return { preset: p.id, created: created.map(figureInfo), selected: selectedNames };
    }
    case 'move': {
      const figs = figuresOf(args.target);
      const dx = num(args.dx, -L.screenW, L.screenW) || 0;
      const dy = num(args.dy, -L.screenH, L.screenH) || 0;
      const cl = v => Math.max(0, Math.min(L.coordMax, Math.round(v)));
      for (const f of figs) {
        f.x = cl(f.x + dx); f.y = cl(f.y + dy);
        if (f.x2 !== undefined) { f.x2 = cl(f.x2 + dx); f.y2 = cl(f.y2 + dy); }
      }
      return { moved: figs.map(f => f.name), dx, dy };
    }
    case 'transform': {
      const figs = figuresOf(args.target);
      Model.select(figs.map(f => f.name));
      const op = args.op || args;
      if (op.type === 'scale') {
        const b = RMTransform.bounds(figs);
        const sx = Number(op.sx), sy = op.sy === undefined ? sx : Number(op.sy);
        if (!Number.isFinite(sx) || !Number.isFinite(sy) || sx === 0 || sy === 0) fail('scale 需要非零 sx/sy');
        const anchor = op.anchor === 'top-left' ? { x: b.x0, y: b.y1 }
          : op.anchor === 'bottom-right' ? { x: b.x1, y: b.y0 }
          : { x: b.cx, y: b.cy };
        const out = RMTransform.scale(figs, sx, sy, anchor);
        figs.forEach((f, i) => {
          for (const k of Object.keys(f)) delete f[k];
          Object.assign(f, out.figs[i]);
        });
        return { type: 'scale', sx, sy, figures: figs.map(f => f.name) };
      }
      const res = Model.transformSelected({ type: op.type, deg: op.deg, axis: op.axis });
      if (!res || !res.ok) fail('变换失败');
      return { type: op.type, selected: Model.s.selected.slice(), warnings: res.warnings || [], count: res.resultCount };
    }
    case 'align': {
      const figs = figuresOf(args.target);
      const mode = args.mode || 'left';
      const boxes = figs.map(f => ({ f, b: RMTransform.bounds([f]) }));
      const union = RMTransform.bounds(figs);
      const cl = v => Math.max(0, Math.min(L.coordMax, Math.round(v)));
      for (const { f, b } of boxes) {
        let dx = 0, dy = 0;
        if (mode === 'left') dx = union.x0 - b.x0;
        else if (mode === 'right') dx = union.x1 - b.x1;
        else if (mode === 'hcenter') dx = union.cx - b.cx;
        else if (mode === 'top') dy = union.y1 - b.y1;
        else if (mode === 'bottom') dy = union.y0 - b.y0;
        else if (mode === 'vcenter') dy = union.cy - b.cy;
        else fail('align mode 支持 left/right/hcenter/top/bottom/vcenter');
        f.x = cl(f.x + dx); f.y = cl(f.y + dy);
        if (f.x2 !== undefined) { f.x2 = cl(f.x2 + dx); f.y2 = cl(f.y2 + dy); }
      }
      return { aligned: figs.map(f => f.name), mode };
    }
    case 'frame': {
      if (!args.name || !Model.s.project.frames[args.name]) fail('frame 不存在');
      Model.setFrame(args.name);
      return { frame: args.name };
    }
    case 'addFrame': {
      Model.addFrame(args.name || '');
      return { frames: Object.keys(Model.s.project.frames), frame: Model.s.project.cur };
    }
    case 'renameFrame': {
      if (!args.name || !args.to) fail('renameFrame 需要 name/to');
      Model.renameFrame(args.name, args.to);
      return { frames: Object.keys(Model.s.project.frames) };
    }
    case 'setMeta': {
      Model.setMeta(args.meta || args);
      return { meta: clone(Model.s.project.meta || {}) };
    }
    case 'setRobot': {
      const id = Number(args.id || args.robotId);
      if (!RMU.ROBOT_IDS.some(r => r.id === id)) fail('非法机器人 ID');
      Model.setRobotId(id);
      return { robotId: id };
    }
    case 'signals':
      return RMU.Dynamic ? clone(RMU.Dynamic.ensure(Model.s.project).signals) : [];
    case 'setSignals': {
      if (!RMU.Dynamic) fail('动态模块未加载');
      const list = args.signals || args;
      const dyn = RMU.Dynamic.ensure(Model.s.project);
      const oldOverrides = clone(dyn.overrides || {});
      dyn.signals = RMU.Dynamic.normalize({ signals: list }).signals;
      const ids = new Set(dyn.signals.map(s => s.id));
      dyn.overrides = {};
      for (const id of Object.keys(oldOverrides)) if (ids.has(id)) dyn.overrides[id] = oldOverrides[id];
      return { signals: clone(dyn.signals) };
    }
    case 'bind': {
      const figs = figuresOf(args.target);
      return bindFigures(figs, args.options || args);
    }
    case 'unbind': {
      const figs = figuresOf(args.target);
      for (const f of figs) delete f.dyn;
      return { unbound: figs.map(f => f.name) };
    }
    case 'override': {
      const dyn = RMU.Dynamic.ensure(Model.s.project);
      const sig = dyn.signals.find(s => s.id === args.signal || s.name === args.signal);
      if (!sig) fail('找不到信号');
      if (args.value === null || args.value === undefined) delete dyn.overrides[sig.id];
      else dyn.overrides[sig.id] = Number(args.value);
      return { signal: sig.id, override: dyn.overrides[sig.id] ?? null };
    }
    case 'validate': return validateNow();
    case 'undo': return { changed: Model.undo() };
    case 'redo': return { changed: Model.redo() };
    case 'export': {
      const format = String(args.format || 'json').toLowerCase();
      const p = Model.s.project;
      if (format === 'json') return { format, data: clone(p) };
      if (format === 'rmui') return { format, data: RMU.exportRmui(p) };
      if (format === 'bin') {
        const bytes = RMU.exportBin(p);
        return { format, bytes: bytes.length, base64: bytesToBase64(bytes) };
      }
      if (format === 'c') {
        const legacy = args.mode !== undefined || args.backend === 'native';
        const r = legacy ? RMU.generateC(p, { mode: args.mode || 'mixed', backend: args.backend || 'raw' })
          : RMU.generateFirmware(p, { frame: args.frame || p.cur, backend: args.backend || 'payload' });
        return { format, ok: r.ok, mode: r.mode, backend: r.backend, files: r.files, diagnostics: r.diagnostics, stats: r.stats };
      }
      if (format === 'png') {
        const figs = RMU.projectFigures(Model.curFigs()).sort((a, b) => a.layer - b.layer);
        const c = document.createElement('canvas');
        c.width = L.screenW; c.height = L.screenH;
        const ctx = c.getContext('2d');
        const toScreen = (x, y) => [x, L.screenH - y];
        for (const f of figs) View.drawShape(ctx, f, toScreen, 1, View.colorOf(f));
        return { format, dataUrl: c.toDataURL('image/png') };
      }
      fail('export format 支持 json/rmui/bin/c/png');
    }
    case 'batch': {
      const list = args.commands || args;
      if (!Array.isArray(list)) fail('batch 需要 commands 数组');
      if (!list.length) return [];
      return list.map(item => exec(item.command || item.op, item.args || item));
    }
    default:
      fail(`未知命令: ${command}`);
  }
}
function bytesToBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function describe() {
  return {
    name: 'RM-JIT-UI AI Design API',
    version: VERSION,
    target: 'window.RMDesign.execute(command, args)',
    bridge: 'POST http://127.0.0.1:8770/command {"command":"...","args":{...}}',
    commands: {
      state: '读取工程/当前帧/图形/选中/校验/信号',
      figures: '只读取当前帧图形数组',
      add: '添加一个或一组图形；参数直接传 figure 或 figure 数组',
      update: '更新 target 图形的字段: {target,patch}',
      remove: '删除 target 图形',
      select: '设置选中: {target}',
      preset: '插入组件预设: {id|name, params, select}',
      presets: '列出内置/工程/自定义/共享组件',
      move: '平移 target: {target,dx,dy}',
      transform: '旋转/翻转/缩放: {target,op:{type:"rotate",deg:90}} / {type:"flip",axis:"h"} / {type:"scale",sx:1.2,sy:1.2}',
      align: '对齐: {target,mode:left|right|hcenter|top|bottom|vcenter}',
      frame: '切换帧: {name}',
      addFrame: '新建帧: {name?}',
      setMeta: '工程署名: {teamName,source,note}',
      setRobot: '设置机器人 ID: {id}',
      signals: '读取信号',
      setSignals: '替换信号: {signals:[...]}',
      bind: '动态绑定: {target,options:{signal,effect,min,max,...}}',
      unbind: '移除动态绑定: {target}',
      validate: '协议校验',
      export: '导出: {format:"json"|"rmui"|"bin"|"c"|"png", mode?, backend?}',
      batch: '原子批处理: {commands:[{command,args},...]}',
      undo: '撤销', redo: '重做', describe: '接口说明',
    },
    figureTypes: {
      line: 'x,y,x2,y2,width,color,layer',
      rect: 'x,y,x2,y2,width,color,layer',
      round: 'x,y,r,width,color,layer',
      ellipse: 'x,y,rx,ry,width,color,layer',
      arc: 'x,y,rx,ry,a0,a1,width,color,layer',
      text: 'x,y,fontSize,text,width,color,layer',
      int: 'x,y,fontSize,value,width,color,layer',
      float: 'x,y,fontSize,value,width,color,layer',
    },
    examples: [
      { command: 'state' },
      { command: 'add', args: { type: 'rect', x: 660, y: 940, x2: 1060, y2: 958, color: 'cyan', layer: 1 } },
      { command: 'preset', args: { id: 'hp-bar', params: { x: 660, y: 940, w: 400 } } },
      { command: 'transform', args: { target: 'selected', op: { type: 'rotate', deg: 90 } } },
      { command: 'batch', args: { commands: [
        { command: 'add', args: { type: 'text', x: 660, y: 700, fontSize: 24, text: 'HEAT', color: 'orange', layer: 5 } },
        { command: 'add', args: { type: 'int', x: 800, y: 700, fontSize: 24, value: 42, color: 'orange', layer: 5 } },
      ] } },
    ],
    colors: [...COLORS],
    limits: { screen: [L.screenW, L.screenH], coordMax: L.coordMax, perLayer: 7, textMax: L.textMax, packetMax: 127 },
  };
}

const RMDesign = {
  version: VERSION,
  describe,
  state: (opts) => exec('state', opts || {}),
  figures: () => exec('figures'),
  presets: () => exec('presets'),
  add: (figure) => act(() => exec('add', { figure })),
  update: (target, patch) => act(() => exec('update', { target, patch })),
  remove: (target) => act(() => exec('remove', { target })),
  select: (target) => exec('select', { target }),
  preset: (id, params, opts) => act(() => exec('preset', Object.assign({}, opts || {}, { id, params }))),
  move: (target, dx, dy) => act(() => exec('move', { target, dx, dy })),
  transform: (target, op) => act(() => exec('transform', { target, op })),
  align: (target, mode) => act(() => exec('align', { target, mode })),
  frame: (name) => exec('frame', { name }),
  addFrame: (name) => act(() => exec('addFrame', { name })),
  setMeta: (meta) => act(() => exec('setMeta', { meta }), { meta: true }),
  setRobot: (id) => act(() => exec('setRobot', { id })),
  signals: () => exec('signals'),
  setSignals: (signals) => act(() => exec('setSignals', { signals }), { meta: true }),
  bind: (target, options) => act(() => exec('bind', { target, options })),
  unbind: (target) => act(() => exec('unbind', { target })),
  override: (signal, value) => act(() => exec('override', { signal, value })),
  validate: () => exec('validate'),
  export: (format, opts) => exec('export', Object.assign({}, opts || {}, { format })),
  batch: (commands) => act(() => exec('batch', { commands })),
  undo: () => exec('undo'),
  redo: () => exec('redo'),
  execute(command, args) {
    if (command === 'state' || command === 'figures' || command === 'describe' || command === 'presets' ||
        command === 'signals' || command === 'validate' || command === 'export' ||
        command === 'undo' || command === 'redo' || command === 'select' || command === 'clearSelection' ||
        command === 'frame') return exec(command, args || {});
    return act(() => exec(command, args || {}), command === 'setMeta' || command === 'setSignals' ? { meta: true } : undefined);
  },
};

/* 可选本地网桥: 浏览器 ↔ ws://127.0.0.1:8770/ws */
let bridgeWs = null;
let bridgeUrl = '';
let bridgeState = 'disconnected';
function setBridgeState(state, detail) {
  bridgeState = state;
  if (typeof RMDesign.onBridgeStatus === 'function') RMDesign.onBridgeStatus({ state, detail: detail || '', url: bridgeUrl });
}
RMDesign.bridgeStatus = () => ({ state: bridgeState, url: bridgeUrl });
RMDesign.connectBridge = url => {
  url = String(url || 'ws://127.0.0.1:8770/ws');
  if (!/^wss?:\/\//.test(url)) throw new Error('网桥地址必须是 ws:// 或 wss://');
  if (bridgeWs) { try { bridgeWs.close(); } catch (_) {} bridgeWs = null; }
  bridgeUrl = url;
  setBridgeState('connecting');
  const ws = new WebSocket(url);
  bridgeWs = ws;
  let ping = null;
  ws.onopen = () => {
    setBridgeState('connected');
    ws.send(JSON.stringify({ type: 'hello', version: VERSION, page: 'RM-JIT-UI', project: currentName() }));
    ping = setInterval(() => { try { ws.send(JSON.stringify({ type: 'ping' })); } catch (_) {} }, 20000);
  };
  ws.onmessage = ev => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch (_) { return; }
    if (msg.type === 'ping') { try { ws.send(JSON.stringify({ type: 'pong' })); } catch (_) {} return; }
    if (!msg.id) return;
    Promise.resolve().then(() => RMDesign.execute(msg.command, msg.args || {}))
      .then(result => { if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'result', id: msg.id, ok: true, result })); })
      .catch(err => { if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'result', id: msg.id, ok: false, error: err && err.message || String(err) })); });
  };
  ws.onerror = () => setBridgeState('error', '无法连接，确认 node tools/ai-bridge.js 正在运行');
  ws.onclose = () => { if (ping) clearInterval(ping); if (bridgeWs === ws) bridgeWs = null; setBridgeState('disconnected'); };
  return ws;
};
RMDesign.disconnectBridge = () => {
  if (bridgeWs) { try { bridgeWs.close(); } catch (_) {} bridgeWs = null; }
  setBridgeState('disconnected');
};

window.RMDesign = RMDesign;
})();
