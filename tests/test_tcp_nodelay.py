"""TCP_NODELAY স্থায়ী fix test (2026-12-06) — DB ছাড়াই।

প্রমাণ: DashboardServer accept করা socket-এ TCP_NODELAY=1,
request_queue_size=128, আর একই keepalive connection-এ দুটো
ছোট response-এর দ্বিতীয়টা Nagle tail (+40ms) ছাড়া আসে।

চালানো: PYTHONPATH=backend/api python3 -m unittest \
  discover -s backend/tests -p test_tcp_nodelay.py
"""

import http.client
import importlib.util
import socket
import threading
import time
import unittest
from pathlib import Path

APP_PATH = Path(__file__).resolve().parent.parent / "api" / "app.py"
spec = importlib.util.spec_from_file_location("backend_app_nodelay", APP_PATH)
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)


class TestTcpNodelay(unittest.TestCase):
    def setUp(self):
        self.server = app.DashboardServer(("127.0.0.1", 0), app.Handler)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever,
                                       daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()

    def test_backlog_and_daemon(self):
        self.assertEqual(app.DashboardServer.request_queue_size, 128)
        self.assertTrue(app.DashboardServer.daemon_threads)

    def test_accepted_socket_has_nodelay(self):
        # get_request সরাসরি: client connect করে, server accept করে
        # option যাচাই — serve_forever-এর সঙ্গে race এড়াতে আলাদা server
        srv = app.DashboardServer(("127.0.0.1", 0), app.Handler)
        try:
            client = socket.create_connection(srv.server_address, timeout=5)
            try:
                accepted, _addr = srv.get_request()
                try:
                    val = accepted.getsockopt(socket.IPPROTO_TCP,
                                              socket.TCP_NODELAY)
                    self.assertEqual(val, 1)
                finally:
                    accepted.close()
            finally:
                client.close()
        finally:
            srv.server_close()

    def test_keepalive_small_response_no_nagle_tail(self):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            totals = []
            for _ in range(5):
                start = time.perf_counter()
                conn.request("GET", "/api/v1/health")
                resp = conn.getresponse()
                body = resp.read()
                totals.append((time.perf_counter() - start) * 1000)
                self.assertEqual(resp.status, 200)
                self.assertTrue(body)
            # Nagle tail থাকলে pooled conn-এ total ~43-50ms হতো;
            # NODELAY-তে localhost ছোট response অনেক নিচে থাকে।
            self.assertLess(max(totals[1:]), 40.0,
                            f"keepalive totals ms={totals}")
        finally:
            conn.close()


if __name__ == "__main__":
    unittest.main()
