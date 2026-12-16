import fetch from 'node-fetch';
import { getRagConfig } from './config.js';
import {
  buildEmbeddingCacheKey,
  EmbeddingQuotaError,
  getCachedEmbedding,
  getEmbeddingBudgetConfig,
  packEmbeddingBatches,
  scheduleEmbeddingRequest,
  setCachedEmbedding,
  setEmbeddingCooldown,
} from './embeddingScheduler.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const executeScheduledAttempt = async (
  url,
  options,
  {
    timeoutMs = 20000,
    estimatedTokens = 100,
    priority = 'normal',
    fetchImpl = fetch,
  }
) => {
  return await scheduleEmbeddingRequest(
    estimatedTokens,
    async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const response = await fetchImpl(url, {
          ...options,
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (response.ok) {
          return { ok: true, data: await response.json() };
        }

        const errorText = await response.text().catch(() => '');
        const retryAfterSec = Number(response.headers?.get?.('retry-after'));
        const backoffMs =
          Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? Math.min(retryAfterSec * 1000, 15000)
            : 0;

        if (response.status === 429 && backoffMs > 0) {
          setEmbeddingCooldown(backoffMs);
        }

        return {
          ok: false,
          status: response.status,
          statusText: response.statusText,
          errorText,
          backoffMs,
        };
      } catch (err) {
        clearTimeout(timer);
        throw err;
      }
    },
    { skipWait: fetchImpl !== fetch, priority }
  );
};

const fetchWithTimeoutAndRetry = async (
  url,
  options,
  {
    timeoutMs = 20000,
    maxRetries = 3,
    estimatedTokens = 100,
    priority = 'normal',
    fetchImpl = fetch,
  } = {}
) => {
  let lastError;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await executeScheduledAttempt(url, options, {
        timeoutMs,
        estimatedTokens,
        priority,
        fetchImpl,
      });

      if (res.ok) {
        return res.data;
      }

      const retryable = res.status === 429 || res.status >= 500;
      const backoffMs = res.backoffMs || Math.min(1000 * 2 ** attempt, 8000);
      if (res.status === 429) {
        setEmbeddingCooldown(backoffMs);
      }

      if (!retryable || attempt === maxRetries) {
        const err = new Error(
          `Embedding API error (${res.status}): ${res.errorText.slice(0, 200) || res.statusText}`
        );
        err.statusCode = res.status;
        err.retryAfterMs = backoffMs;
        throw err;
      }

      await sleep(backoffMs);
    } catch (err) {
      if (err instanceof EmbeddingQuotaError) {
        throw err;
      }
      lastError = err;
      const isAbort = err.name === 'AbortError';
      const retryable = isAbort || err.code === 'ECONNRESET' || err.code === 'ETIMEDOUT';

      if (!retryable || attempt === maxRetries) {
        throw isAbort
          ? new Error(`Embedding request timed out after ${timeoutMs}ms`)
          : err;
      }

      await sleep(Math.min(1000 * 2 ** attempt, 8000));
    }
  }

  throw lastError || new Error('Embedding request failed');
};

const validateEmbeddingVector = (vector, expectedDimensions) => {
  if (!Array.isArray(vector) || vector.length === 0) {
    throw new Error('Embedding provider returned an empty or non-array vector');
  }
  if (expectedDimensions && vector.length !== expectedDimensions) {
    throw new Error(
      `Embedding dimension mismatch: expected ${expectedDimensions}, got ${vector.length}`
    );
  }
  return vector;
};

/**
 * Generates embeddings for an array of texts using the configured cloud provider,
 * with LRU caching, token-aware batching, and centralized priority quota scheduling.
 */
export const generateEmbeddings = async (
  texts,
  {
    taskType = 'RETRIEVAL_DOCUMENT',
    config = getRagConfig(),
    fetchImpl = fetch,
  } = {}
) => {
  if (!Array.isArray(texts) || texts.length === 0) {
    return [];
  }

  if (!config.embeddingApiKey) {
    throw new Error(
      `Embedding API key is not configured for provider "${config.embeddingProvider}"`
    );
  }

  const preprocessSig = `${config.chunkSize || 1000}:${config.chunkOverlap || 150}`;
  const results = new Array(texts.length);
  const missingIndices = [];
  const missingTexts = [];

  for (let i = 0; i < texts.length; i++) {
    const key = buildEmbeddingCacheKey({
      provider: config.embeddingProvider,
      model: config.embeddingModel,
      dimensions: config.embeddingDimensions,
      taskType,
      preprocessSig,
      text: texts[i],
    });
    const cached = getCachedEmbedding(key);
    if (cached) {
      results[i] = cached;
    } else {
      missingIndices.push(i);
      missingTexts.push({ text: texts[i], key });
    }
  }

  if (missingTexts.length === 0) {
    return results;
  }

  const budget = getEmbeddingBudgetConfig();
  const priority = taskType === 'RETRIEVAL_QUERY' ? 'high' : 'normal';
  const batches = packEmbeddingBatches(
    missingTexts.map((m) => m.text),
    Math.max(1, config.batchSize || 20),
    budget.maxBatchTokens
  );

  let offset = 0;
  for (const batchObj of batches) {
    const batch = batchObj.texts;
    let batchVectors;

    if (config.embeddingProvider === 'gemini') {
      const modelPath = config.embeddingModel.startsWith('models/')
        ? config.embeddingModel
        : `models/${config.embeddingModel}`;

      const url = `https://generativelanguage.googleapis.com/v1beta/${modelPath}:batchEmbedContents`;
      const payload = {
        requests: batch.map((text) => ({
          model: modelPath,
          content: { parts: [{ text }] },
          taskType,
          outputDimensionality: config.embeddingDimensions,
        })),
      };

      const data = await fetchWithTimeoutAndRetry(
        url,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': config.embeddingApiKey,
          },
          body: JSON.stringify(payload),
        },
        {
          timeoutMs: config.requestTimeoutMs,
          maxRetries: budget.maxRetries,
          estimatedTokens: batchObj.estimatedTokens,
          priority,
          fetchImpl,
        }
      );

      const embeddings = data?.embeddings;
      if (!Array.isArray(embeddings) || embeddings.length !== batch.length) {
        throw new Error('Unexpected Gemini batchEmbedContents response shape');
      }

      batchVectors = embeddings.map((item) =>
        validateEmbeddingVector(item?.values, config.embeddingDimensions)
      );
    } else if (config.embeddingProvider === 'jina') {
      const url = 'https://api.jina.ai/v1/embeddings';
      const jinaTask = taskType === 'RETRIEVAL_QUERY' ? 'retrieval.query' : 'retrieval.passage';
      const payload = {
        model: config.embeddingModel,
        input: batch,
        task: jinaTask,
        dimensions: config.embeddingDimensions,
      };

      const data = await fetchWithTimeoutAndRetry(
        url,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.embeddingApiKey}`,
          },
          body: JSON.stringify(payload),
        },
        {
          timeoutMs: config.requestTimeoutMs,
          maxRetries: budget.maxRetries,
          estimatedTokens: batchObj.estimatedTokens,
          priority,
          fetchImpl,
        }
      );

      const items = data?.data;
      if (!Array.isArray(items) || items.length !== batch.length) {
        throw new Error('Unexpected Jina embeddings response shape');
      }

      batchVectors = items.map((item) =>
        validateEmbeddingVector(item?.embedding, config.embeddingDimensions)
      );
    } else {
      throw new Error(`Unsupported embedding provider: ${config.embeddingProvider}`);
    }

    for (let j = 0; j < batchVectors.length; j++) {
      const targetPos = offset + j;
      const origIndex = missingIndices[targetPos];
      const cacheKey = missingTexts[targetPos].key;
      results[origIndex] = batchVectors[j];
      setCachedEmbedding(cacheKey, batchVectors[j]);
    }
    offset += batch.length;
  }

  return results;
};
