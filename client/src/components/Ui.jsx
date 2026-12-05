
import { useState } from 'react';
import { ArrowUpRight, LoaderCircle } from 'lucide-react';
import { publicApi } from '../lib/api';

export function SectionLabel({ children }) {
  return (
    <div className="section-label">
      <i /> {children}
    </div>
  );
}

export function Button({
  children,
  to,
  onClick,
  kind = 'primary',
  type = 'button',
  disabled = false
}) {
  const cls = `button ${kind === 'secondary' ? 'button-secondary' : ''}`;

  return to ? (
    <a className={cls} href={to}>
      {children}
      <ArrowUpRight size={16} />
    </a>
  ) : (
    <button
      className={cls}
      type={type}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  );
}

export function AccessRequestForm() {
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    companyName: '',
    website: '',
    reason: ''
  });

  const [state, setState] = useState({
    busy: false,
    message: '',
    error: false
  });

  const change = (event) => {
    setForm((current) => ({
      ...current,
      [event.target.name]: event.target.value
    }));
  };

  async function submit(event) {
    event.preventDefault();

    if (state.busy) return;

    setState({
      busy: true,
      message: '',
      error: false
    });

    try {
      const result = await publicApi('/access-requests', form);

      setState({
        busy: false,
        message: result.message || 'Your access request has been submitted.',
        error: false
      });

      setForm({
        fullName: '',
        email: '',
        companyName: '',
        website: '',
        reason: ''
      });
    } catch (err) {
      setState({
        busy: false,
        message: err.message || 'Unable to submit your request. Please try again.',
        error: true
      });
    }
  }

  return (
    <form className="form-card" onSubmit={submit}>
      <div className="form-heading">
        <span className="eyebrow">CONTROLLED ACCESS</span>
        <h3>
          Request client access<span className="lime">.</span>
        </h3>
        <p className="muted">
          Every request is reviewed manually. Submission does not create an
          account or grant access.
        </p>
      </div>

      <div className="form-grid">
        <label>
          Full name
          <input
            required
            name="fullName"
            value={form.fullName}
            onChange={change}
            minLength={2}
            maxLength={100}
            placeholder="Your name"
          />
        </label>

        <label>
          Business email
          <input
            required
            type="email"
            name="email"
            value={form.email}
            onChange={change}
            maxLength={254}
            placeholder="you@company.com"
          />
        </label>

        <label>
          Company
          <input
            required
            name="companyName"
            value={form.companyName}
            onChange={change}
            minLength={2}
            maxLength={120}
            placeholder="Company name"
          />
        </label>

        <label>
          Website <span className="muted">(optional)</span>
          <input
            name="website"
            value={form.website}
            onChange={change}
            maxLength={200}
            placeholder="https://"
          />
        </label>
      </div>

      <label>
        Why do you need access?
        <textarea
          required
          name="reason"
          value={form.reason}
          onChange={change}
          minLength={20}
          maxLength={1500}
          rows={4}
          placeholder="Tell us about your project or engagement..."
        />
      </label>

      <button className="button" disabled={state.busy} type="submit">
        {state.busy ? (
          <LoaderCircle className="spin" />
        ) : (
          'SUBMIT REQUEST'
        )}
        <ArrowUpRight size={16} />
      </button>

      {state.message && (
        <p className={state.error ? 'form-message error' : 'form-message success'}>
          {state.message}
        </p>
      )}
    </form>
  );
}

export function Stat({ value, label }) {
  return (
    <div className="stat">
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

export function Feature({ number, title, body }) {
  return (
    <article className="feature">
      <span className="feature-number">{number}</span>
      <h3>{title}</h3>
      <p>{body}</p>
      <span className="feature-line" />
    </article>
  );
}
