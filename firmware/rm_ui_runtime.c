#include "rm_ui_runtime.h"

#include <math.h>
#include <string.h>

#define RM_UI_MAX_PAYLOAD (RM_UI_MAX_BATCH * RM_UI_FIGURE_BYTES)
#define RM_UI_ADD 1u
#define RM_UI_DELETE 3u
#define RM_UI_TYPE_FLOAT 5u
#define RM_UI_TYPE_INT 6u
#define RM_UI_CONTENT_TEXT 0x0110u

static void put_u16(uint8_t *data, uint16_t value)
{
    data[0] = (uint8_t)value;
    data[1] = (uint8_t)(value >> 8);
}

static void put_bits(uint8_t *data, unsigned start, unsigned count, uint32_t value)
{
    for (unsigned i = 0; i < count; i++) {
        const unsigned bit = start + i;
        const uint8_t mask = (uint8_t)(1u << (bit % 8u));
        data[bit / 8u] &= (uint8_t)~mask;
        if ((value >> i) & 1u)
            data[bit / 8u] |= mask;
    }
}

static uint8_t figure_type(const uint8_t *bytes)
{
    return (bytes[3] >> 3) & 7u;
}

static int32_t round_value(float value)
{
    if (value >= 2147483648.0f)
        return INT32_MAX;
    if (value <= -2147483648.0f)
        return INT32_MIN;
    const int32_t whole = (int32_t)value;
    const float remainder = value - (float)whole;
    return whole + (remainder >= 0.5f) - (remainder < -0.5f);
}

static void set_number(uint8_t *data, int32_t number)
{
    const uint32_t encoded = (uint32_t)number;
    for (unsigned i = 0; i < 4u; i++)
        data[11u + i] = (uint8_t)(encoded >> (8u * i));
}

static void set_color(uint8_t *data, uint8_t color)
{
    put_bits(data, 34, 4, color);
}

static void set_text(uint8_t *data, const char *text, unsigned width)
{
    unsigned limit = width ? width : RM_UI_TEXT_BYTES;
    if (limit > RM_UI_TEXT_BYTES)
        limit = RM_UI_TEXT_BYTES;
    unsigned length = 0;
    memset(data + RM_UI_FIGURE_BYTES, 0, RM_UI_TEXT_BYTES);
    while (length < limit && text[length]) {
        const unsigned char byte = (unsigned char)text[length];
        data[RM_UI_FIGURE_BYTES + length] = byte >= 32u && byte <= 126u ? byte : '?';
        length++;
    }
    if (width) {
        memset(data + RM_UI_FIGURE_BYTES + length, ' ', limit - length);
        length = limit;
    }
    put_bits(data, 47, 9, length);
}

static void set_fixed_text(uint8_t *data, float value, unsigned decimals, unsigned width)
{
    const unsigned scales[] = {1, 10, 100, 1000};
    if (decimals > 3)
        decimals = 3;
    const unsigned scale = scales[decimals];
    const float scaled = value * (float)scale;
    const int32_t number = scaled <= -2147483648.0f ? INT32_MIN :
                           scaled < 0 ? -round_value(-scaled) : round_value(scaled);
    const uint32_t magnitude = number < 0 ? 0u - (uint32_t)number : (uint32_t)number;
    uint32_t integer = magnitude / scale;
    char buffer[16], digits[10];
    unsigned length = 0, count = 0;
    if (value < 0)
        buffer[length++] = '-';
    do {
        digits[count++] = (char)('0' + integer % 10u);
        integer /= 10u;
    } while (integer);
    while (count)
        buffer[length++] = digits[--count];
    if (decimals) {
        buffer[length++] = '.';
        for (unsigned divisor = scale / 10u; divisor; divisor /= 10u)
            buffer[length++] = (char)('0' + (magnitude / divisor) % 10u);
    }
    buffer[length] = '\0';
    set_text(data, buffer, width);
}

static void set_geometry(uint8_t *data, rm_ui_effect_t effect, int32_t value)
{
    static const uint8_t offsets[] = {66, 77, 98, 109, 88, 98, 109, 38, 47, 56, 38};
    static const uint8_t sizes[] = {11, 11, 11, 11, 10, 11, 11, 9, 9, 10, 9};
    const int32_t maximum = (1 << sizes[effect]) - 1;
    if (effect == RM_UI_A0 || effect == RM_UI_A1) {
        value %= 360;
        if (value < 0)
            value += 360;
    } else {
        const int32_t minimum = (effect == RM_UI_WIDTH || effect == RM_UI_FONT) ? 1 : 0;
        if (value < minimum)
            value = minimum;
        if (value > maximum)
            value = maximum;
    }
    put_bits(data, offsets[effect], sizes[effect], (uint32_t)value);
}

static const rm_ui_state_t *find_state(const rm_ui_object_t *object, int32_t key)
{
    for (size_t i = 0; i < object->state_count; i++) {
        if (object->states[i].key == key)
            return &object->states[i];
    }
    return NULL;
}

static void apply_signal(const rm_ui_object_t *object, uint8_t *data, float ratio, float value)
{
    memcpy(data, object->base, object->size);
    if (object->effect < RM_UI_GEOMETRY_COUNT) {
        const float mapped = object->from + ratio * (object->to - object->from);
        set_geometry(data, object->effect, round_value(mapped));
        return;
    }
    const rm_ui_state_t *state = find_state(object, round_value(value));
    const uint8_t fallback_color = object->colors[ratio < 1.0f / 3.0f ? 0 : ratio < 2.0f / 3.0f ? 1 : 2];
    if (object->effect == RM_UI_COLOR) {
        set_color(data, state && state->color != RM_UI_KEEP_COLOR ? state->color : fallback_color);
    } else if (object->effect == RM_UI_STATE) {
        if (state) {
            for (unsigned i = 0; i < RM_UI_GEOMETRY_COUNT; i++) {
                if (state->fields & (1u << i))
                    set_geometry(data, (rm_ui_effect_t)i, state->geometry[i]);
            }
            if (state->text && object->size == RM_UI_OBJECT_BYTES)
                set_text(data, state->text, object->pad_to);
        }
        if (state && state->color != RM_UI_KEEP_COLOR)
            set_color(data, state->color);
        else if (object->size == RM_UI_FIGURE_BYTES && !object->has_geometry_states)
            set_color(data, fallback_color);
    } else if (object->effect == RM_UI_TEXT) {
        if (state && state->text) {
            if (object->size == RM_UI_OBJECT_BYTES)
                set_text(data, state->text, object->pad_to);
            if (state->color != RM_UI_KEEP_COLOR)
                set_color(data, state->color);
        } else if (object->size == RM_UI_OBJECT_BYTES) {
            set_fixed_text(data, value, object->decimals, object->pad_to);
        } else if (figure_type(data) == RM_UI_TYPE_FLOAT) {
            set_number(data, round_value(value * 1000.0f));
        } else {
            set_number(data, round_value(value));
        }
    }
}

bool rm_ui_runtime_init(rm_ui_runtime_t *ui, const rm_ui_layout_t *layout,
                        rm_ui_slot_t *slots, size_t slot_count, rm_ui_port_t port)
{
    if (!ui || !layout || (!!port.payload == !!port.raw) ||
        layout->object_count > slot_count || (layout->object_count && (!slots || !layout->objects)) ||
        (layout->signal_count && !layout->signals))
        return false;
    for (size_t i = 0; i < layout->object_count; i++) {
        const rm_ui_object_t *object = &layout->objects[i];
        if (object->size != RM_UI_FIGURE_BYTES && object->size != RM_UI_OBJECT_BYTES)
            return false;
        if (object->signal != RM_UI_NO_SIGNAL && object->signal >= layout->signal_count)
            return false;
    }
    *ui = (rm_ui_runtime_t){ .layout = layout, .slots = slots, .port = port };
    for (size_t i = 0; i < layout->object_count; i++) {
        slots[i] = (rm_ui_slot_t){0};
        memcpy(slots[i].desired, layout->objects[i].base, layout->objects[i].size);
    }
    return true;
}

bool rm_ui_runtime_connect(rm_ui_runtime_t *ui, uint16_t robot_id, bool client_cleared)
{
    if (!ui || !ui->layout || robot_id == 0 || robot_id > UINT16_MAX - 0x0100u)
        return false;
    ui->online = true;
    ui->robot_id = robot_id;
    ui->figure_cursor = 0;
    ui->text_cursor = 0;
    ui->refresh_cursor = 0;
    ui->refresh_started = false;
    ui->replace_count = 0;
    ui->prefer_text = false;
    for (size_t i = 0; i < ui->layout->object_count; i++) {
        ui->slots[i].shown = !client_cleared;
        ui->slots[i].synced = false;
    }
    return true;
}

void rm_ui_runtime_disconnect(rm_ui_runtime_t *ui)
{
    if (ui)
        ui->online = false;
}

bool rm_ui_runtime_set_signal(rm_ui_runtime_t *ui, size_t signal, float value)
{
    if (!ui || !ui->layout || signal >= ui->layout->signal_count || !isfinite(value))
        return false;
    const rm_ui_signal_t *limits = &ui->layout->signals[signal];
    float ratio = limits->max == limits->min ? 0.0f :
                  (value - limits->min) / (limits->max - limits->min);
    if (ratio < 0)
        ratio = 0;
    if (ratio > 1)
        ratio = 1;
    for (size_t i = 0; i < ui->layout->object_count; i++) {
        const rm_ui_object_t *object = &ui->layout->objects[i];
        if (object->signal == signal)
            apply_signal(object, ui->slots[i].desired, ratio, value);
    }
    return true;
}

bool rm_ui_runtime_set_value(rm_ui_runtime_t *ui, size_t object, float value)
{
    if (!ui || !ui->layout || object >= ui->layout->object_count || !isfinite(value))
        return false;
    if (!ui->layout->objects[object].writable)
        return false;
    uint8_t *desired = ui->slots[object].desired;
    switch (figure_type(desired)) {
    case RM_UI_TYPE_FLOAT:
        set_number(desired, round_value(value * 1000.0f));
        return true;
    case RM_UI_TYPE_INT:
        set_number(desired, round_value(value));
        return true;
    default:
        return false;
    }
}

bool rm_ui_runtime_set_text(rm_ui_runtime_t *ui, size_t object, const char *text)
{
    if (!ui || !ui->layout || object >= ui->layout->object_count || !text)
        return false;
    const rm_ui_object_t *definition = &ui->layout->objects[object];
    if (!definition->writable || definition->size != RM_UI_OBJECT_BYTES)
        return false;
    set_text(ui->slots[object].desired, text, definition->pad_to);
    return true;
}

static uint8_t crc8(const uint8_t *data, size_t size)
{
    uint8_t crc = 0xffu;
    for (size_t i = 0; i < size; i++) {
        crc ^= data[i];
        for (unsigned bit = 0; bit < 8u; bit++)
            crc = (uint8_t)((crc >> 1) ^ ((crc & 1u) ? 0x8cu : 0u));
    }
    return crc;
}

static uint16_t crc16(const uint8_t *data, size_t size)
{
    uint16_t crc = 0xffffu;
    for (size_t i = 0; i < size; i++) {
        crc ^= data[i];
        for (unsigned bit = 0; bit < 8u; bit++)
            crc = (uint16_t)((crc >> 1) ^ ((crc & 1u) ? 0x8408u : 0u));
    }
    return crc;
}

static rm_ui_tx_result_t transmit(rm_ui_runtime_t *ui, uint16_t content_id,
                                  const uint8_t *payload, size_t size)
{
    if (ui->port.payload)
        return ui->port.payload(ui->port.context, content_id, payload, size);
    uint8_t frame[RM_UI_RAW_FRAME_BYTES];
    frame[0] = 0xa5u;
    put_u16(frame + 1, (uint16_t)(6u + size));
    frame[3] = ui->seq;
    frame[4] = crc8(frame, 4);
    put_u16(frame + 5, 0x0301u);
    put_u16(frame + 7, content_id);
    put_u16(frame + 9, ui->robot_id);
    put_u16(frame + 11, (uint16_t)(ui->robot_id + 0x0100u));
    memcpy(frame + 13, payload, size);
    put_u16(frame + 13 + size, crc16(frame, 13 + size));
    const rm_ui_tx_result_t result = ui->port.raw(ui->port.context, frame, 15 + size);
    if (result == RM_UI_TX_ACCEPTED)
        ui->seq++;
    return result;
}

static uint8_t pending(const rm_ui_slot_t *slot, size_t size)
{
    if (!slot->shown)
        return RM_UI_ADD;
    if (!slot->synced || memcmp(slot->accepted, slot->desired, size) != 0)
        return RM_UI_DELETE;
    return 0;
}

static size_t collect(const rm_ui_runtime_t *ui, bool text, size_t selected[RM_UI_MAX_BATCH])
{
    const size_t total = ui->layout->object_count;
    size_t index = text ? ui->text_cursor : ui->figure_cursor;
    const size_t size = text ? RM_UI_OBJECT_BYTES : RM_UI_FIGURE_BYTES;
    const size_t limit = text ? 1u : RM_UI_MAX_BATCH;
    size_t count = 0;
    uint8_t operation = 0;
    for (size_t scanned = 0; scanned < total && count < limit; scanned++) {
        if (ui->layout->objects[index].size == size) {
            const uint8_t next = pending(&ui->slots[index], size);
            if (next && (!operation || operation == next)) {
                selected[count++] = index;
                operation = next;
            }
        }
        if (++index == total)
            index = 0;
    }
    return count;
}

static size_t collect_refresh(const rm_ui_layout_t *layout, size_t index, size_t selected[RM_UI_MAX_BATCH])
{
    selected[0] = index;
    if (layout->objects[index].size == RM_UI_OBJECT_BYTES)
        return 1;

    size_t count = 1;
    while (count < RM_UI_MAX_BATCH && count < layout->object_count) {
        if (++index == layout->object_count)
            index = 0;
        if (layout->objects[index].size != RM_UI_FIGURE_BYTES)
            break;
        selected[count++] = index;
    }
    return count;
}

rm_ui_step_result_t rm_ui_runtime_step(rm_ui_runtime_t *ui, uint32_t now_ms)
{
    if (!ui || !ui->online)
        return RM_UI_STEP_IDLE;
    if (!ui->refresh_started) {
        ui->last_refresh = now_ms;
        ui->refresh_started = true;
    }
    if (ui->attempted && (uint32_t)(now_ms - ui->last_attempt) < RM_UI_INTERVAL_MS)
        return RM_UI_STEP_IDLE;

    size_t selected[RM_UI_MAX_BATCH];
    bool text;
    size_t count;
    const bool replacing = ui->replace_count != 0;
    const bool refreshing = !replacing && ui->layout->object_count &&
        (uint32_t)(now_ms - ui->last_refresh) >= RM_UI_REFRESH_MS;
    if (replacing) {
        count = ui->replace_count;
        memcpy(selected, ui->replace_indices, count * sizeof(*selected));
        text = ui->layout->objects[selected[0]].size == RM_UI_OBJECT_BYTES;
    } else if (refreshing) {
        count = collect_refresh(ui->layout, ui->refresh_cursor, selected);
        text = ui->layout->objects[selected[0]].size == RM_UI_OBJECT_BYTES;
    } else {
        text = ui->prefer_text;
        count = collect(ui, text, selected);
        if (!count) {
            text = !text;
            count = collect(ui, text, selected);
        }
    }
    if (!count)
        return RM_UI_STEP_IDLE;

    if (count == 6u)
        count = 5u;
    else if (count == 3u || count == 4u)
        count = 2u;
    const size_t size = text ? RM_UI_OBJECT_BYTES : RM_UI_FIGURE_BYTES;
    const uint16_t content_id = text ? RM_UI_CONTENT_TEXT :
        count == 7u ? 0x0104u : count == 5u ? 0x0103u : count == 2u ? 0x0102u : 0x0101u;
    uint8_t payload[RM_UI_MAX_PAYLOAD];
    for (size_t i = 0; i < count; i++) {
        const rm_ui_slot_t *slot = &ui->slots[selected[i]];
        const uint8_t operation = refreshing ? RM_UI_ADD : pending(slot, size);
        uint8_t *packet_object = payload + i * size;
        memcpy(packet_object, operation == RM_UI_DELETE && slot->synced ? slot->accepted : slot->desired, size);
        packet_object[3] = (uint8_t)((packet_object[3] & 0xf8u) | operation);
    }

    ui->attempted = true;
    ui->last_attempt = now_ms;
    const rm_ui_tx_result_t result = transmit(ui, content_id, payload, size * count);
    if (result != RM_UI_TX_ACCEPTED)
        return result == RM_UI_TX_BUSY ? RM_UI_STEP_BUSY : RM_UI_STEP_ERROR;

    for (size_t i = 0; i < count; i++) {
        rm_ui_slot_t *slot = &ui->slots[selected[i]];
        /* A client may ignore ADD for an existing name. Keep its dirty state. */
        if (refreshing && slot->shown)
            continue;
        slot->shown = (payload[i * size + 3] & 7u) == RM_UI_ADD;
        slot->synced = slot->shown;
        if (slot->shown)
            memcpy(slot->accepted, slot->desired, size);
    }
    if (replacing) {
        ui->replace_count = 0;
        return RM_UI_STEP_SENT;
    }
    const size_t next = (selected[count - 1u] + 1u) % ui->layout->object_count;
    if (refreshing) {
        ui->refresh_cursor = next;
        ui->last_refresh = now_ms;
        return RM_UI_STEP_SENT;
    }
    if ((payload[3] & 7u) == RM_UI_DELETE) {
        /* Restore the removed objects on the next available transmission. */
        memcpy(ui->replace_indices, selected, count * sizeof(*selected));
        ui->replace_count = count;
    }
    if (text)
        ui->text_cursor = next;
    else
        ui->figure_cursor = next;
    ui->prefer_text = !text;
    return RM_UI_STEP_SENT;
}
