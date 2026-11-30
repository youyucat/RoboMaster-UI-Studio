/* ============================================================
 * RM-JIT-UI / tests/run.js —— 无构建 Node 协议/动态回归
 * 运行: node tests/run.js
 * ============================================================ */
'use strict';
const assert = require('assert');
global.window = global.window || {};

require('../js/protocol.js');
require('../js/transform.js');
require('../js/dynamic.js');
require('../js/presets.js');
require('../js/shared.js');
require('../js/clogic.js');
require('../js/cimport.js');
require('../js/codegen.js');
require('../js/serial.js');
require('../js/elf.js');
require('../js/elfdwarf.js');

const RMU = window.RMU;
const out = [];
function test(name, fn) {
  try { fn(); out.push({ name, ok: true }); }
  catch (e) { out.push({ name, ok: false, error: e && e.message || String(e) }); }
}

const fixtures = [
  { name: 'L01', type: 'line', x: 10, y: 20, x2: 200, y2: 20, width: 3, color: 'main', layer: 0 },
  { name: 'R01', type: 'rect', x: 30, y: 40, x2: 100, y2: 80, width: 2, color: 'yellow', layer: 0 },
  { name: 'C01', type: 'round', x: 300, y: 300, r: 25, width: 2, color: 'green', layer: 1 },
  { name: 'E01', type: 'ellipse', x: 500, y: 300, rx: 40, ry: 20, width: 2, color: 'purple', layer: 1 },
  { name: 'A01', type: 'arc', x: 700, y: 300, rx: 50, ry: 50, a0: 30, a1: 120, width: 3, color: 'cyan', layer: 1 },
  { name: 'T01', type: 'text', x: 800, y: 500, fontSize: 20, text: 'HEAT 42', width: 2, color: 'white', layer: 2 },
  { name: 'I01', type: 'int', x: 900, y: 500, fontSize: 20, value: -42, width: 2, color: 'pink', layer: 2 },
  { name: 'F01', type: 'float', x: 1000, y: 500, fontSize: 20, value: 1.234, width: 2, color: 'orange', layer: 2 },
];

/* 生成最小 ELF64 / ELF32 测试固件，.rodata 里放任意字节 */
function makeElfFixture(rodata, is64) {
  const str = Buffer.from('\0.rodata\0.shstrtab\0', 'binary');
  const ehsize = is64 ? 64 : 52;
  const shentsize = is64 ? 64 : 40;
  const align = n => (n + 7) & ~7;
  const roOff = ehsize;
  const strOff = roOff + rodata.length;
  const shoff = align(strOff + str.length);
  const total = shoff + shentsize * 3;
  const b = Buffer.alloc(total);
  b.set([0x7f, 0x45, 0x4c, 0x46, is64 ? 2 : 1, 1, 1, 0], 0);
  b.writeUInt16LE(1, 16);              /* ET_REL */
  b.writeUInt16LE(is64 ? 62 : 40, 18); /* x86-64 / ARM */
  b.writeUInt32LE(1, 20);
  if (is64) {
    b.writeBigUInt64LE(0n, 24);
    b.writeBigUInt64LE(0n, 32);
    b.writeBigUInt64LE(BigInt(shoff), 40);
    b.writeUInt16LE(64, 52);
    b.writeUInt16LE(56, 54);
    b.writeUInt16LE(0, 56);
    b.writeUInt16LE(64, 58);
    b.writeUInt16LE(3, 60);
    b.writeUInt16LE(2, 62);
  } else {
    b.writeUInt32LE(0, 24);
    b.writeUInt32LE(0, 28);
    b.writeUInt32LE(shoff, 32);
    b.writeUInt32LE(0, 36);
    b.writeUInt16LE(52, 40);
    b.writeUInt16LE(32, 42);
    b.writeUInt16LE(0, 44);
    b.writeUInt16LE(40, 46);
    b.writeUInt16LE(3, 48);
    b.writeUInt16LE(2, 50);
  }
  b.set(rodata, roOff);
  b.set(str, strOff);
  const sh = (i, name, type, flags, off, size) => {
    const base = shoff + i * shentsize;
    b.writeUInt32LE(name, base);
    b.writeUInt32LE(type, base + 4);
    if (is64) {
      b.writeBigUInt64LE(BigInt(flags), base + 8);
      b.writeBigUInt64LE(0n, base + 16);
      b.writeBigUInt64LE(BigInt(off), base + 24);
      b.writeBigUInt64LE(BigInt(size), base + 32);
      b.writeUInt32LE(0, base + 40);
      b.writeUInt32LE(0, base + 44);
      b.writeBigUInt64LE(1n, base + 48);
      b.writeBigUInt64LE(0n, base + 56);
    } else {
      b.writeUInt32LE(flags, base + 8);
      b.writeUInt32LE(0, base + 12);
      b.writeUInt32LE(off, base + 16);
      b.writeUInt32LE(size, base + 20);
      b.writeUInt32LE(0, base + 24);
      b.writeUInt32LE(0, base + 28);
      b.writeUInt32LE(1, base + 32);
      b.writeUInt32LE(0, base + 36);
    }
  };
  sh(1, 1, 1, 2, roOff, rodata.length);
  sh(2, 9, 3, 0, strOff, str.length);
  return new Uint8Array(b);
}

test('protocol: 8 类型 1/2/5/7 拆包 + 文本独立包', () => {
  const packets = RMU.frameToPackets(fixtures, 1);
  assert.strictEqual(packets.length, 3);
  assert.deepStrictEqual(packets.map(p => p.contentId), [0x0103, 0x0110, 0x0102]);
});

test('protocol: 帧头/CRC 可被解码器完整还原', () => {
  const frames = RMU.frameToSerialFrames(fixtures, 1, 7);
  const bytes = RMU.concatFrames(frames);
  let packets = 0, events = 0, errs = 0;
  const dec = new window.SerialDecoder({
    onPacket: p => { packets++; events += p.events.length; },
    onError: () => { errs++; },
  });
  dec.feed(bytes);
  assert.strictEqual(errs, 0);
  assert.strictEqual(packets, frames.length);
  assert.strictEqual(events, fixtures.length);
});

test('protocol: 逐字节流式解析不丢包', () => {
  const frames = RMU.frameToSerialFrames(fixtures, 1, 0);
  const bytes = RMU.concatFrames(frames);
  let packets = 0;
  const dec = new window.SerialDecoder({ onPacket: () => { packets++; } });
  for (const b of bytes) dec.feed(Uint8Array.of(b));
  assert.strictEqual(packets, frames.length);
});

test('dynamic: sine 0/50/100% 映射到绑定 min/max', () => {
  const p = RMU.emptyProject();
  RMU.Dynamic.ensure(p);
  const f = { name: 'D01', type: 'line', x: 0, y: 0, x2: 0, y2: 0, width: 2, color: 'main', layer: 0,
    dyn: { enabled: true, signal: 'heat', effect: 'x2', min: 250, max: 420, decimals: 0, colors: ['green','yellow','red'] } };
  assert.strictEqual(RMU.Dynamic.apply(f, p, 0).x2, 250);
  assert.strictEqual(RMU.Dynamic.apply(f, p, 1).x2, 335);
  assert.strictEqual(RMU.Dynamic.apply(f, p, 2).x2, 420);
});

test('dynamic: timeline 步数与文本效果', () => {
  const p = RMU.emptyProject(); RMU.Dynamic.ensure(p);
  const f = { name: 'T01', type: 'text', x: 0, y: 0, fontSize: 20, text: '0', width: 2, color: 'white', layer: 0,
    dyn: { enabled: true, signal: 'hp', effect: 'text', min: 0, max: 600, decimals: 0 } };
  const steps = RMU.Dynamic.timeline(p, [f], 4000, 100);
  assert.strictEqual(steps.length, 41);
  assert.ok(steps.every(s => s.figs[0].name === 'T01'));
});

test('dynamic: step 信号 + 文本/颜色映射 + 固定注入', () => {
  const p = RMU.emptyProject();
  p.dynamic = RMU.Dynamic.normalize({ signals: [
    { id: 'mode', name: '模式', min: 0, max: 2, period: 4, wave: 'step', steps: [0, 1, 2] },
    { id: 'aim', name: '自瞄', min: 0, max: 1, period: 4, wave: 'step', steps: [0, 1] },
  ], overrides: { aim: 1 } });
  const f = { name: 'S01', type: 'text', x: 0, y: 0, fontSize: 20, text: '', width: 2, color: 'white', layer: 0,
    dyn: { enabled: true, signal: 'mode', effect: 'text', min: 0, max: 2, decimals: 0,
      textMap: { 0: 'OFF', 1: 'ON', 2: 'AUTO' }, colorMap: { 0: 'white', 1: 'green', 2: 'cyan' } } };
  assert.strictEqual(RMU.Dynamic.apply(f, p, 0).text, 'OFF');
  assert.strictEqual(RMU.Dynamic.apply(f, p, 3).text, 'AUTO');
  assert.strictEqual(RMU.Dynamic.apply(f, p, 3).color, 'cyan');
  const st = Object.assign({}, f, { dyn: Object.assign({}, f.dyn, { effect: 'state' }) });
  assert.strictEqual(RMU.Dynamic.apply(st, p, 0).text, 'OFF');
  assert.strictEqual(RMU.Dynamic.apply(st, p, 3).color, 'cyan');
  const a = { name: 'A01', type: 'round', x: 0, y: 0, r: 10, width: 2, color: 'white', layer: 0,
    dyn: { enabled: true, signal: 'aim', effect: 'color', min: 0, max: 1, colorMap: { 0: 'white', 1: 'green' } } };
  assert.strictEqual(RMU.Dynamic.apply(a, p, 3).color, 'green');
  /* 0x0301 没有 red/blue 枚举: 映射到 main(己方色), 避免导出成非法色 */
  const p2 = RMU.emptyProject();
  p2.dynamic = RMU.Dynamic.normalize({ signals: [
    { id: 'aim', name: '自瞄', min: 0, max: 1, period: 4, wave: 'step', steps: [0, 1] },
  ] });
  const sw = { name: 'SW1', type: 'round', x: 0, y: 0, r: 10, width: 2, color: 'white', layer: 0,
    dyn: { enabled: true, signal: 'aim', effect: 'state', min: 0, max: 1, colorMap: { 0: 'red', 1: 'green' } } };
  assert.strictEqual(RMU.Dynamic.apply(sw, p2, 0).color, 'main');
  assert.strictEqual(RMU.Dynamic.apply(sw, p2, 3).color, 'green');
  assert.strictEqual(RMU.Dynamic.normalizeDyn(sw, p2).colorMap['0'], 'main');
});

test('rmui: export/import 保留 meta 与图形', () => {
  const p = RMU.emptyProject();
  p.frames.default = fixtures.map(f => Object.assign({}, f));
  p.meta = { teamName: '测试战队', source: '单元测试', note: '' };
  const obj = RMU.exportRmui(p);
  assert.strictEqual(obj.meta.teamName, '测试战队');
  assert.ok(!('team' in Object.values(obj.data.default)[0]), 'rmui 不再写红蓝方字段');
  const back = RMU.importRmui(obj);
  assert.strictEqual(back.meta.teamName, '测试战队');
  assert.strictEqual(back.frames.default.length, fixtures.length);
});

test('model: 不区分红蓝方, 仅保留兵种编号', () => {
  const p = RMU.emptyProject();
  assert.ok(!('team' in p), '工程不应再有 team 字段');
  assert.deepStrictEqual(RMU.ROBOT_IDS.map(r => r.id), [1, 3, 4, 5, 6, 7, 8, 9]);
  assert.ok(RMU.ROBOT_IDS.some(r => r.label === '重装'), '缺少 2027 重装兵种');
  assert.ok(RMU.ROBOT_IDS.every(r => !/红方|蓝方|英雄|工程/.test(r.label)));
  assert.strictEqual(p.robotSeason, 2027);
  assert.ok(Array.isArray(p.scenarios));
  assert.strictEqual(RMU.MAIN_RGB, '#FF4546');
  assert.strictEqual(RMU.bytesPerSecFor(1), 3720);
  assert.strictEqual(RMU.bytesPerSecFor(3), 3720);
  assert.strictEqual(RMU.bytesPerSecFor(7), 5120);
  assert.strictEqual(RMU.bytesPerSecFor(9), 5120);
  assert.strictEqual(RMU.bytesPerSecFor(107), 5120);
});

test('dynamic: 五种波形均有中文说明', () => {
  assert.deepStrictEqual(RMU.Dynamic.WAVES, ['sine', 'triangle', 'saw', 'square', 'step']);
  for (const w of RMU.Dynamic.WAVES) {
    assert.ok(RMU.Dynamic.WAVE_INFO[w], w + ' missing');
    assert.ok(RMU.Dynamic.WAVE_INFO[w].label, w + ' label missing');
    assert.ok(RMU.Dynamic.WAVE_INFO[w].hint, w + ' hint missing');
  }
});

test('codegen: 静态/动态 C 文件齐全', () => {
  const p = RMU.emptyProject();
  p.frames.default = fixtures.map(f => Object.assign({}, f));
  for (const mode of ['static', 'dynamic']) {
    const r = RMU.generateC(p, { mode });
    assert.ok(r.ok, JSON.stringify(r.diagnostics));
    for (const n of ['rm_ui.h', 'rm_ui.c', 'rm_ui_port.h', 'README.md', 'CMakeLists.txt']) assert.ok(r.files[n], n);
  }
});

test('codegen: 混合模式静态/动态分组, 默认即混合', () => {
  const p = RMU.emptyProject();
  p.frames.default = fixtures.map(f => Object.assign({}, f));
  p.frames.default.push({ name: 'D01', type: 'arc', x: 100, y: 100, rx: 20, ry: 20, a0: 0, a1: 90, width: 2, color: 'green', layer: 0,
    dyn: { enabled: true, signal: 'heat', effect: 'a1' } });
  const r = RMU.generateC(p, { mode: 'mixed' });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  assert.strictEqual(r.mode, 'mixed');
  assert.strictEqual(RMU.generateC(p).mode, 'mixed');
  const c = r.files['rm_ui.c'];
  const h = r.files['rm_ui.h'];
  assert.ok(c.includes('rm_ui_default_dyn_figs[3]'), '动态图形应包含 I01/F01/D01');
  assert.ok(!c.includes('rm_ui_default_last_figs'), '混合模式不应生成全量 last 数组');
  const update = c.slice(c.indexOf('void rm_ui_default_update'), c.indexOf('void rm_ui_default_remove'));
  assert.ok(!update.includes('T01'), '静态文字不应进入 update');
  assert.ok(!update.includes('L01'), '静态图形不应进入 update');
  const md = r.files['README.md'];
  assert.ok(md.includes('混合模式分组'));
  assert.ok(md.includes('| default | 5 | 3 | 1 | 0 |'), '静态/动态分组统计不正确');
  assert.ok(c.includes('rm_ui_default_redraw_step'), '缺少重连重绘入口');
  assert.ok(c.includes('rm_ui_default_tick'), '缺少 tick 限速入口');
  assert.ok(c.includes('rm_ui_default_clear_owned'), '缺少 clear_owned');
  assert.ok(c.includes('rm_ui_batch_size'), '缺少 3/4/6 拆包');
  assert.ok(c.includes('rm_ui_text_set_width'), '缺少定宽文本');
  assert.ok(c.includes('rm_ui_circle_set'), '缺少类型化 setter');
  assert.ok(h.includes('_Static_assert(sizeof(rm_ui_figure_t) == 15'), '缺少 15B 断言');
  assert.ok(h.includes('源工程哈希'), '缺少源工程哈希');
  assert.ok(h.includes('Manifest['), '缺少对象清单');
  assert.ok(h.includes('RM_UI_BACKEND'), '缺少后端选项');
  assert.ok(!c.includes('rm_ui_clear_all'), '不应导出 clear_all 核弹');
  assert.ok(!c.includes('memset(payload, 0, sizeof(payload))'), '不应零填充包');
  const rp = RMU.generateC(p, { mode: 'mixed', backend: 'payload' });
  const rn = RMU.generateC(p, { mode: 'mixed', backend: 'native' });
  assert.ok(rp.files['rm_ui.h'].includes('#define RM_UI_BACKEND 1'), 'payload 后端未写入');
  assert.ok(rn.files['rm_ui.h'].includes('#define RM_UI_BACKEND 2'), 'native 后端未写入');
});

test('cimport: rm_ui.c 反向恢复帧/图形/文本/数值', () => {
  const p = RMU.emptyProject();
  p.frames.test = [
    { name: 'A01', type: 'round', x: 10, y: 20, r: 30, width: 4, color: 'green', layer: 1 },
    { name: 'A02', type: 'text', x: 100, y: 200, fontSize: 20, text: 'POWER:', width: 2, color: 'white', layer: 0 },
    { name: 'A03', type: 'int', x: 300, y: 400, fontSize: 18, value: 35, width: 2, color: 'pink', layer: 0 },
    { name: 'A04', type: 'arc', x: 50, y: 60, rx: 70, ry: 80, a0: 10, a1: 120, width: 3, color: 'cyan', layer: 2 },
    { name: 'A05', type: 'float', x: 500, y: 600, fontSize: 16, value: -1.234, width: 1, color: 'orange', layer: 3 },
    { name: 'A06', type: 'line', x: 1, y: 2, x2: 300, y2: 400, width: 2, color: 'main', layer: 0 },
  ];
  for (const mode of ['mixed', 'static', 'dynamic']) {
    const c = RMU.generateC(p, { mode }).files['rm_ui.c'];
    const q = RMU.importCProject(c, 'rm_ui.c');
    assert.ok(q.frames.test, mode + ' frame missing');
    const f = q.frames.test;
    assert.strictEqual(f.length, 6);
    assert.deepStrictEqual(f.map(x => x.type), ['round', 'text', 'int', 'arc', 'float', 'line']);
    assert.strictEqual(f[0].r, 30);
    assert.strictEqual(f[1].text, 'POWER:');
    assert.strictEqual(f[2].value, 35);
    assert.deepStrictEqual([f[3].a0, f[3].a1, f[3].rx, f[3].ry], [10, 120, 70, 80]);
    assert.strictEqual(f[4].value, -1.234);
    assert.deepStrictEqual([f[5].x2, f[5].y2], [300, 400]);
    assert.strictEqual(f[0].color, 'green');
    assert.strictEqual(f[0].layer, 1);
    const comp = RMU.importCComponent(c, 'my-comp.c');
    assert.strictEqual(comp.figs.length, 6);
    assert.strictEqual(comp.name, 'my-comp');
    assert.strictEqual(comp.category, '趣味组件');
  }
});

test('presets: 摩擦轮开关灯带 0/1 信号与状态颜色映射', () => {
  const p = RMU.PRESETS.find(x => x.id === 'friction-switch');
  assert.ok(p, 'friction-switch preset missing');
  assert.deepStrictEqual(p.signals.map(s => [s.id, s.wave, s.steps]), [['friction', 'step', [0, 1]]]);
  const figs = p.build({ x: 100, y: 100, r: 10, offColor: 'main', onColor: 'green', label: 'FRICTION' });
  const dot = figs.find(f => f._role === 'dot');
  assert.ok(dot, 'dot missing');
  assert.strictEqual(dot.dyn.effect, 'state');
  assert.deepStrictEqual(dot.dyn.colorMap, { 0: 'main', 1: 'green' });
  const pr = RMU.emptyProject();
  pr.dynamic = RMU.Dynamic.normalize({ signals: p.signals });
  assert.strictEqual(RMU.Dynamic.apply(dot, pr, 0).color, 'main');
  assert.strictEqual(RMU.Dynamic.apply(dot, pr, 3).color, 'green');
});

test('cimport: 南航指针/宏/strcpy 格式', () => {
  const c = `
#define ZX 944
#define JY 325
typedef struct { int figure_tpye; int layer; int start_x, start_y, end_x, end_y, color, width, r; } ui_interface_line_t;
typedef struct { int figure_tpye; int layer; int start_x, start_y, color, width, font_size; char string[30]; } ui_interface_string_t;
static union { ui_interface_line_t data[1]; ui_interface_string_t option; } frame;
ui_interface_line_t *line = (ui_interface_line_t *)&(frame.data[0]);
ui_interface_string_t *txt = &frame.option;
void _ui_init_frame(void) {
  line->figure_tpye = 0; line->layer = 1; line->start_x = ZX - 1; line->start_y = JY;
  line->end_x = ZX + 10; line->end_y = JY; line->color = 8; line->width = 2;
  txt->figure_tpye = 7; txt->layer = 0; txt->start_x = 10; txt->start_y = 20;
  txt->font_size = 18; txt->color = 8; txt->width = 2;
  strcpy(txt->string, "HI");
}`;
  const p = RMU.importCProject(c, 'nuaa.c');
  const figs = p.frames.default;
  assert.strictEqual(figs.length, 2);
  assert.strictEqual(figs[0].type, 'line');
  assert.strictEqual(figs[0].x, 943);
  assert.strictEqual(figs[0].y, 325);
  assert.strictEqual(figs[0].x2, 954);
  assert.strictEqual(figs[1].type, 'text');
  assert.strictEqual(figs[1].text, 'HI');
});

test('cimport: 指定初始化与原始 0x0301 字节数组', () => {
  const desig = `
static const ui_interface_string_t t = {
  .figure_name = {'T','0','1'}, .figure_tpye = 7, .layer = 0, .color = 8,
  .font_size = 16, .start_x = 30, .start_y = 40, .string = "HELLO"
};`;
  const d = RMU.importCProject(desig, 'design.c');
  assert.strictEqual(d.frames.default.length, 1);
  assert.strictEqual(d.frames.default[0].name, 'T01');
  assert.strictEqual(d.frames.default[0].text, 'HELLO');

  const figs = [
    { name: 'A01', type: 'line', x: 10, y: 20, x2: 200, y2: 20, width: 3, color: 'main', layer: 0 },
    { name: 'A02', type: 'text', x: 100, y: 100, fontSize: 20, text: 'POWER:', width: 2, color: 'white', layer: 0 },
    { name: 'A03', type: 'int', x: 300, y: 300, fontSize: 18, value: 35, width: 2, color: 'green', layer: 0 },
  ];
  const bytes = RMU.concatFrames(RMU.frameToSerialFrames(figs, 1, 0));
  const arr = Array.from(bytes).map(b => '0x' + b.toString(16).padStart(2, '0')).join(', ');
  const raw = RMU.importCProject(`static const unsigned char ui_frame[] = { ${arr} };`, 'raw.c');
  assert.strictEqual(raw.frames.default.length, 3);
  assert.strictEqual(raw.frames.default[1].text, 'POWER:');
  assert.strictEqual(raw.frames.default[2].value, 35);
});

test('cimport: referee_ui_*_draw 调用风格', () => {
  const c = `
static uint32_t pos[2] = {540, 960};
void referee_my_ui_init(void) {
  referee_ui_line_draw(&line, "sl0", 1, 7, UI_Color_White, 3, 710, pos[0], 1210, pos[0]);
  char ui_text[24];
  referee_ui_status_text(ui_text, "OFF [Q]");
  referee_ui_char_draw(&txt, "sd0", 1, 8, UI_Color_White, 15, 2, 240, 750, "OFF");
}
void referee_ui_refresh(void) {
  referee_ui_char_draw(&txt, "sd0", 2, 8, UI_Color_Cyan, 15, 2, 240, 750, "ON");
}`;
  const p = RMU.importCProject(c, 'referee_task.c');
  const figs = p.frames.default;
  assert.strictEqual(figs.length, 2);
  assert.strictEqual(figs[0].type, 'line');
  assert.strictEqual(figs[0].name, 'sl0');
  assert.strictEqual(figs[0].y, 540);
  assert.strictEqual(figs[0].x2, 1210);
  assert.strictEqual(figs[0].color, 'white');
  assert.strictEqual(figs[1].name, 'sd0');
  assert.strictEqual(figs[1].text, 'OFF');
  assert.ok(figs[1].dyn && figs[1].dyn.enabled, '动态状态未绑定');
  delete p.dynamic.overrides[figs[1].dyn.signal];
  const a = RMU.Dynamic.apply(figs[1], p, 0).text;
  const b = RMU.Dynamic.apply(figs[1], p, 2).text;
  assert.notStrictEqual(a, b);
});

test('clogic: referee_ui_redraw_item 字段状态映射', () => {
  const c = `
void referee_ui_redraw_item(uint8_t idx) {
  switch (idx) {
  case 9: {
    const char *t = (app.spin_mode == REFEREE_SPIN_VARY) ? "VARY [Q/C]"
                  : (app.spin_mode == REFEREE_SPIN_CONST) ? "CONST [Q/C]" : "OFF [Q]";
    const uint32_t color = (app.spin_mode == REFEREE_SPIN_OFF) ? UI_Color_White : UI_Color_Green;
    referee_ui_status_text(ui_text, t);
    referee_ui_char_draw(&obj, "sd0", 1, 8, color, 15, 2, 240, 750, "%s", ui_text);
    break;
  }
  }
}`;
  const macros = new Map([['UI_Color_White', '8'], ['UI_Color_Green', '2']]);
  const logic = RMU.parseCLogic(c, macros);
  assert.strictEqual(logic.fields.length, 1);
  const f = logic.fields[0];
  assert.strictEqual(f.key, 'spin_mode');
  assert.strictEqual(f.target, 'sd0');
  assert.deepStrictEqual(f.options.map(o => [o.text, o.color]), [
    ['VARY [Q/C]', 'green'], ['CONST [Q/C]', 'green'], ['OFF [Q]', 'white'],
  ]);
  const p = RMU.emptyProject();
  p.frames.default = [{ name: 'sd0', type: 'text', x: 0, y: 0, fontSize: 15, text: 'OFF [Q]', width: 1, color: 'white', layer: 8 }];
  RMU.applyCLogic(p, logic);
  assert.strictEqual(p.dynamic.signals.find(s => s.id === 'cimp_spin_mode').steps.length, 3);
  assert.strictEqual(p.frames.default[0].dyn.signal, 'cimp_spin_mode');
});

test('cimport: 其他工程的 switch 状态也能生成控制项', () => {
  const c = `
void referee_my_ui_init(void) {
  referee_ui_char_draw(&txt, "sd0", 1, 8, UI_Color_White, 15, 2, 240, 750, "OFF");
}
void referee_ui_task(void) {
  switch (robot->chassis_mode) {
  case CHASSIS_ZERO:
    referee_ui_char_draw(&txt, "sd0", 2, 8, UI_Color_White, 15, 2, 240, 750, "ZERO"); break;
  case CHASSIS_ROTATE:
    referee_ui_char_draw(&txt, "sd0", 2, 8, UI_Color_Green, 15, 2, 240, 750, "ROTATE"); break;
  }
}`;
  const p = RMU.importCProject(c, 'switch.c');
  assert.strictEqual(p.cLogic.fields.length, 1);
  assert.strictEqual(p.cLogic.fields[0].key, 'chassis_mode');
  assert.deepStrictEqual(p.cLogic.fields[0].options.map(o => o.text), ['ZERO', 'ROTATE']);
  assert.strictEqual(p.dynamic.signals.find(s => s.id === 'cimp_chassis_mode').steps.length, 2);
});

test('cimport: RoboGrinder 额外 digit 参数与注释边界', () => {
  const c = `
#define CAP_X 1440
#define CAP_Y 840
void client_ui_task(void *pv) {
  // /* 这一行不是块注释开始
  Char_Draw(&s, "008", UI_Graph_ADD, 2, UI_Color_Yellow, 20, 17, 3, CAP_X, CAP_Y, "Cap Pct: %");
  /* 真正的块注释 */
  Rectangle_Draw(&r, "009", UI_Graph_ADD, 4, UI_Color_Cyan, 3, 240, 850, 335, 815);
}`;
  const p = RMU.importCProject(c, 'robogrinder.c');
  assert.strictEqual(p.frames.default.length, 2);
  const t = p.frames.default.find(f => f.type === 'text');
  assert.strictEqual(t.text, 'Cap Pct: %');
  assert.strictEqual(t.x, 1440);
  assert.strictEqual(t.y, 840);
  assert.strictEqual(t.cell, true);
  const r = p.frames.default.find(f => f.type === 'rect');
  assert.strictEqual(r.x, 240);
  assert.strictEqual(r.x2, 335);
});

test('cimport: C 坐标数组状态机生成几何状态', () => {
  const c = `
#define OFFX 240
#define OFFY 850
#define OFFX2 335
#define OFFY2 815
#define AIDX 340
#define AIDX2 435
#define LOCKX 440
#define LOCKX2 535
typedef struct { int ui_cv_sts; int box[4]; } UI;
UI ui;
void ui_coord_update(void) {
  if (flag == 0) {
    ui.ui_cv_sts = cvOFF;
    ui.box[0] = OFFX; ui.box[1] = OFFY; ui.box[2] = OFFX2; ui.box[3] = OFFY2;
  } else if (flag == 1) {
    ui.ui_cv_sts = cvAID;
    ui.box[0] = AIDX; ui.box[1] = OFFY; ui.box[2] = AIDX2; ui.box[3] = OFFY2;
  } else {
    ui.ui_cv_sts = cvLOCK;
    ui.box[0] = LOCKX; ui.box[1] = OFFY; ui.box[2] = LOCKX2; ui.box[3] = OFFY2;
  }
}
void client_ui_task(void *pv) {
  Rectangle_Draw(&r, "995", UI_Graph_ADD, 4, UI_Color_Cyan, 3, ui.box[0], ui.box[1], ui.box[2], ui.box[3]);
}`;
  const p = RMU.importCProject(c, 'geo.c');
  assert.strictEqual(p.cLogic.fields.length, 1);
  const f = p.cLogic.fields[0];
  assert.strictEqual(f.target, '995');
  assert.deepStrictEqual(f.options.map(o => o.label), ['OFF', 'AID', 'LOCK']);
  const fig = p.frames.default[0];
  assert.ok(fig.dyn && fig.dyn.geomMap, '未生成 geomMap');
  assert.deepStrictEqual([fig.x, fig.x2], [240, 335], '导入后未应用 C 初始状态坐标');
  assert.strictEqual(fig.dyn.signal.length <= 24, true);
  let out = RMU.Dynamic.apply(fig, p, 0);
  assert.deepStrictEqual([out.x, out.x2], [240, 335]);
  p.dynamic.overrides[fig.dyn.signal] = 2;
  out = RMU.Dynamic.apply(fig, p, 0);
  assert.deepStrictEqual([out.x, out.x2], [440, 535]);
  RMU.Dynamic.normalize(p.dynamic);
  assert.ok(p.dynamic.signals.some(s => s.id === fig.dyn.signal), '重载后信号丢失');
});

test('elf: ELF64 整帧提取', () => {
  const figs = [
    { name: 'L01', type: 'line', x: 10, y: 20, x2: 200, y2: 20, width: 3, color: 'main', layer: 0 },
    { name: 'T01', type: 'text', x: 100, y: 100, fontSize: 20, text: 'ELF UI', width: 2, color: 'white', layer: 1 },
  ];
  const bytes = RMU.concatFrames(RMU.frameToSerialFrames(figs, 1, 0));
  const p = RMU.importElf(makeElfFixture(Buffer.from(bytes), true), 'firmware.elf');
  assert.strictEqual(p.frames.default.length, 2);
  assert.strictEqual(p.frames.default[0].name, 'L01');
  assert.strictEqual(p.frames.default[0].type, 'line');
  const t = p.frames.default.find(f => f.type === 'text');
  assert.strictEqual(t.text, 'ELF UI');
  assert.ok(p._importInfo.fromElf);
  assert.ok(p._importInfo.framesFound >= 2);
  assert.ok(/整帧/.test(p._importInfo.mode));
});

test('elf: ELF32 整帧提取', () => {
  const figs = [{ name: 'R01', type: 'rect', x: 50, y: 60, x2: 150, y2: 120, width: 2, color: 'green', layer: 0 }];
  const bytes = RMU.concatFrames(RMU.frameToSerialFrames(figs, 1, 0));
  const p = RMU.importElf(makeElfFixture(Buffer.from(bytes), false), 'arm.axf');
  assert.strictEqual(p.frames.default.length, 1);
  assert.strictEqual(p.frames.default[0].name, 'R01');
  assert.strictEqual(p.frames.default[0].type, 'rect');
});

test('elf: 无帧头 payload 回退', () => {
  const figs = [{ name: 'P01', type: 'round', x: 300, y: 300, r: 25, width: 2, color: 'cyan', layer: 0 }];
  const frame = RMU.frameToSerialFrames(figs, 1, 0)[0];
  const len = frame[1] | (frame[2] << 8);
  const payload = Buffer.from(frame.subarray(7, 7 + len));
  const p = RMU.importElf(makeElfFixture(payload, true), 'payload.elf');
  assert.strictEqual(p.frames.default.length, 1);
  assert.strictEqual(p.frames.default[0].name, 'P01');
  assert.ok(p._importInfo.payloadsFound > 0);
});

test('elf: 15B 图形表启发式回退', () => {
  const figs = Array.from({ length: 6 }, (_, i) => ({
    name: 'G0' + (i + 1), type: 'rect', x: 10 + i * 110, y: 20, x2: 100 + i * 110, y2: 80, width: 2, color: 'white', layer: 0,
  }));
  const frame = RMU.frameToSerialFrames(figs, 1, 0)[0];
  const raw = Buffer.from(frame.subarray(13, 13 + 90));
  const p = RMU.importElf(makeElfFixture(raw, true), 'table.elf');
  assert.strictEqual(p.frames.default.length, 6);
  assert.ok(/启发式/.test(p._importInfo.mode));
});

test('elf: DWARF 初始化绘制优先于启发式', () => {
  const old = RMU.extractDwarfFigures;
  RMU.extractDwarfFigures = () => ({
    figs: [{ name: 'D01', type: 'line', x: 10, y: 20, x2: 300, y2: 20, width: 2, color: 'green', layer: 3 }],
    functionName: 'referee_my_ui_init', callCount: 1, warnings: [],
  });
  try {
    const p = RMU.importElf(makeElfFixture(Buffer.from([1, 2, 3, 4]), true), 'dwarf.elf');
    assert.strictEqual(p.frames.default.length, 1);
    assert.strictEqual(p.frames.default[0].name, 'D01');
    assert.ok(/DWARF/.test(p._importInfo.mode));
  } finally {
    if (old) RMU.extractDwarfFigures = old; else delete RMU.extractDwarfFigures;
  }
});

test('elf: DWARF 动态状态写入 C 状态面板', () => {
  const old = RMU.extractDwarfFigures;
  RMU.extractDwarfFigures = () => ({
    figs: [{ name: 'sd1', type: 'text', x: 240, y: 700, fontSize: 15, text: 'OFF [RMB]', width: 2, color: 'white', layer: 8 }],
    states: [{ key: 'elf_sd1', label: '摩擦轮 状态', target: 'sd1', options: [
      { value: 0, text: 'ON [RMB]', color: 'green' },
      { value: 1, text: 'OFF [RMB]', color: 'white' },
    ] }],
    functionName: 'ui_init', callCount: 1, warnings: [],
  });
  try {
    const p = RMU.importElf(makeElfFixture(Buffer.from([1, 2, 3, 4]), true), 'states.elf');
    assert.strictEqual(p.cLogic.fields.length, 1);
    assert.strictEqual(p.cLogic.fields[0].label, '摩擦轮 状态');
    const fig = p.frames.default[0];
    assert.ok(fig.dyn && fig.dyn.enabled);
    assert.ok(p.dynamic.signals.some(s => s.id === fig.dyn.signal));
  } finally {
    if (old) RMU.extractDwarfFigures = old; else delete RMU.extractDwarfFigures;
  }
});

test('elf: 非 ELF 文件明确报错', () => {
  assert.throws(() => RMU.importElf(new Uint8Array([1, 2, 3, 4]), 'bad.elf'), /ELF/);
});

test('serial: 录制 0x0301 原始字节', () => {
  const session = new window.SerialSession({});
  session.startRecord();
  session.feed(Uint8Array.of(0xA5, 1, 2));
  session.feed(Uint8Array.of(3, 4));
  assert.strictEqual(session.recordCount, 5);
  assert.deepStrictEqual([...session.recordData()], [0xA5, 1, 2, 3, 4]);
  const out = session.stopRecord();
  assert.deepStrictEqual([...out], [0xA5, 1, 2, 3, 4]);
  assert.strictEqual(session.recording, false);
});

test('serial: 时间戳捕获 JSON', () => {
  const session = new window.SerialSession({});
  session.startRecord();
  session.feed(Uint8Array.of(0xA5, 1, 2));
  session.feed(Uint8Array.of(3, 4));
  const cap = session.captureJson();
  assert.strictEqual(cap.kind, 'rmui-capture');
  assert.strictEqual(cap.events.length, 2);
  assert.strictEqual(cap.bytes, 5);
  assert.ok(cap.duration >= 0);
  assert.ok(cap.events.every(e => typeof e.b64 === 'string' && e.b64.length > 0));
  session.stopRecord();
});

test('shared: 组件分类写入/读取与非法分类回退', () => {
  assert.ok(RMU.COMPONENT_CATEGORIES.includes('指示灯组'));
  assert.ok(RMU.COMPONENT_CATEGORIES.includes('战队预设'));
  assert.strictEqual(RMU.normalizeComponentCategory('指示灯组'), '指示灯组');
  assert.strictEqual(RMU.normalizeComponentCategory('不存在的分类'), '');
  const comp = RMU.buildComponentFile('分类测试', [
    { type: 'round', x: 10, y: 10, r: 4, width: 2, color: 'green', layer: 0 },
  ], { category: '指示灯组', team: 'CR', source: '测试' });
  assert.strictEqual(comp.category, '指示灯组');
  assert.strictEqual(RMU.parseComponent(comp).category, '指示灯组');
  const fallback = RMU.buildComponentFile('无分类', [
    { type: 'round', x: 10, y: 10, r: 4, width: 2, color: 'green', layer: 0 },
  ], {});
  assert.strictEqual(fallback.category, '趣味组件');
});

test('transform: 90° 旋转矩形保持矩形并交换宽高', () => {
  const T = window.RMTransform;
  const f = { name: 'R01', type: 'rect', x: 100, y: 100, x2: 200, y2: 150, width: 2, color: 'yellow', layer: 0 };
  const r = T.rotate([f], 90);
  assert.strictEqual(r.figs.length, 1);
  assert.strictEqual(r.figs[0].type, 'rect');
  assert.strictEqual(r.figs[0].x2 - r.figs[0].x, 50);
  assert.strictEqual(r.figs[0].y2 - r.figs[0].y, 100);
  assert.deepStrictEqual([f.x, f.y, f.x2, f.y2], [100, 100, 200, 150]);
});

test('transform: 矩形任意角旋转烘焙为 4 条同组线', () => {
  const T = window.RMTransform;
  const f = { name: 'R01', type: 'rect', x: 100, y: 100, x2: 200, y2: 150, width: 2, color: 'yellow', layer: 0 };
  const names = ['A01', 'A02', 'A03', 'A04'];
  const r = T.rotate([f], 45, { nameFor: () => names.shift() });
  assert.strictEqual(r.figs.length, 4);
  assert.ok(r.figs.every(x => x.type === 'line'));
  assert.strictEqual(new Set(r.figs.map(x => x._group)).size, 1);
  assert.ok(r.warnings.some(w => w.includes('4 条线')));
});

test('transform: 非等比缩放正圆变椭圆', () => {
  const T = window.RMTransform;
  const f = { name: 'C01', type: 'round', x: 100, y: 100, r: 20, width: 2, color: 'green', layer: 0 };
  const r = T.scale([f], 2, 1, { x: 0, y: 0 });
  assert.strictEqual(r.figs[0].type, 'ellipse');
  assert.strictEqual(r.figs[0].rx, 40);
  assert.strictEqual(r.figs[0].ry, 20);
  assert.strictEqual(r.figs[0].width, 2);
});

test('transform: 翻转圆弧角度与文字告警', () => {
  const T = window.RMTransform;
  const a = { name: 'A01', type: 'arc', x: 100, y: 100, rx: 30, ry: 30, a0: 0, a1: 90, width: 2, color: 'cyan', layer: 0 };
  const r = T.flip([a], 'h');
  assert.strictEqual(r.figs[0].a0, 270);
  assert.strictEqual(r.figs[0].a1, 0);
  const t = { name: 'T01', type: 'text', x: 10, y: 20, fontSize: 20, text: 'HEAT', width: 2, color: 'white', layer: 0 };
  const r2 = T.rotate([t], 90);
  assert.ok(r2.warnings.some(w => w.includes('字符')));
  assert.strictEqual(r2.figs[0].type, 'text');
});

test('codegen: 动态信号生成实机注入函数与数值 setter', () => {
  const p = RMU.emptyProject();
  p.frames.default = [
    { name: 'A01', type: 'rect', x: 100, y: 100, x2: 300, y2: 120, width: 2, color: 'cyan', layer: 0,
      dyn: { enabled: true, signal: 'heat', effect: 'x2', min: 300, max: 900 } },
    { name: 'A02', type: 'int', x: 320, y: 100, fontSize: 20, value: 0, width: 2, color: 'white', layer: 0,
      dyn: { enabled: true, signal: 'heat', effect: 'text', min: 0, max: 100, decimals: 0 } },
  ];
  p.dynamic = { signals: [{ id: 'heat', name: '热量', min: 0, max: 100, period: 4, wave: 'sine', steps: [0, 100], unit: '%' }] };
  const r = RMU.generateC(p, { mode: 'mixed' });
  assert.ok(r.ok);
  assert.ok(r.files['rm_ui.h'].includes('rm_ui_default_signal_heat(float value)'));
  assert.ok(r.files['rm_ui.h'].includes('rm_ui_int_set(rm_ui_figure_t *f, int32_t value)'));
  assert.ok(r.files['rm_ui.c'].includes('void rm_ui_default_signal_heat_norm(uint16_t n1000)'));
  assert.ok(r.files['rm_ui.c'].includes('rm_ui_default_A01.detail_d ='));
  assert.ok(r.files['rm_ui.c'].includes('rm_ui_int_set(&rm_ui_default_A02'));
});

test('bin: 导出帧数与串口帧一致', () => {
  const p = RMU.emptyProject();
  p.frames.default = fixtures.map(f => Object.assign({}, f));
  const frames = RMU.frameToSerialFrames(fixtures, 1, 0);
  assert.strictEqual(RMU.exportBin(p).length, RMU.concatFrames(frames).length);
});

for (const r of out) console.log((r.ok ? 'PASS ' : 'FAIL ') + r.name + (r.ok ? '' : ' :: ' + r.error));
const failed = out.filter(r => !r.ok);
console.log(`\n${out.length - failed.length}/${out.length} passed`);
process.exit(failed.length ? 1 : 0);
