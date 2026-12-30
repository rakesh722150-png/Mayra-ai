import { ProviderId, ProviderKeys, SelectedModel } from '../types';

const KEYS_STORAGE_KEY = 'mayra_api_keys';
const SELECTED_MODEL_STORAGE_KEY = 'mayra_selected_model';
const VOICE_LANG_STORAGE_KEY = 'mayra_voice_lang';

const VALID_PROVIDERS: ProviderId[] = ['gemini', 'anthropic', 'openai', 'deepseek'];

export function loadApiKeys(): ProviderKeys {
  try {
    const raw = localStorage.getItem(KEYS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const result: ProviderKeys = {};
    for (const id of VALID_PROVIDERS) {
      if (typeof parsed[id] === 'string' && parsed[id].trim().length > 0) {
        result[id] = parsed[id].trim();
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function saveApiKey(provider: ProviderId, apiKey: string): ProviderKeys {
  const keys = loadApiKeys();
  const trimmed = apiKey.trim();
  if (trimmed) {
    keys[provider] = trimmed;
  } else {
    delete keys[provider];
  }
  localStorage.setItem(KEYS_STORAGE_KEY, JSON.stringify(keys));
  return keys;
}

export function deleteApiKey(provider: ProviderId): ProviderKeys {
  const keys = loadApiKeys();
  delete keys[provider];
  localStorage.setItem(KEYS_STORAGE_KEY, JSON.stringify(keys));
  return keys;
}

export function loadSelectedModel(): SelectedModel | null {
  try {
    const raw = localStorage.getItem(SELECTED_MODEL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      VALID_PROVIDERS.includes(parsed.provider) &&
      typeof parsed.model === 'string' &&
      parsed.model.trim().length > 0
    ) {
      return { provider: parsed.provider, model: parsed.model.trim() };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveSelectedModel(selected: SelectedModel | null): void {
  if (!selected) {
    localStorage.removeItem(SELECTED_MODEL_STORAGE_KEY);
    return;
  }
  localStorage.setItem(SELECTED_MODEL_STORAGE_KEY, JSON.stringify(selected));
}

export function loadVoiceLang(): string {
  try {
    return localStorage.getItem(VOICE_LANG_STORAGE_KEY) || 'en-IN';
  } catch {
    return 'en-IN';
  }
}

export function saveVoiceLang(lang: string): void {
  localStorage.setItem(VOICE_LANG_STORAGE_KEY, lang);
}
