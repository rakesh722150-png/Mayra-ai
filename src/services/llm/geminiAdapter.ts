import { LLMAdapter } from '../../types';
import { createProxyAdapter } from './proxyClient';

export const geminiAdapter: LLMAdapter = createProxyAdapter('gemini');
