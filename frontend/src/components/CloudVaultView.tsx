import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Cloud,
  CloudUpload,
  Copy,
  ExternalLink,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
} from "lucide-react";
import {
  CloudItem,
  CloudStatus,
  deleteCloudFile,
  formatBytes,
  getCloudStatus,
  getLastGeneratedFile,
  listCloudFiles,
  uploadFileToCloud,
} from "../utils/api";

export default function CloudVaultView() {
  const [status, setStatus] = useState<CloudStatus | null>(null);
  const [items, setItems] = useState<CloudItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const lastFile = getLastGeneratedFile();

  const refresh = async () => {
    setLoading(true);
    try {
      const st = await getCloudStatus();
      setStatus(st);
      if (st.configured) {
        const list = await listCloudFiles();
        setItems(list);
      } else {
        setItems([]);
      }
    } catch (e: unknown) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Failed to load Firebase status" });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  const handleUpload = async (fileOrBlob: File | Blob, fname?: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await uploadFileToCloud(fileOrBlob, fname);
      setMsg({ type: "ok", text: `Uploaded ${res.filename} (${formatBytes(res.size_bytes)}) to Firebase Storage!` });
      await refresh();
    } catch (e: unknown) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Upload failed" });
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (blobName: string) => {
    setBusy(true);
    try {
      await deleteCloudFile(blobName);
      setItems((prev) => prev.filter((x) => x.blob_name !== blobName));
    } catch (e: unknown) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Delete failed" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-amber-500/15 p-3 text-amber-400">
            <Cloud className="h-6 w-6" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white">Firebase Cloud Storage Vault</h2>
            <p className="text-xs text-slate-400">
              {status?.configured
                ? `Connected to bucket: ${status.bucket}`
                : "Not configured yet — set FIREBASE_STORAGE_BUCKET & FIREBASE_CREDENTIALS_JSON in Render"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {status?.configured ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" /> Connected
            </span>
          ) : (
            <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-300">
              Setup Required on Render
            </span>
          )}
          <button
            onClick={refresh}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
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

      {!status?.configured && !loading && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-950/20 p-6 space-y-3 text-sm text-slate-300">
          <h3 className="text-base font-bold text-amber-300">How to Connect Firebase Storage (on Render)</h3>
          <ol className="list-decimal list-inside space-y-1.5 text-xs leading-relaxed">
            <li>
              Open <strong>Firebase Console</strong> → Create/select project → <strong>Build → Storage → Get Started</strong> (Note: new Firebase projects use the Blaze plan with a 5 GB/month free quota in US regions).
            </li>
            <li>
              Go to <strong>Project Settings → Service Accounts → Generate new private key</strong> (downloads a JSON file).
            </li>
            <li>
              In your <strong>Render Dashboard → Environment</strong> tab, add two environment variables:
              <ul className="list-disc list-inside ml-4 mt-1 text-slate-200 font-mono">
                <li>FIREBASE_STORAGE_BUCKET = your-project-id.firebasestorage.app</li>
                <li>FIREBASE_CREDENTIALS_JSON = (paste full contents of the service account JSON)</li>
              </ul>
            </li>
            <li>Save &amp; redeploy on Render — this Cloud Vault will automatically connect!</li>
          </ol>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-slate-700 bg-slate-900/50 p-8 text-center hover:border-indigo-500 transition">
          <Upload className="h-7 w-7 text-indigo-400" />
          <span className="text-sm font-semibold text-white">Upload Any File to Firebase Storage</span>
          <span className="text-xs text-slate-400">Generates a 7-day shareable download link</span>
          <input
            type="file"
            className="hidden"
            disabled={!status?.configured || busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleUpload(f, f.name);
            }}
          />
        </label>

        <div className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900/70 p-6">
          <div>
            <div className="text-sm font-bold text-white">Quick Save Latest Exported File</div>
            <p className="mt-1 text-xs text-slate-400">
              {lastFile
                ? `Ready: ${lastFile.filename} (${formatBytes(lastFile.blob.size)})`
                : "Edit, convert, compress, or merge any file first—it will appear here for 1-click cloud backup."}
            </p>
          </div>
          <button
            disabled={!status?.configured || !lastFile || busy}
            onClick={() => lastFile && handleUpload(lastFile.blob, lastFile.filename)}
            className="mt-4 inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-40"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudUpload className="h-4 w-4" />}
            Save Latest Output to Firebase
          </button>
        </div>
      </div>

      {status?.configured && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
          <h3 className="text-sm font-bold text-white">Saved Cloud Files ({items.length})</h3>
          {items.length === 0 ? (
            <p className="text-xs text-slate-400">No files saved in Firebase Storage yet.</p>
          ) : (
            <div className="space-y-2">
              {items.map((item) => (
                <div
                  key={item.blob_name}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950 px-4 py-3 text-xs"
                >
                  <div>
                    <div className="font-semibold text-white">{item.filename}</div>
                    <div className="text-slate-400">
                      {formatBytes(item.size_bytes)} · {item.updated ? new Date(item.updated).toLocaleString() : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(item.download_url);
                        setMsg({ type: "ok", text: `Copied download link for ${item.filename}` });
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-slate-200 hover:bg-slate-700"
                    >
                      <Copy className="h-3.5 w-3.5" /> Copy Link
                    </button>
                    <a
                      href={item.download_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 font-semibold text-white hover:bg-indigo-500"
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> Download
                    </a>
                    <button
                      onClick={() => handleDelete(item.blob_name)}
                      className="rounded-lg p-1.5 text-rose-400 hover:bg-rose-500/20"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
