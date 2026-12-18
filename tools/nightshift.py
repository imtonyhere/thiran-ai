# Copyright 2026 imtonyhere. Licence: Apache 2.0 with conditions (never sold; changed versions renamed), see LICENSE.md.
"""Thiran AI night shift: practice and self-improve for some hours without anyone watching, then optionally
hibernate or shut down the laptop.

The time is split into cycles of about 2 hours: first practice questions (the trainer, selftest.py), then rule
tests on that cycle's mistakes (the self-improve step, improve.py). Stopping early therefore still leaves tested
rules. Proven rules wait behind the Improve Thiran button; nothing changes in Thiran until someone approves them.
While it runs, the laptop is kept awake (like a video player does); this ends by itself when the night shift ends.

Started from the app (Improve Thiran > Night shift), or by hand: python tools/nightshift.py --hours 6. Thiran AI must be running.
Options: --hours H     how long (default 7)
         --after WHAT  none, hibernate or shutdown (default none); there is always a 2-minute chance to cancel
         --dry-run     only print the timetable
"""
import argparse
import ctypes
import datetime
import json
import os
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATUS = os.path.join(ROOT, "data", "nightshift.json")
CYCLE_HOURS = 2.0           # one cycle: practice, then rule tests
RULES_SHARE = 0.25          # part of each cycle for rule tests (each mistake type takes up to about 18 minutes)
MIN_RULES_MINUTES = 20
AFTER = {"none": "Do nothing", "hibernate": "Hibernate the laptop", "shutdown": "Shut down the laptop"}


def plan(hours, start=None):
    """The timetable: a list of (what, start, end) with what = "practice" or "rules"."""
    start = start or datetime.datetime.now()
    hours = max(0.5, min(24.0, float(hours)))
    cycles = max(1, round(hours / CYCLE_HOURS))
    length = hours * 60 / cycles  # minutes per cycle
    rules = min(length / 2, max(MIN_RULES_MINUTES, length * RULES_SHARE))
    rows, t = [], start
    for _ in range(cycles):
        for what, minutes in (("practice", length - rules), ("rules", rules)):
            end = t + datetime.timedelta(minutes=minutes)
            rows.append((what, t, end))
            t = end
    return rows


def write_status(**changes):
    try:
        with open(STATUS, encoding="utf-8") as f:
            status = json.load(f)
    except (OSError, ValueError):
        status = {}
    status.update(changes)
    tmp = STATUS + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(status, f, ensure_ascii=False, indent=1)
    os.replace(tmp, STATUS)


def keep_awake():
    """Ask Windows not to sleep while this program runs (ES_CONTINUOUS | ES_SYSTEM_REQUIRED). No setting changes:
    the request ends when the program ends. The screen may still switch off."""
    if os.name == "nt":
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000000 | 0x00000001)


def main():
    ap = argparse.ArgumentParser(description="Let Thiran practise and improve for some hours.")
    ap.add_argument("--hours", type=float, default=7)
    ap.add_argument("--after", choices=list(AFTER), default="none")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    rows = plan(args.hours)
    for what, a, b in rows:
        print(f"{a:%H:%M} - {b:%H:%M}  {'practice questions' if what == 'practice' else 'test new rules'}")
    print(f"{rows[-1][2]:%H:%M}  then: {AFTER[args.after]}\n", flush=True)
    if args.dry_run:
        return

    py, tools = sys.executable, os.path.join(ROOT, "tools")
    write_status(pid=os.getpid(), state="running", hours=args.hours, after=args.after, started=time.time(),
                 plan=[[w, a.timestamp(), b.timestamp()] for w, a, b in rows], step=0, finished=None)
    keep_awake()
    first = True
    for step, (what, a, b) in enumerate(rows):
        left = (b - datetime.datetime.now()).total_seconds()
        if left < 300:
            continue  # behind schedule: skip a step that would be too short to be useful
        write_status(step=step)
        print(f"\n===== {datetime.datetime.now():%H:%M} {'Practice questions' if what == 'practice' else 'Testing new rules'} "
              f"until {b:%H:%M} =====\n", flush=True)
        if what == "practice":
            # The fixed bank questions only in the first cycle; after that only fresh questions Thiran writes.
            cmd = [py, os.path.join(tools, "selftest.py"), "--rounds", "1000", "--hours", f"{left / 3600:.2f}",
                   "--generate", "15"] + ([] if first else ["--no-bank"])
            first = False
        else:
            # A full rule test takes about 10 minutes, so no new mistake type starts in the step's last 10 minutes.
            cmd = [py, os.path.join(tools, "improve.py"), "--groups", "6", "--no-ask", "--until", str(b.timestamp() - 600)]
        # Each step ends on time: whatever still runs 2 minutes after its end is stopped (finished work is kept).
        try:
            subprocess.run(cmd, cwd=ROOT, timeout=max(60.0, (b - datetime.datetime.now()).total_seconds()) + 120)
        except subprocess.TimeoutExpired:
            print(f"\n{datetime.datetime.now():%H:%M} This step ran past its time and was stopped.", flush=True)
    write_status(state="done", finished=time.time())
    print("\nNight shift finished. Proven rules wait in Thiran AI behind the Improve Thiran button.", flush=True)

    if args.after != "none":
        print(f"{AFTER[args.after]} in 2 minutes. To cancel, press Stop in Thiran AI (Improve Thiran, live log).", flush=True)
        time.sleep(120)
        if args.after == "hibernate":
            # Fails harmlessly if hibernation is switched off on this laptop; nothing is changed to allow it.
            subprocess.run(["shutdown", "/h"])
        else:
            subprocess.run(["shutdown", "/s", "/t", "0"])


if __name__ == "__main__":
    main()
