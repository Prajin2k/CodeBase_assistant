# RepoDecode Performance Report

This document summarizes the verified performance optimizations and controlled benchmark measurements completed across commits `38e9501` and `0aa6edd`.

> **Measurement Note**: All metrics below were collected using Playwright + Chrome DevTools Protocol (CDP) under controlled conditions (`1440×900` desktop viewport, uncompressed asset sizes vs. gzip sizes explicitly noted). They represent repeatable synthetic benchmarks rather than real-user monitoring (RUM) telemetry.

---

## 1. Key Optimizations Implemented

### Frontend Bundle & Loading (`0aa6edd`, `38e9501`)
- **Route-Level Code Splitting**: Lazy-loaded `Login`, `Register`, `Dashboard`, and `Workspace` in `App.jsx` while keeping `Home` eager for fast initial paint.
- **Explicit Rollup Chunking (`vite.config.js`)**: Separated `vendor` (`react`, `react-dom`, `react-router`, `scheduler`) so `react/jsx-runtime` is never pulled into `markdown` chunks; excluded `reactflow`, `monaco`, and `markdown` from initial `<link rel="modulepreload">` tags.
- **Deferred Non-Critical Assets**: Moved `bootstrap.bundle.min.js` (`80.82 KB`) to a post-mount dynamic import and switched Google Fonts to non-blocking `media="print"` + `onload` loading.
- **LCP Paint Optimization**: Removed the `opacity: 0` fade-in animation from the above-the-fold Hero section in `Home.jsx`.

### Workspace, Chat & React Flow (`38e9501`, `0aa6edd`)
- **Removed Dead Imports**: Eliminated unused `prismjs` (+7 language packs + CSS) and duplicate `react-markdown` imports from `Workspace.jsx`.
- **Lazy Heavy Editors & Graphs**: Lazy-loaded Monaco `@monaco-editor/react`, `WorkflowDiagram`, and `ChatMessageContent` only when needed.
- **Memoized File Tree & Chat**: Memoized `buildFileTree()` with `useDeferredValue(fileSearchQuery)`, wrapped `ChatMessageContent` and `CodeBlock` in `React.memo`, and stabilized citation callbacks via `useCallback`.
- **React Flow Optimization**: Wrapped `WorkflowDiagram` in `React.memo`, enabled `onlyRenderVisibleElements` for graphs > `35` nodes, and defaulted `MiniMap` to closed above `60` nodes with an interactive `"Show MiniMap" / "Hide MiniMap"` toggle.
- **Request & Memory Safety**: Parallelized `repository` + `chat` workspace fetches, added `AbortController` cleanup and state resets on `repoId` switch, added duplicate AI submission guards, and added unsaved-changes confirmation prompts.

### Backend & Ingestion (`38e9501`)
- **Schema Index**: Added compound index `{ repository: 1, user: 1 }` on `ChatSession`.
- **Lean Queries**: Added `.lean()` to `GET /api/repositories` listing queries.
- **Bounded GitHub Ingestion**: Pre-filtered GitHub `/git/trees` blobs by `node.size <= MAX_FILE_BYTES` before downloading and bounded raw file fetches to concurrency `6`.

---

## 2. Production Landing Page Benchmarks (5-Run Medians)

Measured on `https://repodecode.vercel.app/` (`1440×900`, `1x` CPU):

| Metric | Original Baseline (Prod) | Final Optimized (Prod, 5-Run Median) | Change |
|---|---:|---:|---:|
| **Initial `index` JS (uncompressed)** | 204.46 KB | **36.0 KB** (`12.91 KB` gzip) | **-82.4%** |
| **Total Homepage JS (uncompressed)** | 693.47 KB | **306.75 KB** | **-55.8%** |
| **Homepage CSS (uncompressed)** | 359.17 KB | **350.91 KB** (`52.02 KB` gzip) | -2.3% |
| **First Contentful Paint (FCP)** | 4,684 ms | **776 ms** | **-83.4%** |
| **Largest Contentful Paint (LCP)** | 5,768 ms | **1,052 ms** | **-81.8%** |
| **Cumulative Layout Shift (CLS)** | 0.0154 | **0.0154** | — |
| **Total Blocking Time (TBT)** | 0 ms | **0 ms** | — |
| **JS Heap Used** | 3.47 MB | **2.74 MB** | **-21.0%** |

Local `vite preview` 5-run medians (`1440×900`, `1x` CPU): `FCP: 120 ms`, `LCP: 236 ms`, `CLS: 0.0154`, `TBT: 0 ms`, `JS Heap: 2.73 MB`, `Total JS: 306.73 KB`.

---

## 3. Deterministic React Flow Graph Benchmarks

Measured locally via Playwright against `WorkflowDiagram` (includes a 200 ms post-render settle window):

| Graph Size | Open & Render | Zoom In/Out | Pan Drag | MiniMap Default → Toggle | JS Heap |
|---|---:|---:|---:|---|---:|
| **10 nodes / 11 edges** | 337 ms | 70 ms | 92 ms | `true` → `false` | 24.69 MB |
| **45 nodes / 57 edges** | 320 ms | 80 ms | 90 ms | `true` → `false` | 25.67 MB |
| **120 nodes / 157 edges** | 352 ms | 75 ms | 111 ms | `false` → `true` | 28.31 MB |

> These benchmarks verify smooth rendering and interaction up to 120 nodes under test conditions; they do not imply unlimited scalability for arbitrarily large graphs.

---

## 4. External Infrastructure Latency (Measured Separately)
- **Render Free-Tier Cold Start (`/health`)**: `19,271 ms`
- **Render Warm `/health` Pings (5 runs)**: `1,498 ms` (initial TLS), `738 ms`, `739 ms`, `151 ms`, `122 ms` (reused keep-alive connection).
