import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError
from urllib.request import Request

from app.operational_http import open_without_redirect
from scripts.smoke_check import normalize_base_url


class OperationalHTTPTest(unittest.TestCase):
    def test_credentials_are_rejected_without_echoing_them(self):
        with self.assertRaises(ValueError) as caught:
            normalize_base_url("https://operator:private-value@example.com")
        self.assertNotIn("private-value", str(caught.exception))
        with self.assertRaises(ValueError):
            open_without_redirect(Request("file:///etc/passwd"), timeout=3)

    def test_redirect_does_not_forward_authorization(self):
        received = []

        class Destination(BaseHTTPRequestHandler):
            def do_GET(self):
                received.append(self.headers.get("Authorization"))
                self.send_response(200)
                self.end_headers()

            def log_message(self, *args):
                pass

        destination = ThreadingHTTPServer(("127.0.0.1", 0), Destination)

        class Redirect(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(302)
                self.send_header("Location", f"http://127.0.0.1:{destination.server_port}/")
                self.end_headers()

            def log_message(self, *args):
                pass

        source = ThreadingHTTPServer(("127.0.0.1", 0), Redirect)
        threads = [threading.Thread(target=server.serve_forever, daemon=True) for server in (source, destination)]
        for thread in threads:
            thread.start()
        try:
            request = Request(f"http://127.0.0.1:{source.server_port}/", headers={"Authorization": "Bearer test-only"})
            with self.assertRaises(HTTPError) as caught:
                open_without_redirect(request, timeout=3)
            self.assertEqual(caught.exception.code, 302)
            caught.exception.close()
            self.assertEqual(received, [])
        finally:
            for server in (source, destination):
                server.shutdown()
                server.server_close()
            for thread in threads:
                thread.join()
