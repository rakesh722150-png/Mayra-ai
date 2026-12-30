import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  X,
  Eye,
  EyeOff,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  RefreshCw,
  KeyRound,
  ShieldCheck,
} from 'lucide-react';
import {
  ModelInfo,
  PROVIDERS,
  ProviderError,
  ProviderId,
  ProviderKeys,
  SelectedModel,
} from '../types';
import { listProviderModelsWithMeta, testProviderKey } from '../services/llm';
import { ModelSelector } from './ModelSelector';

interface ProviderStatus {
  kind: 'idle' | 'loading' | 'success' | 'error';
  message?: string;
}

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  apiKeys: ProviderKeys;
  modelsByProvider: Partial<Record<ProviderId, ModelInfo[]>>;
  loadingProviders?: Partial<Record<ProviderId, boolean>>;
  selectedModel: SelectedModel | null;
  onSelectModel: (selected: SelectedModel) => void;
  voiceLang: string;
  onVoiceLangChange: (lang: string) => void;
  onSaveKey: (provider: ProviderId, key: string) => Promise<void>;
  onDeleteKey: (provider: ProviderId) => void;
  onModelsFetched: (provider: ProviderId, models: ModelInfo[]) => void;
}

const VOICE_LANG_OPTIONS = [
  { value: 'en-IN', label: 'English (India / Mixed)' },
  { value: 'en-US', label: 'English (US)' },
  { value: 'hi-IN', label: 'हिन्दी (Hindi)' },
  { value: 'bn-BD', label: 'বাংলা (Bengali - BD)' },
  { value: 'bn-IN', label: 'বাংলা (Bengali - IN)' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  apiKeys,
  modelsByProvider,
  loadingProviders,
  selectedModel,
  onSelectModel,
  voiceLang,
  onVoiceLangChange,
  onSaveKey,
  onDeleteKey,
  onModelsFetched,
}) => {
  const [drafts, setDrafts] = useState<Record<ProviderId, string>>({
    gemini: '',
    anthropic: '',
    openai: '',
    deepseek: '',
  });
  const [visible, setVisible] = useState<Record<ProviderId, boolean>>({
    gemini: false,
    anthropic: false,
    openai: false,
    deepseek: false,
  });
  const [statuses, setStatuses] = useState<Record<ProviderId, ProviderStatus>>({
    gemini: { kind: 'idle' },
    anthropic: { kind: 'idle' },
    openai: { kind: 'idle' },
    deepseek: { kind: 'idle' },
  });

  useEffect(() => {
    if (open) {
      setDrafts({
        gemini: apiKeys.gemini || '',
        anthropic: apiKeys.anthropic || '',
        openai: apiKeys.openai || '',
        deepseek: apiKeys.deepseek || '',
      });
    }
  }, [open, apiKeys]);

  const setStatus = (provider: ProviderId, status: ProviderStatus) => {
    setStatuses((prev) => ({ ...prev, [provider]: status }));
  };

  const formatErrorMessage = (err: unknown, fallback: string) => {
    if (err instanceof ProviderError) {
      const parts = [err.message];
      if (err.rawBody) parts.push(`\n${err.rawBody}`);
      return parts.join('');
    }
    return fallback;
  };

  const formatEmptyModelsMessage = (
    prefix: string,
    rawCount: number,
    httpStatus?: number,
    contentType?: string,
    apiError?: string,
    rawBody?: string
  ) => {
    const metaParts: string[] = [];
    if (typeof httpStatus === 'number') metaParts.push(`HTTP ${httpStatus}`);
    if (contentType) metaParts.push(`Content-Type: ${contentType}`);
    const metaText = metaParts.length > 0 ? ` (${metaParts.join(' | ')})` : '';
    const detail = apiError ? `: ${apiError}` : '';
    const body = rawBody ? `\n${rawBody}` : '';
    return `${prefix}${rawCount} raw model${rawCount === 1 ? '' : 's'} returned${metaText}${detail}${body}`;
  };

  const handleSave = async (provider: ProviderId) => {
    const key = drafts[provider].trim();
    if (!key) {
      setStatus(provider, { kind: 'error', message: 'Please enter an API key first.' });
      return;
    }
    setStatus(provider, { kind: 'loading', message: 'Saving and fetching live models...' });
    try {
      await onSaveKey(provider, key);
      const { models, rawCount, httpStatus, contentType, apiError, rawBody } =
        await listProviderModelsWithMeta(provider, key);
      onModelsFetched(provider, models);
      if (models.length === 0) {
        setStatus(provider, {
          kind: 'error',
          message: formatEmptyModelsMessage(
            'Key saved, but 0 chat-capable models found — ',
            rawCount,
            httpStatus,
            contentType,
            apiError,
            rawBody
          ),
        });
      } else {
        setStatus(provider, {
          kind: 'success',
          message: `Saved · ${models.length} chat model${models.length === 1 ? '' : 's'} loaded.`,
        });
      }
    } catch (err) {
      setStatus(provider, {
        kind: 'error',
        message: formatErrorMessage(err, 'Network error while fetching models. Please try again.'),
      });
    }
  };

  const handleTest = async (provider: ProviderId) => {
    const key = (drafts[provider] || apiKeys[provider] || '').trim();
    if (!key) {
      setStatus(provider, { kind: 'error', message: 'Enter an API key to test.' });
      return;
    }
    setStatus(provider, { kind: 'loading', message: 'Testing key...' });
    try {
      const result = await testProviderKey(provider, key);
      if (result.modelCount === 0) {
        setStatus(provider, {
          kind: 'error',
          message: formatEmptyModelsMessage(
            'Key responded, but 0 chat-capable models found — ',
            result.rawCount,
            result.httpStatus,
            result.contentType,
            result.apiError,
            result.rawBody
          ),
        });
      } else {
        setStatus(provider, {
          kind: 'success',
          message: `Key is valid · ${result.modelCount} chat model${result.modelCount === 1 ? '' : 's'} available.`,
        });
      }
    } catch (err) {
      setStatus(provider, {
        kind: 'error',
        message: formatErrorMessage(err, 'Network error while testing key. Please try again.'),
      });
    }
  };

  const handleRefresh = async (provider: ProviderId) => {
    const key = (apiKeys[provider] || drafts[provider] || '').trim();
    if (!key) return;
    setStatus(provider, { kind: 'loading', message: 'Refreshing models...' });
    try {
      const { models, rawCount, httpStatus, contentType, apiError, rawBody } =
        await listProviderModelsWithMeta(provider, key);
      onModelsFetched(provider, models);
      if (models.length === 0) {
        setStatus(provider, {
          kind: 'error',
          message: formatEmptyModelsMessage(
            '0 chat-capable models found — ',
            rawCount,
            httpStatus,
            contentType,
            apiError,
            rawBody
          ),
        });
      } else {
        setStatus(provider, {
          kind: 'success',
          message: `Refreshed · ${models.length} chat model${models.length === 1 ? '' : 's'} loaded.`,
        });
      }
    } catch (err) {
      setStatus(provider, {
        kind: 'error',
        message: formatErrorMessage(err, 'Network error while refreshing models.'),
      });
    }
  };

  const handleDelete = (provider: ProviderId) => {
    onDeleteKey(provider);
    setDrafts((prev) => ({ ...prev, [provider]: '' }));
    setVisible((prev) => ({ ...prev, [provider]: false }));
    setStatus(provider, { kind: 'idle' });
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40"
          />
          <motion.div
            initial={{ opacity: 0, x: 380 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 380 }}
            transition={{ type: 'spring', damping: 26, stiffness: 220 }}
            className="fixed right-0 top-0 bottom-0 w-full max-w-[440px] bg-[#0a0a0a]/95 backdrop-blur-xl border-l border-white/10 z-50 flex flex-col shadow-2xl text-white"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-5 border-b border-white/10">
              <div className="flex items-center gap-2.5">
                <KeyRound size={18} className="text-rose-400" />
                <h2 className="text-sm font-medium tracking-[0.2em] uppercase text-gray-200">
                  Settings
                </h2>
              </div>
              <button
                onClick={onClose}
                aria-label="Close settings"
                className="p-2 rounded-full hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X size={20} className="text-gray-400" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
              {/* Always-visible Choose model dropdown at top */}
              <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-4">
                <ModelSelector
                  id="settings-choose-model"
                  variant="full"
                  apiKeys={apiKeys}
                  modelsByProvider={modelsByProvider}
                  loadingProviders={loadingProviders}
                  selected={selectedModel}
                  onSelect={onSelectModel}
                />
              </div>

              {/* Privacy note */}
              <div className="flex items-start gap-2.5 rounded-xl bg-white/[0.04] border border-white/10 p-3.5 text-xs text-gray-300 leading-relaxed">
                <ShieldCheck size={16} className="text-emerald-400 shrink-0 mt-0.5" />
                <span>
                  API keys are stored only on this device (localStorage) and are never logged or saved on the server.
                </span>
              </div>

              {/* Provider Key Cards */}
              <div className="space-y-4">
                {PROVIDERS.map((provider) => {
                  const hasSaved = Boolean(apiKeys[provider.id]);
                  const loadedModels = modelsByProvider[provider.id] || [];
                  const status = statuses[provider.id];
                  const isVisible = visible[provider.id];
                  const draftVal = drafts[provider.id];

                  return (
                    <div
                      key={provider.id}
                      className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <h3 className="text-sm font-medium text-gray-100">{provider.label}</h3>
                          <p className="text-[11px] text-gray-500 mt-0.5">
                            {hasSaved
                              ? loadedModels.length > 0
                                ? `${loadedModels.length} chat model${loadedModels.length === 1 ? '' : 's'} available`
                                : 'Key saved on device'
                              : 'Not configured'}
                          </p>
                        </div>
                        {hasSaved && (
                          <button
                            onClick={() => handleRefresh(provider.id)}
                            disabled={status.kind === 'loading'}
                            title="Refresh model list"
                            className="p-1.5 rounded-lg hover:bg-white/10 text-gray-400 hover:text-gray-200 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw
                              size={14}
                              className={status.kind === 'loading' ? 'animate-spin' : ''}
                            />
                          </button>
                        )}
                      </div>

                      {/* Key Input */}
                      <div className="relative">
                        <input
                          type={isVisible ? 'text' : 'password'}
                          value={draftVal}
                          onChange={(e) =>
                            setDrafts((prev) => ({ ...prev, [provider.id]: e.target.value }))
                          }
                          placeholder={provider.placeholder}
                          autoComplete="off"
                          spellCheck={false}
                          className="w-full rounded-xl bg-black/60 border border-white/10 focus:border-rose-500/60 focus:outline-none px-3.5 py-2.5 pr-10 text-xs font-mono text-gray-100 placeholder:text-gray-600 transition-colors"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setVisible((prev) => ({ ...prev, [provider.id]: !prev[provider.id] }))
                          }
                          aria-label={isVisible ? `Hide ${provider.label} key` : `Show ${provider.label} key`}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-gray-200 transition-colors cursor-pointer"
                        >
                          {isVisible ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                      </div>

                      {/* Action Buttons */}
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleSave(provider.id)}
                          disabled={status.kind === 'loading'}
                          className="flex-1 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 px-3 py-2 text-xs font-medium text-rose-200 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTest(provider.id)}
                          disabled={status.kind === 'loading'}
                          className="rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 px-3 py-2 text-xs font-medium text-gray-200 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          Test key
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(provider.id)}
                          disabled={status.kind === 'loading' || (!hasSaved && !draftVal)}
                          title={`Delete ${provider.label} key`}
                          aria-label={`Delete ${provider.label} key`}
                          className="rounded-xl bg-white/5 hover:bg-rose-950/60 border border-white/10 hover:border-rose-500/40 px-3 py-2 text-xs font-medium text-gray-400 hover:text-rose-300 transition-colors cursor-pointer disabled:opacity-40"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>

                      {/* Inline Status */}
                      {status.kind !== 'idle' && (
                        <div
                          className={`flex items-start gap-2 text-[11px] leading-relaxed rounded-lg px-2.5 py-2 ${
                            status.kind === 'loading'
                              ? 'bg-white/5 text-gray-300'
                              : status.kind === 'success'
                                ? 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/20'
                                : 'bg-rose-500/10 text-rose-300 border border-rose-500/20'
                          }`}
                        >
                          {status.kind === 'loading' && (
                            <Loader2 size={13} className="animate-spin shrink-0 mt-0.5" />
                          )}
                          {status.kind === 'success' && (
                            <CheckCircle2 size={13} className="shrink-0 mt-0.5" />
                          )}
                          {status.kind === 'error' && (
                            <AlertCircle size={13} className="shrink-0 mt-0.5" />
                          )}
                          <span className="whitespace-pre-wrap break-words min-w-0 flex-1">{status.message}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Voice Language for Speech-to-Text / Text-to-Speech */}
              <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-2.5">
                <label
                  htmlFor="voice-lang-select"
                  className="block text-xs font-medium uppercase tracking-wider text-gray-300"
                >
                  Voice Language (Non-Live Models)
                </label>
                <select
                  id="voice-lang-select"
                  value={voiceLang}
                  onChange={(e) => onVoiceLangChange(e.target.value)}
                  className="w-full rounded-xl bg-black/60 border border-white/10 focus:border-rose-500/60 focus:outline-none px-3.5 py-2.5 text-xs text-gray-100"
                >
                  {VOICE_LANG_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value} className="bg-[#111]">
                      {opt.label}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-gray-500 leading-relaxed">
                  Used for Speech-to-Text and spoken replies when the selected model does not support Gemini Live.
                </p>
              </div>

              <div className="pt-1 pb-2 text-center text-[11px] tracking-widest uppercase text-gray-600">
                Build v2
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
};
