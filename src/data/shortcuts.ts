/**
 * Phím tắt của ứng dụng — định nghĩa một chỗ, người dùng sửa được trong Cài đặt.
 *
 * `default` là tổ hợp mặc định, viết theo kiểu "Ctrl+Shift+Z". Phím đơn viết
 * thường ("e"). So khớp do `matches()` làm, không phụ thuộc layout bàn phím.
 */

type ShortcutAction = {
  id: string;
  label: string;
  group: string;
  default: string;
};

export const SHORTCUT_ACTIONS: ShortcutAction[] = [
  { id: "tool.move", label: "Di chuyển", group: "Công cụ", default: "v" },
  { id: "tool.select", label: "Vùng chọn", group: "Công cụ", default: "m" },
  { id: "tool.brush", label: "Cọ vẽ", group: "Công cụ", default: "b" },
  { id: "tool.clone", label: "Cọ sao chép", group: "Công cụ", default: "s" },
  { id: "tool.erase", label: "Cọ xoá AI", group: "Công cụ", default: "e" },
  { id: "tool.wand", label: "Đũa thần AI", group: "Công cụ", default: "w" },
  { id: "tool.line", label: "Đường & cong", group: "Công cụ", default: "u" },
  { id: "tool.gradient", label: "Chuyển sắc", group: "Công cụ", default: "g" },
  { id: "tool.text", label: "Chữ", group: "Công cụ", default: "t" },
  { id: "tool.bubble", label: "Bong bóng", group: "Công cụ", default: "n" },
  { id: "tool.sfx", label: "Hiệu ứng SFX", group: "Công cụ", default: "Shift+S" },
  { id: "tool.image", label: "Chèn ảnh", group: "Công cụ", default: "p" },
  { id: "tool.eyedropper", label: "Hút màu", group: "Công cụ", default: "i" },
  { id: "sel.mode.rect", label: "Vùng chọn: chữ nhật", group: "Vùng chọn", default: "1" },
  { id: "sel.mode.ellipse", label: "Vùng chọn: elip", group: "Vùng chọn", default: "2" },
  { id: "sel.mode.polygon", label: "Vùng chọn: đa giác", group: "Vùng chọn", default: "3" },
  { id: "sel.mode.lasso", label: "Đa giác (Lasso)", group: "Vùng chọn", default: "l" },
  { id: "sel.mode.smart", label: "Vùng chọn: bút thông minh", group: "Vùng chọn", default: "4" },
  { id: "sel.closePolygon", label: "Khép đa giác", group: "Vùng chọn", default: "Enter" },
  { id: "sel.captureText", label: "Đưa chữ đã quét vào khối chữ", group: "Xử lý", default: "Ctrl+Enter" },
  { id: "sel.erase", label: "Xoá vùng chọn bằng LaMa", group: "Xử lý", default: "Delete" },
  { id: "edit.deleteText", label: "Xoá khối chữ đang chọn", group: "Xử lý", default: "Delete" },
  { id: "sel.clear", label: "Bỏ vùng chọn", group: "Xử lý", default: "Escape" },
  { id: "edit.undo", label: "Hoàn tác một bước", group: "Xử lý", default: "Ctrl+Z" },
  { id: "edit.undo5", label: "Hoàn tác 5 bước", group: "Xử lý", default: "Ctrl+Shift+Z" },
  { id: "edit.reset", label: "Trả trang về ảnh gốc", group: "Xử lý", default: "Ctrl+Shift+R" },
  { id: "edit.scan", label: "Quét chữ dưới con trỏ (bút thông minh)", group: "Xử lý", default: "Ctrl+Shift+S" },
  { id: "page.next", label: "Trang sau", group: "Trang", default: "ArrowRight" },
  { id: "page.prev", label: "Trang trước", group: "Trang", default: "ArrowLeft" },
  { id: "zoom.fit", label: "Vừa khung", group: "Xem", default: "Ctrl+0" },
  { id: "zoom.in", label: "Phóng to", group: "Xem", default: "Ctrl+=" },
  { id: "zoom.out", label: "Thu nhỏ", group: "Xem", default: "Ctrl+-" },
  { id: "view.focus", label: "Ẩn/hiện bảng (tập trung)", group: "Xem", default: "Tab" },
  { id: "view.panels", label: "Ẩn/hiện tất cả bảng", group: "Xem", default: "Shift+Tab" },
  { id: "view.pan", label: "Giữ để kéo trang", group: "Xem", default: "Space" },
  { id: "view.fullscreen", label: "Toàn màn hình", group: "Xem", default: "F11" },
];

export function defaultShortcuts(): Record<string, string> {
  return Object.fromEntries(SHORTCUT_ACTIONS.map((a) => [a.id, a.default]));
}

const STORAGE_KEY = "mavik.shortcuts.v1";

export function loadShortcuts(): Record<string, string> {
  const base = defaultShortcuts();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const saved = JSON.parse(raw) as Record<string, unknown> | null;
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return base;
    for (const id of Object.keys(base)) {
      const v = saved[id];
      if (typeof v === "string" && v.trim()) base[id] = v;
    }
    if (saved["tool.clone"] === "k" && saved["tool.sfx"] === "s") {
      base["tool.clone"] = "s";
      base["tool.sfx"] = "Shift+S";
    }
    if (!saved["sel.mode.lasso"] && typeof saved["tool.line"] === "string") {
      if (saved["tool.line"] === "l") base["tool.line"] = "u";
      else if (saved["tool.line"].toLowerCase() === "l") base["sel.mode.lasso"] = "3";
    }
  } catch {
    /* dữ liệu hỏng thì quay về mặc định */
  }
  return base;
}

export function saveShortcuts(map: Record<string, string>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* chế độ riêng tư: bỏ qua */
  }
}

/** Tổ hợp từ sự kiện bàn phím → chuỗi cấu hình. Trả `null` nếu chỉ bấm phím bổ trợ. */
export function bindingFrom(e: KeyboardEvent): string | null {
  const k = e.key;
  if (["Control", "Shift", "Alt", "Meta", "CapsLock", "Dead", "Unidentified"].includes(k)) {
    return null;
  }
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push("Ctrl");
  if (e.shiftKey) parts.push("Shift");
  if (e.altKey) parts.push("Alt");
  let key = k;
  if (key === " ") key = "Space";
  else if (key === "=" || key === "+") key = "=";
  else if (key === "-" || key === "_") key = "-";
  else if (key.length === 1) key = key.toUpperCase();
  parts.push(key);
  return parts.join("+");
}

/** Sự kiện bàn phím có khớp tổ hợp đã cấu hình không. */
export function matches(e: KeyboardEvent, binding: string): boolean {
  if (!binding) return false;
  const parts = binding.split("+").map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return false;
  const key = parts[parts.length - 1].toLowerCase();
  const mods = parts.slice(0, -1).map((p) => p.toLowerCase());
  const wantCtrl = mods.includes("ctrl");
  const wantShift = mods.includes("shift");
  const wantAlt = mods.includes("alt");

  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl !== wantCtrl) return false;
  if (e.shiftKey !== wantShift) return false;
  if (e.altKey !== wantAlt) return false;

  const k = e.key.toLowerCase();
  switch (key) {
    case "delete":
      return k === "delete" || k === "backspace";
    case "space":
      return k === " ";
    case "escape":
      return k === "escape";
    case "tab":
      return k === "tab";
    default:
      return k === key;
  }
}
