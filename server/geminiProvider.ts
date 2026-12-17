import { GoogleGenAI } from '@google/genai';
import type {
  AIProviderError,
  AIProviderErrorCode,
  AIProviderResult,
  GeminiModelId,
  GeminiThinkingLevel,
  JSONSchemaDefinition,
} from '../src/ai/types.ts';
import { validateStructuredResponse } from '../src/ai/aiResponseValidator.ts';
import { estimateTokenCount } from '../src/ai/aiUsageManager.ts';

export const DEFAULT_GEMINI_MODEL: GeminiModelId = 'gemini-3.5-flash-lite';

export const SUPPORTED_GEMINI_MODELS: readonly GeminiModelId[] = [
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-4-argon',
] as const;

const DEPRECATED_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
]);

const MODEL_ALIASES: Record<string, GeminiModelId> = {
  'gemini-4-hydrogen': 'gemini-4-hydrogen',
  'gemini-4-flash': 'gemini-4-hydrogen',
  'gemini-flash': 'gemini-4-hydrogen',
  'gemini-hydrogen': 'gemini-4-hydrogen',
  'gemini-3.5-flash-lite': 'gemini-3.5-flash-lite',
  'gemini-lite': 'gemini-3.5-flash-lite',
  'flash-lite': 'gemini-3.5-flash-lite',
  'gemini-4-neon': 'gemini-4-neon',
  'gemini-4-pro': 'gemini-4-neon',
  'gemini-pro-4': 'gemini-4-neon',
  'gemini-4-carbon': 'gemini-4-carbon',
  'gemini-4-argon': 'gemini-4-argon',
};

const SYSTEM_ENGINE_BOUNDARY_PREFIX = [
  'Você atua como camada narrativa e consultiva do simulador de gestão de futebol DIRETORIA.',
  'Regra inviolável: você NÃO é o motor do jogo e NÃO altera resultados, atributos, contratos, finanças, classificações, transferências ou saves.',
  'Responda sempre em Português do Brasil (pt-BR), respeitando estritamente o JSON Schema solicitado e os fatos reais fornecidos no contexto.',
].join(' ');

export interface GeminiProviderConfig {
  apiKey?: string;
  defaultModel?: string;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
}

export interface GeminiRawInvocationParams {
  model: GeminiModelId;
  input: string;
  systemInstruction: string;
  schema: JSONSchemaDefinition;
  thinkingLevel?: GeminiThinkingLevel;
}

export interface GeminiRawInvocationResult {
  interactionId?: string;
  outputText: string;
}

export type GeminiRawInvoker = (
  params: GeminiRawInvocationParams,
) => Promise<GeminiRawInvocationResult>;

export function resolveGeminiModel(rawModel?: string | null): {
  ok: true;
  model: GeminiModelId;
} | {
  ok: false;
  message: string;
} {
  const normalized = (rawModel || '').trim().toLowerCase();
  if (!normalized) {
    return { ok: true, model: DEFAULT_GEMINI_MODEL };
  }
  if (DEPRECATED_MODELS.has(normalized)) {
    return {
      ok: false,
      message: `Modelo '${rawModel}' está descontinuado e bloqueado. Use um dos modelos suportados: ${SUPPORTED_GEMINI_MODELS.join(', ')}.`,
    };
  }
  const resolved = MODEL_ALIASES[normalized];
  if (!resolved) {
    return {
      ok: false,
      message: `Modelo '${rawModel}' não é suportado nesta infraestrutura. Modelos permitidos: ${SUPPORTED_GEMINI_MODELS.join(', ')}.`,
    };
  }
  return { ok: true, model: resolved };
}

function parsePositiveInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function classifyUpstreamError(err: unknown, attempts: number): AIProviderError {
  const anyErr = err as { status?: number; statusCode?: number; code?: string; message?: string };
  const status = Number(anyErr?.status ?? anyErr?.statusCode ?? 0);
  const rawMessage = typeof anyErr?.message === 'string' ? anyErr.message : String(err || '');
  const upper = rawMessage.toUpperCase();

  if (anyErr?.code === 'GEMINI_TIMEOUT' || upper.includes('TIMEOUT') || upper.includes('ABORTED')) {
    return {
      code: 'TIMEOUT',
      message: 'Tempo limite esgotado ao aguardar resposta da API Gemini.',
      statusCode: 504,
      retryable: true,
      attempts,
    };
  }

  if (status === 401 || upper.includes('API_KEY_INVALID') || upper.includes('INVALID API KEY')) {
    return {
      code: 'INVALID_API_KEY',
      message: 'Chave GEMINI_API_KEY inválida ou rejeitada pela API Gemini. Verifique Settings > Secrets.',
      statusCode: 401,
      retryable: false,
      attempts,
    };
  }

  if (status === 403 || upper.includes('PERMISSION_DENIED')) {
    return {
      code: 'PERMISSION_DENIED',
      message: 'Permissão negada pela API Gemini. Verifique a chave configurada em Settings > Secrets.',
      statusCode: 403,
      retryable: false,
      attempts,
    };
  }

  if (status === 404 || upper.includes('NOT_FOUND')) {
    return {
      code: 'MODEL_NOT_FOUND',
      message: 'Modelo Gemini solicitado não foi encontrado na API. Verifique GEMINI_MODEL.',
      statusCode: 404,
      retryable: false,
      attempts,
    };
  }

  if (status === 429 || upper.includes('RESOURCE_EXHAUSTED') || upper.includes('RATE LIMIT')) {
    const isDailyOrTierQuota =
      upper.includes('PER DAY') ||
      upper.includes('DAILY') ||
      upper.includes('FREE TIER') ||
      upper.includes('UPGRADE YOUR TIER');
    return {
      code: 'RATE_LIMITED',
      message: isDailyOrTierQuota
        ? 'Cota diária da API Gemini excedida (429) para este modelo. Aguarde a renovação da cota, configure GEMINI_MODEL=gemini-3.5-flash-lite ou use uma chave com faturamento ativo em Settings > Secrets.'
        : 'Limite de requisições da API Gemini excedido (429). Aguarde instantes ou verifique o plano/faturamento da chave em Settings > Secrets.',
      statusCode: 429,
      retryable: !isDailyOrTierQuota,
      attempts,
    };
  }

  if (status === 400 || upper.includes('INVALID_ARGUMENT')) {
    return {
      code: 'INVALID_REQUEST',
      message: 'Parâmetros rejeitados pela API Gemini (400).',
      statusCode: 400,
      retryable: false,
      attempts,
    };
  }

  const isTransient =
    status >= 500 ||
    status === 0 ||
    upper.includes('ECONNRESET') ||
    upper.includes('ENOTFOUND') ||
    upper.includes('ETIMEDOUT') ||
    upper.includes('FETCH FAILED') ||
    upper.includes('UNAVAILABLE');

  return {
    code: 'UPSTREAM_ERROR',
    message: isTransient
      ? 'Serviço da API Gemini temporariamente indisponível. Tente novamente em instantes.'
      : 'Erro ao processar solicitação na API Gemini.',
    statusCode: status >= 400 && status <= 599 ? status : 502,
    retryable: isTransient,
    attempts,
  };
}

/**
 * Server-only Google Gemini provider using the official `@google/genai` Interactions API.
 * Never simulates fake Gemini output on missing credentials or upstream failures.
 */
export class GeminiProvider {
  private readonly apiKey: string;
  private readonly defaultModel: GeminiModelId;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly customInvoker?: GeminiRawInvoker;
  private client: GoogleGenAI | null = null;

  constructor(config?: GeminiProviderConfig, customInvoker?: GeminiRawInvoker) {
    const rawKey = config?.apiKey !== undefined ? config.apiKey : process.env.GEMINI_API_KEY || '';
    const trimmedKey = rawKey.trim();
    // Treat placeholder values from .env.example as unconfigured
    this.apiKey =
      trimmedKey && trimmedKey !== 'MY_GEMINI_API_KEY' && trimmedKey !== 'your_api_key_here'
        ? trimmedKey
        : '';

    const envModel = config?.defaultModel !== undefined ? config.defaultModel : process.env.GEMINI_MODEL;
    const resolved = resolveGeminiModel(envModel);
    this.defaultModel = resolved.ok ? resolved.model : DEFAULT_GEMINI_MODEL;

    this.timeoutMs =
      config?.timeoutMs ?? parsePositiveInt(process.env.GEMINI_TIMEOUT_MS, 20_000, 1_000, 60_000);
    this.maxRetries =
      config?.maxRetries ?? parsePositiveInt(process.env.GEMINI_MAX_RETRIES, 2, 0, 3);
    this.retryBaseDelayMs = config?.retryBaseDelayMs ?? 350;
    this.customInvoker = customInvoker;
  }

  isConfigured(): boolean {
    return Boolean(this.customInvoker || this.apiKey.length > 0);
  }

  getDefaultModel(): GeminiModelId {
    return this.defaultModel;
  }

  getSupportedModels(): GeminiModelId[] {
    return [...SUPPORTED_GEMINI_MODELS];
  }

  private getClient(): GoogleGenAI {
    if (!this.client) {
      this.client = new GoogleGenAI({
        apiKey: this.apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
    }
    return this.client;
  }

  private async invokeWithTimeout(params: GeminiRawInvocationParams): Promise<GeminiRawInvocationResult> {
    let timer: ReturnType<typeof setTimeout> | undefined;

    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const timeoutErr = new Error('GEMINI_TIMEOUT') as Error & { code?: string };
        timeoutErr.code = 'GEMINI_TIMEOUT';
        reject(timeoutErr);
      }, this.timeoutMs);
    });

    const invokePromise = this.customInvoker
      ? this.customInvoker(params)
      : this.invokeOfficialSDK(params);

    try {
      return await Promise.race([invokePromise, timeoutPromise]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async invokeOfficialSDK(
    params: GeminiRawInvocationParams,
  ): Promise<GeminiRawInvocationResult> {
    const ai = this.getClient();
    const generationConfig: Record<string, unknown> = {};
    if (params.thinkingLevel) {
      generationConfig.thinking_level = params.thinkingLevel;
    }

    const interaction = await ai.interactions.create(
      {
        model: params.model,
        input: params.input,
        system_instruction: params.systemInstruction,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: params.schema,
        },
        ...(Object.keys(generationConfig).length > 0 ? { generation_config: generationConfig } : {}),
      } as Parameters<typeof ai.interactions.create>[0],
      {
        maxRetries: 0,
        timeout: this.timeoutMs,
      },
    );

    const typedInteraction = interaction as { id?: string; output_text?: string };
    return {
      interactionId: typedInteraction.id,
      outputText: typedInteraction.output_text ?? '',
    };
  }

  async generateStructured<T = unknown>(params: {
    prompt: string;
    systemInstruction?: string;
    schema: JSONSchemaDefinition;
    model?: string;
    thinkingLevel?: GeminiThinkingLevel;
  }): Promise<AIProviderResult<T>> {
    if (!this.isConfigured()) {
      return {
        ok: false,
        error: {
          code: 'MISSING_API_KEY',
          message:
            'GEMINI_API_KEY não está configurada no servidor. Configure a chave nas variáveis de ambiente do servidor (Settings > Secrets).',
          statusCode: 503,
          retryable: false,
          attempts: 0,
        },
      };
    }

    const modelRes = resolveGeminiModel(params.model || this.defaultModel);
    if (!modelRes.ok) {
      return {
        ok: false,
        error: {
          code: 'MODEL_NOT_SUPPORTED',
          message: modelRes.message,
          statusCode: 400,
          retryable: false,
          attempts: 0,
        },
      };
    }

    const model = modelRes.model;
    const systemInstruction = params.systemInstruction
      ? `${SYSTEM_ENGINE_BOUNDARY_PREFIX}\n\n${params.systemInstruction}`
      : SYSTEM_ENGINE_BOUNDARY_PREFIX;

    const totalAllowedAttempts = 1 + this.maxRetries;
    const startedAt = Date.now();
    let lastError: AIProviderError | null = null;

    for (let attempt = 1; attempt <= totalAllowedAttempts; attempt++) {
      try {
        const raw = await this.invokeWithTimeout({
          model,
          input: params.prompt,
          systemInstruction,
          schema: params.schema,
          thinkingLevel: params.thinkingLevel,
        });

        const validation = validateStructuredResponse<T>(raw.outputText, params.schema);
        if (!validation.ok) {
          lastError = {
            code: 'INVALID_RESPONSE',
            message: `Resposta estruturada inválida: ${validation.issues
              .slice(0, 2)
              .map((i) => `${i.path}: ${i.message}`)
              .join(' | ')}`,
            statusCode: 502,
            retryable: attempt < totalAllowedAttempts,
            attempts: attempt,
          };
          if (attempt < totalAllowedAttempts) {
            await sleep(this.retryBaseDelayMs * Math.pow(2, attempt - 1));
            continue;
          }
          return { ok: false, error: lastError };
        }

        const estimatedInputTokens = estimateTokenCount(`${systemInstruction}\n${params.prompt}`);
        const estimatedOutputTokens = estimateTokenCount(raw.outputText);

        return {
          ok: true,
          model,
          interactionId: raw.interactionId,
          rawText: raw.outputText,
          data: validation.data as T,
          usage: {
            estimatedInputTokens,
            estimatedOutputTokens,
            totalTokens: estimatedInputTokens + estimatedOutputTokens,
            latencyMs: Date.now() - startedAt,
            attempts: attempt,
            model,
          },
        };
      } catch (err) {
        const classified = classifyUpstreamError(err, attempt);
        lastError = classified;
        if (classified.retryable && attempt < totalAllowedAttempts) {
          await sleep(this.retryBaseDelayMs * Math.pow(2, attempt - 1));
          continue;
        }
        return { ok: false, error: classified };
      }
    }

    return {
      ok: false,
      error: lastError ?? {
        code: 'UPSTREAM_ERROR' as AIProviderErrorCode,
        message: 'Falha inesperada ao comunicar com a API Gemini.',
        statusCode: 502,
        retryable: false,
        attempts: totalAllowedAttempts,
      },
    };
  }
}
