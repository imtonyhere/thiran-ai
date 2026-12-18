# Copyright 2026 imtonyhere. Licence: Apache 2.0 with conditions (never sold; changed versions renamed), see LICENSE.md.
"""Runs a compiled Arduino Uno sketch on a virtual Uno, for behaviour tests (owner, 2026-10-16: "start with the virtual
arduino tests"; reports/small-error-spotter-research.md).

The chip is avr8js (MIT, app/static/vendor/avr8js), which Thiran AI already ships for its Practice Lab. It runs in
Microsoft Edge without a window (Windows has Edge): this module serves the test page (sim/harness.js) and the job on
a private address of this computer only, Edge loads it, runs the sketch, and sends back what each watched pin did and
what the sketch printed on Serial. Nothing is installed, nothing leaves the computer, nothing runs on a real board.

run(hex, runs, watch, parts) -> {"ok": True, "runs": [{name, ms, changes: [[ms, pin, level]], high, outputs, serial,
pings: {trig: count}, lcd: [[ms, text]] or None}]} or None when Edge is not there (then the behaviour test is skipped)."""
import http.server
import json
import os
import re
import secrets
import shutil
import subprocess
import tempfile
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
AVR8JS = os.path.join(HERE, "static", "vendor", "avr8js", "esm")
HARNESS = os.path.join(HERE, "sim", "harness.js")
EDGE = [os.path.join(os.environ.get(v, ""), "Microsoft", "Edge", "Application", "msedge.exe")
        for v in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
TIMEOUT = 90  # seconds for one job (several runs of a few simulated seconds each)
_jobs = {}
_results = {}  # key: [event set when the page reports, its text]
_server = {"httpd": None, "port": 0}
_lock = threading.Lock()


def edge():
    return next((p for p in EDGE if os.path.isfile(p)), None)


def page():
    """The test page: avr8js's own files import each other without ".js", so an import map adds it."""
    files = []
    for folder, _, names in os.walk(AVR8JS):
        files += [os.path.relpath(os.path.join(folder, n), AVR8JS).replace("\\", "/") for n in names if n.endswith(".js")]
    imports = {f"/avr8js/{f[:-3]}": f"/avr8js/{f}" for f in files}
    return ('<!doctype html><meta charset="utf-8"><title>Virtual Uno</title>'
            f'<script type="importmap">{json.dumps({"imports": imports})}</script>'
            '<pre id="out"></pre><script type="module" src="/harness.js"></script>').encode()


class _Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):  # quiet
        pass

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/" or path == "/index.html":
            return self._send(page(), "text/html; charset=utf-8")
        if path == "/harness.js":
            return self._file(HARNESS)
        if path.startswith("/job/"):
            job = _jobs.get(path[5:])
            return self._send(json.dumps(job).encode(), "application/json") if job else self._send(b"", "text/plain", 404)
        if path.startswith("/avr8js/") and re.fullmatch(r"/avr8js/[\w/-]+\.js", path) and ".." not in path:
            return self._file(os.path.join(AVR8JS, *path[len("/avr8js/"):].split("/")))
        self._send(b"", "text/plain", 404)

    def do_POST(self):
        waiting = _results.get(self.path[len("/result/"):]) if self.path.startswith("/result/") else None
        if not waiting:
            return self._send(b"", "text/plain", 404)
        waiting[1] = self.rfile.read(int(self.headers.get("Content-Length") or 0)).decode("utf-8", "replace")
        waiting[0].set()
        self._send(b"", "text/plain")

    def _file(self, full):
        try:
            with open(full, "rb") as f:
                return self._send(f.read(), "text/javascript; charset=utf-8")
        except OSError:
            return self._send(b"", "text/plain", 404)

    def _send(self, data, ctype, code=200):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)


def _port():
    """The page's own server on 127.0.0.1 (this computer only), started once."""
    with _lock:
        if not _server["httpd"]:
            httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
            httpd.daemon_threads = True
            threading.Thread(target=httpd.serve_forever, daemon=True).start()
            _server.update(httpd=httpd, port=httpd.server_address[1])
        return _server["port"]


def run(hex_text, runs, watch, parts=()):
    """parts: the parts that answer the sketch: {"type": "echo", "trig", "echo"} (a distance sensor), {"type": "lcd"}."""
    exe = edge()
    if not exe or not hex_text:
        return None
    key = secrets.token_hex(12)
    _jobs[key] = {"hex": hex_text, "runs": runs, "watch": sorted(set(watch)), "parts": list(parts)}
    waiting = _results[key] = [threading.Event(), ""]
    profile = tempfile.mkdtemp(prefix="thiran-sim-")
    try:  # the page reports to this module: Edge's launcher hands over and exits at once, so its own output is lost
        subprocess.Popen([exe, "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
                          "--disable-extensions", "--disable-sync", f"--user-data-dir={profile}",
                          "--virtual-time-budget=60000", f"http://127.0.0.1:{_port()}/#{key}"],
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        waiting[0].wait(TIMEOUT)
    except (OSError, subprocess.SubprocessError) as e:
        return {"ok": False, "error": f"Edge did not run the test: {e}"}
    finally:
        _jobs.pop(key, None)
        _results.pop(key, None)
        time.sleep(.3)  # Edge closes by itself once the page is idle; its profile folder can go after that
        shutil.rmtree(profile, ignore_errors=True)
    if not waiting[1].strip():
        return {"ok": False, "error": "The virtual Uno gave no result."}
    try:
        return json.loads(waiting[1])
    except ValueError:
        return {"ok": False, "error": "The virtual Uno's result could not be read."}
