/* Browser E2E smoke test: static app + template + C generation.
 * Run: npm install && npx playwright install chromium && node tests/e2e.mjs
 */
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.bin': 'application/octet-stream',
};

const server = http.createServer(async (req, res) => {
  try {
    let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(ROOT, '.' + rel);
    if (!file.startsWith(ROOT + path.sep) && file !== ROOT) {
      res.writeHead(403); res.end('forbidden'); return;
    }
    const body = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch (_) {
    res.writeHead(404); res.end('not found');
  }
});

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const errors = [];
let browser;
try {
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#cvMain', { timeout: 5000 });
  if (!(await page.title()).includes('RoboMaster')) throw new Error('title mismatch');

  await page.click('.mode-btn[data-left="project"]');
  await page.click('#btnTemplateProject');
  await page.click('#modalTemplate [data-tpl="infantry"]');
  await page.waitForFunction(() => window.Model && window.Model.curFigs().length >= 10, null, { timeout: 5000 });
  const info = await page.evaluate(() => {
    const p = window.Model.s.project;
    const mixed = window.RMU.generateC(p, { mode: 'mixed' });
    const payload = window.RMU.generateC(p, { mode: 'mixed', backend: 'payload' });
    const native = window.RMU.generateC(p, { mode: 'mixed', backend: 'native' });
    return {
      figs: window.Model.curFigs().length,
      mixed: mixed.ok,
      payload: payload.ok && payload.files['rm_ui.h'].includes('RM_UI_BACKEND 1'),
      native: native.ok && native.files['rm_ui.h'].includes('RM_UI_BACKEND 2'),
      hasPort: !!mixed.files['rm_ui_port.h'],
      manifest: !!document.querySelector('link[rel="manifest"]'),
      transform: (() => {
        const f = window.Model.curFigs().find(x => x.type === 'rect');
        if (!f) return null;
        window.Model.select([f.name]);
        const before = { w: Math.abs(f.x2 - f.x), h: Math.abs(f.y2 - f.y) };
        const res = window.Model.transformSelected({ type: 'rotate', deg: 90 });
        const after = window.Model.getFigure(f.name);
        const afterW = Math.abs(after.x2 - after.x), afterH = Math.abs(after.y2 - after.y);
        const box = window.View.selectionBounds();
        const d = {
          mode: 'scale', kind: 'ne', box,
          orig: [JSON.parse(JSON.stringify(after))], names: [after.name], undoPushed: false,
        };
        window.View.updateScale(d, box.x1 + 50, box.y1 + 50, false);
        const scaled = window.Model.getFigure(f.name);
        return {
          ok: res.ok,
          handles: window.View.transformHandles().length,
          type: after && after.type,
          swapped: Math.abs(afterW - before.h) < 2 && Math.abs(afterH - before.w) < 2,
          scaled: !!scaled && Math.abs(scaled.x2 - scaled.x) > afterW && Math.abs(scaled.y2 - scaled.y) > afterH,
        };
      })(),
    };
  });
  if (info.figs < 10) throw new Error('template did not create figures');
  if (!info.mixed || !info.payload || !info.native) throw new Error('C generation failed');
  if (!info.hasPort) throw new Error('missing rm_ui_port.h');
  if (!info.transform || !info.transform.ok || info.transform.type !== 'rect' || info.transform.handles !== 9 || !info.transform.swapped || !info.transform.scaled) {
    throw new Error('transform handles/rotation/scale failed: ' + JSON.stringify(info.transform));
  }

  const turn = await page.evaluate(() => {
    const f = window.Model.curFigs().find(x => x.type === 'rect');
    window.Model.select([f.name]);
    const box = window.View.selectionBounds();
    const [cx, cy] = window.View.toScreen(box.cx, box.cy);
    const d = {
      box, orig: [JSON.parse(JSON.stringify(f))], names: [f.name],
      startAng: 0, prevAng: 0, accum: 0, deg: 0, preview: null,
    };
    for (let i = 1; i <= 24; i++) {
      const a = i * Math.PI / 12;
      window.View.updateRotate(d, cx + Math.cos(a) * 100, cy + Math.sin(a) * 100, false);
    }
    return { deg: d.deg, button: !!document.querySelector('#toolGrid [data-tool="rotate"]') };
  });
  if (!turn.button || Math.abs(turn.deg - 360) > 2) throw new Error('360° rotate accumulation failed: ' + JSON.stringify(turn));

  const ai = await page.evaluate(async () => {
    if (!window.RMDesign) return { error: 'missing RMDesign' };
    const before = window.Model.curFigs().length;
    const state = window.RMDesign.state({ figures: false });
    const out = await window.RMDesign.batch([
      { command: 'add', args: { type: 'text', x: 700, y: 760, fontSize: 22, text: 'AI', color: 'cyan', layer: 5, width: 2 } },
      { command: 'add', args: { type: 'int', x: 760, y: 760, fontSize: 22, value: 7, color: 'green', layer: 5, width: 2 } },
    ]);
    const after = window.Model.curFigs().length;
    const undo = window.RMDesign.undo();
    const restored = window.Model.curFigs().length;
    const c = window.RMDesign.export('c');
    return {
      api: window.RMDesign.version,
      apiButton: !!document.querySelector('#btnAI'),
      stateOk: state.apiVersion === window.RMDesign.version && Array.isArray(state.validation.items),
      added: out.length,
      countOk: after === before + 2 && restored === before,
      cOk: c.ok && !!c.files['rm_ui.c'],
      presets: window.RMDesign.presets().length,
    };
  });
  if (ai.error || ai.added !== 2 || !ai.stateOk || !ai.countOk || !ai.cOk || !ai.apiButton || ai.presets < 10) {
    throw new Error('AI design API failed: ' + JSON.stringify(ai));
  }
  if (errors.length) throw new Error('page errors: ' + errors.join(' | '));
  console.log(`PASS e2e: template ${info.figs} figs · mixed/payload/native C · transform=${info.transform.handles} handles · manifest=${info.manifest}`);
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
}
