
import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum([
    'development',
    'test',
    'production'
  ]).default('development'),

  PORT: z.coerce.number().int().positive().default(4000),

  CLIENT_ORIGIN: z.string().url(),

  TRUST_PROXY: z.enum(['0', '1']).default('0'),

  SUPABASE_URL: z.string().url(),

  SUPABASE_ANON_KEY: z.string().min(10),

  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),

  ADMIN_EMAIL: z.string().email().optional(),

  // Existing verified deployment webhook.
  DEPLOYMENT_WEBHOOK_SECRET: z.string().min(32).optional(),

  DEPLOYMENT_REPOSITORY: z
    .string()
    .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/)
    .optional(),

  DEPLOYMENT_PROJECT_ID: z.string().uuid().optional(),

  DEPLOYMENT_BRANCH: z.literal('staging').default('staging'),

  // GitHub API integration.
  // PAT remains exclusively on the server.
  GITHUB_TOKEN: z.string().min(20).optional(),

  GITHUB_API_URL: z
    .string()
    .url()
    .default('https://api.github.com')
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  console.error(
    'Invalid environment configuration:',
    parsed.error.flatten().fieldErrors
  );

  process.exit(1);
}

export const env = parsed.data;
