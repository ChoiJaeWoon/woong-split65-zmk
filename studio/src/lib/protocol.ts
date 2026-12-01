export const WOONG_HID_USAGE_PAGE = 0xff60;
export const WOONG_HID_USAGE = 0x61;
export const WOONG_REPORT_ID = 0x01;
export const WOONG_PAYLOAD_LEN = 63;

export const WOONG_USB_VID = 0x1d50;
export const DONGLE_USB_PID = 0x615e;
export const RIGHT_LCD_USB_PID = 0x615f;

export const ALBUM_MAX_PAYLOAD = 408 * 1024 - 256; // 417,536 bytes

export const WOONG_FMT_RGB565 = 0x01;
export const WOONG_FMT_PAL8 = 0x02;

export const WOONG_THEME_STARFIELD = 0x00;
export const WOONG_THEME_ECG = 0x01;
export type BuiltinThemeId = typeof WOONG_THEME_STARFIELD | typeof WOONG_THEME_ECG;

export const WOONG_OP_PING = 0x01;
export const WOONG_OP_GET_STATE = 0x02;
export const WOONG_OP_GET_COMBOS = 0x10;
export const WOONG_OP_SET_COMBO = 0x11;
export const WOONG_OP_SET_RGB = 0x18;
export const WOONG_OP_SET_WIDGETS = 0x1c;
export const WOONG_OP_MEDIA_START = 0x20;
export const WOONG_OP_MEDIA_CHUNK = 0x21;
export const WOONG_OP_MEDIA_COMMIT = 0x22;
export const WOONG_OP_MEDIA_CLEAR = 0x23;
export const WOONG_OP_ACK = 0x80;
export const WOONG_OP_BOOTLOADER = 0xf0;
export const WOONG_OP_ERR = 0xff;

export const WOONG_CHUNK_NO_ACK = 0x80;
export const WOONG_CHUNK_WINDOW = 8;

export interface WidgetItemCfg {
  visible: boolean;
  darkPill: boolean;
  x: number;
  y: number;
  colorHex: string;
}

export interface WidgetLayoutCfg {
  bat: WidgetItemCfg;
  ble: WidgetItemCfg;
  layer: WidgetItemCfg;
}

export interface ComboEntry {
  enabled: boolean;
  key1: number;
  key2: number;
  layerMask: number;
  hidUsage: number;
  timeoutMs: number;
}

export interface MediaUploadSpec {
  payload: Uint8Array;
  frameCount: number;
  frameMs: number;
  format: number;
}

export interface RightDeviceState {
  batteryPct: number;
  bleConnected: boolean;
  albumValid: boolean;
  builtinTheme: BuiltinThemeId;
  widgets: WidgetLayoutCfg;
}

export function crc32IEEE(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c ^= data[i];
    for (let b = 0; b < 8; b++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (~c) >>> 0;
}

export function hexToRgb565(hex: string): number {
  const clean = hex.replace("#", "").padEnd(6, "0");
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  return (((r & 0xf8) << 8) | ((g & 0xfc) << 3) | (b >>> 3)) & 0xffff;
}

export function rgb565ToHex(rgb565: number): string {
  const r = Math.round((((rgb565 >>> 11) & 0x1f) * 255) / 31);
  const g = Math.round((((rgb565 >>> 5) & 0x3f) * 255) / 63);
  const b = Math.round(((rgb565 & 0x1f) * 255) / 31);
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b
    .toString(16)
    .padStart(2, "0")}`;
}

export function buildPingPacket(): Uint8Array {
  const pkt = new Uint8Array(WOONG_PAYLOAD_LEN);
  pkt[0] = WOONG_OP_PING;
  return pkt;
}

export function buildGetStatePacket(): Uint8Array {
  const pkt = new Uint8Array(WOONG_PAYLOAD_LEN);
  pkt[0] = WOONG_OP_GET_STATE;
  return pkt;
}

export function buildGetCombosPacket(page: number): Uint8Array {
  const pkt = new Uint8Array(WOONG_PAYLOAD_LEN);
  pkt[0] = WOONG_OP_GET_COMBOS;
  pkt[1] = page & 0xff;
  return pkt;
}

export function buildClearMediaPacket(
  themeId: BuiltinThemeId = WOONG_THEME_STARFIELD
): Uint8Array {
  const pkt = new Uint8Array(WOONG_PAYLOAD_LEN);
  pkt[0] = WOONG_OP_MEDIA_CLEAR;
  pkt[1] = themeId === WOONG_THEME_ECG ? WOONG_THEME_ECG : WOONG_THEME_STARFIELD;
  return pkt;
}

export function buildBootloaderPacket(): Uint8Array {
  const pkt = new Uint8Array(WOONG_PAYLOAD_LEN);
  pkt[0] = WOONG_OP_BOOTLOADER;
  return pkt;
}

export function parseGetStateResponse(resp63: Uint8Array): RightDeviceState | null {
  if (
    resp63.byteLength < 23 ||
    resp63[0] !== WOONG_OP_ACK ||
    resp63[1] !== WOONG_OP_GET_STATE
  ) {
    return null;
  }
  const dv = new DataView(resp63.buffer, resp63.byteOffset, resp63.byteLength);
  const readItem = (base: number): WidgetItemCfg => {
    const flags = resp63[base];
    return {
      visible: (flags & 0x01) !== 0,
      darkPill: (flags & 0x02) !== 0,
      x: Math.min(72, resp63[base + 1]),
      y: Math.min(148, resp63[base + 2]),
      colorHex: rgb565ToHex(dv.getUint16(base + 4, true)),
    };
  };
  return {
    batteryPct: resp63[2],
    bleConnected: resp63[3] !== 0,
    albumValid: resp63[4] !== 0,
    builtinTheme:
      resp63.byteLength > 23 && resp63[23] === WOONG_THEME_ECG
        ? WOONG_THEME_ECG
        : WOONG_THEME_STARFIELD,
    widgets: {
      bat: readItem(5),
      ble: readItem(11),
      layer: readItem(17),
    },
  };
}

export function resolveSyncedBuiltinTheme(state: RightDeviceState): BuiltinThemeId {
  return state.albumValid ? WOONG_THEME_STARFIELD : state.builtinTheme;
}

export function clampWidgetConfig(cfg: WidgetLayoutCfg): WidgetLayoutCfg {
  const clampOne = (w: WidgetItemCfg): WidgetItemCfg => ({
    ...w,
    x: Math.max(0, Math.min(72, Math.round(w.x))),
    y: Math.max(0, Math.min(148, Math.round(w.y))),
  });
  return {
    bat: clampOne(cfg.bat),
    ble: clampOne(cfg.ble),
    layer: clampOne(cfg.layer),
  };
}

export function buildSetWidgetsPacket(rawCfg: WidgetLayoutCfg): Uint8Array {
  const cfg = clampWidgetConfig(rawCfg);
  const pkt = new Uint8Array(WOONG_PAYLOAD_LEN);
  const dv = new DataView(pkt.buffer);
  pkt[0] = WOONG_OP_SET_WIDGETS;

  const items = [cfg.bat, cfg.ble, cfg.layer];
  items.forEach((it, idx) => {
    const base = 1 + idx * 6;
    pkt[base + 0] = (it.visible ? 0x01 : 0) | (it.darkPill ? 0x02 : 0);
    pkt[base + 1] = it.x;
    pkt[base + 2] = it.y;
    pkt[base + 3] = 0;
    dv.setUint16(base + 4, hexToRgb565(it.colorHex), true);
  });
  return pkt;
}

export function buildSetComboPacket(slot: number, entry: ComboEntry): Uint8Array {
  const pkt = new Uint8Array(WOONG_PAYLOAD_LEN);
  const dv = new DataView(pkt.buffer);
  pkt[0] = WOONG_OP_SET_COMBO;
  pkt[1] = slot & 0x0f;
  pkt[2] = entry.enabled ? 1 : 0;
  pkt[3] = Math.max(0, Math.min(81, entry.key1));
  pkt[4] = Math.max(0, Math.min(81, entry.key2));
  pkt[5] = entry.layerMask & 0xff;
  dv.setUint16(6, entry.hidUsage & 0xffff, true);
  dv.setUint16(8, Math.max(15, Math.min(200, entry.timeoutMs)), true);
  return pkt;
}

export function parseComboPageResponse(resp63: Uint8Array): ComboEntry[] {
  if (resp63[0] !== WOONG_OP_ACK || resp63[1] !== WOONG_OP_GET_COMBOS) {
    return [];
  }
  const count = Math.min(7, resp63[3]);
  const dv = new DataView(resp63.buffer, resp63.byteOffset, resp63.byteLength);
  const out: ComboEntry[] = [];
  for (let i = 0; i < count; i++) {
    const base = 4 + i * 8;
    out.push({
      enabled: resp63[base] !== 0,
      key1: resp63[base + 1],
      key2: resp63[base + 2],
      layerMask: resp63[base + 3],
      hidUsage: dv.getUint16(base + 4, true),
      timeoutMs: dv.getUint16(base + 6, true),
    });
  }
  return out;
}

export function buildRgbPacket(opts: {
  sub: number;
  effect?: number;
  hue?: number;
  sat?: number;
  brt?: number;
  target?: number;
}): Uint8Array {
  const pkt = new Uint8Array(WOONG_PAYLOAD_LEN);
  const dv = new DataView(pkt.buffer);
  pkt[0] = WOONG_OP_SET_RGB;
  pkt[1] = opts.sub;
  pkt[2] = (opts.effect ?? 0) & 0x03;
  dv.setUint16(3, Math.max(0, Math.min(359, Math.round(opts.hue ?? 0))), true);
  pkt[5] = Math.max(0, Math.min(100, Math.round(opts.sat ?? 100)));
  pkt[6] = Math.max(0, Math.min(100, Math.round(opts.brt ?? 45)));
  pkt[7] = (opts.target ?? 3) & 0x03; // 1=dongle, 2=right, 3=both
  return pkt;
}

export function buildMediaUploadPackets(spec: MediaUploadSpec): Uint8Array[] {
  if (spec.payload.byteLength === 0 || spec.payload.byteLength > ALBUM_MAX_PAYLOAD) {
    throw new Error(`앨범 용량 한도(408 KB)를 초과했습니다 (${spec.payload.byteLength} bytes).`);
  }
  const packets: Uint8Array[] = [];
  const crc = crc32IEEE(spec.payload);

  const start = new Uint8Array(WOONG_PAYLOAD_LEN);
  const sdv = new DataView(start.buffer);
  start[0] = WOONG_OP_MEDIA_START;
  sdv.setUint32(1, spec.payload.byteLength, true);
  sdv.setUint32(5, crc, true);
  sdv.setUint16(9, spec.frameCount, true);
  sdv.setUint16(11, Math.max(40, Math.min(2000, Math.round(spec.frameMs))), true);
  start[13] = spec.format;
  packets.push(start);

  const CHUNK_MAX = 56;
  const totalChunks = Math.ceil(spec.payload.byteLength / CHUNK_MAX);
  let seq = 0;
  for (let off = 0; off < spec.payload.byteLength; off += CHUNK_MAX) {
    const slice = spec.payload.subarray(
      off,
      Math.min(off + CHUNK_MAX, spec.payload.byteLength)
    );
    const chunk = new Uint8Array(WOONG_PAYLOAD_LEN);
    const cdv = new DataView(chunk.buffer);
    chunk[0] = WOONG_OP_MEDIA_CHUNK;
    cdv.setUint16(1, seq, true);
    const isLast = seq === totalChunks - 1;
    const wantAck = (seq + 1) % WOONG_CHUNK_WINDOW === 0 || isLast;
    chunk[3] = wantAck ? slice.byteLength : slice.byteLength | WOONG_CHUNK_NO_ACK;
    chunk.set(slice, 4);
    packets.push(chunk);
    seq++;
  }

  const commit = new Uint8Array(WOONG_PAYLOAD_LEN);
  commit[0] = WOONG_OP_MEDIA_COMMIT;
  packets.push(commit);

  return packets;
}

export function getSecureRedirectUrl(
  protocol: string,
  hostname: string,
  pathname = "/"
): string | null {
  if (protocol === "https:") return null;
  if (hostname === "localhost" || hostname === "127.0.0.1") return null;
  return `https://${hostname}:8443${pathname}`;
}

/* Browser WebHID helper for Dongle (0x615E) and Right LCD (0x615F) */
export interface HidDeviceHandle {
  productName: string;
  productId: number;
  isOpened(): boolean;
  sendFireAndForget(pkt63: Uint8Array): Promise<void>;
  sendAndWaitAck(pkt63: Uint8Array, timeoutMs?: number): Promise<Uint8Array>;
  close(): Promise<void>;
}

interface WebHidFilter {
  vendorId?: number;
  productId?: number;
  usagePage?: number;
  usage?: number;
}

interface WebHidNavigator {
  hid?: {
    requestDevice(opts: { filters: WebHidFilter[] }): Promise<any[]>;
    addEventListener(type: string, cb: (ev: any) => void): void;
    removeEventListener(type: string, cb: (ev: any) => void): void;
  };
}

export function buildWoongHidFilters(preferredPid?: number): WebHidFilter[] {
  return preferredPid
    ? [
        {
          vendorId: WOONG_USB_VID,
          productId: preferredPid,
          usagePage: WOONG_HID_USAGE_PAGE,
          usage: WOONG_HID_USAGE,
        },
      ]
    : [{ vendorId: WOONG_USB_VID, usagePage: WOONG_HID_USAGE_PAGE, usage: WOONG_HID_USAGE }];
}

export async function openWoongHidDevice(
  preferredPid?: number,
  onDisconnected?: () => void
): Promise<HidDeviceHandle> {
  const nav = navigator as unknown as WebHidNavigator;
  if (!nav.hid) {
    throw new Error("이 브라우저는 WebHID를 지원하지 않거나 HTTPS 연결이 아닙니다.");
  }
  const filters = buildWoongHidFilters(preferredPid);

  const devices = await nav.hid.requestDevice({ filters });
  if (!devices || devices.length === 0) {
    throw new Error("선택된 장치가 없습니다.");
  }
  const dev = devices[0];
  if (!dev.opened) {
    await dev.open();
  }

  const handleDisconnect = (ev: any) => {
    if (ev?.device === dev) {
      nav.hid?.removeEventListener("disconnect", handleDisconnect);
      onDisconnected?.();
    }
  };
  nav.hid.addEventListener("disconnect", handleDisconnect);

  return {
    productName: dev.productName || "Woong Split65",
    productId: dev.productId || 0,
    isOpened() {
      return Boolean(dev.opened);
    },
    async sendFireAndForget(pkt63: Uint8Array): Promise<void> {
      if (!dev.opened) {
        throw new Error("장치 USB 연결이 해제되었습니다.");
      }
      await dev.sendReport(WOONG_REPORT_ID, pkt63);
    },
    sendAndWaitAck(pkt63: Uint8Array, timeoutMs = 3500): Promise<Uint8Array> {
      if (!dev.opened) {
        return Promise.reject(new Error("장치 USB 연결이 해제되었습니다."));
      }
      return new Promise((resolve, reject) => {
        const timer = window.setTimeout(() => {
          dev.removeEventListener("inputreport", onReport);
          reject(new Error("장치 응답 시간이 초과되었습니다. 연결 상태를 확인해 주세요."));
        }, timeoutMs);

        const onReport = (ev: any) => {
          const raw = new Uint8Array(
            ev.data.buffer,
            ev.data.byteOffset,
            ev.data.byteLength
          );
          if (raw[1] !== pkt63[0]) {
            return;
          }
          if (raw[0] === WOONG_OP_ERR) {
            window.clearTimeout(timer);
            dev.removeEventListener("inputreport", onReport);
            const code = raw[2];
            reject(
              new Error(
                code === 0xee
                  ? "우측 키보드가 아직 동글과 무선 연결되지 않았습니다."
                  : `장치 처리 오류 (코드 ${code})`
              )
            );
            return;
          }
          if (raw[0] === WOONG_OP_ACK) {
            /* For MEDIA_CHUNK ACKs, verify the 16-bit sequence number matches */
            if (
              pkt63[0] === WOONG_OP_MEDIA_CHUNK &&
              (raw[2] !== pkt63[1] || raw[3] !== pkt63[2])
            ) {
              return;
            }
            window.clearTimeout(timer);
            dev.removeEventListener("inputreport", onReport);
            resolve(raw);
          }
        };

        dev.addEventListener("inputreport", onReport);
        dev.sendReport(WOONG_REPORT_ID, pkt63).catch((err: unknown) => {
          window.clearTimeout(timer);
          dev.removeEventListener("inputreport", onReport);
          reject(err);
        });
      });
    },
    async close() {
      nav.hid?.removeEventListener("disconnect", handleDisconnect);
      if (dev.opened) {
        await dev.close();
      }
    },
  };
}
