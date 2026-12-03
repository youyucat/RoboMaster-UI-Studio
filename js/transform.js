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
const RMU = window.RMU;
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
  return RMU.figureText ? RMU.figureText(f) : String((f && f.text) || '');
}
function figBounds(f) {
  const points = editableOutline(f);
  if (points) return pointBounds(points);
  switch (f.type) {
    case 'line': case 'rect':
      return { x0: Math.min(f.x, f.x2), x1: Math.max(f.x, f.x2), y0: Math.min(f.y, f.y2), y1: Math.max(f.y, f.y2) };
    case 'round':
      return { x0: f.x - f.r, x1: f.x + f.r, y0: f.y - f.r, y1: f.y + f.r };
    case 'ellipse': case 'arc':
      return { x0: f.x - f.rx, x1: f.x + f.rx, y0: f.y - f.ry, y1: f.y + f.ry };
    case 'text': case 'int': case 'float': {
      const label = textOf(f);
      const fs = f.fontSize || 20;
      /* 等宽字格: 宽 = 字符数 × 字号, 高 = 字号 */
      /* 锚点 = 文字框上沿（屏幕坐标），框向协议 -y 延伸 fs */
      return { x0: f.x, x1: f.x + (RMU.textWidth ? RMU.textWidth(label, fs) : fs * label.length), y0: f.y - fs, y1: f.y };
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
    const [x, y] = pointOnArc(f, f.a0 + sweep * i / steps);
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
      if (Math.abs(rx - ry) < 0.75) o.r = clamp(rnd(Math.sqrt(rx * ry)), 1, L.radiusMax);
      else { o.type = 'ellipse'; delete o.r; o.rx = Math.max(1, coord(rx)); o.ry = Math.max(1, coord(ry)); }
    } else if (o.type === 'ellipse' || o.type === 'arc') {
      o.rx = Math.max(1, coord(f.rx * sx));
      o.ry = Math.max(1, coord(f.ry * sy));
    } else if (o.type === 'text' || o.type === 'int' || o.type === 'float') {
      o.fontSize = fontOf(f.fontSize * area);
    }
    if (opts.scaleWidth === true && f.width !== undefined) {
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

/* Editable primitives retain their local geometry and an optional linear transform.
 * The centre is kept in the ordinary editable coordinates. Only exports lower outlines. */
const IDENTITY = [1, 0, 0, 1];
const AFFINE_TYPES = new Set(['rect', 'round', 'ellipse', 'arc']);
const SHAPES = {triangle:'三角形', diamond:'菱形', pentagon:'五边形', hexagon:'六边形',
  star:'星形', arrow:'箭头', roundrect:'圆角矩形'};

function compoundType(f) {
  return f.type === 'rect' && Object.hasOwn(SHAPES, f._shape) ? f._shape : null;
}

function compoundPoints(f, stepsPerCorner) {
  const x0 = Math.min(f.x, f.x2), x1 = Math.max(f.x, f.x2);
  const y0 = Math.min(f.y, f.y2), y1 = Math.max(f.y, f.y2);
  const w = x1 - x0, h = y1 - y0;
  const cx = (x0+x1)/2, cy = (y0+y1)/2;
  const shape = compoundType(f);
  let points;
  if (shape === 'triangle') points = [[cx,y1],[x1,y0],[x0,y0]];
  else if (shape === 'diamond') points = [[cx,y1],[x1,cy],[cx,y0],[x0,cy]];
  else if (shape === 'arrow') {
    const normalized = [[-.5,.28],[.18,.28],[.18,.5],[.5,0],[.18,-.5],[.18,-.28],[-.5,-.28]];
    const sign = f._shapeReverse ? -1 : 1;
    points = normalized.map(([x,y]) => f._shapeAxis === 'y'
      ? [cx + y*w, cy + x*h*sign] : [cx + x*w*sign, cy + y*h]);
  } else if (shape === 'roundrect') {
    points = roundRectCorners(f).flatMap(([x,y,start]) => Array.from({length:stepsPerCorner+1}, (_, i) =>
      pointOnArc({x,y,rx:roundRectRadius(f),ry:roundRectRadius(f)}, start + i*90/stepsPerCorner)));
  } else {
    const count = shape === 'pentagon' ? 5 : shape === 'hexagon' ? 6 : 10;
    points = Array.from({length:count}, (_, i) => {
      const angle = 2 * Math.PI * i / count;
      const r = shape === 'star' && i%2 ? .44 : 1;
      return [cx + Math.sin(angle)*w*r/2, cy + Math.cos(angle)*h*r/2];
    });
  }
  return points.concat([points[0]]);
}

function roundRectRadius(f) {
  return Math.min(Math.abs(f.x2-f.x),Math.abs(f.y2-f.y))/5;
}

function roundRectCorners(f) {
  const x0=Math.min(f.x,f.x2), x1=Math.max(f.x,f.x2);
  const y0=Math.min(f.y,f.y2), y1=Math.max(f.y,f.y2);
  const r=roundRectRadius(f);
  return [[x1-r,y1-r,0],[x1-r,y0+r,90],[x0+r,y0+r,180],[x0+r,y1-r,270]];
}

function roundRectPrimitives(f) {
  const r = roundRectRadius(f);
  const corners = roundRectCorners(f);
  return corners.flatMap(([x,y,a], i) => {
    const arc = {...basePiece(f,'arc'), x:rnd(x),y:rnd(y),rx:rnd(r),ry:rnd(r),a0:a,a1:(a+90)%360};
    const [nx,ny,na] = corners[(i+1)%4];
    const [x0,y0] = pointOnArc(arc,a+90);
    const [x1,y1] = pointOnArc({x:rnd(nx),y:rnd(ny),rx:arc.rx,ry:arc.ry},na);
    return [arc,linePiece(f,x0,y0,x1,y1)];
  });
}

function matrixOf(f) {
  const m = f._matrix;
  return AFFINE_TYPES.has(f.type) && Array.isArray(m) && m.length === 4 &&
    m.every(value => Number.isFinite(value) && Math.abs(value) < 1e6) &&
    Math.abs(m[0] * m[3] - m[1] * m[2]) > 1e-9 ? m : null;
}

function figureCenter(f) {
  if (f.type === 'rect') return [(f.x + f.x2) / 2, (f.y + f.y2) / 2];
  return [f.x, f.y];
}

function linearPoint([a, b, c, d], x, y) {
  return [a * x + c * y, b * x + d * y];
}

function pointOnArc(f, degrees) {
  const a = degrees * Math.PI / 180;
  return [f.x + f.rx * Math.sin(a), f.y + f.ry * Math.cos(a)];
}

function arcAngle(f, x, y) {
  const a = Math.atan2((x - f.x) / Math.max(1, f.rx), (y - f.y) / Math.max(1, f.ry));
  return (a * 180 / Math.PI + 360) % 360;
}

function pointBounds(points) {
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

function editableOutline(f, forExport = false) {
  const shape = compoundType(f);
  const m = matrixOf(f) || (shape ? IDENTITY : null);
  if (!m) return null;
  const [cx, cy] = figureCenter(f);
  let points;
  if (shape) {
    points = compoundPoints(f, forExport ? 5 : 16).map(([x,y]) => [x-cx,y-cy]);
  } else if (f.type === 'rect') {
    const x0 = f.x - cx, x1 = f.x2 - cx, y0 = f.y - cy, y1 = f.y2 - cy;
    points = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
  } else {
    const start = f.type === 'arc' ? f.a0 : 0;
    const sweep = f.type === 'arc' ? ((f.a1 - start + 360) % 360 || 360) : 360;
    const steps = Math.max(4, Math.ceil(sweep / (forExport ? 15 : 5)));
    const arc = { x: 0, y: 0, rx: f.r ?? f.rx, ry: f.r ?? f.ry };
    points = Array.from({length: steps + 1}, (_, i) => pointOnArc(arc, start + sweep * i / steps));
  }
  return points.map(([x,y]) => {
    const [px,py] = linearPoint(m, x, y);
    return [cx + px, cy + py];
  });
}

function changeAffine(f, matrix, pivot, cx, cy) {
  const [x, y] = linearPoint(matrix, cx - pivot.cx, cy - pivot.cy);
  const dx = x + pivot.cx - cx, dy = y + pivot.cy - cy;
  const next = { ...f, x: f.x + dx, y: f.y + dy };
  if (f.type === 'rect') {
    next.x2 = f.x2 + dx;
    next.y2 = f.y2 + dy;
  }
  const [a, b, c, d] = matrixOf(f) || IDENTITY;
  const [aa, bb] = linearPoint(matrix, a, b);
  const [cc, dd] = linearPoint(matrix, c, d);
  const nextMatrix = [aa, bb, cc, dd].map(v => Math.abs(v) < 1e-10 ? 0 : v);
  if (nextMatrix.every((value, i) => Math.abs(value - IDENTITY[i]) < 1e-10)) delete next._matrix;
  else next._matrix = nextMatrix;
  return next;
}

function editableRotate(figs, degrees, pivot = bounds(figs)) {
  if (!pivot) return [];
  const a = degrees * Math.PI / 180;
  const cos = Math.cos(a), sin = Math.sin(a);
  const matrix = [cos, -sin, sin, cos];
  return figs.map(f => AFFINE_TYPES.has(f.type)
    ? changeAffine(f, matrix, pivot, ...figureCenter(f))
    : rotateOne(f, degrees, pivot, null, new Set())[0]);
}

function editableScale(figs, sx, sy, anchor) {
  return figs.map(f => matrixOf(f)
    ? changeAffine(f, [sx, 0, 0, sy], {cx: anchor.x, cy: anchor.y}, ...figureCenter(f))
    : scale([f], sx, sy, anchor).figs[0]);
}

function editableFlip(figs, axis) {
  const pivot = bounds(figs);
  if (!pivot) return [];
  return figs.map(f => AFFINE_TYPES.has(f.type)
    ? changeAffine(f, axis === 'h' ? [-1, 0, 0, 1] : [1, 0, 0, -1], pivot, ...figureCenter(f))
    : flipOneAbout(f, axis, pivot));
}

function flipOneAbout(f, axis, pivot) {
  const o = { ...f };
  const key = axis === 'h' ? 'x' : 'y';
  const center = axis === 'h' ? pivot.cx : pivot.cy;
  o[key] = coord(2 * center - f[key]);
  if (f.type === 'line') o[key + '2'] = coord(2 * center - f[key + '2']);
  return o;
}

function protocolShape(f, outline) {
  const [a, b, c, d] = matrixOf(f) || IDENTITY;
  const shape = compoundType(f);
  const axis = (Math.abs(b) < 1e-9 && Math.abs(c) < 1e-9) ||
               (Math.abs(a) < 1e-9 && Math.abs(d) < 1e-9);
  const figure = { ...f };
  delete figure._matrix;
  delete figure._shape;
  delete figure._shapeAxis;
  delete figure._shapeReverse;
  if (shape === 'roundrect' && !matrixOf(f)) return roundRectPrimitives(figure);
  if (shape) return outline.slice(0,-1).map(([x,y],i) => {
    const [x2,y2] = outline[i+1];
    return { ...basePiece(figure, 'line'), x:rnd(x), y:rnd(y), x2:rnd(x2), y2:rnd(y2) };
  });
  if (f.type === 'rect' && axis) {
    const bb = pointBounds(outline);
    return [{ ...figure, x: rnd(bb.x0), x2: rnd(bb.x1), y: rnd(bb.y0), y2: rnd(bb.y1) }];
  }
  const rx = f.r ?? f.rx, ry = f.r ?? f.ry;
  const u = Math.hypot(a * rx, c * ry), v = Math.hypot(b * rx, d * ry);
  if ((f.type === 'ellipse' || f.type === 'round') &&
      Math.abs(a * b * rx * rx + c * d * ry * ry) < 1e-7 * Math.max(1, u * v)) {
    if (Math.abs(u - v) < 0.5 && u <= L.radiusMax) {
      const o = { ...figure, type:'round', r: rnd(u) };
      delete o.rx; delete o.ry;
      return [o];
    }
    delete figure.r;
    return [{ ...figure, type:'ellipse', rx: rnd(u), ry: rnd(v) }];
  }
  if (f.type === 'arc' && axis) {
    const o = { ...figure, rx: rnd(u), ry: rnd(v) };
    const [x, y] = outline[0], [ex, ey] = outline.at(-1);
    const start = normAngle(arcAngle(o, x, y)), end = normAngle(arcAngle(o, ex, ey));
    return [{ ...o, a0: a * d - b * c < 0 ? end : start, a1: a * d - b * c < 0 ? start : end }];
  }
  return outline.slice(0, -1).map(([x,y], i) => {
    const [x2,y2] = outline[i+1];
    return { ...basePiece(figure, 'line'), x:rnd(x), y:rnd(y), x2:rnd(x2), y2:rnd(y2) };
  });
}

function project(figures) {
  const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  const size = alphabet.length ** 3;
  const used = new Set(figures.map(f => f.name));
  const issues = [];
  const out = [];
  for (const f of figures) {
    if (f.hidden) continue;
    const outline = editableOutline(f, true);
    if (!outline) { out.push(f); continue; }
    const parts = protocolShape(f, outline);
    if (f.dyn && f.dyn.enabled && f.dyn.effect !== 'color' &&
        !(f.dyn.effect === 'state' && !f.dyn.geomMap)) {
      issues.push({ level:'error', name:f.name, msg:'变换后的几何不能直接绑定协议坐标。请用原生图元绑定，或只绑定颜色。' });
    }
    if (parts.length > 1) {
      issues.push({ level:'info', name:f.name, msg:'导出为 ' + parts.length + ' 个协议图元' });
    }
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (i) {
        let seed = 0;
        for (const ch of f.name + '/' + i) seed = (seed * 33 + ch.charCodeAt(0)) % size;
        let count = 0;
        while (count++ < size) {
          const a = alphabet.length;
          const name = alphabet[Math.floor(seed / (a*a))] + alphabet[Math.floor(seed / a) % a] + alphabet[seed % a];
          if (!used.has(name)) { part.name = name; used.add(name); break; }
          seed = (seed + 1) % size;
        }
        if (part.name === f.name) {
          issues.push({ level:'error', name:f.name, msg:'协议图元名称已用完' });
          continue;
        }
      }
      out.push(part);
    }
  }
  return { figures: out, issues };
}

RMU.authorFigureLabel = f => SHAPES[compoundType(f)] || RMU.FIG_LABELS[f.type];
RMU.projectFigures = figures => project(figures).figures;
RMU.projectGeometry = project;
window.RMTransform = { bounds, figBounds, rotate, scale, flip, rotatePoint,
  matrixOf, compoundType, editableOutline, editableRotate, editableScale, editableFlip, pointOnArc, arcAngle };
})();
