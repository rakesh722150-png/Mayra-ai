import React from 'react';
import { ChevronDown } from 'lucide-react';
import { ModelInfo, PROVIDERS, ProviderId, ProviderKeys, SelectedModel } from '../types';

interface ModelSelectorProps {
  apiKeys: ProviderKeys;
  modelsByProvider: Partial<Record<ProviderId, ModelInfo[]>>;
  loadingProviders?: Partial<Record<ProviderId, boolean>>;
  selected: SelectedModel | null;
  onSelect: (selected: SelectedModel) => void;
  variant?: 'compact' | 'full';
  disabled?: boolean;
  id?: string;
}

export const ModelSelector: React.FC<ModelSelectorProps> = ({
  apiKeys,
  modelsByProvider,
  loadingProviders = {},
  selected,
  onSelect,
  variant = 'compact',
  disabled = false,
  id,
}) => {
  const currentValue =
    selected &&
    (modelsByProvider[selected.provider] || []).some((m) => m.id === selected.model)
      ? `${selected.provider}::${selected.model}`
      : '';

  const isFull = variant === 'full';

  return (
    <div className={isFull ? 'w-full space-y-2' : 'flex flex-col items-center gap-1'}>
      {isFull && (
        <label
          htmlFor={id}
          className="block text-xs font-medium uppercase tracking-wider text-gray-300"
        >
          Choose model
        </label>
      )}
      <div className={`relative flex items-center ${isFull ? 'w-full' : ''}`}>
        <select
          id={id}
          value={currentValue}
          disabled={disabled}
          onChange={(e) => {
            const val = e.target.value;
            const idx = val.indexOf('::');
            if (idx === -1) return;
            const provider = val.slice(0, idx) as ProviderId;
            const model = val.slice(idx + 2);
            onSelect({ provider, model });
          }}
          aria-label="Choose model"
          className={
            isFull
              ? 'w-full appearance-none rounded-xl bg-black/60 border border-white/10 hover:border-white/20 focus:border-rose-500/60 focus:outline-none pl-3.5 pr-9 py-2.5 text-xs font-medium text-gray-100 cursor-pointer transition-colors disabled:opacity-60'
              : 'appearance-none rounded-full bg-gray-900/80 hover:bg-gray-800 border border-white/10 focus:border-rose-500/60 focus:outline-none pl-4 pr-9 py-2.5 text-xs font-medium text-gray-200 shadow-lg min-w-[180px] max-w-[230px] sm:max-w-[280px] truncate cursor-pointer transition-colors disabled:opacity-60'
          }
        >
          <option value="" disabled className="bg-[#111] text-gray-400">
            Choose model
          </option>
          {PROVIDERS.map((provider) => {
            const hasKey = Boolean(apiKeys[provider.id]);
            const models = modelsByProvider[provider.id] || [];
            const isLoading = Boolean(loadingProviders[provider.id]);

            return (
              <optgroup
                key={provider.id}
                label={provider.label}
                className="bg-[#111] text-gray-400"
              >
                {!hasKey ? (
                  <option
                    value={`__nokey__::${provider.id}`}
                    disabled
                    className="bg-[#111] text-gray-500"
                  >
                    Add API key to load models
                  </option>
                ) : models.length > 0 ? (
                  models.map((m) => {
                    const tags: string[] = [];
                    if (m.supportsLive) tags.push('Live');
                    tags.push(m.supportsVision ? 'Vision' : 'Text');
                    return (
                      <option
                        key={`${m.provider}::${m.id}`}
                        value={`${m.provider}::${m.id}`}
                        className="bg-[#111] text-gray-100"
                      >
                        {m.name} ({tags.join(' · ')})
                      </option>
                    );
                  })
                ) : isLoading ? (
                  <option
                    value={`__loading__::${provider.id}`}
                    disabled
                    className="bg-[#111] text-gray-500"
                  >
                    Loading models...
                  </option>
                ) : (
                  <option
                    value={`__empty__::${provider.id}`}
                    disabled
                    className="bg-[#111] text-gray-500"
                  >
                    No chat models available
                  </option>
                )}
              </optgroup>
            );
          })}
        </select>
        <ChevronDown
          size={14}
          className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
        />
      </div>
    </div>
  );
};
