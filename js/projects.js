/* ============================================================
 * RM-JIT-UI / projects.js —— 多工程存储与切换
 *
 * localStorage 中保存工程列表; 当前工程由 activeId 指向。
 * 导入文件默认新增工程, 不再覆盖当前工程。
 * 兼容旧版单工程键 rmjitui.project.v1。
 * ============================================================ */
'use strict';
(function() {
const KEY = 'rmjitui.projects.v2';
const LEGACY_KEY = 'rmjitui.project.v1';
const MAX_PROJECTS = 60;

function cleanName(name, fallback) {
  const v = String(name == null ? '' : name).replace(/[\r\n]+/g, ' ').trim().slice(0, 40);
  return v || fallback || '未命名工程';
}
function deriveName(project, fallback) {
  const meta = (project && project.meta) || {};
  return cleanName(meta.teamName ? meta.teamName + ' UI' : '', fallback || '未命名工程');
}
function clone(v) { return JSON.parse(JSON.stringify(v)); }
function uid() {
  return 'p_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
}
function emptyState() { return { version: 2, activeId: null, projects: [] }; }
function validProject(p) {
  return !!(p && typeof p === 'object' && p.frames && typeof p.frames === 'object' && Object.keys(p.frames).length);
}

const ProjectStore = {
  KEY,
  read() {
    let state = null;
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) state = JSON.parse(raw);
    } catch (e) { state = null; }
    if (state && Array.isArray(state.projects)) {
      state.version = 2;
      if ((!state.activeId || !state.projects.some(p => p.id === state.activeId)) && state.projects.length) {
        state.activeId = state.projects[0].id;
      }
      return state;
    }
    /* 主数据损坏时回退上一份备份 */
    try {
      const bak = localStorage.getItem(KEY + '.bak');
      if (bak) {
        const b = JSON.parse(bak);
        if (b && Array.isArray(b.projects)) {
          b.version = 2;
          if ((!b.activeId || !b.projects.some(p => p.id === b.activeId)) && b.projects.length) b.activeId = b.projects[0].id;
          return b;
        }
      }
    } catch (e) { /* backup invalid */ }
    /* 旧版单工程迁移 */
    try {
      const raw = localStorage.getItem(LEGACY_KEY);
      if (raw) {
        const legacy = JSON.parse(raw);
        if (validProject(legacy)) {
          const rec = {
            id: uid(),
            name: deriveName(legacy),
            createdAt: Date.now(),
            updatedAt: Date.now(),
            project: legacy,
          };
          state = { version: 2, activeId: rec.id, projects: [rec] };
          this.write(state);
          return state;
        }
      }
    } catch (e) { /* 损坏则从空状态开始 */ }
    return emptyState();
  },
  write(state) {
    try {
      const old = localStorage.getItem(KEY);
      const next = JSON.stringify(state);
      if (old && old !== next) localStorage.setItem(KEY + '.bak', old);
      localStorage.setItem(KEY, next);
      return true;
    } catch (e) {
      return false;
    }
  },
  list() {
    return this.read().projects.map(p => ({
      id: p.id, name: p.name, createdAt: p.createdAt, updatedAt: p.updatedAt,
      frames: p.project && p.project.frames ? Object.keys(p.project.frames).length : 0,
      figures: p.project && p.project.frames
        ? Object.keys(p.project.frames).reduce((a, k) => a + (p.project.frames[k] || []).length, 0) : 0,
    }));
  },
  activeId() { return this.read().activeId; },
  get(id) {
    const state = this.read();
    return state.projects.find(p => p.id === id) || null;
  },
  active() {
    const state = this.read();
    if (!state.projects.length) return null;
    return state.projects.find(p => p.id === state.activeId) || state.projects[0];
  },
  uniqueName(state, name) {
    const base = cleanName(name);
    const used = new Set(state.projects.map(p => p.name));
    if (!used.has(base)) return base;
    let i = 2;
    while (used.has(base + ' ' + i)) i++;
    return base + ' ' + i;
  },
  add(project, name) {
    const state = this.read();
    if (state.projects.length >= MAX_PROJECTS) {
      throw new Error('工程数量已达上限 ' + MAX_PROJECTS + '，请先删除旧工程');
    }
    const rec = {
      id: uid(),
      name: this.uniqueName(state, name || deriveName(project)),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      project: clone(project),
    };
    state.projects.push(rec);
    state.activeId = rec.id;
    this.write(state);
    return rec;
  },
  saveActive(project, name) {
    const state = this.read();
    let rec = state.projects.find(p => p.id === state.activeId);
    if (!rec) {
      const added = this.add(project, name);
      return added;
    }
    rec.project = clone(project);
    if (name) rec.name = cleanName(name, rec.name);
    rec.updatedAt = Date.now();
    this.write(state);
    return rec;
  },
  setActive(id) {
    const state = this.read();
    if (!state.projects.some(p => p.id === id)) return null;
    state.activeId = id;
    this.write(state);
    return state.projects.find(p => p.id === id);
  },
  rename(id, name) {
    const state = this.read();
    const rec = state.projects.find(p => p.id === id);
    if (!rec) return false;
    const next = cleanName(name, rec.name);
    if (next !== rec.name) {
      const used = new Set(state.projects.filter(p => p.id !== id).map(p => p.name));
      let finalName = next, i = 2;
      while (used.has(finalName)) finalName = next + ' ' + i++;
      rec.name = finalName;
      rec.updatedAt = Date.now();
      this.write(state);
    }
    return true;
  },
  remove(id) {
    const state = this.read();
    const before = state.projects.length;
    state.projects = state.projects.filter(p => p.id !== id);
    if (state.projects.length === before) return false;
    if (state.activeId === id) state.activeId = state.projects[0] ? state.projects[0].id : null;
    this.write(state);
    return true;
  },
  deriveName,
  cleanName,
};

window.ProjectStore = ProjectStore;
})();
