import React, { useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Calculator,
  Download,
  Loader2,
  Upload,
} from "lucide-react";
import {
  formatBytes,
  triggerDownload,
  universalCompressFile,
  universalIncreaseFileSize,
} from "../utils/api";

export default function SizeOptimizerView() {
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"decrease" | "increase">("decrease");
  const [binaryUnits, setBinaryUnits] = useState(true);

  // Decrease options (universal: PDF, Images, DOCX, PPTX, XLSX, Any)
  const [preset, setPreset] = useState("balanced");
  const [useExactCompressTarget, setUseExactCompressTarget] = useState(false);
  const [compressTargetVal, setCompressTargetVal] = useState(250);
  const [compressTargetUnit, setCompressTargetUnit] = useState("KB");
  const [customDpi, setCustomDpi] = useState(120);
  const [jpegQuality, setJpegQuality] = useState(72);
  const [widthPx, setWidthPx] = useState("");
  const [heightPx, setHeightPx] = useState("");
  const [scalePct, setScalePct] = useState(100);
  const [outputImageFmt, setOutputImageFmt] = useState("");
  const [grayscale, setGrayscale] = useState(false);
  const [stripMetadata, setStripMetadata] = useState(true);

  // Increase options (KB -> MB -> GB)
  const [increaseVal, setIncreaseVal] = useState(5);
  const [increaseUnit, setIncreaseUnit] = useState<"KB" | "MB" | "GB">("MB");
  const [upscaleDpi, setUpscaleDpi] = useState(300);
  const [incWidthPx, setIncWidthPx] = useState("");
  const [incHeightPx, setIncHeightPx] = useState("");
  const [incQuality, setIncQuality] = useState(98);

  // Quick Unit Converter
  const [calcValue, setCalcValue] = useState<number>(1);
  const [calcUnit, setCalcUnit] = useState<"B" | "KB" | "MB" | "GB">("GB");

  const [busy, setBusy] = useState(false);
  const [resultInfo, setResultInfo] = useState<{
    original: number;
    output: number;
    filename: string;
    extra?: string;
  } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const ext = file?.name.split(".").pop()?.toLowerCase() || "";
  const isImage = ["png", "jpg", "jpeg", "webp", "bmp", "tif", "tiff", "gif", "ico"].includes(ext);

  const base = binaryUnits ? 1024 : 1000;
  const calcBytes = (() => {
    const mult = { B: 1, KB: base, MB: base ** 2, GB: base ** 3 }[calcUnit];
    return calcValue * mult;
  })();

  const handleCompress = async () => {
    if (!file) return;
    setBusy(true);
    setErr(null);
    setResultInfo(null);
    try {
      const { blob, filename, info } = await universalCompressFile(file, {
        preset,
        target_value: useExactCompressTarget ? compressTargetVal : undefined,
        target_unit: compressTargetUnit,
        binary_units: binaryUnits,
        dpi: customDpi,
        jpeg_quality: jpegQuality,
        width: widthPx ? Number(widthPx) : undefined,
        height: heightPx ? Number(heightPx) : undefined,
        scale_pct: scalePct !== 100 ? scalePct : undefined,
        strip_metadata: stripMetadata,
        grayscale,
        output_format: outputImageFmt || undefined,
        password: password || undefined,
      });
      triggerDownload(blob, filename);
      const resDetail =
        info?.width && info?.height ? `Resolution: ${info.width}×${info.height}px @ ${info.dpi || customDpi} DPI` : undefined;
      setResultInfo({
        original: file.size,
        output: blob.size,
        filename,
        extra: info?.hit_target === false ? "Reached maximum possible compression for this file." : resDetail,
      });
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Compression failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleIncrease = async () => {
    if (!file) return;
    setBusy(true);
    setErr(null);
    setResultInfo(null);
    try {
      const { blob, filename, info } = await universalIncreaseFileSize(file, {
        target_value: increaseVal,
        target_unit: increaseUnit,
        binary_units: binaryUnits,
        upscale_dpi: upscaleDpi,
        width: incWidthPx ? Number(incWidthPx) : undefined,
        height: incHeightPx ? Number(incHeightPx) : undefined,
        quality: incQuality,
        password: password || undefined,
      });
      triggerDownload(blob, filename);
      setResultInfo({
        original: file.size,
        output: blob.size,
        filename,
        extra: typeof info?.note === "string" ? info.note : "Exact target size achieved cleanly.",
      });
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Size expansion failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* File Upload & Unit Standard */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-8 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <label className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border-2 border-dashed border-slate-700 bg-slate-950/60 p-5 hover:border-indigo-500 transition">
            <div className="flex items-center gap-3">
              <div className="rounded-xl bg-indigo-500/15 p-3 text-indigo-400">
                <Upload className="h-6 w-6" />
              </div>
              <div>
                <div className="text-sm font-semibold text-white">
                  {file ? file.name : "Upload ANY File (PDF, Images, PPT, Word, Excel, ZIP, Anything)"}
                </div>
                <div className="text-xs text-slate-400">
                  {file
                    ? `Current Size: ${formatBytes(file.size)} (${file.size.toLocaleString()} bytes) · Type: .${ext.toUpperCase()}`
                    : "Control exact KB / MB / GB size, DPI, Resolution (W×H) & Quality for any file"}
                </div>
              </div>
            </div>
            <span className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200">
              Browse File
            </span>
            <input
              type="file"
              className="hidden"
              onChange={(e) => {
                setFile(e.target.files?.[0] || null);
                setResultInfo(null);
                setErr(null);
              }}
            />
          </label>
        </div>

        <div className="lg:col-span-4 flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-400">Size Unit Base</span>
            <button
              onClick={() => setBinaryUnits((b) => !b)}
              className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-semibold text-indigo-300"
            >
              {binaryUnits ? "Binary (1024 B/KB)" : "Decimal (1000 B/KB)"}
            </button>
          </div>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="PDF Password (if open-locked)"
            className="mt-3 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
          />
        </div>
      </div>

      {/* Mode Tabs */}
      <div className="flex gap-2 rounded-2xl border border-slate-800 bg-slate-900/70 p-2">
        <button
          onClick={() => setMode("decrease")}
          className={`flex flex-1 items-center justify-center gap-2 rounded-xl py-3 text-sm font-semibold transition ${
            mode === "decrease" ? "bg-emerald-600 text-white shadow" : "text-slate-300 hover:bg-slate-800"
          }`}
        >
          <ArrowDownToLine className="h-4 w-4" />
          Decrease File Size (GB / MB → KB)
        </button>
        <button
          onClick={() => setMode("increase")}
          className={`flex flex-1 items-center justify-center gap-2 rounded-xl py-3 text-sm font-semibold transition ${
            mode === "increase" ? "bg-indigo-600 text-white shadow" : "text-slate-300 hover:bg-slate-800"
          }`}
        >
          <ArrowUpFromLine className="h-4 w-4" />
          Increase File Size (KB → MB → GB)
        </button>
      </div>

      {err && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{err}</div>
      )}

      {resultInfo && (
        <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-sm font-bold text-emerald-300">Done! Downloaded {resultInfo.filename}</div>
              <div className="mt-1 text-xs text-slate-300">
                {formatBytes(resultInfo.original)} ({resultInfo.original.toLocaleString()} B) →{" "}
                <strong className="text-white">
                  {formatBytes(resultInfo.output)} ({resultInfo.output.toLocaleString()} B)
                </strong>
              </div>
              {resultInfo.extra && <div className="mt-1 text-xs text-emerald-200/80">{resultInfo.extra}</div>}
            </div>
            <div className="text-right">
              <div className="text-2xl font-black text-emerald-300">
                {resultInfo.output <= resultInfo.original
                  ? `-${Math.round((1 - resultInfo.output / Math.max(1, resultInfo.original)) * 100)}%`
                  : `+${Math.round((resultInfo.output / Math.max(1, resultInfo.original) - 1) * 100)}%`}
              </div>
              <div className="text-[11px] text-slate-400">Size Delta</div>
            </div>
          </div>
        </div>
      )}

      {mode === "decrease" ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { id: "low", label: "Low", sub: "180 DPI · 88% Quality", dpi: 180, q: 88 },
              { id: "balanced", label: "Balanced", sub: "120 DPI · 75% Quality", dpi: 120, q: 75 },
              { id: "strong", label: "Strong", sub: "90 DPI · 58% Quality", dpi: 90, q: 58 },
              { id: "extreme", label: "Extreme", sub: "72 DPI · 42% Quality", dpi: 72, q: 42 },
            ].map((p) => (
              <button
                key={p.id}
                onClick={() => {
                  setPreset(p.id);
                  setCustomDpi(p.dpi);
                  setJpegQuality(p.q);
                  setUseExactCompressTarget(false);
                }}
                className={`rounded-xl border p-3 text-left transition ${
                  !useExactCompressTarget && preset === p.id
                    ? "border-emerald-500 bg-emerald-500/15"
                    : "border-slate-800 bg-slate-950/60 hover:border-slate-700"
                }`}
              >
                <div className="text-sm font-bold text-white">{p.label}</div>
                <div className="text-xs text-slate-400">{p.sub}</div>
              </button>
            ))}
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-4">
            <label className="flex items-center gap-2 text-sm font-semibold text-indigo-300">
              <input
                type="checkbox"
                checked={useExactCompressTarget}
                onChange={(e) => setUseExactCompressTarget(e.target.checked)}
              />
              Compress to Exact Target Size (auto-tunes DPI, Resolution &amp; Quality to fit)
            </label>

            {useExactCompressTarget && (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="number"
                  min={1}
                  step="any"
                  value={compressTargetVal}
                  onChange={(e) => setCompressTargetVal(Number(e.target.value))}
                  className="w-36 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
                />
                <select
                  value={compressTargetUnit}
                  onChange={(e) => setCompressTargetUnit(e.target.value)}
                  className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
                >
                  <option value="KB">KB</option>
                  <option value="MB">MB</option>
                </select>
                {[20, 50, 100, 200, 500].map((kb) => (
                  <button
                    key={kb}
                    onClick={() => {
                      setCompressTargetVal(kb);
                      setCompressTargetUnit("KB");
                    }}
                    className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
                  >
                    {kb} KB
                  </button>
                ))}
                {[1, 2, 5].map((mb) => (
                  <button
                    key={mb}
                    onClick={() => {
                      setCompressTargetVal(mb);
                      setCompressTargetUnit("MB");
                    }}
                    className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
                  >
                    {mb} MB
                  </button>
                ))}
              </div>
            )}

            {/* Resolution, DPI & Quality Controls for All Supported Types */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 text-xs">
              <div>
                <label className="flex justify-between text-slate-300 mb-1">
                  <span>DPI Setting</span>
                  <span>{customDpi} DPI</span>
                </label>
                <input
                  type="number"
                  min={36}
                  max={1200}
                  value={customDpi}
                  onChange={(e) => setCustomDpi(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-white"
                />
              </div>
              <div>
                <label className="flex justify-between text-slate-300 mb-1">
                  <span>Quality</span>
                  <span>{jpegQuality}%</span>
                </label>
                <input
                  type="range"
                  min={10}
                  max={100}
                  value={jpegQuality}
                  onChange={(e) => setJpegQuality(Number(e.target.value))}
                  className="w-full mt-2"
                />
              </div>
              <div>
                <label className="flex justify-between text-slate-300 mb-1">
                  <span>Scale Resolution</span>
                  <span>{scalePct}%</span>
                </label>
                <input
                  type="range"
                  min={10}
                  max={150}
                  step={5}
                  value={scalePct}
                  onChange={(e) => setScalePct(Number(e.target.value))}
                  className="w-full mt-2"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
              <div>
                <label className="block text-slate-400 mb-1">Target Width (px, Images)</label>
                <input
                  type="number"
                  value={widthPx}
                  onChange={(e) => setWidthPx(e.target.value)}
                  placeholder="Auto"
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Target Height (px, Images)</label>
                <input
                  type="number"
                  value={heightPx}
                  onChange={(e) => setHeightPx(e.target.value)}
                  placeholder="Auto"
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-white"
                />
              </div>
              {isImage && (
                <div>
                  <label className="block text-slate-400 mb-1">Output Image Format</label>
                  <select
                    value={outputImageFmt}
                    onChange={(e) => setOutputImageFmt(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-white"
                  >
                    <option value="">Same as input</option>
                    <option value="jpg">JPG (Smallest)</option>
                    <option value="webp">WebP (Modern)</option>
                    <option value="png">PNG (Lossless)</option>
                  </select>
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-4 pt-1 text-xs text-slate-300">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={stripMetadata} onChange={(e) => setStripMetadata(e.target.checked)} />
                Strip Metadata
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={grayscale} onChange={(e) => setGrayscale(e.target.checked)} />
                Grayscale Mode (Smaller Size)
              </label>
            </div>
          </div>

          <button
            onClick={handleCompress}
            disabled={!file || busy}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3 text-sm font-semibold text-white shadow-lg shadow-emerald-600/20 hover:bg-emerald-500 disabled:opacity-40 transition"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            Compress &amp; Download {file ? file.name : "File"}
          </button>
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-5">
          <div>
            <h3 className="text-base font-bold text-white">Increase Any File Size (Exact KB / MB / GB)</h3>
            <p className="mt-1 text-xs text-slate-400">
              Works on PDF, PNG/JPG/WebP/TIFF/BMP, Word (.docx), PowerPoint (.pptx), Excel (.xlsx), ZIP, and any file — writing spec-compliant padding + optional DPI/Resolution upscale.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <input
              type="number"
              min={1}
              step="any"
              value={increaseVal}
              onChange={(e) => setIncreaseVal(Number(e.target.value))}
              className="w-40 rounded-xl border border-slate-700 bg-slate-950 px-4 py-2.5 text-base font-semibold text-white"
            />
            <select
              value={increaseUnit}
              onChange={(e) => setIncreaseUnit(e.target.value as "KB" | "MB" | "GB")}
              className="rounded-xl border border-slate-700 bg-slate-950 px-4 py-2.5 text-base font-semibold text-white"
            >
              <option value="KB">KB</option>
              <option value="MB">MB</option>
              <option value="GB">GB</option>
            </select>

            <div className="flex flex-wrap gap-1.5">
              {[
                { v: 500, u: "KB" as const },
                { v: 2, u: "MB" as const },
                { v: 10, u: "MB" as const },
                { v: 50, u: "MB" as const },
                { v: 100, u: "MB" as const },
                { v: 500, u: "MB" as const },
                { v: 1, u: "GB" as const },
              ].map((p) => (
                <button
                  key={`${p.v}${p.u}`}
                  onClick={() => {
                    setIncreaseVal(p.v);
                    setIncreaseUnit(p.u);
                  }}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                >
                  {p.v} {p.u}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4 text-xs">
            <div>
              <label className="block text-slate-400 mb-1">Target DPI</label>
              <input
                type="number"
                min={0}
                max={1200}
                value={upscaleDpi}
                onChange={(e) => setUpscaleDpi(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Width (px, Images)</label>
              <input
                type="number"
                value={incWidthPx}
                onChange={(e) => setIncWidthPx(e.target.value)}
                placeholder="Original"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Height (px, Images)</label>
              <input
                type="number"
                value={incHeightPx}
                onChange={(e) => setIncHeightPx(e.target.value)}
                placeholder="Original"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Quality ({incQuality}%)</label>
              <input
                type="range"
                min={50}
                max={100}
                value={incQuality}
                onChange={(e) => setIncQuality(Number(e.target.value))}
                className="w-full mt-2.5"
              />
            </div>
          </div>

          <button
            onClick={handleIncrease}
            disabled={!file || busy}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-600/20 hover:bg-indigo-500 disabled:opacity-40 transition"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            Generate {increaseVal} {increaseUnit} File &amp; Download
          </button>
        </div>
      )}

      {/* KB <-> MB <-> GB Live Calculator */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-5">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-200 mb-3">
          <Calculator className="h-4 w-4 text-indigo-400" />
          KB ↔ MB ↔ GB ↔ Bytes Instant Converter ({binaryUnits ? "1024-based KiB/MiB/GiB" : "1000-based KB/MB/GB"})
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="number"
            min={0}
            step="any"
            value={calcValue}
            onChange={(e) => setCalcValue(Number(e.target.value))}
            className="w-36 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
          <select
            value={calcUnit}
            onChange={(e) => setCalcUnit(e.target.value as "B" | "KB" | "MB" | "GB")}
            className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          >
            <option value="B">Bytes</option>
            <option value="KB">KB</option>
            <option value="MB">MB</option>
            <option value="GB">GB</option>
          </select>
          <div className="flex flex-wrap gap-3 text-xs text-slate-300">
            <span className="rounded-lg bg-slate-950 px-3 py-2 border border-slate-800">
              <strong className="text-white">{Math.round(calcBytes).toLocaleString()}</strong> Bytes
            </span>
            <span className="rounded-lg bg-slate-950 px-3 py-2 border border-slate-800">
              <strong className="text-white">{(calcBytes / base).toLocaleString(undefined, { maximumFractionDigits: 4 })}</strong> KB
            </span>
            <span className="rounded-lg bg-slate-950 px-3 py-2 border border-slate-800">
              <strong className="text-white">{(calcBytes / base ** 2).toLocaleString(undefined, { maximumFractionDigits: 4 })}</strong> MB
            </span>
            <span className="rounded-lg bg-slate-950 px-3 py-2 border border-slate-800">
              <strong className="text-white">{(calcBytes / base ** 3).toLocaleString(undefined, { maximumFractionDigits: 6 })}</strong> GB
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
