/*
 * SPDX-License-Identifier: Apache-2.0
 *
 * Standalone 1-step hardware diagnostic for Right 3-pixel SK6812 bar (P0.11 via NRF_PWM0).
 * Completely bypasses ZMK rgb_underglow & NVS settings: enables EXT_POWER and cycles
 * bright RED -> GREEN -> BLUE -> WHITE on all 3 pixels every 650 ms immediately on boot.
 */

#include <zephyr/kernel.h>
#include <zephyr/init.h>
#include <zephyr/device.h>
#include <zephyr/devicetree.h>
#include <zephyr/drivers/led_strip.h>
#include <zephyr/usb/usb_device.h>
#include <zephyr/usb/class/usb_hid.h>
#include <zephyr/sys/reboot.h>
#if IS_ENABLED(CONFIG_RETENTION_BOOT_MODE)
#include <zephyr/retention/bootmode.h>
#endif

#include <drivers/ext_power.h>
#include <lvgl.h>
#include <zmk/display.h>

#include "woong_proto.h"

#define DIAG_STRIP_NODE DT_CHOSEN(zmk_underglow)

static const struct device *diag_strip = DEVICE_DT_GET(DIAG_STRIP_NODE);
static struct k_work_delayable diag_led_work;
static uint8_t diag_step;
static lv_obj_t *diag_lbl;

static const struct led_rgb diag_colors[4] = {
    { .r = 180, .g = 0,   .b = 0   },
    { .r = 0,   .g = 180, .b = 0   },
    { .r = 0,   .g = 0,   .b = 180 },
    { .r = 130, .g = 130, .b = 130 },
};

static const char *const diag_names[4] = {
    "PURE LED TEST\nP0.11 -> 3 LEDs\n\n[1/4] RED",
    "PURE LED TEST\nP0.11 -> 3 LEDs\n\n[2/4] GREEN",
    "PURE LED TEST\nP0.11 -> 3 LEDs\n\n[3/4] BLUE",
    "PURE LED TEST\nP0.11 -> 3 LEDs\n\n[4/4] WHITE",
};

static void diag_led_handler(struct k_work *work)
{
    ARG_UNUSED(work);

    const struct device *ep = DEVICE_DT_GET(DT_INST(0, zmk_ext_power_generic));
    if (device_is_ready(ep) && ext_power_get(ep) <= 0) {
        (void)ext_power_enable(ep);
    }

    if (device_is_ready(diag_strip)) {
        struct led_rgb px[3] = {
            diag_colors[diag_step],
            diag_colors[diag_step],
            diag_colors[diag_step],
        };
        (void)led_strip_update_rgb(diag_strip, px, 3);
    }

    if (diag_lbl != NULL) {
        lv_label_set_text(diag_lbl, diag_names[diag_step]);
    }

    diag_step = (diag_step + 1U) & 0x03U;
    k_work_schedule_for_queue(zmk_display_work_q(), &diag_led_work, K_MSEC(650));
}

lv_obj_t *zmk_display_status_screen(void)
{
    lv_obj_t *scr = lv_obj_create(NULL);
    lv_obj_clear_flag(scr, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_set_style_bg_color(scr, lv_color_make(12, 16, 26), 0);
    lv_obj_set_style_bg_opa(scr, LV_OPA_COVER, 0);

    diag_lbl = lv_label_create(scr);
    lv_obj_set_style_text_color(diag_lbl, lv_color_make(245, 201, 107), 0);
    lv_obj_set_pos(diag_lbl, 4, 24);
    lv_label_set_text(diag_lbl, diag_names[0]);

    k_work_init_delayable(&diag_led_work, diag_led_handler);
    k_work_schedule_for_queue(zmk_display_work_q(), &diag_led_work, K_MSEC(100));
    return scr;
}

/* Keep Raw HID 0x615F active so 1-click bootloader reboot works from Woong Studio */
static const uint8_t diag_hid_desc[] = {
    0x06, 0x60, 0xFF, 0x09, 0x61, 0xA1, 0x01, 0x85, 0x01,
    0x09, 0x62, 0x15, 0x00, 0x26, 0xFF, 0x00, 0x75, 0x08, 0x95, 0x3F, 0x81, 0x02,
    0x09, 0x63, 0x15, 0x00, 0x26, 0xFF, 0x00, 0x75, 0x08, 0x95, 0x3F, 0x91, 0x02,
    0xC0
};

static struct k_work diag_boot_work;

static void diag_boot_handler(struct k_work *work)
{
    ARG_UNUSED(work);
    k_msleep(40);
#if IS_ENABLED(CONFIG_RETENTION_BOOT_MODE)
    bootmode_set(BOOT_MODE_TYPE_BOOTLOADER);
    sys_reboot(SYS_REBOOT_WARM);
#else
    sys_reboot(0x57);
#endif
}

static int diag_set_report(const struct device *dev, struct usb_setup_packet *setup,
                           int32_t *len, uint8_t **data)
{
    ARG_UNUSED(dev);
    ARG_UNUSED(setup);
    if (len != NULL && data != NULL && *data != NULL && *len >= 1) {
        const uint8_t *s = *data;
        uint8_t op = (*len == WOONG_REPORT_LEN && s[0] == WOONG_REPORT_ID) ? s[1] : s[0];
        if (op == WOONG_OP_BOOTLOADER) {
            k_work_submit(&diag_boot_work);
        }
    }
    return 0;
}

static const struct hid_ops diag_hid_ops = {
    .set_report = diag_set_report,
};

static int woong_led_diag_init(void)
{
    const struct device *ep = DEVICE_DT_GET(DT_INST(0, zmk_ext_power_generic));
    if (device_is_ready(ep)) {
        (void)ext_power_enable(ep);
    }

    k_work_init(&diag_boot_work, diag_boot_handler);
    const struct device *hdev = device_get_binding("HID_0");
    if (hdev != NULL) {
        usb_hid_register_device(hdev, diag_hid_desc, sizeof(diag_hid_desc), &diag_hid_ops);
        usb_hid_init(hdev);
    }
    return 0;
}

SYS_INIT(woong_led_diag_init, APPLICATION, 90);
