/*
 * Maps browser KeyboardEvent (code + key) to NocFree/Woong Split65 matrix positions (0..81).
 * Handles macOS, Windows, and Korean IME (HangulMode / HanjaMode / Lang1 / Lang2) quirks,
 * plus Fn-layer verification via Fn+Up (PageUp) / Fn+Down (PageDown) / Fn+Ins (PrintScreen).
 */

const CODE_TO_POSITIONS: Record<string, readonly number[]> = {
  // Row 0: Esc, F1..F12, Home, End, Del (0..15)
  Escape: [0],
  F1: [1],
  F2: [2],
  F3: [3],
  F4: [4],
  F5: [5],
  F6: [6],
  F7: [7],
  F8: [8],
  F9: [9],
  F10: [10],
  F11: [11],
  F12: [12],
  Home: [13],
  End: [14],
  Delete: [15],

  // Row 1: `, 1..0, -, =, Bksp, Ins (16..30)
  Backquote: [16],
  Digit1: [17],
  Digit2: [18],
  Digit3: [19],
  Digit4: [20],
  Digit5: [21],
  Digit6: [22],
  Digit7: [23],
  Digit8: [24],
  Digit9: [25],
  Digit0: [26],
  Minus: [27],
  Equal: [28],
  Backspace: [29],
  Insert: [30],
  Help: [30], // macOS maps USB HID Insert (0x49) to code="Help"

  // Row 2: Tab, Q..T, Y..\ (31..44)
  Tab: [31],
  KeyQ: [32],
  KeyW: [33],
  KeyE: [34],
  KeyR: [35],
  KeyT: [36],
  KeyY: [37],
  KeyU: [38],
  KeyI: [39],
  KeyO: [40],
  KeyP: [41],
  BracketLeft: [42],
  BracketRight: [43],
  Backslash: [44],
  IntlYen: [44],

  // Row 3: Caps, A..G, H..Enter (45..57)
  CapsLock: [45],
  KeyA: [46],
  KeyS: [47],
  KeyD: [48],
  KeyF: [49],
  KeyG: [50],
  KeyH: [51],
  KeyJ: [52],
  KeyK: [53],
  KeyL: [54],
  Semicolon: [55],
  Quote: [56],
  Enter: [57],

  // Row 4: LShift, Z..B, N..RShift, Up (58..70)
  ShiftLeft: [58],
  KeyZ: [59],
  KeyX: [60],
  KeyC: [61],
  KeyV: [62],
  KeyB: [63],
  KeyN: [64],
  KeyM: [65],
  Comma: [66],
  Period: [67],
  Slash: [68],
  ShiftRight: [69],
  ArrowUp: [70],

  // Row 5: LCtrl, Win, LAlt, LSpace, RSpace, RAlt(한/영), Fn(77), RCtrl(한자), Left, Down, Right (71..81)
  ControlLeft: [71],
  MetaLeft: [72],
  OSLeft: [72],
  MetaRight: [72],
  AltLeft: [73],
  Space: [74, 75], // Left & Right Space share standard HID Space
  AltRight: [76],
  Lang1: [76], // Korean Windows/macOS 한/영
  KanaMode: [76],
  ControlRight: [78],
  Lang2: [78], // Korean Windows/macOS 한자
  ArrowLeft: [79],
  ArrowDown: [80],
  ArrowRight: [81],

  // Fn-layer combinations that prove Fn (#77) + partner switch work
  PageUp: [77, 70], // Fn + ArrowUp
  PageDown: [77, 80], // Fn + ArrowDown
  PrintScreen: [77, 30], // Fn + Ins
};

export function mapKeyEventToPositions(code: string, key: string): readonly number[] {
  const byCode = CODE_TO_POSITIONS[code];
  if (byCode) return byCode;

  if (key === "HangulMode") {
    return [76];
  }
  if (key === "HanjaMode" || key === "KanjiMode") {
    return [78];
  }
  return [];
}
