/* Copyright 2026 imtonyhere. Licence: Apache 2.0 with conditions (never sold; changed versions renamed), see LICENSE.md. */
'use strict';
// Practice Lab (computer only): a virtual breadboard where the learner builds the AI's circuit step by step.
// Every change is checked against the circuit plan. A wrong wire or part turns red, and the lab offers
// to fix just that step. Small parts sit on the breadboard; bigger modules (sensors, displays, servo, ...)
// sit beside it and are wired pin to pin, like in Tinkercad.
// Drawings: Fritzing parts library (breadboard, transistor, diode; CC BY-SA 3.0) and wokwi-elements (MIT).

window.Lab = (function () {
  // ------------------------------------------------------------------ geometry
  // The workspace uses 96 px per inch (0.1 inch hole pitch = 9.6 px). Fritzing drawings use 72 units per inch.
  const FZ = 96 / 72;
  const P = 7.2 * FZ;
  const COLS = 63;
  const TOP = ['f', 'g', 'h', 'i', 'j'];    // upper half: one connected strip per column
  const BOTTOM = ['a', 'b', 'c', 'd', 'e']; // lower half, next to the Arduino
  const MAIN_ROWS = ['j', 'i', 'h', 'g', 'f', 'e', 'd', 'c', 'b', 'a'];
  // Row heights inside Fritzing's breadboard2.svg (units), measured from its hole ids.
  const ROW_FY = { tn: 7.2, tp: 14.4, j: 36, i: 43.2, h: 50.4, g: 57.6, f: 64.8, e: 86.4, d: 93.6, c: 100.8, b: 108, a: 115.2, bn: 136.8, bp: 144 };
  const ROW_ORDER = ['tn', 'tp', ...MAIN_ROWS, 'bn', 'bp'];
  const RAIL_NODE = { tp: 'TP', tn: 'TN', bp: 'BP', bn: 'BN' };
  const RAIL_COLS = new Set([...Array(59)].map((_, i) => i + 3).filter((c) => (c - 3) % 6 !== 5)); // groups of 5
  const BB = { x: 8, y: 8, w: 468.238 * FZ, h: 151.2 * FZ };
  const UNO = { x: 40, y: BB.y + BB.h + 44, w: 274, h: 202 };
  const MX = BB.x + BB.w + 44; // modules are laid out to the right of the breadboard
  const BASE_H = UNO.y + UNO.h + 12;

  // Arduino Uno header pins (from the wokwi-arduino-uno drawing).
  const UNO_PINS = {
    'A5.2': [87, 9], 'A4.2': [97, 9], AREF: [106, 9], 'GND.1': [115.5, 9], 13: [125, 9], 12: [134.5, 9],
    11: [144, 9], 10: [153.5, 9], 9: [163, 9], 8: [173, 9], 7: [189, 9], 6: [198.5, 9], 5: [208, 9],
    4: [217.5, 9], 3: [227, 9], 2: [236.5, 9], 1: [246, 9], 0: [255.5, 9],
    IOREF: [131, 191.5], RESET: [140.5, 191.5], '3.3V': [150, 191.5], '5V': [160, 191.5],
    'GND.2': [169.5, 191.5], 'GND.3': [179, 191.5], VIN: [188.5, 191.5],
    A0: [208, 191.5], A1: [217.5, 191.5], A2: [227, 191.5], A3: [236.5, 191.5], A4: [246, 191.5], A5: [255.5, 191.5],
  };
  const UNO_VALID = new Set(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13',
    'A0', 'A1', 'A2', 'A3', 'A4', 'A5', '5V', '3.3V', 'GND', 'VIN']);

  // ------------------------------------------------------------------ parts
  // Breadboard parts: legs are [pin, column offset]; "art" places the downloaded drawing so its pins land in holes.
  const BOARD = {
    led: { name: 'LED', legs: [['C', 0], ['A', 1]], span: 1, flip: true,
      art: { tag: 'wokwi-led', size: [40, 50], pins: { C: [15, 42], A: [25, 42] }, flipPins: { A: [15, 42], C: [25, 42] } } },
    resistor: { name: 'resistor', legs: [['1', 0], ['2', 6]], span: 6, flip: true, swap: ['1', '2'],
      art: { tag: 'wokwi-resistor', size: [59, 11], pins: { 1: [0, 5.65], 2: [58.8, 5.65] }, mirror: true } },
    'slide-switch': { name: 'slide switch', legs: [['1', 0], ['2', 1], ['3', 2]], span: 2, swap: ['1', '3'],
      art: { tag: 'wokwi-slide-switch', size: [32, 35], pins: { 1: [6.5, 34], 2: [16, 34], 3: [25.5, 34] } } },
    pushbutton: { name: 'push button', legs: [['2', 0], ['1', 2]], span: 2, straddle: true, swap: ['1', '2'],
      art: { tag: 'wokwi-pushbutton-6mm', size: [23, 28], rotate: true, pins: { 2: [2, 0], 1: [20.8, 0] } } },
    'npn-transistor': { name: 'NPN transistor', legs: [['E', 0], ['B', 1], ['C', 2]], span: 2, flip: true,
      art: { img: '/vendor/fritzing/transistor_npn.svg', size: [22.04, 32.11], pins: { E: [1.44, 30.11], B: [11.01, 30.11], C: [20.6, 30.11] }, mirror: true } },
    diode: { name: 'diode', legs: [['K', 0], ['A', 4]], span: 4, flip: true,
      art: { img: '/vendor/fritzing/diode.svg', size: [39.84, 9.6], pins: { K: [0.68, 4.79], A: [39.16, 4.94] }, mirror: true } },
  };
  // Modules (drawn by wokwi-elements): pin positions in px from the module's top-left corner.
  const MODULES = {
    potentiometer: { name: 'potentiometer (knob)', short: 'knob', cat: 'Inputs', size: [76, 76], pins: { GND: [29, 69], SIG: [39, 69], VCC: [49, 69] } },
    dht22: { name: 'DHT22 temperature & humidity sensor', short: 'DHT22 sensor', cat: 'Sensors', size: [57, 117], pins: { VCC: [15, 115], SDA: [25, 115], NC: [34, 115], GND: [44, 115] } },
    'hc-sr04': { name: 'HC-SR04 ultrasonic distance sensor', short: 'ultrasonic sensor', cat: 'Sensors', size: [170, 95], pins: { VCC: [71, 95], TRIG: [81, 95], ECHO: [91, 95], GND: [101, 95] } },
    'pir-motion-sensor': { name: 'PIR motion sensor', short: 'motion sensor', cat: 'Sensors', size: [91, 92], pins: { VCC: [36, 92], OUT: [46, 92], GND: [56, 92] } },
    'photoresistor-sensor': { name: 'light sensor module (photoresistor)', short: 'light sensor', cat: 'Sensors', size: [174, 61], pins: { VCC: [172, 16], GND: [172, 26], DO: [172, 36], AO: [172, 46] } },
    'ntc-temperature-sensor': { name: 'NTC temperature sensor', short: 'temperature sensor', cat: 'Sensors', size: [136, 72], pins: { GND: [135, 26], VCC: [135, 36], OUT: [135, 46] } },
    'small-sound-sensor': { name: 'sound sensor', short: 'sound sensor', cat: 'Sensors', size: [133, 50], pins: { AOUT: [0, 11], GND: [0, 21], VCC: [0, 31], DOUT: [0, 41] } },
    'big-sound-sensor': { name: 'big sound sensor', short: 'big sound sensor', cat: 'Sensors', size: [140, 50], pins: { AOUT: [0, 11], GND: [0, 21], VCC: [0, 31], DOUT: [0, 41] } },
    'flame-sensor': { name: 'flame sensor', short: 'flame sensor', cat: 'Sensors', size: [200, 61], pins: { VCC: [199, 15], GND: [199, 24], DOUT: [199, 34], AOUT: [199, 44] } },
    'gas-sensor': { name: 'gas sensor (MQ-2)', short: 'gas sensor', cat: 'Sensors', size: [138, 63], pins: { AOUT: [137, 17], DOUT: [137, 26], GND: [137, 37], VCC: [137, 46] } },
    'heart-beat-sensor': { name: 'heartbeat sensor', short: 'heartbeat sensor', cat: 'Sensors', size: [88, 79], pins: { GND: [87, 18], VCC: [87, 28], OUT: [87, 38] } },
    'tilt-switch': { name: 'tilt switch module', short: 'tilt switch', cat: 'Sensors', size: [88, 56], pins: { GND: [88, 18], VCC: [88, 28], OUT: [88, 38] } },
    mpu6050: { name: 'MPU6050 motion sensor (accelerometer + gyro)', short: 'MPU6050', cat: 'Sensors', size: [82, 61], pins: { INT: [7, 6], AD0: [17, 6], XCL: [26, 6], XDA: [36, 6], SDA: [46, 6], SCL: [55, 6], GND: [65, 6], VCC: [74, 6] } },
    hx711: { name: 'HX711 load cell amplifier', short: 'HX711', cat: 'Sensors', size: [219, 163], pins: { GND: [7, 27], DT: [7, 36], SCK: [7, 46], VCC: [7, 55] } },
    'ir-receiver': { name: 'IR receiver', short: 'IR receiver', cat: 'Sensors', size: [61, 89], pins: { GND: [21, 88], VCC: [31, 88], DAT: [40, 88] } },
    ds1307: { name: 'DS1307 real-time clock', short: 'clock module', cat: 'Sensors', size: [98, 84], pins: { GND: [10, 15], '5V': [10, 25], SDA: [10, 35], SCL: [10, 44], SQW: [10, 54] } },
    'analog-joystick': { name: 'joystick', short: 'joystick', cat: 'Inputs', size: [103, 120], pins: { VCC: [33, 116], VERT: [43, 116], HORZ: [52, 116], SEL: [62, 116], GND: [71, 116] } },
    'ky-040': { name: 'rotary encoder (KY-040)', short: 'rotary encoder', cat: 'Inputs', size: [117, 70], pins: { CLK: [116, 8], DT: [116, 17], SW: [116, 27], VCC: [116, 36], GND: [116, 46] } },
    'membrane-keypad': { name: '4x4 keypad', short: 'keypad', cat: 'Inputs', size: [266, 342], pins: { R1: [100, 338], R2: [110, 338], R3: [120, 338], R4: [129, 338], C1: [139, 338], C2: [148, 338], C3: [158, 338], C4: [168, 338] } },
    'slide-potentiometer': { name: 'slide potentiometer', short: 'slide knob', cat: 'Inputs', size: [208, 110], pins: { VCC: [1, 43], SIG: [1, 63], GND: [207, 43] } },
    'dip-switch-8': { name: '8-way DIP switch', short: 'DIP switch', cat: 'Inputs', size: [83, 55], pins: { '1A': [8, 51], '2A': [18, 51], '3A': [27, 51], '4A': [37, 51], '5A': [47, 51], '6A': [56, 51], '7A': [66, 51], '8A': [75, 51], '1B': [8, 3], '2B': [18, 3], '3B': [27, 3], '4B': [37, 3], '5B': [47, 3], '6B': [56, 3], '7B': [66, 3], '8B': [75, 3] } },
    buzzer: { name: 'piezo buzzer', short: 'buzzer', cat: 'Outputs', size: [64, 86], pins: { 1: [27, 84], 2: [37, 84] } },
    'rgb-led': { name: 'RGB LED (common cathode)', short: 'RGB LED', cat: 'Outputs', size: [42, 73], pins: { R: [9, 44], COM: [18, 54], G: [26, 44], B: [36, 44] } },
    'led-bar-graph': { name: '10-segment LED bar', short: 'LED bar', cat: 'Outputs', size: [38, 96], pins: Object.fromEntries([...Array(10)].flatMap((_, i) => [[`A${i + 1}`, [5, [5, 14, 24, 34, 43, 53, 62, 72, 82, 91][i]]], [`C${i + 1}`, [33, [5, 14, 24, 34, 43, 53, 62, 72, 82, 91][i]]]])) },
    '7segment': { name: '7-segment display', short: '7-segment display', cat: 'Outputs', size: [47, 76], pins: { 'COM.1': [24, 72], 'COM.2': [24, 4], A: [33, 4], B: [43, 4], C: [33, 72], D: [14, 72], E: [5, 72], F: [14, 4], G: [5, 4], DP: [43, 72] }, internal: [['COM.1', 'COM.2']] },
    servo: { name: 'servo motor', short: 'servo', cat: 'Outputs', size: [170, 120], pins: { GND: [0, 50], 'V+': [0, 60], PWM: [0, 69] } },
    neopixel: { name: 'NeoPixel (WS2812) LED', short: 'NeoPixel', cat: 'Outputs', size: [22, 19], pins: { VDD: [1, 4], DOUT: [1, 14], VSS: [21, 14], DIN: [21, 4] } },
    'led-ring': { name: 'NeoPixel ring', short: 'LED ring', cat: 'Outputs', size: [142, 154], pins: { GND: [56, 153], VCC: [66, 153], DIN: [76, 153], DOUT: [85, 153] } },
    'ks2e-m-dc5': { name: '5 V relay', short: 'relay', cat: 'Outputs', size: [79, 38], pins: { NO2: [6, 5], NC2: [25, 5], P2: [45, 5], COIL2: [74, 5], NO1: [6, 33], NC1: [25, 33], P1: [45, 33], COIL1: [74, 33] } },
    lcd1602: { name: '16x2 LCD (I2C)', short: 'LCD', cat: 'Displays', size: [302, 136], attrs: { pins: 'i2c' }, pins: { GND: [4, 32], VCC: [4, 42], SDA: [4, 51], SCL: [4, 61] } },
    lcd2004: { name: '20x4 LCD (I2C)', short: '20x4 LCD', cat: 'Displays', size: [355, 180], attrs: { pins: 'i2c' }, pins: { GND: [4, 32], VCC: [4, 42], SDA: [4, 51], SCL: [4, 61] } },
    ssd1306: { name: 'OLED display (SSD1306, I2C)', short: 'OLED display', cat: 'Displays', size: [150, 116], pins: { DATA: [37, 13], CLK: [46, 13], DC: [55, 13], RST: [65, 13], CS: [75, 13], '3V3': [84, 13], VIN: [94, 13], GND: [104, 12] } },
    ili9341: { name: 'colour TFT display (ILI9341, SPI)', short: 'TFT display', cat: 'Displays', size: [176, 293], pins: { VCC: [48, 287], GND: [58, 287], CS: [68, 287], RST: [77, 287], 'D/C': [87, 287], MOSI: [96, 287], SCK: [106, 287], LED: [116, 287], MISO: [125, 287] } },
    'microsd-card': { name: 'microSD card module', short: 'SD card module', cat: 'Displays', size: [82, 77], pins: { CD: [77, 9], DO: [77, 19], GND: [77, 28], SCK: [77, 38], VCC: [77, 48], DI: [77, 57], CS: [77, 67] } },
  };
  for (const [k, m] of Object.entries(MODULES)) { m.module = true; m.tag = 'wokwi-' + k; }
  const TYPES = { ...BOARD, ...MODULES };

  const TYPE_ALIASES = {
    button: 'pushbutton', btn: 'pushbutton', 'push-button': 'pushbutton', 'pushbutton-6mm': 'pushbutton', 'push button': 'pushbutton', 'tactile-button': 'pushbutton',
    switch: 'slide-switch', slideswitch: 'slide-switch', 'slide switch': 'slide-switch', slide_switch: 'slide-switch',
    pot: 'potentiometer', knob: 'potentiometer',
    transistor: 'npn-transistor', npn: 'npn-transistor', '2n2222': 'npn-transistor', bc547: 'npn-transistor', 'npn transistor': 'npn-transistor', 'n-p-n-transistor': 'npn-transistor',
    '1n4007': 'diode', '1n4148': 'diode', 'flyback-diode': 'diode', flyback: 'diode',
    dht11: 'dht22', dht: 'dht22', ultrasonic: 'hc-sr04', hcsr04: 'hc-sr04', 'ultrasonic-sensor': 'hc-sr04',
    pir: 'pir-motion-sensor', 'pir-sensor': 'pir-motion-sensor', 'motion-sensor': 'pir-motion-sensor',
    ldr: 'photoresistor-sensor', photoresistor: 'photoresistor-sensor', 'light-sensor': 'photoresistor-sensor', 'ldr-module': 'photoresistor-sensor',
    ntc: 'ntc-temperature-sensor', thermistor: 'ntc-temperature-sensor', 'temperature-sensor': 'ntc-temperature-sensor',
    'sound-sensor': 'small-sound-sensor', microphone: 'small-sound-sensor', mq2: 'gas-sensor', 'mq-2': 'gas-sensor',
    'heartbeat-sensor': 'heart-beat-sensor', 'pulse-sensor': 'heart-beat-sensor', tilt: 'tilt-switch',
    accelerometer: 'mpu6050', gyro: 'mpu6050', 'load-cell': 'hx711', loadcell: 'hx711', 'ir-sensor': 'ir-receiver', ir: 'ir-receiver',
    rtc: 'ds1307', joystick: 'analog-joystick', encoder: 'ky-040', 'rotary-encoder': 'ky-040', keypad: 'membrane-keypad',
    'slide-pot': 'slide-potentiometer', 'dip-switch': 'dip-switch-8', piezo: 'buzzer', rgb: 'rgb-led',
    'bar-graph': 'led-bar-graph', 'seven-segment': '7segment', '7-segment': '7segment', 'servo-motor': 'servo', sg90: 'servo',
    ws2812: 'neopixel', 'neopixel-ring': 'led-ring', 'ring-light': 'led-ring', 'led-ring-light': 'led-ring', relay: 'ks2e-m-dc5', lcd: 'lcd1602', 'lcd-i2c': 'lcd1602', lcd16x2: 'lcd1602',
    oled: 'ssd1306', tft: 'ili9341', sd: 'microsd-card', 'sd-card': 'microsd-card', microsd: 'microsd-card',
    liquidcrystal: 'lcd1602', 'liquid-crystal': 'lcd1602',
  };
  const PIN_ALIASES = {
    led: { ANODE: 'A', '+': 'A', CATHODE: 'C', '-': 'C', K: 'C' },
    pushbutton: { '1.L': '1', '1.R': '1', '2.L': '2', '2.R': '2', A: '1', B: '2' },
    potentiometer: { WIPER: 'SIG', OUT: 'SIG', '5V': 'VCC' },
    'npn-transistor': { EMITTER: 'E', BASE: 'B', COLLECTOR: 'C' },
    diode: { ANODE: 'A', CATHODE: 'K', C: 'K', '+': 'A', '-': 'K' },
    dht22: { DATA: 'SDA', DAT: 'SDA', DOUT: 'SDA', IO: 'SDA', OUT: 'SDA', SIG: 'SDA', VDD: 'VCC', '+': 'VCC', '-': 'GND' },
    servo: { SIG: 'PWM', SIGNAL: 'PWM', VCC: 'V+', '5V': 'V+', '+': 'V+', '-': 'GND',
      BROWN: 'GND', BLACK: 'GND', RED: 'V+', ORANGE: 'PWM', YELLOW: 'PWM', WHITE: 'PWM' },  // the standard wire colours
    ssd1306: { SDA: 'DATA', SCL: 'CLK', VCC: 'VIN', '5V': 'VIN' },
    lcd1602: { '5V': 'VCC', VDD: 'VCC' }, lcd2004: { '5V': 'VCC', VDD: 'VCC' },
    buzzer: { '+': '2', '-': '1', POSITIVE: '2', NEGATIVE: '1', GND: '1', SIG: '2' },
    'rgb-led': { COMMON: 'COM', GND: 'COM', '-': 'COM', CATHODE: 'COM', C: 'COM', K: 'COM', RED: 'R', GREEN: 'G', BLUE: 'B' },
    'pir-motion-sensor': { SIG: 'OUT', DATA: 'OUT', DOUT: 'OUT', SIGNAL: 'OUT' },
    'photoresistor-sensor': { A0: 'AO', D0: 'DO', AOUT: 'AO', DOUT: 'DO', OUT: 'AO' },
    'ntc-temperature-sensor': { SIG: 'OUT', DATA: 'OUT', AO: 'OUT', AOUT: 'OUT', A0: 'OUT' },
    'ir-receiver': { DATA: 'DAT', OUT: 'DAT', SIG: 'DAT' },
    ds1307: { VCC: '5V' },
    'ky-040': { '+': 'VCC', '5V': 'VCC', A: 'CLK', B: 'DT' },
    'analog-joystick': { VRX: 'HORZ', VRY: 'VERT', X: 'HORZ', Y: 'VERT', SW: 'SEL', '5V': 'VCC' },
    'led-ring': { DI: 'DIN', IN: 'DIN', '5V': 'VCC' },
    neopixel: { VCC: 'VDD', '5V': 'VDD', GND: 'VSS', DI: 'DIN' },
    'ks2e-m-dc5': { 'COIL+': 'COIL1', 'COIL-': 'COIL2', COM: 'P1', NO: 'NO1', NC: 'NC1' },
    'microsd-card': { MOSI: 'DI', MISO: 'DO', SS: 'CS', CLK: 'SCK', '5V': 'VCC' },
    mpu6050: { '5V': 'VCC', VDD: 'VCC' },
    hx711: { DOUT: 'DT', CLK: 'SCK', PD_SCK: 'SCK', '5V': 'VCC' },
    ili9341: { DC: 'D/C', SDA: 'MOSI', SDI: 'MOSI', SDO: 'MISO', CLK: 'SCK', RESET: 'RST', '5V': 'VCC' },
    'flame-sensor': { D0: 'DOUT', DO: 'DOUT', A0: 'AOUT', AO: 'AOUT' }, 'gas-sensor': { D0: 'DOUT', DO: 'DOUT', A0: 'AOUT', AO: 'AOUT' },
    'small-sound-sensor': { D0: 'DOUT', DO: 'DOUT', A0: 'AOUT', AO: 'AOUT' }, 'big-sound-sensor': { D0: 'DOUT', DO: 'DOUT', A0: 'AOUT', AO: 'AOUT' },
    'heart-beat-sensor': { SIG: 'OUT', S: 'OUT', DATA: 'OUT' }, 'tilt-switch': { SIG: 'OUT', DATA: 'OUT', DO: 'OUT' },
    'slide-potentiometer': { WIPER: 'SIG', OUT: 'SIG', '5V': 'VCC' },
    '7segment': { COM: 'COM.1', COMMON: 'COM.1' },
  };
  const pinsOf = (type) => (TYPES[type].module ? Object.keys(TYPES[type].pins) : TYPES[type].legs.map((l) => l[0]));
  const LED_COLORS = ['red', 'green', 'blue', 'yellow', 'white', 'orange'];
  const WIRE_COLORS = ['#e67e22', '#2e86de', '#27ae60', '#8e44ad', '#f1c40f', '#16a085', '#d35400', '#c2185b'];

  // ------------------------------------------------------------------ small helpers
  class UF {
    constructor() { this.p = new Map(); }
    find(x) {
      if (!this.p.has(x)) this.p.set(x, x);
      let r = x;
      while (this.p.get(r) !== r) r = this.p.get(r);
      while (this.p.get(x) !== r) { const n = this.p.get(x); this.p.set(x, r); x = n; }
      return r;
    }
    union(a, b) { const ra = this.find(a), rb = this.find(b); if (ra !== rb) this.p.set(ra, rb); }
    has(x) { return this.p.has(x); }
  }
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const holeName = (row, col) => row + col;
  const parseHole = (h) => { const m = /^(tp|tn|bp|bn|[a-j])(\d+)$/.exec(h); return m ? { row: m[1], col: +m[2] } : null; };
  const holeExists = (row, col) => col >= 1 && col <= COLS && (!RAIL_NODE[row] || RAIL_COLS.has(col));
  const holeXY = (row, col) => [BB.x + (10.92 + (col - 1) * 7.2) * FZ, BB.y + ROW_FY[row] * FZ];
  const unoXY = (pin) => [UNO.x + UNO_PINS[pin][0], UNO.y + UNO_PINS[pin][1]];
  const holeNode = (row, col) => RAIL_NODE[row] || (TOP.includes(row) ? 'T' : 'B') + col;
  const colAtX = (x) => Math.round((x - BB.x) / P - 10.92 / 7.2) + 1;

  function normUno(pin) {
    const p = String(pin).trim().toUpperCase().replace(/^D(?=\d)/, '').replace(/^PIN\s*/, '');
    if (/^GND/.test(p)) return 'GND';
    if (p === 'A4.2' || p === 'SDA') return 'A4';
    if (p === 'A5.2' || p === 'SCL') return 'A5';
    if (p === '3V3' || p === '3.3') return '3.3V';
    if (p === '+5V' || p === 'VCC' || p === '5V') return '5V';
    return p;
  }
  const unoNodeOf = (physical) => 'uno:' + normUno(physical);

  // Resistor values: accept 220, "220", "220 ohm", "1k", "4.7kΩ", "1M" and turn them into ohms.
  function ohms(value) {
    const m = /([\d.]+)\s*([kKmM]?)/.exec(String(value == null ? '' : value).replace(',', '.'));
    if (!m) return 0;
    const n = parseFloat(m[1]) * (m[2] ? (m[2].toLowerCase() === 'k' ? 1e3 : 1e6) : 1);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
  }
  function fmtOhms(value) {
    const n = ohms(value);
    const trim = (x) => String(Math.round(x * 100) / 100);
    if (n >= 1e6) return trim(n / 1e6) + ' MΩ';
    if (n >= 1e3) return trim(n / 1e3) + ' kΩ';
    return trim(n) + ' Ω';
  }

  // ------------------------------------------------------------------ circuit plan (from the AI)
  // Accept small variations the AI may write, e.g. "lcd1602_i2c", "ks2e-m-dc5 relay", "HC-SR04 module".
  function normType(raw) {
    const t = String(raw).trim().toLowerCase().replace(/^wokwi-/, '').replace(/_/g, '-');
    const tries = [t, t.split(/\s+/)[0], t.replace(/\s+/g, '-'), t.replace(/-(i2c|module|sensor|board)$/, ''), t.split(/\s+/)[0].replace(/-(i2c|module)$/, ''),
      t.split(/\s+/).pop()]; // "neo led-ring" -> "led-ring"
    for (const x of tries) { if (TYPES[x]) return x; if (TYPE_ALIASES[x]) return TYPE_ALIASES[x]; }
    // "hc-sr04-ultrasonic" -> "hc-sr04": a known model number followed by extra words. Only names with a
    // digit, so "led-strip" does not become a single "led".
    const prefix = Object.keys(TYPES).filter((k) => /\d/.test(k) && t.startsWith(k + '-')).sort((a, b) => b.length - a.length)[0];
    return prefix || t;
  }

  function findCircuitText(text) {
    const m = [...String(text).matchAll(/```\s*circuit[^\n]*\n([\s\S]*?)```/g)];
    return m.length ? m[m.length - 1][1] : null;
  }

  // "ground" or "5V" written as a part, or as a whole connection end ("gnd"), means the Uno's own pin (Thiran Lite
  // did this, quality audit 2026-10-05).
  const RAIL_PART = { ground: 'GND', gnd: 'GND', '5v': '5V', vcc: '5V', '3.3v': '3.3V', '3v3': '3.3V' };
  const PIN_PART = /^(power|pin|gpio|(uno|arduino|digital|analog)[\s_-]?pin|digital|analog)$/i;
  // Parts the Lab does not have that robot and machine plans often list: motor drivers, motors, batteries and power
  // supplies (43 of 1325 saved plans, 2026-10-06). The tutor rules ask the AI to leave them out and describe their
  // wiring in words; when it lists them anyway, the Lab leaves them out itself instead of asking for a correction
  // round, and the Uno pins wired to them still count as used by the plan.
  const OFF_LAB = /^(ext(ernal)?[\s_-]*)?(l298n|l293d|tb6612|a4988|drv8825|uln2003|(dc|gear|stepper)?[\s_-]*motor|driver|h[\s_-]*bridge|bat(t(ery)?)?|9v|power[\s_-]*(supply|source)|psu|supply)/i;
  const RELAY_MODULE_PIN = /:\s*(IN|IN1|VCC|GND|SIG|S|5V|DC\+|DC-)$/i;  // a relay module's own pins
  // Wires, the breadboard and terminals listed as parts: not parts of the circuit itself (the Lab draws the wires).
  const WIRE_PART = /^(jumper[\s_-]*wires?|wires?|jumpers?|dupont[\s_-]*wires?|breadboard|terminal([\s_-]*block)?)$/i;

  // A part the connections use but the parts list forgot ("button:1", "R1:2", "potentiometer1:SIG"): when its name
  // says what it is, it is added (Thiran Lite forgot parts in 13 of 72 plans, 2026-10-05). A name with a number
  // (led2, R1) is a part of its own; a bare type name (button) only when no such part is listed, because then it
  // means that part.
  function partFromName(id, parts) {
    if (!/^[A-Za-z][\w-]{0,19}$/.test(id) || parts.some((x) => x.id.toLowerCase() === id.toLowerCase())) return null;
    const numbered = /\d$/.test(id);
    const type = /^r(es)?\d+$/i.test(id) ? 'resistor' : normType(id.replace(/[\d_-]+$/, ''));
    if (!TYPES[type] || (!numbered && parts.some((x) => x.type === type))) return null;
    return { id, type, color: 'red', value: type === 'resistor' ? 220 : '' };
  }

  // Small slips in the plan's JSON are repaired before reading, so the learner still gets the picture (Thiran Lite,
  // 2026-10-05): a comma too many or missing between lines, a } that closes the plan before its "connections", a part
  // without its "id": label ({"r1", "type": ...}), and a last pin name without its closing quote ("lcd1:GND]}]}).
  // Control characters (line breaks, tabs) are not allowed inside JSON names; between entries they are just spaces.
  const CONTROL_CHARS = new RegExp('[' + String.fromCharCode(0) + '-' + String.fromCharCode(31) + ']+', 'g');

  function parseLoose(src) {
    try { return JSON.parse(src); } catch (e) {
      const fixed = src.replace(/,\s*([}\]])/g, '$1').replace(/([}\]])\s*\n\s*([{[])/g, '$1,$2')
        .replace(/\]\s*\}\s*,?\s*("connections")/g, '], $1')
        .replace(/\{\s*"([\w-]+)"\s*,\s*"type"/g, '{"id": "$1", "type"')
        .replace(/"([\w.:-]+)\]\s*\}\s*\]\s*\}\s*$/, '"$1"]]}').replace(/"([\w.:-]+)\]\s*\]\s*\}\s*$/, '"$1"]]}')
        .replace(/"([\w.:-]+)\]\s*\}\s*$/, '"$1"]]}')  // "lcd1:GND]}  (a quote and the last ] missing, Thiran Lite)
        .replace(/"([\w.:-]+)\](\s*,\s*\[)/g, '"$1"]$2')  // "uno:GND], [  (closing quote missing mid-plan)
        .replace(/"\s*\}(\s*,\s*\[)/g, '"]$1')  // "relay_coil"}, [  (} instead of ])
        .replace(/"\]\}\s*$/, '"]]}')  // ["uno:13", "GND"]}  (the last ] missing)
        .replace(/(:\s*)(\d+(?:\.\d+)?\s*[A-Za-z]+)(\s*[,}\]])/g, '$1"$2"$3')  // "value": 10k  (the full Thiran)
        .replace(CONTROL_CHARS, ' ');  // a line break inside a name (Thiran Lite, 2026-10-06): a space is meant
      try { return JSON.parse(fixed); } catch { throw e; }
    }
  }

  function parseCircuit(src) {
    const problems = [];
    let data;
    try { data = typeof src === 'string' ? parseLoose(src) : src; } catch (e) {
      return { problems: ['The circuit plan is not valid JSON: ' + e.message] };
    }
    if (!data || !Array.isArray(data.parts) || !Array.isArray(data.connections)) {
      return { problems: ['The circuit plan needs a "parts" list and a "connections" list.'] };
    }
    const parts = [];
    const byId = {};
    const rails = {};
    const boards = new Set();  // other names the plan gives the board itself ({"id": "u1", "type": "uno"})
    const offLab = new Set();  // ids of the parts left out (OFF_LAB)
    const used = new Set(data.connections.flatMap((c) => (Array.isArray(c) ? c : []))
      .map((end) => String(end).split(':')[0].trim().toLowerCase()));
    let type;
    for (const raw of data.parts) {
      const id = String((raw && raw.id) || '').trim();
      // A wire or the breadboard listed as a part is left out, unless a connection runs through it.
      if (WIRE_PART.test(String((raw && raw.type) || '').trim()) && !used.has(id.toLowerCase())) continue;
      if (/^(arduino([\s_-]*uno)?|uno)$/i.test(String((raw && raw.type) || '').trim()) && id) {
        boards.add(id.toLowerCase());
        continue;
      }
      // The board itself is always there; the AI sometimes lists it as a part. Skip it instead of
      // sending the AI a whole correction round over nothing.
      if (/^(uno|arduino)$/i.test(id) && /arduino|^uno$/i.test(String((raw && raw.type) || ''))) continue;
      const rail = RAIL_PART[String((raw && raw.type) || '').trim().toLowerCase()];
      if (rail && /^[A-Za-z][\w.-]{0,19}$/.test(id)) { rails[id.toLowerCase()] = rail; continue; }
      // A pin of the board listed as a part ({"id": "uno:9", "type": "digitalPin"}): the board is always there.
      if (/^(uno|arduino)\s*[:.]/i.test(id) || PIN_PART.test(String((raw && raw.type) || '').trim())) continue;
      type = normType((raw && raw.type) || '');
      if (!TYPES[type] && OFF_LAB.test(String((raw && raw.type) || '').trim()) && id) { offLab.add(id.toLowerCase()); continue; }
      // A relay *module* (IN, VCC, GND: its own transistor and diode on board) is not the Lab's bare relay. The Lab
      // has no drawing of it, so it is left out like a motor driver instead of a correction round (18 of 50 saved
      // relay plans, 2026-10-06). Its IN pin still counts as used by the plan.
      if (type === 'ks2e-m-dc5' && id && data.connections.some((c) => (Array.isArray(c) ? c : []).some((end) =>
        RELAY_MODULE_PIN.test(String(end).trim()) && String(end).trim().toLowerCase().startsWith(id.toLowerCase() + ':')))) {
        offLab.add(id.toLowerCase());
        continue;
      }
      if (!/^[A-Za-z][\w-]{0,19}$/.test(id)) { problems.push(`Part id "${id}" is not a simple name like led1.`); continue; }
      if (/^(uno|arduino)$/i.test(id) || byId[id]) { problems.push(`Part id "${id}" is used twice or is reserved.`); continue; }
      if (!TYPES[type]) { problems.push(`Part type "${raw && raw.type}" is not available in the lab.`); continue; }
      const part = { id, type, color: String(raw.color || 'red').toLowerCase(), value: type === 'resistor' ? (ohms(raw.value) || 220) : '' };
      if (type === 'led' && !LED_COLORS.includes(part.color)) part.color = 'red';
      parts.push(part);
      byId[id] = part;
    }
    for (const c of data.connections) {
      for (const end of Array.isArray(c) ? c : []) {
        const s = String(end).trim();
        const id = s.indexOf(':') > 0 ? s.slice(0, s.indexOf(':')).trim() : '';
        if (!id || byId[id] || /^(uno|arduino)$/i.test(id) || boards.has(id.toLowerCase()) || rails[id.toLowerCase()] ||
          RAIL_PART[id.toLowerCase()]) continue;
        const added = partFromName(id, parts);
        if (added) { parts.push(added); byId[id] = added; }
      }
    }
    // A knob's legs written as 1, 2, 3 (the usual numbering): 2 is the wiper (SIG), and 1 and 3 are the two ends, so
    // each end becomes GND or VCC by what the plan wires it to (either way round, the knob works).
    const knobEnds = {};
    for (const part of parts.filter((x) => /potentiometer/.test(x.type))) {
      const ends = {};
      for (const c of data.connections) {
        if (!Array.isArray(c) || c.length < 2) continue;
        for (const [a, b] of [[c[0], c[1]], [c[1], c[0]]]) {
          const m = String(a).trim().match(/^([^:]+):\s*([13])$/);
          if (!m || m[1].trim().toLowerCase() !== part.id.toLowerCase()) continue;
          const other = String(b).trim().toLowerCase();
          const rail = rails[other.split(':')[0]] || RAIL_PART[other.split(':')[0]];
          const node = rail ? 'uno:' + rail.toLowerCase() : other;
          if (/(^|:)\s*gnd$/.test(node)) ends[m[2]] = 'GND';
          else if (/(^|:)\s*(5v|3\.3v|vcc)$/.test(node)) ends[m[2]] = 'VCC';
        }
      }
      if (!ends['1'] && !ends['3']) ends['1'] = 'GND';
      if (!ends['3']) ends['3'] = ends['1'] === 'GND' ? 'VCC' : 'GND';
      if (!ends['1']) ends['1'] = ends['3'] === 'GND' ? 'VCC' : 'GND';
      knobEnds[part.id] = ends;
    }
    const ref = (r) => {
      const s = String(r).trim();
      const whole = rails[s.toLowerCase()] || RAIL_PART[s.toLowerCase()];
      if (whole) return { node: 'uno:' + whole };
      const i = s.indexOf(':');
      const id = s.slice(0, i).trim();
      const pin = s.slice(i + 1).trim();
      if (i > 0 && rails[id.toLowerCase()]) return { node: 'uno:' + rails[id.toLowerCase()] };
      if (i < 0 || !pin) return { error: `"${r}" should look like "led1:A" or "uno:3".` };
      if (/^(uno|arduino)$/i.test(id) || boards.has(id.toLowerCase())) {
        const u = normUno(pin);
        return UNO_VALID.has(u) ? { node: 'uno:' + u } : { error: `Arduino pin "${pin}" does not exist on the Uno.` };
      }
      // The AI sometimes names a part by its type ("pushbutton:1" for btn1) or in other capitals ("LED1:A").
      // Use the part it clearly means when exactly one fits; otherwise it gets a correction round.
      let part = byId[id];
      if (!part) {
        const sameName = parts.filter((x) => x.id.toLowerCase() === id.toLowerCase());
        const sameType = parts.filter((x) => x.type === normType(id));
        const meant = sameName.length ? sameName : sameType;
        if (meant.length === 1) part = meant[0];
      }
      if (!part) return { error: `"${r}" uses a part "${id}" that is not in the parts list.` };
      let p = pin.toUpperCase();
      if (knobEnds[part.id] && /^[123]$/.test(p)) p = p === '2' ? 'SIG' : knobEnds[part.id][p];
      p = (PIN_ALIASES[part.type] || {})[p] || p;
      const valid = pinsOf(part.type);
      const match = valid.find((v) => v.toUpperCase() === p);
      if (!match) return { error: `The ${TYPES[part.type].name} "${part.id}" has no pin "${pin}". Its pins are ${valid.join(', ')}.` };
      return { node: part.id + ':' + match };
    };
    const pairs = [];
    const offPins = new Set();
    const offEnd = (end) => {  // a wire to a part the Lab leaves out, also one the parts list forgot ("ext_bat:+")
      const s = String(end).trim();
      const id = (s.includes(':') ? s.slice(0, s.indexOf(':')) : s).trim();
      const low = id.toLowerCase();
      return offLab.has(low) || (!byId[id] && !rails[low] && !RAIL_PART[low] && !boards.has(low) &&
        !/^(uno|arduino)$/i.test(id) && !parts.some((x) => x.id.toLowerCase() === low) && OFF_LAB.test(id));
    };
    for (const c of data.connections) {
      if (!Array.isArray(c) || c.length < 2) { problems.push('Each connection must be a pair like ["uno:3", "r1:1"].'); continue; }
      if (offEnd(c[0]) || offEnd(c[1])) {
        for (const end of c.slice(0, 2)) {
          const r = offEnd(end) ? {} : ref(end);
          if (r.node && r.node.startsWith('uno:')) offPins.add(r.node.slice(4));
        }
        continue;
      }
      const a = ref(c[0]);
      const b = ref(c[1]);
      if (a.error) problems.push(a.error);
      if (b.error) problems.push(b.error);
      if (a.node && b.node && a.node !== b.node) pairs.push([a.node, b.node]);
    }
    if (!parts.length) problems.push('The circuit plan has no parts the lab can show.');
    return { parts, pairs, problems, offPins: [...offPins] };
  }

  // Pins a sketch uses. "Loose" use also counts pins handed to libraries, e.g. servo.attach(9) or DHT dht(2, DHT22).
  function sketchPins(sketch) {
    const src = String(sketch || '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    const names = {};
    // const int LED = 9; also several names in one statement: const int BUTTON = 2, LED = 9; (and long int, long long).
    for (const m of src.matchAll(/\b(?:int|byte|uint8_t|short|long)(?:\s+(?:int|long))*\s+([^;{}]+);/g)) {
      for (const item of m[1].split(',')) {
        const d = /^\s*(\w+)\s*=\s*(A?\d+)\s*$/.exec(item);
        if (d) names[d[1]] = d[2];
      }
    }
    for (const m of src.matchAll(/#define\s+(\w+)\s+(A?\d+)\b/g)) names[m[1]] = m[2];
    const res = (a) => normUno(names[a.trim()] || a.trim());
    const modes = {};
    for (const m of src.matchAll(/pinMode\s*\(\s*([^,()]+?)\s*,\s*(\w+)\s*\)/g)) modes[res(m[1])] = m[2];
    const analog = new Set([...src.matchAll(/analogRead\s*\(\s*([^()]+?)\s*\)/g)].map((m) => res(m[1])));
    const used = new Set([...Object.keys(modes), ...analog,
      ...[...src.matchAll(/(?:digitalWrite|analogWrite|digitalRead|tone|noTone|pulseIn)\s*\(\s*([^,()]+?)\s*[,)]/g)].map((m) => res(m[1]))]);
    const loose = (pin) => {
      if (used.has(pin)) return true;
      if (/^A[45]$/.test(pin) && /#include\s*<Wire\.h>|LiquidCrystal_I2C|SSD1306|RTClib|MPU6050|Adafruit_/.test(src)) return true;
      if (/^(10|11|12|13)$/.test(pin) && /#include\s*<SPI\.h>|#include\s*<SD\.h>|ILI9341|MFRC522/.test(src)) return true;
      const name = Object.keys(names).find((k) => normUno(names[k]) === pin);
      if (name && (src.match(new RegExp('\\b' + name + '\\b', 'g')) || []).length > 1) return true;
      return new RegExp('[(,{]\\s*' + pin + '\\s*[,)}]').test(src);
    };
    return { modes, analog, used, names, loose };
  }

  function deriveCircuit(sketch) {
    const { modes, analog, names } = sketchPins(sketch);
    const parts = [];
    const conns = [];
    let n = 0;
    const nameFor = (pin) => Object.keys(names).find((k) => normUno(names[k]) === pin) || '';
    for (const [pin, mode] of Object.entries(modes)) {
      if (!UNO_VALID.has(pin)) continue;
      n++;
      if (mode === 'OUTPUT') {
        const nm = nameFor(pin).toLowerCase();
        const color = LED_COLORS.find((c) => nm.includes(c)) || 'red';
        parts.push({ id: 'r' + n, type: 'resistor', value: 220 }, { id: 'led' + n, type: 'led', color });
        conns.push(['uno:' + pin, `r${n}:1`], [`r${n}:2`, `led${n}:A`], [`led${n}:C`, 'uno:GND']);
      } else if (mode === 'INPUT_PULLUP') {
        parts.push({ id: 'btn' + n, type: 'pushbutton' });
        conns.push(['uno:' + pin, `btn${n}:1`], [`btn${n}:2`, 'uno:GND']);
      }
    }
    for (const pin of analog) {
      if (!/^A[0-5]$/.test(pin)) continue;
      n++;
      parts.push({ id: 'pot' + n, type: 'potentiometer' });
      conns.push([`pot${n}:SIG`, 'uno:' + pin], [`pot${n}:VCC`, 'uno:5V'], [`pot${n}:GND`, 'uno:GND']);
    }
    return parts.length ? { parts, connections: conns } : null;
  }

  // Problems to send back to the AI when its plan cannot be used or does not match its sketch.
  // Wiring rules that hold for any circuit (both came from a real AI mistake: a LoRa radio drawn as a
  // gas sensor, with its power pin on pin 7).
  const POWER_PIN = /^(VCC|V\+|VDD|VIN|5V|3V3|3\.3V)$/i;
  const GROUND_PIN = /^(GND|VSS)$/i;
  const STAND_IN = /^(lora|wifi|gps|gsm|lte|modem|radio|nrf|bluetooth|rfid|esp)/i;

  function wiringProblems(c) {
    const problems = [];
    // A wire straight from an Arduino pin to GND or 5V, or from 5V to GND, is a short circuit (or does nothing).
    const RAIL = /^(GND|5V|3\.3V|VIN)$/;
    for (const [a, b] of c.pairs) {
      if (!a.startsWith('uno:') || !b.startsWith('uno:')) continue;
      const x = a.slice(4);
      const y = b.slice(4);
      if (RAIL.test(x) || RAIL.test(y)) {
        problems.push(`The plan wires Arduino ${x} straight to Arduino ${y}: that is a short circuit. A part must sit between them.`);
      }
    }
    for (const [a, b] of c.pairs) {
      for (const [part, board] of [[a, b], [b, a]]) {
        if (part.startsWith('uno:') || !board.startsWith('uno:')) continue;
        const pin = part.slice(part.indexOf(':') + 1);
        const u = board.slice(4);
        if (POWER_PIN.test(pin) && !['5V', '3.3V', 'VIN'].includes(u)) {
          problems.push(`${part} is a power pin, but the plan connects it to Arduino ${u}. Power pins go to 5V or 3.3V.`);
        }
        if (GROUND_PIN.test(pin) && u !== 'GND') {
          problems.push(`${part} is a ground pin, but the plan connects it to Arduino ${u}. Ground pins go to GND.`);
        }
      }
    }
    // The plan's nets: every pin connected to a pin, through any number of wires.
    const parent = {};
    const find = (x) => { if (parent[x] === undefined) parent[x] = x; return parent[x] === x ? x : (parent[x] = find(parent[x])); };
    for (const [a, b] of c.pairs) parent[find(a)] = find(b);
    const typeOf = (node) => (c.parts.find((p) => p.id === node.split(':')[0]) || {}).type;
    const netOf = (node) => Object.keys(parent).filter((k) => find(k) === find(node));
    // An LED with no resistor in its path, straight from a pin (or 5V) to GND, can burn out the LED and the Arduino's
    // pin. 13 of 537 plans in the audits did this (2026-10-06).
    for (const led of c.parts.filter((p) => p.type === 'led')) {
      const anode = netOf(`${led.id}:A`);
      const cathode = netOf(`${led.id}:C`);
      const resistor = [...anode, ...cathode].some((n) => typeOf(n) === 'resistor');
      if (!resistor && anode.some((n) => /^uno:(\d+|A\d|5V|3\.3V|VIN)$/.test(n)) && cathode.includes('uno:GND')) {
        problems.push(`The LED "${led.id}" has no resistor in its path: straight from the pin to GND, it can burn out the ` +
          'LED and the Arduino pin. Put a 220 ohm resistor between the pin and the LED\'s long leg (A).');
      }
    }
    // A relay is switched through its coil (COIL1, COIL2), by a transistor's collector or a pin; P1/P2, NO and NC are
    // the switch contacts. The full Thiran wired the transistor to P1 and left the coil unswitched (2026-10-06).
    const relays = c.parts.filter((p) => p.type === 'ks2e-m-dc5');
    if (relays.length) {
      const collector = (node) => typeOf(node) === 'npn-transistor' && node.endsWith(':C');
      for (const r of relays) {
        const coilNets = [`${r.id}:COIL1`, `${r.id}:COIL2`].map(netOf);
        const switched = coilNets.some((net) => net.some((n) => collector(n) || /^uno:(\d+|A\d)$/.test(n)));
        const onContacts = ['P1', 'P2', 'NO1', 'NO2', 'NC1', 'NC2'].some((pin) => netOf(`${r.id}:${pin}`).some(collector));
        if (!switched || onContacts) {
          problems.push(`The relay "${r.id}" is switched through its coil: connect COIL1 to 5V and COIL2 to the transistor's ` +
            'C (collector), with the flyback diode across the coil. P1, NO1 and NC1 are the switch contacts, for the device ' +
            'the relay turns on.');
        }
      }
    }
    for (const p of c.parts) {
      if (STAND_IN.test(p.id)) {
        problems.push(`Part "${p.id}" is drawn as a ${TYPES[p.type].name}, but its name says it is something else. ` +
          'The Lab has no such part: leave it out of the circuit plan and describe its wiring in words.');
      }
    }
    return problems;
  }

  function validate(circuitText, sketch) {
    const c = parseCircuit(circuitText);
    const problems = [...c.problems];
    if (c.parts && c.parts.length) problems.push(...wiringProblems(c));
    if (!c.parts || !c.parts.length || !sketch) return problems;
    const power = ['GND', '5V', '3.3V', 'VIN'];
    const planPins = new Set(c.pairs.flat().filter((n) => n.startsWith('uno:')).map((n) => n.slice(4)));
    for (const pin of c.offPins || []) planPins.add(pin);  // wired to a motor driver or the like, left out of the Lab
    const sp = sketchPins(sketch);
    for (const pin of sp.used) {
      if (UNO_VALID.has(pin) && !power.includes(pin) && !planPins.has(pin)) {
        problems.push(`The sketch uses pin ${pin}, but the circuit plan does not connect anything to pin ${pin}.`);
      }
    }
    for (const pin of planPins) {
      if (!power.includes(pin) && !sp.loose(pin)) problems.push(`The circuit plan connects pin ${pin}, but the sketch never uses pin ${pin}.`);
    }
    return problems;
  }

  // ------------------------------------------------------------------ target (the plan as nets)
  function makeTarget(circuit) {
    const uf = new UF();
    const sig = new Set();
    for (const p of circuit.parts) {
      for (const pin of pinsOf(p.type)) { sig.add(`${p.id}:${pin}`); uf.find(`${p.id}:${pin}`); }
      for (const [a, b] of TYPES[p.type].internal || []) uf.union(`${p.id}:${a}`, `${p.id}:${b}`);
    }
    for (const [a, b] of circuit.pairs) { sig.add(a); sig.add(b); uf.union(a, b); }
    const netId = (n) => (uf.has(n) ? uf.find(n) : 'solo:' + n);
    const members = new Map();
    for (const n of sig) { const k = netId(n); if (!members.has(k)) members.set(k, []); members.get(k).push(n); }
    return { circuit, uf, sig, netId, members, parts: Object.fromEntries(circuit.parts.map((p) => [p.id, p])) };
  }

  // ------------------------------------------------------------------ automatic layout (the "answer key")
  function legsOf(type, flip) {
    const def = BOARD[type];
    return def.legs.map(([pin, dc]) => ({ pin, dc: flip ? def.span - dc : dc }));
  }
  const PART_ROWS = ['c', 'd', 'b'];

  function makeLayout(target) {
    const parts = target.circuit.parts;
    const net = (n) => target.netId(n);
    const gnd = target.sig.has('uno:GND') ? net('uno:GND') : null;
    const vcc = target.sig.has('uno:5V') ? net('uno:5V') : null;
    const railOf = (k) => (k === gnd ? 'bn' : k === vcc ? 'bp' : null);
    const colNet = new Array(COLS + 3).fill(null);
    const netCols = new Map();
    const usedHoles = new Set();
    const spans = { b: [], c: [], d: [], e: [], f: [] };
    const place = {};
    const isMod = (p) => !!TYPES[p.type].module;
    const used = (id, pin) => (target.members.get(net(`${id}:${pin}`)) || []).length > 1;

    // Order parts by following the circuit outward from the Arduino's signal pins.
    const order = [];
    const seen = new Set();
    const unoSignals = [...target.sig].filter((n) => n.startsWith('uno:') && !['uno:GND', 'uno:5V'].includes(n)).sort();
    const queue = unoSignals.map(net);
    const partsOnNet = (k) => parts.filter((p) => pinsOf(p.type).some((pin) => net(`${p.id}:${pin}`) === k));
    while (queue.length) {
      const k = queue.shift();
      for (const p of partsOnNet(k)) {
        if (seen.has(p.id)) continue;
        seen.add(p.id);
        order.push(p);
        for (const pin of pinsOf(p.type)) { const k2 = net(`${p.id}:${pin}`); if (k2 !== gnd && k2 !== vcc) queue.push(k2); }
      }
    }
    for (const p of parts) if (!seen.has(p.id)) order.push(p);

    // Breadboard parts: share a column with a part on the same net when the shapes allow it.
    const fits = (p, legs, anchor) => {
      const def = BOARD[p.type];
      if (anchor < 1 || anchor + def.span > COLS) return null;
      let score = 0;
      for (const l of legs) {
        const col = anchor + l.dc;
        const k = net(`${p.id}:${l.pin}`);
        if (colNet[col] !== null && colNet[col] !== k) return null;
        if (colNet[col] === k) score++;
      }
      for (const row of def.straddle ? ['e'] : PART_ROWS) {
        const holes = def.straddle ? legs.flatMap((l) => [holeName('e', anchor + l.dc), holeName('f', anchor + l.dc)])
          : legs.map((l) => holeName(row, anchor + l.dc));
        const spanRows = def.straddle ? ['e', 'f'] : [row];
        const clash = spanRows.some((r) => spans[r].some(([a, b]) => anchor <= b + 1 && anchor + def.span >= a - 1));
        if (!clash && holes.every((h) => !usedHoles.has(h))) return { score, row };
      }
      return null;
    };
    let cursor = 2;
    for (const p of order.filter((q) => !isMod(q))) {
      const def = BOARD[p.type];
      let best = null;
      for (const flip of def.flip ? [false, true] : [false]) {
        const legs = legsOf(p.type, flip);
        for (const l of legs) {
          for (const c of netCols.get(net(`${p.id}:${l.pin}`)) || []) {
            const f = fits(p, legs, c - l.dc);
            if (f && (!best || f.score > best.score)) best = { anchor: c - l.dc, flip, legs, ...f };
          }
        }
      }
      if (!best) {
        const legs = legsOf(p.type, false);
        for (let a = cursor; a + def.span <= COLS && !best; a++) { const f = fits(p, legs, a); if (f) best = { anchor: a, flip: false, legs, ...f }; }
        for (let a = 1; a + def.span <= COLS && !best; a++) { const f = fits(p, legs, a); if (f) best = { anchor: a, flip: false, legs, ...f }; }
        if (!best) continue;
      }
      place[p.id] = { col: best.anchor, row: best.row, flip: best.flip };
      for (const r of def.straddle ? ['e', 'f'] : [best.row]) spans[r].push([best.anchor, best.anchor + def.span]);
      for (const l of best.legs) {
        const col = best.anchor + l.dc;
        const k = net(`${p.id}:${l.pin}`);
        if (def.straddle) { usedHoles.add(holeName('e', col)); usedHoles.add(holeName('f', col)); } else usedHoles.add(holeName(best.row, col));
        if (colNet[col] === null) { colNet[col] = k; if (!netCols.has(k)) netCols.set(k, []); netCols.get(k).push(col); }
      }
      cursor = Math.max(cursor, best.anchor + def.span + 2);
    }

    // Modules: stacked in columns to the right of the breadboard.
    let mx = MX;
    let my = BB.y;
    let colW = 0;
    const limit = Math.max(BASE_H, 560);
    for (const p of order.filter(isMod)) {
      const [w, h] = MODULES[p.type].size;
      if (my + h > limit && my > BB.y) { mx += colW + 40; my = BB.y; colW = 0; }
      place[p.id] = { x: mx + 10, y: my };
      my += h + 40;
      colW = Math.max(colW, w + 10);
    }

    // Wires. Endpoints: {uno}, {pin: 'id:PIN'} (a module pin, or the column of a breadboard leg), or {rail}.
    const legAt = (col) => {
      for (const [id, pl] of Object.entries(place)) {
        if (!BOARD[target.parts[id].type]) continue;
        for (const l of legsOf(target.parts[id].type, pl.flip)) if (pl.col + l.dc === col) return `${id}:${l.pin}`;
      }
      return null;
    };
    const wires = [];
    const colorFor = new Map();
    let ci = 0;
    const colorOf = (k) => {
      if (k === gnd) return '#222222';
      if (k === vcc) return '#d32f2f';
      if (!colorFor.has(k)) colorFor.set(k, WIRE_COLORS[ci++ % WIRE_COLORS.length]);
      return colorFor.get(k);
    };
    if (gnd) wires.push({ a: { uno: 'GND.1' }, b: { rail: 'bn' }, color: '#222222', net: gnd });
    if (vcc) wires.push({ a: { uno: '5V' }, b: { rail: 'bp' }, color: '#d32f2f', net: vcc });
    for (const n of unoSignals) {
      const k = net(n);
      const cols = netCols.get(k);
      if (cols && cols.length && legAt(cols[0])) wires.push({ a: { uno: n.slice(4) }, b: { pin: legAt(cols[0]) }, color: colorOf(k), net: k });
    }
    for (const [k, cols] of netCols) {
      const rail = railOf(k);
      if (rail) {
        for (const c of cols) if (legAt(c)) wires.push({ a: { pin: legAt(c) }, b: { rail }, color: colorOf(k), net: k });
      } else {
        for (let i = 1; i < cols.length; i++) if (legAt(cols[i - 1]) && legAt(cols[i])) wires.push({ a: { pin: legAt(cols[i - 1]) }, b: { pin: legAt(cols[i]) }, color: colorOf(k), net: k });
      }
    }
    const moduleDone = new Set();
    for (const p of order.filter(isMod)) {
      for (const pin of pinsOf(p.type)) {
        const node = `${p.id}:${pin}`;
        if (!used(p.id, pin) || moduleDone.has(node)) continue;
        const k = net(node);
        const rail = railOf(k);
        const cols = netCols.get(k);
        const others = (target.members.get(k) || []).filter((m) => m !== node);
        let b = null;
        if (rail) b = { rail, far: true };
        else if (cols && cols.length && legAt(cols[0])) b = { pin: legAt(cols[0]) };
        else if (others.find((m) => m.startsWith('uno:'))) b = { uno: others.find((m) => m.startsWith('uno:')).slice(4) };
        else {
          const mod = others.find((m) => target.parts[m.split(':')[0]] && TYPES[target.parts[m.split(':')[0]].type].module && !moduleDone.has(m));
          if (mod) { b = { pin: mod }; moduleDone.add(mod); }
        }
        if (b) { wires.push({ a: { pin: node }, b, color: colorOf(k), net: k }); moduleDone.add(node); }
      }
    }
    const mods = Object.entries(place).filter(([id]) => MODULES[target.parts[id].type]);
    const right = Math.max(BB.x + BB.w, UNO.x + UNO.w, ...mods.map(([id, pl]) => pl.x + MODULES[target.parts[id].type].size[0]));
    const bottom = Math.max(BASE_H, ...mods.map(([id, pl]) => pl.y + MODULES[target.parts[id].type].size[1] + 20));
    return { place, wires, order: order.map((p) => p.id), W: Math.ceil(Math.max(right + 40, MX + 360)), H: Math.ceil(bottom + 10) };
  }

  // ------------------------------------------------------------------ names used in instructions
  function partName(target, id) {
    const p = target.parts[id];
    const def = TYPES[p.type];
    const same = target.circuit.parts.filter((q) => q.type === p.type);
    if (p.type === 'resistor') {
      for (const [pin] of def.legs) {
        const net = target.members.get(target.netId(`${id}:${pin}`)) || [];
        if (net.includes('uno:GND') || net.includes('uno:5V')) continue; // sharing GND does not make it "the LED's" resistor
        const led = net.map((n) => target.parts[n.split(':')[0]]).find((q) => q && q.type === 'led');
        if (led) return `${partName(target, led.id)}'s ${fmtOhms(p.value)} resistor`;
      }
    }
    let name = p.type === 'led' ? `${p.color} LED` : p.type === 'resistor' ? `${fmtOhms(p.value)} resistor` : def.short || def.name;
    // Number parts only when the name alone would be ambiguous (two red LEDs, two 220 Ω resistors, ...).
    const twins = p.type === 'led' ? same.filter((q) => q.color === p.color)
      : p.type === 'resistor' ? same.filter((q) => ohms(q.value) === ohms(p.value)) : same;
    if (twins.length > 1) name += ' ' + (twins.indexOf(p) + 1);
    return name;
  }

  function legName(type, pin) {
    const names = {
      led: { A: 'long leg (+)', C: 'short leg (−)' },
      resistor: { 1: 'first leg', 2: 'second leg' },
      'slide-switch': { 1: 'left leg', 2: 'middle leg', 3: 'right leg' },
      pushbutton: { 1: 'one side', 2: 'other side' },
      'npn-transistor': { E: 'emitter (E) leg', B: 'base (B) leg', C: 'collector (C) leg' },
      diode: { A: 'anode leg', K: 'cathode leg (striped end)' },
    }[type];
    return names ? names[pin] : `${pin} pin`;
  }

  // ------------------------------------------------------------------ the lab session (logic only, no drawing)
  function Session(opts) {
    const circuit = parseCircuit(opts.circuit);
    const target = makeTarget(circuit);
    const layout = makeLayout(target);
    const s = Object.assign({ parts: {}, wires: [], history: [], nextWire: 1 }, opts.state ? JSON.parse(JSON.stringify(opts.state)) : {});
    const self = { target, layout, state: s, circuit };
    const isMod = (id) => !!TYPES[target.parts[id].type].module;

    const legHoles = (id, pl) => {
      const type = target.parts[id].type;
      return legsOf(type, pl.flip).map((l) => ({
        pin: l.pin,
        holes: BOARD[type].straddle ? [holeName('f', pl.col + l.dc), holeName('e', pl.col + l.dc)] : [holeName(pl.row, pl.col + l.dc)],
      }));
    };
    const endpointNode = (ep) => {
      if (ep.uno) return unoNodeOf(ep.uno);
      if (ep.mod) return ep.mod;
      const h = parseHole(ep.hole);
      return holeNode(h.row, h.col);
    };

    function graph(swaps) {
      const uf = new UF();
      for (const [id, pl] of Object.entries(s.parts)) {
        const def = TYPES[target.parts[id].type];
        if (def.module) { for (const [a, b] of def.internal || []) uf.union(`${id}:${a}`, `${id}:${b}`); continue; }
        for (const leg of legHoles(id, pl)) {
          let pin = leg.pin;
          if (swaps && swaps[id] && def.swap) pin = pin === def.swap[0] ? def.swap[1] : pin === def.swap[1] ? def.swap[0] : pin;
          for (const h of leg.holes) { const ph = parseHole(h); uf.union(`${id}:${pin}`, holeNode(ph.row, ph.col)); }
        }
      }
      for (const w of s.wires) uf.union(endpointNode(w.a), endpointNode(w.b));
      return uf;
    }

    function judge(uf) {
      const sig = new Set(target.sig);
      for (const w of s.wires) for (const ep of [w.a, w.b]) if (ep.uno) sig.add(unoNodeOf(ep.uno));
      const groups = new Map();
      for (const n of sig) {
        if (!n.startsWith('uno:') && !s.parts[n.split(':')[0]]) continue; // part not placed yet
        if (!uf.has(n) && !n.startsWith('uno:')) continue;
        const r = uf.find(n);
        if (!groups.has(r)) groups.set(r, []);
        groups.get(r).push(n);
      }
      const errors = [];
      for (const [root, nodes] of groups) {
        const nets = [...new Set(nodes.map(target.netId))];
        if (nets.length > 1) errors.push({ root, nodes, nets });
      }
      const satisfied = target.circuit.pairs.filter(([a, b]) => uf.has(a) && uf.has(b) && uf.find(a) === uf.find(b)).length;
      return { errors, satisfied };
    }

    function evaluate() {
      // Symmetric parts (resistor, switch outer legs, button sides) may be placed either way round.
      const sym = Object.keys(s.parts).filter((id) => BOARD[target.parts[id].type] && BOARD[target.parts[id].type].swap).slice(0, 8);
      let best = null;
      for (let mask = 0; mask < 1 << sym.length; mask++) {
        const swaps = {};
        sym.forEach((id, i) => { if (mask & (1 << i)) swaps[id] = true; });
        const uf = graph(swaps);
        const j = judge(uf);
        const score = j.errors.length * 1000 - j.satisfied;
        if (!best || score < best.score) best = { score, uf, swaps, ...j };
      }
      return best;
    }

    function itemsOn(uf, root) {
      const items = [];
      for (const w of s.wires) if (uf.find(endpointNode(w.a)) === root || uf.find(endpointNode(w.b)) === root) items.push('wire:' + w.id);
      for (const [id, pl] of Object.entries(s.parts)) {
        if (isMod(id)) {
          if (pinsOf(target.parts[id].type).some((pin) => uf.has(`${id}:${pin}`) && uf.find(`${id}:${pin}`) === root)) items.push('part:' + id);
          continue;
        }
        for (const leg of legHoles(id, pl)) {
          if (leg.holes.some((h) => { const ph = parseHole(h); return uf.find(holeNode(ph.row, ph.col)) === root; })) { items.push('part:' + id); break; }
        }
      }
      return items;
    }

    function describe(node) {
      if (node.startsWith('uno:')) {
        const p = node.slice(4);
        return /^\d+$/.test(p) ? `Arduino pin ${p}` : `Arduino ${p}`;
      }
      const id = node.slice(0, node.indexOf(':'));
      const pin = node.slice(id.length + 1);
      if (target.parts[id].type === 'resistor') return `one end of the ${partName(target, id)}`;
      return `the ${partName(target, id)}'s ${legName(target.parts[id].type, pin)}`;
    }

    function partnersOf(node) {
      return (target.members.get(target.netId(node)) || []).filter((n) => n !== node)
        .sort((x, y) => y.startsWith('uno:') - x.startsWith('uno:'));
    }

    function explain(err) {
      const nodes = err.nodes;
      if (nodes.includes('uno:5V') && nodes.includes('uno:GND')) {
        return 'Short circuit: 5V is now connected straight to GND. On a real board this can damage the Arduino or your USB port.';
      }
      for (const n of nodes) {
        const id = n.slice(0, n.indexOf(':'));
        const pin = n.slice(id.length + 1);
        if (target.parts[id] && ['led', 'diode'].includes(target.parts[id].type)) {
          const [plus, minus] = target.parts[id].type === 'led' ? ['A', 'C'] : ['A', 'K'];
          const other = pin === plus ? minus : plus;
          if (target.netId(`${id}:${other}`) !== target.netId(n) && nodes.some((m) => m !== n && target.netId(m) === target.netId(`${id}:${other}`))) {
            const what = target.parts[id].type === 'led' ? 'long leg (+)' : 'anode';
            const whatNeg = target.parts[id].type === 'led' ? 'short leg (−)' : 'striped (cathode) end';
            return `The ${partName(target, id)} is the wrong way round. Its ${what} must connect toward ${describe(partnersOf(id + ':' + plus)[0] || 'uno:GND')}, and its ${whatNeg} toward ${describe(partnersOf(id + ':' + minus)[0] || 'uno:GND')}. Select it and press Flip (or the R key).`;
          }
        }
      }
      const ordered = [...nodes].sort((x, y) => (y.startsWith('uno:') - x.startsWith('uno:')) || (!target.sig.has(y) - !target.sig.has(x)));
      const byNet = new Map();
      for (const n of ordered) { const k = target.netId(n); if (!byNet.has(k)) byNet.set(k, n); }
      const [a, b] = [...byNet.values()];
      const should = partnersOf(a);
      return `${cap(describe(a))} is now connected to ${describe(b)}, but in the plan they are not connected. ` +
        (should.length ? `${cap(describe(a))} should go to ${describe(should[0])}.` : `${cap(describe(a))} is not used in this circuit.`);
    }

    // ----- steps (built from the automatic layout)
    const steps = [];
    const emitted = new Set();
    const placedSoFar = new Set();
    const wireReady = (w) => [w.a, w.b].every((ep) => !ep.pin || placedSoFar.has(ep.pin.split(':')[0]));
    layout.wires.forEach((w, i) => { if (w.a.uno && w.b.rail) { steps.push({ kind: 'wire', wire: w }); emitted.add(i); } });
    for (const id of layout.order) {
      if (!layout.place[id]) continue;
      steps.push({ kind: 'part', id });
      placedSoFar.add(id);
      layout.wires.forEach((w, i) => { if (!emitted.has(i) && wireReady(w)) { steps.push({ kind: 'wire', wire: w }); emitted.add(i); } });
    }
    layout.wires.forEach((w, i) => { if (!emitted.has(i)) steps.push({ kind: 'wire', wire: w }); });

    function occupied(hole) {
      for (const [id, pl] of Object.entries(s.parts)) if (!isMod(id)) for (const leg of legHoles(id, pl)) if (leg.holes.includes(hole)) return 'part:' + id;
      for (const w of s.wires) if (w.a.hole === hole || w.b.hole === hole) return 'wire:' + w.id;
      return null;
    }
    const unoUsed = (pin) => { for (const w of s.wires) if (w.a.uno === pin || w.b.uno === pin) return 'wire:' + w.id; return null; };
    const modUsed = (node) => { for (const w of s.wires) if (w.a.mod === node || w.b.mod === node) return 'wire:' + w.id; return null; };

    // Where a layout endpoint lands right now (follows the learner's own part positions).
    function resolve(ep, near) {
      if (ep.uno) return { uno: ep.uno };
      if (ep.rail) {
        const start = ep.far ? COLS - 2 : near || 3;
        for (let d = 0; d < COLS; d++) for (const c of [start + d, start - d]) {
          if (holeExists(ep.rail, c) && !occupied(holeName(ep.rail, c))) return { hole: holeName(ep.rail, c) };
        }
        return { hole: holeName(ep.rail, 3) };
      }
      const id = ep.pin.slice(0, ep.pin.indexOf(':'));
      if (isMod(id)) return { mod: ep.pin };
      const pin = ep.pin.slice(id.length + 1);
      const pl = s.parts[id] || layout.place[id];
      if (!pl) return null;
      const leg = legHoles(id, pl).find((l) => l.pin === pin);
      const bottomHole = leg.holes[leg.holes.length - 1];
      const col = parseHole(bottomHole).col;
      const half = BOTTOM.includes(parseHole(bottomHole).row) ? BOTTOM : TOP;
      const prefs = half === BOTTOM ? ['a', 'b', 'e', 'd', 'c'] : ['j', 'i', 'f', 'g', 'h'];
      for (const r of prefs) if (!occupied(holeName(r, col))) return { hole: holeName(r, col) };
      return { hole: holeName(prefs[0], col) };
    }

    function stepNodes(step) {
      const node = (ep) => {
        if (ep.uno) return unoNodeOf(ep.uno);
        if (ep.rail) return RAIL_NODE[ep.rail];
        return s.parts[ep.pin.split(':')[0]] ? ep.pin : null;
      };
      return [node(step.wire.a), node(step.wire.b)];
    }

    function stepDone(step, ev, blamed) {
      if (step.kind === 'part') return !!s.parts[step.id] && !blamed.has('part:' + step.id);
      const [a, b] = stepNodes(step);
      if (!a || !b) return false;
      if (ev.uf.find(a) === ev.uf.find(b)) return true;
      const all = target.members.get(step.wire.net) || [];
      const placedAll = all.every((n) => n.startsWith('uno:') || s.parts[n.split(':')[0]]);
      return all.length > 1 && placedAll && all.every((n) => ev.uf.has(n) && ev.uf.find(n) === ev.uf.find(all[0]));
    }

    function status() {
      const ev = evaluate();
      const blamed = new Map();
      for (const err of ev.errors) {
        const items = itemsOn(ev.uf, err.root);
        const newest = items.sort((x, y) => s.history.lastIndexOf(y) - s.history.lastIndexOf(x))[0];
        if (newest && !blamed.has(newest)) blamed.set(newest, explain(err));
      }
      const done = steps.map((st) => stepDone(st, ev, blamed));
      const current = done.indexOf(false);
      const complete = current === -1 && ev.errors.length === 0 && ev.satisfied === target.circuit.pairs.length;
      return { ev, blamed, done, current, complete };
    }

    function epLabel(ep) {
      if (!ep) return '…';
      if (ep.uno) { const u = normUno(ep.uno); return /^\d+$/.test(u) ? `Arduino pin ${u}` : `Arduino ${u}`; }
      if (ep.mod) { const id = ep.mod.slice(0, ep.mod.indexOf(':')); return `the ${partName(target, id)}'s ${ep.mod.slice(id.length + 1)} pin`; }
      const h = parseHole(ep.hole);
      if (RAIL_NODE[h.row]) return `the ${h.row.endsWith('n') ? 'blue (−)' : 'red (+)'} rail`;
      return `hole ${h.row.toUpperCase()}${h.col}`;
    }

    function stepText(step) {
      if (step.kind === 'part') {
        const id = step.id;
        const type = target.parts[id].type;
        const name = partName(target, id);
        if (isMod(id)) return { title: `Place the ${name}`, hint: `${MODULES[type].name}. Put it anywhere in the free space next to the breadboard.` };
        const pl = layout.place[id];
        const legs = legHoles(id, pl);
        const at = (pin) => legs.find((l) => l.pin === pin).holes[0].toUpperCase();
        if (type === 'led') return { title: `Place the ${name}`, hint: `Long leg (+) in ${at('A')}, short leg (−) in ${at('C')}. The long leg is the + side.` };
        if (type === 'diode') return { title: `Place the ${name}`, hint: `Anode in ${at('A')}, striped cathode end in ${at('K')}. A diode only lets current flow one way.` };
        if (type === 'npn-transistor') return { title: `Place the ${name}`, hint: `Emitter in ${at('E')}, base in ${at('B')}, collector in ${at('C')} (flat side facing you).` };
        if (type === 'pushbutton') return { title: `Place the ${name}`, hint: `Put it across the middle gap, with its legs in columns ${pl.col} and ${pl.col + 2}. The two legs on each side are always connected.` };
        const holes = legs.map((l) => l.holes[0].toUpperCase()).join(', ');
        const extra = type === 'resistor' ? ' A resistor has no direction, so either way round is fine.' : type === 'slide-switch' ? ' The middle leg is the common one.' : '';
        return { title: `Place the ${name}`, hint: `Its legs go in ${holes}.${extra}` };
      }
      const w = step.wire;
      const a = resolve(w.a);
      const nearCol = a && a.hole ? parseHole(a.hole).col : a && a.uno ? colAtX(unoXY(a.uno)[0]) : null;
      const b = resolve(w.b, nearCol);
      const why = w.b.rail === 'bn' ? 'This rail becomes ground (GND) for every part.'
        : w.b.rail === 'bp' ? 'This rail carries 5 volts to the parts.'
          : w.b.pin && !isMod(w.b.pin.split(':')[0]) ? `That is the column of ${describe(w.b.pin)}.` : '';
      return { title: `Connect a wire from ${epLabel(a)} to ${epLabel(b)}`, hint: why, a, b };
    }

    // ----- actions
    function addWire(a, b) {
      const w = { id: s.nextWire++, a, b, color: pickColor(a, b) };
      s.wires.push(w);
      s.history.push('wire:' + w.id);
      return 'wire:' + w.id;
    }
    function pickColor(a, b) {
      for (const ep of [a, b]) {
        const n = ep.uno ? unoNodeOf(ep.uno) : null;
        if (n === 'uno:GND') return '#222222';
        if (n === 'uno:5V') return '#d32f2f';
        if (ep.hole) { const h = parseHole(ep.hole); if (h.row.endsWith('n')) return '#222222'; if (h.row === 'bp' || h.row === 'tp') return '#d32f2f'; }
        if (ep.mod && /:(GND|VSS)$/.test(ep.mod)) return '#222222';
      }
      return WIRE_COLORS[(s.nextWire - 1) % WIRE_COLORS.length];
    }
    function canPlace(id, pl) {
      if (isMod(id)) return true;
      const def = BOARD[target.parts[id].type];
      if (pl.col < 1 || pl.col + def.span > COLS) return false;
      return legHoles(id, pl).every((l) => l.holes.every((h) => { const o = occupied(h); return !o || o === 'part:' + id; }));
    }
    function placePart(id, pl) {
      s.parts[id] = isMod(id) ? { x: Math.round(pl.x), y: Math.round(pl.y) } : { col: pl.col, row: pl.row, flip: !!pl.flip };
      s.history = s.history.filter((h) => h !== 'part:' + id);
      s.history.push('part:' + id);
      return 'part:' + id;
    }
    function removeItem(key) {
      const kind = key.slice(0, key.indexOf(':'));
      const id = key.slice(kind.length + 1);
      if (kind === 'wire') s.wires = s.wires.filter((w) => String(w.id) !== id);
      else {
        delete s.parts[id];
        s.wires = s.wires.filter((w) => !(w.a.mod || '').startsWith(id + ':') && !(w.b.mod || '').startsWith(id + ':'));
      }
      s.history = s.history.filter((h) => h !== key);
    }

    function doStep(step) {
      if (step.kind === 'part') {
        const want = layout.place[step.id];
        if (isMod(step.id)) return placePart(step.id, want);
        if (s.parts[step.id]) removeItem('part:' + step.id);
        if (canPlace(step.id, want)) return placePart(step.id, want);
        for (let d = 1; d < COLS; d++) {
          for (const col of [want.col + d, want.col - d]) {
            for (const row of BOARD[target.parts[step.id].type].straddle ? ['e'] : [...PART_ROWS, 'h', 'i']) {
              const pl = { col, row, flip: want.flip };
              if (canPlace(step.id, pl)) return placePart(step.id, pl);
            }
          }
        }
        return null;
      }
      const t = stepText(step);
      if (!t.a || !t.b) return null;
      if ((t.a.mod && modUsed(t.a.mod)) || (t.b.mod && modUsed(t.b.mod))) return null;
      return addWire(t.a, t.b);
    }

    Object.assign(self, {
      steps, status, stepText, doStep, addWire, placePart, canPlace, removeItem, occupied, unoUsed, modUsed, epLabel, legHoles, isMod,
      partName: (id) => partName(target, id),
    });
    return self;
  }

  // ------------------------------------------------------------------ drawing helpers
  const SVGNS = 'http://www.w3.org/2000/svg';

  // Where to put a breadboard part's drawing so its pins land in the holes: returns {x, y, w, h, transform}.
  function artPlacement(type, pl) {
    const def = BOARD[type];
    const art = def.art;
    const [w, h] = art.size;
    const legs = legsOf(type, pl.flip);
    const first = legs.find((l) => l.dc === 0).pin;
    let [px, py] = (pl.flip && art.flipPins ? art.flipPins : art.pins)[first];
    if (pl.flip && art.mirror) px = w - px;
    const [hx, hy] = holeXY(def.straddle ? 'f' : pl.row, pl.col);
    const x = hx - px;
    const y = hy - py;
    let transform = '';
    if (art.rotate) transform = `translate(${h}px, 0) rotate(90deg)`;
    if (pl.flip && art.mirror) transform = 'scaleX(-1)';
    const box = art.rotate ? [x, y, x + h, y + w] : [x, y, x + w, y + h];
    return { x, y, w, h, transform, box };
  }

  // A readable value label ("220 Ω") above each resistor, so beginners don't have to decode the colour bands.
  function valueLabel(target, id, pl, big) {
    const part = target.parts[id];
    if (part.type !== 'resistor') return '';
    const b = partBox(target, id, pl);
    return `<text x="${(b[0] + b[2]) / 2}" y="${b[1] - 1}" class="part-label${big ? ' big' : ''}">${esc(fmtOhms(part.value))}</text>`;
  }

  function partBox(target, id, pl) {
    const type = target.parts[id].type;
    if (MODULES[type]) { const [w, h] = MODULES[type].size; return [pl.x, pl.y, pl.x + w, pl.y + h]; }
    const b = artPlacement(type, pl).box;
    return [b[0] - 2, b[1] - 4, b[2] + 2, b[3] + 4];
  }

  // ------------------------------------------------------------------ the lab screen
  let ui = null;

  function epXY(ep, session = ui.session) {
    if (ep.uno) return unoXY(ep.uno);
    if (ep.mod) {
      const id = ep.mod.slice(0, ep.mod.indexOf(':'));
      const pin = ep.mod.slice(id.length + 1);
      const pl = session.state.parts[id] || session.layout.place[id];
      const [px, py] = MODULES[session.target.parts[id].type].pins[pin];
      return [pl.x + px, pl.y + py];
    }
    const h = parseHole(ep.hole);
    return holeXY(h.row, h.col);
  }

  function wirePath(a, b, session = ui.session) {
    const [x1, y1] = epXY(a, session);
    const [x2, y2] = epXY(b, session);
    const dy = Math.max(14, Math.abs(y2 - y1) * 0.45);
    const c1 = y1 > y2 ? y1 - dy : y1 + dy;
    const c2 = y1 > y2 ? y2 + dy : y2 - dy;
    return { d: `M${x1} ${y1} C${x1} ${c1} ${x2} ${c2} ${x2} ${y2}`, mid: [(x1 + x2) / 2, (y1 + y2) / 2 + (c1 + c2 - y1 - y2) * 0.375] };
  }

  function open(opts) {
    close();
    let session;
    try {
      session = Session(opts);
    } catch (e) {
      if (opts.onToast) opts.onToast('Could not open the lab: ' + e.message);
      return;
    }
    const W = session.layout.W;
    const H = session.layout.H;
    const root = document.createElement('div');
    root.className = 'lab';
    root.innerHTML = `
      <header class="lab-top">
        <button type="button" class="lab-icon" data-act="close" aria-label="Close lab">✕</button>
        <div class="lab-title"><strong>Practice Lab</strong><span>${esc(opts.title || 'Build the circuit')}</span></div>
        <span class="lab-keys">Drag parts · click two spots to wire · Del removes · R flips · Esc cancels · Ctrl+wheel zooms</span>
        <button type="button" class="lab-icon" data-act="zoomout" aria-label="Zoom out">−</button>
        <button type="button" class="lab-icon" data-act="zoomin" aria-label="Zoom in">+</button>
      </header>
      <div class="lab-body">
        <div class="lab-scroll"><div class="lab-sizer"><div class="lab-space">
          <svg class="lab-board" xmlns="${SVGNS}" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
            <image href="/vendor/fritzing/breadboard2.svg" x="${BB.x}" y="${BB.y}" width="${BB.w}" height="${BB.h}"/>
          </svg>
          <wokwi-arduino-uno class="lab-uno"></wokwi-arduino-uno>
          <div class="lab-parts"></div>
          <svg class="lab-top-layer" xmlns="${SVGNS}" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"></svg>
        </div></div></div>
        <section class="lab-panel"></section>
      </div>
      <div class="lab-hover" hidden></div>`;
    document.body.append(root);
    document.body.classList.add('lab-open');
    const space = root.querySelector('.lab-space');
    const uno = root.querySelector('.lab-uno');
    uno.style.left = UNO.x + 'px';
    uno.style.top = UNO.y + 'px';

    ui = {
      root, space, session, opts, W, H,
      top: root.querySelector('.lab-top-layer'),
      partsLayer: root.querySelector('.lab-parts'),
      panel: root.querySelector('.lab-panel'),
      scroll: root.querySelector('.lab-scroll'),
      hoverTip: root.querySelector('.lab-hover'),
      scale: 1, mode: 'idle', sel: null, place: null, wire: null, hover: null, drag: null, dismissed: new Set(), els: {},
      introSeen: seenIntro(),
    };
    // Open with the breadboard and the Uno filling the space (owner's Lab test, 2026-10-17: they sat small in a corner).
    let used = Math.max(BB.x + BB.w, UNO.x + UNO.w);
    for (const [id, pl] of Object.entries(session.layout.place || {})) {
      try { used = Math.max(used, partBox(session.target, id, pl)[2]); } catch (e) { /* a part without a box */ }
    }
    setScale(Math.max(0.8, Math.min(1.8, (ui.scroll.clientWidth - 24) / (used + 16), (ui.scroll.clientHeight - 24) / H)));

    root.addEventListener('click', onClick);
    space.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('keydown', onKey);
    ui.scroll.addEventListener('wheel', (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setScale(Math.max(0.6, Math.min(3, ui.scale * (e.deltaY < 0 ? 1.1 : 0.9))));
    }, { passive: false });
    render();
  }

  function close() {
    if (!ui) return;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('keydown', onKey);
    ui.root.remove();
    document.body.classList.remove('lab-open');
    ui = null;
  }

  function setScale(sc) {
    ui.scale = Math.round(sc * 100) / 100;
    ui.space.style.width = ui.W + 'px';
    ui.space.style.height = ui.H + 'px';
    ui.space.style.transform = `scale(${ui.scale})`;
    const sizer = ui.root.querySelector('.lab-sizer');
    sizer.style.width = Math.ceil(ui.W * ui.scale) + 'px';
    sizer.style.height = Math.ceil(ui.H * ui.scale) + 'px';
  }

  // The first time the Lab opens: a short "How the Lab works" (owner's Lab test, 2026-10-17: "I don't get what to do").
  function seenIntro() { try { return localStorage.getItem('makerai.labIntro') === '1'; } catch (e) { return false; } }

  function saveState() { if (ui.opts.onChange) ui.opts.onChange(ui.session.state); }
  function toast(msg) { if (ui.opts.onToast) ui.opts.onToast(msg); }

  function toSpace(e) {
    const r = ui.space.getBoundingClientRect();
    return [(e.clientX - r.left) / ui.scale, (e.clientY - r.top) / ui.scale];
  }

  // ----- hit testing
  function spotAt(x, y) {
    const s = ui.session;
    let best = null;
    const consider = (d, hit) => { if (!best || d < best.d) best = { d, ...hit }; };
    for (const [id, pl] of Object.entries(s.state.parts)) {
      if (!s.isMod(id)) continue;
      for (const [pin, [px, py]] of Object.entries(MODULES[s.target.parts[id].type].pins)) {
        const d = Math.hypot(x - pl.x - px, y - pl.y - py);
        if (d < 6) consider(d, { kind: 'mod', ep: { mod: `${id}:${pin}` } });
      }
    }
    for (const pin of Object.keys(UNO_PINS)) {
      const [px, py] = unoXY(pin);
      const d = Math.hypot(x - px, y - py);
      if (d < 6) consider(d, { kind: 'uno', ep: { uno: pin } });
    }
    if (best) return best;
    const col = colAtX(x);
    let row = null;
    let rd = Infinity;
    for (const r of ROW_ORDER) { const d = Math.abs(y - (BB.y + ROW_FY[r] * FZ)); if (d < rd) { rd = d; row = r; } }
    if (holeExists(row, col) && rd < 0.55 * P && Math.abs(x - holeXY(row, col)[0]) < 0.55 * P) {
      return { kind: 'hole', ep: { hole: holeName(row, col) } };
    }
    return null;
  }

  function itemAt(x, y) {
    const s = ui.session;
    for (const w of s.state.wires) {
      const { mid } = wirePath(w.a, w.b);
      if (Math.hypot(x - mid[0], y - mid[1]) < 6) return 'wire:' + w.id;
    }
    for (const [id, pl] of Object.entries(s.state.parts)) {
      const box = partBox(s.target, id, pl);
      if (x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]) return 'part:' + id;
    }
    return null;
  }

  const sameEp = (a, b) => a && b && a.hole === b.hole && a.uno === b.uno && a.mod === b.mod;
  function freeEp(ep) {
    const s = ui.session;
    if (ep.hole) return !s.occupied(ep.hole);
    if (ep.uno) return !s.unoUsed(ep.uno);
    return !s.modUsed(ep.mod);
  }
  function usedBy(ep) {
    const s = ui.session;
    return ep.hole ? s.occupied(ep.hole) : ep.uno ? s.unoUsed(ep.uno) : s.modUsed(ep.mod);
  }

  // ----- mouse: click two spots to wire, drag parts, drag empty space to pan
  function onDown(e) {
    if (e.button !== 0) return;
    const [x, y] = toSpace(e);
    const spot = spotAt(x, y);
    const item = ui.mode === 'idle' || ui.mode === 'select' ? itemAt(x, y) : null;
    ui.drag = { sx: e.clientX, sy: e.clientY, x, y, moved: false, spot, item, scrollL: ui.scroll.scrollLeft, scrollT: ui.scroll.scrollTop };
    if (item && item.startsWith('part:') && (!spot || spot.kind !== 'mod')) {
      const id = item.slice(5);
      ui.drag.part = id;
      ui.drag.orig = { ...ui.session.state.parts[id] };
    }
    e.preventDefault();
  }

  function onMove(e) {
    if (!ui) return;
    const [x, y] = toSpace(e);
    const d = ui.drag;
    if (d) {
      if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 4) d.moved = true;
      if (!d.moved) return;
      const s = ui.session;
      if (d.part && s.isMod(d.part)) {
        const [w, h] = MODULES[s.target.parts[d.part].type].size;
        s.state.parts[d.part] = { x: Math.max(0, Math.min(ui.W - w, d.orig.x + x - d.x)), y: Math.max(0, Math.min(ui.H - h, d.orig.y + y - d.y)) };
        render();
      } else if (d.part) {
        const def = BOARD[s.target.parts[d.part].type];
        const dc = Math.round((x - d.x) / P);
        const dr = Math.round((y - d.y) / P);
        let row = d.orig.row;
        if (!def.straddle) { const i = MAIN_ROWS.indexOf(d.orig.row) + dr; row = MAIN_ROWS[Math.max(0, Math.min(MAIN_ROWS.length - 1, i))]; }
        d.preview = { col: Math.max(1, Math.min(COLS - def.span, d.orig.col + dc)), row, flip: d.orig.flip };
        render();
      } else if (!d.spot) {
        ui.scroll.scrollLeft = d.scrollL - (e.clientX - d.sx);
        ui.scroll.scrollTop = d.scrollT - (e.clientY - d.sy);
      }
      return;
    }
    if (!e.target.closest || !e.target.closest('.lab-space')) {
      if (ui.hover) { ui.hover = null; ui.hoverTip.hidden = true; render(); }
      return;
    }
    const spot = spotAt(x, y);
    if (ui.mode === 'place') {
      if (spot && spot.kind === 'hole') {
        const h = parseHole(spot.ep.hole);
        const def = BOARD[ui.session.target.parts[ui.place.id].type];
        ui.place.col = Math.max(1, Math.min(h.col, COLS - def.span));
        if (!def.straddle && !RAIL_NODE[h.row]) ui.place.row = h.row;
        render();
      }
      return;
    }
    const key = spot ? JSON.stringify(spot.ep) : null;
    if (key !== (ui.hover && JSON.stringify(ui.hover))) { ui.hover = spot ? spot.ep : null; render(); }
    if (spot) {
      ui.hoverTip.hidden = false;
      ui.hoverTip.textContent = cap(ui.session.epLabel(spot.ep));
      ui.hoverTip.style.left = e.clientX + 14 + 'px';
      ui.hoverTip.style.top = e.clientY + 14 + 'px';
    } else ui.hoverTip.hidden = true;
  }

  function onUp() {
    if (!ui || !ui.drag) return;
    const d = ui.drag;
    ui.drag = null;
    const s = ui.session;
    if (d.moved) {
      if (d.part && s.isMod(d.part)) { s.placePart(d.part, s.state.parts[d.part]); afterChange(); return; }
      if (d.part && d.preview) {
        s.removeItem('part:' + d.part);
        if (s.canPlace(d.part, d.preview)) s.placePart(d.part, d.preview);
        else { s.placePart(d.part, d.orig); toast('Those holes are already used.'); }
        afterChange();
        return;
      }
      render();
      return;
    }
    onClickSpace(d.spot, d.item);
  }

  function onClickSpace(spot, item) {
    const s = ui.session;
    if (ui.mode === 'place') {
      const pl = { col: ui.place.col, row: ui.place.row, flip: ui.place.flip };
      if (!s.canPlace(ui.place.id, pl)) { toast('Some of those holes are already used.'); return; }
      s.placePart(ui.place.id, pl);
      ui.mode = 'idle'; ui.place = null;
      afterChange();
      return;
    }
    if (ui.mode === 'wire') {
      if (!spot || sameEp(spot.ep, ui.wire.a)) { cancel(); return; }
      if (!freeEp(spot.ep)) { toast('That spot is already used. Pick an empty hole or pin.'); return; }
      s.addWire(ui.wire.a, spot.ep);
      ui.mode = 'idle'; ui.wire = null;
      afterChange();
      return;
    }
    if (spot) {
      const used = usedBy(spot.ep);
      if (used) { ui.mode = 'select'; ui.sel = used; render(); return; }
      ui.mode = 'wire';
      ui.wire = { a: spot.ep };
      render();
      return;
    }
    if (item) { ui.mode = 'select'; ui.sel = item; render(); return; }
    cancel();
  }

  function cancel() { ui.mode = 'idle'; ui.sel = null; ui.place = null; ui.wire = null; render(); }

  function onKey(e) {
    if (!ui || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName || '')) return;
    if (e.key === 'Escape') { cancel(); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && ui.sel) { ui.session.removeItem(ui.sel); ui.sel = null; ui.mode = 'idle'; afterChange(); e.preventDefault(); return; }
    if (e.key === 'r' || e.key === 'R') { flip(); return; }
    if (ui.mode === 'place' && e.key.startsWith('Arrow')) {
      const def = BOARD[ui.session.target.parts[ui.place.id].type];
      if (e.key === 'ArrowLeft') ui.place.col = Math.max(1, ui.place.col - 1);
      if (e.key === 'ArrowRight') ui.place.col = Math.min(COLS - def.span, ui.place.col + 1);
      if (!def.straddle && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        const i = MAIN_ROWS.indexOf(ui.place.row) + (e.key === 'ArrowUp' ? -1 : 1);
        if (MAIN_ROWS[i]) ui.place.row = MAIN_ROWS[i];
      }
      e.preventDefault();
      render();
    }
  }

  function flip() {
    const s = ui.session;
    if (ui.mode === 'place') { if (BOARD[s.target.parts[ui.place.id].type].flip) { ui.place.flip = !ui.place.flip; render(); } return; }
    if (ui.sel && ui.sel.startsWith('part:')) {
      const id = ui.sel.slice(5);
      if (s.isMod(id) || !BOARD[s.target.parts[id].type].flip) return;
      const pl = { ...s.state.parts[id], flip: !s.state.parts[id].flip };
      s.removeItem('part:' + id);
      if (s.canPlace(id, pl)) s.placePart(id, pl); else { s.placePart(id, { ...pl, flip: !pl.flip }); toast('No room to flip it here.'); }
      afterChange();
    }
  }

  function onClick(e) {
    const btn = e.target.closest('[data-act]');
    if (!btn || !ui) return;
    const s = ui.session;
    const act = btn.dataset.act;
    if (act === 'close') { saveState(); close(); return; }
    if (act === 'zoomin') { setScale(Math.min(3, ui.scale * 1.2)); return; }
    if (act === 'zoomout') { setScale(Math.max(0.6, ui.scale / 1.2)); return; }
    if (act === 'intro') { ui.introSeen = true; try { localStorage.setItem('makerai.labIntro', '1'); } catch (e) { /* blocked */ } render(); return; }
    if (act === 'cancel') { cancel(); return; }
    if (act === 'flip') { flip(); return; }
    if (act === 'tray') {
      const id = btn.dataset.id;
      const want = s.layout.place[id];
      if (s.isMod(id)) { s.placePart(id, want || { x: MX, y: BB.y }); ui.mode = 'idle'; afterChange(); return; }
      ui.mode = 'place';
      ui.place = { id, col: (want || {}).col || 2, row: (want || {}).row || 'c', flip: !!(want || {}).flip };
      render();
      return;
    }
    if (act === 'remove' && ui.sel) { s.removeItem(ui.sel); ui.mode = 'idle'; ui.sel = null; afterChange(); return; }
    if (act === 'dismiss') { ui.dismissed.add(btn.dataset.key); render(); return; }
    const st = s.status();
    if (act === 'help' || act === 'show') {
      for (const key of st.blamed.keys()) s.removeItem(key);
      const again = s.status();
      const step = again.current >= 0 ? s.steps[again.current] : null;
      const key = step ? s.doStep(step) : null;
      ui.mode = 'idle'; ui.sel = null; ui.place = null; ui.wire = null;
      if (step && !key) toast('I could not find free spots for that. Remove something and try again.');
      afterChange();
      return;
    }
    if (act === 'buildall') {
      for (const key of st.blamed.keys()) s.removeItem(key);
      for (let guard = 0; guard < 150; guard++) {
        const now = s.status();
        if (now.current < 0) break;
        if (!s.doStep(s.steps[now.current])) break;
      }
      ui.mode = 'idle';
      afterChange();
    }
  }

  function afterChange() {
    saveState();
    if (ui.session.status().complete && ui.opts.onDone) ui.opts.onDone();
    render();
  }

  // ----- rendering: downloaded drawings are real elements; wires and highlights are drawn on top
  function makeArtEl(part) {
    const type = part.type;
    let el;
    if (MODULES[type]) {
      el = document.createElement(MODULES[type].tag);
      for (const [k, v] of Object.entries(MODULES[type].attrs || {})) el.setAttribute(k, v);
    } else if (BOARD[type].art.img) {
      el = document.createElement('img');
      el.src = BOARD[type].art.img;
      el.draggable = false;
      el.alt = '';
    } else {
      el = document.createElement(BOARD[type].art.tag);
    }
    if (type === 'led') el.setAttribute('color', part.color);
    if (type === 'resistor') el.setAttribute('value', String(ohms(part.value) || 220)); // sets the colour bands
    return el;
  }

  function placeArt(el, type, pl) {
    if (MODULES[type]) {
      el.style.left = pl.x + 'px';
      el.style.top = pl.y + 'px';
      return;
    }
    const a = artPlacement(type, pl);
    el.style.left = a.x + 'px';
    el.style.top = a.y + 'px';
    if (BOARD[type].art.img) { el.style.width = a.w + 'px'; el.style.height = a.h + 'px'; }
    el.style.transform = a.transform;
    if (type === 'led') el.flip = !!pl.flip;
  }

  function syncArt(wanted) {
    const s = ui.session;
    for (const [key, { id, pl, cls }] of Object.entries(wanted)) {
      let el = ui.els[key];
      if (!el) {
        el = makeArtEl(s.target.parts[id]);
        ui.partsLayer.append(el);
        ui.els[key] = el;
      }
      placeArt(el, s.target.parts[id].type, pl);
      el.className = 'lab-art ' + cls;
    }
    for (const [key, el] of Object.entries(ui.els)) if (!wanted[key]) { el.remove(); delete ui.els[key]; }
  }

  function render() {
    if (!ui) return;
    const s = ui.session;
    const st = s.status();
    const current = st.current >= 0 ? s.steps[st.current] : null;
    const hint = current ? s.stepText(current) : null;
    const wanted = {};
    let g = '';
    const rect = (b, cls, pad = 3) => `<rect x="${b[0] - pad}" y="${b[1] - pad}" width="${b[2] - b[0] + 2 * pad}" height="${b[3] - b[1] + 2 * pad}" rx="5" class="${cls}"/>`;
    let labels = '';

    if (current && !st.blamed.size && ui.mode === 'idle' && current.kind === 'part' && !s.state.parts[current.id]) {
      const pl = s.layout.place[current.id];
      wanted['ghost:' + current.id] = { id: current.id, pl, cls: 'ghost' };
      g += rect(partBox(s.target, current.id, pl), 'art-ghost');
      if (s.isMod(current.id)) {
        const b = partBox(s.target, current.id, pl);
        g += `<text x="${(b[0] + b[2]) / 2}" y="${b[3] + 12}" class="ghost-label">${esc(s.partName(current.id))}</text>`;
      }
    }
    for (const [id, pl] of Object.entries(s.state.parts)) {
      const key = 'part:' + id;
      const dragPl = ui.drag && ui.drag.part === id && ui.drag.preview;
      const shown = dragPl || pl;
      wanted[key] = { id, pl: shown, cls: dragPl ? 'dragging' : '' };
      const b = partBox(s.target, id, shown);
      if (st.blamed.has(key)) g += rect(b, 'art-bad');
      if (ui.sel === key) g += rect(b, 'art-sel');
      labels += valueLabel(s.target, id, shown);
      if (s.isMod(id)) for (const [, [px, py]] of Object.entries(MODULES[s.target.parts[id].type].pins)) g += `<circle cx="${pl.x + px}" cy="${pl.y + py}" r="2.4" class="mod-pin"/>`;
    }
    if (ui.mode === 'place') {
      const ok = s.canPlace(ui.place.id, ui.place);
      wanted.preview = { id: ui.place.id, pl: ui.place, cls: 'preview' };
      g += rect(partBox(s.target, ui.place.id, ui.place), ok ? 'art-preview' : 'art-bad');
    }
    if (current && !st.blamed.size && ui.mode === 'idle' && current.kind === 'wire' && hint.a && hint.b) {
      const { d } = wirePath(hint.a, hint.b);
      g += `<path d="${d}" class="wire-ghost"/>`;
      [hint.a, hint.b].forEach((ep, i) => { const [x, y] = epXY(ep); g += `<circle cx="${x}" cy="${y}" r="7" class="target-ring"/><text x="${x}" y="${y - 11}" class="target-num">${i + 1}</text>`; });
    }
    for (const w of s.state.wires) {
      const key = 'wire:' + w.id;
      const { d, mid } = wirePath(w.a, w.b);
      g += `<g class="wire ${st.blamed.has(key) ? 'bad' : ''} ${ui.sel === key ? 'selected' : ''}">` +
        `<path d="${d}" class="wire-shadow"/><path d="${d}" stroke="${w.color}" class="wire-line"/>`;
      for (const ep of [w.a, w.b]) { const [x, y] = epXY(ep); g += `<circle cx="${x}" cy="${y}" r="2.3" fill="${w.color}"/>`; }
      g += `<circle cx="${mid[0]}" cy="${mid[1]}" r="3.2" fill="${w.color}" class="wire-handle"/></g>`;
    }
    g += labels; // on top of the wires so values stay readable
    if (ui.mode === 'wire' && ui.wire.a) {
      const [x, y] = epXY(ui.wire.a);
      g += `<circle cx="${x}" cy="${y}" r="5" class="pick active"/>`;
      if (ui.hover && !sameEp(ui.hover, ui.wire.a)) g += `<path d="${wirePath(ui.wire.a, ui.hover).d}" class="wire-preview"/>`;
    }
    if (ui.hover) { const [x, y] = epXY(ui.hover); g += `<circle cx="${x}" cy="${y}" r="4" class="hover-ring"/>`; }
    ui.top.innerHTML = g;
    syncArt(wanted);
    ui.panel.innerHTML = panelHTML(st, current, hint);
  }

  function panelHTML(st, current, hint) {
    const s = ui.session;
    const total = s.steps.length;
    const doneCount = st.done.filter(Boolean).length;
    let h = `<div class="lab-progress"><span>${st.complete ? 'All steps done' : `Step ${Math.min(doneCount + 1, total)} of ${total}`}</span>` +
      `<div class="lab-bar"><i style="width:${Math.round((100 * doneCount) / Math.max(1, total))}%"></i></div></div>`;
    if (!ui.introSeen && !st.complete) {
      h += '<div class="lab-card lab-intro"><strong>How the Lab works</strong><ol>' +
        '<li>Build one step at a time. The step is written below; the board shows where it goes.</li>' +
        '<li>A wire: click ring 1, then ring 2. The dashed line shows the way.</li>' +
        '<li>A part: pick it under Parts, then click the breadboard inside its dashed outline.</li></ol>' +
        '<p>The step counter moves on when a step is right. Stuck? Press <b>Show me this step</b>.</p>' +
        '<div class="lab-row"><button type="button" class="lab-btn primary" data-act="intro">Got it</button></div></div>';
    }

    const bad = [...st.blamed.entries()].find(([k, msg]) => !ui.dismissed.has(k + '|' + msg));
    if (bad) {
      const [key, msg] = bad;
      h += `<div class="lab-card lab-bad"><strong>✗ Not quite</strong><p>${esc(msg)}</p>` +
        '<p class="lab-ask">Should I help?</p><div class="lab-row">' +
        '<button type="button" class="lab-btn primary" data-act="help">Yes, fix it for me</button>' +
        `<button type="button" class="lab-btn" data-act="dismiss" data-key="${esc(key + '|' + msg)}">No, I'll fix it</button></div></div>`;
    } else if (ui.mode === 'place') {
      const canFlip = BOARD[s.target.parts[ui.place.id].type].flip;
      h += `<div class="lab-card"><strong>Placing the ${esc(s.partName(ui.place.id))}</strong><p>Move the mouse over the breadboard and click to put it down. Arrow keys nudge it${canFlip ? ', R flips it' : ''}.</p>` +
        `<div class="lab-row">${canFlip ? '<button type="button" class="lab-btn" data-act="flip">Flip (R)</button>' : ''}<button type="button" class="lab-btn" data-act="cancel">Cancel (Esc)</button></div></div>`;
    } else if (ui.mode === 'wire') {
      h += `<div class="lab-card"><strong>New wire from ${esc(s.epLabel(ui.wire.a))}</strong><p>Click where the other end should go. Esc cancels.</p></div>`;
    } else if (ui.mode === 'select' && ui.sel) {
      const isPart = ui.sel.startsWith('part:');
      const id = isPart ? ui.sel.slice(5) : null;
      const canFlip = isPart && !s.isMod(id) && BOARD[s.target.parts[id].type].flip;
      h += `<div class="lab-card"><strong>Selected ${esc(isPart ? 'the ' + s.partName(id) : 'this wire')}</strong>` +
        `<p>${isPart ? 'Drag it to move it.' : ''}</p><div class="lab-row">` +
        (canFlip ? '<button type="button" class="lab-btn" data-act="flip">Flip (R)</button>' : '') +
        '<button type="button" class="lab-btn danger" data-act="remove">Remove (Del)</button><button type="button" class="lab-btn" data-act="cancel">Close</button></div></div>';
    } else if (st.complete) {
      h += '<div class="lab-card lab-good"><strong>✓ Circuit complete!</strong><p>Every connection matches the plan. Well done!</p></div>';
    } else if (current) {
      h += `<div class="lab-card lab-now"><span class="lab-kind">${current.kind === 'wire' ? 'Wire' : 'Part'}</span><strong>${esc(hint.title)}</strong>${hint.hint ? `<p>${esc(hint.hint)}</p>` : ''}` +
        (current.kind === 'wire' ? '<p class="lab-tip">Follow the dashed line: click ring 1, then ring 2.</p>' : '<p class="lab-tip">Pick it under Parts, then click the breadboard inside the dashed outline.</p>') + '</div>';
    }
    const unplaced = s.circuit.parts.filter((p) => !s.state.parts[p.id]);
    if (unplaced.length && !bad) {
      h += '<div class="lab-tray-title">' + (current && current.kind === 'wire' ? 'Parts, for the later steps' : 'Parts') + '</div><div class="lab-tray">' + unplaced.map((p) =>
        `<button type="button" class="lab-chip ${current && current.id === p.id ? 'next' : ''}" data-act="tray" data-id="${esc(p.id)}">${esc(s.partName(p.id))}</button>`).join('') + '</div>';
    }
    if (!st.complete && !bad) {
      h += '<div class="lab-row"><button type="button" class="lab-btn" data-act="show"><svg class="i-line" aria-hidden="true"><use href="#i-bulb"/></svg>Show me this step</button>' +
        '<button type="button" class="lab-btn" data-act="buildall"><svg class="i-line" aria-hidden="true"><use href="#i-bolt"/></svg>Build it all</button></div>';
    }
    h += '<p class="lab-credit">Drawings: Fritzing (CC BY-SA 3.0) and Wokwi elements (MIT).</p>';
    return h;
  }

  // ------------------------------------------------------------------ circuit picture (read-only; phones too)
  // Builds the finished circuit from the plan (the same answer key the Lab uses) and draws it once.
  function drawPicture(host, circuitText) {
    let session;
    try { session = Session({ circuit: circuitText }); } catch (e) { return null; }
    if (session.circuit.problems.length) return null;
    for (let g = 0; g < 150; g++) {
      const st = session.status();
      if (st.current < 0) break;
      if (!session.doStep(session.steps[st.current])) break;
    }
    const parts = session.state.parts;
    // Crop to the area actually used, so small circuits look bigger (the breadboard is simply cut off).
    let right = UNO.x + UNO.w;
    let bottom = UNO.y + UNO.h;
    for (const [id, pl] of Object.entries(parts)) {
      const b = partBox(session.target, id, pl);
      right = Math.max(right, b[2]);
      bottom = Math.max(bottom, b[3]);
    }
    for (const w of session.state.wires) for (const ep of [w.a, w.b]) right = Math.max(right, epXY(ep, session)[0]);
    right = Math.min(Math.max(BB.x + BB.w, right), right + 3 * P);
    const W = Math.ceil(right + 10);
    const H = Math.ceil(bottom + 10);
    let wires = '';
    for (const w of session.state.wires) {
      const { d } = wirePath(w.a, w.b, session);
      wires += `<path d="${d}" class="wire-shadow"/><path d="${d}" stroke="${w.color}" class="wire-line"/>`;
      for (const ep of [w.a, w.b]) { const [x, y] = epXY(ep, session); wires += `<circle cx="${x}" cy="${y}" r="2.3" fill="${w.color}"/>`; }
    }
    for (const [id, pl] of Object.entries(parts)) wires += valueLabel(session.target, id, pl, true);
    host.innerHTML = `<div class="pic-sizer"><div class="pic-space">
      <svg class="lab-board" xmlns="${SVGNS}" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
        <image href="/vendor/fritzing/breadboard2.svg" x="${BB.x}" y="${BB.y}" width="${BB.w}" height="${BB.h}"/></svg>
      <wokwi-arduino-uno class="lab-uno"></wokwi-arduino-uno>
      <div class="lab-parts"></div>
      <svg class="lab-top-layer" xmlns="${SVGNS}" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${wires}</svg>
    </div></div>`;
    const space = host.querySelector('.pic-space');
    const uno = host.querySelector('.lab-uno');
    uno.style.left = UNO.x + 'px';
    uno.style.top = UNO.y + 'px';
    const layer = host.querySelector('.lab-parts');
    for (const [id, pl] of Object.entries(parts)) {
      const el = makeArtEl(session.target.parts[id]);
      el.className = 'lab-art';
      placeArt(el, session.target.parts[id].type, pl);
      layer.append(el);
    }
    const sizer = host.querySelector('.pic-sizer');
    space.style.width = W + 'px';
    space.style.height = H + 'px';
    const fit = (scale) => {
      space.style.transform = `scale(${scale})`;
      sizer.style.width = Math.ceil(W * scale) + 'px';
      sizer.style.height = Math.ceil(H * scale) + 'px';
    };
    return { W, H, fit };
  }

  // A picture inside a chat answer, sized to the chat width. Tap or click to open it bigger.
  // Buttons below it copy the circuit for other simulators.
  function picture(host, circuitText, title) {
    host.innerHTML = '<div class="pic-frame"></div><div class="pic-caption">Picture of the finished circuit · tap to zoom</div>' +
      '<div class="pic-actions"><button type="button" data-copy="wokwi"><svg class="i-line" aria-hidden="true"><use href="#i-copy"/></svg>Copy for Wokwi</button>' +
      '<button type="button" data-copy="steps"><svg class="i-line" aria-hidden="true"><use href="#i-copy"/></svg>Copy build steps (Tinkercad)</button></div><p class="pic-note" hidden></p>';
    const frame = host.querySelector('.pic-frame');
    const pic = drawPicture(frame, circuitText);
    if (!pic) { host.innerHTML = ''; return false; }
    pic.fit(Math.min(1, (host.clientWidth || 320) / pic.W));
    host.onclick = (e) => {
      const btn = e.target.closest('[data-copy]');
      if (!btn) { if (!e.target.closest('.pic-note, .pic-actions')) viewer(circuitText, title); return; }
      const note = host.querySelector('.pic-note');
      let text;
      let msg;
      if (btn.dataset.copy === 'wokwi') {
        const w = toWokwi(circuitText);
        text = w.json;
        msg = 'Copied for Wokwi. On wokwi.com start a new "Arduino Uno" project, open the diagram.json tab, select everything and paste. ' +
          'Then copy the sketch (Copy button on the code) into sketch.ino and press ▶ Play.' +
          (w.skipped.length ? ` Wokwi has no built-in ${w.skipped.join(' or ')}, so ${w.skipped.length > 1 ? 'those parts were' : 'that part was'} left out.` : '');
      } else {
        text = buildSteps(circuitText, title);
        msg = 'Build steps copied. Paste them into a note, then follow them in Tinkercad Circuits (use the full-size breadboard). ' +
          'Tinkercad cannot import circuits, so it has to be built by hand.';
      }
      copyText(text).then(() => { note.textContent = '✓ ' + msg; note.hidden = false; },
        () => { note.textContent = 'Could not copy automatically. Long-press to select this text instead:\n\n' + text; note.hidden = false; });
    };
    return true;
  }

  function copyText(text) {
    // The modern clipboard needs https/localhost and permission; the old method works on phones over http.
    const legacy = () => new Promise((resolve, reject) => {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      document.body.append(area);
      area.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      area.remove();
      if (ok) resolve(); else reject(new Error('copy failed'));
    });
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).catch(legacy);
    return legacy();
  }

  // ------------------------------------------------------------------ export to other simulators
  // Wokwi uses the same parts library, so its diagram.json can be pasted straight in (direct wires, no breadboard).
  const WOKWI_MISSING = { 'npn-transistor': 'transistor', diode: 'diode' };
  function toWokwi(circuitText) {
    const c = parseCircuit(circuitText);
    const byId = Object.fromEntries(c.parts.map((p) => [p.id, p]));
    const skipped = [...new Set(c.parts.filter((p) => WOKWI_MISSING[p.type]).map((p) => WOKWI_MISSING[p.type]))];
    const parts = [{ type: 'wokwi-arduino-uno', id: 'uno', top: 0, left: 0, attrs: {} }];
    let small = 0;
    let modY = -40;
    for (const p of c.parts) {
      if (WOKWI_MISSING[p.type]) continue;
      const attrs = {};
      let type = MODULES[p.type] ? MODULES[p.type].tag : p.type === 'pushbutton' ? 'wokwi-pushbutton' : 'wokwi-' + p.type;
      if (p.type === 'led') attrs.color = p.color;
      if (p.type === 'resistor') attrs.value = String(ohms(p.value) || 220);
      if (p.type === 'pushbutton') attrs.color = 'green';
      Object.assign(attrs, (MODULES[p.type] || {}).attrs || {});
      if (MODULES[p.type]) {
        parts.push({ type, id: p.id, top: modY, left: 330, attrs });
        modY += MODULES[p.type].size[1] + 30;
      } else {
        parts.push({ type, id: p.id, top: -160, left: 10 + small * 70, attrs });
        small++;
      }
    }
    const pin = (node) => {
      const id = node.slice(0, node.indexOf(':'));
      const name = node.slice(id.length + 1);
      if (id === 'uno') return 'uno:' + (name === 'GND' ? 'GND.1' : name);
      return `${id}:${byId[id].type === 'pushbutton' ? name + '.l' : name}`;
    };
    const colors = ['green', 'orange', 'blue', 'purple', 'gold', 'cyan', 'magenta'];
    let ci = 0;
    const connections = [];
    for (const [a, b] of c.pairs) {
      if ([a, b].some((n) => { const id = n.slice(0, n.indexOf(':')); return byId[id] && WOKWI_MISSING[byId[id].type]; })) continue;
      const color = [a, b].includes('uno:GND') || /:(GND|VSS)$/.test(a + '|' + b) ? 'black' : [a, b].includes('uno:5V') ? 'red' : colors[ci++ % colors.length];
      connections.push([pin(a), pin(b), color, []]);
    }
    return { json: JSON.stringify({ version: 1, author: 'Thiran AI', editor: 'wokwi', parts, connections, dependencies: {} }, null, 2), skipped };
  }

  // Numbered build steps (the Lab's answer key as text), for rebuilding the circuit by hand in Tinkercad.
  function buildSteps(circuitText, title) {
    const session = Session({ circuit: circuitText });
    const counts = new Map();
    for (const p of session.circuit.parts) {
      const name = p.type === 'led' ? `${p.color} LED` : p.type === 'resistor' ? `${fmtOhms(p.value)} resistor` : TYPES[p.type].name;
      counts.set(name, (counts.get(name) || 0) + 1);
    }
    const lines = [`Build steps from Thiran AI${title ? ': ' + title : ''}`, '', 'You need:', '- Arduino Uno', '- full-size breadboard and jumper wires'];
    for (const [name, n] of counts) lines.push(`- ${n} x ${name}`);
    lines.push('', 'Steps:');
    let n = 0;
    for (let guard = 0; guard < 150; guard++) {
      const st = session.status();
      if (st.current < 0) break;
      const step = session.steps[st.current];
      const t = session.stepText(step);
      lines.push(`${++n}. ${t.title}.${t.hint ? ' ' + t.hint : ''}`);
      if (!session.doStep(step)) break;
    }
    lines.push('', 'Breadboard holes are named by row letter (A-J) and column number, as printed on the breadboard.',
      'Some parts may have a different name in Tinkercad, or may not exist there.');
    return lines.join('\n');
  }

  function viewer(circuitText, title) {
    const root = document.createElement('div');
    root.className = 'pic-viewer';
    root.innerHTML = `<header class="lab-top">
        <button type="button" class="lab-icon" data-v="close" aria-label="Close">✕</button>
        <div class="lab-title"><strong>Circuit picture</strong><span>${esc(title || '')}</span></div>
        <button type="button" class="lab-icon" data-v="out" aria-label="Zoom out">−</button>
        <button type="button" class="lab-icon" data-v="in" aria-label="Zoom in">+</button>
      </header><div class="pic-scroll"></div>
      <p class="pic-credit">Drawings: Fritzing (CC BY-SA 3.0) and Wokwi elements (MIT).</p>`;
    document.body.append(root);
    document.body.classList.add('lab-open');
    const pic = drawPicture(root.querySelector('.pic-scroll'), circuitText);
    const scroller = root.querySelector('.pic-scroll');
    let scale = Math.max(0.5, Math.min(1.4, (scroller.clientWidth - 16) / pic.W));
    pic.fit(scale);
    const close = () => { root.remove(); document.body.classList.remove('lab-open'); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };  // Esc closes the picture too
    document.addEventListener('keydown', onKey);
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]');
      if (!b) return;
      if (b.dataset.v === 'close') { close(); return; }
      scale = Math.max(0.3, Math.min(4, scale * (b.dataset.v === 'in' ? 1.3 : 1 / 1.3)));
      pic.fit(scale);
    });
  }

  // Which parts the AI may use, for the tutor's instructions.
  function partsForPrompt() {
    const board = Object.entries(BOARD).map(([k, d]) => `${k} (${d.legs.map((l) => l[0]).join(', ')})`).join('; ');
    const mods = Object.entries(MODULES).map(([k, d]) => `${k} (${Object.keys(d.pins).join(', ')})`).join('; ');
    return { board, mods };
  }

  return { open, close, picture, viewer, toWokwi, buildSteps, findCircuitText, parseCircuit, deriveCircuit, validate, partsForPrompt, _test: { Session, makeLayout, makeTarget, TYPES } };
})();
