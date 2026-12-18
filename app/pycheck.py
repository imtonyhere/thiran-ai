# Copyright 2026 imtonyhere. Licence: Apache 2.0 with conditions (never sold; changed versions renamed), see LICENSE.md.
"""Checks for Raspberry Pi Python programs, beyond grammar: names the libraries do not have.

The full Thiran's Pi answers passed the grammar check with functions that do not exist (quality review, 2026-10-06):
button.when.press instead of button.when_pressed, buzzer.tone() on a Buzzer, servo.angle on a plain Servo, and
"from signal import held_timeout". The program is only read (parsed), never run.

gpiozero is not installed on this computer, so its names are listed here from its documentation (gpiozero 2.0). Only
the common classes are checked; a class not listed here is left alone, so an unusual but correct program gets no
false alarm."""
import ast
import difflib
import importlib

# Names every gpiozero device has (Device, GPIODevice, SourceMixin, ValuesMixin, EventsMixin).
COMMON = {"close", "closed", "value", "values", "is_active", "source", "source_delay", "pin", "pin_factory",
          "active_high", "when_activated", "when_deactivated", "wait_for_active", "wait_for_inactive", "active_time",
          "inactive_time", "pull_up", "bounce_time", "namedtuple"}
_SERVO = {"min", "mid", "max", "detach", "min_pulse_width", "max_pulse_width", "frame_width", "pulse_width"}
_ROBOT = {"forward", "backward", "left", "right", "reverse", "stop", "left_motor", "right_motor"}
_ADC = {"raw_value", "voltage", "channel", "differential", "max_voltage", "bits"}
API = {
    "LED": {"on", "off", "toggle", "blink", "is_lit"},
    "PWMLED": {"on", "off", "toggle", "blink", "pulse", "is_lit", "frequency"},
    "RGBLED": {"on", "off", "toggle", "blink", "pulse", "color", "colour", "red", "green", "blue", "is_lit"},
    "Buzzer": {"on", "off", "toggle", "beep"},
    "TonalBuzzer": {"play", "stop", "tone", "octaves", "max_tone", "min_tone", "mid_tone"},
    "Motor": {"forward", "backward", "reverse", "stop", "forward_device", "backward_device", "enable_device"},
    "PhaseEnableMotor": {"forward", "backward", "reverse", "stop", "phase_device", "enable_device"},
    "Robot": _ROBOT, "PhaseEnableRobot": _ROBOT,
    "Servo": _SERVO,
    "AngularServo": _SERVO | {"angle", "min_angle", "max_angle"},
    "OutputDevice": {"on", "off", "toggle"},
    "DigitalOutputDevice": {"on", "off", "toggle", "blink"},
    "PWMOutputDevice": {"on", "off", "toggle", "blink", "pulse", "frequency"},
    "Button": {"is_pressed", "is_held", "when_pressed", "when_released", "when_held", "wait_for_press",
               "wait_for_release", "hold_time", "hold_repeat", "held_time"},
    "MotionSensor": {"motion_detected", "when_motion", "when_no_motion", "wait_for_motion", "wait_for_no_motion",
                     "threshold", "queue_len", "sample_rate", "partial"},
    "LightSensor": {"light_detected", "when_light", "when_dark", "wait_for_light", "wait_for_dark", "threshold",
                    "charge_time_limit", "queue_len", "partial"},
    "LineSensor": {"line_detected", "when_line", "when_no_line", "wait_for_line", "wait_for_no_line", "threshold",
                   "queue_len", "sample_rate", "partial"},
    "DistanceSensor": {"distance", "max_distance", "threshold_distance", "in_range", "when_in_range",
                       "when_out_of_range", "wait_for_in_range", "wait_for_out_of_range", "echo", "trigger",
                       "threshold", "queue_len", "partial"},
    "RotaryEncoder": {"steps", "max_steps", "threshold_steps", "wrap", "when_rotated", "when_rotated_clockwise",
                      "when_rotated_counter_clockwise", "wait_for_rotate", "wait_for_rotate_clockwise",
                      "wait_for_rotate_counter_clockwise", "a", "b"},
    "MCP3008": _ADC, "MCP3004": _ADC, "MCP3002": _ADC, "MCP3208": _ADC, "MCP3204": _ADC, "MCP3202": _ADC,
    "CPUTemperature": {"temperature", "min_temp", "max_temp", "threshold"},
}
# Everything gpiozero exports that a learner may import (classes not in API are imported fine, just not checked).
EXPORTS = set(API) | {
    "Device", "GPIODevice", "CompositeDevice", "CompositeOutputDevice", "InputDevice", "DigitalInputDevice",
    "SmoothedInputDevice", "AnalogInputDevice", "SPIDevice", "InternalDevice", "PolledInternalDevice",
    "LEDBoard", "LEDBarGraph", "LEDCharDisplay", "LEDMultiCharDisplay", "TrafficLights", "ButtonBoard",
    "TrafficLightsBuzzer", "TrafficHat", "TrafficpHat", "FishDish", "PiLiter", "PiLiterBarGraph", "PiTraffic",
    "PiStop", "StatusZero", "StatusBoard", "SnowPi", "PumpkinPi", "JamHat", "Pibrella", "PiHutXmasTree", "Energenie",
    "CamJamKitRobot", "RyanteckRobot", "PololuDRV8835Robot", "TimeOfDay", "PingServer", "LoadAverage", "DiskUsage",
    "MCP3001", "MCP3201", "MCP3301", "MCP3302", "MCP3304", "SourceMixin", "ValuesMixin", "EventsMixin", "HoldMixin",
    "GPIOZeroError", "GPIOZeroWarning", "BadPinFactory", "Factory", "Pin", "Tone", "DeviceClosed"}
HINTS = {("Servo", "angle"): "For angles use AngularServo(pin), which has angle; a Servo takes value from -1 to 1.",
         ("Buzzer", "tone"): "For tones use TonalBuzzer(pin), which has play(tone) and stop().",
         ("Buzzer", "play"): "For tones use TonalBuzzer(pin), which has play(tone) and stop().",
         ("Buzzer", "no_tone"): "For tones use TonalBuzzer(pin), which has play(tone) and stop().",
         ("Button", "when"): "The event names are when_pressed, when_released and when_held."}

# RPi.GPIO, the other common Pi library.
RPI_GPIO = {"setmode", "getmode", "setup", "output", "input", "cleanup", "setwarnings", "PWM", "add_event_detect",
            "remove_event_detect", "event_detected", "add_event_callback", "wait_for_edge", "gpio_function", "BCM",
            "BOARD", "IN", "OUT", "HIGH", "LOW", "PUD_UP", "PUD_DOWN", "PUD_OFF", "RISING", "FALLING", "BOTH",
            "RPI_INFO", "RPI_REVISION", "VERSION", "HARD_PWM", "SERIAL", "SPI", "I2C", "UNKNOWN"}

# Standard modules whose names are checked against this computer's Python, plus the names that exist only on Linux
# (the Pi), which Windows' Python does not have.
STDLIB = {"time", "signal", "math", "random", "datetime", "statistics", "csv", "json", "threading"}
LINUX_ONLY = {"signal": {"pause", "alarm", "setitimer", "getitimer", "siginterrupt", "sigwait", "sigpending",
                         "pthread_kill", "pthread_sigmask", "SIGALRM", "SIGUSR1", "SIGUSR2", "SIGHUP", "SIGKILL",
                         "SIGQUIT", "SIGTSTP", "SIGCONT", "SIGCHLD", "ITIMER_REAL"},
              "time": {"tzset", "clock_gettime", "clock_settime", "clock_getres", "CLOCK_MONOTONIC",
                       "CLOCK_REALTIME", "pthread_getcpuclockid"}}


def _std_has(module, name):
    if name in LINUX_ONLY.get(module, ()):
        return True
    try:
        return hasattr(importlib.import_module(module), name)
    except ImportError:
        return True


def _did_you_mean(name, names):
    """The real name when one is close, as " (did you mean DigitalInputDevice?)" (Thiran Lite wrote DigitalInput)."""
    close = difflib.get_close_matches(name, sorted(names), n=1, cutoff=0.8) or [
        n for n in sorted(names) if n.lower().startswith(name.lower())][:1]
    return f" (did you mean {close[0]}?)" if close else ""


def python_problems(code):
    """Plain-language problems in a Raspberry Pi program; [] when none are found (or the code does not parse)."""
    try:
        tree = ast.parse(code)
    except SyntaxError:
        return []
    problems, classes, modules, gpio = [], {}, set(), set()
    # MicroPython (Pico, ESP32) has its own time module (sleep_ms, ticks_ms): its names are not checked here.
    micro = any(isinstance(n, (ast.Import, ast.ImportFrom)) and any(
        (getattr(n, "module", None) or a.name).split(".")[0] in ("machine", "utime", "rp2", "network", "micropython")
        for a in n.names) for n in ast.walk(tree))
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module == "gpiozero":
            for a in node.names:
                if a.name != "*" and a.name not in EXPORTS:
                    problems.append(f"gpiozero has no {a.name}{_did_you_mean(a.name, EXPORTS)}.")
                classes[a.asname or a.name] = a.name
        elif isinstance(node, ast.ImportFrom) and node.module in STDLIB and not micro:
            for a in node.names:
                if a.name != "*" and not _std_has(node.module, a.name):
                    problems.append(f"The {node.module} module has no {a.name}"
                                    + (" (to wait forever, use from signal import pause, then pause())." if node.module == "signal" else "."))
        elif isinstance(node, ast.Import):
            for a in node.names:
                if a.name == "gpiozero":
                    modules.add(a.asname or "gpiozero")
                if a.name == "RPi.GPIO":
                    gpio.add(a.asname or "RPi.GPIO")

    def class_of(call):
        f = call.func
        if isinstance(f, ast.Name):
            return classes.get(f.id)
        if isinstance(f, ast.Attribute) and isinstance(f.value, ast.Name) and f.value.id in modules:
            return f.attr
        return None
    instances = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.Assign) and isinstance(node.value, ast.Call) and class_of(node.value) in API:
            for t in node.targets:
                if isinstance(t, ast.Name):
                    instances[t.id] = class_of(node.value)
    seen = set()
    for node in ast.walk(tree):
        if not isinstance(node, ast.Attribute) or not isinstance(node.value, ast.Name):
            continue
        name, attr = node.value.id, node.attr
        if name in instances:
            cls = instances[name]
            if attr not in API[cls] | COMMON and (cls, attr) not in seen:
                seen.add((cls, attr))
                problems.append(f"{name}.{attr}: a {cls} has no {attr}. "
                                + HINTS.get((cls, attr), f"Its names are: {', '.join(sorted(API[cls] | {'value', 'close'}))}."))
        elif name in modules and attr not in EXPORTS and ("gpiozero", attr) not in seen:
            seen.add(("gpiozero", attr))
            problems.append(f"gpiozero has no {attr}{_did_you_mean(attr, EXPORTS)}.")
        elif name in gpio and attr not in RPI_GPIO and ("GPIO", attr) not in seen:
            seen.add(("GPIO", attr))
            problems.append(f"{name}.{attr}: RPi.GPIO has no {attr}{_did_you_mean(attr, RPI_GPIO)}.")

    # gpiozero's value is a setting, not a function: Thiran Lite wrote my_servo.value(900) twice (2026-10-06), which
    # stops with an error (a Servo takes -1 to 1). MicroPython's Pin.value() is a function, but Pin is not listed here.
    for node in ast.walk(tree):
        f = getattr(node, "func", None) if isinstance(node, ast.Call) else None
        if isinstance(f, ast.Attribute) and f.attr == "value" and isinstance(f.value, ast.Name) \
                and f.value.id in instances and ("value", f.value.id) not in seen:
            seen.add(("value", f.value.id))
            span = "-1 to 1" if instances[f.value.id] in ("Servo", "Motor") else "0 to 1"
            problems.append(f"{f.value.id}.value(...): in gpiozero, value is a setting, not a function, so the program "
                            f"stops with an error. Write {f.value.id}.value = ... with a number from {span}.")

    # A blink loop that switches the LED off and straight back on: it is off for no time and looks always on.
    # Thiran Lite's gpiozero blink did this (2026-10-06); its Arduino twin is rule 22 in linter.py.
    for node in ast.walk(tree):
        if not isinstance(node, ast.While):
            continue
        steps = []
        for st in node.body:
            call = st.value if isinstance(st, ast.Expr) and isinstance(st.value, ast.Call) else None
            f = call.func if call else None
            name = f.attr if isinstance(f, ast.Attribute) else (f.id if isinstance(f, ast.Name) else "?")
            obj = f.value.id if isinstance(f, ast.Attribute) and isinstance(f.value, ast.Name) else ""
            steps.append((name, obj))
        names = [n for n, _ in steps]
        if "?" in names or "sleep" not in names or not {"on", "off"} <= set(names):
            continue
        switches = [i for i, (n, _) in enumerate(steps) if n in ("on", "off")]
        first, last = steps[switches[0]], steps[switches[-1]]
        if first[1] == last[1] and first[0] != last[0] and "sleep" not in names[switches[-1]:] \
                and "sleep" not in names[:switches[0]]:
            problems.append(f"The loop switches {last[1]} {last[0]} and straight back {first[0]} with no sleep in "
                            f"between, so it looks like it never changes: add sleep(1) after {last[1]}.{last[0]}().")
            break

    # adafruit_dht: temperature and humidity are values, not functions (MicroPython's dht module has the functions).
    # The full Thiran wrote sensor.temperature() in two audits (2026-10-05 and 06): the program stops with an error.
    dht_modules = {a.asname or a.name for n in ast.walk(tree) if isinstance(n, ast.Import)
                   for a in n.names if a.name == "adafruit_dht"}
    dht_classes = {a.asname or a.name for n in ast.walk(tree) if isinstance(n, ast.ImportFrom)
                   and n.module == "adafruit_dht" for a in n.names}
    sensors = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Assign) and isinstance(node.value, ast.Call):
            f = node.value.func
            if (isinstance(f, ast.Attribute) and isinstance(f.value, ast.Name) and f.value.id in dht_modules) or \
                    (isinstance(f, ast.Name) and f.id in dht_classes):
                sensors |= {t.id for t in node.targets if isinstance(t, ast.Name)}
    for node in ast.walk(tree):
        f = getattr(node, "func", None) if isinstance(node, ast.Call) else None
        if isinstance(f, ast.Attribute) and isinstance(f.value, ast.Name) and f.value.id in sensors \
                and f.attr in ("temperature", "humidity") and ("dht", f.attr) not in seen:
            seen.add(("dht", f.attr))
            problems.append(f"{f.value.id}.{f.attr}(): in adafruit_dht, {f.attr} is a value, not a function, so the "
                            f"program stops with an error. Write {f.value.id}.{f.attr} without the brackets.")
    return problems
