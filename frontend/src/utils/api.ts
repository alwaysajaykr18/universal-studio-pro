export interface PdfTextLine {
  text: string;
  bbox: [number, number, number, number];
  size: number;
  font: string;
  color: string;
}

export interface PdfPageInfo {
  index: number;
  width: number;
  height: number;
  rotation: number;
  text_lines: PdfTextLine[];
}

export interface PdfInspectResult {
  filename: string;
  is_encrypted: boolean;
  needs_password: boolean;
  locked: boolean;
  is_restricted: boolean;
  size_bytes?: number;
  page_count: number;
  permissions: {
    print: boolean;
    modify: boolean;
    copy: boolean;
    annotate: boolean;
    form: boolean;
    assemble: boolean;
  };
  metadata: {
    title?: string;
    author?: string;
    subject?: string;
    keywords?: string;
    creator?: string;
    producer?: string;
  };
  pages: PdfPageInfo[];
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let val = bytes / 1024;
  let u = 0;
  while (val >= 1024 && u < units.length - 1) {
    val /= 1024;
    u++;
  }
  return `${val.toFixed(val >= 100 ? 1 : 2)} ${units[u]}`;
}

let _lastGeneratedFile: { blob: Blob; filename: string } | null = null;
const _lastFileListeners = new Set<() => void>();

export function getLastGeneratedFile() {
  return _lastGeneratedFile;
}

export function onLastGeneratedFileChange(cb: () => void) {
  _lastFileListeners.add(cb);
  return () => {
    _lastFileListeners.delete(cb);
  };
}

export function triggerDownload(blob: Blob, filename: string) {
  _lastGeneratedFile = { blob, filename };
  _lastFileListeners.forEach((cb) => cb());
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export interface CloudStatus {
  configured: boolean;
  provider: string;
  bucket: string | null;
}

export interface CloudItem {
  blob_name: string;
  filename: string;
  size_bytes: number;
  updated: string;
  download_url: string;
}

export async function getCloudStatus(): Promise<CloudStatus> {
  const res = await fetch("/api/cloud/status");
  if (!res.ok) return { configured: false, provider: "firebase_storage", bucket: null };
  return res.json();
}

export async function listCloudFiles(): Promise<CloudItem[]> {
  const res = await fetch("/api/cloud/list");
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Failed to list cloud files");
  const data = await res.json();
  return data.items || [];
}

export async function uploadFileToCloud(file: File | Blob, filename?: string): Promise<CloudItem> {
  const fd = new FormData();
  const fname = filename || (file instanceof File ? file.name : "output.bin");
  fd.append("file", file, fname);
  const res = await fetch("/api/cloud/upload", { method: "POST", body: fd });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Firebase upload failed");
  return res.json();
}

export async function deleteCloudFile(blobName: string) {
  const res = await fetch(`/api/cloud/delete?blob_name=${encodeURIComponent(blobName)}`, { method: "DELETE" });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Failed to delete cloud file");
  return res.json();
}

function filenameFromResponse(res: Response, fallback: string): string {
  const cd = res.headers.get("Content-Disposition") || "";
  const match = cd.match(/filename="?([^";]+)"?/i);
  return match ? match[1] : fallback;
}

async function handleBlobResponse(res: Response, fallbackName: string) {
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const err = await res.json();
      msg = err.detail || msg;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const filename = filenameFromResponse(res, fallbackName);
  const infoHeader = res.headers.get("X-Output-Info");
  let info: Record<string, unknown> | null = null;
  if (infoHeader) {
    try {
      info = JSON.parse(infoHeader);
    } catch {
      info = null;
    }
  }
  return { blob, filename, info };
}

export async function inspectPdf(file: File, password?: string): Promise<PdfInspectResult> {
  const fd = new FormData();
  fd.append("file", file);
  if (password) fd.append("password", password);
  const res = await fetch("/api/pdf/inspect", { method: "POST", body: fd });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to inspect PDF");
  }
  return res.json();
}

export async function renderPdfPage(
  file: File,
  page: number,
  dpi = 144,
  password?: string,
  rotation = 0
): Promise<string> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("page", String(page));
  fd.append("dpi", String(dpi));
  fd.append("rotation", String(rotation));
  if (password) fd.append("password", password);
  const res = await fetch("/api/pdf/render-page", { method: "POST", body: fd });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to render page");
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export async function unlockPdf(file: File, password?: string) {
  const fd = new FormData();
  fd.append("file", file);
  if (password) fd.append("password", password);
  const res = await fetch("/api/pdf/unlock", { method: "POST", body: fd });
  return handleBlobResponse(res, "unlocked.pdf");
}

export async function protectPdf(
  file: File,
  opts: {
    user_password: string;
    owner_password: string;
    allow_print: boolean;
    allow_modify: boolean;
    allow_copy: boolean;
    allow_annotate: boolean;
    current_password?: string;
  }
) {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("user_password", opts.user_password);
  fd.append("owner_password", opts.owner_password);
  fd.append("allow_print", String(opts.allow_print));
  fd.append("allow_modify", String(opts.allow_modify));
  fd.append("allow_copy", String(opts.allow_copy));
  fd.append("allow_annotate", String(opts.allow_annotate));
  if (opts.current_password) fd.append("current_password", opts.current_password);
  const res = await fetch("/api/pdf/protect", { method: "POST", body: fd });
  return handleBlobResponse(res, "protected.pdf");
}

export async function applyPdfEdits(file: File, payload: Record<string, unknown>, password?: string) {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("payload", JSON.stringify(payload));
  if (password) fd.append("password", password);
  const res = await fetch("/api/pdf/apply-edits", { method: "POST", body: fd });
  return handleBlobResponse(res, "edited.pdf");
}

export async function convertPdfTo(
  file: File,
  opts: {
    target_format: string;
    dpi?: number;
    pages?: string;
    mode?: string;
    password?: string;
  }
) {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("target_format", opts.target_format);
  if (opts.dpi) fd.append("dpi", String(opts.dpi));
  if (opts.pages) fd.append("pages", opts.pages);
  if (opts.mode) fd.append("mode", opts.mode);
  if (opts.password) fd.append("password", opts.password);
  const res = await fetch("/api/convert/pdf-to", { method: "POST", body: fd });
  return handleBlobResponse(res, `converted.${opts.target_format}`);
}

export async function convertFilesToPdf(
  files: File[],
  opts: { source_type?: string; page_size?: string; margin?: number }
) {
  const fd = new FormData();
  for (const f of files) fd.append("files", f);
  fd.append("source_type", opts.source_type || "auto");
  fd.append("page_size", opts.page_size || "a4");
  fd.append("margin", String(opts.margin ?? 24));
  const res = await fetch("/api/convert/to-pdf", { method: "POST", body: fd });
  return handleBlobResponse(res, "converted.pdf");
}

export async function convertSnippetToPdf(content: string, mode: "markdown" | "html" | "text", filename: string) {
  const fd = new FormData();
  fd.append("content", content);
  fd.append("mode", mode);
  fd.append("filename", filename);
  const res = await fetch("/api/convert/text-snippet-to-pdf", { method: "POST", body: fd });
  return handleBlobResponse(res, `${filename || "document"}.pdf`);
}

export async function compressPdfFile(
  file: File,
  opts: {
    preset: string;
    target_value?: number;
    target_unit?: string;
    binary_units?: boolean;
    dpi?: number;
    jpeg_quality?: number;
    strip_metadata?: boolean;
    grayscale?: boolean;
    password?: string;
  }
) {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("preset", opts.preset);
  if (opts.target_value && opts.target_value > 0) {
    fd.append("target_value", String(opts.target_value));
    fd.append("target_unit", opts.target_unit || "KB");
  }
  fd.append("binary_units", String(opts.binary_units ?? true));
  if (opts.dpi) fd.append("dpi", String(opts.dpi));
  if (opts.jpeg_quality) fd.append("jpeg_quality", String(opts.jpeg_quality));
  fd.append("strip_metadata", String(opts.strip_metadata ?? true));
  fd.append("grayscale", String(opts.grayscale ?? false));
  if (opts.password) fd.append("password", opts.password);
  const res = await fetch("/api/size/compress", { method: "POST", body: fd });
  return handleBlobResponse(res, "compressed.pdf");
}

export async function increasePdfFileSize(
  file: File,
  opts: {
    target_value: number;
    target_unit: string;
    binary_units?: boolean;
    upscale_dpi?: number;
    password?: string;
  }
) {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("target_value", String(opts.target_value));
  fd.append("target_unit", opts.target_unit);
  fd.append("binary_units", String(opts.binary_units ?? true));
  fd.append("upscale_dpi", String(opts.upscale_dpi ?? 0));
  if (opts.password) fd.append("password", opts.password);
  const res = await fetch("/api/size/increase", { method: "POST", body: fd });
  return handleBlobResponse(res, "resized.pdf");
}

export async function mergePdfFiles(files: File[]) {
  const fd = new FormData();
  for (const f of files) fd.append("files", f);
  const res = await fetch("/api/organize/merge", { method: "POST", body: fd });
  return handleBlobResponse(res, "merged_document.pdf");
}

export async function splitPdfFile(
  file: File,
  opts: { mode: string; ranges?: string; every_n?: number; password?: string }
) {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("mode", opts.mode);
  if (opts.ranges) fd.append("ranges", opts.ranges);
  if (opts.every_n) fd.append("every_n", String(opts.every_n));
  if (opts.password) fd.append("password", opts.password);
  const res = await fetch("/api/organize/split", { method: "POST", body: fd });
  return handleBlobResponse(res, opts.mode === "extract" ? "extracted_pages.pdf" : "split_pdfs.zip");
}


// ==================== UNIVERSAL IMAGE / DOC / PPT / SHEET / SIZE / ORGANIZE ====================
export interface ImageInspectResult {
  filename: string;
  format: string;
  mode: string;
  width: number;
  height: number;
  dpi: number;
  dpi_y: number;
  size_bytes: number;
  bg_guess: string;
  preview_data_url: string;
}

export async function inspectImageFile(file: File): Promise<ImageInspectResult> {
  const fd = new FormData();
  fd.append("file", file);
  const res = await fetch("/api/image/inspect", { method: "POST", body: fd });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Failed to inspect image");
  return res.json();
}

export async function editImageFile(file: File, payload: Record<string, unknown>) {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("payload", JSON.stringify(payload));
  const res = await fetch("/api/image/edit", { method: "POST", body: fd });
  return handleBlobResponse(res, "edited_image.png");
}

export async function inspectDocxFile(file: File) {
  const fd = new FormData();
  fd.append("file", file);
  const res = await fetch("/api/doc/inspect", { method: "POST", body: fd });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Failed to inspect Word file");
  return res.json();
}

export async function editDocxFile(file: File, payload: Record<string, unknown>) {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("payload", JSON.stringify(payload));
  const res = await fetch("/api/doc/edit", { method: "POST", body: fd });
  return handleBlobResponse(res, "edited.docx");
}

export async function inspectPptxFile(file: File) {
  const fd = new FormData();
  fd.append("file", file);
  const res = await fetch("/api/ppt/inspect", { method: "POST", body: fd });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Failed to inspect PowerPoint");
  return res.json();
}

export async function editPptxFile(file: File, payload: Record<string, unknown>) {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("payload", JSON.stringify(payload));
  const res = await fetch("/api/ppt/edit", { method: "POST", body: fd });
  return handleBlobResponse(res, "edited.pptx");
}

export async function inspectSheetFile(file: File) {
  const fd = new FormData();
  fd.append("file", file);
  const res = await fetch("/api/sheet/inspect", { method: "POST", body: fd });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Failed to inspect spreadsheet");
  return res.json();
}

export async function editSheetFile(filename: string, sheets: unknown[], output_format: string) {
  const fd = new FormData();
  fd.append("filename", filename);
  fd.append("payload", JSON.stringify({ sheets, output_format }));
  const res = await fetch("/api/sheet/edit", { method: "POST", body: fd });
  return handleBlobResponse(res, `edited.${output_format}`);
}

export async function universalConvertFiles(
  files: File[],
  opts: {
    target_format: string;
    dpi?: number;
    quality?: number;
    width?: number;
    height?: number;
    pages?: string;
    mode?: string;
    page_size?: string;
    margin?: number;
    password?: string;
  }
) {
  const fd = new FormData();
  for (const f of files) fd.append("files", f);
  fd.append("target_format", opts.target_format);
  if (opts.dpi) fd.append("dpi", String(opts.dpi));
  if (opts.quality) fd.append("quality", String(opts.quality));
  if (opts.width) fd.append("width", String(opts.width));
  if (opts.height) fd.append("height", String(opts.height));
  if (opts.pages) fd.append("pages", opts.pages);
  if (opts.mode) fd.append("mode", opts.mode);
  if (opts.page_size) fd.append("page_size", opts.page_size);
  if (opts.margin !== undefined) fd.append("margin", String(opts.margin));
  if (opts.password) fd.append("password", opts.password);
  const res = await fetch("/api/convert/universal", { method: "POST", body: fd });
  return handleBlobResponse(res, `converted.${opts.target_format}`);
}

export async function universalCompressFile(
  file: File,
  opts: {
    preset: string;
    target_value?: number;
    target_unit?: string;
    binary_units?: boolean;
    dpi?: number;
    jpeg_quality?: number;
    width?: number;
    height?: number;
    scale_pct?: number;
    strip_metadata?: boolean;
    grayscale?: boolean;
    output_format?: string;
    password?: string;
  }
) {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("preset", opts.preset);
  if (opts.target_value && opts.target_value > 0) {
    fd.append("target_value", String(opts.target_value));
    fd.append("target_unit", opts.target_unit || "KB");
  }
  fd.append("binary_units", String(opts.binary_units ?? true));
  if (opts.dpi) fd.append("dpi", String(opts.dpi));
  if (opts.jpeg_quality) fd.append("jpeg_quality", String(opts.jpeg_quality));
  if (opts.width) fd.append("width", String(opts.width));
  if (opts.height) fd.append("height", String(opts.height));
  if (opts.scale_pct) fd.append("scale_pct", String(opts.scale_pct));
  fd.append("strip_metadata", String(opts.strip_metadata ?? true));
  fd.append("grayscale", String(opts.grayscale ?? false));
  if (opts.output_format) fd.append("output_format", opts.output_format);
  if (opts.password) fd.append("password", opts.password);
  const res = await fetch("/api/size/universal-compress", { method: "POST", body: fd });
  return handleBlobResponse(res, "compressed");
}

export async function universalIncreaseFileSize(
  file: File,
  opts: {
    target_value: number;
    target_unit: string;
    binary_units?: boolean;
    upscale_dpi?: number;
    width?: number;
    height?: number;
    quality?: number;
    password?: string;
  }
) {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("target_value", String(opts.target_value));
  fd.append("target_unit", opts.target_unit);
  fd.append("binary_units", String(opts.binary_units ?? true));
  fd.append("upscale_dpi", String(opts.upscale_dpi ?? 0));
  if (opts.width) fd.append("width", String(opts.width));
  if (opts.height) fd.append("height", String(opts.height));
  if (opts.quality) fd.append("quality", String(opts.quality));
  if (opts.password) fd.append("password", opts.password);
  const res = await fetch("/api/size/universal-increase", { method: "POST", body: fd });
  return handleBlobResponse(res, "resized");
}

export async function universalMergeFiles(files: File[], mode = "auto", image_layout = "vertical") {
  const fd = new FormData();
  for (const f of files) fd.append("files", f);
  fd.append("mode", mode);
  fd.append("image_layout", image_layout);
  const res = await fetch("/api/organize/universal-merge", { method: "POST", body: fd });
  return handleBlobResponse(res, "merged_output");
}

export async function universalSplitFile(
  file: File,
  opts: { mode: string; ranges?: string; every_n?: number; rows?: number; cols?: number; password?: string }
) {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("mode", opts.mode);
  if (opts.ranges) fd.append("ranges", opts.ranges);
  if (opts.every_n) fd.append("every_n", String(opts.every_n));
  if (opts.rows) fd.append("rows", String(opts.rows));
  if (opts.cols) fd.append("cols", String(opts.cols));
  if (opts.password) fd.append("password", opts.password);
  const res = await fetch("/api/organize/universal-split", { method: "POST", body: fd });
  return handleBlobResponse(res, "split_output.zip");
}

export async function universalLockFile(
  file: File,
  opts: {
    user_password: string;
    owner_password: string;
    allow_print: boolean;
    allow_modify: boolean;
    allow_copy: boolean;
    allow_annotate: boolean;
    current_password?: string;
  }
) {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("user_password", opts.user_password);
  fd.append("owner_password", opts.owner_password);
  fd.append("allow_print", String(opts.allow_print));
  fd.append("allow_modify", String(opts.allow_modify));
  fd.append("allow_copy", String(opts.allow_copy));
  fd.append("allow_annotate", String(opts.allow_annotate));
  if (opts.current_password) fd.append("current_password", opts.current_password);
  const res = await fetch("/api/security/universal-lock", { method: "POST", body: fd });
  return handleBlobResponse(res, "locked");
}

export async function universalUnlockFile(file: File, password?: string) {
  const fd = new FormData();
  fd.append("file", file);
  if (password) fd.append("password", password);
  const res = await fetch("/api/security/universal-unlock", { method: "POST", body: fd });
  return handleBlobResponse(res, "unlocked");
}
