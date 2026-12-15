import fetch from 'node-fetch';
import { getRagConfig } from './config.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const fetchWithTimeoutAndRetry = async (
  url,
  options,
  { timeoutMs = 20000, maxRetries = 3, fetchImpl = fetch } = {}
) => {
  let lastError;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchImpl(url, {
        ...options,
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (response.ok) {
        return await response.json();
      }

      const errorText = await response.text().catch(() => '');
      const retryable = response.status === 429 || response.status >= 500;

      if (!retryable || attempt === maxRetries) {
        const err = new Error(
          `Embedding API error (${response.status}): ${errorText.slice(0, 200) || response.statusText}`
        );
        err.statusCode = response.status;
        throw err;
      }

      const retryAfterSec = Number(response.headers?.get?.('retry-after'));
      const backoffMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? retryAfterSec * 1000
        : Math.min(1000 * 2 ** attempt, 8000);
      await sleep(backoffMs);
    } catch (err) {
      clearTimeout(timer);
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
 * Generates embeddings for an array of texts using the configured cloud provider.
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

  const allVectors = [];
  const batchSize = Math.max(1, config.batchSize || 20);

  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);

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
        { timeoutMs: config.requestTimeoutMs, fetchImpl }
      );

      const embeddings = data?.embeddings;
      if (!Array.isArray(embeddings) || embeddings.length !== batch.length) {
        throw new Error('Unexpected Gemini batchEmbedContents response shape');
      }

      for (const item of embeddings) {
        allVectors.push(validateEmbeddingVector(item?.values, config.embeddingDimensions));
      }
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
        { timeoutMs: config.requestTimeoutMs, fetchImpl }
      );

      const items = data?.data;
      if (!Array.isArray(items) || items.length !== batch.length) {
        throw new Error('Unexpected Jina embeddings response shape');
      }

      for (const item of items) {
        allVectors.push(validateEmbeddingVector(item?.embedding, config.embeddingDimensions));
      }
    } else {
      throw new Error(`Unsupported embedding provider: ${config.embeddingProvider}`);
    }
  }

  return allVectors;
};
