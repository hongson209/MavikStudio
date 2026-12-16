import { getCurrentWindow } from "@tauri-apps/api/window";

/** Tauri có mặt? (chạy trong trình duyệt dev thì không) */
export const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const win = () => getCurrentWindow();

export const appWindow = {
  minimize: () => inTauri && win().minimize(),
  toggleMaximize: () => inTauri && win().toggleMaximize(),
  close: () => inTauri && win().close(),
  async isFullscreen() {
    return inTauri ? win().isFullscreen() : Boolean(document.fullscreenElement);
  },
  async toggleFullscreen() {
    if (inTauri) {
      const current = win();
      await current.setFullscreen(!(await current.isFullscreen()));
    } else if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await document.documentElement.requestFullscreen();
    }
  },
  async setFullscreen(fullscreen: boolean) {
    if (inTauri) {
      await win().setFullscreen(fullscreen);
    } else if (fullscreen) {
      await document.documentElement.requestFullscreen();
    } else if (document.fullscreenElement) {
      await document.exitFullscreen();
    }
  },
  async isMaximized() {
    if (!inTauri) return false;
    return win().isMaximized();
  },
  async onResized(cb: () => void) {
    if (!inTauri) return () => {};
    return win().onResized(cb);
  },
};
