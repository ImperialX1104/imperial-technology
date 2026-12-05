import { supabase } from './supabase';

const configuredApiUrl = import.meta.env.VITE_API_URL || '';
const API_BASE = import.meta.env.DEV ? '' : configuredApiUrl.replace(/\/+$/, '');

function ensureApiConfigured() {
  if (!import.meta.env.DEV && !API_BASE) throw new Error('VITE_API_URL must be configured for this deployment.');
}

export async function api(path, options = {}) {
  ensureApiConfigured();
  if (!supabase) throw new Error('Supabase is not configured. Complete the client environment setup.');
  const { data, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw new Error('Unable to verify the current session.');
  const token = data.session?.access_token;
  const response = await fetch(API_BASE + '/api' + path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(options.headers || {}) }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || 'Request failed.');
  return payload;
}

export async function publicApi(path, body) {
  ensureApiConfigured();
  const response = await fetch(API_BASE + '/api' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || 'Request failed.');
  return payload;
}
