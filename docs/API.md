# RepoDecode API Reference

Base URL (Local): `http://localhost:5000`  
Base URL (Production): `https://codebase-assistant-z8jh.onrender.com`

All protected routes require an `Authorization: Bearer <token>` header. Repository-scoped routes also enforce `authorizeRepoOwner` (`repository.owner === req.user._id`).

---

## Health & Status

| Method | Route | Auth | Description |
|---|---|---|---|
| `GET` | `/` | Public | Basic API running check (`AI Codebase Assistant API is running...`) |
| `GET` | `/health` | Public | Returns `{ status: "ok", uptime }` (`200`) |
| `GET` | `/health/ready` | Public | Checks MongoDB connection state (`200` `ready` or `503` `not_ready`) |

---

## Authentication (`/api/auth`)

| Method | Route | Auth | Rate Limit | Request Body | Response |
|---|---|---|---|---|---|
| `POST` | `/api/auth/register` | Public | `authLimiter` | `{ username, email, password }` | `201` `{ _id, username, email, token }` |
| `POST` | `/api/auth/login` | Public | `authLimiter` | `{ emailOrUsername, password }` | `200` `{ _id, username, email, token }` |
| `GET` | `/api/auth/me` | Private | — | — | `200` `{ _id, username, email }` |

---

## Repositories (`/api/repositories`)

| Method | Route | Auth | Rate Limit | Description & Payload |
|---|---|---|---|---|
| `GET` | `/api/repositories` | Private | — | Lists authenticated user's repositories (`.select('-files').lean()`, sorted newest first). |
| `GET` | `/api/repositories/:id` | Private (Owner) | — | Returns repository metadata and `files` array from `RepositoryFile` storage. |
| `POST` | `/api/repositories/upload` | Private | `uploadLimiter` | Ingests local folder upload: `{ name, description?, files: [{ name, path, content }] }`. Triggers background RAG indexing (`201`). |
| `POST` | `/api/repositories/import-github` | Private | `githubImportLimiter` | Imports public GitHub repo: `{ name, description?, githubUrl }`. Validates public visibility, prefilters by `MAX_FILE_BYTES`, fetches up to 50 files (concurrency 6), triggers RAG indexing (`201`). |
| `POST` | `/api/repositories/upload-zip` | Private | `uploadLimiter` | Multipart `file` (`.zip`, max 10 MB) + `{ name, description? }`. Extracts safe text files via `extractSafeZipFiles`, persists, and triggers RAG indexing (`201`). |
| `POST` | `/api/repositories/:id/reindex` | Private (Owner) | — | Runs incremental/resumable semantic RAG indexing for the repository (`{ success, status, chunkCount }`). |
| `GET` | `/api/repositories/:id/workflow` | Private (Owner) | — | Generates deterministic React Flow `{ nodes, edges }` architecture graph from repository files. |
| `DELETE` | `/api/repositories/:id` | Private (Owner) | — | Deletes `Repository`, `RepositoryFile` records, `VectorChunk` embeddings, and `ChatSession` history. |

---

## AI Chat & Workspace Files (`/api/chat`)

| Method | Route | Auth | Rate Limit | Description & Payload |
|---|---|---|---|---|
| `GET` | `/api/chat/:repoId` | Private (Owner) | — | Returns or initializes the user's `ChatSession` (`messages` array) for the repository. |
| `POST` | `/api/chat/:repoId` | Private (Owner) | `aiChatLimiter` | Streams AI response via Server-Sent Events (`text/event-stream`): `{ message, agentMode?, activeFile? }`. Uses semantic RAG (or keyword fallback) + Groq streaming (`MAX_CONCURRENT_AI_STREAMS=5`). |
| `GET` | `/api/chat/:repoId/file` | Private (Owner) | — | Reads a single workspace file (`?path=<relativePath>`). |
| `POST` | `/api/chat/:repoId/file` | Private (Owner) | — | Saves edited file content (`{ path, content }`) to persistent workspace storage and triggers incremental file re-indexing. |
