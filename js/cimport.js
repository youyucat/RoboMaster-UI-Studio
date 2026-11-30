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
  if (s.length === 3 && s[0] === "'" && s[2] === "'") return s.charCodeAt(1);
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


function stripCComments(s) {
  return String(s || '').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
}

function parseMacros(text) {
  const macros = new Map();
  const re = /^[ \t]*#define[ \t]+([A-Za-z_]\w*)(?!\()[\t ]+(.+)$/gm;
  let m;
  while ((m = re.exec(text))) {
    const name = m[1];
    if (/^(__|RM_UI_|UI_)/.test(name)) continue;
    const val = stripCComments(m[2]).trim();
    if (val) macros.set(name, val);
  }
  return macros;
}

function evalExpr(expr, macros, depth) {
  depth = depth || 0;
  if (depth > 10) return 0;
  let s = stripCComments(expr).trim();
  if (!s) return 0;
  if (s.length === 3 && s[0] === "'" && s[2] === "'") return s.charCodeAt(1);
  if (s.length === 4 && s[0] === "'" && s[1] === "\\" && s[3] === "'") {
    return s[2] === 'n' ? 10 : s[2] === 't' ? 9 : s.charCodeAt(2);
  }
  s = s.replace(/\(\s*(?:u?int(?:8|16|32|64)_t|unsigned(?:\s+int)?|signed(?:\s+int)?|int|long|short|float|double)\s*\)/g, '');
  s = s.replace(/\b([A-Za-z_]\w*)\b/g, name => {
    if (!macros.has(name)) return '0';
    return '(' + evalExpr(macros.get(name), macros, depth + 1) + ')';
  });
  s = s.replace(/\b0[xX][0-9a-fA-F]+\b/g, m => String(parseInt(m, 16)));
  s = s.replace(/\b(\d+)[uUlL]+\b/g, '$1');
  if (!/^[\d\s+\-*/().%]+$/.test(s)) return 0;
  try {
    const v = Function('"use strict";return (' + s + ')')();
    return Number.isFinite(v) ? Math.trunc(v) : 0;
  } catch (e) { return 0; }
}

function initFunctionBodies(text) {
  const out = [];
  const re = /void\s+([A-Za-z_]\w*)\s*\([^)]*\)\s*\{/g;
  let m;
  while ((m = re.exec(text))) {
    if (!/init/i.test(m[1])) continue;
    const open = text.indexOf('{', m.index);
    const end = matchingBrace(text, open);
    if (end < 0) continue;
    out.push(text.slice(open + 1, end));
  }
  return out;
}

function decodeCString(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && i + 1 < s.length) {
      const e = s[++i];
      if (e === 'n') out += '\n';
      else if (e === 't') out += '\t';
      else if (e === 'r') out += '\r';
      else if (e === '0') out += '\0';
      else out += e;
    } else out += s[i];
  }
  return out.replace(/\0+$/, '');
}

function typeHint(name) {
  const s = String(name || '').toLowerCase();
  if (s.includes('line')) return 'line';
  if (s.includes('rect')) return 'rect';
  if (s.includes('round')) return 'round';
  if (s.includes('ellipse')) return 'ellipse';
  if (s.includes('arc')) return 'arc';
  if (s.includes('string') || s.includes('text')) return 'text';
  if (s.includes('number') || s.includes('float') || s.includes('int')) return 'number';
  return '';
}

function genericFigure(rec, figs) {
  const f = rec.fields || {};
  const typeCode = f.type != null ? f.type : (f.figure_type != null ? f.figure_type : f.figure_tpye);
  const hint = rec.hint || '';
  const codeFromHint = { line: 0, rect: 1, round: 2, ellipse: 3, arc: 4, text: 7 }[hint];
  const code = typeCode != null ? typeCode : codeFromHint;
  if (code == null || !TYPES[code]) return null;
  const type = TYPES[code];
  let name = '';
  if (rec.nameBytes) name = rec.nameBytes.map(n => String.fromCharCode(n)).join('').trim();
  if (!/^[\x20-\x7e]{1,3}$/.test(name)) name = '';
  if (!name) name = RMU.nextName(figs);
  while (figs.some(x => x.name === name)) name = RMU.nextName(figs);
  const fig = {
    name,
    label: String(rec.varName || '').replace(/^ui_/, ''),
    type,
    x: f.x != null ? f.x : (f.start_x || 0),
    y: f.y != null ? f.y : (f.start_y || 0),
    width: f.width || 2,
    color: COLORS[f.color] || 'main',
    layer: f.layer || 0,
  };
  if (type === 'line' || type === 'rect') {
    fig.x2 = f.x2 != null ? f.x2 : (f.end_x || 0);
    fig.y2 = f.y2 != null ? f.y2 : (f.end_y || 0);
  } else if (type === 'round') {
    fig.r = f.r || 0;
  } else if (type === 'ellipse' || type === 'arc') {
    fig.rx = f.rx || 0;
    fig.ry = f.ry || 0;
    if (type === 'arc') {
      fig.a0 = f.a0 != null ? f.a0 : (f.start_angle || 0);
      fig.a1 = f.a1 != null ? f.a1 : (f.end_angle || 0);
    }
  } else if (type === 'float' || type === 'int') {
    fig.fontSize = f.fontSize != null ? f.fontSize : (f.font_size || 20);
    const raw = f.number != null ? f.number : (f.value || 0);
    const expr = rec.exprs && rec.exprs.number;
    fig.value = type === 'float' ? (/\./.test(expr || '') && !/[A-Za-z_]/.test(expr || '') ? Number(expr) : raw / 1000) : raw;
  } else if (type === 'text') {
    fig.fontSize = f.fontSize != null ? f.fontSize : (f.font_size || 20);
    fig.text = String(rec.text || f.text || '').slice(0, RMU.LIMITS.textMax);
  }
  return fig;
}


function rawFigureFromBytes(bytes, off, label, figs) {
  let v = 0n;
  for (let k = 14; k >= 3; k--) v = (v << 8n) | BigInt(bytes[off + k] & 0xff);
  let shift = 0n;
  const take = bits => {
    const x = Number((v >> shift) & ((1n << BigInt(bits)) - 1n));
    shift += BigInt(bits);
    return x;
  };
  const operate = take(3), type = take(3), layer = take(4), color = take(4);
  const a = take(9), b = take(9), width = take(10), x = take(11), y = take(11);
  const c = take(10), d = take(11), e = take(11);
  const rec = {
    varName: label, frame: '', index: null, hint: '',
    fields: { type, layer, color, width, x, y }, exprs: {}, text: '',
    nameBytes: [bytes[off], bytes[off + 1], bytes[off + 2]],
  };
  if (type === 0 || type === 1) { rec.fields.x2 = d; rec.fields.y2 = e; }
  else if (type === 2) rec.fields.r = c;
  else if (type === 3 || type === 4) {
    rec.fields.rx = d; rec.fields.ry = e;
    if (type === 4) { rec.fields.a0 = a; rec.fields.a1 = b; }
  } else if (type === 5 || type === 6) {
    rec.fields.fontSize = a;
    rec.fields.number = bitsSigned(c, d, e);
  } else if (type === 7) rec.fields.fontSize = a;
  return genericFigure(rec, figs);
}

function parseByteFrames(text) {
  const figs = [];
  const arrays = [...text.matchAll(/(?:static\s+)?(?:const\s+)?(?:u?int8_t|unsigned\s+char|char)\s+\w+\s*\[[^\]]*\]\s*=\s*\{([^}]*)\}/g)];
  for (const arr of arrays) {
    let bytes;
    try { bytes = arr[1].split(',').map(x => cint(x) & 0xff); } catch (e) { continue; }
    for (let i = 0; i + 15 < bytes.length; i++) {
      if (bytes[i] !== 0xA5) continue;
      const dataLen = bytes[i + 1] | (bytes[i + 2] << 8);
      const total = 9 + dataLen;
      if (total < 15 || i + total > bytes.length) continue;
      const cmd = bytes[i + 5] | (bytes[i + 6] << 8);
      if (cmd !== 0x0301) continue;
      const content = bytes[i + 7] | (bytes[i + 8] << 8);
      const off = i + 13;
      const payloadLen = dataLen - 6;
      if (content === 0x0110 && payloadLen >= 45) {
        const head = bytes.slice(off, off + 15);
        const fig = rawFigureFromBytes(head, 0, 'raw_text_' + figs.length, figs);
        if (fig) {
          let s = '';
          for (let k = 0; k < 30; k++) {
            const ch = bytes[off + 15 + k];
            if (!ch) break;
            s += String.fromCharCode(ch);
          }
          fig.type = 'text';
          fig.text = s.slice(0, RMU.LIMITS.textMax);
          figs.push(fig);
        }
      } else if (content >= 0x0101 && content <= 0x0104) {
        const n = content === 0x0101 ? 1 : content === 0x0102 ? 2 : content === 0x0103 ? 5 : 7;
        if (payloadLen < n * 15) continue;
        for (let k = 0; k < n; k++) {
          const fig = rawFigureFromBytes(bytes, off + k * 15, 'raw_fig_' + figs.length, figs);
          if (fig) figs.push(fig);
        }
      }
    }
  }
  return figs;
}


function matchingParen(text, open) {
  let depth = 0;
  let quote = '';
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitArgs(text) {
  const out = [];
  let cur = '', depth = 0, quote = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      cur += ch;
      if (ch === '\\' && i + 1 < text.length) { cur += text[++i]; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '(' || ch === '{' || ch === '[') depth++;
    else if (ch === ')' || ch === '}' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function unquote(s) {
  s = String(s == null ? '' : s).trim();
  if ((s[0] === '"' && s[s.length - 1] === '"') || (s[0] === "'" && s[s.length - 1] === "'")) {
    return decodeCString(s.slice(1, -1));
  }
  return s;
}


function collectCallStates(src, macros) {
  const map = new Map();
  const callRe = /\b([A-Za-z_]\w*_draw)\s*\(/g;
  let m;
  while ((m = callRe.exec(src))) {
    const fn = m[1].toLowerCase();
    if (!(fn.includes('char') || fn.includes('text') || fn.includes('string'))) continue;
    const open = src.indexOf('(', m.index);
    const end = matchingParen(src, open);
    if (end < 0) continue;
    const args = splitArgs(src.slice(open + 1, end));
    const label = unquote(args[1]);
    if (!label || !/^[\x20-\x7e]{1,3}$/.test(label)) continue;
    const expr = args[9] || '';
    const texts = [];
    for (const sm of expr.matchAll(/"([^"]*)"/g)) {
      const t = decodeCString(sm[1]);
      if (t && !t.includes('%')) texts.push(t);
    }
    if (!texts.length) continue;
    let color = null;
    const rawColor = String(args[4] || '').trim();
    const ids = [...rawColor.matchAll(/\b([A-Za-z_]\w*)\b/g)].map(x => x[1]);
    if (ids.length && ids.every(id => macros.has(id))) color = COLORS[evalExpr(rawColor, macros)] || null;
    else if (!ids.length) color = COLORS[evalExpr(rawColor, macros)] || null;
    const rec = map.get(label) || { states: [] };
    for (const t of texts) {
      if (!rec.states.some(s => s.text === t && s.color === color)) rec.states.push({ text: t, color });
    }
    map.set(label, rec);
  }
  return map;
}

function attachImportedDynamics(project, statesMap) {
  const dyn = RMU.Dynamic.normalize(project.dynamic);
  let n = 0;
  for (const fig of project.frames[Object.keys(project.frames)[0]] || []) {
    const rec = statesMap.get(fig.name) || statesMap.get(fig.label);
    if (!rec || rec.states.length < 2) continue;
    if (dyn.signals.length >= 16) break;
    const id = 'cimp_' + (++n);
    const states = rec.states;
    dyn.signals.push({
      id, name: 'C ' + (fig.label || fig.name), min: 0, max: states.length - 1,
      period: Math.max(4, states.length * 2), wave: 'step',
      phase: 0, steps: states.map((_, i) => i), unit: '',
    });
    const textMap = {}, colorMap = {};
    states.forEach((s, i) => {
      textMap[i] = s.text;
      colorMap[i] = s.color || fig.color;
    });
    fig.dyn = {
      enabled: true, signal: id, effect: 'state', min: 0, max: states.length - 1,
      decimals: 0, textMap, colorMap,
    };
  }
  project.dynamic = dyn;
}

function parseCallProject(text, filename) {
  const src = stripCComments(text);
  const macros = parseMacros(src);
  const UI_DEFAULTS = {
    UI_Color_Main: 0, UI_Color_Yellow: 1, UI_Color_Green: 2, UI_Color_Orange: 3,
    UI_Color_Purplish_red: 4, UI_Color_Pink: 5, UI_Color_Cyan: 6, UI_Color_Black: 7, UI_Color_White: 8,
    UI_Graph_ADD: 1, UI_Graph_Change: 2, UI_Graph_Del: 3,
  };
  for (const [k, v] of Object.entries(UI_DEFAULTS)) if (!macros.has(k)) macros.set(k, String(v));
  for (const m of src.matchAll(/\bUI_Color_(\w+)\s*=\s*(\d+)/g)) macros.set('UI_Color_' + m[1], m[2]);
  for (const m of src.matchAll(/\bUI_Graph_(\w+)\s*=\s*(\d+)/g)) macros.set('UI_Graph_' + m[1], m[2]);
  const arrays = new Map();
  for (const m of src.matchAll(/(?:static\s+)?(?:const\s+)?(?:u?int\d*_t|unsigned|int|long)\s+(\w+)\s*\[[^\]]*\]\s*=\s*\{([^}]*)\}/g)) {
    arrays.set(m[1], m[2].split(',').map(x => cint(x)));
  }
  const bodies = initFunctionBodies(src);
  if (!bodies.length) throw new Error('未找到 UI 初始化函数');
  const stringVars = new Map();
  const figs = [];
  const num = expr => {
    let e = String(expr == null ? '0' : expr).trim();
    e = e.replace(/([A-Za-z_]\w*)\s*\[\s*(\d+)\s*\]/g, (all, name, idx) => {
      const arr = arrays.get(name);
      return arr && Number(idx) < arr.length ? String(arr[Number(idx)]) : '0';
    });
    return evalExpr(e, macros);
  };
  const textValue = (fmt, args) => {
    let out = unquote(fmt);
    if (!/%[sdif]/.test(out)) return out;
    let vi = 0;
    return out.replace(/%[sdif]/g, () => {
      const a = args[vi++];
      if (a == null) return '';
      const q = unquote(a);
      if (q !== a) return q;
      const mapped = stringVars.get(a.trim());
      return mapped != null ? mapped : a.trim();
    });
  };
  for (const body of bodies) {
    const callRe = /\b([A-Za-z_]\w*(?:_draw|status_text))\s*\(/g;
    let m;
    while ((m = callRe.exec(body))) {
      const open = body.indexOf('(', m.index);
      const end = matchingParen(body, open);
      if (end < 0) continue;
      const args = splitArgs(body.slice(open + 1, end));
      const fn = m[1].toLowerCase();
      if (fn.includes('status_text')) {
        if (args.length >= 2) {
          const v = unquote(args[1]);
          if (v) stringVars.set(args[0].trim(), v);
        }
        continue;
      }
      if (!fn.includes('_draw')) continue;
      let type = '', fields = {}, text = '';
      if (fn.includes('line')) {
        type = 'line';
        fields = { type: 0, width: num(args[5]), x: num(args[6]), y: num(args[7]), x2: num(args[8]), y2: num(args[9]) };
      } else if (fn.includes('rectangle') || fn.includes('rect')) {
        type = 'rect';
        fields = { type: 1, width: num(args[5]), x: num(args[6]), y: num(args[7]), x2: num(args[8]), y2: num(args[9]) };
      } else if (fn.includes('circle')) {
        type = 'round';
        fields = { type: 2, width: num(args[5]), x: num(args[6]), y: num(args[7]), r: num(args[8]) };
      } else if (fn.includes('oval') || fn.includes('ellipse')) {
        type = 'ellipse';
        fields = { type: 3, width: num(args[5]), x: num(args[6]), y: num(args[7]), rx: num(args[8]), ry: num(args[9]) };
      } else if (fn.includes('arc')) {
        type = 'arc';
        fields = { type: 4, a0: num(args[5]), a1: num(args[6]), width: num(args[7]), x: num(args[8]), y: num(args[9]), rx: num(args[10]), ry: num(args[11]) };
      } else if (fn.includes('float') || fn.includes('double')) {
        type = 'float';
        fields = { type: 5, fontSize: num(args[5]), width: num(args[7]), x: num(args[8]), y: num(args[9]), number: num(args[10]) };
      } else if (fn.includes('int')) {
        type = 'int';
        fields = { type: 6, fontSize: num(args[5]), width: num(args[6]), x: num(args[7]), y: num(args[8]), number: num(args[9]) };
      } else if (fn.includes('char') || fn.includes('text') || fn.includes('string')) {
        type = 'text';
        fields = { type: 7, fontSize: num(args[5]), width: num(args[6]), x: num(args[7]), y: num(args[8]) };
        text = textValue(args[9] || '""', args.slice(10));
      } else continue;
      const layer = num(args[3]);
      const color = num(args[4]);
      const label = unquote(args[1]) || ('call_' + figs.length);
      const rec = {
        varName: label, frame: '', index: null, hint: type,
        fields: Object.assign(fields, { layer, color }), exprs: {}, text,
        nameBytes: /^[\x20-\x7e]{3}$/.test(label) ? label.split('').map(c => c.charCodeAt(0)) : [null, null, null],
      };
      const fig = genericFigure(rec, figs);
      if (fig) {
        if (figs.some(x => x.name === fig.name && x.type === fig.type && x.x === fig.x && x.y === fig.y)) continue;
        figs.push(fig);
      }
    }
  }
  if (!figs.length) throw new Error('未识别到 referee_ui_*_draw 调用');
  const statesMap = collectCallStates(src, macros);
  const p = RMU.emptyProject();
  p.frames = { default: figs };
  p.cur = 'default';
  p.components = [];
  p.robotSeason = 2027;
  const cLogic = RMU.parseCLogic ? RMU.parseCLogic(src, macros, statesMap) : { fields: [] };
  if (cLogic.fields && cLogic.fields.length) RMU.applyCLogic(p, cLogic);
  else attachImportedDynamics(p, statesMap);
  withoutReferenceBg(p);
  Object.defineProperty(p, '_importInfo', {
    value: { total: figs.length, frames: 1, fromC: true, sourceName: String(filename || ''), generic: true, warnings: [] },
    enumerable: false,
  });
  return p;
}

function parseGenericProject(text, filename) {
  const src = stripCComments(text);
  const macros = parseMacros(src);
  const UI_DEFAULTS = {
    UI_Color_Main: 0, UI_Color_Yellow: 1, UI_Color_Green: 2, UI_Color_Orange: 3,
    UI_Color_Purplish_red: 4, UI_Color_Pink: 5, UI_Color_Cyan: 6, UI_Color_Black: 7, UI_Color_White: 8,
    UI_Graph_ADD: 1, UI_Graph_Change: 2, UI_Graph_Del: 3,
  };
  for (const [k, v] of Object.entries(UI_DEFAULTS)) if (!macros.has(k)) macros.set(k, String(v));
  const unresolved = new Set();
  const byVar = new Map();
  const byFrameIndex = new Map();
  const byFrameOption = new Map();
  const order = [];
  const ptrRe = /([A-Za-z_]\w*)\s*\*\s*(?:const\s+)?([A-Za-z_]\w*)\s*=\s*(?:\(\s*[A-Za-z_]\w*\s*\*\s*\))?\s*&\s*(?:\(\s*)?([A-Za-z_]\w*)\s*\.\s*(?:data\s*\[\s*(\d+)\s*\]|option)\s*\)?\s*;/g;
  let m;
  while ((m = ptrRe.exec(src))) {
    const hint = typeHint(m[1]);
    const rec = {
      varName: m[2], frame: m[3],
      index: m[4] === undefined ? null : Number(m[4]),
      hint, fields: {}, exprs: {}, text: '', nameBytes: [null, null, null],
    };
    if (byVar.has(rec.varName)) continue;
    byVar.set(rec.varName, rec);
    if (rec.index == null) byFrameOption.set(rec.frame, rec);
    else byFrameIndex.set(rec.frame + ':' + rec.index, rec);
    order.push(rec);
  }
  const body = initFunctionBodies(src).join('\n') || src;
  const setField = (rec, key, expr) => {
    if (!rec) return;
    const textExpr = String(expr).trim();
    for (const id of textExpr.matchAll(/\b([A-Za-z_]\w*)\b/g)) {
      if (!macros.has(id[1])) unresolved.add(id[1]);
    }
    rec.exprs[key] = textExpr;
    rec.fields[key] = evalExpr(expr, macros);
  };
  for (const a of body.matchAll(/([A-Za-z_]\w*)\s*->\s*(\w+)\s*=\s*([^;]+);/g)) {
    setField(byVar.get(a[1]), a[2], a[3]);
  }
  for (const a of body.matchAll(/([A-Za-z_]\w*)\s*\.\s*option\s*\.\s*(\w+)\s*=\s*([^;]+);/g)) {
    setField(byFrameOption.get(a[1]), a[2], a[3]);
  }
  for (const a of body.matchAll(/([A-Za-z_]\w*)\s*\.\s*data\s*\[\s*(\d+)\s*\]\s*\.\s*(\w+)\s*=\s*([^;]+);/g)) {
    const key = a[1] + ':' + a[2];
    let rec = byFrameIndex.get(key);
    if (!rec) {
      rec = { varName: a[1] + '_' + a[2], frame: a[1], index: Number(a[2]), hint: '', fields: {}, exprs: {}, text: '', nameBytes: [null, null, null] };
      byFrameIndex.set(key, rec);
      order.push(rec);
    }
    setField(rec, a[3], a[4]);
  }
  const dotFields = /(?<![\w.])([A-Za-z_]\w*)\s*\.\s*(figure_tpye|figure_type|type|operate_tpyel|operate|layer|color|start_x|start_y|end_x|end_y|r|rx|ry|start_angle|end_angle|font_size|width|number|str_length)\s*=\s*([^;]+);/g;
  for (const a of body.matchAll(dotFields)) {
    let rec = byVar.get(a[1]);
    if (!rec) {
      rec = { varName: a[1], frame: '', index: null, hint: '', fields: {}, exprs: {}, text: '', nameBytes: [null, null, null] };
      byVar.set(a[1], rec);
      order.push(rec);
    }
    setField(rec, a[2], a[3]);
  }
  for (const a of body.matchAll(/(?<![\w.])([A-Za-z_]\w*)\s*(?:->|\.)\s*figure_name\s*\[\s*(\d)\s*\]\s*=\s*([^;]+);/g)) {
    let rec = byVar.get(a[1]);
    if (!rec) {
      rec = { varName: a[1], frame: '', index: null, hint: '', fields: {}, exprs: {}, text: '', nameBytes: [null, null, null] };
      byVar.set(a[1], rec);
      order.push(rec);
    }
    rec.nameBytes[Number(a[2])] = evalExpr(a[3], macros);
  }
  for (const a of body.matchAll(/([A-Za-z_]\w*)\s*(?:->|\.)\s*string\s*=\s*"([^"]*)"/g)) {
    const rec = byVar.get(a[1]);
    if (rec) rec.text = decodeCString(a[2]);
  }
  for (const a of body.matchAll(/strcpy\s*\(\s*([^,;]+?)\s*,\s*"([^"]*)"\s*\)\s*;/g)) {
    const target = a[1].trim();
    let rec = null;
    const vm = target.match(/^([A-Za-z_]\w*)\s*(?:->|\.)\s*string$/);
    if (vm) rec = byVar.get(vm[1]);
    const om = target.match(/^([A-Za-z_]\w*)\s*\.\s*option\s*\.\s*string$/);
    if (om) rec = byFrameOption.get(om[1]);
    if (rec) rec.text = decodeCString(a[2]);
  }
  const addDesignated = (block, typeName, label) => {
    if (!/\.\s*(?:figure_tpye|figure_type|start_x|figure_name|start_y)/.test(block)) return;
    if (byVar.has(label)) return;
    const rec = { varName: label, frame: '', index: null, hint: typeHint(typeName), fields: {}, exprs: {}, text: '', nameBytes: [null, null, null] };
    const nm = block.match(/\.\s*figure_name\s*=\s*\{([^}]*)\}/);
    if (nm) {
      const parts = nm[1].split(',');
      for (let i = 0; i < Math.min(3, parts.length); i++) rec.nameBytes[i] = evalExpr(parts[i], macros);
    }
    const st = block.match(/\.\s*string\s*=\s*"([^"]*)"/);
    if (st) rec.text = decodeCString(st[1]);
    for (const f of block.matchAll(/\.\s*(\w+)\s*=\s*([^,}]+)/g)) {
      if (f[1] === 'figure_name' || f[1] === 'string') continue;
      setField(rec, f[1], f[2]);
    }
    byVar.set(label, rec);
    order.push(rec);
  };
  const singleRe = /([A-Za-z_]\w*)\s+([A-Za-z_]\w*)\s*=\s*\{/g;
  let sm;
  while ((sm = singleRe.exec(src))) {
    const open = src.indexOf('{', sm.index);
    const end = matchingBrace(src, open);
    if (end < 0) continue;
    addDesignated(src.slice(open + 1, end), sm[1], sm[2]);
  }
  const arrayRe = /([A-Za-z_]\w*)\s+([A-Za-z_]\w*)\s*\[[^\]]*\]\s*=\s*\{/g;
  let am;
  while ((am = arrayRe.exec(src))) {
    const open = src.indexOf('{', am.index);
    const end = matchingBrace(src, open);
    if (end < 0) continue;
    const body = src.slice(open + 1, end);
    let i = 0;
    for (let pos = 0; pos < body.length; pos++) {
      if (body[pos] !== '{') continue;
      const close = matchingBrace(body, pos);
      if (close < 0) break;
      addDesignated(body.slice(pos + 1, close), am[1], am[2] + '_' + (i++));
      pos = close;
    }
  }
  const figs = [];
  for (const rec of order) {
    const f = genericFigure(rec, figs);
    if (f) figs.push(f);
  }
  if (!figs.length) {
    const raw = parseByteFrames(src);
    if (raw.length) figs.push(...raw);
  }
  if (!figs.length) throw new Error('未能从 C 代码中识别图形（支持本工具 rm_ui.c 与南航 RM_UI_Generator 的指针/初始化格式）');
  const p = RMU.emptyProject();
  p.frames = { default: figs };
  p.cur = 'default';
  p.components = [];
  p.robotSeason = 2027;
  withoutReferenceBg(p);
  Object.defineProperty(p, '_importInfo', {
    value: {
      total: figs.length,
      frames: 1,
      fromC: true,
      sourceName: String(filename || ''),
      generic: true,
      warnings: unresolved.size ? [`未解析宏: ${[...unresolved].slice(0, 10).join(', ')}（请同时选择对应 .h 头文件）`] : [],
    },
    enumerable: false,
  });
  return p;
}

function withoutReferenceBg(project) {
  project.bg = Object.assign({ enabled: false, opacity: 0.45, custom: null }, project.bg || {}, { enabled: false, custom: null });
  return project;
}

function parseGeneratedProject(text, filename) {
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
  return withoutReferenceBg(project);
}

function parseProject(text, filename) {
  let generated = null;
  try {
    generated = parseGeneratedProject(text, filename);
    if (Object.keys(generated.frames).some(k => generated.frames[k].length)) return generated;
  } catch (e) { /* 不是本工具 rm_ui.c 格式，继续尝试通用 C 解析 */ }
  let genericError = null;
  try {
    const p = parseGenericProject(text, filename);
    if (Object.keys(p.frames).some(k => p.frames[k].length)) return p;
  } catch (e) { genericError = e; }
  return parseCallProject(text, filename);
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
    warnings: (project._importInfo && project._importInfo.warnings) || [],
  };
}

RMU.importCProject = parseProject;
RMU.importCComponent = parseComponent;
})();
