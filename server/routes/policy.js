const express = require('express');
const router = express.Router();
const policyTerms = require('../data/policyTerms.json');
const llmService = require('../services/llmService');
const { ragService } = require('../services/ragService');
const Claim = require('../models/Claim');

/**
 * GET /api/policy — Returns the full policy terms
 */
router.get('/', (req, res) => {
  res.json({
    success: true,
    policy: policyTerms,
  });
});

/**
 * GET /api/policy/coverage — Returns coverage summary
 */
router.get('/coverage', (req, res) => {
  const { coverage_details } = policyTerms;
  res.json({
    success: true,
    coverage: coverage_details,
    limits: {
      annual: coverage_details.annual_limit,
      perClaim: coverage_details.per_claim_limit,
      familyFloater: coverage_details.family_floater_limit,
    },
  });
});

/**
 * GET /api/policy/exclusions — Returns exclusions list
 */
router.get('/exclusions', (req, res) => {
  res.json({
    success: true,
    exclusions: policyTerms.exclusions,
  });
});

/**
 * POST /api/policy/chat — RAG-powered policy assistant chatbot
 */
router.post('/chat', async (req, res) => {
  try {
    const { message, history, claimContext } = req.body;

    if (!message || !message.trim()) {
      return res.status(400).json({ success: false, error: 'Message is required' });
    }

    if (!llmService.isAvailable()) {
      return res.json({
        success: true,
        reply: 'The AI policy assistant requires a Gemini API key. Please configure GEMINI_API_KEY in the server .env file to enable this feature.',
      });
    }

    // 1. Resolve claim context: explicit CLM_ ID in message -> passed claimContext -> latest DB claim
    let effectiveClaim = claimContext || null;
    const claimIdMatch = message.match(/CLM_[A-Z0-9_]+/i);
    if (claimIdMatch) {
      try {
        const found = await Claim.findOne({ claimId: claimIdMatch[0].toUpperCase() }).lean();
        if (found) effectiveClaim = found;
      } catch (_) {}
    } else if (!effectiveClaim) {
      try {
        const latest = await Claim.findOne().sort({ createdAt: -1 }).lean();
        if (latest) effectiveClaim = latest;
      } catch (_) {}
    }

    // 2. If user asks about their claim, enrich the RAG query with rejection/flag/diagnosis context
    const asksAboutClaim =
      !!claimIdMatch ||
      /\b(my claim|this claim|latest claim|last claim|rejected|rejection|flagged|approved|partial|manual review|deduct|deduction)\b/i.test(message);

    const ragQuery =
      asksAboutClaim && effectiveClaim
        ? `${message} ${(effectiveClaim.rejectionReasons || []).join(' ')} ${(effectiveClaim.flags || []).join(' ')} ${(effectiveClaim.rejectedItems || []).join(' ')} ${effectiveClaim.documents?.prescription?.diagnosis || ''}`.trim()
        : message;

    // 3. Rewrite follow-ups / decompose multi-part questions into 1-3 queries
    const searchQueries = await llmService.planPolicyQueries(message, history || [], ragQuery);

    // 4. Retrieve in parallel and deduplicate clauses by clauseNumber
    const searchResults = await Promise.all(
      searchQueries.map((q) => ragService.searchPolicyClauses(q, searchQueries.length > 1 ? 4 : 5))
    );

    const backend = searchResults[0]?.backend || 'atlas_vector_search';
    const clauseMap = new Map();
    for (const resItem of searchResults) {
      for (const c of resItem.clauses || []) {
        const prev = clauseMap.get(c.clauseNumber);
        if (!prev || (c.score || 0) > (prev.score || 0)) {
          clauseMap.set(c.clauseNumber, c);
        }
      }
    }
    const clauses = Array.from(clauseMap.values())
      .sort((a, b) => (b.score || 0) - (a.score || 0))
      .slice(0, 6);

    const response = await llmService.chatWithPolicy(message, clauses, history || [], effectiveClaim);

    res.json({
      success: true,
      reply: response.reply,
      citations: response.citations || [],
      retrievalBackend: backend,
      queriesUsed: searchQueries,
    });
  } catch (error) {
    console.error('Policy chat error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = router;
