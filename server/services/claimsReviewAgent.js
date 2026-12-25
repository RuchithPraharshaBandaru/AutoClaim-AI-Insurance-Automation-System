/**
 * Claims Review Agent — Built with LangGraph.js (@langchain/langgraph).
 * Investigates MANUAL_REVIEW claims using 3 bounded tools:
 *   1. search_policy
 *   2. get_claim_history
 *   3. check_doctor_registration (format check + mock council registry)
 *
 * Flow: flagged claim -> gather_evidence (bounded tool calls) -> recommend_decision -> pause for human.
 * Note: The deterministic rule engine remains the final authority on monetary calculations.
 */

const { StateGraph, Annotation, START, END } = require('@langchain/langgraph');
const { z } = require('zod');
const Claim = require('../models/Claim');
const llmService = require('./llmService');
const { ragService, parsePolicyClauses } = require('./ragService');
const { maskPII, validateWithSchema } = require('./guardrails');

const MAX_TOOL_CALLS = 5;

// Mock State Medical Council Registry for demonstration
const MOCK_DOCTOR_REGISTRY = {
  'KA/45678/2015': { verified: true, name: 'Dr. Rajesh Verma', council: 'Karnataka Medical Council', status: 'Active' },
  'MH/23451/2018': { verified: true, name: 'Dr. Meera Iyer', council: 'Maharashtra Medical Council', status: 'Active' },
  'AYUR/KL/3344/2014': { verified: true, name: 'Dr. Suresh Menon', council: 'Kerala AYUSH Board', status: 'Active' },
  'DL/11223/2017': { verified: true, name: 'Dr. Kavita Joshi', council: 'Delhi Medical Council', status: 'Active' },
  'MH/88776/2010': { verified: true, name: 'Dr. Sanjay Kulkarni', council: 'Maharashtra Medical Council', status: 'Active' },
  'MH/11122/2015': { verified: true, name: 'Dr. Kiran Bedi', council: 'Maharashtra Medical Council', status: 'Active' },
  'DL/33344/2016': { verified: true, name: 'Dr. Neha Kakkar', council: 'Delhi Medical Council', status: 'Active' },
  'MH/55566/2013': { verified: true, name: 'Dr. Anil Kapoor', council: 'Maharashtra Medical Council', status: 'Active' },
};

// ───────────────── Agent Tools ─────────────────

async function searchPolicyTool(query) {
  try {
    if (llmService.isAvailable()) {
      const { clauses, backend } = await ragService.searchPolicyClauses(query, 3);
      return {
        tool: 'search_policy',
        query,
        backend,
        results: clauses.map((c) => `${c.clauseNumber} (${c.title}): ${c.content.slice(0, 220)}`),
      };
    }
  } catch (err) {
    // Fallback to keyword scan over policy document
  }
  const q = query.toLowerCase();
  const clauses = parsePolicyClauses()
    .filter((c) => c.title.toLowerCase().includes(q) || c.content.toLowerCase().includes(q))
    .slice(0, 3);
  return {
    tool: 'search_policy',
    query,
    backend: 'keyword_fallback',
    results: clauses.map((c) => `${c.clauseNumber} (${c.title}): ${c.content.slice(0, 220)}`),
  };
}

async function getClaimHistoryTool(memberId, currentClaimId = null) {
  try {
    const query = { memberId };
    if (currentClaimId) query.claimId = { $ne: currentClaimId };
    const history = await Claim.find(query).sort({ createdAt: -1 }).limit(5).lean();
    return {
      tool: 'get_claim_history',
      memberId: maskPII({ memberId }).memberId,
      priorClaimsCount: history.length,
      recentClaims: history.map((c) => ({
        claimId: c.claimId,
        date: c.treatmentDate,
        amount: c.claimAmount,
        decision: c.decision,
        diagnosis: c.documents?.prescription?.diagnosis || 'N/A',
      })),
    };
  } catch (err) {
    return {
      tool: 'get_claim_history',
      memberId: maskPII({ memberId }).memberId,
      priorClaimsCount: 0,
      recentClaims: [],
      note: 'Database unavailable for history lookup',
    };
  }
}

function checkDoctorRegistrationTool(doctorReg) {
  const reg = (doctorReg || '').trim().toUpperCase();
  const formatRegex = /^([A-Z]{2,4}\/)?[A-Z]{2,4}\/\d{4,5}\/\d{4}$/;
  const validFormat = formatRegex.test(reg);
  const registryHit = MOCK_DOCTOR_REGISTRY[reg] || null;

  return {
    tool: 'check_doctor_registration',
    doctorReg: reg || 'MISSING',
    validFormat,
    inMockRegistry: !!registryHit,
    registryDetails: registryHit || (validFormat ? 'Valid format (not in mock sample registry)' : 'Invalid or missing format'),
  };
}

// ───────────────── LangGraph State & Nodes ─────────────────

const AgentRecommendationSchema = z.object({
  recommendation: z.enum(['APPROVE', 'REJECT']),
  confidence: z.number().min(0).max(1),
  reasons: z.array(z.string()).min(1),
  summary: z.string().min(1),
});

const ReviewState = Annotation.Root({
  claim: Annotation(),
  evidence: Annotation({ reducer: (a, b) => [...(a || []), ...(b || [])], default: () => [] }),
  toolCallsCount: Annotation({ reducer: (a, b) => (a || 0) + (b || 0), default: () => 0 }),
  recommendation: Annotation({ reducer: (_, b) => b, default: () => null }),
  status: Annotation({ reducer: (_, b) => b, default: () => 'INVESTIGATING' }),
});

async function gatherEvidenceNode(state) {
  const claim = state.claim;
  const collected = [];
  let calls = 0;

  // Tool 1: Check doctor registration (1 call)
  if (calls < MAX_TOOL_CALLS) {
    const docCheck = checkDoctorRegistrationTool(claim.documents?.prescription?.doctorReg);
    collected.push(docCheck);
    calls++;
  }

  // Tool 2: Get member claim history (1 call)
  if (calls < MAX_TOOL_CALLS) {
    const history = await getClaimHistoryTool(claim.memberId, claim.claimId);
    collected.push(history);
    calls++;
  }

  // Tool 3: Search policy for diagnosis / flags / manual review rules (up to 2 calls)
  if (calls < MAX_TOOL_CALLS) {
    const diagnosis = claim.documents?.prescription?.diagnosis || 'OPD coverage';
    const policyRes = await searchPolicyTool(diagnosis);
    collected.push(policyRes);
    calls++;
  }

  if (calls < MAX_TOOL_CALLS && (claim.flags?.length > 0 || claim.claimAmount > 25000)) {
    const fraudPolicyRes = await searchPolicyTool('manual review fraud high value illegible');
    collected.push(fraudPolicyRes);
    calls++;
  }

  return {
    evidence: collected,
    toolCallsCount: calls,
    status: 'EVIDENCE_GATHERED',
  };
}

async function recommendNode(state) {
  const claim = state.claim;
  const evidence = state.evidence || [];

  // Fallback deterministic recommendation if LLM is unavailable
  const fallbackRecommend = () => {
    const hasInjection = (claim.flags || []).some((f) => f.includes('PROMPT_INJECTION'));
    const docEvidence = evidence.find((e) => e.tool === 'check_doctor_registration');
    const docInvalid = docEvidence && !docEvidence.validFormat;
    const isIllegible = (claim.flags || []).some((f) => f.toLowerCase().includes('illegible'));
    const highRiskFraud = claim.fraudAnalysis?.riskScore >= 0.7;

    const shouldReject = hasInjection || docInvalid || isIllegible || highRiskFraud;
    return {
      recommendation: shouldReject ? 'REJECT' : 'APPROVE',
      confidence: 0.75,
      reasons: [
        hasInjection ? 'Prompt injection detected in document' : null,
        docInvalid ? 'Doctor registration number missing or invalid' : null,
        isIllegible ? 'Document illegible' : null,
        highRiskFraud ? 'High-risk billing anomaly detected' : null,
        !shouldReject ? 'No disqualifying policy violations found in evidence' : null,
      ].filter(Boolean),
      summary: shouldReject
        ? 'Recommend REJECT based on gathered evidence and risk flags.'
        : 'Recommend APPROVE subject to rule-engine monetary caps.',
    };
  };

  if (!llmService.isAvailable()) {
    return {
      recommendation: fallbackRecommend(),
      status: 'AWAITING_HUMAN',
    };
  }

  try {
    const prompt = `You are a Senior Insurance Claims Review Agent.
A claim was flagged for MANUAL_REVIEW. Review the claim details and tool evidence, then recommend APPROVE or REJECT with clear reasons.
Note: The rule engine will enforce exact monetary limits if approved.

Claim Summary:
- Claim ID: ${claim.claimId}
- Amount: ₹${claim.claimAmount}
- Hospital: ${claim.hospital || 'Not specified'}
- Diagnosis: ${claim.documents?.prescription?.diagnosis || 'Not specified'}
- Flags: ${(claim.flags || []).join('; ') || 'None'}
- Notes: ${claim.notes || 'None'}

Gathered Tool Evidence:
${JSON.stringify(evidence, null, 2)}

Return ONLY valid JSON:
{
  "recommendation": "APPROVE" or "REJECT",
  "confidence": 0.0 to 1.0,
  "reasons": ["reason 1", "reason 2"],
  "summary": "1-2 sentence recommendation for the human reviewer"
}`;

    const gen = await llmService._generateWithFallback(prompt, null, {
      operation: 'claimsReviewAgent_recommend',
      claimId: claim.claimId,
      traceId: claim.traceId,
    });

    const jsonMatch = gen.text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      const valid = validateWithSchema(AgentRecommendationSchema, parsed);
      if (valid.valid) {
        return {
          recommendation: valid.data,
          status: 'AWAITING_HUMAN',
        };
      }
    }
  } catch (err) {
    console.warn('Agent recommend LLM failed, using deterministic fallback:', err.message);
  }

  return {
    recommendation: fallbackRecommend(),
    status: 'AWAITING_HUMAN',
  };
}

// Build compiled LangGraph workflow
const reviewWorkflow = new StateGraph(ReviewState)
  .addNode('gather_evidence', gatherEvidenceNode)
  .addNode('recommend', recommendNode)
  .addEdge(START, 'gather_evidence')
  .addEdge('gather_evidence', 'recommend')
  .addEdge('recommend', END)
  .compile();

/**
 * Run the LangGraph claims review agent on a claim object.
 */
async function runClaimsReviewAgent(claim) {
  const finalState = await reviewWorkflow.invoke({
    claim,
    evidence: [],
    toolCallsCount: 0,
  });

  return {
    status: finalState.status,
    toolCallsCount: finalState.toolCallsCount,
    maxToolCalls: MAX_TOOL_CALLS,
    evidence: finalState.evidence,
    recommendation: finalState.recommendation?.recommendation || 'REJECT',
    confidence: finalState.recommendation?.confidence || 0.5,
    reasons: finalState.recommendation?.reasons || [],
    summary: finalState.recommendation?.summary || '',
    evaluatedAt: new Date().toISOString(),
  };
}

module.exports = {
  runClaimsReviewAgent,
  searchPolicyTool,
  getClaimHistoryTool,
  checkDoctorRegistrationTool,
  MAX_TOOL_CALLS,
};
