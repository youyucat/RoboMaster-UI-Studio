'use strict';

const assert = require('node:assert/strict');
global.window = new EventTarget();
require('../js/protocol.js');
require('../js/transform.js');
const { RMU, RMTransform: transform } = window;

const rect = { type: 'rect', name: 'R01', x: 450, y: 425, x2: 550, y2: 475, layer: 2, width: 3, color: 'green' };
const turned = transform.editableRotate([rect], 45)[0];
assert.equal(turned.type, 'rect');
assert.equal(turned.name, 'R01');
assert.equal(turned.x2 - turned.x, 100);
assert.equal(turned.y2 - turned.y, 50);
const first = RMU.projectFigures([turned]);
assert.equal(first.length, 4);
assert.ok(first.every(x => x.type === 'line' && x.name.length === 3));
assert.equal(new Set(first.map(x => x.name)).size, 4);
assert.equal(first[0].name, rect.name);
assert.deepEqual(RMU.projectFigures([JSON.parse(JSON.stringify(turned))]), first);
assert.deepEqual(RMU.frameToPackets([roadLine('A01'), roadLine('A02'), roadLine('A03')], 3).map(x => x.contentId), [0x0102, 0x0101]);

const restored = transform.editableRotate([turned], -45)[0];
assert.equal(RMU.projectFigures([restored])[0].type, 'rect');
assert.deepEqual(RMU.projectFigures([restored])[0], rect);

const arc = { type:'arc', name:'O01', x:400, y:300, rx:100, ry:50, a0:0, a1:90, width:2, layer:0 };
assert.deepEqual(transform.pointOnArc(arc, 0).map(Math.round), [400,350]);
assert.deepEqual(transform.pointOnArc(arc, 90).map(Math.round), [500,300]);
assert.equal(Math.round(transform.arcAngle(arc, 470.710678, 335.355339)), 45);
const arcPieces = RMU.projectFigures(transform.editableRotate([arc], 45));
assert.deepEqual([arcPieces[0].x, arcPieces[0].y], [435,335]);
assert.deepEqual([arcPieces.at(-1).x2, arcPieces.at(-1).y2], [471,229]);

const scaled = transform.scale([{ ...rect, type:'round', x:700, y:700, r:800 }], 1.5, 1.5, {x:700,y:700});
assert.equal(scaled.figs[0].r, RMU.LIMITS.radiusMax);
assert.ok(RMU.validateFrame([{ ...turned, dyn: {enabled: true, effect:'x2', signal:'p'} }]).some(x => x.name === rect.name && x.level === 'error'));

function roadLine(name) {
  return { ...rect, name, type:'line' };
}



require('../js/shared.js');
const star = { ...rect, name:'STR', _shape:'star' };
assert.equal(RMU.projectFigures([star]).length, 10);
const rotatedStar = transform.editableRotate([star], 22)[0];
assert.equal(rotatedStar._shape, 'star');
const saved = RMU.buildComponentFile('Star', [rotatedStar], {});
const imported = RMU.sanitizeComponentFigures(saved.figs)[0];
assert.equal(imported._shape, 'star');
assert.deepEqual(imported._matrix, rotatedStar._matrix);
assert.equal(RMU.projectFigures([{ ...imported, name:'STR' }]).length, 10);
const corner = RMU.projectFigures([{ ...rect, name:'RCR', _shape:'roundrect' }]);
assert.equal(corner.length, 8);
assert.equal(corner.filter(x => x.type === 'arc').length, 4);
assert.equal(RMU.projectFigures([{ ...rect, hidden:true }]).length, 0);

require('../js/projects.js');
require('../js/dynamic.js');
require('../js/firmware.js');
require('../js/model.js');
const { Model, ProjectStore } = window;
const storage = new Map();
global.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
};

const project = RMU.emptyProject();
project.frames[project.cur] = [
  { ...rect, name: 'A01', x: 0, y: 300, x2: 350, y2: 330 },
  { ...rect, name: 'A02', x: 400, y: 500, x2: 430, y2: 530 },
];
ProjectStore.add(project, 'Affine round trip');
assert.equal(Model.loadSaved(), true);
Model.select(['A01', 'A02']);
assert.equal(Model.transformSelected({ type: 'rotate', deg: 90 }).ok, true);
const authored = JSON.parse(JSON.stringify(Model.curFigs()));
const projected = RMU.projectFigures(authored);
assert.equal(authored[0].x, -60);
assert.deepEqual(Model.validateCur(), []);
Model.saveNow();
assert.equal(Model.loadSaved(), true);
assert.deepEqual(RMU.projectFigures(Model.curFigs()), projected, 'reopening must preserve the valid wire geometry');
assert.deepEqual(Model.curFigs(), authored);

const importedProject = RMU.emptyProject();
importedProject.frames[importedProject.cur] = [
  { ...authored[0], name: 'A03', _matrix: [0, 0, 0, 0] },
  { ...authored[0], name: 'A04', x: 3000, x2: 3350 },
];
ProjectStore.add(importedProject, 'Imported affine data');
assert.equal(Model.loadSaved(), true);
assert.equal(Model.getFigure('A03').x, 0, 'invalid matrices retain ordinary import clamping');
assert.ok(Model.validateCur().some(issue => issue.name === 'A04' && issue.level === 'error'));

const missingSignalProject = RMU.emptyProject();
missingSignalProject.frames[missingSignalProject.cur] = [
  { ...roadLine('B01'), dyn: { enabled: true, signal: 'missing_power', effect: 'x2' } },
];
ProjectStore.add(missingSignalProject, 'Missing power signal');
assert.equal(Model.loadSaved(), true);
const unbound = Model.getFigure('B01');
assert.equal(unbound.dyn.signal, 'missing_power');
assert.equal(RMU.Dynamic.apply(unbound, Model.s.project, 1), unbound);
assert.ok(RMU.firmwarePlan(Model.s.project).diagnostics.some(issue =>
  issue.where === 'B01' && issue.level === 'error' && issue.message.includes('missing_power')));

console.log('PASS authoring: editable transforms, compound shapes, stable projection and protocol bounds');
