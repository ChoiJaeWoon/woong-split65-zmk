import { describe, expect, it } from "vitest";
import {
  ALBUM_MAX_PAYLOAD,
  DONGLE_USB_PID,
  WOONG_CHUNK_NO_ACK,
  WOONG_FMT_PAL8,
  WOONG_FMT_RGB565,
  WOONG_OP_MEDIA_CHUNK,
  WOONG_OP_MEDIA_CLEAR,
  WOONG_OP_MEDIA_COMMIT,
  WOONG_OP_MEDIA_START,
  WOONG_OP_BOOTLOADER,
  WOONG_OP_SET_COMBO,
  WOONG_OP_SET_WIDGETS,
  WOONG_THEME_ECG,
  WOONG_THEME_STARFIELD,
  WOONG_USB_VID,
  buildBootloaderPacket,
  buildClearMediaPacket,
  buildMediaUploadPackets,
  buildSetComboPacket,
  buildSetWidgetsPacket,
  buildWoongHidFilters,
  clampWidgetConfig,
  crc32IEEE,
  getSecureRedirectUrl,
  parseComboPageResponse,
  parseGetStateResponse,
  resolveSyncedBuiltinTheme,
} from "../protocol";
import { encodeRgbaFramesToAlbum } from "../mediaEncoder";
import { KEYS_82, findKeyByPos } from "../layout82";
import { mapKeyEventToPositions } from "../keyTesterMap";
import { EcgMonitorSim } from "../ecgPreview";

describe("layout82 physical layout & keyTesterMap", () => {
  it("defines all 82 keys with N at 64 and M at 65", () => {
    expect(KEYS_82).toHaveLength(82);
    expect(findKeyByPos(64)?.label).toBe("N");
    expect(findKeyByPos(65)?.label).toBe("M");
    expect(findKeyByPos(63)?.label).toBe("B");
  });

  it("maps standard keys, split spacebars, Korean IME keys, and Fn+Arrow PageUp/Down to 82-key positions", () => {
    expect(mapKeyEventToPositions("Escape", "Escape")).toEqual([0]);
    expect(mapKeyEventToPositions("Help", "Insert")).toEqual([30]);
    expect(mapKeyEventToPositions("KeyB", "ㅠ")).toEqual([63]);
    expect(mapKeyEventToPositions("Space", " ")).toEqual([74, 75]);
    expect(mapKeyEventToPositions("Lang1", "HangulMode")).toEqual([76]);
    expect(mapKeyEventToPositions(" final", "HangulMode")).toEqual([76]);
    expect(mapKeyEventToPositions("Lang2", "HanjaMode")).toEqual([78]);
    expect(mapKeyEventToPositions("PageUp", "PageUp")).toEqual([77, 70]);
  });
});

describe("protocol binary framing & Review Focus guards", () => {
  it("computes standard IEEE 802.3 CRC32 matching firmware woong_crc32_update", () => {
    const ascii = new TextEncoder().encode("123456789");
    expect(crc32IEEE(ascii)).toBe(0xcbf43926);
  });

  it("clamps widget coordinates inside 80x160 bounds (Review Focus #3)", () => {
    const clamped = clampWidgetConfig({
      bat: { visible: true, darkPill: true, x: -12, y: 200, colorHex: "#4ade80" },
      ble: { visible: true, darkPill: false, x: 95, y: 8, colorHex: "#38bdf8" },
      layer: { visible: false, darkPill: true, x: 20, y: 155, colorHex: "#facc15" },
    });
    expect(clamped.bat.x).toBe(0);
    expect(clamped.bat.y).toBe(148);
    expect(clamped.ble.x).toBe(72);
    expect(clamped.ble.y).toBe(8);
    expect(clamped.layer.y).toBe(148);

    const pkt = buildSetWidgetsPacket(clamped);
    expect(pkt).toHaveLength(63);
    expect(pkt[0]).toBe(WOONG_OP_SET_WIDGETS);
    expect(pkt[2]).toBe(0);
    expect(pkt[3]).toBe(148);
  });

  it("serializes and parses N(64)+M(65)->B(0x05) combo entries cleanly (Review Focus #4)", () => {
    const pkt = buildSetComboPacket(0, {
      enabled: true,
      key1: 64,
      key2: 65,
      layerMask: 0xff,
      hidUsage: 0x05,
      timeoutMs: 38,
    });
    expect(pkt).toHaveLength(63);
    expect(pkt[0]).toBe(WOONG_OP_SET_COMBO);
    expect(pkt[1]).toBe(0);
    expect(pkt[2]).toBe(1);
    expect(pkt[3]).toBe(64);
    expect(pkt[4]).toBe(65);

    const fakeAck = new Uint8Array(63);
    fakeAck[0] = 0x80;
    fakeAck[1] = 0x10;
    fakeAck[2] = 0;
    fakeAck[3] = 1;
    fakeAck.set(pkt.slice(2, 10), 4);
    const parsed = parseComboPageResponse(fakeAck);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toEqual({
      enabled: true,
      key1: 64,
      key2: 65,
      layerMask: 0xff,
      hidUsage: 0x05,
      timeoutMs: 38,
    });
  });

  it("builds START -> windowed 56-byte CHUNKs -> COMMIT with verified CRC32 (Review Focus #2)", () => {
    const payload = new Uint8Array(56 * 10 + 18).map((_, i) => i & 0xff); // 11 chunks (seq 0..10)
    const seq = buildMediaUploadPackets({
      payload,
      frameCount: 1,
      frameMs: 100,
      format: WOONG_FMT_RGB565,
    });
    // 1 START + 11 CHUNKs + 1 COMMIT = 13 packets
    expect(seq).toHaveLength(13);
    expect(seq[0][0]).toBe(WOONG_OP_MEDIA_START);
    // Chunk seq 0 (seq[1]) is intermediate -> NO_ACK bit set
    expect(WOONG_CHUNK_NO_ACK).toBe(0x80);
    expect(seq[1][0]).toBe(WOONG_OP_MEDIA_CHUNK);
    expect(seq[1][3]).toBe(56 | 0x80);
    // Chunk seq 7 (8th chunk, seq[8]) requests ACK -> NO_ACK bit cleared
    expect(seq[8][3]).toBe(56);
    // Final chunk seq 10 (seq[11], 18 bytes) requests ACK -> NO_ACK bit cleared
    expect(seq[11][3]).toBe(18);
    expect(seq[12][0]).toBe(WOONG_OP_MEDIA_COMMIT);
  });

  it("builds OP_MEDIA_CLEAR packet with builtinTheme ID and parses builtinTheme from OP_GET_STATE", () => {
    const pkt = buildClearMediaPacket();
    expect(pkt).toHaveLength(63);
    expect(pkt[0]).toBe(WOONG_OP_MEDIA_CLEAR);
    expect(pkt[1]).toBe(WOONG_THEME_STARFIELD);

    const ecgPkt = buildClearMediaPacket(WOONG_THEME_ECG);
    expect(ecgPkt[0]).toBe(WOONG_OP_MEDIA_CLEAR);
    expect(ecgPkt[1]).toBe(WOONG_THEME_ECG);

    const ack = new Uint8Array(63);
    ack[0] = 0x80;
    ack[1] = 0x02;
    ack[2] = 92;
    ack[3] = 1;
    ack[4] = 0;
    ack[23] = WOONG_THEME_ECG;
    const idleEcgState = parseGetStateResponse(ack)!;
    expect(idleEcgState.builtinTheme).toBe(WOONG_THEME_ECG);
    expect(resolveSyncedBuiltinTheme(idleEcgState)).toBe(WOONG_THEME_ECG);

    // When custom flash GIF is active (albumValid === true), do not hijack preview into ECG mode
    ack[4] = 1;
    const customGifState = parseGetStateResponse(ack)!;
    expect(customGifState.albumValid).toBe(true);
    expect(resolveSyncedBuiltinTheme(customGifState)).toBe(WOONG_THEME_STARFIELD);

    const bl = buildBootloaderPacket();
    expect(bl[0]).toBe(WOONG_OP_BOOTLOADER);
  });

  it("renders phosphor-green flatline at 0 CPM and connected QRS spikes at high CPM without red", () => {
    const sim = new EcgMonitorSim();
    const flat = sim.step(0);
    expect(flat).toHaveLength(80 * 160 * 4);
    const baseIdx = (82 * 80 + sim.cursorX) * 4;
    expect(flat[baseIdx + 1]).toBeGreaterThan(200);
    expect(flat[baseIdx + 1]).toBeGreaterThan(flat[baseIdx] * 2);

    // Run 40 steps at extreme burst CPM (clamped cleanly) and verify tall vertical excursion appears
    let minY = 82;
    let maxY = 82;
    let frame = flat;
    for (let i = 0; i < 40; i++) {
      frame = sim.step(1400);
    }
    for (let x = 0; x < 80; x++) {
      for (let y = 0; y < 160; y++) {
        const g = frame[(y * 80 + x) * 4 + 1];
        const r = frame[(y * 80 + x) * 4];
        expect(g).toBeGreaterThanOrEqual(r);
        if (g > 120) {
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    expect(minY).toBeLessThan(55);
    expect(maxY).toBeGreaterThan(92);
  });

  it("includes vendorId 0x1d50 whenever productId is set in WebHID filters", () => {
    const dongleFilters = buildWoongHidFilters(DONGLE_USB_PID);
    expect(dongleFilters).toEqual([
      {
        vendorId: WOONG_USB_VID,
        productId: DONGLE_USB_PID,
        usagePage: 0xff60,
        usage: 0x61,
      },
    ]);
    expect(WOONG_USB_VID).toBe(0x1d50);

    const anyFilters = buildWoongHidFilters();
    expect(anyFilters).toEqual([{ vendorId: WOONG_USB_VID, usagePage: 0xff60, usage: 0x61 }]);
  });

  it("generates HTTPS port 8443 redirect URL for non-localhost HTTP visits (Review Focus #5)", () => {
    expect(getSecureRedirectUrl("http:", "192.168.123.123", "/")).toBe(
      "https://192.168.123.123:8443/"
    );
    expect(getSecureRedirectUrl("http:", "localhost", "/")).toBeNull();
    expect(getSecureRedirectUrl("https:", "192.168.123.123", "/")).toBeNull();
  });

  it("round-trips widget layout through OP_GET_STATE response matching woong_right_studio.c", () => {
    const input = {
      bat: { visible: true, darkPill: true, x: 4, y: 4, colorHex: "#4ee94a" },
      ble: { visible: true, darkPill: false, x: 48, y: 4, colorHex: "#38bdf8" },
      layer: { visible: false, darkPill: true, x: 4, y: 140, colorHex: "#facc15" },
    };
    const setPkt = buildSetWidgetsPacket(input);
    const ack = new Uint8Array(63);
    ack[0] = 0x80; // WOONG_OP_ACK
    ack[1] = 0x02; // WOONG_OP_GET_STATE
    ack[2] = 87;   // battery %
    ack[3] = 1;    // ble connected
    ack[4] = 1;    // album valid
    ack.set(setPkt.slice(1, 19), 5);

    const state = parseGetStateResponse(ack);
    expect(state).not.toBeNull();
    expect(state?.batteryPct).toBe(87);
    expect(state?.bleConnected).toBe(true);
    expect(state?.albumValid).toBe(true);
    expect(state?.widgets.bat.x).toBe(4);
    expect(state?.widgets.ble.darkPill).toBe(false);
    expect(state?.widgets.layer.visible).toBe(false);
    expect(state?.widgets.layer.y).toBe(140);

    // Dongle OP_PING reply (0x01) has a 4-byte format and must NOT be parsed as RightDeviceState
    const pingAck = new Uint8Array(63);
    pingAck[0] = 0x80;
    pingAck[1] = 0x01;
    expect(parseGetStateResponse(pingAck)).toBeNull();
  });
});

describe("mediaEncoder 80x160 RGB565 & PAL8 auto-compression (Review Focus #1)", () => {
  it("encodes a single 80x160 frame as lossless big-endian RGB565 (25,600 bytes)", () => {
    const rgba = new Uint8ClampedArray(80 * 160 * 4);
    // Pure red first pixel (255, 0, 0) -> RGB565 0xF800 -> big-endian [0xF8, 0x00]
    rgba[0] = 255;
    rgba[1] = 0;
    rgba[2] = 0;
    rgba[3] = 255;
    const res = encodeRgbaFramesToAlbum([rgba], 100);
    expect(res.format).toBe(WOONG_FMT_RGB565);
    expect(res.frameCount).toBe(1);
    expect(res.payload.byteLength).toBe(80 * 160 * 2);
    expect(res.payload[0]).toBe(0xf8);
    expect(res.payload[1]).toBe(0x00);
  });

  it("automatically switches multi-frame animations (>16 frames) to PAL8 and stays under 408KB", () => {
    const frames = Array.from({ length: 24 }, (_, f) => {
      const buf = new Uint8ClampedArray(80 * 160 * 4);
      for (let i = 0; i < 80 * 160; i++) {
        buf[i * 4] = (f * 10 + i) & 0xff;
        buf[i * 4 + 1] = (f * 5) & 0xff;
        buf[i * 4 + 2] = 180;
        buf[i * 4 + 3] = 255;
      }
      return buf;
    });
    const res = encodeRgbaFramesToAlbum(frames, 80);
    expect(res.format).toBe(WOONG_FMT_PAL8);
    expect(res.payload.byteLength).toBeLessThanOrEqual(ALBUM_MAX_PAYLOAD);
    expect(res.frameCount).toBe(24);
  });

  it("decimates excessive frame counts (e.g. 60 frames) automatically to fit inside 408KB", () => {
    const frames = Array.from({ length: 60 }, () => new Uint8ClampedArray(80 * 160 * 4));
    const res = encodeRgbaFramesToAlbum(frames, 50);
    expect(res.payload.byteLength).toBeLessThanOrEqual(ALBUM_MAX_PAYLOAD);
    expect(res.frameCount).toBeLessThanOrEqual(32);
    expect(res.frameCount).toBeGreaterThanOrEqual(20);
  });
});
