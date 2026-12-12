import React, { useEffect, useRef, useState } from "react";
import {
  Crop,
  Download,
  FlipHorizontal2,
  FlipVertical2,
  Image as ImageIcon,
  Loader2,
  PaintBucket,
  PenTool,
  RefreshCw,
  RotateCw,
  Sliders,
  Sparkles,
  Square,
  Circle,
  Type,
  Undo2,
  Upload,
} from "lucide-react";
import {
  editImageFile,
  formatBytes,
  ImageInspectResult,
  inspectImageFile,
  triggerDownload,
} from "../utils/api";

type ImgTool = "view" | "crop" | "draw" | "text" | "rect" | "circle";

interface DrawOp {
  type: "draw" | "text" | "rect" | "circle";
  color: string;
  size: number;
  points?: [number, number][];
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  text?: string;
}

export default function ImageStudioView({ initialFile }: { initialFile?: File | null }) {
  const [file, setFile] = useState<File | null>(initialFile || null);
  const [info, setInfo] = useState<ImageInspectResult | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [lastStats, setLastStats] = useState<Record<string, unknown> | null>(null);

  // Background change controls
  const [bgAction, setBgAction] = useState<"none" | "transparent" | "solid" | "gradient" | "image">("none");
  const [bgKeyMode, setBgKeyMode] = useState<"auto" | "custom">("auto");
  const [bgKeyColor, setBgKeyColor] = useState("#ffffff");
  const [bgTolerance, setBgTolerance] = useState(38);
  const [bgFeather, setBgFeather] = useState(1);
  const [bgEdgeOnly, setBgEdgeOnly] = useState(true);
  const [bgReplaceColor, setBgReplaceColor] = useState("#ffffff");
  const [bgReplaceColor2, setBgReplaceColor2] = useState("#06b6d4");
  const [bgReplaceImage, setBgReplaceImage] = useState<string | null>(null);

  // Resolution & DPI
  const [targetWidth, setTargetWidth] = useState<number>(0);
  const [targetHeight, setTargetHeight] = useState<number>(0);
  const [lockAspect, setLockAspect] = useState(true);
  const [dpi, setDpi] = useState(150);
  const [quality, setQuality] = useState(92);
  const [outputFormat, setOutputFormat] = useState("png");

  // Transform & Adjustments
  const [rotateDeg, setRotateDeg] = useState(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [brightness, setBrightness] = useState(1.0);
  const [contrast, setContrast] = useState(1.0);
  const [saturation, setSaturation] = useState(1.0);
  const [sharpness, setSharpness] = useState(1.0);
  const [blur, setBlur] = useState(0.0);
  const [grayscale, setGrayscale] = useState(false);
  const [sepia, setSepia] = useState(false);
  const [invert, setInvert] = useState(false);
  const [watermarkText, setWatermarkText] = useState("");
  const [watermarkColor, setWatermarkColor] = useState("#ffffff");
  const [watermarkOpacity, setWatermarkOpacity] = useState(0.35);

  // Interactive Canvas Tools (Crop, Draw, Text, Shapes)
  const [tool, setTool] = useState<ImgTool>("view");
  const [brushColor, setBrushColor] = useState("#ef4444");
  const [brushSize, setBrushSize] = useState(4);
  const [ops, setOps] = useState<DrawOp[]>([]);
  const [cropBox, setCropBox] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCur, setDragCur] = useState<{ x: number; y: number } | null>(null);
  const [liveStroke, setLiveStroke] = useState<[number, number][]>([]);
  const [textInputPos, setTextInputPos] = useState<{ x: number; y: number } | null>(null);
  const [textInputVal, setTextInputVal] = useState("");

  const [busy, setBusy] = useState(false);
  const [isServerRenderedPreview, setIsServerRenderedPreview] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [panelTab, setPanelTab] = useState<"bg" | "res" | "adj">("bg");

  const imgBoxRef = useRef<HTMLDivElement | null>(null);

  const loadImg = async (f: File) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await inspectImageFile(f);
      setFile(f);
      setInfo(res);
      setPreviewUrl(res.preview_data_url);
      setIsServerRenderedPreview(false);
      setTargetWidth(res.width);
      setTargetHeight(res.height);
      setDpi(res.dpi || 96);
      setBgKeyColor(res.bg_guess || "#ffffff");
      setOutputFormat(res.format.toLowerCase() === "jpeg" ? "jpg" : res.format.toLowerCase());
      setRotateDeg(0);
      setFlipH(false);
      setFlipV(false);
      setBrightness(1.0);
      setContrast(1.0);
      setSaturation(1.0);
      setSharpness(1.0);
      setBlur(0);
      setGrayscale(false);
      setSepia(false);
      setInvert(false);
      setBgAction("none");
      setOps([]);
      setCropBox(null);
      setLastStats(null);
    } catch (e: unknown) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Failed to load image." });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (initialFile) {
      loadImg(initialFile);
    }
  }, [initialFile]);

  const toNaturalCoords = (e: React.MouseEvent): { x: number; y: number } => {
    const el = imgBoxRef.current;
    if (!el || !info) return { x: 0, y: 0 };
    const r = el.getBoundingClientRect();
    const nx = ((e.clientX - r.left) / r.width) * info.width;
    const ny = ((e.clientY - r.top) / r.height) * info.height;
    return { x: Math.max(0, Math.min(info.width, nx)), y: Math.max(0, Math.min(info.height, ny)) };
  };

  const renderOverlayToDataUrl = (): string | null => {
    if (!info || ops.length === 0) return null;
    const c = document.createElement("canvas");
    c.width = info.width;
    c.height = info.height;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    for (const op of ops) {
      ctx.strokeStyle = op.color;
      ctx.fillStyle = op.color;
      ctx.lineWidth = op.size;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (op.type === "draw" && op.points && op.points.length > 1) {
        ctx.beginPath();
        ctx.moveTo(op.points[0][0], op.points[0][1]);
        for (let i = 1; i < op.points.length; i++) ctx.lineTo(op.points[i][0], op.points[i][1]);
        ctx.stroke();
      } else if (op.type === "rect" && op.w && op.h) {
        ctx.strokeRect(op.x || 0, op.y || 0, op.w, op.h);
      } else if (op.type === "circle" && op.w && op.h) {
        ctx.beginPath();
        ctx.ellipse(
          (op.x || 0) + op.w / 2,
          (op.y || 0) + op.h / 2,
          Math.abs(op.w / 2),
          Math.abs(op.h / 2),
          0,
          0,
          Math.PI * 2
        );
        ctx.stroke();
      } else if (op.type === "text" && op.text) {
        const fontPx = Math.max(16, op.size * 6);
        ctx.font = `bold ${fontPx}px sans-serif`;
        ctx.fillText(op.text, op.x || 0, (op.y || 0) + fontPx);
      }
    }
    return c.toDataURL("image/png");
  };

  const runProcess = async (downloadResult: boolean) => {
    if (!file) return;
    setBusy(true);
    setMsg(null);
    try {
      const overlayUrl = renderOverlayToDataUrl();
      const payload = {
        bg_action: bgAction,
        bg_key_mode: bgKeyMode,
        bg_key_color: bgKeyColor,
        bg_tolerance: bgTolerance,
        bg_feather: bgFeather,
        bg_edge_only: bgEdgeOnly,
        bg_replace_color: bgReplaceColor,
        bg_replace_color2: bgReplaceColor2,
        bg_replace_image: bgReplaceImage,
        target_width: targetWidth > 0 ? targetWidth : null,
        target_height: targetHeight > 0 ? targetHeight : null,
        dpi,
        quality,
        output_format: outputFormat,
        rotate_deg: rotateDeg,
        flip_h: flipH,
        flip_v: flipV,
        brightness,
        contrast,
        saturation,
        sharpness,
        blur,
        grayscale,
        sepia,
        invert,
        crop: cropBox,
        watermark_text: watermarkText,
        watermark_color: watermarkColor,
        watermark_opacity: watermarkOpacity,
        overlay_data_url: overlayUrl,
      };
      const { blob, filename, info: outStats } = await editImageFile(file, payload);
      const url = URL.createObjectURL(blob);
      setPreviewUrl(url);
      setIsServerRenderedPreview(true);
      if (outStats) setLastStats(outStats);
      if (downloadResult) {
        triggerDownload(blob, filename);
        setMsg({ type: "ok", text: `Saved ${filename} (${formatBytes(blob.size)})` });
      } else {
        setMsg({ type: "ok", text: `Preview updated (${formatBytes(blob.size)})` });
      }
    } catch (e: unknown) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Image edit failed." });
    } finally {
      setBusy(false);
    }
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if (!info || tool === "view") return;
    const pt = toNaturalCoords(e);
    if (tool === "text") {
      setTextInputPos(pt);
      setTextInputVal("");
      return;
    }
    if (tool === "draw") {
      setLiveStroke([[pt.x, pt.y]]);
      return;
    }
    setDragStart(pt);
    setDragCur(pt);
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!info) return;
    const pt = toNaturalCoords(e);
    if (tool === "draw" && liveStroke.length > 0) {
      setLiveStroke((prev) => [...prev, [pt.x, pt.y]]);
      return;
    }
    if (dragStart) setDragCur(pt);
  };

  const handleMouseUp = () => {
    if (tool === "draw" && liveStroke.length > 1) {
      setOps((prev) => [...prev, { type: "draw", color: brushColor, size: brushSize, points: liveStroke }]);
      setLiveStroke([]);
      return;
    }
    if (dragStart && dragCur) {
      const x = Math.min(dragStart.x, dragCur.x);
      const y = Math.min(dragStart.y, dragCur.y);
      const w = Math.abs(dragCur.x - dragStart.x);
      const h = Math.abs(dragCur.y - dragStart.y);
      if (w > 8 && h > 8) {
        if (tool === "crop") {
          setCropBox({ x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) });
        } else if (tool === "rect" || tool === "circle") {
          setOps((prev) => [...prev, { type: tool, color: brushColor, size: brushSize, x, y, w, h }]);
        }
      }
      setDragStart(null);
      setDragCur(null);
    }
  };

  const handleWidthChange = (val: number) => {
    setTargetWidth(val);
    if (lockAspect && info && info.width > 0) {
      setTargetHeight(Math.max(1, Math.round((val / info.width) * info.height)));
    }
  };

  const handleHeightChange = (val: number) => {
    setTargetHeight(val);
    if (lockAspect && info && info.height > 0) {
      setTargetWidth(Math.max(1, Math.round((val / info.height) * info.width)));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/80 p-4">
        <div className="flex items-center gap-3">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500">
            <Upload className="h-4 w-4" />
            {file ? "Open Another Image" : "Upload Image (PNG, JPG, WebP, BMP, TIFF)"}
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) loadImg(f);
              }}
            />
          </label>
          {info && (
            <div className="text-xs text-slate-300">
              <div className="font-semibold text-white">{info.filename}</div>
              <div className="text-slate-400">
                {info.width} × {info.height} px · {info.dpi} DPI · {info.format} · {formatBytes(info.size_bytes)}
              </div>
            </div>
          )}
        </div>

        {info && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => runProcess(false)}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/15 px-3.5 py-2 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/25"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              Render Preview
            </button>
            <button
              onClick={() => runProcess(true)}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500"
            >
              <Download className="h-4 w-4" />
              Export {outputFormat.toUpperCase()}
            </button>
          </div>
        )}
      </div>

      {msg && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-sm ${
            msg.type === "ok"
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
              : "border-rose-500/40 bg-rose-500/10 text-rose-200"
          }`}
        >
          {msg.text}
        </div>
      )}

      {!info ? (
        <label className="flex cursor-pointer flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed border-slate-700 bg-slate-900/40 py-20 text-center hover:border-indigo-500 transition">
          <ImageIcon className="h-12 w-12 text-indigo-400" />
          <div>
            <p className="text-lg font-semibold text-white">Drop or select any Image to open Image Studio</p>
            <p className="mt-1 text-sm text-slate-400">
              Change/Remove Background · Resolution &amp; DPI · Crop &amp; Rotate · Filters · Draw, Text, Shapes &amp; Watermark
            </p>
          </div>
          <input
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) loadImg(f);
            }}
          />
        </label>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left Controls */}
          <div className="lg:col-span-4 space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-4">
            <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-slate-950 p-1 text-xs font-semibold">
              <button
                onClick={() => setPanelTab("bg")}
                className={`flex items-center justify-center gap-1 rounded-lg py-2 ${
                  panelTab === "bg" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-white"
                }`}
              >
                <PaintBucket className="h-3.5 w-3.5" /> Background
              </button>
              <button
                onClick={() => setPanelTab("res")}
                className={`flex items-center justify-center gap-1 rounded-lg py-2 ${
                  panelTab === "res" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-white"
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" /> Res &amp; DPI
              </button>
              <button
                onClick={() => setPanelTab("adj")}
                className={`flex items-center justify-center gap-1 rounded-lg py-2 ${
                  panelTab === "adj" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-white"
                }`}
              >
                <Sliders className="h-3.5 w-3.5" /> Adjust
              </button>
            </div>

            {panelTab === "bg" && (
              <div className="space-y-3 text-xs">
                <label className="block font-semibold text-slate-300">Background Action</label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { id: "none", label: "Keep Original" },
                    { id: "transparent", label: "Remove (Transparent)" },
                    { id: "solid", label: "Solid Color" },
                    { id: "gradient", label: "Gradient Color" },
                    { id: "image", label: "Custom Image BG" },
                  ].map((b) => (
                    <button
                      key={b.id}
                      onClick={() => {
                        setBgAction(b.id as typeof bgAction);
                        if (b.id === "transparent") setOutputFormat("png");
                      }}
                      className={`rounded-lg border px-2.5 py-2 text-left font-medium ${
                        bgAction === b.id
                          ? "border-indigo-500 bg-indigo-500/20 text-white"
                          : "border-slate-800 bg-slate-950 text-slate-300"
                      }`}
                    >
                      {b.label}
                    </button>
                  ))}
                </div>

                {bgAction !== "none" && (
                  <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-300">Detect BG Color:</span>
                      <select
                        value={bgKeyMode}
                        onChange={(e) => setBgKeyMode(e.target.value as "auto" | "custom")}
                        className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-white"
                      >
                        <option value="auto">Auto (Corners)</option>
                        <option value="custom">Custom Color</option>
                      </select>
                    </div>
                    {bgKeyMode === "custom" && (
                      <label className="flex items-center justify-between text-slate-300">
                        Key Color to Remove
                        <input type="color" value={bgKeyColor} onChange={(e) => setBgKeyColor(e.target.value)} />
                      </label>
                    )}
                    <div>
                      <div className="flex justify-between text-slate-300">
                        <span>Tolerance</span>
                        <span>{bgTolerance}</span>
                      </div>
                      <input
                        type="range"
                        min={5}
                        max={140}
                        value={bgTolerance}
                        onChange={(e) => setBgTolerance(Number(e.target.value))}
                        className="w-full"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-slate-300">
                        <span>Edge Feather</span>
                        <span>{bgFeather}px</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={5}
                        value={bgFeather}
                        onChange={(e) => setBgFeather(Number(e.target.value))}
                        className="w-full"
                      />
                    </div>
                    <label className="flex items-center gap-2 text-slate-300">
                      <input
                        type="checkbox"
                        checked={bgEdgeOnly}
                        onChange={(e) => setBgEdgeOnly(e.target.checked)}
                      />
                      Edge-flood only (protect inner subject)
                    </label>

                    {(bgAction === "solid" || bgAction === "gradient") && (
                      <div className="flex items-center gap-3 pt-1">
                        <label className="flex items-center gap-1.5 text-slate-300">
                          BG Color 1
                          <input type="color" value={bgReplaceColor} onChange={(e) => setBgReplaceColor(e.target.value)} />
                        </label>
                        {bgAction === "gradient" && (
                          <label className="flex items-center gap-1.5 text-slate-300">
                            Color 2
                            <input type="color" value={bgReplaceColor2} onChange={(e) => setBgReplaceColor2(e.target.value)} />
                          </label>
                        )}
                      </div>
                    )}

                    {bgAction === "image" && (
                      <label className="block cursor-pointer rounded-lg border border-dashed border-slate-700 p-2.5 text-center text-indigo-300 hover:border-indigo-500">
                        {bgReplaceImage ? "Background Image Loaded (Click to change)" : "Upload New Background Image"}
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const bf = e.target.files?.[0];
                            if (!bf) return;
                            const rd = new FileReader();
                            rd.onload = () => setBgReplaceImage(String(rd.result));
                            rd.readAsDataURL(bf);
                          }}
                        />
                      </label>
                    )}
                  </div>
                )}
              </div>
            )}

            {panelTab === "res" && (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-slate-400 mb-1">Width (px)</label>
                    <input
                      type="number"
                      min={1}
                      value={targetWidth}
                      onChange={(e) => handleWidthChange(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">Height (px)</label>
                    <input
                      type="number"
                      min={1}
                      value={targetHeight}
                      onChange={(e) => handleHeightChange(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
                    />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-slate-300">
                  <input type="checkbox" checked={lockAspect} onChange={(e) => setLockAspect(e.target.checked)} />
                  Lock Aspect Ratio
                </label>

                <div className="flex flex-wrap gap-1.5">
                  {[25, 50, 75, 100, 150, 200].map((pct) => (
                    <button
                      key={pct}
                      onClick={() => {
                        setTargetWidth(Math.max(1, Math.round((info.width * pct) / 100)));
                        setTargetHeight(Math.max(1, Math.round((info.height * pct) / 100)));
                      }}
                      className="rounded bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700"
                    >
                      {pct}%
                    </button>
                  ))}
                </div>

                <div>
                  <label className="block text-slate-400 mb-1">DPI (Resolution Metadata)</label>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min={36}
                      max={1200}
                      value={dpi}
                      onChange={(e) => setDpi(Number(e.target.value))}
                      className="w-24 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
                    />
                    {[72, 96, 150, 300, 600].map((d) => (
                      <button
                        key={d}
                        onClick={() => setDpi(d)}
                        className={`rounded px-2 py-1 ${
                          dpi === d ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-300"
                        }`}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-slate-400 mb-1">Output Format</label>
                    <select
                      value={outputFormat}
                      onChange={(e) => setOutputFormat(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
                    >
                      <option value="png">PNG</option>
                      <option value="jpg">JPG</option>
                      <option value="webp">WebP</option>
                      <option value="bmp">BMP</option>
                      <option value="tiff">TIFF</option>
                      <option value="ico">ICO</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">Quality ({quality}%)</label>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      value={quality}
                      onChange={(e) => setQuality(Number(e.target.value))}
                      className="w-full mt-2"
                    />
                  </div>
                </div>
              </div>
            )}

            {panelTab === "adj" && (
              <div className="space-y-2.5 text-xs">
                {[
                  { label: "Brightness", val: brightness, set: setBrightness, min: 0.2, max: 2.0, step: 0.05 },
                  { label: "Contrast", val: contrast, set: setContrast, min: 0.2, max: 2.0, step: 0.05 },
                  { label: "Saturation", val: saturation, set: setSaturation, min: 0.0, max: 2.5, step: 0.05 },
                  { label: "Sharpness", val: sharpness, set: setSharpness, min: 0.0, max: 3.0, step: 0.1 },
                  { label: "Blur", val: blur, set: setBlur, min: 0.0, max: 10.0, step: 0.5 },
                ].map((s) => (
                  <div key={s.label}>
                    <div className="flex justify-between text-slate-300">
                      <span>{s.label}</span>
                      <span>{s.val.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={s.min}
                      max={s.max}
                      step={s.step}
                      value={s.val}
                      onChange={(e) => s.set(Number(e.target.value))}
                      className="w-full"
                    />
                  </div>
                ))}

                <div className="flex flex-wrap gap-3 pt-1 text-slate-300">
                  <label className="flex items-center gap-1.5">
                    <input type="checkbox" checked={grayscale} onChange={(e) => setGrayscale(e.target.checked)} />
                    Grayscale
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input type="checkbox" checked={sepia} onChange={(e) => setSepia(e.target.checked)} />
                    Sepia
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input type="checkbox" checked={invert} onChange={(e) => setInvert(e.target.checked)} />
                    Invert
                  </label>
                </div>

                <div className="pt-2 border-t border-slate-800 space-y-2">
                  <label className="block font-semibold text-slate-300">Watermark Overlay</label>
                  <input
                    value={watermarkText}
                    onChange={(e) => setWatermarkText(e.target.value)}
                    placeholder="Optional watermark text"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
                  />
                  <div className="flex items-center gap-3">
                    <input type="color" value={watermarkColor} onChange={(e) => setWatermarkColor(e.target.value)} />
                    <input
                      type="range"
                      min={0.1}
                      max={0.9}
                      step={0.05}
                      value={watermarkOpacity}
                      onChange={(e) => setWatermarkOpacity(Number(e.target.value))}
                      className="flex-1"
                    />
                  </div>
                </div>
              </div>
            )}

            {lastStats && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-[11px] text-emerald-200">
                Output: {String(lastStats.width)} × {String(lastStats.height)} px · {String(lastStats.dpi)} DPI ·{" "}
                {formatBytes(Number(lastStats.size_bytes || 0))}
              </div>
            )}
          </div>

          {/* Right Interactive Image Canvas */}
          <div className="lg:col-span-8 flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-800 bg-slate-900/80 p-2.5 text-xs">
              {(
                [
                  { id: "view", label: "Pan / View", icon: ImageIcon },
                  { id: "crop", label: "Crop Box", icon: Crop },
                  { id: "draw", label: "Draw", icon: PenTool },
                  { id: "text", label: "Add Text", icon: Type },
                  { id: "rect", label: "Rect", icon: Square },
                  { id: "circle", label: "Circle", icon: Circle },
                ] as { id: ImgTool; label: string; icon: React.ComponentType<{ className?: string }> }[]
              ).map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    onClick={() => setTool(t.id)}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-semibold ${
                      tool === t.id ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" /> {t.label}
                  </button>
                );
              })}

              <button
                onClick={() => setRotateDeg((r) => (r + 90) % 360)}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-slate-200 hover:bg-slate-700"
              >
                <RotateCw className="h-3.5 w-3.5" /> 90°
              </button>
              <button
                onClick={() => setFlipH((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 ${
                  flipH ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-200"
                }`}
              >
                <FlipHorizontal2 className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => setFlipV((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 ${
                  flipV ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-200"
                }`}
              >
                <FlipVertical2 className="h-3.5 w-3.5" />
              </button>

              <div className="ml-auto flex items-center gap-2">
                <input type="color" value={brushColor} onChange={(e) => setBrushColor(e.target.value)} className="h-6 w-6" />
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={brushSize}
                  onChange={(e) => setBrushSize(Number(e.target.value))}
                  className="w-12 rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-white"
                  title="Brush / Text Size"
                />
                <button
                  onClick={() => setOps((prev) => prev.slice(0, -1))}
                  disabled={ops.length === 0}
                  className="rounded bg-slate-800 p-1.5 text-slate-300 disabled:opacity-40"
                >
                  <Undo2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {cropBox && (
              <div className="flex items-center justify-between rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                <span>
                  Crop Selected: {cropBox.width} × {cropBox.height} px at ({cropBox.x}, {cropBox.y}) — click Render Preview or Export
                </span>
                <button onClick={() => setCropBox(null)} className="rounded bg-slate-800 px-2 py-1 text-white">
                  Clear Crop
                </button>
              </div>
            )}

            {textInputPos && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-950/30 p-2.5 text-xs">
                <input
                  autoFocus
                  value={textInputVal}
                  onChange={(e) => setTextInputVal(e.target.value)}
                  placeholder="Enter text to place on image..."
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
                />
                <button
                  onClick={() => {
                    if (textInputVal.trim()) {
                      setOps((prev) => [
                        ...prev,
                        { type: "text", color: brushColor, size: brushSize, x: textInputPos.x, y: textInputPos.y, text: textInputVal },
                      ]);
                    }
                    setTextInputPos(null);
                  }}
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white"
                >
                  Place Text
                </button>
              </div>
            )}

            <div className="flex items-center justify-center rounded-2xl border border-slate-800 bg-[repeating-conic-gradient(#0f172a_0%_25%,#1e293b_0%_50%)] bg-[length:20px_20px] p-6 min-h-[520px] overflow-auto">
              <div
                ref={imgBoxRef}
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                className="relative inline-block max-w-full select-none shadow-2xl"
              >
                {previewUrl && (
                  <img
                    src={previewUrl}
                    alt="Studio Preview"
                    draggable={false}
                    style={
                      isServerRenderedPreview
                        ? undefined
                        : {
                            filter: `brightness(${brightness}) contrast(${contrast}) saturate(${saturation}) blur(${blur}px) ${
                              grayscale ? "grayscale(100%)" : ""
                            } ${sepia ? "sepia(100%)" : ""} ${invert ? "invert(100%)" : ""}`,
                            transform: `rotate(${rotateDeg}deg) scaleX(${flipH ? -1 : 1}) scaleY(${flipV ? -1 : 1})`,
                          }
                    }
                    className="max-h-[560px] max-w-full object-contain pointer-events-none"
                  />
                )}

                {/* SVG Vector Overlay Preview */}
                {!isServerRenderedPreview && (
                <svg
                  viewBox={`0 0 ${info.width} ${info.height}`}
                  className="pointer-events-none absolute inset-0 h-full w-full"
                >
                  {ops.map((op, i) => {
                    if (op.type === "draw" && op.points) {
                      return (
                        <polyline
                          key={i}
                          points={op.points.map((p) => `${p[0]},${p[1]}`).join(" ")}
                          fill="none"
                          stroke={op.color}
                          strokeWidth={op.size * 2}
                          strokeLinecap="round"
                        />
                      );
                    }
                    if (op.type === "rect" && op.w && op.h) {
                      return <rect key={i} x={op.x} y={op.y} width={op.w} height={op.h} fill="none" stroke={op.color} strokeWidth={op.size * 2} />;
                    }
                    if (op.type === "circle" && op.w && op.h) {
                      return (
                        <ellipse
                          key={i}
                          cx={(op.x || 0) + op.w / 2}
                          cy={(op.y || 0) + op.h / 2}
                          rx={op.w / 2}
                          ry={op.h / 2}
                          fill="none"
                          stroke={op.color}
                          strokeWidth={op.size * 2}
                        />
                      );
                    }
                    if (op.type === "text" && op.text) {
                      return (
                        <text key={i} x={op.x} y={(op.y || 0) + Math.max(16, op.size * 6)} fill={op.color} fontSize={Math.max(16, op.size * 6)} fontWeight="bold">
                          {op.text}
                        </text>
                      );
                    }
                    return null;
                  })}
                  {liveStroke.length > 1 && (
                    <polyline
                      points={liveStroke.map((p) => `${p[0]},${p[1]}`).join(" ")}
                      fill="none"
                      stroke={brushColor}
                      strokeWidth={brushSize * 2}
                      strokeLinecap="round"
                    />
                  )}
                  {dragStart && dragCur && (
                    <rect
                      x={Math.min(dragStart.x, dragCur.x)}
                      y={Math.min(dragStart.y, dragCur.y)}
                      width={Math.abs(dragCur.x - dragStart.x)}
                      height={Math.abs(dragCur.y - dragStart.y)}
                      fill="none"
                      stroke={tool === "crop" ? "#facc15" : brushColor}
                      strokeDasharray="12 6"
                      strokeWidth={4}
                    />
                  )}
                </svg>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
