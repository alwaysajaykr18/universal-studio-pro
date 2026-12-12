import base64
import io
import json
from typing import Any, Dict, List, Optional, Tuple

import pymupdf as fitz
import pikepdf


def _open_fitz_doc(file_bytes: bytes, password: Optional[str] = None) -> fitz.Document:
    """Open a PDF with PyMuPDF, authenticating if needed."""
    doc = fitz.open(stream=file_bytes, filetype="pdf")
    if doc.needs_pass:
        if not password or not doc.authenticate(password):
            raise PermissionError("PDF requires a valid password to open.")
    return doc


def _unlock_to_bytes(file_bytes: bytes, password: Optional[str] = None) -> bytes:
    """
    Remove owner/permission restrictions (and decrypt if user password is provided)
    returning an unrestricted PDF byte stream.
    """
    try:
        open_kwargs: Dict[str, Any] = {}
        if password:
            open_kwargs["password"] = password
        with pikepdf.open(io.BytesIO(file_bytes), **open_kwargs) as pdf:
            out = io.BytesIO()
            pdf.save(out)
            return out.getvalue()
    except pikepdf.PasswordError as exc:
        raise PermissionError("Incorrect or missing PDF password.") from exc


def inspect_pdf(file_bytes: bytes, password: Optional[str] = None) -> Dict[str, Any]:
    """Inspect encryption, permissions, metadata, page dimensions, and editable text blocks."""
    raw_doc = fitz.open(stream=file_bytes, filetype="pdf")
    is_encrypted = bool(raw_doc.is_encrypted)
    needs_password = bool(raw_doc.needs_pass)

    if needs_password:
        if not password or not raw_doc.authenticate(password):
            return {
                "is_encrypted": True,
                "needs_password": True,
                "locked": True,
                "is_restricted": True,
                "page_count": 0,
                "permissions": {
                    "print": False,
                    "modify": False,
                    "copy": False,
                    "annotate": False,
                    "form": False,
                    "assemble": False,
                },
                "metadata": {},
                "pages": [],
            }

    perms_int = raw_doc.permissions
    permissions = {
        "print": bool(perms_int & fitz.PDF_PERM_PRINT),
        "modify": bool(perms_int & fitz.PDF_PERM_MODIFY),
        "copy": bool(perms_int & fitz.PDF_PERM_COPY),
        "annotate": bool(perms_int & fitz.PDF_PERM_ANNOTATE),
        "form": bool(perms_int & fitz.PDF_PERM_FORM),
        "assemble": bool(perms_int & fitz.PDF_PERM_ASSEMBLE),
    }
    is_restricted = is_encrypted or not all(permissions.values())

    pages_info: List[Dict[str, Any]] = []
    for idx in range(len(raw_doc)):
        page = raw_doc[idx]
        rect = page.rect
        text_dict = page.get_text("dict", flags=fitz.TEXTFLAGS_TEXT)
        spans_list: List[Dict[str, Any]] = []
        for block in text_dict.get("blocks", []):
            if block.get("type") != 0:
                continue
            for line in block.get("lines", []):
                line_text = "".join(s.get("text", "") for s in line.get("spans", []))
                if not line_text.strip():
                    continue
                first_span = line["spans"][0] if line.get("spans") else {}
                color_int = first_span.get("color", 0)
                hex_color = f"#{color_int:06x}"
                bbox = line.get("bbox", [0, 0, 0, 0])
                spans_list.append(
                    {
                        "text": line_text,
                        "bbox": [round(float(v), 2) for v in bbox],
                        "size": round(float(first_span.get("size", 11)), 2),
                        "font": first_span.get("font", "Helvetica"),
                        "color": hex_color,
                    }
                )

        pages_info.append(
            {
                "index": idx,
                "width": round(float(rect.width), 2),
                "height": round(float(rect.height), 2),
                "rotation": int(page.rotation),
                "text_lines": spans_list,
            }
        )

    meta = raw_doc.metadata or {}
    return {
        "is_encrypted": is_encrypted,
        "needs_password": needs_password,
        "locked": False,
        "is_restricted": is_restricted,
        "size_bytes": len(file_bytes),
        "page_count": len(raw_doc),
        "permissions": permissions,
        "metadata": {
            "title": meta.get("title", "") or "",
            "author": meta.get("author", "") or "",
            "subject": meta.get("subject", "") or "",
            "keywords": meta.get("keywords", "") or "",
            "creator": meta.get("creator", "") or "",
            "producer": meta.get("producer", "") or "",
        },
        "pages": pages_info,
    }


def unlock_pdf(file_bytes: bytes, password: Optional[str] = None) -> bytes:
    """Unlock permission-restricted or password-known PDF into a clean editable PDF."""
    return _unlock_to_bytes(file_bytes, password=password)


def protect_pdf(
    file_bytes: bytes,
    user_password: str = "",
    owner_password: str = "",
    allow_print: bool = True,
    allow_modify: bool = False,
    allow_copy: bool = False,
    allow_annotate: bool = False,
    current_password: Optional[str] = None,
) -> bytes:
    """Encrypt a PDF with user/owner passwords and granular permissions."""
    open_kwargs: Dict[str, Any] = {}
    if current_password:
        open_kwargs["password"] = current_password

    if not owner_password and not user_password:
        raise ValueError("Provide at least a User Password or an Owner Password.")

    effective_owner = owner_password or user_password

    try:
        with pikepdf.open(io.BytesIO(file_bytes), **open_kwargs) as pdf:
            perms = pikepdf.Permissions(
                accessibility=True,
                extract=allow_copy,
                modify_annotation=allow_annotate,
                modify_assembly=allow_modify,
                modify_form=allow_modify or allow_annotate,
                modify_other=allow_modify,
                print_highres=allow_print,
                print_lowres=allow_print,
            )
            encryption = pikepdf.Encryption(
                user=user_password,
                owner=effective_owner,
                R=6,  # AES-256
                allow=perms,
            )
            out = io.BytesIO()
            pdf.save(out, encryption=encryption)
            return out.getvalue()
    except pikepdf.PasswordError as exc:
        raise PermissionError("Invalid current password for this PDF.") from exc


def _hex_to_rgb(hex_str: str) -> Tuple[float, float, float]:
    s = (hex_str or "#000000").lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) != 6:
        return (0.0, 0.0, 0.0)
    r = int(s[0:2], 16) / 255.0
    g = int(s[2:4], 16) / 255.0
    b = int(s[4:6], 16) / 255.0
    return (r, g, b)


def _resolve_fontname(family: str, bold: bool = False, italic: bool = False) -> str:
    fam = (family or "helv").lower()
    if fam in ("times", "times-roman", "serif"):
        if bold and italic:
            return "tibi"
        if bold:
            return "tibo"
        if italic:
            return "tiit"
        return "tiro"
    if fam in ("cour", "courier", "mono", "monospace"):
        if bold and italic:
            return "cobi"
        if bold:
            return "cobo"
        if italic:
            return "coit"
        return "cour"
    # Default Helvetica / sans-serif
    if bold and italic:
        return "hebi"
    if bold:
        return "hebo"
    if italic:
        return "heit"
    return "helv"


def apply_edits(
    file_bytes: bytes,
    operations: List[Dict[str, Any]],
    password: Optional[str] = None,
    page_actions: Optional[List[Dict[str, Any]]] = None,
    watermark: Optional[Dict[str, Any]] = None,
    page_numbers: Optional[Dict[str, Any]] = None,
    metadata: Optional[Dict[str, Any]] = None,
) -> bytes:
    """
    Apply full editing operations (text edits, whiteouts, drawings, shapes, highlights,
    redactions, images, watermarks, page reordering/rotation/deletion, page numbers, metadata)
    and automatically strip owner restrictions so the result is always editable.
    """
    clean_bytes = _unlock_to_bytes(file_bytes, password=password)
    doc = fitz.open(stream=clean_bytes, filetype="pdf")

    # 1. Apply page-level structural actions if provided
    # page_actions: list of { source_index: int (-1 for blank), rotation_delta: int }
    if page_actions is not None and len(page_actions) > 0:
        new_doc = fitz.open()
        for act in page_actions:
            src_idx = int(act.get("source_index", 0))
            rot_delta = int(act.get("rotation_delta", 0))
            if src_idx < 0:
                w = float(act.get("width", 595))
                h = float(act.get("height", 842))
                new_doc.new_page(width=w, height=h)
            elif 0 <= src_idx < len(doc):
                new_doc.insert_pdf(doc, from_page=src_idx, to_page=src_idx)
                if rot_delta:
                    p = new_doc[-1]
                    p.set_rotation((p.rotation + rot_delta) % 360)
        doc.close()
        doc = new_doc

    # 2. Apply visual/content operations per page
    for op in operations:
        op_type = op.get("type")
        page_idx = int(op.get("page", 0))
        if page_idx < 0 or page_idx >= len(doc):
            continue
        page = doc[page_idx]

        if op_type == "replace_text":
            bbox = op.get("bbox", [0, 0, 100, 20])
            rect = fitz.Rect(bbox)
            bg_rgb = _hex_to_rgb(op.get("bgColor", "#ffffff"))
            # Cover existing text cleanly
            page.draw_rect(rect, color=bg_rgb, fill=bg_rgb, width=0)
            new_text = op.get("text", "")
            if new_text:
                fontname = _resolve_fontname(
                    op.get("fontFamily", "helv"),
                    bool(op.get("bold", False)),
                    bool(op.get("italic", False)),
                )
                fontsize = float(op.get("fontSize", 12))
                color = _hex_to_rgb(op.get("color", "#000000"))
                # Place text near top-left + baseline offset
                baseline_y = rect.y0 + fontsize * 0.88
                if baseline_y > rect.y1:
                    baseline_y = rect.y1 - 1
                page.insert_text(
                    fitz.Point(rect.x0, baseline_y),
                    new_text,
                    fontname=fontname,
                    fontsize=fontsize,
                    color=color,
                )

        elif op_type == "text":
            x = float(op.get("x", 50))
            y = float(op.get("y", 50))
            text = op.get("text", "")
            if not text:
                continue
            fontsize = float(op.get("fontSize", 16))
            color = _hex_to_rgb(op.get("color", "#111827"))
            fontname = _resolve_fontname(
                op.get("fontFamily", "helv"),
                bool(op.get("bold", False)),
                bool(op.get("italic", False)),
            )
            bg_fill = op.get("bgColor")
            lines = text.splitlines() or [text]
            if bg_fill:
                max_w = max(len(ln) for ln in lines) * fontsize * 0.58 + 8
                total_h = len(lines) * fontsize * 1.25 + 6
                page.draw_rect(
                    fitz.Rect(x - 3, y - 2, x + max_w, y + total_h),
                    color=None,
                    fill=_hex_to_rgb(bg_fill),
                )
            for li, line in enumerate(lines):
                page.insert_text(
                    fitz.Point(x, y + fontsize + li * fontsize * 1.25),
                    line,
                    fontname=fontname,
                    fontsize=fontsize,
                    color=color,
                )

        elif op_type in ("rect", "highlight", "redact", "whiteout"):
            x = float(op.get("x", 0))
            y = float(op.get("y", 0))
            w = float(op.get("width", 100))
            h = float(op.get("height", 40))
            rect = fitz.Rect(x, y, x + w, y + h)
            if op_type == "highlight":
                fill = _hex_to_rgb(op.get("color", "#facc15"))
                page.draw_rect(rect, color=None, fill=fill, fill_opacity=float(op.get("opacity", 0.35)))
            elif op_type == "redact":
                page.add_redact_annot(rect, fill=(0, 0, 0))
                page.apply_redactions()
            elif op_type == "whiteout":
                page.draw_rect(rect, color=(1, 1, 1), fill=(1, 1, 1), width=0)
            else:
                stroke = _hex_to_rgb(op.get("color", "#2563eb"))
                fill_hex = op.get("fillColor")
                fill = _hex_to_rgb(fill_hex) if fill_hex else None
                page.draw_rect(
                    rect,
                    color=stroke,
                    fill=fill,
                    width=float(op.get("strokeWidth", 2)),
                    fill_opacity=float(op.get("opacity", 1.0)) if fill else 1.0,
                )

        elif op_type == "circle":
            x = float(op.get("x", 0))
            y = float(op.get("y", 0))
            w = float(op.get("width", 80))
            h = float(op.get("height", 80))
            rect = fitz.Rect(x, y, x + w, y + h)
            stroke = _hex_to_rgb(op.get("color", "#2563eb"))
            fill_hex = op.get("fillColor")
            fill = _hex_to_rgb(fill_hex) if fill_hex else None
            page.draw_oval(rect, color=stroke, fill=fill, width=float(op.get("strokeWidth", 2)))

        elif op_type == "line":
            x1 = float(op.get("x1", 0))
            y1 = float(op.get("y1", 0))
            x2 = float(op.get("x2", 100))
            y2 = float(op.get("y2", 100))
            stroke = _hex_to_rgb(op.get("color", "#dc2626"))
            page.draw_line(
                fitz.Point(x1, y1),
                fitz.Point(x2, y2),
                color=stroke,
                width=float(op.get("strokeWidth", 2.5)),
            )

        elif op_type == "draw":
            points = op.get("points", [])
            if len(points) >= 2:
                color = _hex_to_rgb(op.get("color", "#111827"))
                width = float(op.get("strokeWidth", 2.5))
                shape = page.new_shape()
                pts = [fitz.Point(float(p[0]), float(p[1])) for p in points]
                shape.draw_polyline(pts)
                shape.finish(color=color, width=width, lineCap=1, lineJoin=1)
                shape.commit()

        elif op_type == "image":
            data_url = op.get("dataUrl", "")
            if "," in data_url:
                data_url = data_url.split(",", 1)[1]
            if not data_url:
                continue
            img_bytes = base64.b64decode(data_url)
            x = float(op.get("x", 50))
            y = float(op.get("y", 50))
            w = float(op.get("width", 140))
            h = float(op.get("height", 80))
            rect = fitz.Rect(x, y, x + w, y + h)
            page.insert_image(rect, stream=img_bytes, keep_proportion=False)

    # 3. Optional watermark across all pages
    if watermark and watermark.get("text"):
        wm_text = watermark["text"]
        wm_color = _hex_to_rgb(watermark.get("color", "#64748b"))
        wm_size = float(watermark.get("fontSize", 44))
        wm_opacity = float(watermark.get("opacity", 0.22))
        for page in doc:
            r = page.rect
            cx, cy = r.width / 2, r.height / 2
            # Insert rotated text using morph around center
            p = fitz.Point(cx - len(wm_text) * wm_size * 0.25, cy)
            tw = fitz.TextWriter(page.rect, opacity=wm_opacity, color=wm_color)
            tw.append(p, wm_text, fontsize=wm_size)
            tw.write_text(page, morph=(fitz.Point(cx, cy), fitz.Matrix(35)))

    # 4. Optional page numbers
    if page_numbers and page_numbers.get("enabled"):
        pos = page_numbers.get("position", "bottom-center")
        fmt = page_numbers.get("format", "Page {n} of {total}")
        total = len(doc)
        for idx, page in enumerate(doc):
            label = fmt.replace("{n}", str(idx + 1)).replace("{total}", str(total))
            r = page.rect
            y = r.height - 20 if "bottom" in pos else 24
            if "left" in pos:
                x = 36
            elif "right" in pos:
                x = max(36, r.width - 36 - len(label) * 5.5)
            else:
                x = max(20, (r.width - len(label) * 5.5) / 2)
            page.insert_text(fitz.Point(x, y), label, fontname="helv", fontsize=10, color=(0.3, 0.3, 0.35))

    # 5. Optional metadata update
    if metadata:
        current = doc.metadata or {}
        for k in ("title", "author", "subject", "keywords", "creator"):
            if k in metadata and metadata[k] is not None:
                current[k] = str(metadata[k])
        doc.set_metadata(current)

    out = io.BytesIO()
    doc.save(out, garbage=3, deflate=True)
    doc.close()
    return out.getvalue()
