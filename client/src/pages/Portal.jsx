
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { api } from '../lib/api';
import {
  ShieldCheck,
  LayoutDashboard,
  FolderKanban,
  FileText,
  LifeBuoy,
  LogOut,
  Users,
  Activity,
  Plus,
  LoaderCircle,
  Bell,
  LockKeyhole,
  RefreshCw,
  AlertTriangle,
  FileCheck2
} from 'lucide-react';
import { DeliveryPods } from '../components/DeliveryPods';

const date = value => value ? new Date(value).toLocaleDateString() : '—';
const statusLabel = value => String(value || '').replaceAll('_', ' ').toUpperCase();

export function Portal() {
  const [user, setUser] = useState(null);
  const [dashboard, setDashboard] = useState(null);
  const [section, setSection] = useState('overview');
  const [requests, setRequests] = useState([]);
  const [clients, setClients] = useState([]);
  const [users, setUsers] = useState([]);
  const [projects, setProjects] = useState([]);
  const [reports, setReports] = useState([]);
  const [logs, setLogs] = useState([]);
  const [tickets, setTickets] = useState([]);
  const [adminTickets, setAdminTickets] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const nav = useNavigate();

  const load = useCallback(async (initial = false) => {
    if (initial) setBusy(true);
    else setRefreshing(true);

    setError('');

    try {
      const me = await api('/me');
      setUser(me.user);

      const dash = await api('/dashboard');
      setDashboard(dash);

      if (me.user.role === 'admin') {
        const [r, c, u, p, rep, l, at, n] = await Promise.all([
          api('/admin/access-requests'),
          api('/admin/clients'),
          api('/admin/users'),
          api('/admin/projects'),
          api('/admin/reports'),
          api('/admin/audit-logs'),
          api('/admin/tickets'),
          api('/client/notifications')
        ]);

        setRequests(r.requests);
        setClients(c.clients);
        setUsers(u.users);
        setProjects(p.projects);
        setReports(rep.reports);
        setLogs(l.logs);
        setAdminTickets(at.tickets);
        setNotifications(n.notifications);
      } else {
        const [r, t, n] = await Promise.all([
          api('/client/reports'),
          api('/client/tickets'),
          api('/client/notifications')
        ]);

        setReports(r.reports);
        setTickets(t.tickets);
        setNotifications(n.notifications);
      }
    } catch (e) {
      setError(e.message || 'Unable to verify this account.');

      if (/multi-factor/i.test(e.message || '')) {
        await supabase.auth.signOut();
        nav('/admin/login');
      } else if (/authentication|session|active|approved/i.test(e.message || '')) {
        await supabase.auth.signOut();
        nav('/login');
      }
    } finally {
      setBusy(false);
      setRefreshing(false);
    }
  }, [nav]);

  useEffect(() => {
    load(true);
  }, [load]);

  async function signOut() {
    await supabase.auth.signOut();
    nav('/');
  }

  async function runAction(action) {
    try {
      setError('');
      await action();
      await load();
    } catch (e) {
      setError(e.message);
    }
  }

  async function review(id, decision) {
    await runAction(() => api(`/admin/access-requests/${id}/review`, {
      method: 'POST',
      body: JSON.stringify({
        decision,
        adminNote: decision === 'reject' ? 'Reviewed by administrator' : ''
      })
    }));
  }

  async function setClientStatus(id, status) {
    await runAction(() => api(`/admin/clients/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status })
    }));
  }

  async function setUserStatus(id, status) {
    await runAction(() => api(`/admin/users/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status })
    }));
  }

  async function markRead(id) {
    await runAction(() => api(`/client/notifications/${id}/read`, {
      method: 'PATCH'
    }));
  }

  if (busy) {
    return (
      <div className="portal-loading">
        <LoaderCircle className="spin" /> VERIFYING ACCESS...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="portal-loading">
        {error || 'Unable to load account.'}
        <Link to="/login">Return to login</Link>
      </div>
    );
  }

  const admin = user.role === 'admin';

  const navItems = admin
    ? [
        ['overview', 'Overview', LayoutDashboard],
        ['requests', 'Access requests', Users],
        ['clients', 'Clients & access', LockKeyhole],
        ['projects', 'Projects', FolderKanban],
        ['reports', 'Security reports', FileText],
        ['tickets', 'Support queue', LifeBuoy],
        ['notifications', 'Notifications', Bell],
        ['audit', 'Audit log', Activity],
        ['deliveries', 'Release & Delivery', FileCheck2]
      ]
    : [
        ['overview', 'Overview', LayoutDashboard],
        ['projects', 'Projects', FolderKanban],
        ['reports', 'Security reports', FileText],
        ['tickets', 'Support', LifeBuoy],
        ['notifications', 'Notifications', Bell],
        ['deliveries', 'Proof of Delivery', FileCheck2]
      ];

  return (
    <div className="portal">
      <aside className="portal-side">
        <Link to="/" className="portal-logo">
          <ShieldCheck /> IMPERIAL<span>/ PORTAL</span>
        </Link>

        <div className="portal-user">
          <span className="avatar">
            {user.full_name?.slice(0, 1) || 'I'}
          </span>
          <div>
            <b>{user.full_name || user.email}</b>
            <small>{admin ? 'ADMINISTRATOR' : 'CLIENT ACCESS'}</small>
          </div>
        </div>

        <nav>
          {navItems.map(([id, label, Icon]) => (
            <button
              key={id}
              className={section === id ? 'active' : ''}
              onClick={() => setSection(id)}
            >
              <Icon size={17} />
              {label}

              {id === 'requests' &&
                requests.filter(r => r.status === 'pending').length > 0 && (
                  <em>
                    {requests.filter(r => r.status === 'pending').length}
                  </em>
                )}

              {id === 'notifications' &&
                notifications.filter(n => !n.read_at).length > 0 && (
                  <em>
                    {notifications.filter(n => !n.read_at).length}
                  </em>
                )}
            </button>
          ))}
        </nav>

        {admin && (
          <Link className="admin-shortcut" to="/admin/login">
            ADMIN ENTRY ↗
          </Link>
        )}

        <button className="signout" onClick={signOut}>
          <LogOut size={17} /> SIGN OUT
        </button>
      </aside>

      <main className="portal-main">
        <header className="portal-top">
          <div>
            <span className="eyebrow">
              IMPERIAL TECHNOLOGY / {admin ? 'ADMINISTRATOR' : 'CLIENT'} WORKSPACE
            </span>
            <h1>{navItems.find(n => n[0] === section)?.[1] || 'Overview'}</h1>
          </div>

          <div className="portal-top-actions">
            <span className="secure-pill">
              <i /> SERVER VERIFIED
            </span>
            <button
              className="icon-action"
              onClick={() => load()}
              title="Refresh data"
            >
              <RefreshCw size={16} className={refreshing ? 'spin' : ''} />
            </button>
          </div>
        </header>

        {error && (
          <div className="portal-error" role="alert">
            <AlertTriangle size={16} />
            {error}
          </div>
        )}

        {section === 'overview' && (
          <>
            <div className="welcome-panel">
              <div>
                <span className="eyebrow">
                  {admin ? 'COMMAND CENTRE' : 'CLIENT WORKSPACE'}
                </span>
                <h2>
                  {admin ? 'CONTROL THE WORK.' : 'YOUR WORKSPACE,'}
                  <br />
                  <span className="lime">
                    {admin ? 'PROTECT THE STANDARD.' : 'IN ONE PLACE.'}
                  </span>
                </h2>
                <p>
                  {admin
                    ? 'Review access, manage delivery and maintain a clear operational record.'
                    : 'Your projects, security deliverables and support activity.'}
                </p>
              </div>
              <ShieldCheck size={72} />
            </div>

            <div className="portal-stats">
              {(admin
                ? [
                    ['PENDING REQUESTS', dashboard?.stats.pendingRequests],
                    ['ACTIVE CLIENTS', dashboard?.stats.clients],
                    ['PROJECTS', dashboard?.stats.projects],
                    ['OPEN TICKETS', dashboard?.stats.openTickets],
                    ['OPEN FINDINGS', dashboard?.stats.openFindings]
                  ]
                : [
                    ['PROJECTS', dashboard?.stats.projects],
                    ['PUBLISHED REPORTS', dashboard?.stats.reports],
                    ['SUPPORT TICKETS', dashboard?.stats.tickets]
                  ]
              ).map(x => (
                <div className="portal-stat" key={x[0]}>
                  <span>{x[0]}</span>
                  <b>{x[1] ?? 0}</b>
                </div>
              ))}
            </div>

            {admin ? (
              <>
                <section className="portal-panel">
                  <div className="panel-head">
                    <h3>RECENT ACCESS REQUESTS</h3>
                    <button onClick={() => setSection('requests')}>
                      VIEW QUEUE →
                    </button>
                  </div>
                  <RequestTable
                    rows={requests.filter(r => r.status === 'pending').slice(0, 5)}
                    review={review}
                  />
                </section>

                <section className="portal-panel">
                  <div className="panel-head">
                    <h3>RECENT SECURITY ACTIVITY</h3>
                    <button onClick={() => setSection('audit')}>
                      VIEW AUDIT →
                    </button>
                  </div>
                  <AuditTable rows={logs.slice(0, 6)} />
                </section>
              </>
            ) : (
              <>
                <ProjectList projects={dashboard?.projects || []} />
                <section className="portal-panel">
                  <div className="panel-head">
                    <h3>RECENT NOTIFICATIONS</h3>
                    <button onClick={() => setSection('notifications')}>
                      VIEW ALL →
                    </button>
                  </div>
                  <NotificationList
                    rows={notifications.slice(0, 4)}
                    markRead={markRead}
                  />
                </section>
              </>
            )}
          </>
        )}

        {section === 'requests' && admin && (
          <section className="portal-panel">
            <div className="panel-head">
              <h3>ACCESS REQUEST QUEUE</h3>
              <span>
                {requests.filter(r => r.status === 'pending').length} PENDING
              </span>
            </div>
            <RequestTable rows={requests} review={review} />
          </section>
        )}

        {section === 'clients' && admin && (
          <>
            <section className="portal-panel">
              <div className="panel-head">
                <h3>CLIENT WORKSPACES</h3>
                <span>{clients.length} RECORDS</span>
              </div>

              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>COMPANY</th>
                      <th>CONTACT</th>
                      <th>STATUS</th>
                      <th>CREATED</th>
                      <th>CONTROL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {clients.map(c => (
                      <tr key={c.id}>
                        <td><b>{c.company_name}</b></td>
                        <td>{c.email || '—'}</td>
                        <td>
                          <span className={`status-tag ${c.status}`}>
                            {c.status}
                          </span>
                        </td>
                        <td>{date(c.created_at)}</td>
                        <td>
                          <button
                            className="table-action"
                            onClick={() =>
                              setClientStatus(
                                c.id,
                                c.status === 'active' ? 'suspended' : 'active'
                              )
                            }
                          >
                            {c.status === 'active' ? 'SUSPEND' : 'REACTIVATE'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!clients.length && <Empty text="No client workspaces yet." />}
              </div>
            </section>

            <section className="portal-panel">
              <div className="panel-head">
                <h3>CLIENT USER ACCOUNTS</h3>
                <span>{users.length} USERS</span>
              </div>

              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>USER</th>
                      <th>COMPANY</th>
                      <th>ACCOUNT</th>
                      <th>CONTROL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map(u => (
                      <tr key={u.id}>
                        <td>
                          <b>{u.full_name}</b>
                          <small>{u.id.slice(0, 8)}…</small>
                        </td>
                        <td>{u.company_name || '—'}</td>
                        <td>
                          <span className={`status-tag ${u.status}`}>
                            {u.status}
                          </span>
                        </td>
                        <td>
                          <button
                            className="table-action"
                            onClick={() =>
                              setUserStatus(
                                u.id,
                                u.status === 'active' ? 'suspended' : 'active'
                              )
                            }
                          >
                            {u.status === 'active' ? 'SUSPEND' : 'REACTIVATE'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!users.length && <Empty text="No client user accounts." />}
              </div>
            </section>
          </>
        )}

        {section === 'projects' &&
          (admin ? (
            <AdminProjects
              clients={clients}
              projects={projects}
              onCreated={load}
              onUpdated={load}
            />
          ) : (
            <ProjectList projects={dashboard?.projects || []} />
          ))}

        {section === 'reports' &&
          (admin ? (
            <AdminReports
              projects={projects}
              reports={reports}
              onChanged={load}
            />
          ) : (
            <ClientReports reports={reports} />
          ))}

        {section === 'tickets' && admin && (
          <AdminTickets tickets={adminTickets} onChanged={load} />
        )}

        {section === 'audit' && admin && (
          <section className="portal-panel">
            <div className="panel-head">
              <h3>SECURITY & ADMINISTRATIVE EVENTS</h3>
              <span>LAST {logs.length} EVENTS</span>
            </div>
            <AuditTable rows={logs} />
          </section>
        )}

        {section === 'tickets' && !admin && (
          <section className="portal-panel">
            <div className="panel-head">
              <h3>SUPPORT REQUESTS</h3>
            </div>

            {tickets.length ? (
              tickets.map(t => (
                <div className="list-row" key={t.id}>
                  <LifeBuoy />
                  <div>
                    <b>{t.subject}</b>
                    <p>{t.description}</p>
                    <small>
                      {date(t.created_at)} · {t.priority.toUpperCase()}
                    </small>
                  </div>
                  <span className="status-tag">
                    {statusLabel(t.status)}
                  </span>
                </div>
              ))
            ) : (
              <Empty text="No support tickets yet." />
            )}

            <TicketForm
              projects={dashboard?.projects || []}
              onCreated={load}
            />
          </section>
        )}

        {section === 'notifications' && (
          <section className="portal-panel">
            <div className="panel-head">
              <h3>ACCOUNT NOTIFICATIONS</h3>
              <span>
                {notifications.filter(n => !n.read_at).length} UNREAD
              </span>
            </div>
            <NotificationList rows={notifications} markRead={markRead} />
          </section>
        )}

        {section === 'deliveries' && <DeliveryPods admin={admin} />}
      </main>
    </div>
  );
}

function RequestTable({ rows, review }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>APPLICANT</th>
            <th>COMPANY</th>
            <th>REASON</th>
            <th>STATUS</th>
            <th>ACTION</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.id}>
              <td>
                <b>{r.full_name}</b>
                <small>{r.email}</small>
              </td>
              <td>{r.company_name}</td>
              <td className="reason-cell">{r.reason}</td>
              <td>
                <span className={`status-tag ${r.status}`}>{r.status}</span>
              </td>
              <td>
                {r.status === 'pending' ? (
                  <div className="row-actions">
                    <button
                      className="approve"
                      onClick={() => review(r.id, 'approve')}
                    >
                      APPROVE
                    </button>
                    <button
                      className="reject"
                      onClick={() => review(r.id, 'reject')}
                    >
                      REJECT
                    </button>
                  </div>
                ) : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <Empty text="No access requests found." />}
    </div>
  );
}

function ProjectList({ projects }) {
  return (
    <section className="portal-panel">
      <div className="panel-head">
        <h3>YOUR PROJECTS</h3>
      </div>

      {projects.length ? (
        projects.map(p => (
          <div className="project-row" key={p.id}>
            <div>
              <b>{p.name}</b>
              <span>{statusLabel(p.status)}</span>
            </div>
            <div className="progress">
              <i style={{ width: `${p.progress}%` }} />
            </div>
            <small>{p.progress}%</small>
            {p.due_date && <small>DUE {date(p.due_date)}</small>}
          </div>
        ))
      ) : (
        <Empty text="No projects have been assigned to your account yet." />
      )}
    </section>
  );
}

function AdminProjects({ clients, projects, onCreated, onUpdated }) {
  const [form, setForm] = useState({
    clientId: '',
    name: '',
    description: '',
    status: 'planning',
    progress: 0
  });
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setMsg('');

    try {
      await api('/admin/projects', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          progress: Number(form.progress)
        })
      });

      setMsg('Project created and recorded.');
      setForm({
        clientId: '',
        name: '',
        description: '',
        status: 'planning',
        progress: 0
      });

      await onCreated();
    } catch (err) {
      setMsg(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function update(id, patch) {
    try {
      await api(`/admin/projects/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch)
      });
      await onUpdated();
    } catch (err) {
      setMsg(err.message);
    }
  }

  return (
    <>
      <section className="portal-panel">
        <div className="panel-head">
          <h3>CREATE PROJECT</h3>
        </div>

        <form className="admin-form" onSubmit={submit}>
          <label>
            Client workspace
            <select
              required
              value={form.clientId}
              onChange={e => setForm({ ...form, clientId: e.target.value })}
            >
              <option value="">Select client</option>
              {clients
                .filter(c => c.status === 'active')
                .map(c => (
                  <option value={c.id} key={c.id}>
                    {c.company_name}
                  </option>
                ))}
            </select>
          </label>

          <label>
            Project name
            <input
              required
              minLength="2"
              maxLength="120"
              value={form.name}
              onChange={e => setForm({ ...form, name: e.target.value })}
            />
          </label>

          <label>
            Description
            <textarea
              maxLength="3000"
              value={form.description}
              onChange={e => setForm({ ...form, description: e.target.value })}
            />
          </label>

          <label>
            Initial status
            <select
              value={form.status}
              onChange={e => setForm({ ...form, status: e.target.value })}
            >
              <option value="planning">Planning</option>
              <option value="active">Active</option>
              <option value="on_hold">On hold</option>
              <option value="completed">Completed</option>
            </select>
          </label>

          <button
            className="button"
            disabled={busy || !clients.some(c => c.status === 'active')}
          >
            {busy ? 'SAVING…' : <><Plus size={16} /> CREATE PROJECT</>}
          </button>

          {msg && <p role="status">{msg}</p>}
        </form>
      </section>

      <section className="portal-panel">
        <div className="panel-head">
          <h3>PROJECT REGISTER</h3>
          <span>{projects.length} PROJECTS</span>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>PROJECT</th>
                <th>CLIENT</th>
                <th>STATUS</th>
                <th>PROGRESS</th>
                <th>UPDATE</th>
              </tr>
            </thead>
            <tbody>
              {projects.map(p => (
                <tr key={p.id}>
                  <td>
                    <b>{p.name}</b>
                    <small>{p.id.slice(0, 8)}…</small>
                  </td>
                  <td>{p.clients?.company_name || '—'}</td>
                  <td>
                    <select
                      className="inline-select"
                      value={p.status}
                      onChange={e => update(p.id, { status: e.target.value })}
                    >
                      <option value="planning">Planning</option>
                      <option value="active">Active</option>
                      <option value="on_hold">On hold</option>
                      <option value="completed">Completed</option>
                      <option value="archived">Archived</option>
                    </select>
                  </td>
                  <td>{p.progress}%</td>
                  <td>
                    <select
                      className="inline-select"
                      value={p.progress}
                      onChange={e =>
                        update(p.id, { progress: Number(e.target.value) })
                      }
                    >
                      {[0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map(n => (
                        <option key={n} value={n}>{n}%</option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!projects.length && <Empty text="No projects created yet." />}
        </div>
      </section>
    </>
  );
}

function AdminTickets({ tickets, onChanged }) {
  const [msg, setMsg] = useState('');

  async function update(id, patch) {
    try {
      await api(`/admin/tickets/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch)
      });
      setMsg('Ticket updated.');
      await onChanged();
    } catch (e) {
      setMsg(e.message);
    }
  }

  return (
    <section className="portal-panel">
      <div className="panel-head">
        <h3>CLIENT SUPPORT QUEUE</h3>
        <span>{tickets.length} TICKETS</span>
      </div>

      {msg && <p role="status">{msg}</p>}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>REQUEST</th>
              <th>CLIENT / PROJECT</th>
              <th>PRIORITY</th>
              <th>STATUS</th>
            </tr>
          </thead>
          <tbody>
            {tickets.map(t => (
              <tr key={t.id}>
                <td>
                  <b>{t.subject}</b>
                  <small>{t.description}</small>
                  <small>{date(t.created_at)}</small>
                </td>
                <td>
                  {t.clients?.company_name || '—'}
                  <small>{t.projects?.name || 'General'}</small>
                </td>
                <td>
                  <select
                    className="inline-select"
                    value={t.priority}
                    onChange={e => update(t.id, { priority: e.target.value })}
                  >
                    <option value="low">Low</option>
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </td>
                <td>
                  <select
                    className="inline-select"
                    value={t.status}
                    onChange={e => update(t.id, { status: e.target.value })}
                  >
                    <option value="open">Open</option>
                    <option value="in_progress">In progress</option>
                    <option value="waiting_on_client">Waiting on client</option>
                    <option value="resolved">Resolved</option>
                    <option value="closed">Closed</option>
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!tickets.length && <Empty text="No support tickets received." />}
      </div>
    </section>
  );
}

function AdminReports({ projects, reports, onChanged }) {
  const [uploadReportId, setUploadReportId] = useState('');
  const [uploadFile, setUploadFile] = useState(null);
  const [form, setForm] = useState({
    projectId: '',
    title: '',
    summary: '',
    published: false
  });
  const [finding, setFinding] = useState({
    reportId: '',
    title: '',
    severity: 'medium',
    description: '',
    remediation: ''
  });
  const [managedReport, setManagedReport] = useState('');
  const [managedFindings, setManagedFindings] = useState([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function createReport(e) {
    e.preventDefault();
    setBusy(true);
    setMsg('');

    try {
      await api('/admin/reports', {
        method: 'POST',
        body: JSON.stringify(form)
      });

      setMsg('Security report created.');
      setForm({
        projectId: '',
        title: '',
        summary: '',
        published: false
      });
      await onChanged();
    } catch (err) {
      setMsg(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function createFinding(e) {
    e.preventDefault();
    setBusy(true);
    setMsg('');

    try {
      await api(`/admin/reports/${finding.reportId}/findings`, {
        method: 'POST',
        body: JSON.stringify(finding)
      });

      setMsg('Finding added to report.');
      setFinding({
        reportId: finding.reportId,
        title: '',
        severity: 'medium',
        description: '',
        remediation: ''
      });
      await onChanged();
    } catch (err) {
      setMsg(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function loadFindings(reportId) {
    setManagedReport(reportId);

    try {
      const result = await api(`/admin/reports/${reportId}/findings`);
      setManagedFindings(result.findings);
    } catch (err) {
      setMsg(err.message);
    }
  }

  async function updateFinding(id, status) {
    try {
      await api(`/admin/findings/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status })
      });
      await loadFindings(managedReport);
    } catch (err) {
      setMsg(err.message);
    }
  }

  async function uploadReportFile(e) {
    e.preventDefault();
    if (!uploadFile || !uploadReportId) return;

    setBusy(true);
    setMsg('');

    try {
      const ticket = await api(`/admin/reports/${uploadReportId}/upload-url`, {
        method: 'POST',
        body: JSON.stringify({
          fileName: uploadFile.name,
          contentType: uploadFile.type,
          size: uploadFile.size
        })
      });

      const { error: uploadError } = await supabase.storage
        .from('client-private')
        .uploadToSignedUrl(
          ticket.path,
          ticket.token,
          uploadFile,
          {
            contentType: uploadFile.type,
            upsert: false
          }
        );

      if (uploadError) throw uploadError;

      await api(`/admin/reports/${uploadReportId}/attach-file`, {
        method: 'POST',
        body: JSON.stringify({ path: ticket.path })
      });

      setMsg('Private report file uploaded and attached.');
      setUploadFile(null);
      await onChanged();
    } catch (err) {
      setMsg(err.message || 'Upload failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section className="portal-panel">
        <div className="panel-head">
          <h3>CREATE SECURITY REPORT</h3>
        </div>

        <form className="admin-form" onSubmit={createReport}>
          <label>
            Project
            <select
              required
              value={form.projectId}
              onChange={e => setForm({ ...form, projectId: e.target.value })}
            >
              <option value="">Select project</option>
              {projects.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name} — {p.clients?.company_name}
                </option>
              ))}
            </select>
          </label>

          <label>
            Report title
            <input
              required
              minLength="3"
              maxLength="180"
              value={form.title}
              onChange={e => setForm({ ...form, title: e.target.value })}
            />
          </label>

          <label>
            Executive summary
            <textarea
              maxLength="5000"
              value={form.summary}
              onChange={e => setForm({ ...form, summary: e.target.value })}
            />
          </label>

          <label className="check-label">
            <input
              type="checkbox"
              checked={form.published}
              onChange={e =>
                setForm({ ...form, published: e.target.checked })
              }
            />
            Publish immediately to assigned client
          </label>

          <button className="button" disabled={busy || !projects.length}>
            {busy ? 'SAVING…' : 'CREATE REPORT'}
          </button>
        </form>
      </section>

      <section className="portal-panel">
        <div className="panel-head">
          <h3>DOCUMENT A SECURITY FINDING</h3>
        </div>

        <form className="admin-form" onSubmit={createFinding}>
          <label>
            Report
            <select
              required
              value={finding.reportId}
              onChange={e =>
                setFinding({ ...finding, reportId: e.target.value })
              }
            >
              <option value="">Select report</option>
              {reports.map(r => (
                <option key={r.id} value={r.id}>{r.title}</option>
              ))}
            </select>
          </label>

          <label>
            Finding title
            <input
              required
              minLength="3"
              maxLength="180"
              value={finding.title}
              onChange={e =>
                setFinding({ ...finding, title: e.target.value })
              }
            />
          </label>

          <label>
            Severity
            <select
              value={finding.severity}
              onChange={e =>
                setFinding({ ...finding, severity: e.target.value })
              }
            >
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
              <option value="informational">Informational</option>
            </select>
          </label>

          <label>
            Technical description
            <textarea
              required
              minLength="10"
              maxLength="8000"
              value={finding.description}
              onChange={e =>
                setFinding({ ...finding, description: e.target.value })
              }
            />
          </label>

          <label>
            Remediation guidance
            <textarea
              maxLength="8000"
              value={finding.remediation}
              onChange={e =>
                setFinding({ ...finding, remediation: e.target.value })
              }
            />
          </label>

          <button className="button" disabled={busy || !reports.length}>
            ADD FINDING
          </button>

          {msg && <p role="status">{msg}</p>}
        </form>
      </section>

      <section className="portal-panel">
        <div className="panel-head">
          <h3>UPLOAD PRIVATE REPORT FILE</h3>
        </div>

        <form className="admin-form" onSubmit={uploadReportFile}>
          <label>
            Report
            <select
              required
              value={uploadReportId}
              onChange={e => setUploadReportId(e.target.value)}
            >
              <option value="">Select report</option>
              {reports.map(r => (
                <option key={r.id} value={r.id}>{r.title}</option>
              ))}
            </select>
          </label>

          <label>
            File (PDF, PNG, JPG, TXT or ZIP; max 15 MB)
            <input
              type="file"
              required
              accept=".pdf,.png,.jpg,.jpeg,.txt,.zip,application/pdf,image/png,image/jpeg,text/plain,application/zip"
              onChange={e => setUploadFile(e.target.files?.[0] || null)}
            />
          </label>

          <button
            className="button"
            disabled={busy || !uploadFile || !uploadReportId}
          >
            UPLOAD TO PRIVATE STORAGE
          </button>

          {msg && <p role="status">{msg}</p>}
        </form>
      </section>

      <section className="portal-panel">
        <div className="panel-head">
          <h3>SECURITY REPORT REGISTER</h3>
          <span>{reports.length} REPORTS</span>
        </div>

        {reports.map(r => (
          <div className="list-row" key={r.id}>
            <FileText />
            <div>
              <b>{r.title}</b>
              <p>
                {r.projects?.name || 'Project'} ·
                {' '}{r.projects?.clients?.company_name || 'Client'}
              </p>
            </div>
            <span className={`status-tag ${r.published ? 'active' : 'pending'}`}>
              {r.published ? 'PUBLISHED' : 'DRAFT'}
            </span>
            <div className="report-actions">
              <button
                className="table-action"
                onClick={() => loadFindings(r.id)}
              >
                FINDINGS
              </button>
              <button
                className="table-action"
                onClick={async () => {
                  try {
                    await api(`/admin/reports/${r.id}`, {
                      method: 'PATCH',
                      body: JSON.stringify({ published: !r.published })
                    });
                    await onChanged();
                  } catch (e) {
                    setMsg(e.message);
                  }
                }}
              >
                {r.published ? 'UNPUBLISH' : 'PUBLISH'}
              </button>
            </div>
          </div>
        ))}

        {!reports.length && <Empty text="No reports created." />}

        {managedReport && (
          <div className="findings-panel">
            <div className="panel-head">
              <h3>FINDING REGISTER</h3>
              <button onClick={() => setManagedReport('')}>CLOSE</button>
            </div>

            {managedFindings.map(f => (
              <div className="list-row" key={f.id}>
                <div>
                  <b>{f.title}</b>
                  <p>{f.description}</p>
                </div>
                <span className={`severity ${f.severity}`}>
                  {f.severity.toUpperCase()}
                </span>
                <select
                  className="inline-select"
                  value={f.status}
                  onChange={e => updateFinding(f.id, e.target.value)}
                >
                  <option value="open">Open</option>
                  <option value="accepted">Accepted</option>
                  <option value="remediated">Remediated</option>
                  <option value="verified">Verified</option>
                </select>
              </div>
            ))}

            {!managedFindings.length && (
              <Empty text="No findings recorded for this report." />
            )}
          </div>
        )}
      </section>
    </>
  );
}

function ClientReports({ reports }) {
  const [selected, setSelected] = useState(null);
  const [findings, setFindings] = useState([]);
  const [error, setError] = useState('');

  async function view(id) {
    setError('');
    setSelected(id);

    try {
      const r = await api(`/client/reports/${id}/findings`);
      setFindings(r.findings);
    } catch (e) {
      setError(e.message);
      setFindings([]);
    }
  }

  async function download(id) {
    try {
      const result = await api(`/client/reports/${id}/download`);
      window.location.assign(result.url);
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <section className="portal-panel">
      <div className="panel-head">
        <h3>PUBLISHED SECURITY REPORTS</h3>
      </div>

      {reports.length ? (
        reports.map(r => (
          <div className="list-row" key={r.id}>
            <FileText />
            <div>
              <b>{r.title}</b>
              <p>{r.summary}</p>
              <small>PUBLISHED {date(r.published_at)}</small>
            </div>
            <div className="report-actions">
              <button
                className="table-action"
                onClick={() => view(r.id)}
              >
                VIEW FINDINGS
              </button>
              {r.has_file && (
                <button
                  className="table-action"
                  onClick={() => download(r.id)}
                >
                  DOWNLOAD FILE
                </button>
              )}
            </div>
          </div>
        ))
      ) : (
        <Empty text="No reports have been published to your workspace yet." />
      )}

      {selected && (
        <div className="findings-panel">
          <div className="panel-head">
            <h3>TECHNICAL FINDINGS</h3>
            <button onClick={() => setSelected(null)}>CLOSE</button>
          </div>

          {error && <p className="form-message error">{error}</p>}

          {findings.map(f => (
            <article className="finding-card" key={f.id}>
              <div>
                <b>{f.title}</b>
                <span className={`severity ${f.severity}`}>
                  {f.severity.toUpperCase()}
                </span>
              </div>
              <p>{f.description}</p>
              {f.remediation && (
                <p><b>REMEDIATION:</b> {f.remediation}</p>
              )}
              <small>STATUS: {statusLabel(f.status)}</small>
            </article>
          ))}

          {!findings.length && !error && (
            <Empty text="No findings are recorded for this report." />
          )}
        </div>
      )}
    </section>
  );
}

function TicketForm({ projects, onCreated }) {
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [projectId, setProjectId] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setMsg('');

    try {
      await api('/client/tickets', {
        method: 'POST',
        body: JSON.stringify({
          subject,
          description,
          projectId: projectId || null
        })
      });

      setSubject('');
      setDescription('');
      setProjectId('');
      setMsg('Support request submitted.');
      await onCreated();
    } catch (err) {
      setMsg(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="admin-form" onSubmit={submit}>
      <h3>OPEN A SUPPORT REQUEST</h3>

      <label>
        Related project
        <select
          value={projectId}
          onChange={e => setProjectId(e.target.value)}
        >
          <option value="">General enquiry</option>
          {projects.map(p => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </label>

      <label>
        Subject
        <input
          required
          minLength="4"
          maxLength="160"
          value={subject}
          onChange={e => setSubject(e.target.value)}
        />
      </label>

      <label>
        Description
        <textarea
          required
          minLength="10"
          maxLength="3000"
          value={description}
          onChange={e => setDescription(e.target.value)}
        />
      </label>

      <button className="button" disabled={busy}>
        {busy ? 'SUBMITTING…' : 'SUBMIT TICKET'}
      </button>

      {msg && <p role="status">{msg}</p>}
    </form>
  );
}

function NotificationList({ rows, markRead }) {
  return rows.length ? (
    rows.map(n => (
      <div
        className={`list-row notification-row ${n.read_at ? 'read' : ''}`}
        key={n.id}
      >
        <Bell />
        <div>
          <b>{n.title}</b>
          <p>{n.body}</p>
          <small>{new Date(n.created_at).toLocaleString()}</small>
        </div>
        {!n.read_at && (
          <button
            className="table-action"
            onClick={() => markRead(n.id)}
          >
            MARK READ
          </button>
        )}
      </div>
    ))
  ) : (
    <Empty text="You're all caught up." />
  );
}

function AuditTable({ rows }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>EVENT</th>
            <th>ENTITY</th>
            <th>ACTOR</th>
            <th>DETAILS</th>
            <th>TIME</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(l => (
            <tr key={l.id}>
              <td>{l.action}</td>
              <td>{l.entity_type}</td>
              <td>{l.actor_id?.slice(0, 8) || 'SYSTEM'}</td>
              <td className="reason-cell">
                {JSON.stringify(l.metadata || {})}
              </td>
              <td>{new Date(l.created_at).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <Empty text="No audit events recorded yet." />}
    </div>
  );
}

function Empty({ text }) {
  return <div className="empty-state">{text}</div>;
}
