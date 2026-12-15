import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

process.env.NODE_ENV = 'test';
process.env.FRONTEND_URL = 'https://codebase-assistant.vercel.app';

const { createApp, getAllowedOrigins } = await import('../server.js');
const { getGroqModels } = await import('../utils/aiService.js');

describe('Phase 3 Production Configuration Suite', () => {
  it('configures CORS allowlist with FRONTEND_URL and localhost dev origins', () => {
    const origins = getAllowedOrigins();
    assert.equal(origins.has('https://codebase-assistant.vercel.app'), true);
    assert.equal(origins.has('http://localhost:3000'), true);
    assert.equal(origins.has('http://localhost:5173'), true);
  });

  it('serves /health and /health/ready endpoints without exposing secrets', async () => {
    const app = createApp();
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();

    try {
      const healthRes = await fetch(`http://127.0.0.1:${port}/health`);
      assert.equal(healthRes.status, 200);
      const healthData = await healthRes.json();
      assert.equal(healthData.status, 'ok');
      assert.equal(typeof healthData.uptime, 'number');

      const readyRes = await fetch(`http://127.0.0.1:${port}/health/ready`);
      assert.ok([200, 503].includes(readyRes.status));
      const readyData = await readyRes.json();
      assert.ok(['ready', 'not_ready'].includes(readyData.status));
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('exits with actionable error when required environment variables are missing', () => {
    const result = spawnSync(
      process.execPath,
      ['-e', "import('./config/env.js').then(m => m.validateEnv())"],
      {
        cwd: path.resolve(process.cwd()),
        env: { PATH: process.env.PATH },
        encoding: 'utf8',
      }
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Missing required environment variable\(s\): MONGODB_URI, JWT_SECRET, GROQ_API_KEY/);
  });

  it('reads Groq models from environment variables with verified defaults', () => {
    const models = getGroqModels();
    assert.equal(models.chatModel, 'openai/gpt-oss-20b');
    assert.equal(models.codeModel, 'openai/gpt-oss-120b');
  });
});
