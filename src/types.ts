export type ProviderId = 'gemini' | 'anthropic' | 'openai' | 'deepseek';

export interface ProviderMeta {
  id: ProviderId;
  label: string;
  placeholder: string;
  docsUrl: string;
}

export const PROVIDERS: ProviderMeta[] = [
  {
    id: 'gemini',
    label: 'Google Gemini',
    placeholder: 'AIza...',
    docsUrl: 'https://aistudio.google.com/apikey',
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    placeholder: 'sk-ant-...',
    docsUrl: 'https://console.anthropic.com/settings/keys',
  },
  {
    id: 'openai',
    label: 'OpenAI GPT',
    placeholder: 'sk-...',
    docsUrl: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    placeholder: 'sk-...',
    docsUrl: 'https://platform.deepseek.com/api_keys',
  },
];

export const PROVIDER_LABEL: Record<ProviderId, string> = {
  gemini: 'Google Gemini',
  anthropic: 'Anthropic Claude',
  openai: 'OpenAI GPT',
  deepseek: 'DeepSeek',
};

export type ProviderKeys = Partial<Record<ProviderId, string>>;

export interface ModelInfo {
  id: string;
  name: string;
  provider: ProviderId;
  supportsVision: boolean;
  supportsLive: boolean;
}

export interface SelectedModel {
  provider: ProviderId;
  model: string;
}

export interface Message {
  id: string;
  role: 'user' | 'model';
  text: string;
  isAudio?: boolean;
}

export interface ImagePayload {
  data: string; // base64 string without data: prefix
  mimeType: string; // e.g., 'image/jpeg'
}

export type ProviderErrorCode =
  | 'invalid_key'
  | 'no_credit'
  | 'rate_limit'
  | 'network'
  | 'model_not_found'
  | 'unknown';

export interface SerializedProviderError {
  code: ProviderErrorCode;
  message: string;
  status?: number;
  rawBody?: string;
}

export class ProviderError extends Error {
  code: ProviderErrorCode;
  status?: number;
  provider: ProviderId;
  rawBody?: string;

  constructor(
    provider: ProviderId,
    code: ProviderErrorCode,
    message: string,
    status?: number,
    rawBody?: string
  ) {
    super(message);
    this.name = 'ProviderError';
    this.provider = provider;
    this.code = code;
    this.status = status;
    this.rawBody = rawBody;
  }
}

export interface ModelListResult {
  models: ModelInfo[];
  rawCount: number;
  httpStatus?: number;
  contentType?: string;
  apiError?: string;
  rawBody?: string;
}

export interface KeyTestResult {
  ok: true;
  modelCount: number;
  rawCount: number;
  httpStatus?: number;
  contentType?: string;
  apiError?: string;
  rawBody?: string;
}

export interface LLMAdapter {
  provider: ProviderId;
  listModels: (apiKey: string) => Promise<ModelInfo[]>;
  listModelsWithMeta: (apiKey: string) => Promise<ModelListResult>;
  testKey: (apiKey: string) => Promise<KeyTestResult>;
  sendMessage: (
    model: string,
    history: Message[],
    image?: ImagePayload | null,
    options?: { systemInstruction?: string; apiKey?: string; signal?: AbortSignal }
  ) => Promise<string>;
}
