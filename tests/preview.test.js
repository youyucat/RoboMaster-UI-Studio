'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

global.window = {};
require('../js/protocol.js');
require('../js/dynamic.js');
require('../js/fwsim.js');
require('../js/serial.js');

const RMU = window.RMU;
const figure = { name: 'T01', type: 'text', x: 10, y: 100, fontSize: 18, width: 2, layer: 1, color: 'white', text: 'START', role: 'dynamic' };

function project() {
  return {
    cur: 'default', robotId: 103,
    frames: { default: [], HUD: [figure] },
  };
}

test('design schedules explicit-frame updates and the same bytes produce the serial preview', () => {
  const address = { senderId: 103, receiverId: 0x0234 };
  const simulation = RMU.FwSim.createSession(project(), {
    frame: 'HUD', ...address, redraw: false,
    sample: t => [{ ...figure, text: t >= 70 ? 'ON' : 'START', color: 'pink' }],
  });
  simulation.boot();
  assert.equal(simulation.figures.length, 0);
  simulation.advance(101);
  assert.equal(simulation.packets.length, 2);
  simulation.advance(1);
  assert.deepEqual(simulation.packets.map(p => p.op), ['delAll', 'add', 'change']);
  assert.ok(simulation.packets.every((p, i, list) => i === 0 || p.t - list[i - 1].t >= 34));
  assert.equal(simulation.figures[0].text, 'ONART');

  const serial = new window.SerialSession({ address });
  serial.startMirror(true);
  for (const byte of RMU.concatFrames(simulation.byteFrames)) serial.feed(Uint8Array.of(byte));
  assert.deepEqual(serial.figures, simulation.figures);
  assert.deepEqual(serial.trace.map(p => p.results), simulation.trace.map(p => p.results));
  assert.ok(serial.trace.every(p => p.sender === 103 && p.receiver === 0x0234));
});

test('rejected bytes and an unestablished change stay in trace without modifying the canvas', () => {
  const address = { senderId: 3, receiverId: 0x0103 };
  const session = new window.SerialSession({ address });
  session.startMirror(true);
  const [wrong] = RMU.frameToSerialFrames([figure], 4, 0);
  const [badChecksum] = RMU.frameToSerialFrames([figure], 3, 1);
  badChecksum[badChecksum.length - 1] ^= 1;
  const [change] = RMU.frameToSerialFrames([{ ...figure, _op: 2 }], 3, 2);
  session.feed(RMU.concatFrames([wrong, badChecksum, change]));
  assert.deepEqual(session.figures, []);
  assert.deepEqual(session.trace.map(p => p.reason), ['address', 'crc16', 'missing-target']);
  assert.deepEqual(session.trace.map(p => p.seq), [0, 1, 2]);
});

test('reconnect records the local clear and redraw uses the latest sampled values', () => {
  const simulation = RMU.FwSim.createSession(project(), {
    frame: 'HUD', stepMs: 150,
    sample: t => [{ ...figure, text: t >= 50 ? 'AFTER' : 'START' }],
  });
  simulation.boot();
  simulation.advance(40);
  assert.equal(simulation.figures[0].text, 'START');
  simulation.reconnect();
  simulation.advance(50);
  assert.equal(simulation.trace.at(-1).reason, 'missing-target');
  assert.equal(simulation.figures.length, 0);
  simulation.advance(120);
  assert.equal(simulation.figures[0].text, 'AFTER');
  const { events, address } = RMU.readCapture(simulation.capture());
  const replay = new window.SerialSession({ address });
  replay.startMirror(true);
  for (const event of events) {
    if (event.kind === 'reset') replay.stream.reset(event.t);
    else replay.feed(event.raw, event.t);
  }
  assert.deepEqual(replay.figures, simulation.figures);
  assert.deepEqual(replay.trace.map(row => row.reason), simulation.trace.map(row => row.reason));
});

test('replacement policy coalesces queued edits and puts DELETE and ADD in separate packets', () => {
  const simulation = RMU.FwSim.createSession(project(), { frame: 'HUD', redraw: false, updatePolicy: 'replace' });
  simulation.boot();
  simulation.advance(40);
  simulation.update([{ ...figure, text: 'PHASE', color: 'yellow' }]);
  simulation.advance(30);
  assert.equal(simulation.figures.length, 0);
  simulation.update([{ ...figure, text: 'LAST', color: 'green' }]);
  simulation.advance(40);
  assert.deepEqual(simulation.packets.map(p => p.op), ['delAll', 'add', 'del', 'add']);
  assert.equal(simulation.figures[0].text, 'LAST');
  assert.equal(simulation.figures[0].color, 'green');
});

test('deployment-style reconnect restores current objects without global clear or periodic traffic', () => {
  const simulation = RMU.FwSim.createSession(project(), {
    frame: 'HUD', redraw: false, clearOnBoot: false, updatePolicy: 'replace',
  });
  simulation.boot();
  assert.deepEqual(simulation.packets.map(p => p.op), ['add']);
  simulation.update([{ ...figure, text: 'ON' }]);
  simulation.advance(70);
  simulation.reconnect();
  simulation.advance(100);
  assert.equal(simulation.figures[0].text, 'ON');
  assert.deepEqual(simulation.packets.map(p => p.op), ['add', 'del', 'add', 'add']);
});

test('the sliding byte budget defers boot packets and coalesces to the latest value', () => {
  const input = project();
  input.frames.HUD = Array.from({ length: 3 }, (_, i) => ({ ...figure, name: `T0${i + 1}` }));
  const simulation = RMU.FwSim.createSession(input, {
    frame: 'HUD', redraw: false, clearOnBoot: false, byteBudget: 120,
    sample: t => input.frames.HUD.map(f => f.name === 'T03' && t > 500 ? { ...f, text: 'LATE' } : f),
  });
  simulation.advance(999);
  assert.equal(simulation.byteStats.packets, 2);
  simulation.advance(55);
  assert.equal(simulation.byteStats.packets, 3);
  assert.equal(simulation.figures.find(f => f.name === 'T03').text, 'LATE');
  for (const packet of simulation.packets) {
    const recent = simulation.packets.filter(p => p.t <= packet.t && p.t > packet.t - 1000);
    assert.ok(recent.reduce((bytes, p) => bytes + p.byteLen, 0) <= 120);
  }
});

test('file replay steps through individual packets and reconstructs after seeking backward', () => {
  const [add] = RMU.frameToSerialFrames([figure], 3, 1);
  const [update] = RMU.frameToSerialFrames([{ ...figure, text: 'ON', _op: 2 }], 3, 2);
  const replay = RMU.createReplay([
    { t: 2, raw: add.subarray(0, 6) },
    { t: 20, raw: RMU.concatFrames([add.subarray(6), update]) },
    { t: 50, kind: 'reset' },
  ]);
  const stream = new RMU.ClientStream({ address: replay.address });
  replay.step(stream);
  assert.deepEqual([replay.position, stream.figures[0].text], [20, 'START']);
  replay.step(stream);
  assert.deepEqual([replay.position, stream.figures[0].text], [20, 'ONART']);
  replay.seek(stream, 50);
  assert.deepEqual(stream.figures, []);
  replay.seek(stream, 19);
  assert.deepEqual([replay.position, stream.figures.length], [19, 0]);
  replay.seek(stream, 20);
  assert.equal(stream.figures[0].text, 'ONART');
});

test('exported replay ranges keep wire identity, preserve timing and mark their starting snapshot', () => {
  const name = Uint8Array.of(0x1f, 0x54, 0x01);
  const frame = (fig, seq) => {
    const packet = RMU.buildStringPayload(fig);
    packet.payload.set(name);
    return RMU.buildFrame(packet, 103, seq);
  };
  const add = frame(figure, 1);
  const update = frame({ ...figure, text: 'ON', color: 'green', _op: 2 }, 2);
  const replay = RMU.createReplay([
    { t: 5, raw: add }, { t: 30, raw: update }, { t: 70, kind: 'reset' },
  ]);
  assert.throws(() => replay.exportRange(51, 50), /范围/);
  const clip = replay.exportRange(20, 50);
  assert.deepEqual(clip.events.map(e => [e.t, e.kind]), [[0, 'snapshot'], [10, undefined]]);
  assert.equal(clip.bytes, update.length);
  assert.equal(clip.duration, 30);
  const copy = RMU.readCapture(clip);
  assert.deepEqual(copy.events[1].raw, update);
  const clipped = RMU.createReplay(copy.events, copy);
  const stream = new RMU.ClientStream({ address: clipped.address });
  clipped.seek(stream, clipped.duration);
  assert.equal(stream.figures[0].text, 'ONART');
  assert.equal(stream.figures[0].color, 'white');
  assert.equal(stream.figures[0]._rxKey, '1f-54-1');
});

test('untimed bytes pace one frame at a time and retain corrupt frames in the trace', () => {
  const [add] = RMU.frameToSerialFrames([figure], 3, 1);
  const [bad] = RMU.frameToSerialFrames([figure], 3, 2);
  bad[bad.length - 1] ^= 1;
  const replay = RMU.createReplay(RMU.concatFrames([add, bad]), { interval: 25 });
  const stream = new RMU.ClientStream({ address: replay.address });
  replay.step(stream);
  assert.deepEqual([replay.position, stream.trace.length], [0, 1]);
  replay.step(stream);
  assert.deepEqual([replay.position, stream.trace.at(-1).reason], [25, 'crc16']);
});

test('recording from an occupied canvas labels the snapshot and preserves split-frame identity', () => {
  const encoded = (fig, seq) => {
    const packet = RMU.buildStringPayload(fig);
    packet.payload[0] = 0x1f;
    return RMU.buildFrame(packet, 103, seq);
  };
  const add = encoded(figure, 1);
  const update = encoded({ ...figure, text: 'ON', _op: 2 }, 2);
  const session = new window.SerialSession({ address: { senderId: 103, receiverId: 359 } });
  session.startMirror(true);
  session.feed(add);
  session.feed(update.subarray(0, 15));
  session.startRecord();
  session.feed(update.subarray(15));
  session.stopRecord();
  assert.deepEqual(session.recordData(), update.subarray(15));
  const capture = session.captureJson();
  assert.equal(capture.events[0].kind, 'snapshot');
  const input = RMU.readCapture(capture);
  const timeline = RMU.createReplay(input.events, input);
  const stream = new RMU.ClientStream({ address: timeline.address });
  timeline.seek(stream, timeline.duration);
  assert.deepEqual(stream.figures, session.figures);
});
