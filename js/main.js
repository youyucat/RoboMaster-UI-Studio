/* ============================================================
 * RoboMaster UI-Studio / main.js —— 装配: 面板绑定 / 导出 / 播放仿真 / 串口
 * ============================================================ */
'use strict';
(function() {
const RMU = window.RMU;
const Model = window.Model;
const View = window.View;
const L = RMU.LIMITS;

const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const $$ = s => [...document.querySelectorAll(s)];
const el = (tag, cls, html) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
};

/* ============ Toast ============ */
function toast(msg, kind) {
  const t = document.createElement('div');
  t.className = 'toast' + (kind ? ' toast-' + kind : '');
  t.textContent = String(msg == null ? '' : msg);
  $('#toasts').appendChild(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 220); }, 2600);
}

/* ============ 确认框 ============ */
let confirmResolve = null;
function confirmBox(text) {
  $('#confirmText').textContent = text;
  openModal('#modalConfirm');
  return new Promise(res => { confirmResolve = res; });
}
$('#confirmOk').addEventListener('click', () => { closeModal('#modalConfirm'); if (confirmResolve) confirmResolve(true); });
$('#modalConfirm').addEventListener('click', e => {
  if (e.target.classList.contains('modal-backdrop') || e.target.closest('[data-close]')) {
    if (confirmResolve) confirmResolve(false);
  }
});

/* ============ 弹窗通用 ============ */
function openModal(sel) {
  const m = $(sel);
  m._lastFocus = document.activeElement;
  m.hidden = false;
  const focusable = m.querySelector('input,select,button:not([data-close])');
  if (focusable) focusable.focus();
}
function closeModal(sel) {
  const m = $(sel);
  if (m.hidden) return;
  m.hidden = true;
  if (m._lastFocus && m._lastFocus.focus) m._lastFocus.focus();
}
document.addEventListener('click', e => {
  if (e.target.closest('[data-close]')) {
    const m = e.target.closest('.modal-backdrop');
    if (m) closeModal('#' + m.id);
  }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    const dialogs = $$('.modal-backdrop:not([hidden])');
    if (dialogs.length) {
      const last = dialogs[dialogs.length - 1];
      closeModal('#' + last.id);
      if (last.id === 'modalConfirm' && confirmResolve) confirmResolve(false);
      return;
    }
    hideExportMenu();
    hideProjectMenu();
    closeCtxMenu();
    for (const details of $$('.canvas-options[open], #studioMoreTools[open]')) details.open = false;
    const rail = $('#workbench').dataset.rail;
    if (rail) {
      setStudioRail('');
      railButtons[rail]?.focus();
    }
    if (Workbench.current() === 'preview') Workbench.pause();
    else View.drilledGroup = null;
  }
});
$$('.modal-backdrop').forEach(m => m.addEventListener('mousedown', e => {
  if (e.target === m) closeModal('#' + m.id);
}));

/* ============ 启动 ============ */
const firstLaunch = !window.ProjectStore.activeId();
Model.loadSaved();
View.init($('#cvMain'));
View.onTransformNotice = msgs => { if (msgs && msgs.length) toast(msgs[0], 'warn'); };
const zoomLabel = $('#zoomLabel');
View.onZoom = zoom => {
  const label = Math.round(zoom * 100) + '%';
  if (zoomLabel.textContent !== label) zoomLabel.textContent = label;
};
View.fit();
View.onCoords = (inWin, p) => {
  $('#coordReadout').textContent = inWin
    ? `x ${String(p[0]).padStart(4)}  y ${String(p[1]).padStart(4)}`
    : 'x —   y —';
};
View.onToolDone = fig => {
  rebuildPropPanel();
  /* 点击放置类(字符/整数/浮点)创建后自动回切选择工具并聚焦内容输入 */
  if (fig.type === 'text' || fig.type === 'int' || fig.type === 'float') {
    setTool('select');
    setTimeout(() => focusPropField(fig.type === 'text' ? 'text' : 'value'), 60);
  } else {
    if (fig.type === 'text' || fig.type === 'int' || fig.type === 'float') focusPropField('value');
  }
};
/* 窗口尺寸变化只重算画布尺寸，不强制“适配窗口”：
 * 用户手动缩放到 100% 对照像素时，拖动窗口边框不应把缩放重置。 */
window.addEventListener('resize', () => { if (Workbench.current() !== 'firmware') View.resize(); });

/* ============ 客户端画面背景 ============ */
(function initBg() {
  const bgImg = new Image();
  bgImg.onload = () => { if (!Model.s.project.bg.custom) View.setBackground(bgImg); };
  bgImg.src = RMU.DEFAULT_BG;
  window.__bgDefault = bgImg; /* 防止 GC */

  let customImg = null;
  function applyBg() {
    const bg = Model.s.project.bg;
    $('#btnBg').classList.toggle('active', !!bg.enabled);
    $('#btnBg').setAttribute('aria-pressed', String(!!bg.enabled));
    $('#bgOpacity').value = Math.round(bg.opacity * 100);
    if (bg.custom && (!customImg || customImg.src !== bg.custom)) {
      const next = new Image();
      customImg = next;
      next.onload = () => { if (customImg === next) View.setBackground(next); };
      next.src = bg.custom;
    } else if (!bg.custom) {
      customImg = null;
      View.setBackground(bgImg);
    }
  }
  Model.on(ev => { if (ev.meta) applyBg(); });

  $('#btnBg').addEventListener('click', () => Model.setBg({ enabled: !Model.s.project.bg.enabled }));
  $('#bgOpacity').addEventListener('input', e => Model.setBg({ opacity: +e.target.value / 100 }));
  $('#btnRole').addEventListener('click', () => {
    View.roleView = !View.roleView;
    $('#btnRole').setAttribute('aria-pressed', String(View.roleView));
    View.invalidate();
    const figs = Model.curFigs();
    const dyn = figs.filter(f => RMU.figureRole(f) === 'dynamic').length;
    toast(`静/动视图：静态 ${figs.length - dyn} 个（压暗）· 动态 ${dyn} 个（打 D 标）`, 'info');
  });
  $('#btnBgFile').addEventListener('click', () => $('#bgFile').click());
  $('#bgFile').addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) { toast('图片超过 3MB, 请压缩后再试', 'error'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      customImg = new Image();
      customImg.onload = () => {
        View.setBackground(customImg);
        Model.setBg({ custom: reader.result, enabled: true });
        toast('背景已替换');
      };
      customImg.src = reader.result;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  });
  applyBg();
})();

/* ============ 左栏模式 / 工程树 / 图层树 ============ */
const LEFT_MODE_KEY = 'rmjitui.leftMode';
let leftMode = 'layers';
let projectTreeInit = false;
const openProjects = new Set();
const openFrames = new Set();
const openLayers = new Set();
let dragFigNames = null;
let layerAnchor = null;
let treeFocus = null;

const TREE_ICONS = {
  folder: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 4.5H6.5L8 6H14.5V12.5H1.5Z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>',
  folderOpen: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 4H6.3L7.8 5.5H14.5V7H3.2L1.5 12.5Z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M1.5 12.5L3.5 7H15L13 12.5Z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>',
  file: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1.5H9L13 5.5V14.5H3Z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M9 1.5V5.5H13" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>',
  frame: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M2 6H14" stroke="currentColor" stroke-width="1.1"/></svg>',
  layer: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2L14 5L8 8L2 5Z" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/><path d="M2 8L8 11L14 8M2 11L8 14L14 11" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/></svg>',
  comp: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2" width="5" height="5" fill="none" stroke="currentColor" stroke-width="1.1"/><rect x="9" y="2" width="5" height="5" fill="none" stroke="currentColor" stroke-width="1.1"/><rect x="2" y="9" width="5" height="5" fill="none" stroke="currentColor" stroke-width="1.1"/><rect x="9" y="9" width="5" height="5" fill="none" stroke="currentColor" stroke-width="1.1"/></svg>',
  line: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 14L14 2" stroke="currentColor" stroke-width="1.5"/></svg>',
  rect: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="9" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
  round: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.2" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
  ellipse: '<svg viewBox="0 0 16 16" aria-hidden="true"><ellipse cx="8" cy="8" rx="6" ry="4.2" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
  arc: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 12A6 6 0 0 1 13.5 12" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
  text: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4H13M8 4V13" stroke="currentColor" stroke-width="1.4"/></svg>',
  int: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 5H12M8 5V12M5 14H11" stroke="currentColor" stroke-width="1.3"/></svg>',
  float: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 5H12M8 5V11" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="13.6" r="1.1" fill="currentColor"/></svg>',
};
function figIcon(type) { return TREE_ICONS[type] || TREE_ICONS.file; }
function toggleSet(set, key) {
  if (set.has(key)) set.delete(key); else set.add(key);
}
function makeTreeRow(level, opts) {
  const row = el('div', 'tree-row' + (opts.kind ? ' tree-' + opts.kind : '') + (opts.active ? ' selected' : ''));
  row.style.paddingLeft = (8 + level * 14) + 'px';
  if (opts.projectId) row.dataset.projectId = opts.projectId;
  if (opts.frameName) row.dataset.frameName = opts.frameName;
  if (opts.twisty !== undefined) {
    const t = el('button', 'tree-twisty' + (opts.twisty ? ' open' : ''));
    t.type = 'button';
    t.setAttribute('aria-label', opts.twisty ? '折叠' : '展开');
    t.innerHTML = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4 2L8 6L4 10" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    t.addEventListener('click', e => { e.stopPropagation(); if (opts.onToggle) opts.onToggle(); });
    row.appendChild(t);
  } else {
    row.appendChild(el('span', 'tree-twisty-spacer'));
  }
  row.appendChild(el('span', 'tree-icon', opts.icon || TREE_ICONS.file));
  row.appendChild(el('span', 'tree-label', esc(opts.label)));
  if (opts.badge) {
    const b = el('span', 'tree-badge', esc(opts.badge));
    if (opts.badgeClass) b.classList.add(opts.badgeClass);
    row.appendChild(b);
  }
  if (opts.title) row.title = opts.title;
  row.tabIndex = 0;
  row.addEventListener('click', e => {
    if (e.target.closest('.tree-twisty,.tree-del,.tree-action')) return;
    row.focus({ preventScroll: true });
    if (opts.onClick) opts.onClick(e);
  });
  row.addEventListener('keydown', e => {
    if (e.target !== row) return;
    if (e.key === 'F2' && opts.onRename) { e.preventDefault(); e.stopPropagation(); opts.onRename(); }
    else if ((e.key === 'Enter' || e.key === ' ') && opts.onClick) { e.preventDefault(); opts.onClick(e); }
  });
  if (opts.onDblClick) row.addEventListener('dblclick', e => {
    if (e.target.closest('.tree-twisty,.tree-del,.tree-action')) return;
    opts.onDblClick(e);
  });
  if (opts.onDelete) {
    const b = el('button', 'tree-del', '×');
    b.type = 'button';
    b.title = '删除';
    b.setAttribute('aria-label', '删除');
    b.addEventListener('click', e => { e.stopPropagation(); opts.onDelete(e); });
    row.appendChild(b);
  }
  return row;
}

function setLeftMode(mode) {
  if (!['draw', 'project', 'layers', 'components'].includes(mode)) mode = 'layers';
  leftMode = mode;
  $$('.mode-btn').forEach(b => {
    const on = b.dataset.left === mode;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
  ['draw', 'project', 'layers', 'components'].forEach(k => {
    const v = $('#left' + k.charAt(0).toUpperCase() + k.slice(1));
    if (v) v.hidden = k !== mode;
  });
  try { localStorage.setItem(LEFT_MODE_KEY, mode); } catch (e) { /* ignore */ }
  if (mode === 'project') renderProjects();
  if (mode === 'layers') renderFigList();
  if (mode === 'components') renderPresets();
}
$$('.mode-btn').forEach(b => b.addEventListener('click', () => setLeftMode(b.dataset.left)));

/* ============ 工程树 ============ */
function projectDisplayName(rec) {
  return rec && rec.name ? rec.name : '未命名工程';
}
function renderProjects() {
  const box = $('#projectList');
  if (!box) return;
  const store = window.ProjectStore;
  const list = store ? store.list() : [];
  const activeId = store ? store.activeId() : null;
  $('#projectCount').textContent = String(list.length);
  const current = list.find(p => p.id === activeId);
  /* 徽标用内存里的当前工程实时计数：新建帧后 localStorage 还是防抖前的旧值，
   * 之前要切一次侧栏 tab 才会刷新。 */
  const liveFrames = () => {
    const project = Model.s.project;
    if (!project || !project.frames) return { frames: 0, figures: 0 };
    const names = Object.keys(project.frames);
    return { frames: names.length, figures: names.reduce((sum, name) => sum + (project.frames[name] || []).length, 0) };
  };
  const live = current ? liveFrames() : null;
  const chip = $('#projectChip');
  if (chip) {
    $('#projectName').textContent = current ? projectDisplayName(current) : '未命名工程';
    chip.title = current ? `当前工程 · ${live.frames} 帧 / ${live.figures} 图 · 点击打开工程菜单` : '当前工程';
  }
  box.innerHTML = '';
  if (!list.length) {
    box.innerHTML = '<p class="tree-empty">暂无工程，从工程菜单新建或导入。</p>';
    return;
  }
  if (!projectTreeInit) {
    projectTreeInit = true;
    if (activeId) { openProjects.add(activeId); openFrames.add(activeId); }
  }
  for (const rec of list) {
    const full = store.get(rec.id);
    const isActive = rec.id === activeId;
    const project = isActive ? Model.s.project : full && full.project;
    const frames = project && project.frames ? Object.keys(project.frames) : [];
    const figureTotal = project && project.frames
      ? frames.reduce((sum, name) => sum + (project.frames[name] || []).length, 0) : 0;
    const expanded = openProjects.has(rec.id);
    const row = makeTreeRow(0, {
      kind: 'project',
      projectId: rec.id,
      twisty: expanded,
      icon: expanded ? TREE_ICONS.folderOpen : TREE_ICONS.folder,
      label: projectDisplayName(rec),
      badge: `${frames.length}帧`,
      active: isActive,
      title: `${projectDisplayName(rec)}\n${frames.length} 帧 · ${figureTotal} 图\n双击重命名`,
      onToggle: () => { toggleSet(openProjects, rec.id); renderProjects(); },
      onClick: () => {
        treeFocus = { kind: 'project', projectId: rec.id };
        if (rec.id !== activeId) {
          if (Model.openProject(rec.id)) {
            openProjects.add(rec.id); openFrames.add(rec.id);
            View.fit(); renderProjects(); renderFigList(); renderMeta();
            toast(`已切换到工程「${projectDisplayName(rec)}」`, 'info');
          }
        } else {
          openProjects.add(rec.id);
        }
      },
      onDblClick: e => { e.preventDefault(); beginProjectRename(row, rec); },
      onRename: () => beginProjectRename(row, rec),
      onDelete: async () => {
        if (await confirmBox(`删除工程「${projectDisplayName(rec)}」？该操作不可撤销。`)) {
          openProjects.delete(rec.id); openFrames.delete(rec.id);
          if (Model.deleteProject(rec.id)) {
            renderProjects(); renderFigList(); renderMeta(); View.fit();
            toast('工程已删除', 'info');
          }
        }
      },
    });
    box.appendChild(row);
    if (!expanded) continue;

    const framesOpen = openFrames.has(rec.id);
    box.appendChild(makeTreeRow(1, {
      kind: 'folder',
      twisty: framesOpen,
      icon: framesOpen ? TREE_ICONS.folderOpen : TREE_ICONS.folder,
      label: '帧',
      badge: String(frames.length),
      title: '帧列表',
      onToggle: () => { toggleSet(openFrames, rec.id); renderProjects(); },
      onClick: () => { toggleSet(openFrames, rec.id); renderProjects(); },
    }));
    if (framesOpen) {
      for (const name of frames) {
        const frameActive = isActive && name === Model.cur();
        const fr = makeTreeRow(2, {
          kind: 'frame',
          projectId: rec.id,
          frameName: name,
          icon: TREE_ICONS.frame,
          label: name,
          badge: isActive ? String((project.frames[name] || []).length) : '',
          active: frameActive,
          title: `${name} · 双击重命名`,
          onClick: () => {
            treeFocus = { kind: 'frame', projectId: rec.id, frameName: name };
            const sameProject = rec.id === activeId;
            const sameFrame = sameProject && Model.cur() === name;
            openProjects.add(rec.id); openFrames.add(rec.id);
            if (!sameProject) {
              if (!Model.openProject(rec.id)) return;
            }
            if (!sameFrame && Model.cur() !== name) Model.setFrame(name);
            if (!sameFrame) renderProjects();
          },
          onDblClick: e => { e.preventDefault(); beginFrameRename(fr, rec, name); },
          onRename: () => beginFrameRename(fr, rec, name),
          onDelete: frames.length > 1 ? async () => {
            if (rec.id !== activeId && !Model.openProject(rec.id)) return;
            if (await confirmBox(`删除帧「${name}」及其全部图形？`)) Model.removeFrame(name);
            renderProjects(); renderFigList();
          } : null,
        });
        box.appendChild(fr);
      }
    }
  }
}
function beginProjectRename(row, rec) {
  const nameEl = row.querySelector('.tree-label');
  if (!nameEl) return;
  const input = document.createElement('input');
  input.className = 'tree-rename';
  input.value = rec.name;
  input.maxLength = 40;
  nameEl.replaceWith(input);
  input.focus(); input.select();
  let done = false;
  const commit = () => {
    if (done) return;
    done = true;
    const next = input.value.trim();
    if (next && next !== rec.name) Model.renameProject(rec.id, next);
    renderProjects();
  };
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', ev => {
    if (ev.key === 'Enter') input.blur();
    if (ev.key === 'Escape') { input.value = rec.name; input.blur(); }
  });
}
function beginFrameRename(row, rec, name) {
  if (rec.id !== ProjectStore.activeId() && !Model.openProject(rec.id)) return;
  const labelEl = row.querySelector('.tree-label');
  if (!labelEl) return;
  const input = document.createElement('input');
  input.className = 'tree-rename';
  input.value = name;
  input.maxLength = 40;
  labelEl.replaceWith(input);
  input.focus(); input.select();
  let done = false;
  const commit = () => {
    if (done) return;
    done = true;
    const next = input.value.trim();
    if (next && next !== name) Model.renameFrame(name, next);
    renderProjects();
  };
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', ev => {
    if (ev.key === 'Enter') input.blur();
    if (ev.key === 'Escape') { input.value = name; input.blur(); }
  });
}
function renameFocusedTree() {
  const store = window.ProjectStore;
  if (!store) return false;
  let focus = treeFocus;
  if (!focus) {
    const rec = Model.currentProject();
    if (!rec) return false;
    focus = { kind: 'frame', projectId: rec.id, frameName: Model.cur() };
  }
  const rows = [...document.querySelectorAll('#projectList .tree-row')];
  if (focus.kind === 'project') {
    const row = rows.find(r => r.classList.contains('tree-project') && r.dataset.projectId === focus.projectId);
    const rec = store.get(focus.projectId);
    if (row && rec) { beginProjectRename(row, rec); return true; }
  } else if (focus.kind === 'frame') {
    const rec = store.get(focus.projectId);
    const row = rows.find(r => r.classList.contains('tree-frame') && r.dataset.projectId === focus.projectId && r.dataset.frameName === focus.frameName);
    if (row && rec) { beginFrameRename(row, rec, focus.frameName); return true; }
  }
  return false;
}
$('#btnCopyProject')?.addEventListener('click', () => {
  const id = ProjectStore.activeId();
  if (!id) return;
  if (Model.duplicateProject(id)) {
    renderProjects();
    renderFigList();
    renderMeta();
    View.fit();
    toast('已复制当前工程', 'info');
  } else {
    toast('复制工程失败', 'error');
  }
});
function presetDefaultParams(preset) {
  const params = {};
  for (const p of preset.params || []) params[p.key] = p.def;
  return params;
}
function buildTemplate(kind, starter = false) {
  const power = RMU.Dynamic.DEFAULT_SIGNALS.find(signal => signal.id === 'power');
  const motor = { id: 'motor_on', name: '电机状态', min: 0, max: 1, wave: 'step', steps: [0, 1], period: 4,
    stepLabels: { 0: '停', 1: '转' }, source: '综合指示：0x0201 shooter_output 允许位 + 摩擦轮/拨弹盘状态；开源框架常用 friction_mode/load_mode 命令枚举，真实 HUD 拆成 FRIC/FEED 两灯' };
  const infantry = {
    name: '步兵基础 HUD', robotId: 3,
    presets: ['crosshair', 'hp-bar', 'power-bar', 'heat-bar', 'ammo-count', 'friction-switch', 'fire-rate', 'bullet-speed', 'spin-indicator'],
    overrides: {
      'power-bar': { params: { max: power.max, signal: power.id }, signals: [power] },
      'friction-switch': { params: { x: 1120, y: 906, label: 'MOTOR', signal: motor.id }, signals: [motor] },
      'fire-rate': { params: { x: 1590, y: 384 } },
      'bullet-speed': { params: { x: 1680, y: 517, r: 42 } },
      'spin-indicator': { params: { x: 330, y: 460, r: 28, color: 'green' } },
    },
  };
  const cfg = {
    infantry,
    studio: {
      ...infantry, name: '步兵 HUD 示例', frame: '主界面',
      overrides: {
        'crosshair': { params: { size: 61, gap: 19, width: 4, color: 'cyan' } },
        'hp-bar': { params: { x: 130, y: 827, w: 305, h: 14, color: 'green' } },
        'heat-bar': { params: { x: 130, y: 210, w: 347, h: 13 } },
        'power-bar': { ...infantry.overrides['power-bar'], params: { ...infantry.overrides['power-bar'].params, x: 1294, y: 211, w: 356 } },
        'ammo-count': { params: { x: 1622, y: 849, count: 50, color: 'cyan' } },
        'friction-switch': { ...infantry.overrides['friction-switch'], params: { x: 1305, y: 303, r: 12, label: 'MOTOR', signal: motor.id } },
        'fire-rate': { params: { x: 1568, y: 546 } },
        'bullet-speed': { params: { x: 1645, y: 706, r: 40 } },
        'spin-indicator': { params: { x: 268, y: 425, r: 28, color: 'green' } },
      },
    },
    sentry: { name: '哨兵基础 HUD', robotId: 7, presets: ['crosshair', 'hp-bar', 'power-bar', 'autoaim-light', 'heat-ring'] },
    blank: { name: '未命名工程', presets: [] },
  }[kind] || { name: '未命名工程', presets: [] };
  Workbench.activate('design');
  const record = (starter && Model.currentProject()) || Model.newProject(cfg.name);
  if (starter) Model.renameProject(record.id, cfg.name);
  if (cfg.frame) Model.renameFrame(Model.cur(), cfg.frame);
  openProjects.add(record.id);
  openFrames.add(record.id);
  if (cfg.robotId) Model.setRobotId(cfg.robotId);
  for (const id of cfg.presets) {
    const preset = (RMU.PRESETS || []).find(p => p.id === id);
    if (!preset) continue;
    const override = cfg.overrides?.[id];
    const figures = preset.build({ ...presetDefaultParams(preset), ...override?.params });
    if (starter && figures[0]) figures[0].label = preset.name;
    if (starter && id === 'power-bar') {
      const fill = figures.find(figure => figure.dyn?.effect === 'x2');
      if (fill) fill.label = '功率条填充';
    }
    Model.insertFigures(figures);
    const signals = override?.signals ?? preset.signals;
    if (signals) RMU.Dynamic.merge(Model.s.project, signals);
  }
  Model.scheduleSave();
  Model.emit({ meta: true, changed: true });
  setLeftMode(starter ? 'layers' : 'project');
  renderProjects();
  renderFigList();
  renderMeta();
  View.fit();
  closeModal('#modalTemplate');
  if (starter) {
    const fill = Model.curFigs().find(figure => figure.dyn?.signal === 'power' && figure.dyn.effect === 'x2');
    if (fill) {
      openLayers.add(fill.layer);
      Model.select([fill.name]);
    }
    Model._history.length = 0;
    Model.saveNow();
    renderHistoryButtons();
  } else {
    toast(`已从模板新建「${cfg.name}」`, 'info');
  }
}
$('#btnTemplateProject')?.addEventListener('click', () => openModal('#modalTemplate'));
document.querySelectorAll('#modalTemplate [data-tpl]').forEach(btn => {
  btn.addEventListener('click', () => buildTemplate(btn.dataset.tpl));
});
$('#btnAddFrame')?.addEventListener('click', () => {
  Model.addFrame();
  setLeftMode('project');
  renderProjects();
});
$('#btnSaveNow')?.addEventListener('click', () => {
  Model.saveNow();
  renderProjects();
  toast('工程已保存到浏览器', 'info');
});
$('#btnProjectTree').addEventListener('click', () => {
  Workbench.activate('design');
  setLeftMode('project');
  if ($('#toggleStudioLayers').offsetWidth) setStudioRail('layers');
  requestAnimationFrame(() => {
    const active = document.querySelector('#projectList .tree-row.selected');
    if (active) {
      active.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      active.classList.add('flash');
      setTimeout(() => active.classList.remove('flash'), 600);
    }
  });
});
$('#btnUndo')?.addEventListener('click', () => { if (Model.undo()) toast('已撤销', 'info'); });
$('#btnRedo')?.addEventListener('click', () => { if (Model.redo()) toast('已重做', 'info'); });
function renderHistoryButtons() {
  const undo = $('#btnUndo'), redo = $('#btnRedo');
  if (undo) undo.disabled = !Model._history.length;
  if (redo) redo.disabled = !Model._future.length;
}
window.addEventListener('rmu:saved', e => {
  const el = $('#saveState');
  if (!el) return;
  const ok = e.detail && e.detail.ok;
  el.classList.toggle('ok', !!ok);
  el.classList.toggle('err', !ok);
  el.textContent = ok
    ? '已保存 ' + new Date(e.detail.at).toLocaleTimeString('zh-CN', { hour12: false })
    : '保存失败';
});
window.addEventListener('beforeunload', () => Model.saveNow());

/* ============ 图层树 ============ */
function renderFigList() {
  const box = $('#figList');
  if (!box) return;
  const all = Model.curFigs();
  const filter = $('#layerRoleFilter')?.value || '';
  const figs = filter ? all.filter(f => RMU.figureRole(f) === filter) : all;
  const countTag = $('#figCountTag');
  const byLayer = {};
  for (const f of figs) (byLayer[f.layer] = byLayer[f.layer] || []).push(f);
  const layerKeys = Object.keys(byLayer).sort((a, b) => a - b);
  if (countTag) countTag.textContent = String(layerKeys.length);
  if (layerAnchor && !figs.some(f => f.name === layerAnchor)) layerAnchor = null;
  if (!figs.length) {
    box.innerHTML = '<p class="tree-empty">' + (filter ? '当前帧没有匹配图形。' : '从画布工具栏绘制，或打开组件库。') + '</p>';
    return;
  }
  if (!openLayers.size) openLayers.add(Number(layerKeys[0]));
  for (const name of Model.s.selected) {
    const f = Model.getFigure(name);
    if (f) openLayers.add(f.layer);
  }
  box.innerHTML = '';
  for (const l of layerKeys) {
    const layer = Number(l);
    const layerFigs = byLayer[l];
    const isOpen = openLayers.has(layer);
    const layerRow = makeTreeRow(0, {
      kind: 'layer',
      twisty: isOpen,
      icon: isOpen ? TREE_ICONS.folderOpen : TREE_ICONS.folder,
      label: '图层 ' + l,
      badge: String(layerFigs.length),
      title: `图层 ${l} · ${layerFigs.length} 个图形\n点击选中整层，三角形展开/折叠，拖动图形到这里可改层`,
      onToggle: () => { toggleSet(openLayers, layer); renderFigList(); },
      onClick: e => {
        const names = layerFigs.map(f => f.name);
        if (e.ctrlKey || e.metaKey || e.shiftKey) Model.addSelection(names);
        else Model.select(names);
        openLayers.add(layer);
        renderFigList();
      },
    });
    layerRow.dataset.layer = String(layer);
    layerRow.addEventListener('dragover', e => {
      if (!dragFigNames) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      layerRow.classList.add('drop-target');
    });
    layerRow.addEventListener('dragleave', e => {
      if (!layerRow.contains(e.relatedTarget)) layerRow.classList.remove('drop-target');
    });
    layerRow.addEventListener('drop', e => {
      if (!dragFigNames) return;
      e.preventDefault();
      const names = dragFigNames;
      dragFigNames = null;
      layerRow.classList.remove('drop-target');
      if (Model.bringToLayer(names, layer)) {
        openLayers.add(layer);
        toast(`已移动 ${names.length} 个图形到图层 ${layer}`, 'info');
        renderFigList();
      }
    });
    box.appendChild(layerRow);
    if (!isOpen) continue;
    const groups = new Map();
    for (const f of layerFigs) {
      if (!f._group) continue;
      if (!groups.has(f._group)) groups.set(f._group, []);
      groups.get(f._group).push(f);
    }
    const rendered = new Set();
    for (const f of layerFigs) {
      const members = groups.get(f._group);
      const grouped = members && members.length > 1;
      if (grouped && !rendered.has(f._group)) {
        rendered.add(f._group);
        box.appendChild(makeTreeRow(1, {
          kind: 'folder', icon: TREE_ICONS.folder,
          label: '编组 ' + (f.label || f.name),
          badge: String(members.length),
          onClick: event => {
            const names = all.filter(item => item._group === f._group).map(item => item.name);
            if (event.shiftKey) Model.addSelection(names);
            else Model.select(names, event.ctrlKey || event.metaKey);
          },
        }));
      }
      const dispName = f.label && f.label !== f.name ? f.label : f.name;
      const role = RMU.figureRole(f);
      const row = makeTreeRow(grouped ? 2 : 1, {
        kind: 'figure',
        icon: figIcon(f.type),
        label: dispName,
        badge: (role === 'dynamic' ? '动 ' : '静 ') + RMU.authorFigureLabel(f),
        active: Model.s.selected.includes(f.name),
        title: [f.label ? `${f.label} · 协议名 ${f.name}` : f.name,
          role === 'dynamic' ? '动态：使用运行库和信号绑定' : '静态：保留设计值',
          f.note].filter(Boolean).join('\n'),
        onClick: e => {
          const ctrl = e.ctrlKey || e.metaKey;
          if (e.shiftKey && layerAnchor) {
            const ordered = figs.slice().sort((a, b) => a.layer - b.layer).map(x => x.name);
            const i = ordered.indexOf(layerAnchor), j = ordered.indexOf(f.name);
            if (i >= 0 && j >= 0) {
              const range = ordered.slice(Math.min(i, j), Math.max(i, j) + 1);
              if (ctrl) Model.addSelection(range); else Model.select(range);
              return;
            }
          }
          if (ctrl) Model.select([f.name], true);
          else Model.select([f.name]);
          layerAnchor = f.name;
        },
        onDblClick: () => {
          if (f.hidden || f.locked) return;
          Model.select([f.name]);
          if (f.type === 'text') openInlineText(f);
          else { rebuildPropPanel(); focusPropField((f.type === 'int' || f.type === 'float') ? 'value' : 'x'); }
        },
      });
      row.dataset.name = f.name;
      row.classList.toggle('tree-object-hidden', !!f.hidden);
      row.draggable = !View.runtime && !f.locked && !f.hidden;
      for (const [field, title, off, on] of [
        ['hidden', '切换可见性', '显', '隐'], ['locked', '切换锁定', '开', '锁'],
      ]) {
        const button = el('button', 'tree-action', f[field] ? on : off);
        button.type = 'button';
        button.dataset.flag = field;
        button.title = title;
        button.setAttribute('aria-label', title + ' ' + dispName);
        button.setAttribute('aria-pressed', String(!!f[field]));
        button.addEventListener('click', event => {
          event.stopPropagation();
          Model.setFigureFlags([f.name], { [field]: !f[field] });
        });
        row.appendChild(button);
      }
      row.addEventListener('dragstart', e => {
        const selected = new Set(Model.s.selected);
        let names;
        if (selected.has(f.name) && selected.size > 1) names = [...Model.s.selected];
        else if (f._group) names = Model.curFigs().filter(x => x._group === f._group).map(x => x.name);
        else names = [f.name];
        dragFigNames = names;
        row.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', names.join(',')); } catch (err) { /* ignore */ }
      });
      row.addEventListener('dragend', () => {
        dragFigNames = null;
        row.classList.remove('dragging');
        $$('#figList .tree-row.drop-target').forEach(x => x.classList.remove('drop-target'));
      });
      box.appendChild(row);
    }
  }
}

$('#layerRoleFilter')?.addEventListener('change', renderFigList);

/* 选中变化时把图层树滚到可见位置：新建/粘贴的图元会落在展开后的图层里，
 * 之前选中在视口外只能看到检查器，图层树不动。 */
function revealSelectedLayerRow() {
  const box = $('#figList');
  const name = Model.s.selected[0];
  if (!box || !name) return;
  const row = [...box.querySelectorAll('.tree-row[data-name]')].find(r => r.dataset.name === name);
  if (row) row.scrollIntoView({ block: 'nearest' });
}

/* ============ 队伍 / 机器人 ============ */
function robotTypeOf(id) {
  return RMU.ROBOT_IDS.find(r => r.id === id) || RMU.ROBOT_IDS[0];
}
function ensureRobotMenu() {
  const menu = $('#robotIdMenu');
  if (!menu || menu.children.length) return menu;
  for (const r of RMU.ROBOT_IDS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'robot-id-option';
    b.dataset.id = String(r.id);
    b.setAttribute('role', 'option');
    b.textContent = `${r.id} · ${r.label}`;
    b.addEventListener('click', () => { Model.setRobotId(r.id); closeRobotMenu(true); });
    menu.appendChild(b);
  }
  return menu;
}
function renderRobotPicker() {
  const menu = ensureRobotMenu();
  const t = robotTypeOf(Model.s.project.robotId);
  const label = $('#robotIdLabel');
  if (label) label.textContent = `${t.id} · ${t.label}`;
  if (menu) for (const b of menu.children) b.setAttribute('aria-selected', String(Number(b.dataset.id) === t.id));
}
function openRobotMenu(focusSelected) {
  const menu = $('#robotIdMenu'), btn = $('#robotIdBtn');
  if (!menu || !btn) return;
  menu.hidden = false;
  btn.setAttribute('aria-expanded', 'true');
  if (focusSelected) {
    const selected = menu.querySelector('[aria-selected="true"]') || menu.firstElementChild;
    if (selected) selected.focus();
  }
}
function closeRobotMenu(refocus) {
  const menu = $('#robotIdMenu'), btn = $('#robotIdBtn');
  if (!menu || !btn) return;
  menu.hidden = true;
  btn.setAttribute('aria-expanded', 'false');
  if (refocus) btn.focus();
}
function renderMeta() {
  renderRobotPicker();
}
function openCreditModal() {
  const meta = Model.s.project.meta || {};
  $('#creditTeam').value = meta.teamName || '';
  $('#creditSource').value = meta.source || '';
  $('#creditNote').value = meta.note || '';
  openModal('#modalCredit');
  setTimeout(() => $('#creditTeam').focus(), 60);
}
$('#btnCreditMenu').addEventListener('click', openCreditModal);
$('#creditSave').addEventListener('click', () => {
  Model.setMeta({
    teamName: $('#creditTeam').value,
    source: $('#creditSource').value,
    note: $('#creditNote').value,
  });
  closeModal('#modalCredit');
  toast('工程署名已保存，将随 .rmui / .json / C 代码导出', 'info');
});

/* ============ 项目动态逻辑 ============ */
let logicDraft = [];
function logicBindings() {
  let n = 0;
  for (const fn of Object.keys(Model.s.project.frames)) {
    for (const f of Model.s.project.frames[fn] || []) if (f.dyn && f.dyn.enabled) n++;
  }
  return n;
}
function renderLogicRows() {
  const box = $('#logicSignals');
  if (!box) return;
  box.innerHTML = '';
  const head = el('div', 'logic-row logic-head');
  ['信号名', '最小', '最大', '周期 s', '波形', '单位', '步值', '固定值', ''].forEach(t => head.appendChild(el('span', null, t)));
  box.appendChild(head);
  for (const sig of logicDraft) {
    const row = el('div', 'logic-row');
    row.dataset.id = sig.id;
    const name = el('input'); name.className = 'logic-input logic-name'; name.value = sig.name; name.maxLength = 32;
    if (sig.source) name.title = '真实来源：' + sig.source;
    const min = el('input'); min.className = 'logic-input'; min.type = 'number'; min.value = sig.min; min.step = '1';
    const max = el('input'); max.className = 'logic-input'; max.type = 'number'; max.value = sig.max; max.step = '1';
    const period = el('input'); period.className = 'logic-input'; period.type = 'number'; period.value = sig.period; period.min = '0.2'; period.step = '0.1';
    const wave = el('select'); wave.className = 'select logic-wave';
    for (const w of RMU.Dynamic.WAVES) {
      const info = RMU.Dynamic.WAVE_INFO[w] || {};
      const o = document.createElement('option');
      o.value = w;
      o.textContent = info.label ? `${info.label} ${w}` : w;
      o.title = info.hint || '';
      wave.appendChild(o);
    }
    wave.value = sig.wave;
    const unit = el('input'); unit.className = 'logic-input'; unit.value = sig.unit || ''; unit.maxLength = 12;
    const steps = el('input');
    steps.className = 'logic-input logic-steps';
    steps.value = Array.isArray(sig.steps) ? sig.steps.join(',') : '';
    steps.placeholder = '0,1,2';
    steps.title = 'step 波形的循环状态值，逗号分隔' +
      (sig.stepLabels && Object.keys(sig.stepLabels).length
        ? '；标签：' + Object.entries(sig.stepLabels).map(([v, l]) => `${v}=${l}`).join(' ')
        : '');
    const ov = el('input');
    ov.className = 'logic-input logic-override';
    ov.type = 'number';
    ov.step = '1';
    ov.placeholder = '自动';
    const n = (Model.s.project.dynamic.overrides || {})[sig.id];
    ov.value = typeof n === 'number' ? n : '';
    ov.title = '非空时固定为该值（模拟串口状态）';
    const del = el('button', 'tree-del logic-del', '×'); del.type = 'button'; del.title = '删除信号';
    del.addEventListener('click', () => {
      logicDraft = logicDraft.filter(x => x.id !== sig.id);
      renderLogicRows();
    });
    row.append(name, min, max, period, wave, unit, steps, ov, del);
    box.appendChild(row);
  }
}
function openLogicModal() {
  RMU.Dynamic.ensure(Model.s.project);
  logicDraft = JSON.parse(JSON.stringify(Model.s.project.dynamic.signals));
  $('#logicBindCount').textContent = `${logicBindings()} 绑定`;
  const info = RMU.Dynamic.WAVE_INFO || {};
  const help = $('#logicWaveHelp');
  if (help) help.textContent = '波形说明：' + RMU.Dynamic.WAVES
    .map(w => `${w} ${(info[w] && info[w].label) || ''} — ${(info[w] && info[w].hint) || ''}`)
    .join('；') + '。周期 = 一轮秒数；固定值 = 模拟串口当前状态。';
  renderLogicRows();
  openModal('#modalLogic');
}
function applyLogicFromDraft() {
  const rows = [...document.querySelectorAll('#logicSignals .logic-row[data-id]')];
  const oldSignals = (Model.s.project.dynamic && Model.s.project.dynamic.signals) || [];
  const signals = rows.map(row => {
    const old = oldSignals.find(s => s.id === row.dataset.id) || {};
    const steps = String(row.children[6].value || '').split(',').map(v => Number(v.trim())).filter(v => Number.isFinite(v)).slice(0, 16);
    /* 步值标签(关/开、常规/低速/高速)是信号的显示语义，保存波形时不能丢。
     * 只保留仍在步值列表里的标签；步值改了名称自动失效。 */
    const stepLabels = Object.fromEntries(steps.flatMap(value => {
      const label = old.stepLabels && Object.hasOwn(old.stepLabels, value) ? String(old.stepLabels[value]).slice(0, 32) : '';
      return label ? [[value, label]] : [];
    }));
    return {
      id: row.dataset.id,
      name: (row.querySelector('.logic-name').value || row.dataset.id).trim().slice(0, 32),
      min: Number(row.children[1].value) || 0,
      max: Number(row.children[2].value) || 0,
      period: Math.max(0.2, Number(row.children[3].value) || 4),
      wave: row.querySelector('.logic-wave').value,
      phase: typeof old.phase === 'number' ? old.phase : 0,
      unit: (row.children[5].value || '').trim().slice(0, 12),
      steps,
      ...(Object.keys(stepLabels).length ? { stepLabels } : {}),
      ...(old.source ? { source: old.source } : {}),
    };
  });
  const overrides = {};
  for (const row of rows) {
    const raw = row.children[7].value;
    if (raw !== '' && Number.isFinite(Number(raw))) overrides[row.dataset.id] = Number(raw);
  }
  Model.pushHistory();
  Model.s.project.dynamic = RMU.Dynamic.normalize({ signals, overrides });
  Model.scheduleSave();
  Model.emit({ meta: true });
  logicDraft = JSON.parse(JSON.stringify(Model.s.project.dynamic.signals));
  renderProjects();
  return signals.length;
}
$('#logicAdd')?.addEventListener('click', () => {
  logicDraft.push({ id: 'sig_' + Date.now().toString(36), name: '新信号', min: 0, max: 100, period: 4, wave: 'sine', steps: [0, 100], unit: '', phase: 0 });
  renderLogicRows();
});
$('#logicAddSwitch')?.addEventListener('click', () => {
  const n = logicDraft.filter(s => /^switch_/.test(s.id)).length + 1;
  logicDraft.push({ id: 'switch_' + Date.now().toString(36), name: '开关 ' + n, min: 0, max: 1, period: 4, wave: 'step', steps: [0, 1], unit: '', phase: 0 });
  renderLogicRows();
});
$('#logicSave')?.addEventListener('click', () => {
  const n = applyLogicFromDraft();
  closeModal('#modalLogic');
  toast(`动态逻辑已保存 · ${n} 个信号`, 'info');
  rebuildPropPanel();
});
$('#openLogic').addEventListener('click', openLogicModal);
$('#openCLogic').addEventListener('click', openCLogicModal);
$('#logicPlay')?.addEventListener('click', () => {
  const n = applyLogicFromDraft();
  closeModal('#modalLogic');
  toast(`已保存 ${n} 个信号，开始动态仿真`, 'info');
  Workbench.activate('preview');
  $('#previewSelect').value = 'design';
  $('#previewSelect').dispatchEvent(new Event('change'));
});

/* ---- C 状态模拟: 选择导入 C 里的 app.* 模式 ---- */
function cLogicSignalId(field) {
  return 'cimp_' + String(field.key || '').replace(/[^A-Za-z0-9_]/g, '_').slice(0, 18);
}
function cLogicOptionLabel(o) {
  if (o.text) return o.text;
  if (o.label) return o.label;
  const c = RMU.COLORS.find(x => x.key === o.color);
  return c ? c.label : '状态';
}
function cLogicCurrentIndex(field) {
  const sig = cLogicSignalId(field);
  const ov = (Model.s.project.dynamic && Model.s.project.dynamic.overrides || {})[sig];
  if (typeof ov === 'number' && ov >= 0 && ov < field.options.length) return ov;
  const fig = Model.curFigs().find(f => f.name === field.target);
  if (fig) {
    const i = field.options.findIndex(o => (!o.text || o.text === fig.text) && (!o.color || o.color === fig.color));
    if (i >= 0) return i;
  }
  return 0;
}
function applyCLogicOption(field, idx, persist) {
  const dyn = RMU.Dynamic.ensure(Model.s.project);
  const sig = cLogicSignalId(field);
  const ovs = Object.assign({}, dyn.overrides || {});
  if (idx == null) delete ovs[sig];
  else ovs[sig] = idx;
  dyn.overrides = ovs;
  if (idx != null) {
    const fig = Model.curFigs().find(f => f.name === field.target);
    const o = field.options[idx];
    if (fig && o) {
      if (fig.type === 'text' && o.text) fig.text = o.text;
      if (o.color) fig.color = o.color;
      if (o.geom) Object.assign(fig, o.geom);
    }
  }
  if (persist !== false) {
    Model.scheduleSave();
    Model.emit({ meta: true, changed: true });
  }
}
function scenarioStore() {
  const p = Model.s.project;
  if (!Array.isArray(p.scenarios)) p.scenarios = [];
  return p.scenarios;
}
function renderScenarioList() {
  const box = $('#scenarioList');
  if (!box) return;
  box.innerHTML = '';
  const list = scenarioStore();
  const count = $('#scenarioCount');
  if (count) count.textContent = list.length ? `${list.length} 个` : '';
  for (const sc of list) {
    const row = el('div', 'scenario-row');
    row.appendChild(el('span', 'name', sc.name || '场景'));
    const use = el('button', 'btn btn-sm', '应用');
    use.type = 'button';
    use.addEventListener('click', () => applyScenario(sc));
    const del = el('button', 'btn btn-sm', '删除');
    del.type = 'button';
    del.addEventListener('click', () => {
      const list2 = scenarioStore();
      Model.pushHistory();
      Model.s.project.scenarios = list2.filter(x => x.id !== sc.id);
      Model.scheduleSave();
      Model.emit({ meta: true, changed: true });
      renderScenarioList();
      toast(`已删除场景「${sc.name}」`, 'info');
    });
    row.appendChild(use);
    row.appendChild(del);
    box.appendChild(row);
  }
}
function saveScenario() {
  const fields = (Model.s.project.cLogic && Model.s.project.cLogic.fields) || [];
  if (!fields.length) { toast('当前工程没有可保存的 C 状态', 'info'); return; }
  const input = $('#scenarioName');
  const list = scenarioStore();
  const name = (input && input.value.trim()) || `场景 ${list.length + 1}`;
  const values = {};
  fields.forEach(f => { values[f.key] = cLogicCurrentIndex(f); });
  Model.pushHistory();
  list.push({ id: 'sc_' + Date.now().toString(36), name: name.slice(0, 30), values, at: Date.now() });
  Model.s.project.scenarios = list;
  if (input) input.value = '';
  Model.scheduleSave();
  Model.emit({ meta: true, changed: true });
  renderScenarioList();
  toast(`已保存场景「${name}」`, 'info');
}
function applyScenario(sc) {
  const fields = (Model.s.project.cLogic && Model.s.project.cLogic.fields) || [];
  if (!fields.length) return;
  Model.pushHistory();
  let n = 0;
  for (const f of fields) {
    const idx = Number(sc.values && sc.values[f.key]);
    if (!Number.isFinite(idx) || idx < 0 || idx >= f.options.length) continue;
    applyCLogicOption(f, idx, false);
    n++;
  }
  Model.scheduleSave();
  Model.emit({ meta: true, changed: true });
  renderCLogicBody();
  toast(`已应用场景「${sc.name}」${n ? ` · ${n} 项` : ''}`, 'info');
}
function renderManualControls() {
  const figSel = $('#manualFigure');
  const colorSel = $('#manualColor');
  if (!figSel || !colorSel) return;
  const prevFig = figSel.value;
  const figs = Model.curFigs();
  figSel.innerHTML = '';
  for (const f of figs) {
    const op = document.createElement('option');
    op.value = f.name;
    const label = (RMU.FIG_LABELS && RMU.authorFigureLabel(f)) || f.type;
    op.textContent = `${f.name} · ${label}${f.type === 'text' ? ' · ' + String(f.text || '').slice(0, 8) : ''}`;
    figSel.appendChild(op);
  }
  if (prevFig && figs.some(f => f.name === prevFig)) figSel.value = prevFig;
  figSel.disabled = !figs.length;
  const prevColor = colorSel.value;
  colorSel.innerHTML = '<option value="">不变</option>';
  for (const c of RMU.COLORS) {
    const op = document.createElement('option');
    op.value = c.key;
    op.textContent = c.label || c.key;
    colorSel.appendChild(op);
  }
  if (prevColor && [...colorSel.options].some(o => o.value === prevColor)) colorSel.value = prevColor;
}
function addManualState() {
  const figSel = $('#manualFigure');
  const name = figSel && figSel.value;
  const fig = Model.curFigs().find(f => f.name === name);
  if (!fig) { toast('先选择一个目标图形', 'info'); return; }
  const text = ($('#manualText') && $('#manualText').value.trim()) || '';
  const color = ($('#manualColor') && $('#manualColor').value) || '';
  if (!text && !color) { toast('至少填写状态文本或颜色', 'info'); return; }
  const fields = (Model.s.project.cLogic && Model.s.project.cLogic.fields) || [];
  const auto = fields.find(f => f.target === name && !String(f.key || '').startsWith('manual_'));
  if (auto) { toast(`「${name}」已有自动状态字段「${auto.label}」，请直接使用`, 'info'); return; }
  const key = 'manual_' + name.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 14);
  let field = fields.find(f => f.key === key);
  const label = ($('#manualLabel') && $('#manualLabel').value.trim()) || (field && field.label) || (fig.label || fig.name);
  if (field && field.options.some(o => (o.text || '') === text && (o.color || '') === color)) {
    toast('这个状态已经存在', 'info'); return;
  }
  Model.pushHistory();
  if (!Model.s.project.cLogic) Model.s.project.cLogic = { fields: [] };
  if (!field) {
    field = { key, label: label.slice(0, 20), target: name, options: [] };
    Model.s.project.cLogic.fields.push(field);
  }
  const idx = field.options.length;
  field.options.push({ value: idx, text: text || undefined, color: color || undefined });
  const dyn = RMU.Dynamic.ensure(Model.s.project);
  const id = 'cimp_' + key.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 18);
  const steps = field.options.map((_, i) => i);
  let sig = dyn.signals.find(s => s.id === id);
  if (!sig) {
    sig = { id, name: 'C ' + field.label, min: 0, max: steps.length - 1, period: 4, wave: 'step', phase: 0, steps, unit: '' };
    dyn.signals.push(sig);
  } else {
    sig.name = 'C ' + field.label;
    sig.max = Math.max(0, steps.length - 1);
    sig.steps = steps;
  }
  const textMap = {}, colorMap = {};
  field.options.forEach((o, i) => {
    if (o.text) textMap[i] = o.text;
    if (o.color) colorMap[i] = o.color;
  });
  fig.dyn = { enabled: true, signal: id, effect: 'state', min: 0, max: steps.length - 1, decimals: 0, textMap, colorMap };
  dyn.overrides[id] = idx;
  if (fig.type === 'text' && text) fig.text = text;
  if (color) fig.color = color;
  if ($('#manualText')) $('#manualText').value = '';
  Model.scheduleSave();
  Model.emit({ meta: true, changed: true });
  renderCLogicBody();
  toast(`已添加「${field.label}」→ ${text || color}`, 'info');
}
function renderCLogicBody() {
  const box = $('#cLogicBody');
  if (!box) return;
  box.innerHTML = '';
  const fields = (Model.s.project.cLogic && Model.s.project.cLogic.fields) || [];
  $('#cLogicCount').textContent = `${fields.length} 项`;
  for (const field of fields) {
    const row = el('label', 'field');
    row.appendChild(el('span', null, field.label));
    const sel = document.createElement('select');
    sel.className = 'select';
    sel.style.flex = '1';
    const auto = document.createElement('option');
    auto.value = 'auto'; auto.textContent = '自动（播放轮播）';
    sel.appendChild(auto);
    field.options.forEach((o, i) => {
      const op = document.createElement('option');
      op.value = String(i);
      op.textContent = cLogicOptionLabel(o);
      sel.appendChild(op);
    });
    const sig = cLogicSignalId(field);
    const ov = (Model.s.project.dynamic.overrides || {})[sig];
    sel.value = typeof ov === 'number' && ov >= 0 && ov < field.options.length ? String(ov) : 'auto';
    sel.addEventListener('change', () => {
      Model.pushHistory();
      applyCLogicOption(field, sel.value === 'auto' ? null : Number(sel.value));
      toast(sel.value === 'auto' ? `「${field.label}」恢复自动` : `「${field.label}」→ ${sel.selectedOptions[0].textContent}`, 'info');
    });
    row.appendChild(sel);
    box.appendChild(row);
  }
  renderScenarioList();
  renderManualControls();
}
function openCLogicModal() {
  renderCLogicBody();
  openModal('#modalCLogic');
}
$('#scenarioSave')?.addEventListener('click', saveScenario);
$('#manualAdd')?.addEventListener('click', addManualState);
$('#scenarioName')?.addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); saveScenario(); }
});
$('#cLogicAutoAll')?.addEventListener('click', () => {
  Model.pushHistory();
  RMU.Dynamic.ensure(Model.s.project);
  const ovs = Object.assign({}, Model.s.project.dynamic.overrides || {});
  for (const f of (Model.s.project.cLogic.fields || [])) delete ovs[cLogicSignalId(f)];
  Model.s.project.dynamic.overrides = ovs;
  Model.scheduleSave();
  Model.emit({ meta: true, changed: true });
  renderCLogicBody();
  toast('全部 C 状态已恢复自动轮播', 'info');
});


/* ============ 组件分享 / 导入 ============ */
let shareDraft = null;
function shareSourceFigures() {
  if (shareDraft && Array.isArray(shareDraft.figs)) return shareDraft.figs;
  const selected = Model.s.selected.map(n => Model.getFigure(n)).filter(Boolean);
  return selected.length ? selected : Model.curFigs();
}
function shareDefaultName() {
  const figs = shareSourceFigures();
  if (figs.length === 1) {
    const f = figs[0];
    return f.label || f.name || '我的组件';
  }
  return '我的组件';
}
function suggestShareCategory(figs) {
  const found = new Set();
  for (const f of figs) {
    if (!f._preset) continue;
    const p = RMU.presetByTag(f._preset);
    if (p && p.group) found.add(p.group);
  }
  if (found.size === 1) {
    const g = [...found][0];
    if ((RMU.COMPONENT_CATEGORIES || []).includes(g)) return g;
  }
  return '趣味组件';
}
function fillShareCategories() {
  const sel = $('#shareCategory');
  if (!sel || sel.options.length) return;
  for (const g of RMU.COMPONENT_CATEGORIES || []) {
    const o = document.createElement('option');
    o.value = g; o.textContent = g;
    sel.appendChild(o);
  }
}
function openShareModal(prefill) {
  shareDraft = prefill || null;
  const figs = shareSourceFigures();
  if (!figs.length) { toast('当前帧为空，先绘制或插入组件', 'info'); return; }
  const meta = Model.s.project.meta || {};
  const d = shareDraft || {};
  fillShareCategories();
  $('#shareName').value = d.name || shareDefaultName();
  $('#shareCategory').value = d.category || suggestShareCategory(figs);
  $('#shareTeam').value = d.team || meta.teamName || '';
  $('#shareSource').value = d.source || meta.source || '';
  $('#shareDesc').value = d.desc || '';
  $('#shareCount').textContent = shareDraft
    ? `已解析 ${figs.length} 个图形；选择分类后保存到当前工程组件库。`
    : (Model.s.selected.length
      ? `将保存选中的 ${figs.length} 个图形（保留组件分组）。`
      : `未选中图形，将保存当前帧全部 ${figs.length} 个图形。`);
  openModal('#modalShare');
  setTimeout(() => $('#shareName').focus(), 60);
}
function makeShareComponent() {
  const name = $('#shareName').value.trim() || '我的组件';
  const team = $('#shareTeam').value.trim();
  const source = $('#shareSource').value.trim();
  const desc = $('#shareDesc').value.trim();
  const category = $('#shareCategory').value || '趣味组件';
  const figs = shareSourceFigures();
  if (!figs.length) throw new Error('没有可导出的图形');
  return RMU.buildComponentFile(name, figs, { category, team, source, desc });
}
function saveSharedPreset(comp) {
  const saved = Model.addProjectComponent({
    name: comp.name,
    category: comp.category,
    teamName: comp.team,
    source: comp.source,
    note: comp.desc,
    figs: comp.figs,
  });
  if (!saved) throw new Error('组件没有可用图形');
  renderPresets();
  return saved;
}
function closeShare() {
  shareDraft = null;
  closeModal('#modalShare');
}
$('#shareSave')?.addEventListener('click', () => {
  try {
    const comp = makeShareComponent();
    const saved = saveSharedPreset(comp);
    closeShare();
    toast(`组件「${saved.name}」已保存到当前工程「${saved.category}」分类`, 'info');
  } catch (e) { toast('保存组件失败: ' + (e && e.message || e), 'error'); }
});
$('#btnShareComponent')?.addEventListener('click', openShareModal);
$('#shareExport')?.addEventListener('click', () => {
  try {
    const comp = makeShareComponent();
    saveSharedPreset(comp);
    downloadText(JSON.stringify(comp, null, 2), RMU.componentFilename(comp.name), 'application/json');
    closeShare();
    toast(`组件「${comp.name}」已保存到工程「${comp.category}」分类，并下载文件`, 'info');
  } catch (e) { toast('导出组件失败: ' + (e && e.message || e), 'error'); }
});
$('#shareCopy')?.addEventListener('click', async () => {
  try {
    const comp = makeShareComponent();
    await navigator.clipboard.writeText(JSON.stringify(comp, null, 2));
    saveSharedPreset(comp);
    toast(`组件「${comp.name}」已保存到工程「${comp.category}」分类，JSON 已复制`, 'info');
  } catch (e) { toast('复制失败: ' + (e && e.message || e), 'error'); }
});
$('#modalShare')?.addEventListener('click', e => { if (e.target.closest('[data-close]')) shareDraft = null; });
$('#btnImportComponent')?.addEventListener('click', () => $('#componentFile').click());
$('#componentFile')?.addEventListener('change', async e => {
  const files = [...(e.target.files || [])];
  if (!files.length) return;
  e.target.value = '';
  try {
    const cFiles = files.filter(f => /\.(c|h)$/i.test(f.name));
    const elfFiles = files.filter(f => /\.(elf|axf|out)$/i.test(f.name));
    let comp;
    if (elfFiles.length) {
      if (files.length !== 1) throw new Error('ELF / AXF 固件请单独导入');
      const p = RMU.importElf(await readFileBuffer(elfFiles[0]), elfFiles[0].name);
      const info = p._importInfo || {};
      comp = {
        name: elfFiles[0].name.replace(/\.(elf|axf|out)$/i, ''),
        figs: p.frames.default,
        source: elfFiles[0].name,
        desc: `ELF 提取 · ${info.mode || ''}`,
        warnings: info.warnings || [],
      };
      const warn = comp.warnings.length ? `；${comp.warnings[0]}` : '';
      toast(`已从 ELF 提取 ${comp.figs.length} 个图形${warn}`, warn ? 'error' : 'info');
    } else if (cFiles.length) {
      if (cFiles.length !== files.length) throw new Error('C 代码导入请只选择 .c / .h 文件');
      const ordered = [...cFiles.filter(f => /\.h$/i.test(f.name)), ...cFiles.filter(f => /\.c$/i.test(f.name))];
      const texts = await Promise.all(ordered.map(readFileText));
      comp = RMU.importCComponent(texts.join('\n'), files.length === 1 ? files[0].name : 'C 导入组件');
      const warn = comp.warnings && comp.warnings.length ? `；${comp.warnings[0]}` : '';
      toast(`已从 C 代码解析 ${comp.figs.length} 个图形${warn}`, warn ? 'error' : 'info');
    } else {
      if (files.length !== 1) throw new Error('组件 JSON 只能单个导入');
      const obj = JSON.parse(await readFileText(files[0]));
      comp = RMU.parseComponent(obj);
    }
    openShareModal(comp);
  } catch (err) {
    toast('导入组件失败: ' + (err && err.message || err), 'error');
  }
});

$('#robotIdBtn')?.addEventListener('click', e => {
  e.stopPropagation();
  const menu = $('#robotIdMenu');
  if (menu && menu.hidden) openRobotMenu(true); else closeRobotMenu();
});
$('#robotIdBtn')?.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    openRobotMenu(true);
  } else if (e.key === 'Escape') closeRobotMenu();
});
$('#robotIdMenu')?.addEventListener('keydown', e => {
  const opts = [...document.querySelectorAll('#robotIdMenu .robot-id-option')];
  const i = opts.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); (opts[i + 1] || opts[0]).focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); (opts[i - 1] || opts[opts.length - 1]).focus(); }
  else if (e.key === 'Escape') { e.preventDefault(); closeRobotMenu(true); }
  else if (e.key === 'Tab') closeRobotMenu();
});
document.addEventListener('click', e => {
  if (!e.target.closest('#robotPicker')) closeRobotMenu();
});

/* ============ 工具 ============ */
function renderTools() {
  let inMenu = false;
  for (const button of toolButtons) {
    const active = button.dataset.tool === Model.s.tool;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
    if (active && button.closest('#studioMoreTools')) inMenu = true;
  }
  $('#studioMoreTools').toggleAttribute('data-active-tool', inMenu);
}
const toolButtons = $$('#leftDraw .tool-btn[data-tool], #studioDock .tool-btn[data-tool]');
for (const button of toolButtons) {
  button.addEventListener('click', () => {
    setTool(button.dataset.tool);
    if (button.closest('#studioMoreTools')) $('#studioMoreTools').open = false;
  });
}
function setTool(t) {
  Model.s.tool = t;
  View.setTool(t);
  renderTools();
}

/* ============ 选中变换: 旋转 / 翻转 ============ */
function transformSelection(op, label) {
  if (!Model.s.selected.length) { toast('先选中一个图形或组件', 'info'); return; }
  const res = Model.transformSelected(op);
  if (!res || !res.ok) return;
  if (res.warnings && res.warnings.length) toast(res.warnings[0], 'warn');
  else toast(`${label} · ${res.count} 个图形`, 'info');
}
function renderDrawColors() {
  const box = $('#drawColors');
  if (!box) return;
  box.innerHTML = '';
  const cur = View.currentColor || 'main';
  for (const c of RMU.COLORS) {
    const b = el('button', 'draw-swatch' + (cur === c.key ? ' active' : ''));
    b.type = 'button';
    b.title = c.label;
    b.dataset.color = c.key;
    if (c.key === 'main') b.innerHTML = '<i></i><i></i>';
    else b.style.background = c.rgb;
    b.addEventListener('click', () => {
      View.currentColor = c.key;
      renderDrawColors();
    });
    box.appendChild(b);
  }
  const custom = el('input', 'draw-custom');
  custom.type = 'color';
  custom.title = '自定义颜色（导出时映射到最近协议色）';
  custom.value = cur[0] === '#' ? cur : '#FF5A36';
  custom.addEventListener('input', () => {
    View.currentColor = custom.value;
    renderDrawColors();
  });
  box.appendChild(custom);
}
function initDrawControls() {
  View.currentColor = View.currentColor || 'main';
  View.currentWidth = View.currentWidth || 3;
  renderDrawColors();
  const w = $('#drawWidth');
  if (w) {
    w.value = View.currentWidth;
    $('#drawWidthVal').textContent = String(View.currentWidth);
    w.addEventListener('input', () => {
      View.currentWidth = Math.max(1, Math.min(30, +w.value || 3));
      $('#drawWidthVal').textContent = String(View.currentWidth);
    });
  }
  View.onColorPick = c => { View.currentColor = c; renderDrawColors(); };
}

/* ============ 预设 ============ */
function allPresetGroups() {
  const built = RMU.presetGroups();
  const groups = {};
  /* 战队预设分类常驻，便于分享时直接放入 */
  groups['战队预设'] = built['战队预设'] ? built['战队预设'].slice() : [];
  /* 战队整机/串口联动置顶, 其余内置分组保持原顺序 */
  for (const k of ['战队整机', '串口联动']) if (built[k]) groups[k] = built[k].slice();
  for (const k of Object.keys(built)) {
    if (groups[k]) continue;
    groups[k] = built[k].slice();
  }
  const projectComps = Array.isArray(Model.s.project.components) ? Model.s.project.components : [];
  for (const c of projectComps) {
    const teamName = String(c.teamName || '').trim();
    const g = (RMU.normalizeComponentCategory && RMU.normalizeComponentCategory(c.category)) || '趣味组件';
    const p = {
      id: 'project:' + c.name,
      name: c.name,
      group: g,
      desc: c.note || '当前工程组件库',
      origin: teamName ? 'team' : 'custom',
      team: teamName,
      source: c.source || '',
      params: [],
      build: () => JSON.parse(JSON.stringify(c.figs)),
      _project: true,
    };
    (groups[g] = groups[g] || []).push(p);
  }
  const shared = RMU.sharedComponents || [];
  for (const p of shared) {
    const g = p.group || '共享组件';
    (groups[g] = groups[g] || []).push(p);
  }
  const customs = RMU.customPresets.list();
  for (const c of customs) {
    const meta = c.meta || {};
    const teamName = String(meta.teamName || '').trim();
    const g = (RMU.normalizeComponentCategory && RMU.normalizeComponentCategory(meta.category)) || '趣味组件';
    const p = {
      id: 'custom:' + c.name,
      name: c.name,
      group: g,
      desc: meta.note || '用户保存的图形组',
      origin: teamName ? 'team' : 'custom',
      team: teamName,
      source: meta.source || (teamName ? '来自趣味组件署名' : ''),
      params: [],
      build: () => JSON.parse(JSON.stringify(c.figs)),
      _custom: true,
    };
    (groups[g] = groups[g] || []).push(p);
  }
  return groups;
}

function renderPresets() {
  const box = $('#presetList');
  box.innerHTML = '';
  const groups = allPresetGroups();
  const query = $('#componentSearch').value.trim().toLocaleLowerCase();
  let count = 0;
  let opened = false;
  for (const [g, members] of Object.entries(groups)) {
    const matches = members.filter(preset => !query || [g, preset.name, preset.desc, preset.team].some(value =>
      String(value || '').toLocaleLowerCase().includes(query)));
    if (!matches.length) continue;
    count += matches.length;
    const det = document.createElement('details');
    det.className = 'preset-group';
    if (!opened || query) { det.open = true; opened = true; }
    const sum = el('summary', 'preset-group-title', `<span>${g}</span><i>${matches.length}</i>`);
    det.appendChild(sum);
    matches.forEach(p => {
      const item = el('button', 'preset-item');
      item.type = 'button';
      const o = p.origin;
      let tag, oDesc;
      if (o === 'cr') { tag = '<em class="tag-cr">CR</em>'; oDesc = '金陵科技学院CR战队 原创'; }
      else if (o === 'official') { tag = '<em class="tag-off">官方</em>'; oDesc = '官方形态(客户端原生 UI / 协议示例)'; }
      else if (o === 'team') { tag = `<em class="tag-team" title="${esc(p.team || '战队同款')}">${esc(p.teamShort || p.team || '战队同款')}</em>`; oDesc = p.source || '战队开源工程复刻'; }
      else if (o === 'shared') { tag = '<em class="tag-shared">共享</em>'; oDesc = [p.team, p.source, p.desc].filter(Boolean).join(' · ') || '共享组件库'; }
      else if (o === 'custom') { tag = '<em class="tag-com">趣味</em>'; oDesc = '用户保存的图形组'; }
      else { tag = '<em class="tag-com">通用</em>'; oDesc = '社区通用形态'; }
      item.title = `【${oDesc}】${p.desc}` + (p._custom ? ' · 右键删除' : '');
      /* 名字在上, 组件样子在下 */
      item.innerHTML = `<b>${tag}<span class="preset-name">${esc(p.name)}</span></b><span class="thumb-wrap"><canvas class="preset-thumb" width="216" height="66"></canvas></span>`;
      item.addEventListener('click', () => openPresetModal(p));
      if (p._project || p._custom) {
        item.addEventListener('contextmenu', async e => {
          e.preventDefault();
          const where = p._project ? '当前工程组件库' : '趣味组件';
          if (await confirmBox(`从${where}删除「${p.name}」?`)) {
            if (p._project) Model.removeProjectComponent(p.name); else RMU.customPresets.remove(p.name);
            renderPresets();
          }
        });
      }
      det.appendChild(item);
      requestAnimationFrame(() => renderPresetThumb(item.querySelector('canvas'), p));
    });
    box.appendChild(det);
  }
  $('#presetCount').textContent = String(count);
  if (!count) box.appendChild(el('p', 'tree-empty', '没有匹配的组件。'));
}
$('#componentSearch').addEventListener('input', renderPresets);
let presetModalCtx = null;
function openPresetModal(p) {
  presetModalCtx = { preset: p, params: {} };
  /* 复用确认框改造成“参数 + 说明”表单: 动态构建 */
  const modal = $('#modalConfirm');
  const dialog = modal.querySelector('.modal');
  const body = modal.querySelector('.modal-body');
  dialog.classList.toggle('modal-team', !!p.analysis);
  body.innerHTML = '';
  const title = el('p', 'confirm-text', p.analysis ? p.name : `${p.name} — 参数`);
  body.appendChild(title);
  if (!p.analysis && (p.desc || (p.origin === 'shared' && (p.team || p.source)))) {
    if (p.origin === 'shared') {
      const meta = el('div', 'team-preset-meta');
      if (p.team) meta.appendChild(el('span', 'team-preset-team', esc(p.team)));
      if (p.source) meta.appendChild(el('span', 'team-preset-source', esc(p.source)));
      body.appendChild(meta);
    }
    if (p.desc) body.appendChild(el('p', 'team-preset-desc', esc(p.desc)));
  }
  if (p.analysis) {
    const meta = el('div', 'team-preset-meta');
    if (p.team) meta.appendChild(el('span', 'team-preset-team', esc(p.team)));
    if (p.source) meta.appendChild(el('span', 'team-preset-source', esc(p.source)));
    body.appendChild(meta);
    body.appendChild(el('p', 'team-preset-desc', esc(p.desc)));
    const box = el('div', 'preset-analysis');
    for (const sec of p.analysis) {
      const section = el('section');
      section.appendChild(el('h4', null, esc(sec.title)));
      const ul = el('ul');
      for (const item of sec.items) ul.appendChild(el('li', null, esc(item)));
      section.appendChild(ul);
      box.appendChild(section);
    }
    body.appendChild(box);
    body.appendChild(el('p', 'preset-apply-hint', `将插入当前帧（现有 ${Model.curFigs().length} 个图形），可用 Ctrl+Z 撤销。`));
  }
  for (const f of p.params) {
    const row = el('div', 'field');
    const label = el('span', null, f.label);
    row.appendChild(label);
    let input;
    if (f.type === 'color') {
      input = colorSelect(f.def);
    } else if (f.type === 'bool') {
      input = el('input');
      input.type = 'checkbox';
      input.checked = f.def;
      input.style.accentColor = 'var(--accent)';
    } else if (f.type === 'text') {
      input = el('input');
      input.type = 'text';
      input.value = f.def;
      input.style.flex = '1';
      input.style.cssText += 'height:26px;background:var(--bg-panel-2);border:1px solid var(--line);border-radius:4px;color:var(--text-hi);padding:0 7px;';
    } else {
      input = el('input');
      input.type = 'number';
      input.value = f.def;
      if (f.min !== undefined) input.min = f.min;
      if (f.max !== undefined) input.max = f.max;
      input.style.flex = '1';
      input.style.cssText += 'height:26px;background:var(--bg-panel-2);border:1px solid var(--line);border-radius:4px;color:var(--text-hi);padding:0 7px;';
    }
    input.dataset.key = f.key;
    input.setAttribute('aria-label', f.label);
    input.addEventListener('keydown', ev => {
      if (ev.key === 'Enter') { ev.preventDefault(); ok.click(); }
      if (ev.key === 'Escape') closeModal('#modalConfirm');
    });
    row.appendChild(input);
    body.appendChild(row);
  }
  const actions = el('div', 'modal-actions');
  const cancel = el('button', 'btn', '取消');
  cancel.addEventListener('click', () => closeModal('#modalConfirm'));
  const ok = el('button', 'btn btn-primary', p.applyLabel || (p.analysis ? '套用整套' : '插入'));
  ok.addEventListener('click', () => {
    const params = {};
    body.querySelectorAll('[data-key]').forEach(inp => {
      params[inp.dataset.key] = inp.type === 'checkbox' ? inp.checked : (inp.type === 'number' ? +inp.value : inp.value);
    });
    closeModal('#modalConfirm');
    const figs = p.build(params);
    Model.insertFigures(figs);
    if (p.signals && RMU.Dynamic) {
      RMU.Dynamic.merge(Model.s.project, p.signals);
      Model.scheduleSave();
      Model.emit({ meta: true });
    }
    if (p.selectRole) {
      const target = figs.find(f => f._role === p.selectRole);
      if (target && target.name) Model.select([target.name]);
    }
    toast(p.analysis
      ? `已套用「${p.name}」${figs.length} 个对象 · 按功能分组，Ctrl+Z 可撤销`
      : `已插入「${p.name}」(${figs.length} 个图形)`);
  });
  actions.appendChild(cancel); actions.appendChild(ok);
  body.appendChild(actions);
  openModal('#modalConfirm');
  if (p.analysis) {
    body.tabIndex = -1;
    body.focus({ preventScroll: true });
    body.scrollTop = 0;
    const analysis = body.querySelector('.preset-analysis');
    if (analysis) analysis.scrollTop = 0;
  }
}
function colorSelect(def) {
  const sel = document.createElement('select');
  sel.className = 'select';
  sel.style.flex = '1';
  for (const c of RMU.COLORS) {
    const o = document.createElement('option');
    o.value = c.key;
    o.textContent = c.label;
    sel.appendChild(o);
  }
  sel.value = def || 'main';
  return sel;
}

/* ============ 属性面板 ============ */
const PROP_FIELDS = {
  line:   [ ['x','起点 X'], ['y','起点 Y'], ['x2','终点 X'], ['y2','终点 Y'], ['width','线宽'] ],
  rect:   [ ['x','X'], ['y','Y'], ['x2','宽→X2'], ['y2','高→Y2'], ['width','线宽'] ],
  round:  [ ['x','圆心 X'], ['y','圆心 Y'], ['r','半径'], ['width','线宽'] ],
  ellipse:[ ['x','圆心 X'], ['y','圆心 Y'], ['rx','长轴 RX'], ['ry','短轴 RY'], ['width','线宽'] ],
  arc:    [ ['x','圆心 X'], ['y','圆心 Y'], ['rx','长轴 RX'], ['ry','短轴 RY'], ['a0','起始角'], ['a1','终止角'], ['width','线宽'] ],
  text:   [ ['x','X'], ['y','Y'], ['fontSize','字号'], ['width','线宽(字号/10)'] ],
  int:    [ ['x','X'], ['y','Y'], ['fontSize','字号'], ['value','数值'], ['width','线宽'] ],
  float:  [ ['x','X'], ['y','Y'], ['fontSize','字号'], ['value','数值(3位小数)'], ['width','线宽'] ],
};
let propSessionUndoPushed = false;

function rebuildPropPanel() {
  const panel = $('#propPanel');
  const sel = Model.s.selected;
  /* 是否整组选中(组件级) */
  const groups = {};
  for (const n of sel) {
    const f = Model.getFigure(n);
    if (f && f._group) (groups[f._group] = groups[f._group] || []).push(f);
  }
  const groupSelected = Object.values(groups).some(g => g.length > 1);
  if (sel.length !== 1) {
    $('#propTarget').textContent = sel.length ? `${sel.length} 个图形${groupSelected ? '(整组)' : ''}` : '未选中';
    panel.innerHTML = sel.length
      ? `<div class="prop-actions">
           <button class="btn btn-sm" id="ppGroup">编组</button>
           <button class="btn btn-sm" id="ppUngroup">解组</button>
           <button class="btn btn-sm" id="ppDup">复制副本</button>
           <button class="btn btn-sm btn-danger" id="ppDel">删除</button>
         </div>
         <div class="prop-section"><span class="panel-sub">颜色(应用到全部)</span><div class="color-swatches" id="ppColors"></div></div>
         ${groupSelected ? '<p class="prop-placeholder">已选中整个组件。双击其中元素可单独编辑。</p>' : '<p class="prop-placeholder">选中单个图形可编辑精确坐标。</p>'}`
      : '<p class="prop-placeholder">选中图形后在此编辑协议字段。<br>拖拽画布手柄可实时调整端点 / 半径 / 角度。</p>';
    if (sel.length) {
      $('#ppGroup').addEventListener('click', () => Model.groupSelected(true));
      $('#ppUngroup').addEventListener('click', () => Model.groupSelected(false));
      $('#ppDup').addEventListener('click', () => Model.duplicateSelected());
      $('#ppDel').addEventListener('click', () => Model.removeFigures(Model.s.selected));
      buildSwatches($('#ppColors'), () => Model.getFigure(sel[0]) && Model.getFigure(sel[0]).color, key => {
        Model.pushHistory();
        for (const n of sel) Model.updateFigure(n, { color: key });
      });
    }
    return;
  }
  const f = Model.getFigure(sel[0]);
  if (!f) { panel.innerHTML = ''; return; }
  $('#propTarget').textContent = `${f.name} · ${RMU.authorFigureLabel(f)}${f.label && f.label !== f.name ? ' · ' + f.label : ''}`;
  panel.innerHTML = '';
  propSessionUndoPushed = false;

  if (f.label && f.label !== f.name) {
    const row = el('div', 'pfield');
    row.appendChild(el('span', null, '原始名'));
    const v = el('span', 'prop-readonly', esc(f.label));
    v.title = f.label;
    row.appendChild(v);
    panel.appendChild(row);
  }
  if (f.group) {
    const row = el('div', 'pfield');
    row.appendChild(el('span', null, 'NUAA 分组'));
    const v = el('span', 'prop-readonly', esc(f.group));
    v.title = f.group;
    row.appendChild(v);
    panel.appendChild(row);
  }
  if (f.note) panel.appendChild(el('p', 'prop-note', esc(f.note)));
  const stacking = el('div', 'prop-actions');
  for (const [direction, label] of [['front','置于层顶'], ['back','置于层底']]) {
    const button = el('button', 'btn btn-sm', label);
    button.type = 'button';
    button.addEventListener('click', () => Model.moveInLayer([f.name], direction));
    stacking.appendChild(button);
  }
  panel.appendChild(stacking);
  panel.appendChild(numField('显示名称', f.label || '', 'text', 48, v => commitProp(f.name, 'label', v), 'label'));
  if (RMU.Dynamic) panel.appendChild(buildDynSection(f));
  panel.appendChild(numField('名称(3字节 ASCII)', f.name, 'text', 3, v => commitProp(f.name, 'name', v), 'name'));

  /* 运行行为：静态(只发一次) / 动态(按名 CHANGE) */
  {
    const row = el('div', 'pfield');
    row.appendChild(el('span', null, '运行行为'));
    const pick = el('select');
    pick.dataset.propField = 'role';
    pick.innerHTML = '<option value="static">静态 · 使用设计值</option>'
      + '<option value="dynamic">动态 · 由信号更新</option>';
    pick.value = RMU.figureRole(f);
    pick.addEventListener('change', () => commitProp(f.name, 'role', pick.value));
    row.appendChild(pick);
    panel.appendChild(row);
  }

  panel.appendChild(numField('图层 (0~9)', f.layer, 'number', 0, v => commitProp(f.name, 'layer', Math.max(0, Math.min(9, v|0))), 'layer'));
  if (f.type === 'float') {
    panel.appendChild(numField('小数位数 (0~3)', f.decimals === undefined ? RMU.DEFAULT_DECIMALS : f.decimals, 'number', 1,
      v => commitProp(f.name, 'decimals', Math.max(0, Math.min(3, v | 0))), 'decimals'));
  }

  const fields = PROP_FIELDS[f.type] || [];
  for (const [key, label] of fields) {
    panel.appendChild(numField(label, f[key], key === 'value' && f.type !== 'int' ? 'float' : 'number', key === 'a0' || key === 'a1' ? 0 : null, v => {
      let vv = v;
      if (key === 'x' || key === 'y' || key === 'x2' || key === 'y2' || key === 'r' || key === 'rx' || key === 'ry') vv = Math.max(0, Math.min(key === 'r' ? L.radiusMax : L.coordMax, v|0));
      if (key === 'width') vv = Math.max(1, Math.min(L.widthMax, v|0));
      if (key === 'fontSize') vv = Math.max(1, Math.min(L.fontSizeMax, v|0));
      if (key === 'a0' || key === 'a1') vv = ((v|0) % 360 + 360) % 360;
      commitProp(f.name, key, vv);
    }, key));
  }

  if (f.type === 'text') {
    const input = el('input');
    input.type = 'text';
    input.maxLength = L.textMax;
    input.value = f.text || '';
    input.dataset.propField = 'text';
    input.addEventListener('focus', () => { propSessionUndoPushed = false; });
    input.addEventListener('change', () => commitProp(f.name, 'text', input.value));
    panel.appendChild(pwrap('内容 (≤30 字节 ASCII)', input, 'text'));
    panel.appendChild(numField('定宽 (字符, 0=不定宽)', f.padTo || 0, 'number', 2,
      v => commitProp(f.name, 'padTo', Math.max(0, Math.min(L.textMax, v | 0))), 'padTo'));
    if (RMU.figureRole(f) === 'dynamic') {
      panel.appendChild(el('p', 'prop-placeholder', '定宽文字会补空格。联调可选择旧客户端的 CHANGE 行为进行对照。'));
    }
  }

  const sec = el('div', 'prop-section');
  sec.appendChild(el('span', 'panel-sub', '颜色(协议枚举)'));
  const sw = el('div', 'color-swatches');
  buildSwatches(sw, () => f.color, key => commitProp(f.name, 'color', key));
  sec.appendChild(sw);
  panel.appendChild(sec);

  const ops = el('div', 'prop-actions');
  const dup = el('button', 'btn btn-sm', '复制副本');
  dup.addEventListener('click', () => Model.duplicateSelected());
  const del = el('button', 'btn btn-sm btn-danger', '删除');
  del.addEventListener('click', () => Model.removeFigures([f.name]));
  ops.appendChild(dup); ops.appendChild(del);
  panel.appendChild(ops);

  if (f.type === 'arc') {
    panel.appendChild(el('p', 'prop-placeholder', '角度约定: 0° 在 12 点钟方向, 顺时针增加。可用画布手柄直接拖拽两端。'));
  }
}
function mapToText(map) {
  if (!map || typeof map !== 'object') return '';
  return Object.keys(map).map(k => `${k}:${map[k]}`).join(', ');
}
function parseMapText(text) {
  const out = {};
  for (const part of String(text || '').split(',')) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k && v) out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}
function defaultDynFor(f) {
  const dyn = RMU.Dynamic.ensure(Model.s.project);
  const sig = dyn.signals[0];
  const effect = f.type === 'text' ? 'text' : f.type === 'round' ? 'r' : (f.type === 'line' || f.type === 'rect') ? 'x2' : 'x';
  const base = RMU.Dynamic.baseValue(f, effect);
  return {
    enabled: false,
    signal: sig ? sig.id : '',
    effect,
    min: base,
    max: base + 100,
    decimals: 0,
    colors: ['green', 'yellow', 'orange'],
  };
}
function buildDynSection(f) {
  const sigs = RMU.Dynamic.ensure(Model.s.project).signals;
  const d = RMU.Dynamic.normalizeDyn(f, Model.s.project) || defaultDynFor(f);
  const details = el('details', 'prop-section dyn-section');
  details.open = true;
  const cgDynamic = f.type === 'int' || f.type === 'float' || d.enabled;
  const sum = el('summary', 'dyn-summary', `动态绑定 <span class="panel-sub">${d.enabled ? 'ON' : 'OFF'}</span> <span class="panel-sub dyn-cg" title="混合 C 代码: 动态对象在 update 变化时发送; 静态对象只在 init/remove 发送">C:${cgDynamic ? '动态' : '静态'}</span>`);
  details.appendChild(sum);
  const update = patch => {
    const next = Object.assign({}, f.dyn || d, patch);
    Model.pushHistory();
    Model.updateFigure(f.name, { dyn: next });
  };
  const checkWrap = el('label', 'field field-check');
  const cb = el('input');
  cb.type = 'checkbox';
  cb.checked = !!d.enabled;
  cb.addEventListener('change', () => update({ enabled: cb.checked }));
  checkWrap.appendChild(cb);
  checkWrap.appendChild(document.createTextNode(' 启用信号驱动'));
  details.appendChild(checkWrap);

  const sigRow = el('div', 'field');
  sigRow.appendChild(el('span', null, '信号'));
  const sigSel = el('select', 'select');
  if (!sigs.some(s => s.id === d.signal)) {
    const missing = new Option(d.signal ? `信号缺失 · ${d.signal}` : '选择信号…', d.signal);
    missing.disabled = true;
    sigSel.appendChild(missing);
  }
  for (const s of sigs) {
    const o = document.createElement('option');
    o.value = s.id;
    o.textContent = `${s.name} (${s.min}~${s.max}${s.unit || ''})`;
    sigSel.appendChild(o);
  }
  sigSel.value = d.signal;
  sigSel.addEventListener('change', () => update({ signal: sigSel.value }));
  sigRow.appendChild(sigSel);
  const quick = el('button', 'btn btn-sm', '+ 开关');
  quick.type = 'button';
  quick.title = '新建一个 0/1 开关信号并绑定当前图形';
  quick.addEventListener('click', () => {
    const dyn = RMU.Dynamic.ensure(Model.s.project);
    if (dyn.signals.length >= 16) { toast('信号已达 16 个上限，请先在动态逻辑中删除不用的信号', 'error'); return; }
    const n = dyn.signals.filter(x => /^switch_/.test(x.id)).length + 1;
    const id = 'switch_' + Date.now().toString(36);
    const sig = RMU.Dynamic.normalize({ signals: [{ id, name: '开关 ' + n, min: 0, max: 1, period: 4, wave: 'step', steps: [0, 1], unit: '' }] }).signals[0];
    Model.pushHistory();
    dyn.signals.push(sig);
    const next = {
      enabled: true, signal: id, effect: 'state', min: 0, max: 1, decimals: 0,
      colorMap: { 0: 'main', 1: 'green' },
      textMap: f.type === 'text' ? { 0: 'OFF', 1: 'ON' } : undefined,
    };
    Model.updateFigure(f.name, { dyn: next });
    Model.scheduleSave();
  });
  sigRow.appendChild(quick);
  details.appendChild(sigRow);

  const effRow = el('div', 'field');
  effRow.appendChild(el('span', null, '效果'));
  const effSel = el('select', 'select');
  for (const e of RMU.Dynamic.EFFECTS) {
    const o = document.createElement('option');
    o.value = e.key;
    o.textContent = e.label;
    effSel.appendChild(o);
  }
  effSel.value = d.effect;
  effSel.addEventListener('change', () => {
    const patch = { effect: effSel.value };
    if (effSel.value === 'state') {
      if (!d.colorMap) patch.colorMap = { 0: 'main', 1: 'green' };
      if (f.type === 'text' && !d.textMap) patch.textMap = { 0: 'OFF', 1: 'ON' };
    }
    update(patch);
  });
  effRow.appendChild(effSel);
  details.appendChild(effRow);

  if (d.effect === 'text' || (d.effect === 'state' && f.type === 'text')) {
    const mapRow = el('div', 'field');
    mapRow.appendChild(el('span', null, '状态文本'));
    const mapIn = el('input');
    mapIn.type = 'text';
    mapIn.value = mapToText(d.textMap);
    mapIn.placeholder = '0:OFF, 1:ON, 2:AUTO';
    mapIn.title = '按信号值匹配文本（值:文本，逗号分隔）';
    mapIn.addEventListener('change', () => update({ textMap: parseMapText(mapIn.value) }));
    mapRow.appendChild(mapIn);
    details.appendChild(mapRow);
  }
  if (d.effect === 'text' || d.effect === 'state' || d.effect === 'color') {
    const cRow = el('div', 'field');
    cRow.appendChild(el('span', null, '状态颜色'));
    const cIn = el('input');
    cIn.type = 'text';
    cIn.value = mapToText(d.colorMap);
    cIn.placeholder = '0:white, 1:green';
    cIn.title = '按信号值匹配协议颜色（值:颜色，逗号分隔）';
    cIn.addEventListener('change', () => update({ colorMap: parseMapText(cIn.value) }));
    cRow.appendChild(cIn);
    details.appendChild(cRow);
  }

  const range = el('div', 'field');
  range.appendChild(el('span', null, '最小/最大'));
  const minIn = el('input');
  minIn.type = 'number'; minIn.value = d.min; minIn.title = '效果最小值';
  const maxIn = el('input');
  maxIn.type = 'number'; maxIn.value = d.max; maxIn.title = '效果最大值';
  minIn.addEventListener('change', () => update({ min: +minIn.value }));
  maxIn.addEventListener('change', () => update({ max: +maxIn.value }));
  range.append(minIn, maxIn);
  details.appendChild(range);

  if (d.effect === 'state') {
    const cmap = d.colorMap || {};
    const signal = sigs.find(s => s.id === d.signal) || null;
    /* 档位信号的步值决定可固定哪些状态：小陀螺 0/1/2、发射档 0..3 ……
     * 不再写死成「关/开」，否则三档信号永远选不到第三档。 */
    const steps = signal && Array.isArray(signal.steps) && signal.steps.length ? signal.steps : [d.min, d.max];
    const colorSuffix = val => {
      const key = cmap[String(val)];
      if (!key) return '';
      if (key === 'main') return ' / 己方';
      const c = RMU.COLORS.find(x => x.key === key);
      return ' / ' + (c ? c.label.replace('色', '') : key);
    };
    const stateLabel = val => {
      const key = String(val);
      if (signal && signal.stepLabels && Object.hasOwn(signal.stepLabels, key)) return signal.stepLabels[key];
      if (d.textMap && Object.hasOwn(d.textMap, key) && d.textMap[key]) return d.textMap[key];
      if (val === 0) return '关';
      if (val === 1) return '开';
      return '值 ' + val;
    };
    const stateRow = el('div', 'field state-row');
    stateRow.appendChild(el('span', null, '状态'));
    const stateBtns = el('div', 'state-btns');
    const buttons = [];
    const current = () => {
      const ov = Model.s.project.dynamic && Model.s.project.dynamic.overrides;
      if (!ov || !Object.prototype.hasOwnProperty.call(ov, d.signal)) return null;
      const v = Number(ov[d.signal]);
      return Number.isFinite(v) ? v : null;
    };
    const paint = () => {
      const cur = current();
      const at = cur === null ? -1 : steps.indexOf(cur);
      for (const [index, button] of buttons.entries()) {
        const active = index === at;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', String(active));
      }
      follow.classList.toggle('active', cur === null);
      follow.setAttribute('aria-pressed', String(cur === null));
      const legend = steps.map(value => `${value} → ${stateLabel(value)}`).join('，');
      if (cur === null) status.textContent = `自动：播放时按步值循环切换（${legend}）`;
      else status.textContent = `固定：${at >= 0 ? stateLabel(cur) : '值 ' + cur}，所有绑定此信号的图形同步`;
    };
    const setState = val => {
      RMU.Dynamic.ensure(Model.s.project);
      Model.pushHistory();
      Model.s.project.dynamic.overrides = Object.assign({}, Model.s.project.dynamic.overrides || {}, { [d.signal]: val });
      Model.scheduleSave();
      Model.emit({ meta: true });
      paint();
      toast('状态已固定为 ' + stateLabel(val) + '，按播放查看', 'info');
    };
    const clearState = () => {
      RMU.Dynamic.ensure(Model.s.project);
      const ov = Object.assign({}, Model.s.project.dynamic.overrides || {});
      if (!Object.prototype.hasOwnProperty.call(ov, d.signal)) return;
      Model.pushHistory();
      delete ov[d.signal];
      Model.s.project.dynamic.overrides = ov;
      Model.scheduleSave();
      Model.emit({ meta: true });
      paint();
      toast('已恢复自动切换，播放时按步值轮换', 'info');
    };
    for (const value of steps.slice(0, 16)) {
      const button = el('button', 'btn btn-sm btn-toggle', stateLabel(value) + colorSuffix(value));
      button.type = 'button';
      button.title = `固定为 ${stateLabel(value)}（信号值 ${value}）`;
      button.addEventListener('click', () => setState(value));
      buttons.push(button);
    }
    const follow = el('button', 'btn btn-sm btn-toggle', '自动');
    follow.type = 'button';
    follow.title = '跟随信号：清除固定值，播放时按步值自动切换';
    follow.addEventListener('click', clearState);
    const status = el('p', 'prop-placeholder state-now');
    stateBtns.append(...buttons, follow);
    stateRow.appendChild(stateBtns);
    details.appendChild(stateRow);
    details.appendChild(status);
    paint();
  }

  const hint = el('p', 'prop-placeholder dyn-hint', d.effect === 'state'
    ? '按信号值切换颜色（文本图形同时切换文本）；main = 己方色，实际颜色由客户端决定；也可在颜色映射里改成固定协议色。'
    : d.effect === 'text'
      ? '文本效果按信号实时数值显示；最小/最大不参与文本格式化。'
      : d.effect === 'color'
        ? '颜色按信号低/中/高三档切换（绿/黄/红）。'
        : '播放时把该属性从最小值连续映射到最大值。');
  details.appendChild(hint);
  const btn = el('button', 'btn btn-sm', '编辑项目动态逻辑…');
  btn.type = 'button';
  btn.addEventListener('click', openLogicModal);
  details.appendChild(btn);
  return details;
}
function pwrap(label, input, kind) {
  const row = el('div', 'pfield' + (kind === 'text' ? ' pfield-text' : ''));
  row.appendChild(el('span', null, label));
  row.appendChild(input);
  return row;
}
function commitProp(name, key, value) {
  if (!propSessionUndoPushed) { Model.pushHistory(); propSessionUndoPushed = true; }
  Model.updateFigure(name, { [key]: value });
  if (key === 'name') { Model.select([value]); propSessionUndoPushed = false; }
}
function numField(label, value, type, maxLen, onCommit, key) {
  const row = el('div', 'pfield');
  row.appendChild(el('span', null, label));
  const input = el('input');
  input.type = type === 'float' ? 'number' : type;
  if (key) input.dataset.propField = key;
  if (type === 'float') input.step = '0.001';
  if (maxLen) input.maxLength = maxLen;
  input.value = value;
  input.addEventListener('focus', () => { propSessionUndoPushed = false; });
  input.addEventListener('change', () => {
    const v = type === 'number' || type === 'float' ? +input.value : input.value;
    onCommit(v);
  });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); });
  row.appendChild(input);
  return row;
}
const isHexColor = c => typeof c === 'string' && c[0] === '#';
function buildSwatches(box, getCur, onPick) {
  box.innerHTML = '';
  const mainBtn = el('button', 'swatch swatch-main' + (getCur() === 'main' ? ' active' : ''));
  mainBtn.type = 'button';
  mainBtn.title = 'Main(己方色): 协议只发枚举 0, 实际颜色由客户端按己方颜色渲染';
  mainBtn.style.background = RMU.MAIN_RGB;
  mainBtn.addEventListener('click', () => onPick('main'));
  box.appendChild(mainBtn);
  for (const c of RMU.COLORS.slice(1)) {
    const b = el('button', 'swatch' + (getCur() === c.key ? ' active' : ''));
    b.type = 'button';
    b.title = c.label;
    b.style.background = c.rgb;
    b.addEventListener('click', () => onPick(c.key));
    box.appendChild(b);
  }
  /* 自定义 RGB 选择器: 全色自由选, 串口导出时自动映射到最近协议色 */
  const cur = getCur();
  const rgbRow = el('div', 'rgb-row');
  const inp = el('input');
  inp.type = 'color';
  inp.className = 'rgb-input';
  inp.value = isHexColor(cur) ? cur : '#FF5A36';
  inp.title = '自定义 RGB 颜色';
  const hexIn = el('input');
  hexIn.type = 'text';
  hexIn.className = 'rgb-hex';
  hexIn.maxLength = 7;
  hexIn.value = isHexColor(cur) ? cur.toUpperCase() : '#FF5A36';
  hexIn.title = '十六进制颜色值';
  const badge = el('span', 'rgb-map', '');
  const updateMap = hex => {
    const [r, g, b] = RMU.hexToRgb(hex);
    const key = RMU.nearestProtoColor(r, g, b);
    const label = (RMU.COLORS.find(c => c.key === key) || {}).label || key;
    badge.textContent = '串口导出 → ' + label;
    badge.style.color = RMU.COLOR_RGB[key] || 'var(--text-mid)';
  };
  inp.addEventListener('input', () => {
    hexIn.value = inp.value.toUpperCase();
    updateMap(inp.value);
    onPick(inp.value.toLowerCase());
  });
  hexIn.addEventListener('change', () => {
    let v = hexIn.value.trim();
    if (!v.startsWith('#')) v = '#' + v;
    if (/^#[0-9a-fA-F]{6}$/.test(v)) { inp.value = v; updateMap(v); onPick(v.toLowerCase()); }
    else hexIn.value = (isHexColor(getCur()) ? getCur() : inp.value).toUpperCase();
  });
  updateMap(isHexColor(cur) ? cur : '#FF5A36');
  rgbRow.append(inp, hexIn, badge);
  box.appendChild(rgbRow);
}
function focusPropField(field) {
  const input = $(`#propPanel input[data-prop-field="${field}"]`);
  if (input) { input.focus(); input.select(); }
}

/* 组件缩略图: 默认参数构建图形 → 包围盒适配 → 协议样式绘制 */
function renderPresetThumb(canvas, p) {
  try {
    const params = {};
    for (const f of p.params) params[f.key] = f.def;
    const figs = p.build(params);
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    /* 包围盒 */
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const f of figs) {
      const b = View.figBounds(f);
      if (!b) continue;
      x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0);
      x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1);
    }
    if (!isFinite(x0)) return;
    const pad = 10;
    let s = Math.min((W - pad * 2) / Math.max(1, x1 - x0), (H - pad * 2) / Math.max(1, y1 - y0));
    s = Math.max(0.12, Math.min(2.2, s));
    const bw = (x1 - x0) * s, bh = (y1 - y0) * s;
    const ox = (W - bw) / 2 - x0 * s;
    const oy = (H + bh) / 2 + y0 * s;
    const toScreen = (x, y) => [ox + x * s, oy - y * s];
    for (const f of figs) {
      const color = f.color === 'main' ? RMU.MAIN_RGB : RMU.COLOR_RGB[f.color];
      View.drawShape(ctx, f, toScreen, s, color || '#FFF');
    }
  } catch (e) { /* 缩略图失败不打断列表 */ }
}

/* ============ 校验 / 统计 ============ */
function renderChecks() {
  const items = Model.validateCur();
  const box = $('#checkList');
  box.innerHTML = '';
  const errs = items.filter(i => i.level === 'error');
  const warns = items.filter(i => i.level === 'warn');
  $('#checkCount').textContent = `${errs.length} 错误 · ${warns.length} 警告`;
  $('#checkCount').style.color = errs.length ? 'var(--err)' : warns.length ? 'var(--warn)' : 'var(--ok)';
  if (!items.length) {
    box.innerHTML = '<p class="check-item ok-count">✓ 全部通过协议约束</p>';
    return;
  }
  for (const it of items) {
    const row = el('button', 'check-item ' + it.level);
    row.type = 'button';
    row.innerHTML = `<span class="check-name">${it.name || (it.layer !== undefined ? 'L' + it.layer : '—')}</span><span>${it.msg}</span>`;
    if (it.name) row.addEventListener('click', () => { Model.select([it.name]); rebuildPropPanel(); });
    box.appendChild(row);
  }
}
function renderSelReadout() {
  const n = Model.s.selected.length;
  $('#selReadout').textContent = n === 0 ? '未选中' : n === 1 ? `已选 ${Model.s.selected[0]}` : `已选 ${n} 个图形`;
}
function renderStats() {
  const s = Model.protoSummary();
  $('#stFig').textContent = s.figures;
  $('#stPkt').textContent = s.packets;
  $('#stBytes').textContent = s.bytes + ' B';
  $('#stBytes').title = '9B 帧头 + 6B 内容头 + 图形/文本 payload（与 .bin 导出一致）';
  $('#stBudget').textContent = '30Hz / ' + RMU.bytesPerSecFor(Model.s.project.robotId) + 'B·s';
  $('#protoStat').textContent = `${Model.cur()} · ${Model.frames().length} 帧`;
}

/* ============ 空帧提示 ============ */
function renderEmptyHint() {
  $('#hudEmpty').hidden = Workbench.current() !== 'design' || Model.curFigs().length > 0;
}

/* ============ Model 订阅 ============ */
let lastSelectedKey = '';
let lastFrameKey = '';
Model.on(ev => {
  if (ev.redraw || ev.changed) View.invalidate();
  const selKey = Model.s.selected.join(',');
  const frameKey = Model.cur() + ':' + Model.curFigs().length;
  if (ev.selection || selKey !== lastSelectedKey) {
    const changedSel = selKey !== lastSelectedKey;
    lastSelectedKey = selKey;
    rebuildPropPanel();
    if (changedSel) {
      const pp = $('#propPanel'); if (pp) pp.scrollTop = 0;
      requestAnimationFrame(revealSelectedLayerRow);
    }
    renderFigList();
    renderSelReadout();
  }
  else if (ev.changed && !ev.dragging) { renderFigList(); }
  else if (ev.changed && ev.dragging) {
    /* 拖拽中: 只刷新数值输入(未聚焦的) */
    syncPropValues();
  }
  if (ev.structure || ev.frame || frameKey !== lastFrameKey) {
    lastFrameKey = frameKey;
    renderProjects(); renderFigList(); renderEmptyHint();
  }
  if (ev.changed || ev.structure || ev.frame || ev.selection) { renderChecks(); renderStats(); }
  if (ev.meta) { renderMeta(); renderFigList(); renderChecks(); renderStats(); View.invalidate(); }
  if (ev.project) { setTool(Model.s.tool); renderProjects(); renderMeta(); }
  if (ev.project || ev.structure || ev.frame) renderProjects();
  renderHistoryButtons();

});
function syncPropValues() {
  /* 拖拽中: 不打断输入焦点, 仅刷新校验计数 */
  renderChecks();
}

/* ============ 导出 ============ */
function commandMenu(root, trigger) {
  const menu = $(root);
  const button = $(trigger);
  const list = menu.querySelector('.menu-pop');
  const close = () => {
    list.hidden = true;
    button.setAttribute('aria-expanded', 'false');
  };
  button.addEventListener('click', () => {
    list.hidden = !list.hidden;
    button.setAttribute('aria-expanded', String(!list.hidden));
  });
  document.addEventListener('click', event => {
    if (!menu.contains(event.target) || list.contains(event.target)) close();
  });
  return close;
}
const hideExportMenu = commandMenu('#exportMenu', '#btnExport');
const hideProjectMenu = commandMenu('#projectMenu', '#projectChip');

function downloadText(text, filename, mime) {
  const blob = new Blob([text], { type: mime || 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
let _codeFiles = {};
function renderCodeTabs(active) {
  const tabs = $('#codeTabs');
  const names = Object.keys(_codeFiles);
  tabs.innerHTML = '';
  tabs.hidden = names.length <= 1;
  if (tabs.hidden) return;
  for (const name of names) {
    const b = el('button', 'code-tab' + (name === active ? ' active' : ''), name);
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.title = name;
    b.addEventListener('click', () => selectCodeFile(name));
    tabs.appendChild(b);
  }
}
function selectCodeFile(name) {
  if (!(name in _codeFiles)) return;
  $('#codeArea').textContent = _codeFiles[name] || '';
  $('#modalCode').dataset.filename = name;
  $$('#codeTabs .code-tab').forEach(b => b.classList.toggle('active', b.textContent === name));
}
function showCodeFiles(title, files, preferred) {
  _codeFiles = files || {};
  const names = Object.keys(_codeFiles);
  const first = preferred && _codeFiles[preferred] !== undefined ? preferred : (names[0] || 'output.txt');
  $('#codeTitle').textContent = title;
  selectCodeFile(first);
  renderCodeTabs(first);
  openModal('#modalCode');
}
function showCode(title, text, filename) {
  showCodeFiles(title, { [filename]: text }, filename);
}
$('#btnCopyCode').addEventListener('click', async () => {
  const text = $('#codeArea').textContent;
  try { await navigator.clipboard.writeText(text); toast('已复制到剪贴板'); }
  catch (e) {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    document.execCommand('copy'); ta.remove();
    toast('已复制到剪贴板');
  }
});
$('#btnDownloadCode').addEventListener('click', () => {
  downloadText($('#codeArea').textContent, $('#modalCode').dataset.filename || 'output.txt');
  toast('已开始下载');
});
$('#btnExportPng').addEventListener('click', () => {
  hideExportMenu();
  const figs = RMU.projectFigures(Model.curFigs()).sort((a, b) => (Number(a.layer) || 0) - (Number(b.layer) || 0));
  const canvas = document.createElement('canvas');
  canvas.width = RMU.LIMITS.screenW;
  canvas.height = RMU.LIMITS.screenH;
  const ctx = canvas.getContext('2d');
  const toScreen = (x, y) => [x, RMU.LIMITS.screenH - y];
  for (const f of figs) View.drawShape(ctx, f, toScreen, 1, View.colorOf(f));
  const name = `rm_ui_${String(Model.cur() || 'frame').replace(/[\/:*?"<>|]+/g, '_')}_${Date.now()}.png`;
  canvas.toBlob(blob => {
    if (!blob) { toast('PNG 导出失败', 'error'); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast(`已导出 PNG：${figs.length} 图 · 1920×1080`, 'info');
  }, 'image/png');
});
function svgEsc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
function exportSvg() {
  hideExportMenu();
  const H = RMU.LIMITS.screenH;
  const figs = RMU.projectFigures(Model.curFigs()).sort((a, b) => (Number(a.layer) || 0) - (Number(b.layer) || 0));
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${RMU.LIMITS.screenW} ${H}" width="${RMU.LIMITS.screenW}" height="${H}">`];
  for (const f of figs) {
    const color = View.colorOf(f);
    const width = Math.max(1, Number(f.width) || 1);
    const common = `fill="none" stroke="${svgEsc(color)}" stroke-width="${width}"`;
    if (f.type === 'line') {
      parts.push(`<line x1="${f.x}" y1="${H - f.y}" x2="${f.x2}" y2="${H - f.y2}" ${common}/>`);
    } else if (f.type === 'rect') {
      const x = Math.min(f.x, f.x2), y = H - Math.max(f.y, f.y2);
      parts.push(`<rect x="${x}" y="${y}" width="${Math.abs(f.x2 - f.x)}" height="${Math.abs(f.y2 - f.y)}" ${common}/>`);
    } else if (f.type === 'round') {
      parts.push(`<circle cx="${f.x}" cy="${H - f.y}" r="${f.r}" ${common}/>`);
    } else if (f.type === 'ellipse') {
      parts.push(`<ellipse cx="${f.x}" cy="${H - f.y}" rx="${f.rx}" ry="${f.ry}" ${common}/>`);
    } else if (f.type === 'arc') {
      const cx = f.x, cy = H - f.y;
      let a0 = Number(f.a0) || 0, a1 = Number(f.a1) || 0;
      if (a1 < a0) a1 += 360;
      const pts = [];
      const steps = Math.max(8, Math.ceil((a1 - a0) / 4));
      for (let i = 0; i <= steps; i++) {
        const deg = a0 + (a1 - a0) * i / steps;
        const rad = (deg - 90) * Math.PI / 180;
        pts.push(`${Math.round((cx + f.rx * Math.cos(rad)) * 100) / 100},${Math.round((cy + f.ry * Math.sin(rad)) * 100) / 100}`);
      }
      parts.push(`<polyline points="${pts.join(' ')}" ${common}/>`);
    } else if (f.type === 'text' || f.type === 'int' || f.type === 'float') {
      const label = View.textOf(f);
      const size = Number(f.fontSize) || 20;
      /* 客户端是等宽字格: 用单等宽字体 + textLength 强制占满 len×字号 */
      const tw = label.length * size;
      const fill = `fill="${svgEsc(color)}" stroke="none" font-family="Consolas, 'DejaVu Sans Mono', monospace" font-size="${size}" textLength="${tw}" lengthAdjust="spacingAndGlyphs"`;
      parts.push(`<text x="${f.x}" y="${H - f.y - size * 0.2}" ${fill} xml:space="preserve">${svgEsc(label)}</text>`);
    }
  }
  parts.push('</svg>');
  const svg = parts.join('\n');
  const name = `rm_ui_${String(Model.cur() || 'frame').replace(/[\/:*?"<>|]+/g, '_')}_${Date.now()}.svg`;
  const blob = new Blob([svg], { type: 'image/svg+xml' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast(`已导出 SVG：${figs.length} 图 · 矢量`, 'info');
}
$('#btnExportSvg').addEventListener('click', exportSvg);
$('#btnExportRmui').addEventListener('click', () => {
  hideExportMenu();
  const file = RMU.exportRmui(Model.s.project);
  showCode('南航 RM-UI-Designer 格式 — project.rmui', JSON.stringify(file, null, 2), 'project.rmui');
  const mapped = Object.values(file.studioNames || {});
  if (mapped.length) {
    const frames = mapped.filter(frame => 'frame' in frame).length;
    let groups = 0, objects = 0;
    for (const frame of mapped) {
      const entries = Object.values(frame.objects || {});
      groups += new Set(entries.filter(entry => 'group' in entry).map(entry => entry.group)).size;
      objects += entries.filter(entry => 'label' in entry).length;
    }
    toast(`.rmui 兼容命名 · ${frames} 个帧 / ${groups} 个分组 / ${objects} 个图元。重新导入 Studio 会恢复原名。`);
  }
});
$('#btnExportJson').addEventListener('click', () => {
  const name = $('#projectName').textContent.replace(/[\/:*?"<>|]/g, '_');
  downloadText(JSON.stringify(Model.s.project, null, 2), name + '.json', 'application/json');
  toast('已下载工程备份');
});

/* 打开 */
function readFileText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('读取文件失败'));
    reader.readAsText(file);
  });
}
function readFileBuffer(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('读取文件失败'));
    reader.readAsArrayBuffer(file);
  });
}
$('#btnOpen').addEventListener('click', () => $('#fileOpen').click());
$('#fileOpen').addEventListener('change', async e => {
  const files = [...(e.target.files || [])];
  if (!files.length) return;
  e.target.value = '';
  try {
    const cFiles = files.filter(f => /\.(c|h)$/i.test(f.name));
    const elfFiles = files.filter(f => /\.(elf|axf|out)$/i.test(f.name));
    let p, base;
    if (elfFiles.length) {
      if (files.length !== 1) throw new Error('ELF / AXF 固件请单独导入');
      p = RMU.importElf(await readFileBuffer(elfFiles[0]), elfFiles[0].name);
      base = elfFiles[0].name.replace(/\.(elf|axf|out)$/i, '');
    } else if (cFiles.length) {
      if (cFiles.length !== files.length) throw new Error('C 代码导入请只选择 .c / .h 文件');
      const ordered = [...cFiles.filter(f => /\.h$/i.test(f.name)), ...cFiles.filter(f => /\.c$/i.test(f.name))];
      const texts = await Promise.all(ordered.map(readFileText));
      p = RMU.importCProject(texts.join('\n'), ordered.map(f => f.name).join(', '));
      base = files.length === 1 ? files[0].name.replace(/\.[^.]+$/, '') : 'C 导入工程';
    } else {
      if (files.length !== 1) throw new Error('JSON / .rmui 只能单个导入');
      const text = await readFileText(files[0]);
      const obj = JSON.parse(text);
      if (obj.kind === 'rmuic') {
        Workbench.activate('design');
        setLeftMode('components');
        openShareModal(RMU.parseComponent(obj));
        return;
      }
      p = RMU.isRmuiFile(obj, files[0].name) ? RMU.importRmui(obj) : obj;
      if (!p.frames) throw new Error('缺少 frames 字段');
      base = files[0].name.replace(/\.(json|rmui)$/i, '');
    }
    const info = p._importInfo;
    const team = (p.meta && p.meta.teamName) || '';
    Workbench.activate('design');
    const rec = Model.importProject(p, team || base || '导入工程');
    openProjects.add(rec.id);
    openFrames.add(rec.id);
    View.fit();
    setLeftMode('project');
    renderProjects();
    renderFigList();
    renderMeta();
    const credit = (info && info.teamName) || team;
    const tail = credit ? ` · 来源 ${credit}` : '';
    const warn = info && info.warnings && info.warnings.length ? `；${info.warnings[0]}` : '';
    if (info && info.fromElf) {
      const detail = `${info.mode} · 扫描 ${info.sections} 个段`;
      toast(`已从 ELF 提取为新工程「${rec.name}」：${info.total} 图（${detail}）${warn}；可拖拽/双击编辑`, info.warnings && info.warnings.length ? 'error' : 'info');
    } else if (info && info.fromC) {
      const ci = Array.isArray(p.clientIssues) ? p.clientIssues : [];
      const warnN = ci.filter(i => i.level === 'warn').length;
      const tail2 = ci.length ? `；客户端一致性：${warnN} 处警告 / 共 ${ci.length} 条（看右下校验面板）` : '';
      toast(`已从 C 代码导入为新工程「${rec.name}」：${info.frames} 帧 / ${info.total} 图${tail}${warn}${tail2}`, warnN ? 'error' : 'info');
      if (ci.length) setTimeout(() => toast('打开客户端联调，检查报文解码后的显示。', 'info'), 300);
    } else if (info && info.placeholders) {
      toast(`已导入为新工程「${rec.name}」：${info.total} 个对象；${info.placeholders} 个缺少坐标，已按网格摆放${tail}`, 'info');
    } else if (info && info.renamed) {
      toast(`已导入为新工程「${rec.name}」：${info.total} 个对象，${info.renamed} 个协议名已生成唯一 3 字节${tail}`, 'info');
    } else {
      toast(`已导入为新工程「${rec.name}」${tail}`, 'info');
    }
  } catch (err) {
    toast('载入失败: ' + err.message + '（支持 .json / .rmui / C 工程 / .elf 固件；C 可多选 .c 与 .h）', 'error');
  }
});

/* ============ 右键菜单 ============ */
const ctxMenu = el('div', 'menu-pop ctx-menu');
ctxMenu.hidden = true;
document.body.appendChild(ctxMenu);
function openCtxMenu(x, y, items) {
  ctxMenu.innerHTML = '';
  for (const it of items) {
    if (it === '-') { ctxMenu.appendChild(el('div', 'menu-sep')); continue; }
    const b = el('button', 'menu-item');
    b.type = 'button';
    b.innerHTML = it.label + (it.kbd ? `<kbd>${it.kbd}</kbd>` : '');
    b.disabled = !!it.disabled;
    b.addEventListener('click', () => { closeCtxMenu(); it.action(); });
    ctxMenu.appendChild(b);
  }
  ctxMenu.hidden = false;
  const r = ctxMenu.getBoundingClientRect();
  ctxMenu.style.left = Math.max(4, Math.min(x, window.innerWidth - r.width - 8)) + 'px';
  ctxMenu.style.top = Math.max(4, Math.min(y, window.innerHeight - r.height - 8)) + 'px';
}
function closeCtxMenu() { ctxMenu.hidden = true; }
document.addEventListener('mousedown', e => { if (!e.target.closest('.ctx-menu')) closeCtxMenu(); });
document.addEventListener('contextmenu', e => {
  if (e.target.closest('#cvMain') || e.target.closest('.ctx-menu')) e.preventDefault();
});

$('#cvMain').addEventListener('contextmenu', e => {
  if (Workbench.current() !== 'design') return;
  const rect = e.target.getBoundingClientRect();
  const f = View.hitAtScreen(e.clientX - rect.left, e.clientY - rect.top);
  if (f) {
    const inGroup = !!f._group;
    if (inGroup && View.drilledGroup !== f._group) {
      Model.select(Model.curFigs().filter(x => x._group === f._group).map(x => x.name));
    } else if (!Model.s.selected.includes(f.name)) {
      Model.select([f.name]);
    }
    const items = [];
    if (inGroup && View.drilledGroup !== f._group) {
      items.push({ label: '仅选中此元素', action: () => { View.drilledGroup = f._group; Model.select([f.name]); } });
      items.push('-');
    }
    items.push(
      { label: '复制副本', kbd: 'D', action: () => Model.duplicateSelected() },
      { label: '复制', kbd: 'Ctrl+C', action: () => Model.copySelected() },
      '-',
      { label: '逆时针旋转 90°', action: () => transformSelection({ type: 'rotate', deg: -90 }, '逆时针旋转 90°') },
      { label: '顺时针旋转 90°', action: () => transformSelection({ type: 'rotate', deg: 90 }, '顺时针旋转 90°') },
      { label: '旋转 180°', action: () => transformSelection({ type: 'rotate', deg: 180 }, '旋转 180°') },
      { label: '顺时针旋转 45°', action: () => transformSelection({ type: 'rotate', deg: 45 }, '顺时针旋转 45°') },
      { label: '水平翻转', action: () => transformSelection({ type: 'flip', axis: 'h' }, '水平翻转') },
      { label: '垂直翻转', action: () => transformSelection({ type: 'flip', axis: 'v' }, '垂直翻转') },
    );
    const units = selectedUnits();
    if (units.length >= 2) {
      items.push('-',
        { label: '左对齐', kbd: 'Alt+L', action: () => alignSelected('left') },
        { label: '水平居中', kbd: 'Alt+H', action: () => alignSelected('hcenter') },
        { label: '右对齐', kbd: 'Alt+R', action: () => alignSelected('right') },
        { label: '顶对齐', kbd: 'Alt+T', action: () => alignSelected('top') },
        { label: '垂直居中', kbd: 'Alt+V', action: () => alignSelected('vcenter') },
        { label: '底对齐', kbd: 'Alt+B', action: () => alignSelected('bottom') },
      );
      if (units.length >= 3) items.push(
        { label: '水平等距', kbd: 'Alt+D', action: () => distributeSelected('h') },
        { label: '垂直等距', kbd: 'Alt+Shift+D', action: () => distributeSelected('v') },
      );
    }
    items.push(
      '-',
      { label: '上移一层', action: () => shiftLayer(1) },
      { label: '下移一层', action: () => shiftLayer(-1) },
      '-',
      { label: '删除', kbd: 'Del', action: () => Model.removeFigures(Model.s.selected) },
    );
    openCtxMenu(e.clientX, e.clientY, items);
  } else {
    Model.select([]);
    const hasClip = Model.s.clipboard && Model.s.clipboard.length;
    openCtxMenu(e.clientX, e.clientY, [
      { label: '直线', kbd: 'L', action: () => setTool('line') },
      { label: '矩形', kbd: 'R', action: () => setTool('rect') },
      { label: '正圆', kbd: 'C', action: () => setTool('round') },
      { label: '椭圆', kbd: 'E', action: () => setTool('ellipse') },
      { label: '圆弧', kbd: 'A', action: () => setTool('arc') },
      '-',
      { label: '字符', kbd: 'T', action: () => setTool('text') },
      { label: '整数', kbd: 'I', action: () => setTool('int') },
      { label: '浮点数', kbd: 'F', action: () => setTool('float') },
      '-',
      { label: '粘贴', kbd: 'Ctrl+V', disabled: !hasClip, action: () => Model.pasteClipboard() },
      { label: '全选', kbd: 'Ctrl+A', disabled: !Model.curFigs().length, action: () => Model.select(Model.curFigs().map(x => x.name)) },
      { label: '适配窗口', action: () => View.fit() },
      { label: '清空图层', action: async () => {
        const s = Model.protoSummary();
        if (s.maxLayer < 0) { toast('当前帧为空', 'info'); return; }
        if (await confirmBox(`清空图层 ${s.maxLayer} 的全部图形?`)) Model.clearLayer(s.maxLayer);
      } },
    ]);
  }
});
function shiftLayer(d) {
  const targets = Model.s.selected.map(n => Model.getFigure(n)).filter(Boolean)
    .filter(f => f.layer + d >= 0 && f.layer + d <= L.layerMax);
  if (!targets.length) return;
  Model.pushHistory();
  for (const f of targets) f.layer = Math.max(0, Math.min(L.layerMax, f.layer + d));
  Model.scheduleSave();
  Model.emit({ changed: true, redraw: true, structure: true });
}

/* ============ 对齐 / 等距分布 ============ */
function selectedUnits() {
  const sel = new Set(Model.s.selected);
  const figs = Model.curFigs();
  const units = [], handled = new Set();
  for (const n of Model.s.selected) {
    const f = Model.getFigure(n);
    if (!f) continue;
    if (!f._group) { units.push([f]); continue; }
    if (handled.has(f._group)) continue;
    handled.add(f._group);
    const members = figs.filter(x => x._group === f._group);
    if (members.length > 1 && members.every(m => sel.has(m.name))) units.push(members);
    else for (const m of members) if (sel.has(m.name)) units.push([m]);
  }
  return units;
}
function boundsOfUnit(unit) {
  let box = null;
  for (const f of unit) {
    const b = View.figBounds(f);
    if (!b) continue;
    box = box ? {
      x0: Math.min(box.x0, b.x0), x1: Math.max(box.x1, b.x1),
      y0: Math.min(box.y0, b.y0), y1: Math.max(box.y1, b.y1),
    } : b;
  }
  return box;
}
function translateUnit(unit, dx, dy) {
  const cl = v => Math.max(0, Math.min(L.coordMax, Math.round(v)));
  for (const f of unit) {
    f.x = cl(f.x + dx); f.y = cl(f.y + dy);
    if (f.x2 !== undefined) { f.x2 = cl(f.x2 + dx); f.y2 = cl(f.y2 + dy); }
  }
}
function applyUnitMoves(units, moves) {
  if (!moves.some(m => m.dx || m.dy)) return;
  Model.pushHistory();
  units.forEach((u, i) => translateUnit(u, moves[i].dx, moves[i].dy));
  Model.scheduleSave();
  Model.emit({ changed: true, redraw: true, selection: true });
}
function alignSelected(mode) {
  const units = selectedUnits();
  if (units.length < 2) return;
  const boxes = units.map(boundsOfUnit);
  let all = null;
  for (const b of boxes) if (b) all = all ? {
    x0: Math.min(all.x0, b.x0), x1: Math.max(all.x1, b.x1),
    y0: Math.min(all.y0, b.y0), y1: Math.max(all.y1, b.y1),
  } : b;
  if (!all) return;
  const moves = boxes.map(b => {
    if (!b) return { dx: 0, dy: 0 };
    let dx = 0, dy = 0;
    if (mode === 'left') dx = all.x0 - b.x0;
    else if (mode === 'hcenter') dx = (all.x0 + all.x1) / 2 - (b.x0 + b.x1) / 2;
    else if (mode === 'right') dx = all.x1 - b.x1;
    else if (mode === 'top') dy = all.y1 - b.y1;
    else if (mode === 'vcenter') dy = (all.y0 + all.y1) / 2 - (b.y0 + b.y1) / 2;
    else if (mode === 'bottom') dy = all.y0 - b.y0;
    return { dx: Math.round(dx), dy: Math.round(dy) };
  });
  applyUnitMoves(units, moves);
}
function distributeSelected(axis) {
  const units = selectedUnits();
  if (units.length < 3) return;
  const items = units.map(u => ({ u, b: boundsOfUnit(u) })).filter(x => x.b);
  if (items.length < 3) return;
  if (axis === 'h') items.sort((a, b) => (a.b.x0 + a.b.x1) - (b.b.x0 + b.b.x1));
  else items.sort((a, b) => (b.b.y0 + b.b.y1) - (a.b.y0 + a.b.y1));
  const center = (b) => axis === 'h' ? (b.x0 + b.x1) / 2 : (b.y0 + b.y1) / 2;
  const first = center(items[0].b), last = center(items[items.length - 1].b);
  const step = (last - first) / (items.length - 1);
  const moves = items.map((it, i) => {
    const d = Math.round(first + step * i - center(it.b));
    return axis === 'h' ? { dx: d, dy: 0 } : { dx: 0, dy: d };
  });
  applyUnitMoves(items.map(x => x.u), moves);
}

/* ============ 播放仿真 ============ */
/* 按 frameToPackets 相同规则计算每组对应的原图形(用于运行时显示) */
/* ============ 画布命令 ============ */
$('#btnClearLayer').addEventListener('click', async () => {
  /* 清空当前选中图形所在图层(单选时) 或最高图层 */
  let layer;
  if (Model.s.selected.length === 1) {
    const f = Model.getFigure(Model.s.selected[0]);
    layer = f && f.layer;
  } else {
    const s = Model.protoSummary();
    layer = s.maxLayer;
  }
  if (layer === undefined || layer < 0) { toast('当前帧为空', 'info'); return; }
  const n = Model.curFigs().filter(f => f.layer === layer).length;
  if (await confirmBox(`清空图层 ${layer}(${n} 个图形)? 对应协议 0x0100 删除图层指令。`)) Model.clearLayer(layer);
});
$('#btnDeleteSel').addEventListener('click', () => {
  if (!Model.s.selected.length) { toast('未选中图形', 'info'); return; }
  Model.removeFigures(Model.s.selected);
});
$('#btnSnap').addEventListener('click', () => {
  View.snapEnabled = !View.snapEnabled;
  $('#btnSnap').classList.toggle('active', View.snapEnabled);
  $('#btnSnap').setAttribute('aria-pressed', String(View.snapEnabled));
});
$('#btnFit').addEventListener('click', () => View.fit());
$('#btnZoomIn').addEventListener('click', () => View.zoomBy(1.25));
$('#btnZoomOut').addEventListener('click', () => View.zoomBy(1 / 1.25));
zoomLabel.addEventListener('click', () => { View.zoom = 1; View.invalidate(); });
const railButtons = {
  layers: $('#toggleStudioLayers'),
  inspector: $('#toggleStudioInspector'),
};
function setStudioRail(name) {
  $('#workbench').dataset.rail = name;
  for (const [key, button] of Object.entries(railButtons)) button.setAttribute('aria-expanded', String(key === name));
}
for (const [name, button] of Object.entries(railButtons)) {
  button.addEventListener('click', () => setStudioRail(button.getAttribute('aria-expanded') === 'true' ? '' : name));
}
$('#hudFrame').addEventListener('pointerdown', () => setStudioRail(''));
$('#studioHelp').addEventListener('click', () => openModal('#modalHelp'));
document.addEventListener('pointerdown', event => {
  for (const details of $$('.canvas-options[open], #studioMoreTools[open]')) {
    if (!details.contains(event.target)) details.open = false;
  }
});
/* 双击: 组件图形 → 钻取选中组内单个元素(进入组件); 空白 → 适配窗口 */
/* ============ 画布内联文字编辑 ============ */
let inlineCtx = null;
function commitInlineText() {
  const input = $('#inlineText');
  if (!inlineCtx || input.hidden) return;
  const ctx = inlineCtx;
  const value = input.value.slice(0, L.textMax);
  inlineCtx = null;
  input.hidden = true;
  View.inlineEditName = null;
  if (value !== ctx.original) {
    Model.pushHistory();
    Model.updateFigure(ctx.name, { text: value });
    rebuildPropPanel();
  }
  View.invalidate();
}
function cancelInlineText() {
  const input = $('#inlineText');
  inlineCtx = null;
  input.hidden = true;
  View.inlineEditName = null;
  View.invalidate();
}
function openInlineText(f) {
  if (!f || f.type !== 'text') return;
  if (inlineCtx) commitInlineText();
  const input = $('#inlineText');
  const frame = $('#hudFrame');
  const cv = View.canvas;
  const fr = frame.getBoundingClientRect();
  const cr = cv.getBoundingClientRect();
  const [sx, sy] = View.toScreen(f.x, f.y);
  const frameW = fr.width, frameH = fr.height;
  const fontPx = Math.max(12, Math.min(30, (f.fontSize || 20) * View.zoom));
  const cellW = (f.fontSize || 20) * View.zoom;
  const height = Math.max(26, Math.round(cellW + 6));
  /* 等宽字格: 宽度 = 字符数 × 字格，和内联输入框覆盖的画布区域一致 */
  const width = Math.max(cellW + 8, Math.min(frameW - 12, Math.max(1, String(f.text || '').length) * cellW + 8));
  const left = Math.max(4, Math.min(frameW - width - 4, cr.left - fr.left + sx));
  const top = Math.max(4, Math.min(frameH - height - 4, cr.top - fr.top + sy - height));
  input.value = f.text || '';
  input.dataset.name = f.name;
  input.style.left = left + 'px';
  input.style.top = top + 'px';
  input.style.width = width + 'px';
  input.style.height = height + 'px';
  input.style.fontSize = fontPx + 'px';
  input.hidden = false;
  inlineCtx = { name: f.name, original: f.text || '' };
  View.inlineEditName = f.name;
  View.invalidate();
  requestAnimationFrame(() => { input.focus(); input.select(); });
}
$('#inlineText').addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); commitInlineText(); }
  else if (e.key === 'Escape') { e.preventDefault(); cancelInlineText(); $('#inlineText').blur(); }
  e.stopPropagation();
});
$('#inlineText').addEventListener('blur', () => { if (inlineCtx) commitInlineText(); });
$('#cvMain').addEventListener('wheel', () => { if (inlineCtx) commitInlineText(); }, { passive: true });
window.addEventListener('resize', () => { if (inlineCtx) commitInlineText(); });

$('#cvMain').addEventListener('dblclick', e => {
  if (Workbench.current() !== 'design' || View.runtime) return;
  const r = e.target.getBoundingClientRect();
  const f = View.hitAtScreen(e.clientX - r.left, e.clientY - r.top);
  if (!f) { View.fit(); return; }
  if (f._group) View.drilledGroup = f._group; /* 进入组件 */
  Model.select([f.name]);
  if (f.type === 'text') { openInlineText(f); return; }
  const field = (f.type === 'int' || f.type === 'float') ? 'value' : 'x';
  setTimeout(() => focusPropField(field), 80);
});
/* ============ AI 设计接口 ============ */
function aiPromptText() {
  return [
    '你是 RoboMaster UI-Studio 的 AI 客户端 UI 设计师。',
    '优先使用 MCP 工具 rmui_* 操作当前画布；没有 MCP 时再用 window.RMDesign / HTTP。不要凭空猜当前状态。',
    '',
    '页面内 API: window.RMDesign.execute(command, args)',
    'MCP 工具: rmui_state / rmui_draw_line / rmui_draw_rect / rmui_draw_circle / rmui_draw_ellipse / rmui_draw_arc / rmui_draw_text / rmui_draw_number / rmui_insert_preset / rmui_transform / rmui_batch / rmui_export',
    '本地网桥: POST http://127.0.0.1:8770/command {"command":"...","args":{...}}',
    '先调用 state 查看当前帧、图形、选中、信号和校验结果。',
    '批量修改用 batch，整批只占一步撤销；先 state，再 batch，最后 state 复核。',
    '坐标：1920×1080，原点左下，Y 向上；单包 ≤7 图（不限每层）；字符等宽字格，格宽=字号，≤30B ASCII。',
    '静态 = init 发一次 ADD；动态 = 先 ADD 再按名 CHANGE。动态字符必须定宽，否则短串会残留旧字符。',
    '组件库优先用 preset：{id, params}，例如 hp-bar / power-bar / heat-bar / crosshair。',
    '变换：transform {type:"rotate",deg} / {type:"flip",axis:"h"|"v"} / {type:"scale",sx,sy}。',
    '可用命令: state, add, update, remove, select, preset, presets, move, transform, align, frame, addFrame, setMeta, setRobot, signals, setSignals, bind, unbind, validate, export(format:json/rmui/bin/c/png), batch, undo, redo。',
    '完整 schema: RMDesign.describe() 或 GET http://127.0.0.1:8770/schema。',
    '不要删除已有图形，除非用户明确要求；不要改动工程署名。',
  ].join('\n');
}
async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    toast(label || '已复制', 'info');
  } catch (e) {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast(label || '已复制', 'info'); }
    catch (_) { toast('复制失败，请手动选择文本', 'error'); }
    ta.remove();
  }
}
function renderAIState() {
  if (!window.RMDesign) return;
  const st = RMDesign.bridgeStatus();
  const el = $('#aiBridgeState');
  const connect = $('#aiBridgeConnect');
  const disconnect = $('#aiBridgeDisconnect');
  if (!el) return;
  const text = st.state === 'connected' ? '网桥已连接' : st.state === 'connecting' ? '连接中…' : st.state === 'error' ? '网桥连接失败' : '未连接网桥';
  el.textContent = text;
  el.classList.toggle('ok', st.state === 'connected');
  if (connect) connect.hidden = st.state === 'connected' || st.state === 'connecting';
  if (disconnect) disconnect.hidden = st.state !== 'connected';
  const hint = $('#aiBridgeHint');
  if (hint && st.state === 'connected') hint.textContent = '已连接。MCP Agent 现在可以调用 rmui_* 工具。';
  else if (hint && st.state === 'connecting') hint.textContent = '正在连接本地网桥…';
  else if (hint && st.state === 'error') hint.textContent = '连接失败：确认 node tools/ai-mcp.js 正在运行，地址和端口一致。';
  else if (hint) hint.innerHTML = 'ZCode 会自动启动 <code>tools/ai-mcp.js</code>；也可手动运行。网页连接后 Agent 才能调用工具。网桥只监听 127.0.0.1。';
}
function openAIModal() {
  $('#aiPrompt').textContent = aiPromptText();
  renderAIState();
  openModal('#modalAI');
}
$('#btnAI').addEventListener('click', openAIModal);
$('#btnHelp').addEventListener('click', () => openModal('#modalHelp'));
$('#aiCopyPrompt')?.addEventListener('click', () => copyText(aiPromptText(), 'AI 提示词已复制'));
$('#aiCopyApi')?.addEventListener('click', () => {
  const schema = window.RMDesign ? RMDesign.describe() : { error: 'RMDesign 未加载' };
  copyText(JSON.stringify(schema, null, 2), 'API 说明已复制');
});
$('#aiCopyBridgeCmd')?.addEventListener('click', () => copyText('node tools/ai-mcp.js', 'MCP 启动命令已复制'));
$('#aiBridgeConnect')?.addEventListener('click', () => {
  if (!window.RMDesign) { toast('AI 接口未加载', 'error'); return; }
  const url = $('#aiBridgeUrl').value.trim() || 'ws://127.0.0.1:8770/ws';
  try { RMDesign.connectBridge(url); } catch (e) { toast(e.message, 'error'); }
});
$('#aiBridgeDisconnect')?.addEventListener('click', () => { if (window.RMDesign) RMDesign.disconnectBridge(); });
$('#aiFitDemo')?.addEventListener('click', async () => {
  if (!window.RMDesign) return;
  try {
    const res = await RMDesign.batch([
      { command: 'add', args: { type: 'text', x: 700, y: 760, fontSize: 22, text: 'AI DEMO', color: 'cyan', layer: 5, width: 2 } },
      { command: 'add', args: { type: 'int', x: 700, y: 720, fontSize: 30, value: 42, color: 'green', layer: 5, width: 2 } },
    ]);
    toast(`已插入 AI 示例 ${res.length} 个对象，可 Ctrl+Z 撤销`, 'info');
    closeModal('#modalAI');
  } catch (e) { toast('插入失败: ' + e.message, 'error'); }
});
if (window.RMDesign) {
  RMDesign.onBridgeStatus = renderAIState;
  $('#aiPrompt').textContent = aiPromptText();
}

/* ============ 键盘 ============ */
let nudgeTimer = null;
let nudgeStarted = false;
const TOOL_KEYS = { v: 'select', q: 'rotate', l: 'line', r: 'rect', c: 'round', e: 'ellipse', a: 'arc', t: 'text', i: 'int', f: 'float' };
document.addEventListener('keydown', e => {
  const tag = document.activeElement && document.activeElement.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (document.activeElement && document.activeElement.isContentEditable)) return;
  const k = e.key.toLowerCase();
  if (e.key === 'F1') { e.preventDefault(); openModal('#modalHelp'); return; }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && ['s', 'o', 'n'].includes(k)) {
    e.preventDefault();
    $({ s: '#btnSaveNow', o: '#btnOpen', n: '#btnTemplateProject' }[k]).click();
    return;
  }
  if (k === 'p' && !e.ctrlKey && !e.metaKey && !e.altKey && !$('.modal-backdrop:not([hidden])')) {
    e.preventDefault();
    if (Workbench.current() !== 'preview') Workbench.activate('preview');
    else if ($('#previewSelect').value === 'design') $('#previewRun').click();
    return;
  }
  if (Workbench.current() !== 'design' || $('.modal-backdrop:not([hidden])')) return;
  if (e.key === 'F2' && leftMode === 'project') {
    if (renameFocusedTree()) { e.preventDefault(); e.stopPropagation(); }
    return;
  }
  if (k === 'g' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    $('#btnSnap').click();
    return;
  }
  if (e.altKey && !e.ctrlKey && !e.metaKey && Model.s.selected.length > 1) {
    const am = { l: 'left', h: 'hcenter', r: 'right', t: 'top', v: 'vcenter', b: 'bottom' };
    if (am[k]) { e.preventDefault(); alignSelected(am[k]); return; }
    if (k === 'd') { e.preventDefault(); distributeSelected(e.shiftKey ? 'v' : 'h'); return; }
  }
  if (TOOL_KEYS[k] && !e.ctrlKey && !e.metaKey && !e.altKey) { setTool(TOOL_KEYS[k]); return; }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === '0' || e.key === '1')) {
    e.preventDefault();
    if (e.key === '0') View.fit(); else { View.zoom = 1; View.invalidate(); }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === '=' || e.key === '+' || e.key === '-')) {
    e.preventDefault();
    View.zoomBy(e.key === '-' ? 1 / 1.25 : 1.25);
    return;
  }
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? Model.redo() : Model.undo(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); Model.redo(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'c') { Model.copySelected(); toast(`已复制 ${Model.s.selected.length} 个图形`, 'info'); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'v') { Model.pasteClipboard(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'a') { e.preventDefault(); Model.select(Model.curFigs().map(x => x.name)); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'd') { e.preventDefault(); Model.duplicateSelected(); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (Model.s.selected.length) { e.preventDefault(); Model.removeFigures(Model.s.selected); }
    return;
  }
  /* 方向键微调(连续按键 500ms 防抖合并为一条撤销记录) */
  if (e.key.startsWith('Arrow') && Model.s.selected.length) {
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0;
    if (!nudgeStarted) { Model.pushHistory(); nudgeStarted = true; }
    Model.moveSelected(dx, dy);
    clearTimeout(nudgeTimer);
    nudgeTimer = setTimeout(() => { nudgeStarted = false; }, 500);
    return;
  }
});

/* ============ 帮助内容 ============ */
$('#helpBody').innerHTML = `
<h3>坐标系与角度</h3>
<p>客户端 UI 绘图坐标原点在<b>屏幕左下角</b>, 右上角为 <span class="mono-x">(1920, 1080)</span> — 与画布显示一致, 状态栏读数即协议坐标。
弧线角度 <b>0° 在 12 点钟方向, 顺时针增加</b>。坐标字段 11 位(0~2047), 超出 1920×1080 的部分在实机上不可见, 校验面板会给出警告。</p>
<h3>图形类型 (8 种)</h3>
<table><tr><th>类型</th><th>参数</th><th>说明</th></tr>
<tr><td class="mono">0 直线</td><td>起止点+线宽</td><td>矩形不能填充 — 常用粗线模拟填充条</td></tr>
<tr><td class="mono">1 矩形</td><td>对角两点+线宽</td><td>空心描边</td></tr>
<tr><td class="mono">2 正圆</td><td>圆心+半径</td><td>空心描边</td></tr>
<tr><td class="mono">3 椭圆</td><td>圆心+长短轴</td><td>空心描边</td></tr>
<tr><td class="mono">4 圆弧</td><td>圆心+长短轴+起止角</td><td>椭圆弧</td></tr>
<tr><td class="mono">5 浮点数</td><td>位置+字号+值</td><td>32 位整数 ÷1000, 显示 3 位小数</td></tr>
<tr><td class="mono">6 整数</td><td>位置+字号+值</td><td>32 位有符号整数</td></tr>
<tr><td class="mono">7 字符</td><td>位置+字号+内容</td><td>≤30 字节 ASCII; 字号字段 = 字号/10</td></tr></table>
<h3>颜色 (9 种, 0~8)</h3>
<p>main(己方色) · 黄 · 绿 · 橙 · 紫 · 粉 · 青 · 黑 · 白。设计器不区分红蓝方：main 只发协议枚举 0，实际红/蓝由客户端按己方颜色渲染；仿真器用固定色示意。其余渲染色即协议实测色。</p>
<h3>工程署名 / 来源</h3>
<p>点击顶栏战队名, 或 导出 → 工程署名…, 填写战队 / 作者 / 备注。信息写入工程 <span class="mono-x">meta</span>,
随 .json / .rmui 导出, 并写入生成的 C 代码头注释与 README; <b>不进入 0x0301 协议数据</b>。
本工具导入带署名的文件后, 顶栏与组件库顶部会显示来源。南航设计器会忽略未知的 <span class="mono-x">meta</span> 字段。</p>
<h3>串口协议 (0x0301 机器人交互数据)</h3>
<table><tr><th>子内容 ID</th><th>内容</th></tr>
<tr><td class="mono">0x0100</td><td>删除图层 (2B: 操作+图层号, 操作 1=指定图层 2=全部)</td></tr>
<tr><td class="mono">0x0101/0102/0103/0104</td><td>绘制 1/2/5/7 个图形 (15B/图形, 不足补零)</td></tr>
<tr><td class="mono">0x0110</td><td>字符串 (15B 图形配置 + 30B 内容)</td></tr></table>
<p>帧格式: <span class="mono-x">0xA5 | data_length | seq | CRC8 | 0x0301 | content_id | sender_id | receiver_id | payload | CRC16</span>。
receiver_id = 机器人 ID + 0x100(选手端)。2027 机器人 ID: 1 重装、3~5 步兵、6 空中、7 哨兵、8 飞镖、9 雷达; 2 保留; 10/11 基地/前哨。蓝方 +100。CRC16 为 IBM/ARC(0xA001, 初值 0xFFFF)。</p>
<h3>南航 .rmui 互换</h3>
<p>支持导入 .rmui v2 和旧版平铺 .rmui 文件。保留原始长名字与 Static/Update/Change 分组；协议名自动生成唯一 3 字节。
若文件只有对象清单、坐标等几何为 null，会按网格摆放占位对象并在 toast 提示，请手动定位。</p>
<p>导出时将无法用于 C 的帧名、分组和标签转换为兼容标识符。重新导入 Studio 可恢复原来的显示名称。</p>
<h3>串口闭环</h3>
<p>顶栏「串口」→ 连接 Web Serial。To Referee 自动清屏并按 50ms/包发当前 Frame；
From Robot 校验长度/CRC，解码 0x0100/0101/0102/0103/0104/0110 并镜像到画布。
0x0301 无 Frame 字段，一次监视一屏；监视时面板收起为浮动条，画布可见。</p>
<h3>硬约束</h3>
<ul>
<li>单包 ≤7 图形; 整包 ≤127B; 30Hz 上限; 1000ms 字节预算 3720(雷达/哨兵 5120)</li>
<li>字符单独成包，一个字符串约占 7 个普通图形的带宽；动态字符要定宽补空格</li>
<li>当前帧名称唯一（修改和删除按名称定位）；每包最多 7 个图形</li>
<li>推荐节奏: 每 100ms 发一包 — 播放演示即按此节奏</li>
</ul>
<h3>图层拖拽 / 内联文字</h3>
<p>在「图层」页签把图形行拖到另一个图层可直接改图层；多选时拖动会移动整组选中项。
在画布上双击文字对象进入内联编辑，<kbd>Enter</kbd> 提交、<kbd>Esc</kbd> 取消；两者都可 <kbd>Ctrl+Z</kbd> 撤销。</p>
<h3>工作区 / 工程树</h3>
<p>设计工作区左侧可切换样式、场景、图层和组件。</p>
<p>工程与帧行：单击选中，<kbd>F2</kbd> 或双击改名，<kbd>Enter</kbd> 打开；删除按钮在行尾悬停出现。导入总是新增工程，不覆盖当前设计。</p>
<h3>动态 UI / C 代码</h3>
<p>选中图形 → 属性面板「动态绑定」启用信号与效果；可填「状态文本 / 状态颜色」映射（如 0:OFF, 1:ON）。工程树「动态逻辑」编辑信号波形/周期/范围、step 步值和固定注入值，保存后播放即可联动。</p>
<p>波形：<b>sine</b> 正弦平滑往复(热量/功率)；<b>triangle</b> 三角线性升降(血量/电量)；<b>saw</b> 锯齿爬升后归零(充能/计时)；<b>square</b> 方波在最小/最大间硬切(开关)；<b>step</b> 步进按「步值」逐段切换(档位/状态机)。周期是一轮秒数，固定值用于模拟串口当前状态。</p>
<p>工程树「C 代码」打开工程内编辑器：可改 <span class="mono-x">rm_ui.h / rm_ui.c / README / CMakeLists</span>，保存后导出优先使用工程内版本；「重新生成」按当前设计覆盖草稿。</p>
<h3>C 代码反向导入 / 工程组件库</h3>
<p>C 工程导入可多选 <span class="mono-x">.c / .h</span>（头文件提供宏）。自动识别本工具 <span class="mono-x">rm_ui.c</span>、南航 RM_UI_Generator 指针+宏+strcpy 格式、<span class="mono-x">referee_ui_*_draw(...)</span> 调用风格、指定初始化结构体和原始 0x0301 字节数组；导入后设计检查器会提供「导入状态」，从 C 的 app.spin_mode / friction_on / loader_on / load_mode / fire_tier / auto_aim 等字段选择真实模式，画布按 C 映射立即切换；也可在检查器的「工程信号」里查看对应信号。组件库「导入组件」也支持 C 文件，解析后选择分类保存到当前工程。「分享组件」直接保存到当前工程组件库（含「战队预设」分类），随工程 .json 保存，不需要 GitHub；如要发给队友，再用「保存并下载」或「保存并复制」。</p>
<p>C 代码默认「混合」模式：<span class="mono-x">init()</span> 发送全部对象；<span class="mono-x">update()</span> 只检查整数/浮点和已启用动态绑定的图形/文字，变化才发包。未绑定的静态标签和图形只发一次，例如 POWER: 常驻、35 动态刷新。注意前缀和数值要画成两个对象（文字 + 整数/浮点），协议不支持替换同一个字符串的局部内容。</p>
<h3>选择、缩放与旋转</h3>
<p>选中图形或组件后，包围盒显示 <b>4 条边 + 4 个角</b>共 8 个缩放手柄；拖角默认自由改宽高，按住 <kbd>Shift</kbd> 锁定比例。拖顶部的圆形手柄可旋转，<kbd>Shift</kbd> 吸附 15°。</p>
<p>也可以按 <kbd>Q</kbd> 或点画布工具栏的「旋转」工具：点选组件后直接在画布拖动，组件会跟随鼠标方向连续旋转，支持超过 360°。</p>
<p>空白处 <kbd>Shift</kbd>+拖拽 = 框选；空白处直接拖拽 = 平移视图；<kbd>Ctrl</kbd>/<kbd>Shift</kbd> 点击加减选（Shift+点击不进入框选）。<kbd>Space</kbd>+拖拽选中图形可任意角旋转；在空白处 <kbd>Space</kbd>+拖拽仍是平移。右键菜单提供 ±90°、180°、45°、水平/垂直翻转。</p>
<p>0x0301 没有全局旋转/缩放字段，变换会烘焙到协议几何：直线端点、圆弧角度精确变换；矩形转到 90° 的整数倍仍是矩形，任意角会拆成 4 条线；正圆非等比缩放会转成椭圆；椭圆/椭圆弧任意角旋转用折线近似。字符/数字没有字形角度，旋转/翻转时只移动锚点并保持文字正向，界面会提示。</p>
<h3>快捷键</h3>
<p><kbd>V</kbd> 选择 <kbd>Q</kbd> 旋转 <kbd>L</kbd> 直线 <kbd>R</kbd> 矩形 <kbd>C</kbd> 圆 <kbd>E</kbd> 椭圆 <kbd>A</kbd> 弧 <kbd>T</kbd> 字符 <kbd>I</kbd> 整数 <kbd>F</kbd> 浮点 ·
<kbd>Del</kbd> 删除 · <kbd>Ctrl+Z/Y</kbd> 撤销重做 · <kbd>Ctrl+C/V/D</kbd> 复制/粘贴/副本 · 方向键微调(Shift×10) ·
<kbd>Space</kbd>+拖拽选中图形旋转；空白处平移 · 滚轮缩放 · <kbd>G</kbd> 吸附 · <kbd>P</kbd> 播放 · <kbd>Esc</kbd> 停止 · <kbd>F1</kbd> 帮助</p>
<p>多选后右键可对齐/等距；拖动/绘制时按住 <kbd>Alt</kbd> 临时关闭吸附，<kbd>Shift</kbd> 约束水平/垂直/正方形。角点缩放按 <kbd>Shift</kbd> 锁定比例，旋转按 <kbd>Shift</kbd> 吸附 15°。</p>
<h3>2027 赛季 · 自定义客户端</h3>
<p>自定义客户端(Protobuf v3 + MQTT, 图传 UDP:3334 HEVC 60fps 1080p)没有 UI 绘制消息 —
客户端界面由战队自行渲染; 机器人侧 UI 仍走裁判系统串口 0x0301。本仿真器的导出物
(C 代码 / .bin / .rmui) 均面向串口 UI 通路, 兼容南航 RM-UI-Designer。</p>
`;

/* ============ 启动渲染 ============ */
renderMeta();
renderHistoryButtons();
renderProjects();
renderTools();

initDrawControls();
renderPresets();
if (RMU.loadSharedComponents) {
  RMU.loadSharedComponents().then(list => { if (list.length) renderPresets(); }).catch(() => {});
}
renderFigList();
renderChecks();
renderStats();
renderEmptyHint();
renderSelReadout();
let initialMode = 'layers';
try { initialMode = localStorage.getItem(LEFT_MODE_KEY) || 'layers'; } catch (e) { /* ignore */ }
setLeftMode(initialMode);
lastSelectedKey = Model.s.selected.join(',');
lastFrameKey = Model.cur() + ':' + Model.curFigs().length;
/* ============ 固件仿真 ============ */
Workbench.initialize(toast);
if (firstLaunch && !Model.curFigs().length) buildTemplate('studio', true);

/* PWA: 安装/离线由 service worker 提供; file:// 下不注册 */
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}
})();
