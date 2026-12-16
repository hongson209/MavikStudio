//! Kiểm tra lõi không cần giao diện: `mavik-studio.exe --selftest [thư mục]`.
//!
//! Chạy đúng những hàm mà UI gọi (import → đọc trang → ghi block → đọc lại),
//! cộng thêm một lần gọi mạng thật tới dịch miễn phí. Dùng để xác nhận bản
//! build chạy được trên máy người dùng mà không phải bấm tay từng nút.

use std::path::Path;

use crate::db::{self, BlockInput};
use crate::models;
use crate::provider;

fn ok(cond: bool, msg: &str) -> bool {
    println!("  {} {}", if cond { "[ok]" } else { "[FAIL]" }, msg);
    cond
}

pub fn run(dir: Option<String>) -> i32 {
    println!("== Mavik Studio self-test ==");
    let mut pass = 0usize;
    let mut fail = 0usize;

    // [0] Danh sách lệnh mà frontend gọi phải khớp đúng tên lệnh đăng ký.
    // Lỗi đặt tên lệnh chỉ lộ ra khi người dùng bấm nút — kiểm ở đây để không.
    // DANH SÁCH NÀY PHẢI KHỚP `call("...")` TRONG src/ — sinh từ mã nguồn, không sửa tay.
    println!("\n[0] Tên lệnh Tauri");
    let called = [
        "app_info",
        "cache_clear",
        "cache_info",
        "cancel_translation",
        "chat_completion",
        "delete_chapter",
        "delete_project",
        "export_chapter",
        "font_list",
        "font_upload",
        "import_archive",
        "import_folder",
        "import_images",
        "import_url",
        "inpaint_status",
        "inpaint_warm",
        "list_blocks",
        "list_chapters",
        "list_pages",
        "list_projects",
        "model_download",
        "model_info",
        "model_list",
        "model_open_folder",
        "model_packs",
        "model_remove",
        "ocr_detect_page",
        "open_data_dir",
        "save_temp_image",
        "page_draw",
        "page_erase",
        "page_paint",
        "page_pick",
        "page_merge",
        "page_render",
        "page_reset",
        "page_split",
        "page_thumb",
        "page_undo",
        "provider_probe",
        "psd_export",
        "psd_import",
        "qc_replace",
        "qc_scan",
        "runtime_download",
        "runtime_status",
        "save_blocks",
        "scan_folder",
        "scan_paths",
        "smart_mask",
        "translate_chapter",
        "translate_free",
    ];
    let registered = crate::registered_commands();
    let missing: Vec<&str> = called
        .iter()
        .copied()
        .filter(|c| !registered.contains(&c.to_string()))
        .collect();
    if ok(
        missing.is_empty(),
        &format!(
            "{} lệnh frontend gọi đều tồn tại{}",
            called.len(),
            if missing.is_empty() {
                String::new()
            } else {
                format!(" (thiếu: {})", missing.join(", "))
            }
        ),
    ) {
        pass += 1
    } else {
        fail += 1
    }

    // Lệnh đã đăng ký nhưng frontend không gọi — thường là code chết, cảnh báo để dọn dẹp.
    let unused: Vec<&str> = registered
        .iter()
        .map(String::as_str)
        .filter(|c| !called.contains(c))
        .collect();
    if unused.is_empty() {
        println!("  [ok] không có lệnh đăng ký mà frontend không dùng");
        pass += 1
    } else {
        println!("  [--] lệnh đăng ký nhưng frontend không gọi: {}", unused.join(", "));
        pass += 1
    }

    // 1. SQLite
    let mut conn = match db::open() {
        Ok(c) => c,
        Err(e) => {
            println!("[FAIL] mở database: {e}");
            return 1;
        }
    };
    let path = db::data_dir().map(|d| d.join("mavik.db")).unwrap_or_default();
    println!("\n[1] SQLite");
    println!("  file: {}", path.to_string_lossy());
    if ok(conn.prepare("SELECT 1").is_ok(), "kết nối + migrate schema") {
        pass += 1
    } else {
        fail += 1
    }

    // 2. Thư viện dự án
    println!("\n[2] Thư viện");
    match db::list_projects(&conn) {
        Ok(rows) => {
            println!("  {} dự án đang có", rows.len());
            for p in rows.iter().take(5) {
                println!("    · {} — {} chương / {} trang", p.name, p.chapters, p.pages);
            }
            pass += 1;
        }
        Err(e) => {
            println!("  [FAIL] {e}");
            fail += 1;
        }
    }

    // 3. Nhập truyện thật (nếu có thư mục mẫu)
    // Mọi dự án thử được tạo trong lần chạy này — dọn hết, không chỉ cái cuối.
    let mut cleanup: Vec<String> = Vec::new();
    if let Some(dir) = dir {
        println!("\n[3] Nhập thư mục");
        println!("  nguồn: {dir}");
        match crate::import::scan_folder(dir.clone(), true) {
            Ok(scan) => {
                println!(
                    "  quét: {} chương, {} ảnh rời, tổng {}",
                    scan.chapters.len(),
                    scan.images.len(),
                    scan.total
                );
                for c in &scan.chapters {
                    println!("    · {} — {} trang", c.name, c.count);
                }
                if ok(scan.total > 0, "quét ra ảnh") {
                    pass += 1
                } else {
                    fail += 1
                }
            }
            Err(e) => {
                println!("  [FAIL] quét: {e}");
                fail += 1;
            }
        }

        // Ghi vào SQLite đúng như nút "Nhập truyện" gọi.
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let scan = crate::import::scan_folder(dir.clone(), true).unwrap_or(crate::import::ScanResult {
            chapters: vec![],
            images: vec![],
            total: 0,
        });
        let pid = uuid::Uuid::new_v4().to_string();
        let title = Path::new(&dir)
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| "Self-test".into());
        let cover = scan
            .chapters
            .first()
            .map(|c| Path::new(&c.dir).join("page01.png"))
            .filter(|p| p.exists())
            .or_else(|| scan.images.first().map(std::path::PathBuf::from))
            .map(|p| p.to_string_lossy().to_string());
        let mut written = 0usize;
        if db::upsert_project(&conn, &pid, &title, &dir, cover.as_deref(), ts).is_ok() {
            let mut pos = 0i64;
            // Giống `import_folder`: thư mục con = chương, ảnh rời = một chương
            // mang tên dự án. Bản trước bỏ qua ảnh rời nên nhập thư mục phẳng ra 0.
            let mut groups: Vec<(String, Vec<std::path::PathBuf>)> = Vec::new();
            for c in &scan.chapters {
                let mut imgs: Vec<std::path::PathBuf> = std::fs::read_dir(&c.dir)
                    .map(|rd| {
                        rd.flatten()
                            .map(|e| e.path())
                            .filter(|p| crate::import::is_image(p))
                            .collect()
                    })
                    .unwrap_or_default();
                imgs.sort_by_key(|x| {
                    crate::import::natural_key(&x.file_name().unwrap_or_default().to_string_lossy())
                });
                if !imgs.is_empty() {
                    groups.push((c.name.clone(), imgs));
                }
            }
            if !scan.images.is_empty() {
                groups.push((
                    title.clone(),
                    scan.images.iter().map(std::path::PathBuf::from).collect(),
                ));
            }

            for (name, imgs) in &groups {
                let cid = uuid::Uuid::new_v4().to_string();
                if db::insert_chapter(&conn, &cid, &pid, name, imgs.len(), pos, ts).is_err() {
                    continue;
                }
                for (i, img) in imgs.iter().enumerate() {
                    let (w, h) = image::image_dimensions(img).unwrap_or((0, 0));
                    let _ = db::insert_page(
                        &conn,
                        &uuid::Uuid::new_v4().to_string(),
                        &cid,
                        i as i64,
                        &img.to_string_lossy(),
                        w,
                        h,
                    );
                    written += 1;
                }
                pos += 1;
            }
        }
        if ok(
            written == scan.total && written > 0,
            &format!("ghi {written}/{} trang vào SQLite", scan.total),
        ) {
            pass += 1
        } else {
            fail += 1
        }

        // Đọc lại y như UI: dự án → chương → trang, kèm kích thước ảnh thật.
        let projects = db::list_projects(&conn).unwrap_or_default();
        if let Some(p) = projects.iter().find(|p| p.id == pid) {
            let chapters = db::list_chapters(&conn, &p.id).unwrap_or_default();
            let mut dims_ok = true;
            for c in &chapters {
                for pg in db::list_pages(&conn, &c.id).unwrap_or_default() {
                    if pg.width == 0 || pg.height == 0 {
                        dims_ok = false;
                    }
                }
            }
            if ok(
                !chapters.is_empty() && p.pages == written && dims_ok,
                &format!(
                    "đọc lại: {} chương / {} trang, kích thước ảnh đúng",
                    chapters.len(),
                    p.pages
                ),
            ) {
                pass += 1
            } else {
                fail += 1
            }
        }

        cleanup.push(pid.clone());
    }

    // 4. Ghi / đọc block (đường đi của bản dịch)
    println!("\n[4] Khối chữ");
    let chapter = conn
        .query_row(
            "SELECT id FROM chapters ORDER BY rowid DESC LIMIT 1",
            [],
            |r| r.get::<_, String>(0),
        )
        .ok();
    match chapter {
        Some(cid) => {
            let pages = db::list_pages(&conn, &cid).unwrap_or_default();
            println!("  chương thử: {cid} · {} trang", pages.len());
            if let Some(page) = pages.first() {
                let sample = vec![
                    BlockInput {
                        id: None,
                        x: 40.0,
                        y: 60.0,
                        w: 220.0,
                        h: 90.0,
                        source_text: "おはよう".into(),
                        target_text: "Chào buổi sáng".into(),
                        font: "Noto Sans".into(),
                        style: "regular".into(),
                        angle: 0.0,
                        kind: "bubble".into(),
                    },
                    BlockInput {
                        id: None,
                        x: 60.0,
                        y: 300.0,
                        w: 180.0,
                        h: 70.0,
                        source_text: "ドン".into(),
                        target_text: "BỊCH".into(),
                        font: "Bangers".into(),
                        style: "sfx".into(),
                        angle: -6.0,
                        kind: "sfx".into(),
                    },
                ];
                match db::replace_blocks(&mut conn, &page.id, &sample) {
                    Ok(()) => {
                        let back = db::list_blocks(&conn, &page.id).unwrap_or_default();
                        if ok(
                            back.len() == 2
                                && back.iter().any(|b| b.target_text == "Chào buổi sáng")
                                && back.iter().any(|b| b.kind == "sfx"),
                            &format!("ghi 2 block → đọc lại {} block", back.len()),
                        ) {
                            pass += 1
                        } else {
                            fail += 1
                        }
                        test_pipeline(&conn, &page.id, &mut pass, &mut fail);
                        // Xoá chữ + chèn chữ trên chính ảnh thật của người dùng.
                        test_inpaint_render(
                            std::path::Path::new(&page.path),
                            &back,
                            &mut pass,
                            &mut fail,
                        );
                        // dọn dẹp để không để lại dữ liệu thử
                        let _ = db::replace_blocks(&mut conn, &page.id, &[]);
                        let _ = conn.execute(
                            "UPDATE pages SET ocr_done = 0 WHERE id = ?1",
                            rusqlite::params![page.id],
                        );
                    }
                    Err(e) => {
                        println!("  [FAIL] ghi block: {e}");
                        fail += 1;
                    }
                }
            } else {
                println!("  (chưa có trang nào để thử — bỏ qua)");
            }
        }
        None => println!("  (chưa có chương nào — bỏ qua; hãy nhập truyện trước)"),
    }

    // 5. Gói model trên đĩa
    println!("\n[5] Gói model");
    if let Ok(dir) = models::models_dir() {
        println!("  thư mục: {}", dir.to_string_lossy());
    }
    for s in models::all_status() {
        println!(
            "    {:<10} {:<9} {} {}",
            s.id,
            format!("{:?}", s.source).to_lowercase(),
            if s.installed { "sẵn sàng" } else { "chưa có " },
            if s.disk_mb > 0.0 {
                format!("· {} MB", s.disk_mb)
            } else {
                String::new()
            }
        );
    }
    pass += 1;

    // 6. Mạng thật: dịch miễn phí
    println!("\n[6] Dịch miễn phí (gọi mạng thật)");
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build();
    match rt {
        Ok(rt) => {
            let res = rt.block_on(provider::translate_free(
                "おはよう".into(),
                "auto".into(),
                "vi".into(),
                "google".into(),
            ));
            match res {
                Ok(t) => {
                    println!("  → {}", t.text);
                    if ok(!t.text.trim().is_empty(), "Google trả về bản dịch") {
                        pass += 1
                    } else {
                        fail += 1
                    }
                }
                Err(e) => {
                    println!("  [warn] {e}");
                    println!("  (mạng bị chặn thì tính năng dịch miễn phí cũng không chạy được)");
                    fail += 1;
                }
            }
        }
        Err(e) => {
            println!("  [FAIL] tokio: {e}");
            fail += 1;
        }
    }

    // 7. Kiểm tra endpoint AI sai key → phải báo lỗi thật, không bịa
    println!("\n[7] Nhà cung cấp AI (key rỗng → phải báo lỗi)");
    if let Ok(rt) = tokio::runtime::Builder::new_current_thread().enable_all().build() {
        let res = rt.block_on(provider::provider_probe(provider::ProviderInput {
            base_url: "https://api.openai.com/v1".into(),
            key: String::new(),
            auth: provider::Auth::Bearer,
            preset_id: "openai".into(),
        }));
        match res {
            Ok(r) => {
                println!("  ok={} · {} · {}", r.ok, r.latency_ms, r.message);
                if ok(!r.ok, "key rỗng bị từ chối (không giả lập thành công)") {
                    pass += 1
                } else {
                    fail += 1
                }
            }
            Err(e) => {
                println!("  lỗi mạng: {e}");
            }
        }
    }

    // Dọn dự án thử để không làm bẩn thư viện người dùng.
    // Xoá cả các dự án cùng tên còn sót từ những lần chạy trước (nếu có).
    if !cleanup.is_empty() {
        let mut names: Vec<String> = Vec::new();
        for pid in &cleanup {
            if let Ok(name) = conn.query_row(
                "SELECT name FROM projects WHERE id = ?1",
                rusqlite::params![pid],
                |r| r.get::<_, String>(0),
            ) {
                if !names.contains(&name) {
                    names.push(name);
                }
            }
            let _ = db::delete_project(&conn, pid);
        }
        for name in names {
            let stale: Vec<String> = conn
                .prepare("SELECT id FROM projects WHERE name = ?1")
                .map(|mut st| {
                    st.query_map(rusqlite::params![name], |r| r.get::<_, String>(0))
                        .map(|rows| rows.filter_map(Result::ok).collect())
                        .unwrap_or_default()
                })
                .unwrap_or_default();
            for pid in stale {
                let _ = db::delete_project(&conn, &pid);
            }
        }
        println!("\n(đã xoá {} dự án thử khỏi thư viện)", cleanup.len());
    }

    // Nhận diện chữ: chạy sau cùng vì cần engine OCR (không phụ thuộc dữ liệu
    // dự án nên vẫn kiểm được kể cả khi thư mục người dùng rỗng).
    test_ocr_japanese(&mut pass, &mut fail);

    // Nghiệm thu đầu-cuối chỉ chạy khi được yêu cầu rõ (cần một chương Nhật có
    // thật trên đĩa), để `--selftest` thường vẫn nhanh và không phụ thuộc dữ liệu.
    if std::env::var("MAVIK_E2E").is_ok() {
        e2e_real_chapter(&mut pass, &mut fail);
    }

    test_ship_features(&mut pass, &mut fail);
    test_page_ops_db(&mut pass, &mut fail);
    test_manual_editor(&mut pass, &mut fail);
    test_bubble_mask(&mut pass, &mut fail);
    test_transcript_matching(&mut pass, &mut fail);
    test_page_edit_isolation(&mut pass, &mut fail);

    println!("\n== {} đạt / {} lỗi ==", pass, fail);
    if fail == 0 {
        0
    } else {
        1
    }
}

fn test_transcript_matching(pass: &mut usize, fail: &mut usize) {
    let check = || -> Result<bool, String> {
        let mut conn = rusqlite::Connection::open_in_memory().map_err(|e| e.to_string())?;
        conn.execute_batch(
            "CREATE TABLE pages (id TEXT, chapter_id TEXT);
             CREATE TABLE text_blocks (id TEXT, page_id TEXT, source_text TEXT, target_text TEXT, font TEXT, x REAL);
             INSERT INTO pages VALUES ('p','chapter');
             INSERT INTO text_blocks VALUES ('a','p','Hello','','',24), ('b','p','Bye','','My Font',48);",
        ).map_err(|e| e.to_string())?;
        let file = "MAVIK-TXT 1\nCHAPTER chapter\nTARGET vi\n\n[0002|b]\nTRANG 1\nGOC \"Bye\"\nDICH:\nTạm biệt\n\n[0001|a]\nTRANG 1\nGOC \"Hello\"\nDICH: Xin chào\nBạn ơi";
        let applied = crate::transcript::apply_transcript(&mut conn, "chapter", file, "MTO Astro City")?;
        let a: (String, String, f64) = conn.query_row(
            "SELECT target_text, font, x FROM text_blocks WHERE id = 'a'", [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        ).map_err(|e| e.to_string())?;
        let stale = file.replace("Tạm biệt", "Đổi thử").replace("GOC \"Hello\"", "GOC \"Changed\"");
        let rolled_back = crate::transcript::apply_transcript(&mut conn, "chapter", &stale, "Other").is_err();
        let b: (String, String, f64) = conn.query_row(
            "SELECT target_text, font, x FROM text_blocks WHERE id = 'b'", [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        ).map_err(|e| e.to_string())?;
        Ok(applied["p"].len() == 2 && a == ("Xin chào\nBạn ơi".into(), "MTO Astro City".into(), 24.0)
            && b == ("Tạm biệt".into(), "My Font".into(), 48.0) && rolled_back)
    };
    match check() {
        Ok(correct) if ok(correct, "TXT nhập theo mã, giữ vị trí và từ chối OCR đã thay đổi") => *pass += 1,
        Ok(_) => *fail += 1,
        Err(error) => { println!("  [FAIL] nhập lời thoại TXT: {error}"); *fail += 1; }
    }
    if ok(crate::ocr::is_dialogue("bubble", r#"{"bubbleBox":[1,2,20,30]}"#)
        && !crate::ocr::is_dialogue("text", r#"{"bubbleBox":[1,2,20,30]}"#)
        && !crate::ocr::is_dialogue("bubble", r#"{"bubbleBox":null}"#),
        "chế độ bóng thoại bỏ qua chữ ngoài bóng và vùng chưa xác nhận") {
        *pass += 1;
    } else { *fail += 1; }
}

fn test_bubble_mask(pass: &mut usize, fail: &mut usize) {
    let mut page = image::RgbaImage::from_pixel(60, 40, image::Rgba([255; 4]));
    for y in 8..32 { page.put_pixel(10, y, image::Rgba([0, 0, 0, 255])); }
    for y in 16..24 {
        for x in 24..27 { page.put_pixel(x, y, image::Rgba([0, 0, 0, 255])); }
    }
    let block = crate::db::BlockRow {
        id: "test".into(), page_id: "test".into(), x: 10.0, y: 8.0, w: 40.0, h: 24.0,
        source_text: "I".into(), target_text: String::new(), font: String::new(),
        style: String::new(), angle: 0.0, kind: "bubble".into(),
    };
    let mut mask = image::GrayImage::new(60, 40);
    crate::inpaint::build_block_mask(&page, &mut mask, &[block]);
    if ok(mask.get_pixel(10, 20)[0] == 0 && mask.get_pixel(25, 20)[0] > 0,
        "mask giữ viền bong bóng và vẫn bắt nét chữ") { *pass += 1; } else { *fail += 1; }

    let gray: Vec<_> = page.pixels().map(|pixel| pixel[0]).collect();
    let picks_text = crate::inpaint::scan_text(&gray, 60, 40, 29, 20)
        .is_ok_and(|(mask, _)| mask[20 * 60 + 25] == 255 && mask[20 * 60 + 29] == 0);
    let rejects_blank = crate::inpaint::scan_text(&gray, 60, 40, 54, 20).is_err();
    if ok(picks_text && rejects_blank, "Bút AI bắt nét gần điểm bấm và bỏ qua nền trống") {
        *pass += 1;
    } else {
        *fail += 1;
    }
}

fn test_page_edit_isolation(pass: &mut usize, fail: &mut usize) {
    let check = || -> Result<bool, String> {
        use crate::{db, inpaint};
        let token = uuid::Uuid::new_v4();
        let old_id = format!("legacy-{token}");
        let new_id = format!("import-{token}");
        let raw = std::env::temp_dir().join(format!("mavik-import-{token}.png"));
        let legacy = inpaint::cleaned_path(&raw)?;
        let old_edit = inpaint::page_clean_path(&old_id)?;
        let new_edit = inpaint::page_clean_path(&new_id)?;
        let clean = image::RgbaImage::from_pixel(8, 8, image::Rgba([100, 100, 100, 255]));
        inpaint::save_png_fast(&clean, &legacy)?;
        let conn = rusqlite::Connection::open_in_memory().map_err(|e| e.to_string())?;
        conn.execute_batch("CREATE TABLE pages (id TEXT, path TEXT); CREATE TABLE projects (cover TEXT);")
            .map_err(|e| e.to_string())?;
        conn.execute("INSERT INTO pages VALUES (?1, ?2)", [&old_id, &raw.to_string_lossy().into_owned()])
            .map_err(|e| e.to_string())?;
        db::migrate_work_files(&conn)?;
        conn.execute("INSERT INTO pages VALUES (?1, ?2)", [&new_id, &raw.to_string_lossy().into_owned()])
            .map_err(|e| e.to_string())?;
        db::migrate_work_files(&conn)?;
        let isolated = !new_edit.exists() && image::open(&old_edit).is_ok_and(|img| img.to_rgba8() == clean);
        let _ = std::fs::remove_file(&legacy);
        let _ = std::fs::remove_file(&old_edit);
        Ok(isolated)
    };
    match check() {
        Ok(isolated) if ok(isolated, "nhập lại cùng ảnh gốc giữ bản sửa cũ riêng, trang mới chưa xoá chữ") => *pass += 1,
        Ok(_) => *fail += 1,
        Err(error) => { println!("  [FAIL] cô lập bản sửa khi nhập: {error}"); *fail += 1; }
    }
}

fn test_manual_editor(pass: &mut usize, fail: &mut usize) {
    use image::{Rgba, RgbaImage};
    use unicode_normalization::UnicodeNormalization;
    println!("\n[11] Chỉnh nền và định dạng chữ");

    let test = || -> Result<(bool, bool, bool), String> {
        let path = std::env::temp_dir().join(format!("mavik-brush-{}.png", uuid::Uuid::new_v4()));
        let input = RgbaImage::from_fn(64, 32, |x, _| {
            if x < 32 { Rgba([180, 0, 0, 255]) } else { Rgba([255, 255, 255, 255]) }
        });
        input.save(&path).map_err(|e| e.to_string())?;
        let edit = crate::inpaint::run_paint(&path, &crate::inpaint::PaintRequest {
            page_id: "brush-test".into(),
            strokes: vec![crate::inpaint::Stroke { points: vec![[48.0, 16.0]], radius: 10.0 }],
            color: "#ffffff".into(),
            hardness: 0.0,
            opacity: 50.0,
            clone_offset: Some([-32, 0]),
            base: None,
        })?;
        let clean = crate::inpaint::page_clean_path("brush-test").expect("self-test work directory");
        if !clean.starts_with(crate::inpaint::work_dir()?) || path.with_extension("png") == clean {
            return Err("Ảnh làm việc phải được ghi trong thư mục riêng của Mavik Studio".into());
        }
        let result = image::open(&edit.path).map_err(|e| e.to_string())?.into_rgba8();
        let center = result.get_pixel(48, 16)[1];
        let edge = result.get_pixel(54, 16)[1];
        let brush = center > 0 && center < edge && edge < 255
            && result.get_pixel(59, 16) == input.get_pixel(59, 16);
        crate::inpaint::clear_history(&clean);
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(&clean);

        let mut image = RgbaImage::new(320, 200);
        let block = crate::db::BlockRow {
            id: "formatted".into(), page_id: "brush-test".into(),
            x: 35.0, y: 40.0, w: 250.0, h: 100.0,
            source_text: String::new(), target_text: "Chào buổi sáng".into(),
            font: "Segoe UI".into(), angle: 18.0, kind: "text".into(),
            style: serde_json::json!({
                "size": 38, "align": "left", "color": "#ff0000",
                "outline": true, "strokeColor": "#ffffff", "strokeWidth": 3,
                "fill": {"mode": "stripes", "from": "#ff0000", "to": "#00ff00"}
            }).to_string(),
        };
        let req = crate::render::RenderRequest {
            page_id: "brush-test".into(), use_cleaned: true,
            font: String::new(), color: String::new(), outline: String::new(),
            outline_width: 2.0, include_untranslated: false,
        };
        let (drawn, _) = crate::render::draw_blocks(&mut image, std::slice::from_ref(&block), &req)?;
        let has_red = image.pixels().any(|p| p[3] > 128 && p[0] > 200 && p[1] < 75);
        let has_green = image.pixels().any(|p| p[3] > 128 && p[1] > 200 && p[0] < 75);
        // Chữ cong + gradient tuyến tính hai màu: phải vẽ được và khác hẳn chữ thẳng.
        let curved_block = crate::db::BlockRow {
            style: serde_json::json!({
                "size": 34, "align": "center", "color": "#ff0000",
                "fill": {"mode": "linear", "from": "#ff0000", "to": "#0000ff", "angle": 90},
                "curve": [0, -45, 0]
            }).to_string(),
            ..block.clone()
        };
        let mut curved = RgbaImage::new(320, 200);
        let (curved_drawn, _) = crate::render::draw_blocks(&mut curved, std::slice::from_ref(&curved_block), &req)?;
        let curved_red = curved.pixels().any(|p| p[3] > 128 && p[0] > p[2].saturating_add(60));
        let curved_blue = curved.pixels().any(|p| p[3] > 128 && p[2] > p[0].saturating_add(60));
        let curve_ok = curved_drawn == 1 && curved_red && curved_blue && curved != image;
        let mut decomposed = block;
        decomposed.target_text = decomposed.target_text.nfd().collect();
        let mut image_nfd = RgbaImage::new(320, 200);
        crate::render::draw_blocks(&mut image_nfd, &[decomposed], &req)?;
        Ok((brush, drawn == 1 && has_red && has_green && image == image_nfd, curve_ok))
    };

    match test() {
        Ok((brush, text, curve)) => {
            for (passed, label) in [
                (brush, "cọ sao chép giữ vùng ngoài nét, có độ mềm và độ đục"),
                (text, "chữ Việt giữ dấu ở hai dạng Unicode và có chất liệu sau khi xoay"),
                (curve, "chữ cong theo đường cong và gradient tuyến tính hai màu"),
            ] {
                if ok(passed, label) { *pass += 1; } else { *fail += 1; }
            }
        }
        Err(error) => {
            println!("  [FAIL] {error}");
            *fail += 1;
        }
    }
}

/// Exercise OCR, the configured free provider, LaMa and typesetting without opening a window.
pub fn review_pages(args: &[String]) -> Result<(), String> {
    use crate::translate::{translate_batch, JobConfig, Meter, Pacer};
    use std::path::Path;
    use std::sync::atomic::AtomicBool;

    let [language, font, pages @ ..] = args else {
        return Err("Dùng --review-pages <ngôn ngữ gốc> <font> <ảnh sao chép...>".into());
    };
    if pages.is_empty() {
        return Err("Cần ít nhất một ảnh để kiểm tra.".into());
    }
    let cfg: JobConfig = serde_json::from_value(serde_json::json!({
        "chapterId": "review",
        "sourceLang": language,
        "targetLang": "vi",
        "style": "literary",
        "mode": "free",
        "freeEngine": "google",
    })).map_err(|e| e.to_string())?;
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(|e| e.to_string())?;
    let mut pacer = Pacer::new(60);
    let mut meter = Meter::default();
    let cancel = AtomicBool::new(false);
    for path in pages {
        let page = Path::new(path);
        let (detected, ms) = crate::ocr::read_page_for_language(path, language)?;
        println!("{} · OCR {} khối / {ms} ms", page.display(), detected.len());
        if detected.is_empty() {
            continue;
        }
        let text: Vec<_> = detected.iter().map(|b| b.source_text.clone()).collect();
        let translated = runtime.block_on(translate_batch(&cfg, &text, &mut pacer, &cancel, &mut meter))?;
        let blocks: Vec<_> = detected.into_iter().zip(translated).map(|(block, translation)| {
            println!("  {} → {}", block.source_text, translation);
            crate::db::BlockRow {
                id: block.id.unwrap_or_default(), page_id: "review".into(),
                x: block.x, y: block.y, w: block.w, h: block.h,
                source_text: block.source_text, target_text: translation,
                font: font.clone(), style: block.style, angle: block.angle, kind: block.kind,
            }
        }).collect();
        let page_id = uuid::Uuid::new_v4().to_string();
        let erase = crate::inpaint::erase_blocks_on_page(page, &page_id, &blocks, Some("src"))?;
        let rendered = crate::render::render_page(page, &blocks, &crate::render::RenderRequest {
            page_id, use_cleaned: true,
            font: font.clone(), color: "#000000".into(), outline: "#ffffff".into(),
            outline_width: 1.5, include_untranslated: false,
        })?;
        println!("  LaMa {} px · dàn chữ {} khối · {} cần chỉnh", erase.erased_px, rendered.drawn, rendered.skipped);
        println!("  {}", rendered.path);
    }
    Ok(())
}

/// Kiểm bốn tính năng mới (xuất bản, cắt/ghép trang, soát lỗi, PSD) trên dữ
/// liệu dựng tại chỗ — không cần dự án thật, không đụng thư viện người dùng.
fn test_ship_features(pass: &mut usize, fail: &mut usize) {
    println!("\n[7] Xuất bản");
    // Trang thử 240×120 có vạch dọc ở giữa để kiểm cắt/ghép đúng pixel.
    let mut page = image::RgbaImage::from_pixel(240, 120, image::Rgba([250, 250, 250, 255]));
    for y in 0..120u32 {
        page.put_pixel(120, y, image::Rgba([10, 10, 10, 255]));
    }
    let blocks = vec![crate::db::BlockRow {
        id: "t1".into(),
        page_id: "p".into(),
        x: 20.0,
        y: 20.0,
        w: 90.0,
        h: 40.0,
        source_text: "おはよう".into(),
        target_text: "Chào buổi sáng".into(),
        font: "Segoe UI".into(),
        style: "normal".into(),
        angle: 0.0,
        kind: "bubble".into(),
    }];

    // PDF: header + số trang + xref phải đọc ngược được.
    match crate::export::pdf_bytes(&[page.clone(), page.clone()], "Thử nghiệm") {
        Ok(bytes) => match crate::export::verify_pdf(&bytes) {
            Ok(n) => {
                if ok(
                    n == 2 && bytes.len() > 2000,
                    &format!("PDF 2 trang, {} byte, xref hợp lệ", bytes.len()),
                ) {
                    *pass += 1
                } else {
                    *fail += 1
                }
            }
            Err(e) => {
                println!("  [FAIL] PDF hỏng: {e}");
                *fail += 1
            }
        },
        Err(e) => {
            println!("  [FAIL] dựng PDF: {e}");
            *fail += 1
        }
    }

    // CSV: đúng số dòng, có BOM, có cả chữ gốc và bản dịch.
    let csv = crate::export::csv_bytes(&[(0, blocks.clone()), (1, blocks.clone())]);
    let text = String::from_utf8_lossy(&csv);
    if ok(
        text.starts_with('\u{feff}')
            && text.lines().count() == 3
            && text.contains("Chào buổi sáng")
            && text.contains("おはよう"),
        &format!("CSV {} dòng, có BOM + chữ gốc + bản dịch", text.lines().count()),
    ) {
        *pass += 1
    } else {
        *fail += 1
    }

    println!("\n[8] Cắt / ghép trang");
    match crate::pages::split_image(&page, "v", 2) {
        Ok(pieces) => {
            let dims_ok = pieces.len() == 2
                && pieces[0].image.width() == 120
                && pieces[1].image.width() == 120
                && pieces[1].offset == 120;
            // Ghép lại phải ra đúng ảnh gốc từng pixel.
            let flat: Vec<image::RgbaImage> =
                pieces.iter().map(|p| p.image.clone()).collect();
            let (joined, offsets) = crate::pages::merge_images(&flat, "h", 0);
            let same = joined.dimensions() == page.dimensions()
                && joined.as_raw() == page.as_raw();
            if ok(dims_ok, "cắt dọc 2 phần: 120×120 mỗi phần, offset đúng") {
                *pass += 1
            } else {
                *fail += 1
            }
            if ok(
                same && offsets == vec![(0, 0), (120, 0)],
                "ghép lại trùng khít ảnh gốc từng pixel",
            ) {
                *pass += 1
            } else {
                *fail += 1
            }
            // Cắt ngang 4 phần: tổng chiều cao vẫn đủ.
            match crate::pages::split_image(&page, "h", 4) {
                Ok(ps) => {
                    let sum: u32 = ps.iter().map(|p| p.image.height()).sum();
                    if ok(sum == 120, &format!("cắt ngang 4 phần cộng lại {sum}/120 px")) {
                        *pass += 1
                    } else {
                        *fail += 1
                    }
                }
                Err(e) => {
                    println!("  [FAIL] cắt ngang: {e}");
                    *fail += 1
                }
            }
        }
        Err(e) => {
            println!("  [FAIL] cắt trang: {e}");
            *fail += 1
        }
    }

    println!("\n[9] Soát lỗi");
    let cases: [(&str, &str, &str); 5] = [
        ("おはよう", "", "empty"),
        ("おはよう", "おはよう", "same"),
        ("おはよう", "Chào buổi sáng", ""),
        ("短い", "Một câu dài gấp nhiều lần chữ gốc để kiểm tràn bong bóng", "long"),
        ("これはとても長い日本語の文章です", "Ngắn", "short"),
    ];
    let mut hit = 0usize;
    for (src, dst, want) in cases {
        let got = crate::qc::classify(src, dst).map(|(k, _)| k).unwrap_or_default();
        if got == want {
            hit += 1;
        } else {
            println!("    · {:?} → {:?}: mong {want:?}, nhận {got:?}", src, dst);
        }
    }
    if ok(hit == cases.len(), &format!("phân loại đúng {hit}/{} trường hợp", cases.len())) {
        *pass += 1
    } else {
        *fail += 1
    }
    let (t1, n1) = crate::qc::replace_in_text("Cậu khỏe không? CẬU ổn chứ?", "cậu", "bạn", false);
    let (t2, n2) = crate::qc::replace_in_text("Cậu khỏe không?", "cậu", "bạn", true);
    if ok(
        n1 == 2 && t1 == "bạn khỏe không? bạn ổn chứ?" && n2 == 0 && t2 == "Cậu khỏe không?",
        &format!("thay chuỗi: không phân biệt = {n1} lần, phân biệt = {n2} lần"),
    ) {
        *pass += 1
    } else {
        println!("    · kết quả: {t1:?} / {t2:?}");
        *fail += 1
    }

    println!("\n[10] PSD");
    let base = image::RgbaImage::from_pixel(64, 32, image::Rgba([20, 40, 60, 255]));
    let mut overlay = image::RgbaImage::from_pixel(64, 32, image::Rgba([0, 0, 0, 0]));
    for x in 0..10u32 {
        overlay.put_pixel(x, 0, image::Rgba([255, 0, 0, 255]));
    }
    let mut composite = base.clone();
    image::imageops::overlay(&mut composite, &overlay, 0, 0);
    match crate::psd::build_psd(
        64,
        32,
        &[("Nen".into(), base), ("Chu".into(), overlay)],
        &composite,
    ) {
        Ok(data) => {
            let head_ok = data.starts_with(b"8BPS") && data.len() > 64 * 32 * 4;
            if ok(head_ok, &format!("PSD 2 layer, {} byte", data.len())) {
                *pass += 1
            } else {
                *fail += 1
            }
            match crate::psd::decode_psd(&data) {
                Ok(back) => {
                    let same = back.dimensions() == (64, 32) && back.as_raw() == composite.as_raw();
                    if ok(same, "đọc lại PSD ra đúng ảnh gộp từng pixel") {
                        *pass += 1
                    } else {
                        *fail += 1
                    }
                }
                Err(e) => {
                    println!("  [FAIL] đọc lại PSD: {e}");
                    *fail += 1
                }
            }
        }
        Err(e) => {
            println!("  [FAIL] dựng PSD: {e}");
            *fail += 1
        }
    }
}

/// Kiểm phần ghi SQLite của cắt/ghép trên cơ sở dữ liệu thật: dời vị trí trang,
/// xoá trang cũ, chèn trang mới, dời khối chữ. Đây là chỗ dễ sai nhất (SQL),
/// nên phải chạy thật chứ không chỉ kiểm toán ảnh.
fn test_page_ops_db(pass: &mut usize, fail: &mut usize) {
    println!("\n[8b] Cắt / ghép — ghi SQLite");
    let dir = std::env::temp_dir().join("mavik-selftest-ops");
    let _ = std::fs::create_dir_all(&dir);
    let mut files: Vec<String> = Vec::new();
    for i in 0..3 {
        let p = dir.join(format!("op{i}.png"));
        let img = image::RgbaImage::from_pixel(240, 120, image::Rgba([200, 200, 200, 255]));
        if img.save(&p).is_err() {
            println!("  [FAIL] không ghi được ảnh thử");
            *fail += 1;
            return;
        }
        files.push(p.to_string_lossy().to_string());
    }
    let mut conn = match db::open() {
        Ok(c) => c,
        Err(e) => {
            println!("  [FAIL] mở DB: {e}");
            *fail += 1;
            return;
        }
    };
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let pid = uuid::Uuid::new_v4().to_string();
    let cid = uuid::Uuid::new_v4().to_string();
    if db::upsert_project(&conn, &pid, "selftest-ops", &dir.to_string_lossy(), None, now).is_err()
        || db::insert_chapter(&conn, &cid, &pid, "ch", 3, 0, now).is_err()
    {
        println!("  [FAIL] không tạo được dự án thử");
        *fail += 1;
        return;
    }
    let mut page_ids: Vec<String> = Vec::new();
    for (i, f) in files.iter().enumerate() {
        let id = uuid::Uuid::new_v4().to_string();
        if db::insert_page(&conn, &id, &cid, i as i64, f, 240, 120).is_err() {
            println!("  [FAIL] không chèn được trang thử");
            *fail += 1;
            return;
        }
        page_ids.push(id);
    }
    // Một khối chữ trên trang đầu để kiểm việc dời toạ độ.
    let blk = BlockInput {
        id: None,
        x: 10.0,
        y: 10.0,
        w: 40.0,
        h: 20.0,
        source_text: "おはよう".into(),
        target_text: "Chào buổi sáng".into(),
        font: String::new(),
        style: "normal".into(),
        angle: 0.0,
        kind: "bubble".into(),
    };
    if db::replace_blocks(&mut conn, &page_ids[0], std::slice::from_ref(&blk)).is_err() {
        println!("  [FAIL] không ghi được khối chữ thử");
        *fail += 1;
        return;
    }

    // --- cắt trang đầu thành 2 phần dọc
    let img = image::open(&files[0]).unwrap().to_rgba8();
    let pieces = crate::pages::split_image(&img, "v", 2).unwrap();
    let mut created: Vec<String> = Vec::new();
    for (i, piece) in pieces.iter().enumerate() {
        let p = dir.join(format!("op0_cat{}.png", i + 1));
        piece.image.save(&p).ok();
        created.push(p.to_string_lossy().to_string());
    }
    let mut per_part: Vec<Vec<BlockInput>> = vec![Vec::new(), Vec::new()];
    per_part[0].push(BlockInput {
        id: None,
        x: 10.0,
        y: 10.0,
        w: 40.0,
        h: 20.0,
        source_text: blk.source_text.clone(),
        target_text: blk.target_text.clone(),
        font: blk.font.clone(),
        style: blk.style.clone(),
        angle: 0.0,
        kind: blk.kind.clone(),
    });
    let res = crate::pages::commit_split(&conn, &cid, 0, &page_ids[0], 2, &created, &per_part);
    match res {
        Ok(new_ids) => {
            let pages = db::list_pages(&conn, &cid).unwrap_or_default();
            let positions: Vec<i64> = pages.iter().map(|p| p.position).collect();
            let order_ok = positions == vec![0, 1, 2, 3];
            let old_gone = !pages.iter().any(|p| p.id == page_ids[0]);
            let parts_ok = new_ids.len() == 2
                && pages[0].id == new_ids[0]
                && pages[1].id == new_ids[1]
                && pages[2].id == page_ids[1];
            let blocks = db::list_blocks(&conn, &new_ids[0]).unwrap_or_default();
            let block_ok = blocks.len() == 1 && blocks[0].x == 10.0;
            if ok(
                order_ok && old_gone && parts_ok && block_ok,
                &format!(
                    "cắt: 4 trang, vị trí {:?}, trang cũ đã bỏ, khối chữ giữ {}",
                    positions,
                    blocks.len()
                ),
            ) {
                *pass += 1
            } else {
                println!("    · old_gone={old_gone} parts_ok={parts_ok} block_ok={block_ok}");
                *fail += 1
            }

            // --- ghép 2 trang cuối thành một
            let merged_path = dir.join("op_merge.png");
            image::RgbaImage::from_pixel(480, 120, image::Rgba([200, 200, 200, 255]))
                .save(&merged_path)
                .ok();
            let moved = vec![(
                0.0,
                0.0,
                crate::db::BlockRow {
                    id: "x".into(),
                    page_id: String::new(),
                    x: 10.0,
                    y: 10.0,
                    w: 40.0,
                    h: 20.0,
                    source_text: "おはよう".into(),
                    target_text: "Chào buổi sáng".into(),
                    font: String::new(),
                    style: "normal".into(),
                    angle: 0.0,
                    kind: "bubble".into(),
                },
            )];
            let merge_ids = vec![new_ids[1].clone(), page_ids[1].clone()];
            let new_id = uuid::Uuid::new_v4().to_string();
            match crate::pages::commit_merge(
                &conn,
                &cid,
                1,
                &merge_ids,
                &new_id,
                &merged_path.to_string_lossy(),
                480,
                120,
                &moved,
            ) {
                Ok(n) => {
                    let pages = db::list_pages(&conn, &cid).unwrap_or_default();
                    let positions: Vec<i64> = pages.iter().map(|p| p.position).collect();
                    let blocks = db::list_blocks(&conn, &new_id).unwrap_or_default();
                    if ok(
                        pages.len() == 3
                            && positions == vec![0, 1, 2]
                            && n == 1
                            && blocks.len() == 1
                            && !pages.iter().any(|p| merge_ids.contains(&p.id)),
                        &format!(
                            "ghép: {} trang, vị trí {:?}, {} khối chữ dời sang trang ghép",
                            pages.len(),
                            positions,
                            blocks.len()
                        ),
                    ) {
                        *pass += 1
                    } else {
                        *fail += 1
                    }
                }
                Err(e) => {
                    println!("  [FAIL] ghép (DB): {e}");
                    *fail += 1
                }
            }
        }
        Err(e) => {
            println!("  [FAIL] cắt (DB): {e}");
            *fail += 1
        }
    }

    let _ = db::delete_project(&conn, &pid);
    for f in &files {
        let _ = std::fs::remove_file(f);
    }
    let _ = std::fs::remove_dir_all(&dir);
}

/// Cho phép gọi từ `main` khi chạy bằng `--selftest`.
pub fn is_selftest_arg(argv: &[String]) -> Option<Option<String>> {    let i = argv.iter().position(|a| a == "--selftest")?;
    let dir = argv.get(i + 1).filter(|a| !a.starts_with("--")).cloned();
    Some(dir.filter(|d| Path::new(d).exists()))
}

/// Chạy đúng logic của `translate_batch` (chế độ miễn phí) trên block thật rồi
/// ghi lại vào SQLite — xác nhận bản dịch về đúng khối, không lệch dòng.
/// Kiểm tra `page_draw`: vẽ được, chỉ đổi đúng vùng, và hoàn tác trả lại ảnh cũ.
fn test_draw(conn: &rusqlite::Connection, page_id: &str, pass: &mut usize, fail: &mut usize) {
    use crate::draw::{DrawOp, DrawRequest};

    let src: String = match conn.query_row(
        "SELECT path FROM pages WHERE id = ?1",
        rusqlite::params![page_id],
        |r| r.get(0),
    ) {
        Ok(p) => p,
        Err(e) => {
            println!("  [FAIL] không đọc được trang: {e}");
            *fail += 1;
            return;
        }
    };
    let path = std::path::PathBuf::from(&src);
    let clean = crate::inpaint::page_clean_path(page_id).expect("self-test work directory");
    // Lần chạy trước có thể để lại `_clean.png` và lịch sử; dọn cả hai để phép
    // so sánh bên dưới là "vẽ trên ảnh gốc rồi hoàn tác về ảnh gốc".
    let _ = std::fs::remove_file(&clean);
    crate::inpaint::clear_history(&clean);
    let before = match image::open(&path) {
        Ok(i) => i.to_rgba8(),
        Err(e) => {
            println!("  [FAIL] không mở được ảnh: {e}");
            *fail += 1;
            return;
        }
    };
    let (w, h) = before.dimensions();
    let box_pts = vec![
        [(w as f64 * 0.2).round(), (h as f64 * 0.2).round()],
        [(w as f64 * 0.5).round(), (h as f64 * 0.4).round()],
    ];
    let req = DrawRequest {
        page_id: page_id.to_string(),
        base: Some("src".into()),
        ops: vec![
            DrawOp {
                kind: "ellipse".into(),
                points: box_pts.clone(),
                color: "#101010".into(),
                color2: String::new(),
                fill: "#ffffff".into(),
                width: 3.0,
                alpha: 1.0,
                radius: 0.0,
                src: String::new(),
                smooth: false,
            },
            DrawOp {
                kind: "line".into(),
                points: vec![[0.0, 0.0], [w as f64, h as f64]],
                color: "#ff0000".into(),
                color2: String::new(),
                fill: String::new(),
                width: 4.0,
                alpha: 1.0,
                radius: 0.0,
                src: String::new(),
                smooth: true,
            },
        ],
    };

    // Gọi phần thân của command ở chế độ đồng bộ (không có tauri::State).
    let res = crate::draw::run_draw(&src, &req);
    match res {
        Ok(r) => {
            let after = image::open(&clean).map(|i| i.to_rgba8()).ok();
            let drawn_ok = after
                .as_ref()
                .map(|a| a.dimensions() == before.dimensions())
                .unwrap_or(false);
            if ok(drawn_ok && r.erased_px > 0, "vẽ được hình lên trang") {
                *pass += 1;
            } else {
                *fail += 1;
            }
            // Hoàn tác: ảnh phải quay lại đúng từng pixel so với ảnh mà bước vẽ
            // bắt đầu từ đó. Trang chưa vá lần nào thì đó chính là ảnh gốc.
            if ok(r.undo > 0, "bước vẽ có ghi vào lịch sử hoàn tác") {
                *pass += 1;
            } else {
                *fail += 1;
            }
            let back = crate::inpaint::pop_history(&clean);
            let restored = image::open(&clean).map(|i| i.to_rgba8()).ok();
            // Hoàn tác về ảnh gốc thì `_clean.png` bị bỏ hẳn — trạng thái đó
            // tương đương "ảnh gốc từng pixel". Còn nếu tệp vẫn tồn tại thì nó
            // phải giống hệt ảnh gốc.
            let same = match (&restored, back) {
                (None, Some(_)) => !clean.exists(),
                (Some(r2), Some(_)) => r2.as_raw() == before.as_raw(),
                _ => false,
            };
            if ok(same, "hoàn tác trả lại ảnh đúng từng pixel") {
                *pass += 1;
            } else {
                *fail += 1;
                let dims = restored.as_ref().map(|r| r.dimensions());
                println!(
                    "        chẩn đoán: gốc {w}x{h} · sau hoàn tác {dims:?} · \
                     lịch sử {back:?} · clean.exists={}",
                    clean.exists()
                );
            }
            let _ = std::fs::remove_file(&clean);
            crate::inpaint::clear_history(&clean);
        }
        Err(e) => {
            println!("  [FAIL] draw: {e}");
            *fail += 1;
        }
    }
}

fn test_pipeline(conn: &rusqlite::Connection, page_id: &str, pass: &mut usize, fail: &mut usize) {
    // [4a] Vẽ hình lên trang — không cần model, phải chạy được và hoàn tác được.
    println!("\n[4a] Vẽ hình (bong bóng / đường / chuyển sắc)");
    test_draw(conn, page_id, pass, fail);

    // Chia lô: đây là thứ quyết định số request/phút, kiểm được không cần mạng.
    println!("\n[4a2] Chia lô dịch (giảm số request)");
    let lines40: Vec<String> = (1..=40)
        .map(|i| format!("セリフ{i}：今日は学校で何があったの？"))
        .collect();
    let plan = crate::ratelimit::plan_default(&lines40);
    if ok(
        plan.len() == 1,
        &format!("40 dòng thoại gom còn {} request (thay vì 40)", plan.len()),
    ) {
        *pass += 1
    } else {
        *fail += 1
    }
    let big: Vec<String> = (0..900)
        .map(|i| format!("{i}：{}", "あ".repeat(60)))
        .collect();
    let plan_big = crate::ratelimit::plan_default(&big);
    let cover: usize = plan_big.iter().map(|b| b.len).sum();
    let within = plan_big.iter().all(|b| b.bytes <= crate::ratelimit::MAX_BYTES);
    if ok(
        cover == big.len() && within,
        &format!(
            "900 dòng dài chia {} lô, phủ đủ {} dòng, không lô nào quá {} KB",
            plan_big.len(),
            cover,
            crate::ratelimit::MAX_BYTES / 1024
        ),
    ) {
        *pass += 1
    } else {
        *fail += 1
    }
    if ok(
        crate::ratelimit::min_gap(60) == std::time::Duration::from_secs(1),
        "60 request/phút → cách nhau 1 s",
    ) {
        *pass += 1
    } else {
        *fail += 1
    }


    println!("\n[4b] Pipeline dịch (miễn phí)");
    let blocks = db::list_blocks(conn, page_id).unwrap_or_default();
    let sources: Vec<String> = blocks
        .iter()
        .map(|b| b.source_text.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if sources.is_empty() {
        println!("  (không có block nguồn)");
        return;
    }
    let rt = match tokio::runtime::Builder::new_current_thread().enable_all().build() {
        Ok(rt) => rt,
        Err(e) => {
            println!("  [FAIL] tokio: {e}");
            *fail += 1;
            return;
        }
    };
    let joined = sources.join("\n");
    match rt.block_on(provider::translate_free(
        joined,
        "ja".into(),
        "vi".into(),
        "google".into(),
    )) {
        Ok(t) => {
            let parts: Vec<String> = t.text.split('\n').map(|s| s.trim().to_string()).collect();
            println!("  gốc   : {}", sources.join(" | "));
            println!("  dịch  : {}", parts.join(" | "));
            if ok(
                parts.len() == sources.len(),
                &format!("giữ đúng {} dòng sau khi dịch", sources.len()),
            ) {
                *pass += 1
            } else {
                *fail += 1
            }

            // Ghi lại như translate_chapter vẫn làm.
            let mut it = parts.into_iter();
            let mut updated: Vec<BlockInput> = Vec::with_capacity(blocks.len());
            for b in &blocks {
                let target = if b.source_text.trim().is_empty() {
                    b.target_text.clone()
                } else {
                    it.next().unwrap_or_default()
                };
                updated.push(BlockInput {
                    id: Some(b.id.clone()),
                    x: b.x,
                    y: b.y,
                    w: b.w,
                    h: b.h,
                    source_text: b.source_text.clone(),
                    target_text: target,
                    font: b.font.clone(),
                    style: b.style.clone(),
                    angle: b.angle,
                    kind: b.kind.clone(),
                });
            }
            let mut c = conn;
            // replace_blocks cần &mut Connection; mở kết nối riêng để không đụng borrow.
            let _ = &mut c;
            if let Ok(mut c2) = db::open() {
                if db::replace_blocks(&mut c2, page_id, &updated).is_ok() {
                    let after = db::list_blocks(&c2, page_id).unwrap_or_default();
                    let translated = after.iter().filter(|b| !b.target_text.is_empty()).count();
                    if ok(
                        translated == sources.len(),
                        &format!("{translated}/{} khối có bản dịch mới", sources.len()),
                    ) {
                        *pass += 1
                    } else {
                        *fail += 1
                    }
                }
            }
        }
        Err(e) => {
            println!("  [warn] {e}");
            *fail += 1;
        }
    }
}

/// Kiểm tra engine nhận diện chữ (Manga OCR) trên ảnh có chữ Nhật.
///
/// Bắt đúng lỗi người dùng gặp: Python trên Windows in stdout bằng `charmap`
/// nên chữ Nhật làm `UnicodeEncodeError` và cả lệnh OCR chết. Ở đây ta dựng
/// ảnh có kanji thật, chạy đúng đường code UI dùng, rồi kiểm kết quả có chữ
/// Nhật hợp lệ quay về — không chỉ "không crash".
pub fn test_ocr_japanese(pass: &mut usize, fail: &mut usize) {
    println!("\n[9] Nhận diện chữ (Manga OCR, chữ Nhật)");

    if !crate::fetch::ort_ready() || crate::ocr_native::model_directory("ocr-jp").is_none()
        || crate::ocr_native::model_directory("detect").is_none() {
        println!("  (bỏ qua: thiếu ONNX Runtime hoặc model OCR)");
        return;
    }

    // Dựng ảnh trắng có chữ Nhật vẽ tay bằng font hệ thống.
    let dir = match db::data_dir() {
        Ok(d) => d,
        Err(e) => {
            println!("  [FAIL] thư mục dữ liệu: {e}");
            *fail += 1;
            return;
        }
    };
    let img_path = dir.join("selftest_ocr.png");
    if let Err(e) = crate::ocr::write_japanese_sample(&img_path) {
        println!("  [FAIL] dựng ảnh mẫu: {e}");
        *fail += 1;
        return;
    }

    let started = std::time::Instant::now();
    match crate::ocr_native::read_page(&img_path.to_string_lossy(), false) {
        Ok(blocks) => {
            let ms = started.elapsed().as_millis();
            let texts: Vec<&str> = blocks.iter().map(|b| b.source_text.as_str()).collect();
            println!(
                "  nhận diện {} khối trong {ms} ms (đo ngoài: {} ms)",
                blocks.len(),
                started.elapsed().as_millis()
            );
            for t in texts.iter().take(6) {
                println!("    · {t}");
            }
            // Quan trọng: chữ Nhật phải quay về nguyên vẹn, không phải "?" hay rỗng.
            let has_japanese = texts.iter().any(|t| {
                t.chars()
                    .any(|c| ('\u{3000}'..='\u{30FF}').contains(&c) || ('\u{4E00}'..='\u{9FFF}').contains(&c))
            });
            if ok(has_japanese, "OCR trả về chữ Nhật đúng mã Unicode") {
                *pass += 1
            } else {
                *fail += 1
            }
            if ok(!blocks.is_empty(), "không rỗng") {
                *pass += 1
            } else {
                *fail += 1
            }
        }
        Err(e) => {
            println!("  [FAIL] engine OCR: {e}");
            *fail += 1;
        }
    }
    let _ = std::fs::remove_file(&img_path);
}

/// Kiểm tra phần xoá chữ + chèn chữ trên ảnh thật của người dùng.
///
/// Không bịa: nếu chưa có model/runtime thì báo rõ là chưa chạy được, chứ không
/// tính là "đạt". Khi có đủ, chạy đúng `page_erase` → `page_render` mà UI gọi.
pub fn test_inpaint_render(
    page_path: &Path,
    blocks: &[db::BlockRow],
    pass: &mut usize,
    fail: &mut usize,
) {
    println!("\n[8] Xoá chữ + chèn chữ");
    let status = crate::inpaint::inpaint_status();
    println!(
        "  runtime: {} · model: {} — {}",
        if status.runtime { "có" } else { "thiếu" },
        if status.model { "có" } else { "thiếu" },
        status.message
    );

    if !status.ready {
        println!("  (bỏ qua: chưa tải ONNX Runtime / LaMa)");
        return;
    }

    // RGB khác nhau để phát hiện lỗi đọc tensor NCHW thành RGB xen kẽ.
    let paper = image::Rgba([224, 160, 96, 255]);
    let mut swatch = image::RgbaImage::from_pixel(173, 121, paper);
    let mut swatch_mask = image::GrayImage::new(173, 121);
    for y in 51..69 {
        for x in 65..108 {
            swatch_mask.put_pixel(x, y, image::Luma([255]));
            if (x % 9) < 3 && (55..65).contains(&y) {
                swatch.put_pixel(x, y, image::Rgba([18, 18, 18, 255]));
            }
        }
    }
    match crate::inpaint::run_lama(&swatch, &swatch_mask) {
        Ok(output) => {
            let mut totals = [0u32; 3];
            for (x, y, pixel) in output.enumerate_pixels() {
                if swatch_mask.get_pixel(x, y)[0] == 0 { continue; }
                for c in 0..3 { totals[c] += u32::from(pixel[c]); }
            }
            let mean = totals.map(|sum| sum / (43 * 18));
            let color_ok = mean.iter().enumerate().all(|(c, value)| value.abs_diff(u32::from(paper[c])) <= 24);
            if ok(color_ok, &format!("LaMa giữ thứ tự kênh RGB trên nền màu: {mean:?}")) {
                *pass += 1;
            } else {
                *fail += 1;
            }
        }
        Err(e) => {
            println!("  [FAIL] LaMa trên nền màu: {e}");
            *fail += 1;
        }
    }

    let page = match image::open(page_path) {
        Ok(i) => i.to_rgba8(),
        Err(e) => {
            println!("  [FAIL] đọc ảnh: {e}");
            *fail += 1;
            return;
        }
    };

    // Mask đúng như `page_erase` dựng: khối + nới 3px.
    let mut mask = image::GrayImage::new(page.width(), page.height());
    for b in blocks {
        crate::inpaint::fill_rect_pub(&mut mask, b.x, b.y, b.w, b.h);
    }
    let covered = mask.pixels().filter(|p| p.0[0] > 0).count();
    if covered == 0 {
        println!("  (bỏ qua: trang không có khối chữ nào)");
        return;
    }

    let started = std::time::Instant::now();
    match crate::inpaint::run_lama(&page, &mask) {
        Ok(out) => {
            let ms = started.elapsed().as_millis();
            // Vùng ngoài mask phải giữ nguyên từng pixel.
            let mut changed_outside = 0usize;
            // Vùng trong mask phải thực sự đổi (nếu không thì LaMa không chạy).
            let mut changed_inside = 0usize;
            for (x, y, p) in out.enumerate_pixels() {
                let orig = page.get_pixel(x, y);
                if mask.get_pixel(x, y).0[0] == 0 {
                    if p != orig {
                        changed_outside += 1;
                    }
                } else if p != orig {
                    changed_inside += 1;
                }
            }
            if ok(
                changed_outside == 0,
                &format!("ngoài mask giữ nguyên 100% ({changed_outside} px lệch)"),
            ) {
                *pass += 1
            } else {
                *fail += 1
            }
            if ok(
                changed_inside > covered / 10,
                &format!(
                    "trong mask đã vá ({changed_inside}/{} px, {:.1}s)",
                    covered,
                    ms as f64 / 1000.0
                ),
            ) {
                *pass += 1
            } else {
                *fail += 1
            }
        }
        Err(e) => {
            println!("  [FAIL] LaMa: {e}");
            *fail += 1;
        }
    }

    // Chèn chữ: dùng chính `render_page` với khối đã có.
    if blocks.is_empty() {
        return;
    }
    let req = crate::render::RenderRequest {
        page_id: String::new(),
        use_cleaned: false,
        font: "Segoe UI".into(),
        color: "#000000".into(),
        outline: "#FFFFFF".into(),
        outline_width: 2.0,
        include_untranslated: true,
    };
    match crate::render::render_page(page_path, blocks, &req) {
        Ok(r) => {
            let exists = Path::new(&r.path).exists();
            if ok(
                exists && r.drawn > 0,
                &format!("chèn {} khối chữ → {} ({}s)", r.drawn, r.path, r.ms / 1000),
            ) {
                *pass += 1
            } else {
                *fail += 1
            }
            // Dọn ảnh thử để không để rác cạnh truyện của người dùng.
            let _ = std::fs::remove_file(&r.path);
        }
        Err(e) => {
            println!("  [FAIL] render: {e}");
            *fail += 1;
        }
    }
}

/// `--demo-erase <ảnh> <x,y,w,h[;x,y,w,h...]> <thư mục ra>`
///
/// Chạy LaMa + chèn chữ trên một ảnh thật và **giữ lại** kết quả để xem bằng mắt.
/// Dùng khi cần đối chiếu chất lượng vá nền / kiểu chữ, không phải bước kiểm thử.
pub fn run_demo_erase(argv: &[String]) -> i32 {
    let i = match argv.iter().position(|a| a == "--demo-erase") {
        Some(i) => i,
        None => return 1,
    };
    let src = match argv.get(i + 1) {
        Some(s) => std::path::PathBuf::from(s),
        None => {
            println!("thiếu đường dẫn ảnh");
            return 1;
        }
    };
    let rects = argv.get(i + 2).cloned().unwrap_or_default();
    let out_dir = std::path::PathBuf::from(argv.get(i + 3).cloned().unwrap_or_else(|| ".".into()));

    let page = match image::open(&src) {
        Ok(im) => im.to_rgba8(),
        Err(e) => {
            println!("không đọc được ảnh: {e}");
            return 1;
        }
    };
    println!("ảnh {}×{}", page.width(), page.height());

    let mut mask = image::GrayImage::new(page.width(), page.height());
    for part in rects.split(';').filter(|s| !s.trim().is_empty()) {
        let n: Vec<f64> = part.split(',').filter_map(|v| v.trim().parse().ok()).collect();
        if n.len() == 4 {
            println!("  vùng xoá: {} {} {} {}", n[0], n[1], n[2], n[3]);
            crate::inpaint::fill_rect_pub(&mut mask, n[0], n[1], n[2], n[3]);
        }
    }
    if mask.pixels().all(|p| p.0[0] == 0) {
        // Không chỉ định vùng: lấy dải giữa trang để thử.
        let (w, h) = (page.width() as f64, page.height() as f64);
        println!("  (không có vùng — dùng dải giữa trang)");
        crate::inpaint::fill_rect_pub(&mut mask, w * 0.15, h * 0.1, w * 0.7, h * 0.12);
    }

    std::fs::create_dir_all(&out_dir).ok();
    let mask_path = out_dir.join("demo_mask.png");
    mask.save(&mask_path).ok();
    println!("  mask → {}", mask_path.display());

    let t0 = std::time::Instant::now();
    match crate::inpaint::run_lama(&page, &mask) {
        Ok(cleaned) => {
            let p = out_dir.join("demo_clean.png");
            cleaned.save(&p).ok();
            println!("  xoá chữ → {} ({:.1}s)", p.display(), t0.elapsed().as_secs_f64());
        }
        Err(e) => {
            println!("  [lỗi] LaMa: {e}");
            return 1;
        }
    }

    // Chèn chữ mẫu đúng vùng vừa xoá, dùng font hệ thống có dấu tiếng Việt.
    let mut blocks = Vec::new();
    for part in rects.split(';').filter(|s| !s.trim().is_empty()) {
        let n: Vec<f64> = part.split(',').filter_map(|v| v.trim().parse().ok()).collect();
        if n.len() != 4 {
            continue;
        }
        blocks.push(crate::db::BlockRow {
            id: uuid::Uuid::new_v4().to_string(),
            page_id: String::new(),
            x: n[0],
            y: n[1],
            w: n[2],
            h: n[3],
            source_text: String::new(),
            target_text: "Đừng có chạy đi! Ngươi nghĩ mình thoát được à?".into(),
            font: "Segoe UI".into(),
            style: "shout".into(),
            angle: 0.0,
            kind: "bubble".into(),
        });
    }
    let req = crate::render::RenderRequest {
        page_id: String::new(),
        use_cleaned: true,
        font: "Segoe UI".into(),
        color: "#000000".into(),
        outline: "#FFFFFF".into(),
        outline_width: 2.0,
        include_untranslated: true,
    };
    match crate::render::render_page(&src, &blocks, &req) {
        Ok(r) => println!("  chèn chữ → {} ({} khối)", r.path, r.drawn),
        Err(e) => println!("  [lỗi] render: {e}"),
    }
    0
}

/// Nghiệm thu đầu-cuối (tạm thời): nhập một chương Nhật thật, chạy OCR thật,
/// thay bước gọi mạng bằng bản dịch giả, rồi vá LaMa + chèn chữ. Mục đích là
/// chứng minh chuỗi `auto_ocr → translate → auto_render` chạy được trên dữ liệu
/// thật, không phải chỉ từng mảnh rời.
pub fn e2e_real_chapter(pass: &mut usize, fail: &mut usize) {
    println!("\n[E2E] Chương Nhật thật: OCR → dịch → LaMa vá → chèn chữ");
    let manga_root = std::path::PathBuf::from(
        std::env::var("MAVIK_E2E_DIR")
            .unwrap_or_else(|_| r"C:/Users/Hongson/Documents/Mavik_Manga".into()),
    );
    let Some(chapter_dir) = std::fs::read_dir(&manga_root).ok().and_then(|rd| {
        rd.flatten()
            .map(|e| e.path())
            .find(|p| p.is_dir() && p.join("raw").is_dir())
    }) else {
        println!("  bỏ qua: không thấy thư mục chương trong {}", manga_root.display());
        return;
    };
    let raw = chapter_dir.join("raw");
    let Some(page) = std::fs::read_dir(&raw).ok().and_then(|rd| {
        let mut v: Vec<_> = rd.flatten().map(|e| e.path()).collect();
        v.sort();
        v.into_iter().find(|p| {
            matches!(
                p.extension().and_then(|s| s.to_str()),
                Some("webp") | Some("png") | Some("jpg")
            )
        })
    }) else {
        println!("  bỏ qua: {} không có ảnh", raw.display());
        return;
    };
    println!("  trang: {}", page.display());

    // 1. OCR thật.
    let t0 = std::time::Instant::now();
    let blocks = match crate::ocr::read_page(&page.to_string_lossy()) {
        Ok((b, _)) => b,
        Err(e) => {
            println!("  [FAIL] OCR: {e}");
            *fail += 1;
            return;
        }
    };
    let joined: String = blocks
        .iter()
        .map(|b| b.source_text.trim())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" | ");
    println!("  OCR {} khối / {:?}: {}", blocks.len(), t0.elapsed(), joined);
    for b in &blocks {
        println!(
            "    · ({:.0},{:.0} {:.0}x{:.0}) {:?}",
            b.x, b.y, b.w, b.h, b.source_text.trim()
        );
    }
    if ok(blocks.len() > 0 && !joined.is_empty(), "OCR ra khối chữ thật") {
        *pass += 1;
    } else {
        *fail += 1;
        return;
    }

    // 2. "Dịch": không gọi mạng trong nghiệm thu — thay bằng nhãn để kiểm phần
    //    còn lại. Nội dung dịch đã được [4b] và [6] kiểm riêng.
    let mut rows: Vec<crate::db::BlockRow> = Vec::new();
    for (i, b) in blocks.iter().enumerate() {
        rows.push(crate::db::BlockRow {
            id: format!("e2e-{i}"),
            page_id: "e2e".into(),
            x: b.x,
            y: b.y,
            w: b.w,
            h: b.h,
            source_text: b.source_text.clone(),
            target_text: format!("Bản dịch {}", i + 1),
            font: String::new(),
            style: "normal".into(),
            angle: 0.0,
            kind: "bubble".into(),
        });
    }

    // 3. LaMa vá chữ gốc.
    let t1 = std::time::Instant::now();
    match crate::inpaint::erase_blocks_on_page(&page, "e2e", &rows, Some("src")) {
        Ok(r) => {
            println!(
                "  vá {} px trong {} khối / {:?} → {}",
                r.erased_px,
                r.blocks,
                t1.elapsed(),
                r.path
            );
            if ok(r.erased_px > 0, "LaMa vá được vùng chữ gốc") {
                *pass += 1;
            } else {
                *fail += 1;
            }
        }
        Err(e) => {
            println!("  [FAIL] vá: {e}");
            *fail += 1;
            return;
        }
    }

    // 4. Chèn bản dịch.
    let t2 = std::time::Instant::now();
    let req = crate::render::RenderRequest {
        page_id: "e2e".into(),
        use_cleaned: true,
        font: String::new(),
        color: "#000000".into(),
        outline: "#FFFFFF".into(),
        outline_width: 2.0,
        include_untranslated: false,
    };
    match crate::render::render_page(&page, &rows, &req) {
        Ok(r) => {
            println!("  chèn {} khối / {:?} → {}", r.drawn, t2.elapsed(), r.path);
            if ok(r.drawn > 0, "chèn được bản dịch lên trang đã vá") {
                *pass += 1;
            } else {
                *fail += 1;
            }
        }
        Err(e) => {
            println!("  [FAIL] chèn chữ: {e}");
            *fail += 1;
        }
    }
}
