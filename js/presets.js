/* ============================================================
 * RM-JIT-UI / presets.js —— 预设组件库(按功能分类)
 *
 * 组件清单基于真实比赛需求调研, 每个组件标注其裁判系统数据来源:
 *  - 0x0201 机器人性能体系: 血量/热量上限/冷却值/功率上限/枪口供电状态位
 *  - 0x0202 缓冲能量(J) + 17mm/42mm 枪口热量
 *  - 0x0207 实时射击数据: 弹速/射频/发射机构
 *  - 0x0208 允许发弹量/剩余金币
 *  - 0x0204 增益(回血/冷却/防御/攻击) + 底盘能量
 *  - 0x0209 RFID 场地交互 / 0x0001 比赛阶段与时间 / 0x020A 飞镖
 *  - 0x020D 哨兵决策 / 0x0101 场地事件
 *
 * 全部由协议图形拼装(矩形/圆不填充 → 粗线模拟填充);
 * 每个预设携带参数 schema, 可调参数后重建; _tag 用于识别归属。
 * ============================================================ */
'use strict';
(function() {
const RMU = window.RMU;
const L = RMU.LIMITS;

function G(tag, f) { f._preset = tag; return f; }

/* 粗线模拟填充条: 左下角 (x,y), 宽 w 高 h */
function bar(tag, x, y, w, h, color, layer) {
  return G(tag, { type: 'line', x: x, y: y + h / 2, x2: x + w, y2: y + h / 2, width: Math.max(1, Math.round(h)), color, layer });
}
/* 文本标签 */
function label(tag, x, y, text, size, color, layer) {
  return G(tag, { type: 'text', x: x, y: y, fontSize: size, text: String(text).slice(0, 30), width: Math.max(1, Math.round(size / 10)), color: color || 'white', layer });
}
/* 值文本 */
function num(tag, x, y, value, size, color, layer, isFloat) {
  return G(tag, { type: isFloat ? 'float' : 'int', x: x, y: y, fontSize: size, value: value, width: Math.max(1, Math.round(size / 10)), color: color || 'white', layer });
}

/* ================ 组件目录 ================ */
const PRESETS = [

  /* ---------- 准星 / 瞄具 ---------- */
  
  {
    id: 'crosshair', name: '十字准星', group: '准星/瞄具', origin: 'official',
    desc: '四段开口十字 + 中心点(经典 FPS)',
    params: [
      { key: 'x', label: '中心 X', type: 'number', def: 960, min: 0, max: 1920 },
      { key: 'y', label: '中心 Y', type: 'number', def: 540, min: 0, max: 1080 },
      { key: 'size', label: '臂长', type: 'number', def: 30, min: 4, max: 200 },
      { key: 'gap', label: '中心缺口', type: 'number', def: 12, min: 0, max: 100 },
      { key: 'width', label: '线宽', type: 'number', def: 3, min: 1, max: 20 },
      { key: 'dot', label: '中心点', type: 'bool', def: true },
      { key: 'diag', label: '斜向刻度', type: 'bool', def: false },
      { key: 'color', label: '颜色', type: 'color', def: 'main' },
    ],
    build: p => {
      const t = 'crosshair', c = p.color, w = p.width, g = p.gap, s = p.size;
      const figs = [
        G(t, { type: 'line', x: p.x - g - s, y: p.y, x2: p.x - g, y2: p.y, width: w, color: c, layer: 0, _role: 'arm', _gap: g }),
        G(t, { type: 'line', x: p.x + g, y: p.y, x2: p.x + g + s, y2: p.y, width: w, color: c, layer: 0, _role: 'arm', _gap: g }),
        G(t, { type: 'line', x: p.x, y: p.y + g, x2: p.x, y2: p.y + g + s, width: w, color: c, layer: 0, _role: 'arm', _gap: g }),
        G(t, { type: 'line', x: p.x, y: p.y - g - s, x2: p.x, y2: p.y - g, width: w, color: c, layer: 0, _role: 'arm', _gap: g }),
      ];
      if (p.dot) figs.push(G(t, { type: 'round', x: p.x, y: p.y, r: 1.6, width: 2, color: c, layer: 0 }));
      if (p.diag) {
        const d = g + s + 6, dl = 6;
        [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(([sx, sy]) => {
          figs.push(G(t, { type: 'line', x: p.x + sx * d, y: p.y + sy * d, x2: p.x + sx * (d + dl), y2: p.y + sy * (d + dl), width: w, color: c, layer: 0 }));
        });
      }
      return figs;
    },
    demo: figs => {
      /* 缺口呼吸(update 包) */
      const steps = [];
      const base = figs.filter(f => f._role === 'arm');
      if (!base.length) return steps;
      /* 由四臂包围盒求准星中心, 再按内外端点方向重建位置(不依赖端点书写顺序) */
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const f of base) {
        minX = Math.min(minX, f.x, f.x2); maxX = Math.max(maxX, f.x, f.x2);
        minY = Math.min(minY, f.y, f.y2); maxY = Math.max(maxY, f.y, f.y2);
      }
      const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
      /* 从当前几何反推缺口(用户拖过端点后也能从实际位置开始) */
      let gapSum = 0, gapN = 0;
      for (const f of base) {
        if (Math.abs(f.x - f.x2) > Math.abs(f.y - f.y2)) {
          const inner = Math.abs(f.x - cx) < Math.abs(f.x2 - cx) ? f.x : f.x2;
          gapSum += Math.abs(inner - cx); gapN++;
        } else {
          const inner = Math.abs(f.y - cy) < Math.abs(f.y2 - cy) ? f.y : f.y2;
          gapSum += Math.abs(inner - cy); gapN++;
        }
      }
      const gap0 = gapN ? gapSum / gapN : 12;
      for (let i = 0; i < 24; i++) {
        const g = Math.max(0, gap0 + 7 * Math.sin(i / 24 * Math.PI * 2));
        const upd = base.map(f => {
          const m = { name: f.name, layer: f.layer, color: f.color, type: 'line', width: f.width };
          const horiz = Math.abs(f.x - f.x2) > Math.abs(f.y - f.y2);
          if (horiz) {
            const xOuter = Math.abs(f.x - cx) >= Math.abs(f.x2 - cx);
            const inner = xOuter ? f.x2 : f.x;
            const sg = Math.sign(inner - cx) || 1, len = Math.abs(f.x - f.x2);
            const outerX = cx + sg * (g + len), innerX = cx + sg * g;
            m.x = xOuter ? outerX : innerX; m.x2 = xOuter ? innerX : outerX;
            m.y = f.y; m.y2 = f.y2;
          } else {
            const yOuter = Math.abs(f.y - cy) >= Math.abs(f.y2 - cy);
            const inner = yOuter ? f.y2 : f.y;
            const sg = Math.sign(inner - cy) || 1, len = Math.abs(f.y - f.y2);
            const outerY = cy + sg * (g + len), innerY = cy + sg * g;
            m.y = yOuter ? outerY : innerY; m.y2 = yOuter ? innerY : outerY;
            m.x = f.x; m.x2 = f.x2;
          }
          return m;
        });
        steps.push({ t: i * 100, op: 'update', figs: upd });
      }
      return steps;
    },
  },
  
  {
    id: 'arc-crosshair', name: '圆弧准星', group: '准星/瞄具', origin: 'community',
    desc: '四段弧线留缺口 + 中心圆点',
    params: [
      { key: 'x', label: '中心 X', type: 'number', def: 960, min: 0, max: 1920 },
      { key: 'y', label: '中心 Y', type: 'number', def: 540, min: 0, max: 1080 },
      { key: 'r', label: '半径', type: 'number', def: 26, min: 6, max: 200 },
      { key: 'width', label: '线宽', type: 'number', def: 3, min: 1, max: 20 },
      { key: 'gap', label: '每段缺口角', type: 'number', def: 60, min: 10, max: 80 },
      { key: 'color', label: '颜色', type: 'color', def: 'main' },
    ],
    build: p => {
      const t = 'arccross', seg = 360 / 4 - p.gap, figs = [];
      for (let i = 0; i < 4; i++) {
        const a0 = i * 90 + p.gap / 2;
        figs.push(G(t, { type: 'arc', x: p.x, y: p.y, rx: p.r, ry: p.r, a0: Math.round(a0), a1: Math.round(a0 + seg), width: p.width, color: p.color, layer: 0 }));
      }
      figs.push(G(t, { type: 'round', x: p.x, y: p.y, r: 2, width: 2, color: p.color, layer: 0 }));
      return figs;
    },
  },
  
  {
    id: 'aim-lock', name: '自瞄锁定框', group: '准星/瞄具', origin: 'cr',
    desc: '装甲板锁定角框 + 锁定提示, 自瞄状态可视化',
    params: [
      { key: 'x', label: '中心 X', type: 'number', def: 960, min: 0, max: 1920 },
      { key: 'y', label: '中心 Y', type: 'number', def: 540, min: 0, max: 1080 },
      { key: 'w', label: '框宽', type: 'number', def: 90, min: 20, max: 400 },
      { key: 'h', label: '框高', type: 'number', def: 36, min: 10, max: 200 },
      { key: 'corner', label: '角标长', type: 'number', def: 14, min: 4, max: 60 },
      { key: 'text', label: '锁定文字', type: 'text', def: 'LOCK' },
      { key: 'color', label: '颜色', type: 'color', def: 'pink' },
    ],
    build: p => {
      const t = 'aimlock', w = p.w, h = p.h, c = p.corner;
      const x0 = p.x - w / 2, x1 = p.x + w / 2, y0 = p.y - h / 2, y1 = p.y + h / 2;
      const figs = [
        G(t, { type: 'line', x: x0, y: y0 + c, x2: x0, y2: y0, width: 2, color: p.color, layer: 0 }),
        G(t, { type: 'line', x: x0, y: y0, x2: x0 + c, y2: y0, width: 2, color: p.color, layer: 0 }),
        G(t, { type: 'line', x: x1 - c, y: y0, x2: x1, y2: y0, width: 2, color: p.color, layer: 0 }),
        G(t, { type: 'line', x: x1, y: y0, x2: x1, y2: y0 + c, width: 2, color: p.color, layer: 0 }),
        G(t, { type: 'line', x: x1, y: y1 - c, x2: x1, y2: y1, width: 2, color: p.color, layer: 0 }),
        G(t, { type: 'line', x: x1, y: y1, x2: x1 - c, y2: y1, width: 2, color: p.color, layer: 0 }),
        G(t, { type: 'line', x: x0 + c, y: y1, x2: x0, y2: y1, width: 2, color: p.color, layer: 0 }),
        G(t, { type: 'line', x: x0, y: y1, x2: x0, y2: y1 - c, width: 2, color: p.color, layer: 0 }),
      ];
      if (p.text) figs.push(label(t, p.x - p.text.length * 6, y1 + 10, p.text, 12, p.color, 0));
      return figs;
    },
  },
  
  {
    id: 'pitch-scale', name: '云台刻度', group: '准星/瞄具', origin: 'community',
    desc: '中央长刻度 + 两侧短刻度(俯仰补偿读数)',
    params: [
      { key: 'x', label: '中心 X', type: 'number', def: 960, min: 0, max: 1920 },
      { key: 'y', label: '中心 Y', type: 'number', def: 540, min: 0, max: 1080 },
      { key: 'span', label: '总高', type: 'number', def: 160, min: 40, max: 500 },
      { key: 'count', label: '刻度数(奇)', type: 'number', def: 7, min: 3, max: 15 },
      { key: 'color', label: '颜色', type: 'color', def: 'main' },
    ],
    build: p => {
      const t = 'pitch', figs = [], mid = Math.floor(p.count / 2);
      for (let i = 0; i < p.count; i++) {
        const y = p.y - p.span / 2 + p.span * i / (p.count - 1);
        const len = i === mid ? 26 : i % 2 === 0 ? 14 : 8;
        figs.push(G(t, { type: 'line', x: p.x - len / 2, y: y, x2: p.x + len / 2, y2: y, width: i === mid ? 2 : 1, color: p.color, layer: 6 }));
      }
      return figs;
    },
  },
  
  {
    id: 'heading-compass', name: '航向罗盘', group: '准星/瞄具', origin: 'cr',
    desc: '原创: 顶部航向弧带 + 指针 + 度数(配合定位/导航)',
    params: [
      { key: 'x', label: '中心 X', type: 'number', def: 960, min: 0, max: 1920 },
      { key: 'y', label: '弧顶 Y', type: 'number', def: 1010, min: 100, max: 1080 },
      { key: 'r', label: '半径', type: 'number', def: 320, min: 80, max: 900 },
      { key: 'angle', label: '航向(0-359)', type: 'number', def: 45, min: 0, max: 359 },
      { key: 'color', label: '颜色', type: 'color', def: 'main' },
    ],
    build: p => {
      const t = 'compass';
      /* 圆心在弧顶下方 r 处(弧带拱在屏幕顶部); 协议角 0°=12点钟 */
      const cy = p.y - p.r;
      const R = v => Math.round(v);
      const pt = (h, rad) => [R(p.x + rad * Math.sin(h * Math.PI / 180)), R(cy + rad * Math.cos(h * Math.PI / 180))];
      /* 弧带: 航向 ±25°(处理跨 0°) */
      const a0 = R(((p.angle - 25) % 360 + 360) % 360);
      const a1 = R(((p.angle + 25) % 360 + 360) % 360);
      const [px0, py0] = pt(p.angle, p.r - 16);
      const [px1, py1] = pt(p.angle, p.r);
      const figs = [
        G(t, { type: 'arc', x: p.x, y: cy, rx: p.r, ry: p.r, a0: a0, a1: a1, width: 2, color: 'white', layer: 6 }),
        G(t, { type: 'line', x: px0, y: py0, x2: px1, y2: py1, width: 4, color: p.color, layer: 6 }),
        num(t, p.x - 18, p.y - 14, p.angle, 16, p.color, 6),
      ];
      /* 主刻度: 正北/东西南 在弧带内侧的小竖线 */
      for (const h of [0, 90, 180, 270]) {
        const [tx, ty] = pt(h, p.r - 10);
        const [tx2, ty2] = pt(h, p.r - 26);
        figs.push(G(t, { type: 'line', x: tx, y: ty, x2: tx2, y2: ty2, width: 2, color: 'white', layer: 6 }));
      }
      return figs;
    },
  },

  /* ---------- 发射机构 ---------- */
  
  {
    id: 'flywheel-status', name: '摩擦轮状态灯', group: '发射机构', origin: 'community',
    desc: 'READY/转速中/停转 三态灯(0x0201 枪口供电位)',
    params: [
      { key: 'x', label: '圆心 X', type: 'number', def: 1100, min: 0, max: 1920 },
      { key: 'y', label: '圆心 Y', type: 'number', def: 620, min: 0, max: 1080 },
      { key: 'r', label: '半径', type: 'number', def: 9, min: 4, max: 30 },
      { key: 'state', label: '状态(0停1加速2就绪)', type: 'number', def: 2, min: 0, max: 2 },
      { key: 'showText', label: '状态文字', type: 'bool', def: true },
      { key: 'color', label: '点亮色', type: 'color', def: 'green' },
    ],
    build: p => {
      const t = 'flywheel';
      const onColor = p.color;
      const offColor = 'black';
      const state = Math.round(p.state);
      const ringColor = state === 0 ? 'white' : onColor;
      const figs = [
        G(t, { type: 'round', x: p.x, y: p.y, r: p.r, width: 2, color: ringColor, layer: 4, _role: 'ring', _onColor: onColor }),
        G(t, { type: 'round', x: p.x, y: p.y, r: Math.max(1, p.r - 2.5), width: Math.max(2, p.r * 2 - 5), color: state === 2 ? onColor : offColor, layer: 4, _role: 'fill' }),
      ];
      if (p.showText) {
        const txt = state === 2 ? 'READY' : state === 1 ? 'SPIN' : 'STOP';
        figs.push(label(t, p.x + p.r + 6, p.y + 4, txt, 13, state === 2 ? onColor : 'white', 4));
      }
      return figs;
    },
    demo: figs => {
      /* 三态轮播 */
      const steps = [];
      const texts = ['STOP', 'SPIN', 'READY'];
      const onColor = (figs.find(f => f._role === 'ring') || {})._onColor || 'green';
      const txtFig = figs.find(f => f.type === 'text');
      const start = txtFig ? Math.max(0, texts.indexOf(txtFig.text)) : 2;
      for (let i = 0; i < 9; i++) {
        const s = (start + i) % 3;
        const upd = figs.map(f => {
          const m = { ...f };
          if (f._role === 'ring') m.color = s === 0 ? 'white' : onColor;
          if (f._role === 'fill') m.color = s === 2 ? onColor : 'black';
          if (f.type === 'text') { m.text = texts[s]; m.color = s === 2 ? onColor : 'white'; }
          return m;
        });
        steps.push({ t: i * 100, op: 'update', figs: upd });
      }
      return steps;
    },
  },
  
  {
    id: 'bullet-speed', name: '弹速表', group: '发射机构', origin: 'community',
    desc: '显示弹丸速度 (m/s)。0x0207 bullet_speed 是测速模块实测初速；预览使用模拟信号。',
    selectRole: 'value',
    signals: [
      { id: 'bullet_speed', name: '弹丸速度', min: 0, max: 30, period: 6, wave: 'triangle', phase: 0.19375, unit: 'm/s',
        source: '0x0207 initial_speed 实测弹丸初速（2027 协议表1-17，m/s）；上限见 0x0201 bullet_speed_limit（步兵/哨兵 25、42mm 16.5）' },
    ],
    params: [
      { key: 'x', label: '圆心 X', type: 'number', def: 1450, min: 0, max: 1920 },
      { key: 'y', label: '圆心 Y', type: 'number', def: 240, min: 0, max: 1080 },
      { key: 'r', label: '表盘半径', type: 'number', def: 60, min: 20, max: 200 },
      { key: 'speed', label: '弹速 m/s', type: 'number', def: 15.5, min: 0, max: 40 },
      { key: 'color', label: '颜色', type: 'color', def: 'cyan' },
    ],
    build: p => {
      const t = 'bspeed';
      /* 值放在表盘下方居中：客户端浮点固定 3 位小数（6 个字符），
       * 塞进表盘会被圆弧穿过，放下面按字格宽度居中排。 */
      const fs = Math.max(12, Math.min(18, Math.round(p.r * 0.42)));
      const text = Number(p.speed || 0).toFixed(3);
      const valX = Math.round(p.x - text.length * fs / 2);
      const valY = p.y - p.r - 6;
      const valFig = num(t, valX, valY, p.speed, fs, 'white', 5, true);
      valFig._role = 'value';
      valFig.dyn = { enabled: true, signal: 'bullet_speed', effect: 'text', decimals: 3 };
      return [
        G(t, { type: 'arc', x: p.x, y: p.y, rx: p.r, ry: p.r, a0: 240, a1: 120, width: 2, color: p.color, layer: 5 }),
        valFig,
        label(t, Math.round(p.x - 18), valY - fs - 8, 'm/s', 12, 'white', 5),
      ];
    },
  },
  
  {
    id: 'ammo-count', name: '允许发弹量', group: '发射机构', origin: 'community',
    desc: '显示 0x0208 允许发弹量（17mm）。预览使用模拟信号；语义与 2027 官方协议和规则一致。',
    selectRole: 'value',
    signals: [
      { id: 'ammo_remaining', name: '允许发弹量', min: 0, max: 750, period: 20, wave: 'triangle', phase: 50 / 1498, unit: '发',
        source: '0x0208 允许发弹量 projectile_allowance_17mm（2027 协议表1-18；步兵初始 0、哨兵 750、42mm 初始 0；兑换 10 金币/10 发）' },
    ],
    params: [
      { key: 'x', label: 'X', type: 'number', def: 1620, min: 0, max: 1920 },
      { key: 'y', label: 'Y', type: 'number', def: 320, min: 0, max: 1080 },
      { key: 'count', label: '允许发弹量', type: 'number', def: 50, min: 0, max: 999 },
      { key: 'fontSize', label: '字号', type: 'number', def: 26, min: 10, max: 80 },
      { key: 'color', label: '颜色', type: 'color', def: 'orange' },
    ],
    build: p => {
      const t = 'ammo';
      const valFig = num(t, p.x + 14, p.y + 8, p.count, p.fontSize, 'white', 5);
      valFig._role = 'value';
      valFig.dyn = { enabled: true, signal: 'ammo_remaining', effect: 'text' };
      /* 弹丸图标: 小胶囊 */
      const figs = [
        G(t, { type: 'round', x: p.x, y: p.y + 4, r: 5, width: 2, color: p.color, layer: 5 }),
        G(t, { type: 'line', x: p.x - 5, y: p.y + 9, x2: p.x + 5, y2: p.y + 9, width: 4, color: p.color, layer: 5 }),
        valFig,
        /* 标签放在数值下方并留 10px 字格余量：客户端字模几乎填满字格，
         * 之前紧贴数值底部会压到下沿笔画。 */
        label(t, p.x + 14, p.y + 8 - p.fontSize - 10, 'AMMO', 12, 'white', 5),
      ];
      return figs;
    },
    demo: figs => {
      /* 连发消耗→补弹 */
      const steps = [];
      const numFig = figs.find(f => f.type === 'int');
      if (!numFig) return steps;
      const start = Math.max(0, Math.round(Number(numFig.value) || 0)) || 50;
      let idx = 0;
      for (let i = 0; i <= 10; i++) {
        steps.push({ t: idx++ * 100, op: 'update', figs: [{ ...numFig, value: Math.max(0, Math.round(start * (1 - i / 10))) }] });
      }
      steps.push({ t: idx++ * 100, op: 'update', figs: [{ ...numFig, value: start, color: 'green' }] });
      steps.push({ t: idx++ * 100, op: 'update', figs: [{ ...numFig, value: start, color: 'orange' }] });
      return steps;
    },
  },
  
  {
    id: 'fire-rate', name: '射频档位', group: '发射机构', origin: 'community',
    desc: '显示每秒发数 (发/s)。0x0207 的射频字段；预览使用模拟信号。',
    selectRole: 'value',
    signals: [
      { id: 'fire_rate', name: '每秒发数', min: 0, max: 20, period: 8, wave: 'triangle', phase: 0.15, unit: '发/s',
        source: '0x0207 launching_frequency 实测发射频率（2027 协议表1-17，单位 Hz；规则未固定上限，20 为本工具测试护栏）' },
    ],
    params: [
      { key: 'x', label: 'X', type: 'number', def: 1620, min: 0, max: 1920 },
      { key: 'y', label: 'Y', type: 'number', def: 380, min: 0, max: 1080 },
      { key: 'rate', label: '射频 Hz', type: 'number', def: 18, min: 0, max: 60 },
      { key: 'color', label: '颜色', type: 'color', def: 'orange' },
    ],
    build: p => {
      const t = 'frate';
      /* 客户端字符格宽 = 字号：RATE 4×12=48，留 6px 再放 2 位数值(2×16=32)，
       * 最后留 6px 给单位，避免实数叠字。 */
      const valFig = num(t, p.x + 54, p.y + 20, p.rate, 16, p.color, 5);
      valFig._role = 'value';
      valFig.dyn = { enabled: true, signal: 'fire_rate', effect: 'text' };
      return [
        label(t, p.x, p.y + 20, 'RATE', 12, 'white', 5),
        valFig,
        label(t, p.x + 92, p.y + 20, 'Hz', 12, 'white', 5),
      ];
    },
  },
  
  {
    id: 'dart-status', name: '飞镖状态', group: '发射机构', origin: 'community',
    desc: '剩余飞镖数 + 命中提示(0x020A/0x0105)',
    params: [
      { key: 'x', label: 'X', type: 'number', def: 1560, min: 0, max: 1920 },
      { key: 'y', label: 'Y', type: 'number', def: 440, min: 0, max: 1080 },
      { key: 'left', label: '剩余数量', type: 'number', def: 4, min: 0, max: 9 },
      { key: 'total', label: '总量', type: 'number', def: 4, min: 1, max: 9 },
      { key: 'color', label: '颜色', type: 'color', def: 'purple' },
    ],
    build: p => {
      const t = 'dart';
      const figs = [label(t, p.x, p.y + 18, 'DART', 12, 'white', 5)];
      for (let i = 0; i < p.total; i++) {
        const x = p.x + 50 + i * 16;
        const filled = i < p.left;
        figs.push(G(t, { type: 'round', x: x, y: p.y + 12, r: 5, width: filled ? 6 : 2, color: filled ? p.color : 'black', layer: 5 }));
      }
      return figs;
    },
  },

  /* ---------- 热量管理 ---------- */
  
  {
    id: 'heat-bar', name: '17mm 枪管热量条', group: '热量管理', origin: 'community',
    desc: '外框 + 填充 + 上限警示刻度(0x0202 枪口热量)',
    params: [
      { key: 'x', label: '左下 X', type: 'number', def: 760, min: 0, max: 1920 },
      { key: 'y', label: '左下 Y', type: 'number', def: 120, min: 0, max: 1080 },
      { key: 'w', label: '条宽', type: 'number', def: 300, min: 40, max: 1900 },
      { key: 'h', label: '条高', type: 'number', def: 10, min: 4, max: 60 },
      { key: 'value', label: '当前热量', type: 'number', def: 120, min: 0, max: 1000 },
      { key: 'max', label: '热量上限', type: 'number', def: 240, min: 1, max: 1000 },
      { key: 'warnAt', label: '警示位置', type: 'number', def: 0.8, min: 0.1, max: 1 },
      { key: 'color', label: '填充色', type: 'color', def: 'orange' },
    ],
    build: p => {
      const t = 'heatbar';
      const ratio = Math.max(0, Math.min(1, p.value / p.max));
      const valFig = num(t, p.x + p.w + 8, p.y + p.h, p.value, 14, ratio > p.warnAt ? 'pink' : 'white', 2);
      valFig._max = p.max;
      const fillFig = bar(t, p.x + 2, p.y + 2, Math.max(0, (p.w - 4) * ratio), Math.max(1, p.h - 4), p.color, 2);
      fillFig._baseColor = p.color;
      return [
        G(t, { type: 'rect', x: p.x, y: p.y, x2: p.x + p.w, y2: p.y + p.h, width: 2, color: 'white', layer: 2 }),
        fillFig,
        label(t, p.x, p.y - 6, 'HEAT', 14, 'white', 2),
        G(t, { type: 'line', x: p.x + p.w * p.warnAt, y: p.y, x2: p.x + p.w * p.warnAt, y2: p.y + p.h + 4, width: 2, color: 'pink', layer: 2 }),
        valFig,
      ];
    },
    demo: figs => {
      /* 热量累积→超热闪烁→冷却 */
      const steps = [];
      const fill = figs.find(f => f.type === 'line' && f._preset === 'heatbar');
      const numFig = figs.find(f => f.type === 'int');
      const frame = figs.find(f => f.type === 'rect');
      if (!fill) return steps;
      const x0 = fill.x;
      const full = frame ? Math.max(1, (frame.x2 - frame.x) - 4) : Math.max(1, fill.x2 - x0);
      const startR = Math.max(0, Math.min(1, (fill.x2 - x0) / full));
      const maxV = (numFig && numFig._max) || 240;
      const baseColor = fill._baseColor || 'orange';
      let idx = 0;
      for (let i = 0; i <= 12; i++) {
        const r = startR + (0.9 - startR) * i / 12;
        const upd = [{ ...fill, x2: x0 + full * r, color: baseColor }];
        if (numFig) upd.push({ ...numFig, value: Math.round(maxV * r) });
        steps.push({ t: idx++ * 100, op: 'update', figs: upd });
      }
      for (let i = 0; i < 6; i++) {
        const on = i % 2 === 0;
        const upd = [{ ...fill, x2: x0 + full * 0.9, color: on ? 'pink' : baseColor }];
        if (numFig) upd.push({ ...numFig, value: Math.round(maxV * 0.9), color: on ? 'pink' : 'white' });
        steps.push({ t: idx++ * 100, op: 'update', figs: upd });
      }
      for (let i = 0; i <= 10; i++) {
        const r = 0.9 * (1 - i / 10);
        const upd = [{ ...fill, x2: x0 + full * r, color: baseColor }];
        if (numFig) upd.push({ ...numFig, value: Math.round(maxV * r), color: 'white' });
        steps.push({ t: idx++ * 100, op: 'update', figs: upd });
      }
      return steps;
    },
  },
  
  {
    id: 'heat-ring', name: '环形热量表(原创)', group: '热量管理', origin: 'cr',
    desc: '原创: 枪口旁环形热量弧, 超热变红',
    params: [
      { key: 'x', label: '圆心 X', type: 'number', def: 1120, min: 0, max: 1920 },
      { key: 'y', label: '圆心 Y', type: 'number', def: 620, min: 0, max: 1080 },
      { key: 'r', label: '半径', type: 'number', def: 22, min: 8, max: 100 },
      { key: 'value', label: '当前热量', type: 'number', def: 190, min: 0, max: 1000 },
      { key: 'max', label: '上限', type: 'number', def: 240, min: 1, max: 1000 },
      { key: 'color', label: '颜色', type: 'color', def: 'orange' },
    ],
    build: p => {
      const t = 'heatring';
      const ratio = Math.max(0, Math.min(1, p.value / p.max));
      const color = ratio > 0.85 ? 'pink' : p.color;
      /* 满圈用 359° 表示: a0==a1 在协议里语义含糊(可能画不出整圈) */
      const span = ratio >= 1 ? 359 : Math.round(360 * ratio);
      const valFig = num(t, p.x - 12, p.y - 2, p.value, 14, 'white', 2);
      valFig._max = p.max;
      const arcFig = G(t, { type: 'arc', x: p.x, y: p.y, rx: p.r + 5, ry: p.r + 5, a0: 270, a1: (270 + span) % 360, width: 3, color: color, layer: 2 });
      arcFig._baseColor = p.color;
      return [
        G(t, { type: 'round', x: p.x, y: p.y, r: p.r, width: 1, color: 'white', layer: 2 }),
        arcFig,
        valFig,
      ];
    },
    demo: figs => {
      /* 热量累积→超热闪烁 */
      const steps = [];
      const arc = figs.find(f => f.type === 'arc');
      const numFig = figs.find(f => f.type === 'int');
      if (!arc) return steps;
      const maxV = (numFig && numFig._max) || 240;
      const baseColor = arc._baseColor || 'orange';
      const startSpan = ((arc.a1 - 270) % 360 + 360) % 360;
      const startR = Math.min(1, startSpan / 360);
      let idx = 0;
      for (let i = 0; i <= 10; i++) {
        const r = startR + (1 - startR) * i / 10;
        const span = Math.min(359, 360 * r);
        const upd = [{ ...arc, a1: Math.round((270 + span) % 360), color: r > 0.85 ? 'pink' : baseColor }];
        if (numFig) upd.push({ ...numFig, value: Math.round(maxV * r) });
        steps.push({ t: idx++ * 100, op: 'update', figs: upd });
      }
      for (let i = 0; i < 4; i++) {
        const upd = [{ ...arc, a1: 269, color: i % 2 ? 'pink' : baseColor }];
        if (numFig) upd.push({ ...numFig, value: maxV, color: i % 2 ? 'pink' : 'white' });
        steps.push({ t: idx++ * 100, op: 'update', figs: upd });
      }
      return steps;
    },
  },
  
  {
    id: 'cooldown-tag', name: '冷却值标签', group: '热量管理', origin: 'community',
    desc: '冷却速率数字(0x0201 cooler_heat)',
    params: [
      { key: 'x', label: 'X', type: 'number', def: 1120, min: 0, max: 1920 },
      { key: 'y', label: 'Y', type: 'number', def: 660, min: 0, max: 1080 },
      { key: 'cool', label: '冷却值', type: 'number', def: 60, min: 0, max: 600 },
      { key: 'color', label: '颜色', type: 'color', def: 'cyan' },
    ],
    build: p => {
      const t = 'cool';
      return [
        label(t, p.x, p.y, 'COOL', 12, 'white', 2),
        num(t, p.x + 42, p.y, p.cool, 14, p.color, 2),
      ];
    },
  },

  /* ---------- 底盘与能量 ---------- */
  
  {
    id: 'power-bar', name: '底盘功率条', group: '底盘与能量', origin: 'community',
    desc: '显示车端测量或估算的实时功率。0x0201 的功率字段用于设定或校核上限。',
    params: [
      { key: 'x', label: '左下 X', type: 'number', def: 660, min: 0, max: 1920 },
      { key: 'y', label: '左下 Y', type: 'number', def: 900, min: 0, max: 1080 },
      { key: 'w', label: '条宽', type: 'number', def: 320, min: 40, max: 1900 },
      { key: 'value', label: '实时功率 W', type: 'number', def: 45, min: 0, max: 200 },
      { key: 'max', label: '满量程 W', type: 'number', def: 60, min: 1, max: 500 },
      { key: 'color', label: '填充色', type: 'color', def: 'cyan' },
    ],
    build: p => {
      const t = 'powerbar', h = 12;
      const ratio = Math.max(0, Math.min(1, p.value / p.max));
      const valFig = num(t, p.x + p.w + 10, p.y + h, p.value, 18, 'white', 3);
      valFig._max = p.max;
      const fillFig = bar(t, p.x + 2, p.y + 2, Math.max(0, (p.w - 4) * ratio), h - 4, ratio > 0.9 ? 'pink' : p.color, 3);
      fillFig._baseColor = p.color;
      if (p.signal) {
        fillFig.dyn = { enabled: true, signal: p.signal, effect: 'x2', min: p.x + 2, max: p.x + p.w - 2 };
        valFig.dyn = { enabled: true, signal: p.signal, effect: 'text' };
      }
      /* 单位按满量程位数排，避免 3 位功率压到 W 上；标签与边框留 10px 字格余量 */
      const digits = Math.max(1, String(Math.round(Math.max(0, p.max))).length);
      return [
        G(t, { type: 'rect', x: p.x, y: p.y, x2: p.x + p.w, y2: p.y + h, width: 2, color: 'white', layer: 3 }),
        fillFig,
        label(t, p.x, p.y + h + 24, 'CHASSIS POWER', 14, 'white', 3),
        valFig,
        label(t, p.x + p.w + 10 + digits * 18 + 8, p.y + h, 'W', 14, 'white', 3),
      ];
    },
    demo: figs => {
      /* 功率爬升→超功率闪红→回落 */
      const steps = [];
      const fill = figs.find(f => f.type === 'line' && f._preset === 'powerbar');
      const numFig = figs.find(f => f.type === 'int');
      const frame = figs.find(f => f.type === 'rect');
      if (!fill) return steps;
      const x0 = fill.x;
      const full = frame ? Math.max(1, (frame.x2 - frame.x) - 4) : Math.max(1, fill.x2 - x0);
      const startR = Math.max(0, Math.min(1, (fill.x2 - x0) / full));
      const maxV = (numFig && numFig._max) || 60;
      const baseColor = fill._baseColor || 'cyan';
      const peak = 0.92;
      let idx = 0;
      for (let i = 0; i <= 12; i++) {
        const r = startR + (peak - startR) * i / 12;
        const upd = [{ ...fill, x2: x0 + full * r, color: r > 0.9 ? 'pink' : baseColor }];
        if (numFig) upd.push({ ...numFig, value: Math.round(maxV * r) });
        steps.push({ t: idx++ * 100, op: 'update', figs: upd });
      }
      for (let i = 0; i < 4; i++) {
        const on = i % 2 === 0;
        const upd = [{ ...fill, x2: x0 + full * peak, color: on ? 'pink' : baseColor }];
        if (numFig) upd.push({ ...numFig, value: Math.round(maxV * peak), color: on ? 'pink' : 'white' });
        steps.push({ t: idx++ * 100, op: 'update', figs: upd });
      }
      for (let i = 0; i <= 8; i++) {
        const r = peak * (1 - i / 8);
        const upd = [{ ...fill, x2: x0 + full * r, color: baseColor }];
        if (numFig) upd.push({ ...numFig, value: Math.round(maxV * r), color: 'white' });
        steps.push({ t: idx++ * 100, op: 'update', figs: upd });
      }
      return steps;
    },
  },
  
  {
    id: 'buffer-energy', name: '缓冲能量条', group: '底盘与能量', origin: 'community',
    desc: '缓冲能量 J(0x0202, 超功率时消耗; 低于阈值警示)',
    params: [
      { key: 'x', label: '左下 X', type: 'number', def: 660, min: 0, max: 1920 },
      { key: 'y', label: '左下 Y', type: 'number', def: 860, min: 0, max: 1080 },
      { key: 'w', label: '条宽', type: 'number', def: 320, min: 40, max: 1900 },
      { key: 'value', label: '缓冲能量 J', type: 'number', def: 40, min: 0, max: 60 },
      { key: 'max', label: '满值 J', type: 'number', def: 60, min: 10, max: 60 },
      { key: 'warn', label: '警示阈值 J', type: 'number', def: 20, min: 0, max: 60 },
      { key: 'color', label: '填充色', type: 'color', def: 'green' },
    ],
    build: p => {
      const t = 'buffer', h = 8;
      const ratio = Math.max(0, Math.min(1, p.value / p.max));
      const color = p.value < p.warn ? 'pink' : p.color;
      const fillFig = bar(t, p.x + 1, p.y + 1, Math.max(0, (p.w - 2) * ratio), h - 2, color, 3);
      fillFig._baseColor = p.color;
      const jLabel = label(t, p.x + p.w + 8, p.y + h, Math.round(p.value) + 'J', 12, color, 3);
      jLabel._maxJ = p.max;
      return [
        G(t, { type: 'rect', x: p.x, y: p.y, x2: p.x + p.w, y2: p.y + h, width: 1, color: 'white', layer: 3 }),
        fillFig,
        jLabel,
      ];
    },
    demo: figs => {
      /* 超功率: 缓冲被抽干→回充 */
      const steps = [];
      const fill = figs.find(f => f.type === 'line' && f._preset === 'buffer');
      const frame = figs.find(f => f.type === 'rect');
      const jLabel = figs.find(f => f.type === 'text' && f._maxJ);
      if (!fill) return steps;
      const x0 = fill.x;
      const full = frame ? Math.max(1, (frame.x2 - frame.x) - 2) : Math.max(1, fill.x2 - x0);
      const startR = Math.max(0, Math.min(1, (fill.x2 - x0) / full));
      const baseColor = fill._baseColor || 'green';
      const push = (r, color) => {
        const upd = [{ ...fill, x2: x0 + full * r, color }];
        if (jLabel) upd.push({ ...jLabel, text: Math.round(jLabel._maxJ * r) + 'J', color });
        steps.push({ t: steps.length * 100, op: 'update', figs: upd });
      };
      for (let i = 0; i <= 10; i++) {
        const r = startR * (1 - i / 10);
        push(r, r < 0.35 ? 'pink' : baseColor);
      }
      for (let i = 0; i <= 8; i++) {
        const r = startR + (1 - startR) * i / 8;
        push(r, baseColor);
      }
      return steps;
    },
  },
  
  {
    id: 'supercap', name: '超级电容(原创)', group: '底盘与能量', origin: 'cr',
    desc: '原创: 分格电池样式, 充电格数 + 电压数值',
    params: [
      { key: 'x', label: '左下 X', type: 'number', def: 660, min: 0, max: 1920 },
      { key: 'y', label: '左下 Y', type: 'number', def: 820, min: 0, max: 1080 },
      { key: 'cells', label: '格数', type: 'number', def: 8, min: 4, max: 12 },
      { key: 'level', label: '电量格', type: 'number', def: 6, min: 0, max: 12 },
      { key: 'volt', label: '电压 V', type: 'number', def: 23.5, min: 0, max: 30 },
      { key: 'color', label: '填充色', type: 'color', def: 'yellow' },
    ],
    build: p => {
      const t = 'scap';
      const cw = 18, ch = 10, gap = 3;
      const figs = [G(t, { type: 'line', x: Math.max(0, p.x - 4), y: p.y + ch / 2, x2: p.x, y2: p.y + ch / 2, width: ch + 6, color: 'white', layer: 3, _role: 'cap' })];
      for (let i = 0; i < p.cells; i++) {
        const x = p.x + 4 + i * (cw + gap);
        const on = i < p.level;
        figs.push(G(t, { type: 'rect', x: x, y: p.y, x2: x + cw, y2: p.y + ch, width: 1, color: 'white', layer: 3 }));
        /* 每格都建填充(熄灭黑), 动画才能逐格点亮/熄灭 */
        const cell = bar(t, x + 2, p.y + 2, cw - 4, ch - 4, on ? p.color : 'black', 3);
        cell._role = 'cell';
        cell._onColor = p.color;
        figs.push(cell);
      }
      figs.push(num(t, p.x + 4 + p.cells * (cw + gap) + 8, p.y + ch, p.volt, 14, 'white', 3, true));
      figs.push(label(t, p.x + 4 + p.cells * (cw + gap) + 52, p.y + ch, 'V', 12, 'white', 3));
      return figs;
    },
    demo: figs => {
      /* 放电→充电循环(格数+电压) */
      const steps = [];
      const fills = figs.filter(f => f._role === 'cell');
      const voltFig = figs.find(f => f.type === 'float');
      const cells = fills.length;
      if (!cells) return steps;
      const onColor = (fills[0] && fills[0]._onColor) || 'yellow';
      const startLevel = fills.filter(f => f.color !== 'black').length;
      const v0 = Number(voltFig && voltFig.value) || 23.5;
      const voltAt = lvl => {
        if (lvl === startLevel) return v0;
        if (lvl < startLevel) return startLevel > 0 ? 18 + (v0 - 18) * lvl / startLevel : v0;
        return cells > startLevel ? v0 + (24.5 - v0) * (lvl - startLevel) / (cells - startLevel) : 24.5;
      };
      const pushStep = lvl => {
        const upd = fills.map((f, j) => ({ ...f, color: j < lvl ? onColor : 'black' }));
        if (voltFig) upd.push({ ...voltFig, value: Math.round(voltAt(lvl) * 1000) / 1000 });
        steps.push({ t: steps.length * 100, op: 'update', figs: upd });
      };
      for (let i = 0; i <= 8; i++) pushStep(Math.round(startLevel * (1 - i / 8)));
      for (let i = 1; i <= cells; i++) pushStep(i);
      return steps;
    },
  },
  
  {
    id: 'chassis-mode', name: '底盘模式标签', group: '底盘与能量', origin: 'community',
    desc: '跟随/小陀螺/原地 模式指示',
    params: [
      { key: 'x', label: 'X', type: 'number', def: 200, min: 0, max: 1920 },
      { key: 'y', label: 'Y', type: 'number', def: 1000, min: 0, max: 1080 },
      { key: 'mode', label: '模式(0跟随1陀螺2原地)', type: 'number', def: 0, min: 0, max: 2 },
      { key: 'color', label: '颜色', type: 'color', def: 'main' },
    ],
    build: p => {
      const t = 'cmode';
      const names = ['FOLLOW', 'SPIN', 'HOLD'];
      const icons = [
        G(t, { type: 'round', x: p.x, y: p.y + 6, r: 8, width: 2, color: p.color, layer: 4 }),
        G(t, { type: 'line', x: p.x, y: p.y + 6, x2: p.x + 8, y2: p.y + 6, width: 2, color: p.color, layer: 4 }),
      ];
      return [
        ...icons,
        label(t, p.x + 16, p.y + 12, names[Math.round(p.mode) % 3], 14, p.color, 4),
      ];
    },
    demo: figs => {
      const steps = [];
      const names = ['FOLLOW', 'SPIN', 'HOLD'];
      const txt = figs.find(f => f.type === 'text');
      if (!txt) return steps;
      const start = Math.max(0, names.indexOf(txt.text));
      for (let i = 0; i < 6; i++) {
        steps.push({ t: i * 100, op: 'update', figs: [{ ...txt, text: names[(start + i) % 3] }] });
      }
      return steps;
    },
  },

  /* ---------- 血量与增益 ---------- */
  
  {
    id: 'hp-bar', name: '血量条', group: '血量与增益', origin: 'official',
    desc: '外框 + 填充 + HP 标签 + 浮点百分比',
    params: [
      { key: 'x', label: '左下 X', type: 'number', def: 660, min: 0, max: 1920 },
      { key: 'y', label: '左下 Y', type: 'number', def: 940, min: 0, max: 1080 },
      { key: 'w', label: '条宽', type: 'number', def: 400, min: 40, max: 1900 },
      { key: 'h', label: '条高', type: 'number', def: 18, min: 4, max: 60 },
      { key: 'value', label: '当前值', type: 'number', def: 400, min: 0, max: 10000 },
      { key: 'max', label: '最大值', type: 'number', def: 400, min: 1, max: 10000 },
      { key: 'color', label: '填充色', type: 'color', def: 'main' },
    ],
    build: p => {
      const t = 'hpbar';
      const ratio = Math.max(0, Math.min(1, p.value / p.max));
      const fillFig = bar(t, p.x + 2, p.y + 2, Math.max(0, (p.w - 4) * ratio), Math.max(1, p.h - 4), ratio < 0.3 ? 'pink' : p.color, 1);
      fillFig._baseColor = p.color;
      const figs = [
        G(t, { type: 'rect', x: p.x, y: p.y, x2: p.x + p.w, y2: p.y + p.h, width: 2, color: 'white', layer: 1 }),
        fillFig,
        label(t, p.x - 34, p.y + p.h - 1, 'HP', 16, 'white', 1),
        num(t, p.x + p.w + 10, p.y + p.h - 2, ratio * 100, 14, 'white', 1, true),
      ];
      for (let i = 1; i < 4; i++) {
        const tx = p.x + p.w * i / 4;
        figs.push(G(t, { type: 'line', x: tx, y: p.y, x2: tx, y2: p.y - 4, width: 1, color: 'white', layer: 1 }));
      }
      return figs;
    },
    demo: figs => {
      const steps = [];
      const fill = figs.find(f => f.type === 'line' && f._preset === 'hpbar');
      const pct = figs.find(f => f.type === 'float');
      const frame = figs.find(f => f.type === 'rect');
      if (!fill) return steps;
      const x0 = fill.x;
      const full = frame ? Math.max(1, (frame.x2 - frame.x) - 4) : Math.max(1, fill.x2 - x0);
      const startR = Math.max(0, Math.min(1, (fill.x2 - x0) / full));
      for (let i = 0; i <= 20; i++) {
        const r = startR * (1 - i / 20);
        const upd = [{ ...fill, x2: x0 + full * r, color: r < 0.3 ? 'pink' : (fill._baseColor || 'main') }];
        if (pct) upd.push({ ...pct, value: r * 100 });
        steps.push({ t: i * 100, op: 'update', figs: upd });
      }
      return steps;
    },
  },
  
  {
    id: 'hp-number', name: '血量数字', group: '血量与增益', origin: 'community',
    desc: '大号血量数值(0x0201 current HP)',
    params: [
      { key: 'x', label: 'X', type: 'number', def: 200, min: 0, max: 1920 },
      { key: 'y', label: 'Y', type: 'number', def: 900, min: 0, max: 1080 },
      { key: 'value', label: '当前血量', type: 'number', def: 380, min: 0, max: 10000 },
      { key: 'max', label: '最大血量', type: 'number', def: 400, min: 1, max: 10000 },
      { key: 'fontSize', label: '字号', type: 'number', def: 32, min: 10, max: 120 },
      { key: 'color', label: '颜色', type: 'color', def: 'main' },
    ],
    build: p => {
      const t = 'hpnum';
      const color = p.value / p.max < 0.25 ? 'pink' : p.color;
      return [num(t, p.x, p.y, p.value, p.fontSize, color, 1)];
    },
  },
  
  {
    id: 'level-badge', name: '等级徽章', group: '血量与增益', origin: 'community',
    desc: 'Lv 等级 + 升级进度点',
    params: [
      { key: 'x', label: 'X', type: 'number', def: 200, min: 0, max: 1920 },
      { key: 'y', label: 'Y', type: 'number', def: 840, min: 0, max: 1080 },
      { key: 'level', label: '等级', type: 'number', def: 3, min: 1, max: 7 },
      { key: 'color', label: '颜色', type: 'color', def: 'yellow' },
    ],
    build: p => {
      const t = 'lvl';
      const figs = [label(t, p.x, p.y, 'Lv', 14, p.color, 1), num(t, p.x + 22, p.y, p.level, 16, p.color, 1)];
      for (let i = 1; i < p.level; i++) {
        figs.push(bar(t, p.x + 40 + (i - 1) * 10, p.y - 10, 7, 3, p.color, 1));
      }
      return figs;
    },
  },
  
  {
    id: 'buff-lights', name: '增益指示灯组', group: '血量与增益', origin: 'community',
    desc: '回血/冷却/防御/攻击 四增益状态(0x0204)',
    params: [
      { key: 'x', label: '起始 X', type: 'number', def: 200, min: 0, max: 1920 },
      { key: 'y', label: '圆心 Y', type: 'number', def: 780, min: 0, max: 1080 },
      { key: 'spacing', label: '间距', type: 'number', def: 90, min: 40, max: 300 },
      { key: 'active', label: '生效位(0-15)', type: 'number', def: 5, min: 0, max: 15 },
      { key: 'color', label: '点亮色', type: 'color', def: 'green' },
    ],
    build: p => {
      const t = 'buff';
      const names = ['HP', 'COOL', 'DEF', 'ATK'];
      const figs = [];
      for (let i = 0; i < 4; i++) {
        const cx = p.x + i * p.spacing;
        const on = (Math.round(p.active) >> i) & 1;
        figs.push(G(t, { type: 'round', x: cx, y: p.y, r: 7, width: 2, color: on ? p.color : 'black', layer: 1, _onColor: p.color }));
        /* 熄灭的灯也要有内芯(黑), 动画才能重新点亮 */
        figs.push(G(t, { type: 'round', x: cx, y: p.y, r: 4.5, width: 5, color: on ? p.color : 'black', layer: 1 }));
        const lab = label(t, cx - 12, p.y - 14, names[i], 12, on ? p.color : 'white', 1);
        lab._idx = i;
        figs.push(lab);
      }
      return figs;
    },
    demo: figs => {
      const steps = [];
      const dots = figs.filter(f => f._preset === 'buff' && f.type === 'round' && f.r === 7);
      const fills = figs.filter(f => f.type === 'round' && f.r === 4.5);
      const labels = figs.filter(f => f.type === 'text' && f._idx !== undefined);
      const onColor = (dots[0] || {})._onColor || 'green';
      let startAct = 0;
      dots.forEach((d, j) => { if (d.color !== 'black') startAct |= (1 << j); });
      for (let i = 0; i < 16; i++) {
        const act = (startAct + i) & 15;
        const upd = dots.map((d, j) => ({ ...d, color: (act >> j) & 1 ? onColor : 'black' }));
        fills.forEach(fl => {
          const j = dots.findIndex(d => d.x === fl.x);
          upd.push({ ...fl, color: (act >> j) & 1 ? onColor : 'black' });
        });
        labels.forEach(lab => upd.push({ ...lab, color: (act >> lab._idx) & 1 ? onColor : 'white' }));
        steps.push({ t: i * 100, op: 'update', figs: upd });
      }
      return steps;
    },
  },

  /* ---------- 指示灯组 ---------- */
  
  {
    id: 'indicator', name: '系统指示灯组', group: '指示灯组', origin: 'community',
    desc: 'MCU/IMU/图传/裁判 系统状态灯',
    params: [
      { key: 'x', label: '起始 X', type: 'number', def: 760, min: 0, max: 1920 },
      { key: 'y', label: '圆心 Y', type: 'number', def: 1000, min: 0, max: 1080 },
      { key: 'count', label: '数量', type: 'number', def: 4, min: 1, max: 10 },
      { key: 'spacing', label: '间距', type: 'number', def: 120, min: 40, max: 400 },
      { key: 'r', label: '半径', type: 'number', def: 8, min: 3, max: 30 },
      { key: 'labels', label: '标签(逗号分隔)', type: 'text', def: 'MCU,IMU,VISION,REF' },
      { key: 'onColor', label: '点亮色', type: 'color', def: 'green' },
      { key: 'offColor', label: '熄灭色', type: 'color', def: 'black' },
    ],
    build: p => {
      const t = 'ind';
      const figs = [];
      const labels = String(p.labels).split(/[,，]/).map(s => s.trim()).filter(Boolean);
      for (let i = 0; i < p.count; i++) {
        const cx = p.x + i * p.spacing;
        const on = i === 0;
        const dot = G(t, { type: 'round', x: cx, y: p.y, r: p.r, width: 2, color: on ? p.onColor : p.offColor, layer: 4, _role: 'dot', _onColor: p.onColor, _offColor: p.offColor });
        figs.push(dot);
        /* 每个灯都建内芯(熄灭黑), 动画才能逐灯点亮 */
        const fill = G(t, { type: 'round', x: cx, y: p.y, r: Math.max(1, p.r - 2.5), width: Math.max(2, p.r * 2 - 5), color: on ? p.onColor : p.offColor, layer: 4, _role: 'fill', _dotX: cx });
        figs.push(fill);
        if (labels[i]) figs.push(label(t, cx - labels[i].length * 5, p.y - p.r - 8, labels[i], 12, 'white', 4));
      }
      return figs;
    },
    demo: figs => {
      const dots = figs.filter(f => f.type === 'round' && f._role === 'dot');
      const fills = figs.filter(f => f._role === 'fill');
      const onColor = (dots[0] || {})._onColor || 'green';
      const offColor = (dots[0] || {})._offColor || 'black';
      const steps = [];
      for (let i = 0; i < dots.length * 2 + 2; i++) {
        const upd = dots.map((d, j) => ({ ...d, color: j === (i % dots.length) ? onColor : offColor }));
        for (const fl of fills) {
          const idx = dots.findIndex(d => d.x === fl._dotX);
          upd.push({ ...fl, color: idx === (i % dots.length) ? onColor : offColor });
        }
        steps.push({ t: i * 100, op: 'update', figs: upd });
      }
      return steps;
    },
  },
  
  {
    id: 'autoaim-light', name: '自瞄指示灯', group: '指示灯组', origin: 'community',
    desc: '自瞄开启/锁定 状态灯',
    params: [
      { key: 'x', label: 'X', type: 'number', def: 1080, min: 0, max: 1920 },
      { key: 'y', label: 'Y', type: 'number', def: 620, min: 0, max: 1080 },
      { key: 'state', label: '状态(0关1开2锁定)', type: 'number', def: 2, min: 0, max: 2 },
      { key: 'color', label: '颜色', type: 'color', def: 'cyan' },
    ],
    build: p => {
      const t = 'aimlight';
      const s = Math.round(p.state);
      const txt = s === 2 ? 'AUTO LOCK' : s === 1 ? 'AUTO ON' : 'AUTO OFF';
      const color = s === 2 ? 'pink' : s === 1 ? p.color : 'black';
      const figs = [
        G(t, { type: 'round', x: p.x, y: p.y, r: 8, width: 2, color: s === 0 ? 'white' : color, layer: 4 }),
        G(t, { type: 'round', x: p.x, y: p.y, r: 5.5, width: 7, color: color, layer: 4 }),
        label(t, p.x + 16, p.y + 5, txt, 14, s === 0 ? 'white' : color, 4),
      ];
      figs[0]._onColor = p.color;
      return figs;
    },
    demo: figs => {
      const steps = [];
      const texts = ['AUTO OFF', 'AUTO ON', 'AUTO LOCK'];
      const onColor = (figs.find(f => f._onColor) || {})._onColor || 'cyan';
      const colors = ['black', onColor, 'pink'];
      const txtFig = figs.find(f => f.type === 'text');
      const start = txtFig ? Math.max(0, texts.indexOf(txtFig.text)) : 2;
      for (let i = 0; i < 6; i++) {
        const s = (start + i) % 3;
        const upd = figs.map(f => ({ ...f, color: f.type === 'text' ? (s === 0 ? 'white' : colors[s]) : colors[s], text: f.type === 'text' ? texts[s] : undefined }));
        steps.push({ t: i * 100, op: 'update', figs: upd.filter(u => u.text !== undefined || u.type !== 'text') });
      }
      return steps;
    },
  },
  
  {
    id: 'friction-switch', name: '摩擦轮开关灯', group: '指示灯组', origin: 'cr',
    desc: '原创: 0/1 开关状态灯, 绑定「摩擦轮开关」; 插入后播放自动红绿轮换, 属性面板可固定为关/开',
    selectRole: 'dot',
    signals: [
      { id: 'friction', name: '摩擦轮开关', min: 0, max: 1, period: 4, wave: 'step', steps: [0, 1], unit: '',
        stepLabels: { 0: '关', 1: '开' }, source: '测量状态：双轮到速；开源框架另用 friction_mode 命令枚举驱动 FRIC 灯（HNU basic_framework）' },
    ],
    params: [
      { key: 'x', label: '圆心 X', type: 'number', def: 960, min: 0, max: 1920 },
      { key: 'y', label: '圆心 Y', type: 'number', def: 540, min: 0, max: 1080 },
      { key: 'r', label: '半径', type: 'number', def: 10, min: 3, max: 40 },
      { key: 'offColor', label: '关(己方色)', type: 'color', def: 'main' },
      { key: 'onColor', label: '开', type: 'color', def: 'green' },
      { key: 'label', label: '标签(ASCII)', type: 'text', def: 'FRICTION' },
    ],
    build: p => {
      const t = 'fricsw';
      const ring = G(t, { type: 'round', x: p.x, y: p.y, r: Math.min(140, p.r + 3), width: 2, color: 'white', layer: 4, _role: 'ring' });
      const dot = G(t, {
        type: 'round', x: p.x, y: p.y, r: p.r,
        width: Math.max(4, Math.round(p.r * 1.2)), color: p.offColor, layer: 5, _role: 'dot',
        dyn: {
          enabled: true, signal: p.signal || 'friction', effect: 'state', min: 0, max: 1, decimals: 0,
          colorMap: { 0: p.offColor, 1: p.onColor },
        },
      });
      const figs = [ring, dot];
      if (p.label) figs.push(label(t, p.x + p.r + 12, p.y + 5, p.label, 14, 'white', 5));
      return figs;
    },
  },

  {
    id: 'spin-indicator', name: '小陀螺指示', group: '指示灯组', origin: 'cr',
    desc: '分别显示小陀螺开关与档位，用两路信号独立模拟。',
    selectRole: 'switch',
    signals: [
      { id: 'spin_enabled', name: '小陀螺开关', min: 0, max: 1, period: 8, wave: 'step', phase: 0.5, steps: [0, 1], stepLabels: { 0: '关', 1: '开' },
        source: '控制状态：底盘模式 chassis_mode = SPIN（ClearWei/RM26_Client ChassisMode::SPIN；RP27-EC chassis_spin）' },
      { id: 'spin_mode', name: '小陀螺档位', min: 0, max: 2, period: 9, wave: 'step', steps: [0, 1, 2], stepLabels: { 0: '关', 1: 'UNI 匀速', 2: 'VAR 变速' },
        source: '小陀螺档位：开源实现多为底盘模式枚举（SPIN），细分档位/UNI-VAR 因队而异；此处示例沿用 UNI 匀速 / VAR 变速' },
    ],
    params: [
      { key: 'x', label: '中心 X', type: 'number', def: 960, min: 0, max: 1920 },
      { key: 'y', label: '中心 Y', type: 'number', def: 700, min: 0, max: 1080 },
      { key: 'r', label: '半径', type: 'number', def: 30, min: 10, max: 120 },
      { key: 'on', label: '初始开启', type: 'bool', def: true },
      { key: 'color', label: '颜色', type: 'color', def: 'main' },
    ],
    build: p => {
      const t = 'spin';
      const figs = [];
      const colorMap = { 0: 'white', 1: p.color };
      const switchBinding = { enabled: true, signal: 'spin_enabled', effect: 'state', min: 0, max: 1, colorMap };
      const switchColor = p.on ? p.color : 'white';
      /* 四段弧箭头 */
      for (let i = 0; i < 4; i++) {
        const a0 = i * 90 + 8;
        figs.push(G(t, {
          type: 'arc', x: p.x, y: p.y, rx: p.r, ry: p.r, a0, a1: a0 + 74, width: 2, color: switchColor, layer: 4,
          _role: 'arc', _i: i, dyn: { ...switchBinding, colorMap: { ...colorMap } },
        }));
      }
      const textX = p.x + p.r + 12;
      const textMap = { 0: 'SPIN OFF', 1: 'SPIN ON' };
      const switchFig = label(t, textX, p.y + 13, textMap[p.on ? 1 : 0], 12, switchColor, 4);
      switchFig._role = 'switch';
      switchFig.padTo = 8;
      switchFig.dyn = { ...switchBinding, textMap };
      const modeTextMap = { 0: 'OFF', 1: 'UNI', 2: 'VAR' };
      const modeFig = label(t, textX, p.y - 5, modeTextMap[0], 12, 'white', 4);
      modeFig._role = 'mode';
      modeFig.padTo = 6;
      modeFig.dyn = { enabled: true, signal: 'spin_mode', effect: 'state', min: 0, max: 2, textMap: modeTextMap };
      figs.push(switchFig, modeFig);
      return figs;
    },
    demo: figs => {
      /* 弧段旋转: 依次 update a0/a1 */
      const steps = [];
      const arcs = figs.filter(f => f._role === 'arc');
      for (let i = 0; i < 36; i++) {
        const off = i * 2.5;
        const upd = arcs.map(a => ({
          ...a,
          a0: ((Math.round(a._i * 90 + 8 + off) % 360) + 360) % 360,
          a1: ((Math.round(a._i * 90 + 8 + 74 + off) % 360) + 360) % 360,
        }));
        steps.push({ t: i * 50, op: 'update', figs: upd });
      }
      return steps;
    },
  },

  /* ---------- 比赛信息 ---------- */
  
  {
    id: 'countdown', name: '比赛倒计时', group: '比赛信息', origin: 'official',
    desc: 'TIME 标签 + 整数秒值(0x0001)',
    params: [
      { key: 'x', label: 'X', type: 'number', def: 920, min: 0, max: 1920 },
      { key: 'y', label: 'Y', type: 'number', def: 1020, min: 0, max: 1080 },
      { key: 'seconds', label: '秒数', type: 'number', def: 254, min: 0, max: 9999 },
      { key: 'fontSize', label: '字号', type: 'number', def: 28, min: 10, max: 100 },
      { key: 'color', label: '颜色', type: 'color', def: 'yellow' },
    ],
    build: p => {
      const t = 'count';
      return [
        label(t, p.x - 64, p.y, 'TIME', Math.round(p.fontSize * 0.6), 'white', 5),
        num(t, p.x, p.y, p.seconds, p.fontSize, p.color, 5),
      ];
    },
    demo: figs => {
      const steps = [];
      const n = figs.find(f => f.type === 'int');
      if (!n) return steps;
      const start = Math.max(0, Math.round(Number(n.value) || 0));
      for (let i = 0; i <= 10; i++) {
        steps.push({ t: i * 100, op: 'update', figs: [{ ...n, value: Math.max(0, start - i * 5) }] });
      }
      return steps;
    },
  },
  
  {
    id: 'stage', name: '比赛阶段', group: '比赛信息', origin: 'community',
    desc: '阶段文字(准备/对峙/裁判回补/决赛)',
    params: [
      { key: 'x', label: 'X', type: 'number', def: 830, min: 0, max: 1920 },
      { key: 'y', label: 'Y', type: 'number', def: 970, min: 0, max: 1080 },
      { key: 'text', label: '内容', type: 'text', def: 'PHASE 3 - BATTLE' },
      { key: 'fontSize', label: '字号', type: 'number', def: 20, min: 10, max: 100 },
      { key: 'color', label: '颜色', type: 'color', def: 'white' },
    ],
    build: p => [G('stage', { type: 'text', x: p.x, y: p.y, fontSize: p.fontSize, text: String(p.text).slice(0, 30), width: Math.round(p.fontSize / 10), color: p.color, layer: 5 })],
  },
  
  {
    id: 'victory-points', name: '胜利点显示', group: '比赛信息', origin: 'official',
    desc: 'VP 数值 + 标签(对应客户端顶部栏)',
    params: [
      { key: 'x', label: 'X', type: 'number', def: 200, min: 0, max: 1920 },
      { key: 'y', label: 'Y', type: 'number', def: 1010, min: 0, max: 1080 },
      { key: 'points', label: '胜利点', type: 'number', def: 120, min: 0, max: 999 },
      { key: 'color', label: '颜色', type: 'color', def: 'orange' },
    ],
    build: p => {
      const t = 'vp';
      return [
        label(t, p.x, p.y, 'VP', 14, 'white', 5),
        num(t, p.x + 30, p.y + 2, p.points, 24, p.color, 5),
      ];
    },
  },
  
  {
    id: 'coins', name: '金币数量', group: '比赛信息', origin: 'community',
    desc: '剩余金币(0x0208)',
    params: [
      { key: 'x', label: 'X', type: 'number', def: 380, min: 0, max: 1920 },
      { key: 'y', label: 'Y', type: 'number', def: 1010, min: 0, max: 1080 },
      { key: 'coins', label: '金币', type: 'number', def: 1200, min: 0, max: 99999 },
      { key: 'color', label: '颜色', type: 'color', def: 'yellow' },
    ],
    build: p => {
      const t = 'coin';
      return [
        G(t, { type: 'round', x: p.x, y: p.y + 6, r: 6, width: 2, color: p.color, layer: 5 }),
        G(t, { type: 'line', x: p.x - 6, y: p.y + 6, x2: p.x + 6, y2: p.y + 6, width: 2, color: p.color, layer: 5 }),
        num(t, p.x + 14, p.y + 10, p.coins, 16, 'white', 5),
      ];
    },
  },
  
  {
    id: 'rune-timer', name: '能量机关倒计时', group: '比赛信息', origin: 'community',
    desc: '能量机关激活剩余时间提示(0x0101)',
    params: [
      { key: 'x', label: 'X', type: 'number', def: 1200, min: 0, max: 1920 },
      { key: 'y', label: 'Y', type: 'number', def: 700, min: 0, max: 1080 },
      { key: 'seconds', label: '剩余秒', type: 'number', def: 35, min: 0, max: 99 },
      { key: 'color', label: '颜色', type: 'color', def: 'purple' },
    ],
    build: p => {
      const t = 'rune';
      const numFig = num(t, p.x + 44, p.y + 18, p.seconds, 18, p.seconds < 10 ? 'pink' : p.color, 5);
      numFig._baseColor = p.color;
      return [
        label(t, p.x, p.y + 18, 'RUNE', 12, 'white', 5),
        numFig,
        label(t, p.x + 76, p.y + 18, 's', 12, 'white', 5),
      ];
    },
    demo: figs => {
      /* 能量机关激活倒计时 */
      const steps = [];
      const numFig = figs.find(f => f.type === 'int');
      if (!numFig) return steps;
      const baseColor = numFig._baseColor || 'purple';
      const start = Math.max(0, Math.round(Number(numFig.value) || 0));
      let idx = 0;
      for (let i = 0; i <= 7; i++) {
        const v = Math.max(0, start - i * 5);
        steps.push({ t: idx++ * 100, op: 'update', figs: [{ ...numFig, value: v, color: v < 10 ? 'pink' : baseColor }] });
      }
      return steps;
    },
  },

  /* ---------- 场地交互 ---------- */
  
  {
    id: 'rfid-hint', name: 'RFID 交互提示', group: '场地交互', origin: 'community',
    desc: '增益点/补给区 进入提示框(0x0209)',
    params: [
      { key: 'x', label: 'X', type: 'number', def: 780, min: 0, max: 1920 },
      { key: 'y', label: 'Y', type: 'number', def: 620, min: 0, max: 1080 },
      { key: 'text', label: '提示内容', type: 'text', def: 'BUFF ZONE' },
      { key: 'color', label: '颜色', type: 'color', def: 'green' },
    ],
    build: p => {
      const t = 'rfid';
      const w = Math.max(60, p.text.length * 16 + 30);
      return [
        G(t, { type: 'rect', x: p.x, y: p.y, x2: p.x + w, y2: p.y + 30, width: 2, color: p.color, layer: 5 }),
        label(t, p.x + 15, p.y + 22, p.text, 16, p.color, 5),
      ];
    },
  },
  
  {
    id: 'supply-hint', name: '补给区提示', group: '场地交互', origin: 'community',
    desc: '兑换发弹量请求提示(0x0120)',
    params: [
      { key: 'x', label: 'X', type: 'number', def: 780, min: 0, max: 1920 },
      { key: 'y', label: 'Y', type: 'number', def: 700, min: 0, max: 1080 },
      { key: 'text', label: '提示内容', type: 'text', def: 'SUPPLY ZONE' },
      { key: 'color', label: '颜色', type: 'color', def: 'cyan' },
    ],
    build: p => {
      const t = 'supply';
      const w = Math.max(60, p.text.length * 16 + 30);
      return [
        G(t, { type: 'rect', x: p.x, y: p.y, x2: p.x + w, y2: p.y + 30, width: 2, color: p.color, layer: 5 }),
        label(t, p.x + 15, p.y + 22, p.text, 16, p.color, 5),
      ];
    },
  },

  /* ---------- 信息面板 ---------- */
  
  {
    id: 'msg-box', name: '消息面板', group: '信息面板', origin: 'official',
    desc: '标题 + 最多 3 行消息(0x0308 自定义消息)',
    params: [
      { key: 'x', label: '左下 X', type: 'number', def: 60, min: 0, max: 1920 },
      { key: 'y', label: '上边 Y', type: 'number', def: 860, min: 0, max: 1080 },
      { key: 'w', label: '面板宽', type: 'number', def: 320, min: 80, max: 900 },
      { key: 'title', label: '标题', type: 'text', def: 'SYSTEM' },
      { key: 'lines', label: '内容(|分隔)', type: 'text', def: 'Follow gimbal OK|Heat limit 240|Cap 23.5V' },
      { key: 'color', label: '标题色', type: 'color', def: 'cyan' },
    ],
    build: p => {
      const t = 'msg';
      const rows = String(p.lines).split('|').slice(0, 3).map(s => s.trim().slice(0, 24));
      const h = 26 + rows.length * 20 + 6;
      const figs = [
        G(t, { type: 'rect', x: p.x, y: p.y - h, x2: p.x + p.w, y2: p.y, width: 1, color: 'white', layer: 6 }),
        label(t, p.x + 10, p.y - 8, p.title, 14, p.color, 6),
      ];
      rows.forEach((s, i) => {
        figs.push(label(t, p.x + 10, p.y - 30 - i * 20, s, 12, 'white', 6));
      });
      return figs;
    },
  },
  
  {
    id: 'sentry-status', name: '哨兵状态面板', group: '信息面板', origin: 'community',
    desc: '哨兵姿态 + 决策提示(0x020D)',
    params: [
      { key: 'x', label: 'X', type: 'number', def: 1500, min: 0, max: 1920 },
      { key: 'y', label: 'Y', type: 'number', def: 900, min: 0, max: 1080 },
      { key: 'pose', label: '姿态(1攻2防3移)', type: 'number', def: 1, min: 1, max: 6 },
      { key: 'color', label: '颜色', type: 'color', def: 'pink' },
    ],
    build: p => {
      const t = 'sentry';
      const poseNames = ['', 'ATTACK', 'DEFENSE', 'MOVE', 'ATK+', 'DEF+', 'MOV+'];
      const pose = poseNames[Math.round(p.pose)] || 'MOVE';
      const poseFig = label(t, p.x + 60, p.y + 16, pose, 14, p.color, 5);
      poseFig._role = 'pose';
      return [
        label(t, p.x, p.y + 16, 'SENTRY', 12, 'white', 5),
        poseFig,
        G(t, { type: 'line', x: p.x, y: p.y + 6, x2: p.x + 140, y2: p.y + 6, width: 1, color: 'white', layer: 5 }),
      ];
    },
    demo: figs => {
      const steps = [];
      const names = ['ATTACK', 'DEFENSE', 'MOVE', 'ATK+', 'DEF+', 'MOV+'];
      const txt = figs.find(f => f._role === 'pose');
      if (!txt) return steps;
      const start = Math.max(0, names.indexOf(txt.text));
      for (let i = 0; i < 6; i++) {
        steps.push({ t: i * 100, op: 'update', figs: [{ ...txt, text: names[(start + i) % 6] }] });
      }
      return steps;
    },
  },
  
  {
    id: 'gimbal-arrow', name: '方向箭头', group: '信息面板', origin: 'community',
    desc: '行进方向指示箭头',
    params: [
      { key: 'x', label: '顶点 X', type: 'number', def: 960, min: 0, max: 1920 },
      { key: 'y', label: '顶点 Y', type: 'number', def: 700, min: 0, max: 1080 },
      { key: 'size', label: '尺寸', type: 'number', def: 24, min: 8, max: 120 },
      { key: 'color', label: '颜色', type: 'color', def: 'main' },
    ],
    build: p => {
      const t = 'arrow', s = p.size;
      return [
        G(t, { type: 'line', x: p.x, y: p.y, x2: p.x - s * 0.7, y2: p.y - s, width: 3, color: p.color, layer: 6 }),
        G(t, { type: 'line', x: p.x, y: p.y, x2: p.x + s * 0.7, y2: p.y - s, width: 3, color: p.color, layer: 6 }),
        G(t, { type: 'line', x: p.x, y: p.y, x2: p.x, y2: p.y - s * 1.6, width: 3, color: p.color, layer: 6 }),
      ];
    },
  },
  
  {
    id: 'speed-vector', name: '速度矢量条(原创)', group: '信息面板', origin: 'cr',
    desc: '原创: 底盘速度分段条(前/后/左/右分量)',
    params: [
      { key: 'x', label: '中心 X', type: 'number', def: 200, min: 0, max: 1920 },
      { key: 'y', label: '中心 Y', type: 'number', def: 200, min: 0, max: 1080 },
      { key: 'size', label: '半边长', type: 'number', def: 50, min: 20, max: 150 },
      { key: 'vx', label: 'X 分量(-1..1)', type: 'number', def: 0.6, min: -1, max: 1 },
      { key: 'vy', label: 'Y 分量(-1..1)', type: 'number', def: -0.3, min: -1, max: 1 },
      { key: 'color', label: '颜色', type: 'color', def: 'main' },
    ],
    build: p => {
      const t = 'sv';
      const s = p.size;
      return [
        G(t, { type: 'line', x: p.x - s, y: p.y, x2: p.x + s, y2: p.y, width: 1, color: 'white', layer: 6 }),
        G(t, { type: 'line', x: p.x, y: p.y - s, x2: p.x, y2: p.y + s, width: 1, color: 'white', layer: 6 }),
        G(t, { type: 'line', x: p.x, y: p.y, x2: p.x + p.vx * s, y2: p.y + p.vy * s, width: 3, color: p.color, layer: 6 }),
        G(t, { type: 'round', x: p.x + p.vx * s, y: p.y + p.vy * s, r: 3, width: 4, color: p.color, layer: 6 }),
      ];
    },
  },
  /* ---------- 战队同款(复刻自公开开源工程, 标注来源) ---------- */

  /* 山东理工大学 齐奇战队 原始设计(RM论坛 tid=11924), RoboGrinder@VirginiaTech 扩展
     源码: RoboGrinder-at-Virginia-Tech/Infantry_Client_UI client_ui_task.c */
  {
    id: 'funnel-aim', name: '漏斗瞄准线', group: '准星/瞄具', origin: 'team', team: '齐奇战队×RoboGrinder',
    source: '山东理工大学齐奇战队 原始设计(RM论坛 tid=11924) · RoboGrinder@VirginiaTech 扩展',
    desc: '距离分档横线 + 漏斗折线 + 中央竖线',
    params: [
      { key: 'cx', label: '基准 X(相机偏移)', type: 'number', def: 951, min: 0, max: 1920 },
      { key: 'cy', label: '枪口 Y', type: 'number', def: 540, min: 0, max: 1080 },
      { key: 'fan', label: '展开方向(0下1上)', type: 'number', def: 0, min: 0, max: 1 },
      { key: 'color', label: '漏斗色', type: 'color', def: 'yellow' },
      { key: 'vcolor', label: '竖线色', type: 'color', def: 'orange' },
    ],
    build: p => {
      const t = 'funnel';
      const dir = p.fan ? 1 : -1;
      /* 距离档 [半宽, 垂直距离] — 源码实测值(小装甲板) */
      const half = [[30, 24], [15, 45], [12, 66], [9, 95], [7, 113]];
      const figs = [
        G(t, { type: 'line', x: p.cx, y: p.cy, x2: p.cx, y2: p.cy + dir * 540, width: 1, color: p.vcolor, layer: 2 }),
      ];
      const pts = [];
      for (const [w, dy] of half) {
        const y = p.cy + dir * dy;
        figs.push(G(t, { type: 'line', x: p.cx - w, y: y, x2: p.cx + w, y2: y, width: 1, color: p.color, layer: 2 }));
        pts.push([w, y]);
      }
      for (let i = 0; i < pts.length - 1; i++) {
        const [w0, y0] = pts[i], [w1, y1] = pts[i + 1];
        figs.push(G(t, { type: 'line', x: p.cx - w0, y: y0, x2: p.cx - w1, y2: y1, width: 1, color: p.color, layer: 2 }));
        figs.push(G(t, { type: 'line', x: p.cx + w0, y: y0, x2: p.cx + w1, y2: y1, width: 1, color: p.color, layer: 2 }));
      }
      return figs;
    },
  },
  {
    id: 'vt-supercap', name: '超级电容面板', group: '底盘与能量', origin: 'team', team: '齐奇战队×RoboGrinder',
    source: '山东理工大学齐奇战队 原始设计 · RoboGrinder@VirginiaTech (1620,780 实测坐标)',
    desc: 'Cap Volt/Pct 字符 + 浮点(黄)',
    params: [
      { key: 'x', label: 'X', type: 'number', def: 1620, min: 0, max: 1920 },
      { key: 'y', label: 'Y', type: 'number', def: 840, min: 0, max: 1080 },
      { key: 'volt', label: '电压 V', type: 'number', def: 23.5, min: 0, max: 30 },
      { key: 'pct', label: '电量 %', type: 'number', def: 85, min: 0, max: 100 },
      { key: 'color', label: '颜色', type: 'color', def: 'yellow' },
    ],
    build: p => {
      const t = 'vtcap';
      return [
        label(t, p.x - 100, p.y + 24, 'Cap Volt:', 20, p.color, 4),
        num(t, p.x + 30, p.y + 24, p.volt, 20, p.color, 4, true),
        label(t, p.x - 100, p.y - 14, 'Cap Pct:        %', 20, p.color, 4),
        num(t, p.x + 48, p.y - 14, p.pct, 20, p.color, 4, true),
      ];
    },
    demo: figs => {
      const floats = figs.filter(f => f.type === 'float');
      const steps = [];
      if (!floats.length) return steps;
      const baseV = Number(floats[0] && floats[0].value) || 24;
      const basePc = Number(floats[1] && floats[1].value) || 90;
      for (let i = 0; i <= 12; i++) {
        const v = Math.max(0, baseV - i * 0.8);
        const pc = Math.max(0, basePc - i * 7.5);
        steps.push({ t: i * 100, op: 'update', figs: floats.map((f, j) => ({ ...f, value: j === 0 ? v : pc })) });
      }
      return steps;
    },
  },
  {
    id: 'vt-status-panel', name: '操作手状态面板', group: '信息面板', origin: 'team', team: '齐奇战队×RoboGrinder',
    source: '山东理工大学齐奇战队 原始设计 · RoboGrinder@VirginiaTech (CV/GUN/ABC/DS/PL)',
    desc: 'CV/GUN/弹舱盖 状态框 + DS/PL 浮点',
    params: [
      { key: 'x', label: 'X', type: 'number', def: 240, min: 0, max: 1920 },
      { key: 'y', label: '顶行 Y', type: 'number', def: 850, min: 0, max: 1080 },
      { key: 'rowGap', label: '行距', type: 'number', def: 40, min: 24, max: 80 },
      { key: 'cv', label: 'CV(0关1辅2锁)', type: 'number', def: 2, min: 0, max: 2 },
      { key: 'gun', label: 'GUN(0关1半2全)', type: 'number', def: 2, min: 0, max: 2 },
      { key: 'dist', label: 'DS 距离 m', type: 'number', def: 3.2, min: 0, max: 30 },
      { key: 'plim', label: 'PL 弹速上限', type: 'number', def: 15, min: 0, max: 40 },
      { key: 'color', label: '框色', type: 'color', def: 'cyan' },
    ],
    build: p => {
      const t = 'vtpanel';
      const rows = [
        { y: p.y, text: 'CV:  OFF  AID  LOCK', box: true },
        { y: p.y - p.rowGap, text: 'GUN: OFF  SEMI AUTO', box: true },
        { y: p.y - p.rowGap * 2, text: 'ABC: OFF  OPEN', box: true },
        { y: p.y - p.rowGap * 3, text: 'DS:', num: p.dist, float: true, unit: 'm' },
        { y: p.y - p.rowGap * 4, text: 'PL:', num: p.plim, float: true, unit: 'm/s' },
      ];
      const figs = [];
      for (const r of rows) {
        if (r.box) {
          figs.push(G(t, { type: 'rect', x: p.x, y: r.y - 35, x2: p.x + 90, y2: r.y, width: 3, color: p.color, layer: 4 }));
          figs.push(label(t, p.x + 8, r.y - 8, r.text, 20, 'yellow', 4));
        } else {
          figs.push(label(t, p.x + 8, r.y - 8, r.text, 20, 'yellow', 4));
          figs.push(num(t, p.x + 60, r.y - 8, r.num, 20, 'main', 4, r.float));
          figs.push(label(t, p.x + 115, r.y - 8, r.unit, 14, 'yellow', 4));
        }
      }
      return figs;
    },
  },

  /* starliliko/RM2025-Aerial-Robot 开源实现(仓库未署名战队), client_ui_*.c 实测参数 */
  {
    id: 'ammo-dial', name: '拨弹盘角度弧', group: '发射机构', origin: 'team', team: 'RM2025空中机器人开源',
    source: 'starliliko/RM2025-Aerial-Robot client_ui_fire_control_system.c (r68 宽12 @1659,455)',
    desc: '拨弹电机角度弧, 45°空白区指示供弹位',
    params: [
      { key: 'x', label: '圆心 X', type: 'number', def: 1659, min: 0, max: 1920 },
      { key: 'y', label: '圆心 Y', type: 'number', def: 455, min: 0, max: 1080 },
      { key: 'r', label: '半径', type: 'number', def: 68, min: 20, max: 200 },
      { key: 'deg', label: '拨弹角度', type: 'number', def: 120, min: 0, max: 359 },
      { key: 'state', label: '状态(0停1备2发3堵)', type: 'number', def: 1, min: 0, max: 3 },
    ],
    build: p => {
      const t = 'dial';
      const colors = ['white', 'green', 'cyan', 'orange'];
      const blank = 22.5;
      const a0 = Math.round(((p.deg + blank) % 360 + 360) % 360);
      const a1 = Math.round(((p.deg - blank) % 360 + 360) % 360);
      return [
        G(t, { type: 'arc', x: p.x, y: p.y, rx: p.r, ry: p.r, a0: a0, a1: a1, width: 12, color: colors[Math.round(p.state) % 4], layer: 5, _role: 'dial', _deg: p.deg }),
      ];
    },
    demo: figs => {
      const dial = figs.find(f => f._role === 'dial');
      if (!dial) return [];
      const colors = ['white', 'green', 'cyan', 'orange'];
      const baseDeg = dial._deg || 0;
      const baseState = Math.max(0, colors.indexOf(dial.color));
      const steps = [];
      for (let i = 0; i < 24; i++) {
        const deg = (baseDeg + i * 30) % 360;
        const state = (baseState + Math.floor(i / 8)) % 4;
        steps.push({ t: i * 80, op: 'update', figs: [{ ...dial, a0: Math.round((deg + 22.5) % 360), a1: Math.round(((deg - 22.5) % 360 + 360) % 360), color: colors[state] }] });
      }
      return steps;
    },
  },
  {
    id: 'speed-cursor', name: '弹速偏差游标', group: '发射机构', origin: 'team', team: 'RM2025空中机器人开源',
    source: 'starliliko/RM2025-Aerial-Robot client_ui_fire_control_system.c (目标23.5m/s, 偏差±0.5内为绿)',
    desc: '竖向游标随弹速偏差上下移动, 达标变绿',
    params: [
      { key: 'x', label: 'X', type: 'number', def: 1659, min: 0, max: 1920 },
      { key: 'y', label: '基准 Y(目标弹速)', type: 'number', def: 455, min: 0, max: 1080 },
      { key: 'speed', label: '弹速 m/s', type: 'number', def: 23.8, min: 15, max: 32 },
      { key: 'target', label: '目标弹速', type: 'number', def: 23.5, min: 10, max: 32 },
    ],
    build: p => {
      const t = 'scursor';
      const off = Math.max(-50, Math.min(50, (p.speed - p.target) * 100));
      const color = Math.abs(p.speed - p.target) < 0.5 ? 'green' : 'orange';
      const y = p.y + off;
      const cur = G(t, { type: 'line', x: p.x, y: y - 3, x2: p.x, y2: y + 3, width: 16, color: color, layer: 5 });
      cur._target = p.target;
      cur._speed = p.speed;
      return [cur];
    },
    demo: figs => {
      const cur = figs[0];
      const steps = [];
      const target = cur._target || 23.5;
      const baseSpeed = cur._speed || 23.8;
      const initialOff = Math.max(-50, Math.min(50, (baseSpeed - target) * 100));
      const baseY = (cur.y + cur.y2) / 2 - initialOff;
      for (let i = 0; i <= 16; i++) {
        const sp = baseSpeed + 2 * Math.sin(i / 16 * Math.PI * 2);
        const off = Math.max(-50, Math.min(50, (sp - target) * 100));
        const y = baseY + off;
        steps.push({ t: i * 100, op: 'update', figs: [{ ...cur, y: y - 3, y2: y + 3, color: Math.abs(sp - target) < 0.5 ? 'green' : 'orange' }] });
      }
      return steps;
    },
  },
  {
    id: 'pitch-dial', name: '俯仰弧形刻度盘', group: '准星/瞄具', origin: 'team', team: 'RM2025空中机器人开源',
    source: 'starliliko/RM2025-Aerial-Robot client_ui_kinematics_system.c (r380 环绕客户端圆, ±40°每10°刻度)',
    desc: '环绕客户端自带圆的俯仰刻度 + 当前角度游标',
    params: [
      { key: 'cx', label: '屏中心 X', type: 'number', def: 960, min: 0, max: 1920 },
      { key: 'cy', label: '屏中心 Y', type: 'number', def: 540, min: 0, max: 1080 },
      { key: 'r', label: '半径', type: 'number', def: 380, min: 150, max: 500 },
      { key: 'pitch', label: '当前俯仰°', type: 'number', def: 12, min: -40, max: 40 },
      { key: 'color', label: '游标色', type: 'color', def: 'green' },
    ],
    build: p => {
      const t = 'pdial';
      const figs = [];
      /* 刻度: 协议角 = 90 - pitch; 整20°长弧(宽18) 半10°短弧(宽8) — 源码语义 */
      for (let s = -40; s <= 40; s += 10) {
        const deg = Math.round(90 - s);
        const w = s % 20 === 0 ? 18 : 8;
        figs.push(G(t, { type: 'arc', x: p.cx, y: p.cy, rx: p.r, ry: p.r, a0: (deg - 1 + 360) % 360, a1: (deg + 1) % 360, width: w, color: 'white', layer: 6 }));
      }
      const cur = Math.round(90 - p.pitch);
      const cursor = G(t, { type: 'arc', x: p.cx, y: p.cy, rx: p.r - 3, ry: p.r - 3, a0: (cur - 1 + 360) % 360, a1: (cur + 1) % 360, width: 24, color: p.color, layer: 7, _role: 'cursor', _pitch: p.pitch });
      figs.push(cursor);
      return figs;
    },
    demo: figs => {
      const cur = figs.find(f => f._role === 'cursor');
      if (!cur) return [];
      const basePitch = cur._pitch !== undefined ? cur._pitch : 0;
      const steps = [];
      for (let i = 0; i <= 20; i++) {
        const pitch = Math.max(-40, Math.min(40, basePitch + 20 * Math.sin(i / 20 * Math.PI)));
        const c = Math.round(90 - pitch);
        steps.push({ t: i * 80, op: 'update', figs: [{ ...cur, a0: (c - 1 + 360) % 360, a1: (c + 1) % 360 }] });
      }
      return steps;
    },
  },
  {
    id: 'sys-status-frames', name: '系统状态框组', group: '指示灯组', origin: 'team', team: 'RM2025空中机器人开源',
    source: 'starliliko/RM2025-Aerial-Robot client_ui_*.c (150×50框+30号字 @1659,750; 白停/绿就绪/青动作/橙故障)',
    desc: 'GIMB/FRIC/AUTO/DART 状态框 + 状态色',
    params: [
      { key: 'x', label: 'X', type: 'number', def: 1659, min: 0, max: 1920 },
      { key: 'y', label: '首框 Y', type: 'number', def: 800, min: 0, max: 1080 },
      { key: 'gap', label: '框间距', type: 'number', def: 70, min: 50, max: 140 },
      { key: 'items', label: '项(逗号分隔)', type: 'text', def: 'GIMB,FRIC,AUTO,DART' },
      { key: 'states', label: '状态(0停1备2动3故障)', type: 'text', def: '2,2,2,0' },
    ],
    build: p => {
      const t = 'sysf';
      const names = String(p.items).split(/[,，]/).map(s => s.trim().slice(0, 4)).filter(Boolean);
      const states = String(p.states).split(/[,，]/).map(s => Math.max(0, Math.min(3, parseInt(s) || 0)));
      const colors = ['white', 'green', 'cyan', 'orange'];
      const figs = [];
      names.forEach((nm, i) => {
        const y = p.y - i * p.gap;
        const st = states[i] !== undefined ? states[i] : 0;
        figs.push(G(t, { type: 'rect', x: p.x - 75, y: y - 50, x2: p.x + 75, y2: y, width: 3, color: colors[st], layer: 6, _role: 'frame', _i: i }));
        figs.push(label(t, p.x - 55, y - 12, nm, 30, 'green', 6));
      });
      return figs;
    },
    demo: figs => {
      const frames = figs.filter(f => f._role === 'frame');
      const colors = ['white', 'green', 'cyan', 'orange'];
      const seq = [[2, 2, 2, 0], [1, 2, 2, 0], [2, 1, 2, 0], [2, 2, 1, 0], [2, 2, 2, 3]];
      const steps = [];
      for (let i = 0; i < seq.length * 2; i++) {
        const s = seq[i % seq.length];
        steps.push({ t: i * 100, op: 'update', figs: frames.map((f, j) => ({ ...f, color: colors[s[j % s.length]] })) });
      }
      return steps;
    },
  },


  /* ---------- 基础图形 ---------- */
  {
    id: 'rot-rect', name: '旋转矩形', group: '基础图形', origin: 'cr',
    desc: '原创: 参数化旋转矩形(4 条直线组成; 协议无旋转字段)',
    params: [
      { key: 'x', label: '中心 X', type: 'number', def: 960, min: 0, max: 1920 },
      { key: 'y', label: '中心 Y', type: 'number', def: 540, min: 0, max: 1080 },
      { key: 'w', label: '宽', type: 'number', def: 160, min: 4, max: 1000 },
      { key: 'h', label: '高', type: 'number', def: 80, min: 4, max: 1000 },
      { key: 'angle', label: '角度°(逆时针)', type: 'number', def: 30, min: -180, max: 180 },
      { key: 'width', label: '线宽', type: 'number', def: 3, min: 1, max: 20 },
      { key: 'color', label: '颜色', type: 'color', def: 'main' },
    ],
    build: p => {
      const t = 'rotrect';
      const rad = (Number(p.angle) || 0) * Math.PI / 180;
      const c = Math.cos(rad), s = Math.sin(rad);
      const hw = Math.max(2, p.w) / 2, hh = Math.max(2, p.h) / 2;
      const pt = (lx, ly) => [
        Math.round(p.x + lx * c - ly * s),
        Math.round(p.y + lx * s + ly * c),
      ];
      const q = [pt(-hw, -hh), pt(hw, -hh), pt(hw, hh), pt(-hw, hh)];
      const figs = [];
      for (let i = 0; i < 4; i++) {
        const a = q[i], b = q[(i + 1) % 4];
        figs.push(G(t, { type: 'line', x: a[0], y: a[1], x2: b[0], y2: b[1], width: p.width, color: p.color, layer: 0 }));
      }
      return figs;
    },
  },

];

/* ---------- 播放仿真索引 ----------
 * build() 内部用短标签(如 'heatbar')标记归属, 而预设 id 是 'heat-bar';
 * 播放时按标签反查预设条目, 避免 id/tag 不一致导致动态仿真退回静态回放。
 * 首次调用时用默认参数构建一遍, 建立 id 与短标签的双向索引。
 */
let _presetTagIndex = null;
function presetTagIndex() {
  if (_presetTagIndex) return _presetTagIndex;
  _presetTagIndex = new Map();
  for (const p of PRESETS) {
    _presetTagIndex.set(p.id, p);
    try {
      const params = {};
      for (const s of (p.params || [])) params[s.key] = s.def;
      const figs = p.build(params) || [];
      for (const f of figs) {
        if (f._preset && !_presetTagIndex.has(f._preset)) _presetTagIndex.set(f._preset, p);
      }
    } catch (e) { /* 单个预设构建失败不影响索引 */ }
  }
  return _presetTagIndex;
}
RMU.presetByTag = function(tag) {
  return tag ? (presetTagIndex().get(tag) || null) : null;
};

/* ---------- 趣味组件(用户保存的可复用图形组) ---------- */
RMU.customPresets = {
  KEY: 'rmjitui.customPresets.v1',
  list() {
    try { return JSON.parse(localStorage.getItem(this.KEY) || '[]'); }
    catch (e) { return []; }
  },
  save(name, figs, meta) {
    const list = this.list().filter(x => x.name !== name);
    const m = (meta && typeof meta === 'object') ? meta : {};
    list.push({
      name,
      figs: JSON.parse(JSON.stringify(figs)),
      meta: {
        teamName: String(m.teamName || '').trim().slice(0, 60),
        source: String(m.source || '').trim().slice(0, 160),
        note: String(m.note || '').trim().slice(0, 240),
        category: (RMU.normalizeComponentCategory && RMU.normalizeComponentCategory(m.category)) || '趣味组件',
      },
      at: Date.now(),
    });
    localStorage.setItem(this.KEY, JSON.stringify(list.slice(-12)));
  },
  remove(name) {
    localStorage.setItem(this.KEY, JSON.stringify(this.list().filter(x => x.name !== name)));
  },
};

/* 导出: 按分组组织 */
RMU.PRESETS = PRESETS;
RMU.presetGroups = function() {
  const map = {};
  for (const p of PRESETS) (map[p.group] = map[p.group] || []).push(p);
  return map;
};
})();
