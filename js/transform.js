/* ============================================================
 * RM-JIT-UI / transform.js —— 选择框缩放、旋转与翻转
 *
 * 0x0301 没有全局 rotation 字段。这里把变换烘焙进协议几何：
 *  - 直线/矩形/正圆/椭圆/圆弧按各自字段精确变换
 *  - 矩形任意角旋转 = 4 条线；椭圆/椭圆弧任意角旋转 = 折线近似
 *  - 字符/整数/浮点没有字形角度，只旋转锚点并在 warnings 中说明
 * 纯函数返回新对象，不改传入图形；命名/分组由 Model 注入。
 * ============================================================ */
'use strict';
(function() {
const L = window.RMU.LIMITS;
const TAU = Math.PI * 2;

const clone = v => JSON.parse(JSON.stringify(v));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const rnd = v => Math.round(v);
const coord = v => clamp(rnd(v), 0, L.coordMax);
const widthOf = v => clamp(rnd(v) || 1, 1, L.widthMax);
const fontOf = v => clamp(rnd(v) || 20, 1, L.fontSizeMax);

function normAngle(a) {
  a = rnd(a) % 360;
  if (a < 0) a += 360;
  return a === 0 ? 0 : a;
}
function isRightAngle(deg) {
  const q = deg / 90;
  return Math.abs(q - Math.round(q)) < 1e-6;
}
function oddQuarter(deg) {
  const q = Math.round(deg / 90) % 2;
  return q === 1 || q === -1;
}
function textOf(f) {
  if (f.type === 'text') return String(f.text || '');
  if (f.type === 'int') return String(Math.round(f.value || 0));
  if (f.type === 'float') return String(Number(Number(f.value || 0).toFixed(3)));
  return '';
}
function figBounds(f) {
  switch (f.type) {
    case 'line': case 'rect':
      return { x0: Math.min(f.x, f.x2), x1: Math.max(f.x, f.x2), y0: Math.min(f.y, f.y2), y1: Math.max(f.y, f.y2) };
    case 'round':
      return { x0: f.x - f.r, x1: f.x + f.r, y0: f.y - f.r, y1: f.y + f.r };
    case 'ellipse': case 'arc':
      return { x0: f.x - f.rx, x1: f.x + f.rx, y0: f.y - f.ry, y1: f.y + f.ry };
    case 'text': case 'int': case 'float': {
      const label = textOf(f);
      const cell = f.cell && /^[\x20-\x7e]*$/.test(label);
      const fs = f.fontSize || 20;
      const w = fs * (cell ? 1 : 0.62) * label.length;
      return { x0: f.x, x1: f.x + w, y0: f.y - fs * 0.3, y1: f.y + fs };
    }
  }
  return null;
}
function bounds(figs) {
  let b = null;
  for (const f of figs || []) {
    const x = figBounds(f);
    if (!x) continue;
    if (!b) b = { ...x };
    else {
      b.x0 = Math.min(b.x0, x.x0); b.x1 = Math.max(b.x1, x.x1);
      b.y0 = Math.min(b.y0, x.y0); b.y1 = Math.max(b.y1, x.y1);
    }
  }
  if (!b) return null;
  b.cx = (b.x0 + b.x1) / 2;
  b.cy = (b.y0 + b.y1) / 2;
  b.w = b.x1 - b.x0;
  b.h = b.y1 - b.y0;
  return b;
}
/* 协议坐标: 0°=12 点钟, 顺时针为正 */
function rotatePoint(x, y, cx, cy, deg) {
  const r = deg * Math.PI / 180;
  const dx = x - cx, dy = y - cy;
  const cos = Math.cos(r), sin = Math.sin(r);
  return [cx + dx * cos + dy * sin, cy - dx * sin + dy * cos];
}
function basePiece(f, type) {
  const c = clone(f);
  c.type = type;
  delete c.r; delete c.rx; delete c.ry; delete c.a0; delete c.a1;
  delete c.value; delete c.text; delete c.fontSize; delete c.cell;
  delete c._preset; delete c._groupKey;
  return c;
}
function linePiece(f, ax, ay, bx, by, sx, sy) {
  const c = basePiece(f, 'line');
  c.x = coord(ax); c.y = coord(ay);
  c.x2 = coord(bx); c.y2 = coord(by);
  c.width = widthOf(sx === undefined ? f.width : sx);
  return c;
}
function normalizeRect(f) {
  const x0 = Math.min(f.x, f.x2), x1 = Math.max(f.x, f.x2);
  const y0 = Math.min(f.y, f.y2), y1 = Math.max(f.y, f.y2);
  f.x = coord(x0); f.x2 = coord(x1); f.y = coord(y0); f.y2 = coord(y1);
  return f;
}
function groupPieces(pieces, f, ctx) {
  if (!pieces.length) return pieces;
  if (pieces.length === 1) {
    if (f._group) pieces[0]._group = f._group;
    return pieces;
  }
  const gid = f._group || (ctx && ctx.groupFor ? ctx.groupFor(f) : 'T' + Math.random().toString(36).slice(2, 8));
  for (const p of pieces) p._group = gid;
  return pieces;
}
function namePiece(p, f, i, ctx) {
  p.name = i === 0 ? f.name : (ctx && ctx.nameFor ? ctx.nameFor(f, i) : String(f.name || 'X') + i);
  return p;
}

function rotateOne(f, deg, c, ctx, warnings) {
  const p = rotatePoint(f.x, f.y, c.cx, c.cy, deg);
  switch (f.type) {
    case 'line': {
      const q = rotatePoint(f.x2, f.y2, c.cx, c.cy, deg);
      const o = clone(f);
      o.x = coord(p[0]); o.y = coord(p[1]); o.x2 = coord(q[0]); o.y2 = coord(q[1]);
      return [o];
    }
    case 'rect': {
      if (isRightAngle(deg)) {
        const a = rotatePoint(f.x, f.y, c.cx, c.cy, deg);
        const b = rotatePoint(f.x2, f.y2, c.cx, c.cy, deg);
        const o = clone(f);
        o.x = a[0]; o.y = a[1]; o.x2 = b[0]; o.y2 = b[1];
        return [normalizeRect(o)];
      }
      const x0 = Math.min(f.x, f.x2), x1 = Math.max(f.x, f.x2);
      const y0 = Math.min(f.y, f.y2), y1 = Math.max(f.y, f.y2);
      const pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]
        .map(([x, y]) => rotatePoint(x, y, c.cx, c.cy, deg));
      warnings.add('矩形不支持任意角度，已按 4 条线烘焙');
      return pts.slice(0, -1).map((a, i) => {
        const b = pts[i + 1];
        return linePiece(f, a[0], a[1], b[0], b[1]);
      });
    }
    case 'round': {
      const o = clone(f);
      o.x = coord(p[0]); o.y = coord(p[1]);
      return [o];
    }
    case 'ellipse': {
      const o = clone(f);
      o.x = coord(p[0]); o.y = coord(p[1]);
      if (isRightAngle(deg)) {
        if (oddQuarter(deg)) { const t = o.rx; o.rx = o.ry; o.ry = t; }
        return [o];
      }
      warnings.add('椭圆任意角度无法用单图元表示，已近似为 24 条线');
      return approxEllipse(f, deg, c);
    }
    case 'arc': {
      const o = clone(f);
      o.x = coord(p[0]); o.y = coord(p[1]);
      const circle = Math.abs((f.rx || 0) - (f.ry || 0)) <= 1;
      if (circle || isRightAngle(deg)) {
        if (isRightAngle(deg) && oddQuarter(deg)) { const t = o.rx; o.rx = o.ry; o.ry = t; }
        o.a0 = normAngle(f.a0 + deg);
        o.a1 = normAngle(f.a1 + deg);
        return [o];
      }
      warnings.add('椭圆弧任意角度无法用单图元表示，已近似为折线');
      return approxArc(f, deg, c);
    }
    case 'text': case 'int': case 'float': {
      const o = clone(f);
      o.x = coord(p[0]); o.y = coord(p[1]);
      warnings.add('0x0301 字符/数字没有字形角度：位置已旋转，文字保持水平');
      return [o];
    }
  }
  return [clone(f)];
}
function approxEllipse(f, deg, c) {
  const n = 24, pts = [];
  for (let i = 0; i <= n; i++) {
    const a = TAU * i / n;
    const x = f.x + f.rx * Math.cos(a);
    const y = f.y + f.ry * Math.sin(a);
    pts.push(rotatePoint(x, y, c.cx, c.cy, deg));
  }
  const out = [];
  for (let i = 0; i < n; i++) out.push(linePiece(f, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]));
  return out;
}
function approxArc(f, deg, c) {
  let sweep = (f.a1 - f.a0 + 360) % 360;
  if (sweep === 0) sweep = 360;
  const steps = Math.max(4, Math.min(36, Math.ceil(sweep / 10)));
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const a = (f.a0 + sweep * i / steps - 90) * Math.PI / 180;
    const x = f.x + f.rx * Math.cos(a);
    const y = f.y + f.ry * Math.sin(a);
    pts.push(rotatePoint(x, y, c.cx, c.cy, deg));
  }
  const out = [];
  for (let i = 0; i < steps; i++) out.push(linePiece(f, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]));
  return out;
}

function rotate(figs, deg, opts) {
  opts = opts || {};
  const warnings = new Set();
  const b = bounds(figs);
  const center = opts.center || (b ? { cx: b.cx, cy: b.cy } : { cx: 0, cy: 0 });
  const out = [];
  for (const f of figs || []) {
    const pieces = rotateOne(clone(f), deg, center, opts, warnings)
      .map((p, i) => namePiece(p, f, i, opts));
    groupPieces(pieces, f, opts);
    out.push(...pieces);
  }
  return { figs: out, warnings: [...warnings], center };
}

function scale(figs, sx, sy, anchor, opts) {
  opts = opts || {};
  sx = Math.abs(Number(sx) || 1);
  sy = Math.abs(Number(sy) || 1);
  if (sx < 0.001) sx = 0.001;
  if (sy < 0.001) sy = 0.001;
  const ax = anchor ? anchor.x : 0;
  const ay = anchor ? anchor.y : 0;
  const area = Math.sqrt(sx * sy);
  const out = [];
  for (const f of figs || []) {
    const o = clone(f);
    o.x = coord(ax + (f.x - ax) * sx);
    o.y = coord(ay + (f.y - ay) * sy);
    if (f.x2 !== undefined) {
      o.x2 = coord(ax + (f.x2 - ax) * sx);
      o.y2 = coord(ay + (f.y2 - ay) * sy);
    }
    if (o.type === 'rect') normalizeRect(o);
    if (o.type === 'round') {
      const rx = Math.max(1, f.r * sx), ry = Math.max(1, f.r * sy);
      if (Math.abs(rx - ry) < 0.75) o.r = Math.max(1, coord(Math.sqrt(rx * ry)));
      else { o.type = 'ellipse'; delete o.r; o.rx = Math.max(1, coord(rx)); o.ry = Math.max(1, coord(ry)); }
    } else if (o.type === 'ellipse' || o.type === 'arc') {
      o.rx = Math.max(1, coord(f.rx * sx));
      o.ry = Math.max(1, coord(f.ry * sy));
    } else if (o.type === 'text' || o.type === 'int' || o.type === 'float') {
      o.fontSize = fontOf(f.fontSize * area);
    }
    if (opts.scaleWidth !== false && f.width !== undefined) {
      o.width = widthOf(f.width * area);
    }
    out.push(o);
  }
  return { figs: out, warnings: [] };
}

function flip(figs, axis) {
  const b = bounds(figs);
  if (!b) return { figs: [], warnings: [] };
  const warnings = new Set();
  const horizontal = axis === 'h';
  const out = [];
  for (const f of figs || []) {
    const o = clone(f);
    if (o.type === 'line' || o.type === 'rect') {
      if (horizontal) { o.x = coord(2 * b.cx - f.x); o.x2 = coord(2 * b.cx - f.x2); }
      else { o.y = coord(2 * b.cy - f.y); o.y2 = coord(2 * b.cy - f.y2); }
      if (o.type === 'rect') normalizeRect(o);
    } else if (o.type === 'round' || o.type === 'ellipse' || o.type === 'arc') {
      if (horizontal) o.x = coord(2 * b.cx - f.x);
      else o.y = coord(2 * b.cy - f.y);
      if (o.type === 'arc') {
        const map = a => horizontal ? normAngle(-a) : normAngle(180 - a);
        const a0 = map(f.a1), a1 = map(f.a0);
        o.a0 = a0; o.a1 = a1;
      }
    } else {
      if (horizontal) o.x = coord(2 * b.cx - f.x);
      else o.y = coord(2 * b.cy - f.y);
      warnings.add('0x0301 字符/数字没有镜像字形：位置已翻转，文字保持正向');
    }
    out.push(o);
  }
  return { figs: out, warnings: [...warnings] };
}

window.RMTransform = { bounds, figBounds, rotate, scale, flip, rotatePoint };
})();
