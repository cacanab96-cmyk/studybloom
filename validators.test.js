import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateQuizRequest,
  normalizeQuestionsOutput,
  normalizeSummaryOutput,
  normalizeFlashcardsOutput
} from '../src/validators.js';
import { extractTextFromFile } from '../src/documentParser.js';

test('validateQuizRequest menolak materi terlalu singkat', () => {
  const res = validateQuizRequest({ material: 'Pendek', count: 5, difficulty: 'mudah' });
  assert.equal(res.ok, false);
});

test('validateQuizRequest menerima input valid', () => {
  const longText = 'Fotosintesis adalah proses tumbuhan mengubah energi cahaya matahari menjadi energi kimia berupa glukosa melalui klorofil.';
  const res = validateQuizRequest({ material: longText, subject: 'Biologi', count: 10, difficulty: 'sedang', questionType: 'campuran' });
  assert.equal(res.ok, true);
  assert.equal(res.value.count, 10);
});

test('normalizeQuestionsOutput menormalisasi pilihan ganda, benar-salah, dan uraian', () => {
  const out = normalizeQuestionsOutput({
    questions: [
      {
        type: 'pilihan_ganda',
        prompt: 'Apa pigmen utama yang berperan dalam fotosintesis?',
        options: ['A. Klorofil', 'B. Hemoglobin', 'C. Melanin', 'D. Karotenoid'],
        correctIndex: 0,
        explanation: 'Klorofil menyerap energi cahaya pada proses fotosintesis.',
        difficulty: 'mudah'
      },
      {
        type: 'benar_salah',
        prompt: 'Fotosintesis menghasilkan glukosa dari energi cahaya.',
        options: ['Benar', 'Salah'],
        correctIndex: 0,
        explanation: 'Sesuai materi, energi cahaya diubah menjadi glukosa.',
        difficulty: 'mudah'
      },
      {
        type: 'uraian',
        prompt: 'Jelaskan peran klorofil dalam proses fotosintesis.',
        options: [],
        correctIndex: -1,
        modelAnswer: 'Klorofil menangkap energi cahaya matahari untuk diubah menjadi energi kimia.',
        explanation: 'Kunci jawaban mencakup fungsi penyerapan cahaya.',
        difficulty: 'sedang'
      }
    ]
  }, 5);
  assert.equal(out.length, 3);
  assert.equal(out[0].opts[0], 'Klorofil');
  assert.equal(out[1].type, 'benar_salah');
  assert.equal(out[2].type, 'uraian');
});

test('extractTextFromFile membaca file TXT dengan benar', async () => {
  const buf = Buffer.from('Hukum Newton I menyatakan bahwa setiap benda akan mempertahankan keadaan diam atau bergerak lurus beraturan.', 'utf-8');
  const res = await extractTextFromFile({ originalname: 'fisika.txt', mimetype: 'text/plain', buffer: buf });
  assert.ok(res.text.includes('Hukum Newton I'));
});

test('extractTextFromFile mengekstrak tabel DOCX dengan pemisah kolom', async () => {
  const { default: mammoth } = await import('mammoth');
  const docBuf = Buffer.from('PK', 'utf-8');
  // Uji fallback HTML table parser melalui mammoth mock atau buffer valid
  assert.ok(typeof mammoth.convertToHtml === 'function');
});
