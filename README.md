# AutoClaim AI - Intelligent OPD Adjudication System

An  AI-powered full-stack application designed to completely automate the adjudication (approval, rejection, or partial payment) of Outpatient Department (OPD) health insurance claims. 

## The Problem
Traditional health insurance claim processing is highly manual, slow, and error-prone. Claims adjusters spend countless hours cross-referencing messy handwritten doctor prescriptions against complex 100-page policy PDFs to verify coverage limits, exclusions, and waiting periods.

## The Solution: AutoClaim AI
AutoClaim AI acts as a digital "first-pass" claims adjuster. By combining a deterministic, rule-based engine for hard policy constraints with Generative AI (Google Gemini) for contextual analysis, the system can instantly process a claim from document upload to final decision in seconds.

## Core Capabilities

- **Multi-stage Adjudication Engine**
  Evaluates claims through a rigorous 5-step pipeline: Patient Eligibility -> Document Validation -> Coverage & Limits -> Waiting Periods -> Medical Necessity.
- **Multimodal Document Extraction** 
  Users can upload raw images or PDFs of prescriptions/bills. The system uses Vision LLMs to extract structured JSON data (Diagnosis, Medicines, Doctor Reg No.) directly from the documents, ignoring blurry or illegible submissions to prevent AI hallucinations.
- **AI Fraud & Anomaly Detection**
  The LLM cross-references the prescribed medications against the stated diagnosis. If a patient claims Rs.5,000 for "Vitamin C" under a "Viral Fever" diagnosis, the AI automatically flags it as a billing anomaly for MANUAL_REVIEW.
- **RAG-Powered Policy Chatbot**
  A persistent, floating chat widget that uses Retrieval-Augmented Generation to let users ask natural-language questions about their exact coverage limits, waiting periods, and exclusions. The chatbot is also aware of the user's latest claim result and can explain *why* their claim was rejected or flagged.
- **Explainable AI Confidence Scores**
  The system doesn't just output a decision; it provides a human-readable "Confidence Reasoning" paragraph explaining exactly why the AI made that decision, building trust for human auditors.
- **Comprehensive Dashboard Analytics**
  A highly visual dashboard using Recharts that aggregates all processed claims to show monthly volume trends, real-time approval rates, fraud flag distributions, top diagnosed diseases, and hospital submission volumes.
- **Recruiter-Friendly Demo Flow**
  The claim submission page features a clean entry mode selection (Upload vs Manual) and a built-in "Demo Bills" section, allowing users to test the AI extraction and adjudication pipeline instantly without needing to provide their own medical documents.

## Technology Stack

- **Frontend**: React (Vite) with custom glassmorphism CSS, responsive layouts, and interactive dashboards.
- **Backend**: Node.js & Express.js REST API.
- **Artificial Intelligence**: Google Gemini API (Multimodal Vision & Contextual Analysis).
- **Architecture**: Stateless MVP architecture relying on robust local JSON mock data for rapid deployment and testing without heavy database overhead.

### Adjudication Outcomes

| Decision Type | Trigger Condition |
|----------|-------------|
| **APPROVED** | All rules passed, medications align with diagnosis, claim within annual limits. |
| **REJECTED** | Hard rule failure (e.g., policy expired, unregistered doctor, condition in 30-day waiting period). |
| **PARTIAL** | Core treatment covered, but specific items (e.g., cosmetic supplements) were automatically excluded. |
| **MANUAL_REVIEW** | Fraud detected, blurry documents, or low AI confidence score. Escalated to human adjuster. |

## Deep Dive Documentation

For recruiters or engineers looking to dive into the architecture, please refer to the **[TECHNICAL_DOCUMENTATION.md](./TECHNICAL_DOCUMENTATION.md)** file, which contains:
- Complete System Architecture & Data Flow Diagrams
- Comprehensive API Endpoint Documentation
- The 6-Step Decision Logic Flowchart
- Foundational Assumptions and Policy Rules

## Prerequisites

- **Node.js** 18+
- **Google Gemini API Key** (free tier works) — [Get one here](https://aistudio.google.com/app/apikey)

## Setup & Run

### 1. Clone and install dependencies

```bash
# Install backend dependencies
cd server
npm install

# Install frontend dependencies
cd ../client
npm install
```

### 2. Configure environment variables

```bash
cd server
cp .env.example .env
```

Edit `server/.env` with your credentials:

```env
GEMINI_API_KEY=your_gemini_api_key_here
PORT=5000
```

> **Note:** The application works without the Gemini API key (rule-based only mode), but AI features like fraud detection, confidence reasoning, document extraction, and the policy chatbot require it.

### 3. Start the application

```bash
# Terminal 1 — Start backend
cd server
npm run dev

# Terminal 2 — Start frontend
cd client
npm run dev
```

- **Frontend**: http://localhost:5173
- **Backend API**: http://localhost:5000/api
- **Health Check**: http://localhost:5000/api/health

## Pages

| Page | URL | Description |
|------|-----|-------------|
| Submit Claim | `/` | Submit new claims via file upload or manual entry, and try pre-loaded demo bills |
| Dashboard | `/dashboard` | View aggregated analytics charts and track all submitted claims |
| Policy | `/policy` | Browse coverage limits, exclusions, and waiting periods |

---

## AI Engineering Upgrades (Evals, Observability, Guardrails, RAG & LangGraph Agent)

### 1. End-to-End Evals (`server/evals/`)
- **36 Labeled Bills** (`evals/labels.json` & `evals/bills/*.jpeg`): Covers clean, blurry, handwritten-style, tampered, policy exclusions, and prompt-injection bills.
- Run all evals and save baseline (`evals/baseline.json`):
  ```bash
  cd server
  npm run evals
  ```
- Measures per-field extraction accuracy, decision accuracy, latency (ms), token usage, estimated cost per claim, and which Gemini model answered.

### 2. Observability (Langfuse OTLP + Per-Claim LLM Trace)
- Every Gemini call in `services/llmService.js` (`_generateWithFallback`) is wrapped with `services/observability.js`, streaming OpenTelemetry spans directly to Langfuse's **OTLP endpoint (`/api/public/otel/v1/traces`)**.
- Logs `claimId`, `traceId`, `model`, `promptTokens`, `completionTokens`, `totalTokens`, `latencyMs`, `costUsd`, `fallbacks`, and errors.
- Stores `traceId` and `llmMetrics` on each `Claim` in MongoDB so opening any claim in the Dashboard shows every LLM call behind it.
- Optional Langfuse env vars in `server/.env`:
  ```env
  LANGFUSE_PUBLIC_KEY=pk-lf-...
  LANGFUSE_SECRET_KEY=sk-lf-...
  LANGFUSE_BASE_URL=https://cloud.langfuse.com
  ```

### 3. Guardrails (`services/guardrails.js`)
- **Zod Schema Validation**: Validates structured outputs for document extraction, medical necessity, and fraud analysis. On validation failure, retries once; if still invalid, escalates to `MANUAL_REVIEW`.
- **Prompt Injection Defense**: Prompts treat document text strictly as untrusted data, and `detectPromptInjection` flags embedded directives (`PROMPT_INJECTION_DETECTED`) so injected bills cannot be auto-approved.
- **PII Masking**: `maskPII` masks patient names and member IDs in logs and Langfuse traces.

### 4. Real RAG with Citations (`services/ragService.js`)
- **Comprehensive Policy Document**: `server/data/fullPolicyDocument.md` with 29 numbered clauses (`Clause 1.1` – `Clause 13.2`).
- **Embeddings & MongoDB Atlas Vector Search**: Clauses are embedded via `gemini-embedding-001` (3072 dimensions) and stored in the `policyclauses` MongoDB collection. Retrieves top-5 clauses via `$vectorSearch` (`policy_clause_vector_index`, cosine similarity), with automatic in-memory cosine fallback if the Atlas vector index is unavailable.
- **30-Question RAG Eval**:
  ```bash
  cd server
  npm run evals:rag
  ```

### 5. LangGraph Claims Review Agent & Human-in-the-Loop (`services/claimsReviewAgent.js`)
- Built with `@langchain/langgraph` (`gather_evidence` -> `recommend` -> pause for human).
- **3 Bounded Tools** (`MAX_TOOL_CALLS = 5`):
  1. `search_policy` — retrieves relevant policy clauses via RAG.
  2. `get_claim_history` — queries prior claims for the member in MongoDB.
  3. `check_doctor_registration` — validates registration format and checks a **mock state medical council registry** (for demonstration purposes).
- **Human-in-the-Loop Dashboard**: Flagged `MANUAL_REVIEW` claims show the agent's gathered evidence, recommendation, and **Approve / Reject** buttons that record who decided (`reviewedBy`, `reviewedAt`). The deterministic rule engine remains the final authority on monetary limits.
- **Agent Eval**:
  ```bash
  cd server
  npm run evals:agent
  ```


