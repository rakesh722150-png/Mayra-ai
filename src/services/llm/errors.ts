import { PROVIDER_LABEL, ProviderError, ProviderErrorCode, ProviderId, SerializedProviderError } from '../../types';

export function buildErrorMessage(provider: ProviderId, code: ProviderErrorCode, detail?: string): string {
  const label = PROVIDER_LABEL[provider];
  switch (code) {
    case 'invalid_key':
      return `Invalid API key for ${label}. Please check or update it in Settings.`;
    case 'no_credit':
      return `Your ${label} account has no credits or quota left. Please check your billing settings.`;
    case 'rate_limit':
      return `${label} rate limit reached. Please wait a moment and try again.`;
    case 'network':
      return `Network error while contacting ${label}. Check your internet connection and try again.`;
    case 'model_not_found':
      return `Selected ${label} model is unavailable. Refresh your model list in Settings.`;
    default:
      return detail ? `${label} error: ${detail}` : `Something went wrong with ${label}. Please try again.`;
  }
}

export function toProviderError(
  provider: ProviderId,
  status: number | undefined,
  payload?: { error?: SerializedProviderError | string }
): ProviderError {
  if (payload?.error && typeof payload.error === 'object' && payload.error.code) {
    const code = payload.error.code;
    const message = payload.error.message || buildErrorMessage(provider, code);
    const rawBody = typeof payload.error.rawBody === 'string' ? payload.error.rawBody : undefined;
    return new ProviderError(provider, code, message, payload.error.status ?? status, rawBody);
  }
  const detail = typeof payload?.error === 'string' ? payload.error : undefined;
  if (status === 401 || status === 403) {
    return new ProviderError(provider, 'invalid_key', buildErrorMessage(provider, 'invalid_key'), status);
  }
  if (status === 402) {
    return new ProviderError(provider, 'no_credit', buildErrorMessage(provider, 'no_credit'), status);
  }
  if (status === 429) {
    return new ProviderError(provider, 'rate_limit', buildErrorMessage(provider, 'rate_limit'), status);
  }
  if (status === 404) {
    return new ProviderError(provider, 'model_not_found', buildErrorMessage(provider, 'model_not_found'), status);
  }
  if (status && status >= 500) {
    return new ProviderError(provider, 'network', buildErrorMessage(provider, 'network'), status);
  }
  return new ProviderError(provider, 'unknown', buildErrorMessage(provider, 'unknown', detail), status);
}
