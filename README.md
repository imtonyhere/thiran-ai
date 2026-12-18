# Thiran AI

*Thiran (திறன்) is Tamil for skill, and in physics, power.*

**A private electronics tutor that lives on your own computer.** Thiran AI teaches Arduino and electronics to
beginners and kids, project by project. It runs completely offline: no account, no cloud, and nothing you type or
build ever leaves your computer.

- **Learn by doing.** Thiran explains the idea and the wiring, then gives you the code with a few blanks to fill in
  yourself. Three levels: Kid, Beginner and Maker.
- **Code that really compiles.** Every Arduino program Thiran writes (Uno, Nano, Mega and ESP32) is checked with the
  official Arduino compiler. When the compiler finds a mistake, Thiran corrects its own code (up to two tries).
- **See and practise the circuit.** A picture of the finished circuit on a breadboard, a photo check of your own
  wiring, and a Practice Lab where you build it yourself on a virtual breadboard.
- **Gets better by itself.** When your computer rests (plugged in, nobody using it), Thiran practises the answers it
  got wrong in your chats and learns teaching rules from them, only on your computer. It stops the moment you are back.
- **From your phone too.** Phones and tablets on the same Wi-Fi can use Thiran through the browser, protected by an
  access code. The computer does the thinking.

## What you need

| | **Thiran** | **Thiran Lite** |
|---|---|---|
| For | the best teaching | older or smaller computers |
| Windows | Windows 10 or 11, 64-bit | Windows 10 or 11, 64-bit |
| Memory (RAM) | 16 GB | 8 GB |
| Graphics card | 8 GB (NVIDIA works best; 6 GB works but slower) | not needed; any graphics card makes it faster |
| Free disk space | about 9 GB | about 6 GB |
| Internet | not needed | not needed |

On a computer without a graphics card, Thiran Lite takes about half a minute before the first answer of a new chat.
After that it writes faster than you read.

## Install

[The download link and steps follow with the first release.]

Everything Thiran needs is inside the download. Setup installs it without downloading anything else.

## Using it from a phone or tablet

1. Start Thiran AI on the computer.
2. Click Thiran AI's icon by the clock. The menu shows the address for your phone (click it to copy) and, when you
   ask, the access code.
3. On the phone (same Wi-Fi), open the address and type the code once.

The first time, Windows may ask whether Thiran AI may use your network: allow it for **private** networks (your
home), not public ones.

## Privacy

- Thiran AI makes no internet connections. The AI runs on your own computer.
- Your chats are saved only on your computer, in Thiran AI's `data` folder (you can switch this off in Settings).
  Photos of your circuits are never saved.
- Other devices need the access code. After five wrong tries a device has to wait a minute.
- Thiran sends nothing by itself. To tell Thiran's maker about a wrong answer or an idea, use **Something wrong?**
  under an answer or **Suggest an improvement** in the menu: you see what goes in (never your other chats, "About me"
  or the access code), and your own email app sends it.

## Good to know

- Thiran is an AI and can be wrong. Check the wiring before you connect power, and ask an adult when mains
  electricity, batteries or motors are involved.
- The compiler check shows that code is valid, not that a circuit is safe.
- Raspberry Pi and Pico Python code gets a grammar check: Thiran reads it but never runs it.
- The Practice Lab works on the computer's screen, not on phones.
- Closing the window keeps Thiran running by the clock, with its brain unloaded so other programs stay fast. Its
  icon there opens it again; **Quit** in that menu closes it completely.

## Suggestions and problems

Use **Something wrong?** or **Suggest an improvement** in Thiran, or open an issue on this GitHub page. Every
suggestion is read. Thiran AI takes ideas and reports, not code;
by sending something you agree that it may be used in Thiran AI. Details: [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Licence

Thiran AI is free to download, use, change and share, also in paid teaching and other paid work. It may never be sold,
under its own name or any other. Changed versions need their own name and logo and must say they are based on
Thiran AI. The full terms are in [`LICENSE.md`](LICENSE.md) (the Apache License 2.0 with these conditions).

Thiran AI is built with the help of many open projects, among them Google DeepMind's Gemma 4 model, llama.cpp and
the Arduino tools. They keep their own licences; see [`CREDITS.md`](CREDITS.md).

## More

The full guide, with every feature explained, is in [`docs/GUIDE.md`](docs/GUIDE.md).
