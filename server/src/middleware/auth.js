import { authClient, adminDb } from '../lib/supabase.js';

export async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (!match || match[1].length > 8192) return res.status(401).json({ error: 'Authentication required.' });
    const token = match[1];
    // Supabase validates the token signature/issuer/audience below. Only after that
    // validation do we read the signed AAL claim to enforce administrator MFA.
    const { data, error } = await authClient.auth.getUser(token);
    if (error || !data?.user) return res.status(401).json({ error: 'Invalid or expired session.' });
    let claims;
    try { claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')); }
    catch { return res.status(401).json({ error: 'Invalid session token.' }); }
    if (claims.sub !== data.user.id) return res.status(401).json({ error: 'Invalid session subject.' });

    const { data: profile, error: profileError } = await adminDb
      .from('profiles').select('id,full_name,company_name,role,status').eq('id', data.user.id).maybeSingle();

    if (profileError || !profile || profile.status !== 'active') {
      return res.status(403).json({ error: 'Account is not active or has not been approved.' });
    }
    req.authLevel = claims.aal || 'aal1';
    req.user = { id: data.user.id, email: data.user.email, ...profile, authLevel: req.authLevel };
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Administrator access required.' });
  if (req.authLevel !== 'aal2') return res.status(403).json({ error: 'Administrator multi-factor verification is required.', code: 'MFA_REQUIRED' });
  next();
}
