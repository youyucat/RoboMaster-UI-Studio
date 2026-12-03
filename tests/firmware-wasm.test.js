'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

global.window = {};
for (const file of ['protocol', 'transform', 'dynamic', 'serial', 'fwsim', 'firmware-assets',
  'firmware', 'firmware-wasm', 'firmware-preview']) require('../js/' + file + '.js');

const RMU = window.RMU;
assert.equal(typeof RMU.WasmPreview?.createSession, 'function', 'deployment preview must use the compiled firmware runtime');
const project = RMU.emptyProject();
project.robotId = 103;
project.dynamic = { signals: [
  { id: 'power', min: 0, max: 100 },
  { id: 'active', min: 0, max: 1, wave: 'step', steps: [0, 1] },
] };
const labels = { x: 150, y: 280, width: 2, fontSize: 20, color: 'white', layer: 1 };
const head = Array.from({ length: 6 }, (_, i) => 'G0' + (i + 1));
const tail = ['T01', 'T02', 'T03'];
const line = (name, i) => ({ ...labels, name, type: 'line', x2: 160 + i, y2: 290 });
project.frames.default = [
  { ...labels, name: 'PWR', type: 'int', value: 0, dyn: { enabled: true, signal: 'power', effect: 'text' } },
  ...head.map(line),
  { ...labels, name: 'LMP', type: 'text', text: 'OFF', padTo: 4, y: 320,
    dyn: { enabled: true, signal: 'active', effect: 'state', textMap: { 0: 'OFF', 1: 'ON' }, colorMap: { 0: 'white', 1: 'green' } } },
  { ...labels, name: 'LAB', type: 'text', text: 'READY', padTo: 4, y: 380 },
  ...tail.map(line),
];
const sampleSignals = t => ({
  power: t < 68 ? 15 : t < 136 ? 80 : t < 510 ? 82 : t < 544 ? 83 : 84,
  active: Number(t >= 68),
});
const sim = RMU.WasmPreview.createSession(project, {
  sampleSignals, transmit: ({ t }) => t === 34 || t === 510 ? 1 : 0,
});
sim.boot();
sim.advance(170);
sim.reconnect();
sim.advance(102);

assert.equal(sim.packets[0].figs[0].name, 'PWR');
assert.equal(sim.packets.some(packet => packet.t === 34), false);
assert.equal(sim.figures.find(figure => figure.name === 'PWR').value, 82);
assert.equal(sim.figures.find(figure => figure.name === 'LMP').text, 'ON  ');
assert.equal(sim.figures.find(figure => figure.name === 'LMP').color, 'green');
sim.advance(34);
assert.equal(sim.figures.find(figure => figure.name === 'LAB').text, 'READ');

sim.stream.reset(sim.clock);
assert.equal(sim.figures.length, 0);
sim.advance(1768);
assert.equal(sim.packets.some(packet => packet.t === 510), false);
const recovered = sim.packets.find(packet => packet.t === 544);
assert.equal(recovered?.op, 'add', 'A busy refresh retries the same name after the pacing interval');
assert.deepEqual(recovered.figs.map(figure => figure.name), ['PWR', ...head], 'Seven adjacent graphics share the retry packet');
const namesAt = t => sim.packets.find(packet => packet.t === t)?.figs.map(figure => figure.name);
assert.deepEqual(namesAt(850), ['LMP']);
assert.deepEqual(namesAt(1156), ['LAB']);
assert.deepEqual(namesAt(1462), [...tail, 'PWR', ...head.slice(0, 3)], 'The cursor wraps in order within a graphics run');
assert.deepEqual(namesAt(1768), head.slice(3, 5), 'Three graphics are split into 2 + 1 before the next text');
assert.deepEqual(namesAt(2074), head.slice(5));
assert.equal(sim.figures.length, project.frames.default.length);
assert.equal(recovered.frames[0][24], 84);
assert.equal(sim.packets.find(packet => packet.t === 578)?.op, 'del', 'A refresh preserves dirty state for clients that ignore duplicate ADD');
assert.equal(sim.figures.find(figure => figure.name === 'PWR').value, 84);
assert.equal(sim.figures.find(figure => figure.name === 'LMP').text, 'ON  ');
assert.equal(sim.figures.find(figure => figure.name === 'LAB').text, 'READ');

const harness = [
  '#include \"rm_ui_layout.h\"',
  '#include <stdio.h>',
  'static uint32_t tick;',
  'static rm_ui_tx_result_t send(void *context, const uint8_t *raw, size_t len) {',
  '    (void)context;',
  '    if (tick == 34 || tick == 510) return RM_UI_TX_BUSY;',
  '    printf(\"%u:\", (unsigned)tick);',
  '    for (size_t i = 0; i < len; i++) printf(\"%02x\", (unsigned)raw[i]);',
  '    puts(\"\");',
  '    return RM_UI_TX_ACCEPTED;',
  '}',
  'int main(void) {',
  '    rm_ui_runtime_t ui;',
  '    rm_ui_slot_t slots[RM_UI_LAYOUT_SLOT_COUNT];',
  '    const rm_ui_port_t port = { .raw = send };',
  '    if (!rm_ui_runtime_init(&ui, &rm_ui_layout, slots, RM_UI_LAYOUT_SLOT_COUNT, port) ||',
  '        !rm_ui_runtime_connect(&ui, 103, true)) return 1;',
  '    for (tick = 0; tick <= 2074; tick += 34) {',
  '        if (tick == 204 && !rm_ui_runtime_connect(&ui, 103, true)) return 2;',
  '        rm_ui_runtime_set_signal(&ui, RM_UI_SIGNAL_POWER,',
'            tick < 68 ? 15 : tick < 136 ? 80 : tick < 510 ? 82 : tick < 544 ? 83 : 84);',
  '        rm_ui_runtime_set_signal(&ui, RM_UI_SIGNAL_ACTIVE, tick >= 68);',
  '        rm_ui_runtime_step(&ui, tick);',
  '    }',
  '    return 0;',
  '}',
].join('\n');

const generated = RMU.generateFirmware(project, { backend: 'raw' });
assert.equal(generated.ok, true, JSON.stringify(generated.diagnostics));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'rmui-wasm-parity-'));
try {
  for (const [name, source] of Object.entries(generated.files)) fs.writeFileSync(path.join(scratch, name), source);
  fs.writeFileSync(path.join(scratch, 'harness.c'), harness);
  const exe = path.join(scratch, process.platform === 'win32' ? 'test.exe' : 'test');
  const compile = spawnSync(process.env.CC || 'gcc', [
    '-std=c11', '-Wall', '-Wextra', '-Werror', '-pedantic',
    'rm_ui_runtime.c', 'rm_ui_layout.c', 'harness.c', '-o', exe,
  ], { cwd: scratch, encoding: 'utf8' });
  assert.equal(compile.status, 0, String(compile.error || compile.stderr));
  const native = spawnSync(exe, [], { cwd: scratch, encoding: 'utf8' });
  assert.equal(native.status, 0, native.stderr);
  const browser = sim.packets.map(packet => String(packet.t) + ':' + Buffer.from(packet.frames[0]).toString('hex'));
  assert.deepEqual(browser, native.stdout.trim().split(/\r?\n/));
  console.log('PASS WASM: ' + browser.length + ' byte-for-byte native C frames including busy, binding, replacement, reconnect and batched silent client reset');
} finally {
  for (const file of fs.readdirSync(scratch)) fs.unlinkSync(path.join(scratch, file));
  fs.rmdirSync(scratch);
}

