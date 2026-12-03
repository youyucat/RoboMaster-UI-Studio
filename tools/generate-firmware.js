'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');

const usage = 'Usage: node tools/generate-firmware.js <project.json> --output <directory> [--frame <name>] [--backend payload|raw]';

function readProject(filename) {
  const source = fs.readFileSync(filename, 'utf8').replace(/^\uFEFF/, '');
  let project;
  try {
    project = JSON.parse(source);
  } catch (error) {
    throw new Error(`Invalid JSON in ${filename}\n${error.message}`);
  }
  const frames = project?.frames;
  if (!frames || typeof frames !== 'object' || Array.isArray(frames)) {
    throw new Error('Expected a Studio project backup with a frames object.');
  }
  return project;
}

function writeFiles(files, directory, input) {
  fs.mkdirSync(directory, { recursive: true });
  const names = Object.keys(files);
  for (const name of names) {
    const target = path.join(directory, name);
    const existing = fs.lstatSync(target, { throwIfNoEntry: false });
    if (existing && !existing.isFile()) throw new Error(`Output is not a regular file: ${target}`);
    if (existing && fs.realpathSync(target) === input) throw new Error(`Output would overwrite the project: ${target}`);
  }

  // Write every file before replacing any existing output.
  const staging = fs.mkdtempSync(path.join(directory, '.rm-ui-'));
  try {
    for (const name of names) fs.writeFileSync(path.join(staging, name), files[name]);
    for (const name of names) fs.renameSync(path.join(staging, name), path.join(directory, name));
  } finally {
    for (const name of names) fs.rmSync(path.join(staging, name), { force: true });
    fs.rmdirSync(staging);
  }
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      output: { type: 'string' },
      frame: { type: 'string' },
      'frame-file': { type: 'string' },
      backend: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  if (positionals.length !== 1 || !values.output) throw new Error(usage);
  if (values.frame !== undefined && values['frame-file'] !== undefined) {
    throw new Error('Specify one of --frame and --frame-file.');
  }

  const input = fs.realpathSync(positionals[0]);
  const project = readProject(input);
  const output = path.resolve(values.output);
  const frame = values['frame-file'] === undefined ? values.frame : fs.readFileSync(values['frame-file'], 'utf8');

  // Use the same scripts and bundled runtime as the browser ZIP export.
  global.window = {};
  require('../js/protocol.js');
  require('../js/font.js');
  require('../js/transform.js');
  require('../js/dynamic.js');
  require('../js/firmware-assets.js');
  require('../js/firmware.js');
  const result = window.RMU.generateFirmware(project, { frame, backend: values.backend });
  for (const { level, where, message } of result.diagnostics) {
    console.error(`[${level}] ${where ? `${where} — ` : ''}${message}`);
  }
  if (!result.ok) {
    process.exitCode = 1;
    return;
  }

  writeFiles(result.files, output, input);
  console.log(`Generated ${JSON.stringify(result.frame)} (${result.backend}) in ${output}`);
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
