# Woong Split65 LCD 심전도(ECG) 모니터 테마 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a built-in phosphor neon-green Heartbeat (ECG) monitor theme to the Right `80×160` IPS LCD and `Woong Studio` where typing speed (`CPM`) drives the heartbeat frequency/amplitude and displays as a pure number (`0`..`999`) in the `Base` widget slot.

**Architecture:** `woong_proto.h` and `studio/src/lib/protocol.ts` extend `WOONG_OP_MEDIA_CLEAR (0x23)` with a `builtin_theme` byte (`0 = Starfield`, `1 = ECG`), expose `builtin_theme` in `WOONG_OP_GET_STATE` (`resp[23]`), and add `WOONG_OP_SET_CPM (0x1B)` for Dongle→Right periodic (`250ms`) CPM sync. `woong_dongle_studio.c` computes exponentially decaying 82-key CPM and transmits only while active (`0` packets when idle); `woong_right_studio.c` renders a `25fps` sweeping phosphor-green `P-Q-R-S-T` trace into `lcd_fb` and formats pure numeric CPM into `lbl_layer` on layer 0.

**Tech Stack:** Zephyr RTOS / ZMK (`C11`, LVGL 8, NVS settings, BLE GATT), React 19 + TypeScript + Vite + Vitest.

**Spec:** `docs/superpowers/specs/2026-12-01-lcd-ecg-theme-design.md`

## Global Constraints

- Waveform color is phosphor neon-green (`#34f576` / `RGB(52, 245, 118)`) for both flatline (`cpm == 0`) and active beats (`cpm > 0`); never use red.
- Bottom `lbl_layer` widget shows **only the integer number** (`"0"` .. `"999"`, no `"타"` or unit suffix) when `builtin_theme == WOONG_THEME_ECG`, `!album_valid`, and `active_layer_idx == 0`; shows `"Fn"` / layer name when `active_layer_idx > 0`.
- Reuse static `lcd_fb` (`80×160` RGB565) with zero heap allocations and pause refresh when `zmk_activity_get_state() != ZMK_ACTIVITY_ACTIVE`.
- Idle keyboard (`cpm == 0` settled) sends `0` BLE packets per second.
- Never modify PCB, case STL, or plate DXF files outside `3_ZMK_Firmware`.

## Review Focus

1. Legacy `WOONG_OP_MEDIA_CLEAR` packet with `p[1] == 0` restores Starfield (`WOONG_THEME_STARFIELD = 0`) without breaking existing callers.
2. Fast burst typing (`> 999 CPM` raw interval) clamps cleanly to `999` without `uint16_t` overflow or erratic negative beat period.
3. BLE link disconnect while `live_cpm > 0` on Right PCB still decays `live_cpm` smoothly down to `0` locally instead of freezing at a non-zero heartbeat forever.
4. Steep `Q-R-S` transitions on `80×160` connect consecutive `x` samples vertically so the neon-green waveform never breaks into disconnected dots.
5. Switching from a custom GIF (`album_valid == true`) directly to `[심전도 모니터]` clears flash header sector 0, persists `builtin_theme = 1` to NVS, and immediately renders the ECG monitor.

---

### Task 1: Wire Protocol & Studio ECG Preview Helpers

**Files:**
- Modify: `config/boards/shields/nocfree_split65/woong_proto.h`
- Modify: `studio/src/lib/protocol.ts`
- Create: `studio/src/lib/ecgPreview.ts`
- Test: `studio/src/lib/__tests__/protocolAndMedia.test.ts`

**Interfaces:**
- Produces:
  - C constants in `woong_proto.h`: `WOONG_OP_SET_CPM = 0x1BU`, `WOONG_THEME_STARFIELD = 0x00U`, `WOONG_THEME_ECG = 0x01U`
  - TS exports in `studio/src/lib/protocol.ts`: `WOONG_THEME_STARFIELD = 0`, `WOONG_THEME_ECG = 1`, `BuiltinThemeId = 0 | 1`, `buildClearMediaPacket(themeId?: BuiltinThemeId): Uint8Array`, `RightDeviceState.builtinTheme: BuiltinThemeId`
  - TS export in `studio/src/lib/ecgPreview.ts`: ` EcgMonitorSim` (`step(cpm: number): Uint8ClampedArray`)

- [ ] **Step 1: Write failing protocol & ECG renderer unit tests in `studio/src/lib/__tests__/protocolAndMedia.test.ts`**

```ts
it("encodes builtinTheme in OP_MEDIA_CLEAR and parses builtinTheme from OP_GET_STATE", () => {
  const star = buildClearMediaPacket();
  expect(star[0]).toBe(WOONG_OP_MEDIA_CLEAR);
  expect(star[1]).toBe(WOONG_THEME_STARFIELD);

  const ecg = buildClearMediaPacket(WOONG_THEME_ECG);
  expect(ecg[0]).toBe(WOONG_OP_MEDIA_CLEAR);
  expect(ecg[1]).toBe(WOONG_THEME_ECG);

  const ack = new Uint8Array(63);
  ack[0] = 0x80;
  ack[1] = 0x02;
  ack[2] = 95;
  ack[3] = 1;
  ack[4] = 0;
  ack[23] = WOONG_THEME_ECG;
  const parsed = parseGetStateResponse(ack);
  expect(parsed?.builtinTheme).toBe(WOONG_THEME_ECG);
});

it("renders 80x160 phosphor-green flatline at 0 CPM and vertical QRS spike at >0 CPM", () => {
  const sim = new EcgMonitorSim();
  const flat = sim.step(0);
  expect(flat).toHaveLength(80 * 160 * 4);
  // Baseline y=82 at cursor has green channel dominant and red < green (no red flatline)
  const idx = (82 * 80 + sim.cursorX) * 4;
  expect(flat[idx + 1]).toBeGreaterThan(180);
  expect(flat[idx + 1]).toBeGreaterThan(flat[idx]);
});
```

- [ ] **Step 2: Run Vitest to verify RED failure**

Run: `cd studio && npm test`
Expected: FAIL (`WOONG_THEME_ECG` / `EcgMonitorSim` not exported)

- [ ] **Step 3: Implement `woong_proto.h`, `studio/src/lib/protocol.ts`, and `studio/src/lib/ecgPreview.ts`**

Add `WOONG_OP_SET_CPM (0x1BU)`, `WOONG_THEME_STARFIELD (0U)`, `WOONG_THEME_ECG (1U)` to `woong_proto.h`; update `buildClearMediaPacket(themeId: BuiltinThemeId = 0)` and `parseGetStateResponse` (`resp[23]`) in `protocol.ts`; implement `EcgMonitorSim` (`80×160` RGBA buffer, dark grid `#060d09`/`#0d1e14`, phosphor neon-green `#38fa7c` connected vertical trace with fade trail and `P-Q-R-S-T` waveform scaled by `cpm`).

- [ ] **Step 4: Run Vitest to verify GREEN pass**

Run: `cd studio && npm test`
Expected: PASS (all tests green)

- [ ] **Step 5: Commit Task 1**

```bash
git add config/boards/shields/nocfree_split65/woong_proto.h studio/src/lib/protocol.ts studio/src/lib/ecgPreview.ts studio/src/lib/__tests__/protocolAndMedia.test.ts
git commit -m "feat(proto): add ECG builtin theme ID, OP_SET_CPM, and 80x160 preview simulator [skip ci]"
```

---

### Task 2: Studio UI Preset & Live Typing Speed Preview

**Files:**
- Modify: `studio/src/App.tsx`
- Modify: `studio/src/components/SplitKeyboardCanvas.tsx`
- Modify: `studio/src/components/LcdStudioTab.tsx`

**Interfaces:**
- Consumes: `BuiltinThemeId`, `WOONG_THEME_STARFIELD`, `WOONG_THEME_ECG`, `buildClearMediaPacket`, `EcgMonitorSim` from Task 1.
- Produces: `builtinTheme: BuiltinThemeId` prop flow across `App` → `SplitKeyboardCanvas` & `LcdStudioTab`, `[심전도 모니터]` preset button, and numeric-only layer widget preview (`"0"` / live CPM) when `builtinTheme === WOONG_THEME_ECG && frames === null`.

- [ ] **Step 1: Add `builtinTheme` state and live Studio preview CPM decay loop in `studio/src/App.tsx`, `SplitKeyboardCanvas.tsx`, and `LcdStudioTab.tsx`**

When `lcdFrames === null && builtinTheme === WOONG_THEME_ECG`, step an `EcgMonitorSim` at `50ms` driven by browser keystrokes (decaying smoothly to `0`), render onto both `SplitKeyboardCanvas` mini-LCD and `LcdStudioTab` `240×480` stage, display numeric CPM (`0`..`999`) in the `layer` widget preview pill, and pass `builtinTheme` to `buildClearMediaPacket(builtinTheme)` in `runMediaUpload` and `syncRightState`.

- [ ] **Step 2: Run full Studio test suite and production TypeScript + Vite build**

Run: `cd studio && npm test && npm run build`
Expected: PASS (`0` errors, `dist/` built cleanly)

- [ ] **Step 3: Commit Task 2**

```bash
git add studio/src/App.tsx studio/src/components/SplitKeyboardCanvas.tsx studio/src/components/LcdStudioTab.tsx
git commit -m "feat(studio): add Heartbeat ECG monitor preset and live numeric CPM preview [skip ci]"
```

---

### Task 3: ZMK Dongle 82-Key CPM Sync & Right 80×160 Phosphor ECG Firmware Engine

**Files:**
- Modify: `config/boards/shields/nocfree_split65/woong_dongle_studio.c`
- Modify: `config/boards/shields/nocfree_split65/woong_right_studio.c`

**Interfaces:**
- Consumes: `WOONG_OP_SET_CPM (0x1BU)`, `WOONG_THEME_STARFIELD (0U)`, `WOONG_THEME_ECG (1U)` from `woong_proto.h`.
- Produces: Updated `1_nocfree_dongle_central.uf2` and `3_nocfree_right_peripheral.uf2` firmware artifacts via GitHub Actions.

- [ ] **Step 1: Implement 82-key decaying CPM tracker & `250ms` BLE sync in `woong_dongle_studio.c`**

In `woong_combo_pos_listener`, on `ev->state == true && pos != 77U` (non-Fn key press), increment fixed-point stroke energy and schedule `cpm_sync_work` if not active. Every `250ms`, compute `uint16_t cpm = MIN(raw_cpm, 999U)`, send 4-byte `{ WOONG_OP_SET_CPM, lo, hi, 0 }` via `forward_to_right_ble`, decay energy (`* 13 / 16`, snap `< 6` to `0`), and stop scheduling once `0` is sent so idle BLE traffic is `0`.

- [ ] **Step 2: Implement NVS-persisted `builtin_theme`, local CPM decay guard, connected phosphor-green `render_ecg_monitor()`, and numeric `lbl_layer` readout in `woong_right_studio.c`**

- Persist `builtin_theme` under `"woong/theme"` in `woong_right_settings_set`; include `builtin_theme` at `resp[23]` in `WOONG_OP_PING` / `WOONG_OP_GET_STATE`; store `p[1]` in `WOONG_OP_MEDIA_CLEAR` and schedule NVS save.
- Handle `WOONG_OP_SET_CPM` (`live_cpm = MIN(sys_get_le16(&p[1]), 999U); last_cpm_rx_ms = k_uptime_get();`); also subscribe to local Right `zmk_position_state_changed` as fallback when BLE is disconnected, and decay `live_cpm` locally if `k_uptime_get() - last_cpm_rx_ms > 450` (Review Focus #3).
- In `render_ecg_monitor()`: draw `80×160` dark grid (`RGB(6,13,9)` / `RGB(13,30,20)`), advance `ecg_x` across `y_hist[80]` (`40ms` frame interval), map `live_cpm == 0` to flatline `y = 82` and `live_cpm > 0` to `55..175 BPM` `P-Q-R-S-T` integer wave table (`±20..46px`), connect adjacent `y_hist` points vertically in phosphor neon-green (`RGB(52,245,118)` bright trail fading smoothly behind `ecg_x` with `6px` phosphor blanking gap, zero red pixels).
- In `ui_refresh_handler`: when `!album_valid && builtin_theme == WOONG_THEME_ECG && active_layer_idx == 0`, set `lbl_layer` text to `"%u"` (`live_cpm`).

- [ ] **Step 3: Commit firmware changes, push to `origin/main`, verify GitHub Actions build green, flash Dongle + Right hands-free, and deploy Studio**

Run: `git push origin main` → verify all 5 ZMK Actions jobs succeed → hands-free WebHID bootloader flash on Right (`0x615F`) & Dongle (`0x615E`) + deploy `studio/` to `woong@100.97.109.34:~/woong-studio`.
