/* ============================================================
 * RM-JIT-UI / team-presets.js —— 战队整机预设
 *
 * 数据来自 F:\网盘存储\迅雷网盘\Project.reconstructed.rmui
 * （河北工业大学山海Mas战队 Chassis UI，由南航 RM-UI-Designer 生成代码还原）。
 * 每个图形带 note（属性面板显示用途）与 _groupKey（插入后按功能分组）。
 * 不包含 unplaced 的 StopRound / SpeedRect2 / SpeedRect3：源码无可靠几何。
 * ============================================================ */
'use strict';
(function() {
const RMU = window.RMU;

const FIGS = [
  {
    "label": "SpeedText",
    "group": "Static",
    "layer": 0,
    "color": "orange",
    "type": "text",
    "x": 850,
    "y": 875,
    "fontSize": 20,
    "text": "LOW MID HIG",
    "width": 2,
    "_groupKey": "speed",
    "note": "速度档图例：LOW / MID / HIG，对应左拨杆三档"
  },
  {
    "label": "JumpLine",
    "group": "Change",
    "layer": 0,
    "color": "white",
    "type": "line",
    "x": 700,
    "y": 325,
    "x2": 1221,
    "y2": 325,
    "width": 2,
    "_groupKey": "stairs",
    "note": "上台阶/跳跃参考横线；源码宏 Jump_Y=325"
  },
  {
    "label": "ZhunXinRound",
    "group": "Change",
    "layer": 1,
    "color": "white",
    "type": "round",
    "x": 943,
    "y": 425,
    "r": 1,
    "width": 3,
    "_groupKey": "crosshair",
    "note": "固定准星中心点"
  },
  {
    "label": "ZhunXinLine1",
    "group": "Change",
    "layer": 1,
    "color": "white",
    "type": "line",
    "x": 944,
    "y": 436,
    "x2": 944,
    "y2": 456,
    "width": 2,
    "_groupKey": "crosshair",
    "note": "准星上臂"
  },
  {
    "label": "ZhunXinLine2",
    "group": "Change",
    "layer": 1,
    "color": "white",
    "type": "line",
    "x": 954,
    "y": 426,
    "x2": 974,
    "y2": 426,
    "width": 2,
    "_groupKey": "crosshair",
    "note": "准星右臂"
  },
  {
    "label": "ZhunXinLine3",
    "group": "Change",
    "layer": 1,
    "color": "white",
    "type": "line",
    "x": 944,
    "y": 396,
    "x2": 944,
    "y2": 416,
    "width": 2,
    "_groupKey": "crosshair",
    "note": "准星下臂"
  },
  {
    "label": "ZhunXinLine4",
    "group": "Change",
    "layer": 1,
    "color": "white",
    "type": "line",
    "x": 914,
    "y": 426,
    "x2": 934,
    "y2": 426,
    "width": 2,
    "_groupKey": "crosshair",
    "note": "准星左臂"
  },
  {
    "label": "ChassisAngle",
    "group": "Update",
    "layer": 0,
    "color": "purple",
    "type": "arc",
    "x": 960,
    "y": 540,
    "rx": 87,
    "ry": 87,
    "a0": 330,
    "a1": 30,
    "width": 10,
    "_groupKey": "chassis-angle",
    "note": "底盘朝向 ±30° 扇区（源码 Chassis_theta±30）"
  },
  {
    "label": "Q_Close",
    "group": "Update",
    "layer": 0,
    "color": "pink",
    "type": "round",
    "x": 1243,
    "y": 823,
    "r": 15,
    "width": 1,
    "_groupKey": "keys",
    "note": "Q 键状态：空闲细环；与 Q_Open 二选一",
    "_state": "idle"
  },
  {
    "label": "VisualClose",
    "group": "Update",
    "layer": 0,
    "color": "pink",
    "type": "round",
    "x": 1280,
    "y": 781,
    "r": 15,
    "width": 1,
    "_groupKey": "keys",
    "note": "视觉/自瞄状态：未触发细环；与 VisualOpen 二选一",
    "_state": "idle"
  },
  {
    "label": "PitchRange",
    "group": "Static",
    "layer": 0,
    "color": "green",
    "type": "arc",
    "x": 960,
    "y": 540,
    "rx": 380,
    "ry": 380,
    "a0": 60,
    "a1": 150,
    "width": 20,
    "_groupKey": "pitch",
    "note": "俯仰角量程弧 60°–150°"
  },
  {
    "label": "Body",
    "group": "Update",
    "layer": 0,
    "color": "main",
    "type": "line",
    "x": 1550,
    "y": 785,
    "x2": 1650,
    "y2": 785,
    "width": 5,
    "_groupKey": "leg",
    "note": "平衡底盘机体示意线，随 Body_Pitch 旋转"
  },
  {
    "label": "Leg",
    "group": "Update",
    "layer": 0,
    "color": "main",
    "type": "line",
    "x": 1600,
    "y": 675,
    "x2": 1600,
    "y2": 785,
    "width": 5,
    "_groupKey": "leg",
    "note": "右腿方向示意线，端点来自右腿角度"
  },
  {
    "label": "Wheel",
    "group": "Static",
    "layer": 0,
    "color": "main",
    "type": "round",
    "x": 1600,
    "y": 675,
    "r": 31,
    "width": 5,
    "_groupKey": "leg",
    "note": "轮端示意圆"
  },
  {
    "label": "B_Close",
    "group": "Update",
    "layer": 0,
    "color": "pink",
    "type": "round",
    "x": 640,
    "y": 781,
    "r": 15,
    "width": 1,
    "_groupKey": "keys",
    "note": "G 键状态：空闲细环（源码 Remote_KeyPush_G）",
    "_state": "idle"
  },
  {
    "label": "Z_Close",
    "group": "Update",
    "layer": 0,
    "color": "pink",
    "type": "round",
    "x": 677,
    "y": 823,
    "r": 15,
    "width": 1,
    "_groupKey": "keys",
    "note": "C 键/上台阶模式：空闲细环（Key_CFlag）",
    "_state": "idle"
  },
  {
    "label": "QText",
    "group": "Static",
    "layer": 0,
    "color": "orange",
    "type": "text",
    "x": 1256,
    "y": 870,
    "fontSize": 20,
    "text": "Q",
    "width": 2,
    "_groupKey": "keys",
    "note": "Q 键标签"
  },
  {
    "label": "BText",
    "group": "Static",
    "layer": 0,
    "color": "orange",
    "type": "text",
    "x": 607,
    "y": 828,
    "fontSize": 20,
    "text": "G",
    "width": 2,
    "_groupKey": "keys",
    "note": "G 键标签；模板对象名为 BText，屏上实际显示 G"
  },
  {
    "label": "ZText",
    "group": "Static",
    "layer": 0,
    "color": "orange",
    "type": "text",
    "x": 644,
    "y": 870,
    "fontSize": 20,
    "text": "C",
    "width": 2,
    "_groupKey": "keys",
    "note": "C 键标签；实际显示 C"
  },
  {
    "label": "PitchFloat",
    "group": "Update",
    "layer": 0,
    "color": "white",
    "type": "float",
    "x": 1350,
    "y": 415,
    "fontSize": 15,
    "value": 12.345,
    "width": 2,
    "_groupKey": "pitch",
    "note": "云台俯仰角数值；源码 -Gimbal_Pitch*10"
  },
  {
    "label": "CAPLine1",
    "group": "Static",
    "layer": 0,
    "color": "white",
    "type": "line",
    "x": 595,
    "y": 540,
    "x2": 615,
    "y2": 540,
    "width": 8,
    "_groupKey": "cap",
    "note": "超电弧形刻度线 1/3"
  },
  {
    "label": "CAPLine2",
    "group": "Static",
    "layer": 0,
    "color": "white",
    "type": "line",
    "x": 603,
    "y": 464,
    "x2": 622,
    "y2": 468,
    "width": 8,
    "_groupKey": "cap",
    "note": "超电弧形刻度线 2/3"
  },
  {
    "label": "CAPLine3",
    "group": "Static",
    "layer": 0,
    "color": "white",
    "type": "line",
    "x": 626,
    "y": 392,
    "x2": 644,
    "y2": 400,
    "width": 8,
    "_groupKey": "cap",
    "note": "超电弧形刻度线 3/3"
  },
  {
    "label": "L0Float",
    "group": "Update",
    "layer": 0,
    "color": "main",
    "type": "float",
    "x": 1645,
    "y": 675,
    "fontSize": 15,
    "value": 12.345,
    "width": 2,
    "_groupKey": "leg",
    "note": "右腿 L0 腿长（米）；源码 RightLeg.L_0*1000"
  },
  {
    "label": "RollRange",
    "group": "Static",
    "layer": 0,
    "color": "yellow",
    "type": "line",
    "x": 725,
    "y": 820,
    "x2": 1195,
    "y2": 820,
    "width": 15,
    "_groupKey": "roll",
    "note": "横滚量程横线"
  },
  {
    "label": "Roll",
    "group": "Update",
    "layer": 0,
    "color": "white",
    "type": "line",
    "x": 960,
    "y": 840,
    "x2": 960,
    "y2": 800,
    "width": 10,
    "_groupKey": "roll",
    "note": "当前横滚游标；±RollThreshold 映射到 725–1195"
  },
  {
    "label": "Pitch",
    "group": "Update",
    "layer": 0,
    "color": "white",
    "type": "arc",
    "x": 960,
    "y": 540,
    "rx": 376,
    "ry": 376,
    "a0": 100,
    "a1": 110,
    "width": 30,
    "_groupKey": "pitch",
    "note": "当前俯仰角游标弧（源码 ±5° 窗口）"
  },
  {
    "label": "PitchZero",
    "group": "Static",
    "layer": 0,
    "color": "white",
    "type": "line",
    "x": 1340,
    "y": 438,
    "x2": 1359,
    "y2": 433,
    "width": 6,
    "_groupKey": "pitch",
    "note": "俯仰零位参考短线"
  },
  {
    "label": "SpeedRect1",
    "group": "Update",
    "layer": 0,
    "color": "pink",
    "type": "rect",
    "x": 922,
    "y": 845,
    "x2": 992,
    "y2": 885,
    "width": 5,
    "_groupKey": "speed",
    "note": "当前左拨杆速度档框；源码在 LOW/MID/HIG 三处移动"
  },
  {
    "label": "RunRound",
    "group": "Update",
    "layer": 0,
    "color": "main",
    "type": "round",
    "x": 42,
    "y": 842,
    "r": 15,
    "width": 1,
    "_groupKey": "run",
    "note": "链路运行状态灯；LinkCheck_ErrorID 控制粗细"
  },
  {
    "label": "CAP",
    "group": "Update",
    "layer": 0,
    "color": "cyan",
    "type": "arc",
    "x": 960,
    "y": 540,
    "rx": 377,
    "ry": 377,
    "a0": 240,
    "a1": 300,
    "width": 20,
    "_groupKey": "cap",
    "note": "超级电容能量弧 240°–300°；Ultra_CAP_Energy 0–255 映射"
  },
  {
    "label": "CAPRange1",
    "group": "Static",
    "layer": 0,
    "color": "white",
    "type": "arc",
    "x": 960,
    "y": 540,
    "rx": 390,
    "ry": 390,
    "a0": 240,
    "a1": 300,
    "width": 6,
    "_groupKey": "cap",
    "note": "超电能量外圈量程（240°–300°）"
  },
  {
    "label": "CAPRange2",
    "group": "Static",
    "layer": 0,
    "color": "white",
    "type": "arc",
    "x": 960,
    "y": 540,
    "rx": 373,
    "ry": 373,
    "a0": 300,
    "a1": 303,
    "width": 40,
    "_groupKey": "cap",
    "note": "超电量程右端刻度（300°–303°）"
  },
  {
    "label": "CAPRange3",
    "group": "Static",
    "layer": 0,
    "color": "white",
    "type": "arc",
    "x": 960,
    "y": 540,
    "rx": 373,
    "ry": 373,
    "a0": 237,
    "a1": 240,
    "width": 40,
    "_groupKey": "cap",
    "note": "超电量程左端刻度（237°–240°）"
  },
  {
    "label": "Q_Open",
    "group": "Update",
    "layer": 0,
    "color": "pink",
    "type": "round",
    "x": 1243,
    "y": 823,
    "r": 8,
    "width": 16,
    "_groupKey": "keys",
    "note": "Q 键状态：按下粗环；与 Q_Close 二选一",
    "_state": "active"
  },
  {
    "label": "VisualOpen",
    "group": "Update",
    "layer": 0,
    "color": "pink",
    "type": "round",
    "x": 1280,
    "y": 781,
    "r": 8,
    "width": 16,
    "_groupKey": "keys",
    "note": "视觉/自瞄状态：命中/触发粗环（Visual_Find_Flag 或鼠标右键）",
    "_state": "active"
  },
  {
    "label": "Z_Open",
    "group": "Update",
    "layer": 0,
    "color": "pink",
    "type": "round",
    "x": 677,
    "y": 823,
    "r": 8,
    "width": 16,
    "_groupKey": "keys",
    "note": "C 键/上台阶模式：激活粗环（Key_CFlag / CanShangtaijie）",
    "_state": "active"
  },
  {
    "label": "B_Open",
    "group": "Update",
    "layer": 0,
    "color": "pink",
    "type": "round",
    "x": 640,
    "y": 781,
    "r": 8,
    "width": 16,
    "_groupKey": "keys",
    "note": "G 键状态：按下粗环（源码 Remote_KeyPush_G）",
    "_state": "active"
  },
  {
    "label": "DistanceFloat",
    "group": "Update",
    "layer": 0,
    "color": "white",
    "type": "float",
    "x": 755,
    "y": 305,
    "fontSize": 15,
    "value": 12.345,
    "width": 2,
    "_groupKey": "stairs",
    "note": "上台阶测距 STP_Distance（显示为米）"
  },
  {
    "label": "dxFloat",
    "group": "Update",
    "layer": 0,
    "color": "white",
    "type": "float",
    "x": 1170,
    "y": 305,
    "fontSize": 15,
    "value": 12.345,
    "width": 2,
    "_groupKey": "stairs",
    "note": "机体速度 dx（m/s；源码 Body.dx*10*100/1000）"
  },
  {
    "label": "DistanceText",
    "group": "Static",
    "layer": 0,
    "color": "white",
    "type": "text",
    "x": 700,
    "y": 305,
    "fontSize": 15,
    "text": "dis:",
    "width": 2,
    "_groupKey": "stairs",
    "note": "上台阶距离标签 dis:"
  },
  {
    "label": "dxText",
    "group": "Static",
    "layer": 0,
    "color": "white",
    "type": "text",
    "x": 1130,
    "y": 305,
    "fontSize": 15,
    "text": "dx:",
    "width": 2,
    "_groupKey": "stairs",
    "note": "机体速度标签 dx:"
  }
];

const PRESET = {
  id: 'mas-chassis-ui',
  name: '山海Mas 底盘 UI',
  group: '战队整机',
  origin: 'team',
  team: '河北工业大学山海Mas战队',
  teamShort: '河北工大',
  source: '河北工业大学山海Mas战队 · 南航 RM-UI-Designer 工程 · Chassis/UI 生成代码还原',
  desc: '整屏底盘驾驶 UI：准星、底盘朝向、俯仰/横滚、平衡腿、超级电容、速度档、Q/G/C 键、上台阶测距。默认空闲态，勾选激活态查看按键粗环。',
  params: [
    { key: 'active', label: '按键激活态', type: 'bool', def: false },
  ],
  analysis: [
  {
    "title": "准星 / 朝向",
    "items": [
      "ZhunXinRound + 4 条线：屏幕固定准星，四臂中心在 (944,426)。",
      "ChassisAngle：紫色小弧，显示底盘朝向相对参考系的 ±30° 扇区。"
    ]
  },
  {
    "title": "姿态仪表",
    "items": [
      "PitchRange / Pitch / PitchZero / PitchFloat：俯仰量程、当前俯仰游标、零位与数值。",
      "RollRange / Roll：黄色横滚量程与白色游标；Roll 在量程内左右移动。",
      "Body / Leg / Wheel / L0Float：右侧平衡底盘示意，机体俯仰、右腿角度与 L0 腿长。"
    ]
  },
  {
    "title": "超级电容",
    "items": [
      "CAP：青色 60° 能量弧，Ultra_CAP_Energy 0–255 映射到 240°–300°。",
      "CAPRange1–3 与 CAPLine1–3：外圈量程、两端刻度和弧内刻度线。"
    ]
  },
  {
    "title": "速度档",
    "items": [
      "SpeedText：LOW / MID / HIG 三档图例。",
      "SpeedRect1：左拨杆位置框，源码在三个档位之间移动同一个矩形。"
    ]
  },
  {
    "title": "按键与链路",
    "items": [
      "Q_Close/Q_Open：Q 键空闲/按下状态环，屏上标签 Q。",
      "B_Close/B_Open：源码实际读取 Remote_KeyPush_G，屏上标签 G（模板名仍为 B）。",
      "Z_Close/Z_Open：C 键与上台阶模式状态（Key_CFlag / CanShangtaijie），屏上标签 C。",
      "VisualClose/VisualOpen：视觉/自瞄触发状态，对应 Visual_Find_Flag 或鼠标右键。",
      "RunRound：链路状态灯，LinkCheck_ErrorID 控制粗细。"
    ]
  },
  {
    "title": "上台阶 / 测距",
    "items": [
      "JumpLine：Jump_Y=325 的水平参考线。",
      "DistanceText/Float：dis: + STP_Distance，显示上台阶测距。",
      "dxText/Float：dx: + 机体速度 Body.dx。"
    ]
  },
  {
    "title": "未纳入本预设",
    "items": [
      "StopRound：原模板有对象名，但 Chassis/UI 生成代码没有对应初始化/更新，几何未知。",
      "SpeedRect2/3：源码只驱动一个 SpeedRect；这两个额外矩形没有可靠几何，未加入。"
    ]
  }
],
  applyLabel: '一键套用',
  build: p => {
    const active = !!(p && p.active);
    return FIGS.filter(f => !f._state || f._state === (active ? 'active' : 'idle'))
      .map(f => {
        const c = JSON.parse(JSON.stringify(f));
        delete c._state;
        c._preset = 'mas-chassis-ui';
        return c;
      });
  },
};

RMU.TEAM_PRESETS = [PRESET];
for (const p of RMU.TEAM_PRESETS) {
  if (!RMU.PRESETS.some(x => x.id === p.id)) RMU.PRESETS.push(p);
}
})();
