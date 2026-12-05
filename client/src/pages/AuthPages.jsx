
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { api } from '../lib/api';
import {
  ShieldCheck,
  ArrowLeft,
  LoaderCircle,
  LockKeyhole,
  Fingerprint
} from 'lucide-react';

function getSafeAuthError(error, fallback) {
  const code = error?.code || '';
  const message = error?.message || '';

  if (code === 'mfa_verification_failed') {
    return 'The authenticator code was rejected. Check that you selected the correct account, synchronized your phone clock, and entered a fresh code.';
  }

  if (code === 'mfa_challenge_expired') {
    return 'The MFA challenge expired. Please sign in again and retry.';
  }

  if (code === 'mfa_factor_not_found') {
    return 'The authenticator factor could not be found. Restart administrator sign-in to enroll again.';
  }

  if (message) {
    return message.slice(0, 240);
  }

  return fallback;
}

function AuthForm({ adminOnly = false }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState('credentials');
  const [factorId, setFactorId] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [qrCode, setQrCode] = useState('');
  const [secret, setSecret] = useState('');
  const nav = useNavigate();

  async function beginAdminMfa() {
    const { data: assurance, error: assuranceError } =
      await supabase.auth.mfa.getAuthenticatorAssuranceLevel();

    if (assuranceError) throw assuranceError;

    if (assurance.currentLevel === 'aal2') {
      await api('/dashboard');
      nav('/portal');
      return;
    }

    const { data: factorData, error: factorError } =
      await supabase.auth.mfa.listFactors();

    if (factorError) throw factorError;

    const factors = factorData?.totp || [];
    const verified = factors.find(factor => factor.status === 'verified');

    if (verified) {
      const { data: challenge, error } =
        await supabase.auth.mfa.challenge({
          factorId: verified.id
        });

      if (error) throw error;

      setFactorId(verified.id);
      setChallengeId(challenge.id);
      setStep('challenge');
      return;
    }

    const pending = factors.filter(
      factor => factor.status !== 'verified'
    );

    for (const factor of pending) {
      const { error } = await supabase.auth.mfa.unenroll({
        factorId: factor.id
      });

      if (error) {
        throw new Error(
          'Could not clear an old pending authenticator enrollment. ' +
          'Remove pending MFA factors in Supabase Authentication and retry.'
        );
      }
    }

    const { data: enrolled, error: enrollError } =
      await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: 'Imperial Technology Administrator'
      });

    if (enrollError) throw enrollError;

    setFactorId(enrolled.id);
    setChallengeId('');
    setQrCode(enrolled.totp.qr_code);
    setSecret(enrolled.totp.secret);
    setCode('');
    setStep('enroll');
  }

  async function submit(e) {
    e.preventDefault();

    if (!isSupabaseConfigured) {
      setMsg('Supabase is not configured. Follow the setup instructions in README.md.');
      return;
    }

    setBusy(true);
    setMsg('');

    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password
      });

      if (error) {
        throw new Error('Unable to sign in with those credentials.');
      }

      const { user } = await api('/me');

      if (adminOnly && user.role !== 'admin') {
        await supabase.auth.signOut();
        throw new Error(
          'Administrator access is required. Client accounts are denied at this entry point.'
        );
      }

      if (!adminOnly && user.role === 'admin') {
        await supabase.auth.signOut();
        throw new Error(
          'Administrator accounts must use the restricted administrator entry.'
        );
      }

      if (adminOnly) {
        await beginAdminMfa();
      } else {
        nav('/portal');
      }
    } catch (error) {
      setMsg(getSafeAuthError(error, 'Unable to complete sign in.'));

      if (step === 'credentials') {
        await supabase.auth.signOut();
      }
    } finally {
      setBusy(false);
    }
  }

  async function verifyMfa(e) {
    e.preventDefault();

    if (!/^\d{6,8}$/.test(code)) {
      setMsg('Enter the current 6–8 digit authenticator code.');
      return;
    }

    setBusy(true);
    setMsg('');

    try {
      let currentChallengeId = challengeId;

      if (step === 'enroll') {
        const { data: challenge, error: challengeError } =
          await supabase.auth.mfa.challenge({
            factorId
          });

        if (challengeError) throw challengeError;

        currentChallengeId = challenge.id;
        setChallengeId(challenge.id);
      }

      if (!factorId || !currentChallengeId) {
        throw new Error(
          'The MFA challenge is missing. Restart administrator sign-in.'
        );
      }

      const { error: verifyError } =
        await supabase.auth.mfa.verify({
          factorId,
          challengeId: currentChallengeId,
          code: code.trim()
        });

      if (verifyError) {
        throw verifyError;
      }

      const { data: assurance, error: assuranceError } =
        await supabase.auth.mfa.getAuthenticatorAssuranceLevel();

      if (assuranceError) throw assuranceError;

      if (assurance.currentLevel !== 'aal2') {
        throw new Error(
          'Authenticator verification completed, but the session has not reached AAL2.'
        );
      }

      await api('/dashboard');
      nav('/portal');
    } catch (error) {
      setMsg(
        getSafeAuthError(error, 'Multi-factor verification failed.')
      );
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  const mfaStep = step !== 'credentials';

  return (
    <div className="auth-screen">
      <Link to="/" className="back-home">
        <ArrowLeft size={16} /> BACK TO IMPERIAL
      </Link>

      <form
        className="auth-card"
        onSubmit={mfaStep ? verifyMfa : submit}
      >
        <div className="auth-brand">
          {adminOnly
            ? <LockKeyhole size={34} />
            : <ShieldCheck size={34} />}
          <span>
            IMPERIAL / {adminOnly ? 'ADMIN CONTROL' : 'CLIENT ACCESS'}
          </span>
        </div>

        <span className="eyebrow">
          {adminOnly
            ? 'RESTRICTED ADMINISTRATOR ENTRY'
            : 'CONTROLLED ENVIRONMENT'}
        </span>

        {!mfaStep ? (
          <>
            <h1>
              {adminOnly ? (
                <>ADMIN<br />COMMAND <span className="lime">ACCESS.</span></>
              ) : (
                <>GOOD TO<br />HAVE YOU <span className="lime">BACK.</span></>
              )}
            </h1>

            <p className="muted">
              {adminOnly
                ? 'Administrator identity, active role and multi-factor verification are required.'
                : 'Sign in with the account invited by Imperial Technology.'}
            </p>

            <label>
              Business email
              <input
                type="email"
                required
                maxLength="254"
                value={email}
                onChange={e => setEmail(e.target.value)}
                autoComplete="username"
              />
            </label>

            <label>
              Password
              <input
                type="password"
                required
                minLength="1"
                maxLength="256"
                value={password}
                onChange={e => setPassword(e.target.value)}
                autoComplete="current-password"
              />
            </label>

            {!adminOnly && (
              <div className="recovery-link">
                <Link to="/forgot-password">Forgot password?</Link>
              </div>
            )}

            <button className="button full" disabled={busy}>
              {busy
                ? <LoaderCircle className="spin" />
                : 'VERIFY & SIGN IN'}
            </button>
          </>
        ) : (
          <>
            <h1>
              SECOND<br />
              FACTOR <span className="lime">REQUIRED.</span>
            </h1>

            {step === 'enroll' ? (
              <>
                <p className="muted">
                  Scan this QR code with your authenticator app,
                  then enter its current code to activate administrator MFA.
                </p>

                {qrCode && (
                  <img
                    className="mfa-qr"
                    src={qrCode}
                    alt="Administrator authenticator enrollment QR code"
                  />
                )}

                <label>
                  Manual setup key
                  <code className="mfa-secret">{secret}</code>
                </label>
              </>
            ) : (
              <p className="muted">
                Enter the current code from your registered authenticator app to continue.
              </p>
            )}

            <label>
              Authenticator code
              <input
                type="text"
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6,8}"
                minLength="6"
                maxLength="8"
                value={code}
                onChange={e =>
                  setCode(e.target.value.replace(/\D/g, '').slice(0, 8))
                }
              />
            </label>

            <button className="button full" disabled={busy}>
              {busy
                ? <LoaderCircle className="spin" />
                : <><Fingerprint size={16} /> VERIFY MFA & ENTER</>}
            </button>
          </>
        )}

        {msg && (
          <p className="form-message error" role="alert">
            {msg}
          </p>
        )}

        <p className="auth-foot">
          {adminOnly ? (
            <>Client access? <Link to="/login">Client sign in</Link></>
          ) : (
            <>Need access? <Link to="/contact">Request an invitation</Link></>
          )}
        </p>
      </form>
    </div>
  );
}

export function Login() {
  return <AuthForm />;
}

export function AdminLogin() {
  return <AuthForm adminOnly />;
}
