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
      [c, d, e] = valueParts(f, true);
      break;
    case 'int':
      a = clamp(f.fontSize, 0, L.fontSizeMax);
      [c, d, e] = valueParts(f, false);
      break;
    case 'text':
      a = clamp(f.fontSize, 0, L.fontSizeMax);
      b = RMU.textBytes(f.text).length;
      width = Math.floor(a / 10);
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

/* 混合模式: 数字默认动态; 文字/图形只有在属性面板启用动态绑定时才动态 */
function isRuntimeDynamic(f) {
  if (!f) return false;
  if (f.type === 'int' || f.type === 'float') return true;
  return !!(f.dyn && f.dyn.enabled);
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
        const bytes = RMU.textBytes(f.text);
        if (String(f.text || '').length > L.textMax || bytes.length > L.textMax) {
          addDiag(diags, 'error', `字符内容超过 ${L.textMax} 字节`, where + ` / ${nm}`);
        }
        if (/[^\x20-\x7e]/.test(String(f.text || ''))) {
          addDiag(diags, 'warn', '文本含非 ASCII 字符, 生成时按 ? 替换', where + ` / ${nm}`);
        }
      }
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
      const bytes = RMU.textBytes(f.text);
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
    out.push(`    ${o.varName}.len = ${len}; ${o.varName}.head.detail_b = ${len};`);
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

function emitFrame(frames, mode) {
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
      if (ndf) out.push(`    for (uint16_t i = 0; i < ${ndf}; i++) { rm_ui_${k}_dyn_figs[i]->operate = 2; rm_ui_${k}_last_dyn_figs[i] = *rm_ui_${k}_dyn_figs[i]; }`);
      if (ndt) out.push(`    for (uint16_t i = 0; i < ${ndt}; i++) { rm_ui_${k}_dyn_texts[i]->head.operate = 2; rm_ui_${k}_last_dyn_texts[i] = *rm_ui_${k}_dyn_texts[i]; }`);
    } else {
      if (nf) out.push(`    for (uint16_t i = 0; i < ${nf}; i++) rm_ui_${k}_figs[i]->operate = 2;`);
      if (nt) out.push(`    for (uint16_t i = 0; i < ${nt}; i++) rm_ui_${k}_texts[i]->head.operate = 2;`);
      if (mode === 'dynamic') {
        if (nf) out.push(`    for (uint16_t i = 0; i < ${nf}; i++) rm_ui_${k}_last_figs[i] = *rm_ui_${k}_figs[i];`);
        if (nt) out.push(`    for (uint16_t i = 0; i < ${nt}; i++) rm_ui_${k}_last_texts[i] = *rm_ui_${k}_texts[i];`);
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
      for (const o of frame.figures) out.push(`    ${o.varName}.operate = 3;`);
      for (const o of frame.texts) out.push(`    ${o.varName}.head.operate = 3;`);
    } else {
      if (nf) out.push(`    for (uint16_t i = 0; i < ${nf}; i++) rm_ui_${k}_figs[i]->operate = 3;`);
      if (nt) out.push(`    for (uint16_t i = 0; i < ${nt}; i++) rm_ui_${k}_texts[i]->head.operate = 3;`);
    }
    out.push(...emitSendSequence(frame));
    out.push('}');
    out.push('');
  }
  return out;
}

function emitHeader(project, frames, mode, diagnostics) {
  const out = [];
  out.push('/* ============================================================');
  out.push(' * rm_ui.h —— 由 RM-JIT-UI 生成');
  out.push(` * 模式: ${modeLabel(mode)}`);
  const meta = project.meta || {};
  if (meta.teamName) out.push(` * 战队: ${ctext(meta.teamName)}`);
  if (meta.source) out.push(` * 来源: ${ctext(meta.source)}`);
  if (meta.note) out.push(` * 备注: ${ctext(meta.note)}`);
  out.push(` * 生成时间: ${new Date().toISOString()}`);
  out.push(' * 协议: 0x0301 / 子内容 0x0100、0x0101、0x0102、0x0103、0x0104、0x0110');
  out.push(' * 坐标系: 左下原点, Y 向上, 1920×1080; 弧角 0°=12 点钟, 顺时针');
  out.push(' * 注意: 位域依赖小端编译器(GCC/ARMCC/Clang); 结构体必须 15 字节');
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
  out.push('    uint8_t        len;       /* 实际字节数, 发送时写入 head.detail_b */');
  out.push('} rm_ui_text_t;');
  out.push('');
  out.push('typedef char rm_ui_figure_size_check[(sizeof(rm_ui_figure_t) == 15) ? 1 : -1];');
  out.push('typedef char rm_ui_text_offset_check[(offsetof(rm_ui_text_t, text) == 15) ? 1 : -1];');
  out.push('');
  out.push('/* 机器人 ID: 2027 兵种编号 1/3/4/5/6/7/8/9; 蓝方 +100; 初始化前可修改 */');
  out.push(`extern uint16_t rm_ui_robot_id;`);
  out.push('');
  out.push('/* 用户实现: 把 len 字节写入 UI 串口 */');
  out.push('void rm_ui_write(const uint8_t *buf, uint16_t len);');
  out.push('#ifndef RM_UI_WRITE');
  out.push('#define RM_UI_WRITE(buf, len) rm_ui_write((buf), (len))');
  out.push('#endif');
  out.push('');
  out.push('void rm_ui_text_set(rm_ui_text_t *t, const char *s);');
  out.push('void rm_ui_clear_all(void);');
  out.push('void rm_ui_clear_layer(uint8_t layer);');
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
  out.push('static uint8_t rm_ui_seq = 0;');
  out.push('');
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
  out.push('');
  out.push('static void rm_ui_send_content(uint16_t content_id, const uint8_t *payload, uint16_t len) {');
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
  out.push('}');
  out.push('');
  const hasFigures = frames.some(f => f.figures.length);
  const hasTexts = frames.some(f => f.texts.length);
  if (hasFigures) {
    out.push('static void rm_ui_send_figures(rm_ui_figure_t *const *figs, uint8_t n) {');
    out.push('    uint8_t payload[7 * 15];');
    out.push('    uint8_t size = (n <= 1) ? 1 : (n <= 2) ? 2 : (n <= 5) ? 5 : 7;');
    out.push('    uint16_t content_id;');
    out.push('    memset(payload, 0, sizeof(payload));');
    out.push('    for (uint8_t i = 0; i < n && i < size; i++) memcpy(&payload[i * 15], figs[i], 15);');
    out.push('    if (size == 1) content_id = 0x0101;');
    out.push('    else if (size == 2) content_id = 0x0102;');
    out.push('    else if (size == 5) content_id = 0x0103;');
    out.push('    else content_id = 0x0104;');
    out.push('    rm_ui_send_content(content_id, payload, (uint16_t)(size * 15));');
    out.push('}');
    out.push('');
  }
  if (hasTexts) {
    out.push('static void rm_ui_send_text(rm_ui_text_t *t) {');
    out.push('    uint8_t payload[45];');
    out.push('    if (t->len > RM_UI_TEXT_MAX) t->len = RM_UI_TEXT_MAX;');
    out.push('    t->head.detail_b = t->len;');
    out.push('    memcpy(payload, &t->head, 15);');
    out.push('    memcpy(payload + 15, t->text, RM_UI_TEXT_MAX);');
    out.push('    rm_ui_send_content(0x0110, payload, 45);');
    out.push('}');
    out.push('');
  }
  out.push('void rm_ui_text_set(rm_ui_text_t *t, const char *s) {');
  out.push('    size_t n = s ? strlen(s) : 0;');
  out.push('    if (n > RM_UI_TEXT_MAX) n = RM_UI_TEXT_MAX;');
  out.push('    memset(t->text, 0, RM_UI_TEXT_MAX);');
  out.push('    if (n) memcpy(t->text, s, n);');
  out.push('    t->len = (uint8_t)n;');
  out.push('    t->head.detail_b = (uint8_t)n;');
  out.push('}');
  out.push('');
  out.push('void rm_ui_clear_all(void) { uint8_t p[2] = { 2, 0 }; rm_ui_send_content(0x0100, p, 2); }');
  out.push('void rm_ui_clear_layer(uint8_t layer) { uint8_t p[2] = { 1, layer }; rm_ui_send_content(0x0100, p, 2); }');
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
      }
      if (ndt) {
        out.push(`static rm_ui_text_t *const rm_ui_${frame.key}_dyn_texts[${ndt}] = { ${frame.dynTexts.map(o => '&' + o.varName).join(', ')} };`);
        out.push(`static rm_ui_text_t rm_ui_${frame.key}_last_dyn_texts[${ndt}];`);
      }
    } else {
      if (nf) {
        out.push(`static rm_ui_figure_t *const rm_ui_${frame.key}_figs[${nf}] = { ${frame.figures.map(o => '&' + o.varName).join(', ')} };`);
        if (mode === 'dynamic') out.push(`static rm_ui_figure_t rm_ui_${frame.key}_last_figs[${nf}];`);
      }
      if (nt) {
        out.push(`static rm_ui_text_t *const rm_ui_${frame.key}_texts[${nt}] = { ${frame.texts.map(o => '&' + o.varName).join(', ')} };`);
        if (mode === 'dynamic') out.push(`static rm_ui_text_t rm_ui_${frame.key}_last_texts[${nt}];`);
      }
    }
    out.push('');
  }
  out.push(...emitFrame(frames, mode));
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
  out.push('1. 把 `rm_ui.h`、`rm_ui.c` 加入工程。');
  out.push('2. 实现发送函数：');
  out.push('```c');
  out.push('void rm_ui_write(const uint8_t *buf, uint16_t len) {');
  out.push('    HAL_UART_Transmit(&huart6, (uint8_t *)buf, len, 100);');
  out.push('}');
  out.push('```');
  out.push('3. 初始化前设置 `rm_ui_robot_id`（2027 兵种编号：1 重装、3~5 步兵、6 空中、7 哨兵、8 飞镖、9 雷达；蓝方 +100）。');
  out.push('4. 先 `rm_ui_clear_all()`，再调用某一帧的 `rm_ui_<frame>_init()`。');
  out.push('');
  out.push('## API');
  out.push('```c');
  out.push('void rm_ui_<frame>_init(void);   /* 发送 add 包并记录动态基准 */');
  out.push('void rm_ui_<frame>_update(void); /* 混合/动态: 仅重发变化对象; 静态: 重发整帧 */');
  out.push('void rm_ui_<frame>_remove(void); /* 删除整帧对象 */');
  out.push('void rm_ui_clear_all(void);');
  out.push('void rm_ui_clear_layer(uint8_t layer);');
  out.push('void rm_ui_text_set(rm_ui_text_t *t, const char *s);');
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
  out.push('## 修改对象');
  out.push('所有对象以 `rm_ui_<frame>_<name>` 暴露。例如：');
  out.push('```c');
  if (exNum) out.push(`${exNum.varName}.value = 35;   /* 动态数字 */`);
  else if (!exText) out.push('/* 本帧没有动态对象；静态对象只在 init/remove 发送 */');
  if (exText) out.push(`rm_ui_text_set(&${exText.varName}, "READY"); /* 已绑定文字 */`);
  if (exFrame) out.push(`rm_ui_${exFrame.key}_update();`);
  out.push('```');
  out.push('');
  out.push('## 注意');
  out.push('- 每包 ≤7 图；1/2/5/7 会按协议补齐，空位 operate=0。');
  out.push(`- 全局 ≤30Hz；当前兵种预算 ${budget}B/s（哨兵/雷达 5120，其余 3720），运行期仍需自行限速。`);
  out.push('- 文本仅 ASCII，最长 30 字节；`rm_ui_text_set` 会安全截断。');
  out.push('- 位域结构依赖小端编译器；`rm_ui_figure_t` 必须为 15 字节（头文件有编译期检查）。');
  out.push('- 静态模式 `update` 重发整帧；动态/混合模式使用 `memcmp` 只发变化对象；混合模式只扫描动态组。');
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
  if (!RMU.CRC8_TAB || !RMU.CRC16_TAB) {
    return {
      ok: false,
      mode,
      files: {},
      diagnostics: [{ level: 'error', where: 'codegen', message: 'CRC 表未暴露' }],
      stats: {},
    };
  }
  const diagnostics = validateProject(project, mode);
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
    'rm_ui.h': emitHeader(project, frames, mode, diagnostics),
    'rm_ui.c': emitSource(project, frames, mode),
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
  return { ok: !diagnostics.some(d => d.level === 'error'), mode, files, diagnostics, stats };
}

RMU.generateC = generate;
/* 覆盖旧版单文件导出, 保持控制台/旧按钮兼容 */
RMU.exportCCode = function(project, opts) {
  const r = generate(project, opts);
  return r.files['rm_ui.c'] || '';
};
})();
