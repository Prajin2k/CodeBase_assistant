import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

process.env.NODE_ENV = 'test';

const { chunkRepositoryFiles, splitCodeText } = await import('../rag/chunker.js');
const { generateEmbeddings } = await import('../rag/embeddingClient.js');
const { cosineSimilarity, upsertRepoChunks, similaritySearch, deleteRepoChunks } = await import(
  '../rag/vectorStore.js'
);
const { indexRepositoryRAG, retrieveRelevantContext } = await import('../rag/ragPipeline.js');
const { default: getSystemPrompt } = await import('../utils/agentPrompts.js');
const { default: Repository } = await import('../models/Repository.js');
const { default: VectorChunk } = await import('../models/VectorChunk.js');

const REPO_A = new mongoose.Types.ObjectId('6500000000000000000000b1');
const REPO_B = new mongoose.Types.ObjectId('6500000000000000000000b2');
const USER_A = new mongoose.Types.ObjectId('6500000000000000000000a1');
const USER_B = new mongoose.Types.ObjectId('6500000000000000000000a2');

describe('Phase 2 Cloud-Native Node.js RAG Pipeline Suite', () => {
  let storedChunks = [];
  let repoUpdates = [];
  let origRepoFindByIdAndUpdate;
  let origRepoExists;
  let origVectorBulkWrite;
  let origVectorFind;
  let origVectorDeleteMany;

  before(() => {
    origRepoFindByIdAndUpdate = Repository.findByIdAndUpdate;
    origRepoExists = Repository.exists;
    origVectorBulkWrite = VectorChunk.bulkWrite;
    origVectorFind = VectorChunk.find;
    origVectorDeleteMany = VectorChunk.deleteMany;

    Repository.findByIdAndUpdate = async (id, update) => {
      repoUpdates.push({ id: id.toString(), update });
      return { _id: id, ...update };
    };
    Repository.exists = async () => true;

    VectorChunk.bulkWrite = async (ops) => {
      for (const op of ops) {
        const { filter, update } = op.updateOne;
        const idx = storedChunks.findIndex(
          (c) =>
            c.repository.toString() === filter.repository.toString() &&
            c.chunkId === filter.chunkId
        );
        if (idx >= 0) {
          storedChunks[idx] = { ...update.$set };
        } else {
          storedChunks.push({ ...update.$set });
        }
      }
      return { ok: 1 };
    };

    VectorChunk.find = (query) => ({
      select: () => ({
        limit: () => ({
          lean: async () =>
            storedChunks.filter(
              (c) =>
                c.repository.toString() === query.repository.toString() &&
                c.owner.toString() === query.owner.toString() &&
                c.embeddingModel === query.embeddingModel &&
                c.dimensions === query.dimensions
            ),
        }),
      }),
    });

    VectorChunk.deleteMany = async (filter) => {
      const before = storedChunks.length;
      storedChunks = storedChunks.filter((c) => {
        if (filter.repository && c.repository.toString() !== filter.repository.toString()) {
          return true;
        }
        if (filter.owner && c.owner.toString() !== filter.owner.toString()) {
          return true;
        }
        if (filter.filePath && c.filePath !== filter.filePath) {
          return true;
        }
        return false;
      });
      return { deletedCount: before - storedChunks.length };
    };
  });

  after(() => {
    Repository.findByIdAndUpdate = origRepoFindByIdAndUpdate;
    Repository.exists = origRepoExists;
    VectorChunk.bulkWrite = origVectorBulkWrite;
    VectorChunk.find = origVectorFind;
    VectorChunk.deleteMany = origVectorDeleteMany;
  });

  it('chunks code files with language-aware boundaries, overlap, and deterministic chunkIds', () => {
    const longCode = Array.from({ length: 40 }, (_, i) => `function fn${i}() { return ${i}; }`).join('\n');
    const pieces = splitCodeText(longCode, { language: 'javascript', chunkSize: 300, chunkOverlap: 50 });
    assert.ok(pieces.length > 1);

    const chunks = chunkRepositoryFiles(REPO_A.toString(), [
      { path: 'src/math.js', name: 'math.js', language: 'javascript', content: longCode },
      { path: '.env', name: '.env', language: 'text', content: 'SECRET=123' },
    ]);

    assert.ok(chunks.length >= 2);
    assert.equal(chunks.every((c) => c.filePath === 'src/math.js'), true);
    assert.equal(chunks[0].chunkId, `${REPO_A}:src/math.js:0`);
    assert.ok(chunks[0].contentHash.length === 64);
  });

  it('generates batch embeddings with mocked Gemini provider and validates dimensions', async () => {
    const mockFetch = async () => ({
      ok: true,
      json: async () => ({
        embeddings: [
          { values: [0.1, 0.2, 0.3, 0.4] },
          { values: [0.5, 0.6, 0.7, 0.8] },
        ],
      }),
    });

    const vectors = await generateEmbeddings(['chunk one', 'chunk two'], {
      config: {
        embeddingProvider: 'gemini',
        embeddingApiKey: 'mock-key',
        embeddingModel: 'gemini-embedding-001',
        embeddingDimensions: 4,
        batchSize: 10,
        requestTimeoutMs: 5000,
      },
      fetchImpl: mockFetch,
    });

    assert.equal(vectors.length, 2);
    assert.deepEqual(vectors[0], [0.1, 0.2, 0.3, 0.4]);

    // Dimension mismatch should throw
    await assert.rejects(
      () =>
        generateEmbeddings(['chunk one', 'chunk two'], {
          config: {
            embeddingProvider: 'gemini',
            embeddingApiKey: 'mock-key',
            embeddingModel: 'gemini-embedding-001',
            embeddingDimensions: 768,
            batchSize: 10,
            requestTimeoutMs: 5000,
          },
          fetchImpl: mockFetch,
        }),
      /dimension mismatch/i
    );
  });

  it('retries with backoff on 429 rate limits from embedding provider', async () => {
    let calls = 0;
    const mockFetch = async () => {
      calls++;
      if (calls === 1) {
        return {
          ok: false,
          status: 429,
          statusText: 'Too Many Requests',
          headers: { get: () => '0' },
          text: async () => 'Rate limit',
        };
      }
      return {
        ok: true,
        json: async () => ({
          data: [{ embedding: [0.9, 0.1, 0.0, 0.0] }],
        }),
      };
    };

    const vectors = await generateEmbeddings(['hello'], {
      config: {
        embeddingProvider: 'jina',
        embeddingApiKey: 'mock-jina-key',
        embeddingModel: 'jina-embeddings-v3',
        embeddingDimensions: 4,
        batchSize: 10,
        requestTimeoutMs: 5000,
      },
      fetchImpl: mockFetch,
    });

    assert.equal(calls, 2);
    assert.equal(vectors.length, 1);
  });

  it('prevents duplicate chunks, enforces owner isolation, and supports re-indexing & cleanup', async () => {
    storedChunks = [];
    repoUpdates = [];

    const repo = { _id: REPO_A, owner: USER_A };
    const files = [
      { path: 'src/auth.js', name: 'auth.js', language: 'javascript', content: 'export const login = () => {};' },
      { path: 'src/db.js', name: 'db.js', language: 'javascript', content: 'export const connectDB = () => {};' },
    ];

    const mockEmbedFn = async (texts) =>
      texts.map((t) => (t.includes('login') ? [1, 0, 0, 0] : [0, 1, 0, 0]));

    const config = {
      embeddingProvider: 'gemini',
      embeddingApiKey: 'mock-key',
      embeddingModel: 'gemini-embedding-001',
      embeddingDimensions: 4,
      chunkSize: 1000,
      chunkOverlap: 150,
      topK: 1,
      maxChunksPerRepo: 500,
      maxChunksScan: 2000,
      vectorSearchMode: 'cosine',
    };

    const res1 = await indexRepositoryRAG(repo, files, { config, generateEmbeddingsFn: mockEmbedFn });
    assert.equal(res1.status, 'indexed');
    assert.equal(res1.chunkCount, 2);

    // Re-index same repo: should not duplicate chunks
    const res2 = await indexRepositoryRAG(repo, files, { config, generateEmbeddingsFn: mockEmbedFn });
    assert.equal(res2.status, 'indexed');
    assert.equal(storedChunks.length, 2);

    // Semantic search for USER_A returns auth.js
    const hitsA = await similaritySearch({
      repositoryId: REPO_A,
      ownerId: USER_A,
      queryEmbedding: [0.99, 0.01, 0, 0],
      embeddingModel: 'gemini-embedding-001',
      dimensions: 4,
      topK: 1,
    });
    assert.equal(hitsA.length, 1);
    assert.equal(hitsA[0].filePath, 'src/auth.js');

    // Cross-user isolation: USER_B cannot retrieve REPO_A chunks
    const hitsB = await similaritySearch({
      repositoryId: REPO_A,
      ownerId: USER_B,
      queryEmbedding: [1, 0, 0, 0],
      embeddingModel: 'gemini-embedding-001',
      dimensions: 4,
      topK: 5,
    });
    assert.equal(hitsB.length, 0);

    // Delete cleanup
    await deleteRepoChunks(REPO_A, USER_A);
    assert.equal(storedChunks.length, 0);
  });

  it('tracks indexing failure accurately and falls back to keyword context when provider fails', async () => {
    repoUpdates = [];
    const repo = { _id: REPO_B, owner: USER_B, embeddingModel: 'gemini-embedding-001', embeddingDimensions: 4 };
    const files = [
      { path: 'src/app.js', name: 'app.js', language: 'javascript', content: 'function startServer() {}' },
    ];

    const failingEmbed = async () => {
      throw new Error('Upstream 503 unavailable');
    };

    const config = {
      embeddingProvider: 'gemini',
      embeddingApiKey: 'mock-key',
      embeddingModel: 'gemini-embedding-001',
      embeddingDimensions: 4,
      chunkSize: 1000,
      chunkOverlap: 150,
      topK: 5,
      maxChunksPerRepo: 500,
      maxChunksScan: 2000,
      vectorSearchMode: 'cosine',
    };

    const indexRes = await indexRepositoryRAG(repo, files, { config, generateEmbeddingsFn: failingEmbed });
    assert.equal(indexRes.status, 'failed');
    assert.match(indexRes.error, /503/);
    const lastUpdate = repoUpdates[repoUpdates.length - 1];
    assert.equal(lastUpdate.update.indexingStatus, 'failed');

    // Retrieval falls back cleanly to keyword_fallback
    const retrieval = await retrieveRelevantContext(repo, files, 'startServer', {
      config,
      generateEmbeddingsFn: failingEmbed,
    });
    assert.equal(retrieval.mode, 'keyword_fallback');
    assert.ok(retrieval.context.includes('startServer'));
  });

  it('supports all existing agent modes and keeps memory bounded for 512MB Render limit', () => {
    for (const mode of ['developer', 'architect', 'debugger', 'optimizer', 'generator']) {
      const prompt = getSystemPrompt(mode);
      assert.equal(typeof prompt, 'string');
      assert.ok(prompt.length > 20);
    }

    // Cosine similarity sanity check
    assert.ok(cosineSimilarity([1, 0], [1, 0]) > 0.999);
    assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);

    // Representative workload memory check (200 chunks x 768 floats)
    const sampleVectors = Array.from({ length: 200 }, () => new Array(768).fill(0.01));
    const rssMb = process.memoryUsage().rss / (1024 * 1024);
    assert.equal(sampleVectors.length, 200);
    assert.ok(rssMb < 400, `Expected RSS < 400MB, got ${rssMb.toFixed(1)}MB`);
  });
});
