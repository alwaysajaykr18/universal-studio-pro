import io
import os
import tempfile
import zipfile

import pikepdf
import pymupdf as fitz
from docx import Document as DocxDocument
from PIL import Image, ImageDraw
from pptx import Presentation

from converters import (
    csv_to_pdf,
    docx_to_pdf,
    html_to_pdf,
    images_to_pdf,
    markdown_to_pdf,
    pdf_to_csv,
    pdf_to_docx,
    pdf_to_html,
    pdf_to_images,
    pdf_to_json,
    pdf_to_markdown,
    pdf_to_pptx,
    pdf_to_text,
    pdf_to_xlsx,
    pptx_to_pdf,
    text_to_pdf,
    universal_convert,
    xlsx_to_pdf,
)
from doc_ppt_editor import (
    edit_docx,
    edit_pptx,
    edit_spreadsheet,
    inspect_docx,
    inspect_pptx,
    inspect_spreadsheet,
)
from image_studio import edit_image, inspect_image
from organizer import (
    lock_universal,
    merge_pdfs,
    merge_universal,
    split_pdf,
    split_universal,
    unlock_universal,
)
from pdf_editor import apply_edits, inspect_pdf, protect_pdf, unlock_pdf
from size_tools import (
    compress_pdf,
    increase_pdf_size_to_file,
    parse_target_bytes,
    universal_compress,
    universal_increase_size_to_file,
)


def _make_sample_png(w=200, h=150) -> bytes:
    im = Image.new("RGB", (w, h), (255, 255, 255))
    d = ImageDraw.Draw(im)
    d.rectangle([40, 30, 160, 120], fill=(37, 99, 235))
    buf = io.BytesIO()
    im.save(buf, format="PNG")
    return buf.getvalue()


def run_all_tests():
    sample_html_p1 = """
    <html><body>
      <h1>Quarterly Report 2026</h1>
      <p>Revenue increased by 24% across all regions.</p>
      <table border="1">
        <tr><th>Region</th><th>Sales</th></tr>
        <tr><td>North</td><td>12000</td></tr>
        <tr><td>South</td><td>15400</td></tr>
      </table>
    </body></html>
    """
    sample_html_p2 = """
    <html><body>
      <h2>Page Two Summary Content</h2>
      <p>Additional analytical notes and projections.</p>
    </body></html>
    """
    print("1. PDF core & restricted PDF tests")
    base_pdf = merge_pdfs([(html_to_pdf(sample_html_p1), None), (html_to_pdf(sample_html_p2), None)])
    restricted_pdf = protect_pdf(
        base_pdf,
        user_password="",
        owner_password="secret-owner",
        allow_print=False,
        allow_modify=False,
        allow_copy=False,
        allow_annotate=False,
    )
    info = inspect_pdf(restricted_pdf)
    assert info["is_restricted"] is True
    unlocked = unlock_pdf(restricted_pdf)
    assert inspect_pdf(unlocked)["is_restricted"] is False

    first_line = info["pages"][0]["text_lines"][0]
    edited = apply_edits(
        restricted_pdf,
        operations=[
            {
                "type": "replace_text",
                "page": 0,
                "bbox": first_line["bbox"],
                "text": "Annual Report 2026 (Edited)",
                "fontSize": 16,
                "color": "#1d4ed8",
                "bgColor": "#ffffff",
                "bold": True,
            }
        ],
        watermark={"text": "DRAFT", "color": "#64748b", "opacity": 0.2},
        page_numbers={"enabled": True, "position": "bottom-center", "format": "Page {n} of {total}"},
    )
    assert "Annual Report 2026 (Edited)" in fitz.open(stream=edited, filetype="pdf")[0].get_text()

    print("2. Image Studio (BG remove/replace, DPI, resolution, filters)")
    png_bytes = _make_sample_png()
    img_info = inspect_image(png_bytes, "sample.png")
    assert img_info["width"] == 200 and img_info["height"] == 150
    edited_img, ext_i, _, stats_i = edit_image(
        png_bytes,
        {
            "bg_action": "solid",
            "bg_replace_color": "#10b981",
            "target_width": 400,
            "target_height": 300,
            "dpi": 300,
            "output_format": "png",
            "watermark_text": "STUDIO",
        },
    )
    assert ext_i == "png" and stats_i["width"] == 400 and stats_i["dpi"] == 300
    assert Image.open(io.BytesIO(edited_img)).size == (400, 300)

    print("3. Word, PowerPoint, Spreadsheet editors")
    docx_bytes = pdf_to_docx(base_pdf, mode="structured")
    d_info = inspect_docx(docx_bytes, "rep.docx")
    assert d_info["paragraph_count"] > 0
    ed_docx, _, _ = edit_docx(
        docx_bytes,
        {
            "paragraphs": [{"index": 0, "text": "Edited Word Heading", "bold": True}],
            "add_paragraphs": [{"text": "Appended note", "style": "Normal"}],
            "output_format": "docx",
        },
    )
    assert "Edited Word Heading" in inspect_docx(ed_docx)["paragraphs"][0]["text"]

    pptx_bytes = pdf_to_pptx(base_pdf, mode="editable")
    p_info = inspect_pptx(pptx_bytes, "deck.pptx")
    assert p_info["slide_count"] == 2
    ed_pptx, _, _ = edit_pptx(
        pptx_bytes,
        {
            "slides": [{"index": 0, "bg_color": "#f8fafc", "shapes": []}],
            "add_slides": [{"title": "Added Slide", "body": "Hello", "bg_color": "#ffffff"}],
            "output_format": "pptx",
        },
    )
    assert len(Presentation(io.BytesIO(ed_pptx)).slides) == 3

    xlsx_bytes = pdf_to_xlsx(base_pdf)
    s_info = inspect_spreadsheet(xlsx_bytes, "data.xlsx")
    assert len(s_info["sheets"]) > 0
    ed_xlsx, _, _ = edit_spreadsheet(s_info["sheets"], "xlsx")
    assert len(ed_xlsx) > 1000

    print("4. Universal Converter (Any -> Any)")
    jpg_b, _, _ = universal_convert([( "sample.png", png_bytes )], "jpg", dpi=300, quality=85, width=100, height=75)
    assert Image.open(io.BytesIO(jpg_b)).size == (100, 75)
    assert len(universal_convert([("rep.docx", docx_bytes)], "pptx")[0]) > 2000
    ppt_imgs_zip, _, ppt_mime = universal_convert([("deck.pptx", pptx_bytes)], "png", dpi=100)
    assert ppt_mime == "application/zip" and len(ppt_imgs_zip) > 200
    with zipfile.ZipFile(io.BytesIO(ppt_imgs_zip)) as zf:
        assert len(zf.namelist()) == 2
    assert b"Region" in universal_convert([("data.xlsx", xlsx_bytes)], "csv")[0]

    print("5. Universal Size Compress & Expand (PDF, PNG, JPG, DOCX)")
    c_img, _, _, c_stats = universal_compress(png_bytes, "sample.png", target_bytes=None, dpi=150, jpeg_quality=60, output_format="jpg")
    assert c_stats["output_bytes"] > 0

    for fname, raw_b, target_kb in [
        ("sample.png", png_bytes, 120),
        ("sample.jpg", jpg_b, 120),
        ("rep.docx", docx_bytes, 150),
        ("base.pdf", base_pdf, 250),
    ]:
        tgt_b = parse_target_bytes(target_kb, "KB", binary=True)
        fd, tmp = tempfile.mkstemp()
        os.close(fd)
        try:
            _, _, st = universal_increase_size_to_file(raw_b, fname, tmp, target_bytes=tgt_b)
            assert st["output_bytes"] == tgt_b, f"Size mismatch for {fname}: {st}"
            if fname.endswith(".png") or fname.endswith(".jpg"):
                im_chk = Image.open(tmp)
                im_chk.verify()
            elif fname.endswith(".docx"):
                assert len(DocxDocument(tmp).paragraphs) > 0
            elif fname.endswith(".pdf"):
                with pikepdf.open(tmp) as pk:
                    assert len(pk.pages) == 2
        finally:
            if os.path.exists(tmp):
                os.remove(tmp)

    print("6. Universal Merge, Split & AES-256 Lock/Unlock")
    stitched, _, _ = merge_universal([("a.png", png_bytes), ("b.png", png_bytes)], mode="auto", image_layout="vertical")
    assert Image.open(io.BytesIO(stitched)).height == 300

    tiles_zip, _, _ = split_universal("a.png", png_bytes, mode="all", rows=2, cols=2)
    with zipfile.ZipFile(io.BytesIO(tiles_zip)) as zf:
        assert len(zf.namelist()) == 4

    ppt_split_zip, _, _ = split_universal("deck.pptx", pptx_bytes, mode="all")
    with zipfile.ZipFile(io.BytesIO(ppt_split_zip)) as zf:
        assert len(zf.namelist()) == 2

    locked_zip, l_name, _ = lock_universal("rep.docx", docx_bytes, user_password="pass123")
    assert l_name.endswith(".zip")
    unlocked_doc, u_name, _ = unlock_universal(l_name, locked_zip, password="pass123")
    assert u_name == "rep.docx" and len(unlocked_doc) == len(docx_bytes)

    print("ALL UNIVERSAL BACKEND TESTS PASSED SUCCESSFULLY!")


if __name__ == "__main__":
    run_all_tests()
