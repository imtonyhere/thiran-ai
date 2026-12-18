# Copyright 2026 imtonyhere. Licence: Apache 2.0 with conditions (never sold; changed versions renamed), see LICENSE.md.
"""Behaviour tests: a practice answer's sketch runs on the virtual Uno (app/simulate.py), with the parts of its own
circuit plan, and three things are checked that never depend on taste (owner, 2026-10-16, "start with the virtual
arduino tests"; reports/small-error-spotter-research.md):

1. every LED, RGB LED and buzzer in the plan switches on at some point;
2. pressing each button, and turning each knob or changing the light on a light sensor, changes something (a light,
   a sound or a line on Serial);
3. when the question asks for something on the Serial Monitor, something is printed.

Careful on purpose (a check may never call a good answer wrong): a test runs only when every part wired to the Uno is
one the virtual Uno can act out (LEDs, RGB LEDs, buzzers, resistors, buttons, knobs, light sensor modules), and not when
the sketch waits longer than the test runs. Everything else is "not tested", never "wrong".

problems(st, item, text, code, hex_text) -> (problems, notes); st is the practice tool (selftest.py) for its circuit
reading, so the plan is read exactly like the Lab reads it."""
import itertools
import os
import re
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "app"))
import simulate  # noqa: E402

RUN_MS = 6000            # each run: 6 simulated seconds from power-on
HOLD = (1000, 2000)      # a button is held down from 1.0 s to 2.0 s (a loop with delays up to LONG_WAIT sees it) ...
TAPS = tuple(range(2100, 5700, 350))  # ... then tapped 11 times for 200 ms: 12 presses (a counter that acts at 10)
MAX_COUNT = len(TAPS) + 1  # a sketch that counts further than this many presses is not judged
KNOB = [(1000, 2.5), (2000, 5.0), (3000, 1.25), (4000, 3.75), (5000, 0.0)]  # volts on the knob or sensor, from 0 V
LONG_WAIT = 1000         # ms: a sketch that waits longer is not judged (a colour every 2 s shows its 3rd at 6 s)
OUTPUT_TYPES = {"led", "rgb-led", "buzzer", "ks2e-m-dc5", "servo", "lcd1602", "lcd2004"}
INPUT_TYPES = {"pushbutton", "potentiometer", "slide-potentiometer", "photoresistor-sensor", "pir-motion-sensor", "hc-sr04",
               "membrane-keypad"}
# A 4x4 keypad (the owner's door lock, 2026-10-13: the keypad never read a key, and every check had passed). Keys are
# typed by their printed labels; the Lab's keypad (Wokwi's) has R1 on top and C1 on the left.
KEYPAD_LABELS = ("123A", "456B", "789C", "*0#D")
KEY_DOWN = 250           # ms a key is held: longer than one getKey() scan (every 11 ms, or once per pass of loop())
KEY_UP = 350             # ms before the next key: the Keypad library frees a key's place 2 scans after it is let go
KEYPAD_LOOP_WAIT = 150   # ms: a loop() that always waits longer can miss a quick key (on a real keypad too)
KEYPAD_RUN_MS = 10000    # a keypad alone: a wrong code, a pause, then the right one
MAX_KEYS = 8
FILLER = "123A#*0D"      # typed after the keys the sketch compares; mostly off the diagonal, so swapped wires show
NUMBERS = re.compile(r"\.toInt\s*\(|\bato[il]\s*\(|\bstrto[lu]l?\s*\(|\*\s*10\s*\+|-\s*'0'")  # numbers built from keys
GATED = re.compile(r"\b(?:strn?cmp|memcmp)\s*\(|\.(?:equals|equalsIgnoreCase|compareTo)\s*\(|"
                   r"\b\w*(?:pass|secret|pwd|code)\w*\s*(?:\[|==|!=)|(?:==|!=)\s*\w*(?:pass|secret|pwd|code)", re.I)
DISTANCES = [(1000, 5), (2000, 50), (3000, 10), (4000, 250), (5000, 20)]  # cm in front of a distance sensor, from 100
MAX_COMBINED = 3         # inputs tried in every combination (2^3 = 8 runs); with more, no "changes nothing" verdict
PASSIVE = {"resistor", "npn-transistor", "diode"}  # read as wires, a switch, or nothing (a flyback diode)
RELAY_IN = re.compile(r"^(IN\d?|SIG|S)$")  # a relay module's input (IN, VCC, GND) rather than the bare coil
SERIAL_ASKED = re.compile(r"serial monitor|serial plotter|\bprint|\bshow\b[^.?!]{0,40}\b(on|in) (the )?(computer|serial|screen)|"
                          r"\b(log|display)\b[^.?!]{0,30}\b(serial|computer)", re.I)


def pin_number(name):
    """"2" -> 2, "A0" -> 14 (the Uno's A0-A5 are pins 14-19); None for GND, 5V and others."""
    if re.fullmatch(r"\d{1,2}", name):
        n = int(name)
        return n if n <= 19 else None
    m = re.fullmatch(r"A([0-5])", name)
    return 14 + int(m.group(1)) if m else None


def pin_word(n):
    return f"A{n - 14}" if n >= 14 else str(n)


def plan_roles(st, text):
    """The plan's parts as the virtual Uno sees them: outputs [{type, pin, on, what}], inputs [{type, pin, ...}],
    and whether every part wired to the Uno can be acted out. None without a readable plan."""
    blocks = [c for lang, c in st.FENCE.findall(text) if lang.lower() == "circuit"]
    if not blocks:
        return None
    try:
        data = st.loads_loose(blocks[-1])
    except ValueError:
        return None
    if not isinstance(data, dict):
        return None
    boards, rails, types, kinds = {"uno", "arduino"}, {}, {}, {}  # kinds: every Lab type a part's name can mean

    def pick(found, name):
        return next((t for t in sorted(found) if t in OUTPUT_TYPES | INPUT_TYPES | PASSIVE), None) or \
            (sorted(found)[0] if found else ("off-lab" if st.OFF_LAB.match(name) else "unknown"))

    def meant(pid):
        """Like the Lab: a part named by its type ("pushbutton" for btn1) counts when exactly one part fits."""
        if pid in types:
            return pid
        fits = [i for i, k in kinds.items() if k & st.lab_types(pid)]
        return fits[0] if len(fits) == 1 else None

    for p in data.get("parts", []):
        if not isinstance(p, dict):
            continue
        pid, ptype = str(p.get("id", "")).strip().lower(), str(p.get("type", "")).strip()
        if not pid:
            continue
        if re.match(r"^(arduino([\s_-]*uno)?|uno)$", ptype, re.I):
            boards.add(pid)
        elif ptype.lower() in st.RAIL_PART:
            rails[pid] = st.RAIL_PART[ptype.lower()]
        elif pid not in boards:
            kinds[pid] = st.lab_types(ptype)
            types[pid] = pick(kinds[pid], ptype)
    # Like the Lab (lab.js partFromName): a part the connections use but the list forgot is added when its name says
    # what it is ("btn:1", "pot1:SIG", "analog-joystick:VERT").
    for pair in data.get("connections", []):
        for end in pair if isinstance(pair, list) else []:
            pid = str(end).strip().partition(":")[0].strip() if ":" in str(end) else ""
            low = pid.lower()
            if not pid or low in types or low in boards or low in rails or low in st.RAIL_PART or meant(low):
                continue
            if not re.match(r"^[A-Za-z][\w-]{0,19}$", pid) or st.OFF_LAB.match(pid):
                continue
            guess = {"resistor"} if re.match(r"^r(es)?\d+$", pid, re.I) else st.lab_types(re.sub(r"[\d_-]+$", "", pid))
            if guess and (re.search(r"\d$", pid) or not any(k & guess for k in kinds.values())):
                kinds[low], types[low] = guess, pick(guess, pid)

    parent = {}

    def find(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def node(end):
        """"uno:D2" -> "pin:2", "uno:GND.1" -> "GND", "led1:anode" -> "led1:A"; None for something unreadable."""
        part, _, pin = str(end).strip().partition(":")
        part = part.strip().lower()
        if part in boards:
            p = st.uno_pin(pin)
            n = pin_number(p)
            return f"pin:{n}" if n is not None else (p if p in ("GND", "5V", "3.3V", "VIN") else None)
        if part in rails:
            return rails[part]
        if part in RAIL_NAMES:
            return RAIL_NAMES[part]
        part = meant(part)
        if part is None:
            return None
        name = pin.strip().upper()
        return f"{part}:{st.PIN_ALIASES.get(types[part], {}).get(name, name)}"

    resistors = []
    for pair in data.get("connections", []):
        if not isinstance(pair, list) or len(pair) < 2:
            continue
        a, b = node(pair[0]), node(pair[1])
        if a and b:
            parent[find(a)] = find(b)
    for pid, t in types.items():
        if t == "resistor":
            resistors.append((find(f"{pid}:1"), find(f"{pid}:2")))
    nets = {}
    for x in list(parent):
        nets.setdefault(find(x), set()).add(x)

    def members(n):
        return nets.get(find(n), {n})

    def reach(n):
        """The nets one wire or one resistor away."""
        r = find(n)
        out = {r}
        for x, y in resistors:
            if r == x:
                out.add(y)
            elif r == y:
                out.add(x)
        return out

    def pins_at(n, through_resistor=True):
        found = set()
        for r in (reach(n) if through_resistor else {find(n)}):
            found |= {int(m[4:]) for m in nets.get(r, {r}) if m.startswith("pin:")}
        return found

    def rail_at(n, through_resistor=False):
        found = set()
        for r in (reach(n) if through_resistor else {find(n)}):
            found |= {m for m in nets.get(r, {r}) if m in ("GND", "5V", "3.3V", "VIN")}
        return found

    # An NPN transistor whose base a pin drives (through its resistor) and whose emitter is on GND is a switch: the part
    # on its collector is on while that pin is HIGH (a relay coil or an LED from 5 V). Otherwise it is not understood.
    switched, actable = {}, True
    for pid, t in types.items():
        if t == "npn-transistor":
            base = pins_at(f"{pid}:B")
            if base and "GND" in rail_at(f"{pid}:E", True):
                switched[find(f"{pid}:C")] = base
            elif any(pins_at(m) for net in nets.values() for m in net if m.startswith(f"{pid}:")):
                actable = False
    high_side = {"5V", "3.3V", "VIN"}

    outputs, inputs, parts = [], [], []  # parts: what the virtual Uno must act out itself (simulate.run)
    for pid, t in types.items():
        if t == "led":
            for drive, back, on in (("A", "C", 1), ("C", "A", 0)):
                pins = pins_at(f"{pid}:{drive}")
                if pins and rail_at(f"{pid}:{back}", True) & ({"GND"} if on else {"5V", "3.3V"}):
                    outputs += [{"type": "LED", "pins": [p], "on": on, "what": f"the LED on pin {pin_word(p)}"} for p in pins]
            pins = switched.get(find(f"{pid}:C"), set())
            if pins and rail_at(f"{pid}:A", True) & high_side:
                outputs.append({"type": "LED", "pins": sorted(pins), "on": 1,
                                "what": "the LED switched by the transistor on pin " + ", ".join(pin_word(p) for p in sorted(pins))})
        elif t == "ks2e-m-dc5":
            module = [m for net in nets.values() for m in net if m.startswith(f"{pid}:") and RELAY_IN.match(m.split(":", 1)[1])]
            pins, on = set(), None
            for m in module:  # a relay module: some are switched on by HIGH, some by LOW, so it must switch both ways
                pins |= pins_at(m, through_resistor=False)
            for coil, back in (("COIL1", "COIL2"), ("COIL2", "COIL1")):  # the bare relay: its coil from a pin or a transistor
                if pins_at(f"{pid}:{coil}", through_resistor=False) and "GND" in rail_at(f"{pid}:{back}", True):
                    pins |= pins_at(f"{pid}:{coil}", through_resistor=False)
                    on = 1
                if switched.get(find(f"{pid}:{coil}")) and rail_at(f"{pid}:{back}", True) & high_side:
                    pins |= switched[find(f"{pid}:{coil}")]
                    on = 1
            if pins:
                outputs.append({"type": "relay", "pins": sorted(pins), "on": on,
                                "what": "the relay on pin " + ", ".join(pin_word(p) for p in sorted(pins))})
            elif any(pins_at(m) for net in nets.values() for m in net if m.startswith(f"{pid}:")):
                actable = False  # wired to the Uno in a way not understood
        elif t == "hc-sr04":  # the virtual Uno answers each trigger pulse with an echo as long as the distance
            trig = sorted(pins_at(f"{pid}:TRIG", through_resistor=False))
            echo = sorted(pins_at(f"{pid}:ECHO", through_resistor=False))
            if trig and echo:
                inputs.append({"type": "distance", "pin": echo[0], "trig": trig[0], "echo": echo[0],
                               "what": f"the distance sensor on pins {pin_word(trig[0])} and {pin_word(echo[0])}"})
                parts.append({"type": "echo", "trig": trig[0], "echo": echo[0]})
            else:
                actable = False
        elif t in ("lcd1602", "lcd2004"):  # an LCD with an I2C backpack, on A4 (SDA) and A5 (SCL)
            outputs.append({"type": "LCD", "pins": [], "on": None, "what": "the LCD"})
            if not any(p["type"] == "lcd" for p in parts):
                parts.append({"type": "lcd"})
        elif t == "servo":  # the Servo library sends a pulse every 20 ms; its width is the angle
            for p in pins_at(f"{pid}:PWM", through_resistor=False):
                outputs.append({"type": "servo", "pins": [p], "on": None, "what": f"the servo on pin {pin_word(p)}"})
        elif t == "pir-motion-sensor":
            for p in pins_at(f"{pid}:OUT", through_resistor=False):
                inputs.append({"type": "motion", "pin": p, "pressed": 1, "what": f"the PIR motion sensor on pin {pin_word(p)}"})
        elif t == "rgb-led":  # one light: it is on when any of its colours is on (a red-only answer is fine)
            common = rail_at(f"{pid}:COM", True)
            on = 1 if "GND" in common else 0 if common & {"5V", "3.3V"} else None
            pins = sorted({p for colour in ("R", "G", "B") for p in pins_at(f"{pid}:{colour}")}) if on is not None else []
            if pins:
                outputs.append({"type": "RGB LED", "pins": pins, "on": on,
                                "what": "the RGB LED on pins " + ", ".join(pin_word(p) for p in pins)})
        elif t == "buzzer":
            pins = pins_at(f"{pid}:2")
            if pins and "GND" in rail_at(f"{pid}:1", True):
                outputs += [{"type": "buzzer", "pins": [p], "on": 1, "what": f"the buzzer on pin {pin_word(p)}"} for p in pins]
        elif t == "pushbutton":
            for side, other in (("1", "2"), ("2", "1")):
                pins = pins_at(f"{pid}:{side}", through_resistor=False)
                to = rail_at(f"{pid}:{other}", through_resistor=True)  # also to GND through a small resistor
                for p in pins if to else ():
                    pressed = 0 if "GND" in to else 1
                    inputs.append({"type": "button", "pin": p, "pressed": pressed, "what": f"the button on pin {pin_word(p)}"})
        elif t in ("potentiometer", "slide-potentiometer"):
            for p in pins_at(f"{pid}:SIG", through_resistor=False):
                if p >= 14:
                    inputs.append({"type": "knob", "pin": p, "what": f"the knob on pin {pin_word(p)}"})
        elif t == "photoresistor-sensor":
            ao = [p for p in pins_at(f"{pid}:AO", through_resistor=False) if p >= 14]
            do = sorted(pins_at(f"{pid}:DO", through_resistor=False))
            if ao or do:
                inputs.append({"type": "light", "pin": (ao or do)[0], "ao": ao[0] if ao else None, "do": do[0] if do else None,
                               "what": f"the light sensor on pin {pin_word((ao or do)[0])}"})
        elif t == "membrane-keypad":  # a key joins its row line (R1-R4) and its column line (C1-C4)
            lines = {}
            for name in ("R1", "R2", "R3", "R4", "C1", "C2", "C3", "C4"):
                pins = pins_at(f"{pid}:{name}", through_resistor=False)
                if len(pins) > 1 or pins & {0, 1}:
                    actable = False  # one line on two Uno pins, or on the USB link's pins 0 and 1
                lines[name] = min(pins) if len(pins) == 1 else None
            rows = [lines[f"R{n}"] for n in range(1, 5)]
            cols = [lines[f"C{n}"] for n in range(1, 5)]
            press = {KEYPAD_LABELS[r][c]: (rows[r], cols[c]) for r in range(4) for c in range(4)
                     if rows[r] is not None and cols[c] is not None}
            pins = sorted(p for p in rows + cols if p is not None)
            if press:
                inputs.append({"type": "keypad", "pin": pins[0], "pins": pins, "press": press,
                               "lines": {p: n for n, p in lines.items() if p is not None},
                               "what": "the keypad on pins " + ", ".join(pin_word(p) for p in pins)})
            elif any(pins_at(m) for net in nets.values() for m in net if m.startswith(f"{pid}:")):
                actable = False  # wired with other pin names, or only rows or only columns: no key can be pressed
        elif t not in PASSIVE:  # a sensor, module, transistor or motor driver: wired to the Uno, it may decide things
            if any(pins_at(m) for net in nets.values() for m in net if m.startswith(f"{pid}:")):
                actable = False
    seen = set()
    inputs = [i for i in inputs if not (i["pin"] in seen or seen.add(i["pin"]))]
    wired = {int(m[4:]) for net in nets.values() if any(not x.startswith("pin:") and x not in RAIL_NAMES.values()
                                                         for x in net) for m in net if m.startswith("pin:")}
    wired |= {p for x, y in resistors for r in (x, y) for p in pins_at(r, through_resistor=False)}
    lit = {p for o in outputs for p in o["pins"]}  # a keypad line shared with a light stays recorded
    parts += [{"type": "keypad", "quiet": [p for p in i["pins"] if p not in lit]} for i in inputs if i["type"] == "keypad"]
    return {"outputs": outputs, "inputs": inputs, "actable": actable, "parts": parts, "wired": wired}


RAIL_NAMES = {"gnd": "GND", "ground": "GND", "5v": "5V", "vcc": "5V", "3.3v": "3.3V", "3v3": "3.3V"}


def waits_long(code):
    """The sketch waits longer than the test can follow: a delay or a millis() interval over LONG_WAIT ms."""
    plain = re.sub(r"//[^\n]*", "", re.sub(r"/\*[\s\S]*?\*/", "", code))
    plain = re.sub(r'"(?:\\.|[^"\\])*"', '""', plain)  # a door code "1234" in a string is no wait
    plain = re.sub(r"\b(Serial\d?\.begin|tone|noTone|analogWrite|map|constrain|random\w*)\s*\([^)]*\)", "", plain)
    if any(int(n) > LONG_WAIT for n in re.findall(r"\bdelay\s*\(\s*(\d+)", plain)):
        return True
    timed = re.search(r"\bmillis\s*\(|\bdelay\s*\(\s*[A-Za-z_]", plain)
    return bool(timed) and any(int(n) > LONG_WAIT for n in re.findall(r"(?<![\w.])(\d{4,})(?:UL|L|ul|l)?\b", plain))


READS = ("digitalRead", "analogRead", "pulseIn")
PIN_CALLS = READS + ("digitalWrite", "analogWrite", "pinMode", "tone", "noTone", "attach")


def used_pins(st, code, calls=PIN_CALLS):
    """The Uno pins the sketch reads or drives: the practice tool's pin reading, and also any name given a pin number
    that is used in a pin call (int redPot = A0; ... analogRead(redPot)). calls=READS: only the pins it reads."""
    used = {int(p[1:]) + 14 if p.startswith("A") else int(p) for p in st.sketch_pins(code)} if calls is PIN_CALLS else set()
    plain = re.sub(r"//[^\n]*", "", re.sub(r"/\*[\s\S]*?\*/", "", code))
    names = {}
    for declared in re.findall(r"\b(?:int|byte|uint8_t|short|long)(?:\s+(?:int|long))*\s+([^;{}()]+);", plain):
        for item in declared.split(","):
            m = re.fullmatch(r"\s*(\w+)\s*=\s*(A[0-5]|\d{1,2})\s*", item)
            if m:
                names[m.group(1)] = m.group(2)
    names.update(re.findall(r"#define\s+(\w+)\s+(A[0-5]|\d{1,2})\b", plain))
    for arg in re.findall(r"\b(?:" + "|".join(calls) + r")\s*\(\s*(\w+)", plain):
        n = pin_number(names.get(arg, arg))
        if n is not None:
            used.add(n)
    return used


def plain(code):
    """The sketch without comments."""
    return re.sub(r"//[^\n]*", "", re.sub(r"/\*[\s\S]*?\*/", "", code))


def pin_names(code):
    """Names given a pin number: const int LED = 13; #define BTN 2."""
    names = {}
    for declared in re.findall(r"\b(?:int|byte|uint8_t|short|long)(?:\s+(?:int|long))*\s+([^;{}()]+);", plain(code)):
        for item in declared.split(","):
            m = re.fullmatch(r"\s*(\w+)\s*=\s*(A[0-5]|\d{1,2})\s*", item)
            if m:
                names[m.group(1)] = m.group(2)
    names.update(re.findall(r"#define\s+(\w+)\s+(A[0-5]|\d{1,2})\b", plain(code)))
    return names


def keypad_code(code):
    """The Keypad4495 library's keypad in the sketch, Keypad4495 kp(keymap, rowPins, colPins, ROWS, COLS): {rows, cols,
    keymap} with the Uno pins and the key labels (keymap[row] as text); None when it cannot be read. The library reads
    its keymap column by column: keymap[column * columns + row] (Keypad4495.cpp, getKey)."""
    text, names = plain(code), pin_names(code)
    m = re.search(r"\bKeypad(?:4495)?\s+\w+\s*(?:=\s*Keypad(?:4495)?\s*)?\(\s*(\w+)\s*,\s*(\w+)\s*,\s*(\w+)\s*,\s*(\w+)\s*,\s*(\w+)", text)
    if not m:
        return None
    keymap_name, rows_name, cols_name, nrows_name, ncols_name = m.groups()

    def body(name):
        a = re.search(r"\b" + name + r"\s*(?:\[[^\]]*\]\s*)+=\s*\{((?:[^{}]|\{[^{}]*\})*)\}", text)
        return a.group(1) if a else None

    def number(name):
        if name.isdigit():
            return int(name)
        a = re.search(r"\b(?:const\s+)?(?:byte|int|uint8_t)\s+" + name + r"\s*=\s*(\d+)", text)
        return int(a.group(1)) if a else None

    def pins(src):
        found = [pin_number(names.get(t, t)) for t in re.findall(r"\w+", src or "")]
        return found if found and None not in found else None
    rows, cols = pins(body(rows_name)), pins(body(cols_name))
    nrows, ncols = number(nrows_name), number(ncols_name)
    flat = re.findall(r"'(\\.|[^'\\])'", body(keymap_name) or "")
    if not (rows and cols and nrows and ncols) or len(flat) < nrows * ncols:
        return None
    keymap = ["".join(flat[c * ncols + r] for c in range(ncols)) for r in range(nrows)]
    return {"rows": rows, "cols": cols, "keymap": keymap}


def read_as(kp, a, b):
    """The key the Keypad library reports for a key joining Uno pins a and b (a key joins a row and a column)."""
    for x, y in ((a, b), (b, a)):
        if x in kp["rows"] and y in kp["cols"]:
            r, c = kp["rows"].index(x), kp["cols"].index(y)
            return kp["keymap"][r][c] if r < len(kp["keymap"]) and c < len(kp["keymap"][r]) else None
    return None


def standard_keymap(kp):
    return [row[:4] for row in kp["keymap"][:4]] == list(KEYPAD_LABELS)[:len(kp["keymap"][:4])] and len(kp["keymap"]) >= 4


def compared_keys(text):
    """The keypad keys the sketch compares a key with ('#' in key == '#', case '#':), in the order they appear."""
    keys = re.findall(r"(?:==|!=)\s*'([0-9A-D*#])'|'([0-9A-D*#])'\s*(?:==|!=)|\bcase\s+'([0-9A-D*#])'\s*:", text)
    return list(dict.fromkeys(k for t in keys for k in t if k))


def keypad_secret(text):
    """The code the sketch waits for: (name, value) when there is exactly one, else None. A string or char array of
    3 to 8 keypad characters used again after it is declared, or a literal compared inline."""
    found = {}
    for name, value in re.findall(r"\b(\w+)\s*(?:\[\s*\d*\s*\])?\s*=\s*\"([0-9A-D*#]{3,8})\"", text):
        found.setdefault(value, name)
    for name, chars in re.findall(r"\b(\w+)\s*\[\s*\d*\s*\]\s*=\s*\{\s*((?:'[0-9A-D*#]'\s*,?\s*){3,8})\}", text):
        found.setdefault("".join(re.findall(r"'(.)'", chars)), name)
    found = {v: n for v, n in found.items() if len(re.findall(r"\b" + re.escape(n) + r"\b", text)) > 1}
    for value in re.findall(r"(?:==|!=|\.equals\s*\(|\bstrn?cmp\s*\([^,]+,)\s*\"([0-9A-D*#]{3,8})\"", text):
        found.setdefault(value, None)
    return next(iter(found.items()))[::-1] if len(found) == 1 else None


def enter_key(text, control, name, value):
    """The key that sends the typed code: the first compared key whose code (up to the next compared key) checks the
    code. None: no such key, the code is checked by its length. False: unsure."""
    marks = [(m.start(), k) for k in control
             for m in re.finditer(r"(?:==|!=)\s*'" + re.escape(k) + r"'|'" + re.escape(k) + r"'\s*(?:==|!=)|\bcase\s+'"
                                  + re.escape(k) + r"'\s*:", text)]
    marks.sort()
    checks = re.compile(r"\bstrn?cmp\s*\(|\.equals|" + (r"\b" + re.escape(name) + r"\b|" if name else "") + '"' +
                        re.escape(value) + '"')
    for n, (at, k) in enumerate(marks):
        end = marks[n + 1][0] if n + 1 < len(marks) else len(text)
        if checks.search(text, at, end):
            return k
    if not control:
        return None
    return "#" if "#" in control else control[0] if len(control) == 1 else False


def _body_of(text, function):
    m = re.search(r"\bvoid\s+" + function + r"\s*\(\s*\)\s*\{", text)
    if not m:
        return ""
    i, depth = m.end(), 1
    while i < len(text) and depth:
        depth += {"{": 1, "}": -1}.get(text[i], 0)
        i += 1
    return text[m.end():i - 1]


def loop_wait(code):
    """The longest delay loop() always makes (at its top level, not inside an if, a loop or a case)."""
    body = _body_of(plain(code), "loop")
    while True:  # each innermost block becomes an empty statement, so its if/while/for head is removed below with it
        smaller = re.sub(r"\{[^{}]*\}", ";", body)
        if smaller == body:
            break
        body = smaller
    body = re.sub(r"\b(?:if|while|for)\s*\((?:[^()]|\([^()]*\))*\)\s*[^;]*;|\belse\b\s*[^;]*;|\bcase\b[^:]*:[^;]*;", ";", body)
    return max([int(n) for n in re.findall(r"\bdelay\s*\(\s*(\d+)\s*\)", body)] or [0])


def setup_wait(code):
    return sum(int(n) for n in re.findall(r"\bdelay\s*\(\s*(\d+)\s*\)", _body_of(plain(code), "setup")))


def keypad_plan(code, pad, alone):
    """Which keys to type and when: ({keys, times, ms}, None), or (None, why it is not judged)."""
    text = plain(code)
    if NUMBERS.search(text):
        return None, "the sketch builds numbers from the keys, so the right keys cannot be known"
    if re.search(r"\bHOLD\b", text):
        return None, "the sketch waits for a key held down"
    if loop_wait(code) > KEYPAD_LOOP_WAIT:
        return None, "loop() waits too long between looks at the keypad"
    waits = [int(n) for n in re.findall(r"\bdelay\s*\(\s*(\d+)\s*\)", text) if int(n) <= LONG_WAIT]
    wait = max(waits or [0])
    step = KEY_DOWN + max(KEY_UP, wait + 100)
    start = max(1000, setup_wait(code) + 300)
    wired = set(pad["press"])
    control = [k for k in compared_keys(text) if k in wired]
    secret = keypad_secret(text)
    if secret and not re.search(r"\b\w*(?:attempt|tries|wrong|fail)\w*\s*(?:>=|==|>)\s*[2-9]", text, re.I):
        name, value = secret
        if not alone or not set(value) <= wired:
            return None, "the sketch waits for a secret code and other parts act too"
        enter = enter_key(text, control, name, value)
        if enter is False:
            return None, "it is not clear which key sends the code"
        other = next((k for k in "0123456789ABCD" if k in wired and k not in value and k != enter and k not in control), None)
        if other is None:
            return None, "no wrong key to type"
        tail = [enter] if enter else []
        keys = [other] * len(value) + tail
        times = [start + n * step for n in range(len(keys))]
        pause = times[-1] + KEY_DOWN + max(1000, wait) + 100  # a wrong code first: a "wrong" light or line can show
        keys += list(value) + tail
        times += [pause + n * step for n in range(len(value) + len(tail))]
        limit = KEYPAD_RUN_MS
    elif secret or GATED.search(text):
        return None, "the sketch waits for a secret code that could not be read"
    else:
        if len(control) > MAX_KEYS:
            return None, "the sketch answers more keys than the test types"
        keys = control + [k for k in FILLER if k in wired and k not in control]
        keys = keys[:max(len(control), MAX_KEYS)]
        while keys and start + (len(keys) - 1) * step + KEY_DOWN + 500 > RUN_MS and len(keys) > len(control):
            keys.pop()
        times = [start + n * step for n in range(len(keys))]
        limit = KEYPAD_RUN_MS if alone else RUN_MS
    if not keys:
        return None, "no key to type"
    ms = max(RUN_MS, -(-(times[-1] + KEY_DOWN + 500) // 1000) * 1000)
    if ms > limit:
        return None, "typing the keys takes longer than the test runs"
    return {"keys": keys, "times": times, "ms": ms}, None


def keypad_cause(kp, pad):
    rows = {pad["press"][KEYPAD_LABELS[r][0]][0] for r in range(4) if KEYPAD_LABELS[r][0] in pad["press"]}
    cols = {pad["press"][KEYPAD_LABELS[0][c]][1] for c in range(4) if KEYPAD_LABELS[0][c] in pad["press"]}
    if set(kp["rows"]) <= cols and set(kp["cols"]) <= rows:
        return "the sketch's row and column pins are swapped"
    if set(kp["rows"]) == rows and set(kp["cols"]) == cols:
        return "the sketch's pins are not in the order R1-R4 and C1-C4 of the keypad's wires"
    return "the sketch's keypad pins do not match the keypad's wires"


def runs_for(roles, ms=RUN_MS):
    """The runs, each from power-on, each with some of the inputs acting (see below).
    Returns (runs, index): index[frozenset of the acting inputs' pins] -> position in runs."""
    digital, analog = {}, {}
    for i in roles["inputs"]:
        if i["type"] in ("button", "motion"):
            digital[str(i["pin"])] = not i["pressed"]  # released (no motion): the other level
        elif i["type"] == "knob":
            analog[str(i["pin"] - 14)] = 0.0
        elif i["type"] == "light":
            if i["ao"] is not None:
                analog[str(i["ao"] - 14)] = 0.0
            if i["do"] is not None:
                digital[str(i["do"])] = False
    distance = {str(i["trig"]): 100 for i in roles["inputs"] if i["type"] == "distance"}  # 1 m away at first

    def events_of(i):
        events = []
        if i["type"] in ("button", "motion"):  # held, then three short ones (a PIR's OUT goes HIGH like a pressed button)
            p, down = i["pin"], bool(i["pressed"])
            events += [{"at": HOLD[0], "pin": p, "level": down}, {"at": HOLD[1], "pin": p, "level": not down}]
            for t in TAPS:
                events += [{"at": t, "pin": p, "level": down}, {"at": t + 200, "pin": p, "level": not down}]
        elif i["type"] == "distance":  # something moves nearer and further: 5, 50, 10, 250, 20 cm
            events += [{"at": t, "trig": i["trig"], "cm": cm} for t, cm in DISTANCES]
        elif i["type"] == "keypad":  # each key joins its row pin and its column pin while it is held
            for at, label in zip(i["times"], i["keys"]):
                link = list(i["press"][label])
                events += [{"at": at, "link": link, "on": True}, {"at": at + KEY_DOWN, "link": link, "on": False}]
        else:
            for t, v in KNOB:
                if i["type"] == "knob" or i.get("ao") is not None:
                    events.append({"at": t, "channel": (i["pin"] if i["type"] == "knob" else i["ao"]) - 14, "volts": v})
                if i["type"] == "light" and i.get("do") is not None:
                    events.append({"at": t, "pin": i["do"], "level": v >= 2.5})
        return events

    inputs = roles["inputs"]
    runs, index = [], {}

    def add(chosen):
        index[frozenset(i["pin"] for i in chosen)] = len(runs)
        runs.append({"name": "+".join(str(i["pin"]) for i in chosen) or "base", "ms": ms, "digital": digital,
                     "analog": analog, "distance": distance, "events": [e for i in chosen for e in events_of(i)]})
    # Up to 3 inputs: every combination (a conveyor runs only while Start is pressed AND a part is present, and Stop is
    # not), at most 8 runs. More inputs: nothing touched, each alone and all together (no "changes nothing" verdict).
    if len(inputs) <= MAX_COMBINED:
        for n in range(len(inputs) + 1):
            for chosen in itertools.combinations(inputs, n):
                add(list(chosen))
    else:
        add([])
        for i in inputs:
            add([i])
        add(inputs)
    return runs, index


def pulses(changes, pin):
    """The widths (ms) of the servo pulses on a pin: HIGH for 0.3-3 ms (the Servo library: 0.544 ms = 0°, 2.4 ms = 180°)."""
    widths, rose = [], None
    for t, p, level in changes:
        if p != pin:
            continue
        if level == 1:
            rose = t
        elif level == 0 and rose is not None:
            if 0.3 <= t - rose <= 3.0:
                widths.append(round(t - rose, 2))
            rose = None
    return widths


def angle(width_ms):
    return max(0, min(180, round((width_ms * 1000 - 544) / (2400 - 544) * 180)))


def problems(st, item, text, code, hex_text):
    if not hex_text:
        return [], []
    roles = plan_roles(st, text)
    if roles is None:
        return [], []
    if not roles["actable"]:
        return [], ["behaviour test: not run (a part the virtual Uno cannot act out is wired to it)"]
    if waits_long(code):
        return [], ["behaviour test: not run (the sketch waits longer than the test runs)"]
    if re.search(r"\bSerial\d?\.(available|read\w*|parse\w+|find\w*)\s*\(", code):  # what it does depends on typing
        return [], ["behaviour test: not run (the sketch waits for typing in the Serial Monitor)"]
    counted = re.findall(r"\b\w*(?:count|press|click|item|tap|times)\w*\s*(?:>=|==|>)\s*(\d+)", code, re.I)
    if any(int(n) > MAX_COUNT for n in counted):
        return [], ["behaviour test: not run (the sketch counts more presses than the test makes)"]
    used = used_pins(st, code)
    lcd_used = bool(re.search(r"\bLiquidCrystal", code))
    outputs = [{**o, "pins": [p for p in o["pins"] if p in used]} for o in roles["outputs"]]
    outputs = [o for o in outputs if o["pins"] or (o["type"] == "LCD" and lcd_used)]
    kp = keypad_code(code)  # the Keypad library's pins (in arrays, so not in used)
    kp_pins = set(kp["rows"] + kp["cols"]) if kp else set()
    inputs = [i for i in roles["inputs"] if i["pin"] in used or (i["type"] == "distance" and i["trig"] in used)
              or (i["type"] == "keypad" and set(i["pins"]) & (kp_pins | used))]
    serial_asked = bool(SERIAL_ASKED.search(item.get("q") or "")) and re.search(r"\bSerial\.print", code)
    if not outputs and not inputs and not serial_asked:
        return [], []
    static, run_ms = [], RUN_MS
    for pad in [i for i in roles["inputs"] if i["type"] == "keypad"]:
        stray = sorted(kp_pins - set(pad["pins"]))
        if stray:  # the sketch scans pins no keypad wire reaches: those keys can never be read
            static.append("behaviour test: the sketch scans pin" + ("s " if len(stray) > 1 else " ") +
                          ", ".join(map(pin_word, stray)) + " for its keypad, but no keypad line in the circuit plan "
                          "is wired to " + ("them" if len(stray) > 1 else "it"))
    shared_keypads = set()  # a keypad line also driving a light: its typing is not judged (the wiring is the finding)
    for pad in [i for i in inputs if i["type"] == "keypad"]:
        for o in [o for o in outputs if set(o["pins"]) & set(pad["pins"])]:
            p = min(set(o["pins"]) & set(pad["pins"]))
            static.append(f"behaviour test: pin {pin_word(p)} is wired to both {o['what']} and the keypad's "
                          f"{pad['lines'][p]} line (the keypad scan keeps switching that pin, so it cannot drive the light)")
            outputs.remove(o)  # its "never switches on" would only repeat this
            shared_keypads.add(pad["pin"])
        plan, why = keypad_plan(code, pad, alone=len(inputs) == 1)
        if why:
            return [], [f"behaviour test: not run ({why})"]
        pad.update(plan)
        run_ms = max(run_ms, plan["ms"])
        if kp and standard_keymap(kp):
            pad["misread"] = [(label, read_as(kp, a, b)) for label, (a, b) in pad["press"].items()
                              if read_as(kp, a, b) not in (label, None)]
    runs, index = runs_for({**roles, "inputs": inputs}, run_ms)
    # Every pin the keypad sketch scans is quiet: its scan is the keypad's, not a light or a sound. The library reads a
    # held key again and again (getKeyWithDebounce), so unquiet scan pins would fill the run's change record.
    scan_quiet = sorted(kp_pins | {p for pad in inputs if pad["type"] == "keypad" for p in pad["pins"]})
    run_parts = roles["parts"] + ([{"type": "keypad", "quiet": scan_quiet}] if scan_quiet else [])
    result = simulate.run(hex_text, runs, list(range(2, 20)), run_parts)
    if not result or not result.get("ok"):
        return [], [f"behaviour test: not run ({(result or {}).get('error', 'no virtual Uno on this computer')[:80]})"]
    done = result["runs"]
    if any(r.get("full") is not None for r in done):
        return [], ["behaviour test: not run (too many pin changes to follow)"]
    # 0. the sketch reads a pin nothing in the plan is wired to (a button or switch the plan forgot): built from the
    # plan, it can never change (the Uno's own pins 0 and 1 are the USB link, read by Serial, not here)
    found = static + [f"behaviour test: the sketch reads pin {pin_word(p)}, but nothing in the circuit plan is wired to it"
                      for p in sorted(used_pins(st, code, READS) - roles["wired"]) if p >= 2]
    # The keypad: a key the sketch never looks at while it is held, or a key read as another (the sketch's pins
    # against the keypad's wires; a Serial echo of the typed keys in order shows the sketch maps them itself)
    unread = set(shared_keypads)
    for pad in [i for i in inputs if i["type"] == "keypad"]:
        looks = [p[3] for k, n in index.items() if pad["pin"] in k for p in done[n].get("presses") or []]
        if looks and not any(looks):
            found.append(f"behaviour test: {pad['what']} is never read (the sketch never scans a key while it is held)")
            unread.add(pad["pin"])
        elif pad.get("misread"):
            shown = iter(re.findall(r"(?<![\w*#])([0-9A-D*#])(?![\w*#])", done[index[frozenset({pad["pin"]})]]["serial"]))
            if not all(k in shown for k in pad["keys"]):
                label, read = next(((l, r) for l, r in pad["misread"] if l in pad["keys"]), pad["misread"][0])
                found.append(f"behaviour test: pressing the key marked {label} on the keypad is read as {read} "
                             f"({keypad_cause(kp, pad)})")
    # 1. every light, buzzer and relay switches on at some point, in some run (a relay module, switched on by HIGH or
    # by LOW depending on the module, must switch both ways)
    for o in outputs:
        if o["type"] == "LCD":
            if not any(text.strip() for r in done for _, text in (r.get("lcd") or [])):
                found.append("behaviour test: the LCD never shows any text")
            continue
        if o["type"] == "servo":
            widths = [w for r in done for w in pulses(r["changes"], o["pins"][0])]
            if not widths:
                found.append(f"behaviour test: {o['what']} never gets a signal (no servo pulses on its pin)")
            elif max(widths) - min(widths) < 0.05:
                found.append(f"behaviour test: {o['what']} never moves (it stays at about {angle(widths[0])}°), even with "
                             "every button pressed, every knob turned and motion in front of every sensor")
            continue
        levels = {level for r in done for _, pin, level in r["changes"] if pin in o["pins"] and level >= 0}
        if not (len(levels) == 2 if o["on"] is None else o["on"] in levels):
            found.append(f"behaviour test: {o['what']} never switches{'' if o['type'] == 'relay' else ' on'}, even with "
                         "every button pressed, every knob turned and motion in front of every sensor")
    # 2. each input changes something: a pin the sketch drives (also the Uno's own LED on pin 13) or Serial differs,
    # either with that input alone or with all the others acting too
    for i in inputs:  # a distance sensor the sketch never triggers can measure nothing
        if i["type"] == "distance" and not any((r.get("pings") or {}).get(str(i["trig"])) for r in done):
            found.append(f"behaviour test: {i['what']} is never triggered (no pulse on its TRIG pin {pin_word(i['trig'])})")
    trigs = {i["trig"] for i in inputs if i["type"] == "distance"}  # trigger pulses are the sensor's, not a visible change
    driven = {pin for r in done for _, pin, level in r["changes"] if level >= 0} - trigs

    def after(run, start):
        return ([c for c in run["changes"] if c[0] >= start and c[1] in driven], run["serial"],
                [s for s in (run.get("lcd") or []) if s[0] >= start])
    doing = {"button": "pressing", "knob": "turning", "light": "changing the light on", "motion": "motion in front of",
             "distance": "moving something nearer to or further from", "keypad": "typing on"}
    start = HOLD[0]  # the first moment any input acts (knobs start at the same time)
    for i in [i for i in inputs if i["pin"] not in unread] if len(inputs) <= MAX_COMBINED else ():
        # it matters when adding it to some combination of the others changes what happens
        if not any(after(done[index[others | {i["pin"]}]], start) != after(done[index[others]], start)
                   for others in index if i["pin"] not in others):
            found.append(f"behaviour test: {doing[i['type']]} {i['what']} changes nothing (no light, sound, movement, "
                         "screen or Serial output changes)")
    # 3. asked for the Serial Monitor: something is printed
    if serial_asked and not any(r["serial"].strip() for r in done):
        found.append("behaviour test: nothing appears on the Serial Monitor (is Serial.begin missing, or never reached?)")
    note = f"behaviour test: ran {len(done)} run(s) on the virtual Uno" + ("" if found else ", all fine")
    return found, [note]
