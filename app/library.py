# Copyright 2026 imtonyhere. Licence: Apache 2.0 with conditions (never sold; changed versions renamed), see LICENSE.md.
"""Thiran AI's practice library (owner's rules, 2026-10-11: "one original and a backup", "every part of the AI feeds
from this", "handled by the AI, not the user").

One file, data/library.db (SQLite, part of Python), instead of a folder of files for every practice run:
- items: every practice question and every practice project, once.
- versions: for each item the original (the newest answer that passed every check), the backup (the good one before
  it) and the wrong example (the newest failed answer with its problems; a project keeps one per step). The wrong
  example stays when the item passes later: "this is wrong, this is right" pairs are training material.
- runs and marks: each practice run as one small mark per answer (right or wrong, its problems, its time), for the
  charts, the night report and the rule tests. Marks of old runs go by themselves; the items stay. Each run carries the
  fingerprint of the exact Thiran that made it (app/fingerprint.py).
- verdicts: a person's verdict on an answer that passed every check: the verdict box (the self-improvement rebuild,
  step 1). No screen for it yet.
Practice (tools/selftest.py) writes it; the rule tests (tools/improve.py), the charts and the night report (server.py)
read it; export() writes training files from it. The files it replaces (data/selftest, data/training) are moved in
once, checked, and then removed.

By hand: python app/library.py stats | review RUN | lessons RUN | export FOLDER
         python app/library.py verdict RUN N right|wrong ["what is wrong"] | verdicts
"""
import datetime
import hashlib
import json
import os
import shutil
import sqlite3
import sys
import time
import zlib

import fingerprint

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KEEP_RUNS = 40  # marks of the newest runs (and of every run a rule points to); older marks go, the items stay
SCHEMA = """
CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY, key TEXT UNIQUE NOT NULL, kind TEXT, level TEXT, area TEXT,
  board TEXT, question TEXT, generated INTEGER DEFAULT 0, asked INTEGER DEFAULT 0, passed INTEGER DEFAULT 0,
  first TEXT, last TEXT);
CREATE TABLE IF NOT EXISTS versions (item INTEGER NOT NULL, role TEXT NOT NULL, step INTEGER NOT NULL DEFAULT 0,
  answer TEXT, problems TEXT, notes TEXT, extra TEXT, run TEXT, date TEXT, PRIMARY KEY (item, role, step));
CREATE TABLE IF NOT EXISTS runs (name TEXT PRIMARY KEY, started REAL, finished REAL, review TEXT, lessons TEXT);
CREATE TABLE IF NOT EXISTS marks (run TEXT NOT NULL, n INTEGER NOT NULL, round INTEGER, item INTEGER, kind TEXT,
  ok INTEGER, asked TEXT, problems TEXT, notes TEXT, fixed INTEGER, seconds REAL, speed REAL, project TEXT,
  PRIMARY KEY (run, n));
CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS verdicts (id INTEGER PRIMARY KEY, run TEXT NOT NULL, n INTEGER NOT NULL, item INTEGER,
  verdict TEXT NOT NULL, note TEXT, who TEXT, date TEXT, fingerprint TEXT);
"""


def pack(text):
    """Answers are kept compressed: about a quarter of the space, and a long answer fits in one page of the file."""
    return zlib.compress(str(text or "").encode("utf-8"), 6)


def unpack(stored):
    if stored is None:
        return ""
    return stored if isinstance(stored, str) else zlib.decompress(stored).decode("utf-8")


def run_time(name):
    """When a practice run began, from its name (2026-10-03_03-45); None for other names."""
    try:
        return datetime.datetime.strptime(name, "%Y-%m-%d_%H-%M").timestamp()
    except (TypeError, ValueError):
        return None


def connect(data, migrate_old=True):
    """The library in this data folder (made when missing). The first time, the old practice files move in."""
    os.makedirs(data, exist_ok=True)
    conn = sqlite3.connect(os.path.join(data, "library.db"), timeout=60)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")  # the charts read while practice writes
    conn.executescript(SCHEMA)
    if "source" not in {r[1] for r in conn.execute("PRAGMA table_info(items)")}:
        with conn:  # "chat:<chat id>" for a real chat's mistake (record_chat); empty for practice questions
            conn.execute("ALTER TABLE items ADD COLUMN source TEXT")
    if "fingerprint" not in {r[1] for r in conn.execute("PRAGMA table_info(runs)")}:
        try:
            with conn:  # older runs keep an empty fingerprint: nobody can say any more what made them
                conn.execute("ALTER TABLE runs ADD COLUMN fingerprint TEXT")
        except sqlite3.OperationalError as e:
            if "duplicate column" not in str(e):  # the app and a practice tool opened it at the same moment
                raise
    if migrate_old and has_old_files(data):
        # A move-in that was refused is tried again only when the old files change (not on every chart refresh).
        mark = json.dumps(old_files_mark(data))
        tried = conn.execute("SELECT value FROM meta WHERE name = 'refused for'").fetchone()
        if not tried or tried[0] != mark:
            what = migrate(conn, data)
            if what.startswith("kept the old files"):
                print(f"Practice library: {what}", file=sys.stderr)
                with conn:
                    conn.execute("INSERT OR REPLACE INTO meta VALUES ('refused for', ?)", (mark,))
    return conn


def old_files_mark(data):
    """The old practice files' names, sizes and times: a refused move-in waits until these change."""
    out = []
    for root, _, files in os.walk(os.path.join(data, "selftest")):
        out += [(f, os.path.getsize(os.path.join(root, f)), int(os.path.getmtime(os.path.join(root, f)))) for f in files]
    cand = os.path.join(data, "training", "candidates.jsonl")
    if os.path.isfile(cand):
        out.append(("candidates.jsonl", os.path.getsize(cand), int(os.path.getmtime(cand))))
    return sorted(out)


def item_key(question, level, kind):
    return "|".join((" ".join(str(question or "").lower().split()), str(level or ""), str(kind or "")))


def project_key(name, level):
    return "project|" + " ".join(str(name).lower().split()) + "|" + str(level or "")


def _item(conn, key, kind, level, area, board, question, generated, when):
    row = conn.execute("SELECT id FROM items WHERE key = ?", (key,)).fetchone()
    if row:
        return row["id"]
    return conn.execute("INSERT INTO items (key, kind, level, area, board, question, generated, first, last) "
                        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        (key, kind, level, area, board, question, int(bool(generated)), when, when)).lastrowid


def _put(conn, item, role, step, answer, problems, notes, extra, run, when):
    conn.execute("INSERT OR REPLACE INTO versions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                 (item, role, step, pack(answer), json.dumps(problems or [], ensure_ascii=False),
                  json.dumps(notes or [], ensure_ascii=False), pack(json.dumps(extra or {}, ensure_ascii=False)), run,
                  when))


def _pass(conn, item, answer, notes, run, when):
    """A new good answer becomes the original and the original before it the backup. The same answer again only
    refreshes the date: one original, never copies."""
    cur = conn.execute("SELECT answer FROM versions WHERE item = ? AND role = 'original' AND step = 0", (item,)).fetchone()
    if cur and unpack(cur["answer"]) == answer:
        conn.execute("UPDATE versions SET run = ?, date = ? WHERE item = ? AND role = 'original' AND step = 0",
                     (run, when, item))
        return
    if cur:
        conn.execute("DELETE FROM versions WHERE item = ? AND role = 'backup' AND step = 0", (item,))
        conn.execute("UPDATE versions SET role = 'backup' WHERE item = ? AND role = 'original' AND step = 0", (item,))
    _put(conn, item, "original", 0, answer, [], notes, {}, run, when)


def _record(conn, run, rec, when):
    pj = rec.get("project")
    ok = bool(rec.get("ok"))
    if pj:  # a project keeps its opening message (its goal), so it can be practised again
        item = _item(conn, project_key(pj["name"], rec.get("level")), "project", rec.get("level"), rec.get("area"),
                     rec.get("board"), pj.get("goal") or pj["name"], pj.get("new"), when)
    else:
        # A practice answer to a real chat's question counts for that question's item (its key holds the chat before it).
        item = _item(conn, rec.get("key") or item_key(rec.get("question"), rec.get("level"), rec.get("kind")),
                     rec.get("kind"), rec.get("level"), rec.get("area"), rec.get("board"), rec.get("question"),
                     rec.get("generated"), when)
        conn.execute("UPDATE items SET asked = asked + 1, passed = passed + ?, last = ? WHERE id = ?",
                     (int(ok), when, item))
    conn.execute("INSERT OR REPLACE INTO marks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                 (run, rec.get("n"), rec.get("round"), item, rec.get("kind"), int(ok), rec.get("question") if pj else None,
                  json.dumps(rec.get("problems") or [], ensure_ascii=False),
                  json.dumps(rec.get("notes") or [], ensure_ascii=False),
                  None if rec.get("fixed") is None else int(bool(rec["fixed"])), rec.get("seconds"), rec.get("speed"),
                  json.dumps(pj, ensure_ascii=False) if pj else None))
    if ok and not pj and rec.get("answer"):
        _pass(conn, item, rec["answer"], rec.get("notes"), run, when)
    elif not ok and rec.get("answer"):
        extra = ({"question": rec.get("question"), "history": rec.get("history") or [],
                  "project_check": rec.get("project_check")} if pj else
                 {"history": rec["history"]} if rec.get("history") else {})
        _put(conn, item, "wrong", int(pj["turn"]) if pj else 0, rec["answer"], rec.get("problems"), rec.get("notes"),
             extra, run, when)
    return item


def record(conn, run, rec):
    """One practice answer (a record from tools/selftest.py): its mark, and its version in the library."""
    with conn:
        return _record(conn, run, rec, time.strftime("%Y-%m-%d %H:%M"))


def record_project(conn, run, name, level, records, goal=None, new=False):
    """A whole project conversation, counted once; when every step passed, it becomes the project's original."""
    when = time.strftime("%Y-%m-%d %H:%M")
    ok = bool(records) and all(r.get("ok") for r in records)
    with conn:
        item = _item(conn, project_key(name, level), "project", level, "arduino", records[0].get("board") if records
                     else None, goal or name, new, when)
        conn.execute("UPDATE items SET asked = asked + 1, passed = passed + ?, last = ? WHERE id = ?", (int(ok), when, item))
        if ok:
            chat = [m for r in records for m in ({"role": "user", "content": r["question"]},
                                                 {"role": "assistant", "content": r["answer"]})]
            _pass(conn, item, json.dumps(chat, ensure_ascii=False), [], run, when)


def record_chat(conn, chat, rec):
    """A real chat's mistake (server.py, /api/chat-mistake): the question with the chat before it, the wrong answer with
    what the app's check found, and the corrected answer as the original. Not a practice answer: no mark, not counted.
    The same question after the same chat is one item; a newer mistake replaces the older one."""
    when = time.strftime("%Y-%m-%d %H:%M")
    history = rec.get("history") or []
    context = hashlib.sha1(json.dumps(history, ensure_ascii=False).encode()).hexdigest()[:12]
    with conn:
        item = _item(conn, item_key(rec["question"], rec.get("level"), rec.get("kind")) + "|" + context, rec.get("kind"),
                     rec.get("level"), rec.get("area"), rec.get("board"), rec["question"], False, when)
        conn.execute("UPDATE items SET source = ?, last = ? WHERE id = ?", ("chat:" + chat, when, item))
        _put(conn, item, "wrong", 0, rec["wrong"], rec.get("problems"), [], {"history": history}, None, when)
        _pass(conn, item, rec["fixed"], [], None, when)
    return item


def chat_mistakes(conn, limit=3, wait_hours=12, tries=5):
    """Real chats' mistakes to practise now: not yet answered right in practice, practised fewer than `tries` times
    (then Thiran lets it be), and not in the last `wait_hours` hours. Oldest first. Each comes as a practice
    question: q, kind, level, area, board, history."""
    out = []
    since = time.strftime("%Y-%m-%d %H:%M", time.localtime(time.time() - wait_hours * 3600))
    for r in conn.execute("SELECT i.*, v.extra FROM items i JOIN versions v ON v.item = i.id AND v.role = 'wrong' "
                          "AND v.step = 0 WHERE i.source LIKE 'chat:%' AND i.passed = 0 AND i.asked < ? "
                          "AND (i.asked = 0 OR i.last <= ?) ORDER BY i.first LIMIT ?", (tries, since, limit)):
        extra = json.loads(unpack(r["extra"]) or "{}")
        out.append({"q": r["question"], "kind": r["kind"], "level": r["level"], "area": r["area"] or "arduino",
                    "board": r["board"], "history": extra.get("history") or [], "key": r["key"]})
    return out


def delete_chat(conn, chat):
    """A chat the learner deleted takes its mistakes out of the library too."""
    with conn:
        ids = [r["id"] for r in conn.execute("SELECT id FROM items WHERE source = ?", ("chat:" + chat,))]
        for table, column in (("versions", "item"), ("marks", "item"), ("verdicts", "item"), ("items", "id")):
            conn.executemany(f"DELETE FROM {table} WHERE {column} = ?", [(i,) for i in ids])
    return len(ids)


def start_run(conn, run, stamp=None):
    """A new practice run. stamp: its fingerprint; worked out here when not given, so every way of starting a run
    carries one (tools/selftest.py and tools/rest_practice.py both come through here)."""
    if stamp is None:
        stamp = fingerprint.here(ROOT, os.path.dirname(conn.execute("PRAGMA database_list").fetchone()[2]))
    with conn:
        conn.execute("INSERT OR IGNORE INTO runs (name, started, fingerprint) VALUES (?, ?, ?)",
                     (run, run_time(run) or time.time(), stamp))


def run_fingerprint(conn, run):
    row = conn.execute("SELECT fingerprint FROM runs WHERE name = ?", (run,)).fetchone()
    return row[0] if row else None


def finish_run(conn, run, review, keep=()):
    """The run's short review for Claude; then the marks of old runs go (not those in keep: runs a rule points to)."""
    with conn:
        conn.execute("UPDATE runs SET finished = ?, review = ? WHERE name = ?", (time.time(), review, run))
    prune(conn, keep)


def set_lessons(conn, run, text):
    with conn:
        conn.execute("UPDATE runs SET lessons = ? WHERE name = ?", (text, run))


def prune(conn, keep=()):
    names = [r["name"] for r in conn.execute("SELECT name FROM runs ORDER BY name")]
    old = [n for n in names[:-KEEP_RUNS] if n not in set(keep)]
    with conn:
        for n in old:
            conn.execute("DELETE FROM marks WHERE run = ?", (n,))
            conn.execute("DELETE FROM runs WHERE name = ?", (n,))
    return old


def runs(conn):
    """Every practice run still in the library, oldest first: name, started, finished, answers."""
    return [dict(r) for r in conn.execute(
        "SELECT r.name, r.started, r.finished, (SELECT COUNT(*) FROM marks m WHERE m.run = r.name) AS answers "
        "FROM runs r ORDER BY r.name")]


def run_marks(conn, run):
    """One mark per answer, "1" right and "0" wrong, in order (the charts)."""
    return "".join("1" if r["ok"] else "0" for r in conn.execute("SELECT ok FROM marks WHERE run = ? ORDER BY n", (run,)))


def run_rows(conn, run, answers=True):
    """A run's answers in the shape tools/selftest.py records have (question, kind, ok, problems, notes, ...). With
    answers: a failed one brings its wrong example (with the chat before it, for a project step); a passed question
    brings its original."""
    rows = []
    for m in conn.execute("SELECT m.*, i.level, i.area, i.board, i.question AS item_q, i.generated, i.kind AS item_kind "
                          "FROM marks m JOIN items i ON i.id = m.item WHERE m.run = ? ORDER BY m.n", (run,)):
        pj = json.loads(m["project"]) if m["project"] else None
        rec = {"n": m["n"], "round": m["round"], "kind": m["kind"] or m["item_kind"], "level": m["level"],
               "area": m["area"], "board": m["board"], "question": m["asked"] or m["item_q"],
               "generated": bool(m["generated"]), "ok": bool(m["ok"]), "problems": json.loads(m["problems"] or "[]"),
               "notes": json.loads(m["notes"] or "[]"), "fixed": None if m["fixed"] is None else bool(m["fixed"]),
               "seconds": m["seconds"], "speed": m["speed"], "answer": ""}
        if pj:
            rec["project"] = pj
        if answers:
            role, step = ("original", 0) if m["ok"] else ("wrong", int(pj["turn"]) if pj else 0)
            v = None if (m["ok"] and pj) else conn.execute(
                "SELECT answer, extra FROM versions WHERE item = ? AND role = ? AND step = ?", (m["item"], role, step)).fetchone()
            if v:
                rec["answer"] = unpack(v["answer"])
                extra = json.loads(unpack(v["extra"]) or "{}")
                if pj and not m["ok"]:
                    rec.update(question=extra.get("question") or rec["question"], history=extra.get("history") or [],
                               project_check=extra.get("project_check") or {})
                elif extra.get("history"):  # a real chat's question: asked again after the same chat
                    rec["history"] = extra["history"]
        rows.append(rec)
    return rows


def add_verdict(conn, run, n, verdict, note="", who="owner"):
    """A person read answer n of a practice run: right or wrong, whatever the checks said. For answers that passed: the
    checks already said a failed one is wrong. Each "wrong" can become an Exam question, a new check, or both."""
    if verdict not in ("right", "wrong"):
        raise ValueError('The verdict is "right" or "wrong".')
    mark = conn.execute("SELECT item, ok FROM marks WHERE run = ? AND n = ?", (run, n)).fetchone()
    if not mark:
        raise ValueError(f"No answer {n} in run {run}.")
    if not mark["ok"]:
        raise ValueError(f"Answer {n} of run {run} did not pass the checks: the verdict box is for answers that passed.")
    with conn:
        return conn.execute("INSERT INTO verdicts (run, n, item, verdict, note, who, date, fingerprint) "
                            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                            (run, n, mark["item"], verdict, note, who, time.strftime("%Y-%m-%d %H:%M"),
                             run_fingerprint(conn, run))).lastrowid


def verdicts(conn):
    """Every verdict, oldest first, with the question it is about."""
    return [dict(r) for r in conn.execute("SELECT v.*, i.question FROM verdicts v LEFT JOIN items i ON i.id = v.item "
                                          "ORDER BY v.id")]


def run_text(conn, run, column):
    row = conn.execute(f"SELECT {'review' if column == 'review' else 'lessons'} AS t FROM runs WHERE name = ?",
                       (run,)).fetchone()
    return row["t"] if row else None


def projects(conn):
    """Every project in the library, oldest try first: name, level, goal (its opening message), whether Thiran
    invented it, and whether its last try passed every step."""
    out = []
    for i in conn.execute("SELECT i.*, v.date AS passed_on FROM items i LEFT JOIN versions v ON v.item = i.id AND "
                          "v.role = 'original' AND v.step = 0 WHERE i.kind = 'project' ORDER BY i.last"):
        mark = conn.execute("SELECT project FROM marks WHERE item = ? ORDER BY run DESC, n DESC LIMIT 1",
                            (i["id"],)).fetchone()
        name = json.loads(mark["project"])["name"] if mark and mark["project"] else i["key"].split("|")[1]
        out.append({"name": name, "level": i["level"], "goal": i["question"], "new": bool(i["generated"]),
                    "tries": i["asked"], "passed": i["passed"],
                    "last_passed": bool(i["passed_on"]) and i["passed_on"] >= (i["last"] or "")})
    return out


def stats(conn):
    one = lambda sql, *a: conn.execute(sql, a).fetchone()[0]  # noqa: E731
    return {"items": one("SELECT COUNT(*) FROM items"),
            "projects": one("SELECT COUNT(*) FROM items WHERE kind = 'project'"),
            "originals": one("SELECT COUNT(*) FROM versions WHERE role = 'original'"),
            "backups": one("SELECT COUNT(*) FROM versions WHERE role = 'backup'"),
            "wrong examples": one("SELECT COUNT(*) FROM versions WHERE role = 'wrong'"),
            "runs": one("SELECT COUNT(*) FROM runs"), "marks": one("SELECT COUNT(*) FROM marks")}


def export(conn, folder):
    """Training files from the library, one example per item: training.jsonl (each original as a chat) and
    pairs.jsonl (a question's wrong example next to its original). Answers for other boards stay out."""
    os.makedirs(folder, exist_ok=True)
    good = pairs = 0
    with open(os.path.join(folder, "training.jsonl"), "w", encoding="utf-8") as t, \
            open(os.path.join(folder, "pairs.jsonl"), "w", encoding="utf-8") as p:
        for i in conn.execute("SELECT * FROM items WHERE kind != 'other-board' ORDER BY id"):
            orig = conn.execute("SELECT answer FROM versions WHERE item = ? AND role = 'original' AND step = 0",
                                (i["id"],)).fetchone()
            if not orig:
                continue
            meta = {"level": i["level"], "kind": i["kind"], "area": i["area"]}
            if i["kind"] == "project":
                t.write(json.dumps({**meta, "messages": json.loads(unpack(orig["answer"]))}, ensure_ascii=False) + "\n")
                good += 1
                continue
            t.write(json.dumps({**meta, "messages": [{"role": "user", "content": i["question"]},
                                                     {"role": "assistant", "content": unpack(orig["answer"])}]},
                               ensure_ascii=False) + "\n")
            good += 1
            wrong = conn.execute("SELECT answer FROM versions WHERE item = ? AND role = 'wrong' AND step = 0",
                                 (i["id"],)).fetchone()
            if wrong:
                p.write(json.dumps({**meta, "prompt": i["question"], "chosen": unpack(orig["answer"]),
                                    "rejected": unpack(wrong["answer"])}, ensure_ascii=False) + "\n")
                pairs += 1
    return {"training": good, "pairs": pairs}


# ------------------------------------------------------------------ the old files, moved in once

def has_old_files(data):
    return os.path.isdir(os.path.join(data, "selftest")) or os.path.isfile(os.path.join(data, "training",
                                                                                         "candidates.jsonl"))


def _lines(path):
    out = []
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            for line in f:
                try:
                    out.append(json.loads(line))
                except ValueError:
                    continue
    except OSError:
        pass
    return out


def migrate(conn, data, dispose=None):
    """Moves data/selftest/<run>/ (results.jsonl, review.md, lessons.md) and data/training/candidates.jsonl into the
    library, checks that every answer and question arrived (every run's marks; for every question the newest good
    answer as the original), and only then removes the old files, or hands each to dispose(path). When the check
    fails, nothing changes. Returns what happened in a few words."""
    folder, cand_path = os.path.join(data, "selftest"), os.path.join(data, "training", "candidates.jsonl")
    names = sorted(n for n in (os.listdir(folder) if os.path.isdir(folder) else [])
                   if os.path.isfile(os.path.join(folder, n, "results.jsonl")))
    rows = {n: _lines(os.path.join(folder, n, "results.jsonl")) for n in names}
    candidates = _lines(cand_path)
    seen = {(n, item_key(r.get("question"), r.get("level"), r.get("kind")), r.get("answer")) for n in names
            for r in rows[n] if r.get("ok")}
    # Good answers whose run folder is gone already: added as passes at their time, in order with the runs.
    extra = [c for c in candidates if c.get("kind") != "project" and len(c.get("messages", [])) == 2
             and (c.get("date"), item_key(c["messages"][0]["content"], c.get("level"), c.get("kind")),
                  c["messages"][1]["content"]) not in seen]
    events = sorted([(n, 0, None) for n in names] + [(c.get("date") or "", 1, c) for c in extra], key=lambda e: e[:2])
    expect, newest = {}, {}
    try:
        conn.execute("BEGIN IMMEDIATE")
        if not has_old_files(data):  # another process has just done it
            conn.execute("ROLLBACK")
            return "nothing to move"
        for name, _, cand in events:
            if cand is None:
                d = os.path.join(folder, name)
                read = lambda f: open(os.path.join(d, f), encoding="utf-8", errors="replace").read() \
                    if os.path.isfile(os.path.join(d, f)) else None  # noqa: E731
                conn.execute("INSERT OR IGNORE INTO runs (name, started, finished, review, lessons) VALUES (?, ?, ?, ?, ?)",
                             (name, run_time(name) or os.path.getmtime(d),
                              os.path.getmtime(os.path.join(d, "results.jsonl")), read("review.md"), read("lessons.md")))
                for k, r in enumerate(rows[name], 1):
                    when = (name[:10] + " " + name[11:].replace("-", ":")) if run_time(name) else name
                    _record(conn, name, {**r, "n": k}, when)  # numbered by position: one mark per line
                    pj = r.get("project")  # a project's steps all live in the project's own item
                    key = project_key(pj["name"], r.get("level")) if pj else item_key(r.get("question"), r.get("level"),
                                                                                        r.get("kind"))
                    expect.setdefault(key, None)
                    if r.get("ok") and r.get("answer") and not pj:
                        newest[key] = r["answer"]
            else:
                q, a = cand["messages"][0]["content"], cand["messages"][1]["content"]
                key = item_key(q, cand.get("level"), cand.get("kind"))
                item = _item(conn, key, cand.get("kind"), cand.get("level"), cand.get("area"), None, q, 0, cand.get("date"))
                conn.execute("UPDATE items SET asked = asked + 1, passed = passed + 1 WHERE id = ?", (item,))
                _pass(conn, item, a, [], cand.get("date"), cand.get("date"))
                expect.setdefault(key, None)
                newest[key] = a
        # The check: every run with all its answers, every question, and each question's newest good answer.
        for name in names:
            got = conn.execute("SELECT COUNT(*) FROM marks WHERE run = ?", (name,)).fetchone()[0]
            if got != len(rows[name]):
                raise ValueError(f"run {name}: {got} of {len(rows[name])} answers")
        for key in expect:
            if not conn.execute("SELECT 1 FROM items WHERE key = ?", (key,)).fetchone() and not key.startswith("project"):
                raise ValueError(f"question missing: {key[:60]}")
        for key, answer in newest.items():
            got = conn.execute("SELECT v.answer FROM versions v JOIN items i ON i.id = v.item WHERE i.key = ? AND "
                               "v.role = 'original' AND v.step = 0", (key,)).fetchone()
            if not got or unpack(got[0]) != answer:
                raise ValueError(f"newest good answer missing: {key[:60]}")
        conn.execute("INSERT OR REPLACE INTO meta VALUES ('moved in', ?)",
                     (json.dumps({"date": time.strftime("%Y-%m-%d %H:%M"), "runs": len(names),
                                  "answers": sum(len(v) for v in rows.values()), "good answers": len(candidates)}),))
        conn.execute("COMMIT")
        conn.execute("VACUUM")  # the space the move-in shuffled about
    except (ValueError, KeyError, TypeError, sqlite3.Error) as e:
        try:
            conn.execute("ROLLBACK")
        except sqlite3.Error:
            pass
        return f"kept the old files: {e}"
    gone = dispose or (lambda p: shutil.rmtree(p) if os.path.isdir(p) else os.remove(p))
    for name in names:
        gone(os.path.join(folder, name))
    for leftover in (os.listdir(folder) if os.path.isdir(folder) else []):  # anything else in data/selftest
        gone(os.path.join(folder, leftover))
    if os.path.isdir(folder) and not os.listdir(folder):
        os.rmdir(folder)
    if os.path.isfile(cand_path):
        gone(cand_path)
    train = os.path.dirname(cand_path)
    if os.path.isdir(train) and not os.listdir(train):
        os.rmdir(train)
    return f"moved in {len(names)} runs and {len(candidates)} good answers"


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    data = os.environ.get("THIRAN_DATA") or os.path.join(ROOT, "data")
    what = sys.argv[1] if len(sys.argv) > 1 else "stats"
    conn = connect(data)
    if what == "stats":
        print(json.dumps({**stats(conn), "size": f"{os.path.getsize(os.path.join(data, 'library.db')) / 1e6:.1f} MB"},
                         indent=1))
    elif what in ("review", "lessons"):
        name = sys.argv[2] if len(sys.argv) > 2 else (runs(conn) or [{"name": ""}])[-1]["name"]
        print(run_text(conn, name, what) or f"No {what} for run {name}.")
    elif what == "export" and len(sys.argv) > 2:
        print(export(conn, sys.argv[2]))
    elif what == "verdict" and len(sys.argv) > 4:
        try:
            add_verdict(conn, sys.argv[2], int(sys.argv[3]), sys.argv[4], " ".join(sys.argv[5:]))
            print(f"Saved: answer {sys.argv[3]} of run {sys.argv[2]} is {sys.argv[4]}.")
        except ValueError as e:
            sys.exit(str(e))
    elif what == "verdicts":
        for v in verdicts(conn):
            print(f"{v['date']}  {v['run']} #{v['n']}  {v['verdict']:5}  {v['note'] or ''}  [{(v['question'] or '')[:60]}]")
    else:
        print(__doc__)


if __name__ == "__main__":
    main()
