# Copyright 2026 imtonyhere. Licence: PolyForm Strict 1.0.0 with an extra permission, see LICENSE.md.
"""Tatchan practises while the laptop rests (owner, 2026-10-12). The app starts this (server.py rest_work) when the
whole laptop rests (app/idle.py) and ends it at once when someone is back, so every step is saved as it goes.

--light  the version people download: the learner's own chats' mistakes only (at most 3), each asked again once,
         after the same chat, and judged on the first answer; then rule tests on what still goes wrong.
--full   the owner version: a practice round (questions, a project, an invented one), the chats' mistakes (at most
         10), then rule tests.
Both: the guesses learn first (at most once a day). A rule that tests clearly better switches on by itself
(improve.py --auto: 90% sure it helps, and the standard questions still pass). The error watch then asks a few
standard questions with and without each rule that switched on by itself; a rule that brings more mistakes than it
prevents (95% sure, or still 80% after 48 questions) is switched off, so its mistake type can get a
better rule later.

The app gives its address, access code and data folder (TATCHAN_URL, TATCHAN_CODE, TATCHAN_DATA). By hand, with
Tatchan AI running: python tools/rest_practice.py --light [--minutes 20]
"""
import argparse
import math
import os
import random
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import selftest  # noqa: E402  (talks to the running app)
import improve  # noqa: E402
import guesses  # noqa: E402
import library  # noqa: E402  (selftest put app/ on the path)

server = selftest.server
# The error watch (simulated 2026-10-12: a clearly harmful rule is caught 99.9% of the time, a helpful one wrongly
# switched off 5%, one that changes nothing 22%; such a rule only makes the instructions longer).
WATCH_DECIDE = 12                      # pairs (with and without the rule) before the watch may switch a rule off
WATCH_SURE = 95                        # % sure the rule brings more mistakes: then it is switched off
WATCH_SETTLED = 24                     # pairs after which a rule that does not lean towards harm is left alone
WATCH_MAX = 48                         # pairs after which the watch decides either way:
WATCH_MAX_SURE = 80                    # still this sure it hurts -> off (it has not earned its place)
WATCH_PAIRS = {"light": 4, "full": 8}  # pairs per rule per session
MISTAKES = {"light": 3, "full": 10}    # chat mistakes per session
GROUPS = {"light": 1, "full": 3}       # mistake types the rule tests take on per run


def say(text):
    print(time.strftime("%H:%M ") + text, flush=True)


def fresh_stamp():
    """A new run's name: this minute, unless a run already has it (then the next minute)."""
    names = {r["name"] for r in library.runs(selftest.lib())}
    while (stamp := time.strftime("%Y-%m-%d_%H-%M")) in names:
        time.sleep(5)
    return stamp


def practise_mistakes(limit):
    """The learner's own chats' mistakes, asked again after the same chat; only the first answer counts (no
    correction round), as a mistake is gone only when Tatchan no longer makes it. Returns the run if one went wrong."""
    due = library.chat_mistakes(selftest.lib(), limit=limit)
    if not due:
        say("No chat mistakes to practise.")
        return None
    stamp = fresh_stamp()
    library.start_run(selftest.lib(), stamp)
    results, args = [], argparse.Namespace(think=False)
    for n, item in enumerate(due, 1):
        results.append(selftest.ask_and_check(item, n, 1, args, stamp, history=item["history"], first_try=True))
    library.finish_run(selftest.lib(), stamp, selftest.review_text(stamp, results), selftest.rule_runs())
    right = sum(r["ok"] for r in results)
    say(f"Chat mistakes asked again: {right} of {len(results)} right the first time now.")
    return stamp if right < len(results) else None


def practice_round(minutes):
    """The owner version: one practice round as tools/selftest.py runs it, in a run of its own."""
    before = {r["name"] for r in library.runs(selftest.lib())}
    say(f"A practice round (at most {minutes:.0f} minutes).")
    subprocess.run([sys.executable, os.path.join(HERE, "selftest.py"), "--rounds", "1", "--hours", f"{minutes / 60:.2f}"],
                   check=False)
    new = [r["name"] for r in library.runs(selftest.lib()) if r["name"] not in before and r["answers"]]
    return new[-1] if new else None


def learn_rules(run, until, groups):
    """improve.py on one run: rules are drafted and tested, and switch on by themselves when proven."""
    say(f"Rule tests on {run}.")
    subprocess.run([sys.executable, os.path.join(HERE, "improve.py"), "--run", run, "--auto", "--groups", str(groups),
                    "--until", str(until)], check=False)


def watched():
    return [x for x in server.load_lessons() if x.get("status") == "approved" and isinstance(x.get("watch"), dict)
            and not x["watch"].get("settled")]


def hurts(w):
    """How sure (in %) the watch is that a rule brings more mistakes than it prevents. Each standard question is asked
    with and without the rule; only the questions that passed one way only tell anything (the small brain's answers
    vary by themselves), so this counts those: passed only without it against passed only with it (a sign test,
    exact). With no such questions yet: 50%."""
    b, c = w.get("without_only", 0), w.get("with_only", 0)
    n = b + c + 1
    return round(100 * sum(math.comb(n, j) for j in range(b + 1)) / 2 ** n)


def watch(pairs, until):
    """The error watch: standard questions with and without each rule that switched on by itself."""
    for rule in watched():
        if time.time() > until:
            break
        w = {"with_only": 0, "without_only": 0, **rule["watch"]}
        own = set(rule.get("questions") or [])
        bank = [q for q in improve.BANK.values() if q["q"] not in own]
        random.shuffle(bank)
        for q in bank[:pairs]:
            if time.time() > until:
                break
            with_it = improve.passes(q, [], 1)
            without = improve.passes(q, [], 1, skip_lessons=[rule["id"]])
            w["with"] += with_it
            w["without"] += without
            w["with_only"] += with_it > without
            w["without_only"] += without > with_it
            w["tries"] += 1
        sure = hurts(w)
        off = (w["tries"] >= WATCH_DECIDE and sure >= WATCH_SURE) or (w["tries"] >= WATCH_MAX and sure >= WATCH_MAX_SURE)
        if not off and ((w["tries"] >= WATCH_SETTLED and sure < 50) or w["tries"] >= WATCH_MAX):
            w["settled"] = time.strftime("%Y-%m-%d %H:%M")
        why = (f"error watch: of {w['tries']} standard questions asked both ways, {w['without_only']} passed only without "
               f"it and {w['with_only']} only with it ({sure}% sure it brings more mistakes)") if off else ""

        def change(lessons, rid=rule["id"], w=w, why=why):
            for x in lessons:
                if x["id"] == rid:
                    x["watch"] = w
                    if why:
                        x.update(status="off", decided=time.strftime("%Y-%m-%d %H:%M"), off_why=why)
        server.update_lessons(change)
        say(f"Error watch, rule {rule['id']}: {w['tries']} questions both ways, passed only without it "
            f"{w['without_only']}, only with it {w['with_only']} ({sure}% sure it hurts)"
            + (" -> switched off" if off else " -> settled, it does no harm" if w.get("settled") else " -> keeps watching"))


def main():
    ap = argparse.ArgumentParser(description="Practice while the laptop rests (started by the app).")
    how = ap.add_mutually_exclusive_group(required=True)
    how.add_argument("--light", action="store_true", help="the learner's own chats' mistakes only")
    how.add_argument("--full", action="store_true", help="the owner version: a practice round too")
    ap.add_argument("--minutes", type=float, default=0)
    args = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    mode = "full" if args.full else "light"
    minutes = args.minutes or {"light": 20, "full": 60}[mode]
    deadline = time.time() + minutes * 60
    say(f"Practice while the laptop rests ({mode}, about {minutes:.0f} minutes).")

    say("Guesses: " + guesses.learn())
    runs = []
    if mode == "full":
        run = practice_round(minutes / 2)
        if run:
            runs.append(run)
    run = practise_mistakes(MISTAKES[mode])
    if run:
        runs.append(run)
    for run in runs:
        if deadline - time.time() < (10 if mode == "light" else 15) * 60:
            say("Not enough time left for rule tests; they wait for the next session.")
            break
        learn_rules(run, deadline - 60, GROUPS[mode])
    if watched():
        watch(WATCH_PAIRS[mode], deadline + 5 * 60)
    say("Done.")


if __name__ == "__main__":
    main()
