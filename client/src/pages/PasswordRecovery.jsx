
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import {
  ArrowLeft,
  KeyRound,
  LoaderCircle,
  Mail,
  ShieldCheck
} from 'lucide-react';

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setMessage('');
    setError('');

    try {
      if (!isSupabaseConfigured) {
        throw new Error('Authentication service is not configured.');
      }

      const { error } = await supabase.auth.resetPasswordForEmail(
        email.trim().toLowerCase(),
        {
          redirectTo: `${window.location.origin}/reset-password`
        }
      );

      if (error) throw error;

      setMessage(
        'If an eligible account exists for this email, a password recovery link has been sent. Check your inbox and spam folder.'
      );
    } catch (err) {
      setError(err.message || 'Unable to request password recovery.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-screen">
      <Link to="/login" className="back-home">
        <ArrowLeft size={16} /> BACK TO CLIENT ACCESS
      </Link>

      <form className="auth-card" onSubmit={submit}>
        <div className="auth-brand">
          <Mail size={34} />
          <span>IMPERIAL / ACCOUNT RECOVERY</span>
        </div>

        <span className="eyebrow">CLIENT PASSWORD RECOVERY</span>
        <h1>REGAIN<br />YOUR <span className="lime">ACCESS.</span></h1>

        <p className="muted">
          Enter the business email address associated with your Imperial
          Technology client account. We'll send a secure recovery link.
        </p>

        <label>
          Business email
          <input
            type="email"
            required
            maxLength="254"
            autoComplete="email"
            value={email}
            onChange={e => setEmail(e.target.value)}
          />
        </label>

        <button className="button full" disabled={busy}>
          {busy
            ? <LoaderCircle className="spin" />
            : 'SEND RECOVERY LINK'}
        </button>

        {message && (
          <p className="form-message success" role="status">{message}</p>
        )}

        {error && (
          <p className="form-message error" role="alert">{error}</p>
        )}

        <p className="auth-foot">
          Remember your password? <Link to="/login">Client sign in</Link>
        </p>
      </form>
    </div>
  );
}

export function ResetPassword() {
  const [checking, setChecking] = useState(true);
  const [hasSession, setHasSession] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;

    const {
      data: { subscription }
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;

      if (
        session &&
        (
          event === 'PASSWORD_RECOVERY' ||
          event === 'SIGNED_IN' ||
          event === 'INITIAL_SESSION'
        )
      ) {
        setHasSession(true);
        setChecking(false);
      }
    });

    supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return;

      if (error) {
        setError('Unable to validate the recovery session. Request a new link.');
      }

      setHasSession(Boolean(data?.session));
      setChecking(false);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  async function submit(e) {
    e.preventDefault();
    setMessage('');
    setError('');

    if (password.length < 12) {
      setError('Use a password with at least 12 characters.');
      return;
    }

    if (password !== confirmPassword) {
      setError('The passwords do not match.');
      return;
    }

    setBusy(true);

    try {
      const { error } = await supabase.auth.updateUser({ password });

      if (error) throw error;

      await supabase.auth.signOut();

      setComplete(true);
      setMessage(
        'Your password has been updated. Sign in using your new password.'
      );
      setPassword('');
      setConfirmPassword('');
    } catch (err) {
      setError(
        err.message ||
        'Unable to update your password. Request a new recovery link.'
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-screen">
      <Link to="/login" className="back-home">
        <ArrowLeft size={16} /> BACK TO CLIENT ACCESS
      </Link>

      <div className="auth-card">
        <div className="auth-brand">
          <ShieldCheck size={34} />
          <span>IMPERIAL / SECURE PASSWORD SETUP</span>
        </div>

        <span className="eyebrow">ACCOUNT CREDENTIALS</span>

        {checking ? (
          <>
            <h1>VALIDATING<br /><span className="lime">SESSION.</span></h1>
            <p className="muted">Checking your secure recovery link...</p>
          </>
        ) : complete ? (
          <>
            <h1>ACCESS<br /><span className="lime">RESTORED.</span></h1>
            <p className="form-message success">{message}</p>
            <Link className="button full recovery-button" to="/login">
              RETURN TO CLIENT SIGN IN
            </Link>
          </>
        ) : !hasSession ? (
          <>
            <h1>LINK<br /><span className="lime">EXPIRED.</span></h1>
            <p className="muted">
              This recovery link is invalid, expired, or has already been used.
              Request a new recovery email to continue.
            </p>
            <Link className="button full recovery-button" to="/forgot-password">
              REQUEST A NEW LINK
            </Link>
          </>
        ) : (
          <>
            <h1>SET YOUR<br /><span className="lime">PASSWORD.</span></h1>

            <p className="muted">
              Create a new password for your Imperial Technology client account.
              Use at least 12 characters.
            </p>

            <form onSubmit={submit}>
              <label>
                New password
                <input
                  type="password"
                  required
                  minLength="12"
                  maxLength="256"
                  autoComplete="new-password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                />
              </label>

              <label>
                Confirm new password
                <input
                  type="password"
                  required
                  minLength="12"
                  maxLength="256"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={e => setConfirmPassword(e.target.value)}
                />
              </label>

              <button className="button full" disabled={busy}>
                {busy
                  ? <LoaderCircle className="spin" />
                  : <><KeyRound size={16} /> UPDATE PASSWORD</>}
              </button>
            </form>

            {error && (
              <p className="form-message error" role="alert">{error}</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
