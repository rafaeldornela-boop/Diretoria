import type {
  AIGenerateRequestPayload,
  AIHealthResponse,
  AIProviderResult,
  AIUsageSnapshot,
} from './types';

/**
 * Browser-safe HTTP client for Diretoria's server-side AI routes (/api/ai/*).
 * Never imports @google/genai and never handles GEMINI_API_KEY in browser code.
 */
export async function fetchAIHealth(): Promise<AIHealthResponse> {
  const res = await fetch('/api/ai/health', {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Falha ao consultar status da camada de IA (HTTP ${res.status}).`);
  }
  return (await res.json()) as AIHealthResponse;
}

export async function fetchAIUsage(): Promise<AIUsageSnapshot> {
  const res = await fetch('/api/ai/usage', {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Falha ao consultar consumo da camada de IA (HTTP ${res.status}).`);
  }
  return (await res.json()) as AIUsageSnapshot;
}

export async function testGeminiConnection(): Promise<
  AIProviderResult<{ status: 'ok'; engineBoundaryAcknowledged: boolean; summary: string }>
> {
  const res = await fetch('/api/ai/test-connection', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({}),
  });
  return (await res.json()) as AIProviderResult<{
    status: 'ok';
    engineBoundaryAcknowledged: boolean;
    summary: string;
  }>;
}

export async function requestStructuredAI<T = unknown>(
  payload: AIGenerateRequestPayload,
): Promise<AIProviderResult<T>> {
  const res = await fetch('/api/ai/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as AIProviderResult<T>;
}
