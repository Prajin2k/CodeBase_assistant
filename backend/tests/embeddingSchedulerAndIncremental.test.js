import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  getEmbeddingBudgetConfig,
  packEmbeddingBatches,
  scheduleEmbeddingRequest,
  resetSchedulerStateForTests,
  EmbeddingQuotaError,
  getEmbeddingQuotaStatus,
  getGeminiDayKey,
} from '../rag/embeddingScheduler.js';
import { generateEmbeddings } from '../rag/embeddingClient.js';

describe('Gemini Embedding Quota Scheduler & Cache Suite', () => {
  beforeEach(() => {
    resetSchedulerStateForTests();
  });

  it('uses conservative default Gemini budgets (60 RPM, 24k TPM, 850 RPD, concurrency 1, 1000ms)', () => {
    const cfg = getEmbeddingBudgetConfig();
    assert.equal(cfg.rpm, 60);
    assert.equal(cfg.tpm, 24000);
    assert.equal(cfg.rpd, 850);
    assert.equal(cfg.concurrency, 1);
    assert.equal(cfg.minIntervalMs, 1000);
  });

  it('packs embedding batches within token and count limits', () => {
    const texts = Array.from({ length: 10 }, () => 'const x = 1;\n'.repeat(120)); // ~500+ tokens each
    const batches = packEmbeddingBatches(texts, 20, 1200);
    assert.ok(batches.length >= 4, `Expected >= 4 token-bounded batches, got ${batches.length}`);
    for (const b of batches) {
      assert.ok(b.texts.length <= 20);
    }
  });

  it('caches embeddings in LRU memory and avoids duplicate API requests', async () => {
    let fetchCalls = 0;
    const mockFetch = async (_url, opts) => {
      fetchCalls++;
      const body = JSON.parse(opts.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          embeddings: body.requests.map(() => ({ values: [0.1, 0.2, 0.3, 0.4] })),
        }),
      };
    };

    const config = {
      embeddingProvider: 'gemini',
      embeddingApiKey: 'test-key',
      embeddingModel: 'gemini-embedding-001',
      embeddingDimensions: 4,
      batchSize: 20,
      requestTimeoutMs: 5000,
    };

    const first = await generateEmbeddings(['alpha code', 'beta code'], {
      taskType: 'RETRIEVAL_DOCUMENT',
      config,
      fetchImpl: mockFetch,
    });
    const second = await generateEmbeddings(['alpha code', 'beta code'], {
      taskType: 'RETRIEVAL_DOCUMENT',
      config,
      fetchImpl: mockFetch,
    });

    assert.equal(fetchCalls, 1, 'Second identical embedding call should hit LRU cache');
    assert.deepEqual(first, second);
    assert.equal(getEmbeddingQuotaStatus().cacheEntries, 2);
  });

  it('serializes concurrent scheduled requests (concurrency = 1)', async () => {
    let inFlight = 0;
    let maxInFlight = 0;

    const runTask = (id) =>
      scheduleEmbeddingRequest(
        100,
        async () => {
          inFlight++;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await new Promise((r) => setTimeout(r, 15));
          inFlight--;
          return id;
        },
        { skipWait: true }
      );

    const results = await Promise.all([runTask(1), runTask(2), runTask(3)]);
    assert.deepEqual(results, [1, 2, 3]);
    assert.equal(maxInFlight, 1);
  });

  it('enforces daily RPD budget cap with EmbeddingQuotaError', async () => {
    const prevRpd = process.env.GEMINI_EMBED_RPD;
    process.env.GEMINI_EMBED_RPD = '2';
    try {
      await scheduleEmbeddingRequest(50, async () => 'ok1', { skipWait: true });
      await scheduleEmbeddingRequest(50, async () => 'ok2', { skipWait: true });
      await assert.rejects(
        () => scheduleEmbeddingRequest(50, async () => 'ok3', { skipWait: true }),
        (err) => err instanceof EmbeddingQuotaError && err.isDailyLimit === true && err.statusCode === 429
      );
    } finally {
      if (prevRpd === undefined) delete process.env.GEMINI_EMBED_RPD;
      else process.env.GEMINI_EMBED_RPD = prevRpd;
    }
  });

  it('prioritizes interactive high-priority queries ahead of queued background indexing', async () => {
    const order = [];
    const p1 = scheduleEmbeddingRequest(50, async () => {
      await new Promise((r) => setTimeout(r, 20));
      order.push('bg1');
    }, { skipWait: true, priority: 'normal' });
    const p2 = scheduleEmbeddingRequest(50, async () => {
      order.push('bg2');
    }, { skipWait: true, priority: 'normal' });
    const pHigh = scheduleEmbeddingRequest(50, async () => {
      order.push('query_high');
    }, { skipWait: true, priority: 'high' });

    await Promise.all([p1, p2, pHigh]);
    assert.deepEqual(order, ['bg1', 'query_high', 'bg2']);
  });

  it('counts retry HTTP attempts in quota accounting and uses Pacific Time day key', async () => {
    let calls = 0;
    const mockFetch = async () => {
      calls++;
      if (calls === 1) {
        return { ok: false, status: 502, headers: { get: () => null }, text: async () => 'Bad Gateway' };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ embeddings: [{ values: [0.1, 0.2, 0.3, 0.4] }] }),
      };
    };

    const config = {
      embeddingProvider: 'gemini',
      embeddingApiKey: 'test-key',
      embeddingModel: 'gemini-embedding-001',
      embeddingDimensions: 4,
      batchSize: 20,
      requestTimeoutMs: 5000,
    };

    await generateEmbeddings(['retry quota check'], {
      taskType: 'RETRIEVAL_QUERY',
      config,
      fetchImpl: mockFetch,
    });

    const status = getEmbeddingQuotaStatus();
    assert.equal(calls, 2);
    assert.equal(status.totalRequests, 2, 'Both initial attempt and retry must be counted');
    assert.match(getGeminiDayKey(), /^\d{4}-\d{2}-\d{2}$/);
  });

  it('rejects queued requests that exceed bounded maxQueueWaitMs', async () => {
    const blocker = scheduleEmbeddingRequest(50, async () => {
      await new Promise((r) => setTimeout(r, 60));
      return 'done';
    }, { skipWait: true });

    const impatient = scheduleEmbeddingRequest(50, async () => 'never', {
      skipWait: true,
      maxQueueWaitMs: 15,
    });

    await assert.rejects(
      () => impatient,
      (err) => err instanceof EmbeddingQuotaError && err.statusCode === 504
    );
    await blocker;
  });
});
