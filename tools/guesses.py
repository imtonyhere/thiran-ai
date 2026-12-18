# Copyright 2026 imtonyhere. Licence: Apache 2.0 with conditions (never sold; changed versions renamed), see LICENSE.md.
"""Thiran AI: better guesses of the learner's next message (owner's wish, 2026-10-11).

After each answer the app guesses what the learner will type next (the grey text in the message box) and keeps each
guess and what became of it in data/guesses.jsonl (server.py GUESS_RESULTS). This tool reads them with the chats they
came from, has Thiran write one short note about how this learner usually continues, and tests it: the same chats are
guessed again with the new note and with the note in use now (or none), and the guess that comes closer to what the
learner really wrote wins. The new note is kept (data/guess_note.json) only when it clearly wins; a note in use that no
longer beats no note at all is dropped. Then the guesses it used are thrown away; only the note and the running totals
stay (owner: "we don't save unwanted things"). It runs quietly before the rule tests (improve.py), at most once a day.

By hand: python tools/guesses.py [--cases 12] [--force]   (Thiran AI must be running)
"""
import argparse
import json
import os
import re
import sys
import time
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import selftest  # noqa: E402  (talks to the running app; nothing is started)

server = selftest.server
MIN_CASES = 8         # fewer guesses with a known next message: nothing to learn yet
MARGIN = 0.05         # how much closer, on average, the new note's guesses must come
WORD = re.compile(r"[a-z0-9']+")
COMMON = {"a", "an", "the", "i", "it", "to", "do", "of", "and", "in", "on", "for", "is", "my", "me", "you", "this",
          "that", "now", "can", "so", "ok", "okay"}


def note_file():
    return os.path.join(server.DATA, "guess_note.json")


def read_guesses():
    try:
        with open(os.path.join(server.DATA, "guesses.jsonl"), encoding="utf-8") as f:
            return [json.loads(x) for x in f if x.strip()]
    except (OSError, ValueError):
        return []


def load_cases(limit, rows=None):
    """The newest guesses whose chat is still on this laptop, each with the chat up to the answer it followed and the
    learner's real next message. Newest first."""
    rows = read_guesses() if rows is None else rows
    cases, chats = [], {}
    for g in reversed(rows):
        if len(cases) >= limit:
            break
        if g["chat"] not in chats:
            try:
                with open(os.path.join(server.DATA, "chats", g["chat"] + ".json"), encoding="utf-8") as f:
                    chats[g["chat"]] = [m for m in json.load(f).get("messages", []) if isinstance(m, dict)]
            except (OSError, ValueError):
                chats[g["chat"]] = []
        msgs = chats[g["chat"]]
        at = next((i for i, m in enumerate(msgs) if m.get("id") == g["after"]), None)
        real = next((m for m in msgs[at + 1:] if m.get("role") == "user" and not m.get("kind")), None) \
            if at is not None else None
        if not real or not str(real.get("text") or "").strip():
            continue
        history = [{"role": m["role"], "text": m.get("text") or ""} for m in msgs[:at + 1]
                   if m.get("role") in ("user", "assistant") and not m.get("error") and m.get("text")]
        cases.append({**g, "history": history, "real": str(real["text"]).strip()})
    return cases


def words(text):
    return {w for w in WORD.findall(str(text).lower()) if w not in COMMON}


def closeness(guess, real):
    """How close a guess came to the real message: 0 (no word in common) to 1 (the same words)."""
    a, b = words(guess), words(real)
    both = len(a & b)
    if not both:
        return 1.0 if not a and not b and guess.strip().lower() == real.strip().lower() else 0.0
    p, r = both / len(a), both / len(b)
    return 2 * p * r / (p + r)


def guess(case, note):
    body = {"messages": case["history"], "level": case.get("level") or "beginner", "setup": "",
            "board": case.get("board") or selftest.BOARD, "area": case.get("area") or "arduino", "about": "",
            "guide": True, "think": False, "try_note": note}
    with selftest.post("/api/predict", body, timeout=120) as r:
        return json.loads(r.read()).get("text", "")


def scores(cases, note):
    out = []
    for c in cases:
        try:
            out.append(closeness(guess(c, note), c["real"]))
        except (OSError, ValueError):
            out.append(0.0)
    return out


def write_note(cases):
    """Thiran describes, in one or two sentences, how this learner usually continues."""
    pairs = "\n".join(f"- Guess: {c['guess']} | Real: {c['real'][:160]}" for c in cases)
    prompt = ("An electronics tutoring app guesses the learner's next message after each answer. Below are its guesses, "
              "each with what the learner really wrote next. In one or two short sentences, describe how this learner "
              "usually continues a chat (what they ask for next, how long their messages are, their wording), so that "
              "the next guesses come closer. Describe habits only: no names, no personal details, no quotes longer "
              "than three words. Reply with only the description.\n\n" + pairs)
    with selftest.post("/api/plain", {"prompt": prompt, "max_tokens": 120}, timeout=300) as r:
        text = json.loads(r.read()).get("text", "")
    text = " ".join(next((p for p in re.split(r"\n\s*\n", text.strip()) if p.strip()), "").split())
    return text.strip(" \"'“”")[:300]


def save(data):
    tmp = note_file() + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    os.replace(tmp, note_file())


def done(result, used, what):
    """Saves the note and the totals, then throws away the guesses this try read (newer ones stay)."""
    save(result)

    def keep(line):
        try:
            return json.loads(line) not in used
        except ValueError:
            return False

    server.rewrite_guesses(lambda lines: [x for x in lines if keep(x)])
    return what


def learn(cases_n=12, force=False):
    """One quiet try: returns what happened in a few words (for tests and by hand), never raises."""
    try:
        try:
            with open(note_file(), encoding="utf-8") as f:
                kept = json.load(f)
        except (OSError, ValueError):
            kept = {}
        today = time.strftime("%Y-%m-%d")
        if kept.get("tried") == today and not force:
            return "already tried today"
        req = urllib.request.Request(selftest.BASE + "/api/status", headers={"X-Access-Code": selftest.CODE})
        with urllib.request.urlopen(req, timeout=10) as r:
            if json.loads(r.read())["engine"]["state"] != "ready":
                return "the AI is not ready"
        rows = read_guesses()
        cases = load_cases(cases_n * 3, rows)
        if len(cases) < MIN_CASES:
            return f"{len(cases)} of {MIN_CASES} guesses needed"
        test = cases[:cases_n]
        # The note is written from older guesses when there are enough, so it is tested on chats it has not seen.
        source = cases[cases_n:] if len(cases) - cases_n >= MIN_CASES else test
        current = str(kept.get("note") or "")
        base = scores(test, current)
        new = write_note(source)
        result = {**kept, "tried": today}
        totals = dict(kept.get("totals") or {})  # how the guesses did over time: a few numbers, not the guesses
        for g in rows:
            totals[g.get("result", "?")] = totals.get(g.get("result", "?"), 0) + 1
        result["totals"] = totals
        if new and new != current:
            with_new = scores(test, new)
            wins = sum(w > b + 1e-9 for w, b in zip(with_new, base))
            losses = sum(b > w + 1e-9 for w, b in zip(with_new, base))
            mean_new, mean_base = sum(with_new) / len(test), sum(base) / len(test)
            better = mean_new >= mean_base + MARGIN and wins > losses
            result["last_try"] = {"note": new, "with": round(mean_new, 3), "without": round(mean_base, 3),
                                  "wins": wins, "losses": losses, "cases": len(test), "date": today, "kept": better}
            if better:
                result.update(note=new, since=today, tested=result["last_try"])
                return done(result, rows, f"new note kept ({mean_base:.2f} -> {mean_new:.2f})")
        if current:  # the note in use must still beat no note at all
            none = scores(test, "")
            if sum(none) >= sum(base):
                result.update(note="", dropped=current, dropped_on=today)
                return done(result, rows, "note in use no longer helped: dropped")
        return done(result, rows, "no better note")
    except Exception as e:  # noqa: BLE001  quiet by design: a failed try changes nothing
        return f"failed: {e}"


def main():
    ap = argparse.ArgumentParser(description="Learn a note that makes the next-message guesses better.")
    ap.add_argument("--cases", type=int, default=12)
    ap.add_argument("--force", action="store_true", help="try again even if it already tried today")
    args = ap.parse_args()
    print(learn(args.cases, args.force))


if __name__ == "__main__":
    main()
