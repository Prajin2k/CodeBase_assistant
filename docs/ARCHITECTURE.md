# RepoDecode Architecture

RepoDecode is a full-stack AI codebase intelligence platform that combines repository ingestion, cloud-native Retrieval-Augmented Generation (RAG), interactive code editing, and deterministic architecture visualization.

---

## 1. System Architecture

```mermaid
flowchart TB
    User["Developer / End User"] -->|"HTTPS"| Vercel["Vercel CDN — React 18 + Vite SPA"]

    subgraph Frontend["Frontend (React + Vite)"]
        Router["Lazy Routes (Login, Register, Dashboard, Workspace)"]
        Explorer["Memoized File Explorer"]
        Monaco["Monaco Editor (Lazy)"]
        RFlow["React Flow WorkflowDiagram (Lazy)"]
    end

    Vercel --> Frontend
    Frontend -->|"REST + SSE (Bearer JWT)"| Render["Render — Node.js + Express API"]

    subgraph Backend["Backend Services"]
        Auth["JWT Auth + Rate Limiter + Owner Guard"]
        Ingest["Ingestion (GitHub / ZIP / Folder) + FileSecurity"]
        RAG["Node.js RAG Pipeline (Chunker, Scheduler, VectorStore)"]
        Workflow["Workflow Service (Deterministic Analyzer)"]
        AI["AI Orchestration (TokenBudget + Groq Streaming)"]
    end

    Render --> Backend
    Backend -->|"Mongoose ODM"| Atlas[("MongoDB Atlas\nUsers, Repositories, Files,\nVectorChunks, ChatSessions, Quotas")]
    Ingest -->|"GitHub REST + Raw API"| GitHub["GitHub API"]
    RAG -->|"Batch & Query Embeddings"| Gemini["Google Gemini Embeddings API"]
    AI -->|"Streaming Chat Inference"| Groq["Groq Cloud LLM API"]
```

---

## 2. Cloud-Native Node.js RAG Architecture

RepoDecode implements its RAG pipeline directly in Node.js (`backend/rag/`) backed by MongoDB Atlas, avoiding separate Python/ChromaDB runtime dependencies in production.

### Repository Indexing Pipeline

1. **Ingestion & Validation**: Files from GitHub, ZIP archives, or local folder uploads are validated by `fileSecurity.js` (path traversal checks, binary detection, sensitive file/extension filtering, and size caps).
2. **Persistence**: Validated files are stored in `RepositoryFile` documents; repository metadata is stored in `Repository`.
3. **Language-Aware Chunking**: `chunker.js` splits source files into overlapping chunks (default `1000` chars, `150` overlap, capped at `500` chunks per repository) with deterministic `chunkId` and `contentHash`.
4. **Incremental Content-Hash Diffing**: `getExistingChunkHashes()` queries existing `VectorChunk` hashes so unchanged chunks are skipped during re-indexing.
5. **Quota-Aware Batch Embedding**: `embeddingScheduler.js` enforces conservative free-tier budgets (`60` RPM, `24,000` TPM, `850` RPD, concurrency `1`) with an in-memory LRU cache (`500` entries) and priority queuing (interactive queries ahead of background indexing).
6. **Checkpointed Persistence**: Embeddings (`gemini-embedding-001`, `768` dimensions) are upserted in batches via `VectorChunk.bulkWrite` and stale chunks are pruned.

```mermaid
flowchart LR
    Files["Validated Source Files"] --> Chunker["chunker.js\n(Overlap + Content Hash)"]
    Chunker --> Diff["getExistingChunkHashes()\nSkip Unchanged Chunks"]
    Diff --> Scheduler["embeddingScheduler.js\n(RPM/TPM/RPD + LRU Cache)"]
    Scheduler --> Gemini["Gemini Embeddings\n(gemini-embedding-001)"]
    Gemini --> Store["MongoDB VectorChunk\n(bulkWrite Upsert)"]
    Store --> Status["Repository Status\n(indexed / failed / chunkCount)"]
```

### Query Execution & Retrieval Pipeline

1. **Authorization & Rate Limiting**: `protect`, `aiChatLimiter`, and `authorizeRepoOwner` verify JWT identity and repository ownership.
2. **Query Embedding**: User questions generate a `RETRIEVAL_QUERY` embedding at high priority.
3. **Similarity Search**:
   - **Default (`VECTOR_SEARCH_MODE=cosine`)**: Bounded Node.js cosine similarity across up to `2,000` `VectorChunk` records scoped by `{ owner, repository, embeddingModel, dimensions }` (compatible with MongoDB Atlas Free M0 without manual Atlas vector index setup).
   - **Optional (`VECTOR_SEARCH_MODE=atlas`)**: Executes MongoDB `$vectorSearch` aggregation when configured.
4. **Keyword Fallback**: If the embedding key is missing, indexing is incomplete, or no vectors exist, `retrieveRelevantContext()` falls back to `contextBuilder.js` keyword relevance scoring and labels the retrieval mode transparently in the response.
5. **Token-Budgeted LLM Streaming**: `tokenBudget.js` allocates context and history budgets within model TPM limits, wraps retrieved snippets as untrusted data blocks, and streams responses via Groq (`openai/gpt-oss-20b` for chat, `openai/gpt-oss-120b` for code-heavy modes).

```mermaid
sequenceDiagram
    participant U as Developer
    participant API as Express /api/chat/:repoId
    participant RAG as RAG Pipeline
    participant DB as MongoDB VectorChunk
    participant LLM as Groq LLM

    U->>API: POST question + agentMode
    API->>RAG: retrieveRelevantContext(repo, files, query)
    alt Semantic Vectors Available
        RAG->>DB: similaritySearch (cosine / atlas)
        DB-->>RAG: Top-K relevant chunks
    else Unindexed / Provider Unavailable
        RAG->>RAG: contextBuilder.js keyword fallback
    end
    RAG-->>API: Budgeted context + file citations
    API->>LLM: Stream budgeted prompt + history
    LLM-->>U: SSE token stream + citations
```

---

## 3. Workflow Visualization Architecture

`backend/services/workflowService.js` performs deterministic static categorization of repository file paths into architectural layers (`Frontend`, `Backend`, `Database`, `AI / RAG Engine`) alongside sampled file nodes and dependency edges.

```mermaid
flowchart LR
    RepoFiles["Repository Files"] --> Analyzer["workflowService.js\nDeterministic Layer Categorization"]
    Analyzer --> Graph["Nodes & Edges JSON"]
    Graph --> LazyModal["Workspace Lazy Modal\n(React.lazy WorkflowDiagram)"]
    LazyModal --> RFlow["React Flow\n(Memoized + onlyRenderVisibleElements > 35)"]
```

- **Optimization**: `WorkflowDiagram.jsx` is lazy-loaded only when the workflow modal is opened, wrapped in `React.memo`, enables `onlyRenderVisibleElements` for graphs exceeding `35` nodes, and defaults `MiniMap` to closed above `60` nodes with an on-demand toggle.
- **Scope Note**: Generated workflow diagrams are heuristic structural overviews derived from file paths and do not guarantee complete runtime execution fidelity.

---

## 4. Security Architecture

- **Authentication**: Password hashing via `bcryptjs` and stateless JWT Bearer tokens (`30d` expiration, signed with `JWT_SECRET`).
- **Authorization (IDOR Prevention)**: `authorizeRepoOwner` validates MongoDB `ObjectId` format and enforces `repository.owner === req.user._id` on all repository, file, workflow, and chat endpoints.
- **Upload & Archive Hardening (`fileSecurity.js`)**: Enforces `10 MB` max ZIP size, `25 MB` max uncompressed size, `512 KB` max per-file size, `1,000` max archive entries, `100` max files per repository, path traversal rejection (`..`, absolute paths, drive letters, null bytes), binary filtering, and exclusion of dependency/secret directories (`node_modules`, `.git`, `.env`, `.pem`, `.key`).
- **GitHub API Protection (`githubClient.js`)**: Blocks non-public repositories, restricts `GITHUB_TOKEN` strictly to `api.github.com` origins, blocks untrusted redirects, and normalizes rate-limit `403` responses.
- **Network & Abuse Controls**: Explicit CORS allowlist (`FRONTEND_URL`, `ALLOWED_ORIGINS`, local dev origins), `trust proxy` support, route-specific `express-rate-limit` limiters (`auth`, `aiChat`, `upload`, `githubImport`), and production error sanitization (no stack traces or secrets leaked).
