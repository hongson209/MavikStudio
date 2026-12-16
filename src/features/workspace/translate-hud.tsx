import type { BlockRow } from "@/lib/bridge";

export function TranslatePageOverlay({
  stage, blocks, pageWidth, pageHeight,
}: {
  stage: string;
  blocks: BlockRow[];
  pageWidth: number;
  pageHeight: number;
}) {
  if (!["ocr", "translating", "erase", "render"].includes(stage)) return null;
  const scanning = stage === "ocr";
  return (
    <div className="pointer-events-none absolute inset-0 z-30 overflow-hidden" aria-hidden="true">
      {scanning && (
        <div className="hud-sweep absolute inset-x-0 h-px bg-accent-400/65 motion-reduce:hidden" />
      )}
      {!scanning && blocks.map((block) => {
        const x = Math.max(0, block.x);
        const y = Math.max(0, block.y);
        const right = Math.min(pageWidth, block.x + block.w);
        const bottom = Math.min(pageHeight, block.y + block.h);
        if (right <= x || bottom <= y) return null;
        return (
          <div
            key={block.id}
            className="absolute rounded-sm border border-accent-500/65 bg-accent-500/10"
            style={{
              left: `${x / pageWidth * 100}%`,
              top: `${y / pageHeight * 100}%`,
              width: `${(right - x) / pageWidth * 100}%`,
              height: `${(bottom - y) / pageHeight * 100}%`,
            }}
          />
        );
      })}
    </div>
  );
}
