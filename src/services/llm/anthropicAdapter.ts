import { LLMAdapter } from '../../types';
import { createProxyAdapter } from './proxyClient';

export const anthropicAdapter: LLMAdapter = createProxyAdapter('anthropic');
