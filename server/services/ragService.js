/**
 * RAG Service — Splits policy document into numbered clauses, embeds with Gemini,
 * stores in MongoDB, and retrieves top-K clauses via Atlas Vector Search
 * (with automatic cosine-similarity fallback if Atlas Vector Index is not yet created).
 */

const fs = require('fs');
const path = require('path');
const PolicyClause = require('../models/PolicyClause');
const llmService = require('./llmService');

const POLICY_DOC_PATH = path.join(__dirname, '../data/fullPolicyDocument.md');
const VECTOR_INDEX_NAME = 'policy_clause_vector_index';

function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

/**
 * Parse fullPolicyDocument.md into structured clauses.
 */
function parsePolicyClauses() {
  const raw = fs.readFileSync(POLICY_DOC_PATH, 'utf8');
  const blocks = raw.split(/^##\s+/m).slice(1); // skip H1 header
  const clauses = [];

  for (const block of blocks) {
    const lines = block.trim().split('\n');
    const header = lines[0].trim(); // e.g., "Clause 3.1: Outpatient Consultation Fees"
    const match = header.match(/^(Clause\s+\d+\.\d+):\s*(.+)$/i);
    if (!match) continue;

    const clauseNumber = match[1].trim();
    const title = match[2].trim();
    const sectionNum = clauseNumber.replace(/Clause\s+/i, '').split('.')[0];
    const section = `Section ${sectionNum}`;
    const content = lines.slice(1).join('\n').trim();

    clauses.push({
      policyId: 'AUTOCLAIM_OPD_2024',
      clauseNumber,
      section,
      title,
      content,
    });
  }

  return clauses;
}

class RagService {
  constructor() {
    this.memoryCache = null;
  }

  /**
   * Ensure all policy clauses are embedded and stored in MongoDB.
   */
  async ensureIndexed({ force = false } = {}) {
    const parsed = parsePolicyClauses();

    // Check if MongoDB already has all clauses
    const existingCount = await PolicyClause.countDocuments();
    if (!force && existingCount >= parsed.length) {
      return { indexed: existingCount, status: 'already_indexed' };
    }

    if (!llmService.isAvailable()) {
      throw new Error('GEMINI_API_KEY required to embed policy clauses');
    }

    let indexed = 0;
    for (const c of parsed) {
      const textToEmbed = `${c.clauseNumber} - ${c.title}\n${c.content}`;
      const embedding = await llmService.embedText(textToEmbed);

      await PolicyClause.findOneAndUpdate(
        { clauseNumber: c.clauseNumber },
        { ...c, embedding },
        { upsert: true, new: true }
      );
      indexed++;
    }

    this.memoryCache = null;
    return { indexed, status: 'indexed' };
  }

  /**
   * Retrieve top-K relevant policy clauses for a query.
   * Uses MongoDB Atlas $vectorSearch first, with cosine-similarity fallback.
   */
  async searchPolicyClauses(query, topK = 5, context = {}) {
    await this.ensureIndexed();
    const queryVector = await llmService.embedText(query, context);

    // 1. Try MongoDB Atlas Vector Search
    try {
      const atlasResults = await PolicyClause.aggregate([
        {
          $vectorSearch: {
            index: VECTOR_INDEX_NAME,
            path: 'embedding',
            queryVector,
            numCandidates: Math.max(topK * 6, 30),
            limit: topK,
          },
        },
        {
          $project: {
            _id: 0,
            clauseNumber: 1,
            section: 1,
            title: 1,
            content: 1,
            score: { $meta: 'vectorSearchScore' },
          },
        },
      ]);

      if (atlasResults && atlasResults.length > 0) {
        return { clauses: atlasResults, backend: 'atlas_vector_search' };
      }
    } catch (err) {
      // Atlas Vector Search index may not be created yet — fall back to cosine similarity
    }

    // 2. Cosine similarity fallback over stored MongoDB embeddings
    if (!this.memoryCache) {
      this.memoryCache = await PolicyClause.find({}).lean();
    }

    const scored = this.memoryCache
      .map((c) => ({
        clauseNumber: c.clauseNumber,
        section: c.section,
        title: c.title,
        content: c.content,
        score: Number(cosineSimilarity(queryVector, c.embedding).toFixed(4)),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);

    return { clauses: scored, backend: 'cosine_fallback' };
  }
}

module.exports = {
  ragService: new RagService(),
  parsePolicyClauses,
  VECTOR_INDEX_NAME,
};
