import React, { useEffect, useState } from "react";
import {
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  Plus,
  Presentation,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import {
  convertSnippetToPdf,
  editDocxFile,
  editPptxFile,
  editSheetFile,
  formatBytes,
  inspectDocxFile,
  inspectPptxFile,
  inspectSheetFile,
  triggerDownload,
} from "../utils/api";

interface DocPara {
  index: number;
  text: string;
  style: string;
  bold: boolean;
  italic: boolean;
  font_size: number | null;
  color: string;
  deleted?: boolean;
}

interface PptShape {
  shape_index: number;
  name: string;
  text: string;
  font_size: number;
  color: string;
}

interface PptSlide {
  index: number;
  preview: string | null;
  bg_color: string;
  shapes: PptShape[];
}

export default function DocPptSheetEditorView({
  initialFile,
  modeHint,
}: {
  initialFile?: File | null;
  modeHint?: "docx" | "pptx" | "sheet" | "text";
}) {
  const [file, setFile] = useState<File | null>(initialFile || null);
  const [kind, setKind] = useState<"docx" | "pptx" | "sheet" | "text">(modeHint || "docx");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // DOCX state
  const [paras, setParas] = useState<DocPara[]>([]);
  const [docTables, setDocTables] = useState<{ index: number; rows: string[][] }[]>([]);
  const [addParas, setAddParas] = useState<{ text: string; style: string }[]>([]);
  const [docMeta, setDocMeta] = useState({ title: "", author: "", subject: "" });

  // PPTX state
  const [slides, setSlides] = useState<PptSlide[]>([]);
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [addSlides, setAddSlides] = useState<{ title: string; body: string; bg_color: string }[]>([]);
  const [deletedSlides, setDeletedSlides] = useState<number[]>([]);

  // Shared Find & Replace
  const [findText, setFindText] = useState("");
  const [replaceText, setReplaceText] = useState("");

  // Spreadsheet state
  const [sheets, setSheets] = useState<{ name: string; rows: string[][] }[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);

  // Plain Text / MD / HTML / JSON state
  const [rawText, setRawText] = useState("");

  const loadFile = async (f: File) => {
    const ext = f.name.split(".").pop()?.toLowerCase() || "";
    setFile(f);
    setMsg(null);
    setBusy(true);
    try {
      if (ext === "docx") {
        setKind("docx");
        const res = await inspectDocxFile(f);
        setParas(res.paragraphs || []);
        setDocTables(res.tables || []);
        setAddParas([]);
        setDocMeta(res.metadata || { title: "", author: "", subject: "" });
      } else if (ext === "pptx" || ext === "ppt") {
        setKind("pptx");
        const res = await inspectPptxFile(f);
        setSlides(res.slides || []);
        setActiveSlideIdx(0);
        setAddSlides([]);
        setDeletedSlides([]);
      } else if (ext === "xlsx" || ext === "csv") {
        setKind("sheet");
        const res = await inspectSheetFile(f);
        setSheets(res.sheets || []);
        setActiveSheetIdx(0);
      } else {
        setKind("text");
        const txt = await f.text();
        setRawText(txt);
      }
    } catch (e: unknown) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Failed to load file." });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (initialFile) loadFile(initialFile);
  }, [initialFile]);

  const saveDocx = async (outFmt: "docx" | "pdf") => {
    if (!file) return;
    setBusy(true);
    setMsg(null);
    try {
      const { blob, filename } = await editDocxFile(file, {
        paragraphs: paras,
        add_paragraphs: addParas,
        tables: docTables,
        find_text: findText,
        replace_text: replaceText,
        metadata: docMeta,
        output_format: outFmt,
      });
      triggerDownload(blob, filename);
      setMsg({ type: "ok", text: `Saved ${filename} (${formatBytes(blob.size)})` });
    } catch (e: unknown) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Save failed." });
    } finally {
      setBusy(false);
    }
  };

  const savePptx = async (outFmt: "pptx" | "pdf") => {
    if (!file) return;
    setBusy(true);
    setMsg(null);
    try {
      const { blob, filename } = await editPptxFile(file, {
        slides: slides.map((s) => ({
          index: s.index,
          bg_color: s.bg_color || undefined,
          shapes: s.shapes,
        })),
        add_slides: addSlides,
        delete_slides: deletedSlides,
        find_text: findText,
        replace_text: replaceText,
        output_format: outFmt,
      });
      triggerDownload(blob, filename);
      setMsg({ type: "ok", text: `Saved ${filename} (${formatBytes(blob.size)})` });
    } catch (e: unknown) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Save failed." });
    } finally {
      setBusy(false);
    }
  };

  const saveSheet = async (outFmt: "xlsx" | "csv" | "pdf") => {
    setBusy(true);
    setMsg(null);
    try {
      const { blob, filename } = await editSheetFile(file?.name || "sheet", sheets, outFmt);
      triggerDownload(blob, filename);
      setMsg({ type: "ok", text: `Saved ${filename} (${formatBytes(blob.size)})` });
    } catch (e: unknown) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Save failed." });
    } finally {
      setBusy(false);
    }
  };

  const saveText = async (asPdf: boolean) => {
    setBusy(true);
    setMsg(null);
    try {
      const name = file?.name || "document.txt";
      const ext = name.split(".").pop()?.toLowerCase() || "txt";
      if (asPdf) {
        const mode = ext === "html" || ext === "htm" ? "html" : ext === "md" ? "markdown" : "text";
        const { blob, filename } = await convertSnippetToPdf(rawText, mode, name.replace(/\.[^.]+$/, ""));
        triggerDownload(blob, filename);
        setMsg({ type: "ok", text: `Exported ${filename} (${formatBytes(blob.size)})` });
      } else {
        const blob = new Blob([rawText], { type: "text/plain;charset=utf-8" });
        triggerDownload(blob, name);
        setMsg({ type: "ok", text: `Saved ${name} (${formatBytes(blob.size)})` });
      }
    } catch (e: unknown) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Save failed." });
    } finally {
      setBusy(false);
    }
  };

  const activeSlide = slides[activeSlideIdx];
  const activeSheet = sheets[activeSheetIdx];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/80 p-4">
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500">
          <Upload className="h-4 w-4" />
          {file ? `Loaded: ${file.name}` : "Upload Word (.docx), PPT (.pptx), Excel (.xlsx/.csv), or Text/MD/HTML"}
          <input
            type="file"
            accept=".docx,.pptx,.xlsx,.csv,.txt,.md,.html,.htm,.json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) loadFile(f);
            }}
          />
        </label>

        {file && kind === "docx" && (
          <div className="flex gap-2">
            <button onClick={() => saveDocx("docx")} disabled={busy} className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500">
              <Download className="h-4 w-4" /> Save .DOCX
            </button>
            <button onClick={() => saveDocx("pdf")} disabled={busy} className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500">
              <Download className="h-4 w-4" /> Export .PDF
            </button>
          </div>
        )}

        {file && kind === "pptx" && (
          <div className="flex gap-2">
            <button onClick={() => savePptx("pptx")} disabled={busy} className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500">
              <Download className="h-4 w-4" /> Save .PPTX
            </button>
            <button onClick={() => savePptx("pdf")} disabled={busy} className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500">
              <Download className="h-4 w-4" /> Export .PDF
            </button>
          </div>
        )}

        {file && kind === "sheet" && (
          <div className="flex gap-2">
            <button onClick={() => saveSheet("xlsx")} disabled={busy} className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white">
              <Download className="h-4 w-4" /> Save .XLSX
            </button>
            <button onClick={() => saveSheet("csv")} disabled={busy} className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 px-3.5 py-2 text-xs font-semibold text-white">
              Save .CSV
            </button>
            <button onClick={() => saveSheet("pdf")} disabled={busy} className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white">
              Export .PDF
            </button>
          </div>
        )}

        {file && kind === "text" && (
          <div className="flex gap-2">
            <button onClick={() => saveText(false)} disabled={busy} className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white">
              <Download className="h-4 w-4" /> Save File
            </button>
            <button onClick={() => saveText(true)} disabled={busy} className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white">
              Export .PDF
            </button>
          </div>
        )}
      </div>

      {msg && (
        <div className={`rounded-xl border px-4 py-2.5 text-sm ${msg.type === "ok" ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200" : "border-rose-500/40 bg-rose-500/10 text-rose-200"}`}>
          {msg.text}
        </div>
      )}

      {busy && (
        <div className="flex items-center justify-center gap-2 py-12 text-slate-300">
          <Loader2 className="h-5 w-5 animate-spin text-indigo-400" /> Loading document...
        </div>
      )}

      {!file && !busy && (
        <label className="flex cursor-pointer flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed border-slate-700 bg-slate-900/40 py-20 text-center hover:border-indigo-500 transition">
          <div className="flex gap-3 text-indigo-400">
            <FileText className="h-10 w-10" />
            <Presentation className="h-10 w-10" />
            <FileSpreadsheet className="h-10 w-10" />
          </div>
          <div>
            <p className="text-lg font-semibold text-white">Upload Word, PowerPoint, Excel, CSV, Markdown, HTML or Text</p>
            <p className="mt-1 text-sm text-slate-400">
              Edit paragraphs, slide text boxes, slide backgrounds, spreadsheet cells &amp; export back or as PDF
            </p>
          </div>
          <input
            type="file"
            accept=".docx,.pptx,.xlsx,.csv,.txt,.md,.html,.htm,.json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) loadFile(f);
            }}
          />
        </label>
      )}

      {/* WORD EDITOR */}
      {file && !busy && kind === "docx" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-800 bg-slate-900/70 p-3 text-xs">
            <Search className="h-4 w-4 text-slate-400" />
            <input
              value={findText}
              onChange={(e) => setFindText(e.target.value)}
              placeholder="Find text globally..."
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
            />
            <input
              value={replaceText}
              onChange={(e) => setReplaceText(e.target.value)}
              placeholder="Replace with..."
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
            />
            <button
              onClick={() => setAddParas((prev) => [...prev, { text: "", style: "Normal" }])}
              className="ml-auto inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" /> Add Paragraph
            </button>
          </div>

          <div className="space-y-2.5 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 max-h-[560px] overflow-y-auto">
            {paras.map((p, idx) => (
              <div key={p.index} className={`flex flex-wrap items-start gap-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3 ${p.deleted ? "opacity-40" : ""}`}>
                <select
                  value={p.style}
                  onChange={(e) =>
                    setParas((prev) => prev.map((it, i) => (i === idx ? { ...it, style: e.target.value } : it)))
                  }
                  className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200"
                >
                  <option value="Normal">Normal</option>
                  <option value="Heading 1">Heading 1</option>
                  <option value="Heading 2">Heading 2</option>
                  <option value="Heading 3">Heading 3</option>
                </select>
                <input
                  type="color"
                  value={p.color}
                  onChange={(e) =>
                    setParas((prev) => prev.map((it, i) => (i === idx ? { ...it, color: e.target.value } : it)))
                  }
                  className="h-7 w-7 cursor-pointer"
                />
                <button
                  onClick={() =>
                    setParas((prev) => prev.map((it, i) => (i === idx ? { ...it, bold: !it.bold } : it)))
                  }
                  className={`rounded px-2 py-1 text-xs font-bold ${p.bold ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-300"}`}
                >
                  B
                </button>
                <textarea
                  rows={Math.max(1, Math.min(4, Math.ceil(p.text.length / 80)))}
                  value={p.text}
                  onChange={(e) =>
                    setParas((prev) => prev.map((it, i) => (i === idx ? { ...it, text: e.target.value } : it)))
                  }
                  className="flex-1 min-w-[240px] rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-sm text-white"
                />
                <button
                  onClick={() =>
                    setParas((prev) => prev.map((it, i) => (i === idx ? { ...it, deleted: !it.deleted } : it)))
                  }
                  className="rounded p-1.5 text-rose-400 hover:bg-rose-500/20"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}

            {addParas.map((ap, idx) => (
              <div key={`add-${idx}`} className="flex items-start gap-2 rounded-xl border border-emerald-500/40 bg-emerald-950/20 p-3">
                <select
                  value={ap.style}
                  onChange={(e) => setAddParas((prev) => prev.map((it, i) => (i === idx ? { ...it, style: e.target.value } : it)))}
                  className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
                >
                  <option value="Normal">Normal</option>
                  <option value="Heading 1">Heading 1</option>
                  <option value="Heading 2">Heading 2</option>
                </select>
                <textarea
                  rows={2}
                  value={ap.text}
                  onChange={(e) => setAddParas((prev) => prev.map((it, i) => (i === idx ? { ...it, text: e.target.value } : it)))}
                  placeholder="New paragraph text..."
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white"
                />
              </div>
            ))}

            {docTables.map((tbl, tIdx) => (
              <div key={tIdx} className="rounded-xl border border-slate-800 bg-slate-950 p-3 space-y-2">
                <div className="text-xs font-bold text-indigo-300">Table #{tIdx + 1}</div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-xs">
                    <tbody>
                      {tbl.rows.map((row, rIdx) => (
                        <tr key={rIdx}>
                          {row.map((cell, cIdx) => (
                            <td key={cIdx} className="border border-slate-800 p-1">
                              <input
                                value={cell}
                                onChange={(e) => {
                                  const v = e.target.value;
                                  setDocTables((prev) =>
                                    prev.map((t, ti) =>
                                      ti !== tIdx
                                        ? t
                                        : {
                                            ...t,
                                            rows: t.rows.map((r, ri) => (ri !== rIdx ? r : r.map((c, ci) => (ci !== cIdx ? c : v)))),
                                          }
                                    )
                                  );
                                }}
                                className="w-full bg-transparent px-1.5 py-1 text-white outline-none focus:bg-slate-900"
                              />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* POWERPOINT EDITOR */}
      {file && !busy && kind === "pptx" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-3 space-y-2 rounded-2xl border border-slate-800 bg-slate-900/70 p-3 max-h-[640px] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <span className="text-xs font-bold text-slate-400">SLIDES ({slides.length})</span>
              <button
                onClick={() => setAddSlides((prev) => [...prev, { title: "New Slide", body: "Slide content", bg_color: "#ffffff" }])}
                className="inline-flex items-center gap-1 rounded bg-indigo-600 px-2 py-1 text-xs font-semibold text-white"
              >
                <Plus className="h-3 w-3" /> Slide
              </button>
            </div>
            {slides.map((sl, idx) => {
              const isDel = deletedSlides.includes(sl.index);
              return (
                <div
                  key={sl.index}
                  onClick={() => setActiveSlideIdx(idx)}
                  className={`cursor-pointer rounded-xl border p-2 transition ${
                    idx === activeSlideIdx ? "border-indigo-500 bg-indigo-500/15" : "border-slate-800 bg-slate-950"
                  } ${isDel ? "opacity-40" : ""}`}
                >
                  <div className="flex items-center justify-between text-xs text-slate-300 mb-1.5">
                    <span>Slide {idx + 1}</span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeletedSlides((prev) =>
                          prev.includes(sl.index) ? prev.filter((x) => x !== sl.index) : [...prev, sl.index]
                        );
                      }}
                      className="text-rose-400 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {sl.preview && <img src={sl.preview} alt={`Slide ${idx + 1}`} className="w-full rounded border border-slate-800" />}
                </div>
              );
            })}
          </div>

          <div className="lg:col-span-9 space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input
                value={findText}
                onChange={(e) => setFindText(e.target.value)}
                placeholder="Find across all slides..."
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
              />
              <input
                value={replaceText}
                onChange={(e) => setReplaceText(e.target.value)}
                placeholder="Replace with..."
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
              />
              {activeSlide && (
                <label className="ml-auto flex items-center gap-2 text-slate-300">
                  Slide Background Color
                  <input
                    type="color"
                    value={activeSlide.bg_color || "#ffffff"}
                    onChange={(e) => {
                      const c = e.target.value;
                      setSlides((prev) => prev.map((s, i) => (i === activeSlideIdx ? { ...s, bg_color: c } : s)));
                    }}
                  />
                </label>
              )}
            </div>

            {activeSlide && (
              <div className="space-y-3">
                {activeSlide.preview && (
                  <img src={activeSlide.preview} alt="Active Slide" className="max-h-72 mx-auto rounded-xl border border-slate-700 shadow-xl" />
                )}
                <div className="space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Editable Slide Text Boxes ({activeSlide.shapes.length})
                  </div>
                  {activeSlide.shapes.map((sh, shI) => (
                    <div key={sh.shape_index} className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-950 p-3">
                      <input
                        type="color"
                        value={sh.color}
                        onChange={(e) => {
                          const c = e.target.value;
                          setSlides((prev) =>
                            prev.map((s, i) =>
                              i !== activeSlideIdx
                                ? s
                                : { ...s, shapes: s.shapes.map((x, xi) => (xi === shI ? { ...x, color: c } : x)) }
                            )
                          );
                        }}
                      />
                      <input
                        type="number"
                        min={8}
                        max={72}
                        value={sh.font_size}
                        onChange={(e) => {
                          const sz = Number(e.target.value);
                          setSlides((prev) =>
                            prev.map((s, i) =>
                              i !== activeSlideIdx
                                ? s
                                : { ...s, shapes: s.shapes.map((x, xi) => (xi === shI ? { ...x, font_size: sz } : x)) }
                            )
                          );
                        }}
                        className="w-16 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
                      />
                      <textarea
                        rows={2}
                        value={sh.text}
                        onChange={(e) => {
                          const txt = e.target.value;
                          setSlides((prev) =>
                            prev.map((s, i) =>
                              i !== activeSlideIdx
                                ? s
                                : { ...s, shapes: s.shapes.map((x, xi) => (xi === shI ? { ...x, text: txt } : x)) }
                            )
                          );
                        }}
                        className="flex-1 min-w-[240px] rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-sm text-white"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {addSlides.length > 0 && (
              <div className="space-y-2 border-t border-slate-800 pt-3">
                <div className="text-xs font-bold text-emerald-300">New Slides to Add ({addSlides.length})</div>
                {addSlides.map((ns, idx) => (
                  <div key={idx} className="grid grid-cols-1 gap-2 rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-3 sm:grid-cols-3">
                    <input
                      value={ns.title}
                      onChange={(e) => setAddSlides((prev) => prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)))}
                      placeholder="Slide Title"
                      className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                    />
                    <input
                      value={ns.body}
                      onChange={(e) => setAddSlides((prev) => prev.map((x, i) => (i === idx ? { ...x, body: e.target.value } : x)))}
                      placeholder="Slide Body"
                      className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                    />
                    <input
                      type="color"
                      value={ns.bg_color}
                      onChange={(e) => setAddSlides((prev) => prev.map((x, i) => (i === idx ? { ...x, bg_color: e.target.value } : x)))}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SPREADSHEET EDITOR */}
      {file && !busy && kind === "sheet" && activeSheet && (
        <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex flex-wrap items-center gap-2">
            {sheets.map((sh, idx) => (
              <button
                key={sh.name}
                onClick={() => setActiveSheetIdx(idx)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  idx === activeSheetIdx ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-300"
                }`}
              >
                {sh.name}
              </button>
            ))}
            <button
              onClick={() => {
                const cols = Math.max(1, activeSheet.rows[0]?.length || 3);
                setSheets((prev) =>
                  prev.map((s, i) => (i === activeSheetIdx ? { ...s, rows: [...s.rows, Array(cols).fill("")] } : s))
                );
              }}
              className="ml-auto rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-indigo-300"
            >
              + Add Row
            </button>
          </div>

          <div className="max-h-[540px] overflow-auto rounded-xl border border-slate-800 bg-slate-950">
            <table className="w-full border-collapse text-xs">
              <tbody>
                {activeSheet.rows.map((row, rIdx) => (
                  <tr key={rIdx} className={rIdx === 0 ? "bg-slate-900 font-semibold" : ""}>
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className="border border-slate-800 p-1 min-w-[110px]">
                        <input
                          value={cell}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSheets((prev) =>
                              prev.map((s, si) =>
                                si !== activeSheetIdx
                                  ? s
                                  : {
                                      ...s,
                                      rows: s.rows.map((r, ri) => (ri !== rIdx ? r : r.map((c, ci) => (ci !== cIdx ? c : val)))),
                                    }
                              )
                            );
                          }}
                          className="w-full bg-transparent px-1.5 py-1 text-white outline-none focus:bg-slate-900"
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TEXT / MARKDOWN / HTML / JSON EDITOR */}
      {file && !busy && kind === "text" && (
        <textarea
          rows={18}
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          className="w-full rounded-2xl border border-slate-800 bg-slate-950 p-4 font-mono text-sm text-slate-100 outline-none focus:border-indigo-500"
        />
      )}
    </div>
  );
}
