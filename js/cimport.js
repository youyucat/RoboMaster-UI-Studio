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
  let depth = 0, quote = '', lineComment = false, blockComment = false;
  for (let i = open; i < text.length; i++) {
    const ch = text[i], nx = text[i + 1];
    if (lineComment) {
      if (ch === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (ch === '*' && nx === '/') { blockComment = false; i++; }
      continue;
    }
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '/' && nx === '/') { lineComment = true; i++; continue; }
    if (ch === '/' && nx === '*') { blockComment = true; i++; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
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
  s = String(s || '');
  let out = '', quote = '', line = false, block = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i], nx = s[i + 1];
    if (line) {
      if (ch === '\n') { line = false; out += '\n'; }
      continue;
    }
    if (block) {
      if (ch === '*' && nx === '/') { block = false; i++; }
      continue;
    }
    if (quote) {
      out += ch;
      if (ch === String.fromCharCode(92) && i + 1 < s.length) { out += s[++i]; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '/' && nx === '/') { line = true; i++; continue; }
    if (ch === '/' && nx === '*') { block = true; i++; continue; }
    if (ch === '"' || ch === "'") { quote = ch; out += ch; continue; }
    out += ch;
  }
  return out;
}

function parseMacros(text) {
  const macros = new Map();
  const re = /^[ \t]*#define[ \t]+([A-Za-z_]\w*)(?!\()[\t ]+(.+)$/gm;
  let m;
  while ((m = re.exec(text))) {
    const name = m[1];
    if (/^__/.test(name)) continue;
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

function allFunctionBodies(text) {
  const out = [];
  const re = /void\s+([A-Za-z_]\w*)\s*\([^)]*\)\s*\{/g;
  let m;
  while ((m = re.exec(text))) {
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
    if (type === 'float') fig.decimals = f.decimals != null ? f.decimals : RMU.DEFAULT_DECIMALS;
  } else if (type === 'text') {
    fig.fontSize = f.fontSize != null ? f.fontSize : (f.font_size || 20);
    fig.text = String(rec.text || f.text || '').slice(0, RMU.LIMITS.textMax);
    /* 裁判系统客户端按等宽字符格排版，导入工程保留这个特征来对齐状态框 */
    fig.cell = true;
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


function braceBlocks(src) {
  const stack = [];
  const blocks = [];
  let quote = '';
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      if (ch === String.fromCharCode(92)) { i++; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '{') stack.push(i);
    else if (ch === '}' && stack.length) blocks.push({ open: stack.pop(), close: i });
  }
  return blocks;
}

function innermostBlock(blocks, pos) {
  let best = null;
  for (const b of blocks) {
    if (b.open < pos && pos < b.close && (!best || b.open > best.open)) best = b;
  }
  return best;
}

function shortStateLabels(names) {
  if (names.length < 2) return names.slice();
  const tokenize = s => s.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+|[^A-Za-z\d]+/g) || [s];
  const lists = names.map(tokenize);
  let k = 0;
  while (lists.every(t => t.length > k + 1 && t[k] === lists[0][k])) k++;
  if (k > 0) return lists.map(t => t.slice(k).join(''));
  return names.slice();
}

function geoFieldLabel(varName) {
  let s = String(varName || '').split('.').pop().replace(/^ui_/, '').replace(/_sts$/, '').replace(/_coord$/, '');
  const map = { cv: 'CV', ammoBox: '弹舱', ammo: '弹舱', chassis: '底盘', spin: '小陀螺', gun: '枪管', feedback: '反馈' };
  const parts = s.split('_').filter(Boolean).map(p => map[p] || p);
  return (parts.join(' ') || s) + ' 状态';
}

/* 识别 C 里的状态机：if/else 分支给枚举变量赋值时，同步更新坐标数组。
 * 典型写法：ui.ui_cv_sts = cvLOCK; ui.box_cv_sts_coord[0] = ...; */
function collectGeometryStates(src, macros) {
  const blocks = braceBlocks(src);
  const states = [];
  const arrs = [];
  const stateRe = /\b([A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)+)\s*=\s*([A-Za-z_]\w*)\s*;/g;
  const arrRe = /\b([A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)+)\s*\[\s*(\d+)\s*\]\s*=\s*([^;]+);/g;
  let m;
  while ((m = stateRe.exec(src))) {
    states.push({ pos: m.index, varName: m[1].replace(/\s+/g, ''), constName: m[2] });
  }
  while ((m = arrRe.exec(src))) {
    arrs.push({ pos: m.index, base: m[1].replace(/\s+/g, ''), index: Number(m[2]), expr: m[3].trim() });
  }
  states.sort((a, b) => a.pos - b.pos);
  const grouped = new Map();
  for (let i = 0; i < states.length; i++) {
    const st = states[i];
    const block = innermostBlock(blocks, st.pos);
    const blockEnd = block ? block.close : src.length;
    let rangeEnd = blockEnd;
    for (let j = i + 1; j < states.length; j++) {
      if (states[j].pos >= blockEnd) break;
      if (innermostBlock(blocks, states[j].pos) === block) { rangeEnd = states[j].pos; break; }
    }
    const byBase = new Map();
    for (const a of arrs) {
      if (a.pos <= st.pos || a.pos >= rangeEnd) continue;
      if (innermostBlock(blocks, a.pos) !== block) continue;
      if (!byBase.has(a.base)) byBase.set(a.base, {});
      byBase.get(a.base)[a.index] = a.expr;
    }
    if (!byBase.size) continue;
    if (!grouped.has(st.varName)) grouped.set(st.varName, new Map());
    const baseMap = grouped.get(st.varName);
    for (const [base, values] of byBase) {
      if (!baseMap.has(base)) baseMap.set(base, []);
      const list = baseMap.get(base);
      const key = JSON.stringify(values);
      if (!list.some(o => o.constName === st.constName && o.key === key)) {
        list.push({ constName: st.constName, key, values });
      }
    }
  }
  const out = new Map();
  for (const [varName, baseMap] of grouped) {
    for (const [base, rawOptions] of baseMap) {
      if (rawOptions.length < 2) continue;
      const labels = shortStateLabels(rawOptions.map(o => o.constName));
      const options = rawOptions.map((o, i) => ({ label: labels[i], values: o.values }));
      const prev = out.get(base);
      if (!prev || options.length > prev.options.length) out.set(base, { stateVar: varName, options });
    }
  }
  return out;
}

function geoBaseOf(expr, geoStates) {
  const names = new Set();
  for (const m of String(expr || '').matchAll(/\b([A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)+)\s*\[\s*\d+\s*\]/g)) {
    names.add(m[1].replace(/\s+/g, ''));
  }
  for (const n of names) if (geoStates.has(n)) return n;
  return null;
}

function resolveGeomExpr(expr, base, values, macros) {
  const s = String(expr || '');
  const parts = base.split('.');
  let out = '', i = 0;
  while (i < s.length) {
    const idx = s.indexOf(parts[0], i);
    if (idx < 0) { out += s.slice(i); break; }
    let j = idx, ok = true;
    for (let p = 0; p < parts.length; p++) {
      if (p > 0) {
        while (/\s/.test(s[j] || '')) j++;
        if (s[j] !== '.') { ok = false; break; }
        j++;
        while (/\s/.test(s[j] || '')) j++;
      }
      if (!s.startsWith(parts[p], j)) { ok = false; break; }
      j += parts[p].length;
    }
    if (!ok) { out += s.slice(i, idx + 1); i = idx + 1; continue; }
    let k = j;
    while (/\s/.test(s[k] || '')) k++;
    if (s[k] !== '[') { out += s.slice(i, idx + 1); i = idx + 1; continue; }
    k++;
    while (/\s/.test(s[k] || '')) k++;
    let ns = '';
    while (/[0-9]/.test(s[k] || '')) { ns += s[k]; k++; }
    while (/\s/.test(s[k] || '')) k++;
    if (s[k] !== ']' || !ns) { out += s.slice(i, idx + 1); i = idx + 1; continue; }
    k++;
    const val = values[Number(ns)];
    out += s.slice(i, idx) + (val != null ? '(' + val + ')' : s.slice(idx, k));
    i = k;
  }
  return evalExpr(out, macros);
}

function geometryFieldFor(fig, geomExprs, geoStates, macros) {
  if (!geomExprs) return null;
  const bases = new Set();
  for (const k of Object.keys(geomExprs)) {
    const b = geoBaseOf(geomExprs[k], geoStates);
    if (b) bases.add(b);
  }
  if (bases.size !== 1) return null;
  const base = [...bases][0];
  const info = geoStates.get(base);
  const keys = Object.keys(geomExprs);
  const options = [];
  for (const opt of info.options) {
    const geom = {};
    let ok = true;
    for (const k of keys) {
      const v = resolveGeomExpr(geomExprs[k], base, opt.values, macros);
      if (!Number.isFinite(v)) { ok = false; break; }
      geom[k] = v;
    }
    if (ok) options.push({ value: options.length, label: opt.label, geom });
  }
  if (options.length < 2) return null;
  const safe = base.replace(/[^A-Za-z0-9_]/g, '_');
  const target = String(fig.name || '').replace(/[^A-Za-z0-9_]/g, '_').slice(0, 8);
  return {
    key: 'geo_' + target + '_' + safe.slice(-3),
    label: geoFieldLabel(info.stateVar),
    target: fig.name,
    options,
  };
}

function geomDirectScore(exprs) {
  let n = 0;
  for (const e of Object.values(exprs || {})) {
    if (/^[A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)*\s*\[\s*\d+\s*\]$/.test(String(e).trim())) n++;
  }
  return n;
}

function collectCallStates(src, macros) {
  const map = new Map();
  const callRe = /\b([A-Za-z_]\w*_draw)\s*\(/gi;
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
  const bodies = allFunctionBodies(src);
  if (!bodies.length) throw new Error('未找到 C 函数体');
  const stringVars = new Map();
  const seenTargets = new Set();
  /* 只有真正被 ADD 过的图元才会出现在客户端上；只被 CHANGE 引用的名字是死代码。
   * 同时记录「是否被 CHANGE 过」来区分静态/动态。 */
  const addSeen = new Set();
  const changeSeen = new Set();
  /* 每个名字的全部调用记录，用于「客户端一致性诊断」：
   * 客户端对 CHANGE 的 color 不敏感、CHANGE 会移动对象、重复 ADD 会重建。 */
  const callLog = new Map();
  const figs = [];
  const geoStates = collectGeometryStates(src, macros);
  const geoFieldMap = new Map();
  const callColors = new Map();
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
    /* 兼容两种命名：
     *   南航/本工具  referee_ui_line_draw(...)
     *   TDT/跃鹿    UILineDraw(...)            ← 社区最主流，之前完全认不出
     */
    const callRe = /\b([A-Za-z_]\w*(?:_draw|Draw|status_text))\s*\(/g;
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
      if (!fn.endsWith('draw')) continue;
      let type = '', fields = {}, text = '', geomExprs = null;
      if (fn.includes('line')) {
        type = 'line';
        fields = { type: 0, width: num(args[5]), x: num(args[6]), y: num(args[7]), x2: num(args[8]), y2: num(args[9]) };
        geomExprs = { x: args[6], y: args[7], x2: args[8], y2: args[9] };
      } else if (fn.includes('rectangle') || fn.includes('rect')) {
        type = 'rect';
        fields = { type: 1, width: num(args[5]), x: num(args[6]), y: num(args[7]), x2: num(args[8]), y2: num(args[9]) };
        geomExprs = { x: args[6], y: args[7], x2: args[8], y2: args[9] };
      } else if (fn.includes('circle')) {
        type = 'round';
        fields = { type: 2, width: num(args[5]), x: num(args[6]), y: num(args[7]), r: num(args[8]) };
        geomExprs = { x: args[6], y: args[7], r: args[8] };
      } else if (fn.includes('oval') || fn.includes('ellipse')) {
        type = 'ellipse';
        fields = { type: 3, width: num(args[5]), x: num(args[6]), y: num(args[7]), rx: num(args[8]), ry: num(args[9]) };
        geomExprs = { x: args[6], y: args[7], rx: args[8], ry: args[9] };
      } else if (fn.includes('arc')) {
        type = 'arc';
        fields = { type: 4, a0: num(args[5]), a1: num(args[6]), width: num(args[7]), x: num(args[8]), y: num(args[9]), rx: num(args[10]), ry: num(args[11]) };
        geomExprs = { x: args[8], y: args[9], rx: args[10], ry: args[11] };
      } else if (fn.includes('float') || fn.includes('double')) {
        type = 'float';
        fields = { type: 5, fontSize: num(args[5]), decimals: num(args[6]), width: num(args[7]), x: num(args[8]), y: num(args[9]), number: num(args[10]) };
      } else if (fn.includes('int')) {
        type = 'int';
        fields = { type: 6, fontSize: num(args[5]), width: num(args[6]), x: num(args[7]), y: num(args[8]), number: num(args[9]) };
      } else if (fn.includes('char') || fn.includes('text') || fn.includes('string')) {
        type = 'text';
        const extraDigit = !fn.includes('referee_ui_char') && args.length >= 11;
        const wi = extraDigit ? 7 : 6, xi = extraDigit ? 8 : 7, yi = extraDigit ? 9 : 8, fi = extraDigit ? 10 : 9;
        fields = { type: 7, fontSize: num(args[5]), width: num(args[wi]), x: num(args[xi]), y: num(args[yi]) };
        text = textValue(args[fi] || '""', args.slice(fi + 1));
      } else continue;
      const layer = num(args[3]);
      const color = num(args[4]);
      const label = unquote(args[1]) || ('call_' + figs.length);
      /* 操作码: 1=ADD 2=CHANGE 3=DEL */
      const opCode = num(args[2]);
      if (opCode === 1) addSeen.add(label);
      else if (opCode === 2) changeSeen.add(label);
      if (opCode === 1 || opCode === 2) {
        if (!callLog.has(label)) callLog.set(label, []);
        callLog.get(label).push({
          op: opCode, type,
          x: Number(fields.x) || 0, y: Number(fields.y) || 0,
          fs: Number(fields.fontSize) || 0, w: Number(fields.width) || 0,
          color,
        });
      }
      if (type !== 'text' && type !== 'int' && type !== 'float') {
        const ck = COLORS[num(args[4])] || null;
        if (ck) {
          if (!callColors.has(label)) callColors.set(label, []);
          const list = callColors.get(label);
          if (!list.includes(ck)) list.push(ck);
        }
      }
      if (seenTargets.has(label)) {
        const existing = figs.find(f => f.name === label || f.label === label);
        if (existing && geomExprs) {
          const gf = geometryFieldFor(existing, geomExprs, geoStates, macros);
          if (gf) {
            const direct = geomDirectScore(geomExprs);
            const prev = geoFieldMap.get(gf.key);
            if (!prev || direct > prev.direct) geoFieldMap.set(gf.key, { gf, direct });
          }
        }
        continue;
      }
      seenTargets.add(label);
      const rec = {
        varName: label, frame: '', index: null, hint: type,
        fields: Object.assign(fields, { layer, color }), exprs: {}, text,
        nameBytes: /^[\x20-\x7e]{3}$/.test(label) ? label.split('').map(c => c.charCodeAt(0)) : [null, null, null],
      };
      const fig = genericFigure(rec, figs);
      if (fig) {
        if (figs.some(x => x.name === fig.name && x.type === fig.type && x.x === fig.x && x.y === fig.y)) continue;
        figs.push(fig);
        const gf = geometryFieldFor(fig, geomExprs, geoStates, macros);
        if (gf) {
          const direct = geomDirectScore(geomExprs);
          const prev = geoFieldMap.get(gf.key);
          if (!prev || direct > prev.direct) geoFieldMap.set(gf.key, { gf, direct });
        }
      }
    }
  }
  if (!figs.length) throw new Error('未识别到 UI 绘制调用（支持 referee_ui_*_draw / UILineDraw / UICharDraw 等写法）');

  /* 剔除只在 CHANGE 分支里出现、从未 ADD 过的名字（典型的死代码/已删除模块）。
   * 客户端没有对应图元时 CHANGE 无效，所以它们本来就不会显示。 */
  const live = figs.filter(f => addSeen.has(f.name) || addSeen.has(f.label));
  if (live.length) { figs.length = 0; figs.push(...live); }

  /* 静态/动态：被 CHANGE 过、或本身就是数值图元的 → 动态；其余 → 静态 */
  for (const f of figs) {
    const changed = changeSeen.has(f.name) || changeSeen.has(f.label);
    f.role = (changed || f.type === 'int' || f.type === 'float') ? 'dynamic' : 'static';
  }

  /* 定宽文本：源码里若有 *_status_len = N 之类的补空格约定，动态行必须等长，
   * 否则 CHANGE 覆盖会残留旧字符（这是真实固件的硬性做法，不是可选优化）。 */
  const lenConst = src.match(/(?:static\s+)?(?:const\s+)?(?:size_t|uint8_t|uint16_t|int)\s+\w*status_len\w*\s*=\s*(\d+)\s*;/);
  const padTo = lenConst ? Math.min(RMU.LIMITS.textMax, parseInt(lenConst[1], 10)) : 0;
  if (padTo > 1) {
    for (const f of figs) if (f.type === 'text' && f.role === 'dynamic') f.padTo = padTo;
  }

  /* ---- 客户端一致性诊断 ----------------------------------------------------
   * 画布是"理想渲染"，客户端是有脾气的：
   *   · CHANGE 的 color 不生效（要换色只能删层重画/重新 ADD）
   *   · CHANGE 会按新坐标挪动图元，也会按新长度覆盖字符串（短串残留）
   *   · 对同名重复 ADD 会重建对象（能自愈重连，但可能闪）
   *   · 只被 CHANGE、从未 ADD 的名字直接丢弃
   * 这里只用静态分析给出"客户端上会不一样"的地方，不改设计。 */
  const clientIssues = [];
  for (const [label, list] of callLog) {
    const adds = list.filter(c => c.op === 1);
    const chgs = list.filter(c => c.op === 2);
    const base = adds[0];
    if (!base) {
      clientIssues.push({ level: 'warn', src: 'import', name: null,
        msg: `${label} 只被 CHANGE 引用、从未 ADD —— 客户端没有这个图元，会直接丢弃该包` });
      continue;
    }
    if (adds.length > 1) {
      clientIssues.push({ level: 'info', src: 'import', name: label,
        msg: `${label} 在 ${adds.length} 处以 ADD 发送 —— 客户端会重建该图元；重连能自愈，但可能闪，静态项发一次就够` });
    }
    if (chgs.some(c => c.color !== base.color)) {
      clientIssues.push({ level: 'warn', src: 'import', name: label,
        msg: `${label} 用 CHANGE 改颜色 —— 客户端对 CHANGE 的 color 不敏感，颜色不会变` });
    }
    const jump = chgs.find(c => c.x !== base.x || c.y !== base.y);
    if (jump) {
      clientIssues.push({ level: 'info', src: 'import', name: label,
        msg: `${label} 有一处 CHANGE 用 (${jump.x},${jump.y})，与 ADD 的 (${base.x},${base.y}) 不同 —— 这段分支一旦执行，客户端会把图元挪过去` });
    }
    const fsJump = chgs.find(c => base.fs && c.fs && c.fs !== base.fs);
    if (fsJump) {
      clientIssues.push({ level: 'warn', src: 'import', name: label,
        msg: `${label} 的 CHANGE 字号 ${fsJump.fs} 与 ADD 的 ${base.fs} 不同 —— 客户端字格宽度会变，右侧内容被顶开` });
    }
  }

  /* 发送时序：referee_send 每帧固定 ~34ms 阻塞（RC 源码注释里写死的） */
  const gCount = figs.filter(f => f.type !== 'text').length;
  const tCount = figs.length - gCount;
  const pktCount = Math.ceil(gCount / 7) + tCount;
  const blockMs = pktCount * 34;
  if (pktCount > 1) {
    clientIssues.push({
      level: blockMs > 100 ? 'warn' : 'info', src: 'import', name: null,
      msg: `整帧 ${figs.length} 图 → ${pktCount} 包；按每帧 34ms 阻塞约 ${blockMs}ms。若塞进 100ms 刷新节拍会挤掉下一拍，客户端表现为漏更新/抖动`,
    });
  }

  const statesMap = collectCallStates(src, macros);
  const p = RMU.emptyProject();
  p.frames = { default: figs };
  p.cur = 'default';
  p.components = [];
  p.robotSeason = 2027;
  if (clientIssues.length) p.clientIssues = clientIssues;
  const cLogic = RMU.parseCLogic ? RMU.parseCLogic(src, macros, statesMap) : { fields: [] };
  const geoFields = [...geoFieldMap.values()].map(x => x.gf);
  const colorFields = [];
  for (const [label, colors] of callColors) {
    if (colors.length < 2) continue;
    const fig = figs.find(f => f.name === label);
    if (!fig || fig.type === 'text') continue;
    if ((cLogic.fields || []).some(f => f.target === label)) continue;
    if (geoFields.some(f => f.target === label)) continue;
    colorFields.push({
      key: 'color_' + label.replace(/[^A-Za-z0-9_]/g, '_'),
      label: label + ' 颜色',
      target: label,
      options: colors.map((c, i) => ({ value: i, color: c })),
    });
  }
  cLogic.fields = (cLogic.fields || []).concat(geoFields, colorFields);
  if (cLogic.fields && cLogic.fields.length) RMU.applyCLogic(p, cLogic);
  else attachImportedDynamics(p, statesMap);

  /* 凡是被挂上动态绑定的(颜色/几何/文本状态机)就是运行期会变的，角色纠正为动态。
   * 典型：自瞄圆环用「删层 + ADD」换色，名字上永远看不到 CHANGE。 */
  for (const f of figs) {
    if (f.dyn && f.dyn.enabled) f.role = 'dynamic';
  }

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
