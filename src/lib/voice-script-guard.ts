/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
/**
 * Strict Voice & Transcription Script Guard (English / Roman Urdu ONLY).
 * Never allows Hindi (Devanagari) or Urdu/Arabic script in voice/transcript outputs.
 */

const DEVANAGARI_RE = /[\u0900-\u097F]+/g;
const URDU_ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]+/g;

const DEVANAGARI_MAP: Record<string, string> = {
  अ: "a", आ: "aa", इ: "i", ई: "ee", उ: "u", ऊ: "oo", ए: "e", ऐ: "ai", ओ: "o", औ: "au",
  क: "k", ख: "kh", ग: "g", घ: "gh", च: "ch", छ: "chh", ज: "j", झ: "jh",
  ट: "t", ठ: "th", ड: "d", ढ: "dh", ण: "n", त: "t", थ: "th", द: "d", ध: "dh", न: "n",
  प: "p", फ: "ph", ब: "b", भ: "bh", म: "m", य: "y", र: "r", ल: "l", व: "w",
  श: "sh", ष: "sh", स: "s", ह: "h", "ा": "a", "ि": "i", "ी": "ee", "ु": "u", "ू": "oo",
  "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ं": "n", "ँ": "n", "्": "", "।": ".",
};

const URDU_MAP: Record<string, string> = {
  آ: "aa", ا: "a", ب: "b", پ: "p", ت: "t", ٹ: "t", ث: "s", ج: "j", چ: "ch", ح: "h", خ: "kh",
  د: "d", ڈ: "d", ذ: "z", ر: "r", ڑ: "r", ز: "z", ژ: "zh", س: "s", ش: "sh", ص: "s", ض: "z",
  ط: "t", ظ: "z", ع: "a", غ: "gh", ف: "f", ق: "q", ک: "k", ك: "k", گ: "g", ل: "l", م: "m",
  ن: "n", ں: "n", و: "o", ہ: "h", ھ: "h", ه: "h", ی: "y", ي: "y", ے: "e", "،": ",", "۔": ".", "؟": "?",
};

const PHRASES: Array<[string, string]> = [
  ["بچاؤ", "bachao"], ["مدد", "madad"], ["آگ", "aag"], ["چور", "chor"], ["خطرہ", "khatra"],
  ["बचाओ", "bachao"], ["मदद", "madad"], ["आग", "aag"], ["चोर", "chor"], ["खतरा", "khatra"],
];

export function enforceEnglishOrRomanUrdu(text: string): string {
  if (!text) return "";
  let out = text;
  for (const [src, dst] of PHRASES) {
    if (out.includes(src)) out = out.replaceAll(src, dst);
  }
  out = out.replace(DEVANAGARI_RE, (m) => Array.from(m).map((ch) => DEVANAGARI_MAP[ch] ?? "").join(""));
  out = out.replace(URDU_ARABIC_RE, (m) => Array.from(m).map((ch) => URDU_MAP[ch] ?? "").join(""));
  return out.replace(/\s+/g, " ").trim();
}

export function hasBlockedVoiceScript(text: string): boolean {
  return DEVANAGARI_RE.test(text) || URDU_ARABIC_RE.test(text);
}
