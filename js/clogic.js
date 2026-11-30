/* ============================================================
 * RM-JIT-UI / clogic.js —— 从 referee_ui_redraw_item 提取 C 状态逻辑
 *
 * 只解析 UI 代码里常见的 app.<field> / switch / 三元表达式，
 * 生成「字段 -> 状态选项 -> 文本/颜色」的控制表，供界面手动选择。
 * 这不是执行 C 程序，而是把 C 的显式映射读出来。
 * ============================================================ */
'use strict';
(function() {
const RMU = window.RMU;
const COLORS = ['main', 'yellow', 'green', 'orange', 'purple', 'pink', 'cyan', 'black', 'white'];

function matchingBrace(text, open) {
  let depth = 0, quote = '';
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function matchingParen(text, open) {
  let depth = 0, quote = '';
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
    let out = '';
    for (let i = 1; i < s.length - 1; i++) {
      if (s[i] === '\\' && i + 1 < s.length - 1) {
        const e = s[++i];
        out += e === 'n' ? '\n' : e === 't' ? '\t' : e;
      } else out += s[i];
    }
    return out;
  }
  return s;
}

function findTopToken(expr, token) {
  let depth = 0, quote = '';
  for (let i = 0; i <= expr.length - token.length; i++) {
    const ch = expr[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(' || ch === '[' || ch === '{') { depth++; continue; }
    if (ch === ')' || ch === ']' || ch === '}') { depth--; continue; }
    if (depth === 0 && expr.startsWith(token, i)) return i;
  }
  return -1;
}

function splitTernary(expr) {
  const q = findTopToken(expr, '?');
  if (q < 0) return null;
  let depth = 0, quote = '', nest = 0;
  for (let i = q + 1; i < expr.length; i++) {
    const ch = expr[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(' || ch === '[' || ch === '{') { depth++; continue; }
    if (ch === ')' || ch === ']' || ch === '}') { depth--; continue; }
    if (depth !== 0) continue;
    if (ch === '?') nest++;
    else if (ch === ':') {
      if (nest === 0) return { q, c: i };
      nest--;
    }
  }
  return null;
}

function truthy(v) {
  if (typeof v === 'string') return v !== '' && v !== '0' && v !== 'false';
  return !!v;
}

function evalC(expr, env, vars, macros, depth) {
  depth = depth || 0;
  if (depth > 12) return '';
  let s = String(expr == null ? '' : expr).trim();
  if (!s) return '';
  while (s[0] === '(' && matchingParen(s, 0) === s.length - 1) s = s.slice(1, -1).trim();
  const tri = splitTernary(s);
  if (tri) {
    const cond = evalC(s.slice(0, tri.q), env, vars, macros, depth + 1);
    return evalC(truthy(cond) ? s.slice(tri.q + 1, tri.c) : s.slice(tri.c + 1), env, vars, macros, depth + 1);
  }
  for (const op of ['||', '&&']) {
    const at = findTopToken(s, op);
    if (at >= 0) {
      const a = truthy(evalC(s.slice(0, at), env, vars, macros, depth + 1));
      const b = truthy(evalC(s.slice(at + op.length), env, vars, macros, depth + 1));
      return op === '||' ? (a || b) : (a && b);
    }
  }
  for (const op of ['==', '!=', '>=', '<=', '>', '<']) {
    const at = findTopToken(s, op);
    if (at < 0) continue;
    const a = evalC(s.slice(0, at), env, vars, macros, depth + 1);
    const b = evalC(s.slice(at + op.length), env, vars, macros, depth + 1);
    if (op === '==') return String(a) === String(b) || Number(a) === Number(b);
    if (op === '!=') return !(String(a) === String(b) || Number(a) === Number(b));
    if (op === '>') return Number(a) > Number(b);
    if (op === '<') return Number(a) < Number(b);
    if (op === '>=') return Number(a) >= Number(b);
    if (op === '<=') return Number(a) <= Number(b);
  }
  if (s[0] === '!') return !truthy(evalC(s.slice(1), env, vars, macros, depth + 1));
  if (/^"(?:[^"\\]|\\.)*"$/.test(s) || /^'(?:[^'\\]|\\.)*'$/.test(s)) return unquote(s);
  if (/^0[xX][0-9a-fA-F]+[uUlL]*$/.test(s) || /^\d+(?:\.\d+)?[uUlLfF]*$/.test(s)) return s.replace(/[uUlLfF]+$/, '');
  const m = s.match(/^(?:app\.|_Interactive_data\s*->\s*)(\w+)$/);
  if (m) return Object.prototype.hasOwnProperty.call(env, m[1]) ? env[m[1]] : 0;
  if (Object.prototype.hasOwnProperty.call(vars, s)) return evalC(vars[s], env, vars, macros, depth + 1);
  if (macros.has(s)) return macros.get(s);
  if (s === 'true') return 1;
  if (s === 'false') return 0;
  return s;
}

function extractFunction(src, name) {
  const re = new RegExp('void\\s+' + name + '\\s*\\([^)]*\\)\\s*\\{', 'g');
  const m = re.exec(src);
  if (!m) return '';
  const open = src.indexOf('{', m.index);
  const end = matchingBrace(src, open);
  return end < 0 ? '' : src.slice(open + 1, end);
}

const LABELS = {
  spin_mode: '小陀螺模式', friction_on: '摩擦轮', loader_on: '拨弹盘',
  load_mode: '发射档', fire_tier: '射速档', auto_aim: '自瞄',
  chassis_mode: '底盘模式', gimbal_mode: '云台模式', shoot_mode: '射击',
  friction_mode: '摩擦轮模式', lid_mode: '弹舱盖',
};


function parseSwitchFields(src, macros) {
  const fields = [];
  const switchRe = /switch\s*\(([^)]+)\)\s*\{/g;
  let sm;
  while ((sm = switchRe.exec(src))) {
    const open = src.indexOf('{', sm.index);
    const end = matchingBrace(src, open);
    if (end < 0) continue;
    const switchExpr = sm[1].trim();
    const fm = switchExpr.match(/(?:->|\.)\s*(\w+)\s*$/) || switchExpr.match(/\b(\w+)\s*$/);
    const field = fm ? fm[1] : '';
    if (!field) continue;
    const body = src.slice(open + 1, end);
    const options = [];
    const caseRe = /case\s+([^:]+):\s*([\s\S]*?)(?=case\s+[^:]+:|default\s*:|$)/g;
    let cm;
    while ((cm = caseRe.exec(body))) {
      const value = cm[1].trim();
      const block = cm[2];
      const vars = {}, status = {};
      for (const v of block.matchAll(/(?:const\s+)?(?:char\s*\*|uint32_t|int32_t|int|bool)\s*(\w+)\s*=\s*([^;]+);/g)) vars[v[1]] = v[2].trim();
      for (const st of block.matchAll(/referee_ui_status_text\s*\(\s*(\w+)\s*,\s*([^;]+)\)\s*;/g)) status[st[1]] = st[2].trim();
      for (const c of [...block.matchAll(/\b([A-Za-z_]\w*_draw)\s*\(/g)]) {
        const fn = c[1].toLowerCase();
        const open2 = block.indexOf('(', c.index);
        const end2 = matchingParen(block, open2);
        if (end2 < 0) continue;
        const args = splitArgs(block.slice(open2 + 1, end2));
        const target = unquote(args[1]);
        if (!target || !/^[\x20-\x7e]{1,3}$/.test(target)) continue;
        if (!(fn.includes('char') || fn.includes('text') || fn.includes('string'))) continue;
        let fmt = String(args[9] || '').trim();
        if (/^"[^"]*%[sdif][^"]*"$/.test(fmt) && args[10]) {
          const v = args[10].trim();
          fmt = status[v] || vars[v] || '';
        } else if (Object.prototype.hasOwnProperty.call(vars, fmt)) fmt = vars[fmt];
        const text = unquote(fmt);
        if (!text || text.includes('%')) continue;
        const colorArg = String(args[4] || '').trim();
        const colorExpr = Object.prototype.hasOwnProperty.call(vars, colorArg) ? vars[colorArg] : colorArg;
        const cv = evalC(colorExpr, {}, vars, macros, 0);
        let color = null;
        if (typeof cv === 'number' || /^\d+$/.test(String(cv))) color = COLORS[Number(cv)] || null;
        else if (COLORS.includes(String(cv))) color = String(cv);
        options.push({ value, text, color, target });
      }
    }
    for (const target of [...new Set(options.map(o => o.target))]) {
      const opts = options.filter(o => o.target === target);
      const uniq = [];
      for (const o of opts) if (!uniq.some(x => x.text === o.text && x.color === o.color)) uniq.push(o);
      if (uniq.length < 2) continue;
      fields.push({ key: field, label: LABELS[field] || field, target, options: uniq });
    }
  }
  return fields;
}

function parse(src, macros, statesMap) {
  const body = extractFunction(src, 'referee_ui_redraw_item');
  const fields = [];
  const seenTargets = new Set();
  const blocks = [...body.matchAll(/case\s+([\d,\s]+):\s*([\s\S]*?)(?=case\s+[\d,\s]+:|default\s*:|$)/g)];
  for (const b of blocks) {
    const block = b[2];
    const vars = {}, status = {};
    for (const v of block.matchAll(/(?:const\s+)?(?:char\s*\*|uint32_t|int32_t|int|bool)\s*(\w+)\s*=\s*([^;]+);/g)) vars[v[1]] = v[2].trim();
    for (const st of block.matchAll(/referee_ui_status_text\s*\(\s*(\w+)\s*,\s*([^;]+)\)\s*;/g)) status[st[1]] = st[2].trim();
    for (const c of [...block.matchAll(/\b([A-Za-z_]\w*_draw)\s*\(/g)]) {
      const fn = c[1].toLowerCase();
      const open = block.indexOf('(', c.index);
      const end = matchingParen(block, open);
      if (end < 0) continue;
      const args = splitArgs(block.slice(open + 1, end));
      const target = unquote(args[1]);
      if (!target || !/^[\x20-\x7e]{1,3}$/.test(target) || seenTargets.has(target)) continue;
      let textExpr = null;
      if (fn.includes('char') || fn.includes('text') || fn.includes('string')) {
        const fmt = String(args[9] || '').trim();
        if (/^"[^"]*%[sdif][^"]*"$/.test(fmt) && args[10]) {
          const v = args[10].trim();
          textExpr = status[v] || vars[v] || '';
        } else if (Object.prototype.hasOwnProperty.call(vars, fmt)) textExpr = vars[fmt];
        else textExpr = fmt;
      } else if (!fn.includes('circle') && !fn.includes('round')) continue;
      if (textExpr && Object.prototype.hasOwnProperty.call(vars, textExpr)) textExpr = vars[textExpr];
      const colorArg = String(args[4] || '').trim();
      const colorExpr = Object.prototype.hasOwnProperty.call(vars, colorArg) ? vars[colorArg] : colorArg;
      const allExpr = (textExpr || '') + ' ' + (colorExpr || '');
      const refs = [...allExpr.matchAll(/(?:app\.|_Interactive_data\s*->\s*)(\w+)/g)].map(x => x[1]);
      const uniq = [...new Set(refs)];
      if (uniq.length !== 1) continue;
      const field = uniq[0];
      const candidates = [];
      const condRe = new RegExp('(?:app\\.|_Interactive_data\\s*->\\s*)' + field + '\\s*(==|!=)\\s*([A-Za-z_]\\w*|\\d+[uUlL]*)', 'g');
      for (const cm of allExpr.matchAll(condRe)) {
        if (cm[1] === '!=') candidates.push('1', '0');
        else candidates.push(cm[2].replace(/[uUlL]+$/, ''));
      }
      if (!candidates.length) candidates.push('1', '0');
      candidates.push('__other__');
      const options = [];
      for (const cand of [...new Set(candidates)]) {
        const env = { [field]: cand };
        const tv = textExpr ? evalC(textExpr, env, vars, macros) : '';
        const cv = evalC(colorExpr, env, vars, macros);
        const text = typeof tv === 'string' && !tv.includes('%') ? tv.trim() : '';
        let color = null;
        if (typeof cv === 'number' || /^\d+$/.test(String(cv))) color = COLORS[Number(cv)] || null;
        else if (COLORS.includes(String(cv))) color = String(cv);
        if ((text || color) && !options.some(o => o.text === text && o.color === color)) {
          options.push({ value: cand, text, color });
        }
      }
      if (options.length < 2) continue;
      /* __other__ 只是兜底: 若其文本与某个显式状态相同，改用显式状态 */
      const noOther = options.filter(o => o.value !== '__other__');
      if (noOther.length && options.some(o => o.value === '__other__')) {
        const fallback = options.find(o => o.value === '__other__');
        if (noOther.some(o => o.text === fallback.text)) {
          const idx = options.indexOf(fallback);
          options.splice(idx, 1);
        }
      }
      fields.push({ key: field, label: LABELS[field] || field, target, options });
      seenTargets.add(target);
    }
  }
  const switchFields = parseSwitchFields(src, macros);
  const covered = new Set(fields.map(f => f.target));
  for (const f of switchFields) if (!covered.has(f.target)) { fields.push(f); covered.add(f.target); }
  if (statesMap) {
    for (const [target, rec] of statesMap) {
      if (covered.has(target) || !rec.states || rec.states.length < 2) continue;
      const uniq = [];
      for (const st of rec.states) if (!uniq.some(x => x.text === st.text && x.color === st.color)) uniq.push(st);
      if (uniq.length < 2) continue;
      fields.push({
        key: 'manual_' + target.replace(/[^A-Za-z0-9_]/g, '_'),
        label: target + ' 状态',
        target,
        options: uniq.map(st => ({ value: st.text, text: st.text, color: st.color })),
      });
    }
  }
  return { fields };
}

RMU.parseCLogic = parse;
RMU.applyCLogic = function(project, cLogic) {
  if (!cLogic || !cLogic.fields || !cLogic.fields.length) return;
  const dyn = RMU.Dynamic.normalize(project.dynamic);
  const used = new Set();
  const frame = project.frames[Object.keys(project.frames)[0]] || [];
  for (const field of cLogic.fields) {
    const fig = frame.find(f => f.name === field.target);
    if (!fig) continue;
    const id = 'cimp_' + field.key.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 18);
    if (used.has(id)) continue;
    used.add(id);
    dyn.signals.push({
      id, name: 'C ' + field.label, min: 0, max: field.options.length - 1,
      period: Math.max(4, field.options.length * 2), wave: 'step',
      phase: 0, steps: field.options.map((_, i) => i), unit: '',
    });
    const textMap = {}, colorMap = {}, geomMap = {};
    field.options.forEach((o, i) => {
      if (o.text) textMap[i] = o.text;
      if (o.color) colorMap[i] = o.color;
      if (o.geom) geomMap[i] = o.geom;
    });
    const figDyn = { enabled: true, signal: id, effect: 'state', min: 0, max: field.options.length - 1, decimals: 0, textMap, colorMap };
    if (Object.keys(geomMap).length) figDyn.geomMap = geomMap;
    fig.dyn = figDyn;
    /* 默认固定到与 C 初始化文本/颜色一致的状态，避免播放时无依据地轮播 */
    let idx = dyn.overrides[id];
    if (!Number.isFinite(Number(idx))) {
      idx = field.options.findIndex(o => (!o.text || o.text === fig.text) && (!o.color || o.color === fig.color));
      if (idx < 0) idx = 0;
      dyn.overrides[id] = idx;
    }
    const def = field.options[Number(idx)];
    if (def && def.geom) Object.assign(fig, def.geom);
  }
  project.dynamic = dyn;
  project.cLogic = cLogic;
};
})();
