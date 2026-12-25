# AutoClaim AI - Technical Documentation

This document serves as the comprehensive technical reference for the AutoClaim AI System MVP. It covers the technical approach, system architecture, API specifications, adjudication logic, and foundational assumptions.

---

## 1. Technical Approach

The system was designed as a hybrid **Deterministic Rules + Generative AI** pipeline. 

### Why this approach?
Insurance adjudication requires absolute mathematical precision for limits, copays, and exclusions, while document extraction, clinical justification, and policy Q&A require LLM reasoning.

To balance these needs, AutoClaim AI combines:
1. **Deterministic Rules Engine (`adjudicationEngine.js`)**: Evaluates hard limits (e.g., ₹5,000 per claim, ₹2,000 consultation sub-limit, overpriced `consultation_fee > ₹3,000`), waiting periods, and explicit exclusions. It remains the final authority on monetary amounts.
2. **Guarded Gemini LLM Pipeline (`llmService.js` + `guardrails.js`)**: Rotates across fallback Gemini models on quota/rate-limit errors, validates JSON outputs with **Zod schemas** (retrying on failure, then escalating to `MANUAL_REVIEW`), masks PII, and blocks prompt injections hidden in documents.
3. **Atlas Vector Search RAG (`ragService.js`)**: Embeds the numbered policy clauses (`fullPolicyDocument.md`) using `gemini-embedding-001` into MongoDB Atlas (`policy_clause_vector_index`) and answers questions strictly from the retrieved clauses with citations.
4. **LangGraph Claims Review Agent (`claimsReviewAgent.js`)**: Investigates `MANUAL_REVIEW` claims using 3 bounded tools (`search_policy`, `get_claim_history`, `check_doctor_registration`) and pauses for human Approve/Reject decisions on the Dashboard.
5. **Observability (`observability.js`) & Evals (`server/evals/`)**: Streams OpenTelemetry spans to Langfuse (`/api/public/otel/v1/traces`), persists per-claim `llmMetrics` in MongoDB, and benchmarks accuracy, latency, and cost.

### Performance Optimization (Short-Circuiting)
To minimize latency and API costs, the system uses **Pre-Adjudication Short-Circuiting**. The Express router runs the cheap, deterministic rules engine *first*. If a claim is fundamentally invalid (e.g., missing a doctor's registration number), the system instantly aborts and rejects the claim without ever waking up the heavy LLM.

---

## 2. Architecture Diagram

The system is built as a monolithic client-server application, optimized for rapid inference and reliable rule-based processing.

```mermaid
graph TD
    %% Entities
    User((User / Agent))
    
    %% Frontend Components
    subgraph Frontend ["React Frontend (Vite)"]
        UI[Web UI]
        State[React State]
        DocUpload[Document Uploader & Demo Flows]
        Form[Claim Form]
        Chatbot[Context-Aware Policy Chatbot]
        Analytics[Recharts Analytics Engine]
    end
    
    %% Backend Components
    subgraph Backend ["Node.js / Express Backend"]
        Router[API Router]
        
        subgraph Services
            DocProc[Document Processor]
            LLM[Gemini Service + Model Fallback]
            Guard[Zod & Injection Guardrails]
            Obs[Langfuse OTLP Observability]
            RAG[Atlas Vector Search RAG]
            Agent[LangGraph Review Agent]
            Engine[Adjudication Rules Engine]
        end
        
        DB[(MongoDB Atlas + Vector Index)]
    end
    
    %% External Services
    GoogleAI{{Google Gemini API}}
    Langfuse{{Langfuse Cloud OTLP}}

    %% Flow - Document Extraction
    User -->|Uploads Document| DocUpload
    DocUpload -->|Sends File| Router
    Router --> DocProc
    DocProc -->|Image/PDF| LLM
    LLM <-->|Vision API| GoogleAI
    LLM --> Guard
    LLM --> Obs
    Obs -->|OTLP Traces| Langfuse
    Guard -->|Validated JSON| Router
    Router -->|Auto-fills| Form
    
    %% Flow - Claim Submission
    User -->|Submits| Form
    Form -->|Claim Payload| Router
    Router -->|1. Fast Rules Check| Engine
    Engine -->|Persists Claims| DB
    
    Router -->|2. Medical Necessity & Fraud| LLM
    LLM <-->|Text API| GoogleAI
    
    Router -->|3. Final Adjudication| Engine
    Engine -->|Decision JSON + Metrics| Router
    Router -->|Response JSON| UI
    UI -->|Displays Result| User

    %% Flow - Agent Review & Human-in-the-Loop
    User -->|Triggers Review| Analytics
    Analytics -->|POST /agent-review| Router
    Router --> Agent
    Agent -->|Tools| RAG
    Agent -->|History| DB
    Agent -->|Recommendation| Analytics
    User -->|Approve / Reject| Analytics

    %% Flow - Chatbot
    User -->|Asks Questions| Chatbot
    Chatbot -->|Message + Latest Claim Context| Router
    Router -->|Top-5 Clauses| RAG
    RAG <-->|"$vectorSearch (3072d)"| DB
    RAG -->|Cited Clauses| LLM
```

---

## 3. Decision Logic Flowchart

The Adjudication Engine enforces a deterministic, priority-ordered pipeline. If a rejection condition is met at any phase, the engine short-circuits and immediately returns a `REJECTED` decision.

```mermaid
flowchart TD
    Start([Receive Claim Payload]) --> FraudCheck

    %% Step 0: Priority Fraud Check
    FraudCheck{"0. Basic Fraud Patterns"}
    FraudCheck -->|High Claim Vol/Val| ManualReview([MANUAL_REVIEW])
    FraudCheck -->|Safe| EligibilityCheck

    %% Step 1: Eligibility Check
    EligibilityCheck{"1. Eligibility & Policy Status"}
    EligibilityCheck -->|No Member ID/Name| Reject1([REJECTED: MEMBER_NOT_COVERED])
    EligibilityCheck -->|Late Submission| Reject1([REJECTED: LATE_SUBMISSION])
    EligibilityCheck -->|In Waiting Period| Reject1([REJECTED: WAITING_PERIOD])
    EligibilityCheck -->|Valid| DocumentCheck

    %% Step 2: Document Check
    DocumentCheck{"2. Document Validation"}
    DocumentCheck -->|No Prescription/Bill| Reject2([REJECTED: MISSING_DOCUMENTS])
    DocumentCheck -->|No Doctor Reg No.| Reject2([REJECTED: DOCTOR_REG_INVALID])
    DocumentCheck -->|Dates Don't Match| Reject2([REJECTED: DATE_MISMATCH])
    DocumentCheck -->|Patient Name Mismatch| Reject2([REJECTED: PATIENT_MISMATCH])
    DocumentCheck -->|Valid| CoverageCheck

    %% Step 3: Coverage Verification
    CoverageCheck{"3. Coverage & Exclusions"}
    CoverageCheck -->|Condition in Exclusions| Reject3([REJECTED: EXCLUDED_CONDITION])
    CoverageCheck -->|Alternative Med Not Allowed| Reject3([REJECTED: SERVICE_NOT_COVERED])
    CoverageCheck -->|Valid| LimitCheck

    %% Step 4: Limit Validation
    LimitCheck{"4. Financial Limits"}
    LimitCheck -->|Exceeds Annual Limit| Reject4([REJECTED: ANNUAL_LIMIT_EXCEEDED])
    LimitCheck -->|Exceeds Per-Claim Limit| Reject4([REJECTED: PER_CLAIM_EXCEEDED])
    LimitCheck -->|Exceeds Category Sub-Limit| Reject4([REJECTED: SUB_LIMIT_EXCEEDED])
    LimitCheck -->|Below Min ₹500 Amount| Reject4([REJECTED: BELOW_MIN_AMOUNT])
    LimitCheck -->|Valid| PartialCheck

    %% Partial Approval Check
    PartialCheck{"Contains Excluded Items?"}
    PartialCheck -->|Yes| SetPartial[Deduct items, Flag as PARTIAL]
    PartialCheck -->|No| KeepApproved[Keep as APPROVED]

    %% Final LLM Step
    SetPartial --> LLMCheck
    KeepApproved --> LLMCheck

    LLMCheck{"5. Medical Necessity (LLM)"}
    LLMCheck -->|Not Justified| Reject5([REJECTED: NOT_MEDICALLY_NECESSARY])
    LLMCheck -->|Justified| FinalCalculation

    FinalCalculation[6. Calculate Network Discounts] --> Output([Final Decision Output])
```

---

## 4. API Documentation

### Base URL
`http://localhost:5000/api`

### 1. Extract Document Data (`POST /claims/extract`)
Extracts structured information from raw uploaded files using Gemini Vision.
- **Payload**: `multipart/form-data` containing `files` array.
- **Response**: JSON object with pre-filled form fields.

### 2. Submit Claim for Adjudication (`POST /claims`)
Evaluates a normalized claim payload against the policy rules and LLM checks.
- **Payload**: JSON object containing member, hospital, and billing details.
- **Response**: Final `decision` (APPROVED/REJECTED/PARTIAL/MANUAL_REVIEW), `approvedAmount`, `rejectionReasons`, and `notes`.

### 3. Run Pre-Configured Test Case (`POST /claims/test/:caseId`)
Executes the engine against one of the pre-configured mock scenarios.
- **Path Param**: `caseId` (e.g., TC001)
- **Response**: Comparison between `expectedResult` and `actualResult`.

### 4. Policy Chatbot (`POST /policy/chat`)
Engages in a natural-language conversation about policy details using MongoDB Atlas Vector Search RAG.
- **Payload**: JSON object containing `message`, `history` (last 6 messages), and an optional `claimContext` object.
- **Response**: Grounded reply with `[Clause X.Y]` citations, `citations` metadata array, and `retrievalBackend` (`atlas_vector_search` or `cosine_fallback`).

### 5. Claims List & Detail (`GET /claims`, `GET /claims/:id`)
Fetches paginated claims (with optional `?status=` filter) or a single claim including `traceId`, `llmMetrics`, `agentReview`, and `humanReview`.

### 6. LangGraph Agent & Human Review (`POST /claims/:id/agent-review`, `POST /claims/:id/human-review`)
- `POST /claims/:id/agent-review`: Runs the LangGraph workflow (`gather_evidence` → `recommend`, max 5 tool calls) on a flagged claim and stores `agentReview`.
- `POST /claims/:id/human-review`: Records the human reviewer's final `APPROVED` or `REJECTED` decision (`reviewedBy`, `reviewedAt`, `notes`) while enforcing rule-engine monetary caps.

### 7. Policy & Health (`GET /policy`, `GET /policy/coverage`, `GET /policy/exclusions`, `GET /health`, `GET /test-cases`)
Returns policy terms, coverage limits, exclusions, server/DB/LLM health status (used by the frontend startup connection screen), and pre-configured test cases.

---

## 5. List of Assumptions

1. **Member Records & React Form**: Member profile inputs (`memberId`, `memberName`, `memberJoinDate`) come from the submitted payload/form, while prior claim history and duplicates are queried from MongoDB `Claim` records.
2. **Mock Doctor Registry**: `check_doctor_registration` in `claimsReviewAgent.js` validates registration numbers against standard/AYUSH regex patterns and a mock state medical council registry for demonstration.
3. **Date Parsing**: Treatment and bill dates are expected in ISO / `YYYY-MM-DD` format.
4. **Deterministic Limits Override Contextual Decisions**: Hard mathematical limits cannot be exceeded; even when a human or LLM recommends approval, the rule engine enforces per-claim and category sub-limits.
