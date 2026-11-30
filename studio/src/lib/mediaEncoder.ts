import { decompressFrames, parseGIF } from "gifuct-js";
import {
  ALBUM_MAX_PAYLOAD,
  WOONG_FMT_PAL8,
  WOONG_FMT_RGB565,
  type MediaUploadSpec,
} from "./protocol";

export const LCD_W = 80;
export const LCD_H = 160;

const RGB565_FRAME_BYTES = LCD_W * LCD_H * 2; // 25,600 bytes (max 16 frames in 408KB)
const PAL8_HEADER_BYTES = 512; // 256 * 2 bytes
const PAL8_FRAME_BYTES = LCD_W * LCD_H; // 12,800 bytes (max 32 frames in 408KB)

function rgbaToBe565(r: number, g: number, b: number): [number, number] {
  const v = (((r & 0xf8) << 8) | ((g & 0xfc) << 3) | (b >>> 3)) & 0xffff;
  return [(v >>> 8) & 0xff, v & 0xff];
}

export function encodeRgbaFramesToAlbum(
  rawFrames: Uint8ClampedArray[],
  rawFrameMs: number
): MediaUploadSpec {
  if (rawFrames.length === 0) {
    throw new Error("변환할 이미지 프레임이 없습니다.");
  }

  let frames = rawFrames;
  let frameMs = Math.max(40, Math.round(rawFrameMs || 100));

  // Automatically decimate frame step if frame count exceeds PAL8 capacity (32 frames)
  const maxPal8Frames = Math.floor((ALBUM_MAX_PAYLOAD - PAL8_HEADER_BYTES) / PAL8_FRAME_BYTES);
  if (frames.length > maxPal8Frames) {
    const step = Math.ceil(frames.length / maxPal8Frames);
    frames = frames.filter((_, idx) => idx % step === 0).slice(0, maxPal8Frames);
    frameMs = Math.min(2000, frameMs * step);
  }

  // Use lossless 16-bit RGB565 whenever it fits cleanly inside 408KB (<= 16 frames)
  if (frames.length * RGB565_FRAME_BYTES <= ALBUM_MAX_PAYLOAD) {
    const out = new Uint8Array(frames.length * RGB565_FRAME_BYTES);
    let off = 0;
    for (const f of frames) {
      for (let p = 0; p < LCD_W * LCD_H; p++) {
        const r = f[p * 4];
        const g = f[p * 4 + 1];
        const b = f[p * 4 + 2];
        const [hi, lo] = rgbaToBe565(r, g, b);
        out[off++] = hi;
        out[off++] = lo;
      }
    }
    return {
      payload: out,
      frameCount: frames.length,
      frameMs,
      format: WOONG_FMT_RGB565,
    };
  }

  // Otherwise quantize across frames into a unified 256-color RGB332/popularity palette (PAL8)
  // Using fast 3-3-2 bit cube (8*8*4 = 256 exact buckets) with exact per-bucket centroid colors!
  const sumR = new Float64Array(256);
  const sumG = new Float64Array(256);
  const sumB = new Float64Array(256);
  const counts = new Uint32Array(256);

  for (const f of frames) {
    for (let p = 0; p < LCD_W * LCD_H; p++) {
      const r = f[p * 4];
      const g = f[p * 4 + 1];
      const b = f[p * 4 + 2];
      const bucket = (r & 0xe0) | ((g & 0xe0) >>> 3) | (b >>> 6);
      sumR[bucket] += r;
      sumG[bucket] += g;
      sumB[bucket] += b;
      counts[bucket]++;
    }
  }

  const out = new Uint8Array(PAL8_HEADER_BYTES + frames.length * PAL8_FRAME_BYTES);
  for (let i = 0; i < 256; i++) {
    let r: number;
    let g: number;
    let b: number;
    if (counts[i] > 0) {
      r = Math.round(sumR[i] / counts[i]);
      g = Math.round(sumG[i] / counts[i]);
      b = Math.round(sumB[i] / counts[i]);
    } else {
      r = (i & 0xe0) | 0x10;
      g = ((i & 0x1c) << 3) | 0x10;
      b = ((i & 0x03) << 6) | 0x20;
    }
    const [hi, lo] = rgbaToBe565(r, g, b);
    out[i * 2] = hi;
    out[i * 2 + 1] = lo;
  }

  let off = PAL8_HEADER_BYTES;
  for (const f of frames) {
    for (let p = 0; p < LCD_W * LCD_H; p++) {
      const r = f[p * 4];
      const g = f[p * 4 + 1];
      const b = f[p * 4 + 2];
      out[off++] = (r & 0xe0) | ((g & 0xe0) >>> 3) | (b >>> 6);
    }
  }

  return {
    payload: out,
    frameCount: frames.length,
    frameMs,
    format: WOONG_FMT_PAL8,
  };
}

/* Browser file loader: center-crops any PNG/JPG/WebP/GIF to 80x160 RGBA frames */
export async function decodeMediaFileTo80x160(file: File): Promise<{
  frames: Uint8ClampedArray[];
  frameMs: number;
}> {
  const isGif =
    file.type === "image/gif" || file.name.toLowerCase().endsWith(".gif");

  if (isGif) {
    const buf = await file.arrayBuffer();
    const gif = parseGIF(buf);
    const raw = decompressFrames(gif, true);
    if (raw.length > 0) {
      const gw = gif.lsd.width;
      const gh = gif.lsd.height;
      const compCanvas = document.createElement("canvas");
      compCanvas.width = gw;
      compCanvas.height = gh;
      const compCtx = compCanvas.getContext("2d")!;
      compCtx.fillStyle = "#090b0e";
      compCtx.fillRect(0, 0, gw, gh);

      const patchCanvas = document.createElement("canvas");
      const patchCtx = patchCanvas.getContext("2d")!;

      const dstCanvas = document.createElement("canvas");
      dstCanvas.width = LCD_W;
      dstCanvas.height = LCD_H;
      const dstCtx = dstCanvas.getContext("2d")!;

      const scale = Math.max(LCD_W / gw, LCD_H / gh);
      const dw = gw * scale;
      const dh = gh * scale;
      const dx = (LCD_W - dw) / 2;
      const dy = (LCD_H - dh) / 2;

      const frames: Uint8ClampedArray[] = [];
      let delaySum = 0;

      for (const fr of raw) {
        patchCanvas.width = fr.dims.width;
        patchCanvas.height = fr.dims.height;
        const imgData = new ImageData(
          new Uint8ClampedArray(fr.patch),
          fr.dims.width,
          fr.dims.height
        );
        patchCtx.putImageData(imgData, 0, 0);
        compCtx.drawImage(patchCanvas, fr.dims.left, fr.dims.top);

        dstCtx.fillStyle = "#090b0e";
        dstCtx.fillRect(0, 0, LCD_W, LCD_H);
        dstCtx.drawImage(compCanvas, dx, dy, dw, dh);
        frames.push(new Uint8ClampedArray(dstCtx.getImageData(0, 0, LCD_W, LCD_H).data));
        delaySum += fr.delay || 90;

        if (fr.disposalType === 2) {
          compCtx.fillStyle = "#090b0e";
          compCtx.fillRect(fr.dims.left, fr.dims.top, fr.dims.width, fr.dims.height);
        }
      }

      return {
        frames,
        frameMs: Math.max(50, Math.round(delaySum / raw.length)),
      };
    }
  }

  const bitmap = await createImageBitmap(file);
  const dstCanvas = document.createElement("canvas");
  dstCanvas.width = LCD_W;
  dstCanvas.height = LCD_H;
  const ctx = dstCanvas.getContext("2d")!;
  ctx.fillStyle = "#090b0e";
  ctx.fillRect(0, 0, LCD_W, LCD_H);

  const scale = Math.max(LCD_W / bitmap.width, LCD_H / bitmap.height);
  const dw = bitmap.width * scale;
  const dh = bitmap.height * scale;
  ctx.drawImage(bitmap, (LCD_W - dw) / 2, (LCD_H - dh) / 2, dw, dh);
  bitmap.close();

  return {
    frames: [new Uint8ClampedArray(ctx.getImageData(0, 0, LCD_W, LCD_H).data)],
    frameMs: 120,
  };
}
