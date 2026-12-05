
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { Layout } from './components/Layout';
import {
  Home,
  Services,
  Security,
  Methodology,
  Work,
  About,
  Contact,
  Privacy,
  Terms
} from './pages/PublicPages';
import { Login, AdminLogin } from './pages/AuthPages';
import {
  ForgotPassword,
  ResetPassword
} from './pages/PasswordRecovery';
import { Portal } from './pages/Portal';
import './styles.css';
import './password-recovery.css';

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="/services" element={<Services />} />
          <Route path="/security" element={<Security />} />
          <Route path="/methodology" element={<Methodology />} />
          <Route path="/work" element={<Work />} />
          <Route path="/about" element={<About />} />
          <Route path="/contact" element={<Contact />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/terms" element={<Terms />} />
        </Route>

        <Route path="/login" element={<Login />} />
        <Route path="/admin/login" element={<AdminLogin />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/portal" element={<Portal />} />

        <Route
          path="*"
          element={
            <div className="not-found">
              <h1>404<span className="lime">.</span></h1>
              <a href="/">RETURN HOME ↗</a>
            </div>
          }
        />
      </Routes>
    </BrowserRouter>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
