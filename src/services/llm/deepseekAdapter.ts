import { LLMAdapter } from '../../types';
import { createProxyAdapter } from './proxyClient';

export const deepseekAdapter: LLMAdapter = createProxyAdapter('deepseek');
