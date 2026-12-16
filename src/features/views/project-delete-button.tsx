import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Trash2 } from "lucide-react";
import { useAppStore } from "@/store/useAppStore";

export function ProjectDeleteButton({ id, name }: { id: string; name: string }) {
  const remove = useAppStore((s) => s.removeProject);
  const busy = useAppStore((s) => !!s.jobId || s.busyErase || s.eraseQueue > 0 || s.busyRender);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);

  return (
    <Dialog.Root open={open} onOpenChange={(value) => { if (!pending) setOpen(value); }}>
      <Dialog.Trigger asChild>
        <button
          type="button"
          aria-label={`Xóa dự án ${name}`}
          title="Xóa dự án"
          className="grid size-8 shrink-0 place-items-center rounded-md text-txt-dim hover:bg-red-500/10 hover:text-red-300"
        >
          <Trash2 className="size-4" />
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60" />
        <Dialog.Content className="card fixed left-1/2 top-1/2 z-50 w-[min(420px,90vw)] -translate-x-1/2 -translate-y-1/2 bg-ink-900 p-5 shadow-xl">
          <Dialog.Title className="text-lead font-semibold text-txt">Xóa dự án?</Dialog.Title>
          <Dialog.Description className="mt-2 text-body leading-relaxed text-txt-mute">
            Xóa <strong className="text-txt">{name}</strong> và các khối chữ đã lưu khỏi thư viện. Ảnh nguồn vẫn ở thư mục đã nhập.
          </Dialog.Description>
          {busy && <p className="mt-2 text-caption text-txt-dim">Hãy chờ thao tác đang chạy hoàn tất.</p>}
          <div className="mt-5 flex justify-end gap-2">
            <Dialog.Close asChild>
              <button type="button" autoFocus disabled={pending} className="rounded-md border border-line px-3 py-1.5 text-body text-txt">Hủy</button>
            </Dialog.Close>
            <button
              type="button"
              disabled={busy || pending}
              onClick={async () => {
                setPending(true);
                await remove(id);
                setPending(false);
                setOpen(false);
              }}
              className="rounded-md bg-red-700 px-3 py-1.5 text-body font-medium text-white hover:bg-red-600 disabled:opacity-40"
            >
              {pending ? "Đang xóa…" : "Xóa dự án"}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
