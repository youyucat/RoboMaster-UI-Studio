/* Build a portable C export from one editable frame without changing the project. */
'use strict';
(function() {
const RMU = window.RMU;
const fields = ['x', 'y', 'x2', 'y2', 'r', 'rx', 'ry', 'a0', 'a1', 'width', 'fontSize'];
const effects = ['RM_UI_X', 'RM_UI_Y', 'RM_UI_X2', 'RM_UI_Y2', 'RM_UI_RADIUS', 'RM_UI_RX',
  'RM_UI_RY', 'RM_UI_A0', 'RM_UI_A1', 'RM_UI_WIDTH', 'RM_UI_FONT'];
const semanticEffects = new Map([['text', 'RM_UI_TEXT'], ['state', 'RM_UI_STATE'], ['color', 'RM_UI_COLOR']]);
const geometry = {
  line: ['x2', 'y2'], rect: ['x2', 'y2'], round: ['r'], ellipse: ['rx', 'ry'],
  arc: ['rx', 'ry', 'a0', 'a1'], text: ['fontSize'], int: ['fontSize'], float: ['fontSize'],
};
const bounds = { r: 1023, width: 1023, fontSize: 511 };
const intervalMs = 34;
const refreshIntervalMs = 300;

const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const number = (v, fallback) => Number.isFinite(Number(v)) ? Number(v) : fallback;
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const integer = (v, min, max) => Math.round(clamp(number(v, min), min, max));
const clampGeometry = (field, value) => field === 'a0' || field === 'a1'
  ? ((Math.round(value) % 360) + 360) % 360
  : integer(value, field === 'fontSize' || field === 'width' ? 1 : 0, bounds[field] || 2047);
const canSet = (type, field) => ['x', 'y', 'width'].includes(field) || (own(geometry, type) && geometry[type].includes(field));
const isNumber = type => type === 'int' || type === 'float';
const cFloat = value => {
  const text = String(Math.fround(value));
  return (/[.eE]/.test(text) ? text : text + '.0') + 'f';
};
const cString = value => '"' + RMU.textBytes(value).map(byte => byte < 32 || byte === 34 || byte === 63 || byte === 92
  ? '\\' + byte.toString(8).padStart(3, '0')
  : String.fromCharCode(byte)).join('') + '"';
const bytes = data => Array.from(data, b => '0x' + b.toString(16).padStart(2, '0')).join(', ');
const symbol = id => String(id).toUpperCase().replace(/[^A-Z0-9_]/g, '_') || 'UNNAMED';

function colorIndex(value) {
  let key = String(value || '');
  if (key.startsWith('#')) key = RMU.nearestProtoColor(...RMU.hexToRgb(key));
  if (key === 'red' || key === 'blue') key = 'main';
  return own(RMU.COLOR_INDEX, key) ? RMU.COLOR_INDEX[key] : 0;
}

function uniqueSymbols(items, prefix, key) {
  const used = new Set();
  return items.map(item => {
    const base = prefix + symbol(key(item));
    let name = base;
    for (let suffix = 2; used.has(name); suffix++) name = base + '_' + suffix;
    used.add(name);
    return name;
  });
}

function stateKeys(map) {
  return Object.keys(map || {}).filter(key => /^(0|-?[1-9]\d*)$/.test(key)
    && Number(key) >= -2147483648 && Number(key) <= 2147483647);
}

function stateTable(figure, binding, report) {
  const { effect, colorMap, geomMap, textMap } = binding;
  const geometryByState = effect === 'state' ? geomMap : null;
  const colorByState = ['state', 'text', 'color'].includes(effect) ? colorMap : null;
  const textByState = effect === 'text' || (effect === 'state' && figure.type === 'text') ? textMap : null;
  const maps = [geometryByState, colorByState, textByState];
  for (const map of maps) {
    if (Object.keys(map || {}).length !== stateKeys(map).length)
      report('error', '状态映射键必须是 32 位十进制整数');
  }
  const keys = [...new Set(maps.flatMap(stateKeys))].map(Number).sort((a, b) => a - b);
  return keys.map(key => {
    const patch = geometryByState && geometryByState[key];
    const positions = fields.map(field => {
      if (!patch || !own(patch, field)) return null;
      if (!canSet(figure.type, field)) {
        report('error', '状态几何字段不适用于此图元 (' + field + ')');
        return null;
      }
      return clampGeometry(field, patch[field]);
    });
    const mask = positions.reduce((sum, value, index) => value === null ? sum : sum | (1 << index), 0);
    const text = textByState && typeof textByState[key] === 'string' ? textByState[key] : null;
    const color = colorByState && typeof colorByState[key] === 'string' ? colorIndex(colorByState[key]) : null;
    if (text !== null && text.length > (figure.padTo || RMU.LIMITS.textMax))
      report('warn', '状态文本将在导出时按字符宽度截断');
    if (text !== null && /[^\x20-\x7e]/.test(text))
      report('warn', '状态文本中的非 ASCII 字符将替换为 ?');
    return { key, mask, positions, text, color };
  });
}

function countPackets(graphics) {
  return Math.floor(graphics / 7) + [0, 1, 1, 2, 2, 1, 2][graphics % 7];
}

function firmwarePlan(project, options) {
  const opts = options || {};
  const frames = project && project.frames;
  const frame = opts.frame ?? (project && project.cur) ?? Object.keys(frames || {})[0] ?? '';
  const diagnostics = [];
  const report = (level, message, name = '') => diagnostics.push({ level, message, where: name || frame });
  const emptyPlan = { frame, figures: [], objects: [], signals: [], diagnostics, stats: {} };
  if (!frames || !own(frames, frame) || !Array.isArray(frames[frame])) {
    report('error', '未找到所选帧');
    return emptyPlan;
  }

  const originals = frames[frame];
  let projected;
  try {
    if (RMU.projectGeometry) {
      const result = RMU.projectGeometry(originals);
      projected = result.figures;
      for (const item of result.issues)
        if (item.level !== 'info') report(item.level, item.msg, item.name);
    } else {
      projected = RMU.projectFigures ? RMU.projectFigures(originals) : originals;
    }
  } catch (error) {
    report('error', String(error.message || error));
    return emptyPlan;
  }
  const figures = projected.map(f => {
    if (f.type !== 'text') return f;
    const padTo = integer(f.padTo || 0, 0, RMU.LIMITS.textMax);
    const text = String(f.text ?? '');
    if (padTo && text.length > padTo) report('warn', '初始文本将在导出时按字符宽度截断', f.name);
    if (number(f.padTo, 0) > RMU.LIMITS.textMax) report('error', '定宽最多为 30 个字符', f.name);
    return { ...f, padTo, text: padTo ? text.slice(0, padTo) : text };
  });
  if (!figures.length) report('warn', '当前帧没有图元');
  for (const item of RMU.validateFrame(figures)) {
    if (item.level === 'info' || (item.level === 'warn' && /CHANGE/.test(item.msg))) continue;
    report(item.level, item.msg, item.name);
  }

  const normalized = RMU.Dynamic.normalize(project.dynamic);
  const signalsById = new Map(normalized.signals.map(signal => [signal.id, signal]));
  const usedSignalIds = new Set();
  const wireNames = new Set();
  const objects = figures.map(figure => {
    const note = (level, message) => report(level, message, figure.name);
    const wireName = RMU.nameBytes(figure.name).join(',');
    if (wireNames.has(wireName)) note('error', '裁判系统图元名称重复');
    wireNames.add(wireName);
    if (!RMU.FIG_TYPES.includes(figure.type)) note('error', '未知图元类型');
    if (!Number.isInteger(Number(figure.layer)) || figure.layer < 0 || figure.layer > RMU.LIMITS.layerMax)
      note('error', '图层必须是 0 至 9 的整数');
    if (isNumber(figure.type) && !Number.isFinite(Number(figure.value ?? 0)))
      note('error', '数字图元的初值必须为有限数');
    const writable = RMU.figureRole(figure) === 'dynamic';
    const binding = figure.dyn && figure.dyn.enabled ? figure.dyn : null;
    const wire = figure.type === 'text' ? RMU.buildStringPayload(figure).payload : RMU.encodeFigure(figure);
    wire[3] &= 0xf8;
    const object = { figure, wire, writable, signalId: null, effect: 'RM_UI_STATIC', from: 0, to: 0,
      decimals: 0, colors: [0, 0, 0], states: [], hasGeometryStates: false };
    if (!binding) {
      if (writable && !isNumber(figure.type) && figure.type !== 'text')
        note('warn', '动态图形尚未绑定信号，固件会发送设计初值');
      return object;
    }
    if (!writable) {
      note('error', '启用了动态绑定的图元应设为动态');
      return object;
    }
    if (!signalsById.has(binding.signal)) {
      note('error', '绑定的信号不存在 (' + (binding.signal || '未选择') + ')');
      return object;
    }
    const fieldIndex = fields.indexOf(binding.effect);
    const effect = fieldIndex >= 0 ? effects[fieldIndex] : semanticEffects.get(binding.effect);
    if (!effect || (fieldIndex >= 0 && !canSet(figure.type, binding.effect)) ||
       (binding.effect === 'text' && figure.type !== 'text' && !isNumber(figure.type))) {
      note('error', '动态效果不适用于此图元 (' + (binding.effect || '未选择') + ')');
      return object;
    }
    const normalizedBinding = RMU.Dynamic.normalizeDyn(figure, { dynamic: normalized });
    if (fieldIndex >= 0 && Math.fround(normalizedBinding.min) === Math.fround(normalizedBinding.max))
      note('warn', '几何映射起点与终点相同');
    const colors = [0, 1, 2].map(index => colorIndex(normalizedBinding.colors[index] ?? 'main'));
    usedSignalIds.add(binding.signal);
    return { figure, wire, writable, signalId: binding.signal, effect, colors,
      from: normalizedBinding.min, to: normalizedBinding.max,
      decimals: integer(normalizedBinding.decimals, 0, 3),
      states: stateTable(figure, normalizedBinding, note),
      hasGeometryStates: !!normalizedBinding.geomMap };
  });

  const selectedSignals = normalized.signals.filter(signal => usedSignalIds.has(signal.id));
  const signalSymbols = uniqueSymbols(selectedSignals, 'RM_UI_SIGNAL_', signal => signal.id);
  const signals = selectedSignals.map((signal, index) => ({
    id: signal.id, name: signal.name, unit: signal.unit, min: signal.min, max: signal.max,
    kind: signal.wave === 'step' && signal.steps.length === 2 && signal.steps.includes(0) &&
      signal.steps.includes(1) && signal.min === 0 && signal.max === 1 ? 'boolean' : 'number',
    symbol: signalSymbols[index],
    ...(signal.source ? { source: signal.source } : {}),
  }));
  const objectSymbols = uniqueSymbols(objects, 'RM_UI_OBJECT_', object => object.figure.name);
  objects.forEach((object, index) => object.symbol = objectSymbols[index]);
  const texts = figures.filter(f => f.type === 'text').length;
  const graphics = figures.length - texts;
  const initPackets = countPackets(graphics) + texts;
  const stats = {
    objects: figures.length, dynamic: objects.filter(object => object.writable).length,
    texts, graphics, initPackets, initBytes: graphics * 15 + texts * 45 + initPackets * 15,
    intervalMs, nominalInitMs: Math.max(0, initPackets - 1) * intervalMs,
  };
  return { frame, figures, objects, signals, diagnostics, stats };
}

function layoutHeader(plan) {
  const names = items => items.length ? [
    'enum {', ...items.map((item, i) => '    ' + item.symbol + ' = ' + i + ','), '};', '',
  ] : [];
  return [
    '#ifndef RM_UI_LAYOUT_H', '#define RM_UI_LAYOUT_H', '',
    '#include "rm_ui_runtime.h"', '', '#ifdef __cplusplus', 'extern "C" {', '#endif', '',
    '#define RM_UI_LAYOUT_SLOT_COUNT ' + Math.max(1, plan.objects.length) + 'u',
    '#define RM_UI_LAYOUT_SIGNAL_COUNT ' + plan.signals.length + 'u', '',
    ...names(plan.signals), ...names(plan.objects),
    'extern const rm_ui_layout_t rm_ui_layout;', '',
    '#ifdef __cplusplus', '}', '#endif', '#endif', '',
  ].join('\n');
}

function layoutSource(plan) {
  const lines = ['/* Generated by RoboMaster UI Studio. Regenerate this file from your design. */',
    '#include "rm_ui_layout.h"', ''];
  if (plan.signals.length) {
    lines.push('static const rm_ui_signal_t signals[] = {',
      ...plan.signals.map(s => '    { ' + cFloat(s.min) + ', ' + cFloat(s.max) + ' },'), '};', '');
  }
  plan.objects.forEach((object, index) => {
    if (!object.states.length) return;
    lines.push('static const rm_ui_state_t states_' + index + '[] = {');
    for (const entry of object.states) {
      const key = entry.key === -2147483648 ? 'INT32_MIN' : entry.key;
      const color = entry.color === null ? 'RM_UI_KEEP_COLOR' : entry.color;
      const text = entry.text === null ? 'NULL' : cString(entry.text);
      lines.push('    { ' + key + ', ' + entry.mask + ', { ' + entry.positions.map(x => x ?? 0).join(', ') +
        ' }, ' + color + ', ' + text + ' },');
    }
    lines.push('};', '');
  });
  if (plan.objects.length) {
    lines.push('static const rm_ui_object_t objects[] = {');
    plan.objects.forEach((object, index) => {
      const f = object.figure;
      const wire = object.wire;
      const signal = plan.signals.find(s => s.id === object.signalId);
      lines.push('    [' + object.symbol + '] = {',
        '        .size = ' + wire.length + ', .pad_to = ' + (f.padTo || 0) +
          ', .writable = ' + object.writable + ',',
        '        .base = { ' + bytes(wire) + ' },',
        '        .signal = ' + (signal ? signal.symbol : 'RM_UI_NO_SIGNAL') + ', .effect = ' + object.effect + ',',
        '        .from = ' + cFloat(object.from) + ', .to = ' + cFloat(object.to) +
          ', .decimals = ' + object.decimals + ', .colors = { ' + object.colors.join(', ') + ' },',
        '        .states = ' + (object.states.length ? 'states_' + index : 'NULL') +
          ', .state_count = ' + object.states.length + ', .has_geometry_states = ' + object.hasGeometryStates + ',',
        '    },');
    });
    lines.push('};', '');
  }
  lines.push('const rm_ui_layout_t rm_ui_layout = {',
    '    .objects = ' + (plan.objects.length ? 'objects' : 'NULL') + ', .object_count = ' + plan.objects.length + ',',
    '    .signals = ' + (plan.signals.length ? 'signals' : 'NULL') + ', .signal_count = ' + plan.signals.length + ',',
    '};', '');
  return lines.join('\n');
}

function firmwareReadme(plan, backend) {
  const payload = backend === 'payload';
  const fence = String.fromCharCode(96).repeat(3);
  const samples = plan.signals.map(signal => ({
    symbol: signal.symbol,
    name: signal.symbol.toLowerCase().slice('rm_ui_'.length),
    boolean: signal.kind === 'boolean',
  }));
  return [
    '# RoboMaster 裁判 UI 固件接入', '',
    '导出帧为 ' + JSON.stringify(plan.frame) + '。源码包依赖 C11 标准库。布局由 rm_ui_layout.c 和 rm_ui_layout.h 提供，适配代码放在固件自己的模块中，重新导出时可直接替换布局。', '',
    '## 接入', '',
    '1. 把 rm_ui_runtime.c 和 rm_ui_layout.c 加入固件构建，并包含 rm_ui_layout.h。',
    payload
      ? '2. 实现 payload 回调。回调收到 content_id 和协议内容字节。宿主裁判系统负责真实 sender/client ID、完整 0x0301 帧、序号、CRC 和与其他上行数据的共用预算。'
      : '2. 实现 raw 回调。运行库提交完整 0x0301 帧，并管理序号和 CRC。本模式适用于运行库拥有该发送通路的工程。',
    '3. 同一个 UI 任务持有 rm_ui_runtime_t 和固定槽数组。从裁判接收状态取得当前 Robot ID 后调用 connect。只有确认客户端画面已清空时才传入 true。',
    '4. 按本工程的 UI 周期调用 ui_tick。now_ms 使用单调毫秒时钟，允许 32 位回绕。',
    '5. 已知客户端断开时调用 disconnect。重连或检测到客户端清屏后再次调用 connect，运行库会发送最新状态。', '',
    fence + 'c',
    '#include "rm_ui_layout.h"',
    'static rm_ui_runtime_t ui;',
    'static rm_ui_slot_t slots[RM_UI_LAYOUT_SLOT_COUNT];',
    ...(samples.length ? ['', 'typedef struct {',
      ...samples.map(sample => `    ${sample.boolean ? 'bool' : 'float'} ${sample.name};`),
      '} ui_samples_t;', ''] : []),
    payload
      ? 'extern rm_ui_tx_result_t app_submit_ui(void *, uint16_t, const uint8_t *, size_t);'
      : 'extern rm_ui_tx_result_t app_submit_ui(void *, const uint8_t *, size_t);',
    '',
    'bool ui_start(void *transport, uint16_t robot_id, bool client_cleared)',
    '{',
    '    const rm_ui_port_t port = { .context = transport, .' + (payload ? 'payload' : 'raw') + ' = app_submit_ui };',
    '    return rm_ui_runtime_init(&ui, &rm_ui_layout, slots, RM_UI_LAYOUT_SLOT_COUNT, port) &&',
    '           rm_ui_runtime_connect(&ui, robot_id, client_cleared);',
    '}',
    '',
    `rm_ui_step_result_t ui_tick(uint32_t now_ms${samples.length ? ', const ui_samples_t *samples' : ''})`,
    '{',
    ...(samples.length ? ['    if (samples) {', ...samples.map(sample => {
      const value = `samples->${sample.name}${sample.boolean ? ' ? 1.0f : 0.0f' : ''}`;
      return `        rm_ui_runtime_set_signal(&ui, ${sample.symbol}, ${value});`;
    }), '    }'] : []),
    '    return rm_ui_runtime_step(&ui, now_ms);', '}', fence, '',
    '回调返回 ACCEPTED 表示字节已经同步发送或完整复制进适配器持有的队列。BUSY 和 ERROR 保留更新，下一次允许发送时重试。回调内不应再次调用运行库。发送接受不能确认客户端已经绘制。',
    '动态变化按图元名称先删除再添加，每 34 ms 最多尝试 1 包。最多组合 7 个图形，字符串独占一包。初始化和重连也遵守该节奏。',
    '连接保持时约每 300 ms 循环补发一包最新状态，用合法的 1/2/5/7 图批次合并相邻图形，字符串单独发包。发送忙时保留补画位置，已开始的删除再添加优先完成。',
    '没有信号绑定的动态图元可通过 RM_UI_OBJECT_* 和 rm_ui_runtime_set_value 或 rm_ui_runtime_set_text 接入数值或文字。',
    '波形、预览覆盖值和演示场景用于设计调试。实机值始终由宿主输入。', '',
    ...(samples.length ? ['## 信号', '',
      '从同一份车端遥测快照填充 ui_samples_t。暂无新数据时传入 NULL，运行库保留上次输入值。',
      '按 2027 通信协议 V1.0.0（2026-10-29）表 1-12，0x0201 提供机器人血量、射击热量冷却/上限、底盘功率上限和射击初速度上限；表 1-13 的 0x0202 只保留缓冲能量 buffer_energy（J）与 17mm/42mm 射击热量，前 8 字节已改为保留位。电机状态灯绑定车端实际状态。',
      '表 1-17 的 0x0207 在每发弹丸发射后给出弹种、发射机构 ID、发射频率（Hz）和实测初速（m/s）；表 1-18 的 0x0208 给出 17mm/42mm 允许发弹量、剩余金币和堡垒储备。',
      '下表是每个信号建议的取值来源。裁判系统实时字段（0x0201/0x0202/0x0207/0x0208）来自接收任务的状态副本，控制类状态（小陀螺/摩擦轮/拨弹盘）来自上层遥控状态机；两者应同一帧采样，避免 UI 显示不同步。', '',
      ...plan.signals.map(s => '- ' + s.symbol + ' (' + s.id + ') ' + s.min + ' 至 ' + s.max + (s.unit ? ' ' + s.unit : '') +
        (s.source ? '；来源：' + s.source : '；来源：由宿主遥测映射')), '',
      '## 参考实现', '',
      '以下外部开源工程只用于对照「UI 怎么读机器人状态」，代码与许可证各自独立：',
      '- HNUYueLuRM/basic_framework（MIT）modules/referee/referee_task.c：UI 任务读 app 状态结构、状态变化用 CHANGE、动态字符定宽。',
      '- RigoLigoRLC/rmuc2024_jlui（MIT）：客户端 UI 库，30Hz 发送、1/2/5/7 成包、字符串独占一包、脏对象轮询。',
      '- ClearWei/RM26_Client（MIT）：2026 自定义客户端，0x0201/0x0202/0x0207/0x0208 字段与允许发弹量显示。',
      '- jyd2333/Standard_Mecanum_2026 application/UI/omni_UI.c：2026 实机 HUD，用允许发弹量/热量/电容电压驱动屏幕。',
      '- RoboMaster/referee_serial_port_protocol：官方串口协议附录，0x0207 弹速/发射频率、0x0208 允许发弹量定义。',
      '- RoboMaster 社区南航 UI 设计器指南（bbs.robomaster.com/article/558118、/580951）：静态/动态代码生成、字符串占 7 图带宽、1/2/5/7 仅为带宽优化。',
      '- 官方 2027 通信协议 V1.0.0（2026-10-29）表 1-12/1-13/1-17/1-18/1-25/1-28 与 2027 规则手册 V1.0.0（2026-10-15）3.1/3.3.1/3.3.3：字段、限额与允许发弹量规则的直接来源。', ''] : []),
  ].join('\n');
}

function generateFirmware(project, options) {
  const opts = options || {};
  const backend = opts.backend === 'raw' ? 'raw' : 'payload';
  const plan = firmwarePlan(project, opts);
  if (opts.backend !== undefined && opts.backend !== 'payload' && opts.backend !== 'raw') {
    plan.diagnostics.push({ level: 'error', message: '后端仅支持 payload 或 raw', where: plan.frame });
  }
  if (!RMU.firmwareAssets) {
    plan.diagnostics.push({ level: 'error', message: '固件运行库资源未加载', where: plan.frame });
  }
  const manifest = {
    version: 1, protocol: '0x0301', backend, frame: plan.frame,
    policy: { update: 'replace', intervalMs, refreshIntervalMs, reconnect: 'latest', batchSizes: [1, 2, 5, 7] },
    signals: plan.signals,
    objects: plan.objects.map(object => ({
      name: object.figure.name, layer: Number(object.figure.layer), type: object.figure.type,
      role: object.writable ? 'dynamic' : 'static', signal: object.signalId, symbol: object.symbol,
    })),
    stats: plan.stats,
  };
  const ok = !plan.diagnostics.some(item => item.level === 'error');
  const files = ok ? {
    'rm_ui_layout.h': layoutHeader(plan),
    'rm_ui_layout.c': layoutSource(plan),
    ...RMU.firmwareAssets,
    'rm_ui_manifest.json': JSON.stringify(manifest, null, 2) + '\n',
    'README.md': firmwareReadme(plan, backend),
    'CMakeLists.txt': [
      'cmake_minimum_required(VERSION 3.10)',
      'project(rm_ui C)',
      'add_library(rm_ui STATIC rm_ui_runtime.c rm_ui_layout.c)',
      'target_include_directories(rm_ui PUBLIC $' + '{CMAKE_CURRENT_SOURCE_DIR})',
      'target_compile_features(rm_ui PUBLIC c_std_11)', '',
    ].join('\n'),
  } : {};
  return { ok, backend, frame: plan.frame, diagnostics: plan.diagnostics, stats: plan.stats, manifest, files };
}

RMU.firmwarePlan = firmwarePlan;
RMU.generateFirmware = generateFirmware;
})();

