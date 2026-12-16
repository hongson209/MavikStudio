import { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  FileArchive,
  FolderOpen,
  Globe,
  ImagePlus,
  Link2,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select-field";
import { CheckField } from "@/components/ui/check-field";
import { api, inTauri, type ScanResult } from "@/lib/bridge";
import { useAppStore } from "@/store/useAppStore";
import { ProjectDeleteButton } from "./project-delete-button";

const SOURCES = [
  { key: "files", label: "Tệp ảnh", icon: ImagePlus, hint: "PNG, JPG, WEBP" },
  { key: "folder", label: "Thư mục", icon: FolderOpen, hint: "Cả bộ truyện" },
  { key: "zip", label: "ZIP / CBZ", icon: FileArchive, hint: "Nén sẵn" },
  { key: "url", label: "Dán link", icon: Link2, hint: "Từ web truyện" },
] as const;

function fmtWhen(ts: number): string {
  if (!ts) return "—";
  const diff = Date.now() - ts;
  const m = Math.floor(diff / 60000);
  if (m < 1) return "Vừa xong";
  if (m < 60) return `${m} phút trước`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} giờ trước`;
  const d = Math.floor(h / 24);
  if (d === 1) return "Hôm qua";
  if (d < 30) return `${d} ngày trước`;
  return new Date(ts).toLocaleDateString("vi-VN");
}

export function ImportView() {
  const source = useAppStore((s) => s.importSource);
  const openImport = useAppStore((s) => s.openImport);
  const projects = useAppStore((s) => s.projects);
  const loadProjects = useAppStore((s) => s.loadProjects);
  const applyImport = useAppStore((s) => s.applyImport);
  const openProject = useAppStore((s) => s.openProject);
  const setNav = useAppStore((s) => s.setNav);
  const toast = useAppStore((s) => s.toast);
  const patchSettings = useAppStore((s) => s.patchSettings);

  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [recursive, setRecursive] = useState(true);
  const [filterJunk, setFilterJunk] = useState(true);
  const [detectLang, setDetectLang] = useState(true);
  const [order, setOrder] = useState("name");
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [pickedDir, setPickedDir] = useState<string | null>(null);
  const [archive, setArchive] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string>("");

  const current = SOURCES.find((s) => s.key === source)!;
  const SourceIcon = current.icon;

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  /**
   * Ảnh rác: tên chứa các từ hay gặp của logo nhóm dịch / quảng cáo / trang trắng.
   * Chỉ lọc theo tên tệp — không mở ảnh ra đoán nội dung, để nhập vẫn nhanh.
   */
  const JUNK = /(logo|watermark|banner|credit|creditpage|advert|sponsor|qr|scanlator|group|quangcao|trangtrang|blank|trang-?trang)/i;

  const dropJunk = <T extends { name: string } | string>(list: T[]): T[] =>
    filterJunk
      ? list.filter((item) => {
          const label = typeof item === "string" ? item.split(/[\\/]/).pop() ?? "" : item.name;
          return !JUNK.test(label);
        })
      : list;

  const pick = async (mode: "files" | "folder") => {
    if (!inTauri) {
      toast("Chọn tệp chỉ chạy trong ứng dụng desktop.", "error");
      return;
    }
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      if (mode === "folder") {
        const dir = await open({ directory: true, multiple: false, title: "Chọn thư mục truyện" });
        if (typeof dir !== "string") return;
        setPickedDir(dir);
        const res = await api.scanFolder(dir, recursive);
        const chapters = dropJunk(res.chapters);
        const images = dropJunk(res.images);
        const kept = chapters.reduce((n, c) => n + c.count, 0) + images.length;
        setScan({ chapters, images, total: kept });
        if (kept < res.total) {
          toast(`Đã bỏ ${res.total - kept} ảnh rác`, "info");
        }
        if (!name) {
          setName(dir.split(/[\\/]/).filter(Boolean).pop() ?? "");
        }
        if (!res.total) toast("Thư mục không có ảnh nào.", "error");
      } else {
        const files = await open({
          multiple: true,
          title: "Chọn ảnh truyện",
          filters: [{ name: "Ảnh", extensions: ["png", "jpg", "jpeg", "webp", "bmp"] }],
        });
        if (!files) return;
        const list = Array.isArray(files) ? files : [files];
        const images = dropJunk(await api.scanPaths(list));
        setPickedDir(list[0] ?? null);
        setScan({ chapters: [], images, total: images.length });
        if (!name && list[0]) {
          setName(list[0].split(/[\\/]/).slice(-2, -1)[0] ?? "");
        }
      }
    } catch (e) {
      toast(String(e), "error");
    }
  };

  const pickArchive = async () => {
    if (!inTauri) {
      toast("Chọn tệp chỉ chạy trong ứng dụng desktop.", "error");
      return;
    }
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const file = await open({
        multiple: false,
        title: "Chọn tệp truyện nén",
        filters: [{ name: "Truyện nén", extensions: ["zip", "cbz"] }],
      });
      if (typeof file !== "string") return;
      setArchive(file);
      const stem = file.split(/[\\/]/).pop()?.replace(/\.(zip|cbz)$/i, "") ?? "";
      if (!name) setName(stem);
    } catch (e) {
      toast(String(e), "error");
    }
  };

  const doImport = async () => {
    if (source === "url" && !url.trim()) {
      toast("Dán link ảnh hoặc link tệp .zip/.cbz trước.", "error");
      return;
    }
    if (source === "zip" && !archive) {
      toast("Chọn tệp .zip hoặc .cbz trước.", "error");
      return;
    }
    if ((source === "files" || source === "folder") && (!scan || !pickedDir)) {
      toast("Hãy chọn thư mục hoặc ảnh trước.", "error");
      return;
    }
    setBusy(true);
    setProgress("Đang đọc và ghi dữ liệu…");
    try {
      const res =
        source === "url"
          ? await api.importUrl(url.trim(), name || null)
          : source === "zip"
            ? await api.importArchive(archive!, name || null)
            : source === "folder"
              ? await api.importFolder(pickedDir!, name || null, recursive)
              : await api.importImages(scan!.images, name || "Bộ truyện mới", null);
      await applyImport(res.project, res.chapters);
      if (detectLang) patchSettings({ autoDetect: true });
      if (res.added === 0) {
        toast(
          `Truyện này đã có trong thư viện — ${res.chapters.length} chương, không thêm bản trùng.`,
          "info",
        );
      } else {
        toast(
          `Đã nhập ${res.added} chương · ${res.project.pages} trang`,
          "ok",
        );
      }
      setNav("home");
    } catch (e) {
      toast(String(e), "error");
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  const totalPages = scan?.total ?? 0;
  const chapterCount = scan?.chapters.length ?? (totalPages ? 1 : 0);

  return (
    <main className="view-enter relative flex min-w-0 flex-1 flex-col overflow-hidden bg-texture p-5">
      <div className="bg-texture-veil pointer-events-none absolute inset-0" />
      <div className="relative flex min-h-0 flex-1 flex-col">
      <header className="mb-4 shrink-0">
        <h1 className="text-title font-semibold tracking-[-0.015em] text-white">Nhập truyện</h1>
        <p className="mt-1 text-body-sm text-txt-dim">
          Thêm ảnh, thư mục hoặc link truyện — Mavik tự nhận diện chương và ngôn ngữ.
        </p>
      </header>

      <div className="grid min-h-[404px] flex-[1.25] grid-cols-[1fr_312px] gap-3 lg:max-h-[560px]">
        <section className="card flex min-h-0 flex-col overflow-hidden">
          <div className="flex h-[38px] shrink-0 items-center gap-1 border-b border-line-soft px-2">
            {SOURCES.map(({ key, label, icon: Icon, hint }) => (
              <button
                key={key}
                onClick={() => openImport(key)}
                title={hint}
                className={cn(
                  "flex h-[26px] items-center gap-1.5 rounded-md px-2.5 text-body-sm font-medium transition-colors",
                  source === key
                    ? "bg-accent-500/14 text-accent-200"
                    : "text-txt-mute hover:bg-white/[0.05] hover:text-txt-soft",
                )}
              >
                <Icon className="size-3.5" />
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-1 flex-col p-3">
            {source === "url" ? (
              <div className="rounded-lg bg-ink-900 p-3 ring-1 ring-inset ring-line-soft">
                <label className="mb-1.5 block text-body-sm font-medium text-txt-mute">
                  Link ảnh hoặc link tệp .zip / .cbz
                </label>
                <div className="flex gap-2">
                  <div className="field flex h-9 flex-1 items-center gap-2 px-2.5">
                    <Globe className="size-3.5 shrink-0 text-txt-dim" />
                    <input
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="https://…/chuong-01.zip"
                      className="min-w-0 flex-1 bg-transparent text-body text-txt outline-none placeholder:text-txt-dim/70"
                    />
                  </div>
                  <Button
                    variant="primary"
                    size="md"
                    className="h-9 px-3 text-body"
                    disabled={busy || !url.trim()}
                    onClick={() => void doImport()}
                  >
                    <Upload className="size-3.5" />
                    Tải về
                  </Button>
                </div>
                <p className="mt-2 flex items-start gap-1.5 text-caption leading-relaxed text-txt-dim">
                  <AlertCircle className="mt-[1px] size-3 shrink-0" />
                  Dán đường dẫn ảnh, tệp nén (ZIP/CBZ), hoặc một trang đọc truyện —
                  ảnh trong trang sẽ được tải về và nhập thành một chương.
                </p>
              </div>
            ) : source === "zip" ? (
              <div className="rounded-lg bg-ink-900 p-3 ring-1 ring-inset ring-line-soft">
                <label className="mb-1.5 block text-body-sm font-medium text-txt-mute">
                  Tệp truyện nén (.zip / .cbz)
                </label>
                <div className="flex gap-2">
                  <div className="field flex h-9 min-w-0 flex-1 items-center gap-2 px-2.5">
                    <FileArchive className="size-3.5 shrink-0 text-txt-dim" />
                    <span className="truncate text-body text-txt-soft">
                      {archive ?? "Chưa chọn tệp"}
                    </span>
                  </div>
                  <Button variant="subtle" size="md" className="h-9 px-3 text-body" onClick={pickArchive}>
                    <FolderOpen className="size-3.5" />
                    Chọn tệp
                  </Button>
                  <Button
                    variant="primary"
                    size="md"
                    className="h-9 px-3 text-body"
                    disabled={busy || !archive}
                    onClick={() => void doImport()}
                  >
                    <Upload className="size-3.5" />
                    Nhập
                  </Button>
                </div>
                <p className="mt-2 flex items-start gap-1.5 text-caption leading-relaxed text-txt-dim">
                  <AlertCircle className="mt-[1px] size-3 shrink-0" />
                  Ảnh trong tệp được giải nén ra thư mục dữ liệu; thư mục con trong tệp
                  thành chương.
                </p>
              </div>
            ) : (
              <div
                className={cn(
                  "group grid min-h-[268px] flex-1 place-items-center rounded-lg border border-dashed transition-colors",
                  scan
                    ? "border-accent-500/40 bg-accent-500/[0.03]"
                    : "border-line bg-ink-900 hover:border-accent-500/40",
                )}
              >
                <div className="flex flex-col items-center gap-2.5 text-center">
                  {scan ? (
                    <>
                      <span className="grid size-10 place-items-center rounded-lg bg-white/[0.05] text-txt-mute ring-1 ring-inset ring-line-soft">
                        <CheckCircle2 className="size-[18px]" strokeWidth={1.9} />
                      </span>
                      <p className="text-lead font-medium text-txt-soft">
                        {totalPages} trang · {chapterCount} chương
                      </p>
                      <p className="max-w-[320px] truncate text-body-sm text-txt-dim">
                        {pickedDir}
                      </p>
                      <div className="mt-1 flex gap-2">
                        <Button
                          variant="subtle"
                          size="sm"
                          className="h-7"
                          onClick={() => pick(source === "folder" ? "folder" : "files")}
                        >
                          <FolderOpen className="size-3" />
                          Chọn lại
                        </Button>
                        <Button
                          variant="subtle"
                          size="sm"
                          className="h-7"
                          onClick={() => {
                            setScan(null);
                            setPickedDir(null);
                          }}
                        >
                          <Trash2 className="size-3" />
                          Bỏ chọn
                        </Button>
                      </div>
                    </>
                  ) : (
                    <>
                      <span className="grid size-10 place-items-center rounded-lg bg-white/[0.04] text-txt-mute transition-colors group-hover:text-accent-300">
                        <SourceIcon className="size-[18px]" strokeWidth={1.8} />
                      </span>
                      <p className="text-lead font-medium text-txt-soft">
                        Kéo {current.label.toLowerCase()} vào đây
                      </p>
                      <p className="text-body-sm text-txt-dim">{current.hint}</p>
                      <div className="mt-1 flex gap-2">
                        <Button
                          variant="primary"
                          size="sm"
                          className="h-7"
                          onClick={() => pick(source === "folder" ? "folder" : "files")}
                        >
                          <FolderOpen className="size-3" />
                          Chọn {source === "folder" ? "thư mục" : "ảnh"}
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}

            <div className="mt-3 flex shrink-0 items-center gap-2 px-0.5">
              <Sparkles className="size-3.5 shrink-0 text-txt-dim" />
              <span className="text-caption leading-snug text-txt-dim">
                Ảnh được đọc kích thước thật và sắp xếp tự nhiên (page2 trước page10). Dữ liệu
                lưu trong SQLite, mở lại là còn nguyên.
              </span>
            </div>
          </div>
        </section>

        <section className="card flex min-h-0 flex-col p-3">
          <h3 className="mb-2 shrink-0 text-body font-semibold text-txt">Tuỳ chọn nhập</h3>

          <div className="grid shrink-0 grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-body-sm text-txt-mute">Tên bộ truyện</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Tự lấy theo tên thư mục"
                className="field h-8 w-full px-2.5 text-body-sm text-txt outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-body-sm text-txt-mute">Chương</label>
              <input
                defaultValue="Tự tách theo thư mục con"
                readOnly
                className="field h-8 w-full cursor-default px-2.5 text-body-sm text-txt-dim outline-none"
              />
            </div>
          </div>

          <div className="mt-2 shrink-0">
            <SelectField
              label="Thứ tự trang"
              value={order}
              options={[
                { value: "name", label: "Theo tên tệp (tự nhiên)" },
                { value: "time", label: "Theo thời gian" },
                { value: "num", label: "Theo số trong tên" },
              ]}
              onChange={setOrder}
              compact
            />
          </div>

          <div className="mt-2 flex shrink-0 flex-col gap-0">
            <CheckField
              checked={detectLang}
              label="Tự phát hiện ngôn ngữ"
              onCheckedChange={setDetectLang}
            />
            <CheckField
              checked={recursive}
              label="Tách chương theo thư mục con"
              onCheckedChange={setRecursive}
            />
            <CheckField
              checked={filterJunk}
              label="Lọc ảnh rác / watermark"
              onCheckedChange={setFilterJunk}
            />

          </div>

          <div className="mt-2 shrink-0 rounded-lg border border-line-soft bg-ink-900 p-2.5">
            <div className="mb-1 flex items-center gap-1.5">
              <Sparkles className="size-3 text-txt-dim" />
              <span className="text-caption font-medium text-txt-mute">
                {scan ? "Sẵn sàng nhập" : "Chưa chọn dữ liệu"}
              </span>
              {scan && (
                <span className="tag ml-auto">
                  <span className="dot dot-ok" />
                  {totalPages} ảnh
                </span>
              )}
            </div>
            <div className="flex flex-col gap-1 text-caption">
              {[
                ["Số trang", scan ? String(totalPages) : "—"],
                ["Chương", scan ? String(chapterCount) : "—"],
                ["Ước tính", scan ? `≈ ${Math.max(1, Math.round(totalPages * 1.5))} giây` : "—"],
              ].map(([k, v]) => (
                <div key={k} className="flex items-baseline">
                  <span className="text-txt-dim">{k}</span>
                  <span className="ml-auto font-medium tabular-nums text-txt-soft">{v}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-auto pt-3">
            <Button
              variant="primary"
              className="h-9 w-full justify-center text-body font-semibold"
              disabled={!scan || busy}
              onClick={doImport}
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
              {busy ? progress || "Đang nhập…" : "Nhập vào thư viện"}
            </Button>
          </div>
        </section>
      </div>

      <section className="card mt-3 flex min-h-[172px] flex-1 flex-col p-3">
        <div className="mb-2 flex shrink-0 items-center gap-2">
          <h3 className="text-body font-semibold text-txt">Thư viện gần đây</h3>
          <span className="rounded-sm bg-white/[0.05] px-1.5 text-caption tabular-nums text-txt-dim">
            {projects.length}
          </span>
          <button
            onClick={() => void loadProjects(true)}
            className="ml-auto text-caption text-txt-dim transition hover:text-txt-soft"
          >
            Làm mới
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-3 border-b border-line-soft pb-1.5 text-micro font-medium uppercase tracking-[0.06em] text-txt-dim/70">
          <span className="size-7 shrink-0" />
          <span className="min-w-0 flex-1">Bộ truyện</span>
          <span className="w-14 shrink-0 text-right">Trang</span>
          <span className="w-20 shrink-0 text-right">Cập nhật</span>
          <span className="w-[74px] shrink-0 text-center">Chương</span>
          <span className="size-4 shrink-0" />
        </div>

        <div className="scroll-thin flex flex-1 flex-col overflow-y-auto">
          {projects.length === 0 && (
            <div className="grid flex-1 place-items-center py-6 text-center">
              <div>
                <p className="text-body text-txt-mute">Thư viện đang trống</p>
                <p className="mt-1 text-caption text-txt-dim">
                  Nhập thư mục truyện đầu tiên để bắt đầu dịch.
                </p>
              </div>
            </div>
          )}
          {projects.map((r, i) => (
            <div
              key={r.id}
              className={cn("flex items-center gap-3 py-2", i !== 0 && "border-t border-line-soft/70")}
            >
              <span className="grid size-7 shrink-0 place-items-center rounded-md bg-white/[0.04] text-txt-dim">
                <FileArchive className="size-3.5" />
              </span>
              <button
                onClick={() => {
                  void openProject(r.id)
                    .then(() => setNav("home"))
                    .catch((e) => toast(`Không mở được dự án: ${String(e)}`, "error"));
                }}
                className="min-w-0 flex-1 text-left"
              >
                <p className="truncate text-body font-medium text-txt hover:text-accent-200">
                  {r.name}
                </p>
                <p className="truncate text-caption text-txt-dim">
                  {r.root || "Ảnh lẻ"} · {r.pages} trang
                </p>
              </button>
              <span className="w-14 shrink-0 text-right text-caption tabular-nums text-txt-mute">
                {r.pages}
              </span>
              <span className="w-20 shrink-0 text-right text-caption text-txt-dim">
                {fmtWhen(r.updatedAt)}
              </span>
              <span className="w-[74px] shrink-0 rounded-md bg-white/[0.05] px-1.5 py-0.5 text-center text-caption font-medium text-txt-mute">
                {r.chapters} chương
              </span>
              <ProjectDeleteButton id={r.id} name={r.name} />
            </div>
          ))}
        </div>
      </section>
      </div>
    </main>
  );
}
