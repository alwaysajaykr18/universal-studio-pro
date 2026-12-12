import io
import os
import re
import shutil
import struct
import zipfile
import zlib
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

import pikepdf
import pymupdf as fitz
from PIL import Image, ImageOps

from pdf_editor import _unlock_to_bytes

IMAGE_EXTS = {"png", "jpg", "jpeg", "webp", "bmp", "tif", "tiff", "gif", "ico"}
OOXML_EXTS = {"docx", "pptx", "xlsx"}


def parse_target_bytes(value: float, unit: str, binary: bool = True) -> int:
    """Convert value + unit (B, KB, MB, GB) to exact integer bytes."""
    base = 1024 if binary else 1000
    u = unit.strip().upper()
    multipliers = {
        "B": 1,
        "BYTES": 1,
        "KB": base,
        "KIB": 1024,
        "MB": base ** 2,
        "MIB": 1024 ** 2,
        "GB": base ** 3,
        "GIB": 1024 ** 3,
    }
    if u not in multipliers:
        raise ValueError(f"Unsupported size unit: {unit}")
    return max(1, int(round(value * multipliers[u])))


def _recompress_pdf_images(
    doc: fitz.Document,
    dpi_threshold: int = 150,
    dpi_target: int = 120,
    jpeg_quality: int = 75,
    grayscale: bool = False,
) -> bytes:
    """Re-sample and re-compress embedded images inside a PDF, then deflate-save."""
    try:
        doc.rewrite_images(
            dpi_threshold=dpi_threshold,
            dpi_target=dpi_target,
            quality=jpeg_quality,
            lossy=True,
            lossless=True,
            bitonal=True,
            color=True,
            gray=True,
            set_to_gray=grayscale,
        )
    except Exception:
        seen_xrefs = set()
        for page in doc:
            for img in page.get_images(full=True):
                xref = img[0]
                if xref in seen_xrefs:
                    continue
                seen_xrefs.add(xref)
                try:
                    base_img = doc.extract_image(xref)
                    raw = base_img.get("image")
                    if not raw:
                        continue
                    pil = Image.open(io.BytesIO(raw))
                    if grayscale:
                        pil = pil.convert("L")
                    elif pil.mode not in ("RGB", "L"):
                        pil = pil.convert("RGB")
                    max_dim = max(pil.size)
                    scale_limit = int(dpi_target * 11)
                    if max_dim > scale_limit:
                        ratio = scale_limit / max_dim
                        pil = pil.resize(
                            (max(1, int(pil.width * ratio)), max(1, int(pil.height * ratio))),
                            Image.Resampling.LANCZOS,
                        )
                    buf = io.BytesIO()
                    pil.save(buf, format="JPEG", quality=jpeg_quality, optimize=True)
                    if len(buf.getvalue()) < len(raw):
                        doc.update_stream(xref, buf.getvalue())
                except Exception:
                    continue

    out = io.BytesIO()
    doc.save(out, garbage=4, deflate=True, deflate_images=True, deflate_fonts=True, clean=True)
    return out.getvalue()


def _raster_compress_pdf(
    clean_bytes: bytes,
    dpi: int = 96,
    jpeg_quality: int = 60,
    grayscale: bool = False,
) -> bytes:
    """Last-resort raster compression for PDFs with heavy vector/font payloads."""
    src = fitz.open(stream=clean_bytes, filetype="pdf")
    dst = fitz.open()
    zoom = max(0.35, dpi / 72.0)
    mat = fitz.Matrix(zoom, zoom)
    for page in src:
        pix = page.get_pixmap(matrix=mat, colorspace=fitz.csGRAY if grayscale else fitz.csRGB, alpha=False)
        img = Image.frombytes("L" if grayscale else "RGB", [pix.width, pix.height], pix.samples)
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=jpeg_quality, optimize=True)
        np = dst.new_page(width=page.rect.width, height=page.rect.height)
        np.insert_image(np.rect, stream=buf.getvalue())
    src.close()
    out = io.BytesIO()
    dst.save(out, garbage=4, deflate=True)
    dst.close()
    return out.getvalue()


def compress_pdf(
    file_bytes: bytes,
    preset: str = "balanced",
    target_bytes: Optional[int] = None,
    dpi: Optional[int] = None,
    jpeg_quality: Optional[int] = None,
    strip_metadata: bool = True,
    grayscale: bool = False,
    password: Optional[str] = None,
) -> Tuple[bytes, Dict[str, Any]]:
    """Decrease PDF size using preset, custom DPI/quality, or exact target byte size."""
    clean_bytes = _unlock_to_bytes(file_bytes, password=password)
    orig_size = len(file_bytes)

    presets = {
        "low": (220, 180, 88, False),
        "balanced": (150, 120, 75, False),
        "strong": (110, 90, 58, False),
        "extreme": (85, 72, 42, False),
    }

    def run_pass(dpi_thresh: int, dpi_tgt: int, qual: int, gray: bool) -> bytes:
        doc = fitz.open(stream=clean_bytes, filetype="pdf")
        if strip_metadata:
            doc.set_metadata({})
            try:
                doc.del_xml_metadata()
            except Exception:
                pass
        res = _recompress_pdf_images(
            doc,
            dpi_threshold=dpi_thresh,
            dpi_target=dpi_tgt,
            jpeg_quality=qual,
            grayscale=gray,
        )
        doc.close()
        return res

    if target_bytes is not None and target_bytes > 0:
        candidates = [
            (200, 160, 85, grayscale),
            (150, 120, 72, grayscale),
            (120, 96, 58, grayscale),
            (96, 72, 45, grayscale),
            (72, 60, 32, grayscale),
            (72, 50, 24, True),
        ]
        best_bytes = clean_bytes
        for dt, d_tgt, q, g in candidates:
            attempt = run_pass(dt, d_tgt, q, g)
            if len(attempt) < len(best_bytes):
                best_bytes = attempt
            if len(attempt) <= target_bytes:
                return attempt, {
                    "original_bytes": orig_size,
                    "output_bytes": len(attempt),
                    "target_bytes": target_bytes,
                    "hit_target": True,
                    "method": "image_and_stream_optimization",
                }

        raster_steps = [
            (120, 60, grayscale),
            (96, 48, grayscale),
            (78, 36, grayscale),
            (64, 28, True),
            (50, 20, True),
            (38, 15, True),
        ]
        for r_dpi, r_q, r_g in raster_steps:
            attempt = _raster_compress_pdf(clean_bytes, dpi=r_dpi, jpeg_quality=r_q, grayscale=r_g)
            if len(attempt) < len(best_bytes):
                best_bytes = attempt
            if len(attempt) <= target_bytes:
                return attempt, {
                    "original_bytes": orig_size,
                    "output_bytes": len(attempt),
                    "target_bytes": target_bytes,
                    "hit_target": True,
                    "method": "raster_target_optimization",
                }

        return best_bytes, {
            "original_bytes": orig_size,
            "output_bytes": len(best_bytes),
            "target_bytes": target_bytes,
            "hit_target": len(best_bytes) <= target_bytes,
            "method": "maximum_compression_reached",
        }

    dt, d_tgt, q, g = presets.get(preset.lower(), presets["balanced"])
    if dpi is not None:
        d_tgt = max(36, min(600, int(dpi)))
        dt = int(d_tgt * 1.15)
    if jpeg_quality is not None:
        q = max(10, min(98, int(jpeg_quality)))
    if grayscale:
        g = True

    result = run_pass(dt, d_tgt, q, g)
    doc_min = fitz.open(stream=clean_bytes, filetype="pdf")
    if strip_metadata:
        doc_min.set_metadata({})
    min_buf = io.BytesIO()
    doc_min.save(min_buf, garbage=4, deflate=True, clean=True)
    doc_min.close()
    if len(min_buf.getvalue()) < len(result):
        result = min_buf.getvalue()

    return result, {
        "original_bytes": orig_size,
        "output_bytes": len(result),
        "target_bytes": None,
        "hit_target": True,
        "method": f"preset_{preset}",
    }


# ==================== IMAGE COMPRESSION ====================
def _save_pil_format(img: Image.Image, fmt: str, quality: int, dpi: int, strip_meta: bool) -> bytes:
    fmt = fmt.lower().strip()
    if fmt == "jpeg":
        fmt = "jpg"
    buf = io.BytesIO()
    if fmt == "jpg":
        if img.mode in ("RGBA", "P", "LA"):
            bg = Image.new("RGB", img.size, (255, 255, 255))
            if img.mode == "P":
                img = img.convert("RGBA")
            if "A" in img.getbands():
                bg.paste(img, mask=img.split()[-1])
            else:
                bg.paste(img)
            img = bg
        elif img.mode not in ("RGB", "L"):
            img = img.convert("RGB")
        img.save(buf, format="JPEG", quality=quality, optimize=True, dpi=(dpi, dpi))
    elif fmt == "webp":
        if img.mode == "P":
            img = img.convert("RGBA")
        img.save(buf, format="WEBP", quality=quality, method=6, dpi=(dpi, dpi))
    elif fmt == "png":
        if quality < 75 and img.mode in ("RGB", "RGBA"):
            colors = max(16, min(256, int(quality * 2.8)))
            q_img = img.quantize(colors=colors, method=Image.Quantize.FASTOCTREE)
            q_img.save(buf, format="PNG", optimize=True, dpi=(dpi, dpi))
        else:
            img.save(buf, format="PNG", optimize=True, dpi=(dpi, dpi))
    elif fmt == "bmp":
        img.convert("RGB").save(buf, format="BMP", dpi=(dpi, dpi))
    elif fmt in ("tif", "tiff"):
        img.save(buf, format="TIFF", compression="tiff_deflate", dpi=(dpi, dpi))
    elif fmt == "gif":
        img.save(buf, format="GIF", optimize=True)
    elif fmt == "ico":
        ico_im = img.copy()
        ico_im.thumbnail((256, 256), Image.Resampling.LANCZOS)
        ico_im.save(buf, format="ICO")
    else:
        img.save(buf, format="PNG", optimize=True, dpi=(dpi, dpi))
    return buf.getvalue()


def compress_image(
    file_bytes: bytes,
    filename: str,
    preset: str = "balanced",
    target_bytes: Optional[int] = None,
    dpi: int = 96,
    quality: Optional[int] = None,
    width: Optional[int] = None,
    height: Optional[int] = None,
    scale_pct: Optional[float] = None,
    grayscale: bool = False,
    strip_metadata: bool = True,
    output_format: Optional[str] = None,
) -> Tuple[bytes, str, str, Dict[str, Any]]:
    orig_ext = Path(filename).suffix.lower().lstrip(".") or "png"
    fmt = (output_format or orig_ext).lower().strip()
    if fmt == "jpeg":
        fmt = "jpg"
    if fmt not in IMAGE_EXTS:
        fmt = "png"

    img = Image.open(io.BytesIO(file_bytes))
    if grayscale:
        img = ImageOps.grayscale(img)

    # Apply explicit resolution if requested
    if width and height:
        img = img.resize((max(1, int(width)), max(1, int(height))), Image.Resampling.LANCZOS)
    elif width:
        nh = max(1, int(round(img.height * (int(width) / img.width))))
        img = img.resize((max(1, int(width)), nh), Image.Resampling.LANCZOS)
    elif height:
        nw = max(1, int(round(img.width * (int(height) / img.height))))
        img = img.resize((nw, max(1, int(height))), Image.Resampling.LANCZOS)
    elif scale_pct and abs(float(scale_pct) - 100.0) > 0.5:
        s = max(5.0, min(500.0, float(scale_pct))) / 100.0
        img = img.resize((max(1, int(img.width * s)), max(1, int(img.height * s))), Image.Resampling.LANCZOS)

    preset_q = {"low": 90, "balanced": 75, "strong": 55, "extreme": 35}.get(preset.lower(), 75)
    q = max(10, min(100, int(quality))) if quality is not None else preset_q

    if target_bytes and target_bytes > 0:
        best = _save_pil_format(img, fmt, q, dpi, strip_metadata)
        if len(best) <= target_bytes:
            mime = f"image/{'jpeg' if fmt == 'jpg' else fmt}"
            return best, f"{Path(filename).stem}_compressed.{fmt}", mime, {
                "original_bytes": len(file_bytes),
                "output_bytes": len(best),
                "target_bytes": target_bytes,
                "hit_target": True,
                "width": img.width,
                "height": img.height,
                "dpi": dpi,
            }

        # Step down quality first, then downscale resolution iteratively
        for scale in (1.0, 0.85, 0.7, 0.55, 0.4, 0.25, 0.15):
            cur = img if scale == 1.0 else img.resize(
                (max(1, int(img.width * scale)), max(1, int(img.height * scale))),
                Image.Resampling.LANCZOS,
            )
            for test_q in (80, 65, 50, 35, 22, 12):
                candidate = _save_pil_format(cur, fmt, test_q, dpi, strip_metadata)
                if len(candidate) < len(best):
                    best = candidate
                if len(candidate) <= target_bytes:
                    mime = f"image/{'jpeg' if fmt == 'jpg' else fmt}"
                    return candidate, f"{Path(filename).stem}_compressed.{fmt}", mime, {
                        "original_bytes": len(file_bytes),
                        "output_bytes": len(candidate),
                        "target_bytes": target_bytes,
                        "hit_target": True,
                        "width": cur.width,
                        "height": cur.height,
                        "dpi": dpi,
                    }
        mime = f"image/{'jpeg' if fmt == 'jpg' else fmt}"
        return best, f"{Path(filename).stem}_compressed.{fmt}", mime, {
            "original_bytes": len(file_bytes),
            "output_bytes": len(best),
            "target_bytes": target_bytes,
            "hit_target": len(best) <= target_bytes,
            "width": img.width,
            "height": img.height,
            "dpi": dpi,
        }

    out_bytes = _save_pil_format(img, fmt, q, dpi, strip_metadata)
    mime = f"image/{'jpeg' if fmt == 'jpg' else fmt}"
    return out_bytes, f"{Path(filename).stem}_compressed.{fmt}", mime, {
        "original_bytes": len(file_bytes),
        "output_bytes": len(out_bytes),
        "hit_target": True,
        "width": img.width,
        "height": img.height,
        "dpi": dpi,
    }


# ==================== OOXML (DOCX / PPTX / XLSX) COMPRESSION ====================
def compress_ooxml(
    file_bytes: bytes,
    filename: str,
    preset: str = "balanced",
    target_bytes: Optional[int] = None,
    dpi: int = 120,
    quality: Optional[int] = None,
    scale_pct: Optional[float] = None,
    grayscale: bool = False,
) -> Tuple[bytes, str, str, Dict[str, Any]]:
    ext = Path(filename).suffix.lower().lstrip(".")
    mime_map = {
        "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }
    preset_q = {"low": 88, "balanced": 72, "strong": 50, "extreme": 30}.get(preset.lower(), 72)
    q = max(10, min(98, int(quality))) if quality is not None else preset_q
    sc = (float(scale_pct) / 100.0) if scale_pct else None

    def pack_once(test_q: int, max_px: int) -> bytes:
        in_zf = zipfile.ZipFile(io.BytesIO(file_bytes), "r")
        out_buf = io.BytesIO()
        with zipfile.ZipFile(out_buf, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as out_zf:
            for item in in_zf.infolist():
                data = in_zf.read(item.filename)
                lower = item.filename.lower()
                if "/media/" in lower and lower.rsplit(".", 1)[-1] in ("png", "jpg", "jpeg", "webp", "bmp", "tif", "tiff"):
                    try:
                        pil = Image.open(io.BytesIO(data))
                        if grayscale:
                            pil = ImageOps.grayscale(pil)
                        if sc and abs(sc - 1.0) > 0.05:
                            pil = pil.resize(
                                (max(1, int(pil.width * sc)), max(1, int(pil.height * sc))),
                                Image.Resampling.LANCZOS,
                            )
                        elif max(pil.size) > max_px:
                            pil.thumbnail((max_px, max_px), Image.Resampling.LANCZOS)
                        m_ext = lower.rsplit(".", 1)[-1]
                        compressed_img = _save_pil_format(pil, m_ext, test_q, dpi, True)
                        if len(compressed_img) < len(data):
                            data = compressed_img
                    except Exception:
                        pass
                out_zf.writestr(item, data)
        in_zf.close()
        return out_buf.getvalue()

    max_px_default = max(400, int(dpi * 10))
    if target_bytes and target_bytes > 0:
        best = file_bytes
        for test_q, max_px in ((80, 1600), (65, 1200), (48, 900), (30, 650), (18, 420)):
            attempt = pack_once(test_q, max_px)
            if len(attempt) < len(best):
                best = attempt
            if len(attempt) <= target_bytes:
                return attempt, f"{Path(filename).stem}_compressed.{ext}", mime_map[ext], {
                    "original_bytes": len(file_bytes),
                    "output_bytes": len(attempt),
                    "target_bytes": target_bytes,
                    "hit_target": True,
                }
        return best, f"{Path(filename).stem}_compressed.{ext}", mime_map[ext], {
            "original_bytes": len(file_bytes),
            "output_bytes": len(best),
            "target_bytes": target_bytes,
            "hit_target": len(best) <= target_bytes,
        }

    out_bytes = pack_once(q, max_px_default)
    return out_bytes, f"{Path(filename).stem}_compressed.{ext}", mime_map[ext], {
        "original_bytes": len(file_bytes),
        "output_bytes": len(out_bytes),
        "hit_target": True,
    }


def universal_compress(
    file_bytes: bytes,
    filename: str,
    preset: str = "balanced",
    target_bytes: Optional[int] = None,
    dpi: Optional[int] = None,
    jpeg_quality: Optional[int] = None,
    width: Optional[int] = None,
    height: Optional[int] = None,
    scale_pct: Optional[float] = None,
    strip_metadata: bool = True,
    grayscale: bool = False,
    output_format: Optional[str] = None,
    password: Optional[str] = None,
) -> Tuple[bytes, str, str, Dict[str, Any]]:
    """Compress ANY file: PDF, Images, DOCX/PPTX/XLSX, or generic ZIP archive."""
    ext = Path(filename).suffix.lower().lstrip(".")
    stem = Path(filename).stem

    if ext == "pdf":
        out_bytes, stats = compress_pdf(
            file_bytes,
            preset=preset,
            target_bytes=target_bytes,
            dpi=dpi,
            jpeg_quality=jpeg_quality,
            strip_metadata=strip_metadata,
            grayscale=grayscale,
            password=password,
        )
        return out_bytes, f"{stem}_compressed.pdf", "application/pdf", stats

    if ext in IMAGE_EXTS:
        return compress_image(
            file_bytes,
            filename=filename,
            preset=preset,
            target_bytes=target_bytes,
            dpi=dpi or 96,
            quality=jpeg_quality,
            width=width,
            height=height,
            scale_pct=scale_pct,
            grayscale=grayscale,
            strip_metadata=strip_metadata,
            output_format=output_format,
        )

    if ext in OOXML_EXTS:
        return compress_ooxml(
            file_bytes,
            filename=filename,
            preset=preset,
            target_bytes=target_bytes,
            dpi=dpi or 120,
            quality=jpeg_quality,
            scale_pct=scale_pct,
            grayscale=grayscale,
        )

    # Generic fallback: ZIP deflate level 9
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        zf.writestr(filename, file_bytes)
    out_bytes = buf.getvalue()
    return out_bytes, f"{stem}_compressed.zip", "application/zip", {
        "original_bytes": len(file_bytes),
        "output_bytes": len(out_bytes),
        "hit_target": (target_bytes is None or len(out_bytes) <= target_bytes),
    }


# ==================== SIZE EXPANSION (KB / MB / GB) FOR ALL FILE TYPES ====================
def _check_disk_cap(output_path: str, target_bytes: int):
    out_dir = os.path.dirname(os.path.abspath(output_path))
    free_bytes = shutil.disk_usage(out_dir).free
    reserve = max(50 * 1024 * 1024, min(int(free_bytes * 0.25), 1024 ** 3))
    if target_bytes > free_bytes - reserve:
        raise ValueError(
            f"Requested size ({target_bytes:,} bytes) exceeds safe available disk space ({free_bytes:,} bytes free)."
        )
    if os.environ.get("RENDER", "").lower() == "true" and target_bytes > 250 * 1024 * 1024:
        raise ValueError("On Render Free Tier, single-file expansion is capped at 250 MB to fit free container limits.")
    if target_bytes > 4 * (1024 ** 3):
        raise ValueError("Maximum single-file target size is capped at 4 GB for safety.")


def increase_pdf_size_to_file(
    file_bytes: bytes,
    output_path: str,
    target_bytes: int,
    upscale_dpi: int = 0,
    password: Optional[str] = None,
) -> Dict[str, Any]:
    """Expand PDF to exact `target_bytes` via classic xref + streamed incremental stream object."""
    _check_disk_cap(output_path, target_bytes)
    clean_bytes = _unlock_to_bytes(file_bytes, password=password)

    if upscale_dpi > 0 and target_bytes <= 150 * 1024 * 1024:
        src = fitz.open(stream=clean_bytes, filetype="pdf")
        dst = fitz.open()
        zoom = max(1.0, min(6.0, upscale_dpi / 72.0))
        mat = fitz.Matrix(zoom, zoom)
        for page in src:
            pix = page.get_pixmap(matrix=mat, alpha=False)
            np = dst.new_page(width=page.rect.width, height=page.rect.height)
            np.insert_image(np.rect, stream=pix.tobytes("png"))
        src.close()
        up_buf = io.BytesIO()
        dst.save(up_buf, deflate=False)
        dst.close()
        if len(up_buf.getvalue()) <= target_bytes:
            clean_bytes = up_buf.getvalue()

    norm_buf = io.BytesIO()
    with pikepdf.open(io.BytesIO(clean_bytes)) as pdf:
        root_obj = pdf.Root.objgen[0]
        pdf.save(
            norm_buf,
            object_stream_mode=pikepdf.ObjectStreamMode.disable,
            compress_streams=True,
        )
    base_bytes = norm_buf.getvalue()

    if len(base_bytes) >= target_bytes:
        with open(output_path, "wb") as f:
            f.write(base_bytes)
        return {
            "original_bytes": len(file_bytes),
            "output_bytes": len(base_bytes),
            "target_bytes": target_bytes,
            "exact_match": False,
            "note": "Base PDF was already larger than or equal to target size.",
        }

    tail = base_bytes[-4096:].decode("latin1", errors="ignore")
    m_xref = list(re.finditer(r"startxref\s+(\d+)", tail))
    m_size = list(re.finditer(r"/Size\s+(\d+)", tail))
    if not m_xref or not m_size:
        raise RuntimeError("Could not locate PDF xref metadata for safe expansion.")
    prev_xref = int(m_xref[-1].group(1))
    old_size = int(m_size[-1].group(1))
    new_obj_num = old_size

    if not base_bytes.endswith(b"\n"):
        base_bytes += b"\n"
    base_len = len(base_bytes)

    def build_wrapper(payload_len: int) -> Tuple[bytes, bytes]:
        obj_header = f"{new_obj_num} 0 obj\n<< /Length {payload_len} >>\nstream\n".encode("ascii")
        obj_footer = b"\nendstream\nendobj\n"
        xref_offset = base_len + len(obj_header) + payload_len + len(obj_footer)
        xref_block = (
            f"xref\n"
            f"{new_obj_num} 1\n"
            f"{base_len:010d} 00000 n \n"
            f"trailer\n"
            f"<< /Size {new_obj_num + 1} /Root {root_obj} 0 R /Prev {prev_xref} >>\n"
            f"startxref\n"
            f"{xref_offset}\n"
            f"%%EOF\n"
        ).encode("ascii")
        return obj_header, obj_footer + xref_block

    payload_len = max(0, target_bytes - base_len - 200)
    for _ in range(8):
        hdr, ftr = build_wrapper(payload_len)
        total = base_len + len(hdr) + payload_len + len(ftr)
        diff = target_bytes - total
        if diff == 0:
            break
        payload_len = max(0, payload_len + diff)

    hdr, ftr = build_wrapper(payload_len)
    chunk_size = 4 * 1024 * 1024
    pad_chunk = b"0" * chunk_size

    with open(output_path, "wb") as f:
        f.write(base_bytes)
        f.write(hdr)
        remaining = payload_len
        while remaining > 0:
            to_write = min(chunk_size, remaining)
            f.write(pad_chunk if to_write == chunk_size else b"0" * to_write)
            remaining -= to_write
        f.write(ftr)

    actual_size = os.path.getsize(output_path)
    return {
        "original_bytes": len(file_bytes),
        "output_bytes": actual_size,
        "target_bytes": target_bytes,
        "exact_match": actual_size == target_bytes,
        "padded_bytes": payload_len,
    }


def _make_png_text_chunk(data_len: int) -> bytes:
    """Build a valid PNG tEXt chunk (4B len + 'tEXt' + 'pad\\0' + zeros + 4B CRC32). Total = data_len + 12."""
    # Payload = b"pad\x00" + b"0" * (data_len - 4)
    if data_len < 4:
        raise ValueError("PNG chunk payload must be >= 4 bytes")
    payload = b"pad\x00" + b"0" * (data_len - 4)
    chunk_type = b"tEXt"
    crc = zlib.crc32(chunk_type)
    crc = zlib.crc32(payload, crc) & 0xFFFFFFFF
    return struct.pack(">I", data_len) + chunk_type + payload + struct.pack(">I", crc)


def _increase_image_size_to_file(
    file_bytes: bytes,
    filename: str,
    output_path: str,
    target_bytes: int,
    dpi: int = 300,
    width: Optional[int] = None,
    height: Optional[int] = None,
    quality: int = 98,
) -> Tuple[str, str, Dict[str, Any]]:
    ext = Path(filename).suffix.lower().lstrip(".") or "png"
    if ext == "jpeg":
        ext = "jpg"

    img = Image.open(io.BytesIO(file_bytes))
    if width and height:
        img = img.resize((max(1, int(width)), max(1, int(height))), Image.Resampling.LANCZOS)

    base_bytes = _save_pil_format(img, ext, quality, dpi, strip_meta=False)
    if len(base_bytes) >= target_bytes:
        with open(output_path, "wb") as f:
            f.write(base_bytes)
        mime = f"image/{'jpeg' if ext == 'jpg' else ext}"
        return f"{Path(filename).stem}_resized.{ext}", mime, {
            "original_bytes": len(file_bytes),
            "output_bytes": len(base_bytes),
            "target_bytes": target_bytes,
            "exact_match": False,
            "note": "Image was already >= target size.",
        }

    # For PNG: insert valid PNG tEXt chunks right before IEND (12 bytes overhead per chunk)
    if ext == "png":
        iend_sig = b"\x00\x00\x00\x00IEND\xaeB`\x82"
        idx = base_bytes.rfind(iend_sig)
        if idx != -1:
            prefix = base_bytes[:idx]
            suffix = base_bytes[idx:]
            needed = target_bytes - len(base_bytes)
            max_chunk_payload = 4 * 1024 * 1024  # 4 MB per chunk
            with open(output_path, "wb") as f:
                f.write(prefix)
                rem = needed
                while rem > 0:
                    if rem <= 16:
                        # Last tiny chunk: if rem < 16 we can't make a 12+4 byte chunk, so pad previous/single
                        break
                    # Each chunk adds (payload_len + 12) bytes
                    if rem <= max_chunk_payload + 12:
                        p_len = rem - 12
                        f.write(_make_png_text_chunk(p_len))
                        rem = 0
                    else:
                        # Leave at least 32 bytes for final chunk if remainder would be < 16
                        p_len = max_chunk_payload
                        if rem - (p_len + 12) < 20:
                            p_len -= 20
                        f.write(_make_png_text_chunk(p_len))
                        rem -= (p_len + 12)
                f.write(suffix)
                if rem > 0:
                    f.write(b"\x00" * rem)
            actual = os.path.getsize(output_path)
            return f"{Path(filename).stem}_resized.png", "image/png", {
                "original_bytes": len(file_bytes),
                "output_bytes": actual,
                "target_bytes": target_bytes,
                "exact_match": actual == target_bytes,
            }

    # For JPEG: insert valid FF FE COM segments right after FF D8 SOI (max 65533 payload + 4 header bytes)
    if ext == "jpg" and base_bytes.startswith(b"\xff\xd8"):
        needed = target_bytes - len(base_bytes)
        with open(output_path, "wb") as f:
            f.write(base_bytes[:2])
            rem = needed
            while rem >= 4:
                # segment = FF FE + uint16(seg_len) + zeros(seg_len - 2); total bytes = seg_len + 2
                max_seg_bytes = 65535
                if rem <= max_seg_bytes:
                    seg_len = rem - 2
                    if rem - (seg_len + 2) == 0:
                        f.write(b"\xff\xfe" + struct.pack(">H", seg_len) + b"0" * (seg_len - 2))
                        rem = 0
                else:
                    seg_len = 65530
                    if rem - (seg_len + 2) < 8:
                        seg_len -= 8
                    f.write(b"\xff\xfe" + struct.pack(">H", seg_len) + b"0" * (seg_len - 2))
                    rem -= (seg_len + 2)
            f.write(base_bytes[2:])
            if rem > 0:
                f.write(b"\x00" * rem)
        actual = os.path.getsize(output_path)
        return f"{Path(filename).stem}_resized.jpg", "image/jpeg", {
            "original_bytes": len(file_bytes),
            "output_bytes": actual,
            "target_bytes": target_bytes,
            "exact_match": actual == target_bytes,
        }

    # Other image formats (WebP/BMP/TIFF/GIF): write base + trailing padding bytes
    with open(output_path, "wb") as f:
        f.write(base_bytes)
        rem = target_bytes - len(base_bytes)
        chunk = b"\x00" * (4 * 1024 * 1024)
        while rem > 0:
            w = min(len(chunk), rem)
            f.write(chunk if w == len(chunk) else b"\x00" * w)
            rem -= w
    actual = os.path.getsize(output_path)
    mime = f"image/{'jpeg' if ext == 'jpg' else ext}"
    return f"{Path(filename).stem}_resized.{ext}", mime, {
        "original_bytes": len(file_bytes),
        "output_bytes": actual,
        "target_bytes": target_bytes,
        "exact_match": actual == target_bytes,
    }


def _increase_ooxml_or_zip_to_file(
    file_bytes: bytes,
    filename: str,
    output_path: str,
    target_bytes: int,
) -> Tuple[str, str, Dict[str, Any]]:
    ext = Path(filename).suffix.lower().lstrip(".") or "zip"
    mime_map = {
        "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "zip": "application/zip",
    }
    if len(file_bytes) >= target_bytes:
        with open(output_path, "wb") as f:
            f.write(file_bytes)
        return f"{Path(filename).stem}_resized.{ext}", mime_map.get(ext, "application/octet-stream"), {
            "original_bytes": len(file_bytes),
            "output_bytes": len(file_bytes),
            "target_bytes": target_bytes,
            "exact_match": False,
        }

    # Re-pack ZIP entries and stream a ZIP_STORED entry (padding/pad.dat) directly inside the valid ZIP
    needed_est = max(0, target_bytes - len(file_bytes) - 256)
    with zipfile.ZipFile(io.BytesIO(file_bytes), "r") as src_zf:
        entries = [(item, src_zf.read(item.filename)) for item in src_zf.infolist()]

    # First pass with estimated stored padding to measure exact ZIP central directory overhead
    def write_zip_with_pad(pad_len: int):
        with zipfile.ZipFile(output_path, "w", allowZip64=True) as dst_zf:
            for item, data in entries:
                dst_zf.writestr(item, data)
            zi = zipfile.ZipInfo("docProps/padding_data.bin" if ext in OOXML_EXTS else "_padding_data.bin")
            zi.compress_type = zipfile.ZIP_STORED
            with dst_zf.open(zi, "w", force_zip64=(pad_len > 2 * 1024 ** 3)) as member_f:
                rem = pad_len
                chunk = b"0" * (4 * 1024 * 1024)
                while rem > 0:
                    w = min(len(chunk), rem)
                    member_f.write(chunk if w == len(chunk) else b"0" * w)
                    rem -= w

    # Measure overhead with 0-byte stored entry first
    write_zip_with_pad(0)
    zero_size = os.path.getsize(output_path)
    exact_pad = max(0, target_bytes - zero_size)
    write_zip_with_pad(exact_pad)
    actual = os.path.getsize(output_path)
    if actual != target_bytes:
        # One corrective adjustment (e.g. Zip64 threshold header size delta)
        exact_pad = max(0, exact_pad + (target_bytes - actual))
        write_zip_with_pad(exact_pad)
        actual = os.path.getsize(output_path)

    return f"{Path(filename).stem}_resized.{ext}", mime_map.get(ext, "application/octet-stream"), {
        "original_bytes": len(file_bytes),
        "output_bytes": actual,
        "target_bytes": target_bytes,
        "exact_match": actual == target_bytes,
    }


def universal_increase_size_to_file(
    file_bytes: bytes,
    filename: str,
    output_path: str,
    target_bytes: int,
    upscale_dpi: int = 0,
    width: Optional[int] = None,
    height: Optional[int] = None,
    quality: int = 98,
    password: Optional[str] = None,
) -> Tuple[str, str, Dict[str, Any]]:
    """Expand ANY file (PDF, Images, DOCX, PPTX, XLSX, ZIP, Generic) to exact `target_bytes` (KB/MB/GB)."""
    _check_disk_cap(output_path, target_bytes)
    ext = Path(filename).suffix.lower().lstrip(".")
    stem = Path(filename).stem

    if ext == "pdf":
        stats = increase_pdf_size_to_file(
            file_bytes,
            output_path=output_path,
            target_bytes=target_bytes,
            upscale_dpi=upscale_dpi,
            password=password,
        )
        return f"{stem}_resized.pdf", "application/pdf", stats

    if ext in IMAGE_EXTS:
        return _increase_image_size_to_file(
            file_bytes,
            filename=filename,
            output_path=output_path,
            target_bytes=target_bytes,
            dpi=upscale_dpi or 300,
            width=width,
            height=height,
            quality=quality,
        )

    if ext in OOXML_EXTS or ext == "zip":
        return _increase_ooxml_or_zip_to_file(
            file_bytes,
            filename=filename,
            output_path=output_path,
            target_bytes=target_bytes,
        )

    # Generic file: write original bytes + trailing null/space padding
    with open(output_path, "wb") as f:
        f.write(file_bytes)
        rem = max(0, target_bytes - len(file_bytes))
        chunk = b"\x00" * (4 * 1024 * 1024)
        while rem > 0:
            w = min(len(chunk), rem)
            f.write(chunk if w == len(chunk) else b"\x00" * w)
            rem -= w
    actual = os.path.getsize(output_path)
    return f"{stem}_resized.{ext}" if ext else f"{stem}_resized", "application/octet-stream", {
        "original_bytes": len(file_bytes),
        "output_bytes": actual,
        "target_bytes": target_bytes,
        "exact_match": actual == target_bytes,
    }
