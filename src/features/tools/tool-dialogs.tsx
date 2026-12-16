import { useEffect, useMemo, useState } from "react";
import { Dialog } from "radix-ui";
import {
  AlertTriangle,
  CheckCircle2,
  Crop,
  FileDown,
  FolderOpen,
  Layers,
  Loader2,
  Play,
  Search,
  Sparkles,
  Square,
  Wand2,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { CheckField } from "@/components/ui/check-field";
import { Range } from "@/components/ui/range";
import { api, inTauri, type ExportFormat, type QcIssue } from "@/lib/bridge";
import { useAppStore } from "@/store/useAppStore";

/** Chọn thư mục bằng hộp thoại hệ thống; trả về "" nếu người dùng huỷ. */
async function pickDir(title: string): Promise<string> {
  if (!inTauri) return "";
  const { open } = await import("@tauri-apps/plugin-dialog");
  const dir = await open({ directory: true, multiple: false, title });
  return typeof dir === "string" ? dir : "";
}

function Shell({
  open,
  title,
  sub,
  icon,
  children,
  footer,
  wide,
}: {
  open: boolean;
  title: string;
  sub: string;
  icon: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  wide?: boolean;
}) {
  const close = useAppStore((s) => s.closeToolDialog);
  return (
    <Dialog.Root open={open} onOpenChange={(v) => !v && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Content
          aria-describedby={undefined}
          className={cn(
            "fixed left-1/2 top-1/2 z-50 flex max-h-[86vh] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-lg border border-line bg-ink-850 shadow-[0_40px_100px_-30px_rgba(0,0,0,0.95)]",
            wide ? "w-[720px] max-w-[94vw]" : "w-[560px] max-w-[92vw]",
          )}
        >
          <div className="flex h-[52px] shrink-0 items-center gap-2.5 border-b border-line-soft px-4">
            <span className="grid size-7 place-items-center rounded-lg bg-accent-500/12 ring-1 ring-inset ring-accent-500/25">
              {icon}
            </span>
            <div className="min-w-0">
              <Dialog.Title className="text-lead font-semibold text-white">{title}</Dialog.Title>
              <p className="truncate text-caption text-txt-dim">{sub}</p>
            </div>
            <Dialog.Close asChild>
              <button
                aria-label="Đóng"
                className="ml-auto grid size-7 place-items-center rounded-md text-txt-dim transition hover:bg-white/[0.07] hover:text-txt"
              >
                <X className="size-3.5" />
              </button>
            </Dialog.Close>
          </div>
          <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-4 py-3.5">{children}</div>
          {footer && (
            <div className="flex shrink-0 items-center gap-2 border-t border-line-soft bg-ink-900/50 px-4 py-2.5">
              {footer}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-caption font-medium uppercase tracking-[0.05em] text-txt-dim">
      {children}
    </span>
  );
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex gap-0.5 rounded-md bg-white/[0.03] p-0.5 ring-1 ring-inset ring-line-soft">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "h-[24px] flex-1 rounded-sm px-2 text-body-sm font-medium transition",
            value === o.value
              ? "bg-white/[0.09] text-txt"
              : "text-txt-mute hover:bg-white/[0.05] hover:text-txt-soft",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Xuất bản
// ---------------------------------------------------------------------------

const FORMATS: { value: ExportFormat; label: string; hint: string }[] = [
  { value: "webp", label: "WebP", hint: "Một ảnh WebP lossless cho mỗi trang" },
  { value: "png", label: "PNG", hint: "Thư mục ảnh, giữ nguyên chất lượng" },
  { value: "cbz", label: "CBZ", hint: "Gói ZIP cho trình đọc truyện" },
  { value: "pdf", label: "PDF", hint: "Một tệp, mỗi trang một ảnh" },
  { value: "csv", label: "CSV", hint: "Bảng song ngữ để soát / giao cho dịch giả" },
];

function ExportDialog({ open }: { open: boolean }) {
  const chapterId = useAppStore((s) => s.activeChapterId);
  const chapterName = useAppStore((s) => s.chapters.find((c) => c.id === s.activeChapterId)?.name);
  const exportChapter = useAppStore((s) => s.exportChapter);
  const [format, setFormat] = useState<ExportFormat>("webp");
  const [dest, setDest] = useState("");
  const [bakeText, setBakeText] = useState(true);
  const [useCleaned, setUseCleaned] = useState(true);
  const [includeUntranslated, setIncludeUntranslated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ path: string; files: number; bytes: number; ms: number } | null>(
    null,
  );

  useEffect(() => {
    if (!open) {
      setBusy(false);
      setResult(null);
    }
  }, [open]);

  const run = async () => {
    if (!dest) return;
    setBusy(true);
    const res = await exportChapter({ format, dest, bakeText, useCleaned, includeUntranslated });
    setBusy(false);
    if (res) setResult({ path: res.path, files: res.files, bytes: res.bytes, ms: res.ms });
  };

  return (
    <Shell
      open={open}
      title="Xuất bản chương"
      sub={chapterName ? `Chương: ${chapterName}` : "Chưa mở chương nào"}
      icon={<FileDown className="size-3.5 text-accent-300" />}
      footer={
        <>
          {result && (
            <button
              onClick={() => void api.openDataDir()}
              className="flex items-center gap-1.5 text-body-sm text-txt-mute hover:text-txt"
              title="Mở thư mục dữ liệu"
            >
              <FolderOpen className="size-3" />
              {result.files} tệp · {(result.bytes / 1048576).toFixed(1)} MB ·{" "}
              {(result.ms / 1000).toFixed(1)}s
            </button>
          )}
          <Button
            className="ml-auto"
            variant="primary"
            disabled={!chapterId || !dest || busy}
            onClick={() => void run()}
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <FileDown className="size-3.5" />}
            {busy ? "Đang xuất…" : "Xuất chương"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        <div>
          <Label>Định dạng</Label>
          <div className="mt-1.5">
            <Segmented value={format} options={FORMATS.map((f) => ({ value: f.value, label: f.label }))} onChange={setFormat} />
          </div>
          <p className="mt-1.5 text-caption text-txt-dim">
            {FORMATS.find((f) => f.value === format)?.hint}
          </p>
        </div>

        <div>
          <Label>Thư mục đích</Label>
          <div className="mt-1.5 flex gap-1.5">
            <input
              value={dest}
              onChange={(e) => setDest(e.target.value)}
              placeholder="Chọn thư mục để xuất…"
              className="h-8 min-w-0 flex-1 rounded-md bg-ink-900 px-2.5 text-body-sm text-txt outline-none ring-1 ring-inset ring-line placeholder:text-txt-dim focus:ring-accent-500/60"
            />
            <Button
              variant="subtle"
              onClick={() => void pickDir("Chọn thư mục xuất bản").then((d) => d && setDest(d))}
            >
              <FolderOpen className="size-3.5" />
              Chọn
            </Button>
          </div>
        </div>

        <div className="flex flex-col gap-1.5 rounded-md bg-ink-900/50 p-2.5 ring-1 ring-inset ring-line-soft">
          <CheckField
            checked={bakeText}
            onCheckedChange={setBakeText}
            label="Vẽ chữ bản dịch lên ảnh"
            description="Dùng font đang chọn ở panel Chữ; tắt để xuất ảnh nền đã xoá chữ."
          />
          <CheckField
            checked={useCleaned}
            onCheckedChange={setUseCleaned}
            label="Lấy nền đã xoá chữ (LaMa)"
            description="Trang chưa vá thì tự dùng ảnh gốc."
          />
          <CheckField
            checked={includeUntranslated}
            onCheckedChange={setIncludeUntranslated}
            label="Trang chưa dịch vẫn vẽ chữ gốc"
            description="Mặc định bỏ trống phần chưa dịch."
          />
        </div>

        {result && (
          <div className="info-box p-2.5">
            <p className="flex items-center gap-1.5 text-body-sm font-medium text-txt">
              <CheckCircle2 className="size-3.5" />
              Xuất xong
            </p>
            <p className="mt-1 break-all font-mono text-caption text-txt-mute">{result.path}</p>
          </div>
        )}
      </div>
    </Shell>
  );
}

// ---------------------------------------------------------------------------
// Cắt / ghép trang
// ---------------------------------------------------------------------------

function PagesDialog({ open }: { open: boolean }) {
  const currentPage = useAppStore((s) => s.currentPage);
  const totalPages = useAppStore((s) => s.totalPages);
  const splitPage = useAppStore((s) => s.splitPage);
  const mergePages = useAppStore((s) => s.mergePages);
  const [parts, setParts] = useState(2);
  const [axis, setAxis] = useState<"v" | "h">("v");
  const [mergeCount, setMergeCount] = useState(2);
  const [mergeAxis, setMergeAxis] = useState<"h" | "v">("h");
  const [gap, setGap] = useState(0);
  const [busy, setBusy] = useState<"split" | "merge" | null>(null);

  const canMerge = currentPage + mergeCount - 1 <= totalPages;

  return (
    <Shell
      open={open}
      title="Cắt / ghép trang"
      sub={`Đang ở trang ${currentPage}/${totalPages || 0} · ảnh gốc không bị xoá`}
      icon={<Crop className="size-3.5 text-accent-300" />}
    >
      <div className="flex flex-col gap-4">
        <section className="rounded-lg bg-ink-900/50 p-3 ring-1 ring-inset ring-line-soft">
          <p className="text-body font-semibold text-txt">Cắt trang hiện tại</p>
          <p className="mt-0.5 text-caption leading-relaxed text-txt-dim">
            Trang đôi scan bị dính → cắt dọc. Webtoon dài → cắt ngang thành nhiều khúc.
            Khối chữ được chia theo tâm khối nên bản dịch đã làm vẫn giữ.
          </p>
          <div className="mt-2.5">
            <Segmented
              value={axis}
              options={[
                { value: "v", label: "Dọc — trái / phải" },
                { value: "h", label: "Ngang — trên / dưới" },
              ]}
              onChange={setAxis}
            />
          </div>
          <div className="mt-2 flex items-center gap-2.5">
            <span className="w-14 shrink-0 text-caption text-txt-dim">Số phần</span>
            <Range value={parts} min={2} max={8} step={1} onChange={setParts} aria-label="Số phần" />
            <span className="w-6 shrink-0 text-right text-body-sm tabular-nums text-txt-mute">
              {parts}
            </span>
            <Button
              variant="primary"
              className="shrink-0"
              disabled={busy !== null || !totalPages}
              onClick={async () => {
                setBusy("split");
                await splitPage({ axis, parts });
                setBusy(null);
              }}
            >
              {busy === "split" ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Crop className="size-3.5" />
              )}
              Cắt trang
            </Button>
          </div>
        </section>

        <section className="rounded-lg bg-ink-900/50 p-3 ring-1 ring-inset ring-line-soft">
          <p className="text-body font-semibold text-txt">Ghép với các trang sau</p>
          <p className="mt-0.5 text-caption leading-relaxed text-txt-dim">
            Ghép trang đang xem với N trang liền sau thành một ảnh — dùng khi bản scan bị
            tách vụn, hoặc muốn gộp spread.
          </p>
          <div className="mt-2.5">
            <Segmented
              value={mergeAxis}
              options={[
                { value: "h", label: "Cạnh nhau" },
                { value: "v", label: "Chồng dọc" },
              ]}
              onChange={setMergeAxis}
            />
          </div>
          <div className="mt-2 flex items-center gap-2.5">
            <span className="w-14 shrink-0 text-caption text-txt-dim">Số trang</span>
            <Range
              value={mergeCount}
              min={2}
              max={8}
              step={1}
              onChange={setMergeCount}
              aria-label="Số trang ghép"
            />
            <span className="w-6 shrink-0 text-right text-body-sm tabular-nums text-txt-mute">
              {mergeCount}
            </span>
            <span className="w-8 shrink-0 text-caption text-txt-dim">Khe</span>
            <Range value={gap} min={0} max={80} step={2} onChange={setGap} aria-label="Khe" />
            <span className="w-7 shrink-0 text-right text-body-sm tabular-nums text-txt-mute">
              {gap}
            </span>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span className="flex-1 text-caption leading-relaxed text-txt-dim">
              {canMerge
                ? `Ghép trang ${currentPage}–${currentPage + mergeCount - 1}`
                : "Không đủ trang phía sau để ghép"}
            </span>
            <Button
              variant="subtle"
              className="shrink-0"
              disabled={busy !== null || !canMerge}
              onClick={async () => {
                setBusy("merge");
                await mergePages({ axis: mergeAxis, count: mergeCount, gap });
                setBusy(null);
              }}
            >
              {busy === "merge" ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Layers className="size-3.5" />
              )}
              Ghép trang
            </Button>
          </div>
        </section>

        <p className="text-caption leading-relaxed text-txt-dim">
          Tệp mới được ghi thêm cạnh ảnh gốc (hậu tố <span className="font-mono">_cat1</span>,{" "}
          <span className="font-mono">_ghep</span>); ảnh gốc vẫn còn trên đĩa.
        </p>
      </div>
    </Shell>
  );
}

// ---------------------------------------------------------------------------
// Soát lỗi
// ---------------------------------------------------------------------------

const KIND_LABEL: Record<string, string> = {
  empty: "Thiếu bản dịch",
  same: "Trùng chữ gốc",
  long: "Quá dài",
  short: "Quá ngắn",
  "no-blocks": "Trang trống",
  "no-source": "Thiếu chữ gốc",
};

function QcDialog({ open }: { open: boolean }) {
  const qc = useAppStore((s) => s.qc);
  const qcBusy = useAppStore((s) => s.qcBusy);
  const scanQc = useAppStore((s) => s.scanQc);
  const replaceInChapter = useAppStore((s) => s.replaceInChapter);
  const setPage = useAppStore((s) => s.setPage);
  const [filter, setFilter] = useState<string>("all");
  const [find, setFind] = useState("");
  const [replace, setReplace] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [pageOnly, setPageOnly] = useState(false);

  useEffect(() => {
    if (open && !qc) void scanQc();
  }, [open, qc, scanQc]);

  const issues = useMemo(
    () => (qc?.issues ?? []).filter((i) => filter === "all" || i.kind === filter),
    [qc, filter],
  );
  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const i of qc?.issues ?? []) m[i.kind] = (m[i.kind] ?? 0) + 1;
    return m;
  }, [qc]);

  return (
    <Shell
      open={open}
      wide
      title="Soát lỗi bản dịch"
      sub={
        qc
          ? `${qc.pages} trang · ${qc.blocks} khối · ${qc.translated} đã dịch · ${qc.issues.length} cảnh báo`
          : "Quét toàn chương để tìm chỗ còn thiếu"
      }
      icon={<Search className="size-3.5 text-accent-300" />}
      footer={
        <>
          <div className="flex items-center gap-1.5">
            <input
              value={find}
              onChange={(e) => setFind(e.target.value)}
              placeholder="Tìm trong bản dịch…"
              className="h-7 w-[150px] rounded-md bg-ink-900 px-2 text-body-sm text-txt outline-none ring-1 ring-inset ring-line focus:ring-accent-500/60"
            />
            <input
              value={replace}
              onChange={(e) => setReplace(e.target.value)}
              placeholder="Thay bằng…"
              className="h-7 w-[150px] rounded-md bg-ink-900 px-2 text-body-sm text-txt outline-none ring-1 ring-inset ring-line focus:ring-accent-500/60"
            />
            <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-caption text-txt-mute">
              <input
                type="checkbox"
                checked={matchCase}
                onChange={(e) => setMatchCase(e.target.checked)}
                className="size-3 shrink-0 accent-accent-500"
              />
              Hoa/thường
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-caption text-txt-mute">
              <input
                type="checkbox"
                checked={pageOnly}
                onChange={(e) => setPageOnly(e.target.checked)}
                className="size-3 shrink-0 accent-accent-500"
              />
              Trang này
            </label>
            <Button
              size="sm"
              variant="subtle"
              disabled={!find}
              onClick={() => void replaceInChapter({ find, replace, matchCase, pageOnly })}
            >
              Thay
            </Button>
          </div>
          <Button className="ml-auto" size="sm" variant="primary" disabled={qcBusy} onClick={() => void scanQc()}>
            {qcBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Search className="size-3.5" />}
            Quét lại
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2.5">
        <div className="flex flex-wrap gap-1">
          <Chip active={filter === "all"} onClick={() => setFilter("all")} label={`Tất cả · ${qc?.issues.length ?? 0}`} />
          {Object.entries(counts).map(([k, n]) => (
            <Chip
              key={k}
              active={filter === k}
              onClick={() => setFilter(k)}
              label={`${KIND_LABEL[k] ?? k} · ${n}`}
            />
          ))}
        </div>

        {qcBusy && (
          <p className="flex items-center gap-2 py-6 text-body-sm text-txt-dim">
            <Loader2 className="size-4 animate-spin" /> Đang quét toàn chương…
          </p>
        )}

        {!qcBusy && !qc && (
          <p className="py-6 text-center text-body-sm text-txt-dim">
            Chưa có dữ liệu — mở một chương rồi bấm “Quét lại”.
          </p>
        )}

        {!qcBusy && qc && issues.length === 0 && (
          <p className="flex items-center gap-2 py-6 text-body-sm text-txt-dim">
            <CheckCircle2 className="size-4 text-txt-mute" /> Không thấy vấn đề nào trong bộ lọc này.
          </p>
        )}

        <div className="flex flex-col gap-1">
          {issues.slice(0, 300).map((i, idx) => (
            <IssueRow
              key={`${i.pageId}-${i.blockId}-${idx}`}
              issue={i}
              onJump={() => {
                setPage(i.pagePosition);
              }}
            />
          ))}
        </div>
        {issues.length > 300 && (
          <p className="text-caption text-txt-dim">Hiện 300 / {issues.length} cảnh báo.</p>
        )}
      </div>
    </Shell>
  );
}

function Chip({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "h-[22px] rounded-md px-2 text-caption font-medium transition",
        active
          ? "bg-white/[0.09] text-txt"
          : "text-txt-mute ring-1 ring-inset ring-line-soft hover:bg-white/[0.05] hover:text-txt-soft",
      )}
    >
      {label}
    </button>
  );
}

function IssueRow({ issue, onJump }: { issue: QcIssue; onJump: () => void }) {
  const tone =
    issue.kind === "empty" || issue.kind === "no-blocks"
      ? "text-txt"
      : issue.kind === "same"
        ? "text-txt-soft"
        : "text-txt-mute";
  return (
    <button
      onClick={onJump}
      className="flex w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-left transition hover:bg-white/[0.04]"
    >
      <span className="mt-[1px] w-11 shrink-0 text-caption tabular-nums text-txt-dim">
        tr.{issue.pagePosition}
      </span>
      <span className={cn("w-[86px] shrink-0 text-caption font-medium", tone)}>
        {KIND_LABEL[issue.kind] ?? issue.kind}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body-sm text-txt-soft">
          {issue.sourceText || "—"}
          <span className="mx-1 text-txt-dim">→</span>
          {issue.targetText || "—"}
        </span>
        <span className="block truncate text-caption text-txt-dim">{issue.detail}</span>
      </span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// PSD
// ---------------------------------------------------------------------------

function PsdDialog({ open }: { open: boolean }) {
  const psdExportPage = useAppStore((s) => s.psdExportPage);
  const psdImportFile = useAppStore((s) => s.psdImportFile);
  const [bakeText, setBakeText] = useState(true);
  const [dest, setDest] = useState("");
  const [busy, setBusy] = useState<"in" | "out" | null>(null);
  const [out, setOut] = useState<{ path: string; layers: number; bytes: number } | null>(null);

  const doExport = async () => {
    setBusy("out");
    const res = await psdExportPage({ dest, bakeText });
    setBusy(null);
    if (res) setOut({ path: res.path, layers: res.layers, bytes: res.bytes });
  };

  const doImport = async () => {
    if (!inTauri) return;
    const { open: openFile } = await import("@tauri-apps/plugin-dialog");
    const file = await openFile({
      multiple: false,
      title: "Chọn tệp PSD",
      filters: [{ name: "Photoshop", extensions: ["psd"] }],
    });
    if (typeof file !== "string") return;
    setBusy("in");
    await psdImportFile(file);
    setBusy(null);
  };

  return (
    <Shell
      open={open}
      title="PSD Interop"
      sub="Xuất trang thành PSD nhiều layer · nhập PSD thành trang mới"
      icon={<Layers className="size-3.5 text-accent-300" />}
    >
      <div className="flex flex-col gap-3.5">
        <section className="rounded-lg bg-ink-900/50 p-3 ring-1 ring-inset ring-line-soft">
          <p className="text-body font-semibold text-txt">Xuất trang hiện tại</p>
          <p className="mt-0.5 text-caption leading-relaxed text-txt-dim">
            Hai layer: <span className="font-mono">Nen</span> (ảnh đã vá chữ) và{" "}
            <span className="font-mono">Chu</span> (bản dịch trên nền trong suốt). Kênh ghi
            không nén nên tệp lớn hơn PNG.
          </p>
          <div className="mt-2.5 flex items-center gap-1.5">
            <input
              value={dest}
              onChange={(e) => setDest(e.target.value)}
              placeholder="Để trống = ghi cạnh ảnh trang"
              className="h-8 min-w-0 flex-1 rounded-md bg-ink-900 px-2.5 text-body-sm text-txt outline-none ring-1 ring-inset ring-line placeholder:text-txt-dim focus:ring-accent-500/60"
            />
            <Button variant="subtle" onClick={() => void pickDir("Chọn thư mục xuất PSD").then((d) => d && setDest(d))}>
              <FolderOpen className="size-3.5" />
              Chọn
            </Button>
            <Button variant="primary" disabled={busy !== null} onClick={() => void doExport()}>
              {busy === "out" ? <Loader2 className="size-3.5 animate-spin" /> : <FileDown className="size-3.5" />}
              Xuất PSD
            </Button>
          </div>
          <div className="mt-1.5">
            <CheckField
              checked={bakeText}
              onCheckedChange={setBakeText}
              label="Tạo layer Chữ từ bản dịch"
            />
          </div>
          {out && (
            <p className="mt-2 break-all font-mono text-caption text-txt-mute">
              {out.path} · {out.layers} layer · {(out.bytes / 1048576).toFixed(1)} MB
            </p>
          )}
        </section>

        <section className="rounded-lg bg-ink-900/50 p-3 ring-1 ring-inset ring-line-soft">
          <p className="text-body font-semibold text-txt">Nhập PSD</p>
          <p className="mt-0.5 text-caption leading-relaxed text-txt-dim">
            Lấy ảnh gộp (flattened) của tệp PSD và chèn thành trang mới ngay sau trang đang
            xem. Hỗ trợ PSD 8-bit RGB, nén raw hoặc RLE.
          </p>
          <Button className="mt-2.5" variant="subtle" disabled={busy !== null} onClick={() => void doImport()}>
            {busy === "in" ? <Loader2 className="size-3.5 animate-spin" /> : <FolderOpen className="size-3.5" />}
            Chọn tệp PSD…
          </Button>
        </section>
      </div>
    </Shell>
  );
}

// ---------------------------------------------------------------------------
// Chạy hàng loạt
// ---------------------------------------------------------------------------

function BatchDialog({ open }: { open: boolean }) {
  const chapters = useAppStore((s) => s.chapters);
  const batch = useAppStore((s) => s.batch);
  const startBatch = useAppStore((s) => s.startBatch);
  const cancelBatch = useAppStore((s) => s.cancelBatch);
  const [picked, setPicked] = useState<string[]>([]);

  useEffect(() => {
    if (open && picked.length === 0) setPicked(chapters.map((c) => c.id));
  }, [open, chapters, picked.length]);

  const status = (id: string) =>
    batch.done.includes(id)
      ? "done"
      : batch.failed.includes(id)
        ? "failed"
        : batch.current === id
          ? "running"
          : picked.includes(id)
            ? "queued"
            : "skip";

  return (
    <Shell
      open={open}
      wide
      title="Chạy hàng loạt"
      sub="Dịch nhiều chương liên tiếp, tự chuyển chương, dùng đúng pipeline đang cấu hình"
      icon={<Sparkles className="size-3.5 text-accent-300" />}
      footer={
        <>
          <p className="text-caption text-txt-dim">
            {batch.running
              ? `Đang chạy · ${batch.done.length}/${batch.ids.length} chương`
              : `${picked.length} chương được chọn`}
          </p>
          {batch.running ? (
            <Button className="ml-auto" variant="danger" onClick={cancelBatch}>
              <Square className="size-3" fill="currentColor" strokeWidth={0} />
              Dừng sau chương này
            </Button>
          ) : (
            <Button
              className="ml-auto"
              variant="primary"
              disabled={!picked.length}
              onClick={() => void startBatch(picked)}
            >
              <Play className="size-3.5" />
              Bắt đầu
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" onClick={() => setPicked(chapters.map((c) => c.id))}>
            Chọn tất cả
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setPicked([])}>
            Bỏ chọn
          </Button>
          <span className="ml-auto text-caption text-txt-dim">
            {chapters.length} chương trong dự án
          </span>
        </div>
        <div className="flex flex-col gap-0.5">
          {chapters.map((c) => {
            const st = status(c.id);
            return (
              <label
                key={c.id}
                className={cn(
                  "flex items-center gap-2.5 rounded-md px-2 py-1.5 transition",
                  st === "running" ? "bg-accent-500/10" : "hover:bg-white/[0.04]",
                )}
              >
                <input
                  type="checkbox"
                  disabled={batch.running}
                  checked={picked.includes(c.id)}
                  onChange={(e) =>
                    setPicked((p) =>
                      e.target.checked ? [...p, c.id] : p.filter((x) => x !== c.id),
                    )
                  }
                  className="accent-accent-500"
                />
                <span className="min-w-0 flex-1 truncate text-body-sm text-txt-soft">{c.name}</span>
                <span className="text-caption tabular-nums text-txt-dim">{c.pageCount} tr</span>
                <span className="w-[74px] text-right text-caption">
                  {st === "done" && <span className="text-txt-mute">xong</span>}
                  {st === "failed" && <span className="text-txt">lỗi</span>}
                  {st === "running" && (
                    <span className="inline-flex items-center gap-1 text-accent-300">
                      <Loader2 className="size-2.5 animate-spin" /> đang dịch
                    </span>
                  )}
                  {st === "queued" && <span className="text-txt-dim">chờ</span>}
                </span>
              </label>
            );
          })}
          {chapters.length === 0 && (
            <p className="py-6 text-center text-body-sm text-txt-dim">
              Dự án này chưa có chương nào.
            </p>
          )}
        </div>
        <p className="info-box mt-1 flex items-start gap-1.5 p-2 text-caption leading-relaxed text-txt-dim">
          <AlertTriangle className="mt-[1px] size-3 shrink-0" />
          Mỗi chương chạy đúng pipeline đang bật: OCR (nếu trang chưa có khối) → dịch → vá
          chữ gốc → chèn bản dịch. Lỗi một chương không dừng các chương sau.
        </p>
      </div>
    </Shell>
  );
}

// ---------------------------------------------------------------------------
// Điểm vào duy nhất — gắn vào App
// ---------------------------------------------------------------------------

export function ToolDialogs() {
  const dialog = useAppStore((s) => s.toolDialog);
  return (
    <>
      <ExportDialog open={dialog === "export"} />
      <PagesDialog open={dialog === "pages"} />
      <QcDialog open={dialog === "qc"} />
      <PsdDialog open={dialog === "psd"} />
      <BatchDialog open={dialog === "batch"} />
    </>
  );
}

/** Nút "Vẽ lại bong bóng" — dùng chung ở panel AI và trang Công cụ. */
export function RedrawBubblesButton({ className }: { className?: string }) {
  const redrawBubbles = useAppStore((s) => s.redrawBubbles);
  const busyErase = useAppStore((s) => s.busyErase);
  const busyRender = useAppStore((s) => s.busyRender);
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="subtle"
      size="sm"
      className={className}
      disabled={busy || busyErase || busyRender}
      onClick={async () => {
        setBusy(true);
        await redrawBubbles();
        setBusy(false);
      }}
      title="Vá nền rồi vẽ lại bong bóng sạch quanh khối thoại"
    >
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Wand2 className="size-3.5" />}
      Vẽ lại bong bóng
    </Button>
  );
}
