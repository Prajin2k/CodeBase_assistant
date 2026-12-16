import crypto from 'crypto';
import mongoose from 'mongoose';
import EmbeddingQuota from '../models/EmbeddingQuota.js';
import { estimateTokens } from '../utils/tokenBudget.js';

export const GEMINI_PROVIDER_LIMITS = {
  rpm: 100,
  tpm: 30000,
  rpd: 1000,
};

const clampPositiveInt = (rawValue, fallback, min = 1, max = 1000000) => {
  const num = Number(rawValue);
  if (!Number.isFinite(num) || num < min) return fallback;
  return Math.min(Math.floor(num), max);
};

export const getGeminiDayKey = (date = new Date()) => {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
};

export const getEmbeddingBudgetConfig = () => ({
  rpm: clampPositiveInt(process.env.GEMINI_EMBED_RPM, 60, 1, 100),
  tpm: clampPositiveInt(process.env.GEMINI_EMBED_TPM, 24000, 100, 30000),
  rpd: clampPositiveInt(process.env.GEMINI_EMBED_RPD, 850, 1, 1000),
  concurrency: clampPositiveInt(process.env.GEMINI_EMBED_CONCURRENCY, 1, 1, 2),
  minIntervalMs: clampPositiveInt(process.env.GEMINI_EMBED_MIN_INTERVAL_MS, 1000, 0, 10000),
  maxBatchTokens: clampPositiveInt(process.env.GEMINI_EMBED_MAX_BATCH_TOKENS, 6000, 200, 24000),
  maxRetries: clampPositiveInt(process.env.GEMINI_EMBED_MAX_RETRIES, 3, 0, 5),
  cacheMaxEntries: clampPositiveInt(process.env.GEMINI_EMBED_CACHE_MAX, 500, 10, 2000),
});

export class EmbeddingQuotaError extends Error {
  constructor(message, { statusCode = 429, isDailyLimit = false, retryAfterMs = 0 } = {}) {
    super(message);
    this.name = 'EmbeddingQuotaError';
    this.statusCode = statusCode;
    this.isDailyLimit = isDailyLimit;
    this.retryAfterMs = retryAfterMs;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 2-lane priority scheduler (high = interactive query, normal = background indexing)
const highQueue = [];
const normalQueue = [];
let activeWorker = false;

const minuteWindow = []; // { ts, tokens }
let lastRequestTs = 0;
let cooldownUntil = 0;
let dailyDayKey = getGeminiDayKey();
let dailyRequestCount = 0;
let peakRpmObserved = 0;
let peakTpmObserved = 0;
let totalScheduledRequests = 0;
let cacheHitsCount = 0;

// Bounded LRU cache
const embeddingCache = new Map();

export const buildEmbeddingCacheKey = ({
  provider,
  model,
  dimensions,
  taskType,
  preprocessSig = '',
  text,
}) => {
  const textHash = crypto.createHash('sha256').update(text || '').digest('hex');
  return `${provider}:${model}:${dimensions}:${taskType}:${preprocessSig}:${textHash}`;
};

export const getCachedEmbedding = (key) => {
  if (!embeddingCache.has(key)) return null;
  const val = embeddingCache.get(key);
  embeddingCache.delete(key);
  embeddingCache.set(key, val);
  cacheHitsCount++;
  return val;
};

export const setCachedEmbedding = (key, vector) => {
  const { cacheMaxEntries } = getEmbeddingBudgetConfig();
  if (embeddingCache.has(key)) {
    embeddingCache.delete(key);
  } else {
    while (embeddingCache.size >= cacheMaxEntries) {
      const oldestKey = embeddingCache.keys().next().value;
      embeddingCache.delete(oldestKey);
    }
  }
  embeddingCache.set(key, vector);
};

export const clearEmbeddingCache = () => {
  embeddingCache.clear();
};

const resetDailyIfNeeded = () => {
  const today = getGeminiDayKey();
  if (today !== dailyDayKey) {
    dailyDayKey = today;
    dailyRequestCount = 0;
  }
};

const pruneMinuteWindow = (now = Date.now()) => {
  while (minuteWindow.length > 0 && now - minuteWindow[0].ts > 60000) {
    minuteWindow.shift();
  }
};

export const setEmbeddingCooldown = (ms) => {
  if (Number.isFinite(ms) && ms > 0) {
    cooldownUntil = Math.max(cooldownUntil, Date.now() + Math.min(ms, 60000));
  }
};

export const resetSchedulerStateForTests = () => {
  highQueue.length = 0;
  normalQueue.length = 0;
  activeWorker = false;
  minuteWindow.length = 0;
  lastRequestTs = 0;
  cooldownUntil = 0;
  dailyDayKey = getGeminiDayKey();
  dailyRequestCount = 0;
  peakRpmObserved = 0;
  peakTpmObserved = 0;
  totalScheduledRequests = 0;
  cacheHitsCount = 0;
  embeddingCache.clear();
};

export const getEmbeddingQuotaStatus = () => {
  resetDailyIfNeeded();
  pruneMinuteWindow();
  const budget = getEmbeddingBudgetConfig();
  return {
    dayKey: dailyDayKey,
    rpmUsed: minuteWindow.length,
    rpmBudget: budget.rpm,
    tpmUsed: minuteWindow.reduce((s, e) => s + e.tokens, 0),
    tpmBudget: budget.tpm,
    rpdUsed: dailyRequestCount,
    rpdBudget: budget.rpd,
    peakRpm: peakRpmObserved,
    peakTpm: peakTpmObserved,
    totalRequests: totalScheduledRequests,
    cacheHits: cacheHitsCount,
    cacheEntries: embeddingCache.size,
  };
};

const reserveDailyQuotaSlot = async (rpdBudget) => {
  resetDailyIfNeeded();
  const dayKey = dailyDayKey;

  if (mongoose.connection?.readyState === 1) {
    const doc = await EmbeddingQuota.findOneAndUpdate(
      { dayKey, count: { $lt: rpdBudget } },
      { $inc: { count: 1 } },
      { upsert: true, returnDocument: 'after' }
    ).catch((err) => {
      // Duplicate key race on initial upsert or quota reached
      if (err?.code === 11000) return null;
      throw err;
    });

    if (!doc) {
      const current = await EmbeddingQuota.findOne({ dayKey }).lean().catch(() => null);
      if (current && current.count >= rpdBudget) {
        dailyRequestCount = current.count;
        throw new EmbeddingQuotaError(
          `Daily embedding request budget reached (${rpdBudget} RPD). Falling back to keyword search.`,
          { statusCode: 429, isDailyLimit: true }
        );
      }
      // Retry once if upsert raced
      const retryDoc = await EmbeddingQuota.findOneAndUpdate(
        { dayKey, count: { $lt: rpdBudget } },
        { $inc: { count: 1 } },
        { returnDocument: 'after' }
      ).catch(() => null);
      if (!retryDoc) {
        throw new EmbeddingQuotaError(
          `Daily embedding request budget reached (${rpdBudget} RPD). Falling back to keyword search.`,
          { statusCode: 429, isDailyLimit: true }
        );
      }
      dailyRequestCount = retryDoc.count;
      return;
    }

    dailyRequestCount = doc.count;
    return;
  }

  if (dailyRequestCount >= rpdBudget) {
    throw new EmbeddingQuotaError(
      `Daily embedding request budget reached (${rpdBudget} RPD). Falling back to keyword search.`,
      { statusCode: 429, isDailyLimit: true }
    );
  }
  dailyRequestCount++;
};

export const packEmbeddingBatches = (texts, maxBatchSize = 20, maxBatchTokens = 6000) => {
  const batches = [];
  let currentBatch = [];
  let currentTokens = 0;

  for (const text of texts) {
    const t = Math.max(1, estimateTokens(text));
    if (
      currentBatch.length > 0 &&
      (currentBatch.length >= maxBatchSize || currentTokens + t > maxBatchTokens)
    ) {
      batches.push({ texts: currentBatch, estimatedTokens: currentTokens });
      currentBatch = [];
      currentTokens = 0;
    }
    currentBatch.push(text);
    currentTokens += t;
  }

  if (currentBatch.length > 0) {
    batches.push({ texts: currentBatch, estimatedTokens: currentTokens });
  }
  return batches;
};

const drainQueue = async () => {
  if (activeWorker) return;
  activeWorker = true;

  try {
    while (highQueue.length > 0 || normalQueue.length > 0) {
      const item = highQueue.length > 0 ? highQueue.shift() : normalQueue.shift();
      if (!item) continue;

      if (Date.now() - item.enqueuedAt > item.maxQueueWaitMs) {
        item.reject(
          new EmbeddingQuotaError('Embedding request timed out waiting in scheduler queue.', {
            statusCode: 504,
          })
        );
        continue;
      }

      try {
        const budget = getEmbeddingBudgetConfig();

        if (!item.skipWait) {
          const now = Date.now();
          if (cooldownUntil > now) {
            await sleep(cooldownUntil - now);
          }

          const sinceLast = Date.now() - lastRequestTs;
          if (lastRequestTs > 0 && sinceLast < budget.minIntervalMs) {
            await sleep(budget.minIntervalMs - sinceLast);
          }

          pruneMinuteWindow(Date.now());
          const tpmUsed = minuteWindow.reduce((sum, e) => sum + e.tokens, 0);
          if (
            (minuteWindow.length >= budget.rpm || tpmUsed + item.estimatedTokens > budget.tpm) &&
            minuteWindow.length > 0
          ) {
            const waitMs = Math.max(200, 60000 - (Date.now() - minuteWindow[0].ts) + 100);
            await sleep(Math.min(waitMs, 15000));
            pruneMinuteWindow(Date.now());
          }
        }

        await reserveDailyQuotaSlot(budget.rpd);

        const reqTs = Date.now();
        lastRequestTs = reqTs;
        totalScheduledRequests++;
        minuteWindow.push({ ts: reqTs, tokens: Math.max(1, item.estimatedTokens) });
        pruneMinuteWindow(reqTs);

        const curRpm = minuteWindow.length;
        const curTpm = minuteWindow.reduce((s, e) => s + e.tokens, 0);
        if (curRpm > peakRpmObserved) peakRpmObserved = curRpm;
        if (curTpm > peakTpmObserved) peakTpmObserved = curTpm;

        const result = await item.taskFn();
        item.resolve(result);
      } catch (err) {
        item.reject(err);
      }
    }
  } finally {
    activeWorker = false;
  }
};

/**
 * Schedules an embedding HTTP attempt through the 2-lane priority queue (concurrency = 1).
 * 'high' priority is used for interactive semantic queries; 'normal' for background indexing.
 */
export const scheduleEmbeddingRequest = (
  estimatedTokens,
  taskFn,
  { skipWait = false, priority = 'normal', maxQueueWaitMs } = {}
) => {
  const boundWait =
    Number.isFinite(maxQueueWaitMs) && maxQueueWaitMs > 0
      ? maxQueueWaitMs
      : priority === 'high'
        ? 25000
        : 60000;

  return new Promise((resolve, reject) => {
    const entry = {
      estimatedTokens: Math.max(1, estimatedTokens),
      taskFn,
      skipWait,
      enqueuedAt: Date.now(),
      maxQueueWaitMs: boundWait,
      resolve,
      reject,
    };

    if (priority === 'high') {
      highQueue.push(entry);
    } else {
      normalQueue.push(entry);
    }

    drainQueue();
  });
};
