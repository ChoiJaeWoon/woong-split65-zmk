/*
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared binary wire protocol for Woong Studio (WebHID 0xFF60 + BLE GATT Sync).
 */

#pragma once

#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>
#include <zephyr/toolchain.h>

#define WOONG_HID_USAGE_PAGE 0xFF60
#define WOONG_HID_USAGE      0x61
#define WOONG_REPORT_ID      0x01
#define WOONG_PAYLOAD_LEN    63
#define WOONG_REPORT_LEN     64

#define WOONG_ALBUM_MAGIC    0x574E4731UL /* "WNG1" */
#define WOONG_ALBUM_MAX_SIZE (408U * 1024U)
#define WOONG_LCD_W          80U
#define WOONG_LCD_H          160U

#define WOONG_FMT_RGB565     0x01U /* Uncompressed 80x160 big-endian RGB565 frames (25,600 B/frame) */
#define WOONG_FMT_PAL8       0x02U /* 256-entry RGB565 palette (512 B) + 80x160 8-bit indices (12,800 B/frame) */

/* Built-in procedural LCD themes (persisted in Right NVS when album_valid == false) */
#define WOONG_THEME_STARFIELD 0x00U
#define WOONG_THEME_ECG       0x01U

#define WOONG_MAX_COMBOS     16U

/* Wire opcodes (byte 0 of 63-byte payload) */
#define WOONG_OP_PING         0x01U
#define WOONG_OP_GET_STATE    0x02U
#define WOONG_OP_GET_COMBOS   0x10U
#define WOONG_OP_SET_COMBO    0x11U
#define WOONG_OP_SET_RGB      0x18U
#define WOONG_OP_SET_LAYER    0x1AU
#define WOONG_OP_SET_CPM      0x1BU /* Internal Dongle -> Right 16-bit typing speed (CPM) sync */
#define WOONG_OP_SET_WIDGETS  0x1CU
#define WOONG_OP_SET_BATT     0x1DU /* Internal Dongle -> Right peripheral battery sync [op, s0, s1] */
#define WOONG_OP_MEDIA_START  0x20U
#define WOONG_OP_MEDIA_CHUNK  0x21U
#define WOONG_OP_MEDIA_COMMIT 0x22U
#define WOONG_OP_MEDIA_CLEAR  0x23U
#define WOONG_OP_ACK          0x80U
#define WOONG_OP_BOOTLOADER   0xF0U
#define WOONG_OP_ERR          0xFFU

/* Optional flow-control flags */
#define WOONG_CHUNK_NO_ACK    0x80U /* OR'd into chunk len byte (p[3]) for windowed streaming */
#define WOONG_RGB_FLAG_NO_ACK 0x80U /* OR'd into target byte (p[7]) for keyboard Fn+RGB mirror */

/* Widget flag bits */
#define WOONG_WFLAG_VISIBLE   0x01U
#define WOONG_WFLAG_DARK_PILL 0x02U

/* Custom 128-bit UUIDs for Dongle <-> Right BLE GATT Sync Service */
#define WOONG_SYNC_SVC_UUID_VAL \
    BT_UUID_128_ENCODE(0x776f6f6e, 0x6736, 0x3500, 0x8000, 0x00805f9b34fb)
#define WOONG_SYNC_CMD_UUID_VAL \
    BT_UUID_128_ENCODE(0x776f6f6e, 0x6736, 0x3501, 0x8000, 0x00805f9b34fb)
#define WOONG_SYNC_ACK_UUID_VAL \
    BT_UUID_128_ENCODE(0x776f6f6e, 0x6736, 0x3502, 0x8000, 0x00805f9b34fb)

struct __packed woong_combo_entry {
    uint8_t enabled;
    uint8_t key1;       /* 0..81 matrix position */
    uint8_t key2;       /* 0..81 matrix position */
    uint8_t layer_mask; /* bitmask of active layers (0xFF = all) */
    uint16_t hid_usage; /* ZMK 16-bit HID usage ID on page 0x07 (e.g. 0x05 = B) */
    uint16_t timeout_ms;
};

struct __packed woong_widget_item {
    uint8_t flags; /* WOONG_WFLAG_* */
    uint8_t x;     /* 0..72 */
    uint8_t y;     /* 0..148 */
    uint8_t reserved;
    uint16_t fg_rgb565;
};

struct __packed woong_widget_cfg {
    struct woong_widget_item bat;
    struct woong_widget_item ble;
    struct woong_widget_item layer;
};

struct __packed woong_album_header {
    uint32_t magic;       /* Bytes [4..31] written first; magic at [0..3] written LAST on commit */
    uint32_t payload_len; /* Total frame/palette bytes stored starting at offset 256 */
    uint32_t crc32;       /* IEEE 802.3 CRC32 over [256 .. 256 + payload_len) */
    uint16_t frame_count;
    uint16_t frame_ms;
    uint8_t format;       /* WOONG_FMT_RGB565 or WOONG_FMT_PAL8 */
    uint8_t reserved[15];
};

static inline uint32_t woong_crc32_update(uint32_t crc, const uint8_t *data, size_t len)
{
    uint32_t c = ~crc;

    for (size_t i = 0; i < len; i++) {
        c ^= data[i];
        for (int b = 0; b < 8; b++) {
            c = (c >> 1) ^ (0xEDB88320UL & (0UL - (c & 1UL)));
        }
    }
    return ~c;
}
