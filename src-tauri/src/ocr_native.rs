//! Local Japanese OCR using the RT-DETR and Manga OCR Mobile model files.
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use image::{imageops, Rgb, RgbImage};
use ndarray::{s, Array4, Array5, Ix5};
use ort::session::Session;
use ort::value::{DynValue, Tensor, TensorRef};

use crate::db::BlockInput;

const SEQUENCE: usize = 256;
const START: usize = 2;
const END: usize = 3;

struct Models {
    detector: Session,
    encoder: Session,
    init: Session,
    step: Session,
    vocabulary: Vec<String>,
}

static MODELS: OnceLock<Mutex<Option<Models>>> = OnceLock::new();

pub(crate) fn model_directory(id: &str) -> Option<PathBuf> {
    let legacy = match id {
        "detect" => "detection",
        "ocr-jp" => "ocr/manga-ocr-mobile-onnx",
        "ocr-latin" => "ocr/ppocr-v5-onnx",
        "ocr-server" => return crate::fetch::dir_for(id).ok().filter(|dir| {
            dir.join("inference.onnx").is_file() && dir.join("ppocrv5_dict.txt").is_file()
        }),
        _ => return None,
    };
    let model = crate::fetch::spec(id)?;
    let app_dir = crate::fetch::dir_for(id).ok();
    let old_dir = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .map(|path| path.join("ComicTranslate").join("models").join(legacy));
    [app_dir, old_dir].into_iter().flatten().find(|dir| {
        model.files.iter().all(|file| {
            dir.join(file.name).is_file() || file.remote.is_some_and(|name| dir.join(name).is_file())
        })
    })
}

fn load_session(path: &Path) -> Result<Session, String> {
    crate::load_onnx(path)
}

impl Models {
    fn load() -> Result<Self, String> {
        let detect = model_directory("detect")
            .ok_or("Hãy tải RT-DETR trong mục Model để nhận diện vùng chữ.")?;
        let ocr = model_directory("ocr-jp")
            .ok_or("Hãy tải Manga OCR Mobile trong mục Model để đọc chữ Nhật.")?;
        let detector = ["detector.onnx", "detector-v4-s_int8.onnx"]
            .map(|name| detect.join(name))
            .into_iter()
            .find(|path| path.is_file())
            .ok_or("Thiếu tệp RT-DETR.")?;
        let vocabulary = std::fs::read_to_string(ocr.join("vocab.txt"))
            .map_err(|e| e.to_string())?.lines().map(str::to_string).collect();
        Ok(Self {
            detector: load_session(&detector)?,
            encoder: load_session(&ocr.join("encoder.onnx"))?,
            init: load_session(&ocr.join("decoder_init.onnx"))?,
            step: load_session(&ocr.join("decoder_step.onnx"))?,
            vocabulary,
        })
    }

    fn recognize(&mut self, region: &RgbImage) -> Result<String, String> {
        let scale = 224.0 / region.width().max(region.height()) as f64;
        let w = (region.width() as f64 * scale).max(1.0) as u32;
        let h = (region.height() as f64 * scale).max(1.0) as u32;
        let resized = imageops::resize(region, w, h, imageops::FilterType::Triangle);
        let mut centered = RgbImage::from_pixel(224, 224, Rgb([255, 255, 255]));
        imageops::replace(&mut centered, &resized, i64::from((224 - w) / 2), i64::from((224 - h) / 2));
        let input = Tensor::from_array(channels(&centered)).map_err(ort_error)?;
        let hidden = self.encoder.run(ort::inputs![input]).map_err(ort_error)?;
        let first = self.init.run(ort::inputs![&hidden[0], token(START)?]).map_err(ort_error)?;
        let mut next = best_token(&first[0], self.vocabulary.len())?;
        let mut key = Array5::<f32>::zeros((4, 1, 4, SEQUENCE, 64));
        let mut value = key.clone();
        append_cache(&mut key, &first[1], 0)?;
        append_cache(&mut value, &first[2], 0)?;
        let mut text = String::new();
        for position in 1..SEQUENCE {
            if next == END {
                break;
            }
            if next >= 5 {
                text.push_str(self.vocabulary[next].trim_start_matches("##"));
            }
            let position_input = token((position + 1).min(127))?;
            let out = {
                let k = TensorRef::from_array_view(key.view()).map_err(ort_error)?;
                let v = TensorRef::from_array_view(value.view()).map_err(ort_error)?;
                self.step.run(ort::inputs![&hidden[0], token(next)?, position_input, k, v, &first[3], &first[4]])
                    .map_err(ort_error)?
            };
            next = best_token(&out[0], self.vocabulary.len())?;
            append_cache(&mut key, &out[1], position)?;
            append_cache(&mut value, &out[2], position)?;
        }
        Ok(text.trim().to_owned())
    }
}

fn ort_error(error: impl std::fmt::Display) -> String {
    format!("OCR ONNX: {error}")
}

fn channels(img: &RgbImage) -> Array4<f32> {
    Array4::from_shape_fn((1, 3, img.height() as usize, img.width() as usize), |(_, c, y, x)| {
        img.get_pixel(x as u32, y as u32)[c] as f32 / 255.0
    })
}

fn token(id: usize) -> Result<Tensor<i64>, String> {
    Tensor::from_array(([1, 1], vec![id as i64])).map_err(ort_error)
}

struct LatinOcr {
    session: Session,
    vocabulary: Vec<String>,
}

static LATIN: OnceLock<Mutex<Option<LatinOcr>>> = OnceLock::new();
static SERVER: OnceLock<Mutex<Option<LatinOcr>>> = OnceLock::new();
static LATIN_DETECTOR: OnceLock<Mutex<Option<Session>>> = OnceLock::new();

pub(crate) fn unload(id: &str) {
    if matches!(id, "detect" | "ocr-jp") {
        if let Some(slot) = MODELS.get() { if let Ok(mut loaded) = slot.lock() { *loaded = None; } }
    }
    if id == "detect" {
        if let Some(slot) = LATIN_DETECTOR.get() { if let Ok(mut loaded) = slot.lock() { *loaded = None; } }
    }
    let slot = match id { "ocr-latin" => LATIN.get(), "ocr-server" => SERVER.get(), _ => None };
    if let Some(slot) = slot { if let Ok(mut loaded) = slot.lock() { *loaded = None; } }
}

impl LatinOcr {
    fn load(server: bool) -> Result<Self, String> {
        let (id, model, dict) = if server { ("ocr-server", "inference.onnx", "ppocrv5_dict.txt") }
            else { ("ocr-latin", "latin_PP-OCRv5_rec_mobile_infer.onnx", "ppocrv5_latin_dict.txt") };
        let dir = model_directory(id).ok_or("Hãy tải gói PP-OCR tương ứng trong mục Model.")?;
        let session = load_session(&dir.join(model))?;
        let dictionary = std::fs::read_to_string(dir.join(dict)).map_err(ort_error)?;
        let vocabulary = std::iter::once(String::new())
            .chain(dictionary.lines().map(str::to_owned))
            .chain(std::iter::once(" ".to_string()))
            .collect();
        Ok(Self { session, vocabulary })
    }

    fn read_line(&mut self, line: &RgbImage) -> Result<(String, f32), String> {
        let width = (48.0 * f64::from(line.width()) / f64::from(line.height())).ceil()
            .clamp(1.0, 1536.0) as u32;
        let padded = width.max(64).div_ceil(8) * 8;
        let resized = imageops::resize(line, width, 48, imageops::FilterType::Triangle);
        let pixels = Array4::from_shape_fn((1, 3, 48, padded as usize), |(_, c, y, x)| {
            if x < width as usize { f32::from(resized.get_pixel(x as u32, y as u32)[2 - c]) / 127.5 - 1.0 }
            else { 0.0 }
        });
        let out = self.session.run(ort::inputs![Tensor::from_array(pixels).map_err(ort_error)?]).map_err(ort_error)?;
        let (shape, scores) = out[0].try_extract_tensor::<f32>().map_err(ort_error)?;
        if shape.last().copied() != Some(self.vocabulary.len() as i64) {
            return Err("Từ điển PP-OCR không khớp model.".into());
        }
        let mut text = String::new();
        let (mut previous, mut confidence, mut count) = (0, 0.0f32, 0);
        for step in scores.chunks_exact(self.vocabulary.len()) {
            if let Some((id, &raw_best)) = step.iter().enumerate().max_by(|a, b| a.1.total_cmp(b.1)) {
                if id != 0 && id != previous {
                    let sum: f32 = step.iter().copied().sum();
                    let prob = if raw_best >= 0.0 && step.iter().all(|&v| v >= 0.0) && (sum - 1.0).abs() <= 0.1 {
                        raw_best
                    } else {
                        let denom: f32 = step.iter().map(|&v| (v - raw_best).exp()).sum();
                        if denom > 0.0 { 1.0 / denom } else { 0.0 }
                    };
                    text.push_str(&self.vocabulary[id]);
                    confidence += prob;
                    count += 1;
                }
                previous = id;
            }
        }
        Ok((text.trim().to_owned(), confidence / count.max(1) as f32))
    }

    fn detect_line_bands(image: &RgbImage, bright_text: bool) -> Vec<(u32, u32)> {
        let (width, height) = (image.width(), image.height());
        let min_hits = (width as usize / 70).max(2);
        let mut lines = Vec::new();
        let mut start = None;
        for y in 0..=height {
            let ink = y < height && (0..width).filter(|&x| {
                let [r, g, b] = image.get_pixel(x, y).0;
                let sum = u16::from(r) + u16::from(g) + u16::from(b);
                if bright_text { sum > 540 } else { sum < 420 }
            }).count() >= min_hits;
            if ink {
                start.get_or_insert(y);
            } else if let Some(top) = start.take() {
                if let Some((_, last)) = lines.last_mut().filter(|(_, last)| top <= *last + 2) {
                    *last = y;
                } else {
                    lines.push((top, y));
                }
            }
        }
        lines
    }

    fn read_region(&mut self, image: &RgbImage) -> Result<(String, f32), String> {
        let (width, height) = (image.width(), image.height());
        let mut lines = Self::detect_line_bands(image, false);
        if lines.is_empty() {
            lines = Self::detect_line_bands(image, true);
        }
        let mut words = Vec::new();
        let mut score = 0.0;
        for (top, bottom) in lines {
            if bottom - top < 4 {
                continue;
            }
            let a = top.saturating_sub(2);
            let b = (bottom + 2).min(height);
            let (line, confidence) = self.read_line(&imageops::crop_imm(image, 0, a, width, b - a).to_image())?;
            if !line.is_empty() && confidence >= 0.45 {
                words.push(line);
                score += confidence;
            }
        }
        if words.is_empty() {
            return self.read_line(image);
        }
        Ok((words.join(" "), score / words.len() as f32))
    }
}

fn append_cache(cache: &mut Array5<f32>, value: &DynValue, position: usize) -> Result<(), String> {
    let slice = value.try_extract_array::<f32>().map_err(ort_error)?
        .into_dimensionality::<Ix5>().map_err(ort_error)?;
    cache.slice_mut(s![.., .., .., position..position + 1, ..]).assign(&slice);
    Ok(())
}

fn best_token(value: &DynValue, count: usize) -> Result<usize, String> {
    let (_, scores) = value.try_extract_tensor::<f32>().map_err(ort_error)?;
    scores.iter().take(count).enumerate().max_by(|a, b| a.1.total_cmp(b.1))
        .map(|(index, _)| index).ok_or_else(|| "OCR không trả token.".into())
}

#[derive(Clone, Copy)]
struct Region {
    left: u32,
    top: u32,
    right: u32,
    bottom: u32,
    bubble: bool,
}

impl Region {
    fn area(self) -> u64 {
        u64::from(self.right - self.left) * u64::from(self.bottom - self.top)
    }

    fn overlaps(self, other: Self) -> bool {
        let w = self.right.min(other.right).saturating_sub(self.left.max(other.left));
        let h = self.bottom.min(other.bottom).saturating_sub(self.top.max(other.top));
        u64::from(w) * u64::from(h) * 4 >= 3 * self.area().min(other.area())
    }
}

fn detect(model: &mut Session, page: &RgbImage) -> Result<(Vec<Region>, Vec<Region>), String> {
    let mut candidates = Vec::new();
    let mut bubbles = Vec::new();
    let strip = page.width().saturating_mul(2).max(1).min(page.height());
    let stride = (strip * 4 / 5).max(1);
    let mut top = 0;
    loop {
        let image = imageops::crop_imm(page, 0, top, page.width(), strip).to_image();
        let resized = imageops::resize(&image, 640, 640, imageops::FilterType::CatmullRom);
        let pixels = Tensor::from_array(channels(&resized)).map_err(ort_error)?;
        let sizes = Tensor::from_array(([1, 2], vec![i64::from(page.width()), i64::from(strip)])).map_err(ort_error)?;
        let out = model.run(ort::inputs![pixels, sizes]).map_err(ort_error)?;
        let (_, labels) = out[0].try_extract_tensor::<i64>().map_err(ort_error)?;
        let (_, boxes) = out[1].try_extract_tensor::<f32>().map_err(ort_error)?;
        let (_, scores) = out[2].try_extract_tensor::<f32>().map_err(ort_error)?;
        for ((label, coords), score) in labels.iter().zip(boxes.chunks_exact(4)).zip(scores) {
            if !matches!(label, 0..=2) || *score < if *label == 2 { 0.34 } else { 0.4 } {
                continue;
            }
            let x = |v: f32| (v as u32).min(page.width());
            let y = |v: f32| (v as u32).min(strip) + top;
            let region = Region { left: x(coords[0]), top: y(coords[1]), right: x(coords[2]), bottom: y(coords[3]), bubble: *label == 1 };
            if region.right > region.left + 4 && region.bottom > region.top + 4 {
                if *label == 0 {
                    bubbles.push(region);
                } else {
                    candidates.push((region, *score));
                }
            }
        }
        if top + strip >= page.height() {
            break;
        }
        top = (top + stride).min(page.height() - strip);
    }
    candidates.sort_by(|a, b| b.1.total_cmp(&a.1));
    let mut keep = Vec::new();
    for (region, _) in candidates {
        if !keep.iter().any(|&existing| region.overlaps(existing)) {
            keep.push(region);
        }
    }
    keep.sort_by_key(|b| (b.top / 40, std::cmp::Reverse(b.right), b.top));
    Ok((keep, bubbles))
}

pub fn read_page(path: &str, dialogue_only: bool) -> Result<Vec<BlockInput>, String> {
    let page = image::open(path).map_err(|e| format!("Không đọc được ảnh OCR: {e}"))?.into_rgb8();
    if page.width() == 0 || page.height() == 0 {
        return Ok(Vec::new());
    }
    let mut slot = MODELS.get_or_init(|| Mutex::new(None)).lock().map_err(ort_error)?;
    if slot.is_none() {
        *slot = Some(Models::load()?);
    }
    let model = slot.as_mut().ok_or("Thiếu model OCR.")?;
    let (regions, bubbles) = detect(&mut model.detector, &page)?;
    let mut blocks = Vec::new();
    for b in regions {
        if dialogue_only && containing_bubble(b, &bubbles).is_none() { continue; }
        let cx0 = b.left.saturating_sub(4);
        let cy0 = b.top.saturating_sub(4);
        let cx1 = b.right.saturating_add(4).min(page.width());
        let cy1 = b.bottom.saturating_add(4).min(page.height());
        let crop = imageops::crop_imm(&page, cx0, cy0, cx1 - cx0, cy1 - cy0).to_image();
        let text = model.recognize(&crop)?;
        if text.is_empty() {
            continue;
        }
        blocks.push(make_block(b, text, &bubbles));
    }
    Ok(blocks)
}

fn containing_bubble(b: Region, bubbles: &[Region]) -> Option<Region> {
    let x = (b.left + b.right) / 2;
    let y = (b.top + b.bottom) / 2;
    if !b.bubble { return None; }
    bubbles.iter().copied().filter(|it| {
        let w = b.right.min(it.right).saturating_sub(b.left.max(it.left));
        let h = b.bottom.min(it.bottom).saturating_sub(b.top.max(it.top));
        let overlap = u64::from(w) * u64::from(h);
        it.left <= x && it.right >= x && it.top <= y && it.bottom >= y
            && (overlap * 20 >= b.area() * 9 || overlap * 5 >= it.area() * 4)
    }).min_by_key(|it| it.area())
}

fn make_block(b: Region, text: String, bubbles: &[Region]) -> BlockInput {
    let bounds = containing_bubble(b, bubbles).map(|it| {
        let w = it.right - it.left;
        let h = it.bottom - it.top;
        [
            f64::from(it.left) + f64::from(w) * 0.13,
            f64::from(it.top) + f64::from(h) * 0.15,
            f64::from(w) * 0.74, f64::from(h) * 0.70
        ]
    });
    let style = serde_json::json!({
        "bubbleBox": bounds,
        "sourceBox": [b.left, b.top, b.right-b.left, b.bottom-b.top],
    }).to_string();
    BlockInput {
            id: Some(uuid::Uuid::new_v4().to_string()),
            x: f64::from(b.left), y: f64::from(b.top), w: f64::from(b.right - b.left), h: f64::from(b.bottom - b.top),
            source_text: text,
            target_text: String::new(),
            font: String::new(),
            style,
            angle: 0.0,
            kind: if b.bubble { "bubble" } else { "text" }.into(),
        }
}

pub fn read_ppocr(path: &str, server: bool, dialogue_only: bool) -> Result<(Vec<BlockInput>, f32), String> {
    let img = image::open(path).map_err(ort_error)?.into_rgb8();
    let (regions, bubbles) = {
        let mut slot = LATIN_DETECTOR.get_or_init(|| Mutex::new(None)).lock().map_err(ort_error)?;
        if slot.is_none() {
            let dir = model_directory("detect").ok_or("Hãy tải RT-DETR trong mục Model.")?;
            let file = dir.join("detector.onnx");
            *slot = Some(load_session(&if file.is_file() { file } else { dir.join("detector-v4-s_int8.onnx") })?);
        }
        detect(slot.as_mut().ok_or("Thiếu RT-DETR.")?, &img)?
    };
    let cache = if server { &SERVER } else { &LATIN };
    let mut slot = cache.get_or_init(|| Mutex::new(None)).lock().map_err(ort_error)?;
    if slot.is_none() {
        *slot = Some(LatinOcr::load(server)?);
    }
    let model = slot.as_mut().ok_or("Thiếu PP-OCR Latin.")?;
    let mut blocks = Vec::new();
    let mut score = 0.0;
    for b in regions {
        if dialogue_only && containing_bubble(b, &bubbles).is_none() { continue; }
        let cx0 = b.left.saturating_sub(4);
        let cy0 = b.top.saturating_sub(4);
        let cx1 = b.right.saturating_add(4).min(img.width());
        let cy1 = b.bottom.saturating_add(4).min(img.height());
        let crop = imageops::crop_imm(&img, cx0, cy0, cx1 - cx0, cy1 - cy0).to_image();
        let (text, confidence) = model.read_region(&crop)?;
        if !text.is_empty() && confidence >= if dialogue_only { 0.58 } else { 0.48 } {
            score += confidence;
            blocks.push(make_block(b, text, &bubbles));
        }
    }
    let confidence = score / blocks.len().max(1) as f32;
    Ok((blocks, confidence))
}

pub(crate) fn recognize_crop(image: &RgbImage, language: &str) -> Result<String, String> {
    if language == "ko" { return Err("OCR vùng chưa hỗ trợ tiếng Hàn.".into()); }
    if language != "ja" {
        let server = language == "zh";
        let cache = if server { &SERVER } else { &LATIN };
        let mut slot = cache.get_or_init(|| Mutex::new(None)).lock().map_err(ort_error)?;
        let result = (|| {
            if slot.is_none() { *slot = Some(LatinOcr::load(server)?); }
            slot.as_mut().ok_or("Thiếu PP-OCR Latin.")?.read_region(image)
        })();
        match result {
            Ok((text, confidence)) if language != "auto" || confidence >= 0.82 && !text.is_empty() => return Ok(text),
            Err(error) if language != "auto" => return Err(error),
            _ => {}
        }
    }
    let mut slot = MODELS.get_or_init(|| Mutex::new(None)).lock().map_err(ort_error)?;
    if slot.is_none() { *slot = Some(Models::load()?); }
    slot.as_mut().ok_or("Thiếu Manga OCR.")?.recognize(image)
}
