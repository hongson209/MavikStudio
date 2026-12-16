import { useMemo, useRef, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Check,
  ChevronDown,
  ImagePlus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { SelectField } from "@/components/ui/select-field";
import { Range } from "@/components/ui/range";
import { ColorField } from "@/components/ui/color-field";
import { cn } from "@/lib/utils";
import {
  DEFAULT_GRADIENT_ANGLE,
  findTextFont,
  fittedBubble,
  fitPreview,
  serializeTextStyle,
  textCurve,
} from "@/lib/text-format";
import { TextArt } from "@/components/text-art";
import { useFontLayout } from "@/lib/use-font-layout";
import {
  FONTS,
  MATERIALS,
  SFX_PRESETS,
  TEXT_EFFECT_CATEGORIES,
} from "@/data/config";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "@/store/useAppStore";
import { Chip, Divider, Note, SectionLabel } from "../panel-kit";

/**
 * Font trong danh sách: preset có sẵn + mọi font thật do Rust liệt kê
 * (font hệ thống Windows + font người dùng bỏ vào thư mục fonts).
 *
 * Với font upload, dùng `path` làm value: `load_font` trong render.rs nhận đường dẫn
 * tuyệt đối thì đọc trực tiếp, nên cả .otf cũng chạy (nếu dùng `id` thì Rust nối
 * `.ttf` và OTF sẽ lỗi).
 */
function useFontOptions() {
  const fonts = useAppStore((s) => s.fonts);
  return useMemo(() => {
    const opts = FONTS.map((f) => ({
      value: f.name,
      label: f.vi ? `${f.name} · VI` : f.name,
    }));
    const seen = new Set(opts.map((o) => o.value));
    for (const f of fonts) {
      const value = f.builtin ? f.name : f.path;
      if (seen.has(value)) continue;
      seen.add(value);
      opts.push({
        value,
        label: f.builtin ? f.name : `${f.name} · font máy`,
      });
    }
    return opts;
  }, [fonts]);
}

const EFFECTS = [
  { key: "gradient360", label: "Gradient" },
  { key: "clippingMask", label: "Clipping" },
  { key: "outline", label: "Viền" },
  { key: "shadow", label: "Bóng" },
  { key: "glow", label: "Sáng" },
] as const;

const CURVE_PRESETS: { id: string; label: string; title: string; curve: [number, number, number] }[] = [
  { id: "flat", label: "Thẳng", title: "Chữ thẳng", curve: [0, 0, 0] },
  { id: "up", label: "Lên", title: "Cong lên (vòm)", curve: [0, -34, 0] },
  { id: "down", label: "Xuống", title: "Cong xuống (lõm)", curve: [0, 34, 0] },
  { id: "wave", label: "Lượn", title: "Lượn sóng", curve: [-22, 30, -22] },
];

const PRESET_CATEGORY: Record<string, string> = {
  neon: "impact",
  chrome: "impact",
  fire: "impact",
  ice: "soft",
  blood: "comic",
  gold: "impact",
};

/** Ảnh texture do người dùng tải lên được lưu dạng data URL trong state. */
function useMaterialUpload() {
  const inputRef = useRef<HTMLInputElement>(null);
  const patchTextStyle = useAppStore((s) => s.patchTextStyle);

  const open = () => inputRef.current?.click();

  const node = (
    <input
      ref={inputRef}
      type="file"
      accept="image/*"
      hidden
      onChange={async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        e.target.value = "";
        try {
          const image = await createImageBitmap(file);
          const scale = Math.min(1, 512 / Math.max(image.width, image.height));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(image.width * scale));
          canvas.height = Math.max(1, Math.round(image.height * scale));
          canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
          image.close();
          patchTextStyle({
            materialImage: canvas.toDataURL("image/png"),
            material: null,
            gradient360: false,
            clippingMask: false,
          });
        } catch {
          useAppStore.getState().toast("Không đọc được ảnh chất liệu.", "error");
        }
      }}
    />
  );

  return { open, node };
}

export function TextStylePanel() {
  const fontRevision = useFontLayout();
  // useShallow: subscribe cả store mà chỉ vẽ lại khi đúng hai trường này đổi.
  const { textStyle, patchTextStyle } = useAppStore(
    useShallow((s) => ({ textStyle: s.textStyle, patchTextStyle: s.patchTextStyle })),
  );
  const [category, setCategory] = useState("all");
  const [frameOpen, setFrameOpen] = useState(false);
  const upload = useMaterialUpload();
  const selected = useAppStore((s) => s.blocks.find((block) => block.id === s.selectedTextBlock));
  const translating = useAppStore((s) => !!s.jobId);
  const saveBlocks = useAppStore((s) => s.saveBlocks);
  const patchBlock = useAppStore((s) => s.patchBlock);

  const fonts = useAppStore((s) => s.fonts);
  const fontOptions = useFontOptions();
  const matchedFont = findTextFont(textStyle.font, fonts);
  const fontValue = matchedFont && !matchedFont.builtin ? matchedFont.path : textStyle.font;
  const size = useMemo(() => {
    if (!textStyle.autoSize || !selected?.targetText.trim()) return textStyle.size;
    const [, , width, height] = fittedBubble(selected) ?? [selected.x, selected.y, selected.w, selected.h];
    return fitPreview(selected.targetText, textStyle, fonts, width, height, true).size;
  }, [fonts, selected, textStyle, fontRevision]);

  const preset = SFX_PRESETS.find((p) => p.id === textStyle.preset) ?? SFX_PRESETS[0];
  const material = MATERIALS.find((m) => m.id === textStyle.material);
  const hasImage = Boolean(textStyle.materialImage);

  const presets =
    category === "all"
      ? SFX_PRESETS
      : SFX_PRESETS.filter((p) => PRESET_CATEGORY[p.id] === category);

  /* ---------- preview (SVG thật: cong chữ + gradient tuyến tính + viền) ---------- */
  const sampleText = selected?.targetText || selected?.sourceText || "Mẫu chữ";
  const previewTextStyle = useMemo(
    () => fitPreview(sampleText, { ...textStyle, size: 32, autoSize: true }, fonts, 216, 66, true),
    [sampleText, textStyle, fonts, fontRevision],
  );
  const gradientAngle = textStyle.gradientAngle ?? DEFAULT_GRADIENT_ANGLE;
  const gradientFrom = textStyle.gradientFrom ?? preset.from;
  const gradientTo = textStyle.gradientTo ?? preset.to;
  const curve = textCurve(textStyle);
  const patchCurve = (index: 0 | 1 | 2, value: number) => {
    const next: [number, number, number] = [curve[0], curve[1], curve[2]];
    next[index] = value;
    patchTextStyle({ curve: next });
  };

  const materialName = hasImage ? "Ảnh tải lên" : material?.name ?? textStyle.font;

  return (
    <div className="flex flex-col">
      {selected && (
        <fieldset disabled={translating} className="mb-2 grid gap-1.5 border-b border-line-soft pb-2 text-caption">
          <label className="grid gap-1 text-txt-mute">
            Chữ gốc
            <textarea rows={2} value={selected.sourceText} className="field resize-y px-2 py-1 text-body-sm text-txt"
              onChange={(e) => patchBlock(selected.id, { sourceText: e.target.value })}
              onBlur={() => void saveBlocks({ silent: true })} />
          </label>
          <label className="grid gap-1 text-txt-mute">
            Bản dịch
            <textarea rows={3} value={selected.targetText} className="field resize-y px-2 py-1 text-body-sm text-txt"
              onChange={(e) => patchBlock(selected.id, { targetText: e.target.value })}
              onBlur={() => void saveBlocks({ silent: true })} />
          </label>
          <button type="button" className="rounded-md bg-accent-500 px-2 py-1 text-white"
            onClick={() => {
              patchBlock(selected.id, { font: textStyle.font, style: serializeTextStyle(textStyle, selected) });
              void saveBlocks({ silent: true });
            }}>
            Lưu định dạng khối chữ
          </button>
        </fieldset>
      )}
      <div className="relative mb-2.5 grid h-[86px] place-items-center overflow-hidden rounded-lg bg-[linear-gradient(160deg,#101a2c,#0b1320)] ring-1 ring-inset ring-line-soft">
        <div className="grid h-[70px] w-[224px] place-items-center">
          <TextArt
            text={sampleText}
            style={previewTextStyle}
            fonts={fonts}
            width={216}
            height={66}
          />
        </div>
        <span className="absolute bottom-1 right-1.5 text-caption text-txt-dim/70">
          {materialName}
        </span>
      </div>

      <SelectField
        label="Font chữ"
        value={fontValue}
        options={fontOptions}
        onChange={(v) => patchTextStyle({ font: v })}
        compact
      />

      <div className="mt-2 flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <SectionLabel
            right={
              <span className="text-caption tabular-nums text-txt-mute">
                {size}px
              </span>
            }
          >
            Cỡ chữ
          </SectionLabel>
          <Range
            value={size}
            min={8}
            max={320}
            onChange={(size) => patchTextStyle({ size, autoSize: false })}
            className="w-full"
            aria-label="Cỡ chữ"
          />
        </div>
        <div className="flex shrink-0 gap-0.5 rounded-md bg-ink-800 p-0.5 ring-1 ring-inset ring-line-soft">
          {[
            { key: "left", icon: AlignLeft },
            { key: "center", icon: AlignCenter },
            { key: "right", icon: AlignRight },
          ].map(({ key, icon: Icon }) => (
            <button
              key={key}
              onClick={() => patchTextStyle({ align: key as "left" })}
              aria-label={`Căn ${key}`}
              className={cn(
                "grid size-[22px] place-items-center rounded-md transition",
                textStyle.align === key
                  ? "bg-accent-500/20 text-accent-300"
                  : "text-txt-dim hover:text-txt-soft",
              )}
            >
              <Icon className="size-3" />
            </button>
          ))}
        </div>
      </div>

      <Divider />

      <SectionLabel
        right={
          <span className="text-caption text-txt-dim">{SFX_PRESETS.length} preset</span>
        }
      >
        Mẫu chữ SFX
      </SectionLabel>
      <div className="mb-2 flex gap-1.5">
        <Chip active={!textStyle.vertical} onClick={() => patchTextStyle({ vertical: false })}>Chữ ngang</Chip>
        <Chip active={Boolean(textStyle.vertical)} onClick={() => patchTextStyle({ vertical: true })}>Xếp chữ dọc</Chip>
      </div>
      <div className="mb-1.5 flex flex-wrap gap-1">
        {TEXT_EFFECT_CATEGORIES.map((c) => (
          <button
            key={c.id}
            onClick={() => setCategory(c.id)}
            className={cn(
              "h-[20px] rounded-md px-1.5 text-micro font-medium transition",
              category === c.id
                ? "bg-white/[0.09] text-txt"
                : "text-txt-dim hover:text-txt-soft",
            )}
          >
            {c.label}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {presets.map((p) => {
          const on = (textStyle.preset ?? "neon") === p.id;
          return (
            <button
              key={p.id}
              onClick={() =>
                patchTextStyle({
                  preset: p.id,
                  gradient360: true,
                  gradientFrom: undefined,
                  gradientTo: undefined,
                  gradientAngle: undefined,
                  clippingMask: false,
                  material: null,
                  materialImage: null,
                })
              }
              className={cn(
                "group relative h-[36px] overflow-hidden rounded-md ring-1 ring-inset transition",
                on ? "ring-accent-500/70" : "ring-line-soft hover:ring-line",
              )}
            >
              <span
                className="absolute inset-0 opacity-90 transition group-hover:opacity-100"
                style={{ background: `linear-gradient(135deg, ${p.from}, ${p.to})` }}
              />
              <span className="absolute inset-x-0 bottom-0 bg-black/45 py-[2px] text-caption font-medium text-white/90">
                {p.name}
              </span>
              {on && (
                <span className="absolute right-1 top-1 grid size-3 place-items-center rounded-full bg-white/90">
                  <Check className="size-2 text-ink-900" strokeWidth={4} />
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {EFFECTS.map(({ key, label }) => (
          <Chip
            key={key}
            active={textStyle[key]}
            onClick={() => patchTextStyle({ [key]: !textStyle[key] } as never)}
          >
            {textStyle[key] && <Check className="size-2.5" strokeWidth={3} />}
            {label}
          </Chip>
        ))}
      </div>

      {textStyle.gradient360 && !textStyle.clippingMask && !material && !hasImage && (
        <div className="mt-2 rounded-lg bg-ink-850/60 p-2 ring-1 ring-inset ring-line-soft">
          <div className="flex items-center gap-2 text-caption text-txt-mute">
            <span className="shrink-0">Gradient 2 màu</span>
            <span
              className="h-[10px] min-w-0 flex-1 rounded-full ring-1 ring-inset ring-white/15"
              style={{ background: `linear-gradient(90deg, ${gradientFrom}, ${gradientTo})` }}
            />
            <button
              type="button"
              title="Đảo hai màu"
              onClick={() => patchTextStyle({ gradientFrom: gradientTo, gradientTo: gradientFrom })}
              className="shrink-0 rounded-md px-1.5 py-0.5 text-micro font-medium text-txt-mute ring-1 ring-inset ring-line-soft transition hover:bg-white/[0.05] hover:text-txt"
            >
              Đảo
            </button>
          </div>
          <div className="mt-1.5 flex items-center gap-2 text-caption text-txt-mute">
            <input type="color" aria-label="Màu đầu gradient" title="Màu đầu gradient" value={gradientFrom}
              onChange={(event) => patchTextStyle({ gradientFrom: event.target.value })} className="size-6 shrink-0" />
            <span className="shrink-0 text-txt-dim">→</span>
            <input type="color" aria-label="Màu cuối gradient" title="Màu cuối gradient" value={gradientTo}
              onChange={(event) => patchTextStyle({ gradientTo: event.target.value })} className="size-6 shrink-0" />
            <Range value={gradientAngle} min={0} max={360} className="flex-1"
              onChange={(gradientAngle) => patchTextStyle({ gradientAngle })} aria-label="Góc gradient" />
            <span className="w-8 shrink-0 text-right tabular-nums">{gradientAngle}°</span>
          </div>
          <p className="mt-1 text-micro leading-normal text-txt-dim">
            Chuyển sắc tuyến tính thật giữa đúng hai màu, phủ trọn khối chữ (cả khi chữ cong).
          </p>
        </div>
      )}

      <Divider />

      {/* Bộ công cụ uốn cong chữ */}
      <SectionLabel
        right={
          curve.some((v) => Math.abs(v) >= 0.5) ? (
            <button
              type="button"
              onClick={() => patchTextStyle({ curve: [0, 0, 0] })}
              className="flex items-center gap-1 text-micro text-txt-dim transition hover:text-txt"
            >
              <RotateCcw className="size-2.5" />
              Làm thẳng
            </button>
          ) : undefined
        }
      >
        Độ cong chữ
      </SectionLabel>
      <div className="grid grid-cols-4 gap-1">
        {CURVE_PRESETS.map((presetCurve) => {
          const on = presetCurve.curve.every((v, i) => Math.abs(v - curve[i]) < 0.6);
          return (
            <button
              key={presetCurve.id}
              type="button"
              title={presetCurve.title}
              onClick={() => patchTextStyle({ curve: [...presetCurve.curve] as [number, number, number] })}
              className={cn(
                "h-[24px] whitespace-nowrap rounded-md text-caption font-medium transition",
                on
                  ? "bg-accent-500/16 text-accent-200 ring-1 ring-inset ring-accent-500/40"
                  : "bg-white/[0.03] text-txt-mute ring-1 ring-inset ring-line-soft hover:bg-white/[0.06] hover:text-txt-soft",
              )}
            >
              {presetCurve.label}
            </button>
          );
        })}
      </div>
      <div className="mt-2 grid gap-1.5">
        {([
          { index: 0 as const, label: "Mép trái" },
          { index: 1 as const, label: "Giữa" },
          { index: 2 as const, label: "Mép phải" },
        ]).map(({ index, label }) => (
          <div key={index} className="flex items-center gap-2 text-caption text-txt-mute">
            <span className="w-[48px] shrink-0">{label}</span>
            <Range
              value={curve[index]}
              min={-60}
              max={60}
              onChange={(value) => patchCurve(index, value)}
              className="flex-1"
              aria-label={`Độ cong ${label.toLowerCase()}`}
            />
            <span className="w-8 shrink-0 text-right tabular-nums text-txt-soft">
              {Math.round(curve[index]) > 0 ? "+" : ""}{Math.round(curve[index])}
            </span>
          </div>
        ))}
      </div>
      <Note>
        Kéo trực tiếp 3 nút tròn dưới khung chữ đang chọn để uốn cong lên/xuống;
        giá trị âm cong lên, dương cong xuống.
      </Note>

      <Divider />

      {/* Viền chữ: độ dày + màu */}
      <label className="mt-2 flex items-center gap-2 text-caption text-txt-mute">
        <span className="shrink-0">Nổi khối SFX</span>
        <Range value={textStyle.depth} min={0} max={14}
          onChange={(depth) => patchTextStyle({ depth })} className="flex-1"
          aria-label="Độ dày chữ SFX" />
        <span className="w-8 text-right tabular-nums">{textStyle.depth}px</span>
      </label>
      {textStyle.outline && (
        <div className="mt-2 rounded-lg bg-ink-850/60 p-2 ring-1 ring-inset ring-line-soft">
          <div className="flex items-center gap-2">
            <span className="text-caption text-txt-mute">Độ dày viền</span>
            <span className="ml-auto text-caption tabular-nums text-txt-soft">
              {textStyle.strokeWidth.toFixed(1)}
            </span>
          </div>
          <div className="mt-1 flex items-center gap-1.5">
            <Range
              value={textStyle.strokeWidth}
              min={0}
              max={8}
              step={0.2}
              onChange={(strokeWidth) => patchTextStyle({ strokeWidth })}
              className="w-full"
              aria-label="Độ dày viền"
            />
            <label
              className="relative size-[18px] shrink-0 cursor-pointer overflow-hidden rounded-sm ring-1 ring-inset ring-white/20"
              style={{ background: textStyle.strokeColor }}
              title="Màu viền"
            >
              <input
                type="color"
                value={textStyle.strokeColor}
                onChange={(e) => patchTextStyle({ strokeColor: e.target.value })}
                className="absolute inset-0 cursor-pointer opacity-0"
                aria-label="Màu viền"
              />
            </label>
          </div>
        </div>
      )}

      <Divider />

      <SectionLabel
        right={
          hasImage || material ? (
            <button
              onClick={() => patchTextStyle({ material: null, materialImage: null })}
              className="flex items-center gap-1 text-micro text-txt-dim transition hover:text-txt"
            >
              <Trash2 className="size-2.5" />
              Bỏ chất liệu
            </button>
          ) : undefined
        }
      >
        Chất liệu chữ
      </SectionLabel>
      <div className="grid grid-cols-3 gap-1.5">
        {MATERIALS.map((m) => {
          const on = textStyle.material === m.id && !hasImage;
          return (
            <button
              key={m.id}
              onClick={() =>
                patchTextStyle({
                  material: on ? null : m.id,
                  materialImage: null,
                  gradient360: false,
                })
              }
              className={cn(
                "relative h-[30px] overflow-hidden rounded-md ring-1 ring-inset transition",
                on ? "ring-accent-500/70" : "ring-line-soft hover:ring-line",
              )}
            >
              <span className="absolute inset-0" style={{ background: m.css }} />
              <span className="absolute inset-x-0 bottom-0 bg-black/50 py-[1px] text-micro font-medium text-white/90">
                {m.name}
              </span>
            </button>
          );
        })}

        {/* Tải ảnh làm texture */}
        <button
          onClick={upload.open}
          title={hasImage ? "Đổi ảnh chất liệu" : "Dùng ảnh của bạn làm chất liệu"}
          className={cn(
            "flex h-[30px] flex-col items-center justify-center gap-[1px] whitespace-nowrap rounded-md border border-dashed text-micro font-medium transition",
            hasImage
              ? "border-accent-500/60 bg-accent-500/10 text-accent-300"
              : "border-line text-txt-dim hover:border-accent-500/50 hover:text-accent-300",
          )}
        >
          <ImagePlus className="size-3" />
          {hasImage ? "Đã tải" : "Ảnh"}
        </button>
        {upload.node}
      </div>

      {/* Khung ảnh material */}
      {hasImage && (
        <div className="mt-1.5 rounded-lg bg-ink-850/60 ring-1 ring-inset ring-line-soft">
          <button
            onClick={() => setFrameOpen((v) => !v)}
            className="flex h-[26px] w-full items-center gap-1.5 px-2 text-caption font-medium text-txt-soft transition hover:text-txt"
          >
            Chỉnh khung chất liệu
            <ChevronDown
              className={cn(
                "ml-auto size-3 text-txt-dim transition-transform",
                frameOpen && "rotate-180",
              )}
            />
          </button>
          {frameOpen && (
            <div className="rise flex flex-col gap-2 border-t border-line-soft px-2 py-2">
              {[
                { key: "materialScale", label: "Phóng", min: 40, max: 400, suffix: "%" },
                { key: "materialOffsetX", label: "Dịch X", min: -100, max: 100, suffix: "" },
                { key: "materialOffsetY", label: "Dịch Y", min: -100, max: 100, suffix: "" },
                { key: "materialRotate", label: "Xoay", min: -180, max: 180, suffix: "°" },
              ].map((f) => (
                <div key={f.key} className="flex items-center gap-2">
                  <span className="w-[42px] shrink-0 text-caption text-txt-mute">{f.label}</span>
                  <Range
                    value={textStyle[f.key as "materialScale"]}
                    min={f.min}
                    max={f.max}
                    onChange={(v) => patchTextStyle({ [f.key]: v } as never)}
                    className="w-full"
                    aria-label={f.label}
                  />
                  <span className="w-[34px] shrink-0 text-right text-micro tabular-nums text-txt-dim">
                    {textStyle[f.key as "materialScale"]}
                    {f.suffix}
                  </span>
                </div>
              ))}
              <button
                onClick={() =>
                  patchTextStyle({
                    materialScale: 100,
                    materialOffsetX: 0,
                    materialOffsetY: 0,
                    materialRotate: 0,
                  })
                }
                className="flex h-[22px] items-center justify-center gap-1 rounded-md bg-white/[0.04] text-caption font-medium text-txt-mute ring-1 ring-inset ring-line-soft transition hover:bg-white/[0.07] hover:text-txt"
              >
                <RotateCcw className="size-2.5" />
                Đặt lại khung
              </button>
            </div>
          )}
        </div>
      )}

      <Divider />

      <SectionLabel>Màu chữ</SectionLabel>
      <ColorField
        value={textStyle.color}
        onChange={(color) =>
          patchTextStyle({ color, material: null, materialImage: null, gradient360: false })
        }
      />

      <Note>
        Chất liệu và màu chỉ áp lên lòng chữ — viền vẽ bằng lớp phía sau nên luôn
        giữ nét. Ảnh chất liệu lưu cùng dự án, xuất PSD thành layer riêng.
      </Note>
    </div>
  );
}
