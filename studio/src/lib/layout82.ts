export interface KeyGeo {
  pos: number;
  side: "left" | "right";
  label: string;
  subLabel?: string;
  xU: number;
  yU: number;
  wU: number;
  hU: number;
}

/* Exact 82-key layout matching nocfree_split65.dtsi (0..81) */
export const KEYS_82: KeyGeo[] = [
  // Row 0 (F-row, 16 keys: 0..15)
  { pos: 0, side: "left", label: "Esc", xU: 0, yU: 0, wU: 1, hU: 1 },
  { pos: 1, side: "left", label: "F1", xU: 1, yU: 0, wU: 1, hU: 1 },
  { pos: 2, side: "left", label: "F2", xU: 2, yU: 0, wU: 1, hU: 1 },
  { pos: 3, side: "left", label: "F3", xU: 3, yU: 0, wU: 1, hU: 1 },
  { pos: 4, side: "left", label: "F4", xU: 4, yU: 0, wU: 1, hU: 1 },
  { pos: 5, side: "left", label: "F5", xU: 5, yU: 0, wU: 1, hU: 1 },
  { pos: 6, side: "left", label: "F6", xU: 6, yU: 0, wU: 1, hU: 1 },
  { pos: 7, side: "right", label: "F7", xU: 7.75, yU: 0, wU: 1, hU: 1 },
  { pos: 8, side: "right", label: "F8", xU: 8.75, yU: 0, wU: 1, hU: 1 },
  { pos: 9, side: "right", label: "F9", xU: 9.75, yU: 0, wU: 1, hU: 1 },
  { pos: 10, side: "right", label: "F10", xU: 10.75, yU: 0, wU: 1, hU: 1 },
  { pos: 11, side: "right", label: "F11", xU: 11.75, yU: 0, wU: 1, hU: 1 },
  { pos: 12, side: "right", label: "F12", xU: 12.75, yU: 0, wU: 1, hU: 1 },
  { pos: 13, side: "right", label: "Home", xU: 13.75, yU: 0, wU: 1, hU: 1 },
  { pos: 14, side: "right", label: "End", xU: 14.75, yU: 0, wU: 1, hU: 1 },
  { pos: 15, side: "right", label: "Del", xU: 15.75, yU: 0, wU: 1, hU: 1 },

  // Row 1 (Number row, 15 keys: 16..30)
  { pos: 16, side: "left", label: "`", subLabel: "~", xU: 0, yU: 1.05, wU: 1, hU: 1 },
  { pos: 17, side: "left", label: "1", subLabel: "!", xU: 1, yU: 1.05, wU: 1, hU: 1 },
  { pos: 18, side: "left", label: "2", subLabel: "@", xU: 2, yU: 1.05, wU: 1, hU: 1 },
  { pos: 19, side: "left", label: "3", subLabel: "#", xU: 3, yU: 1.05, wU: 1, hU: 1 },
  { pos: 20, side: "left", label: "4", subLabel: "$", xU: 4, yU: 1.05, wU: 1, hU: 1 },
  { pos: 21, side: "left", label: "5", subLabel: "%", xU: 5, yU: 1.05, wU: 1, hU: 1 },
  { pos: 22, side: "left", label: "6", subLabel: "^", xU: 6, yU: 1.05, wU: 1, hU: 1 },
  { pos: 23, side: "right", label: "7", subLabel: "&", xU: 7.75, yU: 1.05, wU: 1, hU: 1 },
  { pos: 24, side: "right", label: "8", subLabel: "*", xU: 8.75, yU: 1.05, wU: 1, hU: 1 },
  { pos: 25, side: "right", label: "9", subLabel: "(", xU: 9.75, yU: 1.05, wU: 1, hU: 1 },
  { pos: 26, side: "right", label: "0", subLabel: ")", xU: 10.75, yU: 1.05, wU: 1, hU: 1 },
  { pos: 27, side: "right", label: "-", subLabel: "_", xU: 11.75, yU: 1.05, wU: 1, hU: 1 },
  { pos: 28, side: "right", label: "=", subLabel: "+", xU: 12.75, yU: 1.05, wU: 1, hU: 1 },
  { pos: 29, side: "right", label: "Bksp", xU: 13.75, yU: 1.05, wU: 2, hU: 1 },
  { pos: 30, side: "right", label: "Ins", xU: 15.75, yU: 1.05, wU: 1, hU: 1 },

  // Row 2 (QWERTY row, 14 keys: 31..44; LCD sits at xU=15.75, yU=2.05..4.05!)
  { pos: 31, side: "left", label: "Tab", xU: 0, yU: 2.05, wU: 1.5, hU: 1 },
  { pos: 32, side: "left", label: "Q", subLabel: "ㅂ", xU: 1.5, yU: 2.05, wU: 1, hU: 1 },
  { pos: 33, side: "left", label: "W", subLabel: "ㅈ", xU: 2.5, yU: 2.05, wU: 1, hU: 1 },
  { pos: 34, side: "left", label: "E", subLabel: "ㄷ", xU: 3.5, yU: 2.05, wU: 1, hU: 1 },
  { pos: 35, side: "left", label: "R", subLabel: "ㄱ", xU: 4.5, yU: 2.05, wU: 1, hU: 1 },
  { pos: 36, side: "left", label: "T", subLabel: "ㅅ", xU: 5.5, yU: 2.05, wU: 1, hU: 1 },
  { pos: 37, side: "right", label: "Y", subLabel: "ㅛ", xU: 7.25, yU: 2.05, wU: 1, hU: 1 },
  { pos: 38, side: "right", label: "U", subLabel: "ㅕ", xU: 8.25, yU: 2.05, wU: 1, hU: 1 },
  { pos: 39, side: "right", label: "I", subLabel: "ㅑ", xU: 9.25, yU: 2.05, wU: 1, hU: 1 },
  { pos: 40, side: "right", label: "O", subLabel: "ㅐ", xU: 10.25, yU: 2.05, wU: 1, hU: 1 },
  { pos: 41, side: "right", label: "P", subLabel: "ㅔ", xU: 11.25, yU: 2.05, wU: 1, hU: 1 },
  { pos: 42, side: "right", label: "[", subLabel: "{", xU: 12.25, yU: 2.05, wU: 1, hU: 1 },
  { pos: 43, side: "right", label: "]", subLabel: "}", xU: 13.25, yU: 2.05, wU: 1, hU: 1 },
  { pos: 44, side: "right", label: "\\", subLabel: "|", xU: 14.25, yU: 2.05, wU: 1.5, hU: 1 },

  // Row 3 (Home row, 13 keys: 45..57)
  { pos: 45, side: "left", label: "Caps", xU: 0, yU: 3.05, wU: 1.75, hU: 1 },
  { pos: 46, side: "left", label: "A", subLabel: "ㅁ", xU: 1.75, yU: 3.05, wU: 1, hU: 1 },
  { pos: 47, side: "left", label: "S", subLabel: "ㄴ", xU: 2.75, yU: 3.05, wU: 1, hU: 1 },
  { pos: 48, side: "left", label: "D", subLabel: "ㅇ", xU: 3.75, yU: 3.05, wU: 1, hU: 1 },
  { pos: 49, side: "left", label: "F", subLabel: "ㄹ", xU: 4.75, yU: 3.05, wU: 1, hU: 1 },
  { pos: 50, side: "left", label: "G", subLabel: "ㅎ", xU: 5.75, yU: 3.05, wU: 1, hU: 1 },
  { pos: 51, side: "right", label: "H", subLabel: "ㅗ", xU: 7.5, yU: 3.05, wU: 1, hU: 1 },
  { pos: 52, side: "right", label: "J", subLabel: "ㅓ", xU: 8.5, yU: 3.05, wU: 1, hU: 1 },
  { pos: 53, side: "right", label: "K", subLabel: "ㅏ", xU: 9.5, yU: 3.05, wU: 1, hU: 1 },
  { pos: 54, side: "right", label: "L", subLabel: "ㅣ", xU: 10.5, yU: 3.05, wU: 1, hU: 1 },
  { pos: 55, side: "right", label: ";", subLabel: ":", xU: 11.5, yU: 3.05, wU: 1, hU: 1 },
  { pos: 56, side: "right", label: "'", subLabel: '"', xU: 12.5, yU: 3.05, wU: 1, hU: 1 },
  { pos: 57, side: "right", label: "Enter", xU: 13.5, yU: 3.05, wU: 2.25, hU: 1 },

  // Row 4 (Shift row, 13 keys: 58..70 -> B=63, N=64, M=65!)
  { pos: 58, side: "left", label: "LShift", xU: 0, yU: 4.05, wU: 2.25, hU: 1 },
  { pos: 59, side: "left", label: "Z", subLabel: "ㅋ", xU: 2.25, yU: 4.05, wU: 1, hU: 1 },
  { pos: 60, side: "left", label: "X", subLabel: "ㅌ", xU: 3.25, yU: 4.05, wU: 1, hU: 1 },
  { pos: 61, side: "left", label: "C", subLabel: "ㅊ", xU: 4.25, yU: 4.05, wU: 1, hU: 1 },
  { pos: 62, side: "left", label: "V", subLabel: "ㅍ", xU: 5.25, yU: 4.05, wU: 1, hU: 1 },
  { pos: 63, side: "left", label: "B", subLabel: "ㅠ", xU: 6.25, yU: 4.05, wU: 1, hU: 1 },
  { pos: 64, side: "right", label: "N", subLabel: "ㅜ", xU: 8.0, yU: 4.05, wU: 1, hU: 1 },
  { pos: 65, side: "right", label: "M", subLabel: "ㅡ", xU: 9.0, yU: 4.05, wU: 1, hU: 1 },
  { pos: 66, side: "right", label: ",", subLabel: "<", xU: 10.0, yU: 4.05, wU: 1, hU: 1 },
  { pos: 67, side: "right", label: ".", subLabel: ">", xU: 11.0, yU: 4.05, wU: 1, hU: 1 },
  { pos: 68, side: "right", label: "/", subLabel: "?", xU: 12.0, yU: 4.05, wU: 1, hU: 1 },
  { pos: 69, side: "right", label: "RShift", xU: 13.0, yU: 4.05, wU: 1.75, hU: 1 },
  { pos: 70, side: "right", label: "↑", xU: 14.75, yU: 4.05, wU: 1, hU: 1 },

  // Row 5 (Bottom row, 11 keys: 71..81; 3-pixel LED bar sits between RCtrl and ←!)
  { pos: 71, side: "left", label: "LCtrl", xU: 0, yU: 5.05, wU: 1.25, hU: 1 },
  { pos: 72, side: "left", label: "Win", xU: 1.25, yU: 5.05, wU: 1.25, hU: 1 },
  { pos: 73, side: "left", label: "LAlt", xU: 2.5, yU: 5.05, wU: 1.25, hU: 1 },
  { pos: 74, side: "left", label: "Space", xU: 3.75, yU: 5.05, wU: 2.75, hU: 1 },
  { pos: 75, side: "right", label: "Space", xU: 7.25, yU: 5.05, wU: 2.75, hU: 1 },
  { pos: 76, side: "right", label: "한/영", subLabel: "RAlt", xU: 10.0, yU: 5.05, wU: 1, hU: 1 },
  { pos: 77, side: "right", label: "Fn", xU: 11.0, yU: 5.05, wU: 1, hU: 1 },
  { pos: 78, side: "right", label: "한자", subLabel: "RCtrl", xU: 12.0, yU: 5.05, wU: 1, hU: 1 },
  { pos: 79, side: "right", label: "←", xU: 13.75, yU: 5.05, wU: 1, hU: 1 },
  { pos: 80, side: "right", label: "↓", xU: 14.75, yU: 5.05, wU: 1, hU: 1 },
  { pos: 81, side: "right", label: "→", xU: 15.75, yU: 5.05, wU: 1, hU: 1 },
];

export function findKeyByPos(pos: number): KeyGeo | undefined {
  return KEYS_82.find((k) => k.pos === pos);
}
