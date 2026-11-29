# StudyBloom — Platform Belajar Pribadi Berbasis AI

StudyBloom adalah aplikasi belajar pribadi yang menggabungkan sistem manajemen materi, teknik belajar terbukti (SQ3R, Active Recall, Pomodoro, Kuis), dan **Google Gemini AI** melalui arsitektur backend yang aman.

## Struktur Folder Lengkap

```text
studybloom-complete/
├── .gitignore
├── README.md
├── frontend/
│   └── index.html                  # Aplikasi frontend lengkap (kompatibel GitHub Pages)
└── backend/
    ├── .env.example                # Template environment variables
    ├── package.json                # Konfigurasi & dependensi Node.js
    ├── src/
    │   ├── server.js               # Server Express, CORS, Rate Limiter, Auth Guard, Upload
    │   ├── documentParser.js       # Ekstraksi teks dokumen PDF, DOCX, dan TXT
    │   ├── validators.js           # Validasi input & normalisasi output JSON terstruktur
    │   └── geminiService.js        # Integrasi Google Gemini API & OCR gambar
    └── tests/
        └── validators.test.js      # Pengujian otomatis validator & ekstraksi dokumen
```

## 1. Petunjuk Instalasi Lokal

### Prasyarat
- **Node.js** versi 18.0.0 atau lebih baru.
- **API Key Google Gemini** dari [Google AI Studio](https://aistudio.google.com/).

### Langkah Instalasi Backend
```bash
cd studybloom-complete/backend
npm install
cp .env.example .env
```

Buka file `backend/.env` dan masukkan API key Anda:
```env
GEMINI_API_KEY=AIzaSy...kunci_anda...
GEMINI_MODEL=gemini-2.5-flash
GEMINI_FALLBACK_MODEL=gemini-2.5-flash-lite
PORT=8787
ALLOWED_ORIGINS=http://localhost:5500,http://127.0.0.1:5500
RATE_LIMIT_MAX=45
```

Jalankan server backend:
```bash
npm start
```
Buka `http://localhost:8787/api/health` untuk memastikan server aktif dan `geminiConfigured: true`.

### Menjalankan Frontend Secara Lokal
Buka `frontend/index.html` menggunakan ekstensi **Live Server** (VS Code) atau server statis lokal (`npx serve frontend` pada port `5500`).

## 2. Petunjuk Konfigurasi Gemini API & Keamanan Kuota

1. **Keamanan API Key:** `GEMINI_API_KEY` hanya disimpan di `backend/.env` (atau Environment Variables pada platform hosting). Jangan pernah menaruh API key di `frontend/index.html` maupun mengunggah `.env` ke GitHub.
2. **Pembatasan Permintaan (Rate Limiting):** Backend dilengkapi `express-rate-limit` (`RATE_LIMIT_MAX=45` permintaan per 15 menit per IP) serta token opsional `STUDYBLOOM_ACCESS_TOKEN` untuk mencegah penyalahgunaan kuota publik.
3. **Penggunaan Kuota & Kemungkinan Biaya:**
   - **Paket Gratis (Free Tier) Google AI Studio:** Memiliki batas permintaan per menit (RPM) dan per hari (RPD). Jika batas tercapai, backend akan mengembalikan kode HTTP `429` dan menampilkan pesan jelas di antarmuka StudyBloom.
   - **Paket Berbayar (Pay-as-you-go):** Jika menautkan akun penagihan Google Cloud, biaya dihitung berdasarkan jumlah token input (panjang materi yang dikirim) dan token output (soal/ringkasan yang dihasilkan). Batas maksimal teks input telah dikunci di backend (50.000 karakter) untuk mengendalikan pemakaian token.

## 3. Petunjuk Deployment (GitHub Pages + Backend Terpisah)

### Langkah A: Deploy Backend (Render / Railway / Koyeb)
1. Unggah proyek ke repositori GitHub (pastikan `.env` terabaikan oleh `.gitignore`).
2. Buat layanan **Web Service** baru di Render/Railway, arahkan **Root Directory** ke `backend`.
3. Isi **Build Command**: `npm install` dan **Start Command**: `npm start`.
4. Tambahkan **Environment Variables**:
   - `GEMINI_API_KEY`: API key Gemini Anda.
   - `GEMINI_MODEL`: `gemini-2.5-flash`
   - `ALLOWED_ORIGINS`: `https://<username>.github.io`
   - `STUDYBLOOM_ACCESS_TOKEN`: *(opsional)* kata sandi akses pribadi Anda.
5. Catat URL publik backend (contoh: `https://studybloom-backend.onrender.com`).

### Langkah B: Deploy Frontend ke GitHub Pages
1. Pada `frontend/index.html`, ubah `DEFAULT_BACKEND_URL` ke URL publik backend Anda (atau atur langsung melalui tombol **⚙ Konfigurasi Backend & Keamanan** di tab **AI Studio**).
2. Aktifkan **Settings → Pages** pada repositori GitHub Anda.
