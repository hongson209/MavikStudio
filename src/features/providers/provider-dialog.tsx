import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog } from "radix-ui";
import {
  Check,
  ClipboardPaste,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
  Search,
  Server,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { PROVIDER_PRESETS } from "@/data/config";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "@/store/useAppStore";
import { Button } from "@/components/ui/button";

/** Cửa sổ thêm / sửa nhà cung cấp: chọn mẫu → dán key → fetch model → chọn. */
export function ProviderDialog() {
  const {
    providerDialogOpen,
    providerDraft,
    closeProviderDialog,
    patchDraft,
    saveProvider,
    fetchProviderModels,
  } = useAppStore(
    useShallow((s) => ({
      providerDialogOpen: s.providerDialogOpen,
      providerDraft: s.providerDraft,
      closeProviderDialog: s.closeProviderDialog,
      patchDraft: s.patchDraft,
      saveProvider: s.saveProvider,
      fetchProviderModels: s.fetchProviderModels,
    })),
  );

  const [showKey, setShowKey] = useState(false);
  const [query, setQuery] = useState("");
  const [modelOpen, setModelOpen] = useState(false);
  const keyRef = useRef<HTMLInputElement>(null);

  const draft = providerDraft;
  const preset = useMemo(
    () => PROVIDER_PRESETS.find((p) => p.id === draft?.presetId),
    [draft?.presetId],
  );

  useEffect(() => {
    if (!providerDialogOpen) {
      setQuery("");
      setModelOpen(false);
      setShowKey(false);
    }
  }, [providerDialogOpen]);

  const filtered = useMemo(() => {
    if (!draft) return [];
    const q = query.trim().toLowerCase();
    if (!q) return draft.models;
    return draft.models.filter((m) => m.toLowerCase().includes(q));
  }, [draft, query]);

  const pickPreset = (presetId: string) => {
    const p = PROVIDER_PRESETS.find((x) => x.id === presetId);
    if (!p) return;
    patchDraft({
      presetId: p.id,
      name: p.name,
      baseUrl: p.baseUrl,
      auth: p.auth,
      models: [...p.models],
      model: p.models[0] ?? "",
      state: "idle",
      error: undefined,
    });
  };

  const pasteKey = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) patchDraft({ key: text.trim() });
    } catch {
      keyRef.current?.focus();
    }
  };

  if (!draft) return null;

  const canSave = draft.name.trim().length > 0 && draft.baseUrl.trim().length > 0;
  const fetching = draft.state === "fetching";

  return (
    <Dialog.Root open={providerDialogOpen} onOpenChange={(v) => !v && closeProviderDialog()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Content
          className="fixed left-1/2 top-1/2 z-50 flex max-h-[86vh] w-[560px] max-w-[92vw] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-lg border border-line bg-ink-850 shadow-[0_40px_100px_-30px_rgba(0,0,0,0.95)]"
          aria-describedby={undefined}
        >
          {/* Header */}
          <div className="flex h-[52px] shrink-0 items-center gap-2.5 border-b border-line-soft px-4">
            <span className="grid size-7 place-items-center rounded-lg bg-accent-500/12 ring-1 ring-inset ring-accent-500/25">
              <Server className="size-3.5 text-accent-300" />
            </span>
            <div className="min-w-0">
              <Dialog.Title className="text-lead font-semibold text-white">
                Thêm nhà cung cấp
              </Dialog.Title>
              <p className="truncate text-caption text-txt-dim">
                Chọn mẫu, dán key, rồi tải danh sách model.
              </p>
            </div>
            <Dialog.Close asChild>
              <button
                aria-label="Đóng"
                className="ml-auto grid size-7 place-items-center rounded-md text-txt-dim transition hover:bg-white/[0.07] hover:text-txt"
              >
                <X className="size-4" />
              </button>
            </Dialog.Close>
          </div>

          <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-4 py-3.5">
            {/* Preset grid */}
            <FieldLabel>Nhà cung cấp</FieldLabel>
            <div className="mt-1.5 grid grid-cols-4 gap-1.5">
              {PROVIDER_PRESETS.map((p) => {
                const active = draft.presetId === p.id;
                return (
                  <button
                    key={p.id}
                    onClick={() => pickPreset(p.id)}
                    className={cn(
                      "flex h-[38px] items-center gap-1.5 rounded-lg px-2 text-left text-body-sm font-medium transition",
                      active
                        ? "bg-accent-500/15 text-white ring-1 ring-inset ring-accent-500/50"
                        : "bg-ink-800/70 text-txt-soft ring-1 ring-inset ring-line-soft hover:bg-ink-750 hover:text-txt",
                    )}
                  >
                    <ProviderGlyph id={p.id} />
                    <span className="truncate">{p.name.split(" ")[0]}</span>
                    {active && <Check className="ml-auto size-3 shrink-0 text-accent-300" />}
                  </button>
                );
              })}
            </div>

            {preset?.note && (
              <p className="mt-1.5 text-caption leading-snug text-txt-dim">{preset.note}</p>
            )}

            {/* Name + endpoint */}
            <div className="mt-3 grid grid-cols-2 gap-2">
              <div>
                <FieldLabel>Tên hiển thị</FieldLabel>
                <input
                  value={draft.name}
                  onChange={(e) => patchDraft({ name: e.target.value })}
                  placeholder="OpenAI"
                  className="mt-1 h-8 w-full rounded-md bg-ink-800 px-2.5 text-body-sm text-txt ring-1 ring-inset ring-line outline-none placeholder:text-txt-dim/60 focus:ring-accent-500/60"
                />
              </div>
              <div>
                <FieldLabel>Kiểu xác thực</FieldLabel>
                <select
                  value={draft.auth}
                  onChange={(e) =>
                    patchDraft({ auth: e.target.value as typeof draft.auth })
                  }
                  className="mt-1 h-8 w-full rounded-md bg-ink-800 px-2 text-body-sm text-txt ring-1 ring-inset ring-line outline-none focus:ring-accent-500/60"
                >
                  <option value="bearer">Authorization: Bearer</option>
                  <option value="x-api-key">x-api-key (Anthropic)</option>
                  <option value="none">Không cần key</option>
                </select>
              </div>
            </div>

            <div className="mt-2.5">
              <FieldLabel>Endpoint (Base URL)</FieldLabel>
              <input
                value={draft.baseUrl}
                onChange={(e) => patchDraft({ baseUrl: e.target.value })}
                placeholder="https://api.openai.com/v1"
                spellCheck={false}
                className="mt-1 h-8 w-full rounded-md bg-ink-800 px-2.5 font-mono text-body-sm text-txt ring-1 ring-inset ring-line outline-none placeholder:text-txt-dim/60 focus:ring-accent-500/60"
              />
            </div>

            <div className="mt-2.5">
              <div className="flex items-center justify-between">
                <FieldLabel>Secret key</FieldLabel>
                {preset?.docs && (
                  <span className="text-micro text-txt-dim">lấy tại {preset.docs}</span>
                )}
              </div>
              <div className="mt-1 flex h-8 items-center gap-1.5 rounded-md bg-ink-800 pl-2.5 pr-1 ring-1 ring-inset ring-line focus-within:ring-accent-500/60">
                <input
                  ref={keyRef}
                  type={showKey ? "text" : "password"}
                  value={draft.key}
                  onChange={(e) => patchDraft({ key: e.target.value })}
                  placeholder={preset?.keyHint ?? "API key"}
                  spellCheck={false}
                  autoComplete="off"
                  className="min-w-0 flex-1 bg-transparent font-mono text-body-sm text-txt outline-none placeholder:text-txt-dim/60"
                />
                <button
                  onClick={() => setShowKey((v) => !v)}
                  aria-label={showKey ? "Ẩn key" : "Hiện key"}
                  className="grid size-6 place-items-center rounded-md text-txt-dim transition hover:bg-white/[0.07] hover:text-txt"
                >
                  {showKey ? <EyeOff className="size-3" /> : <Eye className="size-3" />}
                </button>
                <button
                  onClick={pasteKey}
                  aria-label="Dán từ clipboard"
                  title="Dán từ clipboard"
                  className="grid size-6 place-items-center rounded-md text-txt-dim transition hover:bg-white/[0.07] hover:text-accent-300"
                >
                  <ClipboardPaste className="size-3" />
                </button>
              </div>
            </div>

            {/* Model picker */}
            <div className="mt-3">
              <div className="flex items-center justify-between">
                <FieldLabel>Model</FieldLabel>
                <button
                  onClick={() => fetchProviderModels(draft.id)}
                  disabled={fetching || draft.auth !== "none" ? !draft.key && draft.auth !== "none" : false}
                  className={cn(
                    "flex h-[19px] items-center gap-1 rounded-sm px-1.5 text-micro font-medium transition",
                    "text-accent-300 ring-1 ring-inset ring-accent-500/30 hover:bg-accent-500/12",
                    "disabled:cursor-not-allowed disabled:text-txt-dim disabled:ring-line-soft",
                  )}
                >
                  {fetching ? (
                    <Loader2 className="size-2.5 animate-spin" />
                  ) : (
                    <RefreshCw className="size-2.5" />
                  )}
                  Fetch model
                </button>
              </div>

              <div className="relative mt-1">
                <button
                  onClick={() => setModelOpen((v) => !v)}
                  className="flex h-8 w-full items-center gap-2 rounded-md bg-ink-800 px-2.5 text-left ring-1 ring-inset ring-line transition hover:bg-ink-750"
                >
                  <span className="min-w-0 flex-1 truncate font-mono text-body-sm text-txt">
                    {draft.model || "Chưa chọn model"}
                  </span>
                  <span className="shrink-0 text-micro text-txt-dim">
                    {draft.models.length} model
                  </span>
                </button>

                {modelOpen && (
                  <div className="absolute left-0 right-0 top-[34px] z-10 overflow-hidden rounded-lg border border-line bg-ink-850 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.95)]">
                    <div className="flex h-8 items-center gap-1.5 border-b border-line-soft px-2">
                      <Search className="size-3 shrink-0 text-txt-dim" />
                      <input
                        autoFocus
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Tìm model…"
                        className="min-w-0 flex-1 bg-transparent text-body-sm text-txt outline-none placeholder:text-txt-dim/60"
                      />
                    </div>
                    <div className="scroll-thin max-h-[150px] overflow-y-auto p-1">
                      {filtered.length === 0 && (
                        <p className="px-2 py-3 text-center text-caption text-txt-dim">
                          Không có model khớp. Bấm Fetch model để tải lại.
                        </p>
                      )}
                      {filtered.map((m) => (
                        <button
                          key={m}
                          onClick={() => {
                            patchDraft({ model: m });
                            setModelOpen(false);
                            setQuery("");
                          }}
                          className={cn(
                            "flex h-7 w-full items-center gap-2 rounded-md px-2 text-left font-mono text-body-sm transition",
                            m === draft.model
                              ? "bg-accent-500/15 text-white"
                              : "text-txt-soft hover:bg-white/[0.06]",
                          )}
                        >
                          <span className="truncate">{m}</span>
                          {m === draft.model && (
                            <Check className="ml-auto size-3 shrink-0 text-accent-300" />
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              {draft.error && (
                <p className="mt-1 text-caption text-[#d98d90]">{draft.error}</p>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="flex h-[50px] shrink-0 items-center gap-2 border-t border-line-soft px-4">
            <p className="min-w-0 flex-1 truncate text-caption text-txt-dim">
              Key lưu cục bộ trên máy, không gửi đi đâu ngoài endpoint bạn nhập.
            </p>
            <Button variant="ghost" className="h-8 px-3 text-body-sm" onClick={closeProviderDialog}>
              Huỷ
            </Button>
            <Button
              variant="primary"
              disabled={!canSave}
              onClick={saveProvider}
              className="h-8 justify-center px-3.5 text-body-sm font-semibold"
            >
              <Check className="size-3.5" />
              Lưu nhà cung cấp
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-caption font-medium uppercase tracking-[0.05em] text-txt-dim">
      {children}
    </span>
  );
}

/** Chấm màu nhận diện nhanh từng nhà cung cấp (không dùng logo thương hiệu). */
function ProviderGlyph({ id }: { id: string }) {
  const color =
    id === "openai"
      ? "#10a37f"
      : id === "gemini"
        ? "#4285f4"
        : id === "anthropic"
          ? "#d97757"
          : id === "deepseek"
            ? "#4d6bfe"
            : id === "openrouter"
              ? "#8b5cf6"
              : id === "ollama"
                ? "#e5e7eb"
                : id === "lmstudio"
                  ? "#22d3ee"
                  : "#94a3b8";
  return (
    <span
      className="size-[7px] shrink-0 rounded-full"
      style={{ background: color, boxShadow: `0 0 6px ${color}80` }}
    />
  );
}
