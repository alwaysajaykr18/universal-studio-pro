import io
import math
import zipfile
from pathlib import Path
from typing import List, Optional, Tuple

import pymupdf as fitz
import pyzipper
from docx import Document as DocxDocument
from PIL import Image
from pptx import Presentation

from converters import _parse_page_range, images_to_pdf, pdf_to_images, pptx_to_pdf, universal_convert
from pdf_editor import _unlock_to_bytes, protect_pdf, unlock_pdf

IMAGE_EXTS = {"png", "jpg", "jpeg", "webp", "bmp", "tif", "tiff", "gif", "ico"}


def merge_pdfs(files_data: List[Tuple[bytes, Optional[str]]]) -> bytes:
    """Merge multiple PDFs (unlocking owner restrictions along the way)."""
    if not files_data:
        raise ValueError("No PDF files provided to merge.")
    out_doc = fitz.open()
    for raw, pw in files_data:
        clean = _unlock_to_bytes(raw, password=pw)
        src = fitz.open(stream=clean, filetype="pdf")
        out_doc.insert_pdf(src)
        src.close()
    buf = io.BytesIO()
    out_doc.save(buf, garbage=3, deflate=True)
    out_doc.close()
    return buf.getvalue()


def _merge_docx(files: List[Tuple[str, bytes]]) -> bytes:
    base = DocxDocument(io.BytesIO(files[0][1]))
    for _, raw in files[1:]:
        base.add_page_break()
        sub = DocxDocument(io.BytesIO(raw))
        for p in sub.paragraphs:
            np = base.add_paragraph(p.text)
            if p.style:
                try:
                    np.style = p.style.name
                except Exception:
                    pass
        for tbl in sub.tables:
            if not tbl.rows:
                continue
            nt = base.add_table(rows=len(tbl.rows), cols=len(tbl.columns))
            nt.style = "Table Grid"
            for r_i, row in enumerate(tbl.rows):
                for c_i, cell in enumerate(row.cells):
                    nt.cell(r_i, c_i).text = cell.text
    out = io.BytesIO()
    base.save(out)
    return out.getvalue()


def _merge_pptx(files: List[Tuple[str, bytes]]) -> bytes:
    base = Presentation(io.BytesIO(files[0][1]))
    blank_layout = base.slide_layouts[6] if len(base.slide_layouts) > 6 else base.slide_layouts[0]
    for _, raw in files[1:]:
        sub = Presentation(io.BytesIO(raw))
        for sl in sub.slides:
            new_sl = base.slides.add_slide(blank_layout)
            for sh in sl.shapes:
                if sh.shape_type == 13:
                    try:
                        new_sl.shapes.add_picture(
                            io.BytesIO(sh.image.blob),
                            sh.left,
                            sh.top,
                            width=sh.width,
                            height=sh.height,
                        )
                    except Exception:
                        pass
                elif sh.has_text_frame:
                    tb = new_sl.shapes.add_textbox(sh.left, sh.top, sh.width, sh.height)
                    tb.text_frame.word_wrap = True
                    tb.text_frame.text = sh.text_frame.text
    out = io.BytesIO()
    base.save(out)
    return out.getvalue()


def _stitch_images(files: List[Tuple[str, bytes]], layout: str = "vertical") -> bytes:
    imgs = [Image.open(io.BytesIO(raw)).convert("RGBA") for _, raw in files]
    if layout == "horizontal":
        total_w = sum(i.width for i in imgs)
        max_h = max(i.height for i in imgs)
        canvas = Image.new("RGBA", (total_w, max_h), (255, 255, 255, 255))
        x = 0
        for im in imgs:
            canvas.alpha_composite(im, (x, 0))
            x += im.width
    elif layout == "grid":
        cols = math.ceil(math.sqrt(len(imgs)))
        rows = math.ceil(len(imgs) / cols)
        cell_w = max(i.width for i in imgs)
        cell_h = max(i.height for i in imgs)
        canvas = Image.new("RGBA", (cols * cell_w, rows * cell_h), (255, 255, 255, 255))
        for idx, im in enumerate(imgs):
            r, c = divmod(idx, cols)
            canvas.alpha_composite(im, (c * cell_w, r * cell_h))
    else:
        max_w = max(i.width for i in imgs)
        total_h = sum(i.height for i in imgs)
        canvas = Image.new("RGBA", (max_w, total_h), (255, 255, 255, 255))
        y = 0
        for im in imgs:
            canvas.alpha_composite(im, (0, y))
            y += im.height

    out = io.BytesIO()
    canvas.save(out, format="PNG", optimize=True)
    return out.getvalue()


def merge_universal(
    files: List[Tuple[str, bytes]],
    mode: str = "auto",
    image_layout: str = "vertical",
) -> Tuple[bytes, str, str]:
    """Merge PDFs, DOCXs, PPTXs, Images, or mixed files into a unified output."""
    if not files:
        raise ValueError("No files provided to merge.")
    exts = [Path(name).suffix.lower().lstrip(".") for name, _ in files]

    if mode == "zip":
        zbuf = io.BytesIO()
        with zipfile.ZipFile(zbuf, "w", zipfile.ZIP_DEFLATED) as zf:
            for name, raw in files:
                zf.writestr(name, raw)
        return zbuf.getvalue(), "merged_bundle.zip", "application/zip"

    if mode == "pdf" or all(e == "pdf" for e in exts):
        pdf_parts: List[Tuple[bytes, Optional[str]]] = []
        for name, raw in files:
            ext = Path(name).suffix.lower().lstrip(".")
            if ext == "pdf":
                pdf_parts.append((raw, None))
            else:
                conv_b, _, _ = universal_convert([(name, raw)], target_format="pdf")
                pdf_parts.append((conv_b, None))
        return merge_pdfs(pdf_parts), "merged_document.pdf", "application/pdf"

    if all(e == "docx" for e in exts):
        return (
            _merge_docx(files),
            "merged_document.docx",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        )

    if all(e == "pptx" for e in exts):
        return (
            _merge_pptx(files),
            "merged_presentation.pptx",
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        )

    if all(e in IMAGE_EXTS for e in exts):
        if image_layout == "pdf":
            return images_to_pdf([b for _, b in files]), "merged_images.pdf", "application/pdf"
        return _stitch_images(files, layout=image_layout), "merged_image.png", "image/png"

    # Mixed fallback -> bundle into ZIP
    zbuf = io.BytesIO()
    with zipfile.ZipFile(zbuf, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, raw in files:
            zf.writestr(name, raw)
    return zbuf.getvalue(), "merged_files.zip", "application/zip"


def split_pdf(
    file_bytes: bytes,
    mode: str = "all",
    ranges: Optional[str] = None,
    every_n: int = 1,
    password: Optional[str] = None,
) -> Tuple[bytes, str, str]:
    clean = _unlock_to_bytes(file_bytes, password=password)
    src = fitz.open(stream=clean, filetype="pdf")
    total = len(src)

    if mode == "extract" or (mode == "ranges" and ranges and ";" not in ranges):
        indices = _parse_page_range(ranges, total)
        if not indices:
            src.close()
            raise ValueError("No valid pages matched the specified range.")
        dst = fitz.open()
        for idx in indices:
            dst.insert_pdf(src, from_page=idx, to_page=idx)
        buf = io.BytesIO()
        dst.save(buf, garbage=3, deflate=True)
        dst.close()
        src.close()
        return buf.getvalue(), "extracted_pages.pdf", "application/pdf"

    zip_buf = io.BytesIO()
    with zipfile.ZipFile(zip_buf, "w", zipfile.ZIP_DEFLATED) as zf:
        if mode == "every_n":
            n = max(1, int(every_n))
            part = 1
            for start in range(0, total, n):
                end = min(total - 1, start + n - 1)
                dst = fitz.open()
                dst.insert_pdf(src, from_page=start, to_page=end)
                b = io.BytesIO()
                dst.save(b, garbage=3, deflate=True)
                dst.close()
                zf.writestr(f"part_{part}_pages_{start + 1}-{end + 1}.pdf", b.getvalue())
                part += 1
        elif mode == "ranges" and ranges:
            groups = [g.strip() for g in ranges.split(";") if g.strip()]
            for g_idx, g in enumerate(groups, start=1):
                indices = _parse_page_range(g, total)
                if not indices:
                    continue
                dst = fitz.open()
                for idx in indices:
                    dst.insert_pdf(src, from_page=idx, to_page=idx)
                b = io.BytesIO()
                dst.save(b, garbage=3, deflate=True)
                dst.close()
                zf.writestr(f"split_{g_idx}.pdf", b.getvalue())
        else:
            for idx in range(total):
                dst = fitz.open()
                dst.insert_pdf(src, from_page=idx, to_page=idx)
                b = io.BytesIO()
                dst.save(b, garbage=3, deflate=True)
                dst.close()
                zf.writestr(f"page_{idx + 1}.pdf", b.getvalue())

    src.close()
    return zip_buf.getvalue(), "split_pdfs.zip", "application/zip"


def split_universal(
    filename: str,
    file_bytes: bytes,
    mode: str = "all",
    ranges: Optional[str] = None,
    every_n: int = 1,
    rows: int = 2,
    cols: int = 2,
    password: Optional[str] = None,
) -> Tuple[bytes, str, str]:
    """Split PDF, PPTX, DOCX, or Image files."""
    ext = Path(filename).suffix.lower().lstrip(".")
    stem = Path(filename).stem

    if ext == "pdf":
        return split_pdf(file_bytes, mode=mode, ranges=ranges, every_n=every_n, password=password)

    if ext == "pptx":
        if mode == "images":
            pdf_b = pptx_to_pdf(file_bytes)
            return pdf_to_images(pdf_b, fmt="png", dpi=150)
        prs = Presentation(io.BytesIO(file_bytes))
        zbuf = io.BytesIO()
        with zipfile.ZipFile(zbuf, "w", zipfile.ZIP_DEFLATED) as zf:
            for s_idx in range(len(prs.slides)):
                sub = Presentation(io.BytesIO(file_bytes))
                for d_i in range(len(sub.slides) - 1, -1, -1):
                    if d_i != s_idx:
                        rId = sub.slides._sldIdLst[d_i].rId
                        sub.part.drop_rel(rId)
                        del sub.slides._sldIdLst[d_i]
                ob = io.BytesIO()
                sub.save(ob)
                zf.writestr(f"{stem}_slide_{s_idx + 1}.pptx", ob.getvalue())
        return zbuf.getvalue(), f"{stem}_split_slides.zip", "application/zip"

    if ext == "docx":
        doc = DocxDocument(io.BytesIO(file_bytes))
        paras = [p.text for p in doc.paragraphs if p.text.strip()]
        chunk = max(1, int(every_n))
        zbuf = io.BytesIO()
        with zipfile.ZipFile(zbuf, "w", zipfile.ZIP_DEFLATED) as zf:
            if not paras:
                zf.writestr(f"{stem}_part_1.docx", file_bytes)
            else:
                for idx, start in enumerate(range(0, len(paras), chunk), 1):
                    sub = DocxDocument()
                    for txt in paras[start : start + chunk]:
                        sub.add_paragraph(txt)
                    ob = io.BytesIO()
                    sub.save(ob)
                    zf.writestr(f"{stem}_part_{idx}.docx", ob.getvalue())
        return zbuf.getvalue(), f"{stem}_split_docs.zip", "application/zip"

    if ext in IMAGE_EXTS:
        img = Image.open(io.BytesIO(file_bytes))
        r_cnt = max(1, min(12, int(rows)))
        c_cnt = max(1, min(12, int(cols)))
        tw = max(1, img.width // c_cnt)
        th = max(1, img.height // r_cnt)
        zbuf = io.BytesIO()
        with zipfile.ZipFile(zbuf, "w", zipfile.ZIP_DEFLATED) as zf:
            for r in range(r_cnt):
                for c in range(c_cnt):
                    x0 = c * tw
                    y0 = r * th
                    x1 = img.width if c == c_cnt - 1 else (c + 1) * tw
                    y1 = img.height if r == r_cnt - 1 else (r + 1) * th
                    tile = img.crop((x0, y0, x1, y1))
                    tb = io.BytesIO()
                    tile.save(tb, format="PNG")
                    zf.writestr(f"{stem}_r{r + 1}_c{c + 1}.png", tb.getvalue())
        return zbuf.getvalue(), f"{stem}_tiles_{r_cnt}x{c_cnt}.zip", "application/zip"

    raise ValueError(f"Splitting .{ext} is not supported.")


def lock_universal(
    filename: str,
    file_bytes: bytes,
    user_password: str = "",
    owner_password: str = "",
    allow_print: bool = True,
    allow_modify: bool = False,
    allow_copy: bool = False,
    allow_annotate: bool = False,
    current_password: Optional[str] = None,
) -> Tuple[bytes, str, str]:
    """Lock PDF natively with AES-256, or lock any other file (DOCX, PPTX, Image, etc.) in an AES-256 ZIP."""
    ext = Path(filename).suffix.lower().lstrip(".")
    stem = Path(filename).stem

    if ext == "pdf":
        locked = protect_pdf(
            file_bytes,
            user_password=user_password,
            owner_password=owner_password,
            allow_print=allow_print,
            allow_modify=allow_modify,
            allow_copy=allow_copy,
            allow_annotate=allow_annotate,
            current_password=current_password,
        )
        return locked, f"{stem}_protected.pdf", "application/pdf"

    pw = user_password or owner_password
    if not pw:
        raise ValueError("Please enter a password to lock this file.")
    out = io.BytesIO()
    with pyzipper.AESZipFile(out, "w", compression=pyzipper.ZIP_DEFLATED, encryption=pyzipper.WZ_AES) as zf:
        zf.setpassword(pw.encode("utf-8"))
        zf.writestr(filename, file_bytes)
    return out.getvalue(), f"{stem}_locked.zip", "application/zip"


def unlock_universal(
    filename: str,
    file_bytes: bytes,
    password: Optional[str] = None,
) -> Tuple[bytes, str, str]:
    """Unlock restricted/encrypted PDF or decrypt an AES-256 / password-protected ZIP."""
    ext = Path(filename).suffix.lower().lstrip(".")
    stem = Path(filename).stem

    if ext == "pdf":
        return unlock_pdf(file_bytes, password=password), f"{stem}_unlocked.pdf", "application/pdf"

    if ext == "zip":
        pw_bytes = password.encode("utf-8") if password else None
        try:
            with pyzipper.AESZipFile(io.BytesIO(file_bytes), "r") as zf:
                if pw_bytes:
                    zf.setpassword(pw_bytes)
                names = zf.namelist()
                if len(names) == 1:
                    inner_name = Path(names[0]).name
                    return zf.read(names[0]), inner_name, "application/octet-stream"
                out_z = io.BytesIO()
                with zipfile.ZipFile(out_z, "w", zipfile.ZIP_DEFLATED) as plain_zf:
                    for n in names:
                        plain_zf.writestr(n, zf.read(n))
                return out_z.getvalue(), f"{stem}_unlocked.zip", "application/zip"
        except RuntimeError as exc:
            raise PermissionError("Incorrect password or invalid encrypted ZIP archive.") from exc

    raise ValueError("Only PDF files and password-protected ZIP archives can be unlocked.")
