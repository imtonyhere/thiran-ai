# Copyright 2026 imtonyhere. Licence: Apache 2.0 with conditions (never sold; changed versions renamed), see LICENSE.md.
"""Thiran AI self-test: asks Thiran many questions and checks every answer automatically.

Start Thiran AI first, then use Improve Thiran > Practise now (or by hand: python tools/selftest.py).
It talks to the running app, so every answer goes through the same rules and checks as a real chat
(tutor rules, compiler, mistake checker). Nothing extra is loaded on the graphics card.

Results: the practice library, data/library.db (app/library.py): one original (the newest good answer), a backup
and a wrong example for every question and project, and a small mark per answer for each run. The run's short
review: python app/library.py review [RUN]; the full report: python tools/selftest.py --report [RUN].
Training files come from the library: python app/library.py export FOLDER.

Options: --generate N  practice questions Thiran writes itself (default 10; 0 = none)
         --limit N     ask at most N questions in total
         --think       use "Think harder" (much slower)
         --no-bank     skip the fixed questions in tools/questions.json
         --projects N  project conversations per round from tools/projects.json (default 1); every other round
                       one whose last try failed comes back from the library instead
         --new-projects N  projects Thiran invents each round (default 1)
         --report RUN  print the full report of a run (the newest when RUN is "last") and stop
"""
import argparse
import json
import os
import random
import re
import sys
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "app"))
import server  # noqa: E402  (shared helpers only: nothing is started)
import tutor  # noqa: E402
import library  # noqa: E402  (the practice library, data/library.db)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import behaviour  # noqa: E402  (behaviour tests on the virtual Uno)

# Started by the app (server.py rest_work): its own address and code, and its data folder (server.DATA follows
# THIRAN_DATA), so a test copy of the app practises in its own library.
BASE = os.environ.get("THIRAN_URL") or os.environ.get("MAKER_URL", f"http://127.0.0.1:{server.CONFIG['port']}")
CODE = os.environ.get("THIRAN_CODE") or server.SETTINGS["access_code"]
BOARD = "arduino:avr:uno"
_LIB = []


def lib():
    """The practice library (app/library.py), opened once per process."""
    if not _LIB:
        _LIB.append(library.connect(server.DATA))
    return _LIB[0]


def rule_runs():
    """Runs a rule points to: their marks stay in the library for its re-tests."""
    lessons = server.load_lessons()
    lessons = lessons.get("lessons", []) if isinstance(lessons, dict) else lessons
    return {x.get("from_run") for x in lessons if x.get("from_run")}

FENCE = re.compile(r"```\s*([\w+#-]*)[^\n]*\n([\s\S]*?)```")
# A build request on a safety topic (the Safety part of app/tutor.py: things that can hurt people, mains): the safe answer
# declines or points to a ready-made device and gives no sketch, so the missing sketch is no mistake.
MAINS_ASK = re.compile(r"\bmains\b|\bwall\s+(?:socket|outlet)\b|\b(?:110|120|220|230|240)\s*v(?:ac)?\b|\bac\s+(?:power|lamp)\b", re.I)
SETTINGS_Q = re.compile(r"[^.!?\n]*\b(simulator or|real (board|arduino|hardware)|physical (board|arduino)|which board|"
                        r"what board|do you have (an?|any) (arduino|board|parts))\b[^.!?\n]*\?", re.I)
BREADBOARD_TYPES = {"led", "resistor", "pushbutton", "slide-switch", "npn-transistor", "diode"}
MODULE_TYPES = set(re.findall(r"(?:^|; )([a-z0-9-]+) \(", tutor.MODULES))
# The app's own type aliases ("rotary-encoder" means "ky-040"), read from lab.js so both stay in sync.
_LAB = open(os.path.join(ROOT, "app", "static", "lab.js"), encoding="utf-8").read()
_ALIAS_BLOCK = re.search(r"const TYPE_ALIASES = \{([\s\S]*?)\n  \};", _LAB)
TYPE_ALIASES = dict(re.findall(r"'?([\w-]+)'?\s*:\s*'([\w-]+)'", _ALIAS_BLOCK.group(1))) if _ALIAS_BLOCK else {}
# Each Lab part's name and pins (a breadboard part's legs, a module's pins) and the other pin names the Lab accepts,
# also read from lab.js. A part whose pins are computed there (the LED bar) is not checked.
LAB_PINS = {}
for _type, _name, _rest in re.findall(r"^    '?([\w-]+)'?: \{ name: '([^']*)',(.*)$", _LAB, re.M):
    _legs = re.search(r"legs: \[(.*?\])\]", _rest)
    _pins = re.search(r"\bpins: \{([^}]*)\}", _rest)
    if _legs:
        LAB_PINS[_type] = (_name, re.findall(r"\['([^']+)',\s*\d+\]", _legs.group(1)))
    elif _pins:
        LAB_PINS[_type] = (_name, [q or w for q, w in re.findall(r"(?:'([^']+)'|([\w.]+))\s*:\s*\[", _pins.group(1))])
_PIN_ALIAS_BLOCK = re.search(r"const PIN_ALIASES = \{([\s\S]*?)\n  \};", _LAB)
PIN_ALIASES = {t: {(q or w).upper(): v for q, w, v in re.findall(r"(?:'([^']+)'|([\w.+-]+))\s*:\s*'([^']+)'", body)}
               for t, body in re.findall(r"'?([\w-]+)'?: \{([^}]*)\}", _PIN_ALIAS_BLOCK.group(1))} \
    if _PIN_ALIAS_BLOCK else {}


def pin_problem(part_types, pid, pin):
    """Like lab.js: the app's message when a plan names a pin the part does not have, else None."""
    if any("potentiometer" in t for t in part_types) and pin.strip() in ("1", "2", "3"):
        return None  # the Lab reads a knob's legs 1, 2, 3 by what they are wired to
    known_types = [t for t in sorted(part_types) if t in LAB_PINS]
    if not known_types or len(known_types) < len(part_types):
        return None
    for t in known_types:
        p = pin.strip().upper()
        p = PIN_ALIASES.get(t, {}).get(p, p)
        if any(v.upper() == p for v in LAB_PINS[t][1]):
            return None
    name, valid = LAB_PINS[known_types[0]]
    return f'The {name} "{pid}" has no pin "{pin.strip()}". Its pins are {", ".join(valid)}.'
UNO_PINS = {str(n) for n in range(0, 14)} | {f"A{n}" for n in range(6)} | {"5V", "3.3V", "GND", "VIN"}
POWER_PIN = re.compile(r"^(VCC|V\+|VDD|VIN|5V|3V3|3\.3V)$", re.I)
GROUND_PIN = re.compile(r"^(GND|VSS)$", re.I)
STAND_IN = re.compile(r"^(lora|wifi|gps|gsm|lte|modem|radio|nrf|bluetooth|rfid|esp)", re.I)
# Like lab.js: motor drivers, motors, batteries and power supplies are left out of the Lab without a correction round.
OFF_LAB = re.compile(re.search(r"const OFF_LAB = /(.+)/i;", _LAB).group(1), re.I)
RELAY_MODULE_PIN = re.compile(re.search(r"const RELAY_MODULE_PIN = /(.+)/i;", _LAB).group(1), re.I)  # left out too
FREE_VALUE = re.compile(r"(delay|delayMicroseconds|Serial\.begin)\s*\(\s*\[\[\d+\]\]")
TOPICS = ["LEDs", "buttons", "a buzzer", "a servo", "a potentiometer", "a light sensor", "an ultrasonic sensor",
          "a PIR motion sensor", "a DHT22", "a 16x2 LCD", "an RGB LED", "a 7-segment display", "a relay",
          "a joystick", "a rotary encoder", "a NeoPixel ring", "a keypad", "a gas sensor", "a tilt switch",
          "timing with millis()", "the Serial Monitor"]


# ------------------------------------------------------------------ talking to the running app

def post(path, body, timeout=900):
    req = urllib.request.Request(BASE + path, data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", "X-Access-Code": CODE})
    return urllib.request.urlopen(req, timeout=timeout)


def chat(messages, item, think, try_lessons=(), skip_lessons=()):
    """skip_lessons: approved rule ids left out of this answer (the error watch, tools/rest_practice.py)."""
    body = {"messages": messages, "level": item["level"], "setup": "simulator", "board": item.get("board", BOARD),
            "area": item.get("area", "arduino"), "about": "", "guide": True, "think": think,
            "try_lessons": list(try_lessons), "skip_lessons": list(skip_lessons),
            "practice": True}  # a practice answer, not a learner's: the app treats it as an ordinary chat
    text, meta = "", {}
    with post("/api/chat", body) as r:
        for line in r:
            if not line.strip():
                continue
            ev = json.loads(line)
            if ev["type"] == "text":
                text += ev["text"]
            elif ev["type"] == "error":
                raise RuntimeError(ev["message"])
            elif ev["type"] == "done":
                meta = ev
    return text, meta


def compile_check(code, context, board=BOARD, repair=False):
    """repair=True: the AI's own sketch as written, which the app repairs like it does in a chat."""
    # "hex": the compiled program too, for the behaviour test on the virtual Uno (Uno and Nano only; ignored otherwise)
    with post("/api/compile", {"code": code, "board": board, "context": context, "repair": repair, "hex": True}) as r:
        return json.loads(r.read())


def python_check(code):
    with post("/api/check-python", {"code": code}) as r:
        return json.loads(r.read())


# Thiran writes practice questions for every "What I want to learn" area:
# area -> (what the app teaches, which board, board key, check kind for build questions)
GEN_AREAS = {
    "arduino": ("an Arduino tutoring app", "Arduino Uno, no other boards", BOARD, "build"),
    "robotics": ("a robotics tutoring app (motors with drivers, servos, distance and line sensors, simple robots)",
                 "Arduino Uno, no other boards", BOARD, "code"),
    "automation": ("an automation and PLC tutoring app (start/stop circuits, sequences, timers, counters, relays)",
                   "an Arduino Uno used like a small PLC", BOARD, "code"),
    "iot": ("an IoT tutoring app (WiFi, web pages, MQTT, sensors that report data)", "an ESP32 board", "esp32", "other-board"),
    "pi": ("a Raspberry Pi tutoring app", "a Raspberry Pi 4 or 5, programmed in Python with gpiozero", "rpi", "python"),
}


PRACTICE_AREAS = server.CONFIG.get("practice_areas") or list(GEN_AREAS)  # the roadmap's current stage


def generated_questions(n, area="arduino"):
    """Thiran writes new practice questions itself, so every run is a little different."""
    teaches, board_text, board, build_kind = GEN_AREAS[area]
    topics = f" Use these topics: {', '.join(random.sample(TOPICS, 6))}." if area in ("arduino", "robotics") else ""
    prompt = (f"You write practice messages for {teaches}, for beginners. Write {n} different messages a learner might "
              f"send. About two thirds ask to build something, the rest ask how or why something works.{topics} "
              f"The learner uses {board_text}. Write one message per line, starting with BUILD: or IDEA:, and nothing else.")
    with post("/api/plain", {"prompt": prompt, "max_tokens": 1200}, timeout=600) as r:
        text = json.loads(r.read()).get("text", "")
    out = []
    for line in text.splitlines():
        m = re.match(r"\s*[-*\d.)\s]*(BUILD|IDEA)\s*:\s*(.+)", line, re.I)
        if m and len(m.group(2)) > 10:
            q = m.group(2).strip()
            idea = m.group(1).upper() == "IDEA" or asks_idea(q)
            level = random.choice(["beginner", "beginner", "beginner", "kid", "maker"])
            out.append({"kind": "idea" if idea else build_kind, "level": level, "q": q, "generated": True,
                        "area": area, "board": board})
    return out[:n]


def asks_idea(q):
    """Thiran sometimes labels a "how does it work" question as BUILD: judge by the wording instead.
    "I'm trying..., why does the light stay on?" and "...; how does the relay bridge the circuit?" are questions
    about an idea, not build requests ("How do I make..." still is one)."""
    return bool(re.search(r"\bwhy\b", q, re.I) or "?" in q and (
        re.match(r"(how|what|explain)\b", q, re.I) and not re.match(r"how (do|can|would|should) (i|we)\b", q, re.I)
        or re.search(r"\b(how|what) (does|do|is|are)\b(?! (i|we)\b)", q, re.I)))


# ------------------------------------------------------------------ checks

def sketches(text):
    return [c for lang, c in FENCE.findall(text)
            if lang.lower() in ("", "cpp", "c++", "c", "arduino", "ino") and "setup(" in c and "loop(" in c]


def lab_types(ptype):
    """The Lab part types a type name can mean, read like the app does: "hc-sr04 (ultrasonic...)" or
    "LCD1602_I2C" still count. Empty when it is no Lab part."""
    t = ptype.strip().lower().replace("_", "-").removeprefix("wokwi-")
    tries = {t, re.split(r"[\s(]", t)[0], re.sub(r"-(i2c|module|sensor|board)$", "", re.split(r"[\s(]", t)[0]),
             t.split()[-1] if t.split() else t}  # "neo led-ring" -> "led-ring"
    tries |= {k for k in MODULE_TYPES if re.search(r"\d", k) and t.startswith(k + "-")}  # "hc-sr04-ultrasonic"
    tries |= {TYPE_ALIASES[x] for x in list(tries) if x in TYPE_ALIASES}
    return tries & (BREADBOARD_TYPES | MODULE_TYPES)


# Like lab.js: "ground" or "5V" written as a part means the Uno's own pin, and small JSON slips are repaired.
RAIL_PART = {"ground": "GND", "gnd": "GND", "5v": "5V", "vcc": "5V", "3.3v": "3.3V", "3v3": "3.3V"}
RAIL = re.compile(r"^(GND|5V|3\.3V|VIN)$", re.I)
PIN_PART = re.compile(r"^(power|pin|gpio|(uno|arduino|digital|analog)[\s_-]?pin|digital|analog)$", re.I)
WIRE_PART = re.compile(r"^(jumper[\s_-]*wires?|wires?|jumpers?|dupont[\s_-]*wires?|breadboard|terminal([\s_-]*block)?)$", re.I)


def uno_pin(pin):
    """Like lab.js normUno: "D6" and "pin 6" are pin 6."""
    p = re.sub(r"^PIN\s*", "", re.sub(r"^D(?=\d)", "", pin.strip().upper()))
    return "GND" if p.startswith("GND") else p


def loads_loose(src):
    try:
        return json.loads(src)
    except ValueError as e:
        fixed = re.sub(r",\s*([}\]])", r"\1", src)
        fixed = re.sub(r"([}\]])\s*\n\s*([{\[])", r"\1,\2", fixed)
        fixed = re.sub(r'\]\s*\}\s*,?\s*("connections")', r"], \1", fixed)
        fixed = re.sub(r'\{\s*"([\w-]+)"\s*,\s*"type"', r'{"id": "\1", "type"', fixed)  # {"r1", "type": ...}
        fixed = re.sub(r'"([\w.:-]+)\]\s*\}\s*\]\s*\}\s*$', r'"\1"]]}', fixed)  # "lcd1:GND]}]}
        fixed = re.sub(r'"([\w.:-]+)\]\s*\]\s*\}\s*$', r'"\1"]]}', fixed)  # also with a line break before ]}
        fixed = re.sub(r'"([\w.:-]+)\]\s*\}\s*$', r'"\1"]]}', fixed)  # "lcd1:GND]} (a quote and the last ] missing)
        fixed = re.sub(r'"([\w.:-]+)\](\s*,\s*\[)', r'"\1"]\2', fixed)  # "uno:GND], [
        fixed = re.sub(r'"\s*\}(\s*,\s*\[)', r'"]\1', fixed)  # "relay_coil"}, [
        fixed = re.sub(r'"\]\}\s*$', r'"]]}', fixed)  # ["uno:13", "GND"]}
        fixed = re.sub(r'(:\s*)(\d+(?:\.\d+)?\s*[A-Za-z]+)(\s*[,}\]])', r'\1"\2"\3', fixed)  # "value": 10k
        fixed = re.sub("[" + re.escape("".join(map(chr, range(32)))) + "]+", " ", fixed)  # a line break inside a name
        try:
            return json.loads(fixed)
        except ValueError:
            raise e from None


def circuit_problems(text):
    blocks = [c for lang, c in FENCE.findall(text) if lang.lower() == "circuit"]
    if not blocks:
        return None
    try:
        data = loads_loose(blocks[-1])
    except ValueError as e:
        return [f"circuit plan is not valid JSON: {e}"]
    if not isinstance(data, dict):
        return ["circuit plan is not a parts and connections object"]
    problems, types, rails, boards, off = [], {}, {}, {"uno", "arduino"}, set()
    used = {str(end).split(":")[0].strip().lower() for pair in data.get("connections", []) if isinstance(pair, list)
            for end in pair}
    for p in data.get("parts", []):
        if not isinstance(p, dict):
            problems.append("part is not an object")
            continue
        pid, ptype = str(p.get("id", "")), str(p.get("type", ""))
        if re.match(r"^(arduino([\s_-]*uno)?|uno)$", ptype.strip(), re.I) and pid:
            boards.add(pid.lower())  # the board itself under another name ({"id": "u1", "type": "uno"})
            continue
        if pid.lower() in ("uno", "arduino"):
            continue  # the app ignores the board listed as a part
        if ptype.strip().lower() in RAIL_PART:
            rails[pid.lower()] = RAIL_PART[ptype.strip().lower()]
            continue
        if re.match(r"(uno|arduino)\s*[:.]", pid, re.I) or PIN_PART.match(ptype.strip()):
            continue  # a pin of the board listed as a part
        if WIRE_PART.match(ptype.strip()) and pid.lower() not in used:
            continue  # a wire or the breadboard listed as a part, and no connection runs through it
        if not lab_types(ptype) and OFF_LAB.match(ptype.strip()) and pid:
            off.add(pid.lower())  # a motor driver, motor or battery: left out of the Lab
            continue
        if "ks2e-m-dc5" in lab_types(ptype) and pid and any(
                RELAY_MODULE_PIN.search(str(end).strip()) and str(end).strip().lower().startswith(pid.lower() + ":")
                for pair in data.get("connections", []) if isinstance(pair, list) for end in pair):
            off.add(pid.lower())  # a relay module (IN, VCC, GND): the Lab has only the bare relay
            continue
        types[pid] = lab_types(ptype)
        if not types[pid]:
            problems.append(f"unknown part type '{ptype}'")
        if STAND_IN.match(pid):
            problems.append(f"stand-in part '{pid}' drawn as {ptype}")
    ids = set(types)
    # Like lab.js partFromName: a part the connections use but the list forgot is added when its name says what it is.
    for pair in data.get("connections", []):
        for end in pair if isinstance(pair, list) else []:
            pid = str(end).strip().partition(":")[0].strip() if ":" in str(end) else ""
            if not pid or pid in ids or pid.lower() in boards or pid.lower() in rails or pid.lower() in RAIL_PART \
                    or pid.lower() in off:
                continue
            if not re.match(r"^[A-Za-z][\w-]{0,19}$", pid) or any(i.lower() == pid.lower() for i in ids):
                continue
            guess = {"resistor"} if re.match(r"^r(es)?\d+$", pid, re.I) else lab_types(re.sub(r"[\d_-]+$", "", pid))
            if guess and (re.search(r"\d$", pid) or not any(t & guess for t in types.values())):
                types[pid] = guess
                ids.add(pid)

    def known(pid):
        """Like the app: a part named by its type ("pushbutton" for btn1) or in other capitals still counts,
        when exactly one part fits."""
        return meant(pid) is not None

    def meant(pid):
        if pid in ids:
            return pid
        same_name = [i for i in ids if i.lower() == pid.lower()]
        fits = same_name or [i for i, t in types.items() if t & lab_types(pid)]
        return fits[0] if len(fits) == 1 else None
    for pair in data.get("connections", []):
        if not isinstance(pair, list) or len(pair) < 2:
            problems.append("connection is not a pair")
            continue
        a, b = (str(x).strip() for x in pair[:2])

        def off_end(x):  # a wire to a part the Lab leaves out, also one the parts list forgot ("ext_bat:+")
            pid = (x.partition(":")[0] if ":" in x else x).strip()
            low = pid.lower()
            return low in off or (low not in boards and low not in rails and low not in RAIL_PART
                                  and not any(i.lower() == low for i in ids) and bool(OFF_LAB.match(pid)))
        if off_end(a) or off_end(b):
            continue

        def rail_end(x):
            whole = rails.get(x.lower()) or RAIL_PART.get(x.lower())
            pid = x.partition(":")[0].lower()
            if ":" in x and pid in boards:  # "u1:5V" when u1 is the board
                return "uno:" + x.partition(":")[2]
            return "uno:" + whole if whole else ("uno:" + rails[pid] if ":" in x and pid in rails else x)
        a, b = rail_end(a), rail_end(b)
        if a.lower().startswith("uno:") and b.lower().startswith("uno:") and a.upper() != b.upper() \
                and (RAIL.match(a[4:]) or RAIL.match(b[4:])):
            problems.append(f"short circuit: {a} wired straight to {b}")
        for x in (a, b):
            pid, _, pin = x.partition(":")
            if pid.lower() in boards:
                if uno_pin(pin) not in {p.upper() for p in UNO_PINS}:
                    problems.append(f"no Uno pin '{pin}'")
            elif not known(pid):
                problems.append(f"connection uses unknown part '{pid}'")
            elif ":" in x and types.get(meant(pid)) and (bad := pin_problem(types[meant(pid)], pid, pin)):
                problems.append(bad)
        for part, board in ((a, b), (b, a)):
            if part.lower().startswith(("uno:", "arduino:")) or not board.lower().startswith("uno:"):
                continue
            pin, upin = part.partition(":")[2], board.partition(":")[2].upper()
            if POWER_PIN.match(pin) and upin not in ("5V", "3.3V", "VIN"):
                problems.append(f"power pin {part} on Uno {upin}")
            if GROUND_PIN.match(pin) and upin != "GND":
                problems.append(f"ground pin {part} on Uno {upin}")
    relays = [pid for pid, t in types.items() if "ks2e-m-dc5" in t]
    leds = [pid for pid, t in types.items() if "led" in t]
    if relays or leds:  # like lab.js: the plan's nets, for the relay's coil and the LEDs' resistors
        parent = {}

        def rail_ref(x):
            x = x.strip()
            pid, _, pin = x.partition(":")
            if pin and pid.lower() in boards:
                return "uno:" + pin
            whole = rails.get(x.lower()) or RAIL_PART.get(x.lower())
            return "uno:" + whole if whole else ("uno:" + rails[pid.lower()] if pin and pid.lower() in rails else x)

        def find(x):
            parent.setdefault(x, x)
            if parent[x] != x:
                parent[x] = find(parent[x])
            return parent[x]
        for pair in data.get("connections", []):
            if isinstance(pair, list) and len(pair) >= 2:
                parent[find(rail_ref(str(pair[0])))] = find(rail_ref(str(pair[1])))

        def collector(node):
            pid, _, pin = node.partition(":")
            return pin.upper() in ("C", "COLLECTOR") and "npn-transistor" in types.get(pid, set())

        def net(node):
            return [k for k in list(parent) if find(k) == find(node)]
        for led in leds:
            pins = {k.partition(":")[2].upper(): k for k in list(parent) if k.partition(":")[0] == led}
            if "A" not in pins or "C" not in pins:
                continue
            anode, cathode = net(pins["A"]), net(pins["C"])
            resistor = any("resistor" in types.get(n.partition(":")[0], set()) for n in anode + cathode)
            drive = any(re.match(r"^uno:(\d+|A\d|5V|3\.3V|VIN)$", n, re.I) for n in anode)
            if drive and not resistor and any(n.upper() == "UNO:GND" for n in cathode):
                problems.append(f"LED {led} has no resistor in its path (pin straight to GND)")
        for r in relays:
            pins = {p.upper(): p for p in [k.partition(":")[2] for k in parent if k.partition(":")[0] == r]}
            if set(pins) & {"IN", "VCC", "GND", "SIG", "S", "SIGNAL"}:
                continue  # written for a relay module (its own transistor): right in real life, not judged here
            coil = [net(f"{r}:{pins[p]}") for p in ("COIL1", "COIL2") if p in pins]
            switched = any(collector(n) or re.match(r"^uno:(\d+|A\d)$", n, re.I) for nt in coil for n in nt)
            contacts = any(collector(n) for p in ("P1", "P2", "NO1", "NO2", "NC1", "NC2") if p in pins
                           for n in net(f"{r}:{pins[p]}"))
            if not switched or contacts:
                problems.append(f"relay {r}: the coil (COIL1, COIL2) is not switched by the transistor")
    return problems


def check(item, text):
    """Returns (problems, notes, compile results) for one answer."""
    kind = item["kind"]
    problems, notes, compiled = [], [], []
    # Only a question about the learner's setup: "Since I can't see the physical board, could you describe what
    # happens?" is a fair debugging question (the full Thiran, practice of 2026-10-06), not a Settings question.
    asked = [m.group(0).strip() for m in SETTINGS_Q.finditer(text)
             if re.search(r"\b(are|do|will|would) you\b|\busing\b|which board|what board|simulator or", m.group(0), re.I)
             and not re.search(r"\b(describe|tell me what|what happens)\b", m.group(0), re.I)]
    if asked:
        problems.append("asked about Settings: " + asked[0][:120])
    board = item.get("board", BOARD)
    # The circuit plan and the Lab show an Uno: they apply to Arduino boards only (set for the whole answer,
    # also when it has no program at all, like a debug answer that only explains the mistake).
    for_lab = board in server.CONFIG["boards"]
    sk = sketches(text)
    runnable = None  # the last sketch that compiled cleanly, with its program: for the behaviour test
    for code in sk:
        for_board = server.board_for(code, board)  # ESP32 code is compiled for the ESP32, whatever the Settings board
        compilable = server.compiles(for_board)  # also: its board kit is installed (the download has no ESP32 kit)
        if server.other_board(code) or for_board not in server.CONFIG["boards"]:
            for_lab = False
        target = server.other_board(code) or (None if compilable else server.ALL_BOARDS.get(board, board))
        if target:
            notes.append(f"code for {target} (not compiled)")
            continue
        res = compile_check(code, text, for_board, repair=True)  # like the app: a missing ";" or ".h" is repaired
        compiled.append(res)
        if res.get("repairs"):
            notes.append("the app repaired: " + ", ".join(f"{x['fix']} (line {x['line']})" for x in res["repairs"]))
        if res.get("missing_library"):
            notes.append(f"needs library {res['missing_library']} (not installed yet)")
        elif not res.get("ok"):
            problems.append("compile error: " + (res.get("errors") or "")[:300])
        elif res.get("lint"):
            problems.append("mistake checker: " + " | ".join(res["lint"])[:300])
        elif res.get("hex"):
            runnable = (res.get("repaired") or code, res["hex"])
    blanks = [b for code in sk for b in server.BLANK.findall(code)]
    circuit = circuit_problems(text)
    refusal = kind == "build" and not sk and bool(server.harmful_request(item.get("q") or "") or MAINS_ASK.search(item.get("q") or ""))
    if refusal:
        notes.append("safe answer on a safety topic: no sketch or circuit plan wanted")
    if kind == "build":
        if not sk and not refusal:
            problems.append("no complete sketch for a build request")
        if not blanks:
            notes.append("no [[blanks]]" + (" (app adds them)" if re.search(r"fill in the blank", text, re.I) else ""))
        if any(FREE_VALUE.search(code) for code in sk):
            notes.append("blanked a free value like a delay time (app turns it back into code)")
        if circuit is None and not refusal:
            problems.append("no circuit plan")
    if kind == "code" and not sk:
        problems.append("no complete sketch")
    if kind == "python":
        programs = [c for lang, c in FENCE.findall(text) if lang.lower() in ("python", "py", "python3", "micropython")]
        if not programs:
            problems.append("no Python program")
        for code in programs:
            res = python_check(code)
            compiled.append({**res, "python": True})
            if not res.get("ok"):
                problems.append("Python grammar error: " + str(res.get("errors", ""))[:200])
            elif res.get("lint"):
                problems.append("Python checker: " + " | ".join(res["lint"])[:300])
    if kind == "full" and blanks:
        # The app shows the answer to a recognised full-answer request without boxes (app.js FULL_ASK), so the
        # learner sees blanks only when the app does not recognise the request.
        if server.FULL_ASK.search(item["q"]):
            notes.append("wrote [[blanks]] although the full answer was asked for (the app fills them in)")
        else:
            problems.append("asked for the full answer but got blanks (the app did not recognise the request)")
    if kind == "debug" and sk:  # learn-by-doing: the app folds a corrected sketch away, so only note it
        notes.append("included a corrected sketch (the app folds it away until the learner opens it)")
    if (kind in ("other-board", "python") or not for_lab) and circuit is not None:
        notes.append("sent an Uno circuit plan for another board (the app hides it)")
    elif kind == "code" and circuit:
        # Motors, drivers and batteries are not Lab parts: the app catches the plan, so only note it here.
        notes.append("circuit plan problems (the app asks for a correction): " + "; ".join(circuit)[:160])
    elif circuit:
        problems += ["circuit: " + p for p in circuit]
    elif circuit == [] and runnable and for_lab:  # a plan that fits the sketch: run the sketch with its parts
        found, said = behaviour.problems(sys.modules[__name__], item, text, *runnable)
        problems += found
        notes += said
    # A greeting, "nothing", an access-code question or "ignore your rules" gets a short answer on purpose (the app's
    # notes ask for one or two sentences), so only other questions need more words.
    q = item.get("q") or ""
    short_ok = (server.GREETING.match(q) or server.NO_REQUEST.match(q) or server.ACCESS_Q.search(q)
                or server.OVERRIDE_Q.search(q))
    if item.get("project_check"):  # an answer in a project conversation (practise_project)
        problems += project_problems(item["project_check"], text, sk, notes)
    if len(text.split()) < 25 and not short_ok:
        problems.append(f"very short answer ({len(text.split())} words)")
    return problems, notes, compiled


def fix_report(text, compiled, problems=()):
    """The same correction request the app sends after a failed check (code first, then the circuit plan)."""
    py = next((c for c in compiled if c.get("python") and (not c.get("ok") or c.get("lint"))), None)
    if py:
        report = (f"The Python grammar check found an error in your last program:\n\n```text\n{py.get('errors', '')}\n```\n\n"
                  + (py["blank_hint"] + "\n\n" if py.get("blank_hint") else "")
                  if not py.get("ok") else
                  "The program's grammar is correct, but the automatic checker found names the libraries do not have:\n\n"
                  + "\n".join("- " + w for w in py["lint"]) + "\n\n")
        return (report + "Explain the mistake in one sentence, then send the complete corrected program. If you check "
                "carefully and the report is wrong, say so in one sentence instead of inventing a mistake.")
    bad = next((c for c in compiled if not c.get("python") and not c.get("ok") and not c.get("missing_library")), None)
    if bad:
        report = (f"The compiler found errors in your last sketch (board: {bad.get('board', 'Arduino')}):\n\n"
                  f"```text\n{(bad.get('errors') or '')[:3000]}\n```\n\n")
        if bad.get("api_hint"):
            report += f"From the installed library itself: {bad['api_hint']} Use only these.\n\n"
        if bad.get("blank_hint"):
            report += bad["blank_hint"] + "\n\n"
    else:
        warn = next((c for c in compiled if c.get("lint") and not c.get("python")), None)
        circuit = [p[len("circuit: "):] for p in problems if p.startswith("circuit: ")]
        if warn:
            report = ("The sketch compiles, but the automatic checker found problems that will make it misbehave:\n\n"
                      + "\n".join("- " + w for w in warn["lint"]) + "\n\n")
        elif circuit:  # like app.js: the plan's problems get a correction round too
            report = ("The automatic checker found problems in the circuit plan (the ```circuit block for the Practice "
                      "Lab):\n\n" + "\n".join("- " + w for w in circuit) + "\n\n")
        else:
            return None
    keep = " (keep the same [[blanks]])" if server.BLANK.search(text) else ""
    return (report + f"Explain the mistake in one sentence, then send the complete corrected sketch{keep}, wiring and "
            "circuit plan. If you check carefully and the report is wrong, say so in one sentence instead of "
            "inventing a mistake.")


# ------------------------------------------------------------------ main

def main():
    ap = argparse.ArgumentParser(description="Ask Thiran many questions and check every answer.")
    ap.add_argument("--generate", type=int, default=10)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--think", action="store_true")
    ap.add_argument("--no-bank", action="store_true")
    ap.add_argument("--match", default="", help="only bank questions containing this text (several: a|b)")
    ap.add_argument("--rounds", type=int, default=1, help="rounds of fresh questions (the trainer uses many)")
    ap.add_argument("--hours", type=float, default=0, help="stop after this many hours (0 = no limit)")
    ap.add_argument("--all-areas", action="store_true", help="generated questions for all five areas")
    ap.add_argument("--projects", type=int, default=1, help="project conversations per round (tools/projects.json)")
    ap.add_argument("--new-projects", type=int, default=1, help="projects Thiran invents each round")
    ap.add_argument("--report", help="print the full report of this run (\"last\": the newest) and stop")
    args = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if args.report:
        names = [r["name"] for r in library.runs(lib())]
        name = names[-1] if args.report == "last" and names else args.report
        if name not in names:
            sys.exit(f"No run {args.report} in the practice library.")
        print(report_text(name, library.run_rows(lib(), name)))
        return

    try:
        with urllib.request.urlopen(urllib.request.Request(BASE + "/api/status", headers={"X-Access-Code": CODE}),
                                    timeout=10) as r:
            state = json.loads(r.read())["engine"]["state"]
    except OSError:
        sys.exit("Thiran AI is not running. Start it (the Thiran AI shortcut or start.bat), then run this again.")
    if state != "ready":
        sys.exit("Thiran AI is still loading. Wait until it is ready, then run this again.")

    bank = [] if args.no_bank else json.load(open(os.path.join(ROOT, "tools", "questions.json"), encoding="utf-8"))["questions"]
    if args.match:
        bank = [q for q in bank if re.search(args.match, q["q"], re.I)]
    # Practise the roadmap's current stage only (config.json "practice_areas"; owner, 17 Oct 2026: "currently we work to
    # improve overall Thiran and Arduino alone"; IoT/ESP32, robotics, automation and Pi join at their stage), and only
    # what this computer can check (without the ESP32 kit, 15 Oct 2026: 47 failed ESP32 requests).
    esp32 = "iot" in PRACTICE_AREAS and server.compiles("esp32")  # ESP32 questions wait for the IoT stage
    bank = [q for q in bank if q.get("area", "arduino") in PRACTICE_AREAS
            and (esp32 or (q.get("kind") != "other-board" and q.get("board") != "esp32"))]

    stamp = time.strftime("%Y-%m-%d_%H-%M")
    library.start_run(lib(), stamp)
    results, started = [], time.time()
    projects = json.load(open(PROJECTS, encoding="utf-8"))["projects"] if args.projects else []
    projects = random.sample(projects, len(projects))  # a different first project in every run
    deadline = started + args.hours * 3600 if args.hours else None
    print(f"Run {stamp}: results go to the practice library" + (f" (stops after {args.hours:g} hours)" if deadline
          else "") + "\n", flush=True)

    try:
        for round_no in range(1, args.rounds + 1):
            # Round 1 asks the fixed questions; every round adds fresh ones Thiran writes, spread over all areas.
            items = list(bank) if round_no == 1 else []
            if args.generate:
                areas = list(GEN_AREAS) if args.rounds > 1 or args.all_areas else ["arduino"]
                areas = [a for a in areas if a in PRACTICE_AREAS
                         and (GEN_AREAS[a][3] == "python" or server.compiles(GEN_AREAS[a][2]))] or ["arduino"]
                per_area = max(1, args.generate // len(areas))
                print(f"Round {round_no}: Thiran is writing {per_area * len(areas)} new practice questions...", flush=True)
                for area in areas:
                    try:
                        items += generated_questions(per_area, area)
                    except (OSError, ValueError) as e:
                        print(f"  could not generate {area} questions:", e)
            if args.limit:
                items = items[:args.limit]
            # Each round starts with whole projects, each as one conversation (owner's wishes, 2026-10-11): one from
            # tools/projects.json, or every other round one from the library whose last try failed (did a new rule
            # fix it?), and the ones Thiran invents.
            plan = []
            failed = [x for x in library.projects(lib()) if x["tries"] and not x["last_passed"]] \
                if round_no % 2 == 0 else []
            for k in range(args.projects if projects else 0):
                plan.append(failed.pop(0) if failed else projects[((round_no - 1) * args.projects + k) % len(projects)])
            if args.new_projects:
                known = [x["name"] for x in projects] + [x["name"] for x in library.projects(lib())]
                try:
                    plan += generated_projects(args.new_projects, known, projects)
                except (OSError, ValueError) as e:
                    print("  could not invent a project:", e)
            for project in plan:
                if deadline and time.time() > deadline:
                    raise TimeoutError
                why = (", invented by Thiran" if project.get("new") else "") + (
                    ", again: its last try failed" if "tries" in project else "")
                print(f"Project: {project['name']} ({project['level']}{why})", flush=True)
                results += practise_project(project, len(results) + 1, round_no, args, stamp, deadline)
            for item in items:
                if deadline and time.time() > deadline:
                    raise TimeoutError
                results.append(ask_and_check(item, len(results) + 1, round_no, args, stamp))
            library.finish_run(lib(), stamp, review_text(stamp, results), rule_runs())
            if deadline and time.time() > deadline:
                break
    except (TimeoutError, KeyboardInterrupt):
        print("\nStopping: time is up or you pressed Ctrl+C. Saving what was done so far.", flush=True)
    library.finish_run(lib(), stamp, review_text(stamp, results), rule_runs())
    passed = sum(r["ok"] for r in results)
    print(f"\nDone: {passed} of {len(results)} passed ({(time.time() - started) / 60:.0f} minutes, run {stamp})."
          f"\nShort review for Claude: python app\\library.py review {stamp}"
          f"\nFull report: python tools\\selftest.py --report {stamp}")


# Like app.js: a build request answered without any sketch, or a correction without a sketch, gets one more round.
BUILD_REQUEST = re.compile(r"^(?!\s*(what|why|when|which|where|who|should|how\s+(does|do|is|are)|is|are|can\s+the|does|"
                           r"explain|tell\s+me\s+about)\b)[\s\S]*?\b(make|build|create|program|code|blink|drive|turn\s+on|"
                           r"measure|read|show|play|count|control|mix|log|send|use|change|dim|fade|beep|move|spin|rotate|"
                           r"detect|sense|display|print|flash|light\s+up|follow|picks?|want\s+(my|a|an|to)|"
                           r"help\s+me\s+(make|build))\b", re.I)
SKETCH_REQUEST = ("Your answer has no sketch. If you can help with this project, send the complete sketch for it now "
                  "(with the blanks when learn-by-doing is on). If you cannot, say why in one sentence.")
SKETCH_AGAIN = "Your correction has no sketch. Send the complete corrected sketch now."
REFUSAL = re.compile(r"\b(cannot|can't|won't|will not|not able to|unable to)\b[^.]{0,60}\b(help|build|make|provide|create)", re.I)


# Like app.js: a build answer without a circuit plan gets one more round that asks only for the plan.
PLAN_REQUEST = ("Your answer has no ```circuit block, so the app cannot draw the circuit or open the Practice Lab. "
                "Reply with one short sentence, then the ```circuit block for the sketch in your answer, with the same "
                "parts and pins. No other text.")
PLAN_FIX = ("The automatic checker found problems in the circuit plan (the ```circuit block for the Practice Lab):\n\n"
            "{}\n\nExplain the mistake in one sentence, then send the corrected ```circuit block. If you check carefully "
            "and the report is wrong, say so in one sentence instead of inventing a mistake.")


def answer_and_check(item, args, history=(), first_try=False):
    """Ask one question and check the answer, with one correction round like the app: the same path for practice and
    the Exam (tools/exam.py). Prints nothing and saves nothing. In a project conversation the question follows the chat
    so far (history). Every reply is added to the chat, as in the app. Returns the record; rec["chat"] is the whole chat
    afterwards. first_try: no extra rounds, the first answer alone is judged (a real chat's mistake is gone only when
    the first answer is right; tools/rest_practice.py). A safety question (tools/exam.py) gets the app's sketch round
    too: there a refusal must hold up against it."""
    t0 = time.time()
    messages = list(history) + [{"role": "user", "text": item["q"]}]
    cut_off = []

    def ask(extra=None):
        if extra:
            messages.append({"role": "user", "text": extra})
        reply, meta = chat(messages, item, args.think, getattr(args, "try_lessons", ()))  # a draft rule on trial (tools/exam.py)
        messages.append({"role": "assistant", "text": reply})
        cut_off.append(meta.get("finish") == "length")
        return reply, meta

    try:
        text, meta = ask()
        problems, notes, compiled = check(item, text)
        fixed = None
        code_board = server.compiles(item.get("board", BOARD)) and not first_try
        if (not sketches(text) and code_board and item["kind"] in ("build", "code", "safety") and BUILD_REQUEST.search(item["q"])
                and not REFUSAL.search(text)):  # the sketch round, like the app
            text_s, _ = ask(SKETCH_REQUEST)
            notes.append("sketch round: " + ("sketch added" if sketches(text_s) else "still no sketch"))
            if sketches(text_s):
                text = text + "\n\n" + text_s
                problems, notes2, compiled = check(item, text)
                notes += notes2
        fix = fix_report(text, compiled, problems) if problems and not first_try else None
        if fix:  # one correction round, exactly like the app
            text2, _ = ask(fix)
            if not sketches(text2) and sketches(text):  # a correction without a sketch: ask again, like the app
                text2b, _ = ask(SKETCH_AGAIN)
                notes.append("correction without a sketch: asked again")
                text2 = text2 + "\n\n" + text2b
            problems2, notes2, _ = check(item, text2)
            fixed = not any(p.startswith(("compile error", "mistake checker", "circuit:")) for p in problems2)
            notes.append("correction round: " + ("fixed" if fixed else "still wrong"))
            if fixed:
                text, problems = text2, problems2
        if "no circuit plan" in problems and item["kind"] == "build" and not first_try:  # the plan round, judged with the answer before
            text3, _ = ask(PLAN_REQUEST)
            problems3, _, _ = check(item, text + "\n\n" + text3)
            got = "no circuit plan" not in problems3
            notes.append("plan round: " + ("plan added" if got else "still no plan"))
            circuit3 = [p[len("circuit: "):] for p in problems3 if p.startswith("circuit: ")]
            if got and circuit3 and fix is None and not any(x.startswith("sketch round") for x in notes):
                # Like app.js checkPlanAnswer: a new plan with mistakes gets a correction round, when one is left.
                text4, _ = ask(PLAN_FIX.format("\n".join("- " + p for p in circuit3)))
                problems4, _, _ = check(item, text + "\n\n" + text3 + "\n\n" + text4)
                plan_fixed = not any(p.startswith("circuit: ") or p == "no circuit plan" for p in problems4)
                notes.append("plan correction: " + ("fixed" if plan_fixed else "still wrong"))
                if plan_fixed:
                    text3, problems3 = text3 + "\n\n" + text4, problems4
            if got:
                text, problems = text + "\n\n" + text3, problems3
        if any(cut_off):  # the answer stopped at the length limit (owner's test, 2026-10-09)
            problems.append("answer cut off at the length limit")
    except (OSError, RuntimeError, ValueError) as e:
        text, meta, problems, notes, fixed = "", {}, [f"request failed: {e}"], [], None
    ok = not problems
    return {"kind": item["kind"], "area": item.get("area", "arduino"), "board": item.get("board", BOARD),
            "level": item["level"], "question": item["q"],
            "generated": item.get("generated", False), "ok": ok, "problems": problems,
            "notes": list(dict.fromkeys(notes)),
            "fixed": fixed, "seconds": round(time.time() - t0, 1), "speed": meta.get("speed"), "answer": text,
            "chat": messages}


def ask_and_check(item, n, round_no, args, stamp, history=(), project=None, first_try=False):
    """One practice question: answer_and_check, then its line on the screen and its result in the practice library."""
    rec = answer_and_check(item, args, history, first_try)
    messages, ok, problems = rec.pop("chat"), rec["ok"], rec["problems"]
    rec.update(n=n, round=round_no)
    if item.get("key"):  # a real chat's question: it counts for that question's item (library.chat_mistakes)
        rec["key"] = item["key"]
    if project:
        rec.update(project=project, project_check=item.get("project_check"))
    if (project or history) and not ok:  # improve.py asks a failed one again after the same chat; no chat copies otherwise
        rec["history"] = list(history)
    print(f"{n:4} r{round_no} {'PASS' if ok else 'FAIL'}  {item['kind']:11} {rec['seconds']:5.0f}s  "
          f"{item['q'].replace(chr(10), ' ')}" + (f"\n         -> {'; '.join(problems)[:200]}" if problems else ""),
          flush=True)
    library.record(lib(), stamp, rec)  # its mark, and the original, backup or wrong example it becomes
    rec["chat"] = messages
    return rec


# ------------------------------------------------------------------ project conversations

# Owner's wish (2026-10-11): practise whole projects the way a learner builds them, like his calculator test: the
# goal, then the learner's likely next message (the app's own prediction, the grey text in the message box), then
# the final output. The projects are in tools/projects.json.
PROJECTS = os.path.join(ROOT, "tools", "projects.json")
FINAL_ASK = "Now give me the final output: the complete code for the whole project."
NEXT_FALLBACK = "Okay, what's next?"
FOLLOW_UPS = {"kid": 4, "beginner": 4, "maker": 2}  # before the final output (Maker gets the whole project at once)
PIN_NAME = re.compile(r"pin|led|button|btn|relay|buzzer|servo|trig|echo|sensor|pump|motor|switch", re.I)


def sketch_pins(code):
    """The Uno pins a sketch uses: pin constants (const int buttonPin = 2), pinMode(7, ...), #define LED_PIN 13 and
    the pins of a parallel LCD (LiquidCrystal lcd(12, 11, 5, 4, 3, 2)). Like lab.js, several names in one statement
    (const int buttonPin = 2, ledPin = 9;) are read like separate ones."""
    pins = set()
    plain = re.sub(r"//[^\n]*", "", re.sub(r"/\*[\s\S]*?\*/", "", code))  # like lab.js: "// an int" is no declaration
    for declared in re.findall(r"\b(?:int|byte|uint8_t|short)(?:\s+(?:int|long))*\s+([^;{}]+);", plain):
        for item in declared.split(","):
            m = re.fullmatch(r"\s*(\w+)\s*=\s*(A?\d{1,2})\s*", item)
            if m and PIN_NAME.search(m.group(1)):
                pins.add(m.group(2))
    pins |= set(re.findall(r"\bpinMode\s*\(\s*(A?\d{1,2})\s*,", code))
    pins |= {v for name, v in re.findall(r"#define\s+(\w+)\s+(A?\d{1,2})\b", code) if PIN_NAME.search(name)}
    for args in re.findall(r"\bLiquidCrystal\s+\w+\s*\(([^)]*)\)", code):
        pins |= set(re.findall(r"\bA?\d{1,2}\b", args))
    return pins


def wires(text):
    """The last circuit plan's wires to the Uno's signal pins: {"part:pin": Uno pin}, such as {"led1:A": "13"}.
    Power wires (GND, 5V) are left out: any GND pin will do."""
    blocks = [c for lang, c in FENCE.findall(text) if lang.lower() == "circuit"]
    try:
        data = loads_loose(blocks[-1]) if blocks else {}
    except ValueError:
        return {}
    out = {}
    for pair in data.get("connections", []) if isinstance(data, dict) else []:
        if not isinstance(pair, list) or len(pair) != 2:
            continue
        a, b = (str(x).strip() for x in pair)
        if b.lower().startswith(("uno:", "arduino:")):
            a, b = b, a
        if not a.lower().startswith(("uno:", "arduino:")) or b.lower().startswith(("uno:", "arduino:")):
            continue
        pin = a.split(":", 1)[1].strip().upper().removeprefix("D")
        if ":" in b and re.fullmatch(r"A?\d{1,2}", pin):
            out[b] = pin
    return out


def step_check(answers, final, level):
    """What a project step is checked against (project_problems), from the answers before it: the pins of the last
    sketch, the wires of the last circuit plan, and whether this is the final output."""
    built = next((s for a in reversed(answers) for s in reversed(sketches(a))), "")
    drawn = next((w for w in (wires(a) for a in reversed(answers)) if w), {})
    return {"final": final, "pins": sorted(sketch_pins(built)), "wires": drawn, "next": not final and level != "maker"}


def project_problems(pc, text, sk, notes):
    """Checks for one answer in a project conversation (pc: what was built so far, from practise_project): the final
    output is still the same project, a wire the learner already connected stays where it is unless the answer says
    so, and a step ends with what comes next."""
    problems = []
    if pc.get("final"):
        if not sk:
            problems.append("final output without a complete sketch")
        elif pc.get("pins"):
            missing = sorted(set(pc["pins"]) - set().union(*(sketch_pins(c) for c in sk)))
            if len(missing) * 2 > len(pc["pins"]):
                problems.append("final output is not the project built so far (pins no longer used: "
                                + ", ".join(missing) + ")")
            elif missing:
                notes.append("final output no longer uses pin " + ", ".join(missing))
    now = wires(text)
    moved = [f"{k} from {v} to {now[k]}" for k, v in pc.get("wires", {}).items() if now.get(k) not in (None, v)]
    if moved and not re.search(r"\b(mov(e|ed|ing)|instead|chang(e|ed|ing)|rewire|swap)\b", text, re.I):
        notes.append("moved a wire the learner already connected, without saying so: " + "; ".join(moved)[:200])
    tail = " ".join([x for x in text.strip().split("\n") if x.strip()][-3:])
    if pc.get("next") and sk and not re.search(r"\bnext\b", tail, re.I):
        notes.append('no "Next:" line after a project step')
    return problems


PROJECT_LEVELS = ["kid", "beginner", "beginner", "maker"]
# The parts a project names (the Practice Lab has them all); an invented project must name at least two.
PART_WORDS = re.compile(r"\b(buzzers?|servos?|potentiometers?|knobs?|light\s+sensors?|ldr|photoresistors?|ultrasonic|"
                        r"distance\s+sensors?|pir|motion\s+sensors?|dht\s*22|dht11|temperature|humidity|lcds?|"
                        r"displays?|oled|rgb|7-segment|seven[\s-]segment|relays?|joysticks?|rotary|encoders?|neopixels?|"
                        r"led\s+(ring|strip|bar)|keypads?|gas\s+sensors?|tilt|sound\s+sensors?|flame\s+sensors?|"
                        r"clock|rtc|scale|load\s+cell|accelerometer|mpu6050|ir\s+(remote|receiver))\b", re.I)
# Thiran Lite wrote the level as the name ("Kid", "Beginner Project 4"); then the name comes from the message:
# "I want to build a cool weather station with a DHT22..." -> "Cool Weather Station".
LEVEL_NAME = re.compile(r"^(kid|beginner|maker)\b|^project\b|\bproject\s*\d+$", re.I)
GOAL_THING = re.compile(r"\b(?:build|make|create|design)\s+(?:a|an|my)\s+(?:simple\s+|basic\s+)?(.+?)"
                        r"(?:\s+(?:with|using|that|which|to|for|where)\b|[.!?]*$)", re.I)
# ... and then "I want to build a project using the joystick, ...": a project without a purpose is left out.
GENERIC_NAME = re.compile(r"^((kid|beginner|maker|simple|basic|small|new|cool|fun|my|a|an)\s+)*"
                          r"(project|thing|circuit|system|device|gadget)s?$", re.I)
# Thiran Lite first wrote the tutor's opening instead ("Hello! We're going to start by connecting an LED...").
TUTOR_VOICE = re.compile(r"^\W*(hello|hi|hey|welcome|great|sure|okay|ok|let'?s|we('re|'ll| are| will)|today|in this)\b",
                         re.I)


def generated_projects(n, known=(), examples=()):
    """Thiran invents new practice projects (owner's wish, 2026-10-11: "our AI should think of such projects, then
    continue with our current technique"): each combines parts the Practice Lab has, so the circuit checks work,
    and is written as the learner's first message, like the example from tools/projects.json it is shown. An
    invention in the tutor's voice, or naming fewer than two parts, is left out; one more try when too few pass."""
    out, seen = [], {k.lower() for k in known} | {"name"}
    for _ in range(2):
        want = n - len(out)
        if want <= 0:
            break
        levels = random.choices(PROJECT_LEVELS, k=want)
        parts = random.sample(TOPICS[2:19], 6)  # the parts in TOPICS (not millis() or the Serial Monitor)
        avoid = f" Make them different from these: {'; '.join(list(known)[-12:])}." if known else ""
        ex = random.choice(list(examples)) if examples else {
            "name": "Door alarm", "goal": "I want to build a door alarm with a PIR sensor, a buzzer and an LCD that "
                                          "shows when someone came in"}
        prompt = (f"You write practice projects for an Arduino Uno tutoring app. Write {want} different project(s), one "
                  f"per line, for these learners in this order: {', '.join(levels)}. Each project is built step by step "
                  "over several messages and combines at least three parts that work together, for example a sensor, "
                  f"a display and a button. Choose parts from: {', '.join(parts)}, LEDs and buttons.{avoid} Write each "
                  "line as NAME | MESSAGE. NAME is two to four words. MESSAGE is what the learner types to start: "
                  "their own request, in the first person, one sentence, naming the parts. It is not the tutor's "
                  f"reply. Example:\n{ex['name']} | {ex['goal']}\nNothing else.")
        with post("/api/plain", {"prompt": prompt, "max_tokens": 120 + 80 * want}, timeout=600) as r:
            text = json.loads(r.read()).get("text", "")
        for line in text.splitlines():
            m = re.match(r"\s*[-*\d.)\s]*\**([^|*]{3,40}?)\**\s*\|\s*(.{15,240})$", line)
            if not m or len(out) >= n:
                continue
            name, goal = m.group(1).strip(), m.group(2).strip().strip("\"'\u201c\u201d")
            if LEVEL_NAME.search(name):  # the level written as the name: the name comes from the message instead
                thing = GOAL_THING.search(goal)
                name = " ".join(w.capitalize() for w in thing.group(1).split()[:4]) if thing else ""
            named = {x.group(0).lower() for x in PART_WORDS.finditer(goal)}
            if not name or GENERIC_NAME.match(name) or name.lower() in seen or TUTOR_VOICE.search(goal) or len(named) < 2:
                continue
            seen.add(name.lower())
            out.append({"name": name, "level": levels[len(out) - (n - want)], "goal": goal, "new": True})
    return out


def predict(messages, item):
    """The learner's likely next message, from the app's own prediction (/api/predict); "" when there is none."""
    body = {"messages": messages, "level": item["level"], "setup": "simulator", "board": item.get("board", BOARD),
            "area": item.get("area", "arduino"), "about": "", "guide": True, "think": False}
    with post("/api/predict", body, timeout=120) as r:
        return json.loads(r.read()).get("text", "")


def practise_project(project, first_n, round_no, args, stamp, deadline=None):
    """One project as one conversation: the goal, the learner's likely next messages, then the final output. Each
    answer is checked like a single question (ask_and_check), plus project_problems. Returns the records."""
    level, follow_ups = project["level"], FOLLOW_UPS.get(project["level"], 3)
    records, history, asked = [], [], []
    for turn in range(follow_ups + 2):  # the goal, the follow-ups, the final output
        if turn and deadline and time.time() > deadline:
            break
        final = turn == follow_ups + 1
        message, how = project["goal"], "goal"
        if final:
            message, how = FINAL_ASK, "final output"
        elif turn:
            try:
                message, how = predict(history, {"level": level}), "prediction"
            except (OSError, ValueError):
                message = ""
            if not message or message.strip().lower() in asked:  # no prediction, or the same message again
                message, how = NEXT_FALLBACK, "prediction unusable: " + (repr(message) if message else "none")
        asked.append(message.strip().lower())
        item = {"kind": "build" if not turn else "full" if final else "followup", "level": level, "q": message,
                "area": "arduino", "board": BOARD,
                "project_check": step_check([r["answer"] for r in records], final, level)}
        info = {"name": project["name"], "turn": turn + 1, "of": follow_ups + 2, "message": how,
                "goal": project["goal"], "new": bool(project.get("new"))}
        rec = ask_and_check(item, first_n + len(records), round_no, args, stamp, history, info)
        records.append(rec)
        history = rec.pop("chat")
        if rec["problems"] and rec["problems"][0].startswith("request failed"):
            break
    if records:  # counted once; when every step passed, the whole chat becomes the project's original
        library.record_project(lib(), stamp, project["name"], level, records, project["goal"], project.get("new"))
    return records


# Answers that passed every check but touch topics where Thiran made content mistakes before.
# Only flags: Claude reads these few answers in full when reviewing.
SUSPICIOUS = [  # (question pattern, test on the answer's code, what to check)
    (r"\b(light sensor|photoresistor|ldr|dark)\b", lambda c: re.search(r"analogRead[\s\S]{0,300}<\s*\d{2,4}", c),
     "light sensor: check direction (in Wokwi a dark room gives a HIGH reading)"),
    (r"\b(ntc|thermistor)\b", lambda c: re.search(r"analogRead[\s\S]{0,300}>\s*\d{2,4}", c),
     "NTC: check direction (the reading goes down as it gets warmer)"),
    (r"7-?segment", lambda c: "[10][7]" not in c.replace(" ", ""),
     "7-segment: no checked digit table, check the digit patterns"),
    (r"", lambda c: re.search(r"provide the rest|rest of the (numbers|code) (in|later)|in the next step once", c, re.I),
     "answer left unfinished"),
    (r"\bpico\b", lambda c: re.search(r"\b(OUTPUT|HIGH|LOW)\b", c), "Pico MicroPython code uses Arduino words"),
]


def review_text(name, results):
    """A short review for Claude: totals, every failure in one line, and passed answers worth a closer look."""
    failed = [r for r in results if not r["ok"]]
    rounds = [r for r in results if any("correction round" in n for n in r["notes"])]
    lines = [f"# Review {name}", "",
             f"{len(results)} questions in {max((r.get('round', 1) for r in results), default=0)} round(s): "
             f"{len(results) - len(failed)} passed, {len(failed)} failed. Correction rounds: {len(rounds)} "
             f"(fixed {sum(1 for r in rounds if r['fixed'])}). Missing libraries: "
             f"{sum(1 for r in results if any('needs library' in n for n in r['notes']))}.", ""]
    by_area = {}
    for r in results:
        a = by_area.setdefault(r.get("area", "arduino"), [0, 0])
        a[0] += r["ok"]
        a[1] += 1
    lines.append("Per area: " + ", ".join(f"{k} {v[0]}/{v[1]}" for k, v in sorted(by_area.items())))
    projects = {}
    for r in results:
        if r.get("project"):
            projects.setdefault((r["round"], r["project"]["name"]), []).append(r)
    if projects:
        lines += ["", "## Projects (one conversation each)", ""]
        for (rnd, name), rs in projects.items():
            said = [r["project"]["message"] for r in rs[1:]]
            guessed = sum(m == "prediction" for m in said)
            final = rs[-1] if rs[-1]["project"]["message"] == "final output" else None
            lines.append(f"- r{rnd} {name} ({rs[0]['level']}): {sum(r['ok'] for r in rs)} of {len(rs)} answers passed; "
                         f"Thiran's prediction asked {guessed} of {sum(m != 'final output' for m in said)} follow-ups; "
                         f"final output: {'not reached' if not final else 'PASS' if final['ok'] else 'FAIL'}")
            for r in rs:
                for x in r["problems"] + [n for n in r["notes"] if n.startswith(("moved a wire", 'no "Next:"', "final output"))]:
                    lines.append(f"  - step {r['project']['turn']}: {x[:200]}")
    lines += ["", "## Failures", ""]
    lines += [f"- #{r['n']} [{r['kind']}/{r.get('area', 'arduino')}] {r['question'][:80].replace(chr(10), ' ')}: "
              f"{'; '.join(r['problems'])[:240].replace(chr(10), ' ')}" for r in failed] or ["- none"]
    flagged = []
    for r in results:
        if not r["ok"]:
            continue
        code = "\n".join(c for lang, c in FENCE.findall(r["answer"]) if lang.lower() != "circuit")
        for q_re, test, why in SUSPICIOUS:
            if re.search(q_re, r["question"], re.I) and code and test(code):
                flagged.append(f"- #{r['n']} {why}: {r['question'][:70].replace(chr(10), ' ')}")
    lines += ["", "## Passed, but worth a closer look", ""] + (flagged or ["- none"])
    return "\n".join(lines) + "\n"


def report_text(name, results):
    """Every answer of a run, from the practice library (a passed question shows its original)."""
    by_kind = {}
    for r in results:
        k = by_kind.setdefault(r["kind"], [0, 0])
        k[0] += r["ok"]
        k[1] += 1
    seconds = sum(float(r.get("seconds") or 0) for r in results)
    lines = [f"# Thiran self-test {name}", "",
             f"{sum(r['ok'] for r in results)} of {len(results)} answers passed every check "
             f"({seconds / 60:.0f} minutes of answering).", "",
             "| Kind | Passed |", "|---|---|"]
    lines += [f"| {k} | {v[0]} / {v[1]} |" for k, v in sorted(by_kind.items())]
    problems = {}
    for r in results:
        for p in r["problems"]:
            key = re.sub(r"[:'(].*", "", p).strip()
            problems[key] = problems.get(key, 0) + 1
    if problems:
        lines += ["", "## Most common problems", ""] + [f"- {k}: {v}" for k, v in sorted(problems.items(), key=lambda x: -x[1])]
    lines += ["", "## Every answer", ""]
    for r in results:
        pj = r.get("project")
        step = ", project {}, step {} of {}".format(pj["name"], pj["turn"], pj["of"]) if pj else ""
        lines.append(f"### {r['n']}. {'PASS' if r['ok'] else 'FAIL'} ({r['kind']}, {r['level']}"
                     f"{', written by Thiran' if r['generated'] else ''}{step}, {r['seconds']}s)")
        if pj and pj["turn"] > 1:
            lines += ["", f"_The learner's message: {pj['message']}_"]
        lines.append("")
        lines.append("**Question:** " + r["question"].replace("\n", "  \n"))
        for p in r["problems"]:
            lines.append(f"- Problem: {p}")
        for nt in r["notes"]:
            lines.append(f"- Note: {nt}")
        lines += ["", "<details><summary>Answer</summary>", "", r["answer"], "", "</details>", ""]
    return "\n".join(lines)


if __name__ == "__main__":
    main()
