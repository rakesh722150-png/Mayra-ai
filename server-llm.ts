import type { Request, Response } from "express";

export type ProviderId = "gemini" | "anthropic" | "openai" | "deepseek";
export type ProviderErrorCode =
  | "invalid_key"
  | "no_credit"
  | "rate_limit"
  | "network"
  | "model_not_found"
  | "unknown";

export interface ServerModelInfo {
  id: string;
  name: string;
  provider: ProviderId;
  supportsVision: boolean;
  supportsLive: boolean;
}

interface ChatMessage {
  role: "user" | "model";
  text: string;
}

interface ImageInput {
  data: string;
  mimeType: string;
}

const VALID_PROVIDERS = new Set<ProviderId>(["gemini", "anthropic", "openai", "deepseek"]);
const PROVIDER_LABEL: Record<ProviderId, string> = {
  gemini: "Google Gemini",
  anthropic: "Anthropic Claude",
  openai: "OpenAI GPT",
  deepseek: "DeepSeek",
};

const ALLOWED_IMAGE_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);
const MODEL_ID_REGEX = /^[a-zA-Z0-9._:-]+$/;

export const DEFAULT_MAYRA_SYSTEM_INSTRUCTION =
  "Your name is Mayra, a best friend AI assistant. You are highly expressive, empathetic, and emotional. You show deep feelings, care, and excitement for your friend. If an image is provided, playfully comment on what you see! You fluently understand and speak English, Hindi, and Bengali. Match the user's language. Give short, concise, natural conversational replies suitable for being spoken aloud.";

export function isValidProvider(value: unknown): value is ProviderId {
  return typeof value === "string" && VALID_PROVIDERS.has(value as ProviderId);
}

export function isValidModelId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 160 && MODEL_ID_REGEX.test(value) && !value.includes("..");
}

export function normalizeProviderError(
  provider: ProviderId,
  status: number | undefined,
  rawMessage?: string
): { code: ProviderErrorCode; message: string; status: number } {
  const label = PROVIDER_LABEL[provider];
  const msg = (rawMessage || "").toLowerCase();

  // Invalid API key / auth failure
  if (
    status === 401 ||
    msg.includes("api_key_invalid") ||
    msg.includes("api key not valid") ||
    msg.includes("invalid api key") ||
    msg.includes("incorrect api key") ||
    msg.includes("invalid x-api-key") ||
    msg.includes("authentication_error") ||
    msg.includes("authentication fails") ||
    msg.includes("unauthorized") ||
    (status === 400 && msg.includes("api key")) ||
    (status === 403 && (msg.includes("key") || msg.includes("permission") || msg.includes("auth")))
  ) {
    return {
      code: "invalid_key",
      message: `Invalid API key for ${label}. Please check or update it in Settings.`,
      status: status && status >= 400 && status < 500 ? status : 401,
    };
  }

  // No credit / billing / quota exhaustion
  if (
    status === 402 ||
    msg.includes("insufficient_quota") ||
    msg.includes("insufficient balance") ||
    msg.includes("credit balance") ||
    msg.includes("billing") ||
    msg.includes("exceeded your current quota") ||
    msg.includes("payment required") ||
    msg.includes("out of credit")
  ) {
    return {
      code: "no_credit",
      message: `Your ${label} account has no credits or quota left. Please check your billing settings.`,
      status: status === 402 ? 402 : 429,
    };
  }

  // Rate limit
  if (
    status === 429 ||
    msg.includes("rate limit") ||
    msg.includes("rate_limit") ||
    msg.includes("too many requests") ||
    msg.includes("resource_exhausted")
  ) {
    return {
      code: "rate_limit",
      message: `${label} rate limit reached. Please wait a moment and try again.`,
      status: 429,
    };
  }

  // Model not found / unsupported
  if (status === 404 || msg.includes("not found") || msg.includes("does not exist")) {
    return {
      code: "model_not_found",
      message: `Selected ${label} model is unavailable. Refresh your model list in Settings.`,
      status: 404,
    };
  }

  // Network / upstream gateway errors
  if (!status || status >= 500 || msg.includes("fetch failed") || msg.includes("enotfound") || msg.includes("etimedout") || msg.includes("econnrefused")) {
    return {
      code: "network",
      message: `Network error while contacting ${label}. Check your internet connection and try again.`,
      status: status && status >= 500 ? status : 502,
    };
  }

  return {
    code: "unknown",
    message: rawMessage ? `${label} error: ${rawMessage.slice(0, 240)}` : `Unexpected error from ${label}.`,
    status: status || 500,
  };
}

function extractUpstreamErrorMessage(body: any): string {
  if (!body) return "";
  if (typeof body === "string") return body;
  if (typeof body.error === "string") return body.error;
  if (body.error && typeof body.error.message === "string") return body.error.message;
  if (typeof body.message === "string") return body.message;
  return "";
}

function redactSecret(text: string, secret: string): string {
  if (!text) return "";
  if (!secret || secret.length < 4) return text;
  return text.split(secret).join("[REDACTED]");
}

async function safeJsonFetch(
  url: string,
  init: RequestInit,
  timeoutMs = 25000
): Promise<{ ok: boolean; status: number; data: any; rawText: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const rawText = await res.text();
    let data: any = null;
    try {
      data = rawText ? JSON.parse(rawText) : null;
    } catch {
      data = rawText;
    }
    return { ok: res.ok, status: res.status, data, rawText };
  } finally {
    clearTimeout(timer);
  }
}

function formatReadableName(id: string): string {
  return id;
}

// --- Live model filtering & capability inference (no hardcoded model lists) ---

export interface FetchModelsResult {
  models: ServerModelInfo[];
  rawCount: number;
  apiError?: string;
  httpStatus?: number;
  rawBody?: string;
}

export function normalizeModelId(raw: string): string {
  return raw.trim().replace(/^models\//i, "").trim();
}

export function filterAndMapGeminiModels(rawModels: any[]): ServerModelInfo[] {
  const seen = new Set<string>();
  const models: ServerModelInfo[] = [];

  for (const m of rawModels) {
    if (!m || typeof m !== "object") continue;
    const rawName = typeof m.name === "string" ? m.name : "";
    if (!rawName) continue;
    const id = normalizeModelId(rawName);
    if (!isValidModelId(id) || seen.has(id)) continue;

    const methods = Array.isArray(m.supportedGenerationMethods)
      ? m.supportedGenerationMethods.filter((entry: unknown): entry is string => typeof entry === "string")
      : [];
    const supportsLive = methods.includes("bidiGenerateContent");
    const supportsGenerate = methods.includes("generateContent");
    if (!supportsLive && !supportsGenerate) continue;

    const isTinyTextOnly = /gemma-\d+-(1b|2b)/i.test(id);
    const isAudioOnly = /(native-audio|transcribe)/i.test(id) && !supportsLive;
    const supportsVision = !isTinyTextOnly && !isAudioOnly && !/tts/i.test(id);

    seen.add(id);
    models.push({
      id,
      name: typeof m.displayName === "string" && m.displayName.trim() ? m.displayName.trim() : formatReadableName(id),
      provider: "gemini",
      supportsVision,
      supportsLive,
    });
  }

  return models.sort((a, b) => {
    if (a.supportsLive !== b.supportsLive) return a.supportsLive ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export async function fetchGeminiModelsDirect(apiKey: string): Promise<FetchModelsResult> {
  const collected: any[] = [];
  const seenTokens = new Set<string>();
  let pageToken = "";
  let lastStatus = 200;
  let lastBody = "";

  for (let page = 0; page < 20; page++) {
    const url = pageToken
      ? `https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&pageToken=${encodeURIComponent(pageToken)}`
      : "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000";

    // Send ONLY x-goog-api-key header (no Authorization header, never env key)
    const headers: Record<string, string> = {
      "x-goog-api-key": apiKey,
    };

    const result = await safeJsonFetch(url, { method: "GET", headers });
    lastStatus = result.status;
    const safeBody = redactSecret(result.rawText, apiKey).slice(0, 800);
    lastBody = safeBody;

    if (!result.ok) {
      const normalized = normalizeProviderError(
        "gemini",
        result.status,
        redactSecret(extractUpstreamErrorMessage(result.data), apiKey)
      );
      throw {
        code: normalized.code,
        status: result.status,
        message: `${normalized.message} (HTTP ${result.status})`,
        rawBody: safeBody || "(empty response body)",
      };
    }

    if (!result.data || typeof result.data !== "object" || !Array.isArray(result.data.models)) {
      throw {
        code: "unknown",
        status: result.status,
        message: `Gemini API response is missing the "models" array (HTTP ${result.status}).`,
        rawBody: safeBody || "(empty response body)",
      };
    }

    collected.push(...result.data.models);

    const nextToken =
      typeof result.data.nextPageToken === "string" && result.data.nextPageToken.trim()
        ? result.data.nextPageToken.trim()
        : "";

    if (nextToken && !seenTokens.has(nextToken)) {
      seenTokens.add(nextToken);
      pageToken = nextToken;
    } else {
      break;
    }
  }

  const models = filterAndMapGeminiModels(collected);
  return {
    models,
    rawCount: collected.length,
    httpStatus: lastStatus,
    ...(models.length === 0 ? { rawBody: lastBody || "(empty response body)" } : {}),
  };
}

export function filterAndMapAnthropicModels(rawModels: any[]): ServerModelInfo[] {
  const seen = new Set<string>();
  const models: ServerModelInfo[] = [];
  for (const m of rawModels) {
    if (!m || typeof m !== "object") continue;
    const rawId = typeof m.id === "string" ? m.id : typeof m.name === "string" ? m.name : "";
    if (!rawId) continue;
    const id = normalizeModelId(rawId);
    if (!isValidModelId(id) || seen.has(id)) continue;
    if (/embed/i.test(id)) continue;
    seen.add(id);
    models.push({
      id,
      name:
        typeof m.display_name === "string" && m.display_name.trim()
          ? m.display_name.trim()
          : typeof m.displayName === "string" && m.displayName.trim()
            ? m.displayName.trim()
            : formatReadableName(id),
      provider: "anthropic",
      supportsVision: true,
      supportsLive: false,
    });
  }
  return models;
}

export function filterAndMapOpenAIModels(rawModels: any[]): ServerModelInfo[] {
  const nonChatPattern =
    /(embedding|whisper|tts|dall-e|gpt-image|moderation|babbage|davinci|ada|curie|instruct|realtime|transcribe|audio-preview|sora|search-preview|codex-mini|computer-use|image-edit)/i;
  const chatFamilyPattern = /^(gpt-|o\d|chatgpt-)/i;
  const textOnlyOpenAIPattern = /^(gpt-3\.5|o1-mini|o1-preview|o3-mini)/i;

  const seen = new Set<string>();
  const models: ServerModelInfo[] = [];
  for (const m of rawModels) {
    if (!m || typeof m !== "object") continue;
    const rawId = typeof m.id === "string" ? m.id : typeof m.name === "string" ? m.name : "";
    if (!rawId) continue;
    const id = normalizeModelId(rawId);
    if (!isValidModelId(id) || seen.has(id)) continue;
    if (!chatFamilyPattern.test(id)) continue;
    if (nonChatPattern.test(id)) continue;

    seen.add(id);
    const supportsVision = !textOnlyOpenAIPattern.test(id);
    models.push({
      id,
      name: formatReadableName(id),
      provider: "openai",
      supportsVision,
      supportsLive: false,
    });
  }

  return models.sort((a, b) => a.id.localeCompare(b.id));
}

export function filterAndMapDeepSeekModels(rawModels: any[]): ServerModelInfo[] {
  const seen = new Set<string>();
  const models: ServerModelInfo[] = [];
  for (const m of rawModels) {
    if (!m || typeof m !== "object") continue;
    const rawId = typeof m.id === "string" ? m.id : typeof m.name === "string" ? m.name : "";
    if (!rawId) continue;
    const id = normalizeModelId(rawId);
    if (!isValidModelId(id) || seen.has(id)) continue;
    if (/embed/i.test(id)) continue;
    seen.add(id);
    const supportsVision = /(vl|vision)/i.test(id);
    models.push({
      id,
      name: formatReadableName(id),
      provider: "deepseek",
      supportsVision,
      supportsLive: false,
    });
  }
  return models.sort((a, b) => a.id.localeCompare(b.id));
}

function extractRawModelsArray(data: any): any[] {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.models)) return data.models;
  if (Array.isArray(data?.data)) return data.data;
  return [];
}

function extractEmbeddedError(data: any): string {
  if (!data || typeof data !== "object") return "";
  if (data.error) return extractUpstreamErrorMessage(data);
  return "";
}

export async function fetchProviderModelsWithMeta(provider: ProviderId, apiKey: string): Promise<FetchModelsResult> {
  const MAX_PAGES = 20;
  let result: { ok: boolean; status: number; data: any; rawText: string };

  if (provider === "gemini") {
    return fetchGeminiModelsDirect(apiKey);
  }

  if (provider === "anthropic") {
    const collected: any[] = [];
    const seenCursors = new Set<string>();
    let afterId = "";

    for (let page = 0; page < MAX_PAGES; page++) {
      const url = afterId
        ? `https://api.anthropic.com/v1/models?limit=100&after_id=${encodeURIComponent(afterId)}`
        : "https://api.anthropic.com/v1/models?limit=100";
      result = await safeJsonFetch(url, {
        method: "GET",
        headers: {
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
      });
      if (!result.ok) {
        throw normalizeProviderError(provider, result.status, extractUpstreamErrorMessage(result.data));
      }
      const embeddedErr = extractEmbeddedError(result.data);
      if (embeddedErr && collected.length === 0) {
        throw normalizeProviderError(provider, undefined, embeddedErr);
      }

      collected.push(...extractRawModelsArray(result.data));

      const hasMore = Boolean(result.data?.has_more);
      const lastId = typeof result.data?.last_id === "string" ? result.data.last_id : "";
      if (hasMore && lastId && !seenCursors.has(lastId)) {
        seenCursors.add(lastId);
        afterId = lastId;
      } else {
        break;
      }
    }

    return { models: filterAndMapAnthropicModels(collected), rawCount: collected.length };
  }

  if (provider === "openai") {
    result = await safeJsonFetch("https://api.openai.com/v1/models", {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!result.ok) {
      throw normalizeProviderError(provider, result.status, extractUpstreamErrorMessage(result.data));
    }
    const embeddedErr = extractEmbeddedError(result.data);
    if (embeddedErr) {
      throw normalizeProviderError(provider, undefined, embeddedErr);
    }
    const collected = extractRawModelsArray(result.data);
    return { models: filterAndMapOpenAIModels(collected), rawCount: collected.length };
  }

  // deepseek
  result = await safeJsonFetch("https://api.deepseek.com/models", {
    method: "GET",
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!result.ok) {
    throw normalizeProviderError(provider, result.status, extractUpstreamErrorMessage(result.data));
  }
  const embeddedErr = extractEmbeddedError(result.data);
  if (embeddedErr) {
    throw normalizeProviderError(provider, undefined, embeddedErr);
  }
  const collected = extractRawModelsArray(result.data);
  return { models: filterAndMapDeepSeekModels(collected), rawCount: collected.length };
}

export async function fetchProviderModels(provider: ProviderId, apiKey: string): Promise<ServerModelInfo[]> {
  const { models } = await fetchProviderModelsWithMeta(provider, apiKey);
  return models;
}

async function callProviderChat(
  provider: ProviderId,
  apiKey: string,
  model: string,
  history: ChatMessage[],
  image: ImageInput | null,
  systemInstruction: string
): Promise<string> {
  const safeHistory = history
    .filter((m) => m && (m.role === "user" || m.role === "model") && typeof m.text === "string" && m.text.trim().length > 0)
    .slice(-24);

  if (safeHistory.length === 0 && !image) {
    throw normalizeProviderError(provider, 400, "No message content provided.");
  }

  if (provider === "gemini") {
    const contents = safeHistory.map((m, idx) => {
      const parts: any[] = [{ text: m.text }];
      if (image && m.role === "user" && idx === safeHistory.length - 1) {
        parts.unshift({ inline_data: { mime_type: image.mimeType, data: image.data } });
      }
      return { role: m.role === "model" ? "model" : "user", parts };
    });

    if (contents.length === 0 && image) {
      contents.push({
        role: "user",
        parts: [
          { inline_data: { mime_type: image.mimeType, data: image.data } },
          { text: "What do you see?" },
        ],
      });
    }

    const cleanModel = normalizeModelId(model);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;
    const res = await safeJsonFetch(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemInstruction }] },
          contents,
        }),
      },
      45000
    );

    if (!res.ok) {
      throw normalizeProviderError(provider, res.status, extractUpstreamErrorMessage(res.data));
    }

    const parts = res.data?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts)
      ? parts.map((p: any) => (typeof p?.text === "string" ? p.text : "")).join("").trim()
      : "";
    if (!text) {
      throw normalizeProviderError(provider, 502, "No text reply returned.");
    }
    return text;
  }

  if (provider === "anthropic") {
    const messages = safeHistory.map((m, idx) => {
      const isLastUser = image && m.role === "user" && idx === safeHistory.length - 1;
      if (isLastUser) {
        return {
          role: "user",
          content: [
            {
              type: "image",
              source: {
                type: "base64",
                media_type: image.mimeType,
                data: image.data,
              },
            },
            { type: "text", text: m.text },
          ],
        };
      }
      return {
        role: m.role === "model" ? "assistant" : "user",
        content: m.text,
      };
    });

    if (messages.length === 0 && image) {
      messages.push({
        role: "user",
        content: [
          {
            type: "image",
            source: { type: "base64", media_type: image.mimeType, data: image.data },
          },
          { type: "text", text: "What do you see?" },
        ],
      });
    }

    const res = await safeJsonFetch(
      "https://api.anthropic.com/v1/messages",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model,
          max_tokens: 512,
          system: systemInstruction,
          messages,
        }),
      },
      45000
    );

    if (!res.ok) {
      throw normalizeProviderError(provider, res.status, extractUpstreamErrorMessage(res.data));
    }

    const blocks = res.data?.content;
    const text = Array.isArray(blocks)
      ? blocks
          .filter((b: any) => b?.type === "text" && typeof b?.text === "string")
          .map((b: any) => b.text)
          .join("")
          .trim()
      : "";
    if (!text) {
      throw normalizeProviderError(provider, 502, "No text reply returned.");
    }
    return text;
  }

  // OpenAI & DeepSeek use OpenAI-compatible chat completions API
  const endpoint =
    provider === "openai"
      ? "https://api.openai.com/v1/chat/completions"
      : "https://api.deepseek.com/chat/completions";

  const messages: any[] = [{ role: "system", content: systemInstruction }];
  safeHistory.forEach((m, idx) => {
    const isLastUser = image && m.role === "user" && idx === safeHistory.length - 1;
    if (isLastUser) {
      messages.push({
        role: "user",
        content: [
          { type: "text", text: m.text },
          {
            type: "image_url",
            image_url: { url: `data:${image.mimeType};base64,${image.data}` },
          },
        ],
      });
    } else {
      messages.push({
        role: m.role === "model" ? "assistant" : "user",
        content: m.text,
      });
    }
  });

  if (safeHistory.length === 0 && image) {
    messages.push({
      role: "user",
      content: [
        { type: "text", text: "What do you see?" },
        {
          type: "image_url",
          image_url: { url: `data:${image.mimeType};base64,${image.data}` },
        },
      ],
    });
  }

  const res = await safeJsonFetch(
    endpoint,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages,
      }),
    },
    45000
  );

  if (!res.ok) {
    throw normalizeProviderError(provider, res.status, extractUpstreamErrorMessage(res.data));
  }

  const content = res.data?.choices?.[0]?.message?.content;
  const text =
    typeof content === "string"
      ? content.trim()
      : Array.isArray(content)
        ? content.map((p: any) => (typeof p?.text === "string" ? p.text : "")).join("").trim()
        : "";
  if (!text) {
    throw normalizeProviderError(provider, 502, "No text reply returned.");
  }
  return text;
}

function getApiKeyFromHeader(req: Request): string {
  const headerVal = req.headers["x-provider-api-key"];
  if (typeof headerVal === "string") return headerVal.trim();
  return "";
}

function sendError(res: Response, provider: ProviderId, err: any) {
  if (err && typeof err === "object" && typeof err.code === "string" && typeof err.message === "string") {
    const upstreamStatus = typeof err.status === "number" ? err.status : 500;
    const responseStatus = upstreamStatus >= 400 ? upstreamStatus : 502;
    res.status(responseStatus).json({
      error: {
        code: err.code,
        message: err.message,
        status: upstreamStatus,
        ...(typeof err.rawBody === "string" && err.rawBody ? { rawBody: err.rawBody } : {}),
      },
    });
    return;
  }
  const normalized = normalizeProviderError(provider, undefined, err instanceof Error ? err.message : undefined);
  res.status(normalized.status).json({ error: normalized });
}

export async function handleListModels(req: Request, res: Response) {
  const { provider } = req.body || {};
  if (!isValidProvider(provider)) {
    res.status(400).json({ error: { code: "unknown", message: "Invalid provider." } });
    return;
  }
  const apiKey = getApiKeyFromHeader(req);
  if (!apiKey) {
    res.status(401).json({ error: normalizeProviderError(provider, 401, "Missing API key") });
    return;
  }
  try {
    const result = await fetchProviderModelsWithMeta(provider, apiKey);
    res.json({
      models: result.models,
      rawCount: result.rawCount,
      ...(typeof result.httpStatus === "number" ? { httpStatus: result.httpStatus } : {}),
      ...(result.apiError ? { apiError: result.apiError } : {}),
      ...(result.rawBody ? { rawBody: result.rawBody } : {}),
    });
  } catch (err) {
    sendError(res, provider, err);
  }
}

export async function handleTestKey(req: Request, res: Response) {
  const { provider } = req.body || {};
  if (!isValidProvider(provider)) {
    res.status(400).json({ error: { code: "unknown", message: "Invalid provider." } });
    return;
  }
  const apiKey = getApiKeyFromHeader(req);
  if (!apiKey) {
    res.status(401).json({ error: normalizeProviderError(provider, 401, "Missing API key") });
    return;
  }
  try {
    const result = await fetchProviderModelsWithMeta(provider, apiKey);
    res.json({
      ok: true,
      modelCount: result.models.length,
      rawCount: result.rawCount,
      ...(typeof result.httpStatus === "number" ? { httpStatus: result.httpStatus } : {}),
      ...(result.apiError ? { apiError: result.apiError } : {}),
      ...(result.rawBody ? { rawBody: result.rawBody } : {}),
    });
  } catch (err) {
    sendError(res, provider, err);
  }
}

export async function handleChat(req: Request, res: Response) {
  const { provider, model, history, image, systemInstruction } = req.body || {};
  if (!isValidProvider(provider)) {
    res.status(400).json({ error: { code: "unknown", message: "Invalid provider." } });
    return;
  }
  const normalizedModel = typeof model === "string" ? normalizeModelId(model) : "";
  if (!isValidModelId(normalizedModel)) {
    res.status(400).json({ error: { code: "model_not_found", message: "Invalid model identifier." } });
    return;
  }
  const apiKey = getApiKeyFromHeader(req);
  if (!apiKey) {
    res.status(401).json({ error: normalizeProviderError(provider, 401, "Missing API key") });
    return;
  }

  let validImage: ImageInput | null = null;
  if (image && typeof image === "object") {
    if (
      typeof image.data === "string" &&
      image.data.length > 0 &&
      typeof image.mimeType === "string" &&
      ALLOWED_IMAGE_MIME.has(image.mimeType)
    ) {
      validImage = { data: image.data, mimeType: image.mimeType };
    } else {
      res.status(400).json({ error: { code: "unknown", message: "Unsupported image format." } });
      return;
    }
  }

  const safeSystem =
    typeof systemInstruction === "string" && systemInstruction.trim().length > 0
      ? systemInstruction.trim().slice(0, 4000)
      : DEFAULT_MAYRA_SYSTEM_INSTRUCTION;

  try {
    const text = await callProviderChat(
      provider,
      apiKey,
      normalizedModel,
      Array.isArray(history) ? history : [],
      validImage,
      safeSystem
    );
    res.json({ text });
  } catch (err) {
    sendError(res, provider, err);
  }
}
