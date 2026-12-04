import { adminDb } from '../src/lib/supabase.js';
import { env } from '../src/config/env.js';

if (!env.ADMIN_EMAIL) {
  console.error('Set ADMIN_EMAIL in server/.env first.');
  process.exit(1);
}
const email = env.ADMIN_EMAIL.toLowerCase();
const { data, error } = await adminDb.auth.admin.listUsers({ page:1, perPage:1000 });
if (error) throw error;
const user = data.users.find(u => u.email?.toLowerCase() === email);
if (!user) {
  console.error(`No Supabase Auth user found for ${email}. Create/invite this user first.`);
  process.exit(1);
}
const { error: upsertError } = await adminDb.from('profiles').upsert({
  id:user.id, full_name:user.user_metadata?.full_name || 'Imperial Administrator',
  role:'admin', status:'active'
});
if (upsertError) throw upsertError;
console.log(`Administrator role assigned to ${email}.`);
