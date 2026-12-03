'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const studio = path.resolve(__dirname, '..');
const cli = path.join(studio, 'tools', 'generate-firmware.js');
const generatorScripts = ['protocol.js', 'font.js', 'transform.js', 'dynamic.js', 'firmware-assets.js', 'firmware.js'];
global.window = {};
for (const name of generatorScripts) require(path.join(studio, 'js', name));
const { RMU } = window;

function makeProject() {
  const project = RMU.emptyProject();
  project.cur = '驾驶 HUD';
  project.frames.default = [{ name: 'OLD', type: 'line', x: 20, y: 30, x2: 120, y2: 130,
    width: 2, layer: 0, color: 'cyan' }];
  project.frames[project.cur] = window.RMTransform.editableRotate([{
    name: 'BOX', type: 'rect', x: 250, y: 320, x2: 330, y2: 400, width: 2, layer: 1, color: 'white',
  }], 45);
  project.frames[project.cur].push({ name: 'PWR', type: 'text', x: 200, y: 300, width: 2, fontSize: 20,
    layer: 0, color: 'green', text: 'OFF', padTo: 4,
    dyn: { enabled: true, signal: 'power', effect: 'text', textMap: { 0: 'OFF', 1: 'ON' } } });
  project.dynamic = { signals: [{ id: 'power', min: 0, max: 1, wave: 'step', steps: [0, 1] }] };
  return project;
}

function temporaryDirectory(t) {
  const tempRoot = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(tempRoot, 'rm-ui export '));
  t.after(() => {
    const resolved = fs.realpathSync(dir);
    assert.equal(path.dirname(resolved), tempRoot);
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  return dir;
}

function checkStatus(result) {
  assert.equal(result.status, 0, [result.error, result.stdout, result.stderr].filter(Boolean).join('\n'));
}

test('firmware CLI emits the exact Studio ZIP files for default and explicit export options', t => {
  const dir = temporaryDirectory(t);
  const project = makeProject();
  const design = path.join(dir, 'ui design.json');
  fs.writeFileSync(design, JSON.stringify(project));

  for (const [options, args] of [
    [{}, []],
    [{ frame: 'default', backend: 'raw' }, ['--frame', 'default', '--backend', 'raw']],
  ]) {
    const target = path.join(dir, options.backend || 'payload');
    const result = spawnSync(process.execPath, [cli, design, '--output', target, ...args], { encoding: 'utf8' });
    checkStatus(result);

    const generated = RMU.generateFirmware(project, options);
    assert.equal(generated.ok, true, JSON.stringify(generated.diagnostics));
    assert.deepEqual(fs.readdirSync(target).sort(), Object.keys(generated.files).sort());
    for (const [name, content] of Object.entries(generated.files)) {
      assert.deepEqual(fs.readFileSync(path.join(target, name)), Buffer.from(content), name);
    }
  }
});

test('firmware CLI rejects invalid input without changing a prior export', t => {
  const dir = temporaryDirectory(t);
  const design = path.join(dir, 'project.json');
  const target = path.join(dir, 'output');
  const project = makeProject();
  const exportProject = args => spawnSync(process.execPath, [cli, design, '--output', target, ...args], { encoding: 'utf8' });

  fs.writeFileSync(design, '{');
  const malformed = exportProject([]);
  assert.equal(malformed.status, 1);
  assert.match(malformed.stderr, /JSON/);
  assert.equal(fs.existsSync(target), false);

  fs.writeFileSync(design, JSON.stringify({ version: 2, graphics: [] }));
  const foreign = exportProject([]);
  assert.equal(foreign.status, 1);
  assert.match(foreign.stderr, /frames/);
  assert.equal(fs.existsSync(target), false);

  fs.writeFileSync(design, JSON.stringify(project));
  checkStatus(exportProject([]));
  const originalFiles = Object.fromEntries(fs.readdirSync(target).map(name => [name, fs.readFileSync(path.join(target, name))]));
  const badFrame = exportProject(['--frame', 'missing']);
  assert.equal(badFrame.status, 1);
  assert.match(badFrame.stderr, /missing/);

  const badBackend = exportProject(['--backend', 'other']);
  assert.equal(badBackend.status, 1);
  assert.match(badBackend.stderr, /payload.*raw/);

  project.frames[project.cur].at(-1).dyn.signal = 'missing signal';
  fs.writeFileSync(design, JSON.stringify(project));
  const badBinding = exportProject([]);
  assert.equal(badBinding.status, 1);
  assert.match(badBinding.stderr, /missing signal/);

  assert.deepEqual(fs.readdirSync(target).sort(), Object.keys(originalFiles).sort());
  for (const [name, content] of Object.entries(originalFiles)) {
    assert.deepEqual(fs.readFileSync(path.join(target, name)), content);
  }
});

test('firmware CLI preserves a project whose filename collides with a generated file', t => {
  const dir = temporaryDirectory(t);
  const design = path.join(dir, 'rm_ui_manifest.json');
  const source = JSON.stringify(makeProject());
  fs.writeFileSync(design, source);

  const result = spawnSync(process.execPath, [cli, design, '--output', dir], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /overwrite the project/);
  assert.deepEqual(fs.readdirSync(dir), ['rm_ui_manifest.json']);
  assert.equal(fs.readFileSync(design, 'utf8'), source);
});

const cmakeGenerator = process.env.RM_UI_TEST_CMAKE_GENERATOR || 'Ninja';
const hasCMake = spawnSync('cmake', ['--version'], { stdio: 'ignore' }).status === 0;
const hasGenerator = cmakeGenerator !== 'Ninja' || spawnSync('ninja', ['--version'], { stdio: 'ignore' }).status === 0;

test('firmware CMake helper builds a linked C11 host and regenerates on input changes', { skip: !hasCMake || !hasGenerator }, t => {
  const dir = temporaryDirectory(t);
  const studioCopy = path.join(dir, 'Studio checkout');
  fs.mkdirSync(path.join(studioCopy, 'tools'), { recursive: true });
  fs.mkdirSync(path.join(studioCopy, 'js'));
  for (const name of ['generate-firmware.js', 'RMUI.cmake']) {
    fs.copyFileSync(path.join(studio, 'tools', name), path.join(studioCopy, 'tools', name));
  }
  for (const name of generatorScripts) {
    fs.copyFileSync(path.join(studio, 'js', name), path.join(studioCopy, 'js', name));
  }

  const project = makeProject();
  const design = path.join(dir, '步兵 HUD.json');
  fs.writeFileSync(design, JSON.stringify(project));
  const buildSpecPath = path.join(dir, 'CMakeLists.txt');
  const buildSpec = [
    'cmake_minimum_required(VERSION 3.17)',
    'project(rm_ui_test C)',
    'include("${CMAKE_CURRENT_SOURCE_DIR}/Studio checkout/tools/RMUI.cmake")',
    'rm_ui_add_firmware(robot_ui PROJECT "步兵 HUD.json" FRAME default BACKEND raw)',
    'add_executable(ui_host main.c)',
    'target_link_libraries(ui_host PRIVATE robot_ui)',
    '',
  ].join('\n');
  fs.writeFileSync(buildSpecPath, buildSpec);
  fs.writeFileSync(path.join(dir, 'main.c'), [
    '#include "rm_ui_layout.h"',
    'int main(void) {',
    '    rm_ui_runtime_t runtime;',
    '    rm_ui_slot_t slots[RM_UI_LAYOUT_SLOT_COUNT];',
    '    rm_ui_port_t port = {0};',
    '    (void)rm_ui_runtime_init(&runtime, &rm_ui_layout, slots, RM_UI_LAYOUT_SLOT_COUNT, port);',
    '    return rm_ui_layout.object_count == 1 ? 0 : 1;',
    '}',
    '',
  ].join('\n'));

  const buildDir = path.join(dir, 'out of tree');
  const output = path.join(buildDir, 'rm-ui', 'robot_ui');
  const manifest = () => JSON.parse(fs.readFileSync(path.join(output, 'rm_ui_manifest.json'), 'utf8'));
  const cmake = (...args) => {
    const result = spawnSync('cmake', args, { cwd: dir, encoding: 'utf8' });
    checkStatus(result);
    return result.stdout;
  };

  cmake('-S', dir, '-B', buildDir, '-G', cmakeGenerator);
  cmake('--build', buildDir, '--target', 'ui_host');
  const executable = path.join(buildDir, process.platform === 'win32' ? 'ui_host.exe' : 'ui_host');
  checkStatus(spawnSync(executable, [], { encoding: 'utf8' }));
  assert.equal(manifest().backend, 'raw');
  assert.equal(manifest().frame, 'default');
  assert.equal(manifest().objects[0].name, 'OLD');
  assert.doesNotMatch(cmake('--build', buildDir, '--target', 'robot_ui_generate'), /Generating RoboMaster UI firmware/);

  project.frames.default[0].name = 'NEW';
  fs.writeFileSync(design, JSON.stringify(project));
  cmake('--build', buildDir, '--target', 'ui_host');
  assert.equal(manifest().objects[0].name, 'NEW');

  const generator = path.join(studioCopy, 'js', 'firmware.js');
  const source = fs.readFileSync(generator, 'utf8').replace('Generated by RoboMaster UI Studio.', 'Generated by the CMake test.');
  fs.writeFileSync(generator, source);
  cmake('--build', buildDir, '--target', 'robot_ui_generate');
  assert.match(fs.readFileSync(path.join(output, 'rm_ui_layout.c'), 'utf8'), /Generated by the CMake test/);

  fs.unlinkSync(path.join(output, 'rm_ui_layout.h'));
  cmake('--build', buildDir, '--target', 'ui_host');
  assert.equal(fs.existsSync(path.join(output, 'rm_ui_layout.h')), true);

  fs.writeFileSync(buildSpecPath, buildSpec.replace(' FRAME default BACKEND raw', ' FRAME "驾驶 HUD"'));
  cmake('--build', buildDir, '--target', 'robot_ui_generate');
  assert.equal(manifest().backend, 'payload');
  assert.equal(manifest().frame, project.cur);
});
