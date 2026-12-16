//! SQLite — nơi lưu dự án, chương, trang và các khối chữ đã dịch.
//!
//! Một file duy nhất: `%APPDATA%/MavikStudio/mavik.db`.

use std::path::PathBuf;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

pub fn data_dir() -> Result<PathBuf, String> {
    let base = std::env::var_os("APPDATA")
        .or_else(|| std::env::var_os("XDG_DATA_HOME"))
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .ok_or_else(|| "Không xác định được thư mục dữ liệu người dùng".to_string())?;
    Ok(base.join("MavikStudio"))
}

pub fn open() -> Result<Connection, String> {
    let dir = data_dir()?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let conn = Connection::open(dir.join("mavik.db")).map_err(|e| e.to_string())?;
    conn.pragma_update(None, "journal_mode", "WAL").ok();
    conn.pragma_update(None, "foreign_keys", "ON")
        .map_err(|e| format!("Không bật được foreign_keys: {e}"))?;
    conn.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|e| e.to_string())?;
    migrate(&conn)?;
    migrate_work_files(&conn)?;
    Ok(conn)
}

pub(crate) fn migrate_work_files(conn: &Connection) -> Result<(), String> {
    use crate::inpaint::{copy_legacy_page_edits, migrate_sidecars, source_key};
    use std::collections::{HashMap, HashSet};

    conn.execute_batch("CREATE TABLE IF NOT EXISTS storage_migrations (name TEXT PRIMARY KEY);")
        .map_err(|e| e.to_string())?;
    let migrated = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM storage_migrations WHERE name = 'page-edits-v1')",
        [], |row| row.get::<_, bool>(0),
    ).map_err(|e| e.to_string())?;
    if migrated { return Ok(()); }

    let paths = conn.prepare("SELECT path FROM pages UNION SELECT cover FROM projects WHERE cover IS NOT NULL")
        .and_then(|mut stmt| {
            let rows = stmt.query_map([], |row| row.get::<_, String>(0).map(PathBuf::from))?;
            rows.collect::<rusqlite::Result<Vec<_>>>()
        })
        .map_err(|e| e.to_string())?;
    let protected: HashSet<_> = paths.iter().map(|path| source_key(path)).collect();
    let mut by_stem: HashMap<_, HashSet<_>> = HashMap::new();
    for path in &paths {
        by_stem.entry(source_key(&path.with_extension(""))).or_default().insert(source_key(path));
    }
    for path in &paths {
        // The old scheme could not distinguish 01.jpg from 01.webp.
        if by_stem[&source_key(&path.with_extension(""))].len() == 1 {
            if let Err(error) = migrate_sidecars(path, &protected) {
                tracing::warn!(%error, "Không chuyển được tệp làm việc cũ");
            }
        }
    }
    let mut pages = conn.prepare("SELECT id, path FROM pages").map_err(|e| e.to_string())?;
    let rows = pages.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
        .map_err(|e| e.to_string())?;
    for row in rows {
        let (id, path) = row.map_err(|e| e.to_string())?;
        copy_legacy_page_edits(std::path::Path::new(&path), &id)?;
    }
    conn.execute("INSERT OR IGNORE INTO storage_migrations VALUES ('page-edits-v1')", [])
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn migrate(conn: &Connection) -> Result<(), String> {
    // Bản đầu tiên (schema 1) có `text_blocks` gắn với chương và cột `page`.
    // Nếu gặp file đó, đổi tên rồi để schema 2 dựng lại — dữ liệu cũ không
    // dùng được cho pipeline theo trang nên bỏ, nhưng app phải mở được.
    let legacy = conn
        .query_row(
            "SELECT 1 FROM pragma_table_info('text_blocks') WHERE name = 'chapter_id'",
            [],
            |_| Ok(()),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .is_some();
    if legacy {
        conn.execute_batch("DROP TABLE IF EXISTS text_blocks;")
            .map_err(|e| e.to_string())?;
    }
    let needs_column = |table: &str, col: &str| -> Result<bool, String> {
        conn.query_row(
            &format!("SELECT 1 FROM pragma_table_info('{table}') WHERE name = '{col}'"),
            [],
            |_| Ok(()),
        )
        .optional()
        .map(|v| v.is_none())
        .map_err(|e| e.to_string())
    };

    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS projects (
             id          TEXT PRIMARY KEY,
             name        TEXT NOT NULL,
             root        TEXT NOT NULL DEFAULT '',
             cover       TEXT,
             created_at  INTEGER NOT NULL,
             updated_at  INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS chapters (
             id          TEXT PRIMARY KEY,
             project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
             name        TEXT NOT NULL,
             page_count  INTEGER NOT NULL DEFAULT 0,
             position    INTEGER NOT NULL DEFAULT 0,
             updated_at  INTEGER NOT NULL DEFAULT 0
         );
         CREATE TABLE IF NOT EXISTS pages (
             id          TEXT PRIMARY KEY,
             chapter_id  TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
             position    INTEGER NOT NULL,
             path        TEXT NOT NULL,
             width       INTEGER NOT NULL DEFAULT 0,
             height      INTEGER NOT NULL DEFAULT 0,
             ocr_done    INTEGER NOT NULL DEFAULT 0
         );
         CREATE TABLE IF NOT EXISTS text_blocks (
             id          TEXT PRIMARY KEY,
             page_id     TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
             x REAL NOT NULL, y REAL NOT NULL,
             w REAL NOT NULL, h REAL NOT NULL,
             source_text TEXT,
             target_text TEXT,
             font        TEXT,
             style       TEXT,
             angle       REAL NOT NULL DEFAULT 0,
             kind        TEXT NOT NULL DEFAULT 'bubble'
         );",
    )
    .map_err(|e| e.to_string())?;

    // Nâng cấp tại chỗ: thêm cột còn thiếu cho các bảng đã tồn tại.
    for (table, col, ddl) in [
        ("projects", "root", "TEXT NOT NULL DEFAULT ''"),
        ("projects", "cover", "TEXT"),
        ("projects", "updated_at", "INTEGER NOT NULL DEFAULT 0"),
        ("chapters", "position", "INTEGER NOT NULL DEFAULT 0"),
        ("chapters", "updated_at", "INTEGER NOT NULL DEFAULT 0"),
        ("text_blocks", "page_id", "TEXT"),
        ("text_blocks", "angle", "REAL NOT NULL DEFAULT 0"),
        ("text_blocks", "kind", "TEXT NOT NULL DEFAULT 'bubble'"),
    ] {
        if needs_column(table, col)? {
            conn.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {col} {ddl};"))
                .map_err(|e| format!("Không nâng cấp được {table}.{col}: {e}"))?;
        }
    }

    conn.execute_batch(
        "CREATE INDEX IF NOT EXISTS idx_chapters_project ON chapters(project_id);
         CREATE INDEX IF NOT EXISTS idx_pages_chapter    ON pages(chapter_id);
         CREATE INDEX IF NOT EXISTS idx_blocks_page      ON text_blocks(page_id);
         CREATE INDEX IF NOT EXISTS idx_projects_root    ON projects(root);",
    )
    .map_err(|e| e.to_string())?;

    // The previous canvas created only manual blocks with a b- prefix and
    // stored their bounds as percentages. OCR already stored image pixels.
    conn.execute(
        "UPDATE text_blocks AS b
         SET id = 'manual-' || substr(id, 3),
             x = x * (SELECT width  FROM pages WHERE id = b.page_id) / 100.0,
             y = y * (SELECT height FROM pages WHERE id = b.page_id) / 100.0,
             w = w * (SELECT width  FROM pages WHERE id = b.page_id) / 100.0,
             h = h * (SELECT height FROM pages WHERE id = b.page_id) / 100.0
         WHERE id GLOB 'b-*'
           AND EXISTS (SELECT 1 FROM pages WHERE id = b.page_id AND width > 0 AND height > 0)",
        [],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Kiểu dữ liệu trả về frontend
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRow {
    pub id: String,
    pub name: String,
    pub root: String,
    pub cover: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub chapters: usize,
    pub pages: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChapterRow {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub page_count: usize,
    pub position: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageRow {
    pub id: String,
    pub chapter_id: String,
    pub position: i64,
    pub path: String,
    pub clean_path: Option<String>,
    pub width: u32,
    pub height: u32,
    pub ocr_done: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockRow {
    pub id: String,
    pub page_id: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub source_text: String,
    pub target_text: String,
    pub font: String,
    pub style: String,
    pub angle: f64,
    pub kind: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockInput {
    #[serde(default)]
    pub id: Option<String>,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    #[serde(default)]
    pub source_text: String,
    #[serde(default)]
    pub target_text: String,
    #[serde(default)]
    pub font: String,
    #[serde(default)]
    pub style: String,
    #[serde(default)]
    pub angle: f64,
    #[serde(default = "default_kind")]
    pub kind: String,
}

fn default_kind() -> String {
    "bubble".into()
}

// ---------------------------------------------------------------------------
// Truy vấn
// ---------------------------------------------------------------------------

pub fn list_projects(conn: &Connection) -> Result<Vec<ProjectRow>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT p.id, p.name, p.root, p.cover, p.created_at, p.updated_at,
                    (SELECT COUNT(*) FROM chapters c WHERE c.project_id = p.id),
                    (SELECT COUNT(*) FROM pages g JOIN chapters c ON c.id = g.chapter_id
                       WHERE c.project_id = p.id)
               FROM projects p
              ORDER BY p.updated_at DESC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok(ProjectRow {
                id: r.get(0)?,
                name: r.get(1)?,
                root: r.get(2)?,
                cover: r.get(3)?,
                created_at: r.get(4)?,
                updated_at: r.get(5)?,
                chapters: r.get::<_, i64>(6)? as usize,
                pages: r.get::<_, i64>(7)? as usize,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

pub fn upsert_project(
    conn: &Connection,
    id: &str,
    name: &str,
    root: &str,
    cover: Option<&str>,
    now: i64,
) -> Result<(), String> {
    conn.execute(
        "INSERT INTO projects (id, name, root, cover, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, root = excluded.root,
             cover = COALESCE(excluded.cover, projects.cover), updated_at = excluded.updated_at",
        params![id, name, root, cover, now],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn delete_project(conn: &Connection, id: &str) -> Result<(), String> {
    conn.execute("DELETE FROM projects WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn list_chapters(conn: &Connection, project_id: &str) -> Result<Vec<ChapterRow>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, project_id, name, page_count, position, updated_at
               FROM chapters WHERE project_id = ?1 ORDER BY position ASC, name ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![project_id], |r| {
            Ok(ChapterRow {
                id: r.get(0)?,
                project_id: r.get(1)?,
                name: r.get(2)?,
                page_count: r.get::<_, i64>(3)? as usize,
                position: r.get(4)?,
                updated_at: r.get(5)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

pub fn insert_chapter(
    conn: &Connection,
    id: &str,
    project_id: &str,
    name: &str,
    page_count: usize,
    position: i64,
    now: i64,
) -> Result<(), String> {
    conn.execute(
        "INSERT INTO chapters (id, project_id, name, page_count, position, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, project_id, name, page_count as i64, position, now],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn delete_chapter(conn: &Connection, id: &str) -> Result<(), String> {
    conn.execute("DELETE FROM chapters WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn chapter_exists(conn: &Connection, id: &str) -> Result<bool, String> {
    conn.query_row("SELECT 1 FROM chapters WHERE id = ?1", params![id], |_| Ok(true))
        .optional()
        .map(|v| v.unwrap_or(false))
        .map_err(|e| e.to_string())
}

pub fn list_pages(conn: &Connection, chapter_id: &str) -> Result<Vec<PageRow>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, chapter_id, position, path, width, height, ocr_done
               FROM pages WHERE chapter_id = ?1 ORDER BY position ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![chapter_id], |r| {
            Ok(PageRow {
                id: r.get(0)?,
                chapter_id: r.get(1)?,
                position: r.get(2)?,
                path: r.get(3)?,
                clean_path: None,
                width: r.get::<_, i64>(4)? as u32,
                height: r.get::<_, i64>(5)? as u32,
                ocr_done: r.get::<_, i64>(6)? != 0,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

pub fn insert_page(
    conn: &Connection,
    id: &str,
    chapter_id: &str,
    position: i64,
    path: &str,
    width: u32,
    height: u32,
) -> Result<(), String> {
    conn.execute(
        "INSERT INTO pages (id, chapter_id, position, path, width, height, ocr_done)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0)",
        params![id, chapter_id, position, path, width as i64, height as i64],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn list_blocks(conn: &Connection, page_id: &str) -> Result<Vec<BlockRow>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, page_id, x, y, w, h, COALESCE(source_text,''), COALESCE(target_text,''),
                    COALESCE(font,''), COALESCE(style,''), angle, kind
               FROM text_blocks WHERE page_id = ?1",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![page_id], |r| {
            Ok(BlockRow {
                id: r.get(0)?,
                page_id: r.get(1)?,
                x: r.get(2)?,
                y: r.get(3)?,
                w: r.get(4)?,
                h: r.get(5)?,
                source_text: r.get(6)?,
                target_text: r.get(7)?,
                font: r.get(8)?,
                style: r.get(9)?,
                angle: r.get(10)?,
                kind: r.get(11)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

/// Thay toàn bộ block của một trang (đơn giản, đúng cho quy mô một trang).
pub fn replace_blocks(
    conn: &mut Connection,
    page_id: &str,
    blocks: &[BlockInput],
) -> Result<(), String> {
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM text_blocks WHERE page_id = ?1", params![page_id])
        .map_err(|e| e.to_string())?;
    for b in blocks {
        let id = b
            .id
            .clone()
            .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        tx.execute(
            "INSERT INTO text_blocks
               (id, page_id, x, y, w, h, source_text, target_text, font, style, angle, kind)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                id,
                page_id,
                b.x,
                b.y,
                b.w,
                b.h,
                b.source_text,
                b.target_text,
                b.font,
                b.style,
                b.angle,
                b.kind
            ],
        )
        .map_err(|e| e.to_string())?;
    }
    tx.execute(
        "UPDATE pages SET ocr_done = 1 WHERE id = ?1 AND ?2 > 0",
        params![page_id, blocks.len() as i64],
    )
    .ok();
    tx.commit().map_err(|e| e.to_string())
}

