import { useLayoutEffect, useRef, type CSSProperties } from "react";

type Props = {
  text: string;
  style: CSSProperties;
  point: { x: number; y: number } | null;
  onChange: (text: string) => void;
  onFinish: () => void;
};

export function InlineBlockEditor({ text, style, point, onChange, onFinish }: Props) {
  const editorRef = useRef<HTMLDivElement>(null);
  const initial = useRef({ text, point });

  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;

    editor.textContent = initial.current.text;
    editor.focus({ preventScroll: true });
    const click = initial.current.point;
    const hit = click && document.caretRangeFromPoint?.(click.x, click.y);
    const range = hit && editor.contains(hit.startContainer) ? hit : document.createRange();
    if (range !== hit) {
      range.selectNodeContents(editor);
      range.collapse(false);
    }
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }, []);

  return (
    <div className="absolute inset-0 flex items-center justify-center rounded-sm ring-1 ring-[#bd96d6]">
      <div
        ref={editorRef}
        contentEditable="plaintext-only"
        role="textbox"
        aria-label="Sửa nội dung khối chữ trên trang"
        aria-multiline="true"
        spellCheck={false}
        onPointerDown={(event) => event.stopPropagation()}
        onPointerUp={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onInput={(event) => onChange(event.currentTarget.innerText)}
        onBlur={onFinish}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape" || (event.key === "Enter" && (event.ctrlKey || event.metaKey))) {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.blur();
          }
        }}
        className="max-h-full min-h-[1.18em] w-full cursor-text select-text overflow-y-auto whitespace-pre-wrap px-[8%] leading-[1.18] caret-[#8b46b5] outline-none [overflow-wrap:anywhere] [scrollbar-width:none]"
        style={style}
      />
    </div>
  );
}
