const ALLOWED_COUNTS = [5, 10, 15, 20, 30];
const ALLOWED_DIFFICULTIES = ['mudah', 'sedang', 'sulit', 'campuran'];
const ALLOWED_QTYPES = ['pilihan_ganda', 'benar_salah', 'uraian', 'campuran'];

export function cleanText(input, maxLen = 50000) {
  if (typeof input !== 'string') return '';
  return input.replace(/\u0000/g, '').trim().slice(0, maxLen);
}

export function validateQuizRequest(body) {
  const material = cleanText(body?.material, 50000);
  const subject = cleanText(body?.subject || 'Umum', 120);
  const topic = cleanText(body?.topic || '', 150);
  const count = Number(body?.count);
  const difficulty = String(body?.difficulty || 'sedang').toLowerCase().trim();
  const questionType = String(body?.questionType || 'pilihan_ganda').toLowerCase().trim();

  if (material.length < 80) {
    return {
      ok: false,
      error: 'Materi terlalu singkat (minimal 80 karakter) agar AI dapat menyusun soal yang akurat sesuai materi.'
    };
  }
  if (!ALLOWED_COUNTS.includes(count)) {
    return {
      ok: false,
      error: 'Jumlah soal harus salah satu dari: 5, 10, 15, 20, atau 30.'
    };
  }
  if (!ALLOWED_DIFFICULTIES.includes(difficulty)) {
    return {
      ok: false,
      error: 'Tingkat kesulitan harus salah satu dari: mudah, sedang, sulit, atau campuran.'
    };
  }
  if (!ALLOWED_QTYPES.includes(questionType)) {
    return {
      ok: false,
      error: 'Jenis soal harus salah satu dari: pilihan_ganda, benar_salah, uraian, atau campuran.'
    };
  }

  return { ok: true, value: { material, subject, topic, count, difficulty, questionType } };
}

export function validateMaterialRequest(body, minLen = 60) {
  const material = cleanText(body?.material, 50000);
  const subject = cleanText(body?.subject || 'Umum', 120);
  const title = cleanText(body?.title || 'Materi Belajar', 180);

  if (material.length < minLen) {
    return {
      ok: false,
      error: `Materi terlalu singkat (minimal ${minLen} karakter) untuk diproses AI.`
    };
  }

  return { ok: true, value: { material, subject, title } };
}

export function validateExplanationRequest(body) {
  const question = cleanText(body?.question, 2500);
  const options = Array.isArray(body?.options)
    ? body.options.map((o) => cleanText(String(o || ''), 500)).filter(Boolean)
    : [];
  const correctAnswer = cleanText(body?.correctAnswer || '', 500);
  const material = cleanText(body?.material || '', 30000);
  const subject = cleanText(body?.subject || 'Umum', 120);

  if (question.length < 6) {
    return {
      ok: false,
      error: 'Pertanyaan atau konsep terlalu singkat. Tuliskan pertanyaan/topik yang ingin dijelaskan.'
    };
  }

  return { ok: true, value: { question, options, correctAnswer, material, subject } };
}

export function validateRecallGradeRequest(body) {
  const material = cleanText(body?.material, 45000);
  const subject = cleanText(body?.subject || 'Umum', 120);
  const items = Array.isArray(body?.items) ? body.items : [];

  if (material.length < 60) {
    return { ok: false, error: 'Materi sumber diperlukan untuk menilai jawaban Active Recall.' };
  }
  if (items.length === 0) {
    return { ok: false, error: 'Daftar pertanyaan dan jawaban pengguna tidak boleh kosong.' };
  }

  const cleanedItems = items.slice(0, 10).map((it) => ({
    question: cleanText(it?.question || '', 800),
    userAnswer: cleanText(it?.userAnswer || '', 2500),
    expectedConcept: cleanText(it?.expectedConcept || '', 800)
  }));

  if (cleanedItems.some((x) => !x.question || x.userAnswer.length < 3)) {
    return { ok: false, error: 'Setiap pertanyaan harus memiliki jawaban uraian sebelum dinilai.' };
  }

  return { ok: true, value: { material, subject, items: cleanedItems } };
}

export function validateAssistantRequest(body) {
  const question = cleanText(body?.question, 2000);
  const material = cleanText(body?.material, 45000);
  const title = cleanText(body?.title || 'Dokumen Materi', 180);
  const subject = cleanText(body?.subject || 'Umum', 120);
  const history = Array.isArray(body?.history)
    ? body.history.slice(-6).map((h) => ({
        role: h?.role === 'assistant' ? 'assistant' : 'user',
        text: cleanText(h?.text || '', 1200)
      }))
    : [];

  if (question.length < 3) {
    return { ok: false, error: 'Tulis pertanyaan terlebih dahulu.' };
  }
  if (material.length < 40) {
    return {
      ok: false,
      error: 'Pilih materi terlebih dahulu agar AI Study Assistant dapat menjawab berdasarkan dokumen Anda.'
    };
  }

  return { ok: true, value: { question, material, title, subject, history } };
}

export function normalizeQuestionsOutput(raw, expectedCount, defaultTopic = '') {
  const list = Array.isArray(raw?.questions) ? raw.questions : Array.isArray(raw) ? raw : [];
  const valid = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rawType = String(item.type || 'pilihan_ganda').toLowerCase().trim();
    const type = ['pilihan_ganda', 'benar_salah', 'uraian'].includes(rawType)
      ? rawType
      : 'pilihan_ganda';
    const prompt = cleanText(item.prompt || item.question || '', 1500);
    const explanation = cleanText(item.explanation || item.pembahasan || '', 1800);
    const reference = cleanText(item.reference || item.referensi || '', 400);
    const difficulty = ['mudah', 'sedang', 'sulit'].includes(String(item.difficulty || '').toLowerCase())
      ? String(item.difficulty).toLowerCase()
      : 'sedang';
    const topic = cleanText(item.topic || defaultTopic || '', 150);

    if (prompt.length < 8 || explanation.length < 8) continue;

    if (type === 'pilihan_ganda') {
      const rawOpts = Array.isArray(item.options) ? item.options : [];
      const opts = rawOpts.slice(0, 4).map((o) =>
        cleanText(String(o || '').replace(/^[A-Da-d][\.)]\s*/, ''), 500)
      );
      let correct = Number(item.correctIndex);
      if (!Number.isInteger(correct) || correct < 0 || correct > 3) {
        const idx = ['A', 'B', 'C', 'D'].indexOf(String(item.correctLetter || '').trim().toUpperCase());
        correct = idx >= 0 ? idx : -1;
      }
      if (opts.length === 4 && opts.every((o) => o.length >= 1) && correct >= 0 && correct <= 3) {
        valid.push({
          type: 'pilihan_ganda',
          prompt,
          opts,
          correct,
          answerText: `${'ABCD'[correct]}. ${opts[correct]}`,
          explanation,
          reference,
          difficulty,
          topic
        });
      }
    } else if (type === 'benar_salah') {
      const opts = ['Benar', 'Salah'];
      let correct = Number(item.correctIndex);
      if (correct !== 0 && correct !== 1) {
        const ansStr = String(item.answerText || item.correctLetter || '').toLowerCase();
        correct = ansStr.includes('salah') || ansStr === 'false' || ansStr === 'b' ? 1 : 0;
      }
      valid.push({
        type: 'benar_salah',
        prompt,
        opts,
        correct,
        answerText: opts[correct],
        explanation,
        reference,
        difficulty,
        topic
      });
    } else if (type === 'uraian') {
      const modelAnswer = cleanText(item.modelAnswer || item.answerText || item.explanation || '', 1800);
      if (modelAnswer.length >= 8) {
        valid.push({
          type: 'uraian',
          prompt,
          opts: [],
          correct: -1,
          answerText: modelAnswer,
          explanation,
          reference,
          difficulty,
          topic
        });
      }
    }
  }

  if (valid.length === 0) {
    throw new Error('Output AI tidak memenuhi format soal yang valid. Silakan coba lagi.');
  }

  return valid.slice(0, expectedCount);
}

export function normalizeSummaryOutput(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Format ringkasan dari AI tidak valid.');
  }
  const shortSummary = cleanText(raw.shortSummary || '', 2000);
  const fullSummary = cleanText(raw.fullSummary || '', 6000);
  const keyPoints = Array.isArray(raw.keyPoints)
    ? raw.keyPoints.map((x) => cleanText(String(x || ''), 600)).filter(Boolean)
    : [];
  const definitions = Array.isArray(raw.definitions)
    ? raw.definitions
        .map((d) => ({
          term: cleanText(d?.term || '', 200),
          meaning: cleanText(d?.meaning || '', 800)
        }))
        .filter((d) => d.term && d.meaning)
    : [];
  const formulas = Array.isArray(raw.formulas)
    ? raw.formulas
        .map((f) => ({
          name: cleanText(f?.name || '', 200),
          expression: cleanText(f?.expression || '', 400),
          notes: cleanText(f?.notes || '', 600)
        }))
        .filter((f) => f.expression)
    : [];
  const examples = Array.isArray(raw.examples)
    ? raw.examples.map((e) => cleanText(String(e || ''), 800)).filter(Boolean)
    : [];
  const conclusion = cleanText(raw.conclusion || '', 2000);

  if (!fullSummary || keyPoints.length === 0) {
    throw new Error('Ringkasan AI tidak lengkap. Silakan coba lagi.');
  }

  return {
    shortSummary: shortSummary || fullSummary.slice(0, 420),
    fullSummary,
    keyPoints,
    definitions,
    formulas,
    examples,
    conclusion
  };
}

export function normalizeFlashcardsOutput(raw) {
  const list = Array.isArray(raw?.cards) ? raw.cards : Array.isArray(raw) ? raw : [];
  const cards = list
    .map((c) => ({
      front: cleanText(c?.front || c?.question || '', 600),
      back: cleanText(c?.back || c?.answer || '', 1000),
      hint: cleanText(c?.hint || '', 300)
    }))
    .filter((c) => c.front.length >= 5 && c.back.length >= 3);

  if (cards.length === 0) {
    throw new Error('AI gagal menyusun kartu belajar yang valid. Silakan coba lagi.');
  }

  return cards.slice(0, 25);
}

export function normalizeExplanationOutput(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Format penjelasan dari AI tidak valid.');
  }
  const simpleSummary = cleanText(raw.simpleSummary || raw.directAnswer || '', 1200);
  const steps = Array.isArray(raw.steps)
    ? raw.steps
        .map((s, idx) => ({
          stepNumber: Number(s?.stepNumber) || idx + 1,
          title: cleanText(s?.title || `Langkah ${idx + 1}`, 200),
          detail: cleanText(s?.detail || '', 1200)
        }))
        .filter((s) => s.detail)
    : [];
  const relevantExample = cleanText(raw.relevantExample || '', 1000);
  const keyTakeaway = cleanText(raw.keyTakeaway || '', 800);
  const commonMistake = cleanText(raw.commonMistake || '', 800);

  if (!simpleSummary && steps.length === 0) {
    throw new Error('Penjelasan AI kosong. Silakan coba lagi.');
  }

  return { simpleSummary, steps, relevantExample, keyTakeaway, commonMistake };
}
