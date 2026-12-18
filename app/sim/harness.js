// Copyright 2026 imtonyhere. Licence: Apache 2.0 with conditions (never sold; changed versions renamed), see LICENSE.md.
// The virtual Arduino Uno for behaviour tests (owner, 2026-10-16: "start with the virtual arduino tests";
// reports/small-error-spotter-research.md). app/simulate.py serves this page to Microsoft Edge without a window: the
// compiled sketch runs on avr8js (MIT, app/static/vendor/avr8js), the test presses buttons and turns knobs at given
// times, and every change of the watched pins and every byte printed on Serial is written back as JSON.
// Parts that answer the sketch, written for Thiran AI from the parts' data sheets (owner, 2026-10-16: "go offline,
// add lcd servo and distance sensor"):
// - an HC-SR04 distance sensor: after each trigger pulse on TRIG, ECHO goes HIGH for 58 µs per centimetre;
// - a 16x2 or 20x4 LCD with an I2C backpack (a PCF8574 at 0x20-0x27 or 0x38-0x3F driving an HD44780): the bytes the
//   sketch sends are read back into the text on the screen.
// A servo needs nothing here: its pulses are recorded on its pin like any other change.
import {
  CPU, avrInstruction, AVRTimer, timer0Config, timer1Config, timer2Config, AVRIOPort, portBConfig, portCConfig,
  portDConfig, AVRUSART, usart0Config, AVRADC, adcConfig, PinState, AVRTWI, twiConfig,
} from '/avr8js/index.js';

const MHZ = 16;  // the Uno's clock: 16 000 cycles per millisecond
const MAX_CHANGES = 20000;  // per run: about 10 s of one dimmed LED (PWM: about 980 changes a second)
const MAX_SERIAL = 4000;
const MAX_SCREENS = 2000;  // LCD texts recorded per run
const MAX_PRESSES = 200;  // keypad presses recorded per run

function loadHex(source, target) {
  for (const raw of source.split('\n')) {
    const line = raw.trim();
    if (line[0] !== ':' || line.substr(7, 2) !== '00') continue;
    const bytes = parseInt(line.substr(1, 2), 16);
    const addr = parseInt(line.substr(3, 4), 16);
    for (let i = 0; i < bytes; i++) target[addr + i] = parseInt(line.substr(9 + i * 2, 2), 16);
  }
}

// Uno pin n: D0-D7 on port D, D8-D13 on port B, A0-A5 (14-19) on port C.
const portOf = (pin) => (pin < 8 ? ['D', pin] : pin < 14 ? ['B', pin - 8] : ['C', pin - 14]);

// The LCD behind its I2C backpack: P0 = RS, P1 = RW, P2 = EN, P3 = backlight, P4-P7 = D4-D7 of the HD44780, which
// takes 4 bits on each falling edge of EN (8-bit mode first, until the sketch's setup switches it to 4 bits).
class Lcd {
  constructor(now) {
    this.now = now;
    this.rows = [Array(40).fill(' '), Array(40).fill(' ')];
    this.addr = 0;
    this.last = 0;
    this.fourBit = false;
    this.high = null;
    this.cgram = false;
    this.screens = [];
    this.shown = '';
  }
  text() {  // what a 16x2 or 20x4 screen shows: lines 3 and 4 of a 20x4 continue lines 1 and 2 at position 20
    const r = this.rows.map((row) => row.join(''));
    return [r[0].slice(0, 20), r[1].slice(0, 20), r[0].slice(20, 40), r[1].slice(20, 40)].map((s) => s.trimEnd())
      .join('\n').trimEnd();
  }
  byte(value) {  // one byte to the PCF8574's outputs
    const enFell = (this.last & 0x04) && !(value & 0x04);
    if (enFell) this.nibble((this.last >> 4) & 0x0f, !!(this.last & 0x01));
    this.last = value;
  }
  nibble(n, rs) {
    if (!this.fourBit) { this.command(n << 4, rs); return; }
    if (this.high === null) { this.high = n; return; }
    const value = (this.high << 4) | n;
    this.high = null;
    this.command(value, rs);
  }
  command(v, rs) {
    if (rs) {
      if (!this.cgram) {
        const row = this.addr >= 0x40 ? 1 : 0;
        const col = (this.addr & 0x3f) % 40;
        this.rows[row][col] = v >= 32 && v < 127 ? String.fromCharCode(v) : '?';
        this.addr = row * 0x40 + ((col + 1) % 40);
      }
    } else if (v & 0x80) { this.addr = v & 0x7f; this.cgram = false; }
    else if (v & 0x40) { this.cgram = true; }
    else if (v & 0x20) { if (!this.fourBit) this.fourBit = !(v & 0x10); }
    else if (v === 0x01) { this.rows.forEach((row) => row.fill(' ')); this.addr = 0; this.cgram = false; }
    else if ((v & 0xfe) === 0x02) { this.addr = 0; this.cgram = false; }
    const shown = this.text();
    if (shown !== this.shown) {
      this.shown = shown;
      if (this.screens.length < MAX_SCREENS) this.screens.push([this.now(), shown]);
    }
  }
}

// One run: the sketch from power-on for ms milliseconds. run = {ms, digital: {pin: level}, analog: {channel: volts},
// distance: {trig: cm}, events: [{at, pin, level} | {at, channel, volts} | {at, trig, cm}]}; watch = the pins whose
// changes are recorded; parts = [{type: 'echo', trig, echo} | {type: 'lcd'}].
function simulate(hex, run, watch, parts) {
  const program = new Uint16Array(0x4000);
  loadHex(hex, new Uint8Array(program.buffer));
  const cpu = new CPU(program);
  [timer0Config, timer1Config, timer2Config].forEach((c) => new AVRTimer(cpu, c));
  const ports = { B: new AVRIOPort(cpu, portBConfig), C: new AVRIOPort(cpu, portCConfig), D: new AVRIOPort(cpu, portDConfig) };
  const adc = new AVRADC(cpu, adcConfig);
  const usart = new AVRUSART(cpu, usart0Config, MHZ * 1e6);
  let serial = '';
  // Like the real chip: nothing is sent unless the transmitter is on (UCSR0B's TXEN0, which Serial.begin sets).
  usart.onByteTransmit = (b) => { if ((cpu.data[0xc1] & 0x08) && serial.length < MAX_SERIAL) serial += String.fromCharCode(b); };
  const now = () => Math.round(cpu.cycles / (MHZ * 10)) / 100;

  const setPin = (pin, on) => { const [p, i] = portOf(pin); ports[p].setPin(i, !!on); };
  const level = (pin) => { const [p, i] = portOf(pin); const s = ports[p].pinState(i); return s === PinState.High ? 1 : s === PinState.Low ? 0 : -1; };

  // The distance sensors: a falling edge on TRIG starts the echo 0.5 ms later.
  const echoes = parts.filter((p) => p.type === 'echo').map((p) => ({ ...p, cm: (run.distance || {})[p.trig] ?? 100, busy: false }));
  const pings = {};
  const trigFell = (pin) => {
    for (const e of echoes.filter((x) => x.trig === pin && !x.busy)) {
      e.busy = true;
      pings[pin] = (pings[pin] || 0) + 1;
      const width = e.cm > 400 ? 38 * MHZ * 1000 : Math.round(e.cm * 58 * MHZ);
      cpu.addClockEvent(() => {
        setPin(e.echo, true);
        cpu.addClockEvent(() => { setPin(e.echo, false); e.busy = false; }, width);
      }, 500 * MHZ);
    }
  };

  // The LCD on the I2C bus (A4 = SDA, A5 = SCL): it answers at the PCF8574 addresses and keeps every byte.
  let lcd = null;
  if (parts.some((p) => p.type === 'lcd')) {
    lcd = new Lcd(now);
    const twi = new AVRTWI(cpu, twiConfig, MHZ * 1e6);
    let target = null;
    twi.eventHandler = {
      start: () => twi.completeStart(),
      stop: () => { target = null; twi.completeStop(); },
      connectToSlave: (addr, write) => {
        const isLcd = (addr >= 0x20 && addr <= 0x27) || (addr >= 0x38 && addr <= 0x3f);
        target = isLcd ? addr : null;
        twi.completeConnect(isLcd);
      },
      writeByte: (value) => { if (target !== null) lcd.byte(value); twi.completeWrite(target !== null); },
      readByte: () => twi.completeRead(0xff),
    };
  }

  const last = {};
  const changes = [];
  const high = {};
  const outputs = {};
  let full = null;  // when MAX_CHANGES was reached: the changes after it are missing, so the run cannot be judged
  const trigs = new Set(echoes.map((e) => e.trig));
  // A pin nothing outside drives reads like on a real Uno: HIGH while its pull-up is on (INPUT_PULLUP), LOW otherwise.
  const driven = new Set([...Object.keys(run.digital || {}).map(Number),
    ...(run.events || []).filter((e) => 'pin' in e).map((e) => e.pin), ...echoes.map((e) => e.echo)]);
  // A 4x4 keypad is a grid of switches: a key held down joins its row line to its column line. The sketch (or the
  // Keypad library) drives one line LOW at a time and reads the others with their pull-ups on, so the joined pins
  // read alike: LOW when the sketch drives one of them LOW, else HIGH when it drives one HIGH, else HIGH when a
  // pull-up is on, else LOW. Worked out again on every DDR/PORT write, before the sketch's next read. The keypad's
  // lines are "quiet": their scan pulses are the keypad's, not a light or a sound, so they are not recorded.
  const quiet = new Set(parts.filter((p) => p.type === 'keypad').flatMap((p) => p.quiet || []));
  const held = new Map();  // "a-b" -> {at, a, b, looks, looking}: a key held down
  const presses = [];
  const mode = (pin) => { const [p, i] = portOf(pin); return ports[p].pinState(i); };
  const isOut = (s) => s === PinState.Low || s === PinState.High;
  const joinedTo = (pin) => {
    const group = new Set([pin]);
    for (let grew = true; grew;) {
      grew = false;
      for (const k of held.values()) if (group.has(k.a) !== group.has(k.b)) { group.add(k.a); group.add(k.b); grew = true; }
    }
    return group;
  };
  const settled = {};
  const settle = () => {
    for (const k of held.values()) {  // the sketch looks at a key while one of its lines is an output, the other an input
      const looking = isOut(mode(k.a)) !== isOut(mode(k.b));
      if (looking && !k.looking) k.looks++;
      k.looking = looking;
    }
    for (const pin of watch) {
      if (driven.has(pin)) continue;
      const g = held.size ? [...joinedTo(pin)].map(mode) : [];
      const on = g.length < 2 ? mode(pin) === PinState.InputPullUp
        : g.includes(PinState.Low) ? false : g.includes(PinState.High) ? true : g.includes(PinState.InputPullUp);
      if (on !== settled[pin]) { settled[pin] = on; setPin(pin, on); }
    }
  };
  const record = () => {
    settle();
    for (const pin of watch) {
      const v = level(pin);
      if (v === last[pin]) continue;
      if (last[pin] === 1 && v === 0 && trigs.has(pin)) trigFell(pin);
      last[pin] = v;
      if (quiet.has(pin)) continue;
      if (v >= 0) outputs[pin] = true;
      if (v === 1) high[pin] = true;
      if (changes.length < MAX_CHANGES) changes.push([now(), pin, v]); else if (full === null) full = now();
    }
  };
  Object.values(ports).forEach((port) => port.addListener(record));

  for (const [pin, on] of Object.entries(run.digital || {})) setPin(Number(pin), on);
  for (const [ch, v] of Object.entries(run.analog || {})) adc.channelValues[Number(ch)] = v;
  record();

  const events = (run.events || []).slice().sort((a, b) => a.at - b.at);
  const end = run.ms * MHZ * 1000;
  let next = 0;
  while (cpu.cycles < end) {
    const stop = next < events.length ? Math.min(end, events[next].at * MHZ * 1000) : end;
    while (cpu.cycles < stop) {
      avrInstruction(cpu);
      cpu.tick();
    }
    while (next < events.length && events[next].at * MHZ * 1000 <= cpu.cycles) {
      const e = events[next++];
      if ('channel' in e) adc.channelValues[e.channel] = e.volts;
      else if ('trig' in e) echoes.filter((x) => x.trig === e.trig).forEach((x) => { x.cm = e.cm; });
      else if ('link' in e) {  // a keypad key pressed (on) or let go: it joins its two pins while held
        const id = e.link.join('-');
        if (e.on && !held.has(id)) {
          const k = { at: e.at, a: e.link[0], b: e.link[1], looks: 0, looking: false };
          held.set(id, k);
          if (presses.length < MAX_PRESSES) presses.push(k);
        } else if (!e.on) held.delete(id);
        record();
      } else setPin(e.pin, e.level);
    }
  }
  record();
  return { name: run.name, ms: run.ms, changes, high: Object.keys(high).map(Number), outputs: Object.keys(outputs).map(Number),
    serial, pings, lcd: lcd ? lcd.screens : null, presses: presses.map((k) => [k.at, k.a, k.b, k.looks]), full };
}

const out = document.getElementById('out');
try {
  const job = await (await fetch('/job/' + location.hash.slice(1))).json();
  out.textContent = JSON.stringify({ ok: true, runs: job.runs.map((run) => simulate(job.hex, run, job.watch, job.parts || [])) });
} catch (e) {
  out.textContent = JSON.stringify({ ok: false, error: String(e && e.stack || e) });
}
await fetch('/result/' + location.hash.slice(1), { method: 'POST', body: out.textContent });
