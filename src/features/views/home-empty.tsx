import { useEffect, useState } from "react";
import { BookOpen, FolderOpen, ImagePlus, Link2, Search } from "lucide-react";
import { assetUrl } from "@/lib/bridge";
import { useAppStore } from "@/store/useAppStore";
import { ProjectDeleteButton } from "./project-delete-button";

function Cover({ path }: { path?: string | null }) {
  const [failed, setFailed] = useState(false);
  return path && !failed ? (
    <img src={assetUrl(path)} alt="" onError={() => setFailed(true)}
      className="h-full w-full object-cover object-top" draggable={false} />
  ) : (
    <div className="grid h-full place-items-center text-txt-dim">
      <BookOpen className="size-7" strokeWidth={1.4} />
    </div>
  );
}

export function ProjectLibrary() {
  const projects = useAppStore((s) => s.projects);
  const loading = useAppStore((s) => s.projectsLoading);
  const loadProjects = useAppStore((s) => s.loadProjects);
  const openProject = useAppStore((s) => s.openProject);
  const openImport = useAppStore((s) => s.openImport);
  const [query, setQuery] = useState("");

  useEffect(() => { void loadProjects(); }, [loadProjects]);

  const search = query.trim().toLocaleLowerCase("vi");
  const filtered = projects.filter((project) => project.name.toLocaleLowerCase("vi").includes(search));
  const open = (id: string) => {
    useAppStore.getState().setNav("home");
    void openProject(id);
  };

  return (
    <main className="bg-texture scroll-thin min-w-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[1280px] px-[clamp(22px,4vw,58px)] py-[clamp(25px,4vw,48px)]">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-5">
          <h1 className="text-[29px] font-semibold leading-tight tracking-[-0.035em] text-white">
            Dự án truyện
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => openImport("files")} className="flex items-center gap-2 rounded-md bg-[#ddd2e9] px-3.5 py-2 text-body-sm font-semibold text-[#20192a] hover:bg-[#f1e6fa]">
              <ImagePlus className="size-4" /> Nhập ảnh
            </button>
            <button type="button" onClick={() => openImport("folder")} className="flex items-center gap-2 rounded-md px-3 py-2 text-body-sm text-txt-soft hover:bg-white/[0.07]">
              <FolderOpen className="size-4" /> Mở thư mục
            </button>
            <button type="button" onClick={() => openImport("url")} className="flex items-center gap-2 rounded-md px-3 py-2 text-body-sm text-txt-soft hover:bg-white/[0.07]">
              <Link2 className="size-4" /> Dán link
            </button>
          </div>
        </header>

        {projects.length > 0 ? (
          <section aria-label="Thư viện dự án" className="mt-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-body-sm text-txt-mute">{filtered.length} dự án</p>
              <label className="flex w-[min(100%,230px)] items-center gap-2 rounded-md border border-white/10 bg-ink-900 px-3 py-1.5 text-txt-mute focus-within:border-[#a593b7]">
                <Search className="size-3.5 shrink-0" />
                <input value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Tìm dự án" placeholder="Tìm dự án…" className="w-full bg-transparent text-body-sm text-white outline-none placeholder:text-txt-dim" />
              </label>
            </div>
            {filtered.length === 0 ? (
              <p className="py-5 text-body text-txt-mute">Không tìm thấy dự án.</p>
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,220px),1fr))] gap-3">
                {filtered.map((project) => (
                  <article key={project.id} className="flex max-w-[340px] items-center gap-2 rounded-lg border border-white/10 bg-[#19171d] p-2 transition-colors hover:border-[#8d799e]">
                    <button type="button" onClick={() => open(project.id)}
                      aria-label={`Mở dự án ${project.name}`} className="flex min-w-0 flex-1 items-center gap-3 rounded text-left focus-visible:outline focus-visible:outline-[#c7afd9]">
                      <div className="h-[76px] w-[54px] shrink-0 overflow-hidden rounded bg-[#28232c]">
                        <Cover key={project.cover} path={project.cover} />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-body font-semibold text-white" title={project.name}>{project.name}</p>
                        <p className="mt-1 text-caption text-txt-mute">{project.chapters} chương · {project.pages} trang</p>
                      </div>
                    </button>
                    <ProjectDeleteButton id={project.id} name={project.name} />
                  </article>
                ))}
              </div>
            )}
          </section>
        ) : (
          <p className="py-10 text-body text-txt-mute">{loading ? "Đang tải dự án…" : "Chưa có dự án. Nhập ảnh, thư mục hoặc đường dẫn để bắt đầu."}</p>
        )}
      </div>
    </main>
  );
}
