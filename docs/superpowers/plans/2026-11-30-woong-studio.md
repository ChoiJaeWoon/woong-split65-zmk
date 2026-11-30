# Woong Studio Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and deploy `Woong Studio`—a custom browser-based configurator (82-key ZMK Studio keymap editor, dynamic combo editor with `N+M=B(ㅠ)`, wireless Right 3-pixel RGB sync, and `80×160` full-bleed GIF/image + drag-grid widget LCD studio with `[📡 무선 전송]` and `[⚡ 유선 1초 전송]` buttons)—alongside its matching ZMK hybrid extension firmware, deployed over `HTTPS` via Docker on `192.168.123.123`.

**Architecture:** Hybrid Approach A from the spec: official ZMK Studio (`WebSerial` protobuf RPC via `@zmkfirmware/zmk-studio-ts-client`) handles all 82-key layer bindings with 100% upstream compatibility, while a custom 64-byte Vendor Raw HID interface (`WebHID`, `usagePage = 0xFF60`, `usage = 0x61`) on the Dongle (`PID 0x615E`) and Right Peripheral (`PID 0x615F`) plus a custom BLE GATT service (`Woong Sync Service`) handles runtime combos, peripheral RGB control, active-layer sync, widget grid layout, and chunked `CRC32`-verified media uploads into a dedicated `408 KB` flash partition (`0x86000..0xEC000`). Caddy inside `docker-compose.yml` serves `HTTPS` (`tls internal` on `:8443` + HTTP on `:8765`) so Chrome unlocks `WebSerial` and `WebHID` directly on LAN (`https://192.168.123.123:8443`) and Tailscale (`https://100.97.109.34:8443`).

**Tech Stack:** Zephyr 3.5 / ZMK `v0.3` (C11, `usb_hid`, `bt_gatt`, `flash_area`, `settings/nvs`, `LVGL 8`), TypeScript, React 19, Vite, Tailwind CSS v4, `@zmkfirmware/zmk-studio-ts-client`, `gifuct-js`, Vitest, Docker + Caddy 2.

**Spec:** `docs/superpowers/specs/2026-11-30-woong-studio-design.md`

## Global Constraints

- Hardware pinouts and `ws2812_nrf_pwm.c` (`NRF_PWM0` 16 MHz EasyDMA on `P0.08` Dongle and `P0.11` Right) remain untouched.
- Right `nRF52840` flash layout: `code_partition = 0x26000..0x86000` (`384 KB`, `< 0xAD000` UF2 ceiling), `album_partition = 0x86000..0xEC000` (`408 KB`), `storage_partition = 0xEC000..0xF4000` (`32 KB`).
- USB Raw HID uses `usagePage = 0xFF60`, `usage = 0x61`, `Report ID = 1` (`63-byte` payload via EP0 `SET_REPORT` + `64-byte` Interrupt IN response), Dongle `USB_PRODUCT_ID = 0x615E`, Right `USB_PRODUCT_ID = 0x615F` (no keyboard HID on Right).
- `.github/workflows/build.yml` filters on `config/**`, `build.yaml`, and `.github/workflows/build.yml` so `studio/**` commits do not waste firmware CI minutes.
- Explicit two-button upload UX: `[📡 무선 전송]` (via Dongle `0x615E`) and `[⚡ 유선 1초 전송]` (via Right `0x615F`).

## Review Focus

1. **Oversized or multi-frame GIF exceeding `408 KB` (`417,792` bytes):** Image encoder must automatically decimate frame step / quantize to 8-bit indexed palette (`RGB565` 256-color table + 1-byte indices = `13,312` bytes/frame, fitting up to `31` full `80×160` frames!) and reject with a clear Korean error if still over `417,792` bytes rather than overflowing flash.
2. **Interrupted media upload (cable unplugged or BLE dropped mid-stream):** Right flash header stores magic + `CRC32` in the last-written metadata slot only on `OP_MEDIA_COMMIT` (`0x22`) after verifying `CRC32` across all written frame bytes; partial writes leave screen on safe fallback background without crashing LVGL.
3. **Widget dragged near edge of `80×160` display:** Encoder and firmware clamp widget `x` to `0..72` and `y` to `0..148` so labels never clip off-screen or wrap corruptly.
4. **Combo partial tap (`N` pressed alone at normal typing speed):** Dynamic combo engine buffers the first combo candidate key for up to `timeout_ms` (`35ms` default) and immediately flushes the original key press + release in order if the partner key is not pressed in time or another key arrives.
5. **Non-HTTPS browser visit (`http://192.168.123.123:8765`):** UI immediately detects `!window.isSecureContext` and displays a one-click redirect button to `https://<host>:8443` instead of failing with `navigator.serial is undefined`.

---

### Task 1: Scope Firmware CI & Shared Binary Protocol Specification

**Files:**
- Modify: `.github/workflows/build.yml`
- Create: `config/boards/shields/nocfree_split65/woong_proto.h`

**Interfaces:**
- Produces: `woong_proto.h` constants (`WOONG_HID_USAGE_PAGE = 0xFF60`, `WOONG_HID_USAGE = 0x61`, `WOONG_REPORT_ID = 0x01`, `WOONG_PAYLOAD_LEN = 63`, opcodes `OP_PING = 0x01`, `OP_GET_STATE = 0x02`, `OP_GET_COMBOS = 0x10`, `OP_SET_COMBO = 0x11`, `OP_SET_RGB = 0x18`, `OP_SET_WIDGETS = 0x1C`, `OP_MEDIA_START = 0x20`, `OP_MEDIA_CHUNK = 0x21`, `OP_MEDIA_COMMIT = 0x22`, `OP_ACK = 0x80`, `OP_ERR = 0xFF`), `struct woong_combo_entry` (8 bytes packed), `struct woong_widget_cfg` (16 bytes packed), `struct woong_album_header` (32 bytes packed, magic `0x574E4731` `"WNG1"`).

- [ ] **Step 1: Add path filters to `.github/workflows/build.yml`** (`config/**`, `build.yaml`, `.github/workflows/build.yml`, plus `workflow_dispatch`).
- [ ] **Step 2: Create `config/boards/shields/nocfree_split65/woong_proto.h`** defining exact packed structs, BLE 128-bit UUID macros (`WOONG_SYNC_SVC_UUID`, `WOONG_SYNC_CMD_UUID`, `WOONG_SYNC_ACK_UUID`), and CRC32 helper declaration.

---

### Task 2: Right Peripheral Album Flash, Custom `80×160` LVGL Screen & Dual Receiver (BLE + USB Raw HID)

**Files:**
- Modify: `config/boards/shields/nocfree_split65/nocfree_split65_right.overlay`
- Modify: `config/boards/shields/nocfree_split65/nocfree_split65_right.conf`
- Modify: `config/boards/shields/nocfree_split65/CMakeLists.txt`
- Create: `config/boards/shields/nocfree_split65/woong_right_studio.c`

**Interfaces:**
- Consumes: `woong_proto.h`
- Produces: `lv_obj_t *zmk_display_status_screen(void)` (strong override of ZMK weak symbol when `CONFIG_ZMK_DISPLAY_STATUS_SCREEN_CUSTOM=y`), `album_partition` at `0x86000` (`0x66000` bytes), BLE GATT peripheral service `WOONG_SYNC_SVC_UUID`, and `HID_0` Raw HID device (`PID 0x615F`).

- [ ] **Step 1: Update `nocfree_split65_right.overlay` flash partitions** (`code_partition` `0x26000` size `0x60000`, `album_partition` `0x86000` size `0x66000`, `storage_partition` `0xEC000` size `0x8000`).
- [ ] **Step 2: Configure `nocfree_split65_right.conf`** (`CONFIG_ZMK_DISPLAY_STATUS_SCREEN_CUSTOM=y`, `CONFIG_FLASH=y`, `CONFIG_FLASH_MAP=y`, `CONFIG_MPU_ALLOW_FLASH_WRITE=y`, `CONFIG_USB_DEVICE_STACK=y`, `CONFIG_USB_DEVICE_PID=0x615F`, `CONFIG_USB_DEVICE_PRODUCT="Woong Split65 Right LCD"`, `CONFIG_USB_HID_DEVICE_COUNT=1`, `CONFIG_ZMK_USB=n`).
- [ ] **Step 3: Implement `woong_right_studio.c`**:
  - NVS-backed `woong_widget_cfg` (`bat`, `ble`, `layer` X/Y, visible bitmask, dark pill toggle, RGB565 text color) with default layout matching the prototype.
  - Flash `album_partition` streaming writer: erases `4KB` sectors on demand during `OP_MEDIA_START`/`OP_MEDIA_CHUNK`, verifies IEEE `CRC32` across payload on `OP_MEDIA_COMMIT`, writes `"WNG1"` header last, and hot-reloads the LVGL canvas (`RGB565` raw and `PAL8` 256-color indexed frame decoder into a single `80×160×2 = 25.6 KB` SRAM frame buffer updated by `k_timer` at `frame_ms`).
  - `zmk_display_status_screen()` rendering full-screen `80×160` `lv_canvas` background (stylish dark pixel-starfield default when album empty) + 3 positioned `lv_label` overlay pills updated every `1s` / on BLE sync events.
  - Shared `woong_right_handle_packet()` invoked by both `HID_0` `set_report` (wired 1s upload) and `WOONG_SYNC_CMD_UUID` GATT write (wireless upload, RGB control via `zmk_rgb_underglow_*`, widget layout, and active layer index).

---

### Task 3: Dongle Central Dynamic Combos (`N+M=B`), BLE GATT Sync Client & USB Raw HID Bridge

**Files:**
- Modify: `config/nocfree_split65.keymap`
- Modify: `config/boards/shields/nocfree_split65/nocfree_split65.keymap`
- Modify: `config/boards/shields/nocfree_split65/nocfree_split65_dongle.conf`
- Modify: `config/boards/shields/nocfree_split65/CMakeLists.txt`
- Create: `config/boards/shields/nocfree_split65/woong_dongle_studio.c`

**Interfaces:**
- Consumes: `woong_proto.h`
- Produces: `HID_1` Raw HID device (`CONFIG_USB_HID_DEVICE_COUNT=2`, `PID 0x615E`), 16-slot NVS-backed runtime 2-key combo engine (slot 0 pre-populated with `pos 64 (N) + pos 65 (M) -> HID_USAGE_KEY_KEYBOARD_B (0x05)`, `timeout_ms = 38`), `zmk_layer_state_changed` listener forwarding active layer to Right over BLE, `&rgb_ug` sync forwarding to Right over BLE, and WebHID ↔ BLE GATT chunked relay with `ACK` flow control.

- [ ] **Step 1: Configure `nocfree_split65_dongle.conf`** (`CONFIG_USB_DEVICE_PID=0x615E`, `CONFIG_USB_HID_DEVICE_COUNT=2`, `CONFIG_BT_GATT_CLIENT=y`, `CONFIG_BT_L2CAP_TX_MTU=247`, `CONFIG_BT_BUF_ACL_RX_SIZE=251`, `CONFIG_BT_BUF_ACL_TX_SIZE=251`).
- [ ] **Step 2: Implement `woong_dongle_studio.c`** (`HID_1` registration at `APPLICATION, 90` before `ZMK_USB_INIT_PRIORITY 94`, NVS dynamic combo interceptor on `zmk_position_state_changed` with default `N(64)+M(65)=B`, BLE GATT discovery on peripheral connect for `WOONG_SYNC_SVC_UUID`, layer/RGB forwarder, and `OP_MEDIA_*` relay forwarding `WOONG_SYNC_ACK_UUID` notifications back to `HID_1` `hid_int_ep_write`).
- [ ] **Step 3: Push firmware to branch `feat/woong-studio` and verify GitHub Actions builds all 4 `.uf2` artifacts cleanly** (keeping `main` untouched until verified, then merging once 100% green).

---

### Task 4: `Woong Studio` Web Application (`studio/`) & Protocol/Media Unit Tests

**Files:**
- Create: `studio/package.json`, `studio/tsconfig.json`, `studio/vite.config.ts`, `studio/index.html`
- Create: `studio/src/lib/layout82.ts` (exact 82-key geometry from `nocfree_split65.dtsi` + `0.96"` LCD bay + 3-pixel LED bar coordinates)
- Create: `studio/src/lib/protocol.ts` (64-byte packet builders/parsers, IEEE `CRC32`, widget coordinate clamping, WebHID transport wrapper for `0x615E` Dongle & `0x615F` Right LCD)
- Create: `studio/src/lib/mediaEncoder.ts` (image/GIF crop-to-`80×160`, `RGB565` & 256-color `PAL8` quantizer/auto-fitter under `408 KB` budget)
- Create: `studio/src/lib/zmkStudioClient.ts` (`@zmkfirmware/zmk-studio-ts-client` `WebSerial` connection, live layer/keymap read, HID keycode picker, live binding set & flash save)
- Create: `studio/src/lib/__tests__/protocolAndMedia.test.ts` (Vitest unit tests covering all 5 Review Focus items)
- Create: `studio/src/App.tsx` & focused UI tabs (`KeymapTab.tsx`, `ComboTab.tsx`, `LedTab.tsx`, `LcdStudioTab.tsx`)

**Interfaces:**
- Consumes: `woong_proto.h` binary layout
- Produces: Production static SPA in `studio/dist/` with Vitest suite passing 100%.

- [ ] **Step 1: Scaffold `studio/` and write failing Vitest tests in `studio/src/lib/__tests__/protocolAndMedia.test.ts`** testing: `CRC32` + packet chunking, `PAL8` auto-compression fitting 25 frames (`< 408 KB`) and rejecting > `408 KB`, widget boundary clamping (`0..72`, `0..148`), combo entry serialization (`N=64, M=65 -> B=0x05`), and secure-context URL helper.
- [ ] **Step 2: Run `npm test` to verify tests fail.**
- [ ] **Step 3: Implement `layout82.ts`, `protocol.ts`, `mediaEncoder.ts`, and `zmkStudioClient.ts`; run `npm test` and verify 100% PASS.**
- [ ] **Step 4: Build intentional hardware-bench UI (`App.tsx` + 4 tabs) following `frontend-design` token system** (`#131518` Resin Matte, `#1C2026` POM Slate, `#D8A648` Brass Insert accent, true-scale split 82-key silhouette with live embedded `80×160` LCD & 3-pixel LED preview, `[📡 무선 전송]` and `[⚡ 유선 1초 전송]` buttons, and non-HTTPS one-click redirect banner); verify `npm run build` succeeds with zero TypeScript errors.

---

### Task 5: Docker + Caddy HTTPS Packaging & Live Deployment to `192.168.123.123`

**Files:**
- Create: `studio/Dockerfile`
- Create: `studio/Caddyfile`
- Create: `studio/docker-compose.yml`

- [ ] **Step 1: Create multi-stage `Dockerfile` (`node:22-alpine` build → `caddy:2-alpine` runtime), `Caddyfile` (`:80` HTTP + `:443` `tls internal` HTTPS with SPA fallback), and `docker-compose.yml` mapping `8765:80` and `8443:443`.**
- [ ] **Step 2: Sync `studio/` to `woong@192.168.123.123:~/woong-studio`, run `docker compose up -d --build`, and verify `curl -kI https://192.168.123.123:8443` and `curl -I http://192.168.123.123:8765` both return `200 OK` without conflicting with existing containers (`8085`, `5678`, `8090`).**
