import { div } from "gpui-kit";
import { settings } from "herdr";

// Shared by the tab strips. Herdr resolves relative imports within each mod.
export class TabDrag {
  constructor(scroll, gap, fixedWidth = 0) {
    this.scroll = scroll;
    this.gap = gap;
    this.fixedWidth = fixedWidth;
    this.ids = [];
    this.widths = new Map();
  }

  sync(scope, ids) {
    if (this.scope === scope && ids.length === this.ids.length &&
        ids.every((id, index) => id === this.ids[index])) return;
    this.scope = scope;
    this.ids = ids;
    this.reset();
    for (const id of this.widths.keys()) {
      if (!ids.includes(id)) this.widths.delete(id);
    }
  }

  reset() {
    this.press = null;
    this.marker = null;
  }

  tab(element, id, onDoubleClick) {
    return element.when(this.press, el => el.cursor_grabbing())
      .when(!this.press, el => el.cursor_pointer())
      .on_mouse_down("left", (event, cx) => {
        cx.stop_propagation();
        this.reset();
        if (onDoubleClick && event.click_count === 2) {
          onDoubleClick();
        } else {
          this.press = { id, start: event.position, dragging: false };
        }
        cx.notify();
      });
  }

  observe(row, select, move) {
    return row.when(this.press, el => el.cursor_grabbing())
      .on_window_mouse_move((event, cx) => {
        const press = this.press;
        if (!press) return;
        if (event.pressed_button !== "left") {
          this.reset();
          cx.notify();
          return;
        }
        const distance = Math.hypot(event.position.x - press.start.x, event.position.y - press.start.y);
        if (!press.dragging && distance < 4 * settings().zoom) return;
        press.dragging = true;
        press.pointer = event;
        this.updateMarker(this.hit(event), cx);
        this.queueScroll(press, cx);
      })
      .on_window_mouse_up("left", (event, cx) => {
        const press = this.press;
        if (!press) return;
        const hit = this.hit(event);
        this.reset();
        cx.notify();
        if (!hit) return;
        if (!press.dragging) {
          if (hit.tab === press.id) select(press.id);
          return;
        }
        const index = this.destination(press.id, hit.slot);
        if (index !== this.ids.indexOf(press.id)) move(press.id, index, this.ids);
      });
  }

  destination(id, slot) {
    const from = this.ids.indexOf(id);
    return slot > from ? slot - 1 : slot;
  }

  hit(event) {
    const bounds = event.bounds;
    const zoom = settings().zoom;
    if (!bounds || !this.ids.length) return null;
    const local = (event.position.x - bounds.x) / zoom;
    const y = event.position.y - bounds.y;
    const width = bounds.width / zoom;
    if (local < 0 || local >= width || y < 0 || y >= bounds.height) return null;
    const left = this.scroll.offset().x;
    const x = left + local;
    let start = 0, slot = 0, boundary = 0, tab;
    let before = -1, after = -1;
    for (const [index, id] of this.ids.entries()) {
      const tabWidth = this.fixedWidth || this.widths.get(id);
      if (!tabWidth) return null;
      const end = start + tabWidth;
      if (x >= start && x < end) tab = id;
      if (x >= start + tabWidth / 2) {
        slot = index + 1;
        boundary = end + (slot < this.ids.length ? this.gap / 2 : 0);
      }
      if (start < left - 1) before = index;
      if (after < 0 && end > left + width + 1) after = index;
      start = end + this.gap;
    }
    const edge = Math.min(16, width / 4);
    const scrollTo = local < edge ? before : local >= width - edge ? after : -1;
    return { tab, slot, x: Math.min(Math.max(0, width - 2), Math.max(0, boundary - left - 1)), scrollTo };
  }

  updateMarker(hit, cx) {
    const marker = hit && this.destination(this.press.id, hit.slot) !== this.ids.indexOf(this.press.id) ? hit.x : null;
    if (this.marker === marker) return;
    this.marker = marker;
    cx.notify();
  }

  queueScroll(press, cx) {
    if (press.scrolling || (this.hit(press.pointer)?.scrollTo ?? -1) < 0) return;
    press.scrolling = true;
    cx.timer.after(140, next => {
      if (this.press !== press) return;
      press.scrolling = false;
      const hit = this.hit(press.pointer);
      this.updateMarker(hit, next);
      if (!hit || hit.scrollTo < 0) return;
      this.scroll.scroll_to_item(hit.scrollTo);
      next.notify();
      this.queueScroll(press, next);
    });
  }

  indicator(accent) {
    if (this.marker == null) return null;
    return div().absolute().left(this.marker).top(8).w(2).h(26).rounded(1).bg(accent);
  }
}
