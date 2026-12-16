# Deployment Guide — RepoDecode (₹0/month Free Tier)

This guide covers deploying **RepoDecode** (*Decode. Understand. Build.*) using free-tier cloud services:
- **Frontend:** Vercel Free Hobby
- **Backend:** Render Free Web Service (Node.js)
- **Database & Vector Storage:** MongoDB Atlas Free (M0)
- **LLM Inference:** Groq Cloud (Free Tier)
- **Embeddings:** Google Gemini Embeddings (`gemini-embedding-001`, Free Tier via Google AI Studio)

---

## 1. MongoDB Atlas Setup (Free M0)

1. Create a free **M0** cluster in [MongoDB Atlas](https://www.mongodb.com/atlas).
2. Create a database user with **Read and write to any database** permissions.
3. Under **Network Access**, allow access from Render (`0.0.0.0/0` for dynamic free-tier outbound IPs).
4. Copy the connection string and set `MONGODB_URI` (include a database name such as `ai_codebase_assistant`).
5. **Collections created automatically by Mongoose:**
   - `users`
   - `repositories` (metadata, indexing status, embedding model/dimensions)
   - `repositoryfiles` (persistent workspace files, unique index `{ repository: 1, path: 1 }`)
   - `vectorchunks` (code chunk embeddings, unique index `{ repository: 1, chunkId: 1 }`, query index `{ owner: 1, repository: 1, embeddingModel: 1, dimensions: 1 }`)
   - `chatsessions`
6. **Vector Search Mode:**
   - Default `VECTOR_SEARCH_MODE=cosine` works out-of-the-box on M0 using bounded cosine similarity in Node.js (no manual Atlas Search index required).
   - Optional: To use MongoDB Atlas `$vectorSearch`, create a Vector Search Index named `vector_index` on `vectorchunks` (`embedding` field, `768` dimensions, `cosine` similarity, filter fields `repository`, `owner`, `embeddingModel`, `dimensions`) and set `VECTOR_SEARCH_MODE=atlas`.
7. **Storage Limit:** M0 provides **512 MB** storage. Built-in per-file (512 KB), per-repo (15 MB), and max-chunk (500 chunks/repo) limits keep usage well within free-tier bounds.

---

## 2. Groq Cloud & Embedding Provider Setup

### Groq Cloud (LLM)
1. Create an API key in [Groq Console](https://console.groq.com/).
2. Verified supported models:
   - `GROQ_MODEL=openai/gpt-oss-20b` (real-time SSE chat & RAG)
   - `GROQ_CODE_MODEL=openai/gpt-oss-120b` (code generation & editing)

### Google Gemini Embeddings (Recommended Free Provider)
1. Create a free API key in [Google AI Studio](https://aistudio.google.com/).
2. Set:
   - `EMBEDDING_PROVIDER=gemini`
   - `EMBEDDING_API_KEY=<your-google-ai-studio-key>`
   - `EMBEDDING_MODEL=gemini-embedding-001`
   - `EMBEDDING_DIMENSIONS=768`
3. *Alternative:* Jina AI (`EMBEDDING_PROVIDER=jina`, `EMBEDDING_MODEL=jina-embeddings-v3`, `EMBEDDING_DIMENSIONS=768`) provides a 10M free token trial (non-commercial).

---

## 3. Render Backend Deployment (Free Web Service)

- **Service Type:** Web Service
- **Root Directory:** `backend`
- **Runtime:** Node (Node.js >= 20 LTS)
- **Instance Type:** Free (512 MB RAM)
- **Build Command:** `npm ci`
- **Start Command:** `npm start`
- **Health Check Path:** `/health` (readiness endpoint: `/health/ready`)

### Required Render Environment Variables
- `PORT` (automatically provided by Render)
- `NODE_ENV=production`
- `MONGODB_URI`
- `JWT_SECRET` (strong 32+ character random string)
- `FRONTEND_URL` (production Vercel URL: `https://repodecode.vercel.app`)
- `GROQ_API_KEY`
- `GROQ_MODEL=openai/gpt-oss-20b`
- `GROQ_CODE_MODEL=openai/gpt-oss-120b`
- `EMBEDDING_PROVIDER=gemini`
- `EMBEDDING_API_KEY`
- `EMBEDDING_MODEL=gemini-embedding-001`
- `EMBEDDING_DIMENSIONS=768`
- `RAG_CHUNK_SIZE=1000`
- `RAG_CHUNK_OVERLAP=150`
- `RAG_TOP_K=5`
- `GEMINI_EMBED_RPM=60` (provider limit: 100 RPM)
- `GEMINI_EMBED_TPM=24000` (provider limit: 30,000 TPM)
- `GEMINI_EMBED_RPD=850` (provider limit: 1,000 RPD, resets midnight PT)
- `GEMINI_EMBED_CONCURRENCY=1`
- `GEMINI_EMBED_MIN_INTERVAL_MS=1000`
- `GEMINI_EMBED_MAX_BATCH_TOKENS=6000`
- `GEMINI_EMBED_MAX_RETRIES=3`
- `GEMINI_EMBED_CACHE_MAX=500`
- `GITHUB_TOKEN` *(optional — Fine-grained PAT with **Public Repositories (read-only)** only, raises GitHub API limit from 60 to 5,000 req/hr)*

> **Note:** Render Free spins down after 15 minutes of inactivity (30–60s cold start on first request). If a background indexing job is interrupted by a restart, use the **Resume Index / Re-index** button or `POST /api/repositories/:id/reindex` to resume incrementally from the last persisted checkpoint.

---

## 4. Vercel Frontend Deployment (Free Hobby)

- **Framework Preset:** Vite
- **Root Directory:** `frontend`
- **Install Command:** `npm ci`
- **Build Command:** `npm run build`
- **Output Directory:** `dist`
- **SPA Routing:** Configured in `frontend/vercel.json` (rewrites routes to `/index.html` while preserving static `/assets/`).

### Required Vercel Environment Variables
- `VITE_API_URL=https://codebase-assistant-z8jh.onrender.com`
