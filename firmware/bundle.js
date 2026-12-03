'use strict';
const fs = require('node:fs');
const path = require('node:path');

const names = ['rm_ui_runtime.h', 'rm_ui_runtime.c'];
const assets = Object.fromEntries(names.map(name => [
  name, fs.readFileSync(path.join(__dirname, name), 'utf8').replace(/\r\n/g, '\n'),
]));
const script = '/* Generated from firmware/ by node firmware/bundle.js. */\n' +
  'window.RMU.firmwareAssets = Object.freeze(' + JSON.stringify(assets, null, 2) + ');\n';
fs.writeFileSync(path.join(__dirname, '../js/firmware-assets.js'), script);

