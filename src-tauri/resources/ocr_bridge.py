"""Mavik Studio - cau noi sang engine detect + Manga OCR cua MavikStudio cu.

Khong bao ghi ket qua gia: neu model thieu hoac engine loi thi in MAVIK_ERR
de ben Rust hien that cho nguoi dung.
"""

import json
import sys
import traceback

# Windows chạy Python với stdout cp1252/charmap: in text Nhật không thoát được
# UnicodeEncodeError (đúng lỗi người dùng vừa gặp). Ép UTF-8 + thoát Unicode
# trong JSON để Rust đọc lại được mọi ngôn ngữ.
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except AttributeError:
    pass

import numpy as np
from PIL import Image

# Mot khuc chu bang tho binh thuong co chieu cao nho. Neu khuc cao gap nhieu
# lan chieu cao chu (chu tieu de lon), tach ra nhieu dong de doc.
MAX_LINE_HEIGHT = 90
# Do rong toi da: mot khuc rong hon day co the la mot hang chu dai, van doc duoc.
MIN_SPLIT_WIDTH = 260


def split_wide_box(img, x1: int, y1: int, x2: int, y2: int):
    """Tach mot khuc chu cao thanh cac hang nho theo chieu cao chu.

    Khuc chu thuong (bong noi, tho) chi cao vai chuc pixel. Khuc cao hon
    MAX_LINE_HEIGHT * 2 thi hoac la nhieu dong chu, hoac la chu tieu de to
    - ca hai truong deu doc mot lan se ra rac loi nen phai tach.

    Cach tach: dem hang nao trong vung do co pixel "khac nen" (ky tu). Hang
    nao trong lien tuc la mot dong chu; khoang trong giua hai dong la ranh
    giua. Moi dong cat ra thanh mot crop rieng.
    """
    h = y2 - y1
    w = x2 - x1
    if h <= MAX_LINE_HEIGHT * 2 or w < MIN_SPLIT_WIDTH:
        return [(x1, y1, x2, y2)]

    crop = img[y1:y2, x1:x2]
    gray = np.asarray(Image.fromarray(crop).convert("L"), dtype=np.int16)

    # Nen = trung tri theo tung hang (cham chong nen gradient manh).
    bg = np.median(gray, axis=1)
    diff = np.abs(gray - bg[:, None])
    ink_rows = (diff > 40).sum(axis=1)

    # Hang co it hon 2% pixel ky tu la hang trong.
    thresh = max(2, int(0.02 * w))
    has_ink = ink_rows >= thresh

    # Tim cac doan co ky tu lien tuc.
    runs = []
    start = None
    for i, flag in enumerate(has_ink):
        if flag and start is None:
            start = i
        elif not flag and start is not None:
            runs.append((start, i))
            start = None
    if start is not None:
        runs.append((start, len(has_ink)))

    # Doan qua ngan -> gop lai (nhieu ky tu nho tach thanh nhieu doan).
    merged = []
    for r in runs:
        if merged and r[0] - merged[-1][1] < 6:
            merged[-1] = (merged[-1][0], r[1])
        else:
            merged.append((r[0], r[1]))

    # Mot doan cao hon chu binh thuong -> thatoc chieu cao thanh cac phan nho
    # de tranh doc mot khoi qua lon.
    out = []
    for (a, b) in merged:
        if b - a > MAX_LINE_HEIGHT:
            parts = (b - a + MAX_LINE_HEIGHT - 1) // MAX_LINE_HEIGHT
            step = (b - a) // parts
            for i in range(parts):
                sa = a + i * step
                sb = b if i == parts - 1 else a + (i + 1) * step
                out.append((x1, y1 + sa, x2, y1 + sb))
        else:
            out.append((x1, y1 + a, x2, y1 + b))

    # Bo qua dong rong qua ngan (da lo trong o buoc gop) va cat them 1px de
    # khong cat sach nét chu.
    result = []
    for (ax1, ay1, ax2, ay2) in out:
        if ay2 - ay1 < 6:
            continue
        result.append((ax1, max(y1, ay1 - 1), ax2, min(y2, ay2 + 1)))
    return result or [(x1, y1, x2, y2)]


def main() -> None:
    if len(sys.argv) != 3:
        print("MAVIK_ERR|Thieu tham so: root va duong dan anh")
        return

    root, image_path = sys.argv[1], sys.argv[2]
    sys.path.insert(0, root)

    try:
        from modules.detection.rtdetr_v2_onnx import RTDetrV2ONNXDetection
        from modules.ocr.manga_ocr.mobile.onnx_engine import MangaOCRMobileONNX

        img = np.asarray(Image.open(image_path).convert("RGB"))
        h, w = img.shape[:2]

        detector = RTDetrV2ONNXDetection(None)
        detector.initialize(device="cpu")
        blocks = detector.detect(img)

        crops = []
        keep = []
        for blk in blocks:
            box = getattr(blk, "xyxy", None)
            if box is None:
                continue
            x1, y1, x2, y2 = [int(round(float(v))) for v in box]
            x1, y1 = max(0, x1), max(0, y1)
            x2, y2 = min(w, x2), min(h, y2)
            if x2 - x1 < 4 or y2 - y1 < 4:
                continue
            # Ban co the nhan ra mot khuc lon la mot hang chu (vi du chu tieu de
            # trang bia). Manga OCR doc mot khuc to roi ra rac loi, va khi xoa
            # chung thi ca dai anh bi xoa sach. Tach khuc lon thanh cac hang
            # nho theo chieu cao chu de doc dung.
            for (cx1, cy1, cx2, cy2) in split_wide_box(img, x1, y1, x2, y2):
                crops.append(img[cy1:cy2, cx1:cx2])
                keep.append((cx1, cy1, cx2, cy2))

        texts = []
        if crops:
            ocr = MangaOCRMobileONNX()
            texts = ocr.process_batch(crops)

        out = [
            {
                "x": float(x1),
                "y": float(y1),
                "w": float(x2 - x1),
                "h": float(y2 - y1),
                "text": str(text).strip(),
            }
            for (x1, y1, x2, y2), text in zip(keep, texts)
        ]
        print("MAVIK_JSON" + json.dumps(out, ensure_ascii=True))
    except Exception:
        msg = traceback.format_exc(limit=3).replace("\n", " | ")
        print("MAVIK_ERR|" + msg[-800:])


if __name__ == "__main__":
    main()
