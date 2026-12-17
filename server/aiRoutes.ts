import crypto from 'node:crypto';
import express from 'express';
import type { Request, Response } from 'express';
import type {
  AICharacterContext,
  AIHealthResponse,
  AISchemaKey,
  AITaskKind,
  GeminiThinkingLevel,
} from '../src/ai/types.ts';
import { AI_RESPONSE_SCHEMAS, getSchemaByKey } from '../src/ai/aiResponseValidator.ts';
import { AIUsageManager, DEFAULT_AI_USAGE_LIMITS } from '../src/ai/aiUsageManager.ts';
import { GeminiProvider, resolveGeminiModel } from './geminiProvider.ts';

const ALLOWED_TASK_KINDS = new Set<AITaskKind>([
  'character_dialogue',
  'president_dialogue',
  'player_dialogue',
  'staff_dialogue',
  'staff_meeting',
  'press_article',
  'press_interview_start',
  'press_interview_publish',
  'tactical_analysis',
  'press_interpretation',
  'market_advisory',
  'decision_support',
  'health_probe',
]);

const ALLOWED_SCHEMA_KEYS = new Set<AISchemaKey>(Object.keys(AI_RESPONSE_SCHEMAS) as AISchemaKey[]);

const ALLOWED_THINKING_LEVELS = new Set<GeminiThinkingLevel>(['low', 'medium', 'high']);

function parseLimitEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function serializeIncomingContextSafe(context: AICharacterContext | undefined, maxChars = 3200): string {
  if (!context || typeof context !== 'object') return '';
  try {
    const compact = JSON.stringify({
      taskKind: context.taskKind,
      character: context.character,
      personality: {
        archetypeLabel: context.personality?.archetypeLabel,
        communicationStyle: context.personality?.communicationStyle,
        motivations: context.personality?.motivations?.slice(0, 3),
        sensitivities: context.personality?.sensitivities?.slice(0, 3),
      },
      clubSituation: context.clubSituation,
      memory: {
        records: context.memory?.records?.slice(0, 6),
        activePromises: context.memory?.activePromises?.slice(0, 3),
        keyRelationships: context.memory?.keyRelationships?.slice(0, 4),
      },
      recentEvents: context.recentEvents?.slice(0, 5),
      tacticalContext: context.tacticalContext,
      marketContext: context.marketContext,
    });
    return compact.length <= maxChars ? compact : `${compact.slice(0, maxChars - 3)}...`;
  } catch {
    return '';
  }
}

export function createAIRouter(deps?: {
  provider?: GeminiProvider;
  usageManager?: AIUsageManager;
}): express.Router {
  const router = express.Router();

  const provider = deps?.provider ?? new GeminiProvider();
  const usageManager =
    deps?.usageManager ??
    new AIUsageManager({
      maxRequestsPerMinute: parseLimitEnv(
        'AI_RATE_LIMIT_PER_MINUTE',
        DEFAULT_AI_USAGE_LIMITS.maxRequestsPerMinute,
        1,
        120,
      ),
      maxRequestsPerDay: parseLimitEnv(
        'AI_DAILY_REQUEST_LIMIT',
        DEFAULT_AI_USAGE_LIMITS.maxRequestsPerDay,
        1,
        5000,
      ),
      maxTokensPerDay: parseLimitEnv(
        'AI_DAILY_TOKEN_BUDGET',
        DEFAULT_AI_USAGE_LIMITS.maxTokensPerDay,
        2000,
        5_000_000,
      ),
    });

  // GET /api/ai/health — Non-sensitive status & model configuration (never exposes API keys)
  router.get('/health', (_req: Request, res: Response) => {
    const configured = provider.isConfigured();
    const body: AIHealthResponse = {
      status: configured ? 'ready' : 'unconfigured',
      configured,
      defaultModel: provider.getDefaultModel(),
      supportedModels: provider.getSupportedModels(),
      usage: usageManager.getSnapshot(),
      phase: 'phase_1_infrastructure',
    };
    res.status(200).json(body);
  });

  // GET /api/ai/usage — Current server-side AI consumption snapshot
  router.get('/usage', (_req: Request, res: Response) => {
    res.status(200).json(usageManager.getSnapshot());
  });

  // POST /api/ai/test-connection — Real minimal structured probe against Google Gemini
  router.post('/test-connection', async (req: Request, res: Response) => {
    const requestedModel =
      typeof req.body?.model === 'string' && req.body.model.trim().length > 0
        ? req.body.model.trim()
        : undefined;

    if (requestedModel) {
      const check = resolveGeminiModel(requestedModel);
      if (!check.ok) {
        res.status(400).json({
          ok: false,
          error: {
            code: 'MODEL_NOT_SUPPORTED',
            message: check.message,
            statusCode: 400,
            retryable: false,
            attempts: 0,
          },
        });
        return;
      }
    }

    const prompt =
      'Confirme conectividade da infraestrutura de IA do Diretoria e reconheça que você é apenas camada consultiva (não altera o motor do jogo). Responda no campo summary em uma frase curta de até 15 palavras.';

    const quotaCheck = usageManager.checkCanConsume({
      promptChars: prompt.length,
    });
    if (!quotaCheck.allowed) {
      res.status(429).json({
        ok: false,
        error: {
          code: quotaCheck.errorCode || 'RATE_LIMITED',
          message: quotaCheck.message || 'Limite de consumo excedido.',
          statusCode: 429,
          retryable: true,
          attempts: 0,
        },
      });
      return;
    }

    const result = await provider.generateStructured({
      prompt,
      schema: getSchemaByKey('health_probe'),
      model: requestedModel,
      thinkingLevel: 'low',
    });

    if (!result.ok) {
      res.status(result.error.statusCode).json(result);
      return;
    }

    usageManager.recordUsage({
      inputTokens: result.usage.estimatedInputTokens,
      outputTokens: result.usage.estimatedOutputTokens,
    });

    res.status(200).json(result);
  });

  // POST /api/ai/generate — Structured, validated, quota-controlled Gemini endpoint for Phases 2-7
  router.post('/generate', async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({
        ok: false,
        error: {
          code: 'INVALID_REQUEST',
          message: 'Corpo JSON obrigatório.',
          statusCode: 400,
          retryable: false,
          attempts: 0,
        },
      });
      return;
    }

    const taskKind = typeof body.taskKind === 'string' ? (body.taskKind as AITaskKind) : null;
    const schemaKey = typeof body.schemaKey === 'string' ? (body.schemaKey as AISchemaKey) : null;
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    const systemInstruction =
      typeof body.systemInstruction === 'string' ? body.systemInstruction.trim().slice(0, 3500) : undefined;
    const model = typeof body.model === 'string' ? body.model.trim() : undefined;
    const thinkingLevel =
      typeof body.thinkingLevel === 'string'
        ? (body.thinkingLevel as GeminiThinkingLevel)
        : undefined;

    if (!taskKind || !ALLOWED_TASK_KINDS.has(taskKind)) {
      res.status(400).json({
        ok: false,
        error: {
          code: 'INVALID_REQUEST',
          message: 'Campo taskKind ausente ou inválido.',
          statusCode: 400,
          retryable: false,
          attempts: 0,
        },
      });
      return;
    }

    if (!schemaKey || !ALLOWED_SCHEMA_KEYS.has(schemaKey)) {
      res.status(400).json({
        ok: false,
        error: {
          code: 'INVALID_REQUEST',
          message: 'Campo schemaKey ausente ou inválido.',
          statusCode: 400,
          retryable: false,
          attempts: 0,
        },
      });
      return;
    }

    if (prompt.length < 2) {
      res.status(400).json({
        ok: false,
        error: {
          code: 'INVALID_REQUEST',
          message: 'Campo prompt deve conter ao menos 2 caracteres.',
          statusCode: 400,
          retryable: false,
          attempts: 0,
        },
      });
      return;
    }

    if (thinkingLevel && !ALLOWED_THINKING_LEVELS.has(thinkingLevel)) {
      res.status(400).json({
        ok: false,
        error: {
          code: 'INVALID_REQUEST',
          message: "Campo thinkingLevel deve ser 'low', 'medium' ou 'high'.",
          statusCode: 400,
          retryable: false,
          attempts: 0,
        },
      });
      return;
    }

    const serializedContext = serializeIncomingContextSafe(
      body.context as AICharacterContext | undefined,
    );
    const fullPrompt = serializedContext
      ? `${serializedContext}\n\n[SOLICITAÇÃO]\n${prompt}`
      : prompt;

    const fingerprint = crypto
      .createHash('sha256')
      .update(`${taskKind}|${schemaKey}|${model || ''}|${fullPrompt}`)
      .digest('hex')
      .slice(0, 24);

    const quotaCheck = usageManager.checkCanConsume({
      promptChars: fullPrompt.length + (systemInstruction?.length ?? 0),
      fingerprint,
    });

    if (!quotaCheck.allowed) {
      const statusCode = quotaCheck.errorCode === 'PAYLOAD_TOO_LARGE' ? 413 : 429;
      res.status(statusCode).json({
        ok: false,
        error: {
          code: quotaCheck.errorCode || 'RATE_LIMITED',
          message: quotaCheck.message || 'Limite de consumo atingido.',
          statusCode,
          retryable: statusCode === 429,
          attempts: 0,
        },
      });
      return;
    }

    const result = await provider.generateStructured({
      prompt: fullPrompt,
      systemInstruction,
      schema: getSchemaByKey(schemaKey),
      model,
      thinkingLevel: thinkingLevel ?? 'low',
    });

    if (!result.ok) {
      res.status(result.error.statusCode).json(result);
      return;
    }

    usageManager.recordUsage({
      inputTokens: result.usage.estimatedInputTokens,
      outputTokens: result.usage.estimatedOutputTokens,
      fingerprint,
    });

    res.status(200).json(result);
  });

  return router;
}
