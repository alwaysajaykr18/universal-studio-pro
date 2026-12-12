import base64
import csv
import io
from typing import Any, Dict, List, Optional, Tuple

import openpyxl
import pymupdf as fitz
from docx import Document as DocxDocument
from docx.shared import Pt, RGBColor
from pptx import Presentation
from pptx.dml.color import RGBColor as PptxRGBColor
from pptx.util import Inches as PptxInches
from pptx.util import Pt as PptxPt

from converters import csv_to_pdf, docx_to_pdf, pptx_to_pdf, xlsx_to_pdf


def _hex_to_rgb(hex_str: str) -> Tuple[int, int, int]:
    s = (hex_str or "#000000").lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) != 6:
        return (0, 0, 0)
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))


# ==================== WORD (.DOCX) EDITOR ====================
def inspect_docx(file_bytes: bytes, filename: str = "document.docx") -> Dict[str, Any]:
    doc = DocxDocument(io.BytesIO(file_bytes))
    paragraphs = []
    for idx, p in enumerate(doc.paragraphs):
        first_run = p.runs[0] if p.runs else None
        color_hex = "#111827"
        font_sz = None
        if first_run:
            if first_run.font.size:
                font_sz = round(first_run.font.size.pt, 1)
            try:
                if first_run.font.color and first_run.font.color.rgb:
                    rgb = first_run.font.color.rgb
                    color_hex = f"#{rgb[0]:02x}{rgb[1]:02x}{rgb[2]:02x}"
            except Exception:
                pass
        paragraphs.append(
            {
                "index": idx,
                "text": p.text,
                "style": p.style.name if p.style else "Normal",
                "bold": bool(first_run.bold) if first_run else False,
                "italic": bool(first_run.italic) if first_run else False,
                "font_size": font_sz,
                "color": color_hex,
            }
        )

    tables = []
    for t_idx, tbl in enumerate(doc.tables):
        rows = [[cell.text for cell in row.cells] for row in tbl.rows]
        tables.append({"index": t_idx, "rows": rows})

    cp = doc.core_properties
    return {
        "filename": filename,
        "size_bytes": len(file_bytes),
        "paragraph_count": len(paragraphs),
        "table_count": len(tables),
        "paragraphs": paragraphs,
        "tables": tables,
        "metadata": {
            "title": cp.title or "",
            "author": cp.author or "",
            "subject": cp.subject or "",
        },
    }


def edit_docx(file_bytes: bytes, edits: Dict[str, Any]) -> Tuple[bytes, str, str]:
    doc = DocxDocument(io.BytesIO(file_bytes))

    # 1. Update existing paragraphs
    para_updates = edits.get("paragraphs") or []
    for upd in para_updates:
        idx = int(upd.get("index", -1))
        if 0 <= idx < len(doc.paragraphs):
            p = doc.paragraphs[idx]
            new_text = upd.get("text", "")
            if upd.get("deleted"):
                p.text = ""
                continue
            if p.text != new_text or upd.get("style_changed"):
                p.text = new_text
            if upd.get("style"):
                try:
                    p.style = upd["style"]
                except Exception:
                    pass
            if p.runs:
                r = p.runs[0]
                if "bold" in upd:
                    r.bold = bool(upd["bold"])
                if "italic" in upd:
                    r.italic = bool(upd["italic"])
                if upd.get("font_size"):
                    r.font.size = Pt(float(upd["font_size"]))
                if upd.get("color"):
                    r.font.color.rgb = RGBColor(*_hex_to_rgb(upd["color"]))

    # 2. Add new paragraphs
    for add_p in edits.get("add_paragraphs") or []:
        txt = (add_p.get("text") or "").strip()
        if not txt:
            continue
        style = add_p.get("style", "Normal")
        if style.startswith("Heading "):
            lvl = int(style.split()[-1]) if style.split()[-1].isdigit() else 1
            p = doc.add_heading(txt, level=max(1, min(4, lvl)))
        else:
            p = doc.add_paragraph(txt)
        if p.runs:
            r = p.runs[0]
            if add_p.get("bold"):
                r.bold = True
            if add_p.get("italic"):
                r.italic = True
            if add_p.get("font_size"):
                r.font.size = Pt(float(add_p["font_size"]))
            if add_p.get("color"):
                r.font.color.rgb = RGBColor(*_hex_to_rgb(add_p["color"]))

    # 3. Update table cells
    for tbl_upd in edits.get("tables") or []:
        t_idx = int(tbl_upd.get("index", -1))
        rows_data = tbl_upd.get("rows") or []
        if 0 <= t_idx < len(doc.tables):
            tbl = doc.tables[t_idx]
            for r_i, row_vals in enumerate(rows_data):
                if r_i < len(tbl.rows):
                    for c_i, val in enumerate(row_vals):
                        if c_i < len(tbl.rows[r_i].cells):
                            tbl.rows[r_i].cells[c_i].text = str(val)

    # 4. Global Find & Replace
    find_str = edits.get("find_text") or ""
    replace_str = edits.get("replace_text") or ""
    if find_str:
        for p in doc.paragraphs:
            if find_str in p.text:
                p.text = p.text.replace(find_str, replace_str)
        for tbl in doc.tables:
            for row in tbl.rows:
                for cell in row.cells:
                    if find_str in cell.text:
                        cell.text = cell.text.replace(find_str, replace_str)

    # 5. Metadata
    meta = edits.get("metadata") or {}
    if "title" in meta:
        doc.core_properties.title = str(meta["title"])
    if "author" in meta:
        doc.core_properties.author = str(meta["author"])
    if "subject" in meta:
        doc.core_properties.subject = str(meta["subject"])

    out = io.BytesIO()
    doc.save(out)
    docx_bytes = out.getvalue()

    out_fmt = (edits.get("output_format") or "docx").lower()
    if out_fmt == "pdf":
        return docx_to_pdf(docx_bytes), "pdf", "application/pdf"
    return (
        docx_bytes,
        "docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )


# ==================== POWERPOINT (.PPTX) EDITOR ====================
def inspect_pptx(file_bytes: bytes, filename: str = "presentation.pptx") -> Dict[str, Any]:
    prs = Presentation(io.BytesIO(file_bytes))
    # Render visual slide thumbnails using pptx_to_pdf + PyMuPDF
    slide_previews: List[str] = []
    try:
        pdf_bytes = pptx_to_pdf(file_bytes)
        pdf_doc = fitz.open(stream=pdf_bytes, filetype="pdf")
        for page in pdf_doc:
            pix = page.get_pixmap(matrix=fitz.Matrix(1.4, 1.4), alpha=False)
            b64 = base64.b64encode(pix.tobytes("png")).decode("ascii")
            slide_previews.append(f"data:image/png;base64,{b64}")
        pdf_doc.close()
    except Exception:
        slide_previews = []

    slides_info = []
    for s_idx, slide in enumerate(prs.slides):
        shapes_info = []
        for sh_idx, shape in enumerate(slide.shapes):
            if shape.has_text_frame:
                font_sz = 16.0
                color_hex = "#0f172a"
                for p in shape.text_frame.paragraphs:
                    for r in p.runs:
                        if r.font.size:
                            font_sz = round(r.font.size.pt, 1)
                        try:
                            if r.font.color and r.font.color.rgb:
                                rgb = r.font.color.rgb
                                color_hex = f"#{rgb[0]:02x}{rgb[1]:02x}{rgb[2]:02x}"
                        except Exception:
                            pass
                        break
                shapes_info.append(
                    {
                        "shape_index": sh_idx,
                        "name": shape.name,
                        "text": shape.text_frame.text,
                        "font_size": font_sz,
                        "color": color_hex,
                    }
                )
        bg_hex = ""
        try:
            bg_fill = slide.background.fill
            if bg_fill.type is not None and bg_fill.fore_color and bg_fill.fore_color.rgb:
                rgb = bg_fill.fore_color.rgb
                bg_hex = f"#{rgb[0]:02x}{rgb[1]:02x}{rgb[2]:02x}"
        except Exception:
            pass

        slides_info.append(
            {
                "index": s_idx,
                "preview": slide_previews[s_idx] if s_idx < len(slide_previews) else None,
                "bg_color": bg_hex,
                "shapes": shapes_info,
            }
        )

    return {
        "filename": filename,
        "size_bytes": len(file_bytes),
        "slide_count": len(slides_info),
        "slides": slides_info,
    }


def edit_pptx(file_bytes: bytes, edits: Dict[str, Any]) -> Tuple[bytes, str, str]:
    prs = Presentation(io.BytesIO(file_bytes))

    # 1. Update slides (text boxes + background color + add text boxes)
    for s_upd in edits.get("slides") or []:
        s_idx = int(s_upd.get("index", -1))
        if not (0 <= s_idx < len(prs.slides)):
            continue
        slide = prs.slides[s_idx]

        # Background solid color update
        if s_upd.get("bg_color"):
            bg_fill = slide.background.fill
            bg_fill.solid()
            bg_fill.fore_color.rgb = PptxRGBColor(*_hex_to_rgb(s_upd["bg_color"]))

        # Shape text updates
        for sh_upd in s_upd.get("shapes") or []:
            sh_idx = int(sh_upd.get("shape_index", -1))
            if 0 <= sh_idx < len(slide.shapes):
                shape = slide.shapes[sh_idx]
                if shape.has_text_frame:
                    new_txt = sh_upd.get("text", "")
                    if shape.text_frame.text != new_txt or sh_upd.get("color") or sh_upd.get("font_size"):
                        tf = shape.text_frame
                        tf.clear()
                        lines = new_txt.splitlines() or [""]
                        for l_i, line in enumerate(lines):
                            p = tf.paragraphs[0] if l_i == 0 else tf.add_paragraph()
                            run = p.add_run()
                            run.text = line
                            if sh_upd.get("font_size"):
                                run.font.size = PptxPt(float(sh_upd["font_size"]))
                            if sh_upd.get("color"):
                                run.font.color.rgb = PptxRGBColor(*_hex_to_rgb(sh_upd["color"]))

        # Add new text box on this slide
        for add_tb in s_upd.get("add_textboxes") or []:
            txt = (add_tb.get("text") or "").strip()
            if not txt:
                continue
            tb = slide.shapes.add_textbox(
                PptxInches(float(add_tb.get("left", 0.8))),
                PptxInches(float(add_tb.get("top", 0.8))),
                PptxInches(float(add_tb.get("width", 6.0))),
                PptxInches(float(add_tb.get("height", 1.2))),
            )
            tf = tb.text_frame
            tf.word_wrap = True
            run = tf.paragraphs[0].add_run()
            run.text = txt
            run.font.size = PptxPt(float(add_tb.get("font_size", 20)))
            if add_tb.get("color"):
                run.font.color.rgb = PptxRGBColor(*_hex_to_rgb(add_tb["color"]))

    # 2. Global Find & Replace
    find_str = edits.get("find_text") or ""
    replace_str = edits.get("replace_text") or ""
    if find_str:
        for slide in prs.slides:
            for shape in slide.shapes:
                if shape.has_text_frame and find_str in shape.text_frame.text:
                    for p in shape.text_frame.paragraphs:
                        for r in p.runs:
                            if find_str in r.text:
                                r.text = r.text.replace(find_str, replace_str)

    # 3. Add new slides
    blank_layout = prs.slide_layouts[6] if len(prs.slide_layouts) > 6 else prs.slide_layouts[0]
    for new_s in edits.get("add_slides") or []:
        sl = prs.slides.add_slide(blank_layout)
        if new_s.get("bg_color"):
            sl.background.fill.solid()
            sl.background.fill.fore_color.rgb = PptxRGBColor(*_hex_to_rgb(new_s["bg_color"]))
        if new_s.get("title"):
            tb = sl.shapes.add_textbox(PptxInches(0.8), PptxInches(0.7), PptxInches(8.0), PptxInches(1.2))
            r = tb.text_frame.paragraphs[0].add_run()
            r.text = new_s["title"]
            r.font.size = PptxPt(28)
        if new_s.get("body"):
            tb = sl.shapes.add_textbox(PptxInches(0.8), PptxInches(2.0), PptxInches(8.0), PptxInches(4.0))
            tb.text_frame.word_wrap = True
            r = tb.text_frame.paragraphs[0].add_run()
            r.text = new_s["body"]
            r.font.size = PptxPt(18)

    # 4. Delete slides if requested (process reverse order)
    del_indices = sorted({int(i) for i in (edits.get("delete_slides") or [])}, reverse=True)
    for d_idx in del_indices:
        if 0 <= d_idx < len(prs.slides) and len(prs.slides) > 1:
            rId = prs.slides._sldIdLst[d_idx].rId
            prs.part.drop_rel(rId)
            del prs.slides._sldIdLst[d_idx]

    out = io.BytesIO()
    prs.save(out)
    pptx_bytes = out.getvalue()

    out_fmt = (edits.get("output_format") or "pptx").lower()
    if out_fmt == "pdf":
        return pptx_to_pdf(pptx_bytes), "pdf", "application/pdf"
    return (
        pptx_bytes,
        "pptx",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    )


# ==================== SPREADSHEET (.XLSX / .CSV) EDITOR ====================
def inspect_spreadsheet(file_bytes: bytes, filename: str) -> Dict[str, Any]:
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else "xlsx"
    sheets: List[Dict[str, Any]] = []
    if ext == "csv":
        txt = file_bytes.decode("utf-8", errors="replace")
        rows = list(csv.reader(io.StringIO(txt)))
        sheets.append({"name": "Sheet1", "rows": rows[:300]})
    else:
        wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
        for name in wb.sheetnames:
            ws = wb[name]
            rows = []
            for r_i, row in enumerate(ws.iter_rows(values_only=True)):
                if r_i >= 300:
                    break
                rows.append(["" if v is None else str(v) for v in row])
            sheets.append({"name": name, "rows": rows})

    return {
        "filename": filename,
        "size_bytes": len(file_bytes),
        "ext": ext,
        "sheets": sheets,
    }


def edit_spreadsheet(sheets: List[Dict[str, Any]], output_format: str = "xlsx") -> Tuple[bytes, str, str]:
    fmt = output_format.lower().strip()
    if fmt == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        if sheets:
            for row in sheets[0].get("rows", []):
                writer.writerow(row)
        return buf.getvalue().encode("utf-8"), "csv", "text/csv"

    wb = openpyxl.Workbook()
    default_ws = wb.active
    for idx, sh in enumerate(sheets):
        ws = default_ws if idx == 0 else wb.create_sheet()
        ws.title = (sh.get("name") or f"Sheet{idx + 1}")[:31]
        for row in sh.get("rows", []):
            ws.append(row)
    out = io.BytesIO()
    wb.save(out)
    xlsx_bytes = out.getvalue()

    if fmt == "pdf":
        return xlsx_to_pdf(xlsx_bytes), "pdf", "application/pdf"
    return (
        xlsx_bytes,
        "xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )
