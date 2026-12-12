import React, { useEffect, useState } from "react";
import {
  ArrowLeftRight,
  Cloud,
  CloudUpload,
  FileEdit,
  Gauge,
  Layers,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import UniversalEditorView from "./components/UniversalEditorView";
import ConverterView from "./components/ConverterView";
import SizeOptimizerView from "./components/SizeOptimizerView";
import OrganizeSecurityView from "./components/OrganizeSecurityView";
import CloudVaultView from "./components/CloudVaultView";
import {
  getCloudStatus,
  getLastGeneratedFile,
  onLastGeneratedFileChange,
  uploadFileToCloud,
} from "./utils/api";

type TabId = "editor" | "convert" | "size" | "organize" | "cloud";

const TABS: {
  id: TabId;
  label: string;
  sub: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: "editor", label: "Universal Editor", sub: "PDF, Image BG/DPI, Word, PPT, Excel", icon: FileEdit },
  { id: "convert", label: "Universal Converter", sub: "Any ↔ Any: PDF, PPT, Doc, IMG, CSV", icon: ArrowLeftRight },
  { id: "size", label: "Size KB ↔ MB ↔ GB", sub: "All Files: DPI, Res, Compress/Expand", icon: Gauge },
  { id: "organize", label: "Merge, Split & Lock", sub: "All Files: Combine, Split & AES-256", icon: Layers },
  { id: "cloud", label: "Firebase Storage", sub: "Cloud Vault & Shareable Links", icon: Cloud },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>("editor");
  const [cloudReady, setCloudReady] = useState(false);
  const [lastFile, setLastFile] = useState<{ blob: Blob; filename: string } | null>(getLastGeneratedFile());
  const [savingCloud, setSavingCloud] = useState(false);
  const [cloudToast, setCloudToast] = useState<string | null>(null);

  useEffect(() => {
    getCloudStatus()
      .then((s) => setCloudReady(s.configured))
      .catch(() => setCloudReady(false));
    return onLastGeneratedFileChange(() => {
      setLastFile(getLastGeneratedFile());
      setCloudToast(null);
    });
  }, []);

  const quickSaveToFirebase = async () => {
    if (!lastFile) return;
    setSavingCloud(true);
    try {
      const res = await uploadFileToCloud(lastFile.blob, lastFile.filename);
      setCloudToast(`Saved "${res.filename}" to Firebase!`);
    } catch (e: unknown) {
      setCloudToast(e instanceof Error ? e.message : "Firebase upload failed");
    } finally {
      setSavingCloud(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* Top Header */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 via-violet-500 to-emerald-500 shadow-lg shadow-indigo-500/25">
              <Sparkles className="h-5 w-5 text-white" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold tracking-tight text-white">Universal Studio Pro</h1>
              <p className="text-[11px] text-slate-400">
                Universal Editor (PDF, Images, Word, PPT, Excel) · Any↔Any Converter · KB/MB/GB Resizer
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {cloudReady && lastFile && (
              <button
                onClick={quickSaveToFirebase}
                disabled={savingCloud}
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-300 hover:bg-amber-500/25"
              >
                <CloudUpload className="h-3.5 w-3.5" />
                {savingCloud ? "Saving..." : `Save ${lastFile.filename} to Firebase`}
              </button>
            )}
            {cloudToast && (
              <span className="rounded-full bg-emerald-500/15 px-3 py-1 text-xs text-emerald-300">
                {cloudToast}
              </span>
            )}
            <div className="hidden md:flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
              <ShieldCheck className="h-3.5 w-3.5" />
              {cloudReady ? "Render + Firebase Storage Ready" : "Private & Secure Processing"}
            </div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="mx-auto max-w-7xl px-4 pb-3 sm:px-6">
          <nav className="grid grid-cols-2 gap-2 lg:grid-cols-5">
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition ${
                    active
                      ? "border-indigo-500 bg-indigo-600/20 text-white shadow-lg shadow-indigo-500/10"
                      : "border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700 hover:bg-slate-900"
                  }`}
                >
                  <div
                    className={`rounded-xl p-2 ${
                      active ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-400"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold">{tab.label}</div>
                    <div className="truncate text-[11px] text-slate-400">{tab.sub}</div>
                  </div>
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        {activeTab === "editor" && <UniversalEditorView />}
        {activeTab === "convert" && <ConverterView />}
        {activeTab === "size" && <SizeOptimizerView />}
        {activeTab === "organize" && <OrganizeSecurityView />}
        {activeTab === "cloud" && <CloudVaultView />}
      </main>
    </div>
  );
}
