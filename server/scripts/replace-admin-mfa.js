import { adminDb } from '../src/lib/supabase.js';
import { env } from '../src/config/env.js';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

const email = env.ADMIN_EMAIL?.toLowerCase();

if (!email) {
  throw new Error('ADMIN_EMAIL is not configured.');
}

const { data, error } = await adminDb.auth.admin.listUsers({
  page: 1,
  perPage: 1000
});

if (error) throw error;

const user = data.users.find(
  (u) => u.email?.toLowerCase() === email
);

if (!user) throw new Error('Administrator account not found.');

const { data: factorData, error: factorError } =
  await adminDb.auth.admin.mfa.listFactors({
    userId: user.id
  });

if (factorError) throw factorError;

const unverified = (factorData.factors || []).filter(
  (factor) =>
    factor.factor_type === 'totp' &&
    factor.status === 'unverified'
);

if (!unverified.length) {
  console.log('No unverified TOTP factors found.');
  process.exit(0);
}

console.log(`Found ${unverified.length} unverified TOTP factor(s).`);

const rl = readline.createInterface({ input, output });

try {
  const answer = await rl.question(
    'Delete these unverified factors and restart enrollment? (yes/no): '
  );

  if (answer.trim().toLowerCase() !== 'yes') {
    console.log('No changes made.');
    process.exitCode = 0;
  } else {
    for (const factor of unverified) {
      const { error: deleteError } =
        await adminDb.auth.admin.mfa.deleteFactor({
          id: factor.id,
          userId: user.id
        });

      if (deleteError) throw deleteError;
    }

    console.log('Unverified TOTP enrollment(s) deleted.');
  }
} finally {
  rl.close();
}