import { ImagePayload, KeyTestResult, LLMAdapter, Message, ModelInfo, ModelListResult, ProviderError, ProviderId } from '../../types';
import { buildErrorMessage, toProviderError } from './errors';
import { loadApiKeys } from '../storage';

async function proxyPost<T>(
  provider: ProviderId,
  path: string,
  apiKey: string,
  body: Record<string, unknown>,
  signal?: AbortSignal
): Promise<T> {
  const key = apiKey.trim();
  if (!key) {
    throw new ProviderError(provider, 'invalid_key', buildErrorMessage(provider, 'invalid_key'), 401);
  }

  let res: Response;
  try {
    res = await fetch(path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-provider-api-key': key,
      },
      body: JSON.stringify({ provider, ...body }),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new ProviderError(provider, 'network', buildErrorMessage(provider, 'network'));
  }

  let json: any = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }

  if (!res.ok || json?.error) {
    throw toProviderError(provider, json?.error?.status ?? res.status, json ?? undefined);
  }

  return json as T;
}

export function createProxyAdapter(provider: ProviderId): LLMAdapter {
  return {
    provider,
    async listModelsWithMeta(apiKey: string): Promise<ModelListResult> {
      const data = await proxyPost<{
        models?: ModelInfo[];
        rawCount?: number;
        httpStatus?: number;
        apiError?: string;
        rawBody?: string;
      }>(provider, '/api/llm/models', apiKey, {});
      const models = Array.isArray(data?.models) ? data.models : [];
      return {
        models,
        rawCount: typeof data?.rawCount === 'number' ? data.rawCount : models.length,
        ...(typeof data?.httpStatus === 'number' ? { httpStatus: data.httpStatus } : {}),
        ...(typeof data?.apiError === 'string' && data.apiError ? { apiError: data.apiError } : {}),
        ...(typeof data?.rawBody === 'string' && data.rawBody ? { rawBody: data.rawBody } : {}),
      };
    },
    async listModels(apiKey: string): Promise<ModelInfo[]> {
      const data = await proxyPost<{ models?: ModelInfo[] }>(provider, '/api/llm/models', apiKey, {});
      return Array.isArray(data?.models) ? data.models : [];
    },
    async testKey(apiKey: string): Promise<KeyTestResult> {
      const data = await proxyPost<{
        ok: true;
        modelCount: number;
        rawCount?: number;
        httpStatus?: number;
        apiError?: string;
        rawBody?: string;
      }>(provider, '/api/llm/test', apiKey, {});
      const modelCount = typeof data?.modelCount === 'number' ? data.modelCount : 0;
      return {
        ok: true,
        modelCount,
        rawCount: typeof data?.rawCount === 'number' ? data.rawCount : modelCount,
        ...(typeof data?.httpStatus === 'number' ? { httpStatus: data.httpStatus } : {}),
        ...(typeof data?.apiError === 'string' && data.apiError ? { apiError: data.apiError } : {}),
        ...(typeof data?.rawBody === 'string' && data.rawBody ? { rawBody: data.rawBody } : {}),
      };
    },
    async sendMessage(
      model: string,
      history: Message[],
      image?: ImagePayload | null,
      options?: { systemInstruction?: string; apiKey?: string; signal?: AbortSignal }
    ): Promise<string> {
      const apiKey = options?.apiKey ?? loadApiKeys()[provider] ?? '';
      const data = await proxyPost<{ text?: string }>(
        provider,
        '/api/llm/chat',
        apiKey,
        {
          model,
          history: history.map((m) => ({ role: m.role, text: m.text })),
          image: image ?? undefined,
          systemInstruction: options?.systemInstruction,
        },
        options?.signal
      );
      if (!data || typeof data.text !== 'string') {
        throw new ProviderError(provider, 'unknown', buildErrorMessage(provider, 'unknown', 'Empty reply.'));
      }
      return data.text;
    },
  };
}
