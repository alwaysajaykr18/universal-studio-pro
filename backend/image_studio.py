import base64
import io
from collections import deque
from typing import Any, Dict, Optional, Tuple

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont, ImageOps


def _decode_b64_image(data_url: str) -> Image.Image:
    if "," in data_url:
        data_url = data_url.split(",", 1)[1]
    raw = base64.b64decode(data_url)
    return Image.open(io.BytesIO(raw))


def _hex_to_rgb_tuple(hex_str: str) -> Tuple[int, int, int]:
    s = (hex_str or "#ffffff").lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) != 6:
        return (255, 255, 255)
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))


def inspect_image(file_bytes: bytes, filename: str) -> Dict[str, Any]:
    """Inspect image dimensions, DPI, format, color mode, and return a browser-ready preview."""
    img = Image.open(io.BytesIO(file_bytes))
    dpi_info = img.info.get("dpi", (96, 96))
    dpi_x = int(round(dpi_info[0])) if isinstance(dpi_info, (tuple, list)) and len(dpi_info) >= 1 else 96
    dpi_y = int(round(dpi_info[1])) if isinstance(dpi_info, (tuple, list)) and len(dpi_info) >= 2 else dpi_x

    # Guess dominant corner background color
    rgb = img.convert("RGB")
    arr = np.asarray(rgb)
    h, w, _ = arr.shape
    corners = np.array([arr[0, 0], arr[0, w - 1], arr[h - 1, 0], arr[h - 1, w - 1]], dtype=np.int32)
    med = np.median(corners, axis=0).astype(int)
    bg_guess = f"#{med[0]:02x}{med[1]:02x}{med[2]:02x}"

    # Create preview PNG (max 1400px for crisp UI display)
    preview = img.convert("RGBA")
    if max(preview.size) > 1400:
        preview.thumbnail((1400, 1400), Image.Resampling.LANCZOS)
    p_buf = io.BytesIO()
    preview.save(p_buf, format="PNG")
    preview_b64 = "data:image/png;base64," + base64.b64encode(p_buf.getvalue()).decode("ascii")

    return {
        "filename": filename,
        "format": (img.format or "PNG").upper(),
        "mode": img.mode,
        "width": img.width,
        "height": img.height,
        "dpi": dpi_x,
        "dpi_y": dpi_y,
        "size_bytes": len(file_bytes),
        "bg_guess": bg_guess,
        "preview_data_url": preview_b64,
    }


def _compute_bg_mask(
    rgba_arr: np.ndarray,
    target_rgb: Tuple[int, int, int],
    tolerance: int = 38,
    edge_only: bool = True,
    feather: int = 1,
) -> np.ndarray:
    """
    Compute boolean/float foreground alpha mask (0=background, 255=foreground).
    When edge_only=True, floods from image borders so interior matching colors stay intact.
    """
    rgb = rgba_arr[:, :, :3].astype(np.float32)
    tgt = np.array(target_rgb, dtype=np.float32)
    dist = np.sqrt(np.sum((rgb - tgt) ** 2, axis=2))
    tol = float(max(2, tolerance)) * 1.75
    is_bg_candidate = dist <= tol

    h, w = is_bg_candidate.shape
    if edge_only:
        visited = np.zeros((h, w), dtype=bool)
        q = deque()
        for x in range(w):
            if is_bg_candidate[0, x]:
                visited[0, x] = True
                q.append((0, x))
            if is_bg_candidate[h - 1, x] and not visited[h - 1, x]:
                visited[h - 1, x] = True
                q.append((h - 1, x))
        for y in range(1, h - 1):
            if is_bg_candidate[y, 0] and not visited[y, 0]:
                visited[y, 0] = True
                q.append((y, 0))
            if is_bg_candidate[y, w - 1] and not visited[y, w - 1]:
                visited[y, w - 1] = True
                q.append((y, w - 1))

        while q:
            cy, cx = q.popleft()
            if cy > 0 and not visited[cy - 1, cx] and is_bg_candidate[cy - 1, cx]:
                visited[cy - 1, cx] = True
                q.append((cy - 1, cx))
            if cy + 1 < h and not visited[cy + 1, cx] and is_bg_candidate[cy + 1, cx]:
                visited[cy + 1, cx] = True
                q.append((cy + 1, cx))
            if cx > 0 and not visited[cy, cx - 1] and is_bg_candidate[cy, cx - 1]:
                visited[cy, cx - 1] = True
                q.append((cy, cx - 1))
            if cx + 1 < w and not visited[cy, cx + 1] and is_bg_candidate[cy, cx + 1]:
                visited[cy, cx + 1] = True
                q.append((cy, cx + 1))

        fg_mask = (~visited).astype(np.uint8) * 255
    else:
        fg_mask = (~is_bg_candidate).astype(np.uint8) * 255

    if feather > 0:
        mask_img = Image.fromarray(fg_mask, mode="L").filter(ImageFilter.GaussianBlur(radius=float(feather)))
        return np.asarray(mask_img, dtype=np.uint8)
    return fg_mask


def edit_image(file_bytes: bytes, opts: Dict[str, Any]) -> Tuple[bytes, str, str, Dict[str, Any]]:
    """
    Full-featured Image Studio processor:
    - Crop, Rotate, Flip
    - Background removal (transparent) or replacement (solid color, gradient, custom image)
    - Brightness, Contrast, Saturation, Sharpness, Blur, Grayscale, Sepia, Invert
    - Resolution (width/height/scale_pct) & DPI metadata
    - Vector/text/signature overlay compositing + Watermark text
    - Format conversion (PNG, JPG, WebP, BMP, TIFF, ICO) + Quality
    """
    img = Image.open(io.BytesIO(file_bytes)).convert("RGBA")

    # 1. Crop (in original image coords)
    crop = opts.get("crop")
    if crop and crop.get("width", 0) > 4 and crop.get("height", 0) > 4:
        x0 = max(0, int(crop["x"]))
        y0 = max(0, int(crop["y"]))
        x1 = min(img.width, x0 + int(crop["width"]))
        y1 = min(img.height, y0 + int(crop["height"]))
        if x1 > x0 + 2 and y1 > y0 + 2:
            img = img.crop((x0, y0, x1, y1))

    # 2. Rotate & Flip
    rotate_deg = float(opts.get("rotate_deg", 0))
    if rotate_deg:
        img = img.rotate(-rotate_deg, expand=True, resample=Image.Resampling.BICUBIC)
    if opts.get("flip_h"):
        img = ImageOps.mirror(img)
    if opts.get("flip_v"):
        img = ImageOps.flip(img)

    # 3. Color Adjustments & Filters (apply to RGB while preserving Alpha)
    alpha_band = img.split()[3]
    rgb_img = img.convert("RGB")

    brightness = float(opts.get("brightness", 1.0))
    contrast = float(opts.get("contrast", 1.0))
    saturation = float(opts.get("saturation", 1.0))
    sharpness = float(opts.get("sharpness", 1.0))
    blur = float(opts.get("blur", 0.0))

    if abs(brightness - 1.0) > 0.01:
        rgb_img = ImageEnhance.Brightness(rgb_img).enhance(brightness)
    if abs(contrast - 1.0) > 0.01:
        rgb_img = ImageEnhance.Contrast(rgb_img).enhance(contrast)
    if abs(saturation - 1.0) > 0.01:
        rgb_img = ImageEnhance.Color(rgb_img).enhance(saturation)
    if abs(sharpness - 1.0) > 0.01:
        rgb_img = ImageEnhance.Sharpness(rgb_img).enhance(sharpness)
    if blur > 0.1:
        rgb_img = rgb_img.filter(ImageFilter.GaussianBlur(radius=blur))
    if opts.get("grayscale"):
        rgb_img = ImageOps.grayscale(rgb_img).convert("RGB")
    if opts.get("sepia"):
        arr = np.asarray(rgb_img, dtype=np.float32)
        tr = 0.393 * arr[:, :, 0] + 0.769 * arr[:, :, 1] + 0.189 * arr[:, :, 2]
        tg = 0.349 * arr[:, :, 0] + 0.686 * arr[:, :, 1] + 0.168 * arr[:, :, 2]
        tb = 0.272 * arr[:, :, 0] + 0.534 * arr[:, :, 1] + 0.131 * arr[:, :, 2]
        sep = np.stack([np.clip(tr, 0, 255), np.clip(tg, 0, 255), np.clip(tb, 0, 255)], axis=2).astype(np.uint8)
        rgb_img = Image.fromarray(sep, mode="RGB")
    if opts.get("invert"):
        rgb_img = ImageOps.invert(rgb_img)

    img = rgb_img.convert("RGBA")
    img.putalpha(alpha_band)

    # 4. Background Change / Removal
    bg_action = (opts.get("bg_action") or "none").lower()
    if bg_action != "none":
        arr = np.asarray(img)
        if opts.get("bg_key_mode") == "custom" and opts.get("bg_key_color"):
            key_rgb = _hex_to_rgb_tuple(opts["bg_key_color"])
        else:
            # Sample median corner color
            h, w, _ = arr.shape
            corners = np.array([arr[0, 0, :3], arr[0, w - 1, :3], arr[h - 1, 0, :3], arr[h - 1, w - 1, :3]])
            med = np.median(corners, axis=0).astype(int)
            key_rgb = (int(med[0]), int(med[1]), int(med[2]))

        fg_alpha = _compute_bg_mask(
            arr,
            target_rgb=key_rgb,
            tolerance=int(opts.get("bg_tolerance", 38)),
            edge_only=bool(opts.get("bg_edge_only", True)),
            feather=int(opts.get("bg_feather", 1)),
        )
        # Combine with existing alpha
        combined_alpha = np.minimum(arr[:, :, 3], fg_alpha)
        fg_img = img.copy()
        fg_img.putalpha(Image.fromarray(combined_alpha, mode="L"))

        if bg_action == "transparent":
            img = fg_img
        elif bg_action == "solid":
            bg_rgb = _hex_to_rgb_tuple(opts.get("bg_replace_color", "#ffffff"))
            canvas = Image.new("RGBA", img.size, (*bg_rgb, 255))
            canvas.alpha_composite(fg_img)
            img = canvas
        elif bg_action == "gradient":
            c1 = np.array(_hex_to_rgb_tuple(opts.get("bg_replace_color", "#4f46e5")), dtype=np.float32)
            c2 = np.array(_hex_to_rgb_tuple(opts.get("bg_replace_color2", "#06b6d4")), dtype=np.float32)
            t = np.linspace(0.0, 1.0, img.height, dtype=np.float32)[:, None, None]
            grad = ((1.0 - t) * c1 + t * c2).astype(np.uint8)
            grad_full = np.repeat(grad, img.width, axis=1)
            canvas = Image.fromarray(grad_full, mode="RGB").convert("RGBA")
            canvas.alpha_composite(fg_img)
            img = canvas
        elif bg_action == "image" and opts.get("bg_replace_image"):
            bg_src = _decode_b64_image(opts["bg_replace_image"]).convert("RGBA")
            # Cover fit
            scale = max(img.width / bg_src.width, img.height / bg_src.height)
            nw, nh = max(1, int(bg_src.width * scale)), max(1, int(bg_src.height * scale))
            bg_resized = bg_src.resize((nw, nh), Image.Resampling.LANCZOS)
            left = (nw - img.width) // 2
            top = (nh - img.height) // 2
            canvas = bg_resized.crop((left, top, left + img.width, top + img.height))
            canvas.alpha_composite(fg_img)
            img = canvas

    # 5. Composite Frontend Canvas Overlay (Drawings, Text, Shapes, Stickers/Signatures)
    overlay_b64 = opts.get("overlay_data_url")
    if overlay_b64:
        ov = _decode_b64_image(overlay_b64).convert("RGBA")
        if ov.size != img.size:
            ov = ov.resize(img.size, Image.Resampling.LANCZOS)
        img.alpha_composite(ov)

    # 6. Optional Server Watermark Text
    wm_text = (opts.get("watermark_text") or "").strip()
    if wm_text:
        wm_layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
        draw = ImageDraw.Draw(wm_layer)
        wm_size = max(16, min(img.width, img.height) // 12)
        try:
            font = ImageFont.truetype("arial.ttf", wm_size)
        except Exception:
            font = ImageFont.load_default()
        wm_rgb = _hex_to_rgb_tuple(opts.get("watermark_color", "#ffffff"))
        wm_alpha = int(max(15, min(230, float(opts.get("watermark_opacity", 0.35)) * 255)))
        bbox = draw.textbbox((0, 0), wm_text, font=font)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        draw.text(((img.width - tw) / 2, (img.height - th) / 2), wm_text, font=font, fill=(*wm_rgb, wm_alpha))
        img.alpha_composite(wm_layer)

    # 7. Resolution (Width, Height, Scale%)
    scale_pct = float(opts.get("scale_pct", 100))
    tgt_w = int(opts.get("target_width") or 0)
    tgt_h = int(opts.get("target_height") or 0)
    if tgt_w > 0 and tgt_h > 0:
        img = img.resize((max(1, tgt_w), max(1, tgt_h)), Image.Resampling.LANCZOS)
    elif tgt_w > 0:
        nh = max(1, int(round(img.height * (tgt_w / img.width))))
        img = img.resize((tgt_w, nh), Image.Resampling.LANCZOS)
    elif tgt_h > 0:
        nw = max(1, int(round(img.width * (tgt_h / img.height))))
        img = img.resize((nw, tgt_h), Image.Resampling.LANCZOS)
    elif abs(scale_pct - 100.0) > 0.5:
        nw = max(1, int(round(img.width * scale_pct / 100.0)))
        nh = max(1, int(round(img.height * scale_pct / 100.0)))
        img = img.resize((nw, nh), Image.Resampling.LANCZOS)

    # 8. Export with explicit DPI & Quality
    fmt = (opts.get("output_format") or "png").lower().strip()
    if fmt == "jpeg":
        fmt = "jpg"
    dpi = max(36, min(1200, int(opts.get("dpi") or 96)))
    quality = max(10, min(100, int(opts.get("quality") or 92)))

    out = io.BytesIO()
    if fmt == "jpg":
        bg = Image.new("RGB", img.size, (255, 255, 255))
        bg.paste(img, mask=img.split()[3])
        bg.save(out, format="JPEG", quality=quality, optimize=True, dpi=(dpi, dpi))
        mime, ext = "image/jpeg", "jpg"
    elif fmt == "webp":
        img.save(out, format="WEBP", quality=quality, dpi=(dpi, dpi))
        mime, ext = "image/webp", "webp"
    elif fmt == "bmp":
        bg = Image.new("RGB", img.size, (255, 255, 255))
        bg.paste(img, mask=img.split()[3])
        bg.save(out, format="BMP", dpi=(dpi, dpi))
        mime, ext = "image/bmp", "bmp"
    elif fmt in ("tiff", "tif"):
        img.save(out, format="TIFF", dpi=(dpi, dpi))
        mime, ext = "image/tiff", "tiff"
    elif fmt == "ico":
        ico_img = img.copy()
        ico_img.thumbnail((256, 256), Image.Resampling.LANCZOS)
        ico_img.save(out, format="ICO")
        mime, ext = "image/x-icon", "ico"
    else:
        img.save(out, format="PNG", optimize=True, dpi=(dpi, dpi))
        mime, ext = "image/png", "png"

    result_bytes = out.getvalue()
    return result_bytes, ext, mime, {
        "width": img.width,
        "height": img.height,
        "dpi": dpi,
        "size_bytes": len(result_bytes),
        "format": ext.upper(),
    }
