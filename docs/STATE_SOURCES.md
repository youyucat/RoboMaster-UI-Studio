# 机器人状态来源与联调信号映射

「客户端联调」里的每个测试输入都不是凭空造的波形：它对应真实机器人工程的一处读数。
本文记录这些读数的来源、单位和差异，供仿真器建模与固件接入时对照。

## 官方 2027 资料（首要依据）

用户提供、本仓库直接引用的两份官方文档：

- 《RoboMaster 2027 机甲大师高校系列赛通信协议 V1.0.0》（2026-10-29，85 页）
- 《RoboMaster 2027 机甲大师高校联盟赛比赛规则手册 V1.0.0》（2026-10-15，68 页）

协议关键位置：0x0201 表 1-12、0x0202 表 1-13、0x0207 表 1-17、0x0208 表 1-18、0x0301 表 1-25～1-32。
规则关键位置：3.1.1～3.1.3（兵种参数）、3.3.1.2（初速超限）、3.3.1.3（热量超限与冷却）、3.3.1.4（缓冲能量与功率超限）、3.3.3（金币与允许发弹量兑换）。

### 2027 兵种参数（3V3）

| 兵种 | 初始/上限血量 | 底盘功率上限 | 射击初速度上限 | 射击热量上限 | 冷却速率 | 初始允许发弹量 |
| --- | --- | --- | --- | --- | --- | --- |
| 重装（42mm） | 450 | 50 W | 16.5 m/s | 250 | 66 /s | 0（可金币兑换） |
| 步兵（17mm） | 300（功率优先）/ 350（血量优先） | 90 W / 75 W | 25 m/s | 230（爆发优先）/ 88（冷却优先） | 14 /s / 24 /s | 0（可金币兑换） |
| 哨兵（17mm） | 400 | 100 W | 25 m/s | 260 | 30 /s | 750（局内不可增加） |
| 步兵对抗赛（RMUL 1v1） | 200 | 120 W | 25 m/s | 80 | 12 /s | 200（局内不可增加） |

其他机制：

- 缓冲能量上限固定 **60 J**，裁判系统 10Hz 结算；超功率先扣缓冲能量，耗尽后底盘断电 5 秒（规则 3.3.1.4）。
- 每发 17mm 弹丸使热量 +10，42mm +100；热量按 10Hz 冷却，超上限锁发射机构并切断第一视角图传（规则 3.3.1.3）。
- 射击初速超上限会按 V1-V0 差值锁发射机构 15s/20s 或整局锁定（规则 3.3.1.2 表 3-9）。
- 允许发弹量是“当前可发射的弹丸数量”（规则 3.x 定义）；每发弹丸减少 1；17mm 兑换 10 金币/10 发、42mm 10 金币/1 发（规则 3.3.3 表 3-11/3-12）。
- 自定义终端可接收选手端赛事信息、发送“兑换允许发弹量/选择性能体系”等指令（规则 3.1.4）。

### 0x020x 下行字段（协议 V1.0.0）

| 命令字 | 结构体 | 字段（2027） | 频率 | 说明 |
| --- | --- | --- | --- | --- |
| 0x0201（17B） | `robot_status_t` | `robot_id`、`robot_level`、`current_HP`、`maximum_HP`、`shooter_barrel_cooling_value`、`shooter_barrel_heat_limit`、`chassis_power_limit`、`bullet_speed_limit`、`power_management_*` 位 | 10Hz | 全是上限/状态，没有实时功率 |
| 0x0202（14B） | `power_heat_data_t` | 前 8 字节 `reserved`；`buffer_energy`（J）、`shooter_17mm_barrel_heat`、`shooter_42mm_barrel_heat` | 10Hz | 早期协议的 voltage/current/power 已删除 |
| 0x0207（7B） | `shoot_data_t` | `bullet_type`（1=17mm、2=42mm）、`shooter_number`（1=17mm、3=42mm）、`launching_frequency`（Hz）、`initial_speed`（float，m/s） | 弹丸发射后 | 实测值，不是设定值 |
| 0x0208（8B） | `projectile_allowance_t` | `projectile_allowance_17mm`、`projectile_allowance_42mm`、`remaining_gold_coin`、`projectile_allowance_fortress` | 10Hz | 允许发弹量，不是枪管实体余弹 |

### 0x0301 绘制协议（协议 V1.0.0）

- 单包总长 ≤127 B；去掉帧头/命令/帧尾 9 B 和数据段头 6 B 后，内容数据段 ≤112 B；整条 cmd_id 上行上限 **30Hz**。
- 带宽预算：重装/步兵/空中/飞镖 3720 B/s，哨兵/雷达 5120 B/s；有效额度再乘后勤系数 λ = 1 − 己方基地已损失血量/20000。
- 子内容 ID：`0x0100` 删除（2B）、`0x0101` 1 图（15B）、`0x0102` 2 图（30B）、`0x0103` 5 图（75B）、`0x0104` 7 图（105B）、`0x0110` 字符（45B）、`0x0120/0x0121` 哨兵/雷达决策。
- 图元：名字 3 字节；操作 0 空/1 增加/2 修改/3 删除；类型 0 直线/1 矩形/2 正圆/3 椭圆/4 圆弧/5 浮点/6 整型/7 字符；图层 0～9；颜色 0 红蓝（己方）/1 黄/2 绿/3 橙/4 紫红/5 粉/6 青/7 黑/8 白；线宽建议与字号 10:1。
- 坐标原点在屏幕左下角，(1920,1080) 为右上角；角度 0°=12 点钟、顺时针。
- 浮点：32 位值 ÷1000 显示；字符：`details_a` 字号、`details_b` 字符长度，数据 30 字节。
- 字符串单独成包，一条字符包 = 15B 图元 + 30B 字符 = 45B 内容；这正是「一个字符串约占 7 个普通图形带宽」的来源。

## 本工具的对应实现

- 协议编码在 `js/protocol.js`：图元 15B、1/2/5/7 成包、字符串独立包、浮点 ÷1000、坐标/角度/颜色表与 2027 文档一致；限额 `LIMITS`：`fps=30`、`packetBytes=112`、`perPacket=7`、`textMax=30`、`layerMax=9`、`coordMax=2047`。
- 联调测试输入对应下表信号，改值走现有 HUD 信号绑定，最终在「协议发送记录」里产出 0x0301 图元包；不会伪造 0x020x 下行帧。
- 固件交付的 `ui_samples_t` 与源码包 README 逐信号给出建议来源（协议表号和真实字段名）。

## 信号映射（与联调面板一致）

| 信号 id | 显示名 | 单位 | 范围 | 真实来源（2027） | 备注 |
| --- | --- | --- | --- | --- | --- |
| `power` | 底盘功率 | W | 0–120 | app 层实时功率；0x0201 `chassis_power_limit` 是上限 | 2027：重装 50W、步兵 75/90W、哨兵 100W、RMUL 步兵 120W；0x0202 不再提供功率 |
| `ammo_remaining` | 允许发弹量 | 发 | 0–750 | 0x0208 `projectile_allowance_17mm` | 步兵初始 0、哨兵 750、重装 42mm 初始 0；金币兑换 |
| `bullet_speed` | 弹丸速度 | m/s | 0–30 | 0x0207 `initial_speed` 实测初速 | 上限 0x0201 `bullet_speed_limit`：步兵/哨兵 25、42mm 16.5 |
| `fire_rate` | 每秒发数 | 发/s | 0–20 | 0x0207 `launching_frequency`（Hz） | 规则未固定上限，20 为测试护栏 |
| `spin_enabled` | 小陀螺开关 | 0/1 | 0–1 | 上层控制状态（底盘模式 SPIN） | 2027 协议/规则没有此字段；外部实现见 ClearWei/RM26_Client、RP27-EC |
| `spin_mode` | 小陀螺档位 | 0/1/2 | 0–2 | 底盘模式细分档位（因队而异） | 示例沿用 UNI 匀速 / VAR 变速，导入工程时以 C 枚举为准 |
| `friction` | 摩擦轮开关 | 0/1 | 0–1 | 到速测量 / 控制枚举 | 开源框架用 `friction_mode` 等命令枚举驱动 FRIC 灯（HNU basic_framework） |
| `motor_on` | 电机状态 | 0/1 | 0–1 | 0x0201 shooter 输出允许位 + 摩擦轮/拨弹盘综合 | 真实 HUD 拆成 FRIC/FEED，本信号仅作仿真综合指示 |
| `heat` | 枪管热量 | % | 0–100 | 0x0202 热量点 ÷ 0x0201 热量上限 | 上限随性能体系变化：88/230/250/260 |
| `cap` | 缓冲能量 | J | 0–60 | 0x0202 `buffer_energy` | 规则 3.3.1.4：上限 60J，超功率先扣缓冲再断电 |

## 外部开源工程证据（读取方式与实战约束）

| 工程 | 能证明什么 | 关键位置 |
| --- | --- | --- |
| [HNUYueLuRM/basic_framework](https://github.com/HNUYueLuRM/basic_framework)（MIT，★399） | UI 任务把 app 状态结构指针交给 UI 层；状态变化用 CHANGE；动态字符必须同字数才能覆盖 | `modules/referee/referee_task.c:45`、`:185-196`、`:189`；`referee.md:5`（UI task 10Hz） |
| [Meta-Team/Meta-Embedded-NG](https://github.com/Meta-Team/Meta-Embedded-NG)（MIT，2026） | 同一读取方式在 2026 协议下的实现 | `module/referee/referee_task_26.c:45`、`:58-59` |
| [RigoLigoRLC/rmuc2024_jlui](https://github.com/RigoLigoRLC/rmuc2024_jlui)（MIT，吉林大学 TARS_Go） | RMUC 2024 实赛客户端 UI 库：30Hz、每包 ≤7 图、字符串独占包、脏对象轮询 | `README.md:46,90,94,98` |
| [ClearWei/RM26_Client](https://github.com/ClearWei/RM26_Client)（MIT，2026 自定义客户端） | 2026 客户端字段清单与显示：允许发弹量、初速、射速、热量、功率/缓冲能量、底盘模式 | `src/network/Protocol.h`、`src/core/GameData.h`、`src/core/CustomDataTypes.h` |
| [Alliance-Algorithm/RMCS](https://github.com/Alliance-Algorithm/RMCS)（ROS2，★224） | 2026/2027 协议结构体的独立实现对照 | `rmcs_core/src/referee/status/field.hpp` |
| [jyd2333/Standard_Mecanum_2026](https://github.com/jyd2333/Standard_Mecanum_2026) | 实机 HUD 用允许发弹量/热量/电容电压驱动屏幕；浮点 ×1000 | `application/UI/omni_UI.c:249-253,130,149,199-228` |
| [kanbudongyeyaokan/SYSU_Infantry](https://github.com/kanbudongyeyaokan/SYSU_Infantry)（2026 中山大学步兵） | 实机 UI 读 `buffer_energy` 画电容条；100ms 动态 + 2s 静态心跳 | `.../Referee_task.c:45,57,81,90` |
| [bismarckkk/RM-UI-Designer](https://github.com/bismarckkk/RM-UI-Designer)（GPL-3.0，南航） | 社区在用的 0x0301 UI 设计器与串口测试代码 | `serial_test/ui_g.c`、`serial_test/ui_interface.c` |
| [RoboMaster/referee_serial_port_protocol](https://github.com/RoboMaster/referee_serial_port_protocol) | 官方串口协议附录（2019 V2.0），用于对照字段名演进（`bullet_freq`/`bullet_speed`/`bullet_remaining_num`） | `doc/en/Referee System Serial Port Protocol Appendix V2.0.pdf` |
| [illini-robomaster/iRM_Embedded_2026](https://github.com/illini-robomaster/iRM_Embedded_2026)（GPL-3.0） | 独立实现的 0x0301 UI 库 | `shared/libraries/user_interface.cc` |
| [JFCY2718/rmuc-custom-client-ui](https://github.com/JFCY2718/rmuc-custom-client-ui)（MIT） | 客户端 HUD 数据绑定/告警优先级模型 | `docs/ui/OPERATOR_HUD_DATA_BINDING_PLAN.md`、`src/ui/operatorHud/` |
| [SPR-Algorithm/SPR_Client_27](https://github.com/SPR-Algorithm/SPR_Client_27)（MIT，2027） | 2027 客户端字段与 HUD（持续开发中） | `src/core/GameData.h`、`src/qml/CentralAimingHUD.qml` |

论坛一手实践（南航 UI 设计器作者，社区长期使用）：

- 原开源帖 <https://bbs.robomaster.com/article/9614>；静态版指南 <https://bbs.robomaster.com/article/558118>；动态版指南 <https://bbs.robomaster.com/article/580951>；规则/资料中心 <https://bbs.robomaster.com/wiki/20204847>。
- 静态版按 group 固定分包、最细整包更新、运行时开销≈0；动态版运行时检测变化再打包、开销更高。本工具「导出固件 C 运行库」对应运行时按名更新，「CHANGE 诊断模型」用于观察按名更新行为。
- 一个字符串约占 7 个普通图元的带宽，建议动态元素尽量不用字符串；1/2/5/7 分包只是带宽优化（warning，不影响显示）。
- 客户端字体未公开、设计器只能近似；to-referee 模拟更新 = 清空画布后重新添加所有元素；DMA 发送需 FIFO/延时防覆盖。

## 刷新与发送节奏

| 来源 | 采样/发送 | 说明 |
| --- | --- | --- |
| 2027 官方协议 V1.0.0 | 0x0301 上行上限 30Hz；0x0201/0x0202/0x0208 10Hz；0x0207 发射后发送 | 本工具按 30Hz（34ms/包）实现 |
| HNU basic_framework（实机） | UI task 10Hz | 早期框架，留有余量 |
| JLUI（RMUC 2024 实赛） | 30Hz；每包 ≤7 图；字符串独占包；脏对象轮询 | 与 2027 协议一致 |
| SYSU 2026 步兵 | 动态 100ms（10Hz）+ 静态 2s 心跳 | 实机自愈策略 |
| 本仿真器「C 运行库」 | 34ms/包（≈30Hz）+ 300ms 补发 | 34ms/300ms 取自本地 RC 实测；外部库也有节流/自愈，周期各不相同 |

## 容易混淆的点

1. **允许发弹量 ≠ 弹仓余弹**：0x0208 是还能合法发射的额度；2027 规则里步兵/重装初始为 0、靠金币兑换，哨兵 750 且局内不可增加。
2. **0x0202 已不再提供实时功率**：前 8 字节保留，功率上限在 0x0201；实时功率必须用车端估算。缓冲能量上限 60J。
3. **弹速有 V0/V1**：0x0201 `bullet_speed_limit` 是上限（步兵/哨兵 25、42mm 16.5），0x0207 `initial_speed` 是测速模块实测值；0 表示未就绪/未装测速模块。
4. **射频是实测值**：0x0207 `launching_frequency` 单位 Hz，不等于控制侧请求档位；规则未规定固定值。
5. **小陀螺不是官方术语**：2027 协议/规则没有该字段，开源工程通常实现为底盘模式 `SPIN`；细分档位（UNI/VAR、低速/高速）因队而异，以导入工程 C 枚举为准。
6. **动态字符要定宽**：CHAR 的 CHANGE 短串会残留旧字符（HNU 注释“字数相同才能覆盖掉”）；本工具的 `padTo` 就是为此。
7. **CHANGE 与 ADD 的取舍因客户端版本而异**：不少实机 HUD 用 CHANGE 更新几何；也有客户端对 CHANGE 的颜色/重建行为不一致，本工具保留两种策略对照。
8. **客户端遮挡区/20 字符上限是本工具的经验值**：来自 RC 实车记录与截图标定，不是 2027 公开协议条文。

## 仍未确认

- 2027 文档为 V1.0.0；后续版本（如 V1.1+）可能调整字段名、限额或机器人参数，以组委会发布的最新版为准。
- 热量/功率/初速上限随兵种、性能体系与赛制变化，本文只列 3V3 常见值；联调信号给的是量程，不代表实车标定值。
- 小陀螺档位的 UNI/VAR 命名来自本队/社区实现习惯，不是官方枚举。
- 客户端 HUD 遮挡区、字符显示格数与字体外观需要以目标客户端版本的实机截图为准。

## 许可与引用

- 官方 PDF 由用户提供并在本机引用，仓库未内置；文中只引用版本号、表号与字段定义。
- 外部开源工程只引用链接与公开字段定义，未复制代码。MIT：HNU basic_framework、JLUI、Meta-Embedded-NG、RM26_Client、JFCY2718、SPR_Client_27；GPL-3.0：RM-UI-Designer、iRM_Embedded_2026；RMCS、SYSU_Infantry 未声明许可证，仅作阅读参考。
