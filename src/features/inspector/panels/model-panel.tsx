import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  Cloud,
  Cpu,
  Download,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Loader2,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";
import type { ModelInfo, PackStatus } from "@/lib/bridge";
import { openExternal } from "@/lib/bridge";
import { Note, SectionLabel } from "../panel-kit";

function fmt(mb: number) {
  if (mb <= 0) return "—";
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}

/** Thẻ xác nhận license trước khi tải — app không tải ngầm sau lưng người dùng. */
function LicenseDialog({
  model,
  onCancel,
  onAccept,
}: {
  model: ModelInfo;
  onCancel: () => void;
  onAccept: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/55 p-6 backdrop-blur-[2px]"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-[380px] overflow-hidden rounded-xl bg-ink-850 ring-1 ring-line shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-2.5 border-b border-line-soft px-4 py-3">
          <span className="mt-[1px] grid size-7 shrink-0 place-items-center rounded-lg bg-white/[0.05] text-txt-mute ring-1 ring-inset ring-line-soft">
            <AlertTriangle className="size-3.5" />
          </span>
          <div className="min-w-0">
            <p className="text-body font-semibold text-txt">Tải {model.title}?</p>
            <p className="mt-[2px] text-caption leading-snug text-txt-dim">{model.purpose}</p>
          </div>
        </div>

        <dl className="grid grid-cols-[76px_1fr] gap-y-1.5 px-4 py-3 text-caption">
          <dt className="text-txt-dim">Dung lượng</dt>
          <dd className="tabular-nums text-txt-mute">{fmt(model.sizeMb)} (tải qua mạng)</dd>
          <dt className="text-txt-dim">Giấy phép</dt>
          <dd className="text-txt-mute">{model.license}</dd>
          <dt className="text-txt-dim">Nguồn</dt>
          <dd>
            <a
              href={model.source}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-accent-300 underline decoration-accent-500/40 underline-offset-2 hover:text-accent-200"
            >
              {model.source.replace(/^https?:\/\//, "").slice(0, 42)}
              <ExternalLink className="size-2.5" />
            </a>
          </dd>
          <dt className="text-txt-dim">Lưu tại</dt>
          <dd className="break-all font-mono text-micro text-txt-dim/90">{model.path}</dd>
        </dl>

        <p className="border-t border-line-soft px-4 py-2.5 text-caption leading-relaxed text-txt-dim">
          Model chạy hoàn toàn trên máy bạn. Bấm “Tải” nghĩa là bạn đồng ý với giấy phép ở trên.
        </p>

        <div className="flex justify-end gap-2 border-t border-line-soft bg-ink-900/40 px-4 py-2.5">
          <button
            onClick={onCancel}
            className="h-[26px] rounded-md px-3 text-body-sm font-medium text-txt-mute transition hover:bg-white/[0.06] hover:text-txt"
          >
            Huỷ
          </button>
          <button
            onClick={onAccept}
            className="flex h-[26px] items-center gap-1.5 rounded-md bg-accent-500 px-3 text-body-sm font-semibold text-white transition hover:bg-accent-400"
          >
            <Download className="size-3" strokeWidth={2.6} />
            Tải {fmt(model.sizeMb)}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ModelPanel() {
  const models = useAppStore((s) => s.models);
  const loading = useAppStore((s) => s.modelsLoading);
  const loadModels = useAppStore((s) => s.loadModels);
  const removeModel = useAppStore((s) => s.removeModel);
  const openModelFolder = useAppStore((s) => s.openModelFolder);
  const toast = useAppStore((s) => s.toast);

  const realModels = useAppStore((s) => s.realModels);
  const runtime = useAppStore((s) => s.runtime);
  const downloading = useAppStore((s) => s.downloading);
  const loadRealModels = useAppStore((s) => s.loadRealModels);
  const downloadModel = useAppStore((s) => s.downloadModel);
  const downloadRuntime = useAppStore((s) => s.downloadRuntime);

  const [confirming, setConfirming] = useState<ModelInfo | null>(null);

  useEffect(() => {
    void loadModels();
    void loadRealModels();
  }, [loadModels, loadRealModels]);

  const bundled = models.filter((m) => m.source === "bundle");
  const legacy = models.filter((m) => m.source === "download" && m.id !== "inpaint");
  const cloud = models.filter((m) => m.source === "cloud");

  const diskMb = useMemo(
    () => models.reduce((sum, m) => sum + (m.diskMb || 0), 0),
    [models],
  );
  const installedCount = models.filter((m) => m.installed).length;

  const rtProgress = downloading["runtime"];

  /** Một model tải thật: có thanh tiến độ byte thật, không ước lượng. */
  const RealRow = ({ m }: { m: ModelInfo }) => {
    const dl = downloading[m.id];
    return (
      <div className="py-[7px]">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-body-sm font-medium text-txt">{m.title}</span>
              {m.installed && (
                <Check className="size-2.5 shrink-0 text-txt-mute" strokeWidth={3} />
              )}
            </div>
            <p className="mt-[1px] truncate text-caption text-txt-dim">{m.purpose}</p>
          </div>

          <span className="w-[46px] shrink-0 text-right text-micro tabular-nums text-txt-dim">
            {m.installed ? fmt(m.diskMb) : fmt(m.sizeMb)}
          </span>

          {dl ? (
            <span className="flex w-[58px] shrink-0 items-center justify-end gap-1 text-caption font-medium text-accent-300">
              <Loader2 className="size-2.5 animate-spin" />
              {Math.round(dl.percent)}%
            </span>
          ) : m.installed ? (
            <button
              onClick={() => {
                void openModelFolder(m.id).catch(() => {});
                void removeModel(m.id);
              }}
              aria-label={`Xoá ${m.title}`}
              title="Xoá khỏi đĩa để lấy lại dung lượng"
              className="grid h-[22px] w-[58px] shrink-0 place-items-center rounded-md text-txt-dim transition hover:bg-white/[0.06] hover:text-txt"
            >
              <Trash2 className="size-2.5" />
            </button>
          ) : (
            <button
              onClick={() => setConfirming(m)}
              className="flex h-[22px] w-[58px] shrink-0 items-center justify-center gap-1 rounded-md bg-accent-500/15 text-caption font-semibold text-accent-300 ring-1 ring-inset ring-accent-500/35 transition hover:bg-accent-500/25"
            >
              <Download className="size-2.5" strokeWidth={2.6} />
              Tải
            </button>
          )}
        </div>

        {dl && (
          <div className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-white/[0.07]">
            <div
              className="h-full rounded-full bg-accent-500 transition-[width] duration-200"
              style={{ width: `${Math.min(100, dl.percent)}%` }}
            />
          </div>
        )}
        {dl && (
          <p className="mt-1 truncate font-mono text-caption text-txt-dim">{dl.message}</p>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col">
      <div className="mb-2 flex items-center gap-2 rounded-lg bg-ink-850/70 px-2.5 py-2 ring-1 ring-inset ring-line-soft">
        <span className="grid size-6 place-items-center rounded-md bg-white/[0.05] text-txt-mute ring-1 ring-inset ring-line-soft">
          <HardDrive className="size-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-body-sm font-semibold text-txt">
            {loading ? "Đang quét đĩa…" : `Đã cài ${installedCount}/${models.length} gói`}
          </p>
          <p className="text-caption text-txt-dim">
            {fmt(diskMb)} trên đĩa · quét lại từ thư mục model
          </p>
        </div>
        <button
          onClick={() => {
            void loadModels();
            void loadRealModels();
          }}
          aria-label="Quét lại"
          className="grid size-[20px] shrink-0 place-items-center rounded-md text-txt-dim transition hover:bg-white/[0.06] hover:text-txt"
        >
          <RefreshCw className={cn("size-3", loading && "animate-spin")} />
        </button>
      </div>

      {/* ONNX Runtime — bắt buộc cho mọi model ONNX */}
      <SectionLabel
        right={
          runtime?.installed ? (
            <span className="text-caption text-txt-dim">đã cài</span>
          ) : (
            <span className="text-caption text-txt-mute">cần tải</span>
          )
        }
      >
        Bộ chạy ONNX
      </SectionLabel>
      <div className="flex items-center gap-2 py-[7px]">
        <div className="min-w-0 flex-1">
          <p className="text-body-sm font-medium text-txt">
            ONNX Runtime {runtime?.version ?? "—"}
          </p>
          <p className="mt-[1px] truncate text-caption text-txt-dim">
            {runtime?.license ?? "MIT"} · dùng cho mọi model bên dưới
          </p>
        </div>
        {rtProgress ? (
          <span className="flex w-[58px] shrink-0 items-center justify-end gap-1 text-caption font-medium text-accent-300">
            <Loader2 className="size-2.5 animate-spin" />
            {Math.round(rtProgress.percent)}%
          </span>
        ) : runtime?.installed ? (
          <Check className="size-3 shrink-0 text-txt-mute" strokeWidth={3} />
        ) : (
          <button
            onClick={() => void downloadRuntime()}
            className="flex h-[22px] w-[58px] shrink-0 items-center justify-center gap-1 rounded-md bg-accent-500/15 text-caption font-semibold text-accent-300 ring-1 ring-inset ring-accent-500/35 transition hover:bg-accent-500/25"
          >
            <Download className="size-2.5" strokeWidth={2.6} />
            Tải
          </button>
        )}
      </div>
      {rtProgress && (
        <div className="mb-1 h-[3px] overflow-hidden rounded-full bg-white/[0.07]">
          <div
            className="h-full rounded-full bg-accent-500 transition-[width] duration-200"
            style={{ width: `${Math.min(100, rtProgress.percent)}%` }}
          />
        </div>
      )}

      <div className="h-2.5" />

      {/* Model tải thật — đây là những gì pipeline dùng */}
      <SectionLabel right={<span className="text-caption text-txt-dim">tải khi dùng</span>}>
        Model pipeline
      </SectionLabel>
      <div className="flex flex-col">
        {realModels.length === 0 ? (
          <p className="py-2 text-caption text-txt-dim">Đang đọc danh sách model…</p>
        ) : (
          realModels.map((m, i) => (
            <div key={m.id} className={cn(i !== 0 && "border-t border-line-soft/70")}>
              <RealRow m={m} />
            </div>
          ))
        )}
      </div>

      <div className="h-2.5" />

      <SectionLabel right={<span className="text-caption text-txt-dim">có sẵn</span>}>
        Lõi bắt buộc
      </SectionLabel>
      <div className="flex flex-col">
        {bundled.map((m, i) => (
          <div key={m.id} className={cn(i !== 0 && "border-t border-line-soft/70")}>
            <PackRow m={m} />
          </div>
        ))}
      </div>

      {legacy.length > 0 && (
        <>
          <div className="h-2.5" />
          <SectionLabel right={<span className="text-caption text-txt-dim">chép tay</span>}>
            Gói ngoài
          </SectionLabel>
          <div className="flex flex-col">
            {legacy.map((m, i) => (
              <div key={m.id} className={cn(i !== 0 && "border-t border-line-soft/70")}>
                <PackRow
                  m={m}
                  onOpen={() => {
                    // Nút này phải thật sự mở trang tải — trước đây chỉ hiện
                    // URL dưới dạng chữ trong toast, người dùng không bấm được.
                    if (m.url) void openExternal(m.url).catch(() => {});
                    void openModelFolder(m.id);
                    toast(
                      m.url
                        ? `Đã mở trang tải và thư mục model. Chép tệp vào đó (tệp chốt: ${m.probe}) rồi bấm quét lại.`
                        : "Chép tệp model vào thư mục vừa mở rồi bấm quét lại.",
                      "info",
                    );
                  }}
                  onRemove={() => void removeModel(m.id)}
                />
              </div>
            ))}
          </div>
        </>
      )}

      <Note>
        Gói có nút <span className="text-txt-mute">Tải</span> ở phần model thật tự tải
        qua mạng (có thanh tiến độ byte). Ở phần “Gói ngoài”, nút Tải mở trang chủ
        của model <span className="text-txt-mute">và</span> thư mục cần chép tệp vào —
        bấm quét lại sau khi chép. Dịch Google / Bing / MyMemory chạy qua mạng.
      </Note>

      <div className="mt-2 flex flex-col gap-1.5">
        {cloud.map((m) => (
          <div
            key={m.id}
            className="flex items-center gap-1.5 rounded-md bg-white/[0.03] px-2 py-1.5 ring-1 ring-inset ring-line-soft"
          >
            <Cloud className="size-3 shrink-0 text-txt-dim" />
            <span className="min-w-0 flex-1 truncate text-caption leading-snug text-txt-dim">
              <span className="text-txt-mute">{m.name}</span> — {m.kind}, không cần tải.
            </span>
            <Cpu className="size-2.5 shrink-0 text-txt-dim/60" />
          </div>
        ))}
      </div>

      {confirming && (
        <LicenseDialog
          model={confirming}
          onCancel={() => setConfirming(null)}
          onAccept={() => {
            const id = confirming.id;
            setConfirming(null);
            void downloadModel(id);
          }}
        />
      )}
    </div>
  );
}

/** Dòng cho gói quét từ đĩa (bundle / chép tay). */
function PackRow({
  m,
  onOpen,
  onRemove,
}: {
  m: PackStatus;
  onOpen?: () => void;
  onRemove?: () => void;
}) {
  return (
    <div className="flex items-center gap-2 py-[7px]">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-body-sm font-medium text-txt">{m.name}</span>
          <span className="tag">{m.tag}</span>
        </div>
        <p className="mt-[1px] truncate text-caption text-txt-dim">{m.kind}</p>
      </div>

      <span className="w-[46px] shrink-0 text-right text-micro tabular-nums text-txt-dim">
        {fmt(m.mb)}
      </span>

      {m.installed ? (
        <div className="flex w-[58px] shrink-0 items-center justify-end gap-1">
          {onRemove ? (
            <button
              onClick={onRemove}
              aria-label={`Xoá ${m.name}`}
              title="Xoá khỏi đĩa để lấy lại dung lượng"
              className="grid size-[18px] place-items-center rounded-sm text-txt-dim transition hover:bg-white/[0.06] hover:text-txt"
            >
              <Trash2 className="size-2.5" />
            </button>
          ) : (
            <Check className="size-3 text-txt-mute" strokeWidth={3} />
          )}
          <span className="text-caption font-medium text-txt-dim">
            {m.source === "bundle" ? "Sẵn có" : m.source === "cloud" ? "Đám mây" : "Đã cài"}
          </span>
        </div>
      ) : (
        <button
          onClick={onOpen}
          title={m.url ? `Mở trang tải: ${m.url}` : "Mở thư mục model"}
          className="flex h-[22px] w-[58px] shrink-0 items-center justify-center gap-1 rounded-md bg-accent-500/15 text-caption font-semibold text-accent-300 ring-1 ring-inset ring-accent-500/35 transition hover:bg-accent-500/25"
        >
          {m.url ? (
            <Download className="size-2.5" strokeWidth={2.6} />
          ) : (
            <FolderOpen className="size-2.5" strokeWidth={2.6} />
          )}
          {m.url ? "Tải" : "Mở"}
        </button>
      )}
    </div>
  );
}
