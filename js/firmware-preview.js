/* Run the same C scheduler used by generated firmware. */
'use strict';
(function() {
const RMU = window.RMU;
const effectOrder = ['RM_UI_X', 'RM_UI_Y', 'RM_UI_X2', 'RM_UI_Y2', 'RM_UI_RADIUS', 'RM_UI_RX',
  'RM_UI_RY', 'RM_UI_A0', 'RM_UI_A1', 'RM_UI_WIDTH', 'RM_UI_FONT',
  'RM_UI_TEXT', 'RM_UI_STATE', 'RM_UI_COLOR', 'RM_UI_STATIC'];
const tickMs = 34;
const stateTextOffset = 22;
let module;

function getModule() {
  if (!module) {
    if (!RMU.firmwareWasm) throw new Error('固件仿真运行库未加载');
    const bytes = Uint8Array.from(atob(RMU.firmwareWasm), char => char.charCodeAt(0));
    module = new WebAssembly.Module(bytes);
  }
  return module;
}

function defineLayout(wasm, plan) {
  if (!wasm.prepare(plan.objects.length, plan.signals.length))
    throw new Error('本帧超过固件仿真的图元或信号容量');
  const scratch = new Uint8Array(wasm.memory.buffer, wasm.scratch(), 64);
  const scratchView = new DataView(scratch.buffer, scratch.byteOffset, scratch.byteLength);
  const signalById = new Map();
  plan.signals.forEach((signal, index) => {
    signalById.set(signal.id, index);
    if (!wasm.define_signal(index, signal.min, signal.max)) throw new Error('固件仿真信号无效');
  });
  plan.objects.forEach((object, index) => {
    scratch.set(object.wire);
    const [a, b, c] = object.colors;
    const config = Number(object.writable) | (Number(object.hasGeometryStates) << 1) |
      (object.decimals << 2) | (a << 4) | (b << 8) | (c << 12);
    const signalIndex = signalById.get(object.signalId) ?? 65535;
    if (!wasm.define_object(index, object.wire.length, object.figure.padTo || 0, signalIndex,
        effectOrder.indexOf(object.effect), object.from, object.to, config))
      throw new Error('固件仿真图元无效');
    for (const state of object.states) {
      scratch.fill(0);
      state.positions.forEach((value, field) => scratchView.setUint16(2 * field, value ?? 0, true));
      if (state.text !== null) scratch.set(RMU.textBytes(state.text), stateTextOffset);
      if (!wasm.define_state(index, state.key, state.mask, state.color ?? 255, state.text !== null))
        throw new Error('本帧超过固件仿真的状态表容量');
    }
  });
  if (!wasm.start()) throw new Error('无法初始化固件仿真布局');
}

function createSession(project, opts) {
  const options = { frame: project.cur, robotId: project.robotId || 1, ...opts };
  const plan = RMU.firmwarePlan(project, { frame: options.frame });
  const errors = plan.diagnostics.filter(item => item.level === 'error');
  if (errors.length) throw new Error(errors.map(item => [item.where, item.message].filter(Boolean).join(' · ')).join('\n'));
  const senderId = options.robotId;
  const receiverId = senderId + 0x0100;
  if (!Number.isInteger(senderId) || senderId < 1 || receiverId > 65535)
    throw new Error('固件仿真机器人的 ID 必须在 1～65279');
  options.senderId = senderId;
  options.receiverId = receiverId;
  const stream = new RMU.ClientStream({ address: { senderId, receiverId }, maxCells: options.maxCells });
  const packets = [];
  const byteFrames = [];
  const captureEvents = [];
  const overrides = new Map();
  const signalSources = new Map(RMU.Dynamic.normalize(project.dynamic).signals.map(signal => [signal.id, signal]));
  let totalBytes = 0;
  let clock = 0;
  let nextTick = 0;
  let booted = false;
  let currentTick = 0;
  let pendingFrame = null;

  const instance = new WebAssembly.Instance(getModule(), { rmui: {
    emit(offset, length) {
      const raw = new Uint8Array(instance.exports.memory.buffer, offset, length).slice();
      const status = options.transmit ? options.transmit({ t: currentTick, raw: raw.slice() }) : 0;
      if (status === 0 || status === undefined) {
        pendingFrame = raw;
        return 0;
      }
      return status === 1 ? 1 : 2;
    },
  } });
  const wasm = instance.exports;
  if (wasm.abi() !== 1) throw new Error('固件仿真运行库版本不兼容');
  defineLayout(wasm, plan);

  function step(at) {
    currentTick = at;
    const inputs = options.sampleSignals ? options.sampleSignals(at) : null;
    plan.signals.forEach((signal, index) => {
      const explicit = inputs?.[signal.id] ?? overrides.get(signal.id) ?? project.dynamic?.overrides?.[signal.id];
      const value = Number.isFinite(explicit) ? explicit : RMU.Dynamic.value(signalSources.get(signal.id), at / 1000);
      wasm.set_signal(index, value);
    });
    pendingFrame = null;
    if (wasm.step(at >>> 0) !== 1 || !pendingFrame) return;
    const raw = pendingFrame;
    stream.feed(raw, at);
    const trace = stream.trace.at(-1);
    const op = (raw[16] & 7) === 3 ? 'del' : 'add';
    const figs = trace.results.filter(result => result.name).map(result => ({ name: result.name }));
    packets.push({ t: at, op, figs, frames: [raw], byteLen: raw.length, trace });
    byteFrames.push(raw);
    captureEvents.push({ t: at, raw });
    totalBytes += raw.length;
  }

  function boot() {
    if (booted) return;
    booted = true;
    wasm.connect(senderId, options.clientCleared !== false);
    step(0);
    nextTick = tickMs;
  }

  function advance(ms) {
    const previous = packets.length;
    boot();
    const duration = Number(ms);
    clock += Number.isFinite(duration) ? Math.max(0, duration) : 0;
    while (nextTick <= clock) {
      step(nextTick);
      nextTick += tickMs;
    }
    return packets.slice(previous);
  }

  function reconnect() {
    boot();
    captureEvents.push({ t: clock, kind: 'reset' });
    stream.reset(clock);
    wasm.connect(senderId, true);
    return { t: clock, cleared: true };
  }

  function setSignal(id, value) {
    if (value == null) return overrides.delete(id);
    if (!Number.isFinite(value) || !signalSources.has(id)) return false;
    overrides.set(id, value);
    return true;
  }

  return {
    options, client: stream.client, stream, trace: stream.trace, packets, byteFrames,
    get clock() { return clock; },
    get figures() { return stream.figures; },
    get byteStats() { return { packets: byteFrames.length, bytes: totalBytes }; },
    capture: () => RMU.makeCapture(captureEvents, totalBytes, { source: 'simulation', frame: plan.frame, senderId, receiverId }),
    boot, advance, reconnect, setSignal,
  };
}

RMU.WasmPreview = { createSession };
})();

