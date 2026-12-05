
import { Router } from 'express';
import {
  createHash,
  createHmac,
  timingSafeEqual
} from 'node:crypto';
import { z } from 'zod';
import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';
import { adminDb } from '../lib/supabase.js';

const router = Router();

const payloadSchema = z.object({
  repository: z.string().min(1).max(250),
  branch: z.string().min(1).max(120),
  commit_sha: z.string().regex(/^[a-fA-F0-9]{40,64}$/),
  environment: z.literal('staging'),
  deployment_status: z.literal('verified'),
  provider: z.string().min(1).max(80).default('github_actions'),
  provider_deployment_id: z.string().max(250).nullable().optional(),
  event_created_at: z.string().datetime({ offset: true }),
  summary: z.string().max(2000).optional()
}).strict();

router.post(
  '/',
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false
  }),
  async (req, res) => {
    try {
      if (
        !env.DEPLOYMENT_WEBHOOK_SECRET ||
        !env.DEPLOYMENT_REPOSITORY ||
        !env.DEPLOYMENT_PROJECT_ID
      ) {
        return res.status(503).json({
          error: 'Deployment webhook is not configured.'
        });
      }

      const timestamp = req.get('X-Imperial-Timestamp') || '';
      const signature = req.get('X-Imperial-Signature') || '';
      const deliveryId = req.get('X-GitHub-Delivery') || '';

      if (
        !/^\d{10}$/.test(timestamp) ||
        !z.string().uuid().safeParse(deliveryId).success
      ) {
        return res.status(401).json({
          error: 'Invalid webhook headers.'
        });
      }

      const timestampSeconds = Number(timestamp);

      if (
        Math.abs(
          Math.floor(Date.now() / 1000) - timestampSeconds
        ) > 300
      ) {
        return res.status(401).json({
          error: 'Webhook timestamp expired.'
        });
      }

      if (
        !Buffer.isBuffer(req.rawBody) ||
        req.rawBody.length === 0
      ) {
        return res.status(400).json({
          error: 'Raw webhook body is unavailable.'
        });
      }

      // The timestamp, delivery ID and exact raw body are all signed.
      const expected = createHmac(
        'sha256',
        env.DEPLOYMENT_WEBHOOK_SECRET
      )
        .update(`${timestamp}.${deliveryId}.`)
        .update(req.rawBody)
        .digest();

      const suppliedHex = signature.match(
        /^sha256=([a-fA-F0-9]{64})$/
      )?.[1];

      if (!suppliedHex) {
        return res.status(401).json({
          error: 'Invalid webhook signature.'
        });
      }

      const supplied = Buffer.from(suppliedHex, 'hex');

      if (
        supplied.length !== expected.length ||
        !timingSafeEqual(supplied, expected)
      ) {
        return res.status(401).json({
          error: 'Invalid webhook signature.'
        });
      }

      const parsed = payloadSchema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          error: 'Invalid deployment payload.'
        });
      }

      const payload = parsed.data;

      if (
        payload.repository !== env.DEPLOYMENT_REPOSITORY ||
        payload.branch !== env.DEPLOYMENT_BRANCH ||
        payload.environment !== 'staging' ||
        payload.deployment_status !== 'verified'
      ) {
        return res.status(403).json({
          error: 'Deployment does not match the approved repository or staging branch.'
        });
      }

      const payloadDigest = createHash('sha256')
        .update(req.rawBody)
        .digest('hex');

      const { data, error } = await adminDb.rpc(
        'process_verified_deployment',
        {
          p_github_delivery_id: deliveryId,
          p_repository: payload.repository,
          p_branch: payload.branch,
          p_commit_sha: payload.commit_sha,
          p_provider: payload.provider,
          p_provider_deployment_id:
            payload.provider_deployment_id || null,
          p_payload_digest: payloadDigest,
          p_event_created_at: payload.event_created_at,
          p_project_id: env.DEPLOYMENT_PROJECT_ID,
          p_summary:
            payload.summary || 'Verified staging deployment'
        }
      );

      if (error) {
        req.log?.error(
          { err: error },
          'Deployment event processing failed'
        );

        // A delivery ID reused with a different payload is a conflict.
        if (
          error.message?.includes(
            'Delivery ID was reused with a different payload'
          )
        ) {
          return res.status(409).json({
            error: 'Webhook delivery ID conflicts with an earlier event.'
          });
        }

        return res.status(500).json({
          error: 'Deployment event could not be processed.'
        });
      }

      return res.status(200).json({
        success: true,
        duplicate: Boolean(data?.duplicate),
        pod_id: data?.pod_id,
        pod_reference: data?.pod_reference
      });
    } catch (error) {
      req.log?.error(
        { err: error },
        'Deployment webhook failed'
      );

      return res.status(500).json({
        error: 'Internal deployment webhook error.'
      });
    }
  }
);

export default router;
