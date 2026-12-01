import { LCD_H, LCD_W } from "./mediaEncoder";

/* Lead-II P-Q-R-S-T 16-column cardiac cycle (negative = upward on 80x160 screen) */
const ECG_WAVE_16 = [
  0, -4, -9, -4, 0, 7, -26, -46, 18, 6, 0, -4, -11, -13, -7, 0,
] as const;

const BASE_Y = 82;

export class EcgMonitorSim {
  public cursorX = 0;
  private yHist = new Uint8Array(LCD_W).fill(BASE_Y);
  private waveIdx = -1;
  private stepsSinceBeat = 100;
  private buf = new Uint8ClampedArray(LCD_W * LCD_H * 4);

  private nextSampleY(cpm: number): number {
    const clamped = Math.max(0, Math.min(999, Math.round(cpm)));
    if (this.waveIdx < 0 && clamped > 0) {
      const bpm = 55 + Math.min(120, Math.floor((clamped * 120) / 700));
      const periodSteps = Math.max(9, Math.round((25 * 60) / bpm));
      if (this.stepsSinceBeat >= periodSteps) {
        this.waveIdx = 0;
        this.stepsSinceBeat = 0;
      }
    }

    if (this.waveIdx >= 0 && this.waveIdx < ECG_WAVE_16.length) {
      const ampPct = 58 + Math.min(42, Math.floor((Math.max(1, clamped) * 42) / 550));
      const dy = Math.round((ECG_WAVE_16[this.waveIdx] * ampPct) / 100);
      this.waveIdx++;
      if (this.waveIdx >= ECG_WAVE_16.length) {
        this.waveIdx = -1;
      }
      return Math.max(10, Math.min(LCD_H - 24, BASE_Y + dy));
    }

    return BASE_Y;
  }

  public step(cpm: number): Uint8ClampedArray {
    this.stepsSinceBeat++;

    // Advance 2 columns per 40ms step (1.6s full sweep across 80px)
    for (let s = 0; s < 2; s++) {
      this.cursorX = (this.cursorX + 1) % LCD_W;
      this.yHist[this.cursorX] = this.nextSampleY(cpm);
    }

    // 1. Dark oscilloscope phosphor background + 16px grid
    for (let y = 0; y < LCD_H; y++) {
      const isGridY = y % 16 === 10;
      const isBase = y === BASE_Y;
      for (let x = 0; x < LCD_W; x++) {
        const isGridX = x % 16 === 0;
        const i = (y * LCD_W + x) * 4;
        if (isBase) {
          this.buf[i] = 14;
          this.buf[i + 1] = 36;
          this.buf[i + 2] = 22;
        } else if (isGridX || isGridY) {
          this.buf[i] = 11;
          this.buf[i + 1] = 26;
          this.buf[i + 2] = 17;
        } else {
          this.buf[i] = 6;
          this.buf[i + 1] = 13;
          this.buf[i + 2] = 9;
        }
        this.buf[i + 3] = 255;
      }
    }

    // 2. Phosphor neon-green trace with 6px blanking gap ahead of cursor
    for (let x = 0; x < LCD_W; x++) {
      const age = (this.cursorX - x + LCD_W) % LCD_W;
      if (age > LCD_W - 7) continue;

      const prevX = (x + LCD_W - 1) % LCD_W;
      const prevAge = (this.cursorX - prevX + LCD_W) % LCD_W;
      const yCur = this.yHist[x];
      const yPrev = prevAge === age + 1 ? this.yHist[prevX] : yCur;

      const y0 = Math.min(yCur, yPrev);
      const y1 = Math.max(yCur, yPrev);

      let r: number;
      let g: number;
      let b: number;
      if (age <= 1) {
        r = 120;
        g = 255;
        b = 175;
      } else {
        g = Math.max(46, Math.round(246 - age * 2.7));
        r = Math.round(g * 0.21);
        b = Math.round(g * 0.48);
      }

      // Soft phosphor halo 1px above/below
      const setHalo = (hy: number) => {
        if (hy < 0 || hy >= LCD_H) return;
        const hi = (hy * LCD_W + x) * 4;
        this.buf[hi] = Math.max(this.buf[hi], Math.round(r * 0.35));
        this.buf[hi + 1] = Math.max(this.buf[hi + 1], Math.round(g * 0.38));
        this.buf[hi + 2] = Math.max(this.buf[hi + 2], Math.round(b * 0.35));
      };
      setHalo(y0 - 1);
      setHalo(y1 + 1);

      for (let y = y0; y <= y1; y++) {
        const idx = (y * LCD_W + x) * 4;
        this.buf[idx] = r;
        this.buf[idx + 1] = g;
        this.buf[idx + 2] = b;
      }
    }

    return this.buf;
  }
}
