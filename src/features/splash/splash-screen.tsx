import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";

/** Không giữ splash lâu hơn mức này để tránh nháy màn hình khi mọi thứ đã sẵn. */
const MIN_MS = 260;

/**
 * Màn khởi động **theo tiến trình thật**: mỗi bước là một lệnh IPC đang chạy,
 * xong hết thì tắt. Không có bước giả lập nào — app thật không nên bắt người
 * dùng chờ 1,5 giây mỗi lần mở.
 */
export function SplashScreen() {
  const splashDone = useAppStore((s) => s.splashDone);
  const finishSplash = useAppStore((s) => s.finishSplash);
  const [label, setLabel] = useState("Khởi động lõi…");

  useEffect(() => {
    let alive = true;
    const started = performance.now();

    const steps: [string, () => Promise<unknown>][] = [
      ["Đọc thư viện dự án…", () => useAppStore.getState().loadProjects()],
      ["Quét model trên đĩa…", () => useAppStore.getState().loadModels()],
      ["Kiểm tra model AI…", () => useAppStore.getState().loadRealModels()],
      ["Kiểm tra LaMa…", () => useAppStore.getState().refreshInpaint()],
    ];

    void (async () => {
      for (const [text, run] of steps) {
        if (!alive) return;
        setLabel(text);
        await run().catch(() => {});
      }
      if (!alive) return;
      const wait = Math.max(0, MIN_MS - (performance.now() - started));
      window.setTimeout(() => {
        if (alive) finishSplash();
      }, wait);
    })();

    return () => {
      alive = false;
    };
  }, [finishSplash]);

  return (
    <div
      className={cn(
        "fixed inset-0 z-[100] flex flex-col items-center justify-center bg-ink-950 transition-opacity duration-200",
        splashDone ? "pointer-events-none opacity-0" : "opacity-100",
      )}
      aria-hidden={splashDone}
    >


      <div className="relative flex flex-col items-center">
        <div className="relative">

          <img
            src="/assets/mavik-mark.png"
            alt="Mavik Studio"
            className="size-20 object-contain"
          />
        </div>

        <h1 className="mt-6 text-display font-semibold tracking-[-0.01em] text-white">
          Mavik Studio
        </h1>
        <p className="mt-1.5 text-body-sm text-txt-mute">
          Dịch truyện, kết nối những câu chuyện hay.
        </p>

        {/* Thanh chạy vô định — không giả vờ biết phần trăm. */}
        <div className="mt-8 h-[3px] w-[220px] overflow-hidden rounded-full bg-white/[0.07]">
          <div className="splash-run h-full w-1/3 rounded-full bg-accent-400" />
        </div>

        <p className="mt-3 h-4 text-caption text-txt-dim">{label}</p>
      </div>

      <span className="absolute bottom-5 text-micro tracking-wide text-txt-dim/60">
        v2.0.0 · Tauri 2 · Rust core
      </span>
    </div>
  );
}
