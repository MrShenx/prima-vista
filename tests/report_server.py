#!/usr/bin/env python3
"""Static file server for the project that also collects the result of tests/e2e.html.

    python3 tests/report_server.py 8771 /tmp/e2e-report.json

The page POSTs its results to /__report; they are written to the given file. Used to run
the end-to-end checks in a headless browser, e.g. Firefox:

    firefox --headless --no-remote --profile <temp profile> http://localhost:8771/tests/e2e.html

(the temp profile needs  user_pref("media.autoplay.default", 0);  so audio can start
without a click).
"""
import functools
import http.server
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8771
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, 'e2e-report.json')


class Handler(http.server.SimpleHTTPRequestHandler):
    def do_POST(self):
        if self.path != '/__report':
            self.send_error(404)
            return
        body = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        with open(OUT, 'wb') as f:
            f.write(body)
        self.send_response(204)
        self.end_headers()

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, *args):
        pass


if __name__ == '__main__':
    handler = functools.partial(Handler, directory=ROOT)
    http.server.ThreadingHTTPServer(('127.0.0.1', PORT), handler).serve_forever()
