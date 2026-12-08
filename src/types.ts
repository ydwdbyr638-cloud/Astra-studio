export type ProviderId = 'openai' | 'anthropic' | 'google' | 'xai' | 'deepseek';

export type EffortLevel = 'low' | 'medium' | 'high' | 'extra_high' | 'max';

export interface AIModel {
  id: string;
  name: string;
  provider: ProviderId;
  providerLabel: string;
  summary: string;
  contextWindow: string;
  tier: string;
  personaHint: string;
}

export interface WebSource {
  title: string;
  uri: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: number;
  modelId?: string;
  modelName?: string;
  provider?: ProviderId;
  imageDataUrl?: string;
  sources?: WebSource[];
  searchQueries?: string[];
}

export interface ChatThread {
  id: string;
  title: string;
  updatedAt: number;
  modelId: string;
  messages: ChatMessage[];
}
