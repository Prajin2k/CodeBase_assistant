import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchGitHubApi,
  getGitHubHeaders,
  GitHubApiError,
} from '../utils/githubClient.js';

describe('GitHub Import Token & Rate-Limit Suite', () => {
  const originalToken = process.env.GITHUB_TOKEN;

  afterEach(() => {
    if (originalToken === undefined) {
      delete process.env.GITHUB_TOKEN;
    } else {
      process.env.GITHUB_TOKEN = originalToken;
    }
  });

  it('omits Authorization header when GITHUB_TOKEN is unset and includes it when set', () => {
    delete process.env.GITHUB_TOKEN;
    const unauth = getGitHubHeaders();
    assert.equal(unauth.Authorization, undefined);

    process.env.GITHUB_TOKEN = 'github_pat_test_placeholder';
    const auth = getGitHubHeaders();
    assert.equal(auth.Authorization, 'Bearer github_pat_test_placeholder');
  });

  it('never sends GITHUB_TOKEN to non-api.github.com endpoints', async () => {
    process.env.GITHUB_TOKEN = 'github_pat_test_placeholder';
    await assert.rejects(
      () => fetchGitHubApi('https://raw.githubusercontent.com/owner/repo/main/README.md'),
      (err) => err instanceof GitHubApiError && err.statusCode === 400
    );
  });

  it('classifies 403 rate-limit responses accurately as 429 without leaking tokens', async () => {
    process.env.GITHUB_TOKEN = 'github_pat_secret_should_not_leak';
    const mockFetch = async () => ({
      ok: false,
      status: 403,
      headers: {
        get: (k) => (k === 'x-ratelimit-remaining' ? '0' : null),
      },
      text: async () => 'API rate limit exceeded for IP',
    });

    await assert.rejects(
      () => fetchGitHubApi('https://api.github.com/repos/foo/bar', { fetchImpl: mockFetch }),
      (err) => {
        assert.ok(err instanceof GitHubApiError);
        assert.equal(err.statusCode, 429);
        assert.equal(err.isRateLimit, true);
        assert.ok(!err.userMessage.includes('github_pat_secret_should_not_leak'));
        assert.ok(err.userMessage.includes('rate limit'));
        return true;
      }
    );
  });

  it('retries boundedly on transient 502 errors and succeeds', async () => {
    let calls = 0;
    const mockFetch = async () => {
      calls++;
      if (calls === 1) {
        return {
          ok: false,
          status: 502,
          headers: { get: () => null },
          text: async () => 'Bad Gateway',
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ default_branch: 'main', private: false }),
      };
    };

    const data = await fetchGitHubApi('https://api.github.com/repos/foo/bar', {
      fetchImpl: mockFetch,
      maxRetries: 2,
    });
    assert.equal(calls, 2);
    assert.equal(data.default_branch, 'main');
  });

  it('blocks redirects to untrusted non-api.github.com origins to protect GITHUB_TOKEN', async () => {
    process.env.GITHUB_TOKEN = 'github_pat_secret_redirect_test';
    const mockFetch = async () => ({
      ok: false,
      status: 302,
      headers: { get: (k) => (k === 'location' ? 'https://evil.example.com/steal' : null) },
      text: async () => '',
    });

    await assert.rejects(
      () => fetchGitHubApi('https://api.github.com/repos/foo/bar', { fetchImpl: mockFetch }),
      (err) => err instanceof GitHubApiError && err.message.includes('redirect')
    );
  });
});
