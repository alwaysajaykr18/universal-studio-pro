import base64
import csv
import html as html_lib
import io
import json
import zipfile
from typing import Any, Dict, List, Optional, Tuple

import pymupdf as fitz
import markdown as md_lib
import openpyxl
from docx import Document as DocxDocument
from docx.shared import Inches, Pt, RGBColor
from PIL import Image
from pptx import Presentation
from pptx.dml.color import RGBColor as PptxRGBColor
from pptx.util import Inches as PptxInches
from pptx.util import Pt as PptxPt

from pdf_editor import _unlock_to_bytes


def _open_clean_doc(file_bytes: bytes, password: Optional[str] = None) -> fitz.Document:
    clean = _unlock_to_bytes(file_bytes, password=password)
    return fitz.open(stream=clean, filetype="pdf")


def _parse_page_range(pages_str: Optional[str], total_pages: int) -> List[int]:
    if not pages_str or not pages_str.strip() or pages_str.strip().lower() == "all":
        return list(range(total_pages))
    indices: List[int] = []
    for part in pages_str.split(","):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            a_str, b_str = part.split("-", 1)
            a = max(1, int(a_str.strip()))
            b = min(total_pages, int(b_str.strip()))
            if a <= b:
                indices.extend(range(a - 1, b))
        else:
            p = int(part)
            if 1 <= p <= total_pages:
                indices.append(p - 1)
    # preserve order, deduplicate
    seen = set()
    unique = []
    for i in indices:
        if i not in seen:
            seen.add(i)
            unique.append(i)
    return unique


# -------------------- PDF -> IMAGES --------------------
def pdf_to_images(
    file_bytes: bytes,
    fmt: str = "png",
    dpi: int = 150,
    pages: Optional[str] = None,
    password: Optional[str] = None,
) -> Tuple[bytes, str, str]:
    """Convert PDF pages to PNG/JPG/WEBP/SVG. Returns (bytes, filename, media_type)."""
    doc = _open_clean_doc(file_bytes, password=password)
    selected = _parse_page_range(pages, len(doc))
    if not selected:
        raise ValueError("No valid pages selected.")

    fmt = fmt.lower().strip()
    if fmt == "jpeg":
        fmt = "jpg"
    zoom = max(0.3, min(6.0, dpi / 72.0))
    mat = fitz.Matrix(zoom, zoom)

    rendered: List[Tuple[str, bytes]] = []
    for idx in selected:
        page = doc[idx]
        if fmt == "svg":
            svg_bytes = page.get_svg_image(matrix=fitz.Identity).encode("utf-8")
            rendered.append((f"page_{idx + 1}.svg", svg_bytes))
        else:
            pix = page.get_pixmap(matrix=mat, alpha=(fmt in ("png", "webp")))
            if fmt == "png":
                rendered.append((f"page_{idx + 1}.png", pix.tobytes("png")))
            else:
                img = Image.frombytes(
                    "RGBA" if pix.alpha else "RGB",
                    [pix.width, pix.height],
                    pix.samples,
                )
                buf = io.BytesIO()
                if fmt == "jpg":
                    if img.mode == "RGBA":
                        bg = Image.new("RGB", img.size, (255, 255, 255))
                        bg.paste(img, mask=img.split()[3])
                        img = bg
                    img.save(buf, format="JPEG", quality=92, optimize=True)
                    rendered.append((f"page_{idx + 1}.jpg", buf.getvalue()))
                elif fmt == "webp":
                    img.save(buf, format="WEBP", quality=90)
                    rendered.append((f"page_{idx + 1}.webp", buf.getvalue()))
                else:
                    img.save(buf, format="PNG")
                    rendered.append((f"page_{idx + 1}.png", buf.getvalue()))
    doc.close()

    if len(rendered) == 1:
        name, data = rendered[0]
        mime_map = {
            "png": "image/png",
            "jpg": "image/jpeg",
            "webp": "image/webp",
            "svg": "image/svg+xml",
        }
        return data, name, mime_map.get(fmt, "application/octet-stream")

    zip_buf = io.BytesIO()
    with zipfile.ZipFile(zip_buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, data in rendered:
            zf.writestr(name, data)
    return zip_buf.getvalue(), f"pdf_pages_{fmt}.zip", "application/zip"


# -------------------- IMAGES -> PDF --------------------
def images_to_pdf(
    images_data: List[bytes],
    page_size: str = "fit",
    margin: int = 24,
) -> bytes:
    """Combine one or more images into a single PDF."""
    if not images_data:
        raise ValueError("No images provided.")

    page_dims = {
        "a4": (595.28, 841.89),
        "letter": (612.0, 792.0),
        "legal": (612.0, 1008.0),
    }

    doc = fitz.open()
    for raw in images_data:
        img = Image.open(io.BytesIO(raw))
        if img.mode in ("RGBA", "P", "LA"):
            bg = Image.new("RGB", img.size, (255, 255, 255))
            if img.mode == "P":
                img = img.convert("RGBA")
            if "A" in img.getbands():
                bg.paste(img, mask=img.split()[-1])
            else:
                bg.paste(img)
            img = bg
        elif img.mode != "RGB":
            img = img.convert("RGB")

        img_buf = io.BytesIO()
        img.save(img_buf, format="JPEG", quality=92)
        img_bytes = img_buf.getvalue()
        iw, ih = img.size

        if page_size.lower() in page_dims:
            pw, ph = page_dims[page_size.lower()]
            if iw > ih and pw < ph:
                pw, ph = ph, pw
            page = doc.new_page(width=pw, height=ph)
            avail_w = max(10, pw - 2 * margin)
            avail_h = max(10, ph - 2 * margin)
            scale = min(avail_w / iw, avail_h / ih)
            dw, dh = iw * scale, ih * scale
            x0 = (pw - dw) / 2
            y0 = (ph - dh) / 2
            page.insert_image(fitz.Rect(x0, y0, x0 + dw, y0 + dh), stream=img_bytes)
        else:
            # Fit page tightly to image (72pt per 96px or 1:1 pt capped cleanly)
            pw, ph = float(iw), float(ih)
            page = doc.new_page(width=pw, height=ph)
            page.insert_image(fitz.Rect(0, 0, pw, ph), stream=img_bytes)

    out = io.BytesIO()
    doc.save(out, garbage=3, deflate=True)
    doc.close()
    return out.getvalue()


# -------------------- PDF -> DOCX --------------------
def pdf_to_docx(
    file_bytes: bytes,
    mode: str = "structured",
    password: Optional[str] = None,
) -> bytes:
    """
    Convert PDF to DOCX.
    - 'structured': extracts headings, paragraphs, tables, and embedded images into editable Word.
    - 'visual': embeds crisp high-res page snapshots so visual layout stays 100% identical.
    """
    doc = _open_clean_doc(file_bytes, password=password)
    word = DocxDocument()

    if mode == "visual":
        section = word.sections[0]
        section.top_margin = Inches(0.25)
        section.bottom_margin = Inches(0.25)
        section.left_margin = Inches(0.25)
        section.right_margin = Inches(0.25)
        for idx, page in enumerate(doc):
            pix = page.get_pixmap(matrix=fitz.Matrix(2.0, 2.0), alpha=False)
            img_stream = io.BytesIO(pix.tobytes("png"))
            avail_w = 8.0 if page.rect.width <= page.rect.height else 10.0
            word.add_picture(img_stream, width=Inches(min(avail_w, page.rect.width / 72.0)))
            if idx < len(doc) - 1:
                word.add_page_break()
    else:
        for idx, page in enumerate(doc):
            # Extract tables first
            tables = []
            try:
                tf = page.find_tables()
                tables = tf.tables if tf else []
            except Exception:
                tables = []

            table_rects = [fitz.Rect(t.bbox) for t in tables]

            # Extract text blocks outside tables
            text_dict = page.get_text("dict")
            for block in text_dict.get("blocks", []):
                b_rect = fitz.Rect(block.get("bbox", [0, 0, 0, 0]))
                if block.get("type") == 0:
                    # Skip if block sits inside a detected table
                    if any(tr.intersects(b_rect) for tr in table_rects):
                        continue
                    lines_text = []
                    max_size = 0.0
                    is_bold = False
                    for line in block.get("lines", []):
                        lt = "".join(s.get("text", "") for s in line.get("spans", []))
                        if lt.strip():
                            lines_text.append(lt.strip())
                        for s in line.get("spans", []):
                            max_size = max(max_size, float(s.get("size", 11)))
                            if s.get("flags", 0) & 16:
                                is_bold = True
                    para_str = " ".join(lines_text).strip()
                    if not para_str:
                        continue
                    if max_size >= 18:
                        word.add_heading(para_str, level=1)
                    elif max_size >= 14.5:
                        word.add_heading(para_str, level=2)
                    else:
                        p = word.add_paragraph()
                        run = p.add_run(para_str)
                        run.bold = is_bold
                        run.font.size = Pt(max(9, min(14, round(max_size, 1))))
                elif block.get("type") == 1:
                    img_bytes = block.get("image")
                    if img_bytes:
                        try:
                            w_in = max(0.8, min(6.2, b_rect.width / 72.0))
                            word.add_picture(io.BytesIO(img_bytes), width=Inches(w_in))
                        except Exception:
                            pass

            # Render detected tables into Word tables
            for tbl in tables:
                rows_data = tbl.extract()
                if not rows_data:
                    continue
                n_cols = max(len(r) for r in rows_data)
                if n_cols == 0:
                    continue
                w_table = word.add_table(rows=len(rows_data), cols=n_cols)
                w_table.style = "Table Grid"
                for r_i, row in enumerate(rows_data):
                    for c_i in range(n_cols):
                        cell_val = row[c_i] if c_i < len(row) and row[c_i] is not None else ""
                        w_table.cell(r_i, c_i).text = str(cell_val).strip()

            if idx < len(doc) - 1:
                word.add_page_break()

    doc.close()
    out = io.BytesIO()
    word.save(out)
    return out.getvalue()


# -------------------- DOCX -> PDF --------------------
def docx_to_pdf(file_bytes: bytes) -> bytes:
    """Convert DOCX (headings, paragraphs, bold/italic, tables, images) to PDF using fitz.Story."""
    word = DocxDocument(io.BytesIO(file_bytes))
    parts: List[str] = [
        """<!DOCTYPE html><html><head><meta charset="utf-8"><style>
        body { font-family: sans-serif; font-size: 11pt; line-height: 1.5; color: #1e293b; }
        h1 { font-size: 20pt; color: #0f172a; margin: 14pt 0 6pt 0; }
        h2 { font-size: 15pt; color: #1e293b; margin: 12pt 0 5pt 0; }
        h3 { font-size: 12.5pt; color: #334155; margin: 10pt 0 4pt 0; }
        p { margin: 0 0 8pt 0; }
        table { border-collapse: collapse; width: 100%; margin: 10pt 0; }
        td, th { border: 1px solid #cbd5e1; padding: 6pt 8pt; font-size: 9.5pt; text-align: left; }
        th { background-color: #f1f5f9; font-weight: bold; }
        img { max-width: 100%; height: auto; margin: 6pt 0; }
        </style></head><body>"""
    ]

    # Iterate document body elements in order (paragraphs + tables)
    from docx.oxml.table import CT_Tbl
    from docx.oxml.text.paragraph import CT_P
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    archive = {}
    for rel in word.part.rels.values():
        if "image" in rel.target_ref:
            try:
                img_bytes = rel.target_part.blob
                b64 = base64.b64encode(img_bytes).decode("ascii")
                ctype = rel.target_part.content_type or "image/png"
                archive[rel.rId] = f"data:{ctype};base64,{b64}"
            except Exception:
                pass

    for child in word.element.body.iterchildren():
        if isinstance(child, CT_P):
            para = Paragraph(child, word)
            style_name = (para.style.name or "").lower() if para.style else ""
            tag = "p"
            if "heading 1" in style_name or style_name == "title":
                tag = "h1"
            elif "heading 2" in style_name or style_name == "subtitle":
                tag = "h2"
            elif "heading" in style_name:
                tag = "h3"

            run_html = []
            for run in para.runs:
                txt = html_lib.escape(run.text or "")
                if run.bold:
                    txt = f"<strong>{txt}</strong>"
                if run.italic:
                    txt = f"<em>{txt}</em>"
                if run.underline:
                    txt = f"<u>{txt}</u>"
                if txt:
                    run_html.append(txt)

            # Check for inline images inside this paragraph
            xml_str = child.xml
            for r_id, data_uri in archive.items():
                if f'r:embed="{r_id}"' in xml_str or f'r:id="{r_id}"' in xml_str:
                    run_html.append(f'<br/><img src="{data_uri}"/>')

            inner = "".join(run_html) or "&nbsp;"
            parts.append(f"<{tag}>{inner}</{tag}>")

        elif isinstance(child, CT_Tbl):
            tbl = Table(child, word)
            parts.append("<table>")
            for r_idx, row in enumerate(tbl.rows):
                parts.append("<tr>")
                cell_tag = "th" if r_idx == 0 else "td"
                for cell in row.cells:
                    cell_txt = html_lib.escape(cell.text or "").replace("\n", "<br/>")
                    parts.append(f"<{cell_tag}>{cell_txt}</{cell_tag}>")
                parts.append("</tr>")
            parts.append("</table>")

    parts.append("</body></html>")
    return html_to_pdf("".join(parts))


# -------------------- PDF -> PPTX --------------------
def pdf_to_pptx(
    file_bytes: bytes,
    mode: str = "editable",
    dpi: int = 150,
    password: Optional[str] = None,
) -> bytes:
    """
    Convert PDF to PowerPoint (.pptx).
    - 'editable': creates slides matching PDF dimensions with extracted editable text boxes + images.
    - 'image': renders each PDF page as a crisp full-slide image.
    """
    doc = _open_clean_doc(file_bytes, password=password)
    prs = Presentation()
    blank_layout = prs.slide_layouts[6]

    if len(doc) > 0:
        first_rect = doc[0].rect
        # Convert PDF points (72/in) to PowerPoint Inches, bounded reasonably
        w_in = max(5.0, min(20.0, first_rect.width / 72.0))
        h_in = max(3.5, min(20.0, first_rect.height / 72.0))
        prs.slide_width = PptxInches(w_in)
        prs.slide_height = PptxInches(h_in)

    zoom = max(1.0, min(4.0, dpi / 72.0))
    mat = fitz.Matrix(zoom, zoom)

    for page in doc:
        slide = prs.slides.add_slide(blank_layout)
        pw_in = prs.slide_width / 914400.0
        ph_in = prs.slide_height / 914400.0

        if mode == "image":
            pix = page.get_pixmap(matrix=mat, alpha=False)
            slide.shapes.add_picture(
                io.BytesIO(pix.tobytes("png")),
                PptxInches(0),
                PptxInches(0),
                width=prs.slide_width,
                height=prs.slide_height,
            )
        else:
            r = page.rect
            sx = pw_in / max(1.0, r.width)
            sy = ph_in / max(1.0, r.height)
            text_dict = page.get_text("dict")
            for block in text_dict.get("blocks", []):
                bx0, by0, bx1, by1 = block.get("bbox", [0, 0, 100, 30])
                left = PptxInches(max(0, bx0 * sx))
                top = PptxInches(max(0, by0 * sy))
                width = PptxInches(max(0.4, (bx1 - bx0) * sx))
                height = PptxInches(max(0.25, (by1 - by0) * sy))

                if block.get("type") == 1 and block.get("image"):
                    try:
                        slide.shapes.add_picture(
                            io.BytesIO(block["image"]),
                            left,
                            top,
                            width=width,
                            height=height,
                        )
                    except Exception:
                        pass
                elif block.get("type") == 0:
                    tb = slide.shapes.add_textbox(left, top, width, height)
                    tf = tb.text_frame
                    tf.word_wrap = True
                    first_p = True
                    for line in block.get("lines", []):
                        line_txt = "".join(s.get("text", "") for s in line.get("spans", []))
                        if not line_txt.strip():
                            continue
                        p = tf.paragraphs[0] if first_p else tf.add_paragraph()
                        first_p = False
                        run = p.add_run()
                        run.text = line_txt
                        first_span = line["spans"][0] if line.get("spans") else {}
                        sz = float(first_span.get("size", 12))
                        run.font.size = PptxPt(max(7, min(72, round(sz, 1))))
                        c_int = int(first_span.get("color", 0))
                        run.font.color.rgb = PptxRGBColor(
                            (c_int >> 16) & 255,
                            (c_int >> 8) & 255,
                            c_int & 255,
                        )

    doc.close()
    out = io.BytesIO()
    prs.save(out)
    return out.getvalue()


# -------------------- PPTX -> PDF --------------------
def pptx_to_pdf(file_bytes: bytes) -> bytes:
    """Convert PPTX slides (shapes, text, tables, images) into a multi-page PDF."""
    prs = Presentation(io.BytesIO(file_bytes))
    slide_w_pt = (prs.slide_width / 914400.0) * 72.0
    slide_h_pt = (prs.slide_height / 914400.0) * 72.0

    doc = fitz.open()
    for slide in prs.slides:
        page = doc.new_page(width=slide_w_pt, height=slide_h_pt)
        # Optional slide background solid fill
        try:
            bg_fill = slide.background.fill
            if bg_fill.type is not None and hasattr(bg_fill, "fore_color") and bg_fill.fore_color.rgb:
                rgb = bg_fill.fore_color.rgb
                page.draw_rect(
                    page.rect,
                    color=None,
                    fill=(rgb[0] / 255.0, rgb[1] / 255.0, rgb[2] / 255.0),
                )
        except Exception:
            pass

        for shape in slide.shapes:
            x = (shape.left / 914400.0) * 72.0
            y = (shape.top / 914400.0) * 72.0
            w = (shape.width / 914400.0) * 72.0
            h = (shape.height / 914400.0) * 72.0
            rect = fitz.Rect(x, y, x + w, y + h)

            if shape.shape_type == 13:  # PICTURE
                try:
                    page.insert_image(rect, stream=shape.image.blob, keep_proportion=False)
                except Exception:
                    pass
                continue

            if shape.has_table:
                tbl = shape.table
                rows = len(tbl.rows)
                cols = len(tbl.columns)
                if rows > 0 and cols > 0:
                    cw = w / cols
                    ch = h / rows
                    for r_i, row in enumerate(tbl.rows):
                        for c_i, cell in enumerate(row.cells):
                            cr = fitz.Rect(x + c_i * cw, y + r_i * ch, x + (c_i + 1) * cw, y + (r_i + 1) * ch)
                            page.draw_rect(cr, color=(0.75, 0.78, 0.82), fill=(0.97, 0.98, 0.99) if r_i == 0 else None, width=0.6)
                            page.insert_textbox(cr + (3, 2, -3, -2), cell.text or "", fontsize=9.5, color=(0.1, 0.12, 0.18))
                continue

            if shape.has_text_frame:
                lines = []
                avg_size = 14.0
                color = (0.08, 0.1, 0.14)
                for p in shape.text_frame.paragraphs:
                    txt = p.text
                    if txt:
                        lines.append(txt)
                    for run in p.runs:
                        if run.font.size:
                            avg_size = run.font.size.pt
                        try:
                            if run.font.color and run.font.color.rgb:
                                rgb = run.font.color.rgb
                                color = (rgb[0] / 255.0, rgb[1] / 255.0, rgb[2] / 255.0)
                        except Exception:
                            pass
                if lines:
                    page.insert_textbox(
                        rect,
                        "\n".join(lines),
                        fontsize=max(8.0, min(48.0, avg_size)),
                        color=color,
                    )

    out = io.BytesIO()
    doc.save(out, garbage=3, deflate=True)
    doc.close()
    return out.getvalue()


# -------------------- PDF -> XLSX / CSV --------------------
def pdf_to_xlsx(file_bytes: bytes, password: Optional[str] = None) -> bytes:
    """Extract tables (or text rows) from PDF into an Excel workbook."""
    doc = _open_clean_doc(file_bytes, password=password)
    wb = openpyxl.Workbook()
    # remove default sheet after populating
    default_ws = wb.active
    sheet_count = 0

    for idx, page in enumerate(doc):
        tables = []
        try:
            tf = page.find_tables()
            tables = tf.tables if tf else []
        except Exception:
            tables = []

        if tables:
            for t_idx, tbl in enumerate(tables):
                ws = wb.create_sheet(title=f"P{idx + 1}_Table{t_idx + 1}"[:31])
                sheet_count += 1
                for row in tbl.extract():
                    ws.append([("" if c is None else str(c).strip()) for c in row])
        else:
            lines = [ln.strip() for ln in page.get_text("text").splitlines() if ln.strip()]
            if lines:
                ws = wb.create_sheet(title=f"Page_{idx + 1}"[:31])
                sheet_count += 1
                for ln in lines:
                    ws.append([ln])

    if sheet_count > 0:
        wb.remove(default_ws)
    else:
        default_ws.title = "Empty"

    doc.close()
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def pdf_to_csv(file_bytes: bytes, password: Optional[str] = None) -> bytes:
    """Extract tables or lines from PDF into UTF-8 CSV."""
    doc = _open_clean_doc(file_bytes, password=password)
    buf = io.StringIO()
    writer = csv.writer(buf)

    for idx, page in enumerate(doc):
        tables = []
        try:
            tf = page.find_tables()
            tables = tf.tables if tf else []
        except Exception:
            tables = []

        if tables:
            for tbl in tables:
                for row in tbl.extract():
                    writer.writerow([("" if c is None else str(c).strip()) for c in row])
                writer.writerow([])
        else:
            for ln in page.get_text("text").splitlines():
                if ln.strip():
                    writer.writerow([ln.strip()])

    doc.close()
    return buf.getvalue().encode("utf-8")


# -------------------- XLSX / CSV -> PDF --------------------
def xlsx_to_pdf(file_bytes: bytes) -> bytes:
    """Convert Excel (.xlsx) workbook sheets into a cleanly styled PDF."""
    wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
    html_parts = [
        """<!DOCTYPE html><html><head><meta charset="utf-8"><style>
        body { font-family: sans-serif; font-size: 9pt; color: #0f172a; }
        h2 { font-size: 13pt; margin: 12pt 0 6pt 0; color: #1e293b; border-bottom: 1px solid #cbd5e1; padding-bottom: 3pt; }
        table { border-collapse: collapse; width: 100%; margin-bottom: 14pt; }
        th, td { border: 1px solid #cbd5e1; padding: 4pt 6pt; text-align: left; word-wrap: break-word; }
        tr:first-child td { background-color: #f1f5f9; font-weight: bold; }
        </style></head><body>"""
    ]
    for sheetname in wb.sheetnames:
        ws = wb[sheetname]
        html_parts.append(f"<h2>{html_lib.escape(sheetname)}</h2><table>")
        for row in ws.iter_rows(values_only=True):
            if all(v is None for v in row):
                continue
            html_parts.append("<tr>")
            for val in row:
                txt = "" if val is None else html_lib.escape(str(val))
                html_parts.append(f"<td>{txt}</td>")
            html_parts.append("</tr>")
        html_parts.append("</table>")
    html_parts.append("</body></html>")
    return html_to_pdf("".join(html_parts), landscape=True)


def csv_to_pdf(file_bytes: bytes) -> bytes:
    """Convert CSV into a formatted PDF table."""
    text = file_bytes.decode("utf-8", errors="replace")
    reader = csv.reader(io.StringIO(text))
    html_parts = [
        """<!DOCTYPE html><html><head><meta charset="utf-8"><style>
        body { font-family: sans-serif; font-size: 9pt; color: #0f172a; }
        table { border-collapse: collapse; width: 100%; }
        td { border: 1px solid #cbd5e1; padding: 4pt 6pt; text-align: left; }
        tr:first-child td { background-color: #f1f5f9; font-weight: bold; }
        </style></head><body><table>"""
    ]
    for row in reader:
        html_parts.append("<tr>")
        for val in row:
            html_parts.append(f"<td>{html_lib.escape(val)}</td>")
        html_parts.append("</tr>")
    html_parts.append("</table></body></html>")
    return html_to_pdf("".join(html_parts), landscape=True)


# -------------------- PDF -> TXT / MD / HTML / JSON --------------------
def pdf_to_text(file_bytes: bytes, password: Optional[str] = None) -> bytes:
    doc = _open_clean_doc(file_bytes, password=password)
    chunks = []
    for idx, page in enumerate(doc):
        chunks.append(f"--- Page {idx + 1} ---\n{page.get_text('text').strip()}")
    doc.close()
    return "\n\n".join(chunks).encode("utf-8")


def pdf_to_markdown(file_bytes: bytes, password: Optional[str] = None) -> bytes:
    doc = _open_clean_doc(file_bytes, password=password)
    md_lines: List[str] = []
    for idx, page in enumerate(doc):
        md_lines.append(f"## Page {idx + 1}\n")
        d = page.get_text("dict")
        for block in d.get("blocks", []):
            if block.get("type") != 0:
                continue
            for line in block.get("lines", []):
                txt = "".join(s.get("text", "") for s in line.get("spans", [])).strip()
                if not txt:
                    continue
                max_sz = max((float(s.get("size", 11)) for s in line.get("spans", [])), default=11)
                if max_sz >= 18:
                    md_lines.append(f"# {txt}")
                elif max_sz >= 14:
                    md_lines.append(f"### {txt}")
                else:
                    md_lines.append(txt)
            md_lines.append("")
        md_lines.append("---\n")
    doc.close()
    return "\n".join(md_lines).encode("utf-8")


def pdf_to_html(file_bytes: bytes, password: Optional[str] = None) -> bytes:
    doc = _open_clean_doc(file_bytes, password=password)
    pages_html = [
        "<!DOCTYPE html><html><head><meta charset='utf-8'><style>body{background:#f1f5f9;font-family:sans-serif;padding:24px;} .pdf-page{background:#fff;margin:0 auto 24px auto;padding:20px;box-shadow:0 2px 10px rgba(0,0,0,0.08);max-width:900px;overflow:auto;}</style></head><body>"
    ]
    for idx, page in enumerate(doc):
        pages_html.append(f"<div class='pdf-page' data-page='{idx + 1}'>{page.get_text('html')}</div>")
    pages_html.append("</body></html>")
    doc.close()
    return "\n".join(pages_html).encode("utf-8")


def pdf_to_json(file_bytes: bytes, password: Optional[str] = None) -> bytes:
    doc = _open_clean_doc(file_bytes, password=password)
    data = {
        "page_count": len(doc),
        "metadata": doc.metadata,
        "pages": [],
    }
    for idx, page in enumerate(doc):
        data["pages"].append(
            {
                "page": idx + 1,
                "width": page.rect.width,
                "height": page.rect.height,
                "text": page.get_text("text"),
                "blocks": page.get_text("blocks"),
            }
        )
    doc.close()
    return json.dumps(data, indent=2, ensure_ascii=False).encode("utf-8")


# -------------------- HTML / MARKDOWN / TEXT -> PDF --------------------
def html_to_pdf(html_content: str, landscape: bool = False) -> bytes:
    """Render HTML + CSS into a multi-page PDF using PyMuPDF Story."""
    safe_html = html_content.replace("page-break-before: always", "break-before: page").replace(
        "page-break-before:always", "break-before:page"
    )
    mediabox = fitz.paper_rect("a4-l") if landscape else fitz.paper_rect("a4")
    where = mediabox + (36, 36, -36, -36)
    story = fitz.Story(html=safe_html)
    buf = io.BytesIO()
    writer = fitz.DocumentWriter(buf)
    more = 1
    page_count = 0
    while more and page_count < 500:
        dev = writer.begin_page(mediabox)
        more, _ = story.place(where)
        story.draw(dev, None)
        writer.end_page()
        page_count += 1
    writer.close()
    return buf.getvalue()


def markdown_to_pdf(md_text: str) -> bytes:
    rendered = md_lib.markdown(md_text, extensions=["tables", "fenced_code"])
    wrapped = f"""<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    body {{ font-family: sans-serif; font-size: 11pt; line-height: 1.55; color: #0f172a; }}
    h1 {{ font-size: 20pt; border-bottom: 1px solid #e2e8f0; padding-bottom: 4pt; }}
    h2 {{ font-size: 15pt; margin-top: 14pt; }}
    pre, code {{ font-family: monospace; background: #f1f5f9; padding: 2pt 4pt; border-radius: 3pt; }}
    table {{ border-collapse: collapse; width: 100%; margin: 10pt 0; }}
    th, td {{ border: 1px solid #cbd5e1; padding: 5pt 8pt; }}
    th {{ background: #f8fafc; }}
    </style></head><body>{rendered}</body></html>"""
    return html_to_pdf(wrapped)


def text_to_pdf(text_content: str) -> bytes:
    escaped = html_lib.escape(text_content).replace("\n", "<br/>")
    wrapped = f"""<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    body {{ font-family: monospace; font-size: 10.5pt; line-height: 1.45; color: #111827; }}
    </style></head><body><div>{escaped}</div></body></html>"""
    return html_to_pdf(wrapped)



# ==================== UNIVERSAL ANY -> ANY CONVERTER ====================
def _images_to_docx(imgs_bytes: List[bytes]) -> bytes:
    word = DocxDocument()
    for idx, raw in enumerate(imgs_bytes):
        word.add_picture(io.BytesIO(raw), width=Inches(6.2))
        if idx < len(imgs_bytes) - 1:
            word.add_page_break()
    out = io.BytesIO()
    word.save(out)
    return out.getvalue()


def _images_to_pptx(imgs_bytes: List[bytes]) -> bytes:
    prs = Presentation()
    blank = prs.slide_layouts[6]
    for raw in imgs_bytes:
        slide = prs.slides.add_slide(blank)
        slide.shapes.add_picture(io.BytesIO(raw), PptxInches(0.4), PptxInches(0.4), width=PptxInches(9.2))
    out = io.BytesIO()
    prs.save(out)
    return out.getvalue()


def _convert_single_image(
    raw: bytes,
    target_fmt: str,
    dpi: int = 150,
    quality: int = 92,
    width: Optional[int] = None,
    height: Optional[int] = None,
) -> Tuple[bytes, str, str]:
    fmt = target_fmt.lower().strip()
    if fmt == "jpeg":
        fmt = "jpg"
    img = Image.open(io.BytesIO(raw))
    if width and height:
        img = img.resize((max(1, int(width)), max(1, int(height))), Image.Resampling.LANCZOS)
    elif width:
        nh = max(1, int(round(img.height * (int(width) / img.width))))
        img = img.resize((max(1, int(width)), nh), Image.Resampling.LANCZOS)
    elif height:
        nw = max(1, int(round(img.width * (int(height) / img.height))))
        img = img.resize((nw, max(1, int(height))), Image.Resampling.LANCZOS)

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
        elif img.mode != "RGB":
            img = img.convert("RGB")
        img.save(buf, format="JPEG", quality=quality, optimize=True, dpi=(dpi, dpi))
        return buf.getvalue(), "jpg", "image/jpeg"
    if fmt == "webp":
        img.save(buf, format="WEBP", quality=quality, dpi=(dpi, dpi))
        return buf.getvalue(), "webp", "image/webp"
    if fmt == "bmp":
        img.convert("RGB").save(buf, format="BMP", dpi=(dpi, dpi))
        return buf.getvalue(), "bmp", "image/bmp"
    if fmt in ("tif", "tiff"):
        img.save(buf, format="TIFF", compression="tiff_deflate", dpi=(dpi, dpi))
        return buf.getvalue(), "tiff", "image/tiff"
    if fmt == "gif":
        img.save(buf, format="GIF", optimize=True)
        return buf.getvalue(), "gif", "image/gif"
    if fmt == "ico":
        ic = img.copy()
        ic.thumbnail((256, 256), Image.Resampling.LANCZOS)
        ic.save(buf, format="ICO")
        return buf.getvalue(), "ico", "image/x-icon"

    img.save(buf, format="PNG", optimize=True, dpi=(dpi, dpi))
    return buf.getvalue(), "png", "image/png"


def _text_to_docx(text_str: str) -> bytes:
    word = DocxDocument()
    for line in text_str.splitlines():
        word.add_paragraph(line)
    out = io.BytesIO()
    word.save(out)
    return out.getvalue()


def universal_convert(
    files: List[Tuple[str, bytes]],
    target_format: str,
    dpi: int = 150,
    quality: int = 92,
    width: Optional[int] = None,
    height: Optional[int] = None,
    pages: Optional[str] = "all",
    mode: str = "structured",
    page_size: str = "a4",
    margin: int = 24,
    password: Optional[str] = None,
) -> Tuple[bytes, str, str]:
    """Convert any supported source file(s) to any compatible target format."""
    if not files:
        raise ValueError("No input files provided.")
    first_name, first_bytes = files[0]
    stem = first_name.rsplit(".", 1)[0] if "." in first_name else first_name
    src_ext = first_name.rsplit(".", 1)[-1].lower() if "." in first_name else ""
    tgt = target_format.lower().strip()
    if tgt == "jpeg":
        tgt = "jpg"

    img_exts = {"png", "jpg", "jpeg", "webp", "bmp", "tif", "tiff", "gif", "ico"}

    # 1. Source = PDF
    if src_ext == "pdf":
        if tgt == "pdf":
            return _unlock_to_bytes(first_bytes, password=password), f"{stem}.pdf", "application/pdf"
        if tgt in ("png", "jpg", "webp", "svg"):
            data, out_name, mime = pdf_to_images(first_bytes, fmt=tgt, dpi=dpi, pages=pages, password=password)
            out_name = f"{stem}_{out_name}" if not out_name.endswith(".zip") else f"{stem}_images_{tgt}.zip"
            return data, out_name, mime
        if tgt == "docx":
            return pdf_to_docx(first_bytes, mode=mode, password=password), f"{stem}.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        if tgt == "pptx":
            return pdf_to_pptx(first_bytes, mode="image" if mode == "visual" else "editable", dpi=dpi, password=password), f"{stem}.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"
        if tgt == "xlsx":
            return pdf_to_xlsx(first_bytes, password=password), f"{stem}.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        if tgt == "csv":
            return pdf_to_csv(first_bytes, password=password), f"{stem}.csv", "text/csv"
        if tgt == "txt":
            return pdf_to_text(first_bytes, password=password), f"{stem}.txt", "text/plain; charset=utf-8"
        if tgt == "md":
            return pdf_to_markdown(first_bytes, password=password), f"{stem}.md", "text/markdown; charset=utf-8"
        if tgt == "html":
            return pdf_to_html(first_bytes, password=password), f"{stem}.html", "text/html; charset=utf-8"
        if tgt == "json":
            return pdf_to_json(first_bytes, password=password), f"{stem}.json", "application/json"

    # 2. Source = Image(s)
    if src_ext in img_exts:
        raw_imgs = [b for _, b in files]
        if tgt == "pdf":
            return images_to_pdf(raw_imgs, page_size=page_size, margin=margin), f"{stem}.pdf", "application/pdf"
        if tgt == "docx":
            return _images_to_docx(raw_imgs), f"{stem}.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        if tgt == "pptx":
            return _images_to_pptx(raw_imgs), f"{stem}.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"
        if tgt in img_exts:
            if len(files) == 1:
                out_b, ext_out, mime = _convert_single_image(first_bytes, tgt, dpi=dpi, quality=quality, width=width, height=height)
                return out_b, f"{stem}.{ext_out}", mime
            zbuf = io.BytesIO()
            with zipfile.ZipFile(zbuf, "w", zipfile.ZIP_DEFLATED) as zf:
                for fname, fb in files:
                    fst = fname.rsplit(".", 1)[0] if "." in fname else fname
                    ob, eo, _ = _convert_single_image(fb, tgt, dpi=dpi, quality=quality, width=width, height=height)
                    zf.writestr(f"{fst}.{eo}", ob)
            return zbuf.getvalue(), f"{stem}_converted_{tgt}.zip", "application/zip"

    # 3. Source = DOCX
    if src_ext == "docx":
        if tgt == "pdf":
            return docx_to_pdf(first_bytes), f"{stem}.pdf", "application/pdf"
        if tgt in ("png", "jpg", "webp", "svg"):
            pdf_b = docx_to_pdf(first_bytes)
            data, out_name, mime = pdf_to_images(pdf_b, fmt=tgt, dpi=dpi, pages=pages)
            out_name = f"{stem}_{out_name}" if not out_name.endswith(".zip") else f"{stem}_pages_{tgt}.zip"
            return data, out_name, mime
        if tgt == "pptx":
            pdf_b = docx_to_pdf(first_bytes)
            return pdf_to_pptx(pdf_b, mode="editable", dpi=dpi), f"{stem}.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"
        if tgt == "txt":
            doc = DocxDocument(io.BytesIO(first_bytes))
            return "\n".join(p.text for p in doc.paragraphs).encode("utf-8"), f"{stem}.txt", "text/plain; charset=utf-8"
        if tgt == "md":
            doc = DocxDocument(io.BytesIO(first_bytes))
            lines = []
            for p in doc.paragraphs:
                st = (p.style.name or "").lower() if p.style else ""
                if "heading 1" in st:
                    lines.append(f"# {p.text}")
                elif "heading 2" in st:
                    lines.append(f"## {p.text}")
                else:
                    lines.append(p.text)
            return "\n\n".join(lines).encode("utf-8"), f"{stem}.md", "text/markdown; charset=utf-8"
        if tgt == "html":
            pdf_b = docx_to_pdf(first_bytes)
            return pdf_to_html(pdf_b), f"{stem}.html", "text/html; charset=utf-8"
        if tgt == "json":
            doc = DocxDocument(io.BytesIO(first_bytes))
            payload = {"paragraphs": [p.text for p in doc.paragraphs], "tables": [[[c.text for c in r.cells] for r in t.rows] for t in doc.tables]}
            return json.dumps(payload, indent=2, ensure_ascii=False).encode("utf-8"), f"{stem}.json", "application/json"

    # 4. Source = PPTX
    if src_ext in ("pptx", "ppt"):
        if tgt == "pdf":
            return pptx_to_pdf(first_bytes), f"{stem}.pdf", "application/pdf"
        if tgt in ("png", "jpg", "webp", "svg"):
            pdf_b = pptx_to_pdf(first_bytes)
            data, out_name, mime = pdf_to_images(pdf_b, fmt=tgt, dpi=dpi, pages=pages)
            out_name = f"{stem}_{out_name}" if not out_name.endswith(".zip") else f"{stem}_slides_{tgt}.zip"
            return data, out_name, mime
        if tgt == "docx":
            pdf_b = pptx_to_pdf(first_bytes)
            return pdf_to_docx(pdf_b, mode=mode), f"{stem}.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        if tgt == "txt":
            prs = Presentation(io.BytesIO(first_bytes))
            out_txt = []
            for i, sl in enumerate(prs.slides, 1):
                out_txt.append(f"--- Slide {i} ---")
                for sh in sl.shapes:
                    if sh.has_text_frame and sh.text_frame.text.strip():
                        out_txt.append(sh.text_frame.text.strip())
            return "\n\n".join(out_txt).encode("utf-8"), f"{stem}.txt", "text/plain; charset=utf-8"
        if tgt == "html":
            return pdf_to_html(pptx_to_pdf(first_bytes)), f"{stem}.html", "text/html; charset=utf-8"
        if tgt == "json":
            prs = Presentation(io.BytesIO(first_bytes))
            slides_json = []
            for i, sl in enumerate(prs.slides, 1):
                slides_json.append({"slide": i, "texts": [sh.text_frame.text for sh in sl.shapes if sh.has_text_frame]})
            return json.dumps({"slides": slides_json}, indent=2, ensure_ascii=False).encode("utf-8"), f"{stem}.json", "application/json"

    # 5. Source = XLSX / CSV
    if src_ext in ("xlsx", "csv"):
        if tgt == "pdf":
            pdf_b = xlsx_to_pdf(first_bytes) if src_ext == "xlsx" else csv_to_pdf(first_bytes)
            return pdf_b, f"{stem}.pdf", "application/pdf"
        if tgt in ("png", "jpg", "webp"):
            pdf_b = xlsx_to_pdf(first_bytes) if src_ext == "xlsx" else csv_to_pdf(first_bytes)
            data, out_name, mime = pdf_to_images(pdf_b, fmt=tgt, dpi=dpi, pages=pages)
            out_name = f"{stem}_{out_name}" if not out_name.endswith(".zip") else f"{stem}_sheets_{tgt}.zip"
            return data, out_name, mime
        if tgt == "csv" and src_ext == "xlsx":
            wb = openpyxl.load_workbook(io.BytesIO(first_bytes), data_only=True)
            ws = wb.active
            sbuf = io.StringIO()
            w = csv.writer(sbuf)
            for row in ws.iter_rows(values_only=True):
                w.writerow(["" if v is None else str(v) for v in row])
            return sbuf.getvalue().encode("utf-8"), f"{stem}.csv", "text/csv"
        if tgt == "xlsx" and src_ext == "csv":
            wb = openpyxl.Workbook()
            ws = wb.active
            reader = csv.reader(io.StringIO(first_bytes.decode("utf-8", errors="replace")))
            for row in reader:
                ws.append(row)
            obuf = io.BytesIO()
            wb.save(obuf)
            return obuf.getvalue(), f"{stem}.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        if tgt == "json":
            if src_ext == "csv":
                rows = list(csv.reader(io.StringIO(first_bytes.decode("utf-8", errors="replace"))))
                return json.dumps(rows, indent=2, ensure_ascii=False).encode("utf-8"), f"{stem}.json", "application/json"
            wb = openpyxl.load_workbook(io.BytesIO(first_bytes), data_only=True)
            out_d = {name: [["" if c is None else str(c) for c in r] for r in wb[name].iter_rows(values_only=True)] for name in wb.sheetnames}
            return json.dumps(out_d, indent=2, ensure_ascii=False).encode("utf-8"), f"{stem}.json", "application/json"

    # 6. Source = HTML / MD / TXT / JSON
    if src_ext in ("html", "htm", "md", "markdown", "txt", "text", "json", "xml", "log"):
        raw_txt = first_bytes.decode("utf-8", errors="replace")
        if tgt == "pdf":
            if src_ext in ("html", "htm"):
                return html_to_pdf(raw_txt), f"{stem}.pdf", "application/pdf"
            if src_ext in ("md", "markdown"):
                return markdown_to_pdf(raw_txt), f"{stem}.pdf", "application/pdf"
            return text_to_pdf(raw_txt), f"{stem}.pdf", "application/pdf"
        if tgt == "docx":
            return _text_to_docx(raw_txt), f"{stem}.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        if tgt == "html":
            if src_ext in ("md", "markdown"):
                h = f"<!DOCTYPE html><html><meta charset='utf-8'><body>{md_lib.markdown(raw_txt, extensions=['tables', 'fenced_code'])}</body></html>"
                return h.encode("utf-8"), f"{stem}.html", "text/html; charset=utf-8"
            return f"<!DOCTYPE html><html><meta charset='utf-8'><body><pre>{html_lib.escape(raw_txt)}</pre></body></html>".encode("utf-8"), f"{stem}.html", "text/html; charset=utf-8"
        if tgt == "txt":
            return raw_txt.encode("utf-8"), f"{stem}.txt", "text/plain; charset=utf-8"
        if tgt in ("png", "jpg", "webp"):
            pdf_b = html_to_pdf(raw_txt) if src_ext in ("html", "htm") else (markdown_to_pdf(raw_txt) if src_ext in ("md", "markdown") else text_to_pdf(raw_txt))
            data, out_name, mime = pdf_to_images(pdf_b, fmt=tgt, dpi=dpi, pages=pages)
            out_name = f"{stem}_{out_name}" if not out_name.endswith(".zip") else f"{stem}_pages_{tgt}.zip"
            return data, out_name, mime

    raise ValueError(f"Conversion from .{src_ext or 'unknown'} to .{tgt} is not supported.")
