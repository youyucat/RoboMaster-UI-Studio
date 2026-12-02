/* ============================================================
 * RM-JIT-UI / view.js —— 客户端仿真画布
 * 渲染忠实协议语义: 原点左下角 Y 向上、弧线 0°=12 点钟顺时针、
 * 颜色用协议 RGB、main 色随队伍。编辑覆盖层(选框/手柄/网格)不进协议。
 * ============================================================ */
'use strict';
(function() {
const RMU = window.RMU;
const Model = window.Model;
const Transform = window.RMTransform;

const L = RMU.LIMITS;
const TAU = Math.PI * 2;

/* 协议角(0°=12点钟,顺时针) → canvas 角(screen, 0°=+X) */
function protoAngleToCanvas(a) { return (a - 90) * Math.PI / 180; }

const View = {
  canvas: null, ctx: null,
  zoom: 0.5, panX: 60, panY: 60,   // pan = 屏幕上 (0,1080) 的位置(px)
  dpr: 1,
  tool: 'select',
  spaceDown: false,
  dragging: null,   // {mode:'move'|'scale'|'rotate'|'draw'|'pan', ...}
  hover: null,
  runtime: null,    // 播放时: 运行时图形列表(替代编辑内容)
  roleView: false,  // 「静/动」角色视图: 压暗静态图元
  reconnectView: false, // 「重连后」视图: 隐藏只发过一次的静态图元
  snapEnabled: true,/* 吸附/对齐辅助线 */
  currentColor: 'main', /* 新图形颜色, 由绘制工具面板选择 */
  currentWidth: 3,      /* 新图形线宽 */
  guides: [],       // [{axis:'x'|'y', pos}] 当前拖动中的对齐线
  drilledGroup: null, /* 双击进入组件后: 正在编辑的组件组 ID */
  inlineEditName: null, /* 内联文字编辑中的图形名: 画布暂不绘制, 由 HTML 输入框接管 */
  bgImg: null,      // 客户端画面背景
  dirty: true,
  onCoords: null,   // (px协议坐标 | null)
  onToolDone: null, // 创建图形后回调(用于聚焦属性面板)

  init(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.resize();
    new ResizeObserver(() => { this.resize(); }).observe(canvas.parentElement);
    this.bind();
    Model.on(() => this.invalidate());
    const loop = () => {
      if (this.dirty) { this.dirty = false; this.render(); }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  },

  invalidate() { this.dirty = true; },
  resize() {
    const wrap = this.canvas.parentElement;
    const w = wrap.clientWidth, h = wrap.clientHeight;
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, w * this.dpr);
    this.canvas.height = Math.max(1, h * this.dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.invalidate();
  },
  fit() {
    const w = this.canvas.parentElement.clientWidth - 48;
    const h = this.canvas.parentElement.clientHeight - 48;
    this.zoom = Math.max(0.15, Math.min(w / L.screenW, h / L.screenH));
    this.panX = (this.canvas.parentElement.clientWidth - L.screenW * this.zoom) / 2;
    this.panY = (this.canvas.parentElement.clientHeight - L.screenH * this.zoom) / 2;
    this.invalidate();
  },

  /* ---- 坐标变换 ---- */
  toScreen(x, y) { return [this.panX + x * this.zoom, this.panY + (L.screenH - y) * this.zoom]; },
  toProto(sx, sy) {
    return [Math.round((sx - this.panX) / this.zoom), Math.round(L.screenH - (sy - this.panY) / this.zoom)];
  },
  toProtoF(sx, sy) {
    return [(sx - this.panX) / this.zoom, L.screenH - (sy - this.panY) / this.zoom];
  },
  selectedFigures() {
    return Model.s.selected.map(n => Model.getFigure(n)).filter(Boolean);
  },
  selectionBounds() {
    return Transform ? Transform.bounds(this.selectedFigures()) : null;
  },

  /* ---- 事件绑定 ---- */
  bind() {
    const cv = this.canvas;
    const ptr = e => {
      const r = cv.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const figAt = (sx, sy) => this.hitAtScreen(sx, sy);
    const handleAt = (sx, sy) => {
      /* 变换手柄命中(编辑覆盖层), 返回 {kind, x, y} */
      if (this.tool !== 'select' || this.runtime) return null;
      for (const h of this.transformHandles()) {
        if (Math.abs(sx - h.x) <= 7 && Math.abs(sy - h.y) <= 7) return h;
      }
      return null;
    };

    cv.addEventListener('pointerdown', e => {
      cv.setPointerCapture(e.pointerId);
      const [sx, sy] = ptr(e);
      if (e.button === 1) {
        this.dragging = { mode: 'pan', sx, sy, panX: this.panX, panY: this.panY };
        return;
      }
      if (e.button !== 0) return;
      if (this.runtime) return; // 播放中不可编辑
      this.guides = [];

      if (this.spaceDown) {
        /* 空格 + 拖拽选中图形 = 任意角旋转；空白处仍是平移 */
        const box = this.selectionBounds();
        let inside = false;
        if (box) {
          const [bx0, by0] = this.toScreen(box.x0, box.y1);
          const [bx1, by1] = this.toScreen(box.x1, box.y0);
          inside = sx >= bx0 - 8 && sx <= bx1 + 8 && sy >= by0 - 8 && sy <= by1 + 8;
        }
        if (Model.s.selected.length && inside) {
          this.beginRotate(sx, sy);
          return;
        }
        this.dragging = { mode: 'pan', sx, sy, panX: this.panX, panY: this.panY };
        return;
      }

      if (this.tool === 'rotate') {
        const f = figAt(sx, sy);
        if (f) {
          let names;
          if (f._group && this.drilledGroup !== f._group) {
            names = Model.curFigs().filter(x => x._group === f._group).map(x => x.name);
          } else {
            names = [f.name];
          }
          if (!names.every(n => Model.s.selected.includes(n))) Model.select(names);
        }
        if (!Model.s.selected.length) return;
        this.beginRotate(sx, sy);
        return;
      }

      if (this.tool === 'select') {
        const h = handleAt(sx, sy);
        if (h) {
          if (h.kind === 'rotate') this.beginRotate(sx, sy);
          else this.beginScale(h.kind, sx, sy);
          return;
        }
        const f = figAt(sx, sy);
        if (f) {
          /* 组件组选择: 单击整组; 双击后(钻取)单击选单个元素 */
          let names;
          if (f._group && this.drilledGroup !== f._group) {
            names = Model.curFigs().filter(x => x._group === f._group).map(x => x.name);
          } else {
            names = [f.name];
          }
          const ctrl = e.ctrlKey || e.metaKey;
          const shift = e.shiftKey;
          if (!ctrl && !shift) {
            if (!Model.s.selected.includes(f.name)) Model.select(names);
          } else if (ctrl) {
            Model.select(names, true);
          } else {
            Model.addSelection(names);
          }
          this.dragging = { mode: 'move', sx, sy, moved: false, names: Model.s.selected.slice(), undoPushed: false };
        } else {
          Model.select([]);
          if (e.shiftKey) {
            this.dragging = { mode: 'rubber', sx, sy, x0: sx, y0: sy };
          } else {
            /* 左键拖拽空白处 = 平移视图 */
            this.dragging = { mode: 'pan', sx, sy, panX: this.panX, panY: this.panY };
            cv.style.cursor = 'grabbing';
          }
        }
        return;
      }
      if (this.tool === 'eraser') {
        this.dragging = { mode: 'erase', names: [] };
        const f = figAt(sx, sy);
        if (f) this.dragging.names.push(f.name);
        return;
      }
      if (this.tool === 'eyedropper') {
        const f = figAt(sx, sy);
        if (f) {
          this.currentColor = f.color || 'main';
          if (this.onColorPick) this.onColorPick(this.currentColor);
        }
        return;
      }
      /* 绘制工具: 记录起点(可吸附到其他图元/屏幕中心) */
      let [px, py] = this.toProto(sx, sy);
      if (!e.altKey) [px, py] = this.snapPoint(px, py, new Set());
      this.dragging = { mode: 'draw', tool: this.tool, px0: clampC(px), py0: clampC(py), px: px, py: py, moved: false };
      if (this.tool === 'pencil') this.dragging.points = [[clampC(px), clampC(py)]];
    });

    cv.addEventListener('pointermove', e => {
      const [sx, sy] = ptr(e);
      let [px, py] = this.toProto(sx, sy);
      if (this.onCoords) this.onCoords(this.inWindow(px, py) ? [px, py] : null, [px, py]);
      const d = this.dragging;
      if (!d) {
        const wasHover = this.hover;
        this.hover = figAt(sx, sy);
        /* 悬停光标反馈: 手柄优先, 其次图形 */
        if (this.tool === 'select' && !this.runtime) {
          const h = handleAt(sx, sy);
          if (h) cv.style.cursor = cursorForHandle(h.kind);
          else if (this.spaceDown) cv.style.cursor = 'grab';
          else cv.style.cursor = this.hover ? 'move' : 'default';
        } else if (this.tool === 'rotate' && !this.runtime) {
          cv.style.cursor = 'grab';
        }
        if (!!wasHover !== !!this.hover) this.invalidate();
        return;
      }
      if (d.mode === 'erase') {
        const f = figAt(sx, sy);
        if (f && !d.names.includes(f.name)) d.names.push(f.name);
        this.invalidate();
      } else if (d.mode === 'pan') {
        this.panX = d.panX + (sx - d.sx);
        this.panY = d.panY + (sy - d.sy);
        this.invalidate();
      } else if (d.mode === 'move') {
        /* 拖拽起始快照: 始终以 快照+位移 计算, 位置不随事件累积 */
        if (!d.orig) d.orig = d.names.map(n => { const f = Model.getFigure(n); return f ? JSON.parse(JSON.stringify(f)) : null; });
        let dx = Math.round((sx - d.sx) / this.zoom);
        let dy = Math.round(-(sy - d.sy) / this.zoom);
        if (!e.altKey && this.snapEnabled) {
          let box = null;
          for (const o of d.orig) {
            if (!o) continue;
            const b = this.figBounds(o);
            if (!b) continue;
            box = box ? {
              x0: Math.min(box.x0, b.x0), x1: Math.max(box.x1, b.x1),
              y0: Math.min(box.y0, b.y0), y1: Math.max(box.y1, b.y1),
            } : b;
          }
          const snapped = this.snapMoveBounds(box, dx, dy, new Set(d.names));
          dx = snapped.dx; dy = snapped.dy;
        } else {
          this.clearGuides();
        }
        if (dx || dy) {
          if (!d.undoPushed) { Model.pushHistory(); d.undoPushed = true; }
          const cl = v => Math.max(0, Math.min(L.coordMax, Math.round(v)));
          d.names.forEach((n, i) => {
            const f = Model.getFigure(n), o = d.orig[i];
            if (!f || !o) return;
            f.x = cl(o.x + dx); f.y = cl(o.y + dy);
            if (f.x2 !== undefined) { f.x2 = cl(o.x2 + dx); f.y2 = cl(o.y2 + dy); }
          });
          d.moved = true;
          Model.scheduleSave();
          Model.emit({ changed: true, redraw: true, dragging: true });
        }
      } else if (d.mode === 'scale') {
        const [fx, fy] = this.toProtoF(sx, sy);
        this.updateScale(d, fx, fy, e.shiftKey);
      } else if (d.mode === 'rotate') {
        this.updateRotate(d, sx, sy, e.shiftKey);
      } else if (d.mode === 'draw') {
        /* 先吸附, 再施加 Shift 约束, 保证约束不会被吸附破坏 */
        if (!e.altKey && this.snapEnabled) [px, py] = this.snapPoint(px, py, new Set());
        else this.clearGuides();
        if (e.shiftKey) {
          if (d.tool === 'line') {
            const horizontal = Math.abs(px - d.px0) >= Math.abs(py - d.py0);
            if (horizontal) py = d.py0;
            else px = d.px0;
            this.guides = this.guides.filter(g => g.axis !== (horizontal ? 'y' : 'x'));
          } else if (d.tool === 'rect') {
            const sgx = px >= d.px0 ? 1 : -1, sgy = py >= d.py0 ? 1 : -1;
            const side = Math.max(Math.abs(px - d.px0), Math.abs(py - d.py0));
            px = d.px0 + sgx * side; py = d.py0 + sgy * side;
          }
        }
        d.px = px; d.py = py;
        if (d.tool === 'pencil' && d.points) {
          const last = d.points[d.points.length - 1];
          if (!last || Math.hypot(px - last[0], py - last[1]) >= 1) {
            d.points.push([clampC(px), clampC(py)]);
            if (d.points.length > 240) d.points.shift();
            d.moved = true;
          }
        }
        if (Math.abs(px - d.px0) > 2 || Math.abs(py - d.py0) > 2) d.moved = true;
        this.invalidate();
      } else if (d.mode === 'rubber') {
        this.clearGuides();
        d.x0 = sx; d.y0 = sy;
        this.invalidate();
      }
    });

    cv.addEventListener('pointerup', e => {
      const d = this.dragging;
      this.dragging = null;
      this.guides = [];
      this.invalidate();
      if (this.tool === 'select') cv.style.cursor = 'default';
      else if (this.tool === 'rotate') cv.style.cursor = 'grab';
      if (!d) return;
      const [sx, sy] = ptr(e);
      if (d.mode === 'erase') {
        if (d.names.length) Model.removeFigures(d.names);
        this.invalidate();
      } else if (d.mode === 'rotate') {
        if (Math.abs(d.deg) >= 0.5) {
          const res = Model.transformSelected({ type: 'rotate', deg: d.deg });
          if (res && res.warnings && res.warnings.length && this.onTransformNotice) this.onTransformNotice(res.warnings);
        }
        this.invalidate();
      } else if (d.mode === 'draw') {
        const figs = this.figuresFromDraw(d, e.shiftKey);
        if (figs.length === 1) {
          const created = Model.addFigure(figs[0]);
          Model.select([created.name]);
          if (this.onToolDone) this.onToolDone(created);
        } else if (figs.length > 1) {
          const created = Model.insertFigures(figs);
          Model.select(created.map(f => f.name));
        }
        this.invalidate();
      } else if (d.mode === 'rubber') {
        /* 框选 */
        const x0 = Math.min(d.sx, d.x0), x1 = Math.max(d.sx, d.x0);
        const y0 = Math.min(d.sy, d.y0), y1 = Math.max(d.sy, d.y0);
        const hits = [];
        for (const f of Model.curFigs()) {
          const [fx, fy] = this.toScreen(...this.figCenter(f));
          if (fx >= x0 - 4 && fx <= x1 + 4 && fy >= y0 - 4 && fy <= y1 + 4) hits.push(f.name);
        }
        if (hits.length) Model.select(hits);
        this.invalidate();
      }
    });

    cv.addEventListener('wheel', e => {
      e.preventDefault();
      const [sx, sy] = ptr(e);
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      const nz = Math.max(0.15, Math.min(4, this.zoom * factor));
      /* 光标为锚点缩放: 协议点保持屏幕位置 */
      const [px, py] = this.toProto(sx, sy);
      this.zoom = nz;
      this.panX = sx - px * nz;
      this.panY = sy - (L.screenH - py) * nz;
      this.invalidate();
    }, { passive: false });

    window.addEventListener('keydown', e => {
      if (e.code === 'Space' && !e.repeat) {
        const t = document.activeElement;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
        this.spaceDown = true;
        this.canvas.style.cursor = 'grab';
        e.preventDefault();
      }
      if (e.key === 'Escape') this.cancelDrag();
    });
    window.addEventListener('blur', () => { this.spaceDown = false; });
    window.addEventListener('keyup', e => {
      if (e.code === 'Space') { this.spaceDown = false; this.canvas.style.cursor = this.tool === 'rotate' ? 'grab' : this.tool === 'select' ? 'default' : 'crosshair'; }
    });
    window.addEventListener('resize', () => this.invalidate());
  },

  inWindow(px, py) { return px >= 0 && px <= L.screenW && py >= 0 && py <= L.screenH; },

  /* Esc: 取消进行中的拖拽(绘制取消/移动恢复/手柄恢复) */
  cancelDrag() {
    this.guides = [];
    const d = this.dragging;
    if (!d) { this.invalidate(); return; }
    if (d.mode === 'move' && d.orig && d.undoPushed) {
      /* 恢复拖拽前位置(已在历史中入栈的快照不动, 恢复现场) */
      d.orig.forEach((o, i) => {
        const f = o && Model.getFigure(d.names[i]);
        if (f) Object.assign(f, JSON.parse(JSON.stringify(o)));
      });
      Model.scheduleSave();
      Model.emit({ changed: true, redraw: true });
    } else if (d.mode === 'scale' && d.orig) {
      d.orig.forEach((o, i) => {
        const f = o && Model.getFigure(d.names[i]);
        if (!f) return;
        for (const key of Object.keys(f)) delete f[key];
        Object.assign(f, JSON.parse(JSON.stringify(o)));
      });
      Model.scheduleSave();
      Model.emit({ changed: true, redraw: true, structure: true });
    }
    this.dragging = null;
    if (this.tool === 'select') this.canvas.style.cursor = 'default';
    else if (this.tool === 'rotate') this.canvas.style.cursor = 'grab';
    this.invalidate();
  },

  /* 以画布中心为锚缩放(供 −/＋ 按钮) */
  zoomBy(factor) {
    const W = this.canvas.parentElement.clientWidth, H = this.canvas.parentElement.clientHeight;
    const sx = W / 2, sy = H / 2;
    const [px, py] = this.toProto(sx, sy);
    this.zoom = Math.max(0.15, Math.min(4, this.zoom * factor));
    this.panX = sx - px * this.zoom;
    this.panY = sy - (L.screenH - py) * this.zoom;
    this.invalidate();
  },

  /* 屏幕坐标 → 命中的图形(供右键菜单/外部使用) */
  hitAtScreen(sx, sy) {
    const [px, py] = this.toProto(sx, sy);
    const figs = (this.runtime || Model.curFigs()).slice().sort((a, b) => b.layer - a.layer);
    const tol = 6 / this.zoom;
    for (const f of figs) if (this.hitTest(f, px, py, tol)) return f;
    return null;
  },

  setBackground(img) { this.bgImg = img; this.invalidate(); },

  setTool(t) { this.tool = t; this.guides = []; this.canvas.style.cursor = t === 'select' ? 'default' : t === 'rotate' ? 'grab' : 'crosshair'; this.invalidate(); },
  setRuntime(list) { this.runtime = list; this.invalidate(); },

  figureFromDraw(d, uniform) {
    const base = {
      layer: Model.curFigs().length ? Math.min(9, Model.protoSummary().maxLayer + 1) : 0,
      color: this.currentColor || 'main',
      width: Math.max(1, Math.min(L.widthMax, Math.round(this.currentWidth) || 3)),
      /* 默认静态：新画的标签/图元不参与运行期更新；数值类型自动动态 */
      role: 'static',
    };
    const [px0, py0, px, py] = [d.px0, d.py0, clampC(d.px), clampC(d.py)];
    switch (d.tool) {
      case 'line': return { ...base, type: 'line', x: px0, y: py0, x2: px, y2: py };
      case 'rect': return { ...base, type: 'rect', x: Math.min(px0, px), y: Math.min(py0, py), x2: Math.max(px0, px), y2: Math.max(py0, py) };
      case 'round': {
        const r = Math.round(Math.hypot(px - px0, py - py0));
        if (r < 2) return null;
        return { ...base, type: 'round', x: px0, y: py0, r: Math.min(r, L.radiusMax) };
      }
      case 'ellipse': {
        const rx = Math.abs(px - px0), ry = Math.abs(py - py0);
        if (rx < 2 || ry < 2) return null;
        return { ...base, type: 'ellipse', x: px0, y: py0, rx: Math.min(rx, L.coordMax), ry: uniform ? rx : Math.min(ry, L.coordMax) };
      }
      case 'arc': {
        const r = Math.round(Math.hypot(px - px0, py - py0));
        if (r < 2) return null;
        return { ...base, type: 'arc', x: px0, y: py0, rx: Math.min(r, L.coordMax), ry: Math.min(r, L.coordMax), a0: 0, a1: 90 };
      }
      case 'text': return { ...base, type: 'text', x: px0, y: py0, fontSize: 24, text: 'TEXT', width: 2 };
      case 'int': return { ...base, type: 'int', role: 'dynamic', x: px0, y: py0, fontSize: 24, value: 0, width: 2 };
      case 'float': return { ...base, type: 'float', role: 'dynamic', x: px0, y: py0, fontSize: 24, value: 0, decimals: RMU.DEFAULT_DECIMALS, width: 2 };
    }
    return null;
  },

  /* 把一次拖拽转换成 1 个或多个协议图形；组合形状用 _groupKey 保持同组 */
  figuresFromDraw(d, uniform) {
    const simple = this.figureFromDraw(d, uniform);
    if (simple) return [simple];
    const [rawX0, rawY0, rawX1, rawY1] = [d.px0, d.py0, d.px, d.py];
    const x0 = clampC(Math.min(rawX0, rawX1)), x1 = clampC(Math.max(rawX0, rawX1));
    const y0 = clampC(Math.min(rawY0, rawY1)), y1 = clampC(Math.max(rawY0, rawY1));
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const w = x1 - x0, h = y1 - y0;
    const base = {
      layer: Model.curFigs().length ? Math.min(9, Model.protoSummary().maxLayer + 1) : 0,
      color: this.currentColor || 'main',
      width: Math.max(1, Math.min(L.widthMax, Math.round(this.currentWidth) || 3)),
      role: 'static',
      _groupKey: 'shape',
    };
    const line = (ax, ay, bx, by) => ({ ...base, type: 'line', x: Math.round(ax), y: Math.round(ay), x2: Math.round(bx), y2: Math.round(by) });
    const poly = (pts, closed = true) => {
      const out = [];
      for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        if (a[0] !== b[0] || a[1] !== b[1]) out.push(line(a[0], a[1], b[0], b[1]));
      }
      return out;
    };

    if (d.tool === 'pencil') {
      const pts = d.points || [];
      if (pts.length < 2 || Math.hypot(pts[pts.length - 1][0] - pts[0][0], pts[pts.length - 1][1] - pts[0][1]) < 2) return [];
      const out = [];
      for (let i = 1; i < pts.length; i++) {
        if (pts[i][0] !== pts[i - 1][0] || pts[i][1] !== pts[i - 1][1]) out.push(line(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]));
      }
      return out;
    }
    if (w < 3 || h < 3) return [];

    if (d.tool === 'triangle') return poly([[cx, y1], [x1, y0], [x0, y0]]);
    if (d.tool === 'diamond') return poly([[cx, y1], [x1, cy], [cx, y0], [x0, cy]]);
    if (d.tool === 'pentagon' || d.tool === 'hexagon') {
      const n = d.tool === 'pentagon' ? 5 : 6;
      const rx = w / 2, ry = h / 2, pts = [];
      for (let i = 0; i < n; i++) {
        const a = Math.PI / 2 + i * Math.PI * 2 / n;
        pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
      }
      return poly(pts);
    }
    if (d.tool === 'star') {
      const rx = w / 2, ry = h / 2, pts = [];
      for (let i = 0; i < 10; i++) {
        const a = Math.PI / 2 + i * Math.PI / 5;
        const r = i % 2 ? 0.44 : 1;
        pts.push([cx + rx * r * Math.cos(a), cy + ry * r * Math.sin(a)]);
      }
      return poly(pts);
    }
    if (d.tool === 'arrow') {
      const head = Math.min(Math.max(w, h) * 0.32, 60);
      if (w >= h) {
        const dir = rawX1 >= rawX0 ? 1 : -1;
        const tip = dir > 0 ? x1 : x0, baseX = tip - dir * head;
        const top = cy + h * 0.28, bot = cy - h * 0.28;
        const pts = dir > 0
          ? [[x0, top], [baseX, top], [baseX, y1], [tip, cy], [baseX, y0], [baseX, bot], [x0, bot]]
          : [[x1, top], [baseX, top], [baseX, y1], [tip, cy], [baseX, y0], [baseX, bot], [x1, bot]];
        return poly(pts);
      }
      const dir = rawY1 >= rawY0 ? 1 : -1;
      const tip = dir > 0 ? y1 : y0, baseY = tip - dir * head;
      const left = cx - w * 0.28, right = cx + w * 0.28;
      const pts = dir > 0
        ? [[left, y0], [left, baseY], [x0, baseY], [cx, tip], [x1, baseY], [right, baseY], [right, y0]]
        : [[left, y1], [left, baseY], [x0, baseY], [cx, tip], [x1, baseY], [right, baseY], [right, y1]];
      return poly(pts);
    }
    if (d.tool === 'roundrect') {
      const r = Math.max(2, Math.min(w, h) * 0.2);
      const out = [];
      if (w > 2 * r) {
        out.push(line(x0 + r, y1, x1 - r, y1));
        out.push(line(x0 + r, y0, x1 - r, y0));
      }
      if (h > 2 * r) {
        out.push(line(x0, y0 + r, x0, y1 - r));
        out.push(line(x1, y0 + r, x1, y1 - r));
      }
      const arc = (ax, ay, a0, a1) => ({ ...base, type: 'arc', x: Math.round(ax), y: Math.round(ay), rx: Math.round(r), ry: Math.round(r), a0, a1 });
      out.push(arc(x1 - r, y1 - r, 0, 90));
      out.push(arc(x1 - r, y0 + r, 90, 180));
      out.push(arc(x0 + r, y0 + r, 180, 270));
      out.push(arc(x0 + r, y1 - r, 270, 359));
      return out;
    }
    return [];
  },

  /* ---- 变换手柄 / 缩放 / 旋转 ---- */
  transformHandles() {
    const box = this.selectionBounds();
    if (!box) return [];
    const [x0, y0] = this.toScreen(box.x0, box.y1); // 屏幕左上
    const [x1, y1] = this.toScreen(box.x1, box.y0); // 屏幕右下
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    const below = y0 < 32;
    return [
      { kind: 'nw', x: x0, y: y0 }, { kind: 'n', x: mx, y: y0 }, { kind: 'ne', x: x1, y: y0 },
      { kind: 'e', x: x1, y: my }, { kind: 'se', x: x1, y: y1 }, { kind: 's', x: mx, y: y1 },
      { kind: 'sw', x: x0, y: y1 }, { kind: 'w', x: x0, y: my },
      { kind: 'rotate', x: mx, y: below ? y1 + 26 : y0 - 26, side: below ? 'bottom' : 'top' },
    ];
  },
  beginScale(kind, sx, sy) {
    const figs = this.selectedFigures();
    const box = Transform && Transform.bounds(figs);
    if (!box) return;
    this.dragging = {
      mode: 'scale', kind, box,
      orig: figs.map(f => JSON.parse(JSON.stringify(f))),
      names: figs.map(f => f.name),
      undoPushed: false,
    };
  },
  beginRotate(sx, sy) {
    const figs = this.selectedFigures();
    const box = Transform && Transform.bounds(figs);
    if (!box) return;
    const [csx, csy] = this.toScreen(box.cx, box.cy);
    const startAng = Math.atan2(sy - csy, sx - csx);
    this.dragging = {
      mode: 'rotate',
      orig: figs.map(f => JSON.parse(JSON.stringify(f))),
      names: figs.map(f => f.name),
      box, deg: 0, preview: null,
      startAng, prevAng: startAng, accum: 0,
    };
    this.canvas.style.cursor = 'grabbing';
  },
  updateScale(d, px, py, shift) {
    const b = d.box;
    const k = d.kind;
    const west = k.includes('w'), east = k.includes('e');
    const north = k.includes('n'), south = k.includes('s');
    const bw = Math.max(1, b.x1 - b.x0), bh = Math.max(1, b.y1 - b.y0);
    let sx = 1, sy = 1;
    if (west) sx = (b.x1 - px) / bw;
    else if (east) sx = (px - b.x0) / bw;
    if (north) sy = (py - b.y0) / bh;
    else if (south) sy = (b.y1 - py) / bh;
    if ((west || east) && (north || south) && shift) {
      const s = Math.abs(sx - 1) >= Math.abs(sy - 1) ? sx : sy;
      sx = sy = s;
    }
    sx = Math.max(0.01, Math.min(50, sx));
    sy = Math.max(0.01, Math.min(50, sy));
    if (Math.abs(sx - 1) < 1e-4 && Math.abs(sy - 1) < 1e-4) return;
    const anchor = {
      x: east ? b.x0 : west ? b.x1 : b.cx,
      y: south ? b.y1 : north ? b.y0 : b.cy,
    };
    const res = Transform.scale(d.orig, sx, sy, anchor);
    if (!d.undoPushed) { Model.pushHistory(); d.undoPushed = true; }
    d.names.forEach((n, i) => {
      const f = Model.getFigure(n), o = res.figs[i];
      if (!f || !o) return;
      for (const key of Object.keys(f)) delete f[key];
      Object.assign(f, o);
    });
    Model.scheduleSave();
    Model.emit({ changed: true, redraw: true, structure: true, dragging: true });
  },
  updateRotate(d, sx, sy, shift) {
    const [csx, csy] = this.toScreen(d.box.cx, d.box.cy);
    const ang = Math.atan2(sy - csy, sx - csx);
    let delta = ang - (d.prevAng === undefined ? d.startAng : d.prevAng);
    while (delta > Math.PI) delta -= TAU;
    while (delta < -Math.PI) delta += TAU;
    d.accum = (d.accum || 0) + delta;
    d.prevAng = ang;
    let deg = d.accum * 180 / Math.PI;
    if (shift) deg = Math.round(deg / 15) * 15;
    d.deg = deg;
    d.preview = Transform.rotate(d.orig, deg, { center: d.box }).figs;
    this.invalidate();
  },

  figCenter(f) {
    if (f.type === 'line' || f.type === 'rect') return [(f.x + f.x2) / 2, (f.y + f.y2) / 2];
    return [f.x, f.y];
  },

  hitTest(f, px, py, tol) {
    switch (f.type) {
      case 'line': return distSeg(px, py, f.x, f.y, f.x2, f.y2) <= tol + f.width / 2;
      case 'rect': {
        const x0 = Math.min(f.x, f.x2), x1 = Math.max(f.x, f.x2);
        const y0 = Math.min(f.y, f.y2), y1 = Math.max(f.y, f.y2);
        const dx = Math.min(Math.abs(px - x0), Math.abs(px - x1));
        const dy = Math.min(Math.abs(py - y0), Math.abs(py - y1));
        const inX = px >= x0 && px <= x1, inY = py >= y0 && py <= y1;
        return (inX && dy <= tol) || (inY && dx <= tol);
      }
      case 'round': return Math.abs(Math.hypot(px - f.x, py - f.y) - f.r) <= tol + f.width;
      case 'ellipse': case 'arc': {
        const rx = Math.max(f.rx, 1), ry = Math.max(f.ry, 1);
        const n = Math.hypot((px - f.x) / rx, (py - f.y) / ry);
        if (Math.abs(n - 1) * Math.min(rx, ry) > tol + f.width) return false;
        if (f.type !== 'arc') return true;
        const ang = ((Math.atan2(py - f.y, px - f.x) * 180 / Math.PI) + 90 + 360) % 360; // 协议角
        const a0 = f.a0, a1 = f.a1;
        if (a0 <= a1) return ang >= a0 && ang <= a1;
        return ang >= a0 || ang <= a1;
      }
      case 'text': case 'int': case 'float': {
        const label = this.textOf(f);
        const fs = f.fontSize || 20;
        const w = RMU.textWidth(label, fs);
        /* 字格:左边界 x,下边界 y,向上 fs、向右 len×fs */
        /* 文字框:上沿在协议 y,向 -y 延伸 fs */
        return px >= f.x - 4 && px <= f.x + w + 4 && py >= f.y - fs - 4 && py <= f.y + 4;
      }
    }
    return false;
  },

  textOf(f) {
    return RMU.figureText(f);
  },

  colorOf(f) {
    if (f.color === 'main') return RMU.MAIN_RGB;
    if (f.color && f.color[0] === '#') return f.color; /* 自定义 RGB(设计自由色) */
    return RMU.COLOR_RGB[f.color] || '#FFF';
  },

  /* ---- 渲染 ---- */
  render() {
    const ctx = this.ctx, k = this.zoom * this.dpr;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    const W = this.canvas.width / this.dpr, H = this.canvas.height / this.dpr;
    ctx.clearRect(0, 0, W, H);

    /* 画布底色与窗口区域 */
    const [wx, wy] = this.toScreen(0, L.screenH);
    const ww = L.screenW * this.zoom, wh = L.screenH * this.zoom;
    ctx.fillStyle = '#05080D';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#070B12';
    ctx.fillRect(wx, wy, ww, wh);

    /* 客户端画面背景(cover 裁切, 透明度可调) */
    const bg = Model.s.project.bg;
    if (bg && bg.enabled && this.bgImg && this.bgImg.complete && this.bgImg.naturalWidth) {
      const img = this.bgImg;
      const s = Math.max(ww / img.naturalWidth, wh / img.naturalHeight);
      const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
      ctx.save();
      ctx.beginPath(); ctx.rect(wx, wy, ww, wh); ctx.clip();
      ctx.globalAlpha = Math.max(0, Math.min(1, bg.opacity));
      ctx.drawImage(img, wx + (ww - dw) / 2, wy + (wh - dh) / 2, dw, dh);
      ctx.globalAlpha = 1;
      /* 压暗层: 保证图形读性 */
      ctx.fillStyle = 'rgba(5,8,13,0.25)';
      ctx.fillRect(wx, wy, ww, wh);
      ctx.restore();
    }

    this.drawGrid(wx, wy, ww, wh);
    if (!this.runtime) {
      this.drawSafeArea(wx, wy, ww, wh);
      this.drawRuler(wx, wy, ww, wh);
    }

    /* 窗口裁剪 */
    ctx.save();
    ctx.beginPath();
    ctx.rect(wx, wy, ww, wh);
    ctx.clip();

    const figs = (this.runtime || Model.curFigs()).slice().sort((a, b) => a.layer - b.layer);
    const rotating = !this.runtime && this.dragging && this.dragging.mode === 'rotate';
    const fading = rotating ? new Set(Model.s.selected) : null;
    for (const f of figs) {
      if (f.name === this.inlineEditName) continue;
      /* 客户端刚重启/切视角：本地 UI 被清空，只发过一次的静态图元要等下一轮重发才回来 */
      if (!this.runtime && this.reconnectView && RMU.figureRole(f) === 'static') continue;
      let dim = false;
      if (fading && fading.has(f.name)) { ctx.globalAlpha = 0.22; }
      else if (!this.runtime && this.roleView && RMU.figureRole(f) === 'static') { ctx.globalAlpha = 0.28; dim = true; }
      this.drawFigure(f);
      if ((fading && fading.has(f.name)) || dim) ctx.globalAlpha = 1;
    }

    /* 屏幕外区域提示 */
    ctx.restore();

    /* 窗口边框 */
    ctx.strokeStyle = '#3E4E64';
    ctx.lineWidth = 1;
    ctx.strokeRect(wx + 0.5, wy + 0.5, ww - 1, wh - 1);

    if (!this.runtime) this.drawEditorOverlays();
    ctx.restore();
  },

  drawGrid(wx, wy, ww, wh) {
    const ctx = this.ctx;
    const step = this.zoom >= 0.8 ? 50 : this.zoom >= 0.35 ? 100 : 250;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= L.screenW; x += step) {
      const [sx] = this.toScreen(x, 0);
      ctx.moveTo(sx + 0.5, wy); ctx.lineTo(sx + 0.5, wy + wh);
    }
    for (let y = 0; y <= L.screenH; y += step) {
      const [, sy] = this.toScreen(0, y);
      ctx.moveTo(wx, sy + 0.5); ctx.lineTo(wx + ww, sy + 0.5);
    }
    ctx.strokeStyle = 'rgba(58,78,100,0.18)';
    ctx.stroke();
  },

  /* 客户端自带 HUD 遮挡区: 顶部血条/弹量、底部机器人信息条。
   * 0x0301 画到这里会被官方客户端自己的元素盖住，所以默认压暗提示。 */
  drawSafeArea(wx, wy, ww, wh) {
    if (Model.s.project.safeArea === false) return;
    const ctx = this.ctx;
    const yMin = L.safeYMin, yMax = L.safeYMax;
    const [, syTop] = this.toScreen(0, L.screenH);      // 上边缘
    const [, syBot] = this.toScreen(0, 0);              // 下边缘
    const [, syHi] = this.toScreen(0, yMax);            // 安全区上沿
    const [, syLo] = this.toScreen(0, yMin);            // 安全区下沿
    ctx.save();
    ctx.fillStyle = 'rgba(255,90,54,0.055)';
    ctx.fillRect(wx, syTop, ww, syHi - syTop);
    ctx.fillRect(wx, syLo, ww, syBot - syLo);
    ctx.strokeStyle = 'rgba(255,90,54,0.28)';
    ctx.setLineDash([4, 5]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(wx, syHi + 0.5); ctx.lineTo(wx + ww, syHi + 0.5);
    ctx.moveTo(wx, syLo + 0.5); ctx.lineTo(wx + ww, syLo + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);
    if (this.zoom > 0.45) {
      ctx.fillStyle = 'rgba(255,90,54,0.55)';
      ctx.font = '10px "JetBrains Mono", Consolas, monospace';
      ctx.fillText('客户端 HUD 遮挡区', wx + 6, syTop + 12);
      ctx.fillText('客户端 HUD 遮挡区', wx + 6, syBot - 5);
    }
    ctx.restore();
  },

  drawRuler(wx, wy, ww, wh) {    const ctx = this.ctx;
    ctx.font = '10px "JetBrains Mono", Consolas, monospace';
    ctx.fillStyle = '#64798F';
    ctx.strokeStyle = '#3E4E64';
    ctx.lineWidth = 1;
    const step = this.zoom >= 0.8 ? 100 : 200;
    /* 底边刻度(X 协议坐标) */
    ctx.beginPath();
    for (let x = 0; x <= L.screenW; x += step / 2) {
      const [sx] = this.toScreen(x, 0);
      const major = x % step === 0;
      ctx.moveTo(sx + 0.5, wy + wh);
      ctx.lineTo(sx + 0.5, wy + wh - (major ? 8 : 4));
      if (major && x > 0) ctx.fillText(String(x), sx + 2, wy + wh - 10);
    }
    /* 左边刻度(Y 协议坐标, 向上) */
    for (let y = 0; y <= L.screenH; y += step / 2) {
      const [, sy] = this.toScreen(0, y);
      const major = y % step === 0;
      ctx.moveTo(wx, sy + 0.5);
      ctx.lineTo(wx + (major ? 8 : 4), sy + 0.5);
      if (major && y > 0) ctx.fillText(String(y), wx + 11, sy + 3);
    }
    ctx.stroke();
  },

  drawFigure(f) {
    this.drawShape(this.ctx, f, (x, y) => this.toScreen(x, y), this.zoom, this.colorOf(f));
  },

  /* 协议图形绘制(可复用: 画布 / 缩略图) */
  drawShape(ctx, f, toScreen, k, color) {
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = Math.max(1, f.width * k);
    ctx.lineCap = 'butt';
    switch (f.type) {
      case 'line': {
        const [x0, y0] = toScreen(f.x, f.y);
        const [x1, y1] = toScreen(f.x2, f.y2);
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        break;
      }
      case 'rect': {
        const [x0, y0] = toScreen(Math.min(f.x, f.x2), Math.max(f.y, f.y2));
        const w = Math.abs(f.x2 - f.x) * k, h = Math.abs(f.y2 - f.y) * k;
        ctx.strokeRect(x0 + 0.5, y0 + 0.5, Math.max(0.5, w - 1), Math.max(0.5, h - 1));
        break;
      }
      case 'round': {
        const [cx, cy] = toScreen(f.x, f.y);
        ctx.beginPath(); ctx.arc(cx, cy, Math.max(0.5, f.r * k), 0, TAU); ctx.stroke();
        break;
      }
      case 'ellipse': {
        const [cx, cy] = toScreen(f.x, f.y);
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.max(0.5, f.rx * k), Math.max(0.5, f.ry * k), 0, 0, TAU);
        ctx.stroke();
        break;
      }
      case 'arc': {
        const [cx, cy] = toScreen(f.x, f.y);
        const a0 = protoAngleToCanvas(f.a0), a1 = protoAngleToCanvas(f.a1);
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.max(0.5, f.rx * k), Math.max(0.5, f.ry * k), 0, a0, a1, false);
        ctx.stroke();
        break;
      }
      case 'text': case 'int': case 'float': {
        const [cx, cy] = toScreen(f.x, f.y);
        const fs = Math.max(1, f.fontSize || 20);
        if (fs * k < 2) break;
        ctx.save();
        ctx.strokeStyle = ctx.fillStyle;          /* 客户端是描边字，颜色走 stroke */
        RMU.drawTextCells(ctx, this.textOf(f), cx, cy, fs, k);
        ctx.restore();
        break;
      }
    }
  },

  drawEditorOverlays() {
    const ctx = this.ctx, k = this.zoom;
    const d = this.dragging;
    /* 客户端一致性风险: 导入诊断命中的图元打红色 ! 角标 */
    const issues = (Model.s.project && Model.s.project.clientIssues) || [];
    if (issues.length && k >= 0.4) {
      const risky = new Map();
      for (const it of issues) {
        if (!it.name) continue;
        if (it.level === 'warn' || !risky.has(it.name)) risky.set(it.name, it.level);
      }
      if (risky.size) {
        ctx.save();
        ctx.font = '600 9px "JetBrains Mono", Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const f of Model.curFigs()) {
          if (!risky.has(f.name)) continue;
          const b = this.figBounds(f);
          if (!b) continue;
          const [sx, sy] = this.toScreen(b.x1, b.y1);
          const warn = risky.get(f.name) === 'warn';
          ctx.fillStyle = warn ? '#FF4D4F' : '#F0B429';
          ctx.beginPath(); ctx.arc(sx + 6, sy - 6, 6, 0, TAU); ctx.fill();
          ctx.fillStyle = '#0A101B';
          ctx.fillText('!', sx + 6, sy - 5.5);
        }
        ctx.restore();
      }
    }
    /* 「静/动」角色视图: 静态压暗, 动态打 D 标 */
    if (k >= 0.4 && this.roleView) {
      ctx.save();
      ctx.font = '600 9px "JetBrains Mono", Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      for (const f of Model.curFigs()) {
        if (f.name === this.inlineEditName) continue;
        if (RMU.figureRole(f) !== 'dynamic') continue;
        const b = this.figBounds(f);
        if (!b) continue;
        const [sx, sy] = this.toScreen(b.x0, b.y1);
        ctx.fillStyle = 'rgba(255,166,8,0.95)';
        ctx.fillRect(sx - 2, sy - 12, 11, 11);
        ctx.fillStyle = '#0A101B';
        ctx.fillText('D', sx, sy - 3);
      }
      ctx.restore();
    }
    /* 吸附对齐辅助线 */
    if (this.guides.length) {
      const [wx, wy] = this.toScreen(0, L.screenH);
      const ww = L.screenW * k, wh = L.screenH * k;
      ctx.save();
      ctx.strokeStyle = 'rgba(255,90,54,0.6)';
      ctx.lineWidth = 1;
      ctx.setLineDash([6, 4]);
      for (const g of this.guides) {
        ctx.beginPath();
        if (g.axis === 'x') {
          const [sx] = this.toScreen(g.pos, 0);
          ctx.moveTo(sx + 0.5, wy); ctx.lineTo(sx + 0.5, wy + wh);
        } else {
          const [, sy] = this.toScreen(0, g.pos);
          ctx.moveTo(wx, sy + 0.5); ctx.lineTo(wx + ww, sy + 0.5);
        }
        ctx.stroke();
      }
      ctx.restore();
    }
    /* 框选 */
    if (d && d.mode === 'rubber') {
      ctx.strokeStyle = 'rgba(255,90,54,0.8)';
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(Math.min(d.sx, d.x0), Math.min(d.sy, d.y0), Math.abs(d.x0 - d.sx), Math.abs(d.y0 - d.sy));
      ctx.setLineDash([]);
    }
    /* 绘制预览 */
    if (d && d.mode === 'draw' && d.moved) {
      const previews = this.figuresFromDraw(d, false);
      ctx.globalAlpha = 0.65;
      for (const tmp of previews) this.drawFigure(tmp);
      ctx.globalAlpha = 1;
    }
    /* 旋转预览: 原位图淡出, 变换后的几何高亮显示 */
    if (d && d.mode === 'rotate' && d.preview) {
      ctx.save();
      ctx.globalAlpha = 0.9;
      for (const tmp of d.preview) this.drawFigure(tmp);
      ctx.globalAlpha = 1;
      const pb = Transform.bounds(d.preview);
      if (pb) {
        const [px0, py0] = this.toScreen(pb.x0, pb.y1);
        const [px1, py1] = this.toScreen(pb.x1, pb.y0);
        ctx.strokeStyle = 'rgba(255,90,54,0.95)';
        ctx.setLineDash([6, 4]);
        ctx.lineWidth = 1;
        ctx.strokeRect(px0 - 4, py0 - 4, px1 - px0 + 8, py1 - py0 + 8);
        ctx.setLineDash([]);
      }
      const [ccx, ccy] = this.toScreen(d.box.cx, d.box.cy);
      const label = Math.round(d.deg) + '°';
      ctx.font = '600 11px "JetBrains Mono", Consolas, monospace';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = '#FF5A36';
      ctx.fillRect(ccx - tw / 2 - 7, ccy - 28, tw + 14, 20);
      ctx.fillStyle = '#0A101B';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, ccx, ccy - 17);
      ctx.restore();
    }

    /* 选中: 一个包围盒 + 4 边 / 4 角缩放手柄 + 旋转手柄 */
    const box = this.selectionBounds();
    if (box && (!d || d.mode !== 'rotate')) {
      const [bx, by] = this.toScreen(box.x0, box.y1);
      const [ex, ey] = this.toScreen(box.x1, box.y0);
      ctx.strokeStyle = 'rgba(255,90,54,0.9)';
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1;
      ctx.strokeRect(bx - 4, by - 4, ex - bx + 8, ey - by + 8);
      ctx.setLineDash([]);

      if (!d || d.mode !== 'rotate') {
        const hs = this.transformHandles();
        const rot = hs.find(h => h.kind === 'rotate');
        const anchor = rot && hs.find(h => h.kind === (rot.side === 'bottom' ? 's' : 'n'));
        if (anchor && rot) {
          ctx.strokeStyle = 'rgba(255,90,54,0.7)';
          ctx.beginPath();
          ctx.moveTo(anchor.x, anchor.y + (rot.side === 'bottom' ? 4 : -4));
          ctx.lineTo(rot.x, rot.y + (rot.side === 'bottom' ? -6 : 6));
          ctx.stroke();
        }
        for (const h of hs) {
          if (h.kind === 'rotate' || this.tool === 'rotate') continue;
          ctx.fillStyle = '#FF5A36';
          ctx.strokeStyle = '#0A101B';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.rect(h.x - 4, h.y - 4, 8, 8);
          ctx.fill(); ctx.stroke();
        }
        if (rot) {
          ctx.fillStyle = '#FF5A36';
          ctx.strokeStyle = '#0A101B';
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(rot.x, rot.y, 7, 0, TAU); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#0A101B';
          ctx.font = 'bold 10px "JetBrains Mono", Consolas, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('↻', rot.x, rot.y + 0.5);
        }
      }
    }
  },

  figBounds(f) {
    switch (f.type) {
      case 'line': case 'rect':
        return { x0: Math.min(f.x, f.x2), x1: Math.max(f.x, f.x2), y0: Math.min(f.y, f.y2), y1: Math.max(f.y, f.y2) };
      case 'round': return { x0: f.x - f.r, x1: f.x + f.r, y0: f.y - f.r, y1: f.y + f.r };
      case 'ellipse': case 'arc': return { x0: f.x - f.rx, x1: f.x + f.rx, y0: f.y - f.ry, y1: f.y + f.ry };
      case 'text': case 'int': case 'float': {
        const label = this.textOf(f);
        const fs = f.fontSize || 20;
        /* 客户端锚点是文字框上沿（屏幕坐标），框向协议 -y 方向延伸一个字号 */
        return { x0: f.x, x1: f.x + RMU.textWidth(label, fs), y0: f.y - fs, y1: f.y };
      }
    }
    return null;
  },

  /* ---- 吸附 / 对齐辅助线 ---- */
  snapTargets(exclude) {
    const xs = [0, L.screenW / 2, L.screenW];
    const ys = [0, L.screenH / 2, L.screenH];
    for (const f of Model.curFigs()) {
      if (exclude && exclude.has(f.name)) continue;
      const b = this.figBounds(f);
      if (!b) continue;
      xs.push(b.x0, b.x1, (b.x0 + b.x1) / 2);
      ys.push(b.y0, b.y1, (b.y0 + b.y1) / 2);
    }
    return { xs, ys };
  },
  bestSnap(v, list, tol) {
    let best = null, bd = tol;
    for (const t of list) {
      const d = Math.abs(v - t);
      if (d < bd) { bd = d; best = t; }
    }
    return best;
  },
  snapPoint(px, py, exclude) {
    this.guides = [];
    if (!this.snapEnabled) return [px, py];
    const tol = 7 / this.zoom;
    const { xs, ys } = this.snapTargets(exclude);
    const tx = this.bestSnap(px, xs, tol);
    const ty = this.bestSnap(py, ys, tol);
    if (tx !== null) { px = tx; this.guides.push({ axis: 'x', pos: tx }); }
    if (ty !== null) { py = ty; this.guides.push({ axis: 'y', pos: ty }); }
    return [px, py];
  },
  snapMoveBounds(box, dx, dy, exclude) {
    this.guides = [];
    if (!this.snapEnabled || !box) return { dx, dy };
    const tol = 7 / this.zoom;
    const { xs, ys } = this.snapTargets(exclude);
    const candX = [box.x0 + dx, (box.x0 + box.x1) / 2 + dx, box.x1 + dx];
    const candY = [box.y0 + dy, (box.y0 + box.y1) / 2 + dy, box.y1 + dy];
    let bestX = null, bxD = Infinity, bxT = 0;
    for (const c of candX) for (const t of xs) {
      const d = Math.abs(c - t);
      if (d < bxD) { bxD = d; bxT = t; bestX = c; }
    }
    let bestY = null, byD = Infinity, byT = 0;
    for (const c of candY) for (const t of ys) {
      const d = Math.abs(c - t);
      if (d < byD) { byD = d; byT = t; bestY = c; }
    }
    if (bestX !== null && bxD <= tol) {
      dx += bxT - bestX;
      this.guides.push({ axis: 'x', pos: bxT });
    }
    if (bestY !== null && byD <= tol) {
      dy += byT - bestY;
      this.guides.push({ axis: 'y', pos: byT });
    }
    return { dx: Math.round(dx), dy: Math.round(dy) };
  },
  clearGuides() {
    if (this.guides.length) { this.guides = []; this.invalidate(); }
  },
};

function clampC(v) { return Math.max(0, Math.min(L.coordMax, Math.round(v))); }
function cursorForHandle(kind) {
  if (kind === 'rotate') return 'grab';
  if (kind === 'nw' || kind === 'se') return 'nwse-resize';
  if (kind === 'ne' || kind === 'sw') return 'nesw-resize';
  if (kind === 'n' || kind === 's') return 'ns-resize';
  if (kind === 'e' || kind === 'w') return 'ew-resize';
  return 'default';
}
function distSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (!l2) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

window.View = View;
})();
