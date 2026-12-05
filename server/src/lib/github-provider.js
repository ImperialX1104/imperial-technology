
import { env } from '../config/env.js';

const API_VERSION = '2022-11-28';
const REQUEST_TIMEOUT_MS = 15000;
const MAX_REPOSITORY_PAGES = 10;

export class GitHubApiError extends Error {
  constructor(message, {
    status = 500,
    code = 'GITHUB_API_ERROR',
    retryAfter = null
  } = {}) {
    super(message);
    this.name = 'GitHubApiError';
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

class GitHubPatProvider {
  constructor({ token, apiUrl }) {
    if (!token) {
      throw new GitHubApiError(
        'GitHub integration is not configured.',
        { status: 503, code: 'GITHUB_NOT_CONFIGURED' }
      );
    }

    this.token = token;
    this.apiUrl = new URL(apiUrl);

    if (this.apiUrl.protocol !== 'https:') {
      throw new GitHubApiError(
        'GitHub API URL must use HTTPS.',
        { status: 500, code: 'GITHUB_INVALID_API_URL' }
      );
    }
  }

  async request(pathOrUrl) {
    let url;

    try {
      url = new URL(pathOrUrl, this.apiUrl);
    } catch {
      throw new GitHubApiError(
        'Invalid GitHub API request.',
        { code: 'GITHUB_INVALID_REQUEST' }
      );
    }

    // Never allow the bearer token to be sent to another host.
    if (url.origin !== this.apiUrl.origin) {
      throw new GitHubApiError(
        'Invalid GitHub API destination.',
        { code: 'GITHUB_INVALID_DESTINATION' }
      );
    }

    let response;

    try {
      response = await fetch(url, {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${this.token}`,
          'X-GitHub-Api-Version': API_VERSION,
          'User-Agent': 'Imperial-Technologies-Portal'
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });
    } catch (error) {
      const timedOut = error?.name === 'TimeoutError' ||
        error?.name === 'AbortError';

      throw new GitHubApiError(
        timedOut
          ? 'GitHub API request timed out.'
          : 'GitHub API could not be reached.',
        {
          status: 502,
          code: timedOut
            ? 'GITHUB_TIMEOUT'
            : 'GITHUB_NETWORK_ERROR'
        }
      );
    }

    if (!response.ok) {
      const remaining = response.headers.get('x-ratelimit-remaining');
      const retryAfter = response.headers.get('retry-after');

      if (response.status === 401) {
        throw new GitHubApiError(
          'GitHub rejected the configured credential.',
          { status: 401, code: 'GITHUB_AUTH_FAILED' }
        );
      }

      if (
        response.status === 403 &&
        (remaining === '0' || retryAfter)
      ) {
        throw new GitHubApiError(
          'GitHub API rate limit reached. Try again later.',
          {
            status: 429,
            code: 'GITHUB_RATE_LIMITED',
            retryAfter: retryAfter || null
          }
        );
      }

      if (response.status === 403) {
        throw new GitHubApiError(
          'GitHub denied access. Check the token permissions.',
          { status: 403, code: 'GITHUB_PERMISSION_DENIED' }
        );
      }

      if (response.status === 404) {
        throw new GitHubApiError(
          'GitHub resource is unavailable to this credential.',
          { status: 404, code: 'GITHUB_RESOURCE_UNAVAILABLE' }
        );
      }

      throw new GitHubApiError(
        'GitHub API returned an unsuccessful response.',
        {
          status: 502,
          code: 'GITHUB_UPSTREAM_ERROR'
        }
      );
    }

    let data;

    try {
      data = await response.json();
    } catch {
      throw new GitHubApiError(
        'GitHub returned an invalid response.',
        { status: 502, code: 'GITHUB_INVALID_RESPONSE' }
      );
    }

    return {
      data,
      headers: response.headers
    };
  }

  async getAuthenticatedUser() {
    const { data } = await this.request('/user');

    return {
      id: data.id,
      login: data.login,
      name: data.name || null,
      html_url: data.html_url
    };
  }

  async listRepositories() {
    const repositories = [];
    let nextUrl = new URL(
      '/user/repos?visibility=all&affiliation=owner%2Ccollaborator%2Corganization_member&per_page=100&page=1',
      this.apiUrl
    ).toString();

    let pageCount = 0;

    while (nextUrl && pageCount < MAX_REPOSITORY_PAGES) {
      const { data, headers } = await this.request(nextUrl);

      if (!Array.isArray(data)) {
        throw new GitHubApiError(
          'GitHub returned an invalid repository list.',
          { status: 502, code: 'GITHUB_INVALID_RESPONSE' }
        );
      }

      repositories.push(
        ...data.map(repo => ({
          id: repo.id,
          name: repo.name,
          full_name: repo.full_name,
          private: Boolean(repo.private),
          description: repo.description || null,
          html_url: repo.html_url,
          default_branch: repo.default_branch || null,
          archived: Boolean(repo.archived),
          updated_at: repo.updated_at || null
        }))
      );

      const link = headers.get('link') || '';
      const nextMatch = link.match(
        /<([^>]+)>;\s*rel="next"/
      );

      nextUrl = nextMatch?.[1] || null;
      pageCount += 1;
    }

    return repositories;
  }
}

// Public factory: routes depend on this interface, not PAT internals.
// A GitHub App provider can replace this implementation in future.
export function createGitHubProvider() {
  return new GitHubPatProvider({
    token: env.GITHUB_TOKEN,
    apiUrl: env.GITHUB_API_URL
  });
}
