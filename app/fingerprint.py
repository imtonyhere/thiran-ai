# Copyright 2026 imtonyhere. Licence: Apache 2.0 with conditions (never sold; changed versions renamed), see LICENSE.md.
"""The fingerprint: a short code for the exact Thiran that produced a result (the self-improvement rebuild, step 1).

Two results can be compared only when they came from the same Thiran. The model file is frozen, so everything that can
move is listed here: the tutor's instructions, the facts and notes next to the message, the app's code, the rules that
are on, the checks, the engine, the model and the settings. Each is one part with a short code of its own, so a change
can be named; the fingerprint is made from all the parts.

Only files are read, nothing is started and nothing is loaded, so one copy of Thiran can fingerprint another (root: the
copy that answers; checks_root: the copy whose checks judge). Comments and text under a def do not count: changing them
changes no answer. A missing file counts as "missing", so a fingerprint can always be made.

The code goes in the library's runs table (app/library.py start_run) and in every exam result (tools/exam.py)."""
import ast
import hashlib
import json
import os
import re

CHECK_FILES = ("tools/selftest.py", "tools/behaviour.py", "tools/exam_keys.py", "app/linter.py", "app/pycheck.py",
               "app/compiler.py", "app/simulate.py", "app/sim/harness.js")
# The part of the Lab's script that the checks read (selftest.py): the rest of lab.js is what people see.
LAB_CHECKS = re.compile(r"const (?:TYPE_ALIASES|PIN_ALIASES) = \{[\s\S]*?\n  \};|const (?:OFF_LAB|RELAY_MODULE_PIN) = /.+/i;|"
                        r"^    '?[\w-]+'?: \{ name: .*$", re.M)
FACT_NAME = re.compile(r"\w+_(FACTS|NOTE|TOPIC)$")
ENGINE_FILES = re.compile(r"^(llama|ggml|mtmd).*\.(exe|dll)$", re.I)
SETTING_KEYS = ("context_size", "max_tokens", "engine_args", "drafter_args", "copy_ahead_args", "default_model")
QUICK = 1 << 20  # a big file: its size and its first and last megabyte (the header holds its build; 7 GB takes too long)


def _short(*texts):
    h = hashlib.sha256()
    for t in texts:
        h.update(str(t).encode("utf-8", "replace") + b"\0")
    return h.hexdigest()[:8]


def _read(path):
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            return f.read()
    except OSError:
        return None


def _json(path, default):
    try:
        return json.loads(_read(path) or "")
    except ValueError:
        return default


def _tree(text):
    """Python code as its meaning: comments, layout and text under a def do not count. Text that is no Python: as it is."""
    try:
        tree = ast.parse(text)
    except (SyntaxError, ValueError):
        return text
    for node in ast.walk(tree):
        body = getattr(node, "body", None)
        if isinstance(body, list) and body and isinstance(body[0], ast.Expr) and \
                isinstance(body[0].value, ast.Constant) and isinstance(body[0].value.value, str):
            node.body = body[1:] or [ast.Pass()]
    return ast.dump(tree)


def _code(path):
    text = _read(path)
    if text is None:
        return "missing"
    return _tree(text) if path.endswith(".py") else text.replace("\r\n", "\n")


def _facts(text):
    """The facts and notes that travel with the message (server.py): their values, and the code that chooses them."""
    try:
        tree = ast.parse(text or "")
    except (SyntaxError, ValueError):
        return text or "missing"
    found = []
    for node in tree.body:
        names = [t.id for t in getattr(node, "targets", []) if isinstance(t, ast.Name)]
        if any(FACT_NAME.match(n) for n in names) or getattr(node, "name", "") == "topic_facts":
            found.append(ast.dump(node))
    return "\n".join(found)


def _file(path):
    """A file by name, size, and its first and last megabyte."""
    try:
        size = os.path.getsize(path)
        with open(path, "rb") as f:
            head = f.read(QUICK)
            f.seek(max(0, size - QUICK))
            tail = f.read(QUICK)
    except OSError:
        return os.path.basename(path) + ":missing"
    return f"{os.path.basename(path)}:{size}:{hashlib.sha256(head + tail).hexdigest()}"


def parts(root, data=None, checks_root=None, model_key=None):
    """One short code per part. root: the copy of Thiran that answers; data: its data folder (default root/data);
    checks_root: the copy whose checks judge (default root); model_key: the brain in use (default: the config's)."""
    data = data or os.path.join(root, "data")
    checks_root = checks_root or root
    config = _json(os.path.join(root, "config.json"), {})
    key = model_key or config.get("default_model") or ""
    model = config.get("models", {}).get(key) or {}
    server_text = _read(os.path.join(root, "app", "server.py"))
    lessons = _json(os.path.join(data, "lessons.json"), [])
    rules = sorted(x["text"] for x in (lessons if isinstance(lessons, list) else [])
                   if isinstance(x, dict) and x.get("status") == "approved" and x.get("text"))
    engine_dir = os.path.dirname(os.path.join(root, model.get("engine") or "runtime/llama.cpp/x"))
    engine_files = sorted(f for f in (os.listdir(engine_dir) if os.path.isdir(engine_dir) else []) if ENGINE_FILES.match(f))
    lab = _read(os.path.join(checks_root, "app", "static", "lab.js")) or ""
    return {
        "instructions": _short(_code(os.path.join(root, "app", "tutor.py"))),
        "facts": _short(_facts(server_text)),
        "app code": _short(_tree(server_text) if server_text is not None else "missing"),
        "rules on": _short(*rules),
        "checks": _short(*[_code(os.path.join(checks_root, *f.split("/"))) for f in CHECK_FILES],
                         "\n".join(LAB_CHECKS.findall(lab)).replace("\r\n", "\n")),
        "engine": _short(*[_file(os.path.join(engine_dir, f)) for f in engine_files]),
        "model": _short(key, *[_file(os.path.join(root, model[k])) for k in ("model", "mmproj", "drafter") if model.get(k)]),
        "settings": _short(json.dumps({k: config.get(k) for k in SETTING_KEYS}, sort_keys=True),
                           json.dumps(model.get("sampling"), sort_keys=True)),
    }


def code(part_codes):
    """The fingerprint itself: a short code made from all the parts."""
    return _short(*[f"{k}={part_codes[k]}" for k in sorted(part_codes)]) + _short(len(part_codes))[:2]


def changed(a, b):
    """The names of the parts that differ between two fingerprints' parts."""
    return [k for k in sorted(set(a) | set(b)) if a.get(k) != b.get(k)]


def here(root, data=None):
    """The fingerprint of the copy of Thiran in root; "unknown" if it cannot be made (a run must never stop for this)."""
    try:
        return code(parts(root, data))
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        return "unknown"
