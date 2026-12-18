<div align="center">
  <img src="docs/assets/repodecode-logo.svg" alt="RepoDecode Logo" width="76" height="76" />
  <h1>RepoDecode</h1>
  <p><strong>Decode. Understand. Build.</strong></p>
  <p>
    An AI-powered codebase intelligence platform for ingesting, indexing, exploring, and analyzing software repositories using cloud-native Retrieval-Augmented Generation (RAG), Monaco Editor, and interactive React Flow architecture diagrams.
  </p>

  <p>
    <a href="https://repodecode.vercel.app/"><strong>Live Demo</strong></a> ·
    <a href="docs/ARCHITECTURE.md"><strong>Architecture</strong></a> ·
    <a href="docs/API.md"><strong>API Reference</strong></a> ·
    <a href="docs/PERFORMANCE.md"><strong>Performance</strong></a> ·
    <a href="https://prajindev.vercel.app/"><strong>Portfolio</strong></a>
  </p>

  <p>
    <img src="https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 18" />
    <img src="https://img.shields.io/badge/Vite-5-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite 5" />
    <img src="https://img.shields.io/badge/Node.js-20%2B-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 20+" />
    <img src="https://img.shields.io/badge/Express-4-000000?style=flat-square&logo=express&logoColor=white" alt="Express" />
    <img src="https://img.shields.io/badge/MongoDB-Atlas-47A248?style=flat-square&logo=mongodb&logoColor=white" alt="MongoDB Atlas" />
    <img src="https://img.shields.io/badge/Embeddings-Gemini-8E75B2?style=flat-square&logo=googlegemini&logoColor=white" alt="Google Gemini Embeddings" />
    <img src="https://img.shields.io/badge/LLM-Groq-F55036?style=flat-square" alt="Groq LLM" />
  </p>
</div>

---

## Overview

**RepoDecode** helps developers and engineering teams onboard onto unfamiliar codebases faster. Instead of manually reading through dozens of directories or pasting isolated snippets into generic chatbots, RepoDecode ingests an entire repository, chunks and embeds source files into MongoDB, and pairs semantic code retrieval with an integrated code workspace.

### Problem & Solution

| Challenge | How RepoDecode Addresses It |
|---|---|
| Onboarding onto unfamiliar repositories is slow | Imports public GitHub repos, ZIP archives, or local folders into a unified workspace |
| Large directory trees are hard to navigate | Provides a searchable file tree, Monaco Editor, and heuristic architecture diagrams |
| Generic AI assistants lack repository context | Grounds answers in retrieved repository chunks with clickable file citations |
| External AI APIs enforce strict free-tier quotas | Implements quota-aware batch scheduling, LRU embedding caching, and content-hash incremental indexing |

> RepoDecode accelerates code exploration and analysis, while still serving as a companion to—rather than a replacement for—direct source code review.

---

## Core Features

- **Multi-Source Repository Ingestion**:
  - Public GitHub repository import via GitHub REST API (pre-filtered by file size with bounded concurrency).
  - ZIP archive upload (`adm-zip` + `multer`, validated against path traversal and archive bombs).
  - Local folder upload with automatic filtering of `node_modules`, `.git`, build outputs, binaries, and sensitive files (`.env`, `.pem`, `.key`).
- **Cloud-Native Node.js RAG Pipeline**:
  - Language-aware overlapping code chunking (`1,000` chars / `150` overlap) with deterministic `chunkId` and `contentHash`.
  - Quota-aware Gemini embedding scheduler (`gemini-embedding-001`, `768` dims) with LRU caching, incremental re-indexing, and resumable checkpoints.
  - Scoped cosine similarity retrieval in Node.js (or optional Atlas `$vectorSearch`), with automatic keyword-based fallback (`contextBuilder.js`) when indexing is incomplete or unavailable.
- **Interactive AI Code Workspace**:
  - Multi-tab **Monaco Editor** with syntax highlighting, wrap/font controls, in-file search, persistent file saving, and unsaved-changes navigation protection.
  - Streaming Server-Sent Events (SSE) AI chat with specialized agent modes (`Dev`, `Architect`, `Debug`, `Optimize`, `Generate`) and clickable source citations.
- **Workflow Visualization**:
  - Deterministic repository layer analysis (`Frontend`, `Backend`, `Database`, `AI / RAG Engine`) rendered via **React Flow** with zoom/pan controls and an on-demand MiniMap toggle.
- **Authentication & Isolation**:
  - JWT authentication, `bcryptjs` password hashing, strict owner-only authorization (`authorizeRepoOwner`), and route-level rate limiting.

---

## Application Previews

| Landing Page | Repository Dashboard |
|---|---|
| ![RepoDecode Landing Page](docs/screenshots/landing-page.png) | ![RepoDecode Dashboard](docs/screenshots/dashboard.png) |

| Interactive Code Workspace & AI Chat | Authentication |
|---|---|
| ![RepoDecode Workspace and AI Chat](docs/screenshots/workspace-editor.png) | ![RepoDecode Login](docs/screenshots/auth-login.png) |

<details>
<summary>Mobile Responsive View (390×844)</summary>
<br />
<p align="center">
  <img src="docs/screenshots/mobile-responsive.png" alt="RepoDecode Mobile Responsive View" width="340" />
</p>
</details>

---

## System Architecture

```mermaid
flowchart TB
    User["Developer"] -->|"HTTPS"| Vercel["Vercel CDN — React 18 + Vite SPA"]
    Vercel -->|"REST + SSE (JWT)"| Render["Render — Node.js + Express API"]

    subgraph API["Backend Services (Express)"]
        Ingest["Ingestion (GitHub / ZIP / Folder)"]
        RAG["Node.js RAG (Chunker, Scheduler, VectorStore)"]
        AI["Token-Budgeted Groq Streaming"]
        WF["Deterministic Workflow Analyzer"]
    end

    Render --> API
    API -->|"Mongoose"| Atlas[("MongoDB Atlas\nRepos, Files, VectorChunks, Chats")]
    Ingest -->|"REST + Raw"| GitHub["GitHub API"]
    RAG -->|"Embeddings"| Gemini["Google Gemini API"]
    AI -->|"Inference"| Groq["Groq Cloud LLM"]
```

For detailed **RAG indexing**, **query execution**, **workflow generation**, and **security** diagrams, see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Frontend** | React 18, Vite 5, React Router 7, Bootstrap 5, Bootstrap Icons, Monaco Editor (`@monaco-editor/react`), React Flow (`reactflow`), `react-markdown` + `remark-gfm` |
| **Backend** | Node.js (20+), Express 4, JWT (`jsonwebtoken`), `bcryptjs`, `multer`, `adm-zip`, `express-rate-limit`, `cors` |
| **Database & Retrieval** | MongoDB Atlas, Mongoose 9, Node.js cosine similarity retrieval (with optional `$vectorSearch` mode) |
| **AI & Embeddings** | Google Gemini Embeddings (`gemini-embedding-001`), Groq Cloud LLM (`openai/gpt-oss-20b`, `openai/gpt-oss-120b`), custom token-budget allocator |
| **Testing & Tooling** | Node.js built-in test runner (`node --test`), Playwright (headless Chromium), ESLint, Git & GitHub |
| **Deployment** | Vercel (Frontend), Render (Backend), MongoDB Atlas (Database) |

---

## Performance & Benchmarks

RepoDecode underwent two targeted optimization rounds (`38e9501`, `0aa6edd`) covering route-level lazy loading, explicit Rollup chunk splitting, deferred Bootstrap JS, React Flow memoization with `onlyRenderVisibleElements`, memoized chat markdown parsing, and lean backend queries.

Controlled Playwright + CDP measurements on `https://repodecode.vercel.app/` (`1440×900`, `1x` CPU, 5-run medians):

| Metric | Before | After (5-Run Median) | Improvement |
|---|---:|---:|---:|
| **Initial Entry JS (uncompressed)** | 204.46 KB | **36.0 KB** (`12.91 KB` gzip) | **-82.4%** |
| **Homepage Total JS (uncompressed)** | 693.47 KB | **306.75 KB** | **-55.8%** |
| **First Contentful Paint (FCP)** | 4,684 ms | **776 ms** | **-83.4%** |
| **Largest Contentful Paint (LCP)** | 5,768 ms | **1,052 ms** | **-81.8%** |
| **Total Blocking Time (TBT)** | 0 ms | **0 ms** | — |
| **Cumulative Layout Shift (CLS)** | 0.0154 | **0.0154** | — |
| **JS Heap Used** | 3.47 MB | **2.74 MB** | **-21.0%** |

Full benchmark tables—including 10, 45, and 120-node deterministic React Flow measurements (`320–352 ms`) and Render latency breakdowns—are documented in [docs/PERFORMANCE.md](docs/PERFORMANCE.md).

---

## Project Structure

```text
RepoDecode/
├── backend/
│   ├── config/          # MongoDB connection & startup env validation
│   ├── middleware/      # JWT protect, authorizeRepoOwner, rate limiters
│   ├── models/          # User, Repository, RepositoryFile, VectorChunk, ChatSession, EmbeddingQuota
│   ├── rag/             # Chunker, Gemini embedding client, quota scheduler, vector store, pipeline
│   ├── routes/          # /api/auth, /api/repositories, /api/chat
│   ├── services/        # Deterministic workflow, dependency, health, recommendation analyzers
│   ├── tests/           # 6 Node.js unit & security test suites (43 tests)
│   ├── utils/           # File security, GitHub client, Groq AI service, token budget, workspace manager
│   └── server.js        # Express app, CORS allowlist, health endpoints
├── frontend/
│   ├── public/          # Favicons, web manifest, og-image.png, robots.txt, sitemap.xml
│   ├── src/
│   │   ├── components/  # BrandLogo, Navbar, AuthLayout, ChatMessageContent, WorkflowDiagram
│   │   ├── config/      # API URL & fetch wrapper
│   │   ├── context/     # AuthContext (JWT session state)
│   │   ├── pages/       # Home, Login, Register, Dashboard, Workspace
│   │   ├── App.jsx      # Lazy-loaded routes & route-aware SEO metadata
│   │   └── main.jsx     # React entry point
│   ├── index.html       # SEO meta tags, Open Graph, JSON-LD SoftwareApplication schema
│   ├── vercel.json      # SPA rewrites, static exclusions & private route noindex headers
│   └── vite.config.js   # Manual chunk splitting & dev API proxy
├── docs/
│   ├── assets/          # Official SVG branding assets
│   ├── screenshots/     # Production UI screenshots
│   ├── ARCHITECTURE.md  # System, RAG, workflow & security architecture
│   ├── API.md           # Complete REST & SSE endpoint reference
│   └── PERFORMANCE.md   # Controlled benchmarks & optimization breakdown
└── package.json         # Root monorepo helper scripts
```

---

## Getting Started (Local Development)

### Prerequisites
- **Node.js** `>= 20.0.0` and **npm**
- **MongoDB Atlas** cluster (or local MongoDB instance)
- **Google Gemini API key** (for embeddings) and **Groq API key** (for LLM inference)

### Installation

```powershell
git clone https://github.com/Prajin2k/RepoDecode.git
cd RepoDecode
npm run install-all
```

### Environment Configuration

1. Create `backend/.env` based on `backend/.env.example`.
2. Create `frontend/.env` based on `frontend/.env.example` (leave `VITE_API_URL` empty to use the Vite `/api` proxy, or set `VITE_API_URL=http://localhost:5000`).

<details>
<summary>Environment Variables Reference</summary>

| Variable | Scope | Required | Description | Example |
|---|---|---|---|---|
| `PORT` | Backend | No | Express server port (default `5000`) | `5000` |
| `NODE_ENV` | Backend | No | Runtime environment | `development` |
| `MONGODB_URI` | Backend | Yes | MongoDB connection string | `mongodb+srv://<user>:<pass>@<cluster>.mongodb.net/ai_codebase_assistant` |
| `JWT_SECRET` | Backend | Yes | Secret for signing JWT tokens | `replace-with-32-char-random-secret` |
| `FRONTEND_URL` | Backend | No | Allowed frontend origin for CORS | `http://localhost:5173` |
| `GROQ_API_KEY` | Backend | Yes | Groq API key for LLM streaming | `gsk_your_groq_api_key` |
| `GROQ_MODEL` | Backend | No | Primary chat model | `openai/gpt-oss-20b` |
| `GROQ_CODE_MODEL` | Backend | No | Code-focused agent model | `openai/gpt-oss-120b` |
| `EMBEDDING_PROVIDER` | Backend | No | Embedding provider (`gemini` or `jina`) | `gemini` |
| `EMBEDDING_API_KEY` | Backend | Yes | API key for Gemini/Jina embeddings | `your-google-ai-studio-api-key` |
| `EMBEDDING_MODEL` | Backend | No | Embedding model name | `gemini-embedding-001` |
| `EMBEDDING_DIMENSIONS` | Backend | No | Vector dimensions | `768` |
| `VECTOR_SEARCH_MODE` | Backend | No | `cosine` (Node.js) or `atlas` (`$vectorSearch`) | `cosine` |
| `GITHUB_TOKEN` | Backend | No | Optional PAT to raise public GitHub rate limit (60 → 5,000 req/hr) | `ghp_optional_token` |
| `VITE_API_URL` | Frontend | Prod | Backend API base URL for production builds | `https://your-backend.onrender.com` |

</details>

### Running Locally

```powershell
# Run both backend and frontend concurrently from root
npm run dev

# Or run separately:
npm run backend-dev   # Backend API on http://localhost:5000
npm run frontend      # Vite dev server (default port 3000 in vite.config.js)
```

### Build & Test Commands

```powershell
# Backend unit & security tests (43 tests across 6 suites)
cd backend
npm test

# Frontend production build
cd ..\frontend
npm run build
```

---

## API & Documentation

- **Architecture & RAG Deep Dive**: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- **Complete API Reference**: [docs/API.md](docs/API.md)
- **Performance Benchmarks**: [docs/PERFORMANCE.md](docs/PERFORMANCE.md)

---

## Testing & Quality Assurance

| Verification Type | Scope & Result |
|---|---|
| **Backend Unit & Mocked Tests** (`npm test`) | **43/43 passed** across 6 suites (RAG chunking/retrieval, Gemini quota scheduler & LRU cache, GitHub import security, Groq token budget & retry resilience, IDOR/path-traversal/ZIP security, production config). |
| **Frontend Production Build** (`npm run build`) | **Passed** (`vite build`). |
| **Local Full-Stack E2E (Playwright)** | **Passed** (registration, logout + session clearing, protected-route redirects, login, ZIP upload, workspace, Monaco Editor, RAG `Indexing...`, AI chat, back navigation, post-workspace logout). |
| **Deterministic Graph Benchmarks** | **Completed** (10, 45, and 120-node React Flow rendering & MiniMap toggle measurements). |
| **Production Smoke Tests** | **Passed** on `https://repodecode.vercel.app/` (registration, ZIP upload, workspace, Monaco Editor, AI Generate mode, AI chat, unsaved-changes guard, repo deletion, logout). *(GitHub import, folder upload, and workflow modal were verified locally/unit-tested rather than repeated in the production smoke script.)* |

---

## Production Deployment & Known Limitations

- **Frontend**: Deployed on [Vercel](https://repodecode.vercel.app/) with automatic SPA rewrites and static asset exclusions.
- **Backend**: Deployed on Render (`https://codebase-assistant-z8jh.onrender.com/`).
- **Database & AI**: MongoDB Atlas, Google Gemini Embeddings, Groq LLM.

**Known Limitations**:
- **Render Free-Tier Cold Starts**: Requests after inactivity experience ~15–20+ second spin-up delays.
- **Provider Quotas & Indexing Caps**: Repository indexing is bounded (`100` files max per repo, `500` chunks max, `60` RPM / `850` RPD Gemini scheduler caps). Unindexed repositories fall back to keyword retrieval.
- **AI & Heuristic Outputs**: LLM explanations and deterministic workflow diagrams assist developer understanding and should be verified against source code.
- **Unsupported File Types**: Binary files, lockfiles, and archives exceeding `10 MB` (or `512 KB` per file) are excluded.

---

## Developer

Developed by **Prajin M** — Software & AI Developer *(Independent Project)*

- **Portfolio**: [https://prajindev.vercel.app/](https://prajindev.vercel.app/)
- **GitHub**: [https://github.com/Prajin2k](https://github.com/Prajin2k)
- **LinkedIn**: [https://www.linkedin.com/in/prajin2k/](https://www.linkedin.com/in/prajin2k/)
