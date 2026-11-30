/* ============================================================
 * vserial_tcp.h —— 把机器人 UI 代码的串口发送改到虚拟串口桥
 *
 * 用法:
 *   #include "vserial_tcp.h"
 *   vserial_open("127.0.0.1", 8766);            // 启动时一次
 *   void UI_SendByte(unsigned char ch) {        // 替换原来的串口发送
 *     vserial_send(&ch, 1);
 *   }
 *   vserial_close();                            // 退出时
 *
 * 只依赖系统 socket / Winsock2；不需要 com0com 或实体串口。
 * ============================================================ */
#ifndef VIRTUAL_SERIAL_TCP_H
#define VIRTUAL_SERIAL_TCP_H

#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
typedef SOCKET vserial_socket_t;
#define VSERIAL_INVALID INVALID_SOCKET
#else
#include <sys/types.h>
#include <sys/socket.h>
#include <netdb.h>
#include <unistd.h>
typedef int vserial_socket_t;
#define VSERIAL_INVALID (-1)
#define closesocket close
#endif

static vserial_socket_t g_vserial_socket = VSERIAL_INVALID;

static inline int vserial_open(const char *host, int port) {
  if (g_vserial_socket != VSERIAL_INVALID) return 0;
#ifdef _WIN32
  WSADATA wsa;
  if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) return -1;
#endif
  struct addrinfo hints;
  struct addrinfo *res = NULL;
  char portstr[16];
  memset(&hints, 0, sizeof(hints));
  hints.ai_family = AF_INET;
  hints.ai_socktype = SOCK_STREAM;
  hints.ai_protocol = IPPROTO_TCP;
  snprintf(portstr, sizeof(portstr), "%d", port);
  if (getaddrinfo(host, portstr, &hints, &res) != 0) return -1;
  vserial_socket_t s = socket(res->ai_family, res->ai_socktype, res->ai_protocol);
  if (s == VSERIAL_INVALID) { freeaddrinfo(res); return -1; }
  if (connect(s, res->ai_addr, (int)res->ai_addrlen) != 0) {
    closesocket(s);
    freeaddrinfo(res);
    return -1;
  }
  freeaddrinfo(res);
  g_vserial_socket = s;
  return 0;
}

static inline int vserial_send(const void *data, size_t len) {
  if (g_vserial_socket == VSERIAL_INVALID || !data) return -1;
  const char *p = (const char *)data;
  while (len > 0) {
    int n = (int)send(g_vserial_socket, p, (int)(len > 0x7fffffff ? 0x7fffffff : len), 0);
    if (n <= 0) return -1;
    p += n;
    len -= (size_t)n;
  }
  return 0;
}

static inline void vserial_close(void) {
  if (g_vserial_socket == VSERIAL_INVALID) return;
  closesocket(g_vserial_socket);
  g_vserial_socket = VSERIAL_INVALID;
#ifdef _WIN32
  WSACleanup();
#endif
}

#endif /* VIRTUAL_SERIAL_TCP_H */
