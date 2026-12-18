# Copyright 2026 imtonyhere. Licence: Apache 2.0 with conditions (never sold; changed versions renamed), see LICENSE.md.
"""Starts, stops and switches the local AI engine (llama.cpp's llama-server).

Only one model fits on the GPU at a time, so switching means: stop the running
engine, start the other one, and wait until it reports that it is ready.

The engine only listens on 127.0.0.1 (this computer) and needs a secret key
that changes every start, so web pages and other devices cannot use it directly.
"""
import json
import os
import re
import secrets
import socket
import subprocess
import threading
import time
import urllib.error
import urllib.request

LOAD_TIMEOUT = 180  # seconds to wait for a model to load

# Loading progress for the start-up screen. llama-server prints no percentage, but its log marks real steps.
# Each step gets a share of the ring; between steps the ring moves at the speed of this model's last load.
MILESTONES = [  # (percent, text in the engine log)
    (2, "load_model: loading model"),
    (10, "EOG list"),                  # vocabulary read
    (90, "threadpool init"),           # the brain is on the graphics card
    (97, "loaded multimodal model"),   # eyes and ears (pictures and sound)
    (99, "model loaded"),
]
# Measured on the owner's laptop (Gemma 4 12B, 2026-10-03), used until a model has loaded once: [ms, percent].
DEFAULT_TIMELINE = [[0, 0], [150, 2], [1500, 10], [13500, 90], [14500, 97], [14600, 99], [15000, 100]]
LOG_TIME = re.compile(r"^(\d+)\.(\d{2})\.(\d{3})\.(\d{3}) ")  # minutes.seconds.ms.µs since the engine started


class Engine:
    def __init__(self, root, config):
        self.root = root
        self.config = config
        self.proc = None
        self.port = None
        self.api_key = None
        self.model_key = None
        self.state = "stopped"  # stopped | loading | ready | error
        self.error = ""
        self._lock = threading.Lock()
        self._load_id = 0
        self._started = None  # time.time() when the engine process started
        self._seen = {}       # milestone percent -> ms after the start, for the current load
        self.data_dir = os.path.join(root, "data")
        os.makedirs(os.path.join(self.data_dir, "logs"), exist_ok=True)

    # ---------- public ----------

    def status(self):
        # Notice if the engine crashed after it was ready (for example: GPU out of memory).
        if self.state == "ready" and self.proc and self.proc.poll() is not None:
            self.state = "error"
            self.error = "The AI engine stopped unexpectedly. " + self._log_tail()
        result = {"model": self.model_key, "state": self.state, "error": self.error}
        if self.state == "loading":
            result["progress"] = self.progress()
        return result

    def progress(self):
        """0-99 while loading: the last real step seen in the log, then onwards at the speed of the last load."""
        if self._started is None:
            return 0
        now = (time.time() - self._started) * 1000
        self._read_milestones(now)
        done = max(self._seen, default=0)
        timeline = self._timelines().get(self.model_key, DEFAULT_TIMELINE)
        nxt = next(((t, p) for t, p in timeline if p > done), (timeline[-1][0], 100))
        prev_t = max((t for t, p in timeline if p <= done), default=0)
        since = now - self._seen.get(done, 0)
        guess = done + (nxt[1] - done) * since / max(1, nxt[0] - prev_t)
        return int(max(done, min(guess, nxt[1] - 1, 99)))

    @property
    def url(self):
        return f"http://127.0.0.1:{self.port}"

    @property
    def headers(self):
        return {"Authorization": f"Bearer {self.api_key}", "Content-Type": "application/json"}

    def switch(self, key):
        """Start loading a model in the background and return straight away."""
        if key not in self.config["models"]:
            raise ValueError(f"Unknown model: {key}")
        with self._lock:
            self._load_id += 1
            load_id = self._load_id
            self.model_key = key
            self.state = "loading"
            self.error = ""
            self._started, self._seen = None, {}  # the old engine's log must not count for this load
        threading.Thread(target=self._load, args=(key, load_id), daemon=True).start()

    def stop(self):
        with self._lock:
            self._load_id += 1
            self._kill()
            self.state = "stopped"

    # ---------- internals ----------

    def _load(self, key, load_id):
        m = self.config["models"][key]
        with self._lock:
            if load_id != self._load_id:
                return  # a newer switch request replaced this one
            self._kill()
            try:
                self._start(m)
            except Exception as e:  # noqa: BLE001 - report any start problem to the user
                self.state, self.error = "error", str(e)
                return
            proc = self.proc

        deadline = time.time() + LOAD_TIMEOUT
        while time.time() < deadline:
            if load_id != self._load_id:
                return
            if proc.poll() is not None:
                self._set_if_current(load_id, "error", "The AI engine closed while loading. " + self._log_tail())
                return
            if self._healthy():
                self._remember_timeline(key)
                self._set_if_current(load_id, "ready", "")
                return
            time.sleep(0.5)
        self._set_if_current(load_id, "error", "The model took too long to load. " + self._log_tail())

    def _start(self, m):
        exe = os.path.join(self.root, m["engine"])
        model = os.path.join(self.root, m["model"])
        for path in (exe, model):
            if not os.path.exists(path):
                raise FileNotFoundError(f"Missing file: {path}")

        self.port = _free_port()
        self.api_key = secrets.token_urlsafe(32)
        key_file = os.path.join(self.data_dir, "engine.key")
        with open(key_file, "w", encoding="utf-8") as f:
            f.write(self.api_key + "\n")

        cmd = [exe, "-m", model, "-c", str(self.config["context_size"]),
               *self.config["engine_args"],
               "--host", "127.0.0.1", "--port", str(self.port),
               "--api-key-file", key_file]
        if m.get("mmproj"):
            cmd += ["--mmproj", os.path.join(self.root, m["mmproj"])]
        # Faster writing that never changes an answer: a small drafter guesses the next words and copy-ahead reuses
        # words already in the chat; the brain checks every guess and keeps only the words it would have written.
        drafter = os.path.join(self.root, m["drafter"]) if m.get("drafter") else ""
        if drafter and os.path.exists(drafter):
            cmd += ["--model-draft", drafter, *self.config.get("drafter_args", [])]
        else:  # a brain without its drafter: copy-ahead only
            cmd += self.config.get("copy_ahead_args", [])

        log = open(self._log_path(), "w", encoding="utf-8", errors="replace")
        flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
        self._seen = {}
        self._started = time.time()
        self.proc = subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT,
                                     cwd=os.path.dirname(exe), creationflags=flags)
        log.close()  # the engine keeps its own handle to the log file
        _close_with_this_app(self.proc)

    def _read_milestones(self, now):
        """Note each loading step the engine has logged, at the log's own time (or now, if the log has none)."""
        try:
            with open(self._log_path(), encoding="utf-8", errors="replace") as f:
                lines = f.read().splitlines()
        except OSError:
            return
        for line in lines:
            for pct, text in MILESTONES:
                if pct not in self._seen and text in line:
                    m = LOG_TIME.match(line)
                    self._seen[pct] = (int(m[1]) * 60000 + int(m[2]) * 1000 + int(m[3]) + int(m[4]) / 1000) if m else now

    def _timelines_path(self):
        return os.path.join(self.data_dir, "load-times.json")

    def _timelines(self):
        try:
            with open(self._timelines_path(), encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return {}

    def _remember_timeline(self, key):
        """Keep this load's step times, so the next loading screen moves at this computer's real speed."""
        if self._started is None:
            return
        now = (time.time() - self._started) * 1000
        self._read_milestones(now)
        steps = [[0, 0]] + [[round(t), p] for p, t in sorted(self._seen.items())] + [[round(now), 100]]
        timelines = self._timelines()
        timelines[key] = steps
        tmp = self._timelines_path() + ".tmp"
        try:
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(timelines, f, indent=1)
            os.replace(tmp, self._timelines_path())
        except OSError:
            pass  # only a nicety: the screen then uses the measured default

    def _healthy(self):
        req = urllib.request.Request(self.url + "/health", headers=self.headers)
        try:
            with urllib.request.urlopen(req, timeout=2) as r:
                return r.status == 200
        except (urllib.error.URLError, OSError):
            return False  # still starting (503 while loading, or not listening yet)

    def _kill(self):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait(timeout=5)
        self.proc = None

    def _set_if_current(self, load_id, state, error):
        with self._lock:
            if load_id == self._load_id:
                self.state, self.error = state, error

    def _log_path(self):
        return os.path.join(self.data_dir, "logs", "engine.log")

    def _log_tail(self, lines=6):
        try:
            with open(self._log_path(), encoding="utf-8", errors="replace") as f:
                tail = f.read().splitlines()[-lines:]
            return "Last engine messages: " + " | ".join(line.strip() for line in tail)
        except OSError:
            return ""


def _free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


# ---------- Windows: close the engine automatically if this app is closed ----------
# Without this, closing the console window with X could leave the engine running
# in the background and keep the GPU memory full.

_job = None


def _close_with_this_app(proc):
    global _job
    if os.name != "nt":
        return
    try:
        import ctypes
        from ctypes import wintypes

        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        k32.CreateJobObjectW.restype = wintypes.HANDLE
        k32.CreateJobObjectW.argtypes = [wintypes.LPVOID, wintypes.LPCWSTR]
        k32.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, wintypes.LPVOID, wintypes.DWORD]
        k32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]

        if _job is None:
            class Basic(ctypes.Structure):
                _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
                            ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                            ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
                            ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD),
                            ("SchedulingClass", wintypes.DWORD)]

            class IoCounters(ctypes.Structure):
                _fields_ = [(n, ctypes.c_uint64) for n in (
                    "ReadOperationCount", "WriteOperationCount", "OtherOperationCount",
                    "ReadTransferCount", "WriteTransferCount", "OtherTransferCount")]

            class Extended(ctypes.Structure):
                _fields_ = [("BasicLimitInformation", Basic), ("IoInfo", IoCounters),
                            ("ProcessMemoryLimit", ctypes.c_size_t), ("JobMemoryLimit", ctypes.c_size_t),
                            ("PeakProcessMemoryUsed", ctypes.c_size_t), ("PeakJobMemoryUsed", ctypes.c_size_t)]

            job = k32.CreateJobObjectW(None, None)
            info = Extended()
            info.BasicLimitInformation.LimitFlags = 0x2000  # KILL_ON_JOB_CLOSE
            if not k32.SetInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info)):
                return
            _job = job
        k32.AssignProcessToJobObject(_job, wintypes.HANDLE(int(proc._handle)))
    except Exception:  # noqa: BLE001 - this is a safety net only; the app still works without it
        pass
