/* ============================================================
 * RM-JIT-UI / elf.js —— 从 .elf / .axf 固件里提取 0x0301 UI
 *
 * ELF 是编译产物，里面没有 C 源码；这里做三件事：
 *   1. 扫描所有数据段，找 CRC 完整的 0x0301 帧（最可靠）
 *   2. 找不到整帧时，找不带帧头的 0x0301 payload（6B 内容头 + 图形）
 *   3. 再找不到时，按 15B 图形记录做启发式扫描（可能不完整）
 *
 * 只读解析，不执行固件。运行时才拼出来的 UI 无法从 ELF 静态恢复。
 * ============================================================ */
'use strict';
(function() {
const RMU = window.RMU;
const TYPES = ['line', 'rect', 'round', 'ellipse', 'arc', 'float', 'int', 'text'];
const CONTENT_IDS = new Set([0x0100, 0x0101, 0x0102, 0x0103, 0x0104, 0x0110]);
const MACHINES = {
  3: 'x86', 8: 'MIPS', 20: 'PowerPC', 40: 'ARM', 62: 'x86-64', 183: 'AArch64', 243: 'RISC-V',
};
const MAX_SECTIONS = 8192;
const MAX_SCAN_BYTES = 64 * 1024 * 1024;
const MAX_FRAMES = 8000;
const MAX_PAYLOADS = 4000;
const MAX_FIGURES = 400;

function u8(bytes, off) {
  if (off < 0 || off >= bytes.length) throw new Error('ELF 越界');
  return bytes[off];
}
function dvOf(bytes) { return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); }
function need(dv, off, len) {
  if (off < 0 || len < 0 || off + len > dv.byteLength) throw new Error('ELF 越界');
}
function r16(dv, off, le) { need(dv, off, 2); return dv.getUint16(off, le); }
function r32(dv, off, le) { need(dv, off, 4); return dv.getUint32(off, le); }
function r64(dv, off, le) {
  need(dv, off, 8);
  const v = dv.getBigUint64(off, le);
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('ELF 偏移过大');
  return Number(v);
}
function cstr(bytes, off, max) {
  if (off < 0 || off >= bytes.length) return '';
  let out = '';
  const end = Math.min(bytes.length, off + (max || 256));
  for (let i = off; i < end; i++) {
    const c = bytes[i];
    if (!c) break;
    out += String.fromCharCode(c);
  }
  return out;
}
function hexKey(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += bytes[i].toString(16).padStart(2, '0');
  return s;
}

function parseElf(input) {
  const bytes = input instanceof Uint8Array ? input
    : input instanceof ArrayBuffer ? new Uint8Array(input)
      : ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
        : null;
  if (!bytes || bytes.length < 52) throw new Error('不是有效的 ELF：文件太小');
  if (bytes[0] !== 0x7f || bytes[1] !== 0x45 || bytes[2] !== 0x4c || bytes[3] !== 0x46) {
    throw new Error('不是 ELF 文件（魔数应为 7F 45 4C 46）');
  }
  const cls = bytes[4], enc = bytes[5];
  if (cls !== 1 && cls !== 2) throw new Error('不支持的 ELF 类型（class=' + cls + '）');
  if (enc !== 1 && enc !== 2) throw new Error('不支持的 ELF 字节序（data=' + enc + '）');
  const is64 = cls === 2;
  const le = enc === 1;
  const dv = dvOf(bytes);
  const machine = r16(dv, 18, le);
  const shoff = is64 ? r64(dv, 40, le) : r32(dv, 32, le);
  const shentsize = r16(dv, is64 ? 58 : 46, le);
  let shnum = r16(dv, is64 ? 60 : 48, le);
  const shstrndx = r16(dv, is64 ? 62 : 50, le);
  const sections = [];

  if (shoff && shnum) {
    const expect = is64 ? 64 : 40;
    const ent = shentsize >= expect ? shentsize : expect;
    const max = Math.min(shnum, MAX_SECTIONS, Math.floor((bytes.length - shoff) / ent));
    let raw = [];
    for (let i = 0; i < max; i++) {
      const base = shoff + i * ent;
      if (base + expect > bytes.length) break;
      const sh = is64 ? {
        nameOff: r32(dv, base, le), type: r32(dv, base + 4, le), flags: r64(dv, base + 8, le),
        addr: r64(dv, base + 16, le), offset: r64(dv, base + 24, le), size: r64(dv, base + 32, le),
        link: r32(dv, base + 40, le), info: r32(dv, base + 44, le), entsize: r64(dv, base + 56, le),
      } : {
        nameOff: r32(dv, base, le), type: r32(dv, base + 4, le), flags: r32(dv, base + 8, le),
        addr: r32(dv, base + 12, le), offset: r32(dv, base + 16, le), size: r32(dv, base + 20, le),
        link: r32(dv, base + 24, le), info: r32(dv, base + 28, le), entsize: r32(dv, base + 36, le),
      };
      if (sh.type === 8 || !sh.size) { raw.push(sh); continue; } /* NOBITS */
      if (sh.offset > bytes.length) { raw.push(sh); continue; }
      const size = Math.min(sh.size, bytes.length - sh.offset);
      sh.data = bytes.subarray(sh.offset, sh.offset + size);
      sh.size = size;
      raw.push(sh);
    }
    const strSec = shstrndx < raw.length ? raw[shstrndx] : null;
    const strData = strSec && strSec.data ? strSec.data : null;
    for (const sh of raw) {
      sh.name = strData ? cstr(strData, sh.nameOff, 128) : '';
      sections.push(sh);
    }
  } else {
    /* 没有 section header 的固件：退回 program header 的 PT_LOAD */
    const phoff = is64 ? r64(dv, 32, le) : r32(dv, 28, le);
    const phentsize = r16(dv, is64 ? 54 : 42, le);
    const phnum = r16(dv, is64 ? 56 : 44, le);
    const expect = is64 ? 56 : 32;
    const ent = phentsize >= expect ? phentsize : expect;
    const max = Math.min(phnum, 512, Math.floor((bytes.length - phoff) / ent));
    for (let i = 0; i < max && phoff; i++) {
      const base = phoff + i * ent;
      if (base + expect > bytes.length) break;
      const type = r32(dv, base, le);
      if (type !== 1) continue;
      const off = is64 ? r64(dv, base + 8, le) : r32(dv, base + 4, le);
      const size = is64 ? r64(dv, base + 32, le) : r32(dv, base + 16, le);
      if (!size || off > bytes.length) continue;
      const len = Math.min(size, bytes.length - off);
      sections.push({ name: '.seg' + i, type: 1, flags: 0, addr: 0, offset: off, size: len, link: 0, entsize: 0, data: bytes.subarray(off, off + len) });
    }
  }

  return { bytes, dv, is64, le, machine, sections };
}

/* ---------- 0x0301 整帧 ---------- */
function fullFrames(elf) {
  const out = [];
  let scanned = 0;
  for (const sec of elf.sections) {
    if (!sec.data || !sec.data.length || /^\.(shstrtab|symtab|strtab|comment|debug|ARM\.attributes)/i.test(sec.name)) continue;
    if (scanned > MAX_SCAN_BYTES) break;
    const room = MAX_SCAN_BYTES - scanned;
    const buf = sec.data.length > room ? sec.data.subarray(0, room) : sec.data;
    scanned += buf.length;
    for (let i = 0; i + 9 <= buf.length; i++) {
      if (buf[i] !== 0xA5) continue;
      const len = buf[i + 1] | (buf[i + 2] << 8);
      if (len < 6 || len > 118) continue;
      const total = 9 + len;
      if (i + total > buf.length) continue;
      const frame = buf.subarray(i, i + total);
      if (RMU.crc8(frame.subarray(0, 4)) !== frame[4]) continue;
      if (frame[5] !== 0x01 || frame[6] !== 0x03) continue;
      if (RMU.crc16(frame.subarray(0, 7 + len)) !== (frame[7 + len] | (frame[8 + len] << 8))) continue;
      const data = frame.subarray(7, 7 + len);
      const cid = data[0] | (data[1] << 8);
      if (!CONTENT_IDS.has(cid)) continue;
      out.push({ frame, section: sec.name, offset: i, contentId: cid });
      if (out.length >= MAX_FRAMES) return out;
      i += total - 1;
    }
  }
  return out;
}

/* ---------- 没有帧头时：6B 内容头 + 图形 ---------- */
function rawPayloads(elf) {
  const out = [];
  if (!RMU.unpackUiFigure) return out;
  for (const sec of elf.sections) {
    if (!sec.data || !sec.data.length) continue;
    const buf = sec.data;
    for (let i = 0; i + 21 <= buf.length; i++) {
      const cid = buf[i] | (buf[i + 1] << 8);
      const sender = buf[i + 2] | (buf[i + 3] << 8);
      const receiver = buf[i + 4] | (buf[i + 5] << 8);
      const headerOk = (sender === 0 && receiver === 0) || (sender >= 1 && sender <= 120 && receiver === sender + 0x100);
      if (!headerOk) continue;
      if (cid === 0x0110) {
        const u = figureAt(buf, i + 6);
        if (!u || u.operate !== 1) continue;
        const total = 6 + 15 + Math.min(30, u.bLen || 0);
        if (i + total > buf.length) continue;
        let textOk = true;
        for (let k = i + 21; k < i + total; k++) {
          if (buf[k] && (buf[k] < 0x20 || buf[k] > 0x7e)) { textOk = false; break; }
        }
        if (!textOk) continue;
        out.push({ data: buf.subarray(i, i + total), contentId: cid, section: sec.name, offset: i });
        if (out.length >= MAX_PAYLOADS) return out;
        i += total - 1;
        continue;
      }
      if (cid < 0x0101 || cid > 0x0104) continue;
      const n = cid === 0x0101 ? 1 : cid === 0x0102 ? 2 : cid === 0x0103 ? 5 : 7;
      const needLen = 6 + n * 15;
      if (i + needLen > buf.length) continue;
      let ok = true;
      for (let k = 0; k < n; k++) {
        const u = figureAt(buf, i + 6 + k * 15);
        if (!u || u.operate !== 1) { ok = false; break; }
      }
      if (!ok) continue;
      out.push({ data: buf.subarray(i, i + needLen), contentId: cid, section: sec.name, offset: i });
      if (out.length >= MAX_PAYLOADS) return out;
      i += needLen - 1;
    }
  }
  return out;
}

function figureAt(buf, off) {
  if (!RMU.unpackUiFigure || off < 0 || off + 15 > buf.length) return null;
  const raw = buf.subarray(off, off + 15);
  for (let i = 0; i < 3; i++) {
    if (raw[i] < 0x20 || raw[i] > 0x7e) return null;
  }
  if (raw[0] === 0x20 && raw[1] === 0x20 && raw[2] === 0x20) return null;
  const u = RMU.unpackUiFigure(raw, 0);
  if (!u || !u.operate || u.operate === 3 || !u.fig) return null;
  if (!TYPES.includes(u.fig.type)) return null;
  if (u.fig.width > 1000 || u.fig.layer > 15) return null;
  const f = u.fig;
  if (f.x > 1920 || f.y > 1080) return null;
  if ((f.type === 'line' || f.type === 'rect') && (f.x2 > 1920 || f.y2 > 1080)) return null;
  if (f.type === 'round' && f.r > 1000) return null;
  if ((f.type === 'ellipse' || f.type === 'arc') && (f.rx > 1920 || f.ry > 1080)) return null;
  return u;
}

/* ---------- 最末兜底：连续 15B 图形表 ---------- */
function figureRuns(elf) {
  const runs = [];
  if (!RMU.unpackUiFigure) return runs;
  for (const sec of elf.sections) {
    if (!/^\.(rodata|data)$/i.test(sec.name)) continue;
    if (!sec.data || !sec.data.length) continue;
    const buf = sec.data;
    for (let i = 0; i + 90 <= buf.length; i++) {
      const first = figureAt(buf, i);
      if (!first) continue;
      const figs = [first];
      const names = new Set([first.name]);
      let j = i + 15;
      while (j + 15 <= buf.length && figs.length < MAX_FIGURES) {
        const u = figureAt(buf, j);
        if (!u) break;
        figs.push(u);
        names.add(u.name);
        j += 15;
      }
      if (figs.length >= 6 && names.size >= 4) {
        runs.push({ figs, section: sec.name, offset: i });
        i = j - 1;
      }
    }
  }
  return runs;
}

function applyEvent(mirror, ev) {
  if (ev.type === 'clearAll') { mirror.clear(); return; }
  if (ev.type === 'clearLayer') {
    for (const [k, f] of [...mirror]) if (f.layer === ev.layer) mirror.delete(k);
    return;
  }
  if (ev.type === 'remove') { mirror.delete(ev.key); return; }
  const f = Object.assign({}, ev.fig);
  delete f._rxKey;
  if (ev.name) f.name = ev.name;
  mirror.set(ev.key, f);
}

function mirrorFromFrames(frames) {
  const mirror = new Map();
  if (!RMU.decodeSerialPacket) throw new Error('ELF 解析需要 serial.js');
  for (const item of frames) {
    const len = item.frame.length - 9;
    const data = item.frame.subarray(7, 7 + len);
    const decoded = RMU.decodeSerialPacket(data, item.frame);
    for (const ev of decoded.events || []) applyEvent(mirror, ev);
  }
  return mirror;
}

function mirrorFromPayloads(payloads) {
  const mirror = new Map();
  for (const item of payloads) {
    const decoded = RMU.decodeSerialPacket(item.data, null);
    for (const ev of decoded.events || []) applyEvent(mirror, ev);
  }
  return mirror;
}

function figsFromRuns(runs) {
  const map = new Map();
  for (const run of runs) {
    for (const u of run.figs) {
      const f = Object.assign({}, u.fig);
      delete f._rxKey;
      if (!f.name) continue;
      const key = f.name + '|' + f.type;
      if (!map.has(key)) map.set(key, f);
    }
  }
  return [...map.values()];
}

function uniqueFigs(figs) {
  const out = [];
  const used = new Set();
  for (const f of figs) {
    let name = String(f.name || '').slice(0, 3) || RMU.nextName(out);
    let n = 1;
    while (used.has(name)) {
      name = (String(f.name || 'U').slice(0, 2) + String.fromCharCode(65 + (n++ % 26))).slice(0, 3);
    }
    used.add(name);
    const fig = Object.assign({}, f, { name, label: f.label || name });
    if (fig.type === 'text') fig.cell = true;
    out.push(fig);
    if (out.length >= MAX_FIGURES) break;
  }
  return out;
}

function importElf(input, filename) {
  const elf = parseElf(input);
  const warnings = [];
  let frames = fullFrames(elf);
  let payloads = [];
  let runs = [];
  let dwarf = null;
  let mode = '0x0301 整帧（CRC 校验通过）';
  let mirror = new Map();

  if (frames.length) {
    mirror = mirrorFromFrames(frames);
  } else if (RMU.extractDwarfFigures) {
    try { dwarf = RMU.extractDwarfFigures(elf); }
    catch (e) { warnings.push('DWARF 解析失败: ' + (e && e.message || e)); }
  }

  if (!frames.length && dwarf && dwarf.figs && dwarf.figs.length) {
    mode = `DWARF 初始化绘制（${dwarf.functionName || 'ui_init'}，${dwarf.callCount || 0} 次）`;
  } else if (!frames.length) {
    payloads = rawPayloads(elf);
    if (payloads.length) {
      mode = '0x0301 payload（无帧头）';
      mirror = mirrorFromPayloads(payloads);
      warnings.push('未找到 CRC 完整帧，已按 0x0301 内容头提取；坐标/文本可能不完整');
    }
  }

  let figs = dwarf && dwarf.figs && dwarf.figs.length ? dwarf.figs : [...mirror.values()];
  const hasDebugInfo = elf.sections.some(s => s.name === '.debug_info');
  if (!figs.length && !hasDebugInfo) {
    runs = figureRuns(elf);
    if (runs.length) {
      mode = '15B 图形结构启发式';
      figs = figsFromRuns(runs);
      warnings.push('未找到完整 0x0301 数据，使用图形结构启发式提取；可能混入非 UI 数据');
    }
  }

  figs = uniqueFigs(figs);
  if (!figs.length) {
    const why = hasDebugInfo
      ? 'ELF 有调试信息，但没有找到可恢复的初始化绘制调用（可能被优化/运行时拼装）'
      : 'ELF 中没有找到可识别的 0x0301 UI 数据';
    throw new Error(`${why}。请用虚拟串口运行固件，或导入 C 源码`);
  }

  const project = RMU.emptyProject();
  project.frames = { default: figs };
  project.cur = 'default';
  project.components = [];
  project.robotSeason = 2027;
  project.bg = Object.assign({}, project.bg, { enabled: false, custom: null });
  const machine = MACHINES[elf.machine] || ('machine ' + elf.machine);
  if (dwarf && dwarf.states && dwarf.states.length && RMU.applyCLogic) {
    project.cLogic = { fields: dwarf.states };
    RMU.applyCLogic(project, project.cLogic);
  }
  project.meta = {
    teamName: '',
    source: String(filename || 'ELF'),
    note: `从 ELF 提取 · ${machine} · ${mode} · ${figs.length} 图`,
  };
  Object.defineProperty(project, '_importInfo', {
    value: {
      total: figs.length,
      frames: 1,
      fromElf: true,
      sourceName: String(filename || ''),
      machine,
      sections: elf.sections.length,
      framesFound: frames.length,
      payloadsFound: payloads.length,
      runsFound: runs.length,
      dwarfFunction: dwarf && dwarf.functionName || '',
      dwarfCalls: dwarf && dwarf.callCount || 0,
      states: dwarf && dwarf.states ? dwarf.states.length : 0,
      mode,
      warnings,
    },
    enumerable: false,
  });
  return project;
}

RMU.parseElf = parseElf;
RMU.importElf = importElf;
})();
