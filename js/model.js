/* ============================================================
 * RM-JIT-UI / model.js —— 工程状态模型
 * 状态单一来源: project(frames/robotId) + 视图状态(selection/tool)
 * 撤销栈快照式(上限 50), localStorage 自动保存, .rmui/JSON 兼容
 * ============================================================ */
'use strict';
(function() {
const RMU = window.RMU;

const LS_KEY = 'rmjitui.project.v1';
const HISTORY_MAX = 50;
const PS = () => window.ProjectStore;
function clone(v) { return JSON.parse(JSON.stringify(v)); }

function state() {
  return {
    project: RMU.emptyProject(),
    tool: 'select',          // select|line|rect|round|ellipse|arc|text|int|float
    selected: [],            // 当前帧内选中的图形名
    clipboard: null,
    editing: false,          // 播放/仿真模式中, 编辑器锁定
  };
}

const Model = {
  s: state(),
  _history: [],
  _future: [],
  _listeners: [],
  _saveTimer: null,
  _ready: false,

  /* ---- 订阅 ---- */
  on(fn) { this._listeners.push(fn); },
  emit(what) { for (const fn of this._listeners) fn(what || {}); },

  /* ---- 快照/撤销 ---- */
  _snapshot() { return JSON.stringify(this.s.project); },
  pushHistory() {
    this._history.push(this._snapshot());
    if (this._history.length > HISTORY_MAX) this._history.shift();
    this._future.length = 0;
    this.scheduleSave();
  },
  undo() {
    if (!this._history.length) return false;
    this._future.push(this._snapshot());
    const meta = this.s.project.meta;
    this.s.project = JSON.parse(this._history.pop());
    if (meta) this.s.project.meta = meta; /* 署名不随图形撤销丢失 */
    if (!this.s.project.frames[this.s.project.cur]) this.s.project.cur = Object.keys(this.s.project.frames)[0];
    this._pruneSelection();
    this.scheduleSave();
    this.emit({ changed: true, history: true });
    return true;
  },
  redo() {
    if (!this._future.length) return false;
    this._history.push(this._snapshot());
    const meta = this.s.project.meta;
    this.s.project = JSON.parse(this._future.pop());
    if (meta) this.s.project.meta = meta;
    this._pruneSelection();
    this.scheduleSave();
    this.emit({ changed: true, history: true });
    return true;
  },

  /* ---- 持久化 ---- */
  scheduleSave() {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this.saveNow(), 400);
  },
  saveNow() {
    if (!this._ready) return;
    try {
      if (PS()) PS().saveActive(this.s.project);
      localStorage.setItem(LS_KEY, JSON.stringify(this.s.project));
      this._saveOk = true;
      this._lastSaved = Date.now();
      window.dispatchEvent(new CustomEvent('rmu:saved', { detail: { ok: true, at: this._lastSaved } }));
    } catch (e) {
      this._saveOk = false;
      window.dispatchEvent(new CustomEvent('rmu:saved', { detail: { ok: false, error: e } }));
    }
  },
  /* 规范化载入数据，协议范围由导出时的投影结果决定。 */
  _normalizeProject(p) {
    const lim = RMU.LIMITS;
    const cl = (v, max) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));
    /* 工程署名: 不参与协议, 随 json/rmui 传播并写入 C 注释 */
    const m = (p.meta && typeof p.meta === 'object') ? p.meta : {};
    p.meta = {
      teamName: String(m.teamName || '').trim().slice(0, 60),
      source: String(m.source || '').trim().slice(0, 160),
      note: String(m.note || '').trim().slice(0, 240),
    };
    if (RMU.Dynamic) p.dynamic = RMU.Dynamic.normalize(p.dynamic);
    if (!Array.isArray(p.components)) p.components = [];
    p.components = p.components.slice(0, 60).map((c, i) => {
      if (!c || typeof c !== 'object') return null;
      const figs = RMU.sanitizeComponentFigures ? RMU.sanitizeComponentFigures(c.figs) : [];
      if (!figs.length) return null;
      return {
        name: String(c.name || ('组件 ' + (i + 1))).trim().slice(0, 40) || ('组件 ' + (i + 1)),
        category: (RMU.normalizeComponentCategory && RMU.normalizeComponentCategory(c.category)) || '趣味组件',
        teamName: String(c.teamName || c.team || '').trim().slice(0, 60),
        source: String(c.source || '').trim().slice(0, 160),
        note: String(c.note || c.desc || '').trim().slice(0, 240),
        figs,
        at: Number(c.at) || Date.now(),
      };
    }).filter(Boolean);
    if (!Array.isArray(p.scenarios)) p.scenarios = [];
    p.scenarios = p.scenarios.slice(0, 30).map((sc, i) => {
      if (!sc || typeof sc !== 'object') return null;
      const values = {};
      if (sc.values && typeof sc.values === 'object') {
        for (const k of Object.keys(sc.values).slice(0, 40)) {
          const v = Number(sc.values[k]);
          if (Number.isFinite(v) && v >= 0 && v < 32) values[String(k).slice(0, 40)] = v | 0;
        }
      }
      return {
        id: String(sc.id || ('sc_' + i)).slice(0, 40),
        name: String(sc.name || '场景').trim().slice(0, 30) || '场景',
        values,
        at: Number(sc.at) || Date.now(),
      };
    }).filter(Boolean);
    delete p.team; /* 旧工程的红蓝方字段已废弃 */
    if (p.robotSeason !== 2027) {
      /* 2026 → 2027: 英雄/工程合并为重装; 飞镖/雷达编号前移 */
      if (p.robotId >= 100) p.robotId -= 100;
      const legacy = { 2: 1, 9: 8, 10: 9 };
      if (legacy[p.robotId]) p.robotId = legacy[p.robotId];
      p.robotSeason = 2027;
    }
    if (!RMU.ROBOT_IDS.some(r => r.id === p.robotId)) p.robotId = 1;
    for (const fn of Object.keys(p.frames)) for (const f of p.frames[fn]) {
      if (RMU.Dynamic && f.dyn) f.dyn = RMU.Dynamic.normalizeDyn(f, p);
      /* 仿射图元的本地坐标可以超出协议范围，过早钳制会改变形状。 */
      const affine = window.RMTransform?.matrixOf(f);
      const coordinate = v => affine && Number.isFinite(v) ? v : cl(v, lim.coordMax);
      f.x = coordinate(f.x);
      f.y = coordinate(f.y);
      if (f.x2 !== undefined) {
        f.x2 = coordinate(f.x2);
        f.y2 = coordinate(f.y2);
      }
      if (f.type === 'round') f.r = cl(f.r, lim.radiusMax);
      if (f.rx !== undefined) f.rx = cl(f.rx, lim.coordMax);
      if (f.ry !== undefined) f.ry = cl(f.ry, lim.coordMax);
      if (f.width !== undefined) f.width = Math.max(1, Math.min(lim.widthMax, Math.round(f.width) || 1));
      if (f.fontSize !== undefined) f.fontSize = cl(f.fontSize, lim.fontSizeMax);
      if (f.layer !== undefined) f.layer = Math.max(0, Math.min(lim.layerMax, f.layer | 0));
      if (f.type === 'text') f.text = String(f.text || '').slice(0, lim.textMax);
      if (!f.name) f.name = 'A00';
    }
  },
  loadSaved() {
    try {
      const store = PS();
      let rec = store && store.active();
      /* 首次运行/旧版迁移后没有工程: 建立一个空白工程, 工程树始终有当前项 */
      if (!rec && store) rec = store.add(RMU.emptyProject(), '未命名工程');
      if (rec && rec.project && rec.project.frames && Object.keys(rec.project.frames).length) {
        const p = clone(rec.project);
        if (!p.bg) p.bg = RMU.emptyProject().bg;
        this._normalizeProject(p);
        this.s.project = p;
        this._pruneSelection();
        this._ready = true;
        return true;
      }
    } catch (e) { /* 损坏则从空白工程开始 */ }
    this._ready = true;
    return false;
  },

  /* ---- 工程级操作 ---- */
  replaceProject(p) {
    if (!p.bg) p.bg = RMU.emptyProject().bg;
    this._normalizeProject(p);
    this.s.project = p;
    this.s.selected = [];
    this._history = []; this._future = [];
    this.scheduleSave();
    this.emit({ changed: true, structure: true, meta: true, selection: true });
  },
  newProject(name) {
    this.saveNow();
    const store = PS();
    const p = RMU.emptyProject();
    const rec = store.add(p, name || '未命名工程');
    this._activateRecord(rec);
    return rec;
  },
  _activateRecord(rec) {
    if (!rec) return false;
    const p = rec.project && rec.project.frames ? clone(rec.project) : RMU.emptyProject();
    this.replaceProject(p);
    this.s.tool = 'select';
    this.emit({ project: true });
    return true;
  },
  openProject(id) {
    const store = PS();
    if (!store || store.activeId() === id) return false;
    const rec = store.get(id);
    if (!rec) return false;
    this.saveNow();
    store.setActive(id);
    return this._activateRecord(rec);
  },
  importProject(project, name) {
    this.saveNow();
    const rec = PS().add(project, name || '导入工程');
    this._activateRecord(rec);
    return rec;
  },
  deleteProject(id) {
    this.saveNow();
    const wasActive = PS().activeId() === id;
    if (!PS().remove(id)) return false;
    if (wasActive) {
      const rec = PS().active();
      if (rec) this._activateRecord(rec);
      else {
        const blank = PS().add(RMU.emptyProject(), '未命名工程');
        this._activateRecord(blank);
      }
    }
    this.emit({ project: true });
    return true;
  },
  duplicateProject(id) {
    const rec = PS().get(id);
    if (!rec) return false;
    const copy = clone(rec.project);
    copy.meta = Object.assign({}, copy.meta || {}, {
      note: ((copy.meta && copy.meta.note) || '') + (copy.meta && copy.meta.note ? ' · ' : '') + '复制自 ' + rec.name,
    });
    const name = (rec.name || '工程').slice(0, 34) + ' 副本';
    const newRec = PS().add(copy, name);
    if (!newRec) return false;
    this._activateRecord(newRec);
    return true;
  },
  renameProject(id, name) {
    const ok = PS().rename(id, name);
    if (ok) this.emit({ project: true });
    return ok;
  },
  currentProject() {
    return PS() ? PS().get(PS().activeId()) : null;
  },
  setRobotId(id) { this.s.project.robotId = id | 0; this.scheduleSave(); this.emit({ meta: true }); },
  setBg(patch) {
    this.s.project.bg = Object.assign(RMU.emptyProject().bg, this.s.project.bg || {}, patch);
    this.scheduleSave();
    this.emit({ meta: true, redraw: true });
  },
  setMeta(patch) {
    const cur = this.s.project.meta || {};
    const next = Object.assign({}, cur, patch || {});
    this.s.project.meta = {
      teamName: String(next.teamName || '').trim().slice(0, 60),
      source: String(next.source || '').trim().slice(0, 160),
      note: String(next.note || '').trim().slice(0, 240),
    };
    this.scheduleSave();
    this.emit({ meta: true });
  },
  addProjectComponent(comp) {
    if (!comp) return null;
    const figs = RMU.sanitizeComponentFigures ? RMU.sanitizeComponentFigures(comp.figs) : [];
    if (!figs.length) return null;
    const item = {
      name: String(comp.name || '我的组件').trim().slice(0, 40) || '我的组件',
      category: (RMU.normalizeComponentCategory && RMU.normalizeComponentCategory(comp.category)) || '趣味组件',
      teamName: String(comp.teamName || comp.team || '').trim().slice(0, 60),
      source: String(comp.source || '').trim().slice(0, 160),
      note: String(comp.note || comp.desc || '').trim().slice(0, 240),
      figs: JSON.parse(JSON.stringify(figs)),
      at: Date.now(),
    };
    this.pushHistory();
    const list = Array.isArray(this.s.project.components) ? this.s.project.components.slice() : [];
    const idx = list.findIndex(c => c.name === item.name);
    if (idx >= 0) list[idx] = item; else list.push(item);
    this.s.project.components = list.slice(-60);
    this.scheduleSave();
    this.emit({ changed: true, structure: true, meta: true });
    return item;
  },
  removeProjectComponent(name) {
    const list = Array.isArray(this.s.project.components) ? this.s.project.components : [];
    if (!list.some(c => c.name === name)) return false;
    this.pushHistory();
    this.s.project.components = list.filter(c => c.name !== name);
    this.scheduleSave();
    this.emit({ changed: true, structure: true, meta: true });
    return true;
  },

  /* ---- 帧操作 ---- */
  frames() { return Object.keys(this.s.project.frames); },
  cur() { return this.s.project.cur; },
  curFigs() { return this.s.project.frames[this.s.project.cur] || []; },
  setFrame(name) {
    if (!this.s.project.frames[name]) return;
    this.s.project.cur = name;
    this.s.selected = [];
    this.scheduleSave();
    this.emit({ frame: true, selection: true, redraw: true });
  },
  addFrame(name) {
    let n = name;
    let i = 1;
    while (!n || this.s.project.frames[n]) { n = 'frame' + (++i); }
    this.pushHistory();
    this.s.project.frames[n] = [];
    this.s.project.cur = n;
    this.s.selected = [];
    this.emit({ structure: true, frame: true, redraw: true });
  },
  removeFrame(name) {
    const names = this.frames();
    if (names.length <= 1) return;
    this.pushHistory();
    delete this.s.project.frames[name];
    if (this.s.project.cur === name) this.s.project.cur = names.find(n => n !== name);
    this.s.selected = [];
    this.emit({ structure: true, frame: true, redraw: true });
  },
  renameFrame(oldName, newName) {
    if (!newName || newName === oldName || this.s.project.frames[newName]) return;
    this.pushHistory();
    const figs = this.s.project.frames[oldName];
    delete this.s.project.frames[oldName];
    this.s.project.frames[newName] = figs;
    if (this.s.project.cur === oldName) this.s.project.cur = newName;
    this.emit({ structure: true, frame: true });
  },

  /* ---- 图形操作 ---- */
  /* 优先保留调用方给的名字（导入真实工程时要和固件里的 sd0/hb1 对上），
   * 只有非法/重名才自动分配。 */
  _pickName(figs, preferred) {
    const name = String(preferred == null ? '' : preferred);
    const ok = /^[\x20-\x7e]{1,3}$/.test(name) && !figs.some(f => f.name === name);
    return ok ? name : RMU.nextName(figs);
  },
  addFigure(fig) {
    const figs = this.curFigs();
    this.pushHistory();
    fig.name = this._pickName(figs, fig.name);
    figs.push(fig);
    this.emit({ changed: true, redraw: true });
    return fig;
  },
  /* 组件组 ID: 同一次插入的图形共享, 单击整组选中 */
  nextGroupId() {
    this._gid = (this._gid || 0) + 1;
    return 'G' + Date.now().toString(36) + '_' + this._gid;
  },
  insertFigures(list) {
    const figs = this.curFigs();
    this.pushHistory();
    const gid = this.nextGroupId();
    const groupIds = new Map();
    for (const f of list) {
      f.name = this._pickName(figs, f.name);
      if (f._groupKey) {
        if (!groupIds.has(f._groupKey)) groupIds.set(f._groupKey, groupIds.size ? this.nextGroupId() : gid);
        f._group = groupIds.get(f._groupKey);
        delete f._groupKey;
      } else {
        f._group = gid;
      }
      figs.push(f);
    }
    this.emit({ changed: true, redraw: true, structure: true });
    return list;
  },
  updateFigure(name, patch) {
    const f = this.getFigure(name);
    if (!f) return;
    Object.assign(f, patch);
    this.scheduleSave();
    this.emit({ changed: true, redraw: true, selection: true });
  },
  removeFigures(names) {
    const set = new Set(names.filter(name => { const f = this.getFigure(name); return f && !f.locked; }));
    if (!set.size) return;
    const figs = this.curFigs();
    this.pushHistory();
    this.s.project.frames[this.s.project.cur] = figs.filter(f => !set.has(f.name));
    this.s.selected = this.s.selected.filter(n => !set.has(n));
    this.emit({ changed: true, redraw: true });
  },
  clearLayer(layer) {
    const figs = this.curFigs();
    this.pushHistory();
    this.s.project.frames[this.s.project.cur] = figs.filter(f => f.layer !== layer || f.locked);
    this._pruneSelection();
    this.emit({ changed: true, redraw: true });
  },
  duplicateSelected() {
    const names = this.s.selected;
    if (!names.length) return;
    const figs = this.curFigs();
    const clones = [];
    for (const n of names) {
      const f = figs.find(x => x.name === n);
      if (f) clones.push(JSON.parse(JSON.stringify(f)));
    }
    this.pushHistory();
    const gid = this.nextGroupId();
    for (const c of clones) { c.name = RMU.nextName(figs); c._group = gid; c.x += 20; c.y += 20; if (c.x2 !== undefined) { c.x2 += 20; c.y2 += 20; } figs.push(c); }
    this.s.selected = clones.map(c => c.name);
    this.emit({ changed: true, redraw: true, selection: true });
  },
  copySelected() {
    const figs = this.curFigs();
    this.s.clipboard = this.s.selected
      .map(n => figs.find(x => x.name === n))
      .filter(Boolean)
      .map(f => JSON.parse(JSON.stringify(f)));
  },
  pasteClipboard() {
    if (!this.s.clipboard || !this.s.clipboard.length) return;
    const figs = this.curFigs();
    const clones = this.s.clipboard.map(f => JSON.parse(JSON.stringify(f)));
    this.pushHistory();
    const gid = this.nextGroupId();
    for (const c of clones) { c.name = RMU.nextName(figs); c._group = gid; c.x += 20; c.y += 20; if (c.x2 !== undefined) { c.x2 += 20; c.y2 += 20; } figs.push(c); }
    this.s.selected = clones.map(c => c.name);
    this.emit({ changed: true, redraw: true, selection: true });
  },
  moveSelected(dx, dy) {
    const cl = v => Math.max(0, Math.min(RMU.LIMITS.coordMax, Math.round(v)));
    for (const n of this.s.selected) {
      const f = this.getFigure(n);
      if (!f) continue;
      f.x = cl(f.x + dx); f.y = cl(f.y + dy);
      if (f.x2 !== undefined) { f.x2 = cl(f.x2 + dx); f.y2 = cl(f.y2 + dy); }
    }
    this.scheduleSave();
    this.emit({ changed: true, redraw: true });
  },
  bringToLayer(names, layer) {
    layer = Math.max(0, Math.min(RMU.LIMITS.layerMax, layer | 0));
    const targets = names.map(n => this.getFigure(n)).filter(f => f && f.layer !== layer);
    if (!targets.length) return false;
    this.pushHistory();
    for (const f of targets) f.layer = layer;
    this.emit({ changed: true, redraw: true, structure: true });
    return true;
  },

  commitFigures(draft, frame = this.cur()) {
    if (frame !== this.cur() || !draft || !draft.length) return false;
    const replacements = new Map(draft.map(f => [f.name, f]));
    const figs = this.curFigs();
    const changed = figs.some(f => replacements.has(f.name) && JSON.stringify(f) !== JSON.stringify(replacements.get(f.name)));
    if (!changed) return false;
    this.pushHistory();
    this.s.project.frames[frame] = figs.map(f => replacements.get(f.name) || f);
    this.scheduleSave();
    this.emit({ changed: true, redraw: true, structure: true });
    return true;
  },

  setFigureFlags(names, flags) {
    const selected = new Set(names);
    const draft = this.curFigs().filter(f => selected.has(f.name)).map(f => {
      const copy = { ...f };
      for (const key of ['hidden', 'locked']) {
        if (flags[key] === true) copy[key] = true;
        if (flags[key] === false) delete copy[key];
      }
      return copy;
    });
    if (!this.commitFigures(draft)) return false;
    this._pruneSelection();
    this.emit({ selection: true, redraw: true });
    return true;
  },

  moveInLayer(names, direction) {
    const targets = new Set(names);
    const figs = this.curFigs();
    const order = figs.slice();
    for (let layer = 0; layer <= RMU.LIMITS.layerMax; layer++) {
      const slots = [];
      figs.forEach((f, i) => { if (f.layer === layer) slots.push(i); });
      const selected = [];
      const others = [];
      for (const i of slots) (targets.has(figs[i].name) && !figs[i].locked ? selected : others).push(figs[i]);
      const result = direction === 'front' ? others.concat(selected) : selected.concat(others);
      slots.forEach((slot, i) => { order[slot] = result[i]; });
    }
    if (figs.every((f, i) => f === order[i])) return false;
    this.pushHistory();
    this.s.project.frames[this.cur()] = order;
    this.scheduleSave();
    this.emit({ changed: true, redraw: true, structure: true });
    return true;
  },

  groupSelected(grouped) {
    const selected = this.s.selected.map(name => this.getFigure(name)).filter(f => f && !f.locked && !f.hidden);
    if (selected.length < (grouped ? 2 : 1)) return false;
    const gid = grouped ? this.nextGroupId() : null;
    return this.commitFigures(selected.map(f => {
      const copy = { ...f };
      if (gid) copy._group = gid;
      else delete copy._group;
      return copy;
    }));
  },

  transformSelected(op) {
    const selected = this.s.selected.map(name => this.getFigure(name)).filter(f => f && !f.locked && !f.hidden);
    const t = window.RMTransform;
    if (!selected.length || !t) return { ok: false, warnings: [] };
    let draft;
    if (op && op.type === 'rotate') {
      const degrees = Number(op.deg);
      if (!Number.isFinite(degrees)) return { ok: false, warnings: [] };
      draft = Math.abs(degrees % 360) < 0.001 ? selected : t.editableRotate(selected, degrees);
    } else if (op && op.type === 'flip') {
      draft = t.editableFlip(selected, op.axis === 'v' ? 'v' : 'h');
    } else {
      return { ok: false, warnings: [] };
    }
    this.commitFigures(draft);
    const warnings = selected.some(f => ['text','int','float'].includes(f.type)) ?
      ['协议文字保持水平，移动文字的定位点。'] : [];
    return { ok: true, warnings, count: selected.length, resultCount: draft.length };
  },

  getFigure(name) { return this.curFigs().find(f => f.name === name); },

  /* ---- 选择 ---- */
  select(names, additive) {
    const list = (Array.isArray(names) ? names : [names]).filter(name => {
      const f = this.getFigure(name);
      return f && !f.locked && !f.hidden;
    });
    if (additive) {
      for (const n of list) {
        const i = this.s.selected.indexOf(n);
        if (i >= 0) this.s.selected.splice(i, 1); else this.s.selected.push(n);
      }
    } else {
      this.s.selected = list.slice();
    }
    this.emit({ selection: true, redraw: true });
  },
  addSelection(names) {
    const list = Array.isArray(names) ? names : [names];
    const set = new Set(this.s.selected);
    for (const n of list) {
      const f = this.getFigure(n);
      if (f && !f.locked && !f.hidden) set.add(n);
    }
    this.s.selected = [...set];
    this.emit({ selection: true, redraw: true });
  },
  clearSelection() { this.s.selected = []; this.emit({ selection: true, redraw: true }); },
  _pruneSelection() {
    const figs = this.curFigs();
    const names = new Set(figs.filter(f => !f.hidden && !f.locked).map(f => f.name));
    this.s.selected = this.s.selected.filter(n => names.has(n));
  },

  /* ---- 校验 ---- */
  validateCur() {
    const items = RMU.validateFrame(this.curFigs());
    /* 导入时静态分析出的"客户端行为与画布不一致"项，排在最前面 */
    const extra = this.s.project && this.s.project.clientIssues;
    if (Array.isArray(extra) && extra.length) items.unshift(...extra);
    return items;
  },

  /* ---- 协议导出视图 ---- */
  protoSummary() {
    const figs = this.curFigs();
    const visible = RMU.projectFigures(figs);
    const packets = RMU.frameToPackets(visible, this.s.project.robotId);
    const bytes = packets.reduce((a, p) => a + 15 + p.payload.length, 0); /* 9B 帧头 + 6B 内容头 + payload */
    const layerCount = {};
    visible.forEach(f => layerCount[f.layer] = (layerCount[f.layer] || 0) + 1);
    return {
      figures: visible.length,
      packets: packets.length,
      bytes,
      maxLayer: Object.keys(layerCount).length ? Math.max(...Object.keys(layerCount).map(Number)) : -1,
      layerCount,
    };
  },
};

window.Model = Model;
})();
