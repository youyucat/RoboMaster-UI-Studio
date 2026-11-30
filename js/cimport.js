/* ============================================================
 * RM-JIT-UI / cimport.js —— 从本工具生成的 rm_ui.c 反向导入
 *
 * 只解析本工具生成的初始化函数格式:
 *   void rm_ui_<frame>_init(void) { ... rm_ui_<frame>_<name>... }
 * 支持混合/静态/动态三种生成模式；头文件只有声明，不能单独导入。
 * ============================================================ */
'use strict';
(function() {
const RMU = window.RMU;
const TYPES = ['line', 'rect', 'round', 'ellipse', 'arc', 'float', 'int', 'text'];
const COLORS = ['main', 'yellow', 'green', 'orange', 'purple', 'pink', 'cyan', 'black', 'white'];

function cint(expr) {
  let s = String(expr == null ? '' : expr).trim();
  s = s.replace(/^\((?:u?int(?:8|16|32|64)_t|unsigned(?:\s+int)?|signed(?:\s+int)?|int|long|short|char)\)\s*/, '').trim();
  if (/^0x[0-9a-f]+$/i.test(s)) return parseInt(s, 16);
  const n = Number(s);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}

function bitsSigned(c, d, e) {
  let u = ((c & 0x3ff) | ((d & 0x7ff) << 10) | ((e & 0x7ff) << 21)) >>> 0;
  if (u & 0x80000000) u -= 0x100000000;
  return u;
}

function matchingBrace(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseTextArrays(text) {
  const map = new Map();
  const re = /static\s+const\s+(?:u?int8_t|char)\s+(\w+)\s*\[\s*[^\]]*\]\s*=\s*(?:\{([^}]*)\}|"((?:[^"\\]|\\.)*)")/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[2] !== undefined) {
      const bytes = m[2].split(',').map(s => cint(s)).filter(n => Number.isFinite(n));
      map.set(m[1], bytes);
    } else {
      const bytes = [];
      const s = m[3] || '';
      for (let i = 0; i < s.length; i++) {
        if (s[i] === '\\' && i + 1 < s.length) {
          const esc = s[++i];
          bytes.push(esc === 'n' ? 10 : esc === 't' ? 9 : esc.charCodeAt(0));
        } else bytes.push(s.charCodeAt(i) & 0xff);
      }
      map.set(m[1], bytes);
    }
  }
  return map;
}

function parseInitBody(body, frameKey, textArrays) {
  const re = /([A-Za-z_]\w*)(\.head)?\.(name\[(\d)\]|operate|type|layer|color|detail_a|detail_b|width|start_x|start_y|detail_c|detail_d|detail_e|len)\s*=\s*([^;]+);/g;
  const records = new Map();
  let m;
  while ((m = re.exec(body))) {
    const varName = m[1];
    let rec = records.get(varName);
    if (!rec) {
      rec = { varName, isText: !!m[2], name: [null, null, null], fields: {}, order: records.size };
      records.set(varName, rec);
    }
    if (m[2]) rec.isText = true;
    if (m[4] !== undefined) {
      rec.name[Number(m[4])] = cint(m[5]);
      rec.fields[`name${m[4]}`] = cint(m[5]);
    } else {
      rec.fields[m[3]] = cint(m[5]);
    }
  }
  const figs = [];
  for (const rec of records.values()) {
    const f = rec.fields;
    const typeCode = f.type;
    if (!Number.isFinite(typeCode) || !TYPES[typeCode]) continue;
    const type = TYPES[typeCode];
    const prefix = 'rm_ui_' + frameKey + '_';
    const suffix = rec.varName.startsWith(prefix) ? rec.varName.slice(prefix.length) : rec.varName;
    let name = rec.name.map(n => n == null ? '' : String.fromCharCode(n)).join('').trim();
    if (!name && /^[A-Za-z0-9_]{1,3}$/.test(suffix)) name = suffix;
    if (!name || !/^[\x20-\x7e]{1,3}$/.test(name)) name = '';
    const fig = {
      name,
      type,
      x: f.start_x || 0,
      y: f.start_y || 0,
      width: f.width || 2,
      color: COLORS[f.color] || 'main',
      layer: f.layer || 0,
    };
    if (type === 'line' || type === 'rect') {
      fig.x2 = f.detail_d || 0;
      fig.y2 = f.detail_e || 0;
    } else if (type === 'round') {
      fig.r = f.detail_c || 0;
    } else if (type === 'ellipse' || type === 'arc') {
      fig.rx = f.detail_d || 0;
      fig.ry = f.detail_e || 0;
      if (type === 'arc') { fig.a0 = f.detail_a || 0; fig.a1 = f.detail_b || 0; }
    } else if (type === 'float' || type === 'int') {
      fig.fontSize = f.detail_a || 20;
      const v = bitsSigned(f.detail_c || 0, f.detail_d || 0, f.detail_e || 0);
      fig.value = type === 'float' ? Math.round(v) / 1000 : v;
    } else if (type === 'text') {
      fig.fontSize = f.detail_a || 20;
      const bytes = textArrays.get(rec.varName + '_text') || [];
      const len = Math.max(0, Math.min(RMU.LIMITS.textMax, f.len || f.detail_b || bytes.length));
      fig.text = bytes.slice(0, len).map(b => String.fromCharCode(b)).join('').replace(/\0+$/, '');
    }
    if (!fig.name) fig.name = RMU.nextName(figs);
    while (figs.some(x => x.name === fig.name)) fig.name = RMU.nextName(figs);
    figs.push(fig);
  }
  return figs;
}

function parseProject(text, filename) {
  text = String(text || '');
  const textArrays = parseTextArrays(text);
  const project = RMU.emptyProject();
  project.frames = {};
  project.components = [];
  project.robotSeason = 2027;
  const initRe = /void\s+(rm_ui_\w+)_init\s*\(\s*void\s*\)\s*\{/g;
  let m;
  while ((m = initRe.exec(text))) {
    const open = text.indexOf('{', m.index);
    const end = matchingBrace(text, open);
    if (end < 0) continue;
    const func = m[1];
    const key = func.replace(/^rm_ui_/, '');
    const before = text.slice(Math.max(0, m.index - 500), m.index);
    const frameMatches = [...before.matchAll(/Frame:\s*([^\n(]+?)\s+\(figures=/g)];
    const fm = frameMatches.length ? frameMatches[frameMatches.length - 1] : null;
    let frameName = fm ? fm[1].trim() : key;
    while (project.frames[frameName]) frameName += '_' + Object.keys(project.frames).length;
    const figs = parseInitBody(text.slice(open + 1, end), key, textArrays);
    project.frames[frameName] = figs;
  }
  const keys = Object.keys(project.frames);
  if (!keys.length) throw new Error('未找到 rm_ui_*_init()；请选择本工具生成的 rm_ui.c（.h 只有声明）');
  project.cur = keys.find(k => project.frames[k].length) || keys[0];
  const rid = text.match(/uint16_t\s+rm_ui_robot_id\s*=\s*(\d+)\s*;/);
  if (rid) project.robotId = Number(rid[1]) || 1;
  const meta = {};
  const head = text.slice(0, 2500);
  const team = head.match(/^\s*\*\s*战队:\s*(.+)$/m);
  const source = head.match(/^\s*\*\s*来源:\s*(.+)$/m);
  const note = head.match(/^\s*\*\s*备注:\s*(.+)$/m);
  if (team) meta.teamName = team[1].trim();
  if (source) meta.source = source[1].trim();
  if (note) meta.note = note[1].trim();
  if (Object.keys(meta).length) project.meta = Object.assign({ teamName: '', source: '', note: '' }, meta);
  Object.defineProperty(project, '_importInfo', {
    value: {
      total: keys.reduce((a, k) => a + project.frames[k].length, 0),
      frames: keys.length,
      fromC: true,
      sourceName: String(filename || ''),
    },
    enumerable: false,
  });
  return project;
}

function parseComponent(text, filename) {
  const project = parseProject(text, filename);
  const keys = Object.keys(project.frames);
  const frame = keys.find(k => project.frames[k].length) || keys[0];
  const figs = project.frames[frame] || [];
  if (!figs.length) throw new Error('C 代码里没有可导入的图形');
  const base = String(filename || 'C 导入组件').replace(/\.[^.]+$/, '').replace(/^rm_ui_?/, '') || 'C 导入组件';
  return {
    name: base.slice(0, 40),
    category: '趣味组件',
    team: (project.meta && project.meta.teamName) || '',
    source: (project.meta && project.meta.source) || '从 C 代码导入',
    desc: '从 rm_ui.c 恢复的组件',
    figs,
  };
}

RMU.importCProject = parseProject;
RMU.importCComponent = parseComponent;
})();
