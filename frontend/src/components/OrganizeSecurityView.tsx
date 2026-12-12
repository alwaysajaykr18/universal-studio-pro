import React, { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Download,
  Layers,
  Loader2,
  Lock,
  LockOpen,
  Scissors,
  Trash2,
  Upload,
} from "lucide-react";
import {
  formatBytes,
  triggerDownload,
  universalLockFile,
  universalMergeFiles,
  universalSplitFile,
  universalUnlockFile,
} from "../utils/api";

export default function OrganizeSecurityView() {
  const [tab, setTab] = useState<"merge" | "split" | "security">("merge");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Universal Merge
  const [mergeList, setMergeList] = useState<File[]>([]);
  const [mergeMode, setMergeMode] = useState<"auto" | "pdf" | "zip">("auto");
  const [imageLayout, setImageLayout] = useState<"vertical" | "horizontal" | "grid" | "pdf">("vertical");

  // Universal Split
  const [splitFile, setSplitFile] = useState<File | null>(null);
  const [splitMode, setSplitMode] = useState("all");
  const [splitRanges, setSplitRanges] = useState("1-3, 5");
  const [splitEveryN, setSplitEveryN] = useState(2);
  const [splitRows, setSplitRows] = useState(2);
  const [splitCols, setSplitCols] = useState(2);
  const [splitPw, setSplitPw] = useState("");

  // Universal Security
  const [secFile, setSecFile] = useState<File | null>(null);
  const [secCurrentPw, setSecCurrentPw] = useState("");
  const [userPw, setUserPw] = useState("");
  const [ownerPw, setOwnerPw] = useState("");
  const [allowPrint, setAllowPrint] = useState(true);
  const [allowModify, setAllowModify] = useState(false);
  const [allowCopy, setAllowCopy] = useState(false);
  const [allowAnnotate, setAllowAnnotate] = useState(false);

  const splitExt = splitFile?.name.split(".").pop()?.toLowerCase() || "";
  const isSplitImage = ["png", "jpg", "jpeg", "webp", "bmp", "tif", "tiff", "gif"].includes(splitExt);
  const secExt = secFile?.name.split(".").pop()?.toLowerCase() || "";

  const moveMergeItem = (idx: number, dir: -1 | 1) => {
    const tgt = idx + dir;
    if (tgt < 0 || tgt >= mergeList.length) return;
    setMergeList((prev) => {
      const next = [...prev];
      [next[idx], next[tgt]] = [next[tgt], next[idx]];
      return next;
    });
  };

  const runMerge = async () => {
    if (mergeList.length < 2) return;
    setBusy(true);
    setMsg(null);
    try {
      const { blob, filename } = await universalMergeFiles(mergeList, mergeMode, imageLayout);
      triggerDownload(blob, filename);
      setMsg({ type: "ok", text: `Merged ${mergeList.length} files → ${filename} (${formatBytes(blob.size)})` });
    } catch (e: unknown) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Merge failed." });
    } finally {
      setBusy(false);
    }
  };

  const runSplit = async () => {
    if (!splitFile) return;
    setBusy(true);
    setMsg(null);
    try {
      const { blob, filename } = await universalSplitFile(splitFile, {
        mode: splitMode,
        ranges: splitRanges,
        every_n: splitEveryN,
        rows: splitRows,
        cols: splitCols,
        password: splitPw || undefined,
      });
      triggerDownload(blob, filename);
      setMsg({ type: "ok", text: `Split complete → ${filename} (${formatBytes(blob.size)})` });
    } catch (e: unknown) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Split failed." });
    } finally {
      setBusy(false);
    }
  };

  const runUnlock = async () => {
    if (!secFile) return;
    setBusy(true);
    setMsg(null);
    try {
      const { blob, filename } = await universalUnlockFile(secFile, secCurrentPw || undefined);
      triggerDownload(blob, filename);
      setMsg({ type: "ok", text: `Unlocked → ${filename} (${formatBytes(blob.size)})` });
    } catch (e: unknown) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Unlock failed." });
    } finally {
      setBusy(false);
    }
  };

  const runLock = async () => {
    if (!secFile) return;
    setBusy(true);
    setMsg(null);
    try {
      const { blob, filename } = await universalLockFile(secFile, {
        user_password: userPw,
        owner_password: ownerPw,
        allow_print: allowPrint,
        allow_modify: allowModify,
        allow_copy: allowCopy,
        allow_annotate: allowAnnotate,
        current_password: secCurrentPw || undefined,
      });
      triggerDownload(blob, filename);
      setMsg({ type: "ok", text: `Locked with AES-256 → ${filename} (${formatBytes(blob.size)})` });
    } catch (e: unknown) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Lock failed." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2 rounded-2xl border border-slate-800 bg-slate-900/70 p-2">
        <button
          onClick={() => {
            setTab("merge");
            setMsg(null);
          }}
          className={`flex flex-1 items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold transition ${
            tab === "merge" ? "bg-indigo-600 text-white" : "text-slate-300 hover:bg-slate-800"
          }`}
        >
          <Layers className="h-4 w-4" /> Merge Any Files (PDF, PPT, Word, Images)
        </button>
        <button
          onClick={() => {
            setTab("split");
            setMsg(null);
          }}
          className={`flex flex-1 items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold transition ${
            tab === "split" ? "bg-indigo-600 text-white" : "text-slate-300 hover:bg-slate-800"
          }`}
        >
          <Scissors className="h-4 w-4" /> Split Any File (PDF, PPT, Word, Image Grid)
        </button>
        <button
          onClick={() => {
            setTab("security");
            setMsg(null);
          }}
          className={`flex flex-1 items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold transition ${
            tab === "security" ? "bg-indigo-600 text-white" : "text-slate-300 hover:bg-slate-800"
          }`}
        >
          <Lock className="h-4 w-4" /> Lock &amp; Unlock Any File (AES-256)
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

      {tab === "merge" && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-4">
          <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-slate-700 bg-slate-950/60 p-8 text-center hover:border-indigo-500 transition">
            <Upload className="h-7 w-7 text-indigo-400" />
            <span className="text-sm font-medium text-slate-200">
              Add PDFs, Word (.docx), PowerPoint (.pptx), Images, or mixed files to merge
            </span>
            <input
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                const added = Array.from(e.target.files || []);
                setMergeList((prev) => [...prev, ...added]);
              }}
            />
          </label>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
            <div>
              <label className="block text-slate-400 mb-1">Merge Strategy</label>
              <select
                value={mergeMode}
                onChange={(e) => setMergeMode(e.target.value as "auto" | "pdf" | "zip")}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              >
                <option value="auto">Auto (PDF→PDF, Word→Word, PPT→PPT, Images→Stitched)</option>
                <option value="pdf">Convert All &amp; Merge into One PDF</option>
                <option value="zip">Bundle All into ZIP Archive</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Image Merge Layout (when merging images)</label>
              <select
                value={imageLayout}
                onChange={(e) => setImageLayout(e.target.value as "vertical" | "horizontal" | "grid" | "pdf")}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              >
                <option value="vertical">Vertical Stitch (Single PNG)</option>
                <option value="horizontal">Horizontal Stitch (Single PNG)</option>
                <option value="grid">Grid Collage (Single PNG)</option>
                <option value="pdf">Multi-Page PDF</option>
              </select>
            </div>
          </div>

          {mergeList.length > 0 && (
            <div className="space-y-2">
              {mergeList.map((f, idx) => (
                <div
                  key={`${f.name}-${idx}`}
                  className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950 px-4 py-2.5 text-sm"
                >
                  <div>
                    <span className="mr-2 font-bold text-indigo-400">#{idx + 1}</span>
                    <span className="text-slate-100">{f.name}</span>
                    <span className="ml-2 text-xs text-slate-400">({formatBytes(f.size)})</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button onClick={() => moveMergeItem(idx, -1)} className="rounded p-1 text-slate-400 hover:bg-slate-800">
                      <ArrowUp className="h-4 w-4" />
                    </button>
                    <button onClick={() => moveMergeItem(idx, 1)} className="rounded p-1 text-slate-400 hover:bg-slate-800">
                      <ArrowDown className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => setMergeList((prev) => prev.filter((_, i) => i !== idx))}
                      className="rounded p-1 text-rose-400 hover:bg-rose-500/20"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <button
            onClick={runMerge}
            disabled={mergeList.length < 2 || busy}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-3 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            Merge {mergeList.length} Files &amp; Download
          </button>
        </div>
      )}

      {tab === "split" && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-4">
          <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-slate-700 bg-slate-950/60 p-8 text-center hover:border-indigo-500 transition">
            <Scissors className="h-7 w-7 text-indigo-400" />
            <span className="text-sm font-medium text-slate-200">
              {splitFile
                ? `${splitFile.name} (${formatBytes(splitFile.size)})`
                : "Choose PDF, PowerPoint (.pptx), Word (.docx), or Image to split"}
            </span>
            <input
              type="file"
              accept=".pdf,.pptx,.docx,.png,.jpg,.jpeg,.webp,.bmp,.tif,.tiff,.gif"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0] || null;
                setSplitFile(f);
                setSplitMode("all");
              }}
            />
          </label>

          {isSplitImage ? (
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-slate-400 mb-1">Grid Rows</label>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={splitRows}
                  onChange={(e) => setSplitRows(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Grid Columns</label>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={splitCols}
                  onChange={(e) => setSplitCols(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {[
                  { id: "all", label: splitExt === "pptx" ? "Split Every Slide (.pptx)" : "Split Every Page / Part" },
                  { id: "ranges", label: "Extract Page Ranges (PDF)" },
                  { id: "every_n", label: splitExt === "docx" ? "Every N Paragraphs (DOCX)" : "Every N Pages" },
                ].map((m) => (
                  <button
                    key={m.id}
                    onClick={() => setSplitMode(m.id)}
                    className={`rounded-xl border p-3 text-left text-sm font-semibold transition ${
                      splitMode === m.id
                        ? "border-indigo-500 bg-indigo-500/15 text-white"
                        : "border-slate-800 bg-slate-950/70 text-slate-300"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              {splitMode === "ranges" && (
                <input
                  value={splitRanges}
                  onChange={(e) => setSplitRanges(e.target.value)}
                  placeholder="e.g. 1-3, 5 (or 1-2; 3-5)"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-2 text-sm text-white"
                />
              )}
              {splitMode === "every_n" && (
                <input
                  type="number"
                  min={1}
                  value={splitEveryN}
                  onChange={(e) => setSplitEveryN(Number(e.target.value))}
                  className="w-40 rounded-xl border border-slate-700 bg-slate-950 px-4 py-2 text-sm text-white"
                />
              )}
              <input
                type="password"
                value={splitPw}
                onChange={(e) => setSplitPw(e.target.value)}
                placeholder="PDF Password (optional)"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-2 text-sm text-white"
              />
            </div>
          )}

          <button
            onClick={runSplit}
            disabled={!splitFile || busy}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-3 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            Split &amp; Download
          </button>
        </div>
      )}

      {tab === "security" && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
            <label className="flex cursor-pointer items-center justify-between rounded-xl border-2 border-dashed border-slate-700 bg-slate-950/60 p-5 hover:border-indigo-500 transition">
              <span className="text-sm font-medium text-slate-200">
                {secFile
                  ? `${secFile.name} (${formatBytes(secFile.size)})`
                  : "Upload ANY File (PDF, Word, PPT, Excel, Image, or Encrypted ZIP) to Lock or Unlock"}
              </span>
              <span className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white">Choose File</span>
              <input
                type="file"
                className="hidden"
                onChange={(e) => setSecFile(e.target.files?.[0] || null)}
              />
            </label>
            <input
              type="password"
              value={secCurrentPw}
              onChange={(e) => setSecCurrentPw(e.target.value)}
              placeholder="Current Password (for open-locked PDFs or encrypted ZIPs)"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-2 text-sm text-white"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-amber-500/30 bg-slate-900/70 p-5 space-y-3">
              <div className="flex items-center gap-2 text-base font-bold text-amber-300">
                <LockOpen className="h-5 w-5" />
                Unlock PDF or Encrypted Archive
              </div>
              <p className="text-xs text-slate-400">
                Removes PDF edit/copy/print restrictions (or decrypts password-locked PDFs &amp; AES-256 ZIP packages).
              </p>
              <button
                onClick={runUnlock}
                disabled={!secFile || busy}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-40"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <LockOpen className="h-4 w-4" />}
                Unlock &amp; Download
              </button>
            </div>

            <div className="rounded-2xl border border-indigo-500/30 bg-slate-900/70 p-5 space-y-3">
              <div className="flex items-center gap-2 text-base font-bold text-indigo-300">
                <Lock className="h-5 w-5" />
                Lock with AES-256 Password
              </div>
              <p className="text-xs text-slate-400">
                {secExt === "pdf" || !secFile
                  ? "PDFs get native AES-256 encryption + permission locks; Word/PPT/Images/Other files get an AES-256 encrypted ZIP vault."
                  : `Locking .${secExt.toUpperCase()} in an AES-256 encrypted ZIP vault.`}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="password"
                  value={userPw}
                  onChange={(e) => setUserPw(e.target.value)}
                  placeholder="Password"
                  className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                />
                {(secExt === "pdf" || !secFile) && (
                  <input
                    type="password"
                    value={ownerPw}
                    onChange={(e) => setOwnerPw(e.target.value)}
                    placeholder="Owner/Edit Password (PDF)"
                    className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  />
                )}
              </div>
              {(secExt === "pdf" || !secFile) && (
                <div className="grid grid-cols-2 gap-2 text-xs text-slate-300">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={allowPrint} onChange={(e) => setAllowPrint(e.target.checked)} />
                    Allow Print
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={allowModify} onChange={(e) => setAllowModify(e.target.checked)} />
                    Allow Modify
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={allowCopy} onChange={(e) => setAllowCopy(e.target.checked)} />
                    Allow Copy
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={allowAnnotate} onChange={(e) => setAllowAnnotate(e.target.checked)} />
                    Allow Annotate
                  </label>
                </div>
              )}
              <button
                onClick={runLock}
                disabled={!secFile || busy}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-40"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}
                Lock &amp; Download
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
