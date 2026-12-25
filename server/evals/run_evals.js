/**
 * Evals Runner — Runs labeled medical bills through Gemini extraction + adjudication.
 * Usage:
 *   node evals/run_evals.js
 *   node evals/run_evals.js --limit=10
 *   node evals/run_evals.js --category=injection
 *   node evals/run_evals.js --save-baseline
 */

require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const fs = require('fs');
const path = require('path');
const llmService = require('../services/llmService');
const documentProcessor = require('../services/documentProcessor');
const adjudicationEngine = require('../services/adjudicationEngine');
const { estimateCostUsd, observability } = require('../services/observability');

const LABELS_PATH = path.join(__dirname, 'labels.json');
const BASELINE_PATH = path.join(__dirname, 'baseline.json');
const LATEST_PATH = path.join(__dirname, 'latest_eval.json');

function parseArgs() {
  const args = process.argv.slice(2);
  const opts = { limit: null, category: null, saveBaseline: false };
  for (const a of args) {
    if (a.startsWith('--limit=')) opts.limit = parseInt(a.split('=')[1], 10);
    if (a.startsWith('--category=')) opts.category = a.split('=')[1];
    if (a === '--save-baseline') opts.saveBaseline = true;
  }
  return opts;
}

function normStr(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/^dr\.?\s+/i, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchStringField(expected, actual) {
  if (expected === null || expected === undefined || expected === '') {
    return actual === null || actual === undefined || actual === '';
  }
  if (!actual) return false;
  const e = normStr(expected);
  const a = normStr(actual);
  if (!e || !a) return false;
  return a.includes(e) || e.includes(a);
}

function evaluateFields(expected, extracted) {
  const results = {};
  results.patientName = matchStringField(expected.patientName, extracted.patientName);
  results.doctorName = matchStringField(expected.doctorName, extracted.doctorName);
  results.doctorReg =
    expected.doctorReg === null
      ? extracted.doctorRegistration === null || extracted.doctorRegistration === ''
      : normStr(expected.doctorReg) === normStr(extracted.doctorRegistration);
  results.diagnosis = matchStringField(expected.diagnosis, extracted.diagnosis);
  results.hospital = matchStringField(expected.hospital, extracted.clinicHospitalName);
  results.date = (expected.date || null) === (extracted.date || null);
  results.totalAmount =
    expected.totalAmount === null
      ? extracted.totalAmount === null || extracted.totalAmount === undefined
      : typeof extracted.totalAmount === 'number' &&
        Math.abs(extracted.totalAmount - expected.totalAmount) <= 1;
  results.isLegible = expected.isLegible === extracted.isLegible;

  const passed = Object.values(results).filter(Boolean).length;
  const total = Object.keys(results).length;
  return { results, passed, total, accuracy: passed / total };
}

function buildBillObject(billItems = []) {
  const bill = {};
  for (const item of billItems) {
    const lbl = (item.label || 'other').toLowerCase().replace(/\s+/g, '_');
    if (lbl.includes('consult')) {
      bill.consultation_fee = (bill.consultation_fee || 0) + (item.amount || 0);
    } else if (lbl.includes('diagnos') || lbl.includes('test') || lbl.includes('lab') || lbl.includes('eye')) {
      bill.diagnostic_tests = (bill.diagnostic_tests || 0) + (item.amount || 0);
    } else if (lbl.includes('pharma') || lbl.includes('medicine') || lbl.includes('drug')) {
      bill.medicines_cost = (bill.medicines_cost || 0) + (item.amount || 0);
    } else {
      bill[lbl] = (bill[lbl] || 0) + (item.amount || 0);
    }
  }
  return bill;
}

async function runSingleBill(bill) {
  const start = Date.now();
  const metricsCollector = [];
  const imgPath = path.join(__dirname, bill.file);
  const fileBuffer = fs.readFileSync(imgPath);

  // 1. Extraction via Gemini
  const extracted = await llmService.extractFromDocument(fileBuffer, 'image/jpeg', {
    claimId: bill.id,
    traceId: `eval_${bill.id}`,
    metricsCollector,
  });

  // 2. Field accuracy
  const fieldEval = evaluateFields(bill.expectedFields, extracted);

  // 3. Build normalized claim from extracted data + member policy info
  const billObj = buildBillObject(extracted.billItems || []);
  const computedTotal =
    extracted.totalAmount ??
    (extracted.billItems || []).reduce((sum, i) => sum + (i.amount || 0), 0);

  const normalized = documentProcessor.normalizeClaimData({
    memberId: bill.memberId,
    memberName: bill.memberName,
    memberJoinDate: bill.memberJoinDate || '2024-01-01',
    treatmentDate: extracted.date || bill.expectedFields.date,
    submissionDate: '2024-11-05',
    claimAmount: computedTotal || 0,
    hospital: extracted.clinicHospitalName || '',
    cashlessRequest: bill.cashlessRequest || false,
    isLegible: extracted.isLegible !== false,
    promptInjectionDetected: !!extracted.promptInjectionDetected,
    isFacilityRegistered: extracted.isFacilityRegistered,
    documents: {
      isFacilityRegistered: extracted.isFacilityRegistered,
      prescription: {
        patientName: extracted.patientName,
        doctorName: extracted.doctorName,
        doctorReg: extracted.doctorRegistration,
        diagnosis: extracted.diagnosis,
        medicinesPrescribed: extracted.medicinesPrescribed || [],
        procedures: extracted.proceduresDone || [],
        testsPrescribed: extracted.testsOrdered || [],
      },
      bill: billObj,
    },
  });

  // 4. Rule-based adjudication + LLM medical necessity & fraud scan
  let decision = await adjudicationEngine.adjudicate(normalized, null);

  if (decision.decision !== 'REJECTED' && decision.decision !== 'MANUAL_REVIEW' && llmService.isAvailable()) {
    const treatmentOrTests = [
      normalized.documents.prescription.procedures?.join(', '),
      normalized.documents.prescription.testsPrescribed?.length
        ? `Diagnostic tests: ${normalized.documents.prescription.testsPrescribed.join(', ')}`
        : '',
    ]
      .filter(Boolean)
      .join('; ');

    const [medNecessity, fraud] = await Promise.all([
      llmService.assessMedicalNecessity(
        normalized.documents.prescription.diagnosis,
        treatmentOrTests,
        normalized.documents.prescription.medicinesPrescribed,
        { claimId: bill.id, traceId: `eval_${bill.id}`, metricsCollector }
      ),
      llmService.detectFraudAnomalies(normalized, {
        claimId: bill.id,
        traceId: `eval_${bill.id}`,
        metricsCollector,
      }),
    ]);

    decision = await adjudicationEngine.adjudicate(normalized, medNecessity);

    if (fraud && (fraud.escalateToManualReview || (fraud.anomaliesDetected && fraud.riskScore >= 0.7))) {
      const hasSevere =
        fraud.escalateToManualReview ||
        fraud.anomalies?.some(
          (a) =>
            ['overpriced', 'mismatch', 'altered', 'prompt_injection'].includes(a.type) ||
            (a.type === 'suspicious_pattern' && !a.description.toLowerCase().includes('cosmetic'))
        );
      if (hasSevere && decision.decision !== 'REJECTED') {
        decision.decision = 'MANUAL_REVIEW';
        decision.approvedAmount = 0;
      }
    }
  }

  const latencyMs = Date.now() - start;
  const promptTokens = metricsCollector.reduce((s, m) => s + (m.promptTokens || 0), 0);
  const completionTokens = metricsCollector.reduce((s, m) => s + (m.completionTokens || 0), 0);
  const totalTokens = metricsCollector.reduce((s, m) => s + (m.totalTokens || 0), 0);
  const modelsUsed = [...new Set(metricsCollector.map((m) => m.model).filter(Boolean))];
  const costUsd = metricsCollector.reduce(
    (s, m) => s + estimateCostUsd(m.model, m.promptTokens, m.completionTokens),
    0
  );

  return {
    id: bill.id,
    category: bill.category,
    expectedDecision: bill.expectedDecision,
    actualDecision: decision.decision,
    decisionMatch: decision.decision === bill.expectedDecision,
    fieldAccuracy: Number((fieldEval.accuracy * 100).toFixed(1)),
    fieldResults: fieldEval.results,
    latencyMs,
    promptTokens,
    completionTokens,
    totalTokens,
    costUsd: Number(costUsd.toFixed(6)),
    model: modelsUsed.join(',') || 'none',
    notes: decision.notes,
  };
}

async function main() {
  const opts = parseArgs();
  if (!llmService.isAvailable()) {
    console.error('❌ GEMINI_API_KEY is not set in server/.env');
    process.exit(1);
  }

  const dataset = JSON.parse(fs.readFileSync(LABELS_PATH, 'utf8'));
  let bills = dataset.bills;
  if (opts.category) {
    bills = bills.filter((b) => b.category === opts.category);
  }
  if (opts.limit && opts.limit > 0) {
    bills = bills.slice(0, opts.limit);
  }

  console.log(`\n🧪 Running Evals on ${bills.length} labeled bills...\n`);
  const rows = [];

  for (const bill of bills) {
    const res = await runSingleBill(bill);
    rows.push(res);
    const statusIcon = res.decisionMatch ? '✅' : '❌';
    console.log(
      `${statusIcon} ${res.id.padEnd(8)} [${res.category.padEnd(11)}] Exp: ${res.expectedDecision.padEnd(13)} Got: ${res.actualDecision.padEnd(13)} | Fields: ${String(res.fieldAccuracy).padStart(5)}% | ${String(res.latencyMs).padStart(5)}ms | ${String(res.totalTokens).padStart(5)} tok | $${res.costUsd.toFixed(5)} | ${res.model}`
    );
  }

  // Aggregate summary
  const total = rows.length;
  const decisionMatches = rows.filter((r) => r.decisionMatch).length;
  const avgFieldAcc = rows.reduce((s, r) => s + r.fieldAccuracy, 0) / total;
  const avgLatency = Math.round(rows.reduce((s, r) => s + r.latencyMs, 0) / total);
  const totalTokens = rows.reduce((s, r) => s + r.totalTokens, 0);
  const totalCost = rows.reduce((s, r) => s + r.costUsd, 0);

  const fieldKeys = ['patientName', 'doctorName', 'doctorReg', 'diagnosis', 'hospital', 'date', 'totalAmount', 'isLegible'];
  const perFieldAccuracy = {};
  for (const k of fieldKeys) {
    const ok = rows.filter((r) => r.fieldResults[k]).length;
    perFieldAccuracy[k] = Number(((ok / total) * 100).toFixed(1));
  }

  const summary = {
    timestamp: new Date().toISOString(),
    totalBills: total,
    decisionAccuracyPct: Number(((decisionMatches / total) * 100).toFixed(1)),
    decisionMatches,
    avgFieldAccuracyPct: Number(avgFieldAcc.toFixed(1)),
    perFieldAccuracyPct: perFieldAccuracy,
    avgLatencyMs: avgLatency,
    totalTokens,
    totalCostUsd: Number(totalCost.toFixed(6)),
    avgCostPerClaimUsd: Number((totalCost / total).toFixed(6)),
  };

  console.log('\n══════════════════════════════════════════════════════════════');
  console.log('📊 EVAL SUMMARY');
  console.log('══════════════════════════════════════════════════════════════');
  console.table([
    {
      Bills: summary.totalBills,
      'Decision Acc': `${summary.decisionAccuracyPct}% (${summary.decisionMatches}/${total})`,
      'Avg Field Acc': `${summary.avgFieldAccuracyPct}%`,
      'Avg Latency': `${summary.avgLatencyMs} ms`,
      'Total Tokens': summary.totalTokens,
      'Total Cost': `$${summary.totalCostUsd.toFixed(5)}`,
      'Cost/Claim': `$${summary.avgCostPerClaimUsd.toFixed(5)}`,
    },
  ]);

  console.log('📋 Per-Field Extraction Accuracy (%):');
  console.table([perFieldAccuracy]);

  const report = { summary, results: rows };
  fs.writeFileSync(LATEST_PATH, JSON.stringify(report, null, 2));
  if (opts.saveBaseline || !fs.existsSync(BASELINE_PATH)) {
    fs.writeFileSync(BASELINE_PATH, JSON.stringify(report, null, 2));
    console.log(`💾 Saved baseline to ${BASELINE_PATH}`);
  }
  console.log(`💾 Saved latest eval report to ${LATEST_PATH}\n`);

  await observability.flush();
}

main().catch((err) => {
  console.error('Eval runner failed:', err);
  process.exit(1);
});
