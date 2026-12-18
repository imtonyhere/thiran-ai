/* Copyright 2026 imtonyhere. Licence: Apache 2.0 with conditions (never sold; changed versions renamed), see LICENSE.md. */
'use strict';
// Which learning area and board a new message belongs to ("Automatic"). Written rules, no AI. Pure: no page, no state.
// decide({ text, prev: {area, board} | null, pick: 'auto' | area key, areas: [{key, boards}], arduinoBoard,
//          learnerBoard }) -> { area, board }
// A board the message names always counts. Topic words (WiFi, PLC, robot) only choose the area of a chat's first
// question: later, one stray word must not move a whole chat to another board (review, 16 Dec 2026).
const AreaPick = (() => {
  // A board word followed by a unit is a unit prefix, not a board: "1 mega ohm", "100 nano seconds", "22 pico farad".
  const NOT_UNIT = String.raw`(?!\s*-?\s*(?:(?:ohms?|farads?|seconds?|secs?|meters?|metres?|hertz|hz|watts?|volts?|amps?|bytes?|bits?|grams?)\b|Ω))`;
  // Uno, Nano, Mega and Pico count as boards only where a board name fits: after "Arduino", "Raspberry Pi", "my", "a",
  // "the"... or before a model such as "2560", "R3", "W" ("make my LED mega bright" is no Mega; review, 16 Dec 2026).
  const LEAD = String.raw`(?:arduino|raspberry\s*pi|my|a|an|the|this|that|on|with|use|using|to|for|got|have|own|new|old|your|one)\s+`;
  const MODEL = String.raw`\s*(?:2560|r[34]|every|33|ble|w|h|2)\b`;
  const board = (words) => new RegExp(String.raw`(?:\b${LEAD}(?:${words})\b|\b(?:${words})(?=${MODEL}))` + NOT_UNIT, 'i');
  const ESP32 = /\besp\s*-?\s*32\b/i;
  const PICO = new RegExp(board('pico').source + String.raw`|rp2040|micropython`, 'i');
  // A Raspberry Pi 4 or 5 (or Zero) named outright; "pi 3.14" is a number, not a board.
  const BIG_PI = /\brpi\b|\bpi\s*(?:zero|[345])(?![.,]?\d)/i;
  const PI = new RegExp(String.raw`raspberry\s*pi|gpiozero|` + BIG_PI.source + '|' + PICO.source, 'i');
  const NANO = board('nano'), MEGA = board('mega'), UNO = board('uno');
  // Add-on modules a plain Arduino uses for radio: with one of them, Bluetooth or WiFi stays an Arduino project.
  const ADDON = /\bhc\s*-?\s*0[56]\b|\bhm\s*-?\s*10\b|\besp\s*-?\s*01\b|\besp\s*-?\s*8266\b|\bnrf24/i;
  const IOT = /\bwi-?fi\b|bluetooth|\bble\b|\bmqtt\b|\biot\b|internet of things|\bblynk\b|web\s*server|esp-?now/i;
  const PLC = /\bplc\b|ladder\s*(logic|diagram)|contactor|openplc|scan\s*cycle/i;
  const ROBOT = /\brobot|\brover\b|line\s*follow|obstacle\s*avoid|motor\s*driver|\bl298n?\b|tb6612|\bl293d?\b/i;

  // The Arduino board a message names, if it names one.
  const named = (text) => (NANO.test(text) ? 'arduino:avr:nano' : MEGA.test(text) ? 'arduino:avr:mega'
    : UNO.test(text) ? 'arduino:avr:uno' : '');

  // The area an older answer's board belongs to (old chats keep only the board).
  function areaOfBoard(b) {
    if (b === 'esp32') return 'iot';
    if (b === 'rpi' || b === 'rpi-pico') return 'pi';
    return /^arduino:avr:/.test(b || '') ? 'arduino' : '';
  }

  function decide(o) {
    const text = o.text || '';
    const areas = o.areas || [];
    const boardsOf = (key) => (areas.find((a) => a.key === key) || {}).boards || [];
    const prev = o.prev && o.prev.area ? o.prev : null;
    let area;
    if (o.pick && o.pick !== 'auto' && areas.some((a) => a.key === o.pick)) {
      area = o.pick;
    } else if (ESP32.test(text)) {
      area = ROBOT.test(text) ? 'robotics' : 'iot';
    } else if (PI.test(text)) {
      area = 'pi';
    } else if (named(text) && prev && boardsOf(prev.area).includes(named(text)) && !PLC.test(text) && !ROBOT.test(text)) {
      area = prev.area;  // "use my Mega" in a Robotics chat: the same area, on that board
    } else if (named(text) || (!prev && /\barduino\b/i.test(text))) {
      // The word "Arduino" alone moves no chat: "the Arduino IDE" is everyday talk in an ESP32 chat (review, 16 Dec 2026)
      area = PLC.test(text) ? 'automation' : ROBOT.test(text) ? 'robotics' : 'arduino';
    } else if (prev) {
      area = prev.area;  // no board named: the chat stays where it is
    } else if (IOT.test(text) && !ADDON.test(text)) {
      area = 'iot';
    } else if (PLC.test(text)) {
      area = 'automation';
    } else if (ROBOT.test(text)) {
      area = 'robotics';
    } else {
      area = 'arduino';
    }
    const mine = boardsOf(area);
    const isPi = (b) => b === 'rpi' || b === 'rpi-pico';
    let pick;
    if (area === 'iot') {
      pick = 'esp32';
    } else if (area === 'pi') {
      pick = PICO.test(text) ? 'rpi-pico' : BIG_PI.test(text) ? 'rpi'
        : prev && isPi(prev.board) ? prev.board : isPi(o.learnerBoard) ? o.learnerBoard : 'rpi';
    } else if (ESP32.test(text) && mine.includes('esp32')) {
      pick = 'esp32';
    } else if (named(text) && mine.includes(named(text))) {
      pick = named(text);  // "use an Arduino Nano instead": the board the learner names
    } else if (prev && prev.board && mine.includes(prev.board)) {
      pick = prev.board;
    } else if (mine.includes(o.arduinoBoard)) {
      pick = o.arduinoBoard;
    } else {
      pick = mine[0] || o.arduinoBoard || 'arduino:avr:uno';
    }
    return { area, board: pick };
  }

  return { decide, areaOfBoard };
})();
