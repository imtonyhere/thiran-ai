# Thiran AI: the full guide

A private, offline electronics and coding tutor for makers. It runs on your laptop,
and you use it from your phone's browser on your home network. Nothing goes to the internet.
(The short introduction is in the main `README.md`.)

## Start and stop

**As an app (on the laptop):** double-click the **Thiran AI** shortcut (Leonardo's circle and square with the
Thiran chip) on your desktop. Thiran AI opens in its own window; the loading screen shows while its brain starts.
- **Closing the window keeps Thiran running by the clock**, with its brain unloaded from the graphics card, so games
  and other programs stay fast. The first time, a short message explains this. Click its icon by the clock (under the
  **^** arrow at first: drag it next to the clock to keep it in view) for a small menu: open Thiran AI, the address
  for your phone (click to copy it), the access code, and **Quit** (hold it for a second), which closes Thiran
  completely. **Quit Thiran AI** in the ≡ menu does the same.
- Starting Thiran AI again while it waits by the clock opens the same window.
- The window arranges like any other: drag it to a screen edge or corner, or to the top of the screen for Windows'
  snap layouts, or use the Windows key with the arrow keys.
- Its messages go to `data\logs\server.log` and `data\logs\window.log`.

**In a browser (also from your phone):** double-click `start.bat`. Its window shows the address for your phone
and an **access code**. On your phone (same network), open that address and enter the code once. To stop, close
that window or press Ctrl+C.

## What it does

- **Tutor chat** that teaches project-first. Levels: Kid, Beginner, Maker (in Settings).
- **What I want to learn** (the switcher at the top of the sidebar): Arduino, IoT with ESP32, Raspberry Pi, Robotics, or Automation (PLC).
  Each area changes what Thiran focuses on, which boards you can pick, and the starter questions on the welcome
  screen. Arduino Uno, Nano and Mega code is compile-checked and gets the circuit picture and Practice Lab.
  ESP32 code is compile-checked too (the first ESP32 check takes about 2 minutes, later ones about 1 minute);
  ESP8266 and Pico C code is marked "not checked". Raspberry Pi Python and
  Pico MicroPython code gets a grammar check, and Pi programs also a check for functions the libraries do not have
  (gpiozero's common classes, RPi.GPIO, adafruit_dht: `app/pycheck.py`). The app reads the code but never runs it. For
  non-Arduino boards, Thiran
  describes the wiring in words, because the picture and Lab show an Arduino Uno.
- **Learn by doing** (on by default, switch in Settings): the AI explains the idea and the wiring,
  and you build it. The code comes with a few **blanks** to fill in (Kid 1-2, Beginner 3-4, Maker 5-6; when
  the AI writes too few, the app adds good ones), each with a hint. Press **Check** (or Enter) to see which are
  right (green) or wrong (red), or **Show the answer**. The picture of the finished circuit stays hidden until you tap
  **Show the finished circuit**. Say "just show me", "full code" or "no blanks" to get that answer complete,
  without boxes. When you paste code you wrote
  yourself, the app compiles and checks it first, and the AI points to the problem line instead of
  rewriting your code. (The AI marks blanks as `[[OUTPUT]]`; the app hides any answer the AI
  accidentally puts in a code comment.)
- **Photo check**: send a photo of your circuit and the AI checks the wiring.
- **Compile check**: every complete Arduino sketch is compiled automatically. A few small slips in the AI's own
  code are repaired by the app itself, each only where the compiler points at it and confirmed by compiling again:
  a missing `;` at the end of a line, an `#include` without `.h` or missing for a known library, a command written
  before `setup()`, a sentence of the answer that ended up inside the code, an Arduino word in the wrong capitals
  (`WL_connected`), and a pin name the sketch uses but never declares, when the answer's own circuit plan shows its
  one pin. The code you see is the repaired
  code. Code you write yourself is never repaired: finding that mistake is part of learning. If the sketch still
  fails, the errors go back to the AI, which fixes its own code (up to 2 rounds). Common libraries are
  installed in `runtime/arduino-user` (kept separate from your own Arduino IDE libraries): Servo,
  LiquidCrystal_PCF8574 (with Thiran's own `LiquidCrystal_I2C` adapter in `app/arduino-libraries`, so code written
  for the popular LiquidCrystal I2C library works unchanged), DHT sensor library, Adafruit NeoPixel, LoRa, PubSubClient (MQTT), Adafruit SSD1306/GFX, RTClib, Keypad,
  HX711, IRremote, Adafruit MPU6050, Stepper, SD and Adafruit ILI9341 (with their dependencies).
- **Mistake checker** (`app/linter.py`): catches beginner bugs that still compile, like a switch
  input that "floats", an LED that is never switched off, dimming on a pin that cannot dim, one pin
  used for two parts, or a buzzer switched on with a steady HIGH (silent without `tone()`). It checks ESP32 code
  too, including the ESP32's own pin traps (GPIO 34-39 have no pull-up and cannot drive anything; GPIO 6-11 belong
  to the flash memory), and a web page sent with no empty line after its headers.
  Warnings go back to the AI the same way, and when you report a problem, the AI is told what
  the checker found in its last sketch (or in the sketch you just pasted).
- **Thiran**, our AI: Thiran AI's own tutor (its name, teaching rules and code checkers) around the brain
  of Google DeepMind's open **Gemma 4 12B** model (Apache 2.0 license), which was the best tutor in our
  tests. It runs only on the laptop's graphics card. Click "Thiran" at the top for details.
- **Settings remember your setup** (simulator website, real Arduino, or nothing yet), so the tutor
  talks about the right things.
- **Circuit picture** (phone and computer): when an answer contains a circuit plan, the chat shows a
  picture of the finished circuit on a breadboard. Tap it to zoom. The AI sends one whenever it gives
  wiring, or when you are unsure how to connect something or ask for a picture.
- **Copy the circuit** (buttons under the picture):
  - **Copy for Wokwi**: on [wokwi.com](https://wokwi.com) start a new "Arduino Uno" project, open the
    `diagram.json` tab, select everything and paste. Then paste the sketch into `sketch.ino` and press Play
    to run it. Wokwi uses direct wires, not a breadboard. It has no plain transistor or diode part, so
    those are left out and the note tells you.
  - **Copy build steps (Tinkercad)**: a parts list plus numbered steps to build it by hand in
    Tinkercad Circuits (Tinkercad cannot import circuits from other apps).
- **Practice Lab** (`app/static/lab.js`, **computer only**: open `http://127.0.0.1:8000` on the laptop).
  Under an answer with a circuit, click **Practise in Lab** to build it yourself on a full-size
  breadboard, step by step. Pick parts from the list, drag them around, and click two spots to make a
  wire. Delete removes, R flips, Esc cancels, and Ctrl+wheel zooms. A wrong wire or part turns **red**,
  and the lab asks **"Should I help?"**. Yes fixes just that step. **Build it all** does everything.
  About 40 parts: LED, resistor, push button, slide switch, NPN transistor and diode on the breadboard,
  plus modules next to it (sensors such as DHT22, ultrasonic, PIR, light, sound and gas; inputs such
  as a knob, joystick, keypad and encoder; outputs such as a buzzer, servo, RGB LED, 7-segment,
  NeoPixel and relay; and 16x2/20x4 LCD, OLED, TFT and microSD). The AI describes each circuit in a
  small ```circuit block, which the app checks against the sketch (and for short circuits: a pin wired
  straight to GND or 5V). Small slips in the block are read as meant: "ground" or "5V" written as a part, a
  part used but missing from the list when its name says what it is (led2, R1), and a missing comma, bracket or
  quote. When an answer has no block at all, the app asks the AI for it in one short extra round (shown as a
  "Check report sent to the AI to fix", like the code checks); if none comes even then, the picture and the Lab
  show the circuit worked out from the sketch (LEDs, buttons and knobs). On a phone, the chat says to open it on
  the computer.
- **Sidebar** on the left: switch the learning area at the top, then Search chats (Ctrl+K), New chat, your
  **Recent chats** grouped by Today, Yesterday and Earlier, and at the bottom Settings
  (Ctrl+,) and Lock this device. The panel button at the top folds it away; on a phone it opens as a drawer.
- **Recent chats**: every chat is saved on the laptop in `data/chats`. **New chat** keeps the old one.
  Click one to continue it exactly as you left it, with your filled-in blanks and Lab progress; the bin
  button (shown on hover) deletes a chat after asking. Search (Ctrl+K) finds chats by title. Needs
  "Save chats on the laptop" in Settings (on by default).
- **Think harder** switch for difficult problems (slower, more careful answers).
- **Current code and current board**: two buttons on the right of the chat open a side panel with the newest code
  (your filled-in blanks show there too) or the newest circuit, while the chat stays where it is. Drag its left edge
  to make it wider or narrower.
- **Your log** (top bar): a year of learning as a skyline, and a few numbers about how you did (blanks right the first
  time, projects built in the Lab) and what Thiran checked for you.
- **Something wrong?** (under each answer) and **Suggest an improvement** (≡ menu): tell Thiran's maker about a
  wrong answer or an idea. You see what goes in (that one question with Thiran's answers and the app's checks,
  Thiran's version and settings) and what never does (your other chats, "About me", your name, the access code).
  Your own email app opens with the report; you press Send. Long reports are copied for you to paste in, and
  **Copy the report** works without an email app.

## Getting better by itself

When the whole computer rests (nobody has used the keyboard or mouse for 10 minutes, other programs use little of the
graphics card and processor, no video or full-screen game is on, and it is plugged in), Thiran practises quietly:
- **Its own mistakes.** When an answer in your chats failed the app's checks and Thiran corrected it, the question,
  the wrong answer and the corrected one are kept in the practice library on this computer (`data/library.db`).
  Nothing else from your chats is kept, and deleting a chat deletes them too. Thiran asks itself these questions
  again; a mistake counts as gone when the first answer is right.
- **Rules.** From what still goes wrong, Thiran writes itself a short teaching rule and tests it: the questions are
  asked with and without the rule. A rule is used only when the tests are at least 90% sure it helps and the
  everyday test questions still pass. Afterwards Thiran keeps watching: a rule that brings more mistakes than it
  prevents is switched off again.
- A session lasts about 20 minutes, at most every half hour, and stops within a second when you are back. If the
  window waits by the clock, the brain loads for the session and leaves the graphics card again after it.
- Everything stays on this computer. There are no settings for it: it runs by itself.

(From the source code, `tools/selftest.py`, `tools/improve.py` and `tools/rest_practice.py` do the same by hand with
Thiran AI running; `python tools/improve.py --list` shows every rule.)

## Speed

Thiran writes faster with two helpers that guess the next word-pieces; the brain checks every guess and keeps only
the words it would have written itself, so the answers stay as good (speculative decoding, `drafter_args` in
`config.json`):
- a small drafter, Google's Gemma 4 12B assistant made smaller for Thiran (`models/gemma-4-12b-it-drafter.gguf`);
- copy-ahead (n-gram), which reuses phrases already in the conversation, such as code.

To make room for the drafter on an 8 GB graphics card, the picture reader works on the processor; a photo is read as
sharply and as fast as before. In our tests (RTX 5060 laptop, 8 GB), 40 practice questions took 12% less time and
Think harder 13% less, and the answers did as well in the checks (36 of 40 passed every check, against 34 before). A brain without its drafter (Thiran Lite) uses copy-ahead
only (`copy_ahead_args`).

## Privacy and safety

- The AI engine only listens on `127.0.0.1` (this laptop) and needs a secret key that changes
  on every start, so websites and other devices cannot use it directly.
- The app itself is reachable on your home network and is protected by the access code.
  After 5 wrong tries, that device must wait a minute.
- Thiran AI's server uses only Python's standard library; the app window uses pywebview. Thiran AI makes no
  internet connections (the Arduino compiler's own update check is switched off).
- Chats are saved in your browser and, as text only, in `data/chats` on the laptop for Recent chats
  (switch this off in Settings). Photos are never saved and are not kept after a page reload.
- Arduino code is only compiled on the laptop, never run on it.
- Practice while the computer rests and the rules it learns stay on this computer.
- Reports to Thiran's maker (**Something wrong?**, **Suggest an improvement**) go only through your own email app,
  after you have seen what goes in.

## Folders

| Path | What it is |
|---|---|
| `app/server.py` | Web server: chat, compile check, model switching, access code |
| `app/engine.py` | Starts and stops the AI engine (llama.cpp) |
| `app/compiler.py` | Compiles Arduino sketches with arduino-cli |
| `app/tutor.py` | The tutor's teaching and safety rules |
| `data/lessons.json` | Teaching rules: the ones that came with Thiran AI and the ones it learned on this computer, with how each was tested |
| `data/library.db` | The practice library: the answers Thiran practises (its own mistakes from your chats), one good and one wrong version of each |
| `tools/` | Practice (`selftest.py`, `questions.json`, `rest_practice.py`), rule tests (`improve.py`) and the next-message guesses (`guesses.py`) |
| `app/static/` | The phone page (HTML, CSS, JavaScript) and the Practice Lab (`lab.js`, `lab.css`) |
| `app/static/vendor/` | Free libraries and drawings: wokwi-elements (MIT; Arduino, parts, modules), avr8js (MIT; virtual Arduino chip for running code later), Fritzing parts (CC BY-SA 3.0; breadboard, transistor, diode; "Drawings created with Fritzing") |
| `app/static/vitruvian/` | Leonardo da Vinci's Vitruvian Man (public domain), as the line trace "Da Vinci Vitruvian Man traced.svg" by Transoxsiana, Wikimedia Commons, CC BY-SA 4.0; recoloured for Thiran and shared under the same licence (see `CREDIT.txt`). Used on the welcome screen and in "Thiran is thinking". |
| `app/static/loading/` | The start-up loading screen's frog, ape, early human and half-machine pictures (made by the project owner with Gemini; originals in `design/frames/`). The screen's ring shows the real loading progress, read from the engine's log; each model's last load times are kept in `data/load-times.json` |
| `app/static/symbols/` | Seven schematic symbols (resistor, capacitor, diode, LED, NPN transistor, cell and battery, ground) from Wikimedia Commons, public domain (see `SOURCES.txt`) |
| `app/static/fonts/` | EB Garamond and JetBrains Mono (SIL Open Font License, see the `OFL-*.txt` files), stored here so Thiran works offline |
| `design/maker-ai/` | Thiran's design system (`DESIGN.md`, `tokens.json`); `design/previews/` holds the previews each look was chosen from |
| `config.json` | Models, boards and settings |
| `runtime/` | The llama.cpp engine and arduino-cli (downloaded, not part of the code) |
| `models/` | Thiran's brain: Gemma 4 12B QAT files from Google DeepMind, Apache 2.0 (downloaded, not part of the code) |
| `data/` | Access code, engine log, temporary sketches (created on first start) |

## If something goes wrong

- **New access code:** close Thiran AI, delete `data/settings.json`, and start Thiran AI again.
- **The AI does not start:** read `data/logs/engine.log`.
- **Anything else:** open an issue on the Thiran AI GitHub page and describe what happened.
