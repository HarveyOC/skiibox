// LG remote keys (webOS key codes), plus keyboard equivalents for testing in a desktop browser.
export type Key = 'up' | 'down' | 'left' | 'right' | 'ok' | 'back' | 'chup' | 'chdown' | 'guide' | 'digit' | 'play' | 'pause' | 'playpause' | 'rewind' | 'forward' | 'red' | 'green' | 'yellow' | 'blue' | 'info';

const CODES: Record<number, Key> = {
  38: 'up',
  40: 'down',
  37: 'left',
  39: 'right',
  13: 'ok',
  461: 'back', // webOS Back
  27: 'back', // Escape
  8: 'back', // Backspace
  33: 'chup', // CH+ / Page Up
  34: 'chdown', // CH− / Page Down
  458: 'guide', // webOS GUIDE
  71: 'guide', // G
  415: 'play', // webOS Play
  19: 'pause', // webOS Pause
  463: 'playpause', // Play/Pause on some remotes
  179: 'playpause', // Media Play/Pause (Fire TV, keyboards)
  80: 'playpause', // P
  412: 'rewind', // webOS Rewind
  417: 'forward', // webOS Fast forward
  227: 'rewind', // Fire TV Rewind
  228: 'forward', // Fire TV Fast forward
  188: 'rewind', // ,
  190: 'forward', // .
  457: 'info', // webOS INFO
  73: 'info', // I
  403: 'red',
  404: 'green',
  405: 'yellow',
  406: 'blue',
  219: 'red', // [
  221: 'green', // ]
  84: 'yellow', // T (teletext)
  70: 'blue', // F (favourite)
};

export function keyOf(e: KeyboardEvent): { key: Key; digit?: number } | null {
  const c = e.keyCode;
  if (c >= 48 && c <= 57) return { key: 'digit', digit: c - 48 };
  if (c >= 96 && c <= 105) return { key: 'digit', digit: c - 96 };
  const key = CODES[c];
  return key ? { key } : null;
}
