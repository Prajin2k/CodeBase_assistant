import fetch from 'node-fetch';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class GitHubApiError extends Error {
  constructor(userMessage, { statusCode = 400, isRateLimit = false } = {}) {
    super(userMessage);
    this.name = 'GitHubApiError';
    this.statusCode = statusCode;
    this.isRateLimit = isRateLimit;
    this.userMessage = userMessage;
  }
}

export const getGitHubHeaders = ({ includeAuth = true } = {}) => {
  const headers = {
    'User-Agent': 'RepoDecode-App',
    Accept: 'application/vnd.github+json',
  };
  const token = process.env.GITHUB_TOKEN?.trim();
  if (includeAuth && token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
};

const parseResetHint = (headers) => {
  const resetEpoch = Number(headers?.get?.('x-ratelimit-reset'));
  if (!Number.isFinite(resetEpoch) || resetEpoch <= 0) return '';
  const waitSec = Math.max(0, Math.ceil(resetEpoch - Date.now() / 1000));
  if (waitSec <= 60) return ` Retry in ~${waitSec}s.`;
  return ` Retry in ~${Math.ceil(waitSec / 60)} min.`;
};

export const classifyGitHubError = (status, headers, bodyText = '') => {
  const remaining = headers?.get?.('x-ratelimit-remaining');
  const lowerBody = bodyText.toLowerCase();
  const isRateLimit =
    status === 429 ||
    (status === 403 && (remaining === '0' || lowerBody.includes('rate limit')));

  if (isRateLimit) {
    const resetHint = parseResetHint(headers);
    return new GitHubApiError(
      `GitHub API rate limit exceeded.${resetHint} You can also import using ZIP or Folder upload.`,
      { statusCode: 429, isRateLimit: true }
    );
  }
  if (status === 401) {
    return new GitHubApiError(
      'GitHub API token authentication failed on the server. Please use ZIP or Folder upload.',
      { statusCode: 502 }
    );
  }
  if (status === 404) {
    return new GitHubApiError(
      'GitHub repository not found or is private. Only public repositories are supported.',
      { statusCode: 404 }
    );
  }
  if (status === 403) {
    return new GitHubApiError(
      'Access to this GitHub repository was denied. Only public repositories are supported.',
      { statusCode: 403 }
    );
  }
  if (status >= 500) {
    return new GitHubApiError(
      'GitHub API is temporarily unavailable. Please try again shortly.',
      { statusCode: 502 }
    );
  }
  return new GitHubApiError(
    `Failed to fetch repository details from GitHub (status ${status}).`,
    { statusCode: 400 }
  );
};

/**
 * Fetches from api.github.com with optional GITHUB_TOKEN, timeout, and bounded retries.
 * Never sends GITHUB_TOKEN to non-api.github.com origins.
 */
export const fetchGitHubApi = async (
  url,
  { fetchImpl = fetch, timeoutMs = 15000, maxRetries = 2 } = {}
) => {
  if (!url.startsWith('https://api.github.com/')) {
    throw new GitHubApiError('Invalid GitHub API endpoint.', { statusCode: 400 });
  }

  let currentUrl = url;
  let redirectsFollowed = 0;
  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchImpl(currentUrl, {
        headers: getGitHubHeaders({ includeAuth: true }),
        redirect: 'manual',
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers?.get?.('location') || '';
        if (location.startsWith('https://api.github.com/') && redirectsFollowed < 2) {
          currentUrl = location;
          redirectsFollowed++;
          attempt--; // redirect hop doesn't consume retry budget
          continue;
        }
        throw new GitHubApiError('Blocked unsafe redirect from GitHub API.', { statusCode: 400 });
      }

      if (response.ok) {
        return await response.json();
      }

      const bodyText = await response.text().catch(() => '');
      const classified = classifyGitHubError(response.status, response.headers, bodyText);
      const retryAfterSec = Number(response.headers?.get?.('retry-after'));
      const canRetryTransient =
        response.status >= 500 ||
        (response.status === 429 && Number.isFinite(retryAfterSec) && retryAfterSec > 0 && retryAfterSec <= 3);

      if (canRetryTransient && attempt < maxRetries) {
        lastError = classified;
        const waitMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? retryAfterSec * 1000
          : 400 * (attempt + 1);
        await sleep(waitMs);
        continue;
      }

      throw classified;
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof GitHubApiError) {
        throw err;
      }
      const isRetryableNet =
        err.name === 'AbortError' || err.code === 'ECONNRESET' || err.code === 'ETIMEDOUT';
      lastError = new GitHubApiError(
        err.name === 'AbortError'
          ? 'GitHub API request timed out. Please try again.'
          : 'Unable to reach GitHub API. Please try again.',
        { statusCode: 504 }
      );
      if (isRetryableNet && attempt < maxRetries) {
        await sleep(400 * (attempt + 1));
        continue;
      }
      throw lastError;
    }
  }

  throw lastError || new GitHubApiError('GitHub API request failed.', { statusCode: 502 });
};
