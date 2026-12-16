import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  estimateTokens,
  estimateMessagesTokens,
  allocateRequestBudget,
  trimHistoryToBudget,
  truncateToTokens,
} from '../utils/tokenBudget.js';
import buildRepositoryContext from '../utils/contextBuilder.js';
import { buildBudgetedMessages, streamGroq, GroqServiceError } from '../utils/aiService.js';

describe('Phase 1 Token Budget & Groq Resilience Suite', () => {
  it('estimates code-heavy text conservatively compared to naive chars/4', () => {
    const code = 'const fn = (a, b) => { return a?.items?.map((x) => x.id ?? 0); };\n'.repeat(20);
    const est = estimateTokens(code);
    assert.ok(est >= Math.ceil(code.length / 3.5), `Expected conservative estimate >= ${Math.ceil(code.length / 3.5)}, got ${est}`);
  });

  it('allocates bounded budgets within 8000 TPM model ceiling', () => {
    const budget = allocateRequestBudget({
      model: 'openai/gpt-oss-20b',
      systemPrompt: 'You are a senior engineer.',
      userMessage: 'What can I optimize in this project?',
    });
    assert.ok(budget.effectiveCeiling < 8000);
    assert.ok(budget.contextBudget <= 3600 && budget.contextBudget >= 1000);
    assert.ok(budget.reservedOutputTokens >= 600 && budget.reservedOutputTokens <= 1400);
  });

  it('bounds keyword fallback context even on large multi-file repositories', () => {
    const bigFiles = Array.from({ length: 15 }, (_, idx) => ({
      path: `src/services/service_${idx}.js`,
      name: `service_${idx}.js`,
      language: 'javascript',
      content: `export async function queryDb_${idx}() {\n  return await db.find({ idx: ${idx} });\n}\n`.repeat(120),
    }));
    const result = buildRepositoryContext({ files: bigFiles }, 'What can I optimize in database queries?', {
      maxContextTokens: 2200,
    });
    assert.ok(result.estimatedTokens <= 2200, `Context exceeded budget: ${result.estimatedTokens}`);
    assert.ok(result.citations.length >= 2 && result.citations.length <= 8);
  });

  it('trims long conversation history from oldest and strips old retrieval banners', () => {
    const history = [
      { sender: 'user', text: 'First old question '.repeat(30) },
      {
        sender: 'assistant',
        text: '### 🔎 Context-Aware Retrieval (Keyword Fallback)\nRetrieved context from: `a.js`, `b.js`\n\nOld answer '.repeat(15),
      },
      { sender: 'user', text: 'Recent question about auth.js' },
      { sender: 'assistant', text: 'Recent answer about auth.js' },
    ];
    const trimmed = trimHistoryToBudget(history, 220);
    assert.ok(trimmed.length >= 2);
    assert.equal(trimmed[trimmed.length - 1].content, 'Recent answer about auth.js');
    assert.ok(estimateMessagesTokens(trimmed) <= 230);
  });

  it('truncates oversized context cleanly in buildBudgetedMessages', () => {
    const hugeContext = 'const x = 1;\n'.repeat(5000);
    const built = buildBudgetedMessages({
      message: 'Optimize this',
      context: hugeContext,
      agentMode: 'optimizer',
      model: 'openai/gpt-oss-20b',
    });
    assert.ok(built.estimatedInputTokens + built.maxTokens <= 7600, `Request too large: ${built.estimatedInputTokens}`);
  });

  it('retries Groq 413 with reduced context and succeeds on smaller retry', async () => {
    process.env.GROQ_API_KEY = process.env.GROQ_API_KEY || 'test-key';
    let calls = 0;
    const lengths = [];
    const mockFetch = async (_url, opts) => {
      calls++;
      const body = JSON.parse(opts.body);
      lengths.push(JSON.stringify(body.messages).length);
      if (calls === 1) {
        return {
          ok: false,
          status: 413,
          headers: new Map(),
          text: async () => JSON.stringify({ error: { message: 'org_secret_id TPM limit exceeded' } }),
        };
      }
      const encoder = new TextEncoder();
      const stream = (async function* () {
        yield encoder.encode('data: {"choices":[{"delta":{"content":"Optimized!"}}]}\n\n');
        yield encoder.encode('data: [DONE]\n\n');
      })();
      return { ok: true, status: 200, body: stream };
    };

    const output = await streamGroq({
      message: 'What can I optimize?',
      context: 'function slowLoop() { for (let i = 0; i < 1000; i++) {} }\n'.repeat(120),
      agentMode: 'optimizer',
      fetchImpl: mockFetch,
    });

    assert.equal(calls, 2);
    assert.ok(lengths[1] < lengths[0], 'Retry did not shrink payload');
    assert.equal(output, 'Optimized!');
  });

  it('retries Groq 429 respecting Retry-After and sanitizes exhausted errors', async () => {
    process.env.GROQ_API_KEY = process.env.GROQ_API_KEY || 'test-key';
    let calls = 0;
    const mockFetch = async () => {
      calls++;
      return {
        ok: false,
        status: 429,
        headers: { get: (k) => (k === 'retry-after' ? '0.05' : null) },
        text: async () => '{"error":{"message":"org_12345 raw secret detail"}}',
      };
    };

    await assert.rejects(
      () =>
        streamGroq({
          message: 'Test rate limit',
          context: 'const a = 1;',
          fetchImpl: mockFetch,
        }),
      (err) => {
        assert.ok(err instanceof GroqServiceError);
        assert.equal(err.statusCode, 429);
        assert.ok(!err.userMessage.includes('org_12345'), 'Leaked raw provider org id');
        return true;
      }
    );
    assert.equal(calls, 3);
  });

  it('does not restart SSE stream after partial output has already been emitted', async () => {
    process.env.GROQ_API_KEY = process.env.GROQ_API_KEY || 'test-key';
    let calls = 0;
    const mockFetch = async () => {
      calls++;
      const encoder = new TextEncoder();
      const stream = (async function* () {
        yield encoder.encode('data: {"choices":[{"delta":{"content":"Partial token"}}]}\n\n');
        throw new Error('ECONNRESET');
      })();
      return { ok: true, status: 200, body: stream };
    };

    const chunks = [];
    await assert.rejects(
      () =>
        streamGroq({
          message: 'Stream test',
          context: 'const a = 1;',
          onChunk: (c) => chunks.push(c),
          fetchImpl: mockFetch,
        }),
      (err) => err instanceof GroqServiceError && err.message.includes('interrupted')
    );
    assert.equal(calls, 1, 'Stream must NOT retry after partial tokens were emitted');
    assert.deepEqual(chunks, ['Partial token']);
  });

  it('detects finish_reason=length truncation and communicates continuation note', async () => {
    process.env.GROQ_API_KEY = process.env.GROQ_API_KEY || 'test-key';
    const mockFetch = async () => {
      const encoder = new TextEncoder();
      const stream = (async function* () {
        yield encoder.encode('data: {"choices":[{"delta":{"content":"Cut off response"},"finish_reason":"length"}]}\n\n');
        yield encoder.encode('data: [DONE]\n\n');
      })();
      return { ok: true, status: 200, body: stream };
    };

    const output = await streamGroq({
      message: 'Long question',
      context: 'const a = 1;',
      fetchImpl: mockFetch,
    });
    assert.ok(output.includes('Cut off response'));
    assert.ok(output.includes('Response reached the model output limit'));
  });

  it('handles concurrent mocked Groq requests cleanly without retry storms', async () => {
    process.env.GROQ_API_KEY = process.env.GROQ_API_KEY || 'test-key';
    let totalCalls = 0;
    const mockFetch = async () => {
      totalCalls++;
      const encoder = new TextEncoder();
      const stream = (async function* () {
        yield encoder.encode(`data: {"choices":[{"delta":{"content":"ok-${totalCalls}"}}]}\n\n`);
        yield encoder.encode('data: [DONE]\n\n');
      })();
      return { ok: true, status: 200, body: stream };
    };

    const results = await Promise.all([
      streamGroq({ message: 'Q1', context: 'const a = 1;', fetchImpl: mockFetch }),
      streamGroq({ message: 'Q2', context: 'const b = 2;', fetchImpl: mockFetch }),
      streamGroq({ message: 'Q3', context: 'const c = 3;', fetchImpl: mockFetch }),
    ]);
    assert.equal(results.length, 3);
    assert.equal(totalCalls, 3);
  });
});
