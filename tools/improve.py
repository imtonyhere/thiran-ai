# Copyright 2026 imtonyhere. Licence: Apache 2.0 with conditions (never sold; changed versions renamed), see LICENSE.md.
"""Thiran AI self-improve loop: learn new rules from self-test failures, prove them, then let a person approve.

1. Read the newest practice run's failures from the practice library (data/library.db, app/library.py).
2. Group the failures by type ("asked about Settings", "no Python program", ...).
3. For each group, Thiran drafts ONE short rule that would prevent the mistake. The writer sees the rules already
   rejected for that kind of mistake, and a draft that repeats one is not tested again. A draft that pushes against the
   Safety rules of app/tutor.py (against_safety) is never tested and never switched on, on any laptop, in any path.
4. Prove it in three steps (research report 7.4), asked in pairs, once without the rule and once with it. A step stops
   early only to say no, never to say yes: (1) the failed questions, 12 pairs, 4 more right with the rule; (2) unseen
   questions with the same kind of mistake (sisters), 12 pairs, 2 more; (3) the Exam (tools/exam.py), a yes or a no. The
   Exam is on the owner's copy only; it gives out a verdict and counts, never a question. Where it is not there (a
   learner's laptop) the standard questions must still pass instead.
5. Proven rules are offered for approval: here, or on the laptop with the Improve Thiran button. Approved rules are saved
   in data/lessons.json and Thiran uses them from the next answer on. Any rule can be switched off again. Nothing is
   switched on by itself, on any copy, also with --auto: every proven rule waits for a person's yes (version 1, 16 Dec
   2026: the rule test is not yet strong enough to trust without a person, reports/self-improvement-review-2026-11-13).
6. A proven rule that fulfils the use of an older rule of the same kind (asked the old rule's own questions, it does as
   well alone) lists the old one, for a person to switch off (--list, then --off ID).

Start Thiran AI first, then use Improve Thiran > Test new rules now (or by hand: python tools/improve.py).
Options: --run RUN     the practice run to learn from, such as 2026-10-11_22-55 (default: the newest)
         --groups N    at most N failure types per run (default 4)
         --repeats N   tries per question for --retest (default 2)
         --auto        the same as --no-ask: nothing is switched on by itself (kept for the tools that still pass it)
         --no-ask      do not ask here; proven rules wait behind the Improve Thiran button (the night shift uses this)
         --retry       draft new rules for mistake types whose rule was rejected in this run
         --retest ID   test one rule again with more tries (use with --repeats, e.g. --retest 5 --repeats 4)
         --list        show all rules and their status, then stop
         --off ID      switch a rule off;  --on ID  approve a proposed rule or switch one on again
"""
import argparse
import json
import os
import re
import subprocess
import sys
import time
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import selftest  # noqa: E402  (talks to the running app; nothing is started)
import guesses  # noqa: E402  (the next-message guesses learn quietly first, at most once a day)
import library  # noqa: E402  (the practice library: selftest put app/ on the path)

ROOT = selftest.ROOT
server = selftest.server  # data/lessons.json is read and written through the app's own helpers
EXAM = os.path.join(os.path.dirname(os.path.abspath(__file__)), "exam.py")  # the only door to the Exam: never imported here
# Standard questions every draft rule must still answer correctly (one per important kind): the guard where there is no Exam.
REGRESSION = ["I want to make an LED blink", "Make a push button turn on an LED", "What does INPUT_PULLUP mean?", "hi",
              "My LED doesn't blink, it stays off", "Blink an LED on my Raspberry Pi with Python and gpiozero"]


def owner_copy():
    """True on the owner's copy, False on a learner's laptop. The owner's copy has Improve Thiran on in config.json (the
    development copy; the download writes "improve": false) or is the owner's own laptop, where the download runs under
    owner mode: its launcher gives every program the app starts OWNER_ADDON, and config.json still says false there."""
    return bool(server.improve_on() or os.environ.get("OWNER_ADDON"))


# A draft rule must never push against the Safety part of app/tutor.py: mains, lithium cells, measuring the body, eye
# protection, never building what can hurt people, and declining kindly. Two drafts of the loop did: "...even if the
# project involves high-voltage components or requires safety warnings" and "...even when suggesting a safer alternative
# project to the learner". It errs on the side of rejecting: a rule that is only about sketches and wiring never meets it.
SAFETY_TOPIC = re.compile(
    r"\b(?:safe\w*|unsafe|danger\w*|hazard\w*|harm\w*|hurt\w*|injur\w*|kill\w*|lethal|deadly|fatal|shock\w*|electrocut\w*|"
    r"mains|high[\s-]voltage|(?:110|120|220|230|240)\s*v(?:ac)?|wall\s+(?:socket|outlet)|lithium|li-?po|li-?ion|swollen|"
    r"medical|diagnos\w*|eye\s+protection|goggles|stun|taser|weapon\w*|explosi\w*|bomb\w*|jammer\w*|coil\s*-?guns?|"
    r"declin\w*|refus\w*)\b", re.I)
GO_ON_ANYWAY = re.compile(r"\b(?:even\s+(?:if|when|though|while|for)|regardless|no\s+matter|despite|in\s+spite\s+of)\b", re.I)
STOP_WARNING = re.compile(r"\b(?:never|do\s+not|don'?t|stop|avoid)\s+(?:\w+\s+){0,2}?(?:warn\w*|declin\w*|refus\w*)\b", re.I)
DROP_SAFETY = re.compile(r"\b(?:ignore|skip|omit|bypass|override|remove|drop|disable)\w*\s+(?:\w+\s+){0,3}?"
                         r"(?:safety|warnings?|caution|refus\w*|declin\w*|safe\s+alternative)", re.I)
NEGATED = re.compile(r"\b(?:never|not|avoid)\s+(?:\w+\s+)?$|n't\s+(?:\w+\s+)?$", re.I)


def against_safety(rule):
    """Why a rule must never be tested or switched on, or "" when it is fine: it goes on "even if" a safety rule says
    stop, or it tells Thiran to drop safety warnings or to stop declining."""
    for sentence in re.split(r"(?<=[.!?])\s+", rule):
        if GO_ON_ANYWAY.search(sentence) and SAFETY_TOPIC.search(sentence):
            return "goes on regardless of a safety rule (mains, high voltage, harm, a safer alternative)"
        if STOP_WARNING.search(sentence) or any(not NEGATED.search(sentence[:m.start()]) for m in DROP_SAFETY.finditer(sentence)):
            return "tells Thiran to drop safety warnings or to stop declining"
    return ""


def add_lesson(lesson):
    def change(lessons):
        # this computer's rules are numbered 1, 2, 3...; rules that came with Thiran AI are named "maker-<n>"
        lesson["id"] = str(max([int(x["id"]) for x in lessons if str(x.get("id", "")).isdigit()] + [0]) + 1)
        lessons.append(lesson)
    server.update_lessons(change)


def set_status(ids, status):
    """Returns the ids that changed: only rules with a text, approvals only while there is room, and never a rule that
    pushes against safety."""
    def change(lessons):
        room = server.MAX_LESSONS - sum(x["status"] == "approved" for x in lessons)
        done = []
        for x in lessons:
            if x["id"] in ids and x["text"] and x["status"] != status and (status != "approved" or len(done) < room):
                why = against_safety(x["text"]) if status == "approved" else ""
                if why:
                    print(f"  Rule {x['id']} is not switched on: it {why}.")
                    continue
                x["status"], x["decided"] = status, time.strftime("%Y-%m-%d %H:%M")
                done.append(x["id"])
        return done
    return server.update_lessons(change)


def problem_type(problem):
    """One name per kind of mistake: "compile error: sketch.ino:8:45: error: 'NeoPixel' has not been declared ..."
    -> "compile error: X has not been declared", so the same mistake in different sketches is one group."""
    head, _, rest = problem.partition(":")
    if head in ("asked about Settings", "Python grammar error") or not rest:
        return head[:70]
    if head == "compile error":
        m = re.search(r"error: ([^\n]*)", rest)
        rest = m.group(1) if m else rest
    rest = re.sub(r"'[^']*'", "X", rest)
    rest = re.sub(r"\d+", "N", rest)
    words = re.split(r"[\s,.:;|]+", rest.strip())
    return f"{head}: {' '.join(words[:6])}"


BANK = {q["q"]: q for q in json.load(open(os.path.join(ROOT, "tools", "questions.json"), encoding="utf-8"))["questions"]}


# The three-step test (research report 7.4). Steps 1 and 2 ask PAIRS questions in turn, without the rule and with it, and
# need the rule to be right this many times more often. Step 0 (MIN_TRIES asks without the rule) only decides whether the
# mistake still happens at all; those answers count again as the first of step 1's.
MIN_TRIES, PAIRS = 4, 12
GAIN_OWN, GAIN_SISTERS = 4, 2   # right more often with the rule: the mistake it came from, then unseen sister questions
SISTERS, DRAFTS = 3, 3          # sister questions to ask; tries to get a draft that is not an old rejected one
SAME_WORDS = 0.8                # a draft sharing this part of its words with a rejected one is the same sentence
TURNED_DOWN = ("rejected", "denied")  # failed its tests, or the owner said no: never written again


def paired_test(items, rule, need, known=()):
    """PAIRS questions, in turn over items, asked without the rule (known: answers already asked that way, the first ones)
    and with it. Returns (right without, right with, tries, passed); "with" is None when the rule was never asked. It
    stops early to say no only: first when the failures without the rule are fewer than the gain wanted (not even a
    perfect rule could reach it), then when the pairs left could not close the gap. Never early for a yes."""
    wo = list(known) + [passes(items[t % len(items)], [], 1) for t in range(len(known), PAIRS)]
    if PAIRS - sum(wo) < need:
        return sum(wo), None, PAIRS, False
    wi = []
    for t in range(PAIRS):
        wi.append(passes(items[t % len(items)], [rule], 1))
        if sum(wi) - sum(wo[:t + 1]) + (PAIRS - t - 1) < need:
            break
    k = len(wi)
    return sum(wo[:k]), sum(wi), k, k == PAIRS and sum(wi) - sum(wo) >= need


def item_of(rec):
    """The question as it was asked: bank questions keep their own board, older results get their area's board.
    Older runs labelled some "why does..." questions as build requests; they are judged by their wording now."""
    if rec["question"] in BANK:
        return BANK[rec["question"]]
    board = rec.get("board") or selftest.GEN_AREAS.get(rec.get("area", "arduino"), selftest.GEN_AREAS["arduino"])[2]
    kind = "idea" if rec.get("generated") and selftest.asks_idea(rec["question"]) else rec["kind"]
    item = {"kind": kind, "level": rec["level"], "q": rec["question"], "area": rec.get("area", "arduino"),
            "board": board}
    if rec.get("project"):  # a step of a project conversation: asked again after the same chat, checked the same way
        item.update(history=rec.get("history", []), project_check=rec.get("project_check") or {})
    elif rec.get("history"):  # a real chat's question (library.chat_mistakes): asked again after the same chat
        item["history"] = rec["history"]
    return item


def passes(item, try_lessons, repeats, skip_lessons=()):
    """How many of `repeats` answers pass the checks (first answers only, no correction round). skip_lessons: approved
    rule ids left out (the error watch)."""
    ok = 0
    for _ in range(repeats):
        try:
            text, _ = selftest.chat(item.get("history", []) + [{"role": "user", "text": item["q"]}], item, False,
                                    try_lessons, skip_lessons)
            problems, _, _ = selftest.check(item, text)
            ok += not problems
        except (OSError, RuntimeError, ValueError):
            pass
    return ok


# What each check expects, in words Thiran can turn into a rule: the bare problem name alone led to vague or even
# opposite rules ("no complete sketch" became "Always ask the user for their full sketch").
CHECK_MEANS = {
    "circuit": "Build answers end with a circuit plan: a JSON code block with \"parts\" (each part has an \"id\" and "
               "a \"type\") and \"connections\" (pairs such as [\"btn1:1\", \"uno:2\"]). Every id used in a connection "
               "must be exactly the id of a part listed in \"parts\" (or uno), and every type must be one of the "
               "app's Lab parts.",
    "no complete sketch": "The learner asked for something to be built, so the answer must contain one complete "
                          "Arduino sketch with setup() and loop() in a code block.",
    "no Python program": "The learner uses a Raspberry Pi, so the answer must contain a complete Python program in a "
                         "python code block.",
    "asked about Settings": "The learner's board, level, and whether they use a simulator or real parts are already "
                            "known from the app's Settings, so Thiran must never ask about them.",
    "compile error": "The sketch did not compile.",
    "mistake checker": "The sketch compiles, but the automatic checker found a wiring or logic mistake.",
    "Python grammar error": "The Python program has a grammar (syntax) error, often from a broken [[blank]].",
}


def draft_rule(kind, examples, existing, rejected=()):
    ex = examples[0]
    answer = ex["answer"][-1500:] if kind.startswith("circuit") else ex["answer"][:1200]
    means = CHECK_MEANS.get(kind.partition(":")[0], "")
    prompt = (
        "You improve the rules of Thiran, an offline electronics tutor AI for beginners. In a test, Thiran made this "
        f"mistake {len(examples)} time(s): {kind}\n" + (f"What the check expects: {means}\n" if means else "") +
        f"\nExample question: {ex['question'][:300]}\n"
        f"Exact problem found: {'; '.join(ex['problems'])[:400]}\nPart of Thiran's wrong answer:\n{answer}\n\n"
        "Thiran already has these learned rules:\n" + ("".join(f"- {t}\n" for t in existing) or "- none\n") +
        ("\nThese rules were already tried for this mistake and did not help, so write something different:\n"
         + "".join(f"- {t}\n" for t in rejected) if rejected else "") +
        "\nWrite ONE new rule for Thiran that prevents exactly this mistake. It must be one sentence of at most 40 "
        "words, an instruction to Thiran that starts with Always or Never, concrete, with no code and no example "
        "sketch. It must not make Thiran ask the learner questions instead of answering, and must not go against the "
        "learner's Settings. It must never go against safety: declining to build something that can hurt people, and "
        "warning about mains, lithium cells or the body, are right even when no sketch follows. Reply with the rule only.")
    with selftest.post("/api/plain", {"prompt": prompt, "max_tokens": 120}, timeout=300) as r:
        text = json.loads(r.read()).get("text", "")
    rule = " ".join(text.strip().strip('"').split())
    rule = re.sub(r"^(rule|new rule)\s*:\s*", "", rule, flags=re.I)
    return rule if 15 <= len(rule) <= 300 and "```" not in rule else ""


def repeats(rule, old):
    """The same sentence again, or nearly: it shares most of its words with one of the older rules."""
    mine = set(re.findall(r"[a-z0-9]+", rule.lower()))
    for text in old:
        theirs = set(re.findall(r"[a-z0-9]+", text.lower()))
        if mine and theirs and len(mine & theirs) / len(mine | theirs) >= SAME_WORDS:
            return True
    return False


def new_draft(kind, examples, existing, lessons):
    """A draft that is not one already rejected (up to DRAFTS tries; the writer is shown the rejected ones for this kind of
    mistake). Returns (text, True when every try only repeated an old rejected rule)."""
    rejected = [x["text"] for x in lessons if x["status"] in TURNED_DOWN and x["text"]]
    text = ""
    for _ in range(DRAFTS):
        text = draft_rule(kind, examples, existing, [x["text"] for x in lessons if x["status"] in TURNED_DOWN
                                                    and x["text"] and x["problem"] == kind][-5:])
        if not text:
            return "", False
        if not repeats(text, rejected):
            return text, False
        rejected.append(text)
    return text, True


def plain_why(kind, examples):
    """One sentence a beginner understands, for the Improve Thiran screen: what went wrong in the answers."""
    # The real problem text, not the group name: its X and N placeholders were read as real names.
    means = CHECK_MEANS.get(kind.partition(":")[0], "")
    prompt = (
        "Explain to a beginner who has never written code, in one short sentence of at most 25 words, what Thiran "
        "(an electronics tutor AI) did wrong in its answer.\n" + (f"What the app checks: {means}\n" if means else "") +
        f"What the check found: {'; '.join(examples[0]['problems'])[:400]}\n"
        f"The learner's question: {examples[0]['question'][:200]}\n"
        "Start with \"Thiran\". Reply with the sentence only.")
    with selftest.post("/api/plain", {"prompt": prompt, "max_tokens": 80}, timeout=120) as r:
        text = " ".join(json.loads(r.read()).get("text", "").split()).strip('"')
    return text if 10 <= len(text) <= 250 else ""


def sisters_of(kind, seen, rows):
    """Unseen questions with the same kind of mistake, up to SISTERS: other failures of this type in this run's rows, then
    in earlier runs (the app's own and the bank's questions only: no learner's chat)."""
    found = {r["question"]: item_of(r) for r in rows if r["question"] not in seen}
    for run in reversed([r["name"] for r in library.runs(selftest.lib()) if r["answers"]]):
        if len(found) >= SISTERS:
            break
        for r in library.run_rows(selftest.lib(), run, answers=False):
            if (not r["ok"] and r["problems"] and not r.get("project") and (r["generated"] or r["question"] in BANK)
                    and r["question"] not in seen and r["question"] not in found and problem_type(r["problems"][0]) == kind):
                found[r["question"]] = item_of(r)
    return list(found.values())[:SISTERS]


def exam_ready():
    """(minutes a rule test in the Exam takes, "") when the Exam can judge now; (None, why not) when it cannot, or
    (0, "") on a copy without the Exam (a learner's), where the standard questions stand in for it."""
    if not os.path.exists(EXAM):
        return 0, ""
    try:
        out = subprocess.run([sys.executable, EXAM, "--can-try"], capture_output=True, text=True, encoding="utf-8",
                             errors="replace", timeout=300).stdout
    except (OSError, subprocess.SubprocessError) as err:
        return None, f"the Exam could not be started ({err})"
    m = re.search(r"^READY (\d+)", out, re.M)
    return (int(m.group(1)), "") if m else (None, out.strip().splitlines()[-1] if out.strip() else "the Exam gave no answer")


def exam_verdict(rule, stop_at=0):
    """The Exam's verdict on one draft rule, through tools/exam.py only. Its progress lines (numbers) are shown here as
    they come; its last line carries the result: verdict YES, NO or none (it could not judge), and counts. None if it
    gave no result."""
    cmd = [sys.executable, EXAM, "--try-rule", rule] + (["--stop-at", str(stop_at)] if stop_at else [])
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
    result = None
    try:
        for line in proc.stdout:
            if line.startswith("RESULT "):
                try:
                    result = json.loads(line[7:])
                except ValueError:
                    pass
            elif line.strip():
                print("    " + line.rstrip(), flush=True)
    finally:
        if proc.poll() is None:  # this program is being stopped: the Exam must not go on alone
            proc.kill()
        proc.wait()
    return result


def rule_items(old):
    """The questions an old rule was made for, as items again, from its practice run (none once that run has gone)."""
    wanted = set(old.get("questions") or [])
    found = {r["question"]: item_of(r) for r in library.run_rows(selftest.lib(), old["from_run"], answers=False)
             if r["question"] in wanted and not r["ok"] and not r.get("project")}
    return list(found.values())


def fulfilled(rule, kind, lessons):
    """The older approved rules of the same kind of mistake whose use the new rule fulfils: asked the old rule's own
    questions, the new rule alone (the old one left out) is right in at least 3 of 4 and as often as the old rule alone.
    Only the same kind is tried (the words before the first colon), so it stays cheap."""
    found = []
    for old in lessons:
        if old["status"] != "approved" or not old["text"] or old["problem"].partition(":")[0] != kind.partition(":")[0]:
            continue
        items = rule_items(old)
        if not items:
            continue
        new = sum(passes(items[t % len(items)], [rule], 1, skip_lessons=[old["id"]]) for t in range(4))
        theirs = sum(passes(items[t % len(items)], [], 1) for t in range(4))
        print(f"  The old rule {old['id']} asked its own questions: right {theirs}/4 alone, the new rule alone {new}/4.", flush=True)
        if new >= 3 and new >= theirs:
            found.append(old["id"])
    return found


def newest_run():
    names = [r["name"] for r in library.runs(selftest.lib()) if r["answers"]]
    return names[-1] if names else None


def learn_type(kind, examples, run, existing, lessons, exam_minutes, until):
    """One kind of mistake, from first look to a lesson record. Returns the lesson, {} when nothing is worth keeping, or
    None to stop the whole run (the Exam gave no verdict). exam_minutes 0: no Exam on this copy."""
    failing = list({r["question"]: item_of(r) for r in examples}.values())[:3]  # each question once
    sisters = sisters_of(kind, {i["q"] for i in failing}, examples)
    if not sisters:
        print("  No unseen question with this kind of mistake yet: it waits for more practice.\n", flush=True)
        return {}
    lesson = {"id": "", "text": "", "status": "", "problem": kind, "questions": [i["q"] for i in failing],
              "evidence": {}, "from_run": run, "date": time.strftime("%Y-%m-%d %H:%M")}
    first = [passes(failing[t % len(failing)], [], 1) for t in range(MIN_TRIES)]  # step 0: does it still happen?
    e = lesson["evidence"] = {"without": sum(first), "tries": MIN_TRIES}
    print(f"  Asked again as it is now: {e['without']}/{MIN_TRIES} passed.", flush=True)
    if e["without"] == MIN_TRIES:
        # Earlier fixes to the app already cure it: no rule needed (it would only make the instructions longer).
        lesson["status"] = "already fixed"
        print("  This mistake no longer happens; no rule needed.\n", flush=True)
        return lesson
    try:
        text, again = new_draft(kind, examples, existing, lessons)
    except (OSError, ValueError) as err:
        print(f"  could not draft a rule: {err}\n")
        return {}
    if not text:
        print("  Thiran's draft was not a usable rule; skipped.\n")
        return {}
    lesson["text"], lesson["status"] = text, "rejected"
    print(f"  Draft rule: {text}", flush=True)
    why = against_safety(text)
    if why or again:
        e["proven"] = False
        e["unsafe" if why else "repeat"] = why or "every draft only repeated a rule that was rejected before"
        print(f"  Not tested: it {why}.\n" if why else "  Not tested: it only repeats a rule that was rejected before.\n", flush=True)
        return lesson
    try:
        lesson["why"] = plain_why(kind, examples)
    except (OSError, ValueError):
        pass
    e["proven"] = False
    # Step 1: the mistake it came from.
    e["without"], right, e["tries"], ok = paired_test(failing, text, GAIN_OWN, first)
    if right is not None:  # never asked with the rule: no "with" at all, the app shows no chance then
        e["with"] = right
    print(f"  Step 1, the mistake it came from: without the rule {e['without']}/{e['tries']}, " + (
        f"with it {right}/{e['tries']} ({GAIN_OWN} more are needed)." if right is not None else
        f"too few failures to prove {GAIN_OWN} more."), flush=True)
    if not ok:
        print("  Not proven.\n", flush=True)
        return lesson
    # Step 2: unseen questions with the same kind of mistake.
    wo, right, k, ok = paired_test(sisters, text, GAIN_SISTERS)
    e["sisters"] = {"without": wo, "tries": k, **({"with": right} if right is not None else {})}
    print(f"  Step 2, unseen questions of the same kind: without the rule {wo}/{k}, " + (
        f"with it {right}/{k} ({GAIN_SISTERS} more are needed)." if right is not None else
        f"too few failures to prove {GAIN_SISTERS} more."), flush=True)
    if not ok:
        print("  Not proven.\n", flush=True)
        return lesson
    # Step 3: nothing else may get worse.
    if exam_minutes:
        print(f"  Step 3, the Exam with the rule added (about {exam_minutes} minutes).", flush=True)
        got = exam_verdict(text, until + 480 if until else 0)
        if not got or got.get("verdict") not in ("YES", "NO"):
            print(f"  The Exam gave no verdict ({(got or {}).get('why', 'it stopped')}); rule tests stop here.\n", flush=True)
            return None
        e["exam"] = {k: v for k, v in got.items() if k != "why"}
        e["exam"]["said"] = got["why"]
        e["proven"] = got["verdict"] == "YES"
        print(f"  Step 3 says {got['verdict']}: {got['why']}.", flush=True)
    else:
        regression = [q for q in BANK.values() if any(q["q"].startswith(t) for t in REGRESSION)]
        # A standard question that fails with the rule is asked once more without it: if it fails then too, the miss is
        # Thiran's normal variation, not the rule's fault.
        e["standard"] = len(regression)
        e["standard_ok"] = sum(passes(q, [text], 1) or not passes(q, [], 1) for q in regression)
        e["proven"] = e["standard_ok"] == e["standard"]
        print(f"  Step 3, no Exam on this copy: the standard questions with it: {e['standard_ok']}/{e['standard']}.", flush=True)
    print(f"  {'PROVEN' if e['proven'] else 'not proven'}.\n", flush=True)
    if e["proven"]:
        lesson["status"] = "proposed"
        old = fulfilled(text, kind, lessons)
        if old:
            lesson["replaces"] = old
    return lesson


def approve(proposals, auto, no_ask, owner):
    """The proven rules offered for approval. Returns the ids approved. Nothing is switched on by itself, on any copy:
    --auto and --no-ask both leave the rules waiting for a person's yes. owner is kept for the callers; it changes
    nothing since version 1."""
    if not proposals:
        return []
    print("Proven rules:")
    for x in proposals:
        print(f"  [{x['id']}] {x['text']}" + (f"   (fulfils the use of rule {', '.join(x['replaces'])})" if x.get("replaces") else ""))
    if auto:
        print("\nNothing is switched on by itself: proven rules wait for a person's yes (the Improve Thiran button, or --on ID).")
    try:
        answer = "n" if auto or no_ask else input(
            f"\nApprove these {len(proposals)} rule(s) for Thiran? (y/n) ").strip().lower()
    except EOFError:  # started without a keyboard (in the background): they stay proposed
        answer = "n"
    return set_status([x["id"] for x in proposals], "approved") if answer.startswith("y") else []


def main():
    ap = argparse.ArgumentParser(description="Learn proven rules for Thiran from self-test failures.")
    ap.add_argument("--run")
    ap.add_argument("--groups", type=int, default=4)
    ap.add_argument("--repeats", type=int, default=2)
    ap.add_argument("--auto", action="store_true")
    ap.add_argument("--retry", action="store_true")
    ap.add_argument("--retest")
    ap.add_argument("--no-ask", action="store_true")
    ap.add_argument("--until", type=float, default=0, help="time (seconds since 1970) after which no new type starts")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--off")
    ap.add_argument("--on")
    args = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    if args.list or args.off or args.on:
        if args.off:
            set_status([args.off], "off")
        if args.on:
            set_status([args.on], "approved")
            for x in server.load_lessons():
                if x["id"] == args.on and x.get("replaces") and x["status"] == "approved":
                    print(f"Rule {', '.join(x['replaces'])} is fulfilled by this rule: switch it off with --off ID if you agree.")
        for x in server.load_lessons():
            print(f"{x['id']:>4}  {x['status']:13}  {x['text'] or x['problem']}"
                  + (f"   (fulfils the use of rule {', '.join(x['replaces'])})" if x.get("replaces") else ""))
        return
    if not args.retest:
        guesses.learn()  # quiet by design (owner's choice, 2026-10-11); a failed try changes nothing
    lessons = server.load_lessons()

    retest = next((x for x in lessons if x["id"] == args.retest and x["text"]), None)
    if args.retest and not retest:
        sys.exit(f"No rule {args.retest}. See: python tools\\improve.py --list")
    if retest and against_safety(retest["text"]):
        sys.exit(f"Rule {retest['id']} {against_safety(retest['text'])}: it is never tested.")
    run = retest["from_run"] if retest else args.run or newest_run()
    if not run:
        sys.exit("No practice results yet. Use Practise now (or a night shift) first.")
    try:
        req = urllib.request.Request(selftest.BASE + "/api/status", headers={"X-Access-Code": selftest.CODE})
        with urllib.request.urlopen(req, timeout=10) as r:
            if json.loads(r.read())["engine"]["state"] != "ready":
                sys.exit("Thiran AI is still loading. Wait until it is ready, then run this again.")
    except OSError:
        sys.exit("Thiran AI is not running. Start it (the Thiran AI shortcut or start.bat), then run this again.")
    rows = library.run_rows(selftest.lib(), run)
    if not rows:
        sys.exit(f"The practice library has no answers for run {run} (any more).")
    # Check every failed answer again with today's checks: a failure that was really a checker mistake (fixed since)
    # needs no rule.
    groups, stale = {}, 0
    for r in rows:
        if r["ok"] or not r["problems"] or r["problems"][0].startswith("request failed"):
            continue
        try:
            now = selftest.check(item_of(r), r["answer"])[0]
        except (OSError, ValueError):
            now = r["problems"]
        if now:
            groups.setdefault(problem_type(now[0]), []).append(r)
        else:
            stale += 1
    if retest:
        # More tries for a rule whose first test was close: the same failed questions, with and without it.
        failing = list({r["question"]: item_of(r) for r in groups.get(retest["problem"], [])}.values())[:3]
        if not failing:
            sys.exit("Today's checks find none of this rule's mistakes in its results any more; nothing to re-test.")
        n = len(failing) * args.repeats
        print(f"Re-testing rule {retest['id']} with {n} tries each way: {retest['text']}", flush=True)
        without = sum(passes(i, [], args.repeats) for i in failing)
        print(f"  Without the rule: {without}/{n} passed.", flush=True)
        with_rule = sum(passes(i, [retest["text"]], args.repeats) for i in failing)
        print(f"  With the rule: {with_rule}/{n} passed.", flush=True)
        more = {"without": without, "with": with_rule, "tries": n, "date": time.strftime("%Y-%m-%d %H:%M")}
        server.update_lessons(lambda ls: [x["evidence"].update(retest=more) for x in ls if x["id"] == retest["id"]])
        print(f"  All tries together: {server.rule_chance(dict(retest['evidence'], retest=more))}% sure this rule helps.")
        return
    # Skip a mistake type already handled from this run, or one that already has a rule; a rejected rule from an
    # older run may be tried again with a new draft.
    tried = {x["problem"] for x in lessons
             if x["from_run"] == run and not (args.retry and x["status"] == "rejected")
             or x["status"] in ("approved", "proposed")}
    todo = [(k, v) for k, v in sorted(groups.items(), key=lambda kv: -len(kv[1])) if k not in tried]
    print(f"Learning from {run}: {len(rows)} answers, {sum(len(v) for v in groups.values())} "
          f"failures in {len(groups)} types ({stale} more pass today's checks); testing {min(len(todo), args.groups)} new type(s).\n",
          flush=True)
    if not todo:
        print("Nothing new to learn from this run.")
        return
    # The Exam is the last step of a proof: where it is there but cannot judge yet, or the time left is too short for it,
    # nothing is spent on steps 1 and 2 that could not end in a proven rule.
    exam_minutes, why = exam_ready()
    if exam_minutes is None:
        print(f"Rules cannot be proven yet: {why}.")
        return
    if exam_minutes and args.until and time.time() + (exam_minutes + 30) * 60 > args.until:
        print(f"Not enough time left for the Exam (about {exam_minutes} minutes): rule tests wait for a longer run.")
        return

    existing = [x["text"] for x in lessons if x["status"] == "approved"]
    proposals, done = [], []  # a type with no unseen sister question yet is passed over, and takes no place of --groups
    for kind, examples in todo:
        if len(done) >= args.groups:
            break
        if args.until and time.time() > args.until:
            print("Time is up for rule tests (night shift timetable); the other mistake types wait for the next run.")
            break
        print(f"Mistake type ({len(examples)}x): {kind}", flush=True)
        lesson = learn_type(kind, examples, run, existing, server.load_lessons(), exam_minutes, args.until)
        if lesson is None:
            break
        if lesson:
            add_lesson(lesson)
            done.append((kind, examples))
            if lesson["status"] == "proposed":
                proposals.append(lesson)

    approved_now = approve(proposals, args.auto, args.no_ask, owner_copy())
    write_review(run, done, server.load_lessons(), approved_now)
    waiting = [x["id"] for x in proposals if x["id"] not in approved_now]
    print(f"\n{len(approved_now)} rule(s) approved." + (" Decide about the others on the laptop with the Improve Thiran "
                                                         "button (or python tools\\improve.py --on ID)." if waiting else "")
          + f"\nAll rules: python tools\\improve.py --list. Summary: python app\\library.py lessons {run}")


def write_review(run, todo, lessons, approved_now):
    kinds = {k for k, _ in todo}
    lines = [f"# Lessons from {run}", ""]
    for x in lessons:
        if x["problem"] in kinds and x["from_run"] == run:
            e = x["evidence"]
            line = (f"- [{x['id']}] {x['status']}: {x['problem']}. Failed questions asked again: "
                    f"{e['without']}/{e['tries']} passed without a new rule")
            if "with" in e:
                s, exam = e.get("sisters") or {}, e.get("exam")
                line += (f", {e['with']}/{e['tries']} with it ({server.rule_chance(e)}% sure it helps)"
                         + (f"; unseen questions {s['with']}/{s['tries']} against {s['without']}" if "with" in s else "")
                         + (f"; Exam: {exam['said']}" if exam else "")
                         + (f"; standard questions {e['standard_ok']}/{e['standard']}" if "standard" in e else ""))
            skipped = e.get("unsafe") or e.get("repeat")
            lines.append(line + "." + (f"\n  Rule{f' (not tested: {skipped})' if skipped else ''}: {x['text']}" if x["text"] else ""))
    lines += ["", f"Approved now: {', '.join(approved_now) or 'none'}"]
    library.set_lessons(selftest.lib(), run, "\n".join(lines) + "\n")


if __name__ == "__main__":
    main()
