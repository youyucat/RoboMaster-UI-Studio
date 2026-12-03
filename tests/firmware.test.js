'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

global.window = {};
require('../js/protocol.js');
require('../js/transform.js');
require('../js/dynamic.js');
require('../js/firmware-assets.js');
require('../js/firmware.js');
const RMU = window.RMU;
assert.equal(typeof RMU.generateFirmware, 'function', 'firmware export must supply a runtime that retries a rejected packet');

const project = RMU.emptyProject();
project.dynamic = { signals: [
  { id: 'power', min: 0, max: 100, unit: 'W' },
  { id: 'active', min: 0, max: 1, wave: 'step', steps: [0, 1] },
] };
project.frames.default = [
  { name: 'PWR', type: 'int', x: 100, y: 300, width: 2, fontSize: 20, value: 0, color: 'white', layer: 1,
    dyn: { enabled: true, signal: 'power', effect: 'text' } },
  { name: 'LMP', type: 'text', x: 160, y: 300, width: 2, fontSize: 20, text: 'OFF', padTo: 4, color: 'white', layer: 1,
    dyn: { enabled: true, signal: 'active', effect: 'state', textMap: { 0: 'OFF', 1: 'ON' }, colorMap: { 0: 'white', 1: 'green' } } },
];

const harness = String.raw`
#include "rm_ui_layout.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

struct capture {
    unsigned calls;
    unsigned reject;
    uint16_t id;
    uint8_t bytes[120];
    size_t size;
};

static rm_ui_tx_result_t send_payload(void *context, uint16_t id, const uint8_t *data, size_t size)
{
    struct capture *capture = context;
    capture->calls++;
    if (capture->reject) {
        capture->reject--;
        return RM_UI_TX_BUSY;
    }
    capture->id = id;
    memcpy(capture->bytes, data, size);
    capture->size = size;
    return RM_UI_TX_ACCEPTED;
}

static rm_ui_tx_result_t send_raw(void *context, const uint8_t *data, size_t size)
{
    return send_payload(context, 0, data, size);
}

int main(void)
{
    rm_ui_runtime_t ui;
    rm_ui_slot_t slots[RM_UI_LAYOUT_SLOT_COUNT];
    struct capture capture = {0};
    const rm_ui_port_t port = { &capture, send_payload, NULL };
    assert(rm_ui_runtime_init(&ui, &rm_ui_layout, slots, RM_UI_LAYOUT_SLOT_COUNT, port));
    assert(rm_ui_runtime_connect(&ui, 103, true));
    assert(rm_ui_runtime_set_signal(&ui, RM_UI_SIGNAL_POWER, 25.f));
    assert(rm_ui_runtime_set_signal(&ui, RM_UI_SIGNAL_ACTIVE, 1.f));

    capture.reject = 1;
    assert(rm_ui_runtime_step(&ui, 100) == RM_UI_STEP_BUSY);
    assert(rm_ui_runtime_step(&ui, 101) == RM_UI_STEP_IDLE);
    assert(rm_ui_runtime_set_signal(&ui, RM_UI_SIGNAL_POWER, 48.f));
    assert(rm_ui_runtime_step(&ui, 134) == RM_UI_STEP_SENT);
    assert(capture.id == 0x0101 && capture.size == 15);
    assert((capture.bytes[3] & 7) == 1 && capture.bytes[11] == 48);
    assert(rm_ui_runtime_step(&ui, 168) == RM_UI_STEP_SENT);
    assert(capture.id == 0x0110 && capture.size == 45);
    assert(((capture.bytes[4] >> 2) & 15) == 2 && memcmp(capture.bytes + 15, "ON  ", 4) == 0);

    assert(rm_ui_runtime_set_signal(&ui, RM_UI_SIGNAL_POWER, 81.f));
    assert(rm_ui_runtime_set_signal(&ui, RM_UI_SIGNAL_ACTIVE, 0.f));
    assert(rm_ui_runtime_step(&ui, 202) == RM_UI_STEP_SENT);
    assert((capture.bytes[3] & 7) == 3);
    assert(rm_ui_runtime_set_signal(&ui, RM_UI_SIGNAL_POWER, 82.f));
    assert(rm_ui_runtime_step(&ui, 236) == RM_UI_STEP_SENT);
    assert((capture.bytes[3] & 7) == 1 && capture.bytes[11] == 82);

    rm_ui_runtime_disconnect(&ui);
    assert(rm_ui_runtime_step(&ui, 270) == RM_UI_STEP_IDLE);
    assert(rm_ui_runtime_connect(&ui, 103, true));
    assert(rm_ui_runtime_step(&ui, 270) == RM_UI_STEP_SENT);
    assert((capture.bytes[3] & 7) == 1 && capture.bytes[11] == 82);

    const rm_ui_port_t raw = { &capture, NULL, send_raw };
    assert(rm_ui_runtime_init(&ui, &rm_ui_layout, slots, RM_UI_LAYOUT_SLOT_COUNT, raw));
    assert(rm_ui_runtime_connect(&ui, 103, true));
    capture.reject = 1;
    assert(rm_ui_runtime_step(&ui, UINT32_MAX - 15) == RM_UI_STEP_BUSY);
    assert(rm_ui_runtime_step(&ui, 0) == RM_UI_STEP_IDLE);
    assert(rm_ui_runtime_step(&ui, 18) == RM_UI_STEP_SENT);
    assert(capture.size == 30 && capture.bytes[0] == 0xa5 && capture.bytes[3] == 0);
    assert(capture.bytes[5] == 1 && capture.bytes[6] == 3 && capture.bytes[9] == 103);
    assert(capture.bytes[11] == 103 && capture.bytes[12] == 1);
    for (size_t i = 0; i < capture.size; i++) printf("%02x", capture.bytes[i]);
    puts("");
    return 0;
}
`;

const generated = RMU.generateFirmware(project, { backend: 'payload' });
assert.equal(generated.ok, true, JSON.stringify(generated.diagnostics));
assert.deepEqual(generated.manifest.signals.map(signal => signal.id), ['power', 'active']);
const canonical = path.join(__dirname, '../firmware');
for (const name of ['rm_ui_runtime.h', 'rm_ui_runtime.c']) {
  const source = fs.readFileSync(path.join(canonical, name), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(generated.files[name], source, name + ' offline copy must match the canonical runtime');
}
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-ui-firmware-'));
try {
  for (const [name, source] of Object.entries(generated.files)) fs.writeFileSync(path.join(temp, name), source);
  for (const backend of ['payload', 'raw']) {
    const readme = RMU.generateFirmware(project, { backend }).files['README.md'];
    const example = readme.match(/```c\n([\s\S]+?)\n```/)?.[1];
    assert.ok(example, 'missing C integration example for ' + backend);
    fs.writeFileSync(path.join(temp, 'integration.c'), example);
    const check = spawnSync(process.env.CC || 'gcc', [
      '-std=c11', '-Wall', '-Wextra', '-Werror', '-pedantic', '-fsyntax-only', 'integration.c',
    ], { cwd: temp, encoding: 'utf8' });
    assert.equal(check.status, 0, (check.error || '') + (check.stderr || ''));
  }
  fs.writeFileSync(path.join(temp, 'harness.c'), harness);
  const executable = path.join(temp, process.platform === 'win32' ? 'test.exe' : 'test');
  const build = spawnSync(process.env.CC || 'gcc', [
    '-std=c11', '-Wall', '-Wextra', '-Werror', '-pedantic',
    'rm_ui_runtime.c', 'rm_ui_layout.c', 'harness.c', '-o', executable,
  ], { cwd: temp, encoding: 'utf8' });
  assert.equal(build.status, 0, (build.error || '') + (build.stderr || ''));
  const run = spawnSync(executable, [], { cwd: temp, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const expected = RMU.buildFrame(RMU.buildFigurePayload([RMU.encodeFigure(project.frames.default[0])]), 103, 0);
  assert.deepEqual(Buffer.from(run.stdout.trim(), 'hex'), Buffer.from(expected));
  console.log('PASS firmware: busy retry, coalescing, paced replace, reconnect, raw protocol and C integration examples');
} finally {
  for (const name of fs.readdirSync(temp)) fs.unlinkSync(path.join(temp, name));
  fs.rmdirSync(temp);
}

