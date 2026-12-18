// LiquidCrystal_I2C for Thiran AI.
//
// The commands of the popular "LiquidCrystal I2C" library (LiquidCrystal_I2C lcd(0x27, 16, 2); lcd.init();
// lcd.backlight(); ...), passed on to Matthias Hertel's LiquidCrystal_PCF8574 library (BSD-3-Clause), which drives
// a 16x2 or 20x4 LCD on its PCF8574 I2C backpack. Code written for that popular library compiles unchanged.
//
// Written for Thiran AI from scratch: only the command names are the same. The popular library publishes no licence,
// so Thiran AI may not pass it on; this adapter and LiquidCrystal_PCF8574 replace it.
// MIT licence: see the LICENSE file next to this folder.

#ifndef THIRAN_AI_LIQUIDCRYSTAL_I2C_H
#define THIRAN_AI_LIQUIDCRYSTAL_I2C_H

#include <Arduino.h>
#include <LiquidCrystal_PCF8574.h>

// The character sizes the popular library's begin() accepts (these displays use 5x8 dots).
#ifndef LCD_5x8DOTS
#define LCD_5x8DOTS 0x00
#endif
#ifndef LCD_5x10DOTS
#define LCD_5x10DOTS 0x04
#endif

class LiquidCrystal_I2C : public LiquidCrystal_PCF8574 {
public:
  // address: the backpack's I2C address (usually 0x27 or 0x3F); cols and rows: 16 and 2, or 20 and 4.
  LiquidCrystal_I2C(uint8_t address, uint8_t cols, uint8_t rows)
    : LiquidCrystal_PCF8574(address), _cols(cols), _rows(rows) {}

  // Starts the display. init() and begin() do the same.
  void init() { LiquidCrystal_PCF8574::begin(_cols, _rows); }
  void begin() { init(); }
  void begin(uint8_t cols, uint8_t rows, uint8_t charsize = LCD_5x8DOTS) {
    (void)charsize;
    _cols = cols;
    _rows = rows;
    LiquidCrystal_PCF8574::begin(cols, rows);
  }

  // The light behind the characters.
  void backlight() { setBacklight(255); }
  void noBacklight() { setBacklight(0); }

  // Own characters (8 rows of 5 dots), from a byte array or a string of bytes.
  using LiquidCrystal_PCF8574::createChar;
  void createChar(uint8_t location, const char *charmap) {
    createChar(location, const_cast<uint8_t *>(reinterpret_cast<const uint8_t *>(charmap)));
  }
  void load_custom_character(uint8_t location, uint8_t charmap[]) { createChar(location, charmap); }

  // Other names the popular library has for the same things.
  void cursor_on() { cursor(); }
  void cursor_off() { noCursor(); }
  void blink_on() { blink(); }
  void blink_off() { noBlink(); }
  void on() { display(); backlight(); }
  void off() { noDisplay(); noBacklight(); }
  void printstr(const char *text) { print(text); }

private:
  uint8_t _cols;
  uint8_t _rows;
};

#endif
