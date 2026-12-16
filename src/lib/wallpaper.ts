/** Nền ứng dụng do người dùng chọn — lưu cục bộ, áp dụng trước khi render React. */

export type WallpaperId = "dark" | "reference" | "quiet" | "flat";

type WallpaperOption = {
  id: WallpaperId;
  label: string;
  hint: string;
  preview: string;
};

export const WALLPAPERS: WallpaperOption[] = [
  {
    id: "dark",
    label: "Kawaii tối",
    hint: "Ảnh của bạn · nét tím mờ",
    preview: "/assets/textures/wallpaper-comic-doodles.png",
  },
  {
    id: "reference",
    label: "Doodle gốc",
    hint: "Bản cắt từ ảnh mẫu",
    preview: "/assets/textures/texture-doodles-reference.png",
  },
  {
    id: "quiet",
    label: "Tối giản",
    hint: "Vài nét mờ trên nền phẳng",
    preview: "/assets/textures/texture-doodles-quiet.png",
  },
  {
    id: "flat",
    label: "Không họa tiết",
    hint: "Chỉ nền phẳng",
    preview: "",
  },
];

const KEY = "mavik.wallpaper.v1";
const IDS = new Set<string>(WALLPAPERS.map((w) => w.id));

export function wallpaperId(): WallpaperId {
  try {
    const v = localStorage.getItem(KEY);
    return v && IDS.has(v) ? (v as WallpaperId) : "dark";
  } catch {
    return "dark";
  }
}

export function applyWallpaper(id: WallpaperId): WallpaperId {
  const next: WallpaperId = IDS.has(id) ? id : "dark";
  document.documentElement.dataset.wallpaper = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* chế độ riêng tư: vẫn đổi trong phiên hiện tại */
  }
  return next;
}

/** Gọi trước createRoot: ảnh nền đúng ý người dùng ngay từ khung đầu tiên. */
export function loadWallpaper(): WallpaperId {
  return applyWallpaper(wallpaperId());
}
