/**
 * Hành vi "phần mềm desktop" — chặn những thứ làm app lộ ra là webview.
 *
 * Trong Tauri, chuột phải mặc định mở menu của trình duyệt ("Tải lại", "Lưu ảnh
 * thành…", "Kiểm tra phần tử") và kéo chuột bôi đen được cả giao diện. Người
 * dùng nhận ra ngay đó là trang web. Ở đây:
 *
 *  - Chặn menu chuột phải, trừ ô nhập liệu (nơi cần Dán / Chọn tất cả).
 *  - Chặn bôi đen và kéo ảnh ngoài ô nhập.
 *  - Chặn phím của trình duyệt: F5, Ctrl+R, Ctrl+P, Ctrl+F, Ctrl+U.
 *    Giữ nguyên phím của app (Ctrl+Shift+R là "trả ảnh gốc").
 */

const isField = (el: EventTarget | null): boolean => {
  const node = el as HTMLElement | null;
  if (!node || !node.tagName) return false;
  const tag = node.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return node.isContentEditable === true || node.closest?.("[contenteditable='true']") !== null;
};

export function installDesktopBehaviour(): () => void {
  const onContextMenu = (e: MouseEvent) => {
    if (isField(e.target)) return;
    e.preventDefault();
  };

  const onDragStart = (e: DragEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.tagName === "IMG" || target?.tagName === "A") e.preventDefault();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // F5 và Ctrl+R tải lại webview — mất toàn bộ trạng thái đang làm việc.
    if (e.key === "F5" || (e.ctrlKey && !e.shiftKey && (e.key === "r" || e.key === "R"))) {
      e.preventDefault();
      return;
    }
    if (e.ctrlKey && !e.shiftKey && !e.altKey) {
      const k = e.key.toLowerCase();
      // Ctrl+P (in trang), Ctrl+U (xem mã nguồn), Ctrl+F (tìm trong trang) đều
      // là chức năng của trình duyệt, không phải của app.
      if (k === "p" || k === "u" || k === "f") e.preventDefault();
    }
  };

  window.addEventListener("contextmenu", onContextMenu);
  window.addEventListener("dragstart", onDragStart);
  window.addEventListener("keydown", onKeyDown, true);
  return () => {
    window.removeEventListener("contextmenu", onContextMenu);
    window.removeEventListener("dragstart", onDragStart);
    window.removeEventListener("keydown", onKeyDown, true);
  };
}
