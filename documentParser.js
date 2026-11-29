import pdfParse from 'pdf-parse/lib/pdf-parse.js';
import mammoth from 'mammoth';

const MAX_EXTRACTED_CHARS = 50000;
const IMAGE_MIMES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

export function isImageFile(file) {
  const name = (file?.originalname || '').toLowerCase();
  const mime = (file?.mimetype || '').toLowerCase();
  return (
    IMAGE_MIMES.includes(mime) ||
    name.endsWith('.jpg') ||
    name.endsWith('.jpeg') ||
    name.endsWith('.png') ||
    name.endsWith('.webp')
  );
}

function htmlTableToText(html) {
  if (!html) return '';
  return html
    .replace(/<\/?table[^>]*>/gi, '\n')
    .replace(/<tr[^>]*>/gi, '\n')
    .replace(/<\/(tr)>/gi, '\n')
    .replace(/<t[hd][^>]*>/gi, ' | ')
    .replace(/<\/(t[hd])>/gi, '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

export async function extractTextFromFile(file) {
  if (!file || !file.buffer) {
    throw new Error('File tidak valid atau kosong.');
  }

  const name = (file.originalname || '').toLowerCase();
  const mime = (file.mimetype || '').toLowerCase();
  let rawText = '';

  if (name.endsWith('.pdf') || mime === 'application/pdf') {
    const parsed = await pdfParse(file.buffer);
    rawText = parsed?.text || '';
  } else if (
    name.endsWith('.docx') ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const htmlRes = await mammoth.convertToHtml({ buffer: file.buffer });
    const tableStructured = htmlTableToText(htmlRes?.value || '');
    const rawRes = await mammoth.extractRawText({ buffer: file.buffer });
    rawText = tableStructured.trim().length >= 25 ? tableStructured : (rawRes?.value || '');
  } else if (name.endsWith('.txt') || mime === 'text/plain') {
    rawText = file.buffer.toString('utf-8');
  } else if (name.endsWith('.doc') || mime === 'application/msword') {
    throw new Error('Format .doc lama tidak didukung otomatis. Silakan simpan ulang sebagai .docx atau .pdf.');
  } else {
    throw new Error('Format dokumen tidak didukung. Gunakan PDF (.pdf), Word (.docx), atau TXT (.txt).');
  }

  const cleaned = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\s*\|\s*/g, ' | ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (cleaned.length < 25) {
    throw new Error(
      'Teks tidak dapat terbaca dari dokumen ini (kemungkinan PDF hasil scan/gambar atau dokumen kosong). Jika berupa gambar halaman buku, unggah sebagai JPG/PNG agar diproses OCR.'
    );
  }

  const truncated = cleaned.length > MAX_EXTRACTED_CHARS;
  return {
    text: truncated ? cleaned.slice(0, MAX_EXTRACTED_CHARS) : cleaned,
    charCount: cleaned.length,
    truncated
  };
}
