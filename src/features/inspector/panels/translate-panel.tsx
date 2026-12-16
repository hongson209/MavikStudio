import { useEffect, useRef, useState } from "react";
import {
  ArrowLeftRight,
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  FileDown,
  FileUp,
  Loader2,
  RefreshCw,
  Search,
  Zap,
} from "lucide-react";
import { SelectField } from "@/components/ui/select-field";
import { CheckField } from "@/components/ui/check-field";
import { Tip } from "@/components/ui/tip";
import { cn } from "@/lib/utils";
import { FREE_ENGINES, LANGUAGES, TRANSLATION_STYLES } from "@/data/config";
import { useShallow } from "zustand/react/shallow";
import { useAppStore, type Settings } from "@/store/useAppStore";
import { ProviderList } from "@/features/providers/provider-list";
import { FreeEngines } from "@/features/providers/free-engines";
import { Divider, SectionLabel } from "../panel-kit";

/** Chọn model: có ô tìm kiếm nhanh vì provider thật có thể trả về hàng trăm model. */
function ModelPicker() {
  const { providers, activeProviderId, setProviderModel, fetchProviderModels } = useAppStore(
    useShallow((s) => ({
      providers: s.providers,
      activeProviderId: s.activeProviderId,
      setProviderModel: s.setProviderModel,
      fetchProviderModels: s.fetchProviderModels,
    })),
  );
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const pickerRef = useRef<HTMLDivElement>(null);

  // Bấm ra ngoài hoặc Esc là đóng danh sách model (trước đây chỉ đóng khi
  // chọn model hoặc bấm lại nút — bấm ra ngoài nó nằm lì ở đó).
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const active = providers.find((p) => p.id === activeProviderId);
  const models = active?.models ?? [];
  const q = query.trim().toLowerCase();
  const filtered = q ? models.filter((m) => m.toLowerCase().includes(q)) : models;
  const fetching = active?.state === "fetching";

  return (
    <div>
      <div className="mb-1.5 flex items-center gap-1.5">
        <span className="text-body font-medium text-txt-mute">Model</span>
        {active && (
          <Tip content="Lấy danh sách model thật từ endpoint đã cấu hình.">
            <button
              onClick={() => fetchProviderModels(active.id)}
              disabled={fetching}
              className="flex h-[17px] items-center gap-1 rounded-sm px-1 text-micro font-medium text-accent-300 ring-1 ring-inset ring-accent-500/30 transition hover:bg-accent-500/12 disabled:text-txt-dim"
            >
              {fetching ? (
                <Loader2 className="size-2.5 animate-spin" />
              ) : (
                <RefreshCw className="size-2.5" />
              )}
              Fetch model
            </button>
          </Tip>
        )}
      </div>

      <div className="relative" ref={pickerRef}>
        <button
          onClick={() => setOpen((v) => !v)}
          className="flex h-8 w-full items-center gap-2 rounded-lg bg-ink-800/80 px-2.5 text-left ring-1 ring-inset ring-line/70 transition hover:bg-ink-750"
        >
          <span className="min-w-0 flex-1 truncate font-mono text-body-sm text-txt">
            {active?.model || "Chưa có nhà cung cấp"}
          </span>
          <span className="shrink-0 text-micro text-txt-dim">
            {models.length > 0 ? `${models.length} model` : ""}
          </span>
          <ChevronDown
            className={cn("size-3.5 shrink-0 text-txt-dim transition", open && "rotate-180")}
          />
        </button>

        {open && active && (
          <div className="absolute left-0 right-0 top-[34px] z-20 overflow-hidden rounded-lg border border-line bg-ink-850 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.95)]">
            <div className="flex h-8 items-center gap-1.5 border-b border-line-soft px-2">
              <Search className="size-3 shrink-0 text-txt-dim" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm model nhanh…"
                className="min-w-0 flex-1 bg-transparent text-body-sm text-txt outline-none placeholder:text-txt-dim/60"
              />
            </div>
            <div className="scroll-thin max-h-[168px] overflow-y-auto p-1">
              {filtered.length === 0 && (
                <p className="px-2 py-3 text-center text-caption text-txt-dim">
                  Chưa có model. Bấm Fetch model.
                </p>
              )}
              {filtered.map((m) => (
                <button
                  key={m}
                  onClick={() => {
                    setProviderModel(active.id, m);
                    setOpen(false);
                    setQuery("");
                  }}
                  className={cn(
                    "flex h-7 w-full items-center rounded-md px-2 text-left font-mono text-body-sm transition",
                    m === active.model
                      ? "bg-accent-500/15 text-white"
                      : "text-txt-soft hover:bg-white/[0.06]",
                  )}
                >
                  <span className="truncate">{m}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function buildAiWebPrompt(settings: Settings): string {
  const dst = LANGUAGES.find((l) => l.value === settings.dstLang)?.label ?? settings.dstLang;
  const style = TRANSLATION_STYLES.find((s) => s.value === settings.style)?.label ?? settings.style;
  const ctxMap: Record<string, string> = {
    school: "Bối cảnh học đường: xưng hô cậu/tớ, thầy/cô.",
    wuxia: "Bối cảnh kiếm hiệp/cổ trang: từ Hán-Việt, xưng ta/ngươi/huynh/muội.",
    fantasy: "Bối cảnh dị giới/ma pháp: giữ tên kỹ năng ngắn, tự nhiên.",
    action: "Bối cảnh hành động: câu ngắn, dứt khoát.",
    romance: "Bối cảnh tình cảm: sắc thái mềm, đại từ thân mật.",
  };
  const parts = [
    `Hãy dịch các khối lời thoại truyện tranh trong tệp MAVIK-TXT dưới đây sang ${dst} (${style}).`,
    ctxMap[settings.context] ?? "",
    settings.glossary.trim()
      ? `Thuật ngữ bắt buộc (nguồn=đích):\n${settings.glossary.trim()}`
      : "",
    [
      "QUY TẮC ĐỊNH DẠNG BẮT BUỘC:",
      "1. Giữ nguyên 3 dòng đầu (MAVIK-TXT 1, CHAPTER ..., TARGET ...).",
      "2. Với mỗi khối, giữ nguyên dòng [số|uuid], dòng TRANG ... và dòng GOC \"...\" (không xoá ngoặc kép, không sửa hay dịch chữ trong GOC).",
      "3. Chỉ điền bản dịch ngắn gọn (vừa bong bóng thoại) ngay bên dưới dòng DICH:.",
      "4. Không thêm lời chào, giải thích, chú thích hay bọc trong ``` markdown.",
      "5. Trả về toàn bộ văn bản thuần để tôi lưu thành tệp .txt (UTF-8) và nhập lại vào Mavik Studio.",
    ].join("\n"),
  ].filter(Boolean);
  return parts.join("\n\n");
}

export function TranslatePanel() {
  const hasChapter = useAppStore((s) => Boolean(s.activeChapterId));
  const textExchangeBusy = useAppStore((s) => s.textExchangeBusy);
  const translating = useAppStore((s) => Boolean(s.jobId));
  const exchangeTranscript = useAppStore((s) => s.exchangeTranscript);
  const toast = useAppStore((s) => s.toast);
  const [promptCopied, setPromptCopied] = useState(false);
  const {
    settings,
    patchSettings,
    swapLangs,
    providers,
    activeProviderId,
    freeEngine,
    setFreeEngine,
    setActiveProvider,
  } = useAppStore(
    useShallow((s) => ({
      settings: s.settings,
      patchSettings: s.patchSettings,
      swapLangs: s.swapLangs,
      providers: s.providers,
      activeProviderId: s.activeProviderId,
      freeEngine: s.freeEngine,
      setFreeEngine: s.setFreeEngine,
      setActiveProvider: s.setActiveProvider,
    })),
  );
  const [advanced, setAdvanced] = useState(false);
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const [connect, setConnect] = useState(false);
  const srcCode = settings.autoDetect ? "auto" : settings.srcLang;

  return (
    <div className="flex flex-col">
      <SelectField
        label="Dịch bằng"
        value={settings.service === "ai" && activeProviderId ? `api:${activeProviderId}` : `free:${freeEngine ?? "google"}`}
        options={[
          ...FREE_ENGINES.filter((engine) => engine.kind === "translate").map((engine) => ({
            value: `free:${engine.id}`, label: `${engine.name} · Không cần key`,
          })),
          ...providers.map((provider) => ({ value: `api:${provider.id}`, label: provider.name })),
        ]}
        onChange={(value) => value.startsWith("api:") ? setActiveProvider(value.slice(4)) : setFreeEngine(value.slice(5))}
        compact
      />
      <div className="h-2" />

      <ProviderList />

      {settings.service === "ai" && providers.length > 0 && <div className="mt-2"><ModelPicker /></div>}

      <Divider />

      <SectionLabel>Ngôn ngữ</SectionLabel>
      <div className="grid grid-cols-[minmax(0,1fr)_22px_minmax(0,1fr)] items-center gap-1">
        <SelectField
          ariaLabel="Ngôn ngữ nguồn"
          value={srcCode}
          options={LANGUAGES}
          onChange={(value) => patchSettings({ autoDetect: value === "auto", ...(value !== "auto" && { srcLang: value }) })}
          compact
        />
        {srcCode === "auto" || srcCode === settings.dstLang ? (
          <ArrowRight aria-hidden className="mx-auto size-3.5 text-txt-dim" />
        ) : (
          <button type="button" onClick={swapLangs} aria-label="Đổi chiều dịch" title="Đổi chiều dịch"
            className="grid size-[22px] place-items-center rounded text-txt-mute hover:bg-white/[0.08] hover:text-txt">
            <ArrowLeftRight className="size-3.5" />
          </button>
        )}
        <SelectField
          ariaLabel="Ngôn ngữ đích"
          value={settings.dstLang}
          options={LANGUAGES.filter((language) => language.value !== "auto")}
          onChange={(value) => patchSettings({ dstLang: value })}
          compact
        />
      </div>

      <div className="h-2.5" />

      <SelectField
        label="Phong cách dịch"
        value={settings.style}
        options={TRANSLATION_STYLES}
        onChange={(v) => patchSettings({ style: v })}
        compact
      />

      <div className="mt-1 flex flex-col gap-0.5">
        <CheckField
          checked={settings.autoOcr ?? true}
          onCheckedChange={(v) => patchSettings({ autoOcr: v })}
          label="Tự nhận diện chữ khi trang chưa có khối"
        />
        <CheckField
          checked={settings.autoRender ?? true}
          onCheckedChange={(v) => patchSettings({ autoRender: v })}
          label="Tự xoá chữ gốc và chèn bản dịch"
        />
        <CheckField
          checked={settings.dialogueOnly}
          onCheckedChange={(dialogueOnly) => patchSettings({ dialogueOnly })}
          label="Chỉ xử lý chữ trong bóng thoại"
        />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-1.5">
        <button type="button" className="flex h-8 items-center justify-center gap-1.5 rounded-md border border-line bg-ink-850 text-caption text-txt-soft hover:bg-ink-750 disabled:opacity-45"
          disabled={!hasChapter || textExchangeBusy || translating} onClick={() => void exchangeTranscript("export")}>
          <FileDown className="size-3.5" /> Xuất lời thoại
        </button>
        <button type="button" className="flex h-8 items-center justify-center gap-1.5 rounded-md border border-line bg-ink-850 text-caption text-txt-soft hover:bg-ink-750 disabled:opacity-45"
          disabled={!hasChapter || textExchangeBusy || translating} onClick={() => void exchangeTranscript("import")}>
          <FileUp className="size-3.5" /> Nhập TXT
        </button>
      </div>
      <button
        type="button"
        onClick={() => {
          const prompt = buildAiWebPrompt(settings);
          void navigator.clipboard.writeText(prompt).then(
            () => {
              setPromptCopied(true);
              window.setTimeout(() => setPromptCopied(false), 1800);
              toast("Đã chép Prompt cho AI Web — dán kèm tệp TXT vào ChatGPT / Claude / Gemini.", "ok");
            },
            () => toast("Không truy cập được clipboard.", "error"),
          );
        }}
        className="mt-1.5 flex h-7 w-full items-center justify-center gap-1.5 rounded-md border border-line-soft bg-ink-850/70 text-caption text-accent-300 transition hover:bg-ink-800 hover:text-accent-200"
      >
        {promptCopied ? <Check className="size-3" /> : <Copy className="size-3" />}
        {promptCopied ? "Đã chép Prompt AI Web" : "Copy Prompt cho AI Web"}
      </button>
      <p className="mt-1 text-micro text-txt-dim" role="status">{textExchangeBusy
        ? "Đang xử lý lời thoại…"
        : "1. Xuất lời thoại · 2. Copy Prompt + gửi TXT cho AI Web · 3. Lưu kết quả vào TXT rồi bấm Nhập TXT."}</p>

      <div className="mt-1.5 rounded-lg ring-1 ring-inset ring-line-soft">
        <button
          onClick={() => setConnect((v) => !v)}
          className="flex h-[28px] w-full items-center gap-1.5 px-2.5 text-body-sm font-medium text-txt-soft transition hover:text-txt"
        >
          <Zap className="size-3 text-txt-dim" />
          Dịch & OCR miễn phí
          <ChevronDown
            className={cn(
              "ml-auto size-3.5 text-txt-dim transition-transform",
              connect && "rotate-180",
            )}
          />
        </button>
        {connect && (
          <div className="rise border-t border-line-soft px-2.5 py-2.5">
            <FreeEngines />
          </div>
        )}
      </div>

      <div className="mt-1.5 rounded-lg ring-1 ring-inset ring-line-soft">
        <button
          onClick={() => setAdvanced((v) => !v)}
          className="flex h-[28px] w-full items-center gap-1.5 px-2.5 text-body-sm font-medium text-txt-soft transition hover:text-txt"
        >
          Tùy chọn nâng cao
          <ChevronDown
            className={cn(
              "ml-auto size-3.5 text-txt-dim transition-transform",
              advanced && "rotate-180",
            )}
          />
        </button>
        {advanced && (
          <div className="rise flex flex-col gap-2 border-t border-line-soft px-2.5 py-2.5">
            <SelectField
              label="Bảng thuật ngữ"
              value={settings.glossary.trim() ? "series" : "none"}
              options={[
                { value: "series", label: "Theo bộ truyện (đã có thuật ngữ)" },
                { value: "none", label: "Không dùng" },
              ]}
              onChange={(v) => {
                if (v === "none") patchSettings({ glossary: "" });
                else setGlossaryOpen(true);
              }}
              compact
            />
            {glossaryOpen && (
              <div className="rounded-lg bg-ink-850/70 p-2 ring-1 ring-inset ring-line-soft">
                <textarea
                  value={settings.glossary}
                  onChange={(e) => patchSettings({ glossary: e.target.value })}
                  placeholder={"Mỗi dòng một cặp nguồn=đích, ví dụ:\nルフィ=Luffy\n海賊=Hải tặc"}
                  rows={4}
                  className="w-full resize-y rounded-md bg-ink-900/70 p-1.5 text-caption leading-relaxed text-txt-soft outline-none ring-1 ring-inset ring-line-soft placeholder:text-txt-dim focus:ring-accent-500/60"
                />
                <div className="mt-1 flex items-center justify-between">
                  <span className="text-micro text-txt-dim">
                    {settings.glossary.split("\n").filter((l) => l.includes("=")).length} thuật ngữ
                  </span>
                  <button
                    onClick={() => setGlossaryOpen(false)}
                    className="rounded-md px-1.5 py-0.5 text-micro font-medium text-accent-300 transition hover:bg-accent-500/12"
                  >
                    Xong
                  </button>
                </div>
              </div>
            )}
            <SelectField
              label="Ngữ cảnh"
              value={settings.context}
              options={[
                { value: "auto", label: "Tự nhận diện" },
                { value: "school", label: "Học đường" },
                { value: "wuxia", label: "Kiếm hiệp" },
                { value: "fantasy", label: "Dị giới" },
                { value: "action", label: "Hành động" },
                { value: "romance", label: "Tình cảm" },
              ]}
              onChange={(v) => patchSettings({ context: v })}
              compact
            />
            <SelectField
              label="Nhịp gửi API"
              value={String(settings.rpm)}
              options={[
                { value: "0", label: "Mặc định an toàn (60/phút)" },
                { value: "20", label: "Chậm — gói miễn phí (20/phút)" },
                { value: "60", label: "Thường (60/phút)" },
                { value: "180", label: "Nhanh (180/phút)" },
                { value: "600", label: "Rất nhanh — gói trả phí (600/phút)" },
              ]}
              onChange={(v) => patchSettings({ rpm: Number(v) })}
              compact
            />
            <p className="px-0.5 text-micro leading-relaxed text-txt-dim">
              Mỗi trang gom thành ít request (một trang 40 dòng thoại = 1 request).
              Chạm giới hạn thì app tự chờ đúng thời gian máy chủ yêu cầu rồi gửi
              lại, không bỏ trang.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
