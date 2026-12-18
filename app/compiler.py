# Copyright 2026 imtonyhere. Licence: Apache 2.0 with conditions (never sold; changed versions renamed), see LICENSE.md.
"""Checks Arduino code by compiling it with the official arduino-cli.

The code is only compiled (translated into machine code for the board).
It is never run on this computer.
"""
import glob
import json
import os
import re
import shutil
import subprocess
import tempfile
import threading

COMPILE_TIMEOUT = 420  # seconds; the first compile for a new board is the slowest (the ESP32: minutes)
# Thiran AI's own Arduino libraries (the LiquidCrystal_I2C adapter), next to the code: used by every check.
MAKER_LIBRARIES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "arduino-libraries")
MISSING_HEADER = re.compile(r"fatal error: ([\w./-]+\.h): No such file or directory")
_build_locks = {}  # one per build folder: two checks at once (a chat and the night shift) take turns
_locks_lock = threading.Lock()


def cli_env(cli):
    """Thiran AI keeps its Arduino libraries in runtime/arduino-user, next to arduino-cli,
    so it never touches the learner's own Documents/Arduino folder.
    The Thiran AI download also brings the board kits (runtime/arduino-data), so it needs nothing from the internet and
    nothing outside its own folder. Without that folder (a computer set up by hand, sharing its board kits with the
    Arduino IDE) arduino-cli uses its usual Arduino15 folder."""
    env = dict(os.environ)
    runtime = os.path.dirname(os.path.dirname(os.path.abspath(cli)))
    env["ARDUINO_DIRECTORIES_USER"] = os.path.join(runtime, "arduino-user")
    env["ARDUINO_UPDATER_ENABLE_NOTIFICATION"] = "false"  # never ask the internet whether a newer arduino-cli exists
    env["ARDUINO_NETWORK_PROXY"] = "http://127.0.0.1:9"  # a closed door: else it fetches tools it finds missing (compiling needs none)
    data = os.path.join(runtime, "arduino-data")
    if os.path.isdir(data):
        env["ARDUINO_DIRECTORIES_DATA"] = data
        env["ARDUINO_DIRECTORIES_DOWNLOADS"] = os.path.join(data, "staging")
    return env


def compile_sketch(cli, work_dir, code, fqbn, want_hex=False):
    """want_hex: also return the compiled program ("hex", Intel HEX text) for the virtual Uno (simulate.py)."""
    os.makedirs(work_dir, exist_ok=True)
    tmp = tempfile.mkdtemp(dir=work_dir)
    # arduino-cli wants the sketch file inside a folder with the same name.
    sketch_dir = os.path.join(tmp, "sketch")
    os.makedirs(sketch_dir)
    with open(os.path.join(sketch_dir, "sketch.ino"), "w", encoding="utf-8") as f:
        f.write(code)

    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    # One build folder per board that stays between checks: the board's libraries (the ESP32's WiFi...) are built once
    # and reused, so only the sketch itself is compiled again (the ESP32 check gets much faster after the first).
    build = os.path.join(work_dir, "build", re.sub(r"[^\w.-]", "_", fqbn))
    with _locks_lock:
        lock = _build_locks.setdefault(build, threading.Lock())
    try:
        with lock:
            extra = ["--libraries", MAKER_LIBRARIES] if os.path.isdir(MAKER_LIBRARIES) else []
            # "--warnings default": the compiler's own warnings, which arduino-cli hides unless asked. The Uno's kit
            # builds with -fpermissive, so some real mistakes compile with only a warning (sketch_warnings below).
            r = subprocess.run([cli, "compile", "--fqbn", fqbn, "--json", "--warnings", "default", "--build-path", build,
                                *extra, sketch_dir],
                               capture_output=True, text=True, encoding="utf-8", errors="replace",
                               timeout=COMPILE_TIMEOUT, creationflags=flags, env=cli_env(cli))
            program = None
            if want_hex and r.returncode == 0:  # read while the build folder is still this sketch's
                try:
                    with open(os.path.join(build, "sketch.ino.hex"), encoding="ascii") as f:
                        program = f.read()
                except OSError:
                    program = None
    except subprocess.TimeoutExpired:
        return {"ok": False, "errors": "The compiler took too long and was stopped."}
    except OSError as e:
        return {"ok": False, "errors": f"Could not start arduino-cli: {e}"}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    try:
        data = json.loads(r.stdout)
    except ValueError:
        data = {}
    ok = r.returncode == 0
    messages = _clean(data.get("compiler_err") or data.get("error") or r.stderr or "", sketch_dir)

    result = {"ok": ok, "errors": "" if ok else messages, "warnings": messages if ok else ""}
    if ok:
        result["sketch_warnings"] = sketch_warnings(messages, code)
    if program:
        result["hex"] = program
    missing = MISSING_HEADER.search(messages)
    if missing:
        result["missing_library"] = missing.group(1)
    hint = api_hint(cli, messages)
    if hint:
        result["api_hint"] = hint

    # A failed compile can bring "builder_result": null (a board kit that is not installed): never crash on it
    sizes = {s["name"]: s for s in (data.get("builder_result") or {}).get("executable_sections_size") or []}
    if "text" in sizes:
        result["flash"] = {"used": sizes["text"]["size"], "max": sizes["text"]["max_size"]}
    if "data" in sizes:
        result["ram"] = {"used": sizes["data"]["size"], "max": sizes["data"]["max_size"]}
    return result


# Warnings that mean the sketch compiles but does not do what it says: a value of the wrong kind (the owner's door
# lock gave arrays as the keypad's size, 2026-10-13: no key was ever read), a number too big for its type, a function
# that should give back a value and does not. Other warnings are left alone.
SERIOUS = re.compile(r"^sketch\.ino:(\d+):\d+: warning: (.*\[-(?:fpermissive|Woverflow|Wreturn-type)\])$", re.M)


def sketch_warnings(messages, code):
    """The serious warnings about the sketch itself, as plain sentences with the line they are about."""
    lines = code.split("\n")
    found = []
    for n, text in SERIOUS.findall(messages):
        n = int(n)
        where = lines[n - 1].strip()[:120] if 0 < n <= len(lines) else ""
        found.append(f"Line {n}" + (f" ({where})" if where else "") + f": the compiler warns: {text}. It compiles, "
                     f"but this line does not work as written: fix it.")
    return list(dict.fromkeys(found))


NO_MEMBER = re.compile(r"'class (\w+)' has no member named '(\w+)'")
NOT_FUNCTIONS = {"if", "for", "while", "switch", "return", "sizeof", "defined", "operator", "void", "F", "PROGMEM"}


def api_hint(cli, messages):
    """When the AI calls a function a library does not have, list the library's real functions.
    The list is read from the library's own header file, so it is always correct."""
    found = NO_MEMBER.findall(messages)
    if not found:
        return ""
    libs = library_dirs(cli)
    hints = []
    for cls in dict.fromkeys(c for c, _ in found):
        body = next((b for b in (_class_body(d, cls) for d in libs) if b), "")
        if not body:
            continue
        names = [n for n in dict.fromkeys(re.findall(r"\b([A-Za-z_]\w*)\s*\([^;{}]*\)\s*(?:const\s*)?(?:override\s*)?[;{]", body))
                 if n not in NOT_FUNCTIONS and n != cls and not n.startswith("_")]
        if names:
            wrong = ", ".join(sorted({m for c, m in found if c == cls}))
            hints.append(f"{cls} has no {wrong}. Its real functions are: {', '.join(names[:45])}.")
    return " ".join(hints)


def library_dirs(cli):
    """Where libraries live: the installed ones (runtime/arduino-user), then the ones that come with each board kit
    (Wire and SPI with the Uno, WiFi and WebServer with the ESP32). The full Thiran called a WebServer function that
    does not exist, and no list of the real ones could be found (2026-10-06)."""
    runtime = os.path.dirname(os.path.dirname(os.path.abspath(cli)))
    data = os.path.join(runtime, "arduino-data")
    if not os.path.isdir(data):  # a computer set up by hand: arduino-cli's usual folder
        data = os.path.join(os.environ.get("LOCALAPPDATA", ""), "Arduino15")
    dirs = [os.path.join(runtime, "arduino-user", "libraries")]
    dirs += sorted(glob.glob(os.path.join(data, "packages", "*", "hardware", "*", "*", "libraries")))
    return [d for d in dirs if os.path.isdir(d)]


def _class_body(libs, cls):
    for folder, _, files in os.walk(libs):
        for name in files:
            if not name.endswith(".h"):
                continue
            try:
                text = open(os.path.join(folder, name), encoding="utf-8", errors="replace").read()
            except OSError:
                continue
            text = re.sub(r"/\*[\s\S]*?\*/|//[^\n]*", "", text)  # comments mention words that are not functions
            m = re.search(r"\bclass\s+" + re.escape(cls) + r"\b[^;{]*\{", text)
            if m:
                end = text.find("\n};", m.end())
                return text[m.end():end if end > 0 else len(text)]
    return ""


def _clean(text, sketch_dir):
    """Shorten long temporary paths so errors read like 'sketch.ino:5:3: error: ...'."""
    text = text.replace("\r", "")
    for prefix in (sketch_dir + os.sep, sketch_dir.replace("\\", "/") + "/"):
        text = text.replace(prefix, "")
    return text.strip()
