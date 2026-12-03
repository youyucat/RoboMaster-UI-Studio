/* ============================================================
 * RM-JIT-UI / codegen.js —— 混合/静态/动态 C 代码生成器
 *
 * 目标: 比南航 RM_UI_Generator 更严格、更一致、更可移植:
 *  - 静态模式: init/update/remove 整组发送, 适合手动刷新
 *  - 动态模式: 自动 diff + 7/5/2/1 拆包, 适合周期刷新
 *  - 混合模式(推荐): init 发全部, update 只 diff 数字/已绑定对象; 静态图形与标签只发一次
 *  - 多 Frame 均可用(不依赖 frame 名为 g/default)
 *  - 文本按字节数组生成, 不使用 strcpy, 30 字节安全
 *  - 生成的 figure_name 与本工具 .bin/Web Serial 完全一致(ASCII name)
 *  - 生成前做协议范围/C 标识符/文本/带宽校验
 * ============================================================ */
'use strict';
(function() {
const RMU = window.RMU;
const L = RMU.LIMITS;

const FIG = { line: 0, rect: 1, round: 2, ellipse: 3, arc: 4, float: 5, int: 6, text: 7 };
const STRICT_FRAME_IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const NAME_SUFFIX = /^[A-Za-z0-9_]+$/;

const cnum = v => Math.trunc(Number(v) || 0);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, cnum(v)));
const mask = (v, bits) => (cnum(v) & ((1 << bits) - 1)) >>> 0;
const cid = s => String(s).replace(/[^A-Za-z0-9_]/g, '_');
const hex2 = b => '0x' + (b & 0xff).toString(16).padStart(2, '0').toUpperCase();
/* 署名进入注释: 换行折叠, 并拆开注释结束符, 防止导入元数据破坏 C 注释/README 结构 */
const ctext = s => String(s || '').replace(/\*\//g, '* /').replace(/[\u0000-\u001F\u007F]+/g, ' ').trim();
const mdtext = s => String(s || '').replace(/[\u0000-\u001F\u007F]+/g, ' ').trim();

const cfloat = v => {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0.0f';
  let s = String(Math.round(n * 1000) / 1000);
  if (!s.includes('.')) s += '.0';
  return s + 'f';
};
const cstr = s => '"' + String(s == null ? '' : s)
  .split('\\').join('\\\\')
  .split('"').join('\\"')
  .replace(/[^\x20-\x7e]/g, '?') + '"';
const cident = s => {
  let v = cid(s) || 'sig';
  if (!/^[A-Za-z_]/.test(v)) v = 's_' + v;
  return v;
};

function colorIndexOf(f) {
  let key = f.color;
  if (key && key[0] === '#') {
    const [r, g, b] = RMU.hexToRgb(key);
    key = RMU.nearestProtoColor(r, g, b);
  }
  return RMU.COLOR_INDEX[key] !== undefined ? RMU.COLOR_INDEX[key] : 0;
}

function valueParts(f, isFloat) {
  const raw = isFloat ? Math.round(Number(f.value || 0) * 1000) : Math.round(Number(f.value || 0));
  const u = raw >>> 0;              /* 32 位补码, 与协议数值字段一致 */
  return [u & 0x3ff, (u >>> 10) & 0x7ff, (u >>> 21) & 0x7ff];
}

function fieldBits(f) {
  const type = FIG[f.type];
  let a = 0, b = 0, c = 0, d = 0, e = 0;
  let width = clamp(f.width, 0, L.widthMax);
  switch (f.type) {
    case 'line':
    case 'rect':
      d = clamp(f.x2, 0, L.coordMax); e = clamp(f.y2, 0, L.coordMax);
      break;
    case 'round':
      c = clamp(f.r, 0, L.radiusMax);
      break;
    case 'ellipse':
      d = clamp(f.rx, 0, L.coordMax); e = clamp(f.ry, 0, L.coordMax);
      break;
    case 'arc':
      a = clamp(f.a0, 0, 359); b = clamp(f.a1, 0, 359);
      d = clamp(f.rx, 0, L.coordMax); e = clamp(f.ry, 0, L.coordMax);
      break;
    case 'float':
      a = clamp(f.fontSize, 0, L.fontSizeMax);
      /* details_b 对浮点无意义（2027 协议表 1-28），保持 0 */
      [c, d, e] = valueParts(f, true);
      break;
    case 'int':
      a = clamp(f.fontSize, 0, L.fontSizeMax);
      [c, d, e] = valueParts(f, false);
      break;
    case 'text':
      a = clamp(f.fontSize, 0, L.fontSizeMax);
      b = RMU.textBytes(RMU.textPayload(f)).length;
      break;
  }
  return {
    type: type === undefined ? 0 : type,
    layer: clamp(f.layer, 0, L.layerMax),
    color: colorIndexOf(f),
    operate: 1,
    a: mask(a, 9), b: mask(b, 9), width: mask(width, 10),
    x: clamp(f.x, 0, L.coordMax), y: clamp(f.y, 0, L.coordMax),
    c: mask(c, 10), d: mask(d, 11), e: mask(e, 11),
  };
}

/* 混合模式: 只有「运行期会变」的图元才进 update；
 * 静态标签/准线/边框只发一次 ADD。角色由 RMU.figureRole 统一裁决。 */
function isRuntimeDynamic(f) {
  if (!f) return false;
  return RMU.figureRole(f) === 'dynamic';
}

function modeLabel(mode) {
  if (mode === 'mixed') return '混合(静态+动态)';
  if (mode === 'dynamic') return '动态(自动 diff + 拆包)';
  return '静态(手动 update/remove)';
}

function addDiag(list, level, message, where) {
  list.push({ level, message, where: where || '' });
}

function validateProject(project, mode) {
  const diags = [];
  const frames = Object.keys(project.frames || {});
  if (!frames.length) addDiag(diags, 'error', '工程没有 Frame', 'project');
  const frameKeys = new Set();
  for (const fname of frames) {
    const figs = project.frames[fname] || [];
    const where = `Frame "${fname}"`;
    if (!STRICT_FRAME_IDENT.test(fname)) {
      addDiag(diags, 'error', `Frame 名必须是 C 标识符(字母/下划线开头): "${fname}"`, where);
    }
    const base = cid(fname) || 'frame';
    if (frameKeys.has(base)) addDiag(diags, 'error', `Frame 名清洗后重复: "${fname}"`, where);
    let fk = base;
    while (frameKeys.has(fk)) fk += '_' + frameKeys.size;
    frameKeys.add(fk);

    /* 协议级校验: 名称/坐标/半径/字号/角度/文本长度等 */
    for (const item of RMU.validateFrame(figs)) {
      addDiag(diags, item.level === 'error' ? 'error' : 'warn', item.msg,
        where + (item.name ? ` / ${item.name}` : ''));
    }

    const usedVars = new Set();
    const usedNames = new Set();
    for (const f of figs) {
      const nm = String(f.name || '');
      if (!nm) addDiag(diags, 'error', '图形名为空', where);
      else if (!NAME_SUFFIX.test(nm)) addDiag(diags, 'error', `图形名不能直接用于 C 变量: "${nm}" (仅 A-Z/a-z/0-9/_)`, where);
      if (usedNames.has(nm)) addDiag(diags, 'error', `图形名重复: "${nm}"`, where);
      usedNames.add(nm);
      const base = 'rm_ui_' + fk + '_' + (NAME_SUFFIX.test(nm) ? nm : 'obj' + figs.indexOf(f));
      let v = base, n = 1;
      while (usedVars.has(v)) v = base + '_' + (++n);
      if (v !== base) addDiag(diags, 'error', `C 变量名冲突, 已重命名为 ${v}`, where);
      usedVars.add(v);
      if (f.layer < 0 || f.layer > L.layerMax) {
        addDiag(diags, 'error', `layer ${f.layer} 超出 0~${L.layerMax}`, where + ` / ${nm}`);
      }
      if (RMU.FIG_TYPES.indexOf(f.type) < 0) {
        addDiag(diags, 'error', `未知图形类型: "${f.type}"`, where + ` / ${nm}`);
      }
      if (f.type === 'text') {
        const bytes = RMU.textBytes(RMU.textPayload(f));
        if (String(f.text || '').length > L.textMax || bytes.length > L.textMax) {
          addDiag(diags, 'error', `字符内容超过 ${L.textMax} 字节`, where + ` / ${nm}`);
        }
        if (/[^\x20-\x7e]/.test(String(f.text || ''))) {
          addDiag(diags, 'warn', '文本含非 ASCII 字符, 生成时按 ? 替换', where + ` / ${nm}`);
        }
      }
    }

    const shared = figs.filter(f => [7, 8, 9].includes(Number(f.layer))).map(f => f.name).slice(0, 6);
    if (shared.length) {
      addDiag(diags, 'warn', `图层 7/8/9 可能与其他 UI 共用（${shared.join(', ')}）；请用 clear_owned()，不要整层删除`, where);
    }

    /* 带宽预算: 混合模式只按动态对象估算; 静态对象只在 init 发送 */
    const measure = list => {
      const packets = RMU.frameToPackets(list, project.robotId || 1);
      return packets.reduce((a, p) => a + 15 + p.payload.length, 0);
    };
    const allBytes = measure(figs);
    const dynBytes = mode === 'mixed' ? measure(figs.filter(isRuntimeDynamic)) : allBytes;
    const budget = RMU.bytesPerSecFor(project.robotId || 1);
    if (dynBytes * L.fps > budget) {
      const scope = mode === 'mixed' ? '动态对象' : '本帧';
      addDiag(diags, 'warn', `${scope}约 ${dynBytes}B, 30Hz 需 ${dynBytes * L.fps}B/s, 超过 ${budget}B/s 预算${mode === 'mixed' ? '; 静态对象只在 init 发送' : ''}`, where);
    }
  }
  return diags;
}

function buildFrames(project) {
  const used = new Set();
  return Object.keys(project.frames || {}).map((name, fi) => {
    let key = cid(name) || ('frame' + fi);
    while (used.has(key)) key += '_' + fi;
    used.add(key);
    const figs = project.frames[name] || [];
    const objs = figs.map((f, i) => {
      const isText = f.type === 'text';
      const suffix = NAME_SUFFIX.test(String(f.name || '')) ? String(f.name) : ('obj' + i);
      const varName = 'rm_ui_' + key + '_' + suffix;
      const bytes = RMU.textBytes(RMU.textPayload(f));
      return { f, i, isText, varName, textBytes: bytes };
    });
    const figures = objs.filter(o => !o.isText);
    const texts = objs.filter(o => o.isText);
    return {
      name, key, objs, figures, texts,
      dynFigures: figures.filter(o => isRuntimeDynamic(o.f)),
      dynTexts: texts.filter(o => isRuntimeDynamic(o.f)),
      staticFigures: figures.filter(o => !isRuntimeDynamic(o.f)),
      staticTexts: texts.filter(o => !isRuntimeDynamic(o.f)),
    };
  });
}

function emitObjectInit(o) {
  const f = o.f, bits = fieldBits(f), p = o.isText ? o.varName + '.head' : o.varName;
  const name = RMU.nameBytes(f.name);
  const out = [];
  out.push(`    /* ${o.varName}${f.name ? ' · ' + f.name : ''} */`);
  out.push(`    ${p}.name[0] = ${hex2(name[0])}; ${p}.name[1] = ${hex2(name[1])}; ${p}.name[2] = ${hex2(name[2])};`);
  out.push(`    ${p}.operate = 1; ${p}.type = ${bits.type}; ${p}.layer = ${bits.layer}; ${p}.color = ${bits.color};`);
  out.push(`    ${p}.detail_a = ${bits.a}; ${p}.detail_b = ${bits.b}; ${p}.width = ${bits.width};`);
  out.push(`    ${p}.start_x = ${bits.x}; ${p}.start_y = ${bits.y};`);
  out.push(`    ${p}.detail_c = ${bits.c}; ${p}.detail_d = ${bits.d}; ${p}.detail_e = ${bits.e};`);
  if (o.isText) {
    const len = o.textBytes.length;
    out.push(`    ${o.varName}.head.detail_b = ${len};`);
    out.push(`    memset(${o.varName}.text, 0, ${L.textMax});`);
    out.push(`    memcpy(${o.varName}.text, ${o.varName}_text, ${len});`);
  }
  return out;
}

function emitSendSequence(frame) {
  const out = [];
  let batch = [];
  const flush = () => {
    if (!batch.length) return;
    out.push(`    { rm_ui_figure_t *_b[] = { ${batch.join(', ')} }; rm_ui_send_figures(_b, ${batch.length}); }`);
    batch = [];
  };
  for (const o of frame.objs) {
    if (o.isText) { flush(); out.push(`    rm_ui_send_text(&${o.varName});`); }
    else {
      batch.push('&' + o.varName);
      if (batch.length === 7) flush();
    }
  }
  flush();
  return out;
}

const GEOM_FIELDS = ['x', 'y', 'x2', 'y2', 'r', 'rx', 'ry', 'a0', 'a1', 'width', 'fontSize'];
const FIELD_REF = {
  x: 'start_x', y: 'start_y', x2: 'detail_d', y2: 'detail_e',
  r: 'detail_c', rx: 'detail_d', ry: 'detail_e',
  a0: 'detail_a', a1: 'detail_b', width: 'width', fontSize: 'detail_a',
};
const FIELD_RANGE = {
  x: [0, 1920], y: [0, 1080], x2: [0, 1920], y2: [0, 1080],
  r: [0, 1023], rx: [0, 2047], ry: [0, 2047],
  a0: [0, 359], a1: [0, 359], width: [1, 30], fontSize: [1, 511],
};
function refOf(o, key) {
  const base = o.isText ? o.varName + '.head' : o.varName;
  return base + '.' + (FIELD_REF[key] || 'detail_a');
}
function colorRefOf(o) {
  return (o.isText ? o.varName + '.head' : o.varName) + '.color';
}
function colorIndexFor(v) {
  return colorIndexOf({ color: v });
}
function signalBindings(project, frame) {
  const map = new Map();
  if (!project.dynamic || !Array.isArray(project.dynamic.signals)) return map;
  for (const o of [...frame.dynFigures, ...frame.dynTexts]) {
    const d = o.f && o.f.dyn;
    if (!d || !d.enabled || !d.signal) continue;
    const sig = project.dynamic.signals.find(s => s.id === d.signal);
    if (!sig) continue;
    if (!map.has(sig.id)) map.set(sig.id, { sig, objs: [] });
    map.get(sig.id).objs.push(o);
  }
  return map;
}
function numericMapEntries(obj) {
  if (!obj || typeof obj !== 'object') return [];
  return Object.keys(obj).map(k => [Number(k), obj[k]]).filter(([k]) => Number.isFinite(k));
}
function fixedGeomValue(key, raw) {
  const range = FIELD_RANGE[key];
  let n = Math.round(Number(raw));
  if (!Number.isFinite(n)) n = 0;
  if (key === 'a0' || key === 'a1') n = ((n % 360) + 360) % 360;
  else n = Math.max(range[0], Math.min(range[1], n));
  return n;
}
function emitSignalRuntime(project, frame) {
  const bindings = signalBindings(project, frame);
  if (!bindings.size) return [];
  const allObjs = [...bindings.values()].flatMap(x => x.objs);
  const effectOf = o => (o.f.dyn && o.f.dyn.effect) || '';
  const geomMapFields = o => Object.keys((o.f.dyn && o.f.dyn.geomMap) || {})
    .flatMap(key => Object.keys(o.f.dyn.geomMap[key] || {}));
  const needClamp = allObjs.some(o => {
    const e = effectOf(o);
    if (GEOM_FIELDS.includes(e) && e !== 'a0' && e !== 'a1') return true;
    return geomMapFields(o).some(k => k !== 'a0' && k !== 'a1');
  });
  const needAngle = allObjs.some(o => ['a0', 'a1'].includes(effectOf(o)) || geomMapFields(o).some(k => k === 'a0' || k === 'a1'));
  const needTextFixed = allObjs.some(o => o.isText && effectOf(o) === 'text' && !(o.f.dyn.textMap && Object.keys(o.f.dyn.textMap).length));
  const k = frame.key;
  const out = [];
  out.push('');
  out.push(`/* ---- 实机动态信号: ${frame.name} ---- */`);
  if (needClamp) {
    out.push(`static int32_t rm_ui_${k}_clampi(float v, int32_t lo, int32_t hi) {`);
    out.push('    int32_t x = (int32_t)(v >= 0.0f ? v + 0.5f : v - 0.5f);');
    out.push('    return x < lo ? lo : (x > hi ? hi : x);');
    out.push('}');
  }
  if (needAngle) {
    out.push(`static uint16_t rm_ui_${k}_angle(float v) {`);
    out.push('    int32_t x = (int32_t)(v >= 0.0f ? v + 0.5f : v - 0.5f);');
    out.push('    x %= 360; if (x < 0) x += 360;');
    out.push('    return (uint16_t)x;');
    out.push('}');
  }
  if (needTextFixed) {
    out.push(`static void rm_ui_${k}_text_fixed(rm_ui_text_t *t, float value, uint8_t decimals) {`);
    out.push('    int32_t scale = decimals == 0 ? 1 : decimals == 1 ? 10 : decimals == 2 ? 100 : 1000;');
    out.push('    int32_t iv = (int32_t)(value * (float)scale + (value >= 0.0f ? 0.5f : -0.5f));');
    out.push('    char buf[20]; uint8_t n = 0;');
    out.push("    if (iv < 0) { buf[n++] = '-'; iv = -iv; }");
    out.push('    int32_t whole = iv / scale, frac = iv % scale;');
    out.push('    char tmp[12]; uint8_t tn = 0;');
    out.push("    if (whole == 0) tmp[tn++] = '0';");
    out.push("    while (whole > 0) { tmp[tn++] = (char)('0' + whole % 10); whole /= 10; }");
    out.push('    while (tn) buf[n++] = tmp[--tn];');
    out.push("    if (decimals) { buf[n++] = '.'; int32_t div = scale / 10; while (div) { buf[n++] = (char)('0' + (frac / div) % 10); div /= 10; } }");
    out.push("    buf[n] = '\\0';");
    out.push('    rm_ui_text_set_width(t, buf, n);');
    out.push('}');
  }
  for (const { sig, objs } of bindings.values()) {
    const sk = cident(sig.id);
    const needKey = objs.some(o => {
      const d = o.f.dyn;
      if (!(d.effect === 'state' || d.effect === 'color' || d.effect === 'text')) return false;
      return !!((d.textMap && Object.keys(d.textMap).length) || (d.colorMap && Object.keys(d.colorMap).length) || (d.geomMap && Object.keys(d.geomMap).length));
    });
    out.push(`static void rm_ui_${k}_sig_${sk}_apply(float n, float value) {`);
    if (needKey) out.push('    int32_t key = (int32_t)(value >= 0.0f ? value + 0.5f : value - 0.5f);');
    for (const o of objs) {
      const d = o.f.dyn;
      const e = d.effect;
      if (GEOM_FIELDS.includes(e)) {
        const range = FIELD_RANGE[e];
        const mapped = `${cfloat(d.min)} + n * (${cfloat(d.max)} - ${cfloat(d.min)})`;
        const expr = (e === 'a0' || e === 'a1')
          ? `rm_ui_${k}_angle(${mapped})`
          : `rm_ui_${k}_clampi(${mapped}, ${range[0]}, ${range[1]})`;
        out.push(`    ${refOf(o, e)} = ${expr};`);
        continue;
      }
      if (e === 'color') {
        const map = numericMapEntries(d.colorMap);
        if (map.length) {
          for (const [key, val] of map) out.push(`    if (key == ${key}) ${colorRefOf(o)} = ${colorIndexFor(val)};`);
        } else {
          const cols = (Array.isArray(d.colors) && d.colors.length ? d.colors : ['green', 'yellow', 'orange']).slice(0, 3);
          out.push(`    if (n < 0.333333f) ${colorRefOf(o)} = ${colorIndexFor(cols[0])};`);
          out.push(`    else if (n < 0.666667f) ${colorRefOf(o)} = ${colorIndexFor(cols[1])};`);
          out.push(`    else ${colorRefOf(o)} = ${colorIndexFor(cols[2] || cols[0])};`);
        }
        continue;
      }
      if (e === 'state') {
        const gmap = d.geomMap || {};
        const gkeys = Object.keys(gmap);
        for (const key of gkeys) {
          const fields = gmap[key] || {};
          out.push(`    if (key == ${key}) {`);
          for (const fkey of Object.keys(fields)) {
            if (!FIELD_REF[fkey]) continue;
            out.push(`        ${refOf(o, fkey)} = ${fixedGeomValue(fkey, fields[fkey])};`);
          }
          out.push('    }');
        }
        if (o.isText && d.textMap) {
          for (const [key, val] of numericMapEntries(d.textMap)) out.push(`    if (key == ${key}) rm_ui_text_set(&${o.varName}, ${cstr(val)});`);
        }
        if (d.colorMap) {
          for (const [key, val] of numericMapEntries(d.colorMap)) out.push(`    if (key == ${key}) ${colorRefOf(o)} = ${colorIndexFor(val)};`);
        } else if (!o.isText && !gkeys.length) {
          const cols = (Array.isArray(d.colors) && d.colors.length ? d.colors : ['green', 'yellow', 'orange']).slice(0, 3);
          out.push(`    if (n < 0.333333f) ${colorRefOf(o)} = ${colorIndexFor(cols[0])};`);
          out.push(`    else if (n < 0.666667f) ${colorRefOf(o)} = ${colorIndexFor(cols[1])};`);
          out.push(`    else ${colorRefOf(o)} = ${colorIndexFor(cols[2] || cols[0])};`);
        }
        continue;
      }
      if (e === 'text') {
        const map = numericMapEntries(d.textMap);
        if (map.length) {
          if (o.isText) for (const [key, val] of map) out.push(`    if (key == ${key}) rm_ui_text_set(&${o.varName}, ${cstr(val)});`);
          if (d.colorMap) for (const [key, val] of numericMapEntries(d.colorMap)) out.push(`    if (key == ${key}) ${colorRefOf(o)} = ${colorIndexFor(val)};`);
        } else if (o.isText) {
          out.push(`    rm_ui_${k}_text_fixed(&${o.varName}, value, ${clamp(d.decimals, 0, 3)});`);
        } else if (o.f.type === 'int') {
          out.push(`    rm_ui_int_set(&${o.varName}, (int32_t)(value >= 0.0f ? value + 0.5f : value - 0.5f));`);
        } else if (o.f.type === 'float') {
          out.push(`    rm_ui_float_set(&${o.varName}, value);`);
        }
      }
    }
    out.push('}');
    out.push(`void rm_ui_${k}_signal_${sk}(float value) {`);
    out.push(`    float n = (value - ${cfloat(sig.min)}) / (${cfloat(sig.max)} - ${cfloat(sig.min)});`);
    out.push('    if (n < 0.0f) n = 0.0f; else if (n > 1.0f) n = 1.0f;');
    out.push(`    rm_ui_${k}_sig_${sk}_apply(n, value);`);
    out.push('}');
    out.push(`void rm_ui_${k}_signal_${sk}_norm(uint16_t n1000) {`);
    out.push('    if (n1000 > 1000) n1000 = 1000;');
    out.push('    float n = (float)n1000 / 1000.0f;');
    out.push(`    float value = ${cfloat(sig.min)} + n * (${cfloat(sig.max)} - ${cfloat(sig.min)});`);
    out.push(`    rm_ui_${k}_sig_${sk}_apply(n, value);`);
    out.push('}');
  }
  return out;
}

function emitFrame(frames, mode, project) {
  const out = [];
  for (const frame of frames) {
    const k = frame.key;
    const nf = frame.figures.length, nt = frame.texts.length;
    const ndf = frame.dynFigures.length, ndt = frame.dynTexts.length;
    out.push(`/* ============================================================`);
    out.push(` * Frame: ${frame.name}  (figures=${nf}, texts=${nt}, dynamic=${ndf + ndt})`);
    out.push(` * ============================================================ */`);
    out.push(`void rm_ui_${k}_init(void) {`);
    for (const o of frame.objs) out.push(...emitObjectInit(o));
    out.push(...emitSendSequence(frame));
    if (mode === 'mixed') {
      if (ndf) out.push(`    for (uint16_t i = 0; i < ${ndf}; i++) { rm_ui_${k}_dyn_figs[i]->operate = 2; rm_ui_${k}_last_dyn_figs[i] = *rm_ui_${k}_dyn_figs[i]; rm_ui_${k}_shown_figs[i] = 1; }`);
      if (ndt) out.push(`    for (uint16_t i = 0; i < ${ndt}; i++) { rm_ui_${k}_dyn_texts[i]->head.operate = 2; rm_ui_${k}_last_dyn_texts[i] = *rm_ui_${k}_dyn_texts[i]; rm_ui_${k}_shown_texts[i] = 1; }`);
    } else {
      if (nf) out.push(`    for (uint16_t i = 0; i < ${nf}; i++) rm_ui_${k}_figs[i]->operate = 2;`);
      if (nt) out.push(`    for (uint16_t i = 0; i < ${nt}; i++) rm_ui_${k}_texts[i]->head.operate = 2;`);
      if (mode === 'dynamic') {
        if (nf) out.push(`    for (uint16_t i = 0; i < ${nf}; i++) { rm_ui_${k}_last_figs[i] = *rm_ui_${k}_figs[i]; rm_ui_${k}_shown_figs[i] = 1; }`);
        if (nt) out.push(`    for (uint16_t i = 0; i < ${nt}; i++) { rm_ui_${k}_last_texts[i] = *rm_ui_${k}_texts[i]; rm_ui_${k}_shown_texts[i] = 1; }`);
      }
    }
    out.push('}');
    out.push('');

    out.push(`void rm_ui_${k}_update(void) {`);
    if (mode === 'mixed') {
      if (!ndf && !ndt) {
        out.push('    /* 本帧没有动态对象: 静态对象只在 init/remove 发送 */');
      } else {
        out.push('    uint8_t any = 0;');
        if (ndf) {
          out.push(`    uint8_t df[${ndf}];`);
          out.push('    memset(df, 0, sizeof(df));');
          out.push(`    for (uint16_t i = 0; i < ${ndf}; i++) {`);
          out.push(`        if (!rm_ui_${k}_shown_figs[i]) continue;`);
          out.push(`        if (memcmp(rm_ui_${k}_dyn_figs[i], &rm_ui_${k}_last_dyn_figs[i], sizeof(rm_ui_figure_t)) != 0) {`);
          out.push(`            rm_ui_${k}_dyn_figs[i]->operate = 2;`);
          out.push(`            rm_ui_${k}_last_dyn_figs[i] = *rm_ui_${k}_dyn_figs[i];`);
          out.push('            df[i] = 1; any = 1;');
          out.push('        }');
          out.push('    }');
        }
        if (ndt) {
          out.push(`    uint8_t dt[${ndt}];`);
          out.push('    memset(dt, 0, sizeof(dt));');
          out.push(`    for (uint16_t i = 0; i < ${ndt}; i++) {`);
          out.push(`        if (!rm_ui_${k}_shown_texts[i]) continue;`);
          out.push(`        if (memcmp(rm_ui_${k}_dyn_texts[i], &rm_ui_${k}_last_dyn_texts[i], sizeof(rm_ui_text_t)) != 0) {`);
          out.push(`            rm_ui_${k}_dyn_texts[i]->head.operate = 2;`);
          out.push(`            rm_ui_${k}_last_dyn_texts[i] = *rm_ui_${k}_dyn_texts[i];`);
          out.push('            dt[i] = 1; any = 1;');
          out.push('        }');
          out.push('    }');
        }
        out.push('    if (!any) return;');
        if (ndf) {
          out.push('    {');
          out.push('        rm_ui_figure_t *b[7]; uint8_t bn = 0;');
          out.push(`        for (uint16_t i = 0; i < ${ndf}; i++) if (df[i]) {`);
          out.push(`            b[bn++] = rm_ui_${k}_dyn_figs[i];`);
          out.push('            if (bn == 7) { rm_ui_send_figures(b, bn); bn = 0; }');
          out.push('        }');
          out.push('        if (bn) rm_ui_send_figures(b, bn);');
          out.push('    }');
        }
        if (ndt) out.push(`    for (uint16_t i = 0; i < ${ndt}; i++) if (dt[i]) rm_ui_send_text(rm_ui_${k}_dyn_texts[i]);`);
      }
    } else if (mode === 'static') {
      if (nf) out.push(`    for (uint16_t i = 0; i < ${nf}; i++) rm_ui_${k}_figs[i]->operate = 2;`);
      if (nt) out.push(`    for (uint16_t i = 0; i < ${nt}; i++) rm_ui_${k}_texts[i]->head.operate = 2;`);
      out.push(...emitSendSequence(frame));
    } else {
      out.push('    uint8_t any = 0;');
      if (nf) {
        out.push(`    uint8_t df[${nf}];`);
        out.push(`    memset(df, 0, sizeof(df));`);
        out.push(`    for (uint16_t i = 0; i < ${nf}; i++) {`);
        out.push(`        if (!rm_ui_${k}_shown_figs[i]) continue;`);
        out.push(`        if (memcmp(rm_ui_${k}_figs[i], &rm_ui_${k}_last_figs[i], sizeof(rm_ui_figure_t)) != 0) {`);
        out.push(`            rm_ui_${k}_figs[i]->operate = 2;`);
        out.push(`            rm_ui_${k}_last_figs[i] = *rm_ui_${k}_figs[i];`);
        out.push(`            df[i] = 1; any = 1;`);
        out.push('        }');
        out.push('    }');
      }
      if (nt) {
        out.push(`    uint8_t dt[${nt}];`);
        out.push(`    memset(dt, 0, sizeof(dt));`);
        out.push(`    for (uint16_t i = 0; i < ${nt}; i++) {`);
        out.push(`        if (!rm_ui_${k}_shown_texts[i]) continue;`);
        out.push(`        if (memcmp(rm_ui_${k}_texts[i], &rm_ui_${k}_last_texts[i], sizeof(rm_ui_text_t)) != 0) {`);
        out.push(`            rm_ui_${k}_texts[i]->head.operate = 2;`);
        out.push(`            rm_ui_${k}_last_texts[i] = *rm_ui_${k}_texts[i];`);
        out.push(`            dt[i] = 1; any = 1;`);
        out.push('        }');
        out.push('    }');
      }
      out.push('    if (!any) return;');
      if (nf) {
        out.push('    {');
        out.push('        rm_ui_figure_t *b[7]; uint8_t bn = 0;');
        out.push(`        for (uint16_t i = 0; i < ${nf}; i++) if (df[i]) {`);
        out.push(`            b[bn++] = rm_ui_${k}_figs[i];`);
        out.push('            if (bn == 7) { rm_ui_send_figures(b, bn); bn = 0; }');
        out.push('        }');
        out.push('        if (bn) rm_ui_send_figures(b, bn);');
        out.push('    }');
      }
      if (nt) out.push(`    for (uint16_t i = 0; i < ${nt}; i++) if (dt[i]) rm_ui_send_text(rm_ui_${k}_texts[i]);`);
    }
    out.push('}');
    out.push('');

    out.push(`void rm_ui_${k}_remove(void) {`);
    if (mode === 'mixed') {
      for (const o of frame.staticFigures) out.push(`    ${o.varName}.operate = 3;`);
      for (const o of frame.staticTexts) out.push(`    ${o.varName}.head.operate = 3;`);
      if (ndf) {
        out.push(`    for (uint16_t i = 0; i < ${ndf}; i++) if (rm_ui_${k}_shown_figs[i]) {`);
        out.push(`        *rm_ui_${k}_dyn_figs[i] = rm_ui_${k}_last_dyn_figs[i];`);
        out.push(`        rm_ui_${k}_dyn_figs[i]->operate = 3;`);
        out.push(`        rm_ui_${k}_shown_figs[i] = 0;`);
        out.push('    }');
      }
      if (ndt) {
        out.push(`    for (uint16_t i = 0; i < ${ndt}; i++) if (rm_ui_${k}_shown_texts[i]) {`);
        out.push(`        *rm_ui_${k}_dyn_texts[i] = rm_ui_${k}_last_dyn_texts[i];`);
        out.push(`        rm_ui_${k}_dyn_texts[i]->head.operate = 3;`);
        out.push(`        rm_ui_${k}_shown_texts[i] = 0;`);
        out.push('    }');
      }
    } else if (mode === 'dynamic') {
      if (nf) {
        out.push(`    for (uint16_t i = 0; i < ${nf}; i++) if (rm_ui_${k}_shown_figs[i]) {`);
        out.push(`        *rm_ui_${k}_figs[i] = rm_ui_${k}_last_figs[i];`);
        out.push(`        rm_ui_${k}_figs[i]->operate = 3;`);
        out.push(`        rm_ui_${k}_shown_figs[i] = 0;`);
        out.push('    }');
      }
      if (nt) {
        out.push(`    for (uint16_t i = 0; i < ${nt}; i++) if (rm_ui_${k}_shown_texts[i]) {`);
        out.push(`        *rm_ui_${k}_texts[i] = rm_ui_${k}_last_texts[i];`);
        out.push(`        rm_ui_${k}_texts[i]->head.operate = 3;`);
        out.push(`        rm_ui_${k}_shown_texts[i] = 0;`);
        out.push('    }');
      }
    } else {
      if (nf) out.push(`    for (uint16_t i = 0; i < ${nf}; i++) rm_ui_${k}_figs[i]->operate = 3;`);
      if (nt) out.push(`    for (uint16_t i = 0; i < ${nt}; i++) rm_ui_${k}_texts[i]->head.operate = 3;`);
    }
    out.push(...emitSendSequence(frame));
    out.push('}');
    out.push('');

    out.push(`void rm_ui_${k}_clear_owned(void) { rm_ui_${k}_remove(); }`);
    out.push('');
    out.push(`static uint16_t rm_ui_${k}_redraw_i = 0;`);
    out.push(`void rm_ui_${k}_redraw_step(void) {`);
    if (frame.objs.length) {
      out.push(`    switch (rm_ui_${k}_redraw_i++ % ${frame.objs.length}) {`);
      frame.objs.forEach((o, i) => {
        out.push(`    case ${i}:`);
        if (o.isText) {
          out.push(`        ${o.varName}.head.operate = 1; rm_ui_send_text(&${o.varName});`);
        } else {
          out.push(`        ${o.varName}.operate = 1; { rm_ui_figure_t *p = &${o.varName}; rm_ui_send_figures(&p, 1); }`);
        }
        out.push('        break;');
      });
      out.push('    default: break;');
      out.push('    }');
    }
    out.push('}');
    out.push(`void rm_ui_${k}_redraw_all(void) { for (uint16_t i = 0; i < ${frame.objs.length}; i++) rm_ui_${k}_redraw_step(); }`);
    out.push('');
    out.push(`static uint32_t rm_ui_${k}_last_tick = 0;`);
    out.push(`uint8_t rm_ui_${k}_tick(uint32_t now_ms) {`);
    out.push('    if ((int32_t)(now_ms - rm_ui_' + k + '_last_tick) < RM_UI_TICK_MS) return 0;');
    out.push(`    rm_ui_${k}_last_tick = now_ms;`);
    out.push('    rm_ui_tx_count = 0;');
    out.push(`    rm_ui_${k}_update();`);
    out.push('    return rm_ui_tx_count;');
    out.push('}');
    out.push(...emitSignalRuntime(project, frame));
    out.push('');
  }
  return out;
}

const RM_UI_GENERATOR_VERSION = '0.0.1';
function projectHash(project) {
  const text = JSON.stringify(project);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = ((h ^ text.charCodeAt(i)) * 16777619) >>> 0;
  return h.toString(16).padStart(8, '0');
}
function frameLayers(frame) {
  return [...new Set(frame.objs.map(o => o.f.layer))].sort((a, b) => a - b).join(', ');
}

function emitHeader(project, frames, mode, diagnostics, backend) {
  const out = [];
  out.push('/* ============================================================');
  out.push(' * rm_ui.h —— 由 RM-JIT-UI 生成');
  out.push(` * 模式: ${modeLabel(mode)}`);
  const meta = project.meta || {};
  if (meta.teamName) out.push(` * 战队: ${ctext(meta.teamName)}`);
  if (meta.source) out.push(` * 来源: ${ctext(meta.source)}`);
  if (meta.note) out.push(` * 备注: ${ctext(meta.note)}`);
  out.push(` * 生成器: RM-JIT-UI v${RM_UI_GENERATOR_VERSION} · 协议 2027 · 源工程哈希 ${projectHash(project)}`);
  out.push(' * 协议: 0x0301 / 子内容 0x0100、0x0101、0x0102、0x0103、0x0104、0x0110');
  out.push(' * 重新生成: 在 RM-JIT-UI 中打开源工程 → 导出 C；本文件不要手改');
  out.push(' * 坐标系: 左下原点, Y 向上, 1920×1080; 弧角 0°=12 点钟, 顺时针');
  out.push(' * 注意: 位域依赖小端编译器(GCC/ARMCC/Clang); 结构体必须 15 字节');
  for (const frame of frames) {
    out.push(` * Manifest[${frame.name}] layers=${frameLayers(frame) || '-'} objects=${frame.objs.length}`);
    for (const o of frame.objs) out.push(` *   ${o.varName}: name=${o.f.name} type=${o.f.type} layer=${o.f.layer}`);
  }
  out.push(' * ============================================================ */');
  out.push('#ifndef RM_UI_GENERATED_H');
  out.push('#define RM_UI_GENERATED_H');
  out.push('');
  out.push('#include <stdint.h>');
  out.push('#include <stddef.h>');
  out.push('');
  out.push('#ifdef __cplusplus');
  out.push('extern "C" {');
  out.push('#endif');
  out.push('');
  out.push('#if defined(__GNUC__) || defined(__CC_ARM) || defined(__clang__)');
  out.push('#define RM_UI_PACKED __attribute__((packed))');
  out.push('#else');
  out.push('#error "RM_UI_PACKED not defined for this compiler"');
  out.push('#endif');
  out.push('');
  out.push('typedef struct RM_UI_PACKED {');
  out.push('    uint8_t  name[3];');
  out.push('    uint32_t operate  : 3;   /* 1=add 2=update 3=remove */');
  out.push('    uint32_t type     : 3;   /* 0直线 1矩形 2正圆 3椭圆 4圆弧 5浮点 6整数 7字符 */');
  out.push('    uint32_t layer    : 4;');
  out.push('    uint32_t color    : 4;');
  out.push('    uint32_t detail_a : 9;');
  out.push('    uint32_t detail_b : 9;');
  out.push('    uint32_t width    : 10;');
  out.push('    uint32_t start_x  : 11;');
  out.push('    uint32_t start_y  : 11;');
  out.push('    uint32_t detail_c : 10;');
  out.push('    uint32_t detail_d : 11;');
  out.push('    uint32_t detail_e : 11;');
  out.push('} rm_ui_figure_t;');
  out.push('');
  out.push('#define RM_UI_TEXT_MAX 30');
  out.push('typedef struct RM_UI_PACKED {');
  out.push('    rm_ui_figure_t head;');
  out.push('    uint8_t        text[RM_UI_TEXT_MAX];');
  out.push('} rm_ui_text_t;');
  out.push('');
  out.push('#if defined(__STDC_VERSION__) && __STDC_VERSION__ >= 201112L');
  out.push('_Static_assert(sizeof(rm_ui_figure_t) == 15, "rm_ui_figure_t must be 15 bytes");');
  out.push('_Static_assert(sizeof(rm_ui_text_t) == 45, "rm_ui_text_t must be 45 bytes");');
  out.push('_Static_assert(offsetof(rm_ui_text_t, text) == 15, "text must follow head");');
  out.push('#else');
  out.push('typedef char rm_ui_figure_size_check[(sizeof(rm_ui_figure_t) == 15) ? 1 : -1];');
  out.push('typedef char rm_ui_text_offset_check[(offsetof(rm_ui_text_t, text) == 15) ? 1 : -1];');
  out.push('#endif');
  out.push('');
  out.push('/* 后端: 0=raw 完整帧/CRC(默认), 1=payload-only 交给宿主打包, 2=native 宿主绘制 */');
  out.push('#ifndef RM_UI_BACKEND');
  out.push(`#define RM_UI_BACKEND ${backend || 0}`);
  out.push('#endif');
  out.push('#define RM_UI_BACKEND_RAW 0');
  out.push('#define RM_UI_BACKEND_PAYLOAD 1');
  out.push('#define RM_UI_BACKEND_NATIVE 2');
  out.push('');
  out.push('/* 机器人 ID: 2027 兵种编号 1/3/4/5/6/7/8/9; 蓝方 +100; 初始化前可修改 */');
  out.push('extern uint16_t rm_ui_robot_id;');
  out.push('/* 包序号: 与工程 referee_ui_seq 共用同一串口时请二选一, 或调用 rm_ui_seq_set 同步 */');
  out.push('extern uint8_t rm_ui_seq;');
  out.push('void rm_ui_seq_set(uint8_t seq);');
  out.push('');
  out.push('/* 用户实现: 把 len 字节写入 UI 串口；异步发送时必须自行拷贝数据 */');
  out.push('void rm_ui_write(const uint8_t *buf, uint16_t len);');
  out.push('#ifndef RM_UI_WRITE');
  out.push('#define RM_UI_WRITE(buf, len) rm_ui_write((buf), (len))');
  out.push('#endif');
  out.push('/* payload 后端: 宿主实现，content_id + 15B 图元/45B 文本，不含帧头/CRC */');
  out.push('#ifndef RM_UI_SEND_CONTENT');
  out.push('#define RM_UI_SEND_CONTENT(content_id, payload, len) ((void)0)');
  out.push('#endif');
  out.push('/* native 后端: 宿主把 15B 图元映射到 referee_ui_*_draw */');
  out.push('#ifndef RM_UI_NATIVE_FIGURE');
  out.push('#define RM_UI_NATIVE_FIGURE(fig) ((void)0)');
  out.push('#endif');
  out.push('#ifndef RM_UI_NATIVE_TEXT');
  out.push('#define RM_UI_NATIVE_TEXT(txt) ((void)0)');
  out.push('#endif');
  out.push('');
  out.push('void rm_ui_text_set(rm_ui_text_t *t, const char *s);');
  out.push('void rm_ui_text_set_width(rm_ui_text_t *t, const char *s, uint8_t width);');
  out.push('void rm_ui_int_set(rm_ui_figure_t *f, int32_t value);');
  out.push('void rm_ui_float_set(rm_ui_figure_t *f, float value);');
  out.push('void rm_ui_clear_layer(uint8_t layer);   /* 慎用: 会删同层所有对象 */');
  out.push('void rm_ui_line_set(rm_ui_figure_t *f, uint16_t x, uint16_t y, uint16_t x2, uint16_t y2, uint8_t color, uint8_t layer, uint8_t width);');
  out.push('void rm_ui_rect_set(rm_ui_figure_t *f, uint16_t x, uint16_t y, uint16_t x2, uint16_t y2, uint8_t color, uint8_t layer, uint8_t width);');
  out.push('void rm_ui_circle_set(rm_ui_figure_t *f, uint16_t x, uint16_t y, uint16_t r, uint8_t color, uint8_t layer, uint8_t width);');
  out.push('void rm_ui_ellipse_set(rm_ui_figure_t *f, uint16_t x, uint16_t y, uint16_t rx, uint16_t ry, uint8_t color, uint8_t layer, uint8_t width);');
  out.push('void rm_ui_arc_set(rm_ui_figure_t *f, uint16_t x, uint16_t y, uint16_t rx, uint16_t ry, uint8_t a0, uint8_t a1, uint8_t color, uint8_t layer, uint8_t width);');
  out.push('');
  for (const frame of frames) {
    out.push(`/* ---- Frame ${frame.name} ---- */`);
    for (const o of frame.objs) {
      if (o.isText) out.push(`extern rm_ui_text_t ${o.varName};`);
      else out.push(`extern rm_ui_figure_t ${o.varName};`);
    }
    out.push(`void rm_ui_${frame.key}_init(void);`);
    out.push(`void rm_ui_${frame.key}_update(void);`);
    out.push(`void rm_ui_${frame.key}_remove(void);`);
    out.push(`void rm_ui_${frame.key}_clear_owned(void);`);
    out.push(`void rm_ui_${frame.key}_redraw_step(void);`);
    out.push(`void rm_ui_${frame.key}_redraw_all(void);`);
    out.push(`uint8_t rm_ui_${frame.key}_tick(uint32_t now_ms);`);
    for (const { sig } of signalBindings(project, frame).values()) {
      const sk = cident(sig.id);
      out.push(`void rm_ui_${frame.key}_signal_${sk}(float value);`);
      out.push(`void rm_ui_${frame.key}_signal_${sk}_norm(uint16_t n1000);`);
    }
    out.push('');
  }
  out.push('#ifdef __cplusplus');
  out.push('}');
  out.push('#endif');
  out.push('');
  out.push('#endif /* RM_UI_GENERATED_H */');
  return out.join('\n');
}

function emitCArray(name, arr, perLine, width) {
  const out = [`static const ${width === 2 ? 'uint16_t' : 'uint8_t'} ${name}[256] = {`];
  for (let i = 0; i < arr.length; i += perLine) {
    const row = arr.slice(i, i + perLine).map(v => '0x' + v.toString(16).padStart(width * 2, '0')).join(', ');
    out.push('    ' + row + (i + perLine < arr.length ? ',' : ''));
  }
  out.push('};');
  return out;
}

function emitSource(project, frames, mode) {
  const out = [];
  out.push('/* ============================================================');
  out.push(' * rm_ui.c —— 由 RM-JIT-UI 生成');
  out.push(` * 模式: ${modeLabel(mode)}`);
  const meta = project.meta || {};
  if (meta.teamName) out.push(` * 战队: ${ctext(meta.teamName)}`);
  if (meta.source) out.push(` * 来源: ${ctext(meta.source)}`);
  out.push(' * 默认发送实现: 未提供; 请在工程中实现 rm_ui_write()');
  out.push(' * ============================================================ */');
  out.push('#include "rm_ui.h"');
  out.push('#include <string.h>');
  out.push('');
  out.push(`uint16_t rm_ui_robot_id = ${clamp(project.robotId || 1, 1, 0xffff)};`);
  out.push('uint8_t rm_ui_seq = 0;');
  out.push('');
  out.push('#define RM_UI_TICK_MS 34');
  out.push('#define RM_UI_TICK_MAX_PACKETS 2');
  out.push('static uint32_t rm_ui_now_ms = 0;');
  out.push('static uint8_t rm_ui_rate_enabled = 0;');
  out.push('static uint8_t rm_ui_tx_count = 0;');
  out.push('static uint32_t rm_ui_next_ms[6] = {0};');
  out.push('static uint8_t rm_ui_slot(uint16_t cid) {');
  out.push('    if (cid == 0x0100) return 0;');
  out.push('    if (cid >= 0x0101 && cid <= 0x0104) return (uint8_t)(cid - 0x0100);');
  out.push('    if (cid == 0x0110) return 5;');
  out.push('    return 0;');
  out.push('}');
  out.push('');
  out.push('void rm_ui_seq_set(uint8_t seq) { rm_ui_seq = seq; }');
  out.push('');
  out.push('#if RM_UI_BACKEND == RM_UI_BACKEND_RAW');
  out.push(...emitCArray('rm_ui_crc8_tab', RMU.CRC8_TAB, 16, 1));
  out.push('static uint8_t rm_ui_crc8(const uint8_t *p, uint32_t n) {');
  out.push('    uint8_t crc = 0xFF;');
  out.push('    while (n--) crc = rm_ui_crc8_tab[crc ^ *p++];');
  out.push('    return crc;');
  out.push('}');
  out.push('');
  out.push(...emitCArray('rm_ui_crc16_tab', RMU.CRC16_TAB, 8, 2));
  out.push('static uint16_t rm_ui_crc16(const uint8_t *p, uint32_t n) {');
  out.push('    uint16_t crc = 0xFFFF;');
  out.push('    while (n--) crc = (crc >> 8) ^ rm_ui_crc16_tab[(crc ^ *p++) & 0xFF];');
  out.push('    return crc;');
  out.push('}');
  out.push('#endif');
  out.push('');
  out.push('static uint8_t rm_ui_send_content(uint16_t content_id, const uint8_t *payload, uint16_t len) {');
  out.push('    (void)content_id; (void)payload; (void)len;');
  out.push('    if (rm_ui_rate_enabled) {');
  out.push('        uint8_t slot = rm_ui_slot(content_id);');
  out.push('        if (rm_ui_tx_count >= RM_UI_TICK_MAX_PACKETS) return 0;');
  out.push('        if (rm_ui_now_ms < rm_ui_next_ms[slot]) return 0;');
  out.push('        rm_ui_next_ms[slot] = rm_ui_now_ms + RM_UI_TICK_MS;');
  out.push('    }');
  out.push('#if RM_UI_BACKEND == RM_UI_BACKEND_RAW');
  out.push('    uint8_t buf[13 + 105 + 2];');
  out.push('    uint16_t data_len = 6 + len;');
  out.push('    uint16_t client_id = (uint16_t)(rm_ui_robot_id + 0x0100);');
  out.push('    buf[0] = 0xA5;');
  out.push('    buf[1] = (uint8_t)(data_len & 0xFF);');
  out.push('    buf[2] = (uint8_t)(data_len >> 8);');
  out.push('    buf[3] = rm_ui_seq++;');
  out.push('    buf[4] = rm_ui_crc8(buf, 4);');
  out.push('    buf[5] = 0x01; buf[6] = 0x03;');
  out.push('    buf[7] = (uint8_t)(content_id & 0xFF);');
  out.push('    buf[8] = (uint8_t)(content_id >> 8);');
  out.push('    buf[9] = (uint8_t)(rm_ui_robot_id & 0xFF);');
  out.push('    buf[10] = (uint8_t)(rm_ui_robot_id >> 8);');
  out.push('    buf[11] = (uint8_t)(client_id & 0xFF);');
  out.push('    buf[12] = (uint8_t)(client_id >> 8);');
  out.push('    memcpy(&buf[13], payload, len);');
  out.push('    {');
  out.push('        uint16_t crc = rm_ui_crc16(buf, (uint32_t)(13 + len));');
  out.push('        buf[13 + len] = (uint8_t)(crc & 0xFF);');
  out.push('        buf[14 + len] = (uint8_t)(crc >> 8);');
  out.push('    }');
  out.push('    RM_UI_WRITE(buf, (uint16_t)(15 + len));');
  out.push('#elif RM_UI_BACKEND == RM_UI_BACKEND_PAYLOAD');
  out.push('    RM_UI_SEND_CONTENT(content_id, payload, len);');
  out.push('#elif RM_UI_BACKEND == RM_UI_BACKEND_NATIVE');
  out.push('    if (content_id >= 0x0101 && content_id <= 0x0104) {');
  out.push('        for (uint16_t i = 0; i + 15 <= len; i += 15) RM_UI_NATIVE_FIGURE((const rm_ui_figure_t *)(payload + i));');
  out.push('    } else if (content_id == 0x0110 && len >= 45) {');
  out.push('        RM_UI_NATIVE_TEXT((const rm_ui_text_t *)payload);');
  out.push('    }');
  out.push('#else');
  out.push('#error "Unknown RM_UI_BACKEND"');
  out.push('#endif');
  out.push('    rm_ui_tx_count++;');
  out.push('    return 1;');
  out.push('}');
  out.push('');
  const hasFigures = frames.some(f => f.figures.length);
  const hasTexts = frames.some(f => f.texts.length);
  if (hasFigures) {
    out.push('static uint8_t rm_ui_batch_size(uint8_t n) {');
    out.push('    if (n >= 7) return 7;');
    out.push('    if (n >= 6) return 5;');
    out.push('    if (n >= 5) return 5;');
    out.push('    if (n >= 2) return 2;');
    out.push('    return 1;');
    out.push('}');
    out.push('');
    out.push('static uint8_t rm_ui_send_figures(rm_ui_figure_t *const *figs, uint8_t n) {');
    out.push('    uint8_t sent = 0;');
    out.push('    while (n) {');
    out.push('        uint8_t size = rm_ui_batch_size(n);');
    out.push('        uint8_t payload[7 * 15];');
    out.push('        uint16_t content_id = (size == 1) ? 0x0101 : (size == 2) ? 0x0102 : (size == 5) ? 0x0103 : 0x0104;');
    out.push('        for (uint8_t i = 0; i < size; i++) memcpy(&payload[i * 15], figs[i], 15);');
    out.push('        if (!rm_ui_send_content(content_id, payload, (uint16_t)(size * 15))) break;');
    out.push('        sent += size; figs += size; n -= size;');
    out.push('    }');
    out.push('    return sent;');
    out.push('}');
    out.push('');
  }
  if (hasTexts) {
    out.push('static uint8_t rm_ui_send_text(const rm_ui_text_t *t) {');
    out.push('    uint8_t payload[45];');
    out.push('    rm_ui_text_t tmp = *t;');
    out.push('    if (tmp.head.detail_b > RM_UI_TEXT_MAX) tmp.head.detail_b = RM_UI_TEXT_MAX;');
    out.push('    memcpy(payload, &tmp.head, 15);');
    out.push('    memcpy(payload + 15, tmp.text, RM_UI_TEXT_MAX);');
    out.push('    return rm_ui_send_content(0x0110, payload, 45);');
    out.push('}');
    out.push('');
  }
  out.push('void rm_ui_text_set_width(rm_ui_text_t *t, const char *s, uint8_t width) {');
  out.push('    size_t n = s ? strlen(s) : 0;');
  out.push('    if (width > RM_UI_TEXT_MAX) width = RM_UI_TEXT_MAX;');
  out.push('    if (n > width) n = width;');
  out.push('    while (n && ((uint8_t)s[n] & 0xC0) == 0x80) n--;');
  out.push('    memset(t->text, 0, RM_UI_TEXT_MAX);');
  out.push('    if (n) memcpy(t->text, s, n);');
  out.push('    if (width > n) memset(t->text + n, 0x20, width - n);');
  out.push('    t->head.detail_b = (uint8_t)(width ? width : n);');
  out.push('}');
  out.push('void rm_ui_text_set(rm_ui_text_t *t, const char *s) {');
  out.push('    size_t n = s ? strlen(s) : 0;');
  out.push('    if (n > RM_UI_TEXT_MAX) n = RM_UI_TEXT_MAX;');
  out.push('    while (n && ((uint8_t)s[n] & 0xC0) == 0x80) n--;');
  out.push('    memset(t->text, 0, RM_UI_TEXT_MAX);');
  out.push('    if (n) memcpy(t->text, s, n);');
  out.push('    t->head.detail_b = (uint8_t)n;');
  out.push('}');
  out.push('');
  out.push('static void rm_ui_number_bits(rm_ui_figure_t *f, int32_t value) {');
  out.push('    uint32_t u = (uint32_t)value;');
  out.push('    f->detail_c = u & 0x3FF;');
  out.push('    f->detail_d = (u >> 10) & 0x7FF;');
  out.push('    f->detail_e = (u >> 21) & 0x7FF;');
  out.push('}');
  out.push('void rm_ui_int_set(rm_ui_figure_t *f, int32_t value) { rm_ui_number_bits(f, value); }');
  out.push('void rm_ui_float_set(rm_ui_figure_t *f, float value) {');
  out.push('    rm_ui_number_bits(f, (int32_t)(value * 1000.0f + (value >= 0.0f ? 0.5f : -0.5f)));');
  out.push('}');
  out.push('');
  out.push('void rm_ui_clear_layer(uint8_t layer) { uint8_t p[2] = { 1, layer }; rm_ui_send_content(0x0100, p, 2); }');
  out.push('');
  out.push('static void rm_ui_base_set(rm_ui_figure_t *f, uint8_t type, uint8_t color, uint8_t layer, uint8_t width) {');
  out.push('    f->operate = 2; f->type = type; f->color = color & 0x0F; f->layer = layer & 0x0F; f->width = width;');
  out.push('}');
  out.push('void rm_ui_line_set(rm_ui_figure_t *f, uint16_t x, uint16_t y, uint16_t x2, uint16_t y2, uint8_t color, uint8_t layer, uint8_t width) {');
  out.push('    rm_ui_base_set(f, 0, color, layer, width); f->start_x = x; f->start_y = y; f->detail_d = x2 & 0x7FF; f->detail_e = y2 & 0x7FF;');
  out.push('}');
  out.push('void rm_ui_rect_set(rm_ui_figure_t *f, uint16_t x, uint16_t y, uint16_t x2, uint16_t y2, uint8_t color, uint8_t layer, uint8_t width) {');
  out.push('    rm_ui_base_set(f, 1, color, layer, width); f->start_x = x; f->start_y = y; f->detail_d = x2 & 0x7FF; f->detail_e = y2 & 0x7FF;');
  out.push('}');
  out.push('void rm_ui_circle_set(rm_ui_figure_t *f, uint16_t x, uint16_t y, uint16_t r, uint8_t color, uint8_t layer, uint8_t width) {');
  out.push('    rm_ui_base_set(f, 2, color, layer, width); f->start_x = x; f->start_y = y; f->detail_c = r & 0x3FF;');
  out.push('}');
  out.push('void rm_ui_ellipse_set(rm_ui_figure_t *f, uint16_t x, uint16_t y, uint16_t rx, uint16_t ry, uint8_t color, uint8_t layer, uint8_t width) {');
  out.push('    rm_ui_base_set(f, 3, color, layer, width); f->start_x = x; f->start_y = y; f->detail_d = rx & 0x7FF; f->detail_e = ry & 0x7FF;');
  out.push('}');
  out.push('void rm_ui_arc_set(rm_ui_figure_t *f, uint16_t x, uint16_t y, uint16_t rx, uint16_t ry, uint8_t a0, uint8_t a1, uint8_t color, uint8_t layer, uint8_t width) {');
  out.push('    rm_ui_base_set(f, 4, color, layer, width); f->start_x = x; f->start_y = y; f->detail_a = a0; f->detail_b = a1; f->detail_d = rx & 0x7FF; f->detail_e = ry & 0x7FF;');
  out.push('}');
  out.push('');
  out.push('/* ===== 对象定义 ===== */');
  for (const frame of frames) {
    out.push(`/* Frame ${frame.name} */`);
    for (const o of frame.objs) {
      if (o.isText) {
        out.push(`static const uint8_t ${o.varName}_text[${Math.max(1, o.textBytes.length)}] = { ${o.textBytes.length ? o.textBytes.map(hex2).join(', ') : '0'} };`);
        out.push(`rm_ui_text_t ${o.varName};`);
      } else {
        out.push(`rm_ui_figure_t ${o.varName};`);
      }
    }
    const nf = frame.figures.length, nt = frame.texts.length;
    if (mode === 'mixed') {
      const ndf = frame.dynFigures.length, ndt = frame.dynTexts.length;
      if (ndf) {
        out.push(`static rm_ui_figure_t *const rm_ui_${frame.key}_dyn_figs[${ndf}] = { ${frame.dynFigures.map(o => '&' + o.varName).join(', ')} };`);
        out.push(`static rm_ui_figure_t rm_ui_${frame.key}_last_dyn_figs[${ndf}];`);
        out.push(`static uint8_t rm_ui_${frame.key}_shown_figs[${ndf}];`);
      }
      if (ndt) {
        out.push(`static rm_ui_text_t *const rm_ui_${frame.key}_dyn_texts[${ndt}] = { ${frame.dynTexts.map(o => '&' + o.varName).join(', ')} };`);
        out.push(`static rm_ui_text_t rm_ui_${frame.key}_last_dyn_texts[${ndt}];`);
        out.push(`static uint8_t rm_ui_${frame.key}_shown_texts[${ndt}];`);
      }
    } else {
      if (nf) {
        out.push(`static rm_ui_figure_t *const rm_ui_${frame.key}_figs[${nf}] = { ${frame.figures.map(o => '&' + o.varName).join(', ')} };`);
        if (mode === 'dynamic') { out.push(`static rm_ui_figure_t rm_ui_${frame.key}_last_figs[${nf}];`); out.push(`static uint8_t rm_ui_${frame.key}_shown_figs[${nf}];`); }
      }
      if (nt) {
        out.push(`static rm_ui_text_t *const rm_ui_${frame.key}_texts[${nt}] = { ${frame.texts.map(o => '&' + o.varName).join(', ')} };`);
        if (mode === 'dynamic') { out.push(`static rm_ui_text_t rm_ui_${frame.key}_last_texts[${nt}];`); out.push(`static uint8_t rm_ui_${frame.key}_shown_texts[${nt}];`); }
      }
    }
    out.push('');
  }
  out.push(...emitFrame(frames, mode, project));
  return out.join('\n');
}

function emitPortHeader(project, backend) {
  const out = [];
  out.push('/* ============================================================');
  out.push(' * rm_ui_port.h —— 把生成物接到你的串口/帧层');
  out.push(' * 本文件是模板, 按工程修改; 不参与生成物 diff 校验。');
  out.push(' * ============================================================ */');
  out.push('#ifndef RM_UI_PORT_H');
  out.push('#define RM_UI_PORT_H');
  out.push('');
  out.push('/* 0=raw 完整帧(默认), 1=payload-only, 2=native 绘制; 由 rm_ui.h 选择 */');
  out.push('#ifndef RM_UI_BACKEND');
  out.push(`#define RM_UI_BACKEND ${backend || 0}`);
  out.push('#endif');
  out.push('');
  out.push('#if RM_UI_BACKEND == 0');
  out.push('/* 同步发送: 返回前必须完成写串口; 异步发送: 在函数内拷贝 buf */');
  out.push('#include "your_uart.h"');
  out.push('#define RM_UI_WRITE(buf, len) your_uart_write((buf), (len))');
  out.push('#elif RM_UI_BACKEND == 1');
  out.push('/* 宿主负责 0x0301 帧头/CRC/序号, 这里只收 content_id + payload */');
  out.push('#define RM_UI_SEND_CONTENT(content_id, payload, len) your_ui_send((content_id), (payload), (len))');
  out.push('#elif RM_UI_BACKEND == 2');
  out.push('/* 宿主把 15B 图元映射到 referee_ui_*_draw, 45B 文本映射到 char_draw */');
  out.push('#define RM_UI_NATIVE_FIGURE(fig) your_native_figure((fig))');
  out.push('#define RM_UI_NATIVE_TEXT(txt) your_native_text((txt))');
  out.push('#endif');
  out.push('');
  out.push('/* 如果工程已有 referee_ui_seq, 建议让两边共用同一个计数器 */');
  out.push('/* 例: rm_ui_seq_set(referee_ui_seq); 或把 rm_ui_seq 宏映射到工程变量 */');
  out.push('');
  out.push('#endif /* RM_UI_PORT_H */');
  return out.join('\n');
}

function emitReadme(project, frames, mode, diagnostics) {
  const errors = diagnostics.filter(d => d.level === 'error').length;
  const warns = diagnostics.length - errors;
  const out = [];
  const budget = RMU.bytesPerSecFor(project.robotId || 1);
  out.push('# RM-JIT-UI 生成代码说明');
  out.push('');
  out.push(`- 模式: **${modeLabel(mode)}**`);
  out.push(`- 机器人 ID: ${project.robotId || 1}`);
  out.push(`- Frame: ${frames.map(f => f.name).join(', ') || '(无)'}`);
  out.push(`- 校验: ${errors} 个错误, ${warns} 个警告`);
  out.push('');
  const meta = project.meta || {};
  if (meta.teamName || meta.source || meta.note) {
    out.push('## 署名与来源');
    if (meta.teamName) out.push(`- 战队: **${mdtext(meta.teamName)}**`);
    if (meta.source) out.push(`- 来源: ${mdtext(meta.source)}`);
    if (meta.note) out.push(`- 备注: ${mdtext(meta.note)}`);
    out.push('');
  }
  out.push('## 集成');
  out.push('1. 把 `rm_ui.h`、`rm_ui.c`、`rm_ui_port.h` 加入工程。');
  out.push('2. 按 `rm_ui_port.h` 选择后端（raw/payload/native）并实现发送：');
  out.push('```c');
  out.push('void rm_ui_write(const uint8_t *buf, uint16_t len) {');
  out.push('    HAL_UART_Transmit(&huart6, (uint8_t *)buf, len, 100);');
  out.push('}');
  out.push('/* 或 RM_UI_BACKEND=1 时实现 RM_UI_SEND_CONTENT，CRC/帧头交给宿主 */');
  out.push('```');
  out.push('3. 初始化前设置 `rm_ui_robot_id`（2027 兵种编号：1 重装、3~5 步兵、6 空中、7 哨兵、8 飞镖、9 雷达；蓝方 +100）。');
  out.push('4. 调用某一帧的 `rm_ui_<frame>_init()`；需要重启恢复时调用 `rm_ui_<frame>_clear_owned()` 或 `redraw_step()`，不要清空别人图层。');
  out.push('');
  out.push('## API');
  out.push('```c');
  out.push('void rm_ui_<frame>_init(void);   /* 发送 add 包并记录动态基准 */');
  out.push('void rm_ui_<frame>_update(void); /* 混合/动态: 仅重发变化对象; 静态: 重发整帧 */');
  out.push('void rm_ui_<frame>_remove(void); /* 删除本帧对象 */');
  out.push('void rm_ui_<frame>_clear_owned(void); /* 只删本帧自己的对象 */');
  out.push('void rm_ui_<frame>_redraw_step(void); /* 重连自愈: 每次补发 1 个 ADD */');
  out.push('void rm_ui_<frame>_redraw_all(void);');
  out.push('uint8_t rm_ui_<frame>_tick(uint32_t now_ms); /* 34ms 门限, 返回发包数 */');
  out.push('void rm_ui_clear_layer(uint8_t layer); /* 慎用: 删整层 */');
  out.push('void rm_ui_text_set(rm_ui_text_t *t, const char *s);');
  out.push('void rm_ui_text_set_width(rm_ui_text_t *t, const char *s, uint8_t width);');
  out.push('void rm_ui_int_set(rm_ui_figure_t *f, int32_t value);');
  out.push('void rm_ui_float_set(rm_ui_figure_t *f, float value);');
  out.push('```');
  out.push('');
  if (mode === 'mixed') {
    out.push('## 混合模式分组');
    out.push('混合模式把一帧拆成静态组和动态组：');
    out.push('');
    out.push('- **静态组**：未启用动态绑定的直线/矩形/圆/椭圆/圆弧/文字。只在 `init()` 和 `remove()` 发送，`update()` 完全不会重发。');
    out.push('- **动态组**：所有整数/浮点对象，以及属性面板里启用了「动态绑定」的图形/文字。`update()` 用 `memcmp` 只检查这些对象，变化才发包。');
    out.push('- 例：`POWER:` 是未绑定文字，只发一次；`35` 是整数对象，改值后 `update()` 只发 `35`。');
    out.push('- 运行时需要修改的文字，请在属性面板启用动态绑定；否则按静态处理，只在 `init/remove` 发送。');
    out.push('- 前缀和数值必须是两个对象（如文字 `POWER:` + 整数 `35`）；协议不支持替换同一字符串的局部内容。');
    out.push('');
    out.push('| Frame | 静态图形 | 动态图形 | 静态文字 | 动态文字 |');
    out.push('|---|---:|---:|---:|---:|');
    for (const f of frames) out.push(`| ${mdtext(f.name)} | ${f.staticFigures.length} | ${f.dynFigures.length} | ${f.staticTexts.length} | ${f.dynTexts.length} |`);
    out.push('');
  }
  let exFrame = null, exNum = null, exText = null;
  for (const f of frames) {
    if (!exFrame && (f.dynFigures.length || f.dynTexts.length)) exFrame = f;
    if (!exNum) exNum = f.dynFigures.find(o => o.f.type === 'int' || o.f.type === 'float') || null;
    if (!exText) exText = f.dynTexts[0] || null;
  }
  if (!exFrame) exFrame = frames[0] || null;
  let hasSignal = false;
  const sigLines = [];
  for (const f of frames) {
    for (const { sig } of signalBindings(project, f).values()) {
      hasSignal = true;
      const sk = cident(sig.id);
      sigLines.push(`- \`rm_ui_${f.key}_signal_${sk}(float value)\` / \`rm_ui_${f.key}_signal_${sk}_norm(uint16_t 0..1000)\` · ${mdtext(sig.name || sig.id)} (${sig.min}~${sig.max}${sig.unit || ''})`);
    }
  }
  if (hasSignal) {
    out.push('## 实机动态信号');
    out.push('设计器里的动态绑定只是播放预览；实机需要把传感器/裁判系统数据注入下面这些函数，再调用 `tick()` 发送变化：');
    out.push('```c');
    out.push('rm_ui_<frame>_signal_<id>(value);       /* 按信号真实范围注入 */');
    out.push('rm_ui_<frame>_signal_<id>_norm(0..1000); /* 或按 0~1000 归一化注入 */');
    out.push('rm_ui_<frame>_tick(now_ms);');
    out.push('```');
    for (const line of sigLines) out.push(line);
    out.push('');
    out.push('未绑定动态信号的静态图形只在 `init/remove` 发送；数字对象用 `rm_ui_int_set` / `rm_ui_float_set` 修改。');
    out.push('');
  }
  out.push('## 修改对象');
  out.push('所有对象以 `rm_ui_<frame>_<name>` 暴露。例如：');
  out.push('```c');
  if (exNum) out.push(`${exNum.f.type === 'float' ? 'rm_ui_float_set' : 'rm_ui_int_set'}(&${exNum.varName}, ${exNum.f.type === 'float' ? '35.0f' : '35'});   /* 动态数字 */`);
  else if (!exText) out.push('/* 本帧没有动态对象；静态对象只在 init/remove 发送 */');
  if (exText) out.push(`rm_ui_text_set(&${exText.varName}, "READY"); /* 已绑定文字 */`);
  if (exFrame) out.push(`rm_ui_${exFrame.key}_update();`);
  out.push('```');
  out.push('');
  out.push('## 注意');
  out.push('- 每包 ≤7 图；3/4/6 按 2+1、2+2、5+1 拆分，不发送全零补齐图元。');
  out.push(`- 全局 ≤30Hz；当前兵种预算 ${budget}B/s（哨兵/雷达 5120，其余 3720），运行期仍需自行限速。`);
  out.push('- 文本最长 30 字节；中文按 UTF-8 3B 估算，`rm_ui_text_set_width` 用空格补齐固定宽度，不使用 printf。');
  out.push('- 位域结构依赖小端编译器；`rm_ui_figure_t` 必须为 15 字节（头文件有编译期检查）。');
  out.push('- 静态模式 `update` 重发整帧；动态/混合模式使用 `memcmp` 只发变化对象；混合模式只扫描动态组。');
  out.push('- `rm_ui_seq` 与工程 `referee_ui_seq` 共用同一串口时，必须二选一或调用 `rm_ui_seq_set` 同步。');
  out.push('- 图层 7/8/9 常被其他 UI 共用；优先用 `clear_owned()`，不要调用整层删除。');
  out.push('');
  if (diagnostics.length) {
    out.push('## 生成诊断');
    for (const d of diagnostics) out.push(`- [${d.level}] ${d.where ? d.where + ': ' : ''}${d.message}`);
    out.push('');
  }
  out.push('## CMake 示例');
  out.push('```cmake');
  out.push('add_library(rm_ui STATIC rm_ui.c)');
  out.push('target_include_directories(rm_ui PUBLIC ${CMAKE_CURRENT_SOURCE_DIR})');
  out.push('target_link_libraries(your_target rm_ui)');
  out.push('```');
  return out.join('\n');
}

function generate(project, opts) {
  opts = opts || {};
  const mode = opts.mode === 'dynamic' ? 'dynamic' : opts.mode === 'static' ? 'static' : 'mixed';
  const backend = opts.backend === 'payload' ? 1 : opts.backend === 'native' ? 2 : (Number(opts.backend) === 1 || Number(opts.backend) === 2 ? Number(opts.backend) : 0);
  if (!RMU.CRC8_TAB || !RMU.CRC16_TAB) {
    return {
      ok: false,
      mode,
      files: {},
      diagnostics: [{ level: 'error', where: 'codegen', message: 'CRC 表未暴露' }],
      stats: {},
    };
  }
  if (RMU.Dynamic) RMU.Dynamic.ensure(project);
  const diagnostics = validateProject(project, mode);
  if (RMU.projectFigures) {
    project = { ...project, frames: Object.fromEntries(Object.entries(project.frames || {})
      .map(([name, figures]) => [name, RMU.projectFigures(figures)])) };
  }
  const frames = buildFrames(project);
  const cm = project.meta || {};
  const cmakeLines = [];
  if (cm.teamName) cmakeLines.push(`# 战队: ${ctext(cm.teamName)}`);
  if (cm.source) cmakeLines.push(`# 来源: ${ctext(cm.source)}`);
  if (cmakeLines.length) cmakeLines.push('');
  cmakeLines.push(
    'cmake_minimum_required(VERSION 3.10)',
    'project(rm_ui C)',
    'add_library(rm_ui STATIC rm_ui.c)',
    'target_include_directories(rm_ui PUBLIC ${CMAKE_CURRENT_SOURCE_DIR})',
    '',
  );
  const files = {
    'rm_ui.h': emitHeader(project, frames, mode, diagnostics, backend),
    'rm_ui.c': emitSource(project, frames, mode),
    'rm_ui_port.h': emitPortHeader(project, backend),
    'CMakeLists.txt': cmakeLines.join('\n'),
    'README.md': emitReadme(project, frames, mode, diagnostics),
  };
  const stats = {};
  for (const name of Object.keys(project.frames || {})) {
    const packets = RMU.frameToPackets(project.frames[name] || [], project.robotId || 1);
    stats[name] = {
      packets: packets.length,
      bytes: packets.reduce((a, p) => a + 15 + p.payload.length, 0),
    };
  }
  return { ok: !diagnostics.some(d => d.level === 'error'), mode, backend, files, diagnostics, stats };
}

RMU.generateC = generate;
/* 覆盖旧版单文件导出, 保持控制台/旧按钮兼容 */
RMU.exportCCode = function(project, opts) {
  const r = generate(project, opts);
  return r.files['rm_ui.c'] || '';
};
})();
