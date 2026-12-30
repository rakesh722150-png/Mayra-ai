import { ImagePayload, KeyTestResult, LLMAdapter, Message, ModelInfo, ModelListResult, ProviderId } from '../../types';
import { geminiAdapter } from './geminiAdapter';
import { anthropicAdapter } from './anthropicAdapter';
import { openaiAdapter } from './openaiAdapter';
import { deepseekAdapter } from './deepseekAdapter';

const adapters: Record<ProviderId, LLMAdapter> = {
  gemini: geminiAdapter,
  anthropic: anthropicAdapter,
  openai: openaiAdapter,
  deepseek: deepseekAdapter,
};

export function getAdapter(provider: ProviderId): LLMAdapter {
  return adapters[provider];
}

/**
 * Common unified interface across Google Gemini, Anthropic Claude, OpenAI GPT, and DeepSeek.
 */
export async function sendMessage(
  provider: ProviderId,
  model: string,
  history: Message[],
  image?: ImagePayload | null,
  options?: { systemInstruction?: string; apiKey?: string; signal?: AbortSignal }
): Promise<string> {
  return getAdapter(provider).sendMessage(model, history, image, options);
}

export async function listProviderModels(provider: ProviderId, apiKey: string): Promise<ModelInfo[]> {
  return getAdapter(provider).listModels(apiKey);
}

export async function listProviderModelsWithMeta(
  provider: ProviderId,
  apiKey: string
): Promise<ModelListResult> {
  return getAdapter(provider).listModelsWithMeta(apiKey);
}

export async function testProviderKey(provider: ProviderId, apiKey: string): Promise<KeyTestResult> {
  return getAdapter(provider).testKey(apiKey);
}

export async function getServerLLMStatus(): Promise<{ serverGeminiConfigured: boolean }> {
  try {
    const res = await fetch('/api/llm/status');
    if (!res.ok) return { serverGeminiConfigured: false };
    const data = await res.json();
    return { serverGeminiConfigured: Boolean(data?.serverGeminiConfigured) };
  } catch {
    return { serverGeminiConfigured: false };
  }
}
