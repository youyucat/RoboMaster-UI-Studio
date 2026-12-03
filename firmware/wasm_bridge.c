#include "rm_ui_runtime.h"

#include <string.h>

#define PREVIEW_EXPORT(name) __attribute__((export_name(name)))
#define PREVIEW_OBJECTS 2048u
#define PREVIEW_SIGNALS 32u
#define PREVIEW_STATES 8192u
#define PREVIEW_STATE_TEXT (2u * RM_UI_GEOMETRY_COUNT)
#define PREVIEW_SCRATCH_BYTES 64u

static rm_ui_runtime_t runtime;
static rm_ui_layout_t layout;
static rm_ui_slot_t slots[PREVIEW_OBJECTS];
static rm_ui_object_t objects[PREVIEW_OBJECTS];
static rm_ui_signal_t signals[PREVIEW_SIGNALS];
static rm_ui_state_t states[PREVIEW_STATES];
static char texts[PREVIEW_STATES][RM_UI_TEXT_BYTES + 1u];
static uint8_t scratch[PREVIEW_SCRATCH_BYTES];
static size_t next_state;

__attribute__((import_module("rmui"), import_name("emit")))
extern int32_t preview_emit(const uint8_t *bytes, size_t length);

void *memcpy(void *restrict destination, const void *restrict source, size_t length)
{
    uint8_t *const to = destination;
    const uint8_t *const from = source;
    for (size_t i = 0; i < length; i++)
        to[i] = from[i];
    return destination;
}

void *memset(void *destination, int byte, size_t length)
{
    uint8_t *const to = destination;
    for (size_t i = 0; i < length; i++)
        to[i] = (uint8_t)byte;
    return destination;
}

int memcmp(const void *left, const void *right, size_t length)
{
    const uint8_t *const a = left;
    const uint8_t *const b = right;
    for (size_t i = 0; i < length; i++)
        if (a[i] != b[i])
            return (int)a[i] - (int)b[i];
    return 0;
}

static rm_ui_tx_result_t submit(void *context, const uint8_t *data, size_t length)
{
    (void)context;
    return (rm_ui_tx_result_t)preview_emit(data, length);
}

PREVIEW_EXPORT("abi")
uint32_t preview_abi(void)
{
    return 1;
}

PREVIEW_EXPORT("scratch")
uint8_t *preview_scratch(void)
{
    return scratch;
}

PREVIEW_EXPORT("prepare")
bool preview_prepare(size_t object_count, size_t signal_count)
{
    if (object_count > PREVIEW_OBJECTS || signal_count > PREVIEW_SIGNALS || runtime.layout)
        return false;
    layout = (rm_ui_layout_t){ objects, object_count, signals, signal_count };
    return true;
}

PREVIEW_EXPORT("define_signal")
bool preview_define_signal(size_t index, float min, float max)
{
    if (index >= layout.signal_count)
        return false;
    signals[index] = (rm_ui_signal_t){ min, max };
    return true;
}

/* Packed configuration holds flags, decimal places and three 4-bit colors. */
PREVIEW_EXPORT("define_object")
bool preview_define_object(size_t index, uint8_t size, uint8_t pad_to, uint16_t signal,
                           rm_ui_effect_t effect, float from, float to, uint32_t config)
{
    if (index >= layout.object_count || index >= PREVIEW_OBJECTS ||
        (size != RM_UI_FIGURE_BYTES && size != RM_UI_OBJECT_BYTES) ||
        (signal != RM_UI_NO_SIGNAL && signal >= layout.signal_count) ||
        (unsigned)effect > RM_UI_STATIC || pad_to > RM_UI_TEXT_BYTES)
        return false;
    rm_ui_object_t *object = &objects[index];
    *object = (rm_ui_object_t){
        .size = size,
        .pad_to = pad_to,
        .writable = (config & 1u) != 0,
        .signal = signal,
        .effect = effect,
        .from = from,
        .to = to,
        .decimals = (uint8_t)((config >> 2) & 3u),
        .colors = {(uint8_t)((config >> 4) & 15u), (uint8_t)((config >> 8) & 15u),
                   (uint8_t)((config >> 12) & 15u)},
        .has_geometry_states = (config & 2u) != 0,
    };
    memcpy(object->base, scratch, size);
    return true;
}

PREVIEW_EXPORT("define_state")
bool preview_define_state(size_t index, int32_t key, uint16_t fields, uint8_t color, bool has_text)
{
    if (index >= layout.object_count || next_state >= PREVIEW_STATES ||
        (color != RM_UI_KEEP_COLOR && color > 8u) || (fields >> RM_UI_GEOMETRY_COUNT))
        return false;
    rm_ui_object_t *const object = &objects[index];
    if (!object->states)
        object->states = &states[next_state];
    if (object->states + object->state_count != &states[next_state])
        return false;
    rm_ui_state_t *const state = &states[next_state];
    *state = (rm_ui_state_t){ .key = key, .fields = fields, .color = color };
    for (size_t i = 0; i < RM_UI_GEOMETRY_COUNT; i++)
        state->geometry[i] = (uint16_t)(scratch[2u * i] | ((unsigned)scratch[2u * i + 1u] << 8));
    if (has_text) {
        memcpy(texts[next_state], scratch + PREVIEW_STATE_TEXT, RM_UI_TEXT_BYTES);
        texts[next_state][RM_UI_TEXT_BYTES] = '\0';
        state->text = texts[next_state];
    }
    next_state++;
    object->state_count++;
    return true;
}

PREVIEW_EXPORT("start")
bool preview_start(void)
{
    const rm_ui_port_t port = { .raw = submit };
    return rm_ui_runtime_init(&runtime, &layout, slots, PREVIEW_OBJECTS, port);
}

PREVIEW_EXPORT("connect")
bool preview_connect(uint16_t robot_id, bool client_cleared)
{
    return rm_ui_runtime_connect(&runtime, robot_id, client_cleared);
}

PREVIEW_EXPORT("set_signal")
bool preview_set_signal(size_t index, float value)
{
    return rm_ui_runtime_set_signal(&runtime, index, value);
}

PREVIEW_EXPORT("step")
rm_ui_step_result_t preview_step(uint32_t now_ms)
{
    return rm_ui_runtime_step(&runtime, now_ms);
}

