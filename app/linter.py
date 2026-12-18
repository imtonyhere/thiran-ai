# Copyright 2026 imtonyhere. Licence: Apache 2.0 with conditions (never sold; changed versions renamed), see LICENSE.md.
"""Finds common Arduino beginner mistakes that still compile but do not work.

The compiler only catches typing and grammar errors. These checks catch wrong
behaviour, such as a switch input that "floats". The AI is told about every
warning so it can fix its own sketch. Each check below came from a real mistake.
"""
import re

PWM_PINS = {
    "arduino:avr:uno": {3, 5, 6, 9, 10, 11},
    "arduino:avr:nano": {3, 5, 6, 9, 10, 11},
    "arduino:avr:mega": set(range(2, 14)) | {44, 45, 46},
}
PULL_DOWN = re.compile(r"pull-?down|10\s*k", re.I)
SWITCH_NAME = re.compile(r"button|btn|switch|sw\b|key|push", re.I)
SWITCH_WORDS = re.compile(r"\b(button|switch|push)", re.I)
SENSOR_WORDS = re.compile(r"\b(pir|motion|sensor|module|echo|receiver)", re.I)
BUZZER_NAME = re.compile(r"buzz|piezo|speaker|beep", re.I)
# Pins that are meant to stay HIGH: a motor driver's enable, standby, power switch; a stepper driver's direction,
# sleep, reset and microstep pins (a correct stepper answer was failed for dirPin, quality audit 2026-10-05); a chip
# select, a sensor powered from a pin, a backlight.
STAY_ON_NAME = re.compile(r"^en[ab]?_?(pin)?\d*$|enable|stby|standby|power|pwr"
                          r"|dir(ection)?_?(pin)?\d*$|^dir|^(sleep|slp|rst|reset)|(sleep|slp|rst|reset)_?(pin)?\d*$"
                          r"|^ms[1-3]_?(pin)?$|chip_?select|^(cs|ss)_?(pin)?\d*$|vcc|vdd|backlight", re.I)


def _strip_comments(code):
    code = re.sub(r"/\*[\s\S]*?\*/", "", code)
    return re.sub(r"//[^\n]*", "", code)


def _pin_names(code):
    """Map names like 'switchPin' to pin numbers from 'const int switchPin = 2;' or '#define LED 13'. Several names in
    one statement ('const int BUTTON = 2, LED = 9;') are read like separate ones, as in lab.js sketchPins."""
    names = {}
    for declared in re.findall(r"\b(?:int|byte|uint8_t|short|long)(?:\s+(?:int|long))*\s+([^;{}]+);", code):
        for item in declared.split(","):
            m = re.fullmatch(r"\s*(\w+)\s*=\s*(A?\d+)\s*", item)
            if m:
                names[m.group(1)] = m.group(2)
    for name, value in re.findall(r"#define\s+(\w+)\s+(A?\d+)\b", code):
        names[name] = value
    return names


def _body(src, function):
    """The code between the braces of `void function() { ... }`, or None."""
    m = re.search(r"\bvoid\s+" + function + r"\s*\(\s*\)\s*\{", src)
    if not m:
        return None
    i, depth = m.end(), 1
    while i < len(src) and depth:
        depth += {"{": 1, "}": -1}.get(src[i], 0)
        i += 1
    return src[m.end():i - 1]


def _resolve(arg, names):
    arg = arg.strip()
    return names.get(arg, arg)


# The segments A-G that show each digit 0-9 on a 7-segment display, with the usual variants of 6, 7 and 9.
# Thiran copied the checked table from its instructions with the rows for 8 and 9 shifted (quality audit,
# 2026-10-05): it compiles, and the display shows wrong numbers.
DIGIT_SEGMENTS = [["1111110"], ["0110000"], ["1101101"], ["1111001"], ["0110011"], ["1011011"],
                  ["1011111", "0011111"], ["1110000", "1110010"], ["1111111"], ["1111011", "1110011"]]  # main one first
ON_OFF = {"1": "1", "0": "0", "HIGH": "1", "LOW": "0", "TRUE": "1", "FALSE": "0"}


def digit_table_problems(src):
    """Rows of a 10 x 7 (or 10 x 8 with the dot) digit table that light the wrong segments; [] when the table is right,
    is for a common-anode display (every value inverted), or follows another segment order (most rows differ)."""
    for m in re.finditer(r"\{\s*((?:\{[^{}]*\}\s*,?\s*){10})\}", src):
        rows = [[ON_OFF.get(v.strip().upper()) for v in r.split(",") if v.strip()]
                for r in re.findall(r"\{([^{}]*)\}", m.group(1))]
        if len(rows) != 10 or any(len(r) not in (7, 8) or None in r for r in rows):
            continue
        rows = ["".join(r[:7]) for r in rows]
        for inverted in (False, True):
            seen = [r.translate(str.maketrans("01", "10")) if inverted else r for r in rows]
            wrong = [d for d in range(10) if seen[d] not in DIGIT_SEGMENTS[d]]
            if len(wrong) <= 4:  # mostly the standard table: the differences are copying mistakes
                return [(d, DIGIT_SEGMENTS[d][0], inverted) for d in wrong]
    return []


def lint_sketch(code, board="arduino:avr:uno", context=""):
    """Return a list of plain-language warnings. `context` is the text around the sketch (wiring notes)."""
    src = _strip_comments(code)
    names = _pin_names(src)
    warnings = []

    modes = {}
    for arg, mode in re.findall(r"pinMode\s*\(\s*([^,()]+?)\s*,\s*(\w+)\s*\)", src):
        modes[_resolve(arg, names)] = mode
    read_pins = {_resolve(a, names) for a in re.findall(r"digitalRead\s*\(\s*([^()]+?)\s*\)", src)}
    high_pins = {_resolve(a, names) for a in re.findall(r"digitalWrite\s*\(\s*([^,()]+?)\s*,\s*HIGH\s*\)", src)}
    low_pins = {_resolve(a, names) for a in re.findall(r"digitalWrite\s*\(\s*([^,()]+?)\s*,\s*LOW\s*\)", src)}
    written = high_pins | low_pins
    pwm_pins = {_resolve(a, names) for a in re.findall(r"analogWrite\s*\(\s*([^,()]+?)\s*,", src)}

    # 1. Floating input: a switch or button read with plain INPUT and no pull-down resistor.
    # Only for switches and buttons: sensor modules (PIR, IR receiver...) drive their own output, and a
    # false warning here once made the AI "fix" a correct PIR sketch into a wrong one.
    read_names = {}
    for a in re.findall(r"digitalRead\s*\(\s*([^()]+?)\s*\)", src):
        read_names.setdefault(_resolve(a, names), set()).add(a.strip())
    for pin in sorted(read_pins):
        named_switch = any(SWITCH_NAME.search(n) for n in read_names.get(pin, ()))
        unnamed = all(re.fullmatch(r"A?\d+", n) for n in read_names.get(pin, {"x"}))
        is_switch = named_switch or (unnamed and SWITCH_WORDS.search(context) and not SENSOR_WORDS.search(context))
        if modes.get(pin) == "INPUT" and is_switch and not PULL_DOWN.search(context + code):
            warnings.append(
                f"Pin {pin} is read with pinMode INPUT but nothing pulls it HIGH or LOW, so it 'floats' and gives "
                f"random readings (in simulators it usually reads LOW all the time). If the switch or button connects "
                f"pin {pin} to GND, use pinMode({pin}, INPUT_PULLUP) and treat LOW as pressed/ON.")

    # 2. Output turned on but never off (a blink that never blinks).
    # Pins written with a variable value (digitalWrite(pin, state)) can go LOW, and array pins such as
    # segmentPins[0] count as switched LOW when the array is switched LOW in a loop (segmentPins[i], LOW).
    varied = {_resolve(a, names) for a, v in re.findall(r"digitalWrite\s*\(\s*([^,()]+?)\s*,\s*([^()]+?)\s*\)", src)
              if v.strip() not in ("HIGH", "LOW")}
    array_of = lambda p: p.split("[")[0].strip() if "[" in p else None  # noqa: E731
    low_arrays = {array_of(p) for p in low_pins | varied if array_of(p)}
    if re.search(r"\bdelay\s*\(", src):
        stay_on = {_resolve(n, names) for n in names if STAY_ON_NAME.search(n)}
        for pin in sorted(high_pins - low_pins - varied - stay_on):
            if pin not in pwm_pins and array_of(pin) not in low_arrays:
                # An ultrasonic sensor's trigger needs a 10 us pulse: Thiran Lite left it HIGH in 6 of 70 distance
                # sketches, and the plain message did not get it fixed (audit 2026-10-06 11:43, #9).
                trig = next((n for n, p in names.items() if p == pin and re.search(r"trig", n, re.I)), None)
                if trig and "pulseIn" in src:
                    warnings.append(f"The ultrasonic sensor's trigger pin ({trig}, pin {pin}) goes HIGH but never back "
                                    f"to LOW, so the sensor never gets its short start pulse and the distance is wrong. "
                                    f"Before pulseIn, write: digitalWrite({trig}, LOW); delayMicroseconds(2); "
                                    f"digitalWrite({trig}, HIGH); delayMicroseconds(10); digitalWrite({trig}, LOW);")
                else:
                    warnings.append(f"Pin {pin} is switched HIGH but never switched LOW, so it will stay on and never blink or change.")

    # 3. Dimming (analogWrite) on a pin that cannot do PWM.
    pwm_ok = PWM_PINS.get(board)
    if pwm_ok:
        for pin in sorted(pwm_pins):
            if pin.isdigit() and int(pin) not in pwm_ok:
                warnings.append(f"analogWrite on pin {pin}: that pin cannot do PWM on this board, so it will only switch fully on or off. "
                                f"Use one of these pins instead: {', '.join(str(p) for p in sorted(pwm_ok))}.")

    # 4. Pins 0 and 1 are the USB serial line (on the Uno, Nano and Mega; the ESP32's are GPIO 1 and 3).
    for pin in ("0", "1") if board.startswith("arduino:avr") else ():
        if pin in modes or pin in written:
            warnings.append(f"Pin {pin} is used for a part, but pins 0 and 1 carry the USB serial connection. Uploading and Serial Monitor can fail. Use another pin.")

    # 5. digitalWrite on a pin that was never set as OUTPUT (the LED glows only very dimly).
    for pin in sorted(written):
        if pin not in modes and pin.isdigit():
            warnings.append(f"Pin {pin} is used with digitalWrite but has no pinMode({pin}, OUTPUT) in setup(), so an LED on it will only glow very dimly.")

    # 7. One pin set up as an input and as an output (seen in testing: a button and a relay both on pin 7).
    all_modes = {}
    for arg, mode in re.findall(r"pinMode\s*\(\s*([^,()]+?)\s*,\s*(\w+)\s*\)", src):
        all_modes.setdefault(_resolve(arg, names), set()).add(mode)
    both = set()
    for pin, found in sorted(all_modes.items()):
        if "OUTPUT" in found and found & {"INPUT", "INPUT_PULLUP"}:
            both.add(pin)
            warnings.append(f"Pin {pin} is set up both as an input and as an output, but one pin cannot do both jobs. "
                            f"Give each part (for example the button and the output it controls) its own pin.")

    # 10. One pin given to two names, at least one of them driving a part (Thiran Lite gave pins 10 and 11 to two
    # motor connections each, 2026-10-05): the two parts would share one pin. Two names that only read one pin are
    # harmless (an encoder's push switch also called the reset button).
    used = set(re.findall(r"\b(?:pinMode|digitalWrite|digitalRead|analogWrite|analogRead|tone|noTone|pulseIn)\s*\(\s*(\w+)", src))
    used |= set(re.findall(r"\.attach\s*\(\s*(\w+)", src))
    drives = set(re.findall(r"\b(?:digitalWrite|analogWrite|tone|noTone)\s*\(\s*(\w+)", src))
    drives |= set(re.findall(r"pinMode\s*\(\s*(\w+)\s*,\s*OUTPUT\b", src)) | set(re.findall(r"\.attach\s*\(\s*(\w+)", src))
    by_pin = {}
    for name, pin in names.items():
        if name in used:
            by_pin.setdefault(pin, []).append(name)
    for pin, shared in sorted(by_pin.items()):
        if len(shared) > 1 and pin not in both and any(n in drives for n in shared):
            warnings.append(f"Pin {pin} is given to two names ({shared[0]} and {shared[1]}), so two parts would share one "
                            f"pin. Give each part its own pin.")

    # 12. A command's own name where the pin belongs: tone([[tone]], 1000) became tone(tone, 1000) once filled in
    # (the full Thiran put a blank in the wrong place, 2026-10-06). It compiles, and the buzzer stays silent.
    PIN_FUNCS = r"tone|noTone|digitalWrite|digitalRead|analogWrite|analogRead|pinMode|pulseIn"
    for func, arg in re.findall(r"\b(" + PIN_FUNCS + r")\s*\(\s*(" + PIN_FUNCS + r"|delay|millis)\s*[,)]", src):
        warnings.append(f"{func}({arg}, ...): the first value must be the pin (such as buzzerPin or 8), not the name "
                        f"of a command.")

    # 13. A DC motor driver's enable pin set as an output but never switched on: the motor never turns. The full
    # Thiran's robot car wired ENA and ENB to pins 5 and 11 and never wrote them (2026-10-06). A stepper driver's
    # (A4988, DRV8825) enable is active LOW, so there a pin left LOW is right.
    stepper = re.search(r"\bstep\w*\b|\bdir(ection)?\w*\b|stepper|a4988|drv8825", src, re.I)
    for name in ([] if stepper else re.findall(r"pinMode\s*\(\s*(\w+)\s*,\s*OUTPUT\s*\)", src)):
        if re.search(r"^(en[ab]?|ena|enb)(_?pin)?\d*$|^enable", name, re.I) and not re.search(
                r"\b(?:digitalWrite|analogWrite)\s*\(\s*" + re.escape(name) + r"\b", src):
            warnings.append(f"{name} (the motor driver's enable pin) is set as an output but never switched on, so the "
                            f"motor never turns: add digitalWrite({name}, HIGH), or analogWrite({name}, speed) to set "
                            f"its speed.")

    # 14. Serial used but never started: the Serial Monitor stays empty. 31 of 907 sketches in the audits of
    # 2026-10-05 did this (mostly Thiran Lite's distance sketches).
    if re.search(r"\bSerial\.(?:print|println|write|printf)\s*\(", src) and not re.search(r"\bSerial\.begin\s*\(", src):
        warnings.append("The sketch prints with Serial but never starts it, so the Serial Monitor stays empty: add "
                        "Serial.begin(9600); at the start of setup() (115200 on an ESP32, matching the Serial Monitor).")

    # 15. millis() kept in an int: on the Uno, Nano and Mega an int holds at most 32767, so the time runs over after
    # about 32 seconds and the timing breaks (seen in Thiran Lite's code). On an ESP32 an int is big enough.
    if board.startswith("arduino:avr"):
        for var in dict.fromkeys(re.findall(r"\b(\w+)\s*=\s*millis\s*\(\s*\)", src)):
            if re.search(r"\b(?:unsigned\s+)?(?:int|short|word)\s+" + re.escape(var) + r"\b", src):
                warnings.append(f"{var} holds millis() but is an int, which runs over after about 32 seconds on this "
                                f"board: declare it as unsigned long {var}.")

    # 16. analogWrite given a raw analogRead value: the reading goes up to 1023, analogWrite only to 255, so the
    # brightness jumps around (seen 5 times in Thiran Lite's dimmer sketches).
    raw = set(re.findall(r"\b(\w+)\s*=\s*analogRead\s*\([^()]*\)\s*;", src))
    for arg in re.findall(r"analogWrite\s*\(\s*[^,()]+,\s*([^()]+?|analogRead\s*\([^()]*\))\s*\)", src):
        arg = arg.strip()
        changed = arg in raw and (len(re.findall(r"\b" + re.escape(arg) + r"\s*(?:=(?!=)|/=|>>=)", src)) > 1)
        if arg.startswith("analogRead") or (arg in raw and not changed):
            top, div = ("4095", "16") if board.startswith("esp32") else ("1023", "4")
            warnings.append(f"analogWrite gets the raw reading ({arg}), which goes up to {top}, but analogWrite only "
                            f"takes 0 to 255: use map({arg}, 0, {top}, 0, 255) or {arg} / {div}.")
            break

    # 23. digitalWrite given a brightness (0 to 255) instead of HIGH or LOW: it compiles, but the LED is only ever fully
    # on or off. The full Thiran dimmed an LED with a knob this way (practice, 2026-10-11): a map() or analogRead()
    # value, a fade loop's counter up to 255, or a number above 1.
    levels = set(re.findall(r"\b(\w+)\s*=\s*(?:map|analogRead|constrain)\s*\(", src))
    levels |= set(re.findall(r"\bfor\s*\(\s*(?:\w+\s+)?(\w+)\s*=[^;]*;\s*\w+\s*<=?\s*25[56]\b", src))
    for pin, arg in re.findall(r"digitalWrite\s*\(\s*([^,()]+?)\s*,\s*((?:map|analogRead)\s*\([^()]*\)|[^()]+?)\s*\)", src):
        arg = arg.strip()
        if arg in levels or (arg.isdigit() and int(arg) > 1) or re.match(r"(map|analogRead)\s*\(", arg):
            pwm = PWM_PINS.get(board)
            where = f" (on this board: {', '.join(str(p) for p in sorted(pwm))})" if pwm else ""
            warnings.append(f"digitalWrite({pin}, {arg}) can only switch fully on or off, so the brightness never changes: "
                            f"use analogWrite on a PWM pin{where}.")
            break

    # 17. The ESP32's GPIO 34 to 39 are input-only and have no internal pull-up or pull-down resistor. The full
    # Thiran's MQTT door sensor used INPUT_PULLUP on GPIO 34 (2026-10-06): the pin floats and sends random messages.
    # 18. GPIO 6 to 11 are wired to the ESP32's own flash memory: using them crashes the board.
    if board.startswith("esp32"):
        free = "4, 13, 14, 25, 26, 27, 32 or 33"
        for pin, mode in sorted(modes.items()):
            if pin in ("34", "35", "36", "37", "38", "39") and mode in ("INPUT_PULLUP", "INPUT_PULLDOWN"):
                warnings.append(f"GPIO {pin} on the ESP32 has no internal pull-up or pull-down resistor (GPIO 34 to 39 "
                                f"are input-only), so {mode} does nothing there and a button or switch on it gives "
                                f"random readings. Use another pin such as {free}.")
            elif pin in ("34", "35", "36", "37", "38", "39") and mode == "OUTPUT":
                warnings.append(f"GPIO {pin} on the ESP32 is input-only (GPIO 34 to 39 cannot drive anything), so "
                                f"nothing will switch on. Use another pin such as {free}.")
            elif pin in ("6", "7", "8", "9", "10", "11"):
                warnings.append(f"GPIO {pin} on the ESP32 is wired to its own flash memory (GPIO 6 to 11), so using "
                                f"it crashes the board. Use another pin such as {free}.")
        # 23. Deep sleep started in setup() while loop() holds the work: loop() never runs, because a woken ESP32
        # starts again at setup(). Thiran Lite's light logger did this in 4 of 15 deep-sleep sketches (2026-10-05/06).
        setup_code, loop_code = _body(src, "setup"), _body(src, "loop")
        if setup_code and "esp_deep_sleep_start" in setup_code and loop_code and re.search(r"\w+\s*\(", loop_code):
            warnings.append("setup() puts the ESP32 into deep sleep, so loop() never runs: after waking up, the ESP32 "
                            "starts again at setup(). Do the reading and printing in setup(), before "
                            "esp_deep_sleep_start(), and leave loop() empty.")

    # 19. A web page sent by hand with no empty line after the HTTP headers: the browser cannot tell where the page
    # starts. The full Thiran's "LED from my phone" did this in two audits (2026-10-05 and 06).
    if re.search(r'(\w+)\.println\(\s*"HTTP/1\.[01] \d{3}[^"\\]*"\s*\)\s*;(?:\s*\1\.println\(\s*"[\w-]+:[^"]*"\s*\)\s*;)*'
                 r'\s*\1\.print(?:ln)?\(\s*"\s*<', src):
        warnings.append("The web page's reply has no empty line after its headers (HTTP/1.1 200 OK, Content-type), so "
                        "the browser cannot tell where the page starts and may show nothing: add client.println(); "
                        "after the last header line.")

    # 20. Two thresholds (on above 30, off below 28) and then an else that does the same as one of them: in between,
    # the output follows that branch, so the gap (hysteresis) is gone and the relay clicks on and off around one
    # temperature. Thiran Lite did this in 4 of 8 answers to "above 30 C on, below 28 C off" (2026-10-05 and 06).
    block = r"\{((?:[^{}]|\{[^{}]*\})*)\}"
    chain = (r"\bif\s*\(\s*(\w+)\s*(>=?|<=?)\s*([\w.]+)\s*\)\s*" + block + r"\s*else\s+if\s*\(\s*\1\s*(>=?|<=?)\s*"
             r"([\w.]+)\s*\)\s*" + block + r"\s*else\s*" + block)
    pin_writes = lambda b: {(_resolve(p, names), v.strip()) for p, v in  # noqa: E731
                            re.findall(r"digitalWrite\s*\(\s*([^,()]+?)\s*,\s*([^()]+?)\s*\)", b)}
    for var, op1, t1, b1, op2, t2, b2, b3 in re.findall(chain, src):
        if op1[0] == op2[0] or t1 == t2:
            continue
        w1, w2, w3 = pin_writes(b1), pin_writes(b2), pin_writes(b3)
        # Only an else that copies one branch: a third zone with its own output (a green LED in between) is fine.
        copy = w3 if w3 and (w3 <= w1 or w3 <= w2) else set()
        lost = [(p, v) for p, v in copy if v in ("HIGH", "LOW") and (
            ((p, v) in w1 and (p, {"HIGH": "LOW", "LOW": "HIGH"}[v]) in w2) or
            ((p, v) in w2 and (p, {"HIGH": "LOW", "LOW": "HIGH"}[v]) in w1))]
        if lost:
            warnings.append(f"Between the two limits ({var} {op1} {t1} and {var} {op2} {t2}) the last else switches pin "
                            f"{lost[0][0]} {lost[0][1]} again, so the gap between them does nothing and the output "
                            f"clicks on and off around one value. Remove that else: in between, change nothing (this "
                            f"gap is called hysteresis).")
            break

    # 21. Outputs that are only ever switched LOW: nothing ever turns on. Thiran Lite's traffic light switched each
    # light off at the end of its phase and never on (2026-10-06), and two distance sketches never sent the trigger.
    outputs = [a for a, m in re.findall(r"pinMode\s*\(\s*([^,()]+?)\s*,\s*(\w+)\s*\)", src) if m == "OUTPUT"]
    if outputs and re.search(r"digitalWrite\s*\([^,()]+,\s*LOW\s*\)", src) and not re.search(
            r"digitalWrite\s*\([^,()]+,(?!\s*LOW\s*\))[^()]+?\)", src) and not re.search(
            r"\b(analogWrite|tone|ledc\w*|shiftOut)\s*\(|(?<!Serial)\.(write|attach|show|begin)\s*\(|\bWire\.|\bSPI\.", src):
        trig = next((o for o in outputs if re.search(r"trig", o, re.I)), None)
        if trig and "pulseIn" in src:
            warnings.append(f"The ultrasonic sensor's trigger pin ({trig}) is only ever switched LOW, so the sensor never "
                            f"gets its short start pulse and the distance is wrong. Before pulseIn, write: "
                            f"digitalWrite({trig}, LOW); delayMicroseconds(2); digitalWrite({trig}, HIGH); "
                            f"delayMicroseconds(10); digitalWrite({trig}, LOW);")
        else:
            warnings.append(f"The sketch sets {', '.join(dict.fromkeys(outputs))} as output(s) but only ever switches "
                            f"them LOW, so nothing ever turns on: add digitalWrite(..., HIGH) where each one should "
                            f"switch on.")

    # 22. A blink that switches off at the end of loop() and straight back on at its start: off for a few microseconds,
    # so it looks always on. Thiran Lite's "fix" for "the LED never turns off" added only digitalWrite(led, LOW),
    # three times (2026-10-04 to 06). Straight-line loops only (no if, for, while or switch).
    body = re.search(r"void\s+loop\s*\(\s*\)\s*\{(.*)\}\s*$", src, re.S)
    if body and not re.search(r"\b(if|for|while|switch|return)\b", body.group(1)):
        steps = [s.strip() for s in body.group(1).split(";") if s.strip()]
        write = r"digitalWrite\s*\(\s*([^,()]+?)\s*,\s*(HIGH|LOW)\s*\)$"
        first, last = (re.match(write, steps[0]), re.match(write, steps[-1])) if steps else (None, None)
        if first and last and first.group(1) == last.group(1) and first.group(2) != last.group(2) and any(
                re.match(r"delay\s*\(", s) for s in steps):
            pin = _resolve(last.group(1), names)
            warnings.append(f"Pin {pin} is switched {last.group(2)} at the end of loop() and {first.group(2)} again "
                            f"right at its start, with no delay in between, so it stays {last.group(2)} for only a few "
                            f"microseconds and seems never to change: add a delay after digitalWrite({last.group(1)}, "
                            f"{last.group(2)}).")

    # 11. pinMode with a number where INPUT, OUTPUT or INPUT_PULLUP belongs (seen in Thiran Lite's code).
    for arg, value in re.findall(r"pinMode\s*\(\s*([^,()]+?)\s*,\s*(\d+)\s*\)", src):
        warnings.append(f"pinMode({arg}, {value}): the second value must be INPUT, OUTPUT or INPUT_PULLUP, not a number.")

    # 8. A buzzer switched only with digitalWrite: simulators and passive buzzers stay silent without tone().
    if "tone(" not in src:
        for a in re.findall(r"digitalWrite\s*\(\s*([^,()]+?)\s*,", src):
            if BUZZER_NAME.search(a):
                pin = _resolve(a, names)
                warnings.append(f"The buzzer on pin {pin} is only switched with digitalWrite. A steady HIGH makes no sound "
                                f"in simulators or on a passive buzzer: use tone({pin}, 1000) to start the sound and "
                                f"noTone({pin}) to stop it.")
                break

    # 9. A 7-segment digit table that lights the wrong segments for some digits.
    wrong = digit_table_problems(src)
    if wrong:
        anode = wrong[0][2]
        rows = "; ".join(f"{d}: {{{','.join(s if not anode else str(1 - int(s)) for s in want)}}}" for d, want, _ in wrong)
        warnings.append(f"The 7-segment digit table lights the wrong segments for {', '.join(str(d) for d, _, _ in wrong)}. "
                        f"With the segments in the order A B C D E F G, the right rows are {rows}"
                        + (" (inverted, for a common-anode display)" if anode else "") + ".")

    # 6. digitalWrite on a pin that was set as an input (a learner's mistake seen in testing).
    for pin in sorted(written):
        if modes.get(pin) in ("INPUT", "INPUT_PULLUP") and pin not in read_pins:
            warnings.append(f"Pin {pin} is set with pinMode({pin}, {modes[pin]}) but the code switches it with digitalWrite. "
                            f"An output such as an LED needs pinMode({pin}, OUTPUT); on an input pin it glows very dimly at most.")

    warnings += keypad_problems(src, names)
    return warnings


def _split_args(text):
    """The values between a call's brackets, split at the commas that are not inside inner brackets or quotes."""
    parts, depth, cur, quote = [], 0, "", None
    for ch in text:
        if quote:
            quote = None if ch == quote else quote
        elif ch in "\"'":
            quote = ch
        elif ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
        elif ch == "," and depth == 0:
            parts.append(cur.strip())
            cur = ""
            continue
        cur += ch
    return parts + [cur.strip()] if cur.strip() else parts


I2C_CODE = re.compile(r"#include\s*<(?:Wire|LiquidCrystal_I2C|Adafruit_SSD1306|U8g2lib|RTClib|Adafruit_BMP280|MPU6050)"
                      r"[^>]*>|\bWire\.begin\b")


def keypad_problems(src, names):
    """24. A keypad on the Keypad library. The full Thiran's door lock (the owner's chat, 2026-10-13) declared
    const byte ROWS[4] = {1, 1, 1, 1}; and gave ROWS and COLS as the keypad's size in 11 sketches: it compiles (the
    compiler only warns), and no key is ever read (or the board keeps resetting). Practice also put a keypad on pin 0,
    and one keypad line on the LED's pin 13. The library sets the keypad pins itself, so only other parts count."""
    kp = re.search(r"\bKeypad(?:4495)?\s+\w+\s*(?:=\s*Keypad(?:4495)?\s*)?\(([^;]*)\)\s*;", src)
    if not kp:
        return []
    args = _split_args(kp.group(1))
    arrays = {name: (kind, [v.strip() for v in values.split(",") if v.strip()])
              for kind, name, values in re.findall(r"\b((?:const\s+)?(?:unsigned\s+)?(?:byte|int|uint8_t|short|long|word))"
                                                   r"\s+(\w+)\s*\[[^\]]*\]\s*=\s*\{([^{}]*)\}", src)}
    found = []
    sizes = [a for a in args[3:5] if a in arrays]
    if len(args) == 5 and sizes:
        found.append(f"Keypad(...) gets {' and '.join(sizes)} as arrays, but its last two values are the numbers of rows "
                     f"and columns: declare them as plain numbers, const byte ROWS = 4; const byte COLS = 4;. It compiles, "
                     f"but the keypad never reads a key.")
    pin_arrays = [a for a in args[1:3] if a in arrays]
    wide = [a for a in pin_arrays if re.search(r"\b(int|short|long|word)\b", arrays[a][0])]
    if wide:
        found.append(f"{' and '.join(wide)} {'is an int array' if len(wide) == 1 else 'are int arrays'}, but the Keypad "
                     f"library needs byte arrays (byte {wide[0]}[4] = {{...}};): with int it reads the wrong pins, and "
                     f"keys go missing.")
    lines = {}  # keypad pin -> the array it is in
    for name in pin_arrays:
        for v in arrays[name][1]:
            lines.setdefault(_resolve(v, names), name)
    on_serial = [p for p in ("0", "1") if p in lines]
    if on_serial:
        found.append(f"The keypad uses pin{'s' if len(on_serial) > 1 else ''} {' and '.join(on_serial)}, but pins 0 and 1 "
                     f"carry the USB serial connection, "
                     f"so the keypad and the Serial Monitor disturb each other. Use other pins.")
    own = {v for name in pin_arrays for v in arrays[name][1]}
    others = {}
    for arg in re.findall(r"\b(?:pinMode|digitalWrite|digitalRead|analogWrite|analogRead|tone|noTone|pulseIn)\s*\(\s*"
                          r"([^,()]+?)\s*[,)]", src) + re.findall(r"\.attach\s*\(\s*([^,()]+?)\s*[,)]", src):
        if "[" not in arg and arg.strip() not in own:
            others.setdefault(_resolve(arg, names), arg.strip())
    for name, (kind, values) in arrays.items():  # another part's pin list, such as a 7-segment display's segmentPins
        if name not in pin_arrays and re.search(r"pin", name, re.I):
            for v in values:
                others.setdefault(_resolve(v, names), name)
    # Pins given to a part when it is created: a parallel LCD (all of them), a NeoPixel strip (the second value), a DHT
    for part, picks in (("LiquidCrystal", slice(None)), ("Adafruit_NeoPixel", slice(1, 2)), ("DHT", slice(0, 1))):
        for m in re.finditer(r"\b" + part + r"\s+(\w+)\s*\(([^;]*)\)\s*;", src):
            for v in _split_args(m.group(2))[picks]:
                others.setdefault(_resolve(v, names), f"the {m.group(1)} pin")
    if I2C_CODE.search(src):
        others.setdefault("A4", "the I2C bus (SDA)")
        others.setdefault("A5", "the I2C bus (SCL)")
    for pin in sorted(lines, key=lambda p: (len(p), p)):
        if pin in others and pin not in on_serial:
            found.append(f"Pin {pin} is a keypad line ({lines[pin]}) and also {others[pin]}, so two parts share one pin "
                         f"and neither works. Give the keypad 8 pins of its own.")
    return found
