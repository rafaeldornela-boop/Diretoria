import type {
  AISchemaKey,
  AIValidationIssue,
  AIValidationResult,
  JSONSchemaDefinition,
} from './types';

const MAX_RAW_RESPONSE_CHARS = 64_000;

/**
 * Reusable JSON Schemas aligned with Gemini `response_format` (lowercase JSON Schema types)
 * prepared for Phases 2–7 without coupling to UI or gameplay mutations yet.
 */
export const AI_RESPONSE_SCHEMAS: Record<AISchemaKey, JSONSchemaDefinition> = {
  health_probe: {
    type: 'object',
    properties: {
      status: { type: 'string', enum: ['ok'] },
      engineBoundaryAcknowledged: { type: 'boolean' },
      summary: { type: 'string', minLength: 2, maxLength: 360 },
    },
    required: ['status', 'engineBoundaryAcknowledged', 'summary'],
    additionalProperties: false,
  },
  character_dialogue: {
    type: 'object',
    properties: {
      reply: { type: 'string', minLength: 2, maxLength: 1200 },
      tone: {
        type: 'string',
        enum: ['positivo', 'profissional', 'preocupado', 'tenso', 'conciliador', 'ambicioso'],
      },
      summaryForMemory: { type: 'string', minLength: 2, maxLength: 240 },
      proposedActions: {
        type: 'array',
        maxItems: 3,
        items: {
          type: 'object',
          properties: {
            type: { type: 'string', minLength: 2, maxLength: 64 },
            targetEntityId: { type: 'string', maxLength: 80 },
            rationale: { type: 'string', minLength: 2, maxLength: 240 },
          },
          required: ['type', 'rationale'],
        },
      },
    },
    required: ['reply', 'tone'],
    additionalProperties: false,
  },
  tactical_analysis: {
    type: 'object',
    properties: {
      headline: { type: 'string', minLength: 3, maxLength: 160 },
      strengths: {
        type: 'array',
        minItems: 1,
        maxItems: 4,
        items: { type: 'string', minLength: 2, maxLength: 220 },
      },
      vulnerabilities: {
        type: 'array',
        minItems: 1,
        maxItems: 4,
        items: { type: 'string', minLength: 2, maxLength: 220 },
      },
      recommendation: { type: 'string', minLength: 5, maxLength: 600 },
      proposedActions: {
        type: 'array',
        maxItems: 3,
        items: {
          type: 'object',
          properties: {
            type: { type: 'string', minLength: 2, maxLength: 64 },
            rationale: { type: 'string', minLength: 2, maxLength: 240 },
          },
          required: ['type', 'rationale'],
        },
      },
    },
    required: ['headline', 'strengths', 'vulnerabilities', 'recommendation'],
    additionalProperties: false,
  },
  press_interpretation: {
    type: 'object',
    properties: {
      headline: { type: 'string', minLength: 4, maxLength: 160 },
      angle: { type: 'string', minLength: 4, maxLength: 240 },
      articleSummary: { type: 'string', minLength: 10, maxLength: 900 },
      sentiment: { type: 'string', enum: ['positivo', 'neutro', 'critico', 'tenso'] },
    },
    required: ['headline', 'angle', 'articleSummary', 'sentiment'],
    additionalProperties: false,
  },
  market_advisory: {
    type: 'object',
    properties: {
      verdict: { type: 'string', enum: ['favoravel', 'cautela', 'desfavoravel'] },
      summary: { type: 'string', minLength: 5, maxLength: 600 },
      keyFactors: {
        type: 'array',
        minItems: 1,
        maxItems: 5,
        items: { type: 'string', minLength: 2, maxLength: 200 },
      },
      proposedActions: {
        type: 'array',
        maxItems: 3,
        items: {
          type: 'object',
          properties: {
            type: { type: 'string', minLength: 2, maxLength: 64 },
            targetEntityId: { type: 'string', maxLength: 80 },
            rationale: { type: 'string', minLength: 2, maxLength: 240 },
          },
          required: ['type', 'rationale'],
        },
      },
    },
    required: ['verdict', 'summary', 'keyFactors'],
    additionalProperties: false,
  },
  decision_support: {
    type: 'object',
    properties: {
      recommendation: { type: 'string', minLength: 5, maxLength: 600 },
      confidence: { type: 'string', enum: ['baixa', 'media', 'alta'] },
      tradeoffs: {
        type: 'array',
        minItems: 1,
        maxItems: 4,
        items: { type: 'string', minLength: 2, maxLength: 220 },
      },
      proposedActions: {
        type: 'array',
        maxItems: 3,
        items: {
          type: 'object',
          properties: {
            type: { type: 'string', minLength: 2, maxLength: 64 },
            targetEntityId: { type: 'string', maxLength: 80 },
            rationale: { type: 'string', minLength: 2, maxLength: 240 },
          },
          required: ['type', 'rationale'],
        },
      },
    },
    required: ['recommendation', 'confidence', 'tradeoffs'],
    additionalProperties: false,
  },
};

export function getSchemaByKey(key: AISchemaKey): JSONSchemaDefinition {
  return AI_RESPONSE_SCHEMAS[key];
}

function validateValueAgainstSchema(
  value: unknown,
  schema: JSONSchemaDefinition,
  path: string,
  issues: AIValidationIssue[],
): void {
  if (schema.enum && !schema.enum.includes(value as string | number | boolean)) {
    issues.push({
      path,
      message: `Valor fora dos valores permitidos (${schema.enum.join(', ')}).`,
    });
    return;
  }

  switch (schema.type) {
    case 'string': {
      if (typeof value !== 'string') {
        issues.push({ path, message: 'Esperado tipo string.' });
        return;
      }
      const trimmed = value.trim();
      if (schema.minLength !== undefined && trimmed.length < schema.minLength) {
        issues.push({
          path,
          message: `Texto muito curto (mínimo ${schema.minLength} caracteres).`,
        });
      }
      if (schema.maxLength !== undefined && value.length > schema.maxLength) {
        issues.push({
          path,
          message: `Texto excede o limite (${schema.maxLength} caracteres).`,
        });
      }
      return;
    }
    case 'number':
    case 'integer': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        issues.push({ path, message: `Esperado tipo ${schema.type}.` });
        return;
      }
      if (schema.type === 'integer' && !Number.isInteger(value)) {
        issues.push({ path, message: 'Esperado número inteiro.' });
      }
      if (schema.minimum !== undefined && value < schema.minimum) {
        issues.push({ path, message: `Valor abaixo do mínimo (${schema.minimum}).` });
      }
      if (schema.maximum !== undefined && value > schema.maximum) {
        issues.push({ path, message: `Valor acima do máximo (${schema.maximum}).` });
      }
      return;
    }
    case 'boolean': {
      if (typeof value !== 'boolean') {
        issues.push({ path, message: 'Esperado tipo boolean.' });
      }
      return;
    }
    case 'array': {
      if (!Array.isArray(value)) {
        issues.push({ path, message: 'Esperado tipo array.' });
        return;
      }
      if (schema.minItems !== undefined && value.length < schema.minItems) {
        issues.push({ path, message: `Lista deve ter ao menos ${schema.minItems} item(ns).` });
      }
      if (schema.maxItems !== undefined && value.length > schema.maxItems) {
        issues.push({ path, message: `Lista excede o máximo de ${schema.maxItems} item(ns).` });
      }
      if (schema.items) {
        value.forEach((item, idx) => {
          validateValueAgainstSchema(item, schema.items!, `${path}[${idx}]`, issues);
        });
      }
      return;
    }
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        issues.push({ path, message: 'Esperado objeto JSON.' });
        return;
      }
      const obj = value as Record<string, unknown>;
      const props = schema.properties ?? {};
      for (const reqKey of schema.required ?? []) {
        if (!(reqKey in obj) || obj[reqKey] === undefined || obj[reqKey] === null) {
          issues.push({ path: `${path}.${reqKey}`, message: 'Campo obrigatório ausente.' });
        }
      }
      for (const [key, propVal] of Object.entries(obj)) {
        if (propVal === undefined) continue;
        if (key in props) {
          validateValueAgainstSchema(propVal, props[key], `${path}.${key}`, issues);
        } else if (schema.additionalProperties === false) {
          issues.push({ path: `${path}.${key}`, message: 'Propriedade não permitida pelo schema.' });
        }
      }
      return;
    }
  }
}

/**
 * Strips optional markdown JSON fences (```json ... ```) if a model wraps JSON output.
 */
function unwrapJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

/**
 * Strictly parses and validates a raw Gemini JSON response against a JSONSchemaDefinition.
 */
export function validateStructuredResponse<T = unknown>(
  rawText: string,
  schema: JSONSchemaDefinition,
): AIValidationResult<T> {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return {
      ok: false,
      issues: [{ path: '$', message: 'Resposta vazia recebida do modelo.' }],
    };
  }
  if (rawText.length > MAX_RAW_RESPONSE_CHARS) {
    return {
      ok: false,
      issues: [
        {
          path: '$',
          message: `Resposta excede limite de segurança (${MAX_RAW_RESPONSE_CHARS} caracteres).`,
        },
      ],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(unwrapJsonText(rawText));
  } catch {
    return {
      ok: false,
      issues: [{ path: '$', message: 'Resposta não é um JSON válido.' }],
    };
  }

  const issues: AIValidationIssue[] = [];
  validateValueAgainstSchema(parsed, schema, '$', issues);

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, data: parsed as T, issues: [] };
}
