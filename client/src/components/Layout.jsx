
import React, { useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { ShieldCheck, ArrowUpRight, Menu, X } from 'lucide-react';

const links = [
  ['Services', '/services'],
  ['Security', '/security'],
  ['Methodology', '/methodology'],
  ['Work', '/work'],
  ['About', '/about'],
];

export function Layout() {
  const [open, setOpen] = useState(false);

  return (
    <div className="site-shell">
      <header className="topbar">
        <Link className="brand" to="/">
          <span className="brand-mark"><ShieldCheck size={22} /></span>
          <span>
            IMPERIAL
            <span className="brand-sub">TECHNOLOGY</span>
          </span>
        </Link>

        <nav className={open ? 'nav nav-open' : 'nav'}>
          {links.map(([label, path]) => (
            <NavLink key={path} to={path} onClick={() => setOpen(false)}>
              {label}
            </NavLink>
          ))}
        </nav>

        <div className="top-actions">
          <Link className="text-link" to="/login">CLIENT LOGIN</Link>
          <Link className="button button-small" to="/contact">
            START A PROJECT <ArrowUpRight size={15} />
          </Link>
        </div>

        <button
          className="mobile-toggle"
          onClick={() => setOpen(!open)}
          aria-label="Toggle menu"
          aria-expanded={open}
        >
          {open ? <X /> : <Menu />}
        </button>
      </header>

      <main>
        <Outlet />
      </main>

      <footer className="footer">
        <div>
          <Link className="brand" to="/">
            <span className="brand-mark"><ShieldCheck size={22} /></span>
            <span>
              IMPERIAL
              <span className="brand-sub">TECHNOLOGY</span>
            </span>
          </Link>
          <p className="muted">
            Engineering that moves business forward.
            <br />
            Security that keeps it there.
          </p>
        </div>

        <div className="footer-links">
          <Link to="/services">Services</Link>
          <Link to="/security">Security</Link>
          <Link to="/contact">Contact</Link>
          <Link to="/privacy">Privacy</Link>
          <Link to="/terms">Terms</Link>
          <Link to="/login">Client portal</Link>
          <Link to="/admin/login">Admin entry</Link>
        </div>

        <div className="footer-bottom">
          <span>© {new Date().getFullYear()} Imperial Technology</span>
          <span>BUILD LOUD. DEFEND HARD. SHIP TRANSPARENTLY.</span>
        </div>
      </footer>
    </div>
  );
}
