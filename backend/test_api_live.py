import io
import json
import mimetypes
import urllib.error
import urllib.request
import uuid
from typing import Dict, List, Tuple

from PIL import Image, ImageDraw
from converters import html_to_pdf, pdf_to_docx, pdf_to_pptx, pdf_to_xlsx

BASE = "http://127.0.0.1:8000"


def _multipart_request(
    path: str,
    files: List[Tuple[str, str, bytes]],
    fields: Dict[str, str] = None,
) -> Tuple[int, Dict[str, str], bytes]:
    boundary = f"----WebKitFormBoundary{uuid.uuid4().hex}"
    body = io.BytesIO()
    for k, v in (fields or {}).items():
        body.write(f"--{boundary}\r\n".encode())
        body.write(f'Content-Disposition: form-data; name="{k}"\r\n\r\n'.encode())
        body.write(str(v).encode("utf-8"))
        body.write(b"\r\n")
    for field_name, filename, data in files:
        ctype = mimetypes.guess_type(filename)[0] or "application/octet-stream"
        body.write(f"--{boundary}\r\n".encode())
        body.write(
            f'Content-Disposition: form-data; name="{field_name}"; filename="{filename}"\r\n'.encode()
        )
        body.write(f"Content-Type: {ctype}\r\n\r\n".encode())
        body.write(data)
        body.write(b"\r\n")
    body.write(f"--{boundary}--\r\n".encode())
    raw_body = body.getvalue()

    req = urllib.request.Request(
        f"{BASE}{path}",
        data=raw_body,
        method="POST",
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, dict(resp.headers), resp.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read()


def main():
    # Health
    with urllib.request.urlopen(f"{BASE}/api/health", timeout=10) as r:
        assert r.status == 200
        assert json.loads(r.read())["status"] == "ok"

    # Build fixtures
    pdf_b = html_to_pdf("<h1>Live API Test</h1><table border='1'><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>")
    docx_b = pdf_to_docx(pdf_b)
    pptx_b = pdf_to_pptx(pdf_b)
    xlsx_b = pdf_to_xlsx(pdf_b)

    im = Image.new("RGB", (180, 120), (255, 255, 255))
    ImageDraw.Draw(im).rectangle([30, 20, 150, 100], fill=(220, 38, 38))
    ibuf = io.BytesIO()
    im.save(ibuf, format="PNG")
    png_b = ibuf.getvalue()

    # 1. PDF endpoints
    st, _, d = _multipart_request("/api/pdf/inspect", [("file", "test.pdf", pdf_b)])
    assert st == 200 and json.loads(d)["page_count"] == 1
    st, _, d = _multipart_request("/api/pdf/render-page", [("file", "test.pdf", pdf_b)], {"page": "0", "dpi": "100", "rotation": "90"})
    assert st == 200 and Image.open(io.BytesIO(d)).width > Image.open(io.BytesIO(d)).height
    st, _, locked_pdf = _multipart_request("/api/pdf/protect", [("file", "test.pdf", pdf_b)], {"owner_password": "own", "allow_modify": "false"})
    assert st == 200
    st, _, unlocked_pdf = _multipart_request("/api/pdf/unlock", [("file", "locked.pdf", locked_pdf)])
    assert st == 200
    st, _, ed_pdf = _multipart_request("/api/pdf/apply-edits", [("file", "locked.pdf", locked_pdf)], {"payload": json.dumps({"operations": [{"type": "text", "page": 0, "x": 50, "y": 50, "text": "Edited!"}]})})
    assert st == 200 and len(ed_pdf) > 500

    # 2. Image Studio endpoints
    st, _, d = _multipart_request("/api/image/inspect", [("file", "test.png", png_b)])
    assert st == 200 and json.loads(d)["width"] == 180
    st, _, d = _multipart_request("/api/image/edit", [("file", "test.png", png_b)], {"payload": json.dumps({"bg_action": "transparent", "dpi": 300, "target_width": 360, "target_height": 240, "output_format": "png"})})
    assert st == 200 and Image.open(io.BytesIO(d)).size == (360, 240)

    # 3. Doc / PPT / Sheet endpoints
    st, _, d = _multipart_request("/api/doc/inspect", [("file", "t.docx", docx_b)])
    assert st == 200 and json.loads(d)["paragraph_count"] > 0
    st, _, d = _multipart_request("/api/doc/edit", [("file", "t.docx", docx_b)], {"payload": json.dumps({"output_format": "pdf"})})
    assert st == 200 and d.startswith(b"%PDF")

    st, _, d = _multipart_request("/api/ppt/inspect", [("file", "t.pptx", pptx_b)])
    assert st == 200 and json.loads(d)["slide_count"] == 1
    st, _, d = _multipart_request("/api/ppt/edit", [("file", "t.pptx", pptx_b)], {"payload": json.dumps({"output_format": "pptx"})})
    assert st == 200 and len(d) > 2000

    st, _, d = _multipart_request("/api/sheet/inspect", [("file", "t.xlsx", xlsx_b)])
    assert st == 200
    sheets = json.loads(d)["sheets"]
    st, _, d = _multipart_request("/api/sheet/edit", [], {"filename": "t.xlsx", "payload": json.dumps({"sheets": sheets, "output_format": "pdf"})})
    assert st == 200 and d.startswith(b"%PDF")

    # 4. Universal Converter
    st, _, d = _multipart_request("/api/convert/universal", [("files", "t.png", png_b)], {"target_format": "webp", "dpi": "150", "quality": "85"})
    assert st == 200 and Image.open(io.BytesIO(d)).format == "WEBP"
    st, _, d = _multipart_request("/api/convert/universal", [("files", "t.docx", docx_b)], {"target_format": "pdf"})
    assert st == 200 and d.startswith(b"%PDF")
    st, _, d = _multipart_request("/api/convert/text-snippet-to-pdf", [], {"content": "# Test\nHello", "mode": "markdown", "filename": "doc"})
    assert st == 200 and d.startswith(b"%PDF")

    # 5. Universal Size Compress & Expand
    st, _, d = _multipart_request("/api/size/universal-compress", [("file", "t.png", png_b)], {"preset": "strong", "dpi": "120", "jpeg_quality": "50", "output_format": "jpg"})
    assert st == 200 and Image.open(io.BytesIO(d)).format == "JPEG"
    st, _, d = _multipart_request("/api/size/universal-increase", [("file", "t.pdf", pdf_b)], {"target_value": "300", "target_unit": "KB", "binary_units": "true"})
    assert st == 200 and len(d) == 300 * 1024

    # 6. Universal Merge, Split & Lock/Unlock
    st, _, d = _multipart_request("/api/organize/universal-merge", [("files", "a.png", png_b), ("files", "b.png", png_b)], {"mode": "auto", "image_layout": "horizontal"})
    assert st == 200 and Image.open(io.BytesIO(d)).width == 360
    st, _, d = _multipart_request("/api/organize/universal-split", [("file", "a.png", png_b)], {"rows": "2", "cols": "2"})
    assert st == 200 and d[:2] == b"PK"
    st, _, locked_zip = _multipart_request("/api/security/universal-lock", [("file", "t.docx", docx_b)], {"user_password": "pw123"})
    assert st == 200 and locked_zip[:2] == b"PK"
    st, _, unlocked_doc = _multipart_request("/api/security/universal-unlock", [("file", "t_locked.zip", locked_zip)], {"password": "pw123"})
    assert st == 200 and len(unlocked_doc) == len(docx_b)
    # Wrong password check returns 401 cleanly (not 500)
    st, _, err_b = _multipart_request("/api/security/universal-unlock", [("file", "t_locked.zip", locked_zip)], {"password": "wrong"})
    assert st == 401

    print("ALL 20 LIVE HTTP API ENDPOINT TESTS PASSED (ZERO 500s)!")


if __name__ == "__main__":
    main()
