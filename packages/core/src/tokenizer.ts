/** "latin" is an alias of "en". */
export type TokenizerMode = "auto" | "en" | "latin" | "ko" | "cjk";

// Korean particles and common verb/ending suffixes, sorted longest first.
const KO_SUFFIXES = [
  "으로부터",
  "에게서는",
  "에서는",
  "에서도",
  "에서만",
  "에게는",
  "에게도",
  "으로서",
  "으로써",
  "으로는",
  "으로도",
  "까지는",
  "부터는",
  "이라는",
  "이라고",
  "이라면",
  "습니다",
  "합니다",
  "됩니다",
  "입니다",
  "였습니다",
  "했습니다",
  "되겠습니다",
  "하겠습니다",
  "이었습니다",
  "았습니다",
  "었습니다",
  "하는지",
  "되는지",
  "인지를",
  "에서",
  "에게",
  "으로",
  "까지",
  "부터",
  "마다",
  "처럼",
  "보다",
  "같이",
  "조차",
  "마저",
  "이나",
  "이란",
  "라는",
  "하고",
  "하며",
  "하면",
  "해서",
  "하여",
  "했다",
  "한다",
  "하는",
  "하기",
  "하지",
  "되는",
  "된다",
  "되어",
  "되고",
  "되면",
  "했던",
  "하던",
  "합니까",
  "습니까",
  "나요",
  "까요",
  "네요",
  "군요",
  "지요",
  "어요",
  "아요",
  "해요",
  "이다",
  "이며",
  "이고",
  "이면",
  "인지",
  "은",
  "는",
  "이",
  "가",
  "을",
  "를",
  "의",
  "에",
  "도",
  "만",
  "로",
  "와",
  "과",
  "나",
  "고",
  "며",
  "면",
  "한",
  "할",
  "된",
  "될",
  "해",
  "다",
  "요",
  "까",
  "죠",
  "함",
  "음",
  "임",
].sort((a, b) => b.length - a.length);

export function stemKorean(word: string): string {
  const chars = Array.from(word.normalize("NFC"));
  for (const suffix of KO_SUFFIXES) {
    const sChars = Array.from(suffix);
    if (chars.length <= sChars.length) continue;
    let matches = true;
    for (let i = 0; i < sChars.length; i++) {
      if (chars[chars.length - sChars.length + i] !== sChars[i]) {
        matches = false;
        break;
      }
    }
    if (!matches) continue;
    const remaining = chars.length - sChars.length;
    if (remaining >= 2) {
      return chars.slice(0, remaining).join("");
    }
  }
  return chars.join("");
}

function codePoint(ch: string): number {
  return ch.codePointAt(0) ?? 0;
}

function isHangulChar(ch: string): boolean {
  const c = codePoint(ch);
  return (
    (c >= 0xac00 && c <= 0xd7a3) ||
    (c >= 0x1100 && c <= 0x11ff) ||
    (c >= 0x3130 && c <= 0x318f) ||
    (c >= 0xa960 && c <= 0xa97f) ||
    (c >= 0xd7b0 && c <= 0xd7ff)
  );
}

function isCjkChar(ch: string): boolean {
  const c = codePoint(ch);
  return (
    (c >= 0x3040 && c <= 0x30ff) || // Hiragana + Katakana
    (c >= 0x31f0 && c <= 0x31ff) || // Katakana phonetic extensions
    (c >= 0x3400 && c <= 0x4dbf) || // CJK Extension A
    (c >= 0x4e00 && c <= 0x9fff) || // CJK Unified Ideographs
    (c >= 0xf900 && c <= 0xfaff) || // CJK Compatibility Ideographs
    (c >= 0xff66 && c <= 0xff9f) || // Halfwidth Katakana
    (c >= 0x20000 && c <= 0x2a6df) || // CJK Extension B
    (c >= 0x2a700 && c <= 0x2ebef) ||
    (c >= 0x30000 && c <= 0x323af)
  );
}

const ALNUM_RE = /[\p{L}\p{N}]/u;

type ScriptKind = "hangul" | "cjk" | "latin";

function kindOf(ch: string): ScriptKind | null {
  if (isHangulChar(ch)) return "hangul";
  if (isCjkChar(ch)) return "cjk";
  if (ALNUM_RE.test(ch)) return "latin";
  return null;
}

export function tokenize(text: string, mode: TokenizerMode = "auto"): string {
  if (!text) return "";

  const koRules = mode === "auto" || mode === "ko";
  const cjkRules = mode === "auto" || mode === "cjk";

  const normalized = text.normalize("NFC");
  const tokens: string[] = [];

  let currentKind: ScriptKind | null = null;
  let run = "";

  const flush = (kind: ScriptKind, value: string): void => {
    if (!value) return;
    if (kind === "hangul" && koRules) {
      const stem = stemKorean(value);
      const chars = Array.from(stem);
      if (chars.length >= 2) {
        tokens.push(`k${stem}`);
      } else if (chars.length === 1) {
        tokens.push(`u${stem}`);
      }
      const runChars = Array.from(value);
      for (let i = 0; i < runChars.length - 1; i++) {
        tokens.push(`b${runChars[i]}${runChars[i + 1]}`);
      }
    } else if (kind === "cjk" && cjkRules) {
      const chars = Array.from(value);
      if (chars.length >= 2) {
        tokens.push(value);
      }
      for (let i = 0; i < chars.length - 1; i++) {
        tokens.push(`c${chars[i]}${chars[i + 1]}`);
      }
    } else {
      const lower = value.toLowerCase();
      if (lower.length > 1) {
        tokens.push(lower);
      }
    }
  };

  for (const ch of Array.from(normalized)) {
    const kind = kindOf(ch);
    if (kind === null) {
      if (currentKind && run) flush(currentKind, run);
      currentKind = null;
      run = "";
      continue;
    }
    if (currentKind === kind) {
      run += ch;
    } else {
      if (currentKind && run) flush(currentKind, run);
      currentKind = kind;
      run = ch;
    }
  }
  if (currentKind && run) flush(currentKind, run);

  return tokens.join(" ");
}

const EN_STOPWORDS = [
  "a",
  "about",
  "after",
  "again",
  "all",
  "also",
  "am",
  "an",
  "and",
  "any",
  "are",
  "as",
  "at",
  "be",
  "because",
  "been",
  "before",
  "being",
  "between",
  "both",
  "but",
  "by",
  "can",
  "could",
  "did",
  "do",
  "does",
  "doing",
  "done",
  "for",
  "from",
  "get",
  "give",
  "had",
  "has",
  "have",
  "having",
  "he",
  "her",
  "here",
  "hers",
  "him",
  "his",
  "how",
  "i",
  "if",
  "in",
  "into",
  "is",
  "it",
  "its",
  "just",
  "know",
  "let",
  "like",
  "me",
  "more",
  "most",
  "my",
  "need",
  "no",
  "not",
  "of",
  "on",
  "only",
  "or",
  "our",
  "out",
  "over",
  "please",
  "she",
  "should",
  "show",
  "so",
  "some",
  "tell",
  "than",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "this",
  "those",
  "to",
  "too",
  "under",
  "us",
  "use",
  "used",
  "using",
  "very",
  "want",
  "was",
  "we",
  "were",
  "what",
  "when",
  "where",
  "which",
  "who",
  "whom",
  "whose",
  "why",
  "will",
  "with",
  "would",
  "you",
  "your",
  "explain",
  "find",
  "mean",
  "means",
  "work",
  "works",
];

const KO_STOPWORDS = [
  "방법",
  "어떻게",
  "어떤",
  "어떠한",
  "무엇",
  "무엇을",
  "무엇이",
  "무엇인가",
  "뭐",
  "뭘",
  "뭐야",
  "뭐지",
  "뭔가",
  "뭔지",
  "왜",
  "언제",
  "어디",
  "어디서",
  "누가",
  "누구",
  "알려",
  "알려줘",
  "알려주세요",
  "설명",
  "설명해",
  "설명해줘",
  "설명해주세요",
  "가르쳐",
  "가르쳐줘",
  "도와줘",
  "해줘",
  "해주세요",
  "주세요",
  "부탁",
  "부탁해",
  "찾아",
  "찾아줘",
  "보여줘",
  "정리",
  "정리해",
  "요약",
  "요약해",
  "대해",
  "대한",
  "관해",
  "관련",
  "관련된",
  "인가요",
  "인가",
  "있나요",
  "있어",
  "있나",
  "하나요",
  "할까",
  "할까요",
  "되나요",
  "나요",
  "까요",
  "좀",
  "제발",
  "그",
  "이",
  "저",
  "및",
  "와",
  "과",
  "을",
  "를",
  "은",
  "는",
  "의",
  "에",
  "에서",
  "으로",
  "로",
  "도",
  "만",
  "하는",
  "하는지",
  "했습니다",
  "합니다",
  "입니다",
  "습니다",
  "되는",
  "된다",
  "때",
  "경우",
  "것",
  "수",
  "등",
  "위해",
  "위한",
  "통해",
  "통한",
];

export function queryStopTokens(mode: TokenizerMode = "auto"): Set<string> {
  void mode;
  const set = new Set<string>([...EN_STOPWORDS, ...KO_STOPWORDS]);
  for (const word of KO_STOPWORDS) {
    const parts = tokenize(word, "ko").split(" ").filter(Boolean);
    for (const part of parts) set.add(part);
  }
  return set;
}
