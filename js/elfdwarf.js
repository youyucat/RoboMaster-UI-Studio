/* ============================================================
 * RM-JIT-UI / elfdwarf.js —— 从 ELF 的 DWARF 调用点恢复静态 UI
 *
 * 很多固件不在 flash 里存 0x0301 帧，而是在 ui_init() 里调用
 * referee_ui_line_draw / char_draw(...)。GCC/Clang 的 -g 会生成
 * DW_TAG_GNU_call_site 参数表；这里读取它，把初始化函数的绘制调用
 * 还原成图形，不需要执行固件。
 *
 * 只提取“初始化时带常量参数”的绘制调用；运行时传感器数值/状态
 * 仍需要串口或 C 源码。
 * ============================================================ */
'use strict';
(function() {
const RMU = window.RMU;
const TYPES = ['line', 'rect', 'round', 'ellipse', 'arc', 'float', 'int', 'text'];
const COLORS = ['main', 'yellow', 'green', 'orange', 'purple', 'pink', 'cyan', 'black', 'white'];

function extractDwarfFigures(elf) {
  if (!elf || !elf.sections) return { figs: [], reason: 'no ELF' };
  const find = name => elf.sections.find(s => s.name === name);
  const debugInfo = find('.debug_info');
  const debugAbbrev = find('.debug_abbrev');
  const debugStr = find('.debug_str');
  const symtab = find('.symtab');
  const strtab = find('.strtab');
  if (!debugInfo || !debugAbbrev || !symtab || !strtab) return { figs: [], reason: '无 DWARF / 符号表' };
  const le = elf.le !== false;
  const u16 = (d, o) => le ? (d[o] | (d[o + 1] << 8)) : ((d[o] << 8) | d[o + 1]);
  const u32 = (d, o) => le
    ? ((d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0)
    : (((d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3]) >>> 0);
  const u64 = (d, o) => le
    ? Number(BigInt(u32(d, o)) | (BigInt(u32(d, o + 4)) << 32n))
    : Number((BigInt(u32(d, o)) << 32n) | BigInt(u32(d, o + 4)));
  function uleb(d, o) {
    let v = 0, shift = 0, c;
    do { c = d[o++]; v += (c & 0x7f) * Math.pow(2, shift); shift += 7; } while (c & 0x80);
    return { v: v >>> 0, o };
  }
  function sleb(d, o) {
    let v = 0, shift = 0, c;
    do { c = d[o++]; v |= (c & 0x7f) << shift; shift += 7; } while (c & 0x80);
    if (shift < 32 && (c & 0x40)) v |= (~0 << shift);
    return { v, o };
  }
  function cstr(d, o) {
    let s = '';
    while (o < d.length && d[o]) s += String.fromCharCode(d[o++]);
    return { s, o: o + 1 };
  }

  /* 函数符号范围 */
  const symbolNames = new Map();
  const ranges = [];
  const ent = symtab.entsize || (elf.is64 ? 24 : 16);
  for (let off = 0; off + ent <= symtab.data.length; off += ent) {
    const nameOff = u32(symtab.data, off);
    const value = (elf.is64 ? u64(symtab.data, off + 8) : u32(symtab.data, off + 4)) & ~1;
    const info = symtab.data[off + (elf.is64 ? 4 : 12)];
    if (!value) continue;
    const nm = cstr(strtab.data, nameOff).s;
    if (!nm) continue;
    const type = info & 0xf;
    if (type === 2 || /draw|ui|referee/i.test(nm)) symbolNames.set(value, nm);
    if (type === 2) {
      const size = elf.is64 ? u64(symtab.data, off + 16) : u32(symtab.data, off + 8);
      ranges.push({ value, size: size || 0, name: nm });
    }
  }
  function funcAt(pc) {
    let best = null;
    for (const r of ranges) {
      if (pc >= r.value && pc < r.value + r.size && (!best || r.size < best.size)) best = r;
    }
    if (best) return best.name;
    for (const r of ranges) {
      if (pc >= r.value && (!best || r.value > best.value)) best = r;
    }
    return best ? best.name : '';
  }

  /* abbrev */
  function parseAbbrev(offset) {
    const map = new Map();
    let o = offset;
    const d = debugAbbrev.data;
    while (o < d.length) {
      const code = uleb(d, o); o = code.o;
      if (!code.v) break;
      const tag = uleb(d, o); o = tag.o;
      const children = d[o++];
      const attrs = [];
      while (true) {
        const at = uleb(d, o); o = at.o;
        const form = uleb(d, o); o = form.o;
        if (!at.v && !form.v) break;
        let implicit = null;
        if (form.v === 0x21) { const s = sleb(d, o); o = s.o; implicit = s.v; }
        attrs.push({ at: at.v, form: form.v, implicit });
      }
      map.set(code.v, { tag: tag.v, children: !!children, attrs });
    }
    return map;
  }

  /* 段/地址 */
  function sectionOfVa(va) {
    for (const s of elf.sections) {
      if (s.data && s.addr && va >= s.addr && va < s.addr + s.data.length) return s;
    }
    return null;
  }
  function readU32Va(va) {
    const s = sectionOfVa(va);
    return s ? u32(s.data, va - s.addr) : null;
  }
  function readStrVa(va) {
    const s = sectionOfVa(va);
    return s ? cstr(s.data, va - s.addr).s : '';
  }
  function vaBytes(va, len) {
    const s = sectionOfVa(va);
    return s ? s.data.subarray(va - s.addr, va - s.addr + len) : null;
  }

  /* DWARF form / expr */
  let cu = { addrSize: 4 };
  function readForm(d, o, form, implicit) {
    switch (form) {
      case 0x01: { const v = cu.addrSize === 8 ? u64(d, o) : u32(d, o); return { v, o: o + cu.addrSize }; }
      case 0x03: { const n = u16(d, o); return { v: d.subarray(o + 2, o + 2 + n), o: o + 2 + n }; }
      case 0x04: { const n = u32(d, o); return { v: d.subarray(o + 4, o + 4 + n), o: o + 4 + n }; }
      case 0x05: return { v: u16(d, o), o: o + 2 };
      case 0x06: return { v: u32(d, o), o: o + 4 };
      case 0x07: return { v: u64(d, o), o: o + 8 };
      case 0x08: { const s = cstr(d, o); return { v: s.s, o: s.o }; }
      case 0x09: { const n = uleb(d, o); return { v: d.subarray(n.o, n.o + n.v), o: n.o + n.v }; }
      case 0x0a: { const n = d[o]; return { v: d.subarray(o + 1, o + 1 + n), o: o + 1 + n }; }
      case 0x0b: return { v: d[o], o: o + 1 };
      case 0x0c: return { v: d[o], o: o + 1 };
      case 0x0d: { const s = sleb(d, o); return { v: s.v, o: s.o }; }
      case 0x0e: {
        const off = u32(d, o);
        const s = debugStr ? cstr(debugStr.data, off).s : '';
        return { v: s, o: o + 4 };
      }
      case 0x0f: { const s = uleb(d, o); return { v: s.v, o: s.o }; }
      case 0x10: return { v: u32(d, o), o: o + cu.addrSize };
      case 0x11: return { v: d[o], o: o + 1 };
      case 0x12: return { v: u16(d, o), o: o + 2 };
      case 0x13: return { v: u32(d, o), o: o + 4 };
      case 0x14: return { v: u64(d, o), o: o + 8 };
      case 0x15: { const s = uleb(d, o); return { v: s.v, o: s.o }; }
      case 0x17: return { v: u32(d, o), o: o + 4 };
      case 0x18: { const n = uleb(d, o); return { v: d.subarray(n.o, n.o + n.v), o: n.o + n.v }; }
      case 0x19: return { v: true, o };
      case 0x1e: return { v: d.subarray(o, o + 16), o: o + 16 };
      case 0x1f: return { v: u32(d, o), o: o + 4 };
      case 0x21: return { v: implicit, o };
      default: throw new Error('未支持 DWARF form 0x' + form.toString(16));
    }
  }
  function readExpr(d) {
    if (!d || !d.length) return { kind: 'unknown' };
    const op = d[0];
    if (op >= 0x30 && op <= 0x4f) return { kind: 'const', value: op - 0x30 };
    if (op >= 0x50 && op <= 0x6f) return { kind: 'reg', reg: op - 0x50 };
    if (op >= 0x70 && op <= 0x8f) { const s = sleb(d, 1); return { kind: 'breg', reg: op - 0x70, offset: s.v }; }
    if (op === 0x03) return { kind: 'addr', value: cu.addrSize === 8 ? u64(d, 1) : u32(d, 1) };
    if (op === 0x08) return { kind: 'const', value: d[1] };
    if (op === 0x09) return { kind: 'const', value: (d[1] << 24) >> 24 };
    if (op === 0x0a) return { kind: 'const', value: u16(d, 1) };
    if (op === 0x0b) return { kind: 'const', value: (u16(d, 1) << 16) >> 16 };
    if (op === 0x0c) return { kind: 'const', value: u32(d, 1) };
    if (op === 0x0d) return { kind: 'const', value: u32(d, 1) | 0 };
    if (op === 0x10) { const s = uleb(d, 1); return { kind: 'const', value: s.v }; }
    if (op === 0x11) { const s = sleb(d, 1); return { kind: 'const', value: s.v }; }
    if (op === 0x91) { const s = sleb(d, 1); return { kind: 'fbreg', offset: s.v }; }
    if (op === 0xa3 || op === 0xf3) {
      const n = uleb(d, 1);
      return readExpr(d.subarray(n.o, n.o + n.v));
    }
    return { kind: 'unknown', op };
  }

  /* Thumb BL target */
  function thumbTarget(ret) {
    const d = vaBytes(ret - 4, 4);
    if (!d || d.length < 4) return 0;
    const h1 = u16(d, 0), h2 = u16(d, 2);
    if ((h1 & 0xf800) !== 0xf000 || (h2 & 0xd000) !== 0xd000) return 0;
    const S = (h1 >> 10) & 1, imm10 = h1 & 0x3ff;
    const J1 = (h2 >> 13) & 1, J2 = (h2 >> 11) & 1, imm11 = h2 & 0x7ff;
    const I1 = 1 - (J1 ^ S), I2 = 1 - (J2 ^ S);
    let off = (S << 24) | (I1 << 23) | (I2 << 22) | (imm10 << 12) | (imm11 << 1);
    if (S) off -= (1 << 25);
    return (ret + off) >>> 0;
  }

  /* CU 遍历 */
  const calls = [];
  const info = debugInfo.data;
  let o = 0;
  while (o + 11 < info.length) {
    const unitStart = o;
    const len = u32(info, o); o += 4;
    if (len === 0xffffffff) break;
    const unitEnd = o + len;
    if (unitEnd > info.length) break;
    const version = u16(info, o); o += 2;
    let abbrevOff = 0;
    let addrSize = 4;
    if (version >= 5) {
      const unitType = info[o++];
      addrSize = info[o++];
      abbrevOff = u32(info, o); o += 4;
      if (unitType !== 1) { o = unitEnd; continue; }
    } else {
      abbrevOff = u32(info, o); o += 4;
      addrSize = info[o++];
    }
    cu = { addrSize };
    let abbrevs;
    try { abbrevs = parseAbbrev(abbrevOff); }
    catch (e) { o = unitEnd; continue; }
    const stack = [];
    let currentCall = null;
    while (o < unitEnd) {
      const code = uleb(info, o); o = code.o;
      if (code.v === 0) {
        stack.pop();
        if (!stack.length) currentCall = null;
        continue;
      }
      const ab = abbrevs.get(code.v);
      if (!ab) break;
      const attrs = {};
      for (const a of ab.attrs) {
        const r = readForm(info, o, a.form, a.implicit);
        attrs[a.at] = r.v;
        o = r.o;
      }
      const node = { tag: ab.tag, attrs };
      if (ab.tag === 0x4109) {
        const ret = attrs[0x11] || 0;
        const target = ret ? thumbTarget(ret) : 0;
        const name = symbolNames.get(target) || '';
        if (ret && name) {
          const call = { ret, target, name, func: funcAt(ret), params: [] };
          calls.push(call);
          node.call = call;
        }
      } else if (ab.tag === 0x410a && currentCall) {
        currentCall.params.push({
          loc: readExpr(attrs[0x02]),
          val: readExpr(attrs[0x2111]),
        });
      }
      if (ab.children) {
        stack.push(node);
        if (node.call) currentCall = node.call;
      }
    }
    o = unitEnd;
  }
  if (!calls.length) return { figs: [], reason: '无 DWARF 调用点（可能已 strip）' };

  /* 参数/寄存器/字符串 */
  function arg(c, i) {
    return c.params.find(p => {
      if (p.loc.kind === 'reg' && p.loc.reg === i) return true;
      if (p.loc.kind === 'breg' && p.loc.reg === 13 && p.loc.offset >= 0 && p.loc.offset % 4 === 0 && 4 + p.loc.offset / 4 === i) return true;
      return false;
    });
  }
  function valOf(c, i) { const p = arg(c, i); return p ? p.val : null; }
  function expandImm12(imm12) {
    if (!(imm12 & 0x800)) return imm12;
    const unrot = imm12 & 0x7f;
    const rot = (imm12 >> 7) & 0x1f;
    return ((unrot >>> rot) | (unrot << (32 - rot))) >>> 0;
  }
  const textSec = find('.text');
  function lastImm(atVa, reg) {
    if (!textSec || !textSec.data || reg > 12) return null;
    let off = atVa - textSec.addr;
    if (off < 0 || off > textSec.data.length) return null;
    for (let p = off - 2; p >= Math.max(0, off - 800); p -= 2) {
      if (p + 4 > textSec.data.length) continue;
      const hw1 = u16(textSec.data, p);
      if ((hw1 & 0xf800) === 0x2000 && ((hw1 >> 8) & 7) === reg) return hw1 & 0xff;
      if (hw1 === 0xf04f || hw1 === 0xf05f) {
        const hw2 = u16(textSec.data, p + 2);
        if (((hw2 >> 8) & 0xf) === reg) {
          const imm12 = (((hw1 >> 10) & 1) << 11) | (((hw2 >> 12) & 7) << 8) | (hw2 & 0xff);
          return expandImm12(imm12);
        }
      }
      if ((hw1 & 0xfb00) === 0xf200 && (hw1 & 0xf) === 0) {
        const hw2 = u16(textSec.data, p + 2);
        if (((hw2 >> 8) & 0xf) === reg) {
          return ((hw1 & 0xf) << 12) | (((hw1 >> 10) & 1) << 11) | (((hw2 >> 12) & 7) << 8) | (hw2 & 0xff);
        }
      }
    }
    return null;
  }
  function num(c, i) {
    const v = valOf(c, i);
    if (!v) return null;
    if (v.kind === 'const') return v.value;
    if (v.kind === 'breg' && v.reg !== 13) return lastImm(c.ret, v.reg);
    return null;
  }
  function literalR1(ret) {
    if (!textSec || !textSec.data) return '';
    const off = ret - 4 - textSec.addr;
    if (off < 0) return '';
    for (let p = off; p >= Math.max(0, off - 80); p -= 2) {
      if (p + 2 > textSec.data.length) continue;
      const hw = u16(textSec.data, p);
      let lit = null;
      if ((hw & 0xff00) === 0x4900) {
        lit = ((p + textSec.addr + 4) & ~3) + (hw & 0xff) * 4;
      } else if ((hw & 0xfff0) === 0xf8d0 && p + 4 <= textSec.data.length) {
        const hw2 = u16(textSec.data, p + 2);
        if (((hw2 >> 8) & 0xf) === 1) lit = ((p + textSec.addr + 4) & ~3) + (hw2 & 0xfff);
      }
      if (lit != null) {
        const ptr = readU32Va(lit);
        if (ptr != null) {
          const s = readStrVa(ptr);
          if (s) return s;
        }
      }
    }
    return '';
  }
  const statusCalls = [];
  for (const c of calls) {
    if (!/status_text$/.test(c.name)) continue;
    const text = literalR1(c.ret);
    if (text) statusCalls.push({ ret: c.ret, func: c.func, text });
  }
  function statusBefore(c) {
    let best = null;
    for (const s of statusCalls) {
      if (s.func === c.func && s.ret < c.ret && (!best || s.ret > best.ret)) best = s;
    }
    return best && c.ret - best.ret < 400 ? best.text : '';
  }

  const drawRe = /(line|rectangle|rect|circle|oval|arc|float|int|char|text)_draw$/i;
  const drawCalls = calls.filter(c => drawRe.test(c.name));
  if (!drawCalls.length) return { figs: [], reason: 'DWARF 中无绘制调用' };

  function typeOf(name) {
    if (/line_draw$/i.test(name)) return 'line';
    if (/rectangle_draw$|rect_draw$/i.test(name)) return 'rect';
    if (/circle_draw$/i.test(name)) return 'round';
    if (/oval_draw$/i.test(name)) return 'ellipse';
    if (/arc_draw$/i.test(name)) return 'arc';
    if (/float_draw$/i.test(name)) return 'float';
    if (/int_draw$/i.test(name)) return 'int';
    if (/char_draw$|text_draw$/i.test(name)) return 'text';
    return '';
  }
  const addDraws = drawCalls.filter(c => num(c, 2) === 1);
  const groups = new Map();
  for (const c of addDraws) {
    if (!c.func) continue;
    if (!groups.has(c.func)) groups.set(c.func, []);
    groups.get(c.func).push(c);
  }
  let dominant = '';
  let count = 0;
  for (const [fn, list] of groups) {
    if (list.length > count) { count = list.length; dominant = fn; }
  }
  /* 只取主初始化函数，避免把运行时 CHANGE 的文本/颜色混进来 */
  const picked = dominant && count >= 2 ? drawCalls.filter(c => c.func === dominant) : drawCalls;
  if (!picked.length) return { figs: [], reason: 'DWARF 绘制调用无初始化组' };

  const byName = new Map();
  const warnings = [];
  for (const c of picked) {
    const nameArg = valOf(c, 1);
    const nm = nameArg && nameArg.kind === 'addr' ? readStrVa(nameArg.value) : '';
    if (!nm || nm.length > 3) continue;
    const type = typeOf(c.name);
    if (!type) continue;
    let f = byName.get(nm);
    if (!f) {
      f = { name: nm, label: nm, type, _ret: c.ret, _op: num(c, 2) };
      byName.set(nm, f);
    }
    const put = (k, v) => { if (v != null && f[k] == null) f[k] = v; };
    put('layer', num(c, 3));
    put('color', num(c, 4));
    if (type === 'line' || type === 'rect') {
      put('x', num(c, 6)); put('y', num(c, 7)); put('x2', num(c, 8)); put('y2', num(c, 9));
      put('width', num(c, 5));
    } else if (type === 'round') {
      put('x', num(c, 6)); put('y', num(c, 7)); put('r', num(c, 8)); put('width', num(c, 5));
    } else if (type === 'ellipse') {
      put('x', num(c, 6)); put('y', num(c, 7)); put('rx', num(c, 8)); put('ry', num(c, 9)); put('width', num(c, 5));
    } else if (type === 'arc') {
      put('a0', num(c, 5)); put('a1', num(c, 6)); put('width', num(c, 7));
      put('x', num(c, 8)); put('y', num(c, 9)); put('rx', num(c, 10)); put('ry', num(c, 11));
    } else if (type === 'float') {
      put('fontSize', num(c, 5)); put('width', num(c, 7)); put('x', num(c, 8)); put('y', num(c, 9));
      if (f.value == null) f.value = num(c, 10) || 0;
    } else if (type === 'int') {
      put('fontSize', num(c, 5)); put('width', num(c, 6)); put('x', num(c, 7)); put('y', num(c, 8));
      if (f.value == null) f.value = num(c, 9) || 0;
    } else if (type === 'text') {
      const isRef = /referee_ui_char_draw$/.test(c.name);
      put('fontSize', num(c, 5));
      put('width', num(c, isRef ? 6 : 7));
      put('x', num(c, isRef ? 7 : 8));
      put('y', num(c, isRef ? 8 : 9));
      if (num(c, 2) === 1) {
        const sv = valOf(c, isRef ? 9 : 10);
        const lit = sv && sv.kind === 'addr' ? readStrVa(sv.value) : '';
        if (lit && lit !== '%s') f.text = lit;
        else if (!f.text) {
          const st = statusBefore(c);
          if (st) f.text = st;
        }
      }
    }
  }

  const figs = [];
  for (const f of [...byName.values()].sort((a, b) => a._ret - b._ret)) {
    if (f.x == null || f.y == null) continue;
    const fig = {
      name: f.name,
      label: f.label,
      type: f.type,
      x: f.x,
      y: f.y,
      width: f.width != null ? f.width : 2,
      color: COLORS[f.color] || (f.type === 'text' ? 'white' : 'white'),
      layer: f.layer != null ? f.layer : 0,
    };
    if (f.type === 'line' || f.type === 'rect') { fig.x2 = f.x2 != null ? f.x2 : f.x; fig.y2 = f.y2 != null ? f.y2 : f.y; }
    else if (f.type === 'round') fig.r = f.r != null ? f.r : 0;
    else if (f.type === 'ellipse' || f.type === 'arc') {
      fig.rx = f.rx != null ? f.rx : 0;
      fig.ry = f.ry != null ? f.ry : 0;
      if (f.type === 'arc') { fig.a0 = f.a0 != null ? f.a0 : 0; fig.a1 = f.a1 != null ? f.a1 : 0; }
    } else if (f.type === 'float' || f.type === 'int') {
      fig.fontSize = f.fontSize != null ? f.fontSize : 15;
      fig.value = Number(f.value) || 0;
    } else if (f.type === 'text') {
      fig.fontSize = f.fontSize != null ? f.fontSize : 15;
      fig.text = f.text || '';
    }
    if (!TYPES.includes(fig.type)) continue;
    figs.push(fig);
    if (figs.length >= 200) break;
  }
  if (!figs.length) return { figs: [], reason: 'DWARF 初始化调用没有可用坐标' };

  /* 收集所有绘制调用里的文本/颜色变体，生成动态状态选项 */
  const roSec = find('.rodata');
  const roStrings = [];
  if (roSec && roSec.data) {
    let cur = '';
    for (let i = 0; i < roSec.data.length; i++) {
      const c = roSec.data[i];
      if (c >= 0x20 && c <= 0x7e) cur += String.fromCharCode(c);
      else {
        if (cur.length >= 3 && cur.length <= 40) roStrings.push(cur);
        cur = '';
      }
    }
    if (cur.length >= 3 && cur.length <= 40) roStrings.push(cur);
  }
  function augmentTexts(base) {
    const out = new Set(base);
    const add = re => { for (const s of roStrings) if (re.test(s)) out.add(s); };
    if (base.some(t => /\[LMB\]/.test(t))) add(/\[[^\]]*LMB[^\]]*\]/);
    if (base.some(t => /\/s \[X\]/.test(t))) add(/\/s \[X\]$/);
    if (base.some(t => /\[RMB\]/.test(t))) add(/^(ON|OFF).*\[RMB\]$/i);
    if (base.some(t => /\[Q(?:\/C)?\]/.test(t))) add(/^(OFF|VARY|CONST).*\[Q(?:\/C)?\]/i);
    if (base.some(t => /^HEAT:/.test(t))) add(/^HEAT:/);
    return [...out];
  }
  function textColor(t, base) {
    if (/^ECO/i.test(t)) return 'green';
    if (/^NORMAL/i.test(t)) return 'white';
    if (/^BURST(?!3)/i.test(t)) return 'yellow';
    if (/^AUTO/i.test(t)) return 'cyan';
    if (/^BURST3|^SINGLE/i.test(t)) return 'green';
    if (/^VARY|^CONST/i.test(t)) return 'green';
    if (/^ON(|\s)/i.test(t)) return 'green';
    if (/^OFF/i.test(t)) return 'white';
    return base != null ? COLORS[base] : undefined;
  }
  const variants = new Map();
  for (const c of drawCalls) {
    const nameArg = valOf(c, 1);
    const nm = nameArg && nameArg.kind === 'addr' ? readStrVa(nameArg.value) : '';
    if (!nm || nm.length > 3) continue;
    const type = typeOf(c.name);
    if (!type) continue;
    let text = '';
    if (type === 'text') {
      const isRef = /referee_ui_char_draw$/.test(c.name);
      const sv = valOf(c, isRef ? 9 : 10);
      const lit = sv && sv.kind === 'addr' ? readStrVa(sv.value) : '';
      text = lit && lit !== '%s' ? lit : (lit === '%s' ? statusBefore(c) : '');
    }
    const color = num(c, 4);
    if (!text && color == null) continue;
    let vx = null, vy = null;
    if (type === 'line' || type === 'rect' || type === 'round' || type === 'ellipse') { vx = num(c, 6); vy = num(c, 7); }
    else if (type === 'arc') { vx = num(c, 8); vy = num(c, 9); }
    else if (type === 'text') { const r = /referee_ui_char_draw$/.test(c.name); vx = num(c, r ? 7 : 8); vy = num(c, r ? 8 : 9); }
    else if (type === 'float') { vx = num(c, 8); vy = num(c, 9); }
    else if (type === 'int') { vx = num(c, 7); vy = num(c, 8); }
    if (!variants.has(nm)) variants.set(nm, []);
    const list = variants.get(nm);
    if (!list.some(v => v.text === text && v.color === color && v.x === vx && v.y === vy)) list.push({ text, color, x: vx, y: vy });
  }
  const labelMap = { SPIN: '小陀螺', FRICT: '摩擦轮', FRICTION: '摩擦轮', LOADER: '拨弹盘', LOAD: '发射', TIER: '发射档', HEAT: '热量', CHASSIS: '底盘', GUN: '发射' };
  function labelFor(fig) {
    let best = null;
    for (const f of figs) {
      if (f === fig || f.type !== 'text' || !f.text) continue;
      const t = String(f.text).trim();
      if (!t || t.length > 12 || t === '%s') continue;
      if (Math.abs(Number(f.y) - Number(fig.y)) > 6) continue;
      if (Number(f.x) >= Number(fig.x)) continue;
      if (!best || Number(f.x) > Number(best.x)) best = f;
    }
    if (best) {
      const t = String(best.text).trim().split(/\s+/)[0].toUpperCase();
      if (labelMap[t]) return labelMap[t];
      if (t.length <= 10) return t + ' 状态';
    }
    if (fig.type === 'text') {
      if (/^HEAT:/i.test(fig.text || '')) return '热量档';
      return (fig.label || fig.name) + ' 状态';
    }
    return (fig.label || fig.name) + ' 颜色';
  }
  const states = [];
  for (const fig of figs) {
    const all = variants.get(fig.name) || [];
    const samePlace = all.filter(v => v.x != null && v.y != null && Math.abs(v.x - fig.x) <= 4 && Math.abs(v.y - fig.y) <= 6);
    const list = samePlace;
    const texts = [...new Set(list.map(v => v.text).filter(Boolean))];
    if (fig.type === 'text' && fig.text) texts.push(fig.text);
    const uniqTexts = augmentTexts([...new Set(texts)]);
    const baseColor = COLORS.indexOf(fig.color);
    const colors = [...new Set(list.map(v => v.color).filter(v => v != null))];
    if (baseColor >= 0) colors.push(baseColor);
    const uniqColors = [...new Set(colors)];
    let options = [];
    if (fig.type === 'text' && uniqTexts.length >= 2) {
      for (const t of uniqTexts) {
        const v = list.find(x => x.text === t);
        const c = v && v.color != null ? v.color : null;
        const col = textColor(t, c != null ? c : baseColor);
        options.push({ value: options.length, text: t, color: col });
      }
    } else if (uniqColors.length >= 2 && fig.type !== 'text') {
      for (const c of uniqColors) options.push({ value: options.length, color: COLORS[c] });
    }
    if (options.length < 2) continue;
    let label = labelFor(fig);
    if (fig.type === 'text' && !/状态$/.test(label)) label += ' 状态';
    states.push({ key: 'elf_' + fig.name.replace(/[^A-Za-z0-9_]/g, '_'), label, target: fig.name, options });
  }
  return { figs, states, variants, functionName: dominant, callCount: count, warnings };
}

RMU.extractDwarfFigures = extractDwarfFigures;
})();
