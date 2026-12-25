/**
 * Observability Service — Langfuse OpenTelemetry (OTLP /api/public/otel/v1/traces)
 * + structured per-claim call metrics.
 * Gracefully degrades to local structured tracking if LANGFUSE keys are not set.
 */

const crypto = require('crypto');

// Approximate Gemini pricing per 1M tokens (USD) for cost estimation in evals & traces
const MODEL_PRICING_PER_1M = {
  'gemini-2.5-flash': { input: 0.15, output: 0.60 },
  'gemini-3-flash': { input: 0.15, output: 0.60 },
  'gemini-3.5-flash': { input: 0.15, output: 0.60 },
  'gemini-3.1-flash-lite': { input: 0.075, output: 0.30 },
  'gemini-2.5-pro': { input: 1.25, output: 10.00 },
  'gemini-2-flash': { input: 0.10, output: 0.40 },
  'gemini-2-flash-lite': { input: 0.075, output: 0.30 },
  'text-embedding-004': { input: 0.025, output: 0.0 },
  'gemini-embedding-001': { input: 0.025, output: 0.0 },
};

function estimateCostUsd(model, promptTokens = 0, completionTokens = 0) {
  const rates = MODEL_PRICING_PER_1M[model] || { input: 0.15, output: 0.60 };
  return Number(
    ((promptTokens / 1_000_000) * rates.input + (completionTokens / 1_000_000) * rates.output).toFixed(6)
  );
}

function toOtelTraceId(seed) {
  if (seed) {
    return crypto.createHash('md5').update(String(seed)).digest('hex'); // 32 hex chars
  }
  return crypto.randomBytes(16).toString('hex');
}

function toOtelSpanId() {
  return crypto.randomBytes(8).toString('hex'); // 16 hex chars
}

function attrStr(key, val) {
  return { key, value: { stringValue: String(val ?? '') } };
}

function attrInt(key, val) {
  return { key, value: { intValue: String(Math.round(Number(val) || 0)) } };
}

function attrDouble(key, val) {
  return { key, value: { doubleValue: Number(val) || 0 } };
}

class ObservabilityService {
  constructor() {
    this.enabled = false;
    this.initialized = false;
    this.endpoint = null;
    this.authHeader = null;
    this.pendingSpans = [];
  }

  _init() {
    if (this.initialized) return;
    this.initialized = true;

    const publicKey = process.env.LANGFUSE_PUBLIC_KEY;
    const secretKey = process.env.LANGFUSE_SECRET_KEY;
    const baseUrl = (
      process.env.LANGFUSE_BASE_URL ||
      process.env.LANGFUSE_HOST ||
      'https://cloud.langfuse.com'
    ).replace(/\/+$/, '');

    if (publicKey && secretKey) {
      this.enabled = true;
      this.endpoint = `${baseUrl}/api/public/otel/v1/traces`;
      this.authHeader = `Basic ${Buffer.from(`${publicKey}:${secretKey}`).toString('base64')}`;
    }
  }

  isLangfuseEnabled() {
    this._init();
    return this.enabled;
  }

  /**
   * Create a lightweight trace context for a claim or request.
   */
  startTrace({ traceId, name = 'claim-adjudication', claimId = null, metadata = {} }) {
    this._init();
    return {
      traceId: traceId || `tr_${crypto.randomBytes(8).toString('hex')}`,
      otelTraceId: toOtelTraceId(traceId || claimId),
      name,
      claimId,
      metadata,
    };
  }

  /**
   * Record a single LLM generation event (queued for Langfuse OTLP v1/traces).
   */
  recordGeneration({
    trace = null,
    traceId = null,
    claimId = null,
    operation,
    model,
    inputSummary,
    outputSummary,
    promptTokens = 0,
    completionTokens = 0,
    totalTokens = 0,
    latencyMs = 0,
    fallbacks = [],
    error = null,
  }) {
    this._init();
    const costUsd = estimateCostUsd(model, promptTokens, completionTokens);

    if (this.enabled) {
      const endMs = Date.now();
      const startMs = Math.max(0, endMs - (latencyMs || 1));
      const otelTraceId = trace?.otelTraceId || toOtelTraceId(traceId || claimId);

      const attributes = [
        attrStr('langfuse.observation.type', 'generation'),
        attrStr('langfuse.trace.name', trace?.name || operation),
        attrStr('gen_ai.system', 'google_gemini'),
        attrStr('gen_ai.request.model', model || 'unknown'),
        attrStr('gen_ai.response.model', model || 'unknown'),
        attrInt('gen_ai.usage.input_tokens', promptTokens),
        attrInt('gen_ai.usage.output_tokens', completionTokens),
        attrInt('gen_ai.usage.total_tokens', totalTokens),
        attrDouble('gen_ai.usage.cost', costUsd),
        attrInt('latency_ms', latencyMs),
        attrStr(
          'langfuse.observation.input',
          typeof inputSummary === 'string' ? inputSummary : JSON.stringify(inputSummary ?? '')
        ),
        attrStr(
          'langfuse.observation.output',
          typeof outputSummary === 'string' ? outputSummary : JSON.stringify(outputSummary ?? '')
        ),
      ];

      if (claimId) attributes.push(attrStr('claim.id', claimId));
      if (fallbacks && fallbacks.length > 0) {
        attributes.push(attrStr('langfuse.observation.metadata.fallbacks', JSON.stringify(fallbacks)));
      }
      if (error) {
        attributes.push(attrStr('langfuse.observation.level', 'ERROR'));
        attributes.push(attrStr('langfuse.observation.status_message', error));
      }

      this.pendingSpans.push({
        traceId: otelTraceId,
        spanId: toOtelSpanId(),
        name: operation,
        kind: 1,
        startTimeUnixNano: String(BigInt(startMs) * 1_000_000n),
        endTimeUnixNano: String(BigInt(endMs) * 1_000_000n),
        attributes,
        status: {
          code: error ? 2 : 1,
          message: error || '',
        },
      });
    }

    return {
      operation,
      model,
      promptTokens,
      completionTokens,
      totalTokens,
      costUsd,
      latencyMs,
      fallbacks,
      error: error || null,
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Flush queued spans to Langfuse OTLP endpoint.
   */
  async flush() {
    this._init();
    if (!this.enabled || this.pendingSpans.length === 0) return;

    const spans = this.pendingSpans.splice(0, this.pendingSpans.length);
    const payload = {
      resourceSpans: [
        {
          resource: {
            attributes: [attrStr('service.name', 'autoclaim-ai-opd')],
          },
          scopeSpans: [
            {
              scope: { name: 'autoclaim-observability', version: '2.0.0' },
              spans,
            },
          ],
        },
      ],
    };

    try {
      const res = await fetch(this.endpoint, {
        method: 'POST',
        headers: {
          Authorization: this.authHeader,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const errBody = await res.text();
        console.warn(`Langfuse OTLP flush warning (${res.status}): ${errBody.slice(0, 200)}`);
      }
    } catch (err) {
      console.warn('Langfuse OTLP flush warning:', err.message);
    }
  }
}

module.exports = {
  observability: new ObservabilityService(),
  estimateCostUsd,
};
