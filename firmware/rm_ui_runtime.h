#ifndef RM_UI_RUNTIME_H
#define RM_UI_RUNTIME_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define RM_UI_FIGURE_BYTES 15u
#define RM_UI_TEXT_BYTES 30u
#define RM_UI_OBJECT_BYTES (RM_UI_FIGURE_BYTES + RM_UI_TEXT_BYTES)
#define RM_UI_RAW_FRAME_BYTES 120u
#define RM_UI_INTERVAL_MS 34u
#define RM_UI_REFRESH_MS 300u
#define RM_UI_MAX_BATCH 7u
#define RM_UI_NO_SIGNAL UINT16_MAX
#define RM_UI_KEEP_COLOR UINT8_MAX

typedef enum {
    RM_UI_X, RM_UI_Y, RM_UI_X2, RM_UI_Y2, RM_UI_RADIUS, RM_UI_RX, RM_UI_RY,
    RM_UI_A0, RM_UI_A1, RM_UI_WIDTH, RM_UI_FONT, RM_UI_GEOMETRY_COUNT,
    RM_UI_TEXT = RM_UI_GEOMETRY_COUNT, RM_UI_STATE, RM_UI_COLOR, RM_UI_STATIC,
} rm_ui_effect_t;

typedef struct {
    int32_t key;
    uint16_t fields;
    uint16_t geometry[RM_UI_GEOMETRY_COUNT];
    uint8_t color;
    const char *text;
} rm_ui_state_t;

typedef struct {
    float min;
    float max;
} rm_ui_signal_t;

typedef struct {
    uint8_t size;
    uint8_t pad_to;
    bool writable;
    uint8_t base[RM_UI_OBJECT_BYTES];
    uint16_t signal;
    rm_ui_effect_t effect;
    float from;
    float to;
    uint8_t decimals;
    uint8_t colors[3];
    const rm_ui_state_t *states;
    size_t state_count;
    bool has_geometry_states;
} rm_ui_object_t;

typedef struct {
    const rm_ui_object_t *objects;
    size_t object_count;
    const rm_ui_signal_t *signals;
    size_t signal_count;
} rm_ui_layout_t;

typedef enum {
    RM_UI_TX_ACCEPTED,
    RM_UI_TX_BUSY,
    RM_UI_TX_ERROR,
} rm_ui_tx_result_t;

/* Copy bytes before returning ACCEPTED. BUSY or ERROR leaves the packet pending. */
typedef rm_ui_tx_result_t (*rm_ui_payload_fn)(void *context, uint16_t content_id,
                                              const uint8_t *data, size_t size);
typedef rm_ui_tx_result_t (*rm_ui_raw_fn)(void *context, const uint8_t *data, size_t size);

typedef struct {
    void *context;
    rm_ui_payload_fn payload;
    rm_ui_raw_fn raw;
} rm_ui_port_t;

typedef enum {
    RM_UI_STEP_IDLE,
    RM_UI_STEP_SENT,
    RM_UI_STEP_BUSY,
    RM_UI_STEP_ERROR,
} rm_ui_step_result_t;

typedef struct {
    uint8_t desired[RM_UI_OBJECT_BYTES];
    uint8_t accepted[RM_UI_OBJECT_BYTES];
    bool shown;
    bool synced;
} rm_ui_slot_t;

typedef struct {
    const rm_ui_layout_t *layout;
    rm_ui_slot_t *slots;
    rm_ui_port_t port;
    size_t figure_cursor;
    size_t text_cursor;
    size_t refresh_cursor;
    size_t replace_indices[RM_UI_MAX_BATCH];
    size_t replace_count;
    uint32_t last_attempt;
    uint32_t last_refresh;
    uint16_t robot_id;
    uint8_t seq;
    bool attempted;
    bool refresh_started;
    bool online;
    bool prefer_text;
} rm_ui_runtime_t;

/* One task owns a runtime, its caller-provided slots and all calls below. */
bool rm_ui_runtime_init(rm_ui_runtime_t *ui, const rm_ui_layout_t *layout,
                        rm_ui_slot_t *slots, size_t slot_count, rm_ui_port_t port);
/* Pass client_cleared=true when the destination is known to be empty. */
bool rm_ui_runtime_connect(rm_ui_runtime_t *ui, uint16_t robot_id, bool client_cleared);
void rm_ui_runtime_disconnect(rm_ui_runtime_t *ui);
/* Signals can be set while disconnected and are retained across reconnect. */
bool rm_ui_runtime_set_signal(rm_ui_runtime_t *ui, size_t signal, float value);
bool rm_ui_runtime_set_value(rm_ui_runtime_t *ui, size_t object, float value);
bool rm_ui_runtime_set_text(rm_ui_runtime_t *ui, size_t object, const char *text);
/* now_ms is a monotonic clock modulo 2^32. At most one packet is attempted. */
rm_ui_step_result_t rm_ui_runtime_step(rm_ui_runtime_t *ui, uint32_t now_ms);

#ifdef __cplusplus
}
#endif
#endif

