import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { extractTextFromFile, isImageFile } from './documentParser.js';
import {
  validateQuizRequest,
  validateMaterialRequest,
  validateExplanationRequest,
  validateRecallGradeRequest,
  validateAssistantRequest
} from './validators.js';
import {
  generateQuestionsFromMaterial,
  generateSummaryFromMaterial,
  generateFlashcardsFromMaterial,
  generateActiveRecallPrompts,
  gradeActiveRecallAnswers,
  generateStepByStepExplanation,
  askStudyAssistant,
  extractTextFromImageBuffer,
  mapGeminiError
} from './geminiService.js';

const app = express();
const PORT = Number(process.env.PORT || 8787);

app.use(helmet());

const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error(`Origin ${origin} tidak diizinkan oleh kebijakan CORS backend.`));
    },
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-StudyBloom-Token']
  })
);

app.use(express.json({ limit: '1.5mb' }));

// Opsional: Proteksi token akses jika diset di .env
function optionalAuthGuard(req, res, next) {
  const requiredToken = (process.env.STUDYBLOOM_ACCESS_TOKEN || '').trim();
  if (!requiredToken) return next();
  const provided = String(req.headers['x-studybloom-token'] || '').trim();
  if (provided !== requiredToken) {
    return res.status(401).json({
      ok: false,
      code: 'UNAUTHORIZED',
      error: 'Token akses backend tidak valid atau belum diisi pada pengaturan frontend.'
    });
  }
  return next();
}

const aiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_MAX || 45),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    ok: false,
    code: 'RATE_LIMITED',
    error: 'Batas permintaan tercapai (maksimal per 15 menit). Tunggu beberapa menit sebelum mencoba lagi.'
  }
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
});

app.get('/api/health', (req, res) => {
  const hasKey =
    Boolean(process.env.GEMINI_API_KEY) &&
    process.env.GEMINI_API_KEY !== 'masukkan_api_key_gemini_anda_di_sini';
  res.json({
    ok: true,
    service: 'StudyBloom AI Backend v2',
    geminiConfigured: hasKey,
    authRequired: Boolean((process.env.STUDYBLOOM_ACCESS_TOKEN || '').trim()),
    model: process.env.GEMINI_MODEL || 'gemini-2.5-flash'
  });
});

// Ekstraksi dokumen PDF, DOCX, TXT, maupun OCR gambar JPG/PNG/WEBP
app.post('/api/extract-document', optionalAuthGuard, aiLimiter, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ ok: false, error: 'Pilih file PDF, DOCX, TXT, JPG, atau PNG terlebih dahulu.' });
    }

    if (isImageFile(req.file)) {
      const ocr = await extractTextFromImageBuffer(req.file.buffer, req.file.mimetype, req.file.originalname);
      return res.json({
        ok: true,
        mode: 'ocr',
        fileName: req.file.originalname,
        text: ocr.text,
        charCount: ocr.charCount,
        truncated: false
      });
    }

    const result = await extractTextFromFile(req.file);
    return res.json({
      ok: true,
      mode: 'document',
      fileName: req.file.originalname,
      text: result.text,
      charCount: result.charCount,
      truncated: result.truncated
    });
  } catch (err) {
    const mapped = mapGeminiError(err);
    return res.status(mapped.status === 500 ? 400 : mapped.status).json({
      ok: false,
      code: mapped.code,
      error: mapped.message || err?.message || 'Gagal membaca isi dokumen atau gambar.'
    });
  }
});

// 1. AI Question Generator
app.post('/api/ai/questions', optionalAuthGuard, aiLimiter, async (req, res) => {
  const checked = validateQuizRequest(req.body);
  if (!checked.ok) return res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', error: checked.error });
  try {
    const result = await generateQuestionsFromMaterial(checked.value);
    return res.json({ ok: true, questions: result.questions, modelUsed: result.modelUsed });
  } catch (err) {
    const mapped = mapGeminiError(err);
    return res.status(mapped.status).json({ ok: false, code: mapped.code, error: mapped.message });
  }
});

// 2. AI Summary
app.post('/api/ai/summary', optionalAuthGuard, aiLimiter, async (req, res) => {
  const checked = validateMaterialRequest(req.body, 80);
  if (!checked.ok) return res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', error: checked.error });
  try {
    const result = await generateSummaryFromMaterial(checked.value);
    return res.json({ ok: true, summary: result.summary, modelUsed: result.modelUsed });
  } catch (err) {
    const mapped = mapGeminiError(err);
    return res.status(mapped.status).json({ ok: false, code: mapped.code, error: mapped.message });
  }
});

// 3. AI Flashcards
app.post('/api/ai/flashcards', optionalAuthGuard, aiLimiter, async (req, res) => {
  const checked = validateMaterialRequest(req.body, 80);
  if (!checked.ok) return res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', error: checked.error });
  try {
    const result = await generateFlashcardsFromMaterial({
      ...checked.value,
      count: req.body?.count || 10
    });
    return res.json({ ok: true, cards: result.cards, modelUsed: result.modelUsed });
  } catch (err) {
    const mapped = mapGeminiError(err);
    return res.status(mapped.status).json({ ok: false, code: mapped.code, error: mapped.message });
  }
});

// 4A. AI Active Recall - Generate Questions
app.post('/api/ai/recall-questions', optionalAuthGuard, aiLimiter, async (req, res) => {
  const checked = validateMaterialRequest(req.body, 60);
  if (!checked.ok) return res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', error: checked.error });
  try {
    const result = await generateActiveRecallPrompts({
      ...checked.value,
      count: req.body?.count || 4
    });
    return res.json({ ok: true, questions: result.questions, modelUsed: result.modelUsed });
  } catch (err) {
    const mapped = mapGeminiError(err);
    return res.status(mapped.status).json({ ok: false, code: mapped.code, error: mapped.message });
  }
});

// 4B. AI Active Recall - Grade Answers
app.post('/api/ai/recall-grade', optionalAuthGuard, aiLimiter, async (req, res) => {
  const checked = validateRecallGradeRequest(req.body);
  if (!checked.ok) return res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', error: checked.error });
  try {
    const result = await gradeActiveRecallAnswers(checked.value);
    return res.json({ ok: true, review: result.review, modelUsed: result.modelUsed });
  } catch (err) {
    const mapped = mapGeminiError(err);
    return res.status(mapped.status).json({ ok: false, code: mapped.code, error: mapped.message });
  }
});

// 5. AI Explanation
app.post('/api/ai/explain', optionalAuthGuard, aiLimiter, async (req, res) => {
  const checked = validateExplanationRequest(req.body);
  if (!checked.ok) return res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', error: checked.error });
  try {
    const result = await generateStepByStepExplanation(checked.value);
    return res.json({ ok: true, explanation: result.explanation, modelUsed: result.modelUsed });
  } catch (err) {
    const mapped = mapGeminiError(err);
    return res.status(mapped.status).json({ ok: false, code: mapped.code, error: mapped.message });
  }
});

// 6. AI Study Assistant
app.post('/api/ai/assistant', optionalAuthGuard, aiLimiter, async (req, res) => {
  const checked = validateAssistantRequest(req.body);
  if (!checked.ok) return res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', error: checked.error });
  try {
    const result = await askStudyAssistant(checked.value);
    return res.json({ ok: true, reply: result.reply, modelUsed: result.modelUsed });
  } catch (err) {
    const mapped = mapGeminiError(err);
    return res.status(mapped.status).json({ ok: false, code: mapped.code, error: mapped.message });
  }
});

app.use((err, req, res, _next) => {
  if (err?.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ ok: false, error: 'Ukuran file terlalu besar. Maksimal 10 MB.' });
  }
  return res.status(400).json({ ok: false, error: err?.message || 'Terjadi kesalahan pada permintaan.' });
});

app.listen(PORT, () => {
  console.log(`StudyBloom AI Backend berjalan pada http://localhost:${PORT}`);
});
