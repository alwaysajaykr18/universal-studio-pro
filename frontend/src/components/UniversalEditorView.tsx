import React, { useState } from "react";
import { FileEdit, FileText, Image as ImageIcon } from "lucide-react";
import PdfEditorView from "./PdfEditorView";
import ImageStudioView from "./ImageStudioView";
import DocPptSheetEditorView from "./DocPptSheetEditorView";

type StudioMode = "pdf" | "image" | "docs";

export default function UniversalEditorView() {
  const [studio, setStudio] = useState<StudioMode>("pdf");
  const [droppedImage, setDroppedImage] = useState<File | null>(null);
  const [droppedDoc, setDroppedDoc] = useState<File | null>(null);

  return (
    <div className="space-y-4">
      {/* Studio Selector Pills */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-2">
        <div className="flex flex-wrap flex-1 gap-2">
          <button
            onClick={() => setStudio("pdf")}
            className={`flex flex-1 min-w-[160px] items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
              studio === "pdf" ? "bg-indigo-600 text-white shadow" : "text-slate-300 hover:bg-slate-800"
            }`}
          >
            <FileEdit className="h-4 w-4" />
            PDF Editor (Normal &amp; Restricted)
          </button>
          <button
            onClick={() => setStudio("image")}
            className={`flex flex-1 min-w-[180px] items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
              studio === "image" ? "bg-indigo-600 text-white shadow" : "text-slate-300 hover:bg-slate-800"
            }`}
          >
            <ImageIcon className="h-4 w-4" />
            Image Studio (BG Change, DPI, Crop, Draw)
          </button>
          <button
            onClick={() => setStudio("docs")}
            className={`flex flex-1 min-w-[180px] items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
              studio === "docs" ? "bg-indigo-600 text-white shadow" : "text-slate-300 hover:bg-slate-800"
            }`}
          >
            <FileText className="h-4 w-4" />
            Word, PPT, Excel &amp; Text Editor
          </button>
        </div>

        {/* Quick Auto-Route Any File */}
        <label className="cursor-pointer rounded-xl border border-indigo-500/40 bg-indigo-500/10 px-3.5 py-2 text-xs font-semibold text-indigo-300 hover:bg-indigo-500/20">
          Auto-Open Any File...
          <input
            type="file"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const ext = f.name.split(".").pop()?.toLowerCase() || "";
              if (ext === "pdf") {
                setStudio("pdf");
              } else if (["png", "jpg", "jpeg", "webp", "bmp", "tif", "tiff", "gif", "ico"].includes(ext)) {
                setDroppedImage(f);
                setStudio("image");
              } else {
                setDroppedDoc(f);
                setStudio("docs");
              }
            }}
          />
        </label>
      </div>

      {studio === "pdf" && <PdfEditorView />}
      {studio === "image" && <ImageStudioView initialFile={droppedImage} />}
      {studio === "docs" && <DocPptSheetEditorView initialFile={droppedDoc} />}
    </div>
  );
}
