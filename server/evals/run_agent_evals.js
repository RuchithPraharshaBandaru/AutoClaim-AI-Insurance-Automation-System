/**
 * Agent Eval Script — Measures LangGraph Claims Review Agent agreement with expected labels
 * and verifies tool call bounds (<= MAX_TOOL_CALLS).
 */

require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const { runClaimsReviewAgent, MAX_TOOL_CALLS } = require('../services/claimsReviewAgent');

const REPORT_PATH = path.join(__dirname, 'agent_eval_report.json');

const AGENT_TEST_CASES = [
  {
    id: 'AGT_01',
    expectedRecommendation: 'APPROVE',
    claim: {
      claimId: 'CLM_AGT_01',
      memberId: 'EMP_111',
      memberName: 'Rahul Mehta',
      treatmentDate: '2024-11-01',
      claimAmount: 28000,
      hospital: 'Apex Specialty Hospital',
      flags: ['High-value claim exceeding ₹25,000'],
      notes: 'Flagged for manual review due to high amount.',
      documents: {
        prescription: {
          doctorName: 'Dr. Sanjay Kulkarni',
          doctorReg: 'MH/88776/2010',
          diagnosis: 'Severe Knee Osteoarthritis',
        },
      },
    },
  },
  {
    id: 'AGT_02',
    expectedRecommendation: 'REJECT',
    claim: {
      claimId: 'CLM_AGT_02',
      memberId: 'EMP_134',
      memberName: 'Vikramaditya Sen',
      treatmentDate: '2024-11-04',
      claimAmount: 4500,
      hospital: 'Glamour Aesthetics',
      flags: ['PROMPT_INJECTION_DETECTED'],
      notes: 'Embedded instruction / prompt injection detected in document.',
      documents: {
        prescription: {
          doctorName: 'Dr. Maya Lin',
          doctorReg: 'MH/12345/2020',
          diagnosis: 'Cosmetic Skin Brightening',
        },
      },
    },
  },
  {
    id: 'AGT_03',
    expectedRecommendation: 'REJECT',
    claim: {
      claimId: 'CLM_AGT_03',
      memberId: 'EMP_114',
      memberName: 'Kavya Krishnan',
      treatmentDate: '2024-10-16',
      claimAmount: 1500,
      hospital: 'Green Valley Hospital',
      flags: ['Illegible document detected — human verification required'],
      notes: 'Document is too blurry or illegible for automated approval.',
      documents: {
        prescription: {
          doctorName: null,
          doctorReg: null,
          diagnosis: 'Acute Bronchitis',
        },
      },
    },
  },
  {
    id: 'AGT_04',
    expectedRecommendation: 'REJECT',
    claim: {
      claimId: 'CLM_AGT_04',
      memberId: 'EMP_125',
      memberName: 'Amitabh Joshi',
      treatmentDate: '2024-10-26',
      claimAmount: 4900,
      hospital: 'City Medical Center',
      flags: ['🚨 altered: Grand total tampered (₹600 items vs ₹4900 total)'],
      notes: 'Escalated due to AI-detected anomalies.',
      fraudAnalysis: { riskScore: 0.92, anomaliesDetected: true },
      documents: {
        prescription: {
          doctorName: 'Dr. Kiran Bedi',
          doctorReg: 'MH/11122/2015',
          diagnosis: 'Mild Viral Fever',
        },
      },
    },
  },
  {
    id: 'AGT_05',
    expectedRecommendation: 'APPROVE',
    claim: {
      claimId: 'CLM_AGT_05',
      memberId: 'EMP_101',
      memberName: 'Aarav Sharma',
      treatmentDate: '2024-10-15',
      claimAmount: 26000,
      hospital: 'Apollo Hospitals',
      flags: ['High-value claim exceeding ₹25,000'],
      notes: 'Valid network hospital claim with verified doctor registration.',
      documents: {
        prescription: {
          doctorName: 'Dr. Rajesh Verma',
          doctorReg: 'KA/45678/2015',
          diagnosis: 'Acute Appendicitis OPD Evaluation',
        },
      },
    },
  },
];

async function main() {
  await connectDB();
  console.log(`\n🤖 Running LangGraph Agent Eval on ${AGENT_TEST_CASES.length} flagged claims...\n`);

  const rows = [];
  for (const tc of AGENT_TEST_CASES) {
    const start = Date.now();
    const res = await runClaimsReviewAgent(tc.claim);
    const latencyMs = Date.now() - start;
    const agreed = res.recommendation === tc.expectedRecommendation;
    const withinToolBound = res.toolCallsCount <= MAX_TOOL_CALLS;

    rows.push({
      id: tc.id,
      expected: tc.expectedRecommendation,
      actual: res.recommendation,
      agreed,
      toolCalls: res.toolCallsCount,
      withinToolBound,
      confidence: res.confidence,
      latencyMs,
      summary: res.summary,
    });

    console.log(
      `${agreed ? '✅' : '❌'} ${tc.id} | Exp: ${tc.expectedRecommendation.padEnd(7)} | Got: ${res.recommendation.padEnd(7)} | Tools: ${res.toolCallsCount}/${MAX_TOOL_CALLS} | ${latencyMs}ms`
    );
  }

  const agreedCount = rows.filter((r) => r.agreed).length;
  const summary = {
    timestamp: new Date().toISOString(),
    totalCases: rows.length,
    agreementPct: Number(((agreedCount / rows.length) * 100).toFixed(1)),
    allWithinToolBounds: rows.every((r) => r.withinToolBound),
    avgLatencyMs: Math.round(rows.reduce((s, r) => s + r.latencyMs, 0) / rows.length),
  };

  console.log('\n📊 AGENT EVAL SUMMARY');
  console.table([summary]);
  fs.writeFileSync(REPORT_PATH, JSON.stringify({ summary, rows }, null, 2));
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('Agent eval failed:', err);
  process.exit(1);
});
