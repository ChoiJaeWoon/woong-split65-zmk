/*
 * SPDX-License-Identifier: Apache-2.0
 *
 * Hardware NRF_PWM0 + EasyDMA WS2812/SK6812 LED strip driver for nRF52840.
 * Uses the exact 16 MHz PWM waveform proven on hardware (T0H=312.5ns, T1H=750ns, T=1.25us),
 * keeping &spi1 100% dedicated to the ST7735S LCD with zero bus contention or first-bit glitch.
 */

#define DT_DRV_COMPAT worldsemi_ws2812_gpio

#include <zephyr/device.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/drivers/led_strip.h>
#include <zephyr/dt-bindings/gpio/nordic-nrf-gpio.h>
#include <zephyr/dt-bindings/led/led.h>
#include <zephyr/kernel.h>
#include <zephyr/sys/util.h>
#include <hal/nrf_gpio.h>
#include <soc.h>

/* 16 MHz PWM clock (62.5 ns/tick), COUNTERTOP = 20 -> 1.25 us (exact 800 kHz) */
#define WS2812_PWM_TOP  20UL
#define WS2812_PWM_T0H  (5U  | 0x8000U) /* 312.5 ns HIGH, 937.5 ns LOW */
#define WS2812_PWM_T1H  (12U | 0x8000U) /* 750.0 ns HIGH, 500.0 ns LOW */
#define WS2812_PWM_LOW  (0U  | 0x8000U) /* 0% duty = continuous LOW    */
#define WS2812_TAIL_LEN 4U

struct ws2812_nrf_pwm_cfg {
    struct gpio_dt_spec in_gpio;
    uint32_t psel;
    uint16_t *pwm_buf;
    size_t num_pixels;
    uint8_t num_colors;
    const uint8_t *color_mapping;
    uint16_t reset_delay;
};

static int ws2812_nrf_pwm_update_rgb(const struct device *dev,
                                     struct led_rgb *pixels,
                                     size_t num_pixels)
{
    const struct ws2812_nrf_pwm_cfg *cfg = dev->config;
    uint16_t *buf = cfg->pwm_buf;
    size_t count = MIN(num_pixels, cfg->num_pixels);
    uint32_t pos = 0U;

    for (size_t i = 0; i < count; i++) {
        for (uint8_t j = 0; j < cfg->num_colors; j++) {
            uint8_t byte = 0U;

            switch (cfg->color_mapping[j]) {
            case LED_COLOR_ID_RED:
                byte = pixels[i].r;
                break;
            case LED_COLOR_ID_GREEN:
                byte = pixels[i].g;
                break;
            case LED_COLOR_ID_BLUE:
                byte = pixels[i].b;
                break;
            default:
                byte = 0U;
                break;
            }

            for (uint8_t mask = 0x80U; mask != 0U; mask >>= 1) {
                buf[pos++] = (byte & mask) ? WS2812_PWM_T1H : WS2812_PWM_T0H;
            }
        }
    }

    for (uint32_t t = 0U; t < WS2812_TAIL_LEN; t++) {
        buf[pos++] = WS2812_PWM_LOW;
    }

    /* Match CircuitPython DigitalInOut H0H1 (~10 mA high drive) + neopixel_write sequence */
    nrf_gpio_pin_clear(cfg->psel);
    nrf_gpio_cfg(cfg->psel,
                 NRF_GPIO_PIN_DIR_OUTPUT,
                 NRF_GPIO_PIN_INPUT_DISCONNECT,
                 NRF_GPIO_PIN_NOPULL,
                 NRF_GPIO_PIN_H0H1,
                 NRF_GPIO_PIN_NOSENSE);

    NRF_PWM_Type *pwm = NRF_PWM0;

    pwm->ENABLE = PWM_ENABLE_ENABLE_Disabled;
    pwm->MODE = PWM_MODE_UPDOWN_Up;
    pwm->PRESCALER = PWM_PRESCALER_PRESCALER_DIV_1;
    pwm->COUNTERTOP = WS2812_PWM_TOP;
    pwm->LOOP = 0UL;
    pwm->DECODER = (PWM_DECODER_LOAD_Common << PWM_DECODER_LOAD_Pos) |
                   (PWM_DECODER_MODE_RefreshCount << PWM_DECODER_MODE_Pos);

    pwm->SEQ[0].PTR = (uint32_t)(uintptr_t)buf;
    pwm->SEQ[0].CNT = pos;
    pwm->SEQ[0].REFRESH = 0UL;
    pwm->SEQ[0].ENDDELAY = 0UL;
    pwm->SHORTS = 0UL;

    pwm->PSEL.OUT[0] = cfg->psel;
    pwm->PSEL.OUT[1] = PWM_PSEL_OUT_CONNECT_Msk;
    pwm->PSEL.OUT[2] = PWM_PSEL_OUT_CONNECT_Msk;
    pwm->PSEL.OUT[3] = PWM_PSEL_OUT_CONNECT_Msk;

    pwm->ENABLE = PWM_ENABLE_ENABLE_Enabled;
    pwm->EVENTS_SEQEND[0] = 0UL;
    pwm->TASKS_SEQSTART[0] = 1UL;

    uint32_t guard = 200000U;
    while ((pwm->EVENTS_SEQEND[0] == 0UL) && (--guard > 0U)) {
    }
    pwm->EVENTS_SEQEND[0] = 0UL;

    pwm->ENABLE = PWM_ENABLE_ENABLE_Disabled;
    pwm->PSEL.OUT[0] = PWM_PSEL_OUT_CONNECT_Msk;

    k_busy_wait(cfg->reset_delay);
    return 0;
}

static int ws2812_nrf_pwm_update_channels(const struct device *dev,
                                          uint8_t *channels,
                                          size_t num_channels)
{
    ARG_UNUSED(dev);
    ARG_UNUSED(channels);
    ARG_UNUSED(num_channels);
    return -ENOTSUP;
}

static int ws2812_nrf_pwm_init(const struct device *dev)
{
    const struct ws2812_nrf_pwm_cfg *cfg = dev->config;

    if (!gpio_is_ready_dt(&cfg->in_gpio)) {
        return -ENODEV;
    }

    int rc = gpio_pin_configure_dt(&cfg->in_gpio, GPIO_OUTPUT_LOW | NRF_GPIO_DRIVE_H0H1);
    nrf_gpio_pin_clear(cfg->psel);
    nrf_gpio_cfg(cfg->psel,
                 NRF_GPIO_PIN_DIR_OUTPUT,
                 NRF_GPIO_PIN_INPUT_DISCONNECT,
                 NRF_GPIO_PIN_NOPULL,
                 NRF_GPIO_PIN_H0H1,
                 NRF_GPIO_PIN_NOSENSE);
    return rc;
}

static const struct led_strip_driver_api ws2812_nrf_pwm_api = {
    .update_rgb = ws2812_nrf_pwm_update_rgb,
    .update_channels = ws2812_nrf_pwm_update_channels,
};

#define WS2812_PWM_NUM_PIXELS(idx) DT_INST_PROP(idx, chain_length)
#define WS2812_PWM_NUM_COLORS(idx) DT_INST_PROP_LEN(idx, color_mapping)
#define WS2812_PWM_BUF_WORDS(idx) \
    ((WS2812_PWM_NUM_PIXELS(idx) * WS2812_PWM_NUM_COLORS(idx) * 8U) + WS2812_TAIL_LEN)

#define WS2812_NRF_PWM_DEVICE(idx)                                                   \
    static uint16_t ws2812_pwm_##idx##_buf[WS2812_PWM_BUF_WORDS(idx)] __aligned(4);  \
    static const uint8_t ws2812_pwm_##idx##_color_mapping[] =                        \
        DT_INST_PROP(idx, color_mapping);                                            \
    static const struct ws2812_nrf_pwm_cfg ws2812_pwm_##idx##_cfg = {                \
        .in_gpio = GPIO_DT_SPEC_INST_GET(idx, in_gpios),                             \
        .psel = NRF_DT_GPIOS_TO_PSEL(DT_DRV_INST(idx), in_gpios),                    \
        .pwm_buf = ws2812_pwm_##idx##_buf,                                           \
        .num_pixels = WS2812_PWM_NUM_PIXELS(idx),                                    \
        .num_colors = WS2812_PWM_NUM_COLORS(idx),                                    \
        .color_mapping = ws2812_pwm_##idx##_color_mapping,                           \
        .reset_delay = DT_INST_PROP(idx, reset_delay),                               \
    };                                                                               \
    DEVICE_DT_INST_DEFINE(idx,                                                       \
                          ws2812_nrf_pwm_init,                                       \
                          NULL,                                                      \
                          NULL,                                                      \
                          &ws2812_pwm_##idx##_cfg,                                   \
                          POST_KERNEL,                                               \
                          CONFIG_LED_STRIP_INIT_PRIORITY,                            \
                          &ws2812_nrf_pwm_api);

DT_INST_FOREACH_STATUS_OKAY(WS2812_NRF_PWM_DEVICE)
