/* Browser E2E smoke test: static app + template + C generation.
 * Run: npm install && npx playwright install chromium && node tests/e2e.mjs
 */
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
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

  await page.setViewportSize({width:1280,height:560});
  const screenPoint = (x,y) => page.evaluate(([a,b]) => {
    const [sx,sy] = View.toScreen(a,b);
    const cv = View.canvas.getBoundingClientRect();
    return [cv.left + sx, cv.top + sy];
  }, [x,y]);
  await page.locator('#studioDock').waitFor({state:'visible',timeout:2000});
  assert.equal(await page.locator('#projectName').textContent(), '步兵 HUD 示例');
  const moreTools = page.locator('#studioMoreTools');
  await moreTools.locator('summary').press('Space');
  assert.equal(await moreTools.evaluate(details => details.open), true);
  await moreTools.locator('[data-tool="rotate"]').press('Space');
  assert.equal(await page.evaluate(() => Model.s.tool), 'rotate');
  await page.locator('#studioDock [data-tool="line"]').click();
  assert.equal(await page.evaluate(() => Model.s.tool), 'line');
  const figureCount = await page.evaluate(() => Model.curFigs().length);
  await page.locator('#btnFit').click();
  await page.waitForFunction(() => document.querySelector('#zoomLabel').textContent === Math.round(View.zoom * 100) + '%');
  const startLine = await screenPoint(510,410);
  const endLine = await screenPoint(655,465);
  await page.mouse.move(...startLine);
  await page.mouse.down();
  await page.mouse.move(...endLine, {steps:4});
  await page.mouse.up();
  assert.equal(await page.evaluate(() => Model.curFigs().length), figureCount + 1);
  await page.keyboard.press('v');
  assert.equal(await page.locator('#studioDock [data-tool="select"]').getAttribute('aria-pressed'), 'true');
  await page.locator('#projectChip').click();
  await page.locator('#btnTemplateProject').click();
  await page.click('#modalTemplate [data-tpl="infantry"]');
  await page.waitForFunction(() => window.Model && window.Model.curFigs().length >= 10);
  assert.equal(await page.evaluate(() => Model.s.project.robotId), 3);
  await page.locator('#workspaceNav [data-workspace="preview"]').click();
  const templatePower = page.locator('#fwsimControls label').filter({hasText:'底盘功率'}).locator('input');
  assert.equal(await templatePower.count(), 1, '步兵模板应提供功率输入');
  await templatePower.fill('40');
  await templatePower.press('Tab');
  await page.locator('#fwsimControls label').filter({hasText:'电机状态'}).locator('select').selectOption('1');
  const previewControls = page.locator('#fwsimControls');
  assert.equal(await previewControls.locator('[name="ammo_remaining"]').count(), 1, '步兵模板应提供允许发弹量');
  for (const [signal, value] of [['ammo_remaining','23'], ['fire_rate','12'], ['bullet_speed','19.5']]) {
    const input = previewControls.locator(`[name="${signal}"]`);
    await input.fill(value);
    await input.press('Tab');
  }
  const spinSwitch = previewControls.locator('[name="spin_enabled"]');
  const spinMode = previewControls.locator('[name="spin_mode"]');
  await spinSwitch.selectOption({label:'开'});
  await spinMode.selectOption({label:'VAR 变速'});
  const expectSignalValues = (expected) => page.waitForFunction(values => Object.entries(values).every(([signal, value]) => {
    const figure = Model.curFigs().find(f => f.dyn?.signal === signal && f.type !== 'arc');
    return View.runtime?.some(f => f.name === figure?.name && (f.value ?? f.text?.trimEnd()) === value);
  }), expected);
  await expectSignalValues({ammo_remaining:23, fire_rate:12, bullet_speed:19.5, spin_enabled:'SPIN ON', spin_mode:'VAR'});
  await spinSwitch.selectOption({label:'关'});
  await expectSignalValues({spin_enabled:'SPIN OFF', spin_mode:'VAR'});
  await page.waitForFunction(() => {
    const value = Model.curFigs().find(f => f.dyn?.signal === 'power' && f.type === 'int');
    const bar = Model.curFigs().find(f => f.dyn?.signal === 'power' && f.type === 'line');
    const lamp = Model.curFigs().find(f => f.dyn?.signal === 'motor_on');
    return View.runtime?.some(f => f.name === value?.name && f.value === 40) &&
      View.runtime.some(f => f.name === bar?.name && f.x2 === 767) &&
      View.runtime.some(f => f.name === lamp?.name && f.color === 'green');
  });
  await page.locator('#previewRun').click();
  const pausedTemplateState = await page.locator('#fwsimState').textContent();
  await page.locator('#workspaceNav [data-workspace="firmware"]').click();
  assert.equal(await page.locator('#firmwareDownload').isEnabled(), true);
  const templateExport = await page.evaluate(() => RMU.generateFirmware(Model.s.project));
  assert.ok(templateExport.ok, JSON.stringify(templateExport.diagnostics));
  assert.deepEqual(templateExport.manifest.signals.map(signal => signal.id).sort(),
    ['ammo_remaining','bullet_speed','fire_rate','motor_on','power','spin_enabled','spin_mode']);
  const ammoSignal = templateExport.manifest.signals.find(signal => signal.id === 'ammo_remaining');
  assert.match(ammoSignal.source || '', /0x0208/, '固件清单应带信号真实来源');
  assert.ok(templateExport.files['README.md'].includes('来源：'), '固件 README 应逐信号列出真实来源');
  assert.ok(await page.locator('#firmwareCode .code-keyword').count() > 0);
  assert.equal(await page.locator('#firmwareCode').textContent(), templateExport.files['rm_ui_layout.c']);
  const integration = templateExport.files['README.md'];
  assert.match(integration, /rm_ui_runtime_set_signal\(&ui, RM_UI_SIGNAL_POWER, samples->signal_power\);/);
  assert.match(integration, /rm_ui_runtime_set_signal\(&ui, RM_UI_SIGNAL_MOTOR_ON, samples->signal_motor_on \? 1\.0f : 0\.0f\);/);
  assert.match(integration, /0x0201.+功率上限/);
  assert.match(integration, /0x0202.+缓冲能量/);
  await page.locator('#workspaceNav [data-workspace="preview"]').click();
  assert.equal(await page.locator('#previewRun').textContent(), '播放', '联调应保留暂停状态');
  assert.equal(await page.locator('#fwsimState').textContent(), pausedTemplateState);
  assert.equal(await templatePower.inputValue(), '40');
  assert.equal(await page.locator('#fwsimControls label').filter({hasText:'电机状态'}).locator('select').inputValue(), '1');
  await page.locator('#workspaceNav [data-workspace="design"]').click();

  /* 多档位状态：属性面板必须给出 0/1/2 全部档位（不能只写死开关），
   * 保存「工程信号」后档位标签要保留，联调下拉仍显示语义而不是裸数字。 */
  await page.locator('button[data-left="layers"]').click();
  await page.evaluate(() => {
    const figure = Model.curFigs().find(f => f.dyn?.signal === 'spin_mode');
    Model.select([figure.name]);
  });
  await page.waitForFunction(() => document.querySelectorAll('#propPanel .state-btns button').length >= 4);
  const stateButtonLabels = await page.locator('#propPanel .state-btns button').allTextContents();
  assert.ok(stateButtonLabels.some(text => text.includes('VAR')), '档位按钮应包含 VAR: ' + JSON.stringify(stateButtonLabels));
  await page.locator('#propPanel .state-btns button', { hasText: 'VAR' }).click();
  await page.locator('#openLogic').click();
  await page.locator('#logicSave').click();
  await page.locator('#workspaceNav [data-workspace="preview"]').click();
  await page.waitForTimeout(600);
  const spinModeOptions = await page.locator('#fwsimControls [name="spin_mode"] option').allTextContents();
  assert.ok(spinModeOptions.includes('VAR 变速'), '保存工程信号后档位标签丢失: ' + JSON.stringify(spinModeOptions));
  await page.locator('#workspaceNav [data-workspace="design"]').click();

  /* 窗口尺寸变化不应重置用户缩放（之前 resize 会强制适配窗口）。 */
  await page.evaluate(() => { View.zoom = 1; View.invalidate(); });
  await page.setViewportSize({ width: 1240, height: 560 });
  await page.waitForTimeout(150);
  assert.equal(Math.round(await page.evaluate(() => View.zoom) * 100), 100, '窗口缩放不应重置画布缩放');
  await page.setViewportSize({ width: 1280, height: 560 });
  await page.locator('#btnFit').click();

  /* 工程树帧数徽标随新建帧即时刷新（之前要切一次侧栏 tab 才更新）。 */
  await page.locator('button[data-left="project"]').click();
  const templateFrame = await page.evaluate(() => Model.cur());
  await page.locator('#btnAddFrame').click();
  await page.waitForTimeout(150);
  const frameBadge = await page.evaluate(() =>
    document.querySelector('#projectList .tree-project.selected .tree-badge')?.textContent);
  assert.match(frameBadge || '', /^2帧$/, '新建帧后工程行帧数应立即刷新: ' + frameBadge);
  await page.evaluate(name => { Model.removeFrame(Model.cur()); Model.setFrame(name); }, templateFrame);

  /* 暂停时改测试输入也要落到客户端画面和发送记录（之前要手动单步 4 次才生效）。 */
  await page.locator('#workspaceNav [data-workspace="preview"]').click();
  await page.waitForTimeout(700);
  await page.locator('#previewRun').click();
  await page.waitForTimeout(200);
  const pausedAmmo = page.locator('#fwsimControls [name="ammo_remaining"]');
  await pausedAmmo.fill('23');
  await pausedAmmo.press('Tab');
  await page.waitForTimeout(400);
  const pausedAmmoValue = await page.evaluate(() => View.runtime?.find(f => f.name === 'A24')?.value);
  assert.equal(pausedAmmoValue, 23, '暂停时改输入应立即更新客户端画面');
  /* 暂停时重连：补跑发送节拍后画面应恢复，而不是停在空画布。 */
  await page.locator('#fwsimReconnect').click();
  await page.waitForTimeout(600);
  const reconnectedFigures = await page.evaluate(() => View.runtime?.length);
  assert.ok(reconnectedFigures >= 30, '暂停时重连后应恢复画面: ' + reconnectedFigures);
  await page.locator('#previewRun').click();
  await page.locator('#workspaceNav [data-workspace="design"]').click();

  const base = {layer:2,width:3,color:'white'};
  const interchangeFrame = '步兵主 HUD';
  const interchange = {robotId:3, cur:interchangeFrame, frames:{[interchangeFrame]:[
    {...base,name:'IC1',type:'line',x:600,y:500,x2:650,y2:500,label:'Power State',group:'HUD 状态'},
    {...base,name:'IC2',type:'line',x:600,y:550,x2:650,y2:550,label:'Power_State',group:'HUD 状态'},
  ]}};
  await page.locator('#fileOpen').setInputFiles({name:'interchange.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(interchange))});
  await page.waitForFunction(() => Model.getFigure('IC1')?.label === 'Power State');
  const interchangeId = await page.evaluate(() => ProjectStore.activeId());
  await page.locator('#btnExport').click();
  await page.locator('#btnExportRmui').click();
  const interchangeEvent = page.waitForEvent('download');
  await page.locator('#btnDownloadCode').click();
  const interchangeDownload = await interchangeEvent;
  assert.equal(interchangeDownload.suggestedFilename(), 'project.rmui');
  const rmuiData = await fs.readFile(await interchangeDownload.path());
  const rmui = JSON.parse(rmuiData.toString('utf8'));
  assert.match(rmui.selected, /^[A-Za-z_][A-Za-z0-9_]*$/);
  const exportedFrame = rmui.data[rmui.selected];
  assert.equal(exportedFrame.IC1.name, 'Power_State_2');
  assert.equal(exportedFrame.IC2.name, 'Power_State');
  assert.match(exportedFrame.IC1.group, /^[A-Za-z_][A-Za-z0-9_]*$/);
  await page.locator('#modalCode [data-close]').click();
  await page.locator('#fileOpen').setInputFiles({name:'project.rmui',mimeType:'application/json',buffer:rmuiData});
  await page.waitForFunction(previous => ProjectStore.activeId() !== previous, interchangeId);
  assert.equal(await page.evaluate(() => Model.cur()), interchangeFrame);
  assert.deepEqual(await page.evaluate(() => Model.curFigs().map(f => [f.label, f.group])),
    [['Power State','HUD 状态'], ['Power_State','HUD 状态']]);
  const legacyRmui = {line:{name:'LegacyLine',group:'Static',type:'UiLine',x:600,y:500,x2:650,y2:500,lineWidth:3}};
  await page.locator('#fileOpen').setInputFiles({name:'legacy.rmui',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(legacyRmui))});
  await page.waitForFunction(() => Model.curFigs().some(f => f.label === 'LegacyLine'));

  const project = { robotId:3, robotSeason:2027, cur:'default', frames:{default:[
    {...base,name:'NEW',type:'rect',x:1100,y:410,x2:1330,y2:500},
    {...base,name:'LOW',type:'line',x:700,y:370,x2:980,y2:370,color:'main'},
    {...base,name:'TOP',type:'line',x:700,y:370,x2:980,y2:370},
    {...base,name:'PBR',type:'line',x:400,y:720,x2:420,y2:720,dyn:{enabled:true,signal:'pwr',effect:'x2',min:420,max:820}},
    {...base,name:'PWR',type:'int',x:430,y:790,fontSize:24,value:0,dyn:{enabled:true,signal:'pwr',effect:'text'}},
    {...base,name:'LMP',type:'round',x:950,y:720,r:35,dyn:{enabled:true,signal:'on',effect:'state',colorMap:{0:'white',1:'green'}}},
  ]}, dynamic:{ signals:[
    {id:'pwr',name:'Power',min:0,max:100,unit:'W',period:3,wave:'sine'},
    {id:'on',name:'Motor',min:0,max:1,steps:[0,1],period:2,wave:'step'},
  ]}, codeFiles:{mixed:{'custom.c':'/* old user file */'}} };
  await page.locator('#fileOpen').setInputFiles({name:'hud-e2e.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
  await page.waitForFunction(() => Model.curFigs().some(f => f.name === 'PWR'));

  await page.locator('button[data-left="layers"]').click();
  await page.locator('#btnFit').click();
  const [x,y] = await screenPoint(840,370);
  await page.mouse.click(x,y);
  assert.deepEqual(await page.evaluate(() => Model.s.selected), ['TOP']);
  await page.locator('#figList [data-name="TOP"] [data-flag="hidden"]').click();
  await page.mouse.click(x,y);
  assert.deepEqual(await page.evaluate(() => Model.s.selected), ['LOW']);
  assert.equal(await page.evaluate(() => RMU.projectFigures(Model.curFigs()).some(f => f.name === 'TOP')),false);
  await page.locator('#figList [data-name="TOP"] [data-flag="hidden"]').click();
  await page.mouse.click(x,y);
  const history = await page.evaluate(() => Model._history.length);
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+34,y-16,{steps:4});
  await page.mouse.move(x,y,{steps:4});
  await page.mouse.up();
  assert.equal(await page.evaluate(() => Model.getFigure('TOP').x),700);
  assert.equal(await page.evaluate(() => Model._history.length),history);
  await page.mouse.down();
  await page.mouse.move(x+34,y-16,{steps:4});
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.equal(await page.evaluate(() => Model.getFigure('TOP').x),700);
  assert.equal(await page.evaluate(() => Model._history.length),history);

  /* 水平直线的包围盒高度为 0：中段曾生成 n/s 缩放手柄，拖动被吞掉。
   * 现在退化方向不出手柄，中段拖动应移动整条线。 */
  await page.mouse.click(x,y);
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+34,y-16,{steps:4});
  await page.mouse.up();
  assert.notEqual(await page.evaluate(() => Model.getFigure('TOP').x),700, '水平直线中段应可拖动');
  await page.locator('#btnUndo').click();
  assert.equal(await page.evaluate(() => Model.getFigure('TOP').x),700);

  const shape = await page.evaluate(() => {
    Model.select(['NEW']);
    Model.transformSelected({type:'rotate',deg:45});
    const authored = Model.getFigure('NEW');
    return {type:authored.type, sides:RMU.projectFigures([authored]).length, handles:View.transformHandles().length};
  });
  assert.deepEqual(shape,{type:'rect',sides:4,handles:9});

  await page.locator('#workspaceNav [data-workspace="preview"]').click();
  await page.locator('#workspacePreview').waitFor({state:'visible'});
  assert.match(await page.locator('#fwsimState').textContent(), /C 运行库/);
  await page.waitForFunction(() => View.runtime?.some(f => f.name === 'PWR'));
  const settings = page.locator('#previewDesign details').filter({hasText:'显示与模拟设置'});
  await settings.locator('summary').click();
  await page.locator('#previewTeam').selectOption('blue');
  await page.waitForFunction(() => {
    const f = View.runtime?.find(f => f.name === 'LOW');
    return f?._senderId === 103 && View.colorOf(f) === RMU.BLUE_MAIN_RGB;
  });
  await settings.locator('summary').click();
  const power = page.locator('#fwsimControls label').filter({hasText:'Power'}).locator('input');
  await power.fill('75');
  await power.press('Tab');
  await page.locator('#fwsimControls label').filter({hasText:'Motor'}).locator('select').selectOption('1');
  await page.waitForFunction(() => View.runtime?.some(f => f.name === 'PWR' && f.value === 75) &&
    View.runtime.some(f => f.name === 'PBR' && f.x2 === 720) &&
    View.runtime.some(f => f.name === 'LMP' && f.color === 'green'));
  await page.locator('#fwsimReconnect').click();
  await page.waitForFunction(() => View.runtime?.some(f => f.name === 'PWR' && f.value === 75) &&
    View.runtime.some(f => f.name === 'LMP' && f.color === 'green'));
  const captureEvent = page.waitForEvent('download');
  await page.locator('#fwsimExport').click();
  const capture = await captureEvent;
  assert.match(capture.suggestedFilename(), /simulation.*\.json$/);
  const captureData = await fs.readFile(await capture.path());
  await page.locator('#previewSelect').selectOption('file');
  await page.locator('#serialBinFile').setInputFiles({name:'captured.json',mimeType:'application/json',buffer:captureData});
  await page.waitForFunction(() => View.runtime?.some(f => f.name === 'PWR' && f.value === 75));
  await page.waitForFunction(() => document.querySelector('#replayPlay').textContent === '重新播放');
  const replaySeek = page.locator('#replaySeek');
  await replaySeek.press('Home');
  assert.equal(await replaySeek.inputValue(), '0');
  await page.locator('#replayStep').click();
  assert.ok(Number(await replaySeek.inputValue()) > 0);
  const clipStart = Number(await replaySeek.inputValue());
  await page.locator('#replayFrom').fill(String(clipStart));
  const clipEvent = page.waitForEvent('download');
  await page.locator('#replayExport').click();
  const clip = JSON.parse(await fs.readFile(await (await clipEvent).path(), 'utf8'));
  assert.equal(clip.meta.range.start, clipStart);
  assert.ok(clip.meta.snapshotEvents > 0);
  await page.locator('#serialBinFile').setInputFiles({name:'clip.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(clip))});
  await page.waitForFunction(() => View.runtime?.some(f => f.name === 'PWR' && f.value === 75));

  await page.locator('#workspaceNav [data-workspace="firmware"]').click();
  await page.locator('#workspaceFirmware').waitFor({state:'visible'});
  await page.waitForFunction(() => !document.querySelector('#firmwareDownload').disabled);
  assert.equal(await page.locator('#firmwareCode').getAttribute('contenteditable'),null);
  const bundleEvent = page.waitForEvent('download');
  await page.locator('#firmwareDownload').click();
  const bundle = await bundleEvent;
  const zip = await fs.readFile(await bundle.path());
  assert.equal(zip.readUInt32LE(0),0x04034b50);
  assert.ok(zip.includes(Buffer.from('rm_ui_layout.c')) && zip.includes(Buffer.from('rm_ui_runtime.c')));

  const legacyEvent = page.waitForEvent('download');
  await page.locator('#firmwareDownloadLegacy').click();
  const legacy = await legacyEvent;
  assert.ok((await fs.readFile(await legacy.path())).includes(Buffer.from('/* old user file */')));
  await page.locator('#workspaceNav [data-workspace="design"]').click();
  assert.equal(await page.evaluate(() => View.runtime),null);
  assert.deepEqual(await page.evaluate(() => Model.s.selected),['NEW']);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 1280));
  assert.equal(await page.locator('link[rel="manifest"]').count(),1);
  await page.setViewportSize({width:390,height:844});
  await page.locator('#toggleStudioLayers').click();
  await page.locator('#workspaceDesign').waitFor({state:'visible'});
  await page.locator('button[data-left="components"]').click();
  await page.locator('#componentSearch').waitFor({state:'visible'});
  await page.locator('#toggleStudioInspector').click();
  await page.locator('#workspaceInspector').waitFor({state:'visible'});
  await page.locator('#workspaceDesign').waitFor({state:'hidden'});
  await page.keyboard.press('Escape');
  await page.locator('#workspaceInspector').waitFor({state:'hidden'});
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth),390);
  await page.setViewportSize({width:1280,height:560});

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
      cOk: c.ok && !!c.files['rm_ui_layout.c'] && !!c.files['rm_ui_runtime.c'],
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
  const exported = JSON.parse((await mcpReq('tools/call', { name: 'rmui_export', arguments: { format: 'c' } })).content[0].text);
  if (!exported.files || !exported.files.some(f => f.path.endsWith('rm_ui_layout.c'))) throw new Error('MCP export failed: ' + JSON.stringify(exported));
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

  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, {timeout:5000});
  await page.context().setOffline(true);
  await page.reload({waitUntil:'domcontentloaded'});
  await page.locator('#workspaceNav [data-workspace="preview"]').click();
  await page.waitForFunction(() => View.runtime?.some(f => f.name === 'PWR'));
  assert.match(await page.locator('#fwsimState').textContent(), /C 运行库/);
  await page.context().setOffline(false);

  if (errors.length) throw new Error('page errors: ' + errors.join(' | '));
  console.log("PASS e2e: authoring, byte-driven preview, replay, firmware ZIP, RMUI interchange, legacy migration, AI/MCP");
} finally {
  if (mcp) { try { mcp.kill(); } catch (_) {} }
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
}
