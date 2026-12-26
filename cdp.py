#!/usr/bin/env python3
"""Minimal stdlib Chrome DevTools Protocol (CDP) websocket client.

No third-party deps (no `websockets` / `websocket-client` required).
Only supports loopback ws:// endpoints (no TLS), which is all CDP needs.
"""
import socket, base64, struct, json, os, time


class CDP:
    def __init__(self, ws_url, connect_timeout=10):
        assert ws_url.startswith("ws://"), "only ws:// (loopback) is supported"
        host, _, rest = ws_url[5:].partition("/")
        path = "/" + rest
        h, _, p = host.partition(":")
        self.sock = socket.create_connection((h, int(p or 80)), timeout=connect_timeout)
        self.sock.settimeout(None)
        key = base64.b64encode(os.urandom(16)).decode()
        req = (f"GET {path} HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\n"
               f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\n"
               "Sec-WebSocket-Version: 13\r\n\r\n")
        self.sock.sendall(req.encode())
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise ConnectionError("handshake failed")
            buf += chunk
        if b" 101 " not in buf.split(b"\r\n", 1)[0]:
            raise ConnectionError("unexpected handshake: " + buf.split(b"\r\n", 1)[0].decode("latin1"))
        self._buf = buf.split(b"\r\n\r\n", 1)[1]
        self._id = 0
        self.queue = []  # buffered event messages seen while waiting for a reply

    # --- framing ---------------------------------------------------------
    def _rd(self, n):
        while len(self._buf) < n:
            c = self.sock.recv(1 << 16)
            if not c:
                raise ConnectionError("socket closed")
            self._buf += c
        out, self._buf = self._buf[:n], self._buf[n:]
        return out

    def _recv_frame(self):
        b0, b1 = self._rd(2)
        opcode = b0 & 0x0F
        ln = b1 & 0x7F
        if ln == 126:
            ln = struct.unpack(">H", self._rd(2))[0]
        elif ln == 127:
            ln = struct.unpack(">Q", self._rd(8))[0]
        if b1 & 0x80:  # (servers normally don't mask, but handle it)
            mask = self._rd(4)
            payload = bytes(x ^ mask[i % 4] for i, x in enumerate(self._rd(ln)))
        else:
            payload = self._rd(ln)
        return opcode, payload, bool(b0 & 0x80)

    def _send(self, data, opcode=0x1):
        payload = data.encode() if isinstance(data, str) else data
        ln = len(payload)
        hdr = bytes([0x80 | opcode])
        if ln < 126:
            hdr += bytes([0x80 | ln])
        elif ln < 65536:
            hdr += bytes([0x80 | 126]) + struct.pack(">H", ln)
        else:
            hdr += bytes([0x80 | 127]) + struct.pack(">Q", ln)
        mask = os.urandom(4)
        hdr += mask
        self.sock.sendall(hdr + bytes(x ^ mask[i % 4] for i, x in enumerate(payload)))

    def _recv_msg(self):
        data = b""
        while True:
            op, payload, fin = self._recv_frame()
            if op == 0x9:          # ping -> pong
                self._send(payload, 0xA)
                continue
            if op == 0x8:          # close
                raise ConnectionError("ws close")
            data += payload
            if fin:
                return json.loads(data.decode("utf-8", "replace"))

    # --- api -------------------------------------------------------------
    def call(self, method, params=None, timeout=30):
        self._id += 1
        mid = self._id
        self._send(json.dumps({"id": mid, "method": method, "params": params or {}}))
        end = time.time() + timeout
        while time.time() < end:
            m = self._recv_msg()
            if m.get("id") == mid:
                if "error" in m:
                    raise RuntimeError(f"{method}: {m['error']}")
                return m.get("result", {})
            if "method" in m:
                self.queue.append(m)
        raise TimeoutError(method)

    def next_event(self):
        if self.queue:
            return self.queue.pop(0)
        while True:
            m = self._recv_msg()
            if "method" in m:
                return m

    def drain_forever(self):
        """Keep the connection alive (answers pings, discards events)."""
        while True:
            self._recv_msg()
