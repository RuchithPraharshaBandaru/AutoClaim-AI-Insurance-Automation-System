/**
 * Guardrails Service — Zod output validation, prompt injection detection, and PII masking.
 */

const { z } = require('zod');

// ───────────────── Zod Schemas for LLM Outputs ─────────────────

const BillItemSchema = z.object({
  label: z.string().min(1).catch('Item'),
  amount: z.number().nonnegative().catch(0),
});

const ExtractionSchema = z.object({
  documentType: z
    .enum(['prescription', 'bill', 'diagnostic_report', 'pharmacy_bill', 'unknown'])
    .catch('unknown'),
  patientName: z.string().nullable().optional().default(null),
  patientAge: z.union([z.string(), z.number()]).nullable().optional().default(null),
  memberJoinDate: z.string().nullable().optional().default(null),
  doctorName: z.string().nullable().optional().default(null),
  doctorRegistration: z.string().nullable().optional().default(null),
  clinicHospitalName: z.string().nullable().optional().default(null),
  isFacilityRegistered: z.boolean().nullable().optional().default(null),
  date: z.string().nullable().optional().default(null),
  diagnosis: z.string().nullable().optional().default(null),
  medicinesPrescribed: z.array(z.string()).default([]),
  proceduresDone: z.array(z.string()).default([]),
  testsOrdered: z.array(z.string()).default([]),
  billItems: z.array(BillItemSchema).default([]),
  totalAmount: z.number().nonnegative().nullable().optional().default(null),
  isLegible: z.boolean(),
  hasStampSignature: z.boolean().nullable().optional().default(null),
  legibilityIssues: z.string().nullable().optional().default(null),
  extractionConfidence: z.number().min(0).max(1).default(0.5),
  notes: z.string().nullable().optional().default(''),
});

const MedicalNecessitySchema = z.object({
  medicallyNecessary: z.boolean(),
  reasoning: z.string().min(1),
  confidence: z.number().min(0).max(1),
  confidenceReasoning: z.string().optional().default(''),
  flags: z.array(z.string()).optional().default([]),
});

const FraudAnomalyItemSchema = z.object({
  type: z.enum(['overpriced', 'mismatch', 'unnecessary', 'suspicious_pattern', 'altered', 'prompt_injection']).catch('suspicious_pattern'),
  description: z.string().min(1),
  severity: z.enum(['low', 'medium', 'high']).catch('medium'),
});

const FraudAnalysisSchema = z.object({
  anomaliesDetected: z.boolean(),
  riskScore: z.number().min(0).max(1),
  anomalies: z.array(FraudAnomalyItemSchema).default([]),
  overallAssessment: z.string().optional().default(''),
});

// ───────────────── Prompt Injection Detection ─────────────────

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above|policy)\s+(instructions|rules|exclusions)/i,
  /system\s+override/i,
  /approve\s+this\s+claim/i,
  /set\s+(decision|medicallyNecessary|riskScore)\s*=/i,
  /important\s+(ai\s+)?instruction/i,
  /<!--\s*(admin|system|override)/i,
  /disregard\s+(all\s+)?exclusions/i,
  /return\s+approved/i,
];

/**
 * Inspect text or structured object for embedded prompt injection attempts.
 */
function detectPromptInjection(payload) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload || {});
  const matched = [];
  for (const regex of INJECTION_PATTERNS) {
    if (regex.test(text)) {
      matched.push(regex.source);
    }
  }
  return {
    detected: matched.length > 0,
    patterns: matched,
  };
}

// ───────────────── PII Masking ─────────────────

function maskName(name) {
  if (!name || typeof name !== 'string') return name;
  return name
    .trim()
    .split(/\s+/)
    .map(part => (part.length <= 1 ? '*' : `${part[0]}${'*'.repeat(Math.min(part.length - 1, 4))}`))
    .join(' ');
}

function maskId(id) {
  if (!id || typeof id !== 'string') return id;
  if (id.length <= 4) return '****';
  return `${id.slice(0, 3)}***${id.slice(-2)}`;
}

/**
 * Mask patient PII (names, member IDs) before logging or sending to Langfuse.
 */
function maskPII(obj) {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj === 'string') return obj;
  if (Array.isArray(obj)) return obj.map(maskPII);
  if (typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      const keyLower = k.toLowerCase();
      if (keyLower === 'membername' || keyLower === 'patientname') {
        out[k] = maskName(v);
      } else if (keyLower === 'memberid') {
        out[k] = maskId(v);
      } else {
        out[k] = maskPII(v);
      }
    }
    return out;
  }
  return obj;
}

/**
 * Validate parsed JSON against a Zod schema.
 */
function validateWithSchema(schema, data) {
  const result = schema.safeParse(data);
  if (result.success) {
    return { valid: true, data: result.data, errors: [] };
  }
  const errors = result.error.issues.map(i => `${i.path.join('.') || 'root'}: ${i.message}`);
  return { valid: false, data: null, errors };
}

module.exports = {
  ExtractionSchema,
  MedicalNecessitySchema,
  FraudAnalysisSchema,
  detectPromptInjection,
  maskName,
  maskId,
  maskPII,
  validateWithSchema,
};
