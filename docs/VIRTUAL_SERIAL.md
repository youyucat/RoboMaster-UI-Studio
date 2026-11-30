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

需要 Node.js 18+，在仓库根目录运行：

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

1. 顶栏「串口」→ 方式选择 **虚拟串口 (网络桥)**。
2. 桥地址保持默认 `ws://127.0.0.1:8765/ws`，点「连接虚拟口」。
3. 点「开始监视」，进入 From Robot 镜像状态。
4. 让测试程序开始发送。日志出现 `RX 0x0101 ...`、`+ A01 line` 即成功，画布会显示收到的图元。

「只接收本机包」默认开启：发送端 `sender` 必须等于当前工程兵种 ID，`receiver` 为 ID+0x100。测试别人工程的原始数据时可取消勾选。

## 3. 发送数据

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

## 4. 双向发送

虚拟串口是双向的：

- 测试程序 → TCP/COM → 仿真器：From Robot 镜像。
- 仿真器「发送当前帧」→ 网桥 → 所有已连接的 TCP/COM：可用于测试你自己的接收端。

## 5. 常见问题

| 现象 | 处理 |
|---|---|
| 连接虚拟口超时 | 确认 `node tools/vserial-bridge.js` 正在运行，地址端口一致 |
| 有 RX 但画布不动 | 检查是否点了「开始监视」，以及 sender/receiver 过滤 |
| 日志 CRC/长度错误 | 发送的不是完整 0x0301 帧，或一次发送了半包；用 `vserial-send.js` 切帧 |
| HTTPS 公共站点连不上 ws://127.0.0.1 | Chrome/Edge 已实测允许 localhost WebSocket；其他浏览器若拦截，用本地静态服务打开仿真器 |
| 端口被占用 | `--ws 8785 --tcp 8786`，并在仿真器改桥地址 |

## 6. 已验证范围

- 浏览器：Chrome/Edge 内核，localhost 与 GitHub Pages HTTPS 均能连 `ws://127.0.0.1`。
- 收发：有效 0x0301 帧经 TCP → 网桥 → WebSocket → 仿真器镜像 2 个图元；仿真器「发送当前帧」反向收到 14 包 / 1007B。
- C 头文件：MinGW `gcc -std=c11 -Wall -Wextra -Werror` 编译并发送成功。
- 未验证：真实 COM 驱动组合（com0com 需本机安装）、长时间高负载压力测试。
