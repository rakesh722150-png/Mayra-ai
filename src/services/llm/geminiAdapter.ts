import {
  KeyTestResult,
  LLMAdapter,
  ModelInfo,
  ModelListResult,
  ProviderError,
} from '../../types';
import { buildErrorMessage } from './errors';
import { createProxyAdapter } from './proxyClient';

const GEMINI_MODELS_URL = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000';
const proxyFallback = createProxyAdapter('gemini');

function redactSecret(text: string, secret: string): string {
  if (!text) return '';
  if (!secret || secret.length < 4) return text;
  return text.split(secret).join('[REDACTED]');
}

function formatSnippet(text: string, secret: string, maxLen = 300): string {
  const safe = redactSecret(text || '', secret).slice(0, maxLen);
  return safe || '(empty response body)';
}

function mapGeminiModels(rawModels: any[]): ModelInfo[] {
  const seen = new Set<string>();
  const models: ModelInfo[] = [];

  for (const m of rawModels) {
    if (!m || typeof m !== 'object') continue;
    const rawName = typeof m.name === 'string' ? m.name.trim() : '';
    if (!rawName) continue;
    const id = rawName.replace(/^models\//i, '').trim();
    if (!id || seen.has(id)) continue;

    const methods = Array.isArray(m.supportedGenerationMethods)
      ? m.supportedGenerationMethods.filter((v: unknown): v is string => typeof v === 'string')
      : [];

    const supportsLive = methods.includes('bidiGenerateContent');
    const supportsGenerate = methods.includes('generateContent');
    if (!supportsLive && !supportsGenerate) continue;

    const isTinyTextOnly = /gemma-\d+-(1b|2b)/i.test(id);
    const isAudioOnly = /(native-audio|transcribe)/i.test(id) && !supportsLive;
    const supportsVision = !isTinyTextOnly && !isAudioOnly && !/tts/i.test(id);

    seen.add(id);
    models.push({
      id,
      name:
        typeof m.displayName === 'string' && m.displayName.trim()
          ? m.displayName.trim()
          : id,
      provider: 'gemini',
      supportsVision,
      supportsLive,
    });
  }

  return models.sort((a, b) => {
    if (a.supportsLive !== b.supportsLive) return a.supportsLive ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

async function fetchGeminiModelsInBrowser(apiKey: string): Promise<ModelListResult> {
  const savedKey = apiKey.trim();
  if (!savedKey) {
    throw new ProviderError('gemini', 'invalid_key', buildErrorMessage('gemini', 'invalid_key'), 401);
  }

  const collected: any[] = [];
  const seenTokens = new Set<string>();
  let pageToken = '';
  let lastStatus = 0;
  let lastContentType = '(none)';
  let lastSnippet = '';

  for (let page = 0; page < 20; page++) {
    const url = pageToken
      ? `${GEMINI_MODELS_URL}&pageToken=${encodeURIComponent(pageToken)}`
      : GEMINI_MODELS_URL;

    let res: Response;
    try {
      res = await fetch(url, {
        headers: {
          'x-goog-api-key': savedKey,
        },
      });
    } catch {
      throw new ProviderError('gemini', 'network', buildErrorMessage('gemini', 'network'));
    }

    lastStatus = res.status;
    lastContentType = res.headers.get('content-type') || '(none)';
    const text = await res.text();
    lastSnippet = formatSnippet(text, savedKey, 300);

    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      const diag = `HTTP ${lastStatus} | Content-Type: ${lastContentType}\n${lastSnippet}`;
      throw new ProviderError(
        'gemini',
        res.ok ? 'unknown' : res.status === 401 || res.status === 403 ? 'invalid_key' : 'unknown',
        `Failed to parse Gemini models response (${lastStatus}).`,
        lastStatus,
        diag
      );
    }

    if (!res.ok) {
      const rawMsg = redactSecret(
        typeof data?.error?.message === 'string' ? data.error.message : '',
        savedKey
      ).toLowerCase();
      let code: ProviderError['code'] = 'unknown';
      if (
        res.status === 401 ||
        res.status === 403 ||
        rawMsg.includes('api key') ||
        rawMsg.includes('api_key_invalid')
      ) {
        code = 'invalid_key';
      } else if (res.status === 402 || rawMsg.includes('billing') || rawMsg.includes('quota')) {
        code = 'no_credit';
      } else if (res.status === 429 || rawMsg.includes('rate limit')) {
        code = 'rate_limit';
      } else if (res.status >= 500) {
        code = 'network';
      }
      const diag = `HTTP ${lastStatus} | Content-Type: ${lastContentType}\n${lastSnippet}`;
      throw new ProviderError(
        'gemini',
        code,
        `${buildErrorMessage('gemini', code)} (HTTP ${lastStatus})`,
        lastStatus,
        diag
      );
    }

    if (!data || typeof data !== 'object' || !Array.isArray(data.models)) {
      const diag = `HTTP ${lastStatus} | Content-Type: ${lastContentType}\n${lastSnippet}`;
      throw new ProviderError(
        'gemini',
        'unknown',
        `Gemini response is missing data.models (HTTP ${lastStatus}).`,
        lastStatus,
        diag
      );
    }

    collected.push(...data.models);

    const nextToken =
      typeof data.nextPageToken === 'string' && data.nextPageToken.trim()
        ? data.nextPageToken.trim()
        : '';

    if (nextToken && !seenTokens.has(nextToken)) {
      seenTokens.add(nextToken);
      pageToken = nextToken;
    } else {
      break;
    }
  }

  const models = mapGeminiModels(collected);
  return {
    models,
    rawCount: collected.length,
    httpStatus: lastStatus,
    contentType: lastContentType,
    ...(models.length === 0 ? { rawBody: lastSnippet } : {}),
  };
}

export const geminiAdapter: LLMAdapter = {
  provider: 'gemini',
  listModelsWithMeta: fetchGeminiModelsInBrowser,
  async listModels(apiKey: string): Promise<ModelInfo[]> {
    const result = await fetchGeminiModelsInBrowser(apiKey);
    return result.models;
  },
  async testKey(apiKey: string): Promise<KeyTestResult> {
    const result = await fetchGeminiModelsInBrowser(apiKey);
    return {
      ok: true,
      modelCount: result.models.length,
      rawCount: result.rawCount,
      httpStatus: result.httpStatus,
      contentType: result.contentType,
      ...(result.rawBody ? { rawBody: result.rawBody } : {}),
    };
  },
  sendMessage: proxyFallback.sendMessage,
};
