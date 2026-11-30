/*
 * SPDX-License-Identifier: Apache-2.0
 *
 * Woong Studio Dongle Central Engine:
 * - Vendor Raw WebHID on HID_1 (Usage Page 0xFF60, PID 0x615E) alongside ZMK Studio WebSerial
 * - 16-slot NVS-backed Dynamic 2-Key Combo Engine (pre-populated Slot 0: N[64] + M[65] = B/ㅠ)
 * - BLE GATT Sync Client discovering Right Peripheral's Woong Sync Service to relay:
 *   (a) Active layer changes (Base / Fn)
 *   (b) Keyboard Fn+RGB & Studio RGB commands to Right 3-pixel LED bar
 *   (c) Wireless widget layout & chunked LCD GIF/image uploads with ACK flow control
 */

#include <zephyr/kernel.h>
#include <zephyr/init.h>
#include <zephyr/device.h>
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

#include <zmk/event_manager.h>
#include <zmk/events/position_state_changed.h>
#include <zmk/events/keycode_state_changed.h>
#include <zmk/events/layer_state_changed.h>
#include <zmk/keymap.h>
#include <zmk/keys.h>
#include <zmk/rgb_underglow.h>

#include "woong_proto.h"

/* Matrix positions in nocfree_split65.dtsi: N = 64, M = 65; HID Key B = 0x05 */
#define POS_KEY_N 64U
#define POS_KEY_M 65U
#define HID_KEY_B 0x05U

static int forward_to_right_ble(const uint8_t *pkt, size_t len);

static const uint8_t dongle_hid_report_desc[] = {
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

static const struct device *dongle_hid_dev;
static K_SEM_DEFINE(dongle_hid_sem, 1, 1);
K_MSGQ_DEFINE(dongle_rx_q, WOONG_PAYLOAD_LEN, 16, 4);

static struct k_work dongle_rx_work;
static struct k_work_delayable save_combos_work;

/* ==================== 1. Dynamic 16-Slot 2-Key Combo Engine ==================== */

static struct woong_combo_entry combo_table[WOONG_MAX_COMBOS] = {
    [0] = {
        .enabled = 1U,
        .key1 = POS_KEY_N,
        .key2 = POS_KEY_M,
        .layer_mask = 0xFFU,
        .hid_usage = HID_KEY_B,
        .timeout_ms = 38U,
    },
};

static bool pending_hold_active;
static struct zmk_position_state_changed_event held_ev;
static uint32_t held_pos;
static struct k_work_delayable combo_timeout_work;

static bool active_combo_latched;
static uint16_t latched_usage;
static uint8_t latched_k1;
static uint8_t latched_k2;
static bool k1_down;
static bool k2_down;

static bool is_combo_candidate(uint32_t pos, uint8_t layer, uint16_t *max_to_ms)
{
    bool found = false;
    uint16_t max_ms = 35U;

    for (size_t i = 0; i < WOONG_MAX_COMBOS; i++) {
        const struct woong_combo_entry *c = &combo_table[i];
        if (!c->enabled) {
            continue;
        }
        if ((c->layer_mask & BIT(layer)) == 0U) {
            continue;
        }
        if (c->key1 == pos || c->key2 == pos) {
            found = true;
            uint16_t ms = CLAMP(c->timeout_ms, 15U, 200U);
            if (ms > max_ms) {
                max_ms = ms;
            }
        }
    }
    *max_to_ms = max_ms;
    return found;
}

static const struct woong_combo_entry *match_combo_pair(uint32_t p1, uint32_t p2, uint8_t layer)
{
    for (size_t i = 0; i < WOONG_MAX_COMBOS; i++) {
        const struct woong_combo_entry *c = &combo_table[i];
        if (!c->enabled) {
            continue;
        }
        if ((c->layer_mask & BIT(layer)) == 0U) {
            continue;
        }
        if ((c->key1 == p1 && c->key2 == p2) || (c->key1 == p2 && c->key2 == p1)) {
            return c;
        }
    }
    return NULL;
}

static void flush_held_key(void)
{
    if (!pending_hold_active) {
        return;
    }
    pending_hold_active = false;
    ZMK_EVENT_RELEASE(held_ev);
}

static void combo_timeout_handler(struct k_work *work)
{
    ARG_UNUSED(work);
    flush_held_key();
}

static int woong_combo_pos_listener(const zmk_event_t *eh)
{
    struct zmk_position_state_changed *ev = as_zmk_position_state_changed(eh);
    if (ev == NULL) {
        return ZMK_EV_EVENT_BUBBLE;
    }

    uint32_t pos = ev->position;
    uint8_t top_layer = zmk_keymap_highest_layer_active();

    /* Mirror Fn-layer RGB underglow keys (27=BRD, 28=BRI, 35=TOG, 36=EFF) to Right 3-pixel bar */
    if (ev->state && top_layer == 1U) {
        uint8_t rgb_sub = 0xFFU;
        if (pos == 27U) {
            rgb_sub = 5U;
        } else if (pos == 28U) {
            rgb_sub = 6U;
        } else if (pos == 35U) {
            rgb_sub = 2U;
        } else if (pos == 36U) {
            rgb_sub = 4U;
        }
        if (rgb_sub != 0xFFU) {
            uint8_t rpkt[8] = { WOONG_OP_SET_RGB, rgb_sub, 0, 0, 0, 0, 0, 2U };
            (void)forward_to_right_ble(rpkt, sizeof(rpkt));
        }
    }

    if (active_combo_latched) {
        if (!ev->state && (pos == latched_k1 || pos == latched_k2)) {
            if (pos == latched_k1) {
                k1_down = false;
            }
            if (pos == latched_k2) {
                k2_down = false;
            }
            if (!k1_down || !k2_down) {
                raise_zmk_keycode_state_changed_from_encoded(latched_usage, false, k_uptime_get());
                active_combo_latched = false;
            }
            return ZMK_EV_EVENT_HANDLED;
        }
        if (!ev->state && (pos == latched_k1 || pos == latched_k2)) {
            return ZMK_EV_EVENT_HANDLED;
        }
    }

    /* Swallow the trailing keyup of the surviving chord key after combo already released */
    if (!ev->state && !active_combo_latched &&
        ((k1_down && pos == latched_k1) || (k2_down && pos == latched_k2))) {
        if (pos == latched_k1) {
            k1_down = false;
        }
        if (pos == latched_k2) {
            k2_down = false;
        }
        return ZMK_EV_EVENT_HANDLED;
    }

    if (pending_hold_active) {
        k_work_cancel_delayable(&combo_timeout_work);

        if (!ev->state && pos == held_pos) {
            /* Tapped & released quickly before partner key arrived -> replay down + let up bubble */
            flush_held_key();
            return ZMK_EV_EVENT_BUBBLE;
        }

        if (ev->state) {
            const struct woong_combo_entry *matched = match_combo_pair(held_pos, pos, top_layer);
            if (matched != NULL) {
                pending_hold_active = false;
                active_combo_latched = true;
                latched_usage = matched->hid_usage;
                latched_k1 = (uint8_t)held_pos;
                latched_k2 = (uint8_t)pos;
                k1_down = true;
                k2_down = true;
                raise_zmk_keycode_state_changed_from_encoded(latched_usage, true, k_uptime_get());
                return ZMK_EV_EVENT_HANDLED;
            }
        }

        /* Different key arrived -> flush held key first in exact order, then bubble current event */
        flush_held_key();
        return ZMK_EV_EVENT_BUBBLE;
    }

    if (ev->state) {
        uint16_t to_ms = 35U;
        if (is_combo_candidate(pos, top_layer, &to_ms)) {
            held_ev = copy_raised_zmk_position_state_changed(ev);
            held_pos = pos;
            pending_hold_active = true;
            k_work_reschedule(&combo_timeout_work, K_MSEC(to_ms));
            return ZMK_EV_EVENT_CAPTURED;
        }
    }

    return ZMK_EV_EVENT_BUBBLE;
}

ZMK_LISTENER(woong_dyn_combo, woong_combo_pos_listener);
ZMK_SUBSCRIPTION(woong_dyn_combo, zmk_position_state_changed);

/* ==================== 2. BLE GATT Sync Client (Dongle -> Right) ==================== */

static struct bt_uuid_128 sync_svc_uuid = BT_UUID_INIT_128(WOONG_SYNC_SVC_UUID_VAL);
static struct bt_uuid_128 sync_cmd_uuid = BT_UUID_INIT_128(WOONG_SYNC_CMD_UUID_VAL);
static struct bt_uuid_128 sync_ack_uuid = BT_UUID_INIT_128(WOONG_SYNC_ACK_UUID_VAL);

static struct bt_conn *right_conn;
static uint16_t right_cmd_handle;
static uint16_t right_ack_val_handle;
static struct bt_gatt_discover_params disc_params;
static struct bt_gatt_subscribe_params sub_params;
static uint8_t disc_phase;
static uint16_t svc_start_handle;
static uint16_t svc_end_handle;

static void send_usb_reply(const uint8_t *resp63)
{
    if (dongle_hid_dev == NULL) {
        return;
    }
    uint8_t pkt[WOONG_REPORT_LEN];
    pkt[0] = WOONG_REPORT_ID;
    memcpy(&pkt[1], resp63, WOONG_PAYLOAD_LEN);
    if (k_sem_take(&dongle_hid_sem, K_MSEC(30)) == 0) {
        if (hid_int_ep_write(dongle_hid_dev, pkt, sizeof(pkt), NULL) != 0) {
            k_sem_give(&dongle_hid_sem);
        }
    }
}

static uint8_t right_ack_notify_cb(struct bt_conn *conn, struct bt_gatt_subscribe_params *params,
                                   const void *data, uint16_t length)
{
    ARG_UNUSED(conn);
    ARG_UNUSED(params);
    if (data == NULL) {
        return BT_GATT_ITER_STOP;
    }
    uint8_t resp[WOONG_PAYLOAD_LEN];
    memset(resp, 0, sizeof(resp));
    memcpy(resp, data, MIN(length, WOONG_PAYLOAD_LEN));
    send_usb_reply(resp);
    return BT_GATT_ITER_CONTINUE;
}

static uint8_t gatt_discover_cb(struct bt_conn *conn, const struct bt_gatt_attr *attr,
                                struct bt_gatt_discover_params *params)
{
    if (attr == NULL) {
        return BT_GATT_ITER_STOP;
    }

    if (disc_phase == 0U) {
        const struct bt_gatt_service_val *svc = attr->user_data;
        svc_start_handle = attr->handle + 1U;
        svc_end_handle = svc->end_handle;

        disc_phase = 1U;
        memset(&disc_params, 0, sizeof(disc_params));
        disc_params.uuid = &sync_cmd_uuid.uuid;
        disc_params.func = gatt_discover_cb;
        disc_params.start_handle = svc_start_handle;
        disc_params.end_handle = svc_end_handle;
        disc_params.type = BT_GATT_DISCOVER_CHARACTERISTIC;
        bt_gatt_discover(conn, &disc_params);
        return BT_GATT_ITER_STOP;
    }

    if (disc_phase == 1U) {
        const struct bt_gatt_chrc *chrc = attr->user_data;
        right_cmd_handle = chrc->value_handle;
        if (right_conn != NULL && right_conn != conn) {
            bt_conn_unref(right_conn);
        }
        if (right_conn != conn) {
            right_conn = bt_conn_ref(conn);
        }

        disc_phase = 2U;
        memset(&disc_params, 0, sizeof(disc_params));
        disc_params.uuid = &sync_ack_uuid.uuid;
        disc_params.func = gatt_discover_cb;
        disc_params.start_handle = svc_start_handle;
        disc_params.end_handle = svc_end_handle;
        disc_params.type = BT_GATT_DISCOVER_CHARACTERISTIC;
        bt_gatt_discover(conn, &disc_params);
        return BT_GATT_ITER_STOP;
    }

    if (disc_phase == 2U) {
        const struct bt_gatt_chrc *chrc = attr->user_data;
        right_ack_val_handle = chrc->value_handle;

        disc_phase = 3U;
        memset(&disc_params, 0, sizeof(disc_params));
        disc_params.uuid = BT_UUID_GATT_CCC;
        disc_params.func = gatt_discover_cb;
        disc_params.start_handle = right_ack_val_handle + 1U;
        disc_params.end_handle = svc_end_handle;
        disc_params.type = BT_GATT_DISCOVER_DESCRIPTOR;
        bt_gatt_discover(conn, &disc_params);
        return BT_GATT_ITER_STOP;
    }

    if (disc_phase == 3U) {
        memset(&sub_params, 0, sizeof(sub_params));
        sub_params.notify = right_ack_notify_cb;
        sub_params.value = BT_GATT_CCC_NOTIFY;
        sub_params.value_handle = right_ack_val_handle;
        sub_params.ccc_handle = attr->handle;
        bt_gatt_subscribe(conn, &sub_params);

        /* Sync initial active layer right after connecting */
        uint8_t pkt[4] = { WOONG_OP_SET_LAYER, zmk_keymap_highest_layer_active(), 0, 0 };
        bt_gatt_write_without_response(conn, right_cmd_handle, pkt, sizeof(pkt), false);
        return BT_GATT_ITER_STOP;
    }

    return BT_GATT_ITER_STOP;
}

static void on_bt_connected(struct bt_conn *conn, uint8_t err)
{
    if (err != 0U) {
        return;
    }
    disc_phase = 0U;
    memset(&disc_params, 0, sizeof(disc_params));
    disc_params.uuid = &sync_svc_uuid.uuid;
    disc_params.func = gatt_discover_cb;
    disc_params.start_handle = 0x0001U;
    disc_params.end_handle = 0xFFFFU;
    disc_params.type = BT_GATT_DISCOVER_PRIMARY;
    bt_gatt_discover(conn, &disc_params);
}

static void on_bt_disconnected(struct bt_conn *conn, uint8_t reason)
{
    ARG_UNUSED(reason);
    if (conn == right_conn) {
        bt_conn_unref(right_conn);
        right_conn = NULL;
        right_cmd_handle = 0U;
    }
}

BT_CONN_CB_DEFINE(woong_dongle_conn_cbs) = {
    .connected = on_bt_connected,
    .disconnected = on_bt_disconnected,
};

static int forward_to_right_ble(const uint8_t *pkt, size_t len)
{
    if (right_conn == NULL || right_cmd_handle == 0U) {
        return -ENOTCONN;
    }
    return bt_gatt_write_without_response(right_conn, right_cmd_handle, pkt, len, false);
}

static int layer_sync_listener(const zmk_event_t *eh)
{
    if (as_zmk_layer_state_changed(eh) == NULL) {
        return ZMK_EV_EVENT_BUBBLE;
    }
    uint8_t pkt[4] = { WOONG_OP_SET_LAYER, zmk_keymap_highest_layer_active(), 0, 0 };
    (void)forward_to_right_ble(pkt, sizeof(pkt));
    return ZMK_EV_EVENT_BUBBLE;
}

ZMK_LISTENER(woong_layer_sync, layer_sync_listener);
ZMK_SUBSCRIPTION(woong_layer_sync, zmk_layer_state_changed);

/* ==================== 3. Settings & WebHID Command Router ==================== */

static int woong_dongle_settings_set(const char *name, size_t len, settings_read_cb read_cb,
                                     void *cb_arg)
{
    const char *next;
    if (settings_name_steq(name, "combos", &next) && !next) {
        if (len != sizeof(combo_table)) {
            return -EINVAL;
        }
        int rc = read_cb(cb_arg, combo_table, sizeof(combo_table));
        return (rc >= 0) ? 0 : rc;
    }
    return -ENOENT;
}

SETTINGS_STATIC_HANDLER_DEFINE(woong_dongle, "woong", NULL, woong_dongle_settings_set, NULL, NULL);

static void save_combos_handler(struct k_work *work)
{
    ARG_UNUSED(work);
    settings_save_one("woong/combos", combo_table, sizeof(combo_table));
}

static void apply_local_rgb(const uint8_t *p)
{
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
    }
}

static void dongle_rx_work_handler(struct k_work *work)
{
    ARG_UNUSED(work);
    uint8_t p[WOONG_PAYLOAD_LEN];

    while (k_msgq_get(&dongle_rx_q, p, K_NO_WAIT) == 0) {
        uint8_t resp[WOONG_PAYLOAD_LEN];
        memset(resp, 0, sizeof(resp));
        uint8_t op = p[0];

        switch (op) {
        case WOONG_OP_PING:
            resp[0] = WOONG_OP_ACK;
            resp[1] = op;
            resp[2] = (right_conn != NULL && right_cmd_handle != 0U) ? 1U : 0U;
            resp[3] = zmk_keymap_highest_layer_active();
            send_usb_reply(resp);
            break;

        case WOONG_OP_GET_STATE:
            if (forward_to_right_ble(p, WOONG_PAYLOAD_LEN) != 0) {
                resp[0] = WOONG_OP_ERR;
                resp[1] = op;
                resp[2] = 0xEEU; /* Right not connected over BLE yet */
                send_usb_reply(resp);
            }
            break;

        case WOONG_OP_GET_COMBOS: {
            uint8_t page = p[1]; /* 0: slots 0..6, 1: slots 7..13, 2: slots 14..15 */
            uint8_t start = page * 7U;
            uint8_t count = (start < WOONG_MAX_COMBOS) ? MIN(7U, WOONG_MAX_COMBOS - start) : 0U;
            resp[0] = WOONG_OP_ACK;
            resp[1] = op;
            resp[2] = page;
            resp[3] = count;
            if (count > 0U) {
                memcpy(&resp[4], &combo_table[start], count * sizeof(struct woong_combo_entry));
            }
            send_usb_reply(resp);
            break;
        }

        case WOONG_OP_SET_COMBO: {
            uint8_t slot = p[1];
            if (slot >= WOONG_MAX_COMBOS) {
                resp[0] = WOONG_OP_ERR;
                resp[1] = op;
                send_usb_reply(resp);
                break;
            }
            memcpy(&combo_table[slot], &p[2], sizeof(struct woong_combo_entry));
            k_work_reschedule(&save_combos_work, K_MSEC(100));
            resp[0] = WOONG_OP_ACK;
            resp[1] = op;
            resp[2] = slot;
            send_usb_reply(resp);
            break;
        }

        case WOONG_OP_SET_RGB: {
            /* p[7]: target mask (1=dongle, 2=right, 3=both; 0 defaults to both) */
            uint8_t target = p[7] ? p[7] : 3U;
            if ((target & 1U) != 0U) {
                apply_local_rgb(p);
            }
            if ((target & 2U) != 0U) {
                if (forward_to_right_ble(p, WOONG_PAYLOAD_LEN) == 0) {
                    break; /* Right ACK notification will reply to USB */
                }
            }
            resp[0] = WOONG_OP_ACK;
            resp[1] = op;
            send_usb_reply(resp);
            break;
        }

        case WOONG_OP_SET_WIDGETS:
        case WOONG_OP_MEDIA_START:
        case WOONG_OP_MEDIA_CHUNK:
        case WOONG_OP_MEDIA_COMMIT:
            if (forward_to_right_ble(p, WOONG_PAYLOAD_LEN) != 0) {
                resp[0] = WOONG_OP_ERR;
                resp[1] = op;
                resp[2] = 0xEEU;
                send_usb_reply(resp);
            }
            break;

        default:
            break;
        }
    }
}

static void dongle_hid_in_ready(const struct device *dev)
{
    ARG_UNUSED(dev);
    k_sem_give(&dongle_hid_sem);
}

static int dongle_hid_set_report(const struct device *dev, struct usb_setup_packet *setup,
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

    uint8_t pkt[WOONG_PAYLOAD_LEN];
    memset(pkt, 0, sizeof(pkt));
    memcpy(pkt, src, MIN((size_t)slen, WOONG_PAYLOAD_LEN));

    if (k_msgq_put(&dongle_rx_q, pkt, K_NO_WAIT) == 0) {
        k_work_submit(&dongle_rx_work);
    }
    return 0;
}

static const struct hid_ops dongle_hid_ops = {
    .int_in_ready = dongle_hid_in_ready,
    .set_report = dongle_hid_set_report,
};

static int woong_dongle_studio_init(void)
{
    k_work_init(&dongle_rx_work, dongle_rx_work_handler);
    k_work_init_delayable(&save_combos_work, save_combos_handler);
    k_work_init_delayable(&combo_timeout_work, combo_timeout_handler);

    dongle_hid_dev = device_get_binding("HID_1");
    if (dongle_hid_dev != NULL) {
        usb_hid_register_device(dongle_hid_dev, dongle_hid_report_desc,
                                sizeof(dongle_hid_report_desc), &dongle_hid_ops);
        usb_hid_init(dongle_hid_dev);
    }
    return 0;
}

/* Priority 90 runs BEFORE CONFIG_ZMK_USB_INIT_PRIORITY (94) calls usb_enable() */
SYS_INIT(woong_dongle_studio_init, APPLICATION, 90);
