/* ============================================================
 * RM-JIT-UI / rc-presets.js —— RM-JIT-RC 串口联动状态面板
 *
 * 数据来自 F:/Project/robomaster/RM-JIT-RC/
 *   components/referee/ui/referee_task.c
 *   components/referee/ui/referee_app_status.h
 *
 * 图形坐标/字号/颜色按 referee_my_ui_init() 原值还原；
 * 状态行绑定工程级 step 信号，文本/颜色映射对应 app 状态。
 * ============================================================ */
'use strict';
(function() {
const RMU = window.RMU;

const RC_SIGNALS = [
  { id: 'rc_spin', name: 'SPIN 小陀螺', min: 0, max: 2, period: 8, wave: 'step', steps: [0, 1, 2, 0], unit: '' },
  { id: 'rc_frict', name: 'FRICT 摩擦轮', min: 0, max: 1, period: 6, wave: 'step', steps: [0, 1, 0, 1], unit: '' },
  { id: 'rc_loader', name: 'LOADER 拨弹盘', min: 0, max: 1, period: 4, wave: 'step', steps: [0, 1, 0, 1], unit: '' },
  { id: 'rc_load', name: 'LOAD 发射档', min: 0, max: 3, period: 8, wave: 'step', steps: [0, 1, 2, 3, 1, 3], unit: '' },
  { id: 'rc_tier', name: 'TIER 弹速档', min: 0, max: 2, period: 9, wave: 'step', steps: [1, 0, 2, 1], unit: '' },
  { id: 'rc_autoaim', name: 'AUTO 自瞄', min: 0, max: 1, period: 7, wave: 'step', steps: [0, 1, 0, 1], unit: '' },
  { id: 'rc_heat', name: '枪管热量', min: 0, max: 230, period: 5, wave: 'sine', unit: '°' },
  { id: 'rc_heat_state', name: 'HEAT 守卫', min: 0, max: 3, period: 10, wave: 'step', steps: [1, 1, 2, 3, 1, 0], unit: '' },
];

function F(label, x, y, text, color, layer, group, note) {
  return { label, type: 'text', x, y, fontSize: 15, text, width: 2, color, layer, _groupKey: group, note };
}
function L(label, x, y, x2, y2, width, color, layer, group, note) {
  return { label, type: 'line', x, y, x2, y2, width, color, layer, _groupKey: group, note };
}
function R(label, x, y, x2, y2, width, color, layer, group, note) {
  return { label, type: 'rect', x, y, x2, y2, width, color, layer, _groupKey: group, note };
}
function C(label, x, y, r, width, color, layer, group, note) {
  return { label, type: 'round', x, y, r, width, color, layer, _groupKey: group, note };
}

const FIGS = [
  /* 发射基准线 (referee_task.c: referee_ui_shoot_line) */
  L('sl0', 710, 540, 1210, 540, 3, 'white', 7, 'rc-crosshair', '水平发射基准线（白色，3px）'),
  L('sl1', 960, 340, 960, 740, 3, 'white', 7, 'rc-crosshair', '垂直发射基准线（白色，3px）'),
  L('sl2', 810, 490, 1110, 490, 2, 'yellow', 7, 'rc-crosshair', '上档位参考线（黄色）'),
  L('sl3', 810, 515, 1110, 515, 2, 'yellow', 7, 'rc-crosshair', '中档位参考线（黄色）'),
  L('sl4', 810, 565, 1110, 565, 2, 'yellow', 7, 'rc-crosshair', '下档位参考线（黄色）'),
  Object.assign(C('ac0', 960, 540, 120, 6, 'white', 9, 'rc-crosshair', '自瞄指示圆环：绿=自瞄开，白=关（layer 9 整体删层重画）'), {
    dyn: { enabled: true, signal: 'rc_autoaim', effect: 'color', min: 0, max: 1, decimals: 0,
      colorMap: { 0: 'white', 1: 'green' } },
  }),

  /* 状态标签 (referee_ui_state_static ss0..ss4) */
  F('ss0', 150, 750, 'SPIN', 'white', 8, 'rc-status', '小陀螺状态标签'),
  F('ss1', 150, 700, 'FRICT', 'white', 8, 'rc-status', '摩擦轮状态标签'),
  F('ss2', 150, 650, 'LOADER', 'white', 8, 'rc-status', '拨弹盘状态标签'),
  F('ss3', 150, 600, 'LOAD', 'white', 8, 'rc-status', '发射档位标签'),
  F('ss4', 150, 550, 'TIER', 'white', 8, 'rc-status', '弹速档位标签'),

  /* 动态状态值 (sd0..sd4) */
  Object.assign(F('sd0', 240, 750, 'OFF [Q]', 'white', 8, 'rc-status', 'spin_mode: OFF/CONST/VARY；Q 切换，C 切轨迹'), {
    dyn: { enabled: true, signal: 'rc_spin', effect: 'text', min: 0, max: 2, decimals: 0,
      textMap: { 0: 'OFF [Q]', 1: 'CONST [Q/C]', 2: 'VARY [Q/C]' },
      colorMap: { 0: 'white', 1: 'green', 2: 'green' } },
  }),
  Object.assign(F('sd1', 240, 700, 'OFF [RMB]', 'white', 8, 'rc-status', 'friction_on: 摩擦轮开关，右键'), {
    dyn: { enabled: true, signal: 'rc_frict', effect: 'text', min: 0, max: 1, decimals: 0,
      textMap: { 0: 'OFF [RMB]', 1: 'ON [RMB]' },
      colorMap: { 0: 'white', 1: 'green' } },
  }),
  Object.assign(F('sd2', 240, 650, 'OFF', 'white', 8, 'rc-status', 'loader_on: 拨弹盘是否正在拨弹'), {
    dyn: { enabled: true, signal: 'rc_loader', effect: 'text', min: 0, max: 1, decimals: 0,
      textMap: { 0: 'OFF', 1: 'ON' },
      colorMap: { 0: 'white', 1: 'green' } },
  }),
  Object.assign(F('sd3', 240, 600, 'AUTO [R/E][LMB]', 'cyan', 8, 'rc-status', 'load_mode: OFF/SINGLE/BURST3/AUTO'), {
    dyn: { enabled: true, signal: 'rc_load', effect: 'text', min: 0, max: 3, decimals: 0,
      textMap: { 0: 'OFF [R/LMB]', 1: 'SINGLE [R/LMB]', 2: 'BURST3 [E/LMB]', 3: 'AUTO [R/E/LMB]' },
      colorMap: { 0: 'green', 1: 'green', 2: 'green', 3: 'cyan' } },
  }),
  Object.assign(F('sd4', 240, 550, 'NORMAL 6.0/s [X]', 'white', 8, 'rc-status', 'fire_tier: ECO/NORMAL/BURST 与请求射速'), {
    dyn: { enabled: true, signal: 'rc_tier', effect: 'text', min: 0, max: 2, decimals: 0,
      textMap: { 0: 'ECO 1.4/s [X]', 1: 'NORMAL 6.0/s [X]', 2: 'BURST 12.0/s [X]' },
      colorMap: { 0: 'green', 1: 'white', 2: 'yellow' } },
  }),

  /* 热量面板 */
  R('hb0', 150, 455, 650, 495, 2, 'white', 7, 'rc-heat', '热量条外框 500×40'),
  Object.assign(L('hb1', 156, 475, 650, 475, 30, 'green', 8, 'rc-heat', '热量填充：长度 156→650 按 heat/limit 映射'), {
    dyn: { enabled: true, signal: 'rc_heat', effect: 'x2', min: 156, max: 650, decimals: 0 },
  }),
  Object.assign(F('hx1', 150, 380, 'HEAT:NORMAL ', 'yellow', 8, 'rc-heat', 'heat_state: OFF/NORMAL/SINGLE/HOLD'), {
    dyn: { enabled: true, signal: 'rc_heat_state', effect: 'text', min: 0, max: 3, decimals: 0,
      textMap: { 0: 'HEAT:OFF     ', 1: 'HEAT:NORMAL  ', 2: 'HEAT:SINGLE  ', 3: 'HEAT:HOLD    ' },
      colorMap: { 0: 'yellow', 1: 'yellow', 2: 'yellow', 3: 'yellow' } },
  }),
  Object.assign({ label: 'hx2', type: 'int', x: 700, y: 505, fontSize: 15, value: 0, width: 2, color: 'green', layer: 8, _groupKey: 'rc-heat', note: '当前枪管热量数字（heat，热量点；仿真用整数显示）' }, {
    dyn: { enabled: true, signal: 'rc_heat', effect: 'text', min: 0, max: 230, decimals: 0, colorMap: { 0: 'green' } },
  }),
];

const PRESET = {
  id: 'rc-status-panel',
  name: 'RC 状态面板',
  group: '串口联动',
  origin: 'team',
  team: 'RM-JIT-RC 工程',
  teamShort: 'RC 工程',
  source: 'RM-JIT-RC · components/referee/ui/referee_task.c',
  desc: '摩擦轮、拨弹盘、自瞄、SPIN/LOAD/TIER 模式、弹速档、热量守卫与热量条。状态信号直接对应 referee_app_status_t 字段，用于串口联调前的动态仿真。',
  params: [],
  signals: RC_SIGNALS,
  applyLabel: '一键载入状态面板',
  analysis: [
    { title: '串口联动字段', items: [
      'spin_mode → SPIN 行；friction_on → FRICT；loader_on → LOADER。',
      'load_mode → LOAD（OFF/SINGLE/BURST3/AUTO）；fire_tier → TIER（ECO/NORMAL/BURST）。',
      'auto_aim → 准星中心圆环颜色；heat / heat_limit / heat_state → 热量条、数字与守卫文本。',
    ] },
    { title: '动态信号', items: [
      'step 信号按周期轮换真实状态值，模拟串口状态切换；heat 用连续 sine 模拟热量变化。',
      '插入后面板绑定已配置好；工程树「动态逻辑」可改周期/范围，属性面板可改单个绑定。',
    ] },
  ],
  build: () => FIGS.map(f => {
    const c = JSON.parse(JSON.stringify(f));
    c._preset = 'rc-status-panel';
    return c;
  }),
};

RMU.RC_PRESET = PRESET;
RMU.PRESETS.push(PRESET);
})();
