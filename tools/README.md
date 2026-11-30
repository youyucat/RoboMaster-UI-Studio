# 虚拟串口工具

- `vserial-bridge.js`：TCP `127.0.0.1:8766` + WebSocket `127.0.0.1:8765/ws` + 可选 COM 网桥。
- `vserial-send.js`：把 `.bin` / hex 按 0x0301 帧发到网桥。
- `vserial_tcp.h`：C/C++ 测试程序用的 socket 发送函数，替换 `UI_SendByte` 即可。
- `package.json`：仅在需要 `--com` 时执行 `npm install` 安装 optional 的 `serialport`。

完整步骤见 [../docs/VIRTUAL_SERIAL.md](../docs/VIRTUAL_SERIAL.md)。

```bash
node vserial-bridge.js
node vserial-send.js ui.bin --rate 20 --loop
```
