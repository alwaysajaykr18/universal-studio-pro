import json
import os
import tempfile
from pathlib import Path
from typing import List, Optional

import pymupdf as fitz
from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse, Response
from fastapi.staticfiles import StaticFiles

from firebase_storage import cloud_status, delete_firebase_file, list_firebase_files, upload_to_firebase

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

app = FastAPI(title="Universal Studio Pro API", version="2.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Output-Info", "Content-Disposition"],
)


def _remove_file(path: str) -> None:
    try:
        if os.path.exists(path):
            os.remove(path)
    except OSError:
        pass


@app.get("/api/health")
def health():
    return {"status": "ok", "service": "Universal Studio Pro"}


# ==================== PDF INSPECT / UNLOCK / PROTECT / RENDER ====================
@app.post("/api/pdf/inspect")
async def api_inspect_pdf(
    file: UploadFile = File(...),
    password: Optional[str] = Form(None),
):
    try:
        raw = await file.read()
        info = inspect_pdf(raw, password=password)
        info["filename"] = file.filename or "document.pdf"
        return info
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/pdf/render-page")
async def api_render_page(
    file: UploadFile = File(...),
    page: int = Form(0),
    dpi: int = Form(144),
    rotation: int = Form(0),
    password: Optional[str] = Form(None),
):
    try:
        raw = await file.read()
        doc = fitz.open(stream=raw, filetype="pdf")
        if doc.needs_pass:
            if not password or not doc.authenticate(password):
                doc.close()
                raise HTTPException(status_code=401, detail="Password required to render PDF.")
        if page < 0 or page >= len(doc):
            doc.close()
            raise HTTPException(status_code=400, detail="Page index out of range.")
        if rotation:
            p_obj = doc[page]
            p_obj.set_rotation((p_obj.rotation + rotation) % 360)
        zoom = max(0.5, min(4.0, dpi / 72.0))
        pix = doc[page].get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
        png_bytes = pix.tobytes("png")
        doc.close()
        return Response(content=png_bytes, media_type="image/png")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/pdf/unlock")
async def api_unlock_pdf(
    file: UploadFile = File(...),
    password: Optional[str] = Form(None),
):
    try:
        raw = await file.read()
        unlocked = unlock_pdf(raw, password=password)
        stem = Path(file.filename or "document.pdf").stem
        return Response(
            content=unlocked,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{stem}_unlocked.pdf"'},
        )
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/pdf/protect")
async def api_protect_pdf(
    file: UploadFile = File(...),
    user_password: str = Form(""),
    owner_password: str = Form(""),
    allow_print: bool = Form(True),
    allow_modify: bool = Form(False),
    allow_copy: bool = Form(False),
    allow_annotate: bool = Form(False),
    current_password: Optional[str] = Form(None),
):
    try:
        raw = await file.read()
        locked = protect_pdf(
            raw,
            user_password=user_password,
            owner_password=owner_password,
            allow_print=allow_print,
            allow_modify=allow_modify,
            allow_copy=allow_copy,
            allow_annotate=allow_annotate,
            current_password=current_password,
        )
        stem = Path(file.filename or "document.pdf").stem
        return Response(
            content=locked,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{stem}_protected.pdf"'},
        )
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/pdf/apply-edits")
async def api_apply_edits(
    file: UploadFile = File(...),
    payload: str = Form("{}"),
    password: Optional[str] = Form(None),
):
    try:
        raw = await file.read()
        data = json.loads(payload or "{}")
        edited = apply_edits(
            raw,
            operations=data.get("operations", []),
            password=password,
            page_actions=data.get("page_actions"),
            watermark=data.get("watermark"),
            page_numbers=data.get("page_numbers"),
            metadata=data.get("metadata"),
        )
        stem = Path(file.filename or "document.pdf").stem
        return Response(
            content=edited,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{stem}_edited.pdf"'},
        )
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ==================== IMAGE STUDIO ====================
@app.post("/api/image/inspect")
async def api_inspect_image(file: UploadFile = File(...)):
    try:
        raw = await file.read()
        return inspect_image(raw, file.filename or "image.png")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/image/edit")
async def api_edit_image(
    file: UploadFile = File(...),
    payload: str = Form("{}"),
):
    try:
        raw = await file.read()
        opts = json.loads(payload or "{}")
        out_bytes, ext, mime, stats = edit_image(raw, opts)
        stem = Path(file.filename or "image").stem
        return Response(
            content=out_bytes,
            media_type=mime,
            headers={
                "Content-Disposition": f'attachment; filename="{stem}_edited.{ext}"',
                "X-Output-Info": json.dumps(stats),
            },
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ==================== WORD / PPT / SPREADSHEET EDITORS ====================
@app.post("/api/doc/inspect")
async def api_inspect_docx(file: UploadFile = File(...)):
    try:
        raw = await file.read()
        return inspect_docx(raw, file.filename or "document.docx")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/doc/edit")
async def api_edit_docx(file: UploadFile = File(...), payload: str = Form("{}")):
    try:
        raw = await file.read()
        edits = json.loads(payload or "{}")
        out_bytes, ext, mime = edit_docx(raw, edits)
        stem = Path(file.filename or "document").stem
        return Response(
            content=out_bytes,
            media_type=mime,
            headers={"Content-Disposition": f'attachment; filename="{stem}_edited.{ext}"'},
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/ppt/inspect")
async def api_inspect_pptx(file: UploadFile = File(...)):
    try:
        raw = await file.read()
        return inspect_pptx(raw, file.filename or "presentation.pptx")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/ppt/edit")
async def api_edit_pptx(file: UploadFile = File(...), payload: str = Form("{}")):
    try:
        raw = await file.read()
        edits = json.loads(payload or "{}")
        out_bytes, ext, mime = edit_pptx(raw, edits)
        stem = Path(file.filename or "presentation").stem
        return Response(
            content=out_bytes,
            media_type=mime,
            headers={"Content-Disposition": f'attachment; filename="{stem}_edited.{ext}"'},
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/sheet/inspect")
async def api_inspect_sheet(file: UploadFile = File(...)):
    try:
        raw = await file.read()
        return inspect_spreadsheet(raw, file.filename or "sheet.xlsx")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/sheet/edit")
async def api_edit_sheet(payload: str = Form("{}"), filename: str = Form("sheet")):
    try:
        data = json.loads(payload or "{}")
        out_bytes, ext, mime = edit_spreadsheet(data.get("sheets", []), data.get("output_format", "xlsx"))
        stem = Path(filename).stem
        return Response(
            content=out_bytes,
            media_type=mime,
            headers={"Content-Disposition": f'attachment; filename="{stem}_edited.{ext}"'},
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ==================== CONVERTERS ====================
@app.post("/api/convert/universal")
async def api_universal_convert(
    files: List[UploadFile] = File(...),
    target_format: str = Form(...),
    dpi: int = Form(150),
    quality: int = Form(92),
    width: Optional[int] = Form(None),
    height: Optional[int] = Form(None),
    pages: Optional[str] = Form("all"),
    mode: str = Form("structured"),
    page_size: str = Form("a4"),
    margin: int = Form(24),
    password: Optional[str] = Form(None),
):
    try:
        loaded = [(f.filename or "file", await f.read()) for f in files]
        out_bytes, out_name, mime = universal_convert(
            loaded,
            target_format=target_format,
            dpi=dpi,
            quality=quality,
            width=width,
            height=height,
            pages=pages,
            mode=mode,
            page_size=page_size,
            margin=margin,
            password=password,
        )
        return Response(
            content=out_bytes,
            media_type=mime,
            headers={"Content-Disposition": f'attachment; filename="{out_name}"'},
        )
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/convert/pdf-to")
async def api_pdf_to(
    file: UploadFile = File(...),
    target_format: str = Form(...),
    dpi: int = Form(150),
    pages: Optional[str] = Form("all"),
    mode: str = Form("structured"),
    password: Optional[str] = Form(None),
):
    try:
        raw = await file.read()
        out_bytes, out_name, mime = universal_convert(
            [(file.filename or "document.pdf", raw)],
            target_format=target_format,
            dpi=dpi,
            pages=pages,
            mode=mode,
            password=password,
        )
        return Response(
            content=out_bytes,
            media_type=mime,
            headers={"Content-Disposition": f'attachment; filename="{out_name}"'},
        )
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/convert/to-pdf")
async def api_to_pdf(
    files: List[UploadFile] = File(...),
    source_type: str = Form("auto"),
    page_size: str = Form("a4"),
    margin: int = Form(24),
):
    try:
        if not files:
            raise HTTPException(status_code=400, detail="No input files uploaded.")
        loaded = [(f.filename or "file", await f.read()) for f in files]
        out_bytes, out_name, mime = universal_convert(
            loaded,
            target_format="pdf",
            page_size=page_size,
            margin=margin,
        )
        return Response(
            content=out_bytes,
            media_type=mime,
            headers={"Content-Disposition": f'attachment; filename="{out_name}"'},
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/convert/text-snippet-to-pdf")
async def api_text_snippet_to_pdf(
    content: str = Form(...),
    mode: str = Form("markdown"),
    filename: str = Form("document"),
):
    try:
        m = mode.lower().strip()
        if m == "html":
            pdf_bytes = html_to_pdf(content)
        elif m == "markdown":
            pdf_bytes = markdown_to_pdf(content)
        else:
            pdf_bytes = text_to_pdf(content)
        safe_stem = Path(filename or "document").stem
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{safe_stem}.pdf"'},
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ==================== UNIVERSAL SIZE OPTIMIZER (KB <-> MB <-> GB) ====================
@app.post("/api/size/universal-compress")
async def api_universal_compress(
    file: UploadFile = File(...),
    preset: str = Form("balanced"),
    target_value: Optional[float] = Form(None),
    target_unit: str = Form("KB"),
    binary_units: bool = Form(True),
    dpi: Optional[int] = Form(None),
    jpeg_quality: Optional[int] = Form(None),
    width: Optional[int] = Form(None),
    height: Optional[int] = Form(None),
    scale_pct: Optional[float] = Form(None),
    strip_metadata: bool = Form(True),
    grayscale: bool = Form(False),
    output_format: Optional[str] = Form(None),
    password: Optional[str] = Form(None),
):
    try:
        raw = await file.read()
        target_bytes = None
        if target_value is not None and target_value > 0:
            target_bytes = parse_target_bytes(target_value, target_unit, binary=binary_units)

        out_bytes, out_name, mime, stats = universal_compress(
            raw,
            filename=file.filename or "file",
            preset=preset,
            target_bytes=target_bytes,
            dpi=dpi,
            jpeg_quality=jpeg_quality,
            width=width,
            height=height,
            scale_pct=scale_pct,
            strip_metadata=strip_metadata,
            grayscale=grayscale,
            output_format=output_format,
            password=password,
        )
        return Response(
            content=out_bytes,
            media_type=mime,
            headers={
                "Content-Disposition": f'attachment; filename="{out_name}"',
                "X-Output-Info": json.dumps(stats),
            },
        )
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/size/universal-increase")
async def api_universal_increase(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    target_value: float = Form(...),
    target_unit: str = Form("MB"),
    binary_units: bool = Form(True),
    upscale_dpi: int = Form(0),
    width: Optional[int] = Form(None),
    height: Optional[int] = Form(None),
    quality: int = Form(98),
    password: Optional[str] = Form(None),
):
    tmp_path = None
    try:
        raw = await file.read()
        target_bytes = parse_target_bytes(target_value, target_unit, binary=binary_units)
        fd, tmp_path = tempfile.mkstemp(prefix="file_expanded_", suffix=".bin")
        os.close(fd)

        out_name, mime, stats = universal_increase_size_to_file(
            raw,
            filename=file.filename or "file",
            output_path=tmp_path,
            target_bytes=target_bytes,
            upscale_dpi=upscale_dpi,
            width=width,
            height=height,
            quality=quality,
            password=password,
        )
        background_tasks.add_task(_remove_file, tmp_path)
        return FileResponse(
            path=tmp_path,
            media_type=mime,
            filename=out_name,
            headers={"X-Output-Info": json.dumps(stats)},
        )
    except PermissionError as exc:
        if tmp_path:
            _remove_file(tmp_path)
        raise HTTPException(status_code=401, detail=str(exc))
    except Exception as exc:
        if tmp_path:
            _remove_file(tmp_path)
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/size/compress")
async def api_compress_pdf(
    file: UploadFile = File(...),
    preset: str = Form("balanced"),
    target_value: Optional[float] = Form(None),
    target_unit: str = Form("KB"),
    binary_units: bool = Form(True),
    dpi: Optional[int] = Form(None),
    jpeg_quality: Optional[int] = Form(None),
    strip_metadata: bool = Form(True),
    grayscale: bool = Form(False),
    password: Optional[str] = Form(None),
):
    return await api_universal_compress(
        file=file,
        preset=preset,
        target_value=target_value,
        target_unit=target_unit,
        binary_units=binary_units,
        dpi=dpi,
        jpeg_quality=jpeg_quality,
        strip_metadata=strip_metadata,
        grayscale=grayscale,
        password=password,
    )


@app.post("/api/size/increase")
async def api_increase_pdf(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    target_value: float = Form(...),
    target_unit: str = Form("MB"),
    binary_units: bool = Form(True),
    upscale_dpi: int = Form(0),
    password: Optional[str] = Form(None),
):
    return await api_universal_increase(
        background_tasks=background_tasks,
        file=file,
        target_value=target_value,
        target_unit=target_unit,
        binary_units=binary_units,
        upscale_dpi=upscale_dpi,
        password=password,
    )


# ==================== UNIVERSAL MERGE, SPLIT & LOCK ====================
@app.post("/api/organize/universal-merge")
async def api_universal_merge(
    files: List[UploadFile] = File(...),
    mode: str = Form("auto"),
    image_layout: str = Form("vertical"),
):
    try:
        loaded = [(f.filename or "file", await f.read()) for f in files]
        out_bytes, out_name, mime = merge_universal(loaded, mode=mode, image_layout=image_layout)
        return Response(
            content=out_bytes,
            media_type=mime,
            headers={"Content-Disposition": f'attachment; filename="{out_name}"'},
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/organize/universal-split")
async def api_universal_split(
    file: UploadFile = File(...),
    mode: str = Form("all"),
    ranges: Optional[str] = Form(None),
    every_n: int = Form(1),
    rows: int = Form(2),
    cols: int = Form(2),
    password: Optional[str] = Form(None),
):
    try:
        raw = await file.read()
        data, out_name, mime = split_universal(
            file.filename or "file",
            raw,
            mode=mode,
            ranges=ranges,
            every_n=every_n,
            rows=rows,
            cols=cols,
            password=password,
        )
        return Response(
            content=data,
            media_type=mime,
            headers={"Content-Disposition": f'attachment; filename="{out_name}"'},
        )
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/security/universal-lock")
async def api_universal_lock(
    file: UploadFile = File(...),
    user_password: str = Form(""),
    owner_password: str = Form(""),
    allow_print: bool = Form(True),
    allow_modify: bool = Form(False),
    allow_copy: bool = Form(False),
    allow_annotate: bool = Form(False),
    current_password: Optional[str] = Form(None),
):
    try:
        raw = await file.read()
        out_bytes, out_name, mime = lock_universal(
            file.filename or "file",
            raw,
            user_password=user_password,
            owner_password=owner_password,
            allow_print=allow_print,
            allow_modify=allow_modify,
            allow_copy=allow_copy,
            allow_annotate=allow_annotate,
            current_password=current_password,
        )
        return Response(
            content=out_bytes,
            media_type=mime,
            headers={"Content-Disposition": f'attachment; filename="{out_name}"'},
        )
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/security/universal-unlock")
async def api_universal_unlock(
    file: UploadFile = File(...),
    password: Optional[str] = Form(None),
):
    try:
        raw = await file.read()
        out_bytes, out_name, mime = unlock_universal(file.filename or "file", raw, password=password)
        return Response(
            content=out_bytes,
            media_type=mime,
            headers={"Content-Disposition": f'attachment; filename="{out_name}"'},
        )
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/organize/merge")
async def api_merge_pdfs(files: List[UploadFile] = File(...)):
    return await api_universal_merge(files=files, mode="pdf")


@app.post("/api/organize/split")
async def api_split_pdf(
    file: UploadFile = File(...),
    mode: str = Form("all"),
    ranges: Optional[str] = Form(None),
    every_n: int = Form(1),
    password: Optional[str] = Form(None),
):
    return await api_universal_split(
        file=file, mode=mode, ranges=ranges, every_n=every_n, password=password
    )


# ==================== FIREBASE CLOUD STORAGE ====================
@app.get("/api/cloud/status")
def api_cloud_status():
    return cloud_status()


@app.get("/api/cloud/list")
def api_cloud_list():
    try:
        return {"items": list_firebase_files()}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/cloud/upload")
async def api_cloud_upload(file: UploadFile = File(...)):
    try:
        raw = await file.read()
        res = upload_to_firebase(
            raw,
            filename=file.filename or "file.bin",
            content_type=file.content_type or "application/octet-stream",
        )
        return res
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.delete("/api/cloud/delete")
def api_cloud_delete(blob_name: str):
    try:
        deleted = delete_firebase_file(blob_name)
        return {"deleted": deleted}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ==================== SEO: ROBOTS & SITEMAP ====================
@app.get("/robots.txt", response_class=PlainTextResponse)
def robots_txt(request: Request):
    base = str(request.base_url).rstrip("/")
    return f"User-agent: *\nAllow: /\nSitemap: {base}/sitemap.xml\n"


@app.get("/sitemap.xml")
def sitemap_xml(request: Request):
    base = str(request.base_url).rstrip("/")
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        f"  <url><loc>{base}/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url>\n"
        "</urlset>\n"
    )
    return Response(content=xml, media_type="application/xml")


@app.get("/google2d21914d3624ef26.html", response_class=PlainTextResponse)
def google_site_verification():
    return "google-site-verification: google2d21914d3624ef26.html"


# Serve built frontend static files if available
FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if FRONTEND_DIST.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST), html=True), name="frontend")
