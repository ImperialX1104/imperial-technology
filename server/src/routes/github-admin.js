
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  createGitHubProvider,
  GitHubApiError
} from '../lib/github-provider.js';
import { env } from '../config/env.js';
import {
  requireAuth,
  requireAdmin
} from '../middleware/auth.js';

const router = Router();

router.use(
  rateLimit({
    windowMs: 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false
  })
);

router.use(requireAuth, requireAdmin);

function handleGitHubError(req, res, error) {
  if (error instanceof GitHubApiError) {
    req.log?.warn(
      {
        code: error.code,
        status: error.status
      },
      'GitHub integration request failed'
    );

    return res.status(error.status).json({
      success: false,
      error: error.message,
      code: error.code,
      ...(error.retryAfter
        ? { retry_after: error.retryAfter }
        : {})
    });
  }

  req.log?.error(
    { message: error?.message },
    'Unexpected GitHub integration error'
  );

  return res.status(500).json({
    success: false,
    error: 'GitHub integration request failed.'
  });
}

router.get('/status', async (req, res) => {
  if (!env.GITHUB_TOKEN) {
    return res.status(200).json({
      configured: false,
      connected: false,
      provider: 'github_pat',
      message: 'GitHub credential has not been configured.'
    });
  }

  try {
    const provider = createGitHubProvider();
    const account = await provider.getAuthenticatedUser();

    return res.status(200).json({
      configured: true,
      connected: true,
      provider: 'github_pat',
      account: {
        login: account.login,
        name: account.name,
        html_url: account.html_url
      }
    });
  } catch (error) {
    return handleGitHubError(req, res, error);
  }
});

router.get('/repositories', async (req, res) => {
  if (!env.GITHUB_TOKEN) {
    return res.status(503).json({
      success: false,
      error: 'GitHub credential has not been configured.',
      code: 'GITHUB_NOT_CONFIGURED'
    });
  }

  try {
    const provider = createGitHubProvider();
    const repositories = await provider.listRepositories();

    return res.status(200).json({
      success: true,
      count: repositories.length,
      repositories
    });
  } catch (error) {
    return handleGitHubError(req, res, error);
  }
});

export default router;
