/* ============================================================
 * RM-JIT-UI / protocol.js —— 裁判系统客户端 UI 绘制协议核心
 *
 * 依据《RoboMaster 2027 机甲大师高校系列赛通信协议 V1.0.0》(2026-10-29)
 * 与南航 RM-UI-Designer 生成模板交叉验证:
 *  - cmd 0x0301 机器人交互数据: content_id(2)+sender_id(2)+receiver_id(2)+payload(≤112B)
 *    整包 ≤127B, 30Hz 上限, 3720 B/s 预算(哨兵/雷达 5120)
 *  - 子内容 ID: 0x0100 删除 / 0x0101 单图 15B / 0x0102 双图 30B /
 *              0x0103 五图 75B / 0x0104 七图 105B / 0x0110 字符串 45B(15+30)
 *  - 图形 15B 位域: name[3] |
 *      operate(3)|type(3)|layer(4)|color(4)|a(9)|b(9) |
 *      width(10)|x(11)|y(11) | c(10)|d(11)|e(11)
 *  - 坐标系: 原点屏幕左下角, 右上角 (1920,1080), Y 轴向上, 字段 11 位 0~2047
 *  - 弧线角度: 0° 在 12 点钟方向, 顺时针, 9 位 0~359
 *  - 浮点 = 32 位整数 ÷ 1000 (3 位小数); 字符 ≤30 字节 ASCII
 *  - client_id = robot_id + 0x0100
 *  - CRC8: 多项式 0x31, 初值 0xFF (查表); CRC16: 反射多项式 0x8408, 初值 0xFFFF
 * ============================================================ */
'use strict';
const RMU = window.RMU = window.RMU || {};

/* ---------- 常量 ---------- */
RMU.FIG_TYPES = ['line', 'rect', 'round', 'ellipse', 'arc', 'float', 'int', 'text'];
RMU.FIG_LABELS = { line:'直线', rect:'矩形', round:'正圆', ellipse:'椭圆', arc:'圆弧', float:'浮点数', int:'整数', text:'字符' };

/* 颜色索引 = 协议枚举; RGB 为南航设计器实测色 */
RMU.COLORS = [
  { key:'main',   label:'Main(己方)', rgb:null },
  { key:'yellow', label:'黄色',       rgb:'#FFEE46' },
  { key:'green',  label:'绿色',       rgb:'#A8FF2D' },
  { key:'orange', label:'橙色',       rgb:'#FFA308' },
  { key:'purple', label:'紫色',       rgb:'#F029F6' },
  { key:'pink',   label:'粉色',       rgb:'#FF648E' },
  { key:'cyan',   label:'青色',       rgb:'#45FFF2' },
  { key:'black',  label:'黑色',       rgb:'#0A0A0A' },
  { key:'white',  label:'白色',       rgb:'#FFFFFF' },
];
RMU.COLOR_INDEX = {}; RMU.COLORS.forEach((c,i)=>RMU.COLOR_INDEX[c.key]=i);
RMU.COLOR_RGB = {}; RMU.COLORS.forEach(c=>RMU.COLOR_RGB[c.key]=c.rgb);
/* main 是己方色: 协议只发枚举 0, 实际红/蓝由客户端决定; 设计器用固定色示意 */
RMU.MAIN_RGB = '#FF4546';
RMU.BLUE_MAIN_RGB = '#2FA8DF';

RMU.OPERATES = [null, 'add', 'update', 'remove'];

/* 协议约束 */
RMU.LIMITS = {
  coordMax: 2047,       // 11 位坐标上限(超出屏幕不可见)
  screenW: 1920,        // 客户端可见区域
  screenH: 1080,
  widthMax: 1023,       // 线宽 10 位
  radiusMax: 1023,      // 半径 10 位
  fontSizeMax: 511,     // 字号 9 位
  textMax: 30,          // 字符串最长 30 字节
  layerMax: 9,          // 图层 0~9
  perPacket: 7,         // 单包最多 7 图形
  packetBytes: 112,     // 0x0301 内容区上限
  fps: 30,              // 上行频率上限
  bytesPerSec: 3720,    // 1000ms 字节预算(雷达/哨兵 5120)
  safeYMin: 150,        // 客户端自带 HUD 遮挡区下沿(底部 ~150px)
  safeYMax: 940,        // 客户端自带 HUD 遮挡区上沿(顶部 ~140px)
};

/* 浮点显示精度：**仅设计器预览用**。官方协议里 details_b 对浮点是 "No effect"，
 * 客户端固定按「32 位值 ÷ 1000」显示，不受这个字段影响。 */
RMU.DEFAULT_DECIMALS = 2;

/* 客户端字符步进 = 字号 × CELL_RATIO。
 * 2026-12-02 用 CR-Infantry 真实客户端截图标定：AUTO AIM/FRIC/FEED/SPIN 四个样本
 * 步进 0.98~1.00 × 字号 → 默认 1.0；字形只占 0.65×字号宽、0.64×字号高（见 font.js）。
 * 固件仿真面板里仍可微调。 */
RMU.CELL_RATIO = 1;
RMU.textWidth = function (text, fontSize) {
  return String(text == null ? '' : text).length * (fontSize || 20) * RMU.CELL_RATIO;
};

/* 2027 机器人兵种编号(通信协议 V1.0.0 附录二)。2 为保留位; 10/11 是基地/前哨, 不是机器人兵种。
 * 设计器不区分红蓝方: main 色由客户端按己方颜色渲染。蓝方机器人 ID = 红方 ID + 100。 */
RMU.ROBOT_IDS = [
  { id: 1, label: '重装' },
  { id: 3, label: '步兵' },
  { id: 4, label: '步兵' },
  { id: 5, label: '步兵' },
  { id: 6, label: '空中' },
  { id: 7, label: '哨兵' },
  { id: 8, label: '飞镖' },
  { id: 9, label: '雷达' },
];

/* 2027 带宽: 重装/步兵/空中/飞镖 3720B/s; 哨兵/雷达 5120B/s */
RMU.bytesPerSecFor = function(id) {
  const t = Number(id) >= 100 ? Number(id) - 100 : Number(id);
  return t === 7 || t === 9 ? 5120 : 3720;
};

/* ---------- CRC(表与算法同南航实现, 逐字节一致) ---------- */
const CRC8_TAB = [
  0x00,0x5e,0xbc,0xe2,0x61,0x3f,0xdd,0x83,0xc2,0x9c,0x7e,0x20,0xa3,0xfd,0x1f,0x41,
  0x9d,0xc3,0x21,0x7f,0xfc,0xa2,0x40,0x1e,0x5f,0x01,0xe3,0xbd,0x3e,0x60,0x82,0xdc,0x23,
  0x7d,0x9f,0xc1,0x42,0x1c,0xfe,0xa0,0xe1,0xbf,0x5d,0x03,0x80,0xde,0x3c,0x62,0xbe,0xe0,
  0x02,0x5c,0xdf,0x81,0x63,0x3d,0x7c,0x22,0xc0,0x9e,0x1d,0x43,0xa1,0xff,0x46,0x18,0xfa,
  0xa4,0x27,0x79,0x9b,0xc5,0x84,0xda,0x38,0x66,0xe5,0xbb,0x59,0x07,0xdb,0x85,0x67,
  0x39,0xba,0xe4,0x06,0x58,0x19,0x47,0xa5,0xfb,0x78,0x26,0xc4,0x9a,0x65,0x3b,0xd9,0x87,
  0x04,0x5a,0xb8,0xe6,0xa7,0xf9,0x1b,0x45,0xc6,0x98,0x7a,0x24,0xf8,0xa6,0x44,0x1a,0x99,
  0xc7,0x25,0x7b,0x3a,0x64,0x86,0xd8,0x5b,0x05,0xe7,0xb9,
  0x8c,0xd2,0x30,0x6e,0xed,0xb3,0x51,0x0f,0x4e,0x10,0xf2,0xac,0x2f,0x71,0x93,0xcd,0x11,
  0x4f,0xad,0xf3,0x70,0x2e,0xcc,0x92,0xd3,0x8d,0x6f,0x31,0xb2,0xec,0x0e,0x50,0xaf,0xf1,
  0x13,0x4d,0xce,0x90,0x72,0x2c,0x6d,0x33,0xd1,0x8f,0x0c,0x52,0xb0,0xee,0x32,0x6c,0x8e,
  0xd0,0x53,0x0d,0xef,0xb1,0xf0,0xae,0x4c,0x12,0x91,0xcf,0x2d,0x73,0xca,0x94,0x76,0x28,
  0xab,0xf5,0x17,0x49,0x08,0x56,0xb4,0xea,0x69,0x37,0xd5,0x8b,0x57,0x09,0xeb,0xb5,
  0x36,0x68,0x8a,0xd4,0x95,0xcb,0x29,0x77,0xf4,0xaa,0x48,0x16,0xe9,0xb7,0x55,0x0b,0x88,
  0xd6,0x34,0x6a,0x2b,0x75,0x97,0xc9,0x4a,0x14,0xf6,0xa8,
  0x74,0x2a,0xc8,0x96,0x15,0x4b,0xa9,0xf7,0xb6,0xe8,0x0a,0x54,0xd7,0x89,0x6b,0x35,
];
const CRC16_TAB = [
  0x0000,0x1189,0x2312,0x329b,0x4624,0x57ad,0x6536,0x74bf,0x8c48,0x9dc1,0xaf5a,0xbed3,0xca6c,0xdbe5,0xe97e,0xf8f7,
  0x1081,0x0108,0x3393,0x221a,0x56a5,0x472c,0x75b7,0x643e,0x9cc9,0x8d40,0xbfdb,0xae52,0xdaed,0xcb64,0xf9ff,0xe876,
  0x2102,0x308b,0x0210,0x1399,0x6726,0x76af,0x4434,0x55bd,0xad4a,0xbcc3,0x8e58,0x9fd1,0xeb6e,0xfae7,0xc87c,0xd9f5,
  0x3183,0x200a,0x1291,0x0318,0x77a7,0x662e,0x54b5,0x453c,0xbdcb,0xac42,0x9ed9,0x8f50,0xfbef,0xea66,0xd8fd,0xc974,
  0x4204,0x538d,0x6116,0x709f,0x0420,0x15a9,0x2732,0x36bb,0xce4c,0xdfc5,0xed5e,0xfcd7,0x8868,0x99e1,0xab7a,0xbaf3,
  0x5285,0x430c,0x7197,0x601e,0x14a1,0x0528,0x37b3,0x263a,0xdecd,0xcf44,0xfddf,0xec56,0x98e9,0x8960,0xbbfb,0xaa72,
  0x6306,0x728f,0x4014,0x519d,0x2522,0x34ab,0x0630,0x17b9,0xef4e,0xfec7,0xcc5c,0xddd5,0xa96a,0xb8e3,0x8a78,0x9bf1,
  0x7387,0x620e,0x5095,0x411c,0x35a3,0x242a,0x16b1,0x0738,0xffcf,0xee46,0xdcdd,0xcd54,0xb9eb,0xa862,0x9af9,0x8b70,
  0x8408,0x9581,0xa71a,0xb693,0xc22c,0xd3a5,0xe13e,0xf0b7,0x0840,0x19c9,0x2b52,0x3adb,0x4e64,0x5fed,0x6d76,0x7cff,
  0x9489,0x8500,0xb79b,0xa612,0xd2ad,0xc324,0xf1bf,0xe036,0x18c1,0x0948,0x3bd3,0x2a5a,0x5ee5,0x4f6c,0x7df7,0x6c7e,
  0xa50a,0xb483,0x8618,0x9791,0xe32e,0xf2a7,0xc03c,0xd1b5,0x2942,0x38cb,0x0a50,0x1bd9,0x6f66,0x7eef,0x4c74,0x5dfd,
  0xb58b,0xa402,0x9699,0x8710,0xf3af,0xe226,0xd0bd,0xc134,0x39c3,0x284a,0x1ad1,0x0b58,0x7fe7,0x6e6e,0x5cf5,0x4d7c,
  0xc60c,0xd785,0xe51e,0xf497,0x8028,0x91a1,0xa33a,0xb2b3,0x4a44,0x5bcd,0x6956,0x78df,0x0c60,0x1de9,0x2f72,0x3efb,
  0xd68d,0xc704,0xf59f,0xe416,0x90a9,0x8120,0xb3bb,0xa232,0x5ac5,0x4b4c,0x79d7,0x685e,0x1ce1,0x0d68,0x3ff3,0x2e7a,
  0xe70e,0xf687,0xc41c,0xd595,0xa12a,0xb0a3,0x8238,0x93b1,0x6b46,0x7acf,0x4854,0x59dd,0x2d62,0x3ceb,0x0e70,0x1ff9,
  0xf78f,0xe606,0xd49d,0xc514,0xb1ab,0xa022,0x92b9,0x8330,0x7bc7,0x6a4e,0x58d5,0x495c,0x3de3,0x2c6a,0x1ef1,0x0f78,
];
RMU.crc8 = function(bytes) {
  let crc = 0xff;
  for (let i = 0; i < bytes.length; i++) crc = CRC8_TAB[(crc ^ bytes[i]) & 0xff];
  return crc & 0xff;
};
RMU.crc16 = function(bytes) {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) crc = (crc >> 8) ^ CRC16_TAB[(crc ^ bytes[i]) & 0xff];
  return crc & 0xffff;
};

/* 生成器需要直接输出 CRC 查表 */
RMU.CRC8_TAB = CRC8_TAB;
RMU.CRC16_TAB = CRC16_TAB;

/* ---------- 工具 ---------- */
RMU.hexToRgb = function(hex) {
  const h = String(hex || '').replace('#', '');
  const v = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return isNaN(v) ? [255, 255, 255] : [(v >> 16) & 255, (v >> 8) & 255, v & 255];
};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(v)));

/* 任意 RGB → 最近协议色 (HSV 色相优先; 灰阶按明度归黑白) — 供 RGB 选择器吸附 */
RMU.nearestProtoColor = function(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  if (mx - mn < 44) return (0.299 * r + 0.587 * g + 0.114 * b) < 128 ? 'black' : 'white';
  const hueOf = () => {
    let h;
    if (mx === r) h = 60 * (((g - b) / (mx - mn)) % 6);
    else if (mx === g) h = 60 * ((b - r) / (mx - mn) + 2);
    else h = 60 * ((r - g) / (mx - mn) + 4);
    return (h + 360) % 360;
  };
  const hue = hueOf(), sat = (mx - mn) / mx, lum = (mx + mn) / 2 / 255;
  const PROTO = {
    yellow: [54, 0.73, 0.64], green: [85, 0.82, 0.59], orange: [31, 0.97, 0.52],
    purple: [301, 0.83, 0.51], pink: [343, 0.61, 0.69], cyan: [185, 0.73, 0.64],
  };
  let best = lum < 0.22 ? 'black' : (lum > 0.85 ? 'white' : 'white'), bd = Infinity;
  for (const [key, [ph, ps, pl]] of Object.entries(PROTO)) {
    let hd = Math.abs(hue - ph); if (hd > 180) hd = 360 - hd;
    const d = (hd / 30) ** 2 + ((sat - ps) * 1.2) ** 2 + ((lum - pl) * 1.5) ** 2;
    if (d < bd) { bd = d; best = key; }
  }
  if (lum < 0.22) best = 'black';
  if (lum > 0.88 && mx - mn < 60) best = 'white';
  return best;
};

/* 图形名 3 字节: 仅 ASCII 32~126 */
RMU.nameBytes = function(name) {
  const out = [32, 32, 32];
  const s = String(name || '');
  for (let i = 0; i < 3 && i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 32 && c <= 126) out[i] = c;
  }
  return out;
};

/* ---------- 图形编码: figure 对象 → 15 字节 ----------
 * operate: 1=add 2=update 3=remove (静态导出默认 add)
 * 字段布局见文件头注释; text 的 width = 字号/10(南航模板约定)
 */
RMU.encodeFigure = function(f, operate = 1) {
  const bytes = new Uint8Array(15);
  const name = RMU.nameBytes(f.name);
  bytes[0] = name[0]; bytes[1] = name[1]; bytes[2] = name[2];

  const type = RMU.FIG_TYPES.indexOf(f.type);
  /* 颜色: 协议枚举直接用; 自定义 RGB(hex) → 最近协议色(串口仅支持 9 色) */
  let colorKey = f.color;
  if (colorKey && colorKey[0] === '#') {
    const [r, g, b] = RMU.hexToRgb(colorKey);
    colorKey = RMU.nearestProtoColor(r, g, b);
  }
  const colorIdx = RMU.COLOR_INDEX[colorKey] !== undefined ? RMU.COLOR_INDEX[colorKey] : 0;
  const layer = clamp(f.layer, 0, RMU.LIMITS.layerMax);

  let a = 0, b = 0, c = 0, d = 0, e = 0;
  let width = clamp(f.width, 0, RMU.LIMITS.widthMax);
  switch (f.type) {
    case 'line': case 'rect':
      d = clamp(f.x2, 0, RMU.LIMITS.coordMax); e = clamp(f.y2, 0, RMU.LIMITS.coordMax); break;
    case 'round': c = clamp(f.r, 0, RMU.LIMITS.radiusMax); break;
    case 'ellipse': d = clamp(f.rx, 0, RMU.LIMITS.coordMax); e = clamp(f.ry, 0, RMU.LIMITS.coordMax); break;
    case 'arc':
      a = clamp(f.a0, 0, 359); b = clamp(f.a1, 0, 359);
      d = clamp(f.rx, 0, RMU.LIMITS.coordMax); e = clamp(f.ry, 0, RMU.LIMITS.coordMax); break;
    case 'float': {
      a = clamp(f.fontSize, 0, RMU.LIMITS.fontSizeMax);
      /* 2027 协议表 1-28：浮点的 details_b 为“无作用”（不影响显示）。
       * 客户端显示 = 32 位值 ÷ 1000，小数位由客户端自己决定。
       * 所以这里不写 b；模型里的 decimals 只是设计器的显示精度。 */
      const n = Math.round(Number(f.value || 0) * 1000) | 0;
      c = n & 0x3ff; d = (n >> 10) & 0x7ff; e = (n >> 21) & 0x7ff;
      break;
    }
    case 'int': {
      a = clamp(f.fontSize, 0, RMU.LIMITS.fontSizeMax);
      const n = Math.round(Number(f.value || 0)) | 0;
      c = n & 0x3ff; d = (n >> 10) & 0x7ff; e = (n >> 21) & 0x7ff;
      break;
    }
    case 'text':
      a = clamp(f.fontSize, 0, RMU.LIMITS.fontSizeMax);
      b = clamp(RMU.textBytes(RMU.textPayload(f)).length, 0, RMU.LIMITS.textMax);
      break;
  }

  const bf1 = ((operate & 7))
    | ((type & 7) << 3)
    | ((layer & 15) << 6)
    | ((colorIdx & 15) << 10)
    | ((a & 511) << 14)
    | ((b & 511) << 23);
  const bf2 = (width & 1023)
    | ((clamp(f.x, 0, RMU.LIMITS.coordMax) & 2047) << 10)
    | ((clamp(f.y, 0, RMU.LIMITS.coordMax) & 2047) << 21);
  const bf3 = (c & 1023)
    | ((d & 2047) << 10)
    | ((e & 2047) << 21);

  bytes[3] = bf1 & 0xff; bytes[4] = (bf1 >>> 8) & 0xff; bytes[5] = (bf1 >>> 16) & 0xff; bytes[6] = (bf1 >>> 24) & 0xff;
  bytes[7] = bf2 & 0xff; bytes[8] = (bf2 >>> 8) & 0xff; bytes[9] = (bf2 >>> 16) & 0xff; bytes[10] = (bf2 >>> 24) & 0xff;
  bytes[11] = bf3 & 0xff; bytes[12] = (bf3 >>> 8) & 0xff; bytes[13] = (bf3 >>> 16) & 0xff; bytes[14] = (bf3 >>> 24) & 0xff;
  return bytes;
};

/* 字符串 → 字节(仅 ASCII 安全, 越界字符以 '?' 代替) */
RMU.textBytes = function(str) {
  const out = [];
  const s = String(str || '');
  for (let i = 0; i < s.length && out.length < RMU.LIMITS.textMax; i++) {
    const c = s.charCodeAt(i);
    out.push(c >= 32 && c <= 126 ? c : 63);
  }
  return out;
};

/* ---------- 交互数据内容打包 ----------
 * pack: { contentId, bytes }
 * figures: 1/2/5/7 图 → 0x0101/0x0102/0x0103/0x0104(不足补零图形, 与南航一致)
 * text 图形单独成包 0x0110 (15B 配置 + 30B 内容)
 */
RMU.buildFigurePayload = function(figBytesList) {
  const n = figBytesList.length;
  let contentId, size;
  if (n <= 1)      { contentId = 0x0101; size = 1; }
  else if (n <= 2) { contentId = 0x0102; size = 2; }
  else if (n <= 5) { contentId = 0x0103; size = 5; }
  else             { contentId = 0x0104; size = 7; }
  const payload = new Uint8Array(size * 15);
  figBytesList.forEach((b, i) => payload.set(b, i * 15));
  return { contentId, payload };
};

RMU.buildStringPayload = function(fig) {
  const payload = new Uint8Array(45);
  payload.set(RMU.encodeFigure(fig, fig._op || 1), 0);
  const chars = RMU.textBytes(RMU.textPayload(fig));
  for (let i = 0; i < chars.length; i++) payload[15 + i] = chars[i];
  return { contentId: 0x0110, payload };
};

/* 删除: kind 'layer'=删除指定图层(操作1) | 'all'=删除全部(操作2) */
RMU.buildDeletePayload = function(kind, layer) {
  const payload = new Uint8Array(2);
  payload[0] = kind === 'all' ? 2 : 1;
  payload[1] = clamp(layer, 0, RMU.LIMITS.layerMax);
  return { contentId: 0x0100, payload };
};

/* ---------- 完整串口帧 ----------
 * frame: SOF(1)+len(2)+seq(1)+crc8(1) + cmd(2) + content_id(2)+sender(2)+receiver(2) + payload + crc16(2)
 * data_length = 6 + payload 长度 (content_id+sender+receiver+payload, 不含 cmd_id 与 CRC16)
 */
RMU.buildFrame = function(pack, robotId, seq, clientId = robotId + 0x0100) {
  const dataLen = 6 + pack.payload.length;
  const frame = new Uint8Array(9 + dataLen); // header 5 + cmd 2 + data + crc16 2
  frame[0] = 0xA5;
  frame[1] = dataLen & 0xff; frame[2] = (dataLen >> 8) & 0xff;
  frame[3] = seq & 0xff;
  frame[4] = RMU.crc8(frame.subarray(0, 4));
  frame[5] = 0x0301 & 0xff; frame[6] = (0x0301 >> 8) & 0xff;
  frame[7] = pack.contentId & 0xff; frame[8] = (pack.contentId >> 8) & 0xff;
  frame[9] = robotId & 0xff; frame[10] = (robotId >> 8) & 0xff;
  frame[11] = clientId & 0xff; frame[12] = (clientId >> 8) & 0xff;
  frame.set(pack.payload, 13);
  const crc = RMU.crc16(frame.subarray(0, frame.length - 2));
  frame[frame.length - 2] = crc & 0xff; frame[frame.length - 1] = (crc >> 8) & 0xff;
  return frame;
};

/* ---------- 帧序列化: 一帧图形 → 有序串口帧数组 ----------
 * 顺序: 先字符串包(0x0110)再图形包? → 按图形列表顺序, 文本独立成包;
 * 每 100ms 一包为安全节奏(30Hz 上限内)。
 */
RMU.frameToPackets = function(figures, robotId) {
  const packs = [];
  let group = [];
  const flush = () => {
    while (group.length) {
      const count = group.length >= 7 ? 7 : group.length >= 5 ? 5 : group.length >= 2 ? 2 : 1;
      packs.push(RMU.buildFigurePayload(group.splice(0, count)));
    }
  };
  for (const f of RMU.projectFigures ? RMU.projectFigures(figures) : figures) {
    if (f.type === 'text') {
      flush();
      packs.push(RMU.buildStringPayload(f));
    } else {
      /* f._op 允许调用方指定 1=ADD / 2=CHANGE / 3=DELETE（固件仿真用） */
      group.push(RMU.encodeFigure(f, f._op || 1));
      if (group.length === 7) flush();
    }
  }
  flush();
  return packs;
};

RMU.frameToSerialFrames = function(figures, robotId, seqStart = 0) {
  return RMU.frameToPackets(figures, robotId).map((p, i) => RMU.buildFrame(p, robotId, (seqStart + i) & 0xff));
};

RMU.concatFrames = function(frames) {
  let len = 0; frames.forEach(f => len += f.length);
  const out = new Uint8Array(len);
  let off = 0; frames.forEach(f => { out.set(f, off); off += f.length; });
  return out;
};

/* ---------- 校验(编辑器实时) ----------
 * 返回 [{level:'error'|'warn', name, msg}]
 */
RMU.validateFigure = function(f) {
  const L = RMU.LIMITS, items = [];
  const nm = String(f.name || '');
  if (!nm.length) items.push({ level:'error', name:f.name, msg:'图形名为空' });
  else if (nm.length > 3) items.push({ level:'error', name:f.name, msg:`图形名 "${nm}" 超过 3 字节` });
  else for (const ch of nm) {
    const c = ch.charCodeAt(0);
    if (c < 32 || c > 126) { items.push({ level:'error', name:f.name, msg:`图形名 "${nm}" 含非 ASCII 字符` }); break; }
  }
  const inScreen = (x, y) => x >= 0 && x <= L.screenW && y >= 0 && y <= L.screenH;
  const inField = (x, y) => x >= 0 && x <= L.coordMax && y >= 0 && y <= L.coordMax;
  if (!inField(f.x, f.y)) items.push({ level:'error', name:f.name, msg:`起点 (${f.x},${f.y}) 超出 0~2047` });
  else if (!inScreen(f.x, f.y)) items.push({ level:'warn', name:f.name, msg:`起点 (${f.x},${f.y}) 超出可见区域 1920×1080` });
  if (f.type === 'line' || f.type === 'rect') {
    if (!inField(f.x2, f.y2)) items.push({ level:'error', name:f.name, msg:`终点 (${f.x2},${f.y2}) 超出 0~2047` });
    else if (!inScreen(f.x2, f.y2)) items.push({ level:'warn', name:f.name, msg:`终点 (${f.x2},${f.y2}) 超出可见区域` });
  }
  if (f.type === 'round' && f.r > L.radiusMax) items.push({ level:'error', name:f.name, msg:`半径 ${f.r} > ${L.radiusMax}` });
  if (f.type === 'ellipse' || f.type === 'arc') {
    if (f.rx > L.coordMax || f.ry > L.coordMax) items.push({ level:'error', name:f.name, msg:'长短轴超出 0~2047' });
    if (f.type === 'arc' && (f.a0 < 0 || f.a0 > 359 || f.a1 < 0 || f.a1 > 359)) items.push({ level:'error', name:f.name, msg:'弧线角度需在 0~359' });
  }
  if (f.width > L.widthMax) items.push({ level:'error', name:f.name, msg:`线宽 ${f.width} > ${L.widthMax}` });
  /* 可见区域包围盒: 不改变设计, 只提示会溢出/压到别的 UI 的对象 */
  let bx0 = f.x, bx1 = f.x, by0 = f.y, by1 = f.y;
  if (f.type === 'line' || f.type === 'rect') {
    bx0 = Math.min(f.x, f.x2); bx1 = Math.max(f.x, f.x2);
    by0 = Math.min(f.y, f.y2); by1 = Math.max(f.y, f.y2);
  } else if (f.type === 'round') {
    bx0 = f.x - f.r; bx1 = f.x + f.r; by0 = f.y - f.r; by1 = f.y + f.r;
  } else if (f.type === 'ellipse' || f.type === 'arc') {
    bx0 = f.x - f.rx; bx1 = f.x + f.rx; by0 = f.y - f.ry; by1 = f.y + f.ry;
  } else if (f.type === 'text' || f.type === 'int' || f.type === 'float') {
    const label = RMU.figureText ? RMU.figureText(f) : (f.type === 'text' ? String(f.text || '') : String(f.value == null ? 0 : f.value));
    const fs = f.fontSize || 20;
    /* 客户端是等宽字格:宽 = 字符数 × 字号, 高 = 字号, 从 (x,y) 向右上铺 */
    /* 客户端锚点 = 文字框上沿（屏幕坐标），框向协议 -y 延伸一个字号 */
    bx0 = f.x; bx1 = f.x + RMU.textWidth(label, fs);
    by0 = f.y - fs; by1 = f.y;
  }
  if (bx0 < 0 || bx1 > L.screenW || by0 < 0 || by1 > L.screenH) {
    items.push({ level:'warn', name:f.name, msg:`图形包围盒 ${Math.round(bx0)},${Math.round(by0)} ~ ${Math.round(bx1)},${Math.round(by1)} 超出可见区域 1920×1080，实机会被裁切或压到其他 UI` });
  }
  if (f.type === 'text' || f.type === 'int' || f.type === 'float') {
    if (f.fontSize > L.fontSizeMax) items.push({ level:'error', name:f.name, msg:`字号 ${f.fontSize} > ${L.fontSizeMax}` });
    if (f.type === 'text') {
      const n = RMU.textBytes(RMU.textPayload(f)).length;
      if ((f.text || '').length > L.textMax || n >= RMU.LIMITS.textMax && (f.text||'').length > n)
        items.push({ level:'error', name:f.name, msg:`字符内容超过 ${L.textMax} 字节(非 ASCII 按替换计)` });
      for (const ch of String(f.text || '')) {
        const c = ch.charCodeAt(0);
        if (c > 126) { items.push({ level:'warn', name:f.name, msg:'字符内容含非 ASCII, 客户端可能显示异常' }); break; }
      }
    }
  }
  return items;
};

/* 字符图元的实际发送内容：定宽(padTo)时补空格。
 * 客户端用 CHANGE 覆盖时不会擦掉旧字符，所以动态行必须等长——真实固件就是这么做的
 * (RC: referee_ui_status_text() 统一补到 18 字符)。 */
RMU.textPayload = function(f) {
  const s = String((f && f.text) || '');
  const n = Number(f && f.padTo);
  return (n > 0 && s.length < n) ? s + ' '.repeat(n - s.length) : s;
};

/* 统一取图形显示文本(画布 / 校验 / 导出 / 缩略图共用) */
RMU.figureText = function(f) {
  if (!f) return '';
  if (f.type === 'text') return RMU.textPayload(f);
  if (f.type === 'int') return String(Math.round(Number(f.value) || 0));
  if (f.type === 'float') {
    const dec = f.decimals === undefined ? RMU.DEFAULT_DECIMALS : f.decimals;
    return Number(f.value || 0).toFixed(Math.max(0, Math.min(3, dec | 0)));
  }
  return '';
};

RMU.validateFrame = function(figures) {
  const projection = RMU.projectGeometry ? RMU.projectGeometry(figures) : { figures, issues: [] };
  figures = projection.figures;
  const items = [...projection.issues];
  const names = new Set();
  for (const f of figures) {
    items.push(...RMU.validateFigure(f));
    if (names.has(f.name)) items.push({ level:'error', name:f.name, msg:`图形名 "${f.name}" 在同帧内重复` });
    names.add(f.name);
  }
  /* 协议只限制「单包 ≤7 图」，不限每层数量；图层只有 0~9 的范围限制。 */
  const graphicCount = figures.filter(f => f.type !== 'text').length;
  const packets = Math.ceil(graphicCount / 7) + figures.filter(f => f.type === 'text').length;
  if (packets > 1)
    items.push({ level:'info', name:null, msg:`本帧 ${figures.length} 个图形(${graphicCount} 图元 + ${figures.length - graphicCount} 字符) → ${packets} 包，每包 ≤7 图 / ≤127B` });

  /* 动态字符必须等长：客户端 CHANGE 只覆盖新串长度，短串会残留旧字符 */
  const dynTexts = figures.filter(f => f.type === 'text' && RMU.figureRole(f) === 'dynamic');
  if (dynTexts.length) {
    const lens = new Set(dynTexts.map(f => RMU.textPayload(f).length));
    if (lens.size > 1) {
      items.push({ level:'warn', name:null, msg:`动态字符长度不一致(${[...lens].sort((a,b)=>a-b).join(' / ')} 字符)，CHANGE 覆盖会残留旧字符；建议统一补齐到同一宽度` });
    }
    const short = dynTexts.filter(f => !(f.padTo > 0) && RMU.textPayload(f).length < 8);
    if (short.length === dynTexts.length && dynTexts.length > 1)
      items.push({ level:'info', name:null, msg:'所有动态字符都没设「定宽」，切换文本时长度一变就会残留；可在属性面板设 定宽(字符)' });
  }
  return items;
};

/* C 代码导出: 由 codegen.js 提供(混合/静态/动态, 多 Frame, 文本安全) */
RMU.exportCCode = function(project, opts) {
  if (!RMU.generateC) throw new Error('codegen.js 未加载');
  return RMU.generateC(project, opts || {}).files['rm_ui.c'] || '';
};

/* ---------- 串口 bin 导出 ---------- */
RMU.exportBin = function(project) {
  const all = [];
  let seq = 0;
  for (const fname of Object.keys(project.frames)) {
    const frames = RMU.frameToSerialFrames(project.frames[fname], project.robotId, seq);
    frames.forEach(f => all.push(f));
    seq = (seq + frames.length) & 0xff;
  }
  return RMU.concatFrames(all);
};

/* ---------- .rmui v2 兼容导出/导入(南航 RM-UI-Designer) ----------
 * 注意: 南航的 3 字节 figure_name 是它自己的寻址方案;
 * 本工具优先保留原始 name 到 label, 协议名另生成唯一 3 字节。
 */
function rmuiIdentifiers(names, fallback, {
  key = name => name,
  reserved = [],
  valid = name => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name),
} = {}) {
  const used = new Set(reserved);
  const exact = names.map((name, index) => {
    const id = key(name, index);
    if (!valid(name) || used.has(id)) return null;
    used.add(id);
    return name;
  });
  return exact.map((name, index) => {
    if (name !== null) return name;
    let base = names[index].trim().replace(/[^A-Za-z0-9_]+/g, '_');
    if (!/[A-Za-z0-9]/.test(base)) base = fallback;
    else if (/^\d/.test(base)) base = fallback + '_' + base;
    let candidate = base;
    for (let suffix = 2; used.has(key(candidate, index)); suffix++) candidate = base + '_' + suffix;
    used.add(key(candidate, index));
    return candidate;
  });
}

RMU.exportRmui = function(project) {
  const frames = Object.keys(project.frames);
  /* ui_interface.* 和 ui_types.h 已被生成器占用。Windows 文件名不区分大小写。 */
  const frameIds = rmuiIdentifiers(frames, 'Frame', { key: name => name.toLowerCase(), reserved: ['interface', 'types'] });
  const studioNames = [];
  const data = Object.fromEntries(frames.map((fname, frameIndex) => {
    const frameId = frameIds[frameIndex];
    const orig = project.frames[fname];
    const figures = (RMU.projectFigures ? RMU.projectFigures(orig) : orig).filter(f => RMU.FIG_TYPES.includes(f.type));
    const names = figures.map(f => String(f.label || '').trim() ? String(f.label) : String(f.name || ''));
    const groups = figures.map(f => String(f.group || '').trim() ? String(f.group) : 'Ungroup');
    const uniqueGroups = [...new Set(groups)];
    const groupIds = rmuiIdentifiers(uniqueGroups, 'Group');
    const groupMap = new Map(uniqueGroups.map((group, i) => [group, groupIds[i]]));
    /* 生成器用 group_name 拼接 C 符号，分组中的下划线也可能造成重名。 */
    const nameIds = rmuiIdentifiers(names, 'Object', { key: (name, i) => groupMap.get(groups[i]) + '_' + name });
    const objectKeys = rmuiIdentifiers(figures.map(f => String(f.name || '')), 'Object', { valid: Boolean });
    const originalObjects = [];
    const objs = figures.map((f, i) => {
      let colorKey = f.color;
      if (colorKey && colorKey[0] === '#') {
        const [r, g, b] = RMU.hexToRgb(colorKey);
        colorKey = RMU.nearestProtoColor(r, g, b);
      }
      const name = nameIds[i], group = groupMap.get(groups[i]), objectKey = objectKeys[i];
      const original = {};
      if (names[i] !== name) original.label = names[i];
      if (groups[i] !== group) original.group = groups[i];
      if (Object.keys(original).length) originalObjects.push([objectKey, original]);
      const base = { id: i + 1, name, layer: f.layer, group, color: colorKey };
      let o;
      switch (f.type) {
        case 'line':   o = { ...base, type:'UiLine',   x:f.x, y:f.y, x2:f.x2, y2:f.y2, lineWidth:f.width }; break;
        case 'rect': {
          const x0 = Math.min(f.x, f.x2), y0 = Math.min(f.y, f.y2);
          o = { ...base, type:'UiRect', x:x0, y:y0, width:Math.abs(f.x2-f.x), height:Math.abs(f.y2-f.y), lineWidth:f.width };
          break;
        }
        case 'round':  o = { ...base, type:'UiRound',  x:f.x, y:f.y, r:f.r, lineWidth:f.width }; break;
        case 'ellipse':o = { ...base, type:'UiEllipse',x:f.x, y:f.y, rx:f.rx, ry:f.ry, lineWidth:f.width }; break;
        case 'arc':    o = { ...base, type:'UiArc',    x:f.x, y:f.y, rx:f.rx, ry:f.ry, startAngle:f.a0, endAngle:f.a1, lineWidth:f.width }; break;
        case 'float':  o = { ...base, type:'UiFloat',  x:f.x, y:f.y, fontSize:f.fontSize, float:f.value }; break;
        case 'int':    o = { ...base, type:'UiNumber', x:f.x, y:f.y, fontSize:f.fontSize, number:f.value }; break;
        case 'text':   o = { ...base, type:'UiText',   x:f.x, y:f.y, fontSize:f.fontSize, text:f.text }; break;
      }
      return [objectKey, o];
    });
    if (fname !== frameId || originalObjects.length) {
      const original = {};
      if (fname !== frameId) original.frame = fname;
      if (originalObjects.length) original.objects = Object.fromEntries(originalObjects);
      studioNames.push([frameId, original]);
    }
    return [frameId, Object.fromEntries(objs)];
  }));
  const meta = project.meta ? {
    teamName: String(project.meta.teamName || '').trim().slice(0, 60),
    source: String(project.meta.source || '').trim().slice(0, 160),
    note: String(project.meta.note || '').trim().slice(0, 240),
  } : null;
  const selected = frameIds[frames.indexOf(project.cur)] || frameIds[0] || 'default';
  const out = { version: 2, data, selected };
  if (meta && (meta.teamName || meta.source || meta.note)) out.meta = meta;
  /* 上游只读取 data。Studio 用这份可选映射恢复编辑名。 */
  if (studioNames.length) out.studioNames = Object.fromEntries(studioNames);
  return out;
};

/* 是否包含完整几何(用于识别"只有对象清单"的模板) */
function rmuiGeomComplete(o) {
  const num = v => typeof v === 'number' && isFinite(v);
  if (!o || !o.type) return false;
  if (o.type === 'UiLine') return num(o.x) && num(o.y) && num(o.x2) && num(o.y2);
  if (o.type === 'UiRect') return num(o.x) && num(o.y) && num(o.width) && num(o.height);
  if (o.type === 'UiRound') return num(o.x) && num(o.y) && num(o.r);
  if (o.type === 'UiEllipse' || o.type === 'UiArc') return num(o.x) && num(o.y) && num(o.rx) && num(o.ry);
  if (o.type === 'UiFloat' || o.type === 'UiNumber' || o.type === 'UiText') return num(o.x) && num(o.y) && num(o.fontSize);
  return false;
}

/* 原始长名字 → 唯一 3 字节协议名; 原始名保留在 fig.label */
function rmuiUniqueName(raw, used) {
  let base = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!base) base = 'OBJ';
  base = (base + '000').slice(0, 3);
  if (!used.has(base)) { used.add(base); return base; }
  for (let a = 65; a <= 90; a++) {
    for (let n = 0; n < 100; n++) {
      const cand = String.fromCharCode(a) + String(n).padStart(2, '0');
      if (!used.has(cand)) { used.add(cand); return cand; }
    }
  }
  const fallback = 'X' + String(Date.now() % 100).padStart(2, '0');
  used.add(fallback);
  return fallback;
}

/* 缺几何的对象: 6 列网格摆放, 保证可见/可选中; 不伪造原布局 */
function rmuiPlaceholder(fig, idx) {
  const col = idx % 6, row = Math.floor(idx / 6);
  const x = 70 + col * 300, y = 980 - row * 115;
  fig._placeholder = true;
  fig.width = Math.max(1, Math.min(20, Math.round(Number(fig.width) || 2)));
  fig.layer = Number.isFinite(fig.layer) ? fig.layer : 0;
  if (fig.type === 'line') { fig.x = x; fig.y = y; fig.x2 = x + 150; fig.y2 = y; }
  else if (fig.type === 'rect') { fig.x = x; fig.y = y; fig.x2 = x + 110; fig.y2 = y + 50; }
  else if (fig.type === 'round') { fig.x = x + 55; fig.y = y + 30; fig.r = 26; }
  else if (fig.type === 'ellipse') { fig.x = x + 55; fig.y = y + 30; fig.rx = 45; fig.ry = 28; }
  else if (fig.type === 'arc') { fig.x = x + 55; fig.y = y + 30; fig.rx = 45; fig.ry = 28; fig.a0 = 0; fig.a1 = 90; }
  else if (fig.type === 'text' || fig.type === 'int' || fig.type === 'float') {
    fig.x = x; fig.y = y + 40; fig.fontSize = 20; fig.width = 2;
  }
}

function rmuiImportFrame(objs, originalObjects) {
  const out = [], used = new Set();
  let placeholders = 0, renamed = 0;
  for (const key of Object.keys(objs || {})) {
    const o = objs[key];
    const fig = RMU.fromRmuiObject(o);
    if (!fig) continue;
    const original = originalObjects && Object.hasOwn(originalObjects, key) ? originalObjects[key] : null;
    const wireName = String(o.name || '').trim();
    const rawLabel = typeof original?.label === 'string' ? original.label : wireName;
    fig.label = rawLabel || fig.name;
    const proto = rmuiUniqueName(wireName || fig.name, used);
    if (proto !== String(o.name || '').slice(0, 3)) renamed++;
    fig.name = proto;
    fig.group = typeof original?.group === 'string' ? original.group : String(o.group || 'Ungroup');
    if (!rmuiGeomComplete(o)) { rmuiPlaceholder(fig, placeholders); placeholders++; }
    out.push(fig);
  }
  return { figs: out, placeholders, renamed };
}

RMU.isRmuiFile = function(fileObj, filename) {
  if (!fileObj || typeof fileObj !== 'object' || Array.isArray(fileObj) || fileObj.frames) return false;
  if (fileObj.version === 2 && fileObj.data && typeof fileObj.data === 'object' && !Array.isArray(fileObj.data)) return true;
  return /\.rmui$/i.test(filename) && Object.values(fileObj).some(o => RMU.fromRmuiObject(o) !== null);
};

RMU.importRmui = function(fileObj) {
  const project = RMU.emptyProject();
  if (!fileObj || typeof fileObj !== 'object') return project;
  let total = 0, placeholders = 0, renamed = 0;
  const frames = [];
  const addFrame = (name, objs, originalObjects) => {
    const r = rmuiImportFrame(objs, originalObjects);
    frames.push([name, r.figs]);
    total += r.figs.length;
    placeholders += r.placeholders;
    renamed += r.renamed;
  };
  if (fileObj.version === 2 && fileObj.data) {
    const sceneIds = Object.keys(fileObj.data);
    const wireNames = new Set(sceneIds);
    const restored = new Set();
    const originalNames = fileObj.studioNames;
    let selected;
    for (const fname of sceneIds) {
      const original = originalNames && Object.hasOwn(originalNames, fname) ? originalNames[fname] : null;
      const label = original?.frame;
      const name = typeof label === 'string' && !wireNames.has(label) && !restored.has(label) ? label : fname;
      restored.add(name);
      addFrame(name, fileObj.data[fname], original?.objects);
      if (fileObj.selected === fname) selected = name;
    }
    project.cur = selected ?? frames[0]?.[0] ?? 'default';
  } else {
    const flat = Object.fromEntries(Object.entries(fileObj).filter(([key]) =>
      !['version','selected','data','meta','teamName','source','note','studioNames'].includes(key)));
    addFrame('default', flat);
    project.cur = 'default';
  }
  if (frames.length) project.frames = Object.fromEntries(frames);
  const rawMeta = (fileObj.meta && typeof fileObj.meta === 'object') ? fileObj.meta : {};
  project.meta = {
    teamName: String(rawMeta.teamName || fileObj.teamName || '').trim().slice(0, 60),
    source: String(rawMeta.source || fileObj.source || '').trim().slice(0, 160),
    note: String(rawMeta.note || '').trim().slice(0, 240),
  };
  Object.defineProperty(project, '_importInfo', {
    value: { total, placeholders, renamed, frames: Object.keys(project.frames).length, teamName: project.meta.teamName },
    enumerable: false,
  });
  return project;
};

RMU.fromRmuiObject = function(o) {
  if (!o || !o.type) return null;
  const base = {
    name: String(o.name || 'A01').slice(0, 3),
    layer: o.layer | 0,
    color: RMU.COLOR_INDEX[o.color] !== undefined ? o.color : 'main',
    width: Math.max(1, Math.round(o.lineWidth || 3)),
    group: o.group,
  };
  const t = o.type;
  if (t === 'UiLine')    return { ...base, type:'line', x:o.x|0, y:o.y|0, x2:o.x2|0, y2:o.y2|0 };
  if (t === 'UiRect')    return { ...base, type:'rect', x:o.x|0, y:o.y|0, x2:(o.x|0)+(o.width|0), y2:(o.y|0)+(o.height|0) };
  if (t === 'UiRound')   return { ...base, type:'round', x:o.x|0, y:o.y|0, r:o.r|0 };
  if (t === 'UiEllipse') return { ...base, type:'ellipse', x:o.x|0, y:o.y|0, rx:o.rx|0, ry:o.ry|0 };
  if (t === 'UiArc')     return { ...base, type:'arc', x:o.x|0, y:o.y|0, rx:o.rx|0, ry:o.ry|0, a0:o.startAngle|0, a1:o.endAngle|0 };
  if (t === 'UiFloat')   return { ...base, type:'float', x:o.x|0, y:o.y|0, fontSize:o.fontSize|0, value:Number(o.float||0), decimals:RMU.DEFAULT_DECIMALS, width:o.lineWidth||2 };
  if (t === 'UiNumber')  return { ...base, type:'int', x:o.x|0, y:o.y|0, fontSize:o.fontSize|0, value:Number(o.number||0), width:o.lineWidth||2 };
  if (t === 'UiText')    return { ...base, type:'text', x:o.x|0, y:o.y|0, fontSize:o.fontSize|0, text:String(o.text||''), width:o.lineWidth||2 };
  return null;
};

/* ---------- 工程模型基础 ---------- */
RMU.emptyProject = function() {
  return {
    version: 1,
    frames: { 'default': [] },
    cur: 'default',
    robotId: 1,
    robotSeason: 2027,
    components: [], /* 工程内组件库: 分享/导入的组件随工程保存 */
    scenarios: [], /* C 状态场景预设 */
    /* 客户端画面背景: 默认关闭, 需要对齐时手动开, 避免压暗画布 */
    bg: { enabled: false, opacity: 0.25, custom: null },
    meta: { teamName: '', source: '', note: '' }, /* 战队/来源署名, 写入 json/rmui/C 注释 */
  };
};
RMU.DEFAULT_BG = 'assets/client-bg.png';

/* ---------- 静态 / 动态 语义 ----------
 * 真实固件的做法（JIT-RM-RC / JIT-RM 1029 一致）：
 *   静态: init 里发一次 ADD，之后永不更新。典型 = 标签文字、准线、边框、刻度。
 *   动态: init 里先 ADD 建立图元，运行期用 CHANGE 按名字改。典型 = 数值、状态文本、进度条填充。
 * 关键约束：CHANGE 不会替客户端擦除旧内容 —— 字符串变短会残留旧字符，
 * 所以动态文本必须定宽（补空格）。协议本身没有颜色更新语义，换色只能删层重画。
 */
RMU.ROLES = { static: 'static', dynamic: 'dynamic' };
RMU.ROLE_LABEL = { static: '静态', dynamic: '动态' };

/** 取图形角色；未显式标注时按语义推断 */
RMU.figureRole = function(f) {
  if (!f) return 'static';
  if (f.role === 'dynamic' || f.role === 'static') return f.role;
  if (f.type === 'int' || f.type === 'float') return 'dynamic';
  if (f.dyn && f.dyn.enabled) return 'dynamic';
  return 'static';
};

/** 运行期会变的文本(动态字符/数字) */
RMU.isDynamicText = function(f) {
  return !!f && (f.type === 'int' || f.type === 'float' || (f.type === 'text' && RMU.figureRole(f) === 'dynamic'));
};

/** 协议名自动分配: A01..Z99, 跳过已占用 */
RMU.nextName = function(figures) {
  const used = new Set(figures.map(f => f.name));
  for (let c1 = 65; c1 <= 90; c1++)
    for (let n = 0; n < 100; n++) {
      const name = String.fromCharCode(c1) + String(n).padStart(2, '0');
      if (!used.has(name)) return name;
    }
  return 'X' + String(Date.now() % 100).padStart(2, '0');
};
