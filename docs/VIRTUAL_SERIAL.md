# 虚拟串口测试（无需接线）

仿真器内置 Web Serial，但很多人手上没有裁判系统、串口模块或杜邦线。虚拟串口模式让**测试程序把 0x0301 原始字节直接送到浏览器画布**，不需要任何硬件。

```
你的 UI 代码 / .bin / 脚本
  ├── TCP 127.0.0.1:8766 ───┐
  ├── COM5（com0com 虚拟对） ─┤  tools/vserial-bridge.js
  └── HTTP POST /send ──────┘            │
                                         │ ws://127.0.0.1:8765/ws
                                         ▼
                              浏览器仿真器 → 串口 → 虚拟串口
```

网桥只监听 `127.0.0.1`，字节透明转发，不改 0x0301 内容、CRC 或包序。

## 1. 启动网桥

### 一键启动（推荐）

串口面板 → 方式「虚拟串口」→「下载一键启动脚本」，双击生成的 `启动虚拟串口.bat` 即可。脚本会自动检查 Node.js、下载 `vserial-bridge.js` 到本机并启动网桥，不需要手敲命令。

需要 Node.js 18+；第一次运行 Windows 可能提示网络/脚本权限，按提示允许即可。

### 命令行启动

在仓库根目录运行：

```bash
node tools/vserial-bridge.js
```

看到以下输出即成功：

```
WebSocket  127.0.0.1:8765/ws  （仿真器连接这里）
TCP        127.0.0.1:8766  （测试程序/脚本连接这里）
HTTP       http://127.0.0.1:8765/send  （curl 注入）
```

端口被占用时换一组，仿真器里同步改地址：

```bash
node tools/vserial-bridge.js --ws 8785 --tcp 8786
```

## 2. 仿真器连接

1. 顶栏「串口」→ 方式选择 **虚拟串口**。面板会自动检测网桥，显示「✓ 已发现网桥」。
2. 点「连接虚拟口」——连接成功后**自动开始监视并收起面板**，画布直接显示收到的图元。
3. 让测试程序开始发送。日志出现 `RX 0x0101 ...`、`+ A01 line` 即成功。
4. 停止时点右下角迷你条的「停止」，回到设计画面。

「只接收本机包」默认开启：发送端 `sender` 必须等于当前工程兵种 ID，`receiver` 为 ID+0x100。测试别人工程的原始数据时可取消勾选。

## 3. 快速测试（不需要网桥）

串口面板的「快速测试」一行有四个按钮，完全在浏览器里完成：

| 按钮 | 作用 |
|---|---|
| 回放当前帧 | 把当前工程按 0x0301 编码后喂给解码器，立即在画布上看到“客户端收到”的效果 |
| 回放 .bin | 选择导出的 `.bin` 或串口抓包文件，按帧 25ms 回放 |
| 回放 ELF | 选 `.elf/.axf/.out`，先提取 UI（优先 DWARF 初始化绘制），再编码成 0x0301 镜像；不新建工程。提取到动态文本/颜色时，右下迷你条出现小陀螺/摩擦轮/拨弹盘/发射/发射档/热量档选择，菜单向上弹出，切换会发送真实 0x0301 帧。时间线可录制这些切换及间隔，原速回放/导出 JSON |
| 粘贴 Hex | 粘贴任意 0x0301 十六进制字节，直接解码上屏 |

适合检查协议、演示动态 UI、复现别人发来的一屏数据；不需要 Node、网桥或串口。

## 4. 发送数据

### 3.1 回放导出的 .bin（最快）

仿真器「导出 → .bin」得到一屏完整帧，然后：

```bash
node tools/vserial-send.js ui.bin
# 20Hz 循环发送，观察动态 UI
node tools/vserial-send.js ui.bin --rate 20 --loop
```

脚本会按 0x0301 帧头自动切分，不会把多个帧粘成一包。

### 3.2 curl / HTTP

```bash
curl --data-binary @ui.bin http://127.0.0.1:8765/send
curl "http://127.0.0.1:8765/send?hex=A5%2000%200E..."
```

### 3.3 把现有 C 代码接到网桥

`tools/vserial_tcp.h` 提供 Windows/Linux 的 socket 发送函数。把工程里的 `UI_SendByte` 换掉即可：

```c
#include "vserial_tcp.h"

int main(void) {
    if (vserial_open("127.0.0.1", 8766) != 0) return 1;
    /* 你的 UI 初始化/更新代码 */
    vserial_close();
    return 0;
}

/* 原来写 UART 的函数改成写 socket */
void UI_SendByte(unsigned char ch) {
    vserial_send(&ch, 1);
}
```

也可以直接发送整包：

```c
vserial_send(frame, frame_len);
```

编译（Windows MinGW）：

```bash
gcc -std=c11 -Wall -Wextra -I. main.c -o ui_test.exe -lws2_32
```

### 3.4 真正的 COM 虚拟串口对（com0com）

如果测试程序只会打开 `COMx`，不想改发送函数：

1. 安装 [com0com](https://sourceforge.net/projects/com0com/)，创建一对虚拟串口，例如 `COM5 <-> COM6`。
2. 在 `tools` 目录安装可选依赖：
   ```bash
   cd tools
   npm install
   ```
3. 启动网桥并接上 COM5：
   ```bash
   node vserial-bridge.js --com COM5 --baud 115200
   ```
4. 你的程序打开 **COM6** 发送 0x0301；网桥从 COM5 读取并转给仿真器。
5. 仿真器「发送当前帧」也会反向写到 COM5，从 COM6 可读到。

> com0com 的两个端口是交叉的：程序开 COM6，网桥开 COM5。没有安装 serialport 时，`--com` 会提示但 TCP/WS 仍可正常使用。

## 5. 录制与回放

From Robot 监视时点「开始录制」，串口/虚拟串口收到的原始 0x0301 字节会缓存，并把当前镜像整屏作为 t=0 快照。停止后可下载：

- `ui-capture-*.bin`：纯字节流，用快速测试「回放 .bin」重现
- `ui-capture-*.json`：带时间戳事件，用快速测试选择 `.json` 按原始节奏回放

## 6. 双向发送

虚拟串口是双向的：

- 测试程序 → TCP/COM → 仿真器：From Robot 镜像。
- 仿真器「发送当前帧」→ 网桥 → 所有已连接的 TCP/COM：可用于测试你自己的接收端。

## 7. 常见问题

| 现象 | 处理 |
|---|---|
| 连接虚拟口超时 | 确认 `node tools/vserial-bridge.js` 正在运行，地址端口一致 |
| 有 RX 但画布不动 | 检查是否点了「开始监视」，以及 sender/receiver 过滤 |
| 日志 CRC/长度错误 | 发送的不是完整 0x0301 帧，或一次发送了半包；用 `vserial-send.js` 切帧 |
| HTTPS 公共站点连不上 ws://127.0.0.1 | Chrome/Edge 已实测允许 localhost WebSocket；其他浏览器若拦截，用本地静态服务打开仿真器 |
| 端口被占用 | `--ws 8785 --tcp 8786`，并在仿真器改桥地址 |

## 8. 已验证范围

- 浏览器：Chrome/Edge 内核，localhost 与 GitHub Pages HTTPS 均能连 `ws://127.0.0.1`。
- 收发：有效 0x0301 帧经 TCP → 网桥 → WebSocket → 仿真器镜像 2 个图元；仿真器「发送当前帧」反向收到 14 包 / 1007B。
- 一键连接：虚拟串口连接后自动开始监视并收起面板，状态提示「✓ 已连接，正在监视」。
- 快速测试：当前帧 34 图 / 13 包一键回放；`.bin` 30B 与粘贴 Hex 90B 均正确镜像。
- C 头文件：MinGW `gcc -std=c11 -Wall -Wextra -Werror` 编译并发送成功。
- 未验证：真实 COM 驱动组合（com0com 需本机安装）、一键 `.bat` 在未安装 Node 的干净机器上的完整流程、长时间高负载压力测试。
