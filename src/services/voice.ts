export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: any) => void) | null;
  onerror: ((event: any) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export function getSpeechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/[*_~#>]+/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectSpeechLang(text: string, fallbackLang: string): string {
  if (/[\u0980-\u09FF]/.test(text)) return 'bn-IN';
  if (/[\u0900-\u097F]/.test(text)) return 'hi-IN';
  return fallbackLang || 'en-IN';
}

export function speakText(
  text: string,
  fallbackLang: string,
  callbacks?: { onStart?: () => void; onEnd?: () => void }
): () => void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    callbacks?.onEnd?.();
    return () => {};
  }

  const synth = window.speechSynthesis;
  try {
    synth.cancel();
  } catch {
    // ignore
  }

  const cleaned = stripMarkdownForSpeech(text);
  if (!cleaned) {
    callbacks?.onEnd?.();
    return () => {};
  }

  const lang = detectSpeechLang(cleaned, fallbackLang);
  const utterance = new SpeechSynthesisUtterance(cleaned);
  utterance.lang = lang;
  utterance.rate = 1.0;
  utterance.pitch = 1.05;

  try {
    const voices = synth.getVoices();
    const langPrefix = lang.split('-')[0].toLowerCase();
    const matched =
      voices.find((v) => v.lang.toLowerCase() === lang.toLowerCase()) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix));
    if (matched) utterance.voice = matched;
  } catch {
    // ignore voice lookup failures
  }

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    callbacks?.onEnd?.();
  };

  utterance.onstart = () => callbacks?.onStart?.();
  utterance.onend = finish;
  utterance.onerror = finish;

  try {
    synth.speak(utterance);
  } catch {
    finish();
  }

  return () => {
    finished = true;
    try {
      synth.cancel();
    } catch {
      // ignore
    }
  };
}
