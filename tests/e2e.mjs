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
    };
  });
  if (info.figs < 10) throw new Error('template did not create figures');
  if (!info.mixed || !info.payload || !info.native) throw new Error('C generation failed');
  if (!info.hasPort) throw new Error('missing rm_ui_port.h');
  if (errors.length) throw new Error('page errors: ' + errors.join(' | '));
  console.log(`PASS e2e: template ${info.figs} figs · mixed/payload/native C · manifest=${info.manifest}`);
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
}
