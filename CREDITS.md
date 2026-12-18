# Credits

Thiran AI is built on the work of many open projects. Thank you to everyone who made them.

Every part below keeps its own licence. Thiran AI's licence (`LICENSE.md`) covers only Thiran AI's own code, texts and
designs. The full licence texts are in the `licenses` folder of the Thiran AI download.

Thiran AI runs the AI engine and the Arduino tools as separate programs, and loads the brain and the libraries as they
are (only the drafter is made smaller, see below): none of their code is copied into Thiran AI's own files.

Names such as Gemma, Google, NVIDIA, CUDA, Arduino, Adafruit, Microsoft and Vulkan are trademarks of their owners. Thiran AI is an
independent project; it is not made, sponsored or endorsed by them.

## The AI

| Part | Version | Made by | Licence | Source |
|---|---|---|---|---|
| Gemma 4 12B, instruction-tuned, QAT Q4_0 (the **Thiran** brain, with its picture reader) | as published | Google DeepMind | Apache 2.0 | https://huggingface.co/google/gemma-4-12B-it-qat-q4_0-gguf |
| Gemma 4 E2B, instruction-tuned, QAT Q4_0 (the **Thiran Lite** brain, with its picture reader) | as published | Google DeepMind | Apache 2.0 | https://huggingface.co/google/gemma-4-E2B-it-qat-q4_0-gguf |
| Gemma 4 12B assistant (the **Thiran** brain's drafter, which guesses the next words for the brain to check) | made smaller for Thiran AI: 4-bit, its word list 2-bit (from the 8-bit file) | Google DeepMind (GGUF file: Unsloth) | Apache 2.0 | https://huggingface.co/unsloth/gemma-4-12b-it-GGUF |
| llama.cpp, the AI engine (NVIDIA CUDA 13.4 build and Vulkan build) | b11669 | ggml-org and contributors | MIT | https://github.com/ggml-org/llama.cpp/tree/b11669 |
| LLVM OpenMP runtime (`libomp.dll`, inside the engine) | as shipped with llama.cpp b11669 | LLVM Project | Apache 2.0 with LLVM exception | https://github.com/llvm/llvm-project |
| NVIDIA CUDA runtime (`cudart64_13.dll`, `cublas64_13.dll`, `cublasLt64_13.dll`), used only by the engine on NVIDIA graphics cards | 13.4 | NVIDIA | NVIDIA CUDA Toolkit licence: free to pass on, but **not open source** | https://docs.nvidia.com/cuda/eula/ |

## Arduino tools (checking the code)

| Part | Version | Made by | Licence | Source code |
|---|---|---|---|---|
| arduino-cli | 1.5.1 | Arduino | GPL-3.0 | https://github.com/arduino/arduino-cli/tree/v1.5.1 |
| Arduino AVR Boards (Uno, Nano, Mega) | 1.8.8 | Arduino | LGPL-2.1 | https://github.com/arduino/ArduinoCore-avr/tree/1.8.8 |
| avr-gcc compiler: GCC, GNU Binutils, AVR Libc | 7.3.0-atmel3.6.1-arduino7 | GNU Project, Microchip (Atmel), Arduino | GCC: GPL-3.0 with the GCC Runtime Library Exception; Binutils: GPL-3.0; AVR Libc: BSD-3-Clause | https://github.com/arduino/toolchain-avr/tree/7.3.0-atmel3.6.1-arduino7 |
| libiconv-2.dll and libwinpthread-1.dll (inside the avr-gcc compiler) | 1.9.2 and 1.0 | GNU Project; mingw-w64 project | LGPL-2.0; MIT | https://ftp.gnu.org/gnu/libiconv/ ; https://www.mingw-w64.org/ |
| ctags (reads the sketch before it is compiled) | 5.8-arduino11 | Darren Hiebert (Exuberant Ctags), Arduino | GPL-2.0 | https://github.com/arduino/ctags |

The tools that upload programs to a board (avrdude, dfu-util, arduinoOTA) are not included: Thiran AI only checks code.

The GPL and LGPL licences give you the right to the source code of these tools. The exact source archives of these
versions (with GCC's helper libraries GMP, MPFR and MPC, and Atmel's AVR sources) are published next to the Thiran AI
download, on the Thiran AI 1.0 release on GitHub (`thiran-ai-1.0-gpl-sources.zip`, with a read-me and SHA-256
fingerprints), and also on the Internet Archive (item `thiran-ai-1.0`). They are also at the links above.

The popular "LiquidCrystal I2C" library (Frank de Brabander) publishes no licence, so Thiran AI may not pass it on. Thiran AI
brings its own small adapter instead (below), so code written for that library still works.

## Arduino libraries

| Library | Version | Made by | Licence | Source |
|---|---|---|---|---|
| Adafruit BusIO | 1.17.4 | Adafruit | MIT | https://github.com/adafruit/Adafruit_BusIO |
| Adafruit GFX Library | 1.12.6 | Adafruit | BSD | https://github.com/adafruit/Adafruit-GFX-Library |
| Adafruit ILI9341 | 1.6.4 | Adafruit | BSD (stated in its source files) | https://github.com/adafruit/Adafruit_ILI9341 |
| Adafruit MPU6050 | 2.2.9 | Adafruit | BSD | https://github.com/adafruit/Adafruit_MPU6050 |
| Adafruit NeoPixel | 1.15.5 | Adafruit | LGPL-3.0 | https://github.com/adafruit/Adafruit_NeoPixel |
| Adafruit SH110X | 2.1.15 | Adafruit | BSD | https://github.com/adafruit/Adafruit_SH110X |
| Adafruit SSD1306 | 2.5.17 | Adafruit | BSD | https://github.com/adafruit/Adafruit_SSD1306 |
| Adafruit STMPE610 | 1.1.6 | Adafruit | MIT | https://github.com/adafruit/Adafruit_STMPE610 |
| Adafruit TSC2007 | 1.1.2 | Adafruit | BSD | https://github.com/adafruit/Adafruit_TSC2007 |
| Adafruit TouchScreen | 1.1.6 | Adafruit | BSD | https://github.com/adafruit/Adafruit_TouchScreen |
| Adafruit Unified Sensor | 1.1.15 | Adafruit | Apache 2.0 | https://github.com/adafruit/Adafruit_Sensor |
| DHT sensor library | 1.4.7 | Adafruit | MIT | https://github.com/adafruit/DHT-sensor-library |
| HX711 Arduino Library | 0.7.5 | Bogdan Necula, Andreas Motl | MIT | https://github.com/bogde/HX711 |
| IRremote | 4.7.1 | Ken Shirriff, Rafi Khan, Armin Joachimsmeyer | MIT | https://github.com/Arduino-IRremote/Arduino-IRremote |
| Keypad4495 (the keypad library) | 1.1.2 | Andreas Taylor | MIT (licence text in `licenses/MIT-Keypad4495.txt`) | https://github.com/Andy4495/matrix-keypad-library |
| LoRa | 0.8.0 | Sandeep Mistry | MIT | https://github.com/sandeepmistry/arduino-LoRa |
| PubSubClient (MQTT) | 2.8 | Nick O'Leary | MIT | https://github.com/knolleary/pubsubclient (no longer maintained by its author; used because most MQTT examples use it) |
| RTClib | 2.1.4 | Adafruit | MIT | https://github.com/adafruit/RTClib |
| SD | 1.3.0 | Arduino, SparkFun | GPL-3.0 | https://github.com/arduino-libraries/SD |
| Servo | 1.3.0 | Michael Margolis, Arduino | LGPL-2.1 | https://github.com/arduino-libraries/Servo |
| Stepper | 1.1.3 | Arduino | LGPL-2.1 (stated in its source files) | https://github.com/arduino-libraries/Stepper |
| LiquidCrystal_PCF8574 (drives 16x2 and 20x4 LCDs with an I2C backpack) | 2.3.0 | Matthias Hertel | BSD-3-Clause | https://github.com/mathertel/LiquidCrystal_PCF8574 |
| LiquidCrystal I2C (Thiran AI adapter): the familiar `lcd.init()`, `lcd.backlight()` commands, passed on to LiquidCrystal_PCF8574 | 1.0.0 | imtonyhere, written for Thiran AI | MIT | `app/arduino-libraries/LiquidCrystal_I2C` |

## Python and the app window

| Part | Version | Made by | Licence | Source |
|---|---|---|---|---|
| Python (Windows embeddable package) | 3.14.8 | Python Software Foundation | PSF-2.0 | https://www.python.org/ |
| pywebview | 6.2.1 | pywebview contributors | BSD-3-Clause | https://pywebview.flowrl.com/ |
| Python.NET (pythonnet) | 3.2.0 | Python.NET contributors | MIT | https://pythonnet.github.io/ |
| clr-loader | 0.3.1 | Benedikt Reinartz | MIT | https://github.com/pythonnet/clr-loader |
| cffi | 2.1.1 | Armin Rigo, Maciej Fijalkowski and contributors | MIT-0 | https://cffi.readthedocs.io/ |
| pycparser | 3.0 | Eli Bendersky | BSD-3-Clause | https://github.com/eliben/pycparser |
| Bottle | 0.13.4 | Marcel Hellkamp | MIT | https://bottlepy.org/ |
| proxy_tools | 0.1.0 | Jonathan Tushman | MIT | https://github.com/jtushman/proxy_tools |
| typing_extensions | 4.16.0 | Python Software Foundation | PSF-2.0 | https://github.com/python/typing_extensions |
| Microsoft WebView2 SDK files (`Microsoft.Web.WebView2.Core.dll`, `Microsoft.Web.WebView2.WinForms.dll`, `WebView2Loader.dll`), brought along by pywebview and also used by the installer's window | 1.0.3856.49 | Microsoft | BSD-style (text: `licenses/Microsoft-WebView2-SDK.txt`) | https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3856.49 |

The app window uses the Microsoft Edge WebView2 Runtime, which is part of Windows 10 and 11. It is not included in the
Thiran AI download.

## In the app: the virtual breadboard, drawings and fonts

| Part | Made by | Licence | Source |
|---|---|---|---|
| avr8js 0.21.1 (runs Arduino programs in the Practice Lab) | Uri Shaked | MIT | https://github.com/wokwi/avr8js |
| @wokwi/elements (the part drawings in the Practice Lab) | Uri Shaked | MIT | https://github.com/wokwi/wokwi-elements |
| Fritzing part drawings (breadboard, diode, NPN transistor), unchanged. Credit: "Drawings created with Fritzing" | Fritzing project | CC BY-SA 3.0 (text: `licenses/CC-BY-SA-3.0.txt`) | https://fritzing.org/ |
| EB Garamond font | The EB Garamond Project Authors | SIL Open Font License 1.1 | https://github.com/octaviopardo/EBGaramond12 |
| JetBrains Mono font | The JetBrains Mono Project Authors | SIL Open Font License 1.1 | https://github.com/JetBrains/JetBrainsMono |
| Noto Serif Tamil font (the Tamil letters: the Kural, the name, the Tamil word in the drawing) | The Noto Project Authors | SIL Open Font License 1.1 (text: `app/static/fonts/OFL-NotoSerifTamil.txt`) | https://github.com/notofonts/tamil |
| Vitruvian Man | Leonardo da Vinci, about 1490 | Public domain | Gallerie dell'Accademia, Venice |
| Vitruvian Man tracing ("Da Vinci Vitruvian Man traced.svg" by Transoxsiana), changed for Thiran AI (white background, parts named, the groin removed; `app/static/vitruvian/CREDIT.txt`) | Transoxsiana, Wikimedia Commons | CC BY-SA 4.0 (text: `licenses/CC-BY-SA-4.0.txt`) | https://commons.wikimedia.org/wiki/File:Da_Vinci_Vitruvian_Man_traced.svg |
| Thiran AI's changed version of the tracing (`vitruvian.svg`) | Thiran AI, based on the tracing above | CC BY-SA 4.0 (the same licence) | this repository |
| Circuit symbols (resistor, capacitor, diode, LED, NPN transistor, cell and battery, ground) | Wikimedia Commons authors (Knutux, Pyfisch, Citypeek, Jjbeard and others) | Public domain | https://commons.wikimedia.org/ (file names in `app/static/symbols/SOURCES.txt`) |
| Start-up pictures (frog, ape, early human, half human and half machine), made with Google Gemini by Thiran AI's creator | Thiran AI's creator, with Google Gemini (Google's generative-AI terms apply to the output; the three Gemini files keep their SynthID watermark and C2PA credentials) | part of Thiran AI (see `LICENSE.md`) | `app/static/loading/` in this repository |

## The installer

`Thiran AI Setup.exe` is Thiran AI's own program, built with the C# compiler that comes with Windows (.NET Framework);
its window uses the Microsoft WebView2 files listed above.
