import React, { useMemo, useState } from "react";
import {
  Code2,
  Download,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Loader2,
  Presentation,
  Upload,
} from "lucide-react";
import {
  convertSnippetToPdf,
  formatBytes,
  triggerDownload,
  universalConvertFiles,
} from "../utils/api";

interface TargetOption {
  id: string;
  label: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}

const ALL_TARGETS: Record<string, TargetOption> = {
  pdf: { id: "pdf", label: "PDF (.pdf)", desc: "Universal document", icon: FileText },
  png: { id: "png", label: "PNG Image", desc: "Lossless raster", icon: ImageIcon },
  jpg: { id: "jpg", label: "JPG Image", desc: "Compact photo", icon: ImageIcon },
  webp: { id: "webp", label: "WebP Image", desc: "Modern web image", icon: ImageIcon },
  bmp: { id: "bmp", label: "BMP Image", desc: "Uncompressed bitmap", icon: ImageIcon },
  tiff: { id: "tiff", label: "TIFF Image", desc: "Print / archive raster", icon: ImageIcon },
  gif: { id: "gif", label: "GIF Image", desc: "Graphics interchange", icon: ImageIcon },
  ico: { id: "ico", label: "ICO Icon", desc: "App / favicon", icon: ImageIcon },
  svg: { id: "svg", label: "SVG Vector", desc: "Scalable vector", icon: Code2 },
  docx: { id: "docx", label: "Word (.docx)", desc: "Editable Word doc", icon: FileText },
  pptx: { id: "pptx", label: "PowerPoint (.pptx)", desc: "Presentation slides", icon: Presentation },
  xlsx: { id: "xlsx", label: "Excel (.xlsx)", desc: "Spreadsheet workbook", icon: FileSpreadsheet },
  csv: { id: "csv", label: "CSV (.csv)", desc: "Comma-separated table", icon: FileSpreadsheet },
  md: { id: "md", label: "Markdown (.md)", desc: "Structured Markdown", icon: FileText },
  html: { id: "html", label: "HTML (.html)", desc: "Web page", icon: Code2 },
  txt: { id: "txt", label: "Plain Text (.txt)", desc: "Extracted text", icon: FileText },
  json: { id: "json", label: "JSON (.json)", desc: "Structured JSON data", icon: Code2 },
};

const TARGET_MAP: Record<string, string[]> = {
  pdf: ["png", "jpg", "webp", "svg", "docx", "pptx", "xlsx", "csv", "md", "html", "txt", "json"],
  image: ["pdf", "png", "jpg", "webp", "bmp", "tiff", "gif", "ico", "docx", "pptx"],
  docx: ["pdf", "png", "jpg", "webp", "pptx", "html", "md", "txt", "json"],
  pptx: ["pdf", "png", "jpg", "webp", "docx", "html", "txt", "json"],
  xlsx: ["pdf", "csv", "png", "jpg", "webp", "json"],
  csv: ["pdf", "xlsx", "png", "jpg", "webp", "json"],
  text: ["pdf", "docx", "html", "txt", "png", "jpg", "webp"],
};

function detectCategory(filename: string): string {
  const ext = filename.split(".").pop()?.toLowerCase() || "";
  if (ext === "pdf") return "pdf";
  if (["png", "jpg", "jpeg", "webp", "bmp", "tif", "tiff", "gif", "ico"].includes(ext)) return "image";
  if (ext === "docx") return "docx";
  if (ext === "pptx" || ext === "ppt") return "pptx";
  if (ext === "xlsx") return "xlsx";
  if (ext === "csv") return "csv";
  return "text";
}

export default function ConverterView() {
  const [tab, setTab] = useState<"universal" | "snippet">("universal");
  const [files, setFiles] = useState<File[]>([]);
  const [targetFormat, setTargetFormat] = useState("png");

  // Quality / Resolution / DPI settings
  const [dpi, setDpi] = useState(150);
  const [quality, setQuality] = useState(92);
  const [width, setWidth] = useState<string>("");
  const [height, setHeight] = useState<string>("");
  const [pages, setPages] = useState("all");
  const [mode, setMode] = useState("structured");
  const [pageSize, setPageSize] = useState("a4");
  const [margin, setMargin] = useState(24);
  const [password, setPassword] = useState("");

  // Snippet state
  const [snippetMode, setSnippetMode] = useState<"markdown" | "html" | "text">("markdown");
  const [snippetName, setSnippetName] = useState("my_document");
  const [snippetContent, setSnippetContent] = useState(
    "# Universal Document Export\n\nConvert **Markdown**, *HTML*, or plain text directly into a formatted PDF.\n\n| Format | Support |\n| --- | --- |\n| PDF / Word / PPT | Full |\n| Images (PNG/JPG/WebP/TIFF) | Full |"
  );

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const sourceCategory = useMemo(() => {
    if (files.length === 0) return "pdf";
    return detectCategory(files[0].name);
  }, [files]);

  const availableTargets = useMemo(() => {
    const ids = TARGET_MAP[sourceCategory] || TARGET_MAP.pdf;
    return ids.map((id) => ALL_TARGETS[id]).filter(Boolean);
  }, [sourceCategory]);

  const onFilesSelected = (selected: File[]) => {
    setFiles(selected);
    setMsg(null);
    if (selected.length > 0) {
      const cat = detectCategory(selected[0].name);
      const validIds = TARGET_MAP[cat] || ["pdf"];
      if (!validIds.includes(targetFormat)) {
        setTargetFormat(validIds[0]);
      }
    }
  };

  const runUniversalConvert = async () => {
    if (files.length === 0) return;
    setBusy(true);
    setMsg(null);
    try {
      const { blob, filename } = await universalConvertFiles(files, {
        target_format: targetFormat,
        dpi,
        quality,
        width: width ? Number(width) : undefined,
        height: height ? Number(height) : undefined,
        pages,
        mode,
        page_size: pageSize,
        margin,
        password: password || undefined,
      });
      triggerDownload(blob, filename);
      setMsg({ type: "ok", text: `Converted → ${filename} (${formatBytes(blob.size)})` });
    } catch (e: unknown) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Conversion failed." });
    } finally {
      setBusy(false);
    }
  };

  const runSnippet = async () => {
    if (!snippetContent.trim()) return;
    setBusy(true);
    setMsg(null);
    try {
      const { blob, filename } = await convertSnippetToPdf(snippetContent, snippetMode, snippetName);
      triggerDownload(blob, filename);
      setMsg({ type: "ok", text: `Generated ${filename} (${formatBytes(blob.size)})` });
    } catch (e: unknown) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Failed." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2 rounded-2xl border border-slate-800 bg-slate-900/70 p-2">
        <button
          onClick={() => {
            setTab("universal");
            setMsg(null);
          }}
          className={`flex-1 min-w-[220px] rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
            tab === "universal" ? "bg-indigo-600 text-white shadow" : "text-slate-300 hover:bg-slate-800"
          }`}
        >
          Universal Any → Any File Converter (PDF, PPT, Word, Excel, Images, Text)
        </button>
        <button
          onClick={() => {
            setTab("snippet");
            setMsg(null);
          }}
          className={`flex-1 min-w-[200px] rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
            tab === "snippet" ? "bg-indigo-600 text-white shadow" : "text-slate-300 hover:bg-slate-800"
          }`}
        >
          Write Markdown / HTML / Text → PDF
        </button>
      </div>

      {msg && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm ${
            msg.type === "ok"
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
              : "border-rose-500/40 bg-rose-500/10 text-rose-200"
          }`}
        >
          {msg.text}
        </div>
      )}

      {tab === "universal" ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Source + Settings */}
          <div className="lg:col-span-5 space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            <h3 className="text-base font-bold text-white">1. Upload Any Source File(s)</h3>
            <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-slate-700 bg-slate-950/60 p-7 text-center hover:border-indigo-500 transition">
              <Upload className="h-8 w-8 text-indigo-400" />
              <span className="text-sm font-medium text-slate-200">
                {files.length > 0
                  ? `${files.length} file(s): ${files.map((f) => f.name).join(", ")}`
                  : "Drop PDF, Word (.docx), PPT (.pptx), Excel (.xlsx), CSV, Images, HTML, MD, or TXT"}
              </span>
              {files.length > 0 && (
                <span className="rounded bg-indigo-500/20 px-2 py-0.5 text-xs text-indigo-300 uppercase">
                  Detected: {sourceCategory} ({formatBytes(files.reduce((a, b) => a + b.size, 0))})
                </span>
              )}
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,.bmp,.tif,.tiff,.gif,.ico,.docx,.pptx,.ppt,.xlsx,.csv,.html,.htm,.md,.txt,.json"
                className="hidden"
                onChange={(e) => onFilesSelected(Array.from(e.target.files || []))}
              />
            </label>

            <div className="space-y-3 pt-1 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">DPI (Resolution)</label>
                  <input
                    type="number"
                    min={36}
                    max={1200}
                    value={dpi}
                    onChange={(e) => setDpi(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Quality ({quality}%)</label>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    value={quality}
                    onChange={(e) => setQuality(Number(e.target.value))}
                    className="w-full mt-2.5"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Custom Width (px, opt.)</label>
                  <input
                    type="number"
                    min={1}
                    value={width}
                    onChange={(e) => setWidth(e.target.value)}
                    placeholder="Auto"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Custom Height (px, opt.)</label>
                  <input
                    type="number"
                    min={1}
                    value={height}
                    onChange={(e) => setHeight(e.target.value)}
                    placeholder="Auto"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Pages (e.g. all, 1-3)</label>
                  <input
                    value={pages}
                    onChange={(e) => setPages(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">PDF Page Size (for IMG→PDF)</label>
                  <select
                    value={pageSize}
                    onChange={(e) => setPageSize(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  >
                    <option value="a4">A4</option>
                    <option value="letter">US Letter</option>
                    <option value="fit">Fit to Image</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Doc/Slide Layout Mode</label>
                  <select
                    value={mode}
                    onChange={(e) => setMode(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  >
                    <option value="structured">Editable Content</option>
                    <option value="visual">Exact Visual Snapshot</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Margin (pt) / Password</label>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={margin}
                      onChange={(e) => setMargin(Number(e.target.value))}
                      className="w-16 rounded-xl border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-white"
                    />
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="PDF Pass"
                      className="flex-1 min-w-0 rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-white"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Right Output Format Matrix */}
          <div className="lg:col-span-7 space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            <h3 className="text-base font-bold text-white">
              2. Choose Target Output Format{" "}
              <span className="text-xs font-normal text-slate-400">
                (Showing formats compatible with {sourceCategory.toUpperCase()})
              </span>
            </h3>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {availableTargets.map((t) => {
                const Icon = t.icon;
                const active = targetFormat === t.id;
                return (
                  <button
                    key={t.id}
                    onClick={() => setTargetFormat(t.id)}
                    className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition ${
                      active
                        ? "border-indigo-500 bg-indigo-500/20 text-white"
                        : "border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    <div className="flex items-center gap-2 font-semibold text-sm">
                      <Icon className={`h-4 w-4 ${active ? "text-indigo-400" : "text-slate-400"}`} />
                      {t.label}
                    </div>
                    <span className="text-[11px] text-slate-400">{t.desc}</span>
                  </button>
                );
              })}
            </div>

            <button
              onClick={runUniversalConvert}
              disabled={files.length === 0 || busy}
              className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-600/25 hover:bg-indigo-500 disabled:opacity-40 transition"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              Convert {files.length > 0 ? files[0].name : "File"} → {targetFormat.toUpperCase()}
            </button>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={snippetMode}
              onChange={(e) => setSnippetMode(e.target.value as "markdown" | "html" | "text")}
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-medium text-white"
            >
              <option value="markdown">Markdown → PDF</option>
              <option value="html">HTML / CSS → PDF</option>
              <option value="text">Plain Text → PDF</option>
            </select>
            <input
              value={snippetName}
              onChange={(e) => setSnippetName(e.target.value)}
              placeholder="Output filename"
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
            <button
              onClick={runSnippet}
              disabled={busy}
              className="ml-auto inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-40"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              Render &amp; Download PDF
            </button>
          </div>
          <textarea
            rows={14}
            value={snippetContent}
            onChange={(e) => setSnippetContent(e.target.value)}
            className="w-full rounded-2xl border border-slate-700 bg-slate-950 p-4 font-mono text-sm text-slate-100 outline-none focus:border-indigo-500"
          />
        </div>
      )}
    </div>
  );
}
