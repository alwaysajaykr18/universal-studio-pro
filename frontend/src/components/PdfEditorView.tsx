import React, { useEffect, useRef, useState } from "react";
import {
  Copy,
  Download,
  Eraser,
  FilePlus2,
  Highlighter,
  ImagePlus,
  Lock,
  LockOpen,
  Minus,
  MousePointer2,
  PenTool,
  Plus,
  RotateCw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Circle,
  Trash2,
  Type,
  Undo2,
  Upload,
  ArrowUp,
  ArrowDown,
  EyeOff,
  FileSignature,
  Loader2,
} from "lucide-react";
import {
  applyPdfEdits,
  formatBytes,
  inspectPdf,
  PdfInspectResult,
  PdfTextLine,
  renderPdfPage,
  triggerDownload,
  unlockPdf,
} from "../utils/api";

type ToolType =
  | "edit_text"
  | "add_text"
  | "draw"
  | "highlight"
  | "rect"
  | "circle"
  | "line"
  | "whiteout"
  | "redact"
  | "image";

interface PageSlot {
  id: string;
  sourceIndex: number; // -1 for blank page
  rotationDelta: number;
  width: number;
  height: number;
}

interface EditorOp {
  id: string;
  type: string;
  page: number; // slot index
  [key: string]: unknown;
}

export default function PdfEditorView() {
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [needsPasswordPrompt, setNeedsPasswordPrompt] = useState(false);
  const [inspectData, setInspectData] = useState<PdfInspectResult | null>(null);
  const [pageSlots, setPageSlots] = useState<PageSlot[]>([]);
  const [currentSlotIdx, setCurrentSlotIdx] = useState(0);
  const [pageImgUrl, setPageImgUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: "ok" | "err" | "info"; text: string } | null>(null);

  const [zoom, setZoom] = useState(1.15);
  const [activeTool, setActiveTool] = useState<ToolType>("edit_text");
  const [strokeColor, setStrokeColor] = useState("#2563eb");
  const [textColor, setTextColor] = useState("#111827");
  const [bgColor, setBgColor] = useState("#ffffff");
  const [fontSize, setFontSize] = useState(14);
  const [fontFamily, setFontFamily] = useState("helv");
  const [bold, setBold] = useState(false);
  const [italic, setItalic] = useState(false);
  const [strokeWidth, setStrokeWidth] = useState(2.5);

  const [operations, setOperations] = useState<EditorOp[]>([]);
  const [selectedTextLine, setSelectedTextLine] = useState<PdfTextLine | null>(null);
  const [replaceTextValue, setReplaceTextValue] = useState("");

  // Add Text modal/inline state
  const [pendingTextPos, setPendingTextPos] = useState<{ x: number; y: number } | null>(null);
  const [pendingTextValue, setPendingTextValue] = useState("");

  // Drawing / dragging state
  const [isDrawing, setIsDrawing] = useState(false);
  const [drawPoints, setDrawPoints] = useState<[number, number][]>([]);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);

  // Image stamp state
  const [pendingImageDataUrl, setPendingImageDataUrl] = useState<string | null>(null);

  // Signature pad modal
  const [showSigModal, setShowSigModal] = useState(false);
  const sigCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [sigDrawing, setSigDrawing] = useState(false);

  // Advanced drawer (Watermark, Page Numbers, Metadata)
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [watermarkText, setWatermarkText] = useState("");
  const [watermarkColor, setWatermarkColor] = useState("#64748b");
  const [watermarkOpacity, setWatermarkOpacity] = useState(0.22);
  const [pageNumbersEnabled, setPageNumbersEnabled] = useState(false);
  const [pageNumbersPos, setPageNumbersPos] = useState("bottom-center");
  const [metaTitle, setMetaTitle] = useState("");
  const [metaAuthor, setMetaAuthor] = useState("");
  const [metaSubject, setMetaSubject] = useState("");
  const [metaKeywords, setMetaKeywords] = useState("");

  const canvasOverlayRef = useRef<HTMLDivElement | null>(null);

  const loadPdfFile = async (targetFile: File, pw?: string) => {
    setLoading(true);
    setStatusMsg(null);
    try {
      const info = await inspectPdf(targetFile, pw);
      setFile(targetFile);
      setInspectData(info);

      if (info.locked) {
        setNeedsPasswordPrompt(true);
        setStatusMsg({ type: "info", text: "This PDF requires a user password to open." });
        setLoading(false);
        return;
      }

      setNeedsPasswordPrompt(false);
      const slots: PageSlot[] = info.pages.map((p, idx) => ({
        id: `slot-${idx}-${Date.now()}`,
        sourceIndex: p.index,
        rotationDelta: 0,
        width: p.width,
        height: p.height,
      }));
      setPageSlots(slots);
      setCurrentSlotIdx(0);
      setOperations([]);
      setSelectedTextLine(null);
      setMetaTitle(info.metadata.title || "");
      setMetaAuthor(info.metadata.author || "");
      setMetaSubject(info.metadata.subject || "");
      setMetaKeywords(info.metadata.keywords || "");

      if (info.is_restricted) {
        setStatusMsg({
          type: "info",
          text: "Restricted PDF detected! You can edit immediately here or click 'Unlock & Download Clean PDF' to remove all edit/copy/print locks.",
        });
      } else {
        setStatusMsg({ type: "ok", text: `Loaded ${info.page_count} page(s) ready for editing.` });
      }
    } catch (e: unknown) {
      setStatusMsg({ type: "err", text: e instanceof Error ? e.message : "Failed to load PDF." });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    const slot = pageSlots[currentSlotIdx];
    if (!file || !slot || inspectData?.locked) {
      setPageImgUrl(null);
      return;
    }
    if (slot.sourceIndex < 0) {
      setPageImgUrl(null);
      return;
    }
    renderPdfPage(file, slot.sourceIndex, 144, password || undefined, slot.rotationDelta)
      .then((url) => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        setPageImgUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return url;
        });
      })
      .catch((err) => {
        if (active) setStatusMsg({ type: "err", text: err.message });
      });
    return () => {
      active = false;
    };
  }, [file, currentSlotIdx, pageSlots, inspectData?.locked, password]);

  const currentSlot = pageSlots[currentSlotIdx];
  const currentSourcePage =
    currentSlot && currentSlot.sourceIndex >= 0 && inspectData
      ? inspectData.pages[currentSlot.sourceIndex]
      : null;

  const getPdfCoords = (e: React.MouseEvent): { x: number; y: number } => {
    const el = canvasOverlayRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    return {
      x: Math.max(0, (e.clientX - rect.left) / zoom),
      y: Math.max(0, (e.clientY - rect.top) / zoom),
    };
  };

  const handleUnlockDownload = async () => {
    if (!file) return;
    setSaving(true);
    try {
      const { blob, filename } = await unlockPdf(file, password || undefined);
      triggerDownload(blob, filename);
      // Also reload unlocked file into editor!
      const unlockedFile = new File([blob], filename, { type: "application/pdf" });
      await loadPdfFile(unlockedFile);
      setStatusMsg({ type: "ok", text: "Restrictions removed! Unlocked PDF downloaded and loaded." });
    } catch (e: unknown) {
      setStatusMsg({ type: "err", text: e instanceof Error ? e.message : "Unlock failed" });
    } finally {
      setSaving(false);
    }
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if (!currentSlot) return;
    const pt = getPdfCoords(e);

    if (activeTool === "add_text") {
      setPendingTextPos(pt);
      setPendingTextValue("");
      return;
    }

    if (activeTool === "image" && pendingImageDataUrl) {
      setOperations((prev) => [
        ...prev,
        {
          id: `op-${Date.now()}`,
          type: "image",
          page: currentSlotIdx,
          x: pt.x,
          y: pt.y,
          width: 160,
          height: 80,
          dataUrl: pendingImageDataUrl,
        },
      ]);
      setStatusMsg({ type: "ok", text: "Image/signature stamped on page." });
      return;
    }

    if (activeTool === "draw") {
      setIsDrawing(true);
      setDrawPoints([[pt.x, pt.y]]);
      return;
    }

    if (["rect", "circle", "line", "highlight", "whiteout", "redact"].includes(activeTool)) {
      setDragStart(pt);
      setDragCurrent(pt);
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    const pt = getPdfCoords(e);
    if (isDrawing && activeTool === "draw") {
      setDrawPoints((prev) => [...prev, [pt.x, pt.y]]);
      return;
    }
    if (dragStart) {
      setDragCurrent(pt);
    }
  };

  const handleMouseUp = () => {
    if (isDrawing && activeTool === "draw") {
      setIsDrawing(false);
      if (drawPoints.length >= 2) {
        setOperations((prev) => [
          ...prev,
          {
            id: `op-${Date.now()}`,
            type: "draw",
            page: currentSlotIdx,
            points: drawPoints,
            color: strokeColor,
            strokeWidth,
          },
        ]);
      }
      setDrawPoints([]);
      return;
    }

    if (dragStart && dragCurrent) {
      const x = Math.min(dragStart.x, dragCurrent.x);
      const y = Math.min(dragStart.y, dragCurrent.y);
      const w = Math.abs(dragCurrent.x - dragStart.x);
      const h = Math.abs(dragCurrent.y - dragStart.y);

      if (activeTool === "line" && (w > 4 || h > 4)) {
        setOperations((prev) => [
          ...prev,
          {
            id: `op-${Date.now()}`,
            type: "line",
            page: currentSlotIdx,
            x1: dragStart.x,
            y1: dragStart.y,
            x2: dragCurrent.x,
            y2: dragCurrent.y,
            color: strokeColor,
            strokeWidth,
          },
        ]);
      } else if (w > 5 && h > 5) {
        setOperations((prev) => [
          ...prev,
          {
            id: `op-${Date.now()}`,
            type: activeTool,
            page: currentSlotIdx,
            x,
            y,
            width: w,
            height: h,
            color: activeTool === "highlight" ? "#facc15" : strokeColor,
            strokeWidth,
            opacity: activeTool === "highlight" ? 0.35 : 1,
          },
        ]);
      }
      setDragStart(null);
      setDragCurrent(null);
    }
  };

  const commitAddText = () => {
    if (!pendingTextPos || !pendingTextValue.trim()) {
      setPendingTextPos(null);
      return;
    }
    setOperations((prev) => [
      ...prev,
      {
        id: `op-${Date.now()}`,
        type: "text",
        page: currentSlotIdx,
        x: pendingTextPos.x,
        y: pendingTextPos.y,
        text: pendingTextValue,
        fontSize,
        fontFamily,
        color: textColor,
        bold,
        italic,
      },
    ]);
    setPendingTextPos(null);
    setPendingTextValue("");
  };

  const commitReplaceText = () => {
    if (!selectedTextLine) return;
    setOperations((prev) => [
      ...prev,
      {
        id: `op-${Date.now()}`,
        type: "replace_text",
        page: currentSlotIdx,
        bbox: selectedTextLine.bbox,
        text: replaceTextValue,
        fontSize: Math.max(7, Math.round(selectedTextLine.size || fontSize)),
        fontFamily,
        color: textColor,
        bgColor,
        bold,
        italic,
      },
    ]);
    setSelectedTextLine(null);
    setReplaceTextValue("");
    setStatusMsg({ type: "ok", text: "Text replacement queued. Click 'Save & Download PDF' to export." });
  };

  // Page Organizer actions
  const rotateSlot = (idx: number) => {
    setPageSlots((prev) =>
      prev.map((s, i) =>
        i === idx
          ? { ...s, rotationDelta: (s.rotationDelta + 90) % 360, width: s.height, height: s.width }
          : s
      )
    );
  };

  const moveSlot = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= pageSlots.length) return;
    setPageSlots((prev) => {
      const next = [...prev];
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    });
    setCurrentSlotIdx(target);
  };

  const duplicateSlot = (idx: number) => {
    const src = pageSlots[idx];
    const copy: PageSlot = { ...src, id: `slot-dup-${Date.now()}` };
    setPageSlots((prev) => [...prev.slice(0, idx + 1), copy, ...prev.slice(idx + 1)]);
  };

  const addBlankPage = () => {
    const ref = currentSlot || { width: 595, height: 842 };
    const blank: PageSlot = {
      id: `slot-blank-${Date.now()}`,
      sourceIndex: -1,
      rotationDelta: 0,
      width: ref.width,
      height: ref.height,
    };
    setPageSlots((prev) => [...prev, blank]);
    setCurrentSlotIdx(pageSlots.length);
  };

  const deleteSlot = (idx: number) => {
    if (pageSlots.length <= 1) return;
    setPageSlots((prev) => prev.filter((_, i) => i !== idx));
    setCurrentSlotIdx((c) => Math.max(0, Math.min(c, pageSlots.length - 2)));
  };

  const handleSavePdf = async () => {
    if (!file) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const payload = {
        operations,
        page_actions: pageSlots.map((s) => ({
          source_index: s.sourceIndex,
          rotation_delta: s.rotationDelta,
          width: s.width,
          height: s.height,
        })),
        watermark: watermarkText.trim()
          ? { text: watermarkText.trim(), color: watermarkColor, opacity: watermarkOpacity, fontSize: 44 }
          : null,
        page_numbers: pageNumbersEnabled
          ? { enabled: true, position: pageNumbersPos, format: "Page {n} of {total}" }
          : null,
        metadata: {
          title: metaTitle,
          author: metaAuthor,
          subject: metaSubject,
          keywords: metaKeywords,
        },
      };
      const { blob, filename } = await applyPdfEdits(file, payload, password || undefined);
      triggerDownload(blob, filename);
      setStatusMsg({
        type: "ok",
        text: `Saved edited unrestricted PDF (${formatBytes(blob.size)})!`,
      });
    } catch (e: unknown) {
      setStatusMsg({ type: "err", text: e instanceof Error ? e.message : "Failed to save PDF." });
    } finally {
      setSaving(false);
    }
  };

  // Signature Canvas handlers
  const startSigDraw = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const c = sigCanvasRef.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const r = c.getBoundingClientRect();
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 2.6;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(e.clientX - r.left, e.clientY - r.top);
    setSigDrawing(true);
  };

  const moveSigDraw = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!sigDrawing) return;
    const c = sigCanvasRef.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const r = c.getBoundingClientRect();
    ctx.lineTo(e.clientX - r.left, e.clientY - r.top);
    ctx.stroke();
  };

  const finishSig = () => {
    const c = sigCanvasRef.current;
    if (!c) return;
    const dataUrl = c.toDataURL("image/png");
    setPendingImageDataUrl(dataUrl);
    setActiveTool("image");
    setShowSigModal(false);
    setStatusMsg({ type: "info", text: "Signature ready! Click anywhere on the PDF page to stamp it." });
  };

  const currentOps = operations.filter((op) => op.page === currentSlotIdx);

  return (
    <div className="flex flex-col gap-4">
      {/* Top Upload / Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/80 p-4">
        <div className="flex items-center gap-3">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-600/20 hover:bg-indigo-500 transition">
            <Upload className="h-4 w-4" />
            <span>{file ? "Open Another PDF" : "Upload PDF to Edit (Normal or Restricted)"}</span>
            <input
              type="file"
              accept=".pdf,application/pdf"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) loadPdfFile(f);
              }}
            />
          </label>
          {file && inspectData && (
            <div className="text-sm">
              <div className="font-medium text-slate-100">{inspectData.filename}</div>
              <div className="text-xs text-slate-400">
                {inspectData.page_count} page(s) · {formatBytes(file.size)}
              </div>
            </div>
          )}
        </div>

        {inspectData && !inspectData.locked && (
          <div className="flex flex-wrap items-center gap-2">
            {inspectData.is_restricted ? (
              <button
                onClick={handleUnlockDownload}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-500/25 transition"
              >
                <LockOpen className="h-4 w-4" />
                Unlock & Download Clean PDF
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300">
                <ShieldCheck className="h-4 w-4" /> Unrestricted & Editable
              </span>
            )}

            <button
              onClick={() => setShowAdvanced((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                showAdvanced
                  ? "border-indigo-500 bg-indigo-500/20 text-indigo-200"
                  : "border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
              }`}
            >
              <SlidersHorizontal className="h-4 w-4" />
              Watermark / Page # / Metadata
            </button>

            <button
              onClick={() => setOperations((prev) => prev.slice(0, -1))}
              disabled={operations.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
            >
              <Undo2 className="h-4 w-4" />
              Undo ({operations.length})
            </button>

            <button
              onClick={handleSavePdf}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-emerald-600/20 hover:bg-emerald-500 disabled:opacity-50 transition"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              Save & Download PDF
            </button>
          </div>
        )}
      </div>

      {/* Password Prompt if User-Open-Locked */}
      {needsPasswordPrompt && file && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-500/40 bg-amber-950/30 p-4">
          <Lock className="h-5 w-5 text-amber-400" />
          <span className="text-sm text-amber-200">Enter PDF password to open & edit:</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="PDF Password"
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-white outline-none focus:border-indigo-500"
          />
          <button
            onClick={() => loadPdfFile(file, password)}
            className="rounded-lg bg-amber-500 px-4 py-1.5 text-sm font-semibold text-slate-950 hover:bg-amber-400"
          >
            Unlock & Open
          </button>
        </div>
      )}

      {/* Permission Badges Bar */}
      {inspectData && !inspectData.locked && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/50 px-4 py-2.5 text-xs">
          <span className="font-semibold text-slate-400 mr-1">PDF Permissions:</span>
          {Object.entries(inspectData.permissions).map(([k, allowed]) => (
            <span
              key={k}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium capitalize ${
                allowed
                  ? "bg-emerald-500/10 text-emerald-300 border border-emerald-500/20"
                  : "bg-rose-500/15 text-rose-300 border border-rose-500/30"
              }`}
            >
              {allowed ? <ShieldCheck className="h-3 w-3" /> : <ShieldAlert className="h-3 w-3" />}
              {k}: {allowed ? "Allowed" : "Restricted (Bypassed on Save)"}
            </span>
          ))}
        </div>
      )}

      {statusMsg && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-sm ${
            statusMsg.type === "err"
              ? "border-rose-500/40 bg-rose-500/10 text-rose-200"
              : statusMsg.type === "ok"
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
              : "border-indigo-500/40 bg-indigo-500/10 text-indigo-200"
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      {/* Advanced Watermark / Page Numbers / Metadata Panel */}
      {showAdvanced && inspectData && !inspectData.locked && (
        <div className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-800 bg-slate-900/90 p-4 md:grid-cols-3">
          <div className="space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-indigo-400">Watermark</h4>
            <input
              type="text"
              value={watermarkText}
              onChange={(e) => setWatermarkText(e.target.value)}
              placeholder="e.g. CONFIDENTIAL"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white"
            />
            <div className="flex items-center gap-3 text-xs text-slate-300">
              <label className="flex items-center gap-1.5">
                Color
                <input type="color" value={watermarkColor} onChange={(e) => setWatermarkColor(e.target.value)} />
              </label>
              <label className="flex items-center gap-1.5 flex-1">
                Opacity ({Math.round(watermarkOpacity * 100)}%)
                <input
                  type="range"
                  min={0.05}
                  max={0.8}
                  step={0.05}
                  value={watermarkOpacity}
                  onChange={(e) => setWatermarkOpacity(Number(e.target.value))}
                  className="w-full"
                />
              </label>
            </div>
          </div>

          <div className="space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-indigo-400">Page Numbers</h4>
            <label className="flex items-center gap-2 text-sm text-slate-200">
              <input
                type="checkbox"
                checked={pageNumbersEnabled}
                onChange={(e) => setPageNumbersEnabled(e.target.checked)}
                className="rounded"
              />
              Add "Page N of Total"
            </label>
            <select
              value={pageNumbersPos}
              onChange={(e) => setPageNumbersPos(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white"
            >
              <option value="bottom-center">Bottom Center</option>
              <option value="bottom-right">Bottom Right</option>
              <option value="bottom-left">Bottom Left</option>
              <option value="top-center">Top Center</option>
              <option value="top-right">Top Right</option>
            </select>
          </div>

          <div className="space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-indigo-400">PDF Metadata</h4>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={metaTitle}
                onChange={(e) => setMetaTitle(e.target.value)}
                placeholder="Title"
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white"
              />
              <input
                value={metaAuthor}
                onChange={(e) => setMetaAuthor(e.target.value)}
                placeholder="Author"
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white"
              />
              <input
                value={metaSubject}
                onChange={(e) => setMetaSubject(e.target.value)}
                placeholder="Subject"
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white"
              />
              <input
                value={metaKeywords}
                onChange={(e) => setMetaKeywords(e.target.value)}
                placeholder="Keywords"
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white"
              />
            </div>
          </div>
        </div>
      )}

      {/* Main Editor Workspace */}
      {!file && !loading && (
        <label className="flex cursor-pointer flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed border-slate-700 bg-slate-900/40 py-20 text-center hover:border-indigo-500/70 hover:bg-slate-900/70 transition">
          <div className="rounded-2xl bg-indigo-500/15 p-4 text-indigo-400">
            <Upload className="h-10 w-10" />
          </div>
          <div>
            <p className="text-lg font-semibold text-slate-100">Drop or click to open any PDF in Studio Editor</p>
            <p className="mt-1 text-sm text-slate-400">
              Supports normal &amp; permission-restricted PDFs · Edit existing text, add signatures, redact, highlight, reorder &amp; rotate pages
            </p>
          </div>
          <input
            type="file"
            accept=".pdf,application/pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) loadPdfFile(f);
            }}
          />
        </label>
      )}

      {loading && (
        <div className="flex items-center justify-center gap-3 py-20 text-slate-300">
          <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
          <span>Inspecting PDF structure and text layers...</span>
        </div>
      )}

      {file && inspectData && !inspectData.locked && pageSlots.length > 0 && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left Page Organizer Sidebar */}
          <div className="lg:col-span-3 flex flex-col gap-2 rounded-2xl border border-slate-800 bg-slate-900/70 p-3 max-h-[760px] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Pages ({pageSlots.length})
              </span>
              <button
                onClick={addBlankPage}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-xs font-medium text-indigo-300 hover:bg-slate-700"
              >
                <FilePlus2 className="h-3.5 w-3.5" /> + Blank
              </button>
            </div>
            {pageSlots.map((slot, idx) => (
              <div
                key={slot.id}
                onClick={() => {
                  setCurrentSlotIdx(idx);
                  setSelectedTextLine(null);
                }}
                className={`cursor-pointer rounded-xl border p-2.5 transition ${
                  idx === currentSlotIdx
                    ? "border-indigo-500 bg-indigo-500/15"
                    : "border-slate-800 bg-slate-950/60 hover:border-slate-700"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-200">
                    Page {idx + 1}{" "}
                    <span className="text-slate-500">
                      {slot.sourceIndex < 0 ? "(Blank)" : `(Src #${slot.sourceIndex + 1})`}
                    </span>
                  </span>
                  {slot.rotationDelta > 0 && (
                    <span className="text-[10px] rounded bg-indigo-500/20 px-1.5 py-0.5 text-indigo-300">
                      {slot.rotationDelta}°
                    </span>
                  )}
                </div>
                <div className="mt-2 flex items-center gap-1">
                  <button
                    title="Move Up"
                    onClick={(e) => {
                      e.stopPropagation();
                      moveSlot(idx, -1);
                    }}
                    className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    title="Move Down"
                    onClick={(e) => {
                      e.stopPropagation();
                      moveSlot(idx, 1);
                    }}
                    className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    title="Rotate 90°"
                    onClick={(e) => {
                      e.stopPropagation();
                      rotateSlot(idx);
                    }}
                    className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                  </button>
                  <button
                    title="Duplicate Page"
                    onClick={(e) => {
                      e.stopPropagation();
                      duplicateSlot(idx);
                    }}
                    className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  <button
                    title="Delete Page"
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteSlot(idx);
                    }}
                    className="ml-auto rounded p-1 text-rose-400 hover:bg-rose-500/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Center Toolbar + Canvas */}
          <div className="lg:col-span-9 flex flex-col gap-3">
            {/* Editing Tools Strip */}
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-800 bg-slate-900/80 p-2.5">
              {(
                [
                  { id: "edit_text", label: "Edit Existing Text", icon: MousePointer2 },
                  { id: "add_text", label: "Add Text", icon: Type },
                  { id: "draw", label: "Draw", icon: PenTool },
                  { id: "highlight", label: "Highlight", icon: Highlighter },
                  { id: "rect", label: "Rect", icon: Square },
                  { id: "circle", label: "Circle", icon: Circle },
                  { id: "line", label: "Line", icon: Minus },
                  { id: "whiteout", label: "Whiteout", icon: Eraser },
                  { id: "redact", label: "Redact", icon: EyeOff },
                ] as { id: ToolType; label: string; icon: React.ComponentType<{ className?: string }> }[]
              ).map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    onClick={() => setActiveTool(t.id)}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                      activeTool === t.id
                        ? "bg-indigo-600 text-white shadow"
                        : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {t.label}
                  </button>
                );
              })}

              <button
                onClick={() => setShowSigModal(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-slate-700"
              >
                <FileSignature className="h-3.5 w-3.5" />
                Signature
              </button>

              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-slate-800 px-3 py-1.5 text-xs font-semibold text-sky-300 hover:bg-slate-700">
                <ImagePlus className="h-3.5 w-3.5" />
                Image
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const imgFile = e.target.files?.[0];
                    if (!imgFile) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      setPendingImageDataUrl(String(reader.result));
                      setActiveTool("image");
                      setStatusMsg({ type: "info", text: "Click anywhere on the page to place your image." });
                    };
                    reader.readAsDataURL(imgFile);
                  }}
                />
              </label>

              {/* Style controls */}
              <div className="ml-auto flex flex-wrap items-center gap-2 border-l border-slate-700 pl-2 text-xs">
                <label className="flex items-center gap-1 text-slate-300">
                  Text
                  <input type="color" value={textColor} onChange={(e) => setTextColor(e.target.value)} className="h-6 w-6 rounded cursor-pointer" />
                </label>
                <label className="flex items-center gap-1 text-slate-300">
                  Stroke
                  <input type="color" value={strokeColor} onChange={(e) => setStrokeColor(e.target.value)} className="h-6 w-6 rounded cursor-pointer" />
                </label>
                <select
                  value={fontFamily}
                  onChange={(e) => setFontFamily(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
                >
                  <option value="helv">Helvetica</option>
                  <option value="times">Times Roman</option>
                  <option value="cour">Courier Mono</option>
                </select>
                <input
                  type="number"
                  min={6}
                  max={72}
                  value={fontSize}
                  onChange={(e) => setFontSize(Number(e.target.value))}
                  className="w-14 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
                  title="Font Size"
                />
                <button
                  onClick={() => setBold((b) => !b)}
                  className={`rounded px-2 py-1 font-bold ${bold ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-300"}`}
                >
                  B
                </button>
                <button
                  onClick={() => setItalic((i) => !i)}
                  className={`rounded px-2 py-1 italic ${italic ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-300"}`}
                >
                  I
                </button>
                <div className="flex items-center gap-1 border-l border-slate-700 pl-2">
                  <button
                    onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.15).toFixed(2)))}
                    className="rounded bg-slate-800 p-1 hover:bg-slate-700"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <span className="w-11 text-center text-slate-300">{Math.round(zoom * 100)}%</span>
                  <button
                    onClick={() => setZoom((z) => Math.min(2.2, +(z + 0.15).toFixed(2)))}
                    className="rounded bg-slate-800 p-1 hover:bg-slate-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Inline Existing Text Editor Bar */}
            {selectedTextLine && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-indigo-500/50 bg-indigo-950/40 p-3">
                <span className="text-xs font-semibold text-indigo-300">Editing PDF Text Line:</span>
                <input
                  type="text"
                  value={replaceTextValue}
                  onChange={(e) => setReplaceTextValue(e.target.value)}
                  className="flex-1 min-w-[220px] rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white"
                />
                <label className="flex items-center gap-1 text-xs text-slate-300">
                  Fill BG
                  <input type="color" value={bgColor} onChange={(e) => setBgColor(e.target.value)} />
                </label>
                <button
                  onClick={commitReplaceText}
                  className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                >
                  Apply Replacement
                </button>
                <button
                  onClick={() => setSelectedTextLine(null)}
                  className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
                >
                  Cancel
                </button>
              </div>
            )}

            {/* Inline Add Text Input */}
            {pendingTextPos && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-500/50 bg-emerald-950/30 p-3">
                <span className="text-xs font-semibold text-emerald-300">
                  New Text at ({Math.round(pendingTextPos.x)}, {Math.round(pendingTextPos.y)}):
                </span>
                <input
                  type="text"
                  autoFocus
                  value={pendingTextValue}
                  onChange={(e) => setPendingTextValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitAddText();
                  }}
                  placeholder="Type text to insert..."
                  className="flex-1 min-w-[220px] rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white"
                />
                <button
                  onClick={commitAddText}
                  className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  Insert Text
                </button>
                <button
                  onClick={() => setPendingTextPos(null)}
                  className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-300"
                >
                  Cancel
                </button>
              </div>
            )}

            {/* Page Canvas Area */}
            <div className="flex justify-center overflow-auto rounded-2xl border border-slate-800 bg-slate-950 p-6 min-h-[600px]">
              {currentSlot && (
                <div
                  ref={canvasOverlayRef}
                  onMouseDown={handleMouseDown}
                  onMouseMove={handleMouseMove}
                  onMouseUp={handleMouseUp}
                  style={{
                    width: currentSlot.width * zoom,
                    height: currentSlot.height * zoom,
                  }}
                  className={`relative bg-white shadow-2xl select-none ${
                    activeTool === "edit_text" ? "cursor-default" : "cursor-crosshair"
                  }`}
                >
                  {pageImgUrl && (
                    <img
                      src={pageImgUrl}
                      alt="PDF Page"
                      draggable={false}
                      className="h-full w-full pointer-events-none"
                    />
                  )}

                  {/* Clickable existing text blocks when in Edit Existing Text mode */}
                  {activeTool === "edit_text" &&
                    currentSourcePage?.text_lines.map((line, i) => {
                      const [ox0, oy0, ox1, oy1] = line.bbox;
                      const W0 = currentSourcePage.width;
                      const H0 = currentSourcePage.height;
                      const rot = currentSlot.rotationDelta % 360;
                      let [x0, y0, x1, y1] = [ox0, oy0, ox1, oy1];
                      if (rot === 90) {
                        [x0, y0, x1, y1] = [H0 - oy1, ox0, H0 - oy0, ox1];
                      } else if (rot === 180) {
                        [x0, y0, x1, y1] = [W0 - ox1, H0 - oy1, W0 - ox0, H0 - oy0];
                      } else if (rot === 270) {
                        [x0, y0, x1, y1] = [oy0, W0 - ox1, oy1, W0 - ox0];
                      }
                      const rotatedLine: PdfTextLine = { ...line, bbox: [x0, y0, x1, y1] };
                      return (
                        <div
                          key={i}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            setSelectedTextLine(rotatedLine);
                            setReplaceTextValue(line.text);
                            setTextColor(line.color || "#111827");
                            setFontSize(Math.max(8, Math.round(line.size || 12)));
                          }}
                          title={`Click to edit: "${line.text}"`}
                          style={{
                            left: x0 * zoom,
                            top: y0 * zoom,
                            width: Math.max(10, (x1 - x0) * zoom),
                            height: Math.max(10, (y1 - y0) * zoom),
                          }}
                          className="absolute border border-transparent hover:border-indigo-500 hover:bg-indigo-500/15 cursor-text transition"
                        />
                      );
                    })}

                  {/* Render queued edit previews */}
                  <svg className="pointer-events-none absolute inset-0 h-full w-full">
                    {currentOps.map((op) => {
                      if (op.type === "draw") {
                        const pts = (op.points as [number, number][])
                          .map((p) => `${p[0] * zoom},${p[1] * zoom}`)
                          .join(" ");
                        return (
                          <polyline
                            key={op.id}
                            points={pts}
                            fill="none"
                            stroke={String(op.color)}
                            strokeWidth={Number(op.strokeWidth) * zoom}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        );
                      }
                      if (op.type === "line") {
                        return (
                          <line
                            key={op.id}
                            x1={Number(op.x1) * zoom}
                            y1={Number(op.y1) * zoom}
                            x2={Number(op.x2) * zoom}
                            y2={Number(op.y2) * zoom}
                            stroke={String(op.color)}
                            strokeWidth={Number(op.strokeWidth) * zoom}
                          />
                        );
                      }
                      if (op.type === "circle") {
                        return (
                          <ellipse
                            key={op.id}
                            cx={(Number(op.x) + Number(op.width) / 2) * zoom}
                            cy={(Number(op.y) + Number(op.height) / 2) * zoom}
                            rx={(Number(op.width) / 2) * zoom}
                            ry={(Number(op.height) / 2) * zoom}
                            fill="none"
                            stroke={String(op.color)}
                            strokeWidth={Number(op.strokeWidth) * zoom}
                          />
                        );
                      }
                      if (["rect", "highlight", "whiteout", "redact"].includes(op.type)) {
                        const fill =
                          op.type === "highlight"
                            ? String(op.color)
                            : op.type === "whiteout"
                            ? "#ffffff"
                            : op.type === "redact"
                            ? "#000000"
                            : "none";
                        return (
                          <rect
                            key={op.id}
                            x={Number(op.x) * zoom}
                            y={Number(op.y) * zoom}
                            width={Number(op.width) * zoom}
                            height={Number(op.height) * zoom}
                            fill={fill}
                            fillOpacity={op.type === "highlight" ? 0.35 : 1}
                            stroke={op.type === "rect" ? String(op.color) : "none"}
                            strokeWidth={Number(op.strokeWidth || 2) * zoom}
                          />
                        );
                      }
                      return null;
                    })}

                    {/* Live freehand stroke */}
                    {isDrawing && drawPoints.length > 1 && (
                      <polyline
                        points={drawPoints.map((p) => `${p[0] * zoom},${p[1] * zoom}`).join(" ")}
                        fill="none"
                        stroke={strokeColor}
                        strokeWidth={strokeWidth * zoom}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    )}

                    {/* Live drag shape */}
                    {dragStart && dragCurrent && activeTool !== "line" && (
                      <rect
                        x={Math.min(dragStart.x, dragCurrent.x) * zoom}
                        y={Math.min(dragStart.y, dragCurrent.y) * zoom}
                        width={Math.abs(dragCurrent.x - dragStart.x) * zoom}
                        height={Math.abs(dragCurrent.y - dragStart.y) * zoom}
                        fill={activeTool === "highlight" ? "#facc15" : "none"}
                        fillOpacity={0.3}
                        stroke={strokeColor}
                        strokeDasharray="4 2"
                        strokeWidth={2}
                      />
                    )}
                    {dragStart && dragCurrent && activeTool === "line" && (
                      <line
                        x1={dragStart.x * zoom}
                        y1={dragStart.y * zoom}
                        x2={dragCurrent.x * zoom}
                        y2={dragCurrent.y * zoom}
                        stroke={strokeColor}
                        strokeWidth={strokeWidth * zoom}
                      />
                    )}
                  </svg>

                  {/* Text & Image Operation Overlays */}
                  {currentOps.map((op) => {
                    if (op.type === "replace_text") {
                      const [bx0, by0, bx1, by1] = op.bbox as [number, number, number, number];
                      return (
                        <div
                          key={op.id}
                          style={{
                            left: bx0 * zoom,
                            top: by0 * zoom,
                            minWidth: (bx1 - bx0) * zoom,
                            minHeight: (by1 - by0) * zoom,
                            backgroundColor: String(op.bgColor || "#ffffff"),
                            color: String(op.color || "#000000"),
                            fontSize: Number(op.fontSize || 12) * zoom,
                            fontWeight: op.bold ? 700 : 400,
                            fontStyle: op.italic ? "italic" : "normal",
                            lineHeight: 1.15,
                          }}
                          className="pointer-events-none absolute whitespace-nowrap px-0.5"
                        >
                          {String(op.text)}
                        </div>
                      );
                    }
                    if (op.type === "text") {
                      return (
                        <div
                          key={op.id}
                          style={{
                            left: Number(op.x) * zoom,
                            top: Number(op.y) * zoom,
                            color: String(op.color || "#111827"),
                            fontSize: Number(op.fontSize || 14) * zoom,
                            fontWeight: op.bold ? 700 : 400,
                            fontStyle: op.italic ? "italic" : "normal",
                            lineHeight: 1.2,
                          }}
                          className="pointer-events-none absolute whitespace-pre"
                        >
                          {String(op.text)}
                        </div>
                      );
                    }
                    if (op.type === "image") {
                      return (
                        <img
                          key={op.id}
                          src={String(op.dataUrl)}
                          alt="Stamp"
                          style={{
                            left: Number(op.x) * zoom,
                            top: Number(op.y) * zoom,
                            width: Number(op.width) * zoom,
                            height: Number(op.height) * zoom,
                          }}
                          className="pointer-events-none absolute object-contain"
                        />
                      );
                    }
                    return null;
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Signature Pad Modal */}
      {showSigModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl">
            <h3 className="text-base font-bold text-white">Draw Your Signature</h3>
            <p className="mt-1 text-xs text-slate-400">Draw below, then click Use Signature and tap the PDF page.</p>
            <canvas
              ref={sigCanvasRef}
              width={400}
              height={160}
              onMouseDown={startSigDraw}
              onMouseMove={moveSigDraw}
              onMouseUp={() => setSigDrawing(false)}
              onMouseLeave={() => setSigDrawing(false)}
              className="mt-3 w-full cursor-crosshair rounded-xl border border-slate-600 bg-white"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => {
                  const c = sigCanvasRef.current;
                  c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
                }}
                className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                Clear
              </button>
              <button
                onClick={() => setShowSigModal(false)}
                className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                onClick={finishSig}
                className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                Use Signature
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
