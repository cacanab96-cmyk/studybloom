import { GoogleGenAI, Type } from '@google/genai';
import {
  normalizeQuestionsOutput,
  normalizeSummaryOutput,
  normalizeFlashcardsOutput,
  normalizeExplanationOutput,
  cleanText
} from './validators.js';

const PRIMARY_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL || 'gemini-2.5-flash-lite';

function getClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'masukkan_api_key_gemini_anda_di_sini') {
    const err = new Error(
      'GEMINI_API_KEY belum dikonfigurasi di server backend. Tambahkan GEMINI_API_KEY pada environment variables.'
    );
    err.statusCode = 503;
    err.code = 'MISSING_API_KEY';
    throw err;
  }
  return new GoogleGenAI({ apiKey });
}

export function mapGeminiError(err) {
  const msg = String(err?.message || '');
  const status = Number(err?.status || err?.statusCode || 0);

  if (err?.code === 'MISSING_API_KEY') {
    return { status: 503, code: 'MISSING_API_KEY', message: err.message };
  }

  if (status === 429 || /quota|rate limit|resource_exhausted|too many requests/i.test(msg)) {
    return {
      status: 429,
      code: 'QUOTA_EXCEEDED',
      message:
        'Kuota penggunaan Google Gemini API sementara habis atau batas permintaan tercapai. Tunggu beberapa saat lalu coba lagi, atau periksa kuota API key di Google AI Studio.'
    };
  }

  if (
    status === 401 ||
    status === 403 ||
    /api key not valid|permission_denied|unauthenticated|invalid api key/i.test(msg)
  ) {
    return {
      status: 401,
      code: 'INVALID_API_KEY',
      message:
        'API key Google Gemini tidak valid atau tidak memiliki izin akses. Periksa kembali GEMINI_API_KEY di pengaturan server backend.'
    };
  }

  if (status === 400 || /invalid_argument/i.test(msg)) {
    return {
      status: 400,
      code: 'BAD_REQUEST',
      message:
        'Permintaan ke AI tidak dapat diproses karena isi materi terlalu panjang atau format tidak sesuai. Coba bagi materi menjadi bagian yang lebih singkat.'
    };
  }

  if (
    status === 503 ||
    status === 504 ||
    /overloaded|unavailable|timeout|econnreset|fetch failed|network/i.test(msg)
  ) {
    return {
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
      message:
        'Layanan Google Gemini sedang sibuk atau koneksi ke server AI terganggu. Silakan coba beberapa saat lagi.'
    };
  }

  return {
    status: 500,
    code: 'AI_ERROR',
    message: msg || 'Terjadi kesalahan saat memproses permintaan AI.'
  };
}

async function generateStructuredJSON({ systemInstruction, contents, responseSchema, temperature = 0.25 }) {
  const ai = getClient();
  const modelsToTry = [PRIMARY_MODEL];
  if (FALLBACK_MODEL && FALLBACK_MODEL !== PRIMARY_MODEL) {
    modelsToTry.push(FALLBACK_MODEL);
  }

  let lastError = null;
  for (const model of modelsToTry) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction,
          temperature,
          responseMimeType: 'application/json',
          responseSchema
        }
      });

      const text = response?.text;
      if (!text) throw new Error('Model AI tidak mengembalikan teks respons.');
      return { data: JSON.parse(text), modelUsed: model };
    } catch (err) {
      lastError = err;
      const mapped = mapGeminiError(err);
      if (['INVALID_API_KEY', 'BAD_REQUEST', 'MISSING_API_KEY'].includes(mapped.code)) {
        throw err;
      }
    }
  }

  throw lastError;
}

// OCR Gambar menggunakan Gemini Multimodal Vision
export async function extractTextFromImageBuffer(buffer, mimeType, fileName = 'gambar') {
  const ai = getClient();
  const base64Data = buffer.toString('base64');
  const prompt = `Transkripsikan seluruh teks yang terlihat pada gambar materi pelajaran ini (${fileName}) secara akurat dan berurutan dari atas ke bawah.
Aturan:
- Pertahankan judul, subjudul, poin-poin, definisi, dan rumus matematika/sains secara rapi.
- Jangan menambahkan penjelasan atau komentar di luar teks yang tertulis di gambar.
- Jika gambar tidak memuat teks yang dapat dibaca, kembalikan string kosong.`;

  const response = await ai.models.generateContent({
    model: PRIMARY_MODEL,
    contents: [
      {
        inlineData: {
          mimeType: mimeType || 'image/jpeg',
          data: base64Data
        }
      },
      prompt
    ],
    config: { temperature: 0.1 }
  });

  const text = cleanText(response?.text || '', 50000);
  if (text.length < 15) {
    throw new Error('Tidak ditemukan teks yang terbaca jelas pada gambar tersebut.');
  }
  return { text, charCount: text.length, truncated: false, modelUsed: PRIMARY_MODEL };
}

const DIFFICULTY_RUBRIC = {
  mudah: `Tingkat MUDAH (Level C1-C2 Bloom): fokus pada definisi eksplisit, istilah dasar, dan fakta langsung yang tertulis jelas di materi.`,
  sedang: `Tingkat SEDANG (Level C3 Bloom): fokus pada penerapan konsep pada contoh kasus/situasi, hubungan sebab-akibat, dan perbandingan konsep dalam materi.`,
  sulit: `Tingkat SULIT (Level C4-C5 Bloom): fokus pada analisis skenario kompleks, sintesis beberapa bagian materi sekaligus, dan pengecoh logis berbasis miskonsepsi.`,
  campuran: `Tingkat CAMPURAN: proporsi seimbang (~30% mudah, ~40% sedang, ~30% sulit).`
};

const QTYPE_INSTRUCTION = {
  pilihan_ganda: `Semua soal harus bertipe "pilihan_ganda" dengan tepat 4 opsi jawaban (indeks 0..3) dan 1 jawaban benar.`,
  benar_salah: `Semua soal harus bertipe "benar_salah" berupa pernyataan yang diuji kebenarannya berdasarkan materi (options: ["Benar", "Salah"], correctIndex: 0 untuk Benar atau 1 untuk Salah).`,
  uraian: `Semua soal harus bertipe "uraian" (pertanyaan terbuka/esai singkat yang menguji pemahaman mendalam) dengan options: [], correctIndex: -1, dan modelAnswer berisi kunci jawaban lengkap yang diharapkan.`,
  campuran: `Variasikan jenis soal secara seimbang antara "pilihan_ganda" (~50%), "benar_salah" (~25%), dan "uraian" (~25%).`
};

export async function generateQuestionsFromMaterial({ material, subject, topic, count, difficulty, questionType }) {
  const systemInstruction = `Anda adalah pembuat soal ujian akademik dan guru ahli untuk mata pelajaran ${subject}.
ATURAN KETAT:
1. Buat soal HANYA berdasarkan fakta, konsep, data, atau informasi yang tercantum di dalam MATERI PENGGUNA.
2. DILARANG membuat soal di luar cakupan materi pengguna.
3. Sertakan kunci jawaban, pembahasan yang jelas, dan referensi bagian materi untuk setiap soal.
4. Gunakan bahasa Indonesia yang baku, jelas, dan mendidik.`;

  const prompt = `Mata Pelajaran: ${subject}
Topik/Bab: ${topic || 'Sesuai materi'}
Jumlah Soal: ${count} butir
Jenis Soal: ${QTYPE_INSTRUCTION[questionType]}
Tingkat Kesulitan: ${DIFFICULTY_RUBRIC[difficulty]}

MATERI PENGGUNA:
"""
${material}
"""

Buat tepat ${count} soal sesuai aturan di atas.`;

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      questions: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            type: { type: Type.STRING, description: 'pilihan_ganda, benar_salah, atau uraian' },
            prompt: { type: Type.STRING },
            options: { type: Type.ARRAY, items: { type: Type.STRING } },
            correctIndex: { type: Type.INTEGER },
            modelAnswer: { type: Type.STRING },
            explanation: { type: Type.STRING },
            reference: { type: Type.STRING },
            difficulty: { type: Type.STRING },
            topic: { type: Type.STRING }
          },
          required: ['type', 'prompt', 'options', 'correctIndex', 'explanation', 'reference', 'difficulty']
        }
      }
    },
    required: ['questions']
  };

  const { data, modelUsed } = await generateStructuredJSON({
    systemInstruction,
    contents: prompt,
    responseSchema,
    temperature: difficulty === 'sulit' ? 0.35 : 0.25
  });

  return { questions: normalizeQuestionsOutput(data, count, topic), modelUsed };
}

export async function generateSummaryFromMaterial({ material, subject, title }) {
  const systemInstruction = `Anda adalah asisten belajar akademik. Susun rangkuman terstruktur HANYA berdasarkan isi materi pengguna.
Jika tidak ada rumus dalam materi, kembalikan array formulas kosong [].`;

  const prompt = `Judul Materi: ${title}
Mata Pelajaran: ${subject}

MATERI PENGGUNA:
"""
${material}
"""

Susun:
1. shortSummary (ringkasan singkat 3-5 kalimat),
2. fullSummary (ringkasan lengkap 2-4 paragraf),
3. keyPoints (daftar poin penting),
4. definitions (istilah penting & definisinya),
5. formulas (rumus jika ada dalam materi),
6. examples (contoh-contoh penting dari materi atau penerapannya),
7. conclusion (kesimpulan utama).`;

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      shortSummary: { type: Type.STRING },
      fullSummary: { type: Type.STRING },
      keyPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
      definitions: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            term: { type: Type.STRING },
            meaning: { type: Type.STRING }
          },
          required: ['term', 'meaning']
        }
      },
      formulas: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING },
            expression: { type: Type.STRING },
            notes: { type: Type.STRING }
          },
          required: ['name', 'expression', 'notes']
        }
      },
      examples: { type: Type.ARRAY, items: { type: Type.STRING } },
      conclusion: { type: Type.STRING }
    },
    required: ['shortSummary', 'fullSummary', 'keyPoints', 'definitions', 'formulas', 'examples', 'conclusion']
  };

  const { data, modelUsed } = await generateStructuredJSON({
    systemInstruction,
    contents: prompt,
    responseSchema,
    temperature: 0.2
  });

  return { summary: normalizeSummaryOutput(data), modelUsed };
}

export async function generateFlashcardsFromMaterial({ material, subject, title, count = 10 }) {
  const safeCount = Math.min(Math.max(Number(count) || 10, 4), 25);
  const systemInstruction = `Buat kartu belajar (flashcards) berdasarkan materi pengguna saja untuk latihan ingatan aktif.`;

  const prompt = `Judul Materi: ${title}
Mata Pelajaran: ${subject}
Jumlah Kartu: ${safeCount}

MATERI PENGGUNA:
"""
${material}
"""`;

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      cards: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            front: { type: Type.STRING },
            back: { type: Type.STRING },
            hint: { type: Type.STRING }
          },
          required: ['front', 'back']
        }
      }
    },
    required: ['cards']
  };

  const { data, modelUsed } = await generateStructuredJSON({
    systemInstruction,
    contents: prompt,
    responseSchema,
    temperature: 0.25
  });

  return { cards: normalizeFlashcardsOutput(data), modelUsed };
}

// AI Active Recall: membuat pertanyaan terbuka dari materi
export async function generateActiveRecallPrompts({ material, subject, count = 4 }) {
  const safeCount = Math.min(Math.max(Number(count) || 4, 3), 8);
  const systemInstruction = `Buat ${safeCount} pertanyaan terbuka (uraian singkat) berbasis materi pengguna untuk menguji pemahaman tanpa melihat catatan.`;

  const prompt = `Mata Pelajaran: ${subject}
Jumlah Pertanyaan: ${safeCount}

MATERI PENGGUNA:
"""
${material}
"""`;

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      questions: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            question: { type: Type.STRING },
            expectedConcept: { type: Type.STRING, description: 'Poin konsep inti yang diharapkan dalam jawaban siswa.' }
          },
          required: ['question', 'expectedConcept']
        }
      }
    },
    required: ['questions']
  };

  const { data, modelUsed } = await generateStructuredJSON({
    systemInstruction,
    contents: prompt,
    responseSchema,
    temperature: 0.25
  });

  const questions = (Array.isArray(data?.questions) ? data.questions : [])
    .map((q) => ({
      question: cleanText(q?.question || '', 600),
      expectedConcept: cleanText(q?.expectedConcept || '', 600)
    }))
    .filter((q) => q.question.length >= 8)
    .slice(0, safeCount);

  if (!questions.length) throw new Error('Gagal membuat pertanyaan Active Recall.');
  return { questions, modelUsed };
}

// AI Active Recall: memeriksa jawaban uraian, memberi koreksi, saran, dan konsep yang belum dikuasai
export async function gradeActiveRecallAnswers({ material, subject, items }) {
  const systemInstruction = `Anda adalah tutor akademik yang memeriksa jawaban latihan Active Recall siswa berdasarkan materi sumber.
Berikan penilaian objektif (skor 0-100), koreksi yang membangun, saran perbaikan, dan daftar konsep yang belum dikuasai siswa.`;

  const formattedItems = items
    .map(
      (it, idx) =>
        `Soal ${idx + 1}: ${it.question}
Konsep Acuan: ${it.expectedConcept || '-'}
Jawaban Siswa: ${it.userAnswer}`
    )
    .join('

');

  const prompt = `Mata Pelajaran: ${subject}

MATERI SUMBER:
"""
${material}
"""

JAWABAN SISWA:
${formattedItems}

Evaluasi setiap jawaban secara adil dan konstruktif berdasarkan materi sumber.`;

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      overallScore: { type: Type.INTEGER, description: 'Skor keseluruhan 0-100' },
      generalFeedback: { type: Type.STRING },
      evaluations: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            questionIndex: { type: Type.INTEGER },
            score: { type: Type.INTEGER },
            status: { type: Type.STRING, description: 'Tepat, Kurang Lengkap, atau Perlu Perbaikan' },
            correction: { type: Type.STRING },
            suggestion: { type: Type.STRING }
          },
          required: ['questionIndex', 'score', 'status', 'correction', 'suggestion']
        }
      },
      weakConcepts: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: 'Daftar konsep dari materi yang belum dikuasai siswa.'
      }
    },
    required: ['overallScore', 'generalFeedback', 'evaluations', 'weakConcepts']
  };

  const { data, modelUsed } = await generateStructuredJSON({
    systemInstruction,
    contents: prompt,
    responseSchema,
    temperature: 0.2
  });

  return {
    review: {
      overallScore: Math.min(Math.max(Number(data?.overallScore) || 0, 0), 100),
      generalFeedback: cleanText(data?.generalFeedback || '', 1500),
      evaluations: Array.isArray(data?.evaluations) ? data.evaluations : [],
      weakConcepts: Array.isArray(data?.weakConcepts)
        ? data.weakConcepts.map((w) => cleanText(String(w || ''), 300)).filter(Boolean)
        : []
    },
    modelUsed
  };
}

export async function generateStepByStepExplanation({ question, options, correctAnswer, material, subject }) {
  const systemInstruction = `Anda adalah tutor pribadi yang menjelaskan materi atau soal dengan bahasa sederhana, bertahap (langkah demi langkah), dan contoh yang relevan.
Jika materi sumber tersedia, utamakan penjelasan sesuai materi sumber tersebut.`;

  const optionsText = options.length
    ? `Pilihan Jawaban:
${options.map((o, i) => `${'ABCD'[i]}. ${o}`).join('
')}`
    : '';
  const correctText = correctAnswer ? `Kunci / Jawaban: ${correctAnswer}` : '';
  const materialText = material ? `MATERI SUMBER PENGGUNA:
"""
${material}
"""` : '';

  const prompt = `Mata Pelajaran: ${subject}
Pertanyaan / Konsep: ${question}
${optionsText}
${correctText}
${materialText}

Jelaskan dengan bahasa sederhana, langkah demi langkah, berikan contoh relevan, poin kunci, dan kesalahan yang sering terjadi.`;

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      simpleSummary: { type: Type.STRING, description: 'Penjelasan sederhana dan inti jawaban.' },
      steps: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            stepNumber: { type: Type.INTEGER },
            title: { type: Type.STRING },
            detail: { type: Type.STRING }
          },
          required: ['stepNumber', 'title', 'detail']
        }
      },
      relevantExample: { type: Type.STRING, description: 'Contoh konkret yang relevan agar mudah dipahami.' },
      keyTakeaway: { type: Type.STRING },
      commonMistake: { type: Type.STRING }
    },
    required: ['simpleSummary', 'steps', 'relevantExample', 'keyTakeaway', 'commonMistake']
  };

  const { data, modelUsed } = await generateStructuredJSON({
    systemInstruction,
    contents: prompt,
    responseSchema,
    temperature: 0.25
  });

  return { explanation: normalizeExplanationOutput(data), modelUsed };
}

// AI Study Assistant (Chat grounded strictly on uploaded material)
export async function askStudyAssistant({ question, material, title, subject, history }) {
  const systemInstruction = `Anda adalah AI Study Assistant untuk platform belajar StudyBloom.
ATURAN KEJUJURAN & SUMBER (WAJIB DIPATUHI):
1. Utamakan 100% informasi yang terdapat di dalam DOKUMEN MATERI PENGGUNA di bawah ini.
2. Jika jawaban atas pertanyaan pengguna TIDAK DITEMUKAN atau tidak dibahas dalam dokumen materi yang diunggah, katakan secara jujur dan jelas di awal jawaban: "Informasi tersebut tidak ditemukan dalam materi yang kamu unggah."
3. Jangan mengarang fakta seolah-olah berasal dari dokumen pengguna.
4. Jawab dengan bahasa Indonesia yang jelas, terstruktur, dan membantu proses belajar.`;

  const convoContext = history.length
    ? `Riwayat Percakapan Sebelumnya:
${history
        .map((h) => `${h.role === 'user' ? 'Siswa' : 'Asisten'}: ${h.text}`)
        .join('
')}

`
    : '';

  const prompt = `Judul Dokumen: ${title}
Mata Pelajaran: ${subject}

DOKUMEN MATERI PENGGUNA:
"""
${material}
"""

${convoContext}Pertanyaan Siswa Saat Ini: ${question}`;

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      foundInMaterial: {
        type: Type.BOOLEAN,
        description: 'true jika jawaban ditemukan dalam dokumen materi, false jika tidak ada di materi.'
      },
      answer: {
        type: Type.STRING,
        description: 'Jawaban lengkap, jelas, dan jujur sesuai aturan.'
      },
      citedQuote: {
        type: Type.STRING,
        description: 'Kutipan singkat atau bagian materi yang mendukung jawaban (kosongkan jika tidak ditemukan).'
      }
    },
    required: ['foundInMaterial', 'answer', 'citedQuote']
  };

  const { data, modelUsed } = await generateStructuredJSON({
    systemInstruction,
    contents: prompt,
    responseSchema,
    temperature: 0.2
  });

  return {
    reply: {
      foundInMaterial: Boolean(data?.foundInMaterial),
      answer: cleanText(data?.answer || '', 4000),
      citedQuote: cleanText(data?.citedQuote || '', 500)
    },
    modelUsed
  };
}
