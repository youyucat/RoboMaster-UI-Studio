/* Browser E2E smoke test: static app + template + C generation.
 * Run: npm install && npx playwright install chromium && node tests/e2e.mjs
 */
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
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
let mcp;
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
  /* MCP 工具 → 页面网桥 → 实际绘制 */
  const mcpPort = 8891;
  mcp = spawn(process.execPath, ['tools/ai-mcp.js', '--port', String(mcpPort)], {
    cwd: ROOT,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  let mcpBuf = '';
  let mcpSeq = 0;
  const mcpPending = new Map();
  mcp.stdout.on('data', chunk => {
    mcpBuf += chunk.toString('utf8');
    let idx;
    while ((idx = mcpBuf.indexOf('\n')) >= 0) {
      const line = mcpBuf.slice(0, idx).trim();
      mcpBuf = mcpBuf.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch (_) { continue; }
      if (msg.id !== undefined && mcpPending.has(msg.id)) {
        const p = mcpPending.get(msg.id);
        mcpPending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(msg.error.message || 'MCP error'));
        else p.resolve(msg.result);
      }
    }
  });
  const mcpReq = (method, params) => new Promise((resolve, reject) => {
    const id = ++mcpSeq;
    const timer = setTimeout(() => {
      mcpPending.delete(id);
      reject(new Error('MCP timeout: ' + method));
    }, 10000);
    mcpPending.set(id, { resolve, reject, timer });
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const mcpNotify = method => mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', method }) + '\n');

  await mcpReq('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'rmui-e2e', version: '1' },
  });
  mcpNotify('notifications/initialized');
  const toolList = await mcpReq('tools/list', {});
  if (!Array.isArray(toolList.tools) || toolList.tools.length < 20 || !toolList.tools.some(t => t.name === 'rmui_draw_line')) {
    throw new Error('MCP tools/list failed');
  }
  await page.evaluate(() => { window.RMDesign.connectBridge('ws://127.0.0.1:8891/ws'); });
  await page.waitForFunction(() => window.RMDesign && window.RMDesign.bridgeStatus().state === 'connected', null, { timeout: 5000 });
  const mcpStateBefore = JSON.parse((await mcpReq('tools/call', { name: 'rmui_state', arguments: { figures: false } })).content[0].text);
  const drawRes = await mcpReq('tools/call', {
    name: 'rmui_draw_rect',
    arguments: { x: 900, y: 700, x2: 1000, y2: 760, color: 'cyan', layer: 2 },
  });
  const drawn = JSON.parse(drawRes.content[0].text);
  const mcpStateAfter = JSON.parse((await mcpReq('tools/call', { name: 'rmui_state', arguments: { figures: false } })).content[0].text);
  await mcpReq('tools/call', { name: 'rmui_undo', arguments: {} });
  const mcpStateUndo = JSON.parse((await mcpReq('tools/call', { name: 'rmui_state', arguments: { figures: false } })).content[0].text);
  const exported = JSON.parse((await mcpReq('tools/call', { name: 'rmui_export', arguments: { format: 'c', mode: 'mixed' } })).content[0].text);
  if (!exported.files || !exported.files.some(f => f.path.endsWith('rm_ui.c'))) throw new Error('MCP export failed: ' + JSON.stringify(exported));
  await fs.rm(exported.dir, { recursive: true, force: true });
  await page.evaluate(() => window.RMDesign.disconnectBridge());
  mcp.stdin.end();
  mcp.kill();
  mcp = null;
  if (mcpStateAfter.stats.figures !== mcpStateBefore.stats.figures + 1 ||
      mcpStateUndo.stats.figures !== mcpStateBefore.stats.figures ||
      !drawn.created || !drawn.created.length) {
    throw new Error('MCP tool execution failed: ' + JSON.stringify({ before: mcpStateBefore.stats, after: mcpStateAfter.stats, undo: mcpStateUndo.stats }));
  }

  if (errors.length) throw new Error('page errors: ' + errors.join(' | '));
  console.log(`PASS e2e: template ${info.figs} figs · mixed/payload/native C · transform=${info.transform.handles} handles · AI/MCP ${toolList.tools.length} tools · manifest=${info.manifest}`);
} finally {
  if (mcp) { try { mcp.kill(); } catch (_) {} }
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
}
