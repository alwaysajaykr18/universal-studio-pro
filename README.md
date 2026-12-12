# Universal Studio Pro

All-in-one Universal Editor, Converter, Size Resizer (KB ↔ MB ↔ GB), Merge/Split/Lock tool, and Firebase Cloud Storage Vault built with **FastAPI (Python 3.13)** and **React + Vite + Tailwind**.

## Features
- **Universal Editor**:
  - **PDF**: Edit & unlock permission-restricted PDFs, edit existing text, add text/drawings/signatures/highlights/redactions/images, reorder/rotate/duplicate/delete pages, watermark, page numbers, metadata.
  - **Image Studio**: Remove or replace background (Transparent, Solid Color, Gradient, Custom Image), adjust DPI & Resolution (W×H), crop, rotate/flip, filters, draw/text/shapes, watermark.
  - **Word / PPT / Excel / Text**: Inline editing of `.docx`, `.pptx` (with slide previews & background color), `.xlsx`/`.csv`, and `.txt`/`.md`/`.html`/`.json` with export back or to `.pdf`.
- **Universal Converter**: Any ↔ Any across PDF, PNG/JPG/WebP/BMP/TIFF/GIF/ICO/SVG, Word (`.docx`), PowerPoint (`.pptx`), Excel (`.xlsx`), CSV, HTML, Markdown, TXT, JSON.
- **Size KB ↔ MB ↔ GB**: Compress or expand PDF, Images, Word, PowerPoint, Excel, ZIP, and generic files with user-controlled DPI, Resolution, Quality %, and exact target size.
- **Merge, Split & AES-256 Lock**: Combine or split PDF, DOCX, PPTX, and Images; lock/unlock PDFs natively and other files in AES-256 encrypted ZIP vaults.
- **Firebase Cloud Storage**: Optional cloud vault with 7-day signed shareable links.

## Deploy Free on Render (No Credit Card Required)
1. Push this folder to a GitHub repository.
2. Go to [Render Dashboard](https://dashboard.render.com/) → **New + → Blueprint** (or **Web Service**), connect your GitHub repo (`render.yaml` & `Dockerfile` are auto-detected, service name `universal-studio-pro`).
3. Select **Free** plan (`$0/month`, 750 hours/month, no credit card).
4. *(Optional)* To enable **Firebase Storage**:
   - In Firebase Console → **Storage** → get your bucket name (e.g., `your-app.firebasestorage.app`).
   - In **Project Settings → Service Accounts → Generate new private key**.
   - In Render → **Environment**, add:
     - `FIREBASE_STORAGE_BUCKET` = `your-app.firebasestorage.app`
     - `FIREBASE_CREDENTIALS_JSON` = contents of the service account JSON.
5. Submit your live `https://<your-app>.onrender.com/sitemap.xml` in Google Search Console so Google indexes your site.
