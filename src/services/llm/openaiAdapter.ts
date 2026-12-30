import { LLMAdapter } from '../../types';
import { createProxyAdapter } from './proxyClient';

export const openaiAdapter: LLMAdapter = createProxyAdapter('openai');
