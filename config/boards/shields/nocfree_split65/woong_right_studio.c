/*
 * SPDX-License-Identifier: Apache-2.0
 *
 * Woong Studio Right Peripheral Engine:
 * - 408KB Flash Album Partition (0x86000..0xEC000) with CRC32-verified atomic commit
 * - Fullscreen 80x160 RGB565 / 256-color PAL8 animated background + draggable grid widget overlay
 * - Dual transport receiver: Wired 1s Raw WebHID (HID_0, PID 0x615F) + Wireless BLE GATT Sync
 */

#include <zephyr/kernel.h>
#include <zephyr/init.h>
#include <zephyr/device.h>
#include <zephyr/devicetree.h>
#include <zephyr/storage/flash_map.h>
#include <zephyr/settings/settings.h>
#include <zephyr/usb/usb_device.h>
#include <zephyr/usb/class/usb_hid.h>
#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/bluetooth/gatt.h>
#include <zephyr/bluetooth/uuid.h>
#include <zephyr/sys/byteorder.h>
#include <zephyr/sys/util.h>

#include <string.h>
#include <stdio.h>
#include <lvgl.h>

#include <zmk/display.h>
#include <zmk/battery.h>
#include <zmk/usb.h>
#include <zmk/rgb_underglow.h>
#include <zmk/split/bluetooth/peripheral.h>

#include "woong_proto.h"

#define ALBUM_PART_ID     FIXED_PARTITION_ID(album_partition)
#define ALBUM_XIP_BASE    ((const uint8_t *)0x00086000UL)
#define ALBUM_DATA_OFFSET 256U
#define ALBUM_SECTOR_SIZE 4096U
#define ALBUM_MAX_DATA    ((408U * 1024U) - ALBUM_DATA_OFFSET)

#define SRC_USB 0U
#define SRC_BLE 1U

struct rx_item {
    uint8_t src;
    uint8_t payload[WOONG_PAYLOAD_LEN];
};

K_MSGQ_DEFINE(right_rx_q, sizeof(struct rx_item), 16, 4);

static const uint8_t woong_hid_report_desc[] = {
    0x06, 0x60, 0xFF, /* Usage Page (0xFF60) */
    0x09, 0x61,       /* Usage (0x61) */
    0xA1, 0x01,       /* Collection (Application) */
    0x85, 0x01,       /*   Report ID (1) */
    0x09, 0x62,       /*   Usage (0x62) */
    0x15, 0x00,       /*   Logical Minimum (0) */
    0x26, 0xFF, 0x00, /*   Logical Maximum (255) */
    0x75, 0x08,       /*   Report Size (8) */
    0x95, 0x3F,       /*   Report Count (63) */
    0x81, 0x02,       /*   Input (Data,Var,Abs) */
    0x09, 0x63,       /*   Usage (0x63) */
    0x15, 0x00,       /*   Logical Minimum (0) */
    0x26, 0xFF, 0x00, /*   Logical Maximum (255) */
    0x75, 0x08,       /*   Report Size (8) */
    0x95, 0x3F,       /*   Report Count (63) */
    0x91, 0x02,       /*   Output (Data,Var,Abs) */
    0xC0              /* End Collection */
};

static const struct device *right_hid_dev;
static K_SEM_DEFINE(right_hid_sem, 1, 1);

static struct bt_uuid_128 sync_svc_uuid = BT_UUID_INIT_128(WOONG_SYNC_SVC_UUID_VAL);
static struct bt_uuid_128 sync_cmd_uuid = BT_UUID_INIT_128(WOONG_SYNC_CMD_UUID_VAL);
static struct bt_uuid_128 sync_ack_uuid = BT_UUID_INIT_128(WOONG_SYNC_ACK_UUID_VAL);

/* Framebuffer in SRAM (80x160x2 = 25,600 bytes, big-endian RGB565 matching LV_COLOR_16_SWAP=y) */
static uint16_t lcd_fb[WOONG_LCD_W * WOONG_LCD_H] __aligned(4);

static const lv_img_dsc_t lcd_bg_dsc = {
    .header.always_zero = 0,
    .header.w = WOONG_LCD_W,
    .header.h = WOONG_LCD_H,
    .data_size = sizeof(lcd_fb),
    .header.cf = LV_IMG_CF_TRUE_COLOR,
    .data = (const uint8_t *)lcd_fb,
};

static lv_obj_t *bg_img_obj;
static lv_obj_t *lbl_bat;
static lv_obj_t *lbl_ble;
static lv_obj_t *lbl_layer;

static struct woong_widget_cfg widget_cfg = {
    .bat   = { .flags = WOONG_WFLAG_VISIBLE | WOONG_WFLAG_DARK_PILL, .x = 4,  .y = 4,   .fg_rgb565 = 0x4EE9 },
    .ble   = { .flags = WOONG_WFLAG_VISIBLE | WOONG_WFLAG_DARK_PILL, .x = 48, .y = 4,   .fg_rgb565 = 0x3DF9 },
    .layer = { .flags = WOONG_WFLAG_VISIBLE | WOONG_WFLAG_DARK_PILL, .x = 4,  .y = 140, .fg_rgb565 = 0xFE43 },
};

static uint8_t active_layer_idx;
static bool album_valid;
static struct woong_album_header active_hdr;
static uint16_t anim_frame_idx;
static uint32_t star_tick;

/* Streaming upload state */
static bool upload_active;
static struct woong_album_header pending_hdr;
static uint32_t upload_written;
static uint32_t upload_erased_until;
static uint8_t page_buf[256] __aligned(4);
static uint16_t page_fill;

static struct k_work rx_work;
static struct k_work_delayable ui_refresh_work;
static struct k_work_delayable save_widgets_work;

static inline uint16_t be_rgb565(uint8_t r, uint8_t g, uint8_t b)
{
    uint16_t v = ((uint16_t)(r & 0xF8U) << 8) | ((uint16_t)(g & 0xFCU) << 3) | (b >> 3);
    return sys_cpu_to_be16(v);
}

static lv_color_t rgb565_to_lv(uint16_t native565)
{
    uint8_t r = (uint8_t)(((native565 >> 11) & 0x1FU) * 255U / 31U);
    uint8_t g = (uint8_t)(((native565 >> 5) & 0x3FU) * 255U / 63U);
    uint8_t b = (uint8_t)((native565 & 0x1FU) * 255U / 31U);
    return lv_color_make(r, g, b);
}

static void render_default_starfield(void)
{
    for (uint32_t y = 0; y < WOONG_LCD_H; y++) {
        uint8_t r = (uint8_t)(10U + (y * 16U) / WOONG_LCD_H);
        uint8_t g = (uint8_t)(14U + (y * 12U) / WOONG_LCD_H);
        uint8_t b = (uint8_t)(28U + (y * 42U) / WOONG_LCD_H);
        uint16_t c = be_rgb565(r, g, b);
        for (uint32_t x = 0; x < WOONG_LCD_W; x++) {
            lcd_fb[y * WOONG_LCD_W + x] = c;
        }
    }

    uint16_t star_gold = be_rgb565(250, 214, 90);
    uint16_t star_ice  = be_rgb565(220, 232, 248);
    for (uint32_t i = 0; i < 16U; i++) {
        if (((star_tick + i) % 5U) == 0U) {
            continue;
        }
        uint32_t sx = (i * 19U + 7U) % 76U + 2U;
        uint32_t sy = (i * 29U + 13U + star_tick * 2U) % 126U + 4U;
        lcd_fb[sy * WOONG_LCD_W + sx] = (i % 3U == 0U) ? star_gold : star_ice;
    }

    /* Subtle dark skyline silhouette at bottom */
    uint16_t city = be_rgb565(9, 11, 18);
    for (uint32_t y = 134U; y < WOONG_LCD_H; y++) {
        for (uint32_t x = 0; x < WOONG_LCD_W; x++) {
            lcd_fb[y * WOONG_LCD_W + x] = city;
        }
    }
}

static void render_album_frame(uint16_t idx)
{
    const uint8_t *data = ALBUM_XIP_BASE + ALBUM_DATA_OFFSET;

    if (active_hdr.format == WOONG_FMT_RGB565) {
        size_t frame_bytes = WOONG_LCD_W * WOONG_LCD_H * 2U;
        size_t off = (size_t)idx * frame_bytes;
        if (off + frame_bytes <= active_hdr.payload_len) {
            memcpy(lcd_fb, data + off, frame_bytes);
        }
    } else if (active_hdr.format == WOONG_FMT_PAL8) {
        size_t pal_bytes = 512U;
        size_t px_count = WOONG_LCD_W * WOONG_LCD_H;
        size_t off = pal_bytes + (size_t)idx * px_count;
        if (off + px_count <= active_hdr.payload_len) {
            const uint16_t *pal = (const uint16_t *)data;
            const uint8_t *indices = data + off;
            for (size_t p = 0; p < px_count; p++) {
                lcd_fb[p] = pal[indices[p]];
            }
        }
    }
}

static void check_album_on_boot(void)
{
    const struct woong_album_header *hdr = (const struct woong_album_header *)ALBUM_XIP_BASE;

    if (hdr->magic != WOONG_ALBUM_MAGIC || hdr->payload_len == 0U ||
        hdr->payload_len > ALBUM_MAX_DATA || hdr->frame_count == 0U) {
        album_valid = false;
        return;
    }

    uint32_t calc = woong_crc32_update(0U, ALBUM_XIP_BASE + ALBUM_DATA_OFFSET, hdr->payload_len);
    if (calc != hdr->crc32) {
        album_valid = false;
        return;
    }

    active_hdr = *hdr;
    anim_frame_idx = 0U;
    album_valid = true;
}

static void apply_widget_style(lv_obj_t *lbl, const struct woong_widget_item *item)
{
    if (lbl == NULL) {
        return;
    }
    if ((item->flags & WOONG_WFLAG_VISIBLE) == 0U) {
        lv_obj_add_flag(lbl, LV_OBJ_FLAG_HIDDEN);
        return;
    }
    lv_obj_clear_flag(lbl, LV_OBJ_FLAG_HIDDEN);

    uint8_t cx = MIN(item->x, 72U);
    uint8_t cy = MIN(item->y, 148U);
    lv_obj_set_pos(lbl, cx, cy);
    lv_obj_set_style_text_color(lbl, rgb565_to_lv(item->fg_rgb565), 0);

    if ((item->flags & WOONG_WFLAG_DARK_PILL) != 0U) {
        lv_obj_set_style_bg_color(lbl, lv_color_make(8, 10, 14), 0);
        lv_obj_set_style_bg_opa(lbl, LV_OPA_70, 0);
        lv_obj_set_style_radius(lbl, 3, 0);
        lv_obj_set_style_pad_hor(lbl, 3, 0);
        lv_obj_set_style_pad_ver(lbl, 1, 0);
    } else {
        lv_obj_set_style_bg_opa(lbl, LV_OPA_TRANSP, 0);
        lv_obj_set_style_pad_hor(lbl, 0, 0);
        lv_obj_set_style_pad_ver(lbl, 0, 0);
    }
}

static void ui_refresh_handler(struct k_work *work)
{
    ARG_UNUSED(work);
    uint32_t next_ms = 250U;

    if (bg_img_obj != NULL) {
        if (album_valid && active_hdr.frame_count > 0U) {
            render_album_frame(anim_frame_idx);
            anim_frame_idx = (uint16_t)((anim_frame_idx + 1U) % active_hdr.frame_count);
            next_ms = CLAMP(active_hdr.frame_ms, 40U, 2000U);
        } else {
            star_tick++;
            render_default_starfield();
            next_ms = 350U;
        }
        lv_obj_invalidate(bg_img_obj);
    }

    if (lbl_bat != NULL) {
        char buf[16];
        uint8_t soc = zmk_battery_state_of_charge();
        bool usb_pwr = zmk_usb_is_powered();
        snprintf(buf, sizeof(buf), "%s%u%%", usb_pwr ? LV_SYMBOL_CHARGE : "", soc);
        lv_label_set_text(lbl_bat, buf);
        apply_widget_style(lbl_bat, &widget_cfg.bat);
    }

    if (lbl_ble != NULL) {
        bool conn = zmk_split_bt_peripheral_is_connected();
        lv_label_set_text(lbl_ble, conn ? (LV_SYMBOL_WIFI " OK") : (LV_SYMBOL_WIFI " --"));
        apply_widget_style(lbl_ble, &widget_cfg.ble);
    }

    if (lbl_layer != NULL) {
        static const char *const layer_names[] = {"Base", "Fn", "L2", "L3"};
        const char *nm = (active_layer_idx < ARRAY_SIZE(layer_names))
                             ? layer_names[active_layer_idx]
                             : "L?";
        lv_label_set_text(lbl_layer, nm);
        apply_widget_style(lbl_layer, &widget_cfg.layer);
    }

    k_work_schedule_for_queue(zmk_display_work_q(), &ui_refresh_work, K_MSEC(next_ms));
}

lv_obj_t *zmk_display_status_screen(void)
{
    lv_obj_t *scr = lv_obj_create(NULL);
    lv_obj_set_style_bg_color(scr, lv_color_black(), 0);
    lv_obj_set_style_bg_opa(scr, LV_OPA_COVER, 0);

    check_album_on_boot();
    if (album_valid) {
        render_album_frame(0U);
    } else {
        render_default_starfield();
    }

    bg_img_obj = lv_img_create(scr);
    lv_img_set_src(bg_img_obj, &lcd_bg_dsc);
    lv_obj_set_pos(bg_img_obj, 0, 0);

    lbl_bat = lv_label_create(scr);
    lbl_ble = lv_label_create(scr);
    lbl_layer = lv_label_create(scr);

    apply_widget_style(lbl_bat, &widget_cfg.bat);
    apply_widget_style(lbl_ble, &widget_cfg.ble);
    apply_widget_style(lbl_layer, &widget_cfg.layer);

    k_work_init_delayable(&ui_refresh_work, ui_refresh_handler);
    k_work_schedule_for_queue(zmk_display_work_q(), &ui_refresh_work, K_MSEC(100));

    return scr;
}

/* Settings persistence for widget overlay */
static int woong_right_settings_set(const char *name, size_t len, settings_read_cb read_cb,
                                    void *cb_arg)
{
    const char *next;
    if (settings_name_steq(name, "widgets", &next) && !next) {
        if (len != sizeof(widget_cfg)) {
            return -EINVAL;
        }
        int rc = read_cb(cb_arg, &widget_cfg, sizeof(widget_cfg));
        return (rc >= 0) ? 0 : rc;
    }
    return -ENOENT;
}

SETTINGS_STATIC_HANDLER_DEFINE(woong_right, "woong", NULL, woong_right_settings_set, NULL, NULL);

static void save_widgets_handler(struct k_work *work)
{
    ARG_UNUSED(work);
    settings_save_one("woong/widgets", &widget_cfg, sizeof(widget_cfg));
}

/* BLE GATT Sync Service on Right Peripheral */
static ssize_t sync_cmd_write(struct bt_conn *conn, const struct bt_gatt_attr *attr,
                              const void *buf, uint16_t len, uint16_t offset, uint8_t flags);

BT_GATT_SERVICE_DEFINE(
    woong_sync_svc,
    BT_GATT_PRIMARY_SERVICE(&sync_svc_uuid),
    BT_GATT_CHARACTERISTIC(&sync_cmd_uuid.uuid,
                           BT_GATT_CHRC_WRITE | BT_GATT_CHRC_WRITE_WITHOUT_RESP,
                           BT_GATT_PERM_WRITE, NULL, sync_cmd_write, NULL),
    BT_GATT_CHARACTERISTIC(&sync_ack_uuid.uuid,
                           BT_GATT_CHRC_NOTIFY,
                           BT_GATT_PERM_NONE, NULL, NULL, NULL),
    BT_GATT_CCC(NULL, BT_GATT_PERM_READ | BT_GATT_PERM_WRITE)
);

static ssize_t sync_cmd_write(struct bt_conn *conn, const struct bt_gatt_attr *attr,
                              const void *buf, uint16_t len, uint16_t offset, uint8_t flags)
{
    ARG_UNUSED(conn);
    ARG_UNUSED(attr);
    ARG_UNUSED(flags);
    if (offset != 0U || len == 0U) {
        return BT_GATT_ERR(BT_ATT_ERR_INVALID_OFFSET);
    }

    struct rx_item item = { .src = SRC_BLE };
    memset(item.payload, 0, sizeof(item.payload));
    memcpy(item.payload, buf, MIN(len, WOONG_PAYLOAD_LEN));

    if (k_msgq_put(&right_rx_q, &item, K_NO_WAIT) == 0) {
        k_work_submit(&rx_work);
    }
    return len;
}

static void send_reply(uint8_t src, const uint8_t *resp63)
{
    if (src == SRC_USB && right_hid_dev != NULL) {
        uint8_t pkt[WOONG_REPORT_LEN];
        pkt[0] = WOONG_REPORT_ID;
        memcpy(&pkt[1], resp63, WOONG_PAYLOAD_LEN);
        if (k_sem_take(&right_hid_sem, K_MSEC(30)) == 0) {
            if (hid_int_ep_write(right_hid_dev, pkt, sizeof(pkt), NULL) != 0) {
                k_sem_give(&right_hid_sem);
            }
        }
    } else if (src == SRC_BLE) {
        bt_gatt_notify(NULL, &woong_sync_svc.attrs[3], resp63, WOONG_PAYLOAD_LEN);
    }
}

static int flush_page_to_flash(const struct flash_area *fa, uint16_t bytes_to_write)
{
    if (bytes_to_write == 0U) {
        return 0;
    }
    uint16_t aligned = (uint16_t)((bytes_to_write + 3U) & ~3U);
    for (uint16_t i = bytes_to_write; i < aligned; i++) {
        page_buf[i] = 0xFFU;
    }

    uint32_t dst_off = ALBUM_DATA_OFFSET + upload_written;
    uint32_t end_off = dst_off + aligned;
    while (end_off > upload_erased_until) {
        int er = flash_area_erase(fa, upload_erased_until, ALBUM_SECTOR_SIZE);
        if (er != 0) {
            return er;
        }
        upload_erased_until += ALBUM_SECTOR_SIZE;
    }

    int wr = flash_area_write(fa, dst_off, page_buf, aligned);
    if (wr != 0) {
        return wr;
    }
    upload_written += bytes_to_write;
    page_fill = 0U;
    return 0;
}

static void process_packet(uint8_t src, const uint8_t *p)
{
    uint8_t resp[WOONG_PAYLOAD_LEN];
    memset(resp, 0, sizeof(resp));

    uint8_t op = p[0];

    switch (op) {
    case WOONG_OP_PING:
    case WOONG_OP_GET_STATE:
        resp[0] = WOONG_OP_ACK;
        resp[1] = op;
        resp[2] = zmk_battery_state_of_charge();
        resp[3] = zmk_split_bt_peripheral_is_connected() ? 1U : 0U;
        resp[4] = album_valid ? 1U : 0U;
        memcpy(&resp[5], &widget_cfg, sizeof(widget_cfg));
        send_reply(src, resp);
        break;

    case WOONG_OP_SET_LAYER:
        active_layer_idx = p[1];
        if (bg_img_obj != NULL) {
            k_work_reschedule_for_queue(zmk_display_work_q(), &ui_refresh_work, K_NO_WAIT);
        }
        break;

    case WOONG_OP_SET_RGB: {
        uint8_t sub = p[1];
        if (sub == 0U) {
            zmk_rgb_underglow_off();
        } else if (sub == 1U) {
            zmk_rgb_underglow_on();
        } else if (sub == 2U) {
            zmk_rgb_underglow_toggle();
        } else if (sub == 3U) {
            zmk_rgb_underglow_on();
            zmk_rgb_underglow_select_effect(p[2] % 4U);
            struct zmk_led_hsb c = {
                .h = sys_get_le16(&p[3]) % 360U,
                .s = MIN(p[5], 100U),
                .b = MIN(p[6], 100U),
            };
            zmk_rgb_underglow_set_hsb(c);
        } else if (sub == 4U) {
            zmk_rgb_underglow_cycle_effect(1);
        } else if (sub == 5U) {
            zmk_rgb_underglow_change_brt(-1);
        } else if (sub == 6U) {
            zmk_rgb_underglow_change_brt(1);
        }
        resp[0] = WOONG_OP_ACK;
        resp[1] = op;
        send_reply(src, resp);
        break;
    }

    case WOONG_OP_SET_WIDGETS:
        memcpy(&widget_cfg, &p[1], sizeof(widget_cfg));
        widget_cfg.bat.x   = MIN(widget_cfg.bat.x, 72U);
        widget_cfg.bat.y   = MIN(widget_cfg.bat.y, 148U);
        widget_cfg.ble.x   = MIN(widget_cfg.ble.x, 72U);
        widget_cfg.ble.y   = MIN(widget_cfg.ble.y, 148U);
        widget_cfg.layer.x = MIN(widget_cfg.layer.x, 72U);
        widget_cfg.layer.y = MIN(widget_cfg.layer.y, 148U);
        k_work_reschedule(&save_widgets_work, K_MSEC(100));
        if (bg_img_obj != NULL) {
            k_work_reschedule_for_queue(zmk_display_work_q(), &ui_refresh_work, K_NO_WAIT);
        }
        resp[0] = WOONG_OP_ACK;
        resp[1] = op;
        send_reply(src, resp);
        break;

    case WOONG_OP_MEDIA_START: {
        uint32_t total_len = sys_get_le32(&p[1]);
        uint32_t crc32     = sys_get_le32(&p[5]);
        uint16_t frames    = sys_get_le16(&p[9]);
        uint16_t frame_ms  = sys_get_le16(&p[11]);
        uint8_t fmt        = p[13];

        if (total_len == 0U || total_len > ALBUM_MAX_DATA || frames == 0U ||
            (fmt != WOONG_FMT_RGB565 && fmt != WOONG_FMT_PAL8)) {
            resp[0] = WOONG_OP_ERR;
            resp[1] = op;
            resp[2] = 1U;
            send_reply(src, resp);
            break;
        }

        const struct flash_area *fa;
        if (flash_area_open(ALBUM_PART_ID, &fa) != 0) {
            resp[0] = WOONG_OP_ERR;
            resp[1] = op;
            resp[2] = 2U;
            send_reply(src, resp);
            break;
        }

        album_valid = false;
        int er = flash_area_erase(fa, 0U, ALBUM_SECTOR_SIZE);
        flash_area_close(fa);
        if (er != 0) {
            resp[0] = WOONG_OP_ERR;
            resp[1] = op;
            resp[2] = 3U;
            send_reply(src, resp);
            break;
        }

        memset(&pending_hdr, 0, sizeof(pending_hdr));
        pending_hdr.magic       = WOONG_ALBUM_MAGIC;
        pending_hdr.payload_len = total_len;
        pending_hdr.crc32       = crc32;
        pending_hdr.frame_count = frames;
        pending_hdr.frame_ms    = frame_ms ? frame_ms : 120U;
        pending_hdr.format      = fmt;

        upload_written = 0U;
        upload_erased_until = ALBUM_SECTOR_SIZE;
        page_fill = 0U;
        upload_active = true;

        resp[0] = WOONG_OP_ACK;
        resp[1] = op;
        send_reply(src, resp);
        break;
    }

    case WOONG_OP_MEDIA_CHUNK: {
        uint16_t seq = sys_get_le16(&p[1]);
        uint8_t clen = p[3];
        if (!upload_active || clen == 0U || clen > 56U ||
            (upload_written + page_fill + clen) > pending_hdr.payload_len) {
            resp[0] = WOONG_OP_ERR;
            resp[1] = op;
            sys_put_le16(seq, &resp[2]);
            send_reply(src, resp);
            break;
        }

        const struct flash_area *fa;
        if (flash_area_open(ALBUM_PART_ID, &fa) != 0) {
            resp[0] = WOONG_OP_ERR;
            resp[1] = op;
            send_reply(src, resp);
            break;
        }

        int rc = 0;
        uint8_t off = 0U;
        while (off < clen) {
            uint16_t space = (uint16_t)(sizeof(page_buf) - page_fill);
            uint16_t take = MIN((uint16_t)(clen - off), space);
            memcpy(&page_buf[page_fill], &p[4U + off], take);
            page_fill += take;
            off += (uint8_t)take;

            if (page_fill == sizeof(page_buf)) {
                rc = flush_page_to_flash(fa, page_fill);
                if (rc != 0) {
                    break;
                }
            }
        }
        flash_area_close(fa);

        if (rc != 0) {
            upload_active = false;
            resp[0] = WOONG_OP_ERR;
            resp[1] = op;
            send_reply(src, resp);
            break;
        }

        resp[0] = WOONG_OP_ACK;
        resp[1] = op;
        sys_put_le16(seq, &resp[2]);
        send_reply(src, resp);
        break;
    }

    case WOONG_OP_MEDIA_COMMIT: {
        if (!upload_active) {
            resp[0] = WOONG_OP_ERR;
            resp[1] = op;
            resp[2] = 1U;
            send_reply(src, resp);
            break;
        }

        const struct flash_area *fa;
        if (flash_area_open(ALBUM_PART_ID, &fa) != 0) {
            upload_active = false;
            resp[0] = WOONG_OP_ERR;
            resp[1] = op;
            resp[2] = 2U;
            send_reply(src, resp);
            break;
        }

        int rc = flush_page_to_flash(fa, page_fill);
        if (rc != 0 || upload_written != pending_hdr.payload_len) {
            flash_area_close(fa);
            upload_active = false;
            resp[0] = WOONG_OP_ERR;
            resp[1] = op;
            resp[2] = 3U;
            send_reply(src, resp);
            break;
        }

        uint32_t calc = woong_crc32_update(0U, ALBUM_XIP_BASE + ALBUM_DATA_OFFSET,
                                           pending_hdr.payload_len);
        if (calc != pending_hdr.crc32) {
            flash_area_close(fa);
            upload_active = false;
            resp[0] = WOONG_OP_ERR;
            resp[1] = op;
            resp[2] = 4U;
            send_reply(src, resp);
            break;
        }

        rc = flash_area_write(fa, 0U, &pending_hdr, sizeof(pending_hdr));
        flash_area_close(fa);
        upload_active = false;

        if (rc != 0) {
            resp[0] = WOONG_OP_ERR;
            resp[1] = op;
            resp[2] = 5U;
            send_reply(src, resp);
            break;
        }

        active_hdr = pending_hdr;
        anim_frame_idx = 0U;
        album_valid = true;
        if (bg_img_obj != NULL) {
            k_work_reschedule_for_queue(zmk_display_work_q(), &ui_refresh_work, K_NO_WAIT);
        }

        resp[0] = WOONG_OP_ACK;
        resp[1] = op;
        send_reply(src, resp);
        break;
    }

    default:
        break;
    }
}

static void rx_work_handler(struct k_work *work)
{
    ARG_UNUSED(work);
    struct rx_item item;
    while (k_msgq_get(&right_rx_q, &item, K_NO_WAIT) == 0) {
        process_packet(item.src, item.payload);
    }
}

static void right_hid_in_ready(const struct device *dev)
{
    ARG_UNUSED(dev);
    k_sem_give(&right_hid_sem);
}

static int right_hid_set_report(const struct device *dev, struct usb_setup_packet *setup,
                                int32_t *len, uint8_t **data)
{
    ARG_UNUSED(dev);
    ARG_UNUSED(setup);
    if (len == NULL || data == NULL || *data == NULL || *len < 1) {
        return -EINVAL;
    }

    const uint8_t *src = *data;
    int32_t slen = *len;
    if (slen == WOONG_REPORT_LEN && src[0] == WOONG_REPORT_ID) {
        src++;
        slen--;
    }

    struct rx_item item = { .src = SRC_USB };
    memset(item.payload, 0, sizeof(item.payload));
    memcpy(item.payload, src, MIN((size_t)slen, WOONG_PAYLOAD_LEN));

    if (k_msgq_put(&right_rx_q, &item, K_NO_WAIT) == 0) {
        k_work_submit(&rx_work);
    }
    return 0;
}

static const struct hid_ops right_hid_ops = {
    .int_in_ready = right_hid_in_ready,
    .set_report = right_hid_set_report,
};

static int woong_right_studio_init(void)
{
    k_work_init(&rx_work, rx_work_handler);
    k_work_init_delayable(&save_widgets_work, save_widgets_handler);

    right_hid_dev = device_get_binding("HID_0");
    if (right_hid_dev != NULL) {
        usb_hid_register_device(right_hid_dev, woong_hid_report_desc,
                                sizeof(woong_hid_report_desc), &right_hid_ops);
        usb_hid_init(right_hid_dev);
    }
    return 0;
}

/* Priority 90 runs BEFORE CONFIG_ZMK_USB_INIT_PRIORITY (94) calls usb_enable() */
SYS_INIT(woong_right_studio_init, APPLICATION, 90);
