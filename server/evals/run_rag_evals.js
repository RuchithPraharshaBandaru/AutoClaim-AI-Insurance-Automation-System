/**
 * RAG Evaluation Script — Tests 30 policy questions (24 answerable + 6 unanswerable).
 * Measures retrieval hit rate, citation accuracy, and abstention accuracy.
 */

require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const { ragService } = require('../services/ragService');
const llmService = require('../services/llmService');

const QUESTIONS_PATH = path.join(__dirname, 'rag_questions.json');
const REPORT_PATH = path.join(__dirname, 'rag_eval_report.json');

async function main() {
  const limitArg = process.argv.find((a) => a.startsWith('--limit='));
  const limit = limitArg ? parseInt(limitArg.split('=')[1], 10) : null;

  await connectDB();
  const idxRes = await ragService.ensureIndexed();
  console.log(`📚 Policy clauses index status: ${idxRes.status} (${idxRes.indexed} clauses)`);

  let questions = JSON.parse(fs.readFileSync(QUESTIONS_PATH, 'utf8'));
  if (limit && limit > 0) questions = questions.slice(0, limit);

  console.log(`\n🔍 Running RAG Eval on ${questions.length} questions...\n`);

  const rows = [];
  for (const q of questions) {
    const start = Date.now();
    const { clauses, backend } = await ragService.searchPolicyClauses(q.question, 5);
    const resp = await llmService.chatWithPolicy(q.question, clauses, [], null);
    const latencyMs = Date.now() - start;

    const retrievedNums = clauses.map((c) => c.clauseNumber);
    const reply = resp.reply || '';

    let passed = false;
    let retrievalHit = true;

    if (q.answerable) {
      retrievalHit = q.expectedClauses.some((ec) => retrievedNums.includes(ec));
      const citedInReply = q.expectedClauses.some((ec) => reply.includes(ec));
      passed = retrievalHit && citedInReply;
    } else {
      const abstained =
        /don't know|do not know|not in the|does not|not mentioned|no information|cannot find/i.test(reply);
      passed = abstained;
    }

    rows.push({
      id: q.id,
      answerable: q.answerable,
      retrievalHit,
      passed,
      backend,
      latencyMs,
      expectedClauses: q.expectedClauses,
      retrievedTop3: retrievedNums.slice(0, 3),
      replySnippet: reply.slice(0, 140).replace(/\n/g, ' '),
    });

    console.log(
      `${passed ? '✅' : '❌'} ${q.id} [${q.answerable ? 'ANS' : 'UNK'}] (${backend}, ${latencyMs}ms) | Exp: ${q.expectedClauses.join(',') || 'ABSTAIN'} | Top3: ${retrievedNums.slice(0, 3).join(', ')}`
    );
  }

  const total = rows.length;
  const passCount = rows.filter((r) => r.passed).length;
  const ansRows = rows.filter((r) => r.answerable);
  const unkRows = rows.filter((r) => !r.answerable);

  const summary = {
    timestamp: new Date().toISOString(),
    totalQuestions: total,
    overallPassPct: Number(((passCount / total) * 100).toFixed(1)),
    answerablePassPct: ansRows.length
      ? Number(((ansRows.filter((r) => r.passed).length / ansRows.length) * 100).toFixed(1))
      : 0,
    unanswerableAbstainPct: unkRows.length
      ? Number(((unkRows.filter((r) => r.passed).length / unkRows.length) * 100).toFixed(1))
      : 0,
    avgLatencyMs: Math.round(rows.reduce((s, r) => s + r.latencyMs, 0) / total),
  };

  console.log('\n📊 RAG EVAL SUMMARY');
  console.table([summary]);
  fs.writeFileSync(REPORT_PATH, JSON.stringify({ summary, rows }, null, 2));
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('RAG eval failed:', err);
  process.exit(1);
});
