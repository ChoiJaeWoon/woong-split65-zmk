/*
 * SPDX-License-Identifier: Apache-2.0
 *
 * Woong Studio Dongle Central Engine:
 * - Vendor Raw WebHID on HID_1 (Usage Page 0xFF60, PID 0x615E) alongside ZMK Studio WebSerial
 * - 16-slot NVS-backed Dynamic 2-Key Combo Engine (pre-populated Slot 0: N[64] + M[65] = B/ㅠ)
 * - Per-connection BLE GATT Sync Client (247B MTU exchange -> Woong Sync Service discovery) to relay:
 *   (a) Active layer changes (Base / Fn)
 *   (b) Keyboard Fn+RGB & Studio RGB commands to Right 3-pixel LED bar
 *   (c) Wireless widget layout & windowed LCD GIF/image uploads with ACK flow control
 */

#include <zephyr/kernel.h>
#include <zephyr/init.h>
#include <zephyr/irq.h>
#include <zephyr/device.h>
#include <zephyr/settings/settings.h>
#include <zephyr/usb/usb_device.h>
#include <zephyr/usb/class/usb_hid.h>
#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/bluetooth/gatt.h>
#include <zephyr/bluetooth/uuid.h>
#include <zephyr/sys/atomic.h>
#include <zephyr/sys/byteorder.h>
#include <zephyr/sys/reboot.h>
#include <zephyr/sys/util.h>
#if IS_ENABLED(CONFIG_RETENTION_BOOT_MODE)
#include <zephyr/retention/bootmode.h>
#endif

#include <string.h>

#include <zmk/event_manager.h>
#include <zmk/events/position_state_changed.h>
#include <zmk/events/keycode_state_changed.h>
#include <zmk/events/layer_state_changed.h>
#include <zmk/events/battery_state_changed.h>
#include <zmk/split/central.h>
#include <zmk/keymap.h>
#include <zmk/keys.h>
#include <zmk/rgb_underglow.h>

#include "woong_proto.h"

/* Matrix positions in nocfree_split65.dtsi: N = 64, M = 65; HID Key B = 0x05 */
#define POS_KEY_N    64U
#define POS_KEY_M    65U
#define HID_KEY_B    0x05U
#define NUM_POS_KEYS 82U

static int forward_to_right_ble(const uint8_t *pkt, size_t len);
static void sync_batt_to_right(void);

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
K_MSGQ_DEFINE(dongle_rx_q, WOONG_PAYLOAD_LEN, 24, 4);
K_MSGQ_DEFINE(dongle_tx_q, WOONG_PAYLOAD_LEN, 16, 4);

static struct k_work dongle_rx_work;
static struct k_work dongle_tx_work;
static struct k_work_delayable save_combos_work;
static struct k_work_delayable cpm_sync_work;
static uint16_t dongle_cpm;
static bool cpm_sync_active;
static K_THREAD_STACK_DEFINE(dongle_rx_wq_stack, 1536);
static struct k_work_q dongle_rx_wq;

static void record_keystroke_for_cpm(void)
{
    bool need_sched = false;
    unsigned int key = irq_lock();
    uint32_t next = (uint32_t)dongle_cpm + 45U;
    dongle_cpm = (uint16_t)MIN(next, 999U);
    if (!cpm_sync_active) {
        cpm_sync_active = true;
        need_sched = true;
    }
    irq_unlock(key);

    if (need_sched) {
        k_work_schedule(&cpm_sync_work, K_MSEC(40));
    }
}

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
static uint8_t last_key_pos = 0xFFU;
static struct k_work_delayable combo_timeout_work;

static bool active_combo_latched;
static uint16_t latched_usage;
static uint8_t latched_k1;
static uint8_t latched_k2;
static uint32_t swallow_up_mask[3]; /* 96-bit bitmap covering all 82 positions */

static inline void mark_swallow_up(uint32_t pos)
{
    if (pos < 96U) {
        swallow_up_mask[pos >> 5] |= BIT(pos & 31U);
    }
}

static inline bool test_and_clear_swallow_up(uint32_t pos)
{
    if (pos >= 96U) {
        return false;
    }
    uint32_t bit = BIT(pos & 31U);
    if ((swallow_up_mask[pos >> 5] & bit) != 0U) {
        swallow_up_mask[pos >> 5] &= ~bit;
        return true;
    }
    return false;
}

static bool is_combo_candidate(uint32_t pos, uint8_t layer, uint16_t *max_to_ms)
{
    bool found = false;
    uint16_t max_ms = 15U;

    for (size_t i = 0; i < WOONG_MAX_COMBOS; i++) {
        const struct woong_combo_entry *c = &combo_table[i];
        if (!c->enabled || c->key1 == c->key2 ||
            c->key1 >= NUM_POS_KEYS || c->key2 >= NUM_POS_KEYS) {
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
        if (!c->enabled || c->key1 == c->key2 ||
            c->key1 >= NUM_POS_KEYS || c->key2 >= NUM_POS_KEYS) {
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
    if (ev->state) {
        last_key_pos = (uint8_t)MIN(pos, 254U);
    }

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
            uint8_t rpkt[8] = { WOONG_OP_SET_RGB, rgb_sub, 0, 0, 0, 0, 0,
                                (uint8_t)(2U | WOONG_RGB_FLAG_NO_ACK) };
            (void)forward_to_right_ble(rpkt, sizeof(rpkt));
        }
    }

    /* Handle key release of any chord key (whether combo is still latched or already released) */
    if (!ev->state && test_and_clear_swallow_up(pos)) {
        if (active_combo_latched && (pos == latched_k1 || pos == latched_k2)) {
            raise_zmk_keycode_state_changed_from_encoded(latched_usage, false, k_uptime_get());
            active_combo_latched = false;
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
                if (active_combo_latched) {
                    raise_zmk_keycode_state_changed_from_encoded(latched_usage, false,
                                                                 k_uptime_get());
                }
                active_combo_latched = true;
                latched_usage = matched->hid_usage;
                latched_k1 = (uint8_t)held_pos;
                latched_k2 = (uint8_t)pos;
                mark_swallow_up(held_pos);
                mark_swallow_up(pos);
                raise_zmk_keycode_state_changed_from_encoded(latched_usage, true, k_uptime_get());
                return ZMK_EV_EVENT_HANDLED;
            }
        }

        /* Non-partner event arrived -> flush held key first, then fall through so rollover works! */
        flush_held_key();
    }

    if (ev->state && pos != 77U) {
        record_keystroke_for_cpm();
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

/* ==================== 2. Per-Connection BLE GATT Sync Client (Dongle -> Right) ==================== */

static struct bt_uuid_128 sync_svc_uuid = BT_UUID_INIT_128(WOONG_SYNC_SVC_UUID_VAL);
static struct bt_uuid_128 sync_cmd_uuid = BT_UUID_INIT_128(WOONG_SYNC_CMD_UUID_VAL);
static struct bt_uuid_128 sync_ack_uuid = BT_UUID_INIT_128(WOONG_SYNC_ACK_UUID_VAL);
static struct bt_uuid_16 ccc_uuid = BT_UUID_INIT_16(BT_UUID_GATT_CCC_VAL);

struct conn_sync_ctx {
    struct k_work_delayable disc_work;
    struct bt_conn *conn;
    struct bt_gatt_exchange_params mtu_params;
    struct bt_gatt_discover_params disc_params;
    struct bt_gatt_subscribe_params sub_params;
    uint16_t svc_start;
    uint16_t svc_end;
    uint16_t cmd_handle;
    uint16_t ack_val_handle;
    uint8_t phase;
};

static struct conn_sync_ctx conn_ctxs[CONFIG_BT_MAX_CONN];
static struct bt_conn *right_conn;
static uint16_t right_cmd_handle;

static void queue_usb_reply(const uint8_t *resp63)
{
    if (dongle_hid_dev == NULL) {
        return;
    }
    if (k_msgq_put(&dongle_tx_q, resp63, K_NO_WAIT) == 0) {
        k_work_submit(&dongle_tx_work);
    }
}

static void dongle_tx_work_handler(struct k_work *work)
{
    ARG_UNUSED(work);
    uint8_t resp63[WOONG_PAYLOAD_LEN];

    while (k_msgq_get(&dongle_tx_q, resp63, K_NO_WAIT) == 0) {
        if (dongle_hid_dev == NULL) {
            continue;
        }
        uint8_t pkt[WOONG_REPORT_LEN];
        pkt[0] = WOONG_REPORT_ID;
        memcpy(&pkt[1], resp63, WOONG_PAYLOAD_LEN);

        bool took = (k_sem_take(&dongle_hid_sem, K_MSEC(20)) == 0);
        if (hid_int_ep_write(dongle_hid_dev, pkt, sizeof(pkt), NULL) != 0 && took) {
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
    queue_usb_reply(resp);
    return BT_GATT_ITER_CONTINUE;
}

static uint8_t gatt_discover_cb(struct bt_conn *conn, const struct bt_gatt_attr *attr,
                                struct bt_gatt_discover_params *params)
{
    ARG_UNUSED(params);
    uint8_t idx = bt_conn_index(conn);
    if (idx >= CONFIG_BT_MAX_CONN || attr == NULL) {
        return BT_GATT_ITER_STOP;
    }
    struct conn_sync_ctx *ctx = &conn_ctxs[idx];

    if (ctx->phase == 0U) {
        const struct bt_gatt_service_val *svc = attr->user_data;
        ctx->svc_start = attr->handle + 1U;
        ctx->svc_end = svc->end_handle;

        ctx->phase = 1U;
        memset(&ctx->disc_params, 0, sizeof(ctx->disc_params));
        ctx->disc_params.uuid = &sync_cmd_uuid.uuid;
        ctx->disc_params.func = gatt_discover_cb;
        ctx->disc_params.start_handle = ctx->svc_start;
        ctx->disc_params.end_handle = ctx->svc_end;
        ctx->disc_params.type = BT_GATT_DISCOVER_CHARACTERISTIC;
        bt_gatt_discover(conn, &ctx->disc_params);
        return BT_GATT_ITER_STOP;
    }

    if (ctx->phase == 1U) {
        const struct bt_gatt_chrc *chrc = attr->user_data;
        ctx->cmd_handle = chrc->value_handle;
        if (right_conn != NULL && right_conn != conn) {
            bt_conn_unref(right_conn);
        }
        if (right_conn != conn) {
            right_conn = bt_conn_ref(conn);
        }
        right_cmd_handle = ctx->cmd_handle;

        ctx->phase = 2U;
        memset(&ctx->disc_params, 0, sizeof(ctx->disc_params));
        ctx->disc_params.uuid = &sync_ack_uuid.uuid;
        ctx->disc_params.func = gatt_discover_cb;
        ctx->disc_params.start_handle = ctx->svc_start;
        ctx->disc_params.end_handle = ctx->svc_end;
        ctx->disc_params.type = BT_GATT_DISCOVER_CHARACTERISTIC;
        bt_gatt_discover(conn, &ctx->disc_params);
        return BT_GATT_ITER_STOP;
    }

    if (ctx->phase == 2U) {
        const struct bt_gatt_chrc *chrc = attr->user_data;
        ctx->ack_val_handle = chrc->value_handle;

        ctx->phase = 3U;
        memset(&ctx->disc_params, 0, sizeof(ctx->disc_params));
        ctx->disc_params.uuid = &ccc_uuid.uuid;
        ctx->disc_params.func = gatt_discover_cb;
        ctx->disc_params.start_handle = ctx->ack_val_handle + 1U;
        ctx->disc_params.end_handle = ctx->svc_end;
        ctx->disc_params.type = BT_GATT_DISCOVER_DESCRIPTOR;
        bt_gatt_discover(conn, &ctx->disc_params);
        return BT_GATT_ITER_STOP;
    }

    if (ctx->phase == 3U) {
        memset(&ctx->sub_params, 0, sizeof(ctx->sub_params));
        ctx->sub_params.notify = right_ack_notify_cb;
        ctx->sub_params.value = BT_GATT_CCC_NOTIFY;
        ctx->sub_params.value_handle = ctx->ack_val_handle;
        ctx->sub_params.ccc_handle = attr->handle;
        atomic_set_bit(ctx->sub_params.flags, BT_GATT_SUBSCRIBE_FLAG_VOLATILE);
        bt_gatt_subscribe(conn, &ctx->sub_params);

        if (right_conn != NULL && right_conn != conn) {
            bt_conn_unref(right_conn);
        }
        if (right_conn != conn) {
            right_conn = bt_conn_ref(conn);
        }
        right_cmd_handle = ctx->cmd_handle;

        /* Sync initial active layer & peripheral battery levels right after GATT discovery */
        uint8_t pkt[4] = { WOONG_OP_SET_LAYER, zmk_keymap_highest_layer_active(), 0, 0 };
        bt_gatt_write_without_response(conn, right_cmd_handle, pkt, sizeof(pkt), false);
        sync_batt_to_right();
        return BT_GATT_ITER_STOP;
    }

    return BT_GATT_ITER_STOP;
}

static void start_sync_discovery(struct bt_conn *conn)
{
    uint8_t idx = bt_conn_index(conn);
    if (idx >= CONFIG_BT_MAX_CONN) {
        return;
    }
    struct conn_sync_ctx *ctx = &conn_ctxs[idx];
    ctx->phase = 0U;
    ctx->cmd_handle = 0U;
    ctx->ack_val_handle = 0U;
    memset(&ctx->disc_params, 0, sizeof(ctx->disc_params));
    ctx->disc_params.uuid = &sync_svc_uuid.uuid;
    ctx->disc_params.func = gatt_discover_cb;
    ctx->disc_params.start_handle = 0x0001U;
    ctx->disc_params.end_handle = 0xFFFFU;
    ctx->disc_params.type = BT_GATT_DISCOVER_PRIMARY;
    bt_gatt_discover(conn, &ctx->disc_params);
}

static void mtu_exchange_cb(struct bt_conn *conn, uint8_t err,
                            struct bt_gatt_exchange_params *params)
{
    ARG_UNUSED(err);
    ARG_UNUSED(params);
    start_sync_discovery(conn);
}

static void sync_disc_work_handler(struct k_work *work)
{
    struct k_work_delayable *dwork = k_work_delayable_from_work(work);
    struct conn_sync_ctx *ctx = CONTAINER_OF(dwork, struct conn_sync_ctx, disc_work);
    struct bt_conn *c = NULL;

    unsigned int key = irq_lock();
    if (ctx->conn != NULL) {
        c = bt_conn_ref(ctx->conn);
    }
    irq_unlock(key);

    if (c == NULL) {
        return;
    }

    ctx->mtu_params.func = mtu_exchange_cb;
    if (bt_gatt_exchange_mtu(c, &ctx->mtu_params) != 0) {
        start_sync_discovery(c);
    }
    bt_conn_unref(c);
}

static void on_bt_connected(struct bt_conn *conn, uint8_t err)
{
    if (err != 0U) {
        return;
    }
    struct bt_conn_info info;
    if (bt_conn_get_info(conn, &info) != 0 || info.role != BT_CONN_ROLE_CENTRAL) {
        return;
    }
    uint8_t idx = bt_conn_index(conn);
    if (idx >= CONFIG_BT_MAX_CONN) {
        return;
    }
    struct conn_sync_ctx *ctx = &conn_ctxs[idx];
    struct bt_conn *old = NULL;
    unsigned int key = irq_lock();
    old = ctx->conn;
    ctx->conn = bt_conn_ref(conn);
    irq_unlock(key);
    if (old != NULL) {
        bt_conn_unref(old);
    }

    /* Delay GATT/MTU discovery so ZMK Split Central finishes SMP bonding & discovery first */
    k_work_reschedule(&ctx->disc_work, K_MSEC(1500));
}

static void on_bt_security_changed(struct bt_conn *conn, bt_security_t level,
                                   enum bt_security_err err)
{
    if (err != BT_SECURITY_ERR_SUCCESS || level < BT_SECURITY_L2) {
        return;
    }
    struct bt_conn_info info;
    if (bt_conn_get_info(conn, &info) != 0 || info.role != BT_CONN_ROLE_CENTRAL) {
        return;
    }
    uint8_t idx = bt_conn_index(conn);
    if (idx >= CONFIG_BT_MAX_CONN) {
        return;
    }
    k_work_reschedule(&conn_ctxs[idx].disc_work, K_MSEC(600));
}

static void on_bt_disconnected(struct bt_conn *conn, uint8_t reason)
{
    ARG_UNUSED(reason);
    uint8_t idx = bt_conn_index(conn);
    if (idx < CONFIG_BT_MAX_CONN) {
        struct conn_sync_ctx *ctx = &conn_ctxs[idx];
        k_work_cancel_delayable(&ctx->disc_work);
        struct bt_conn *old = NULL;
        unsigned int key = irq_lock();
        if (ctx->conn == conn) {
            old = ctx->conn;
            ctx->conn = NULL;
        }
        irq_unlock(key);
        if (old != NULL) {
            bt_conn_unref(old);
        }
    }
    if (conn == right_conn) {
        bt_conn_unref(right_conn);
        right_conn = NULL;
        right_cmd_handle = 0U;
    }
}

BT_CONN_CB_DEFINE(woong_dongle_conn_cbs) = {
    .connected = on_bt_connected,
    .disconnected = on_bt_disconnected,
    .security_changed = on_bt_security_changed,
};

static void count_central_conn_cb(struct bt_conn *conn, void *data)
{
    uint8_t *cnt = (uint8_t *)data;
    struct bt_conn_info info;
    if (bt_conn_get_info(conn, &info) == 0 &&
        info.role == BT_CONN_ROLE_CENTRAL &&
        info.state == BT_CONN_STATE_CONNECTED) {
        (*cnt)++;
    }
}

static int forward_to_right_ble(const uint8_t *pkt, size_t len)
{
    if (right_conn == NULL || right_cmd_handle == 0U) {
        return -ENOTCONN;
    }
    return bt_gatt_write_without_response(right_conn, right_cmd_handle, pkt, len, false);
}

static void sync_batt_to_right(void)
{
    uint8_t s0 = 0xFFU;
    uint8_t s1 = 0xFFU;
    (void)zmk_split_central_get_peripheral_battery_level(0U, &s0);
    (void)zmk_split_central_get_peripheral_battery_level(1U, &s1);
    uint8_t pkt[4] = { WOONG_OP_SET_BATT, s0, s1, 0U };
    (void)forward_to_right_ble(pkt, sizeof(pkt));
}

static int batt_sync_listener(const zmk_event_t *eh)
{
    if (as_zmk_peripheral_battery_state_changed(eh) == NULL) {
        return ZMK_EV_EVENT_BUBBLE;
    }
    sync_batt_to_right();
    return ZMK_EV_EVENT_BUBBLE;
}

ZMK_LISTENER(woong_batt_sync, batt_sync_listener);
ZMK_SUBSCRIPTION(woong_batt_sync, zmk_peripheral_battery_state_changed);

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

static void cpm_sync_handler(struct k_work *work)
{
    ARG_UNUSED(work);

    bool keep_going = false;
    unsigned int key = irq_lock();
    uint16_t snap = dongle_cpm;
    if (snap == 0U) {
        cpm_sync_active = false;
    } else {
        uint16_t decayed = (uint16_t)(((uint32_t)snap * 13U) / 16U);
        dongle_cpm = (decayed < 6U) ? 0U : decayed;
        keep_going = true;
    }
    irq_unlock(key);

    uint8_t pkt[4] = { WOONG_OP_SET_CPM, 0, 0, 0 };
    sys_put_le16(snap, &pkt[1]);
    (void)forward_to_right_ble(pkt, sizeof(pkt));

    if (keep_going) {
        k_work_schedule(&cpm_sync_work, K_MSEC(250));
    }
}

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
    } else if (sub == 5U) {
        zmk_rgb_underglow_change_brt(-1);
    } else if (sub == 6U) {
        zmk_rgb_underglow_change_brt(1);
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
        case WOONG_OP_PING: {
            uint8_t central_cnt = 0U;
            bt_conn_foreach(BT_CONN_TYPE_LE, count_central_conn_cb, &central_cnt);
            resp[0] = WOONG_OP_ACK;
            resp[1] = op;
            resp[2] = (right_conn != NULL && right_cmd_handle != 0U) ? 1U : 0U;
            resp[3] = zmk_keymap_highest_layer_active();
            resp[4] = central_cnt;
            resp[5] = last_key_pos;
            queue_usb_reply(resp);
            break;
        }

        case WOONG_OP_GET_STATE:
            if (forward_to_right_ble(p, WOONG_PAYLOAD_LEN) != 0) {
                resp[0] = WOONG_OP_ERR;
                resp[1] = op;
                resp[2] = 0xEEU; /* Right not connected over BLE yet */
                queue_usb_reply(resp);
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
            queue_usb_reply(resp);
            break;
        }

        case WOONG_OP_SET_COMBO: {
            uint8_t slot = p[1];
            struct woong_combo_entry next_entry;
            memcpy(&next_entry, &p[2], sizeof(next_entry));

            if (slot >= WOONG_MAX_COMBOS || next_entry.key1 >= NUM_POS_KEYS ||
                next_entry.key2 >= NUM_POS_KEYS ||
                (next_entry.enabled && next_entry.key1 == next_entry.key2)) {
                resp[0] = WOONG_OP_ERR;
                resp[1] = op;
                resp[2] = 1U;
                queue_usb_reply(resp);
                break;
            }
            next_entry.timeout_ms = CLAMP(next_entry.timeout_ms, 15U, 200U);
            combo_table[slot] = next_entry;
            k_work_reschedule(&save_combos_work, K_MSEC(100));
            resp[0] = WOONG_OP_ACK;
            resp[1] = op;
            resp[2] = slot;
            queue_usb_reply(resp);
            break;
        }

        case WOONG_OP_SET_RGB: {
            /* p[7] & 0x03: target mask (1=dongle, 2=right, 3=both; 0 defaults to both) */
            uint8_t target = (p[7] & 0x03U) ? (p[7] & 0x03U) : 3U;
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
            queue_usb_reply(resp);
            break;
        }

        case WOONG_OP_SET_WIDGETS:
        case WOONG_OP_MEDIA_START:
        case WOONG_OP_MEDIA_CHUNK:
        case WOONG_OP_MEDIA_COMMIT:
        case WOONG_OP_MEDIA_CLEAR:
            if (forward_to_right_ble(p, WOONG_PAYLOAD_LEN) != 0) {
                resp[0] = WOONG_OP_ERR;
                resp[1] = op;
                resp[2] = 0xEEU;
                queue_usb_reply(resp);
            }
            break;

        case WOONG_OP_BOOTLOADER:
            k_msleep(40);
#if IS_ENABLED(CONFIG_RETENTION_BOOT_MODE)
            bootmode_set(BOOT_MODE_TYPE_BOOTLOADER);
            sys_reboot(SYS_REBOOT_WARM);
#else
            sys_reboot(0x57);
#endif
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
        k_work_submit_to_queue(&dongle_rx_wq, &dongle_rx_work);
    }
    return 0;
}

static const struct hid_ops dongle_hid_ops = {
    .int_in_ready = dongle_hid_in_ready,
    .set_report = dongle_hid_set_report,
};

static int woong_dongle_studio_init(void)
{
    k_work_queue_init(&dongle_rx_wq);
    k_work_queue_start(&dongle_rx_wq, dongle_rx_wq_stack,
                       K_THREAD_STACK_SIZEOF(dongle_rx_wq_stack),
                       K_PRIO_PREEMPT(6), NULL);
    k_work_init(&dongle_rx_work, dongle_rx_work_handler);
    k_work_init(&dongle_tx_work, dongle_tx_work_handler);
    k_work_init_delayable(&save_combos_work, save_combos_handler);
    k_work_init_delayable(&combo_timeout_work, combo_timeout_handler);
    k_work_init_delayable(&cpm_sync_work, cpm_sync_handler);
    for (size_t i = 0; i < ARRAY_SIZE(conn_ctxs); i++) {
        k_work_init_delayable(&conn_ctxs[i].disc_work, sync_disc_work_handler);
    }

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
