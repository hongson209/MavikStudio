import { useEffect, useState } from "react";
import { Check, Cpu, FolderOpen, Gauge, Keyboard, KeyRound, Monitor, RefreshCw, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select-field";
import { ProviderList } from "@/features/providers/provider-list";
import { FreeEngines } from "@/features/providers/free-engines";
import { SHORTCUT_ACTIONS, bindingFrom } from "@/data/shortcuts";
import { api, type AppInfo, type CacheInfo } from "@/lib/bridge";
import { useAppStore } from "@/store/useAppStore";
import {
  WALLPAPERS,
  applyWallpaper,
  wallpaperId,
  type WallpaperId,
} from "@/lib/wallpaper";

function Card({
  title,
  icon,
  desc,
  children,
  className,
}: {
  title: string;
  icon: React.ReactNode;
  desc?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("card p-3.5", className)}>
      <div className="mb-3 flex items-start gap-2">
        <span className="mt-[1px] grid size-6 shrink-0 place-items-center rounded-md bg-white/[0.05] text-accent-300 ring-1 ring-inset ring-line-soft">
          {icon}
        </span>
        <div>
          <h3 className="text-body font-semibold text-txt">{title}</h3>
          {desc && <p className="mt-0.5 text-caption text-txt-dim">{desc}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

export function SettingsView() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [cache, setCache] = useState<CacheInfo | null>(null);
  const [recording, setRecording] = useState<string | null>(null);
  const [wallpaper, setWallpaper] = useState<WallpaperId>(() => wallpaperId());
  const models = useAppStore((s) => s.models);
  const loadModels = useAppStore((s) => s.loadModels);
  const toast = useAppStore((s) => s.toast);
  const shortcuts = useAppStore((s) => s.shortcuts);
  const setShortcut = useAppStore((s) => s.setShortcut);
  const resetShortcuts = useAppStore((s) => s.resetShortcuts);

  /* Ghi phím tắt: bắt ở pha capture để không lọt sang phím tắt toàn cục. */
  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === "Escape") {
        setRecording(null);
        return;
      }
      const b = bindingFrom(e);
      if (!b) return;
      setShortcut(recording, b);
      setRecording(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording, setShortcut]);

  const diskMb = models.reduce((sum, m) => sum + (m.diskMb || 0), 0);

  useEffect(() => {
    void api.info().then(setInfo).catch(() => setInfo(null));
    void api.cacheInfo().then(setCache).catch(() => setCache(null));
    void loadModels();
  }, [loadModels]);

  const openDataDir = () => {
    void api.openDataDir().catch(() => {});
  };

  const clearCache = () => {
    void api
      .cacheClear()
      .then((next) => {
        setCache(next);
        useAppStore.setState({ thumbs: {} });
        toast("Đã dọn ảnh nhỏ — mở lại chương sẽ sinh lại", "ok");
      })
      .catch((e) => toast(String(e), "error"));
  };

  return (
    <main className="scroll-thin view-enter min-w-0 flex-1 overflow-y-auto bg-ink-925 p-5">
      <header className="mx-auto mb-4 max-w-[1280px]">
        <h1 className="text-title font-semibold tracking-[-0.01em] text-white">
          Cài đặt
        </h1>
        <p className="mt-1 text-body text-txt-mute">
          Khoá API, pipeline, giao diện và hiệu năng — lưu cục bộ trên máy bạn.
        </p>
      </header>

      <div className="mx-auto grid max-w-[1280px] grid-cols-1 gap-3 lg:grid-cols-2">
        <Card
          title="Nền ứng dụng"
          icon={<Monitor className="size-3.5" />}
          desc="Chọn ảnh nền cho trang chủ, Nhập truyện và Công cụ. Lưu trên máy này, đổi ngay không cần khởi động lại."
          className="lg:col-span-2"
        >
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {WALLPAPERS.map((w) => {
              const active = wallpaper === w.id;
              return (
                <button
                  key={w.id}
                  title={`${w.label} — ${w.hint}`}
                  onClick={() => {
                    setWallpaper(applyWallpaper(w.id));
                    toast(`Nền: ${w.label}`, "ok");
                  }}
                  className={cn(
                    "rounded-lg p-1.5 text-left transition",
                    active
                      ? "bg-white/[0.06] ring-1 ring-accent-500/50"
                      : "ring-1 ring-line-soft hover:bg-white/[0.04]",
                  )}
                >
                  <span className="block h-[54px] w-full overflow-hidden rounded-md bg-ink-950 ring-1 ring-inset ring-line-soft">
                    {w.preview ? (
                      <img src={w.preview} alt="" className="size-full object-cover" />
                    ) : (
                      <span className="grid size-full place-items-center text-caption text-txt-dim">
                        Phẳng
                      </span>
                    )}
                  </span>
                  <span className="mt-1.5 flex items-center justify-between gap-1 text-caption text-txt-soft">
                    <span className="truncate">{w.label}</span>
                    {active && <Check className="size-3 shrink-0 text-accent-300" />}
                  </span>
                </button>
              );
            })}
          </div>
        </Card>

        <Card
          title="Nhà cung cấp AI"
          icon={<KeyRound className="size-3.5" />}
          desc="Thêm nhiều provider, mỗi cái một key riêng. Key lưu cục bộ trên máy."
          className="lg:col-span-2"
        >
          <div className="grid gap-3 lg:grid-cols-2">
            <div>
              <p className="mb-1.5 text-caption font-semibold uppercase tracking-[0.05em] text-txt-dim">
                Đã thêm
              </p>
              <ProviderList />
            </div>
            <details className="rounded-lg bg-ink-850/60 p-2.5 ring-1 ring-inset ring-line-soft">
              <summary className="mb-1.5 cursor-pointer text-body-sm text-txt-soft">Dịch và OCR miễn phí</summary>
              <FreeEngines />
            </details>
          </div>
        </Card>

        <Card title="Nhận diện và xoá chữ" icon={<Cpu className="size-3.5" />}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-body-sm text-txt-soft">
            <dt className="text-txt-mute">Phát hiện</dt><dd>RT-DETR</dd>
            <dt className="text-txt-mute">OCR</dt><dd>Manga OCR và PP-OCR theo ngôn ngữ</dd>
            <dt className="text-txt-mute">Xoá chữ</dt><dd>LaMa Manga hoặc Big-LaMa khi đã tải</dd>
          </dl>
          <p className="mt-3 text-caption text-txt-mute">Mục Model trong trình chỉnh sửa chứa các gói tải thêm.</p>
        </Card>

        <Card title="Hiệu năng" icon={<Gauge className="size-3.5" />}>
          <p className="text-body-sm text-txt-soft">Chế độ tiêu chuẩn dùng 2 luồng CPU mỗi phiên ONNX.</p>
          {info?.nvidia && (
            <p className="mt-2 text-body-sm text-txt-mute">
              {info.nvidia.name} · {(info.nvidia.memoryMib / 1024).toFixed(1)} GB. Cài ONNX Runtime NVIDIA trong mục Model để bật tăng tốc sau khi khởi động lại.
            </p>
          )}
          <button type="button" onClick={() => setWallpaper(applyWallpaper("flat"))}
            className="mt-3 rounded-md border border-line px-2.5 py-1.5 text-body-sm text-txt-soft hover:bg-white/[0.06]">
            Dùng nền phẳng
          </button>
        </Card>

        <Card title="Giao diện" icon={<Monitor className="size-3.5" />}>
          <div className="flex flex-col gap-2">
            <SelectField
              label="Chủ đề"
              value="dark"
              options={[
                { value: "dark", label: "Tối (mặc định)" },
                { value: "light", label: "Sáng" },
                { value: "system", label: "Theo hệ thống" },
              ]}
              onChange={() => {}}
              compact
            />
            <SelectField
              label="Ngôn ngữ giao diện"
              value="vi"
              options={[
                { value: "vi", label: "Tiếng Việt" },
                { value: "en", label: "English" },
                { value: "ja", label: "日本語" },
              ]}
              onChange={() => {}}
              compact
            />
            <SelectField
              label="Mật độ"
              value="compact"
              options={[
                { value: "compact", label: "Gọn" },
                { value: "cozy", label: "Thoáng" },
              ]}
              onChange={() => {}}
              compact
            />
          </div>
        </Card>

        <Card title="Thư mục & bộ nhớ đệm" icon={<FolderOpen className="size-3.5" />}>          <div className="flex flex-col gap-2">
            {[
              ["Thư mục dữ liệu", info?.dataDir ?? "—"],
              ["Thư mục model", info?.modelsDir ?? "—"],
            ].map(([label, value]) => (
              <div key={label}>
                <span className="mb-1 block text-body-sm text-txt-mute">{label}</span>
                <div className="flex gap-1.5">
                  <input
                    readOnly
                    value={value}
                    className="h-[26px] min-w-0 flex-1 rounded-md bg-ink-800 px-2 text-caption text-txt-soft ring-1 ring-inset ring-line outline-none"
                  />
                  <Button
                    variant="subtle"
                    size="sm"
                    className="h-[26px] px-2 text-caption"
                    onClick={openDataDir}
                  >
                    Mở
                  </Button>
                </div>
              </div>
            ))}
            <div className="mt-0.5 flex items-center justify-between rounded-md bg-white/[0.03] px-2 py-1.5 ring-1 ring-inset ring-line-soft">
              <span className="text-caption text-txt-mute">
                Model trên đĩa · <span className="text-txt-soft">{diskMb.toFixed(1)} MB</span>
              </span>
              <button
                onClick={() => void loadModels()}
                className="flex items-center gap-1 text-caption font-medium text-accent-300 transition hover:text-accent-200"
              >
                <RefreshCw className="size-2.5" />
                Quét lại
              </button>
            </div>

            <div className="flex items-center justify-between rounded-md bg-white/[0.03] px-2 py-1.5 ring-1 ring-inset ring-line-soft">
              <span className="text-caption text-txt-mute">
                Ảnh nhỏ dải trang ·{" "}
                <span className="text-txt-soft">
                  {cache ? `${(cache.thumbBytes / 1048576).toFixed(1)} MB · ${cache.thumbFiles} tệp` : "—"}
                </span>
              </span>
              <button
                onClick={clearCache}
                className="flex items-center gap-1 text-caption font-medium text-accent-300 transition hover:text-accent-200"
              >
                <Trash2 className="size-2.5" />
                Dọn
              </button>
            </div>
          </div>
        </Card>

        <Card
          title="Phím tắt"
          icon={<Keyboard className="size-3.5" />}
          desc="Bấm vào tổ hợp rồi nhấn phím mới. Esc để huỷ."
          className="lg:col-span-2"
        >
          <div className="grid grid-cols-2 gap-x-5">
            {SHORTCUT_ACTIONS.map((a) => (
              <div
                key={a.id}
                className="flex items-center justify-between gap-2 border-b border-line-soft/60 py-[3px] last:border-0"
              >
                <span className="truncate text-body-sm text-txt-mute">
                  <span className="text-txt-dim">{a.group} · </span>
                  {a.label}
                </span>
                <button
                  onClick={() => setRecording(recording === a.id ? null : a.id)}
                  className={cn(
                    "h-[20px] shrink-0 rounded-md px-1.5 font-mono text-caption font-medium transition",
                    recording === a.id
                      ? "bg-accent-500 text-white"
                      : "bg-ink-800 text-txt-soft ring-1 ring-inset ring-line-soft hover:ring-accent-500/40",
                  )}
                >
                  {recording === a.id ? "bấm phím…" : shortcuts[a.id] || "—"}
                </button>
              </div>
            ))}
          </div>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-caption text-txt-dim">
              Phím tắt lưu trên máy này, không đổi theo dự án.
            </span>
            <Button variant="subtle" size="sm" className="h-[24px] px-2 text-caption" onClick={resetShortcuts}>
              Đặt lại mặc định
            </Button>
          </div>
        </Card>
      </div>
    </main>
  );
}
