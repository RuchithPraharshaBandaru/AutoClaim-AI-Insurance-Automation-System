/**
 * Observability Service — Langfuse tracing + structured call metrics.
 * Gracefully degrades to local structured tracking if LANGFUSE keys are not set.
 */

const { Langfuse } = require('langfuse');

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
};

function estimateCostUsd(model, promptTokens = 0, completionTokens = 0) {
  const rates = MODEL_PRICING_PER_1M[model] || { input: 0.15, output: 0.60 };
  return Number(
    ((promptTokens / 1_000_000) * rates.input + (completionTokens / 1_000_000) * rates.output).toFixed(6)
  );
}

class ObservabilityService {
  constructor() {
    this.langfuse = null;
    this.initialized = false;
  }

  _init() {
    if (this.initialized) return;
    this.initialized = true;

    const publicKey = process.env.LANGFUSE_PUBLIC_KEY;
    const secretKey = process.env.LANGFUSE_SECRET_KEY;
    const baseUrl = process.env.LANGFUSE_BASE_URL || process.env.LANGFUSE_HOST || 'https://cloud.langfuse.com';

    if (publicKey && secretKey) {
      this.langfuse = new Langfuse({ publicKey, secretKey, baseUrl });
    }
  }

  isLangfuseEnabled() {
    this._init();
    return !!this.langfuse;
  }

  /**
   * Create or retrieve a trace handle for a claim or request.
   */
  startTrace({ traceId, name = 'claim-adjudication', claimId = null, metadata = {} }) {
    this._init();
    if (!this.langfuse) return null;

    return this.langfuse.trace({
      id: traceId || undefined,
      name,
      metadata: {
        ...metadata,
        claimId,
      },
    });
  }

  /**
   * Record a single LLM generation event (to Langfuse if configured).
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

    if (this.langfuse) {
      const targetTrace =
        trace ||
        this.langfuse.trace({
          id: traceId || undefined,
          name: operation,
          metadata: { claimId },
        });

      targetTrace.generation({
        name: operation,
        model,
        input: inputSummary,
        output: outputSummary,
        usage: {
          promptTokens,
          completionTokens,
          totalTokens,
        },
        metadata: {
          claimId,
          latencyMs,
          costUsd,
          fallbacks,
          error: error || undefined,
        },
        level: error ? 'ERROR' : 'DEFAULT',
        statusMessage: error || undefined,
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

  async flush() {
    if (this.langfuse) {
      try {
        await this.langfuse.flushAsync();
      } catch (err) {
        console.warn('Langfuse flush warning:', err.message);
      }
    }
  }
}

module.exports = {
  observability: new ObservabilityService(),
  estimateCostUsd,
};
