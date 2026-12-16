import { useState } from "react";
import {
  Eraser,
  Loader2,
  ScanText,
  Wand2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";
import { api } from "@/lib/bridge";
import { Button } from "@/components/ui/button";
import { Range } from "@/components/ui/range";
import { SectionLabel } from "../panel-kit";
import { RedrawBubblesButton } from "@/features/tools/tool-dialogs";

function AiCard({
  icon,
  title,
  badge,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  badge?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-lg bg-ink-850/70 p-2.5 ring-1 ring-inset ring-line-soft">
      <div className="mb-1.5 flex items-center gap-2">
        <span className="grid size-6 shrink-0 place-items-center rounded-md bg-white/[0.05] text-txt-mute ring-1 ring-inset ring-line-soft">
          {icon}
        </span>
        <span className="text-body font-semibold text-txt">{title}</span>
        {badge && <span className="ml-auto">{badge}</span>}
      </div>
      {children}
    </div>
  );
}

export function AiToolsPanel() {
  const lamaSize = useAppStore((s) => s.lamaSize);
  const setLamaSize = useAppStore((s) => s.setLamaSize);
  const inpaint = useAppStore((s) => s.inpaint);
  const busyErase = useAppStore((s) => s.busyErase);
  const busyRender = useAppStore((s) => s.busyRender);
  const erasePage = useAppStore((s) => s.erasePage);
  const renderPage = useAppStore((s) => s.renderPage);
  const blocks = useAppStore((s) => s.blocks);
  const activePageId = useAppStore((s) => s.activePageId);
  const lastErase = useAppStore((s) => s.lastErase);
  const lastRender = useAppStore((s) => s.lastRender);
  const setRightTab = useAppStore((s) => s.setRightTab);
  const translatePage = useAppStore((s) => s.startTranslation);

  const [reading, setReading] = useState(false);
  const translating = useAppStore((s) => !!s.jobId);
  const recognizePage = async () => {
    if (!activePageId || reading) return;
    const state = useAppStore.getState();
    setReading(true);
    try {
      await state.saveBlocks({ silent: true });
      const result = await api.ocrDetectPage(
        activePageId,
        state.settings.autoDetect ? "auto" : state.settings.srcLang,
        state.settings.dialogueOnly,
      );
      if (useAppStore.getState().activePageId === activePageId) {
        await state.loadBlocks(activePageId);
      }
      state.toast(result.count ? `Đã nhận diện ${result.count} vùng chữ.` : "Không tìm thấy chữ.", "info");
    } catch (error) {
      state.toast(String(error), "error");
    } finally {
      setReading(false);
    }
  };

  const translated = blocks.filter((b) => b.targetText.trim()).length;
  const ready = inpaint?.ready ?? false;

  return (
    <div className="flex flex-col gap-2">
      <AiCard icon={<ScanText className="size-3.5" />} title="Nhận diện chữ">
        <div className="grid grid-cols-2 gap-1.5">
          <Button variant="subtle" size="sm" className="h-[27px] justify-center"
            disabled={!activePageId || reading || translating} onClick={() => void recognizePage()}>
            {reading ? "Đang đọc chữ…" : "Nhận diện"}
          </Button>
          <Button variant="primary" size="sm" className="h-[27px] justify-center"
            disabled={!activePageId || reading || translating}
            onClick={() => { if (activePageId) void translatePage(activePageId); }}>
            Dịch trang này
          </Button>
        </div>
      </AiCard>

      <AiCard
        icon={<Eraser className="size-3.5" strokeWidth={2} />}
        title="Xoá chữ bằng LaMa"
        badge={<span className={cn("tag", !ready && "tag-warn")}>{ready ? "Sẵn sàng" : "Thiếu model"}</span>}
      >
        <p className="text-caption leading-normal text-txt-dim">
          Chọn Cọ xóa LaMa (E) rồi tô vùng cần xóa. LaMa chạy ngay khi nhả chuột.
          Nút dưới vá toàn bộ khối chữ đã phát hiện.
        </p>

        {!ready && (
          <button
            onClick={() => setRightTab("model")}
            className="info-box mt-2 flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-caption leading-snug text-txt-dim transition hover:bg-white/[0.05]"
          >
            <span className="flex-1">{inpaint?.message ?? "Chưa kiểm tra được model."}</span>
            <span className="shrink-0 font-semibold text-txt-soft">Mở Model</span>
          </button>
        )}

        <div className="mt-2">
          <SectionLabel
            right={
              <span className="text-caption tabular-nums text-txt-mute">
                {lamaSize}px
              </span>
            }
          >
            Cỡ cọ
          </SectionLabel>
          <Range
            value={lamaSize}
            min={8}
            max={120}
            onChange={setLamaSize}
            className="w-full"
            aria-label="Cỡ cọ xoá AI"
          />
        </div>

        <Button
          variant="primary"
          size="sm"
          disabled={!ready || busyErase || translating || !activePageId || blocks.length === 0}
          onClick={() => void erasePage({ base: "auto" })}
          className="mt-2 h-[27px] w-full justify-center text-body-sm"
        >
          {busyErase ? (
            <>
              <Loader2 className="size-3 animate-spin" />
              Đang vá nền…
            </>
          ) : (
            <>
              <Eraser className="size-3" />
              Xoá {blocks.length || "toàn bộ"} khối chữ
            </>
          )}
        </Button>

        {lastErase && (
          <p className="mt-1.5 truncate font-mono text-micro text-txt-dim">
            → {lastErase.path.split(/[\\/]/).pop()} · vùng {lastErase.region[2]}×
            {lastErase.region[3]} · {(lastErase.ms / 1000).toFixed(1)}s
          </p>
        )}

        <RedrawBubblesButton className="mt-1.5 h-[27px] w-full justify-center text-body-sm" />
        <p className="mt-1 text-caption leading-snug text-txt-dim">
          Vá nền rồi vẽ bong bóng trắng sạch đúng khung từng khối thoại — dùng khi bản
          gốc có bong bóng méo hoặc SFX đè lên.
        </p>
      </AiCard>

      <AiCard
        icon={<Wand2 className="size-3.5" strokeWidth={2} />}
        title="Chèn bản dịch"
        badge={
          <span className="tag tabular-nums">
            {translated}/{blocks.length}
          </span>
        }
      >
        <p className="text-caption leading-normal text-txt-dim">
          Vẽ chữ đã dịch vào đúng khung, tự thu cỡ chữ cho vừa và thêm viền trắng để
          chữ nổi trên nền truyện.
        </p>

        <Button
          variant="primary"
          size="sm"
          disabled={busyRender || translating || !activePageId || translated === 0}
          onClick={() => void renderPage({ useCleaned: true })}
          className="mt-2 h-[27px] w-full justify-center text-body-sm"
        >
          {busyRender ? (
            <>
              <Loader2 className="size-3 animate-spin" />
              Đang vẽ chữ…
            </>
          ) : (
            <>
              <Wand2 className="size-3" />
              Chèn {translated || "—"} bản dịch lên trang
            </>
          )}
        </Button>

        {lastRender && (
          <p className="mt-1.5 truncate font-mono text-micro text-txt-dim">
            → {lastRender.path.split(/[\\/]/).pop()} · {lastRender.drawn} khối ·{" "}
            {(lastRender.ms / 1000).toFixed(1)}s
          </p>
        )}
      </AiCard>

    </div>
  );
}
