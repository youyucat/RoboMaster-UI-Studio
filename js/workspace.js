'use strict';

/* Workspace navigation, preview lifecycle and downloadable firmware handoff. */
(function () {
  const $ = id => document.getElementById(id);
  const RMU = window.RMU;
  const views = {};
  let active = 'design';
  let simulation = null;
  let simulationEngine = '';
  let simulationSignature = '';
  let simulationSettings;
  const settingsByFrame = new Map();
  let timer = null;
  let generated;
  let currentFile;
  let notify;
  let selectedPacket;
  let settleTarget = 0;

  function download(blob, name) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  }

  function createZip(files) {
    const encoder = new TextEncoder();
    const local = [];
    const directory = [];
    let offset = 0;
    let directorySize = 0;
    for (const [name, value] of Object.entries(files)) {
      const path = encoder.encode(name);
      const data = encoder.encode(value);
      let crc = 0xffffffff;
      for (const byte of data) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
      }
      crc = (crc ^ 0xffffffff) >>> 0;

      const entry = new ArrayBuffer(30);
      const header = new DataView(entry);
      header.setUint32(0, 0x04034b50, true);
      header.setUint16(4, 20, true);
      header.setUint16(6, 0x0800, true);
      header.setUint16(12, 33, true);
      header.setUint32(14, crc, true);
      header.setUint32(18, data.length, true);
      header.setUint32(22, data.length, true);
      header.setUint16(26, path.length, true);
      local.push(entry, path, data);

      const index = new ArrayBuffer(46);
      const record = new DataView(index);
      record.setUint32(0, 0x02014b50, true);
      record.setUint16(4, 20, true);
      record.setUint16(6, 20, true);
      record.setUint16(8, 0x0800, true);
      record.setUint16(14, 33, true);
      record.setUint32(16, crc, true);
      record.setUint32(20, data.length, true);
      record.setUint32(24, data.length, true);
      record.setUint16(28, path.length, true);
      record.setUint32(42, offset, true);
      directory.push(index, path);
      offset += entry.byteLength + path.length + data.length;
      directorySize += index.byteLength + path.length;
    }
    const end = new ArrayBuffer(22);
    const footer = new DataView(end);
    footer.setUint32(0, 0x06054b50, true);
    footer.setUint16(8, directory.length / 2, true);
    footer.setUint16(10, directory.length / 2, true);
    footer.setUint32(12, directorySize, true);
    footer.setUint32(16, offset, true);
    return new Blob([...local, ...directory, end], { type: 'application/zip' });
  }

  function legacyFiles() {
    const files = {};
    for (const [mode, group] of Object.entries(window.Model.s.project.codeFiles || {})) {
      if (!group || typeof group !== 'object' || !/^[a-z]+$/i.test(mode)) continue;
      for (const [name, contents] of Object.entries(group)) {
        if (name && !/[\\/:]/.test(name) && name !== '.' && name !== '..' && typeof contents === 'string') {
          files[mode + '/' + name] = contents;
        }
      }
    }
    return files;
  }

  function updateFirmware() {
    const Model = window.Model;
    const frame = Model.cur();
    const backend = $('firmwareBackend').value;
    const project = Model.s.project;
    $('firmwareContext').textContent = `${$('projectName').textContent} · ${frame} · ${$('robotIdLabel').textContent}`;
    $('firmwareBackendHelp').textContent = backend === 'payload'
      ? '适用于已有裁判通信栈的固件。宿主负责帧头、序号和 CRC。'
      : '适用于独立串口通路。运行库封装帧头、序号和 CRC。';
    try {
      generated = RMU.generateFirmware(project, { frame, backend });
    } catch (error) {
      generated = { ok: false, files: {}, diagnostics: [{ level: 'error', message: error.message }] };
    }
    const files = Object.keys(generated.files || {});
    if (!files.includes(currentFile)) currentFile = files.includes('rm_ui_layout.c') ? 'rm_ui_layout.c' : files[0];
    $('firmwareDownload').disabled = !generated.ok || !files.length;
    $('firmwareLegacy').hidden = !Object.keys(legacyFiles()).length;
    const stats = generated.stats || {};
    const metrics = [
      ['协议图元', stats.objects ?? '—'],
      ['初始化流量', stats.initPackets == null ? '—' : `${stats.initPackets} 包 / ${stats.initBytes} B`],
      ['生成文件', files.length],
    ];
    $('firmwareStats').replaceChildren(...metrics.flatMap(([label, value]) => {
      const term = document.createElement('dt');
      const data = document.createElement('dd');
      term.textContent = label;
      data.textContent = value;
      return [term, data];
    }));
    const diagnostics = (generated.diagnostics || []).map(item => {
      const figure = Model.getFigure(item.where);
      const node = document.createElement(figure ? 'button' : 'p');
      if (figure) {
        node.type = 'button';
        node.addEventListener('click', () => {
          activate('design');
          Model.select([figure.name]);
        });
      }
      node.className = 'firmware-diagnostic ' + item.level;
      const level = item.level === 'error' ? '错误' : '提示';
      node.textContent = [level, item.where, item.message].filter(Boolean).join(' · ');
      return node;
    });
    $('firmwareDiagnostics').replaceChildren(...diagnostics);
    if (!diagnostics.length) $('firmwareDiagnostics').textContent = '生成检查通过';
    $('firmwareFiles').replaceChildren(...files.map(name => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = name;
      button.addEventListener('click', () => {
        currentFile = name;
        selectFirmwareFile();
      });
      return button;
    }));
    selectFirmwareFile();
  }

  const cToken = /(?<comment>\/\*[\s\S]*?\*\/|\/\/[^\n]*)|(?<directive>^[ \t]*#[A-Za-z]+)|(?<string>"(?:\\.|[^"\\])*")|(?<number>\b(?:0x[\da-fA-F]+|\d+(?:\.\d+)?)[uUfF]?\b)|(?<keyword>\b(?:const|static|extern|typedef|struct|enum|if|else|return|sizeof|void|bool|true|false|NULL|uint(?:8|16|32)_t|size_t)\b)/gm;

  function selectFirmwareFile() {
    for (const button of $('firmwareFiles').children) {
      button.setAttribute('aria-pressed', String(button.textContent === currentFile));
    }
    const code = $('firmwareCode');
    const text = generated.files[currentFile] || '';
    code.textContent = text;
    if (/\.[ch]$/.test(currentFile) && text.length <= 200000) {
      const highlighted = document.createDocumentFragment();
      let end = 0;
      for (const match of text.matchAll(cToken)) {
        if (match.index > end) highlighted.append(text.slice(end, match.index));
        const span = document.createElement('span');
        span.className = 'code-' + Object.keys(match.groups).find(name => match.groups[name] !== undefined);
        span.textContent = match[0];
        highlighted.append(span);
        end = match.index + match[0].length;
      }
      highlighted.append(text.slice(end));
      code.replaceChildren(highlighted);
    }
    code.scrollTop = 0;
  }

  function suspendSimulation() {
    stopClock();
    window.View.setRuntime(null);
  }

  function stopClock() {
    clearInterval(timer);
    timer = null;
  }

  function pause() {
    if (!simulation) return;
    simulationSettings.playing = false;
    stopClock();
    $('previewRun').textContent = '播放';
    $('previewStep').disabled = false;
  }

  /* 暂停时改测试输入或重连：发送节拍不会自己走，画面和报文都不动。
   * 补跑几个节拍（C 运行库先删后加，且按游标分批），让改值立刻体现在客户端画面和发送记录里。 */
  function flushPaused() {
    if (!simulation || !simulationSettings || simulationSettings.playing) return;
    simulation.advance(8 * 34);
    renderSimulation();
  }

  /* 暂停时把还没发完的初始/重连内容补发到客户端：C 运行库每拍最多 1 包，
   * 逐拍推进直到在屏数量曾经达到本帧图元总数（最多 80 拍），避免面板停在半块画布上。
   * 注意 replace 策略会先删后加，在屏数量会短暂回落，所以看“出现过的最大值”。 */
  function settlePaused() {
    if (!simulation || !simulationSettings || simulationSettings.playing || !settleTarget) return;
    let peak = -1;
    for (let i = 0; i < 80 && peak < settleTarget; i++) {
      simulation.advance(34);
      peak = Math.max(peak, simulation.figures.length);
    }
  }

  function play() {
    if (!simulation || timer) return;
    simulationSettings.playing = true;
    let last = performance.now();
    timer = setInterval(() => {
      const now = performance.now();
      simulation.advance(Math.min(150, now - last));
      last = now;
      renderSimulation();
    }, 50);
    $('previewRun').textContent = '暂停';
    $('previewStep').disabled = true;
  }

  function renderSimulation() {
    if (!simulation) return;
    const figures = simulation.figures;
    window.View.setRuntime(figures);
    const { packets, bytes } = simulation.byteStats;
    $('fwsimState').textContent = `${simulationEngine} · ${Math.round(simulation.clock)} ms · ${figures.length} 个在屏 · ${packets} 包 · ${bytes} B`;
    $('fwsimCount').textContent = `${packets} 包`;
    const log = $('fwsimLog');
    if (!log.closest('details').open) return;
    log.replaceChildren(...simulation.packets.slice(-24).reverse().map(packet => {
      const line = document.createElement('button');
      line.type = 'button';
      line.className = 'fwsim-line';
      line.setAttribute('aria-pressed', String(selectedPacket === packet));
      const names = (packet.figs || []).map(figure => figure.name).join(' ');
      line.textContent = `${Math.round(packet.t)} ms · ${packet.op} · ${packet.byteLen} B ${names}`;
      line.addEventListener('click', () => {
        selectedPacket = packet;
        showPacket(packet);
        for (const row of log.children) row.setAttribute('aria-pressed', String(row === line));
      });
      return line;
    }));
  }

  function showPacket(packet) {
    if (!packet) {
      $('previewPacket').hidden = true;
      return;
    }
    const trace = packet.trace || {};
    const address = trace.sender == null ? '' : `${trace.sender} → ${trace.receiver}`;
    const outcome = trace.reason || (trace.ok === false ? '被拒绝' : '已解码');
    const messages = (trace.results || []).map(result => [
      result.name, result.kind,
      result.colorIgnored && '颜色未变',
      result.textTail && '残留文字',
    ].filter(Boolean).join(' · '));
    const bytes = Array.from(packet.frames[0] || [], byte => byte.toString(16).padStart(2, '0')).join(' ').toUpperCase();
    const meta = [address, trace.seq == null ? '' : `序号 ${trace.seq}`, outcome].filter(Boolean);
    $('previewPacket').hidden = false;
    $('previewPacket').textContent = [meta.join(' · '), ...messages, bytes].join('\n');
  }

  function signalOptions(project, figures) {
    const box = $('fwsimControls');
    const dynamic = RMU.Dynamic.ensure(project);
    const overrides = simulationSettings.overrides;
    const ids = new Set(figures.filter(figure => !figure.hidden && figure.dyn?.enabled).map(figure => figure.dyn.signal));
    const signals = dynamic.signals.filter(signal => ids.has(signal.id));
    const importedFields = new Map((project.cLogic?.fields || []).map(field =>
      ['cimp_' + String(field.key || '').replace(/[^A-Za-z0-9_]/g, '_').slice(0, 18), field]));
    const controls = new Map();
    box.replaceChildren();
    if (!signals.length) {
      box.textContent = '当前帧没有绑定信号。';
      return;
    }
    if (project.scenarios?.length && importedFields.size) {
      const field = document.createElement('label');
      const label = document.createElement('span');
      const presets = document.createElement('select');
      field.className = 'workbench-field';
      label.textContent = '已保存场景';
      presets.className = 'select';
      presets.append(new Option('选择场景…', ''), ...project.scenarios.map((scene, i) => new Option(scene.name, i)));
      presets.addEventListener('change', () => {
        if (!presets.value) return;
        const scene = project.scenarios[Number(presets.value)];
        for (const [id, control] of controls) {
          const value = scene.values?.[importedFields.get(id)?.key];
          if (!Number.isFinite(value)) continue;
          control.value = value < 0 ? '' : value;
          control.dispatchEvent(new Event('change'));
        }
      });
      field.append(label, presets);
      box.appendChild(field);
    }
    for (const signal of signals) {
      const row = document.createElement('label');
      const label = document.createElement('span');
      const control = document.createElement(signal.wave === 'step' ? 'select' : 'input');
      row.className = 'workbench-field';
      label.textContent = signal.name + (signal.unit ? ` (${signal.unit})` : '');
      control.className = 'select';
      control.name = signal.id;
      if (signal.source) {
        /* 真实工程数据来源：悬停即可确认这个模拟项对应哪条遥测/控制状态。 */
        label.title = signal.source;
        control.title = signal.source;
      }
      if (overrides.has(signal.id)) {
        const saved = overrides.get(signal.id);
        if (saved === null) delete dynamic.overrides[signal.id];
        else dynamic.overrides[signal.id] = Math.max(signal.min, Math.min(signal.max, saved));
      }
      if (control.tagName === 'SELECT') {
        const field = importedFields.get(signal.id);
        control.append(new Option('自动', ''), ...(signal.steps || []).map(value => {
          const option = field?.options?.[value];
          return new Option(option?.label || option?.text || option?.name || signal.stepLabels?.[value] || value, value);
        }));
      } else {
        control.type = 'number';
        control.placeholder = '自动';
        control.min = signal.min;
        control.max = signal.max;
        control.step = 'any';
      }
      control.value = dynamic.overrides[signal.id] ?? '';
      control.addEventListener('change', () => {
        if (control.value === '') delete dynamic.overrides[signal.id];
        else dynamic.overrides[signal.id] = Math.max(signal.min, Math.min(signal.max, Number(control.value)));
        overrides.set(signal.id, dynamic.overrides[signal.id] ?? null);
        if (control.value !== '') control.value = dynamic.overrides[signal.id];
        flushPaused();
      });
      controls.set(signal.id, control);
      row.append(label, control);
      box.appendChild(row);
    }
  }

  function openSimulation({ reset = false } = {}) {
    const Model = window.Model;
    const source = Model.s.project;
    const frame = Model.cur();
    const key = JSON.stringify([window.ProjectStore.activeId(), frame]);
    const updatePolicy = $('previewUpdatePolicy').value;
    const team = $('previewTeam').value;
    const signature = JSON.stringify([key, source.robotId, source.frames[frame], source.dynamic,
      source.cLogic?.fields, source.scenarios, updatePolicy, team]);
    if (!reset && simulation && signature === simulationSignature) {
      renderSimulation();
      if (simulationSettings.playing) play();
      return;
    }
    suspendSimulation();
    simulation = null;
    selectedPacket = null;
    simulationSignature = signature;
    if (!settingsByFrame.has(key)) settingsByFrame.set(key, { playing: true, overrides: new Map() });
    simulationSettings = settingsByFrame.get(key);
    if (reset) simulationSettings.overrides.clear();
    const project = JSON.parse(JSON.stringify(source));
    const figures = project.frames[frame] || [];
    settleTarget = (RMU.projectFigures ? RMU.projectFigures(figures) : figures).length;
    signalOptions(project, figures);
    const diagnostic = updatePolicy === 'change';
    simulationEngine = diagnostic ? 'CHANGE 诊断' : 'C 运行库';
    $('simulationError').hidden = true;
    $('previewRun').disabled = false;
    $('previewStep').disabled = false;
    $('fwsimReconnect').disabled = false;
    $('fwsimExport').disabled = false;
    try {
      const teamOffset = team === 'blue' ? 100 : 0;
      const options = { frame, robotId: project.robotId + teamOffset };
      simulation = diagnostic
        ? RMU.FwSim.createSession(project, {
            ...options, updatePolicy, clearOnBoot: true, redraw: true,
            sample: elapsed => figures.map(figure => RMU.figureRole(figure) === 'dynamic'
              ? RMU.Dynamic.apply(figure, project, elapsed / 1000) : figure),
          })
        : RMU.WasmPreview.createSession(project, options);
      simulation.boot();
    } catch (error) {
      simulation = null;
      window.View.setRuntime([]);
      $('simulationError').textContent = error.message;
      $('simulationError').hidden = false;
      $('fwsimState').textContent = simulationEngine + ' · 启动失败';
      $('previewRun').disabled = true;
      $('previewStep').disabled = true;
      $('fwsimReconnect').disabled = true;
      $('fwsimExport').disabled = true;
      $('fwsimLog').replaceChildren();
      showPacket(null);
      return;
    }
    showPacket(null);
    renderSimulation();
    if (simulationSettings.playing) play();
    else { pause(); settlePaused(); renderSimulation(); }
  }

  function selectSource() {
    const source = $('previewSelect').value;
    suspendSimulation();
    window.SerialUI?.stopPreview?.();
    $('previewDesign').hidden = source !== 'design';
    $('modalSerial').hidden = source === 'design';
    $('previewFile').hidden = source !== 'file';
    $('previewSerial').hidden = source !== 'serial';
    if (source === 'design') openSimulation();
    else {
      window.View.setRuntime([]);
      window.SerialUI?.activate?.(source);
    }
  }

  function activate(next) {
    if (active === next) return;
    const View = window.View;
    const previous = active;
    if (previous !== 'firmware') views[previous] = { zoom: View.zoom, panX: View.panX, panY: View.panY };
    if (previous === 'preview') {
      suspendSimulation();
      window.SerialUI?.stopPreview?.();
    }
    active = next;
    $('workbench').dataset.active = next;
    $('workspaceDesign').hidden = next !== 'design';
    $('workspaceInspector').hidden = next !== 'design';
    $('workspaceCanvas').hidden = next === 'firmware';
    $('workspacePreview').hidden = next !== 'preview';
    $('workspaceFirmware').hidden = next !== 'firmware';
    for (const button of $('workspaceNav').querySelectorAll('[data-workspace]')) {
      if (button.dataset.workspace === next) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    $('canvasFrame').textContent = next === 'preview' ? '选手客户端' : window.Model.cur();
    $('hudEmpty').hidden = next !== 'design' || window.Model.curFigs().length > 0;
    if (next === 'firmware') {
      updateFirmware();
    } else {
      if (next === 'preview') selectSource();
      View.resize();
      if (views[next]) Object.assign(View, views[next]);
      else View.fit();
      View.render();
    }
  }

  function initialize(toast) {
    notify = toast;
    $('canvasFrame').textContent = window.Model.cur();
    $('workspaceNav').addEventListener('click', event => {
      const button = event.target.closest('[data-workspace]');
      if (button) activate(button.dataset.workspace);
    });
    $('previewSelect').addEventListener('change', selectSource);
    $('previewRun').addEventListener('click', () => timer ? pause() : play());
    $('previewStep').addEventListener('click', () => {
      if (!simulation) return;
      simulation.advance(34);
      renderSimulation();
    });
    for (const setting of ['previewUpdatePolicy', 'previewTeam']) {
      $(setting).addEventListener('change', () => openSimulation());
    }
    $('fwsimReset').addEventListener('click', () => openSimulation({ reset: true }));
    $('fwsimReconnect').addEventListener('click', () => {
      if (!simulation) return;
      simulation.reconnect();
      /* 暂停时重连：客户端已清空，但发送节拍停着。补跑到恢复完，否则面板会停在空画布上。 */
      settlePaused();
      renderSimulation();
    });
    $('fwsimLog').closest('details').addEventListener('toggle', renderSimulation);
    $('fwsimExport').addEventListener('click', () => {
      if (!simulation || !simulation.byteFrames.length) return;
      const capture = simulation.capture();
      download(new Blob([JSON.stringify(capture, null, 2)], { type: 'application/json' }), 'rmui-simulation.json');
    });
    const ratio = $('fwsimCellRatio');
    try {
      const preference = localStorage.getItem('rmjitui.cellRatio');
      if (Array.from(ratio.options).some(option => option.value === preference)) ratio.value = preference;
    } catch (_) { /* Private storage can be unavailable. */ }
    RMU.CELL_RATIO = Number(ratio.value);
    ratio.addEventListener('change', () => {
      RMU.CELL_RATIO = Number(ratio.value);
      try { localStorage.setItem('rmjitui.cellRatio', ratio.value); } catch (_) { /* Optional preference. */ }
      window.View.invalidate();
    });
    $('firmwareBackend').addEventListener('change', updateFirmware);
    $('firmwareDownload').addEventListener('click', () => {
      if (generated?.ok) {
        download(createZip(generated.files), 'rmui-firmware.zip');
        notify('固件源码包已生成');
      }
    });
    $('firmwareDownloadLegacy').addEventListener('click', () => download(createZip(legacyFiles()), 'rmui-legacy-code.zip'));
    window.Model.on(event => {
      if (active === 'design') $('canvasFrame').textContent = window.Model.cur();
      if (active === 'firmware' && (event.changed || event.structure || event.frame || event.meta)) updateFirmware();
      if (active === 'preview' && $('previewSelect').value === 'design' &&
          (event.project || event.frame || event.changed || event.structure || event.meta)) {
        openSimulation();
      }
    });
  }

  window.Workbench = { initialize, activate, current: () => active, pause };
})();
