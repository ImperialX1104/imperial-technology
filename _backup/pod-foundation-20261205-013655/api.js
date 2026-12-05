import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { adminDb } from '../lib/supabase.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { clientPodRouter, adminPodRouter } from './pods.js';

const router = Router();
const uuid = z.string().uuid();
const accessSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(254).transform(v => v.toLowerCase()),
  companyName: z.string().trim().min(2).max(120),
  website: z.string().trim().max(200).optional().or(z.literal('')),
  reason: z.string().trim().min(20).max(1500)
});
const reviewSchema = z.object({ decision: z.enum(['approve', 'reject']), adminNote: z.string().trim().max(1000).optional().default('') });
const projectSchema = z.object({ clientId: uuid, name: z.string().trim().min(2).max(120), description: z.string().trim().max(3000).optional().default(''), status: z.enum(['planning','active','on_hold','completed','archived']).default('planning'), progress: z.number().int().min(0).max(100).default(0), dueDate: z.iso.date().nullable().optional() });
const reportSchema = z.object({ projectId: uuid, title: z.string().trim().min(3).max(180), summary: z.string().trim().max(5000).default(''), published: z.boolean().default(false) });
const findingSchema = z.object({ title: z.string().trim().min(3).max(180), severity: z.enum(['critical','high','medium','low','informational']), status: z.enum(['open','accepted','remediated','verified']).default('open'), description: z.string().trim().min(10).max(8000), remediation: z.string().trim().max(8000).default('') });
const ticketSchema = z.object({ subject: z.string().trim().min(4).max(160), description: z.string().trim().min(10).max(3000), priority: z.enum(['low','normal','high','urgent']).default('normal'), projectId: uuid.nullable().optional() });
const statusSchema = z.object({ status: z.enum(['active','suspended','archived']) });

async function audit(actorId, action, entityType, entityId, metadata = {}) {
  const { error } = await adminDb.from('audit_logs').insert({ actor_id: actorId || null, action, entity_type: entityType, entity_id: entityId || null, metadata });
  if (error) throw error;
}
async function clientIdsFor(userId) {
  const { data, error } = await adminDb.from('client_members').select('client_id,clients!inner(status)').eq('user_id', userId).eq('clients.status', 'active');
  if (error) throw error;
  return (data || []).map(row => row.client_id);
}
async function notifyUsers(userIds, title, body) {
  const uniqueIds = [...new Set((userIds || []).filter(Boolean))];
  if (!uniqueIds.length) return;
  const { error } = await adminDb.from('notifications').insert(uniqueIds.map(user_id => ({ user_id, title, body })));
  if (error) throw error;
}
async function notifyClient(clientId, title, body) {
  const { data, error } = await adminDb.from('client_members').select('user_id').eq('client_id', clientId);
  if (error) throw error;
  await notifyUsers((data || []).map(row => row.user_id), title, body);
}
async function notifyAdmins(title, body) {
  const { data, error } = await adminDb.from('profiles').select('id').eq('role', 'admin').eq('status', 'active');
  if (error) throw error;
  await notifyUsers((data || []).map(row => row.id), title, body);
}
function invalid(res, parsed, message = 'Invalid request data.') {
  return res.status(400).json({ error: message, details: parsed.error.flatten().fieldErrors });
}

router.get('/health', (_req, res) => res.json({ status: 'ok', service: 'imperial-technology-api', timestamp: new Date().toISOString() }));

router.post('/access-requests', async (req, res, next) => {
  try {
    const parsed = accessSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed, 'Please check the submitted information.');
    const { data, error } = await adminDb.from('access_requests').insert({
      full_name: parsed.data.fullName, email: parsed.data.email, company_name: parsed.data.companyName,
      website: parsed.data.website || null, reason: parsed.data.reason
    }).select('id').single();
    if (error) {
      if (error.code === '23505') return res.status(409).json({ error: 'An active request for this email already exists.' });
      throw error;
    }
    await audit(null, 'access_request.created', 'access_request', data.id);
    res.status(201).json({ message: 'Request received. Access is granted only after administrator review.' });
  } catch (err) { next(err); }
});

router.use(requireAuth);
router.use(clientPodRouter);
router.get('/me', (req, res) => res.json({ user: req.user }));

router.get('/dashboard', async (req, res, next) => {
  try {
    if (req.user.role === 'admin') {
      if (req.authLevel !== 'aal2') return res.status(403).json({ error: 'Administrator multi-factor verification is required.', code: 'MFA_REQUIRED' });
      const [requests, clients, projects, tickets, findings] = await Promise.all([
        adminDb.from('access_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
        adminDb.from('clients').select('id', { count: 'exact', head: true }).eq('status', 'active'),
        adminDb.from('projects').select('id', { count: 'exact', head: true }),
        adminDb.from('support_tickets').select('id', { count: 'exact', head: true }).in('status', ['open','in_progress','waiting_on_client']),
        adminDb.from('vulnerabilities').select('id', { count: 'exact', head: true }).in('status', ['open','accepted'])
      ]);
      for (const result of [requests, clients, projects, tickets, findings]) if (result.error) throw result.error;
      return res.json({ role: 'admin', stats: { pendingRequests: requests.count || 0, clients: clients.count || 0, projects: projects.count || 0, openTickets: tickets.count || 0, openFindings: findings.count || 0 } });
    }
    const ids = await clientIdsFor(req.user.id);
    if (!ids.length) return res.json({ role: 'client', stats: { projects: 0, reports: 0, tickets: 0 }, projects: [] });
    const [projects, tickets] = await Promise.all([
      adminDb.from('projects').select('id,name,status,progress,due_date,client_id,created_at').in('client_id', ids).order('created_at', { ascending: false }),
      adminDb.from('support_tickets').select('id,status').in('client_id', ids)
    ]);
    if (projects.error) throw projects.error;
    if (tickets.error) throw tickets.error;
    const projectIds = (projects.data || []).map(p => p.id);
    let reports = { data: [] };
    if (projectIds.length) reports = await adminDb.from('security_reports').select('id').in('project_id', projectIds).eq('published', true);
    if (reports.error) throw reports.error;
    res.json({ role: 'client', stats: { projects: projects.data?.length || 0, reports: reports.data?.length || 0, tickets: tickets.data?.length || 0 }, projects: projects.data || [] });
  } catch (err) { next(err); }
});

router.get('/client/reports', async (req, res, next) => {
  try {
    const ids = await clientIdsFor(req.user.id);
    if (!ids.length) return res.json({ reports: [] });
    const { data: projects, error: pErr } = await adminDb.from('projects').select('id').in('client_id', ids);
    if (pErr) throw pErr;
    const projectIds = (projects || []).map(p => p.id);
    if (!projectIds.length) return res.json({ reports: [] });
    const { data, error } = await adminDb.from('security_reports').select('id,title,summary,published_at,project_id,report_storage_path').in('project_id', projectIds).eq('published', true).order('published_at', { ascending: false });
    if (error) throw error;
    res.json({ reports: (data || []).map(({ report_storage_path, ...report }) => ({ ...report, has_file: Boolean(report_storage_path) })) });
  } catch (err) { next(err); }
});

router.get('/client/reports/:id/findings', async (req, res, next) => {
  try {
    if (!uuid.safeParse(req.params.id).success) return res.status(404).json({ error: 'Report not found.' });
    const ids = await clientIdsFor(req.user.id);
    const { data: projects, error: pErr } = await adminDb.from('projects').select('id').in('client_id', ids);
    if (pErr) throw pErr;
    const projectIds = (projects || []).map(p => p.id);
    if (!projectIds.length) return res.status(404).json({ error: 'Report not found.' });
    const { data: report, error: rErr } = await adminDb.from('security_reports').select('id').eq('id', req.params.id).eq('published', true).in('project_id', projectIds).maybeSingle();
    if (rErr) throw rErr;
    if (!report) return res.status(404).json({ error: 'Report not found.' });
    const { data, error } = await adminDb.from('vulnerabilities').select('id,title,severity,status,description,remediation,created_at').eq('report_id', report.id).order('created_at', { ascending: false });
    if (error) throw error;
    res.json({ findings: data || [] });
  } catch (err) { next(err); }
});

router.get('/client/tickets', async (req, res, next) => {
  try {
    const ids = await clientIdsFor(req.user.id);
    if (!ids.length) return res.json({ tickets: [] });
    const { data, error } = await adminDb.from('support_tickets').select('id,subject,description,status,priority,created_at,updated_at,project_id').in('client_id', ids).order('created_at', { ascending: false });
    if (error) throw error;
    res.json({ tickets: data || [] });
  } catch (err) { next(err); }
});

router.post('/client/tickets', async (req, res, next) => {
  try {
    const parsed = ticketSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed, 'Please provide a valid subject and description.');
    const ids = await clientIdsFor(req.user.id);
    if (!ids.length) return res.status(403).json({ error: 'No active client workspace is assigned to this account.' });
    let targetClientId = ids[0];
    if (parsed.data.projectId) {
      const { data: project, error: projectError } = await adminDb.from('projects').select('id,client_id').eq('id', parsed.data.projectId).in('client_id', ids).maybeSingle();
      if (projectError) throw projectError;
      if (!project) return res.status(404).json({ error: 'Project not found in your workspace.' });
      targetClientId = project.client_id;
    }
    const { data, error } = await adminDb.from('support_tickets').insert({ client_id: targetClientId, project_id: parsed.data.projectId || null, created_by: req.user.id, subject: parsed.data.subject, description: parsed.data.description, priority: parsed.data.priority }).select('id').single();
    if (error) throw error;
    await audit(req.user.id, 'ticket.created', 'support_ticket', data.id);
    await notifyAdmins('New client support ticket', `A client submitted: ${parsed.data.subject}`);
    res.status(201).json({ message: 'Support request submitted.', id: data.id });
  } catch (err) { next(err); }
});

router.get('/client/notifications', async (req, res, next) => {
  try {
    const { data, error } = await adminDb.from('notifications').select('id,title,body,read_at,created_at').eq('user_id', req.user.id).order('created_at', { ascending: false }).limit(50);
    if (error) throw error;
    res.json({ notifications: data || [] });
  } catch (err) { next(err); }
});
router.patch('/client/notifications/:id/read', async (req, res, next) => {
  try {
    if (!uuid.safeParse(req.params.id).success) return res.status(404).json({ error: 'Notification not found.' });
    const { data, error } = await adminDb.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', req.params.id).eq('user_id', req.user.id).select('id').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Notification not found.' });
    res.json({ message: 'Notification marked as read.' });
  } catch (err) { next(err); }
});

// Administrator-only routes. Every mutation is validated and recorded.
router.use('/admin', requireAdmin);
router.use('/admin', adminPodRouter);
router.get('/admin/access-requests', async (_req, res, next) => {
  try { const { data, error } = await adminDb.from('access_requests').select('*').order('created_at', { ascending: false }).limit(100); if (error) throw error; res.json({ requests: data || [] }); }
  catch (err) { next(err); }
});
router.post('/admin/access-requests/:id/review', async (req, res, next) => {
  try {
    if (!uuid.safeParse(req.params.id).success) return res.status(404).json({ error: 'Access request not found.' });
    const parsed = reviewSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed, 'Invalid review decision.');
    const { data: request, error: findError } = await adminDb.from('access_requests').select('*').eq('id', req.params.id).maybeSingle();
    if (findError) throw findError;
    if (!request) return res.status(404).json({ error: 'Access request not found.' });
    if (request.status !== 'pending') return res.status(409).json({ error: 'This request has already been reviewed.' });
    if (parsed.data.decision === 'reject') {
      const { data, error } = await adminDb.from('access_requests').update({ status: 'rejected', reviewed_by: req.user.id, reviewed_at: new Date().toISOString(), admin_note: parsed.data.adminNote }).eq('id', request.id).eq('status', 'pending').select('id').maybeSingle();
      if (error) throw error;
      if (!data) return res.status(409).json({ error: 'Request was already processed.' });
      await audit(req.user.id, 'access_request.rejected', 'access_request', request.id);
      return res.json({ message: 'Request rejected.' });
    }
    const { data: invited, error: inviteError } = await adminDb.auth.admin.inviteUserByEmail(request.email, { data: { full_name: request.full_name, company_name: request.company_name } });
    if (inviteError) throw inviteError;
    const userId = invited.user.id;
    const { data: approval, error: approvalError } = await adminDb.rpc('complete_client_approval', {
      p_request_id: request.id, p_user_id: userId, p_admin_id: req.user.id, p_admin_note: parsed.data.adminNote
    });
    if (approvalError) {
      // Avoid leaving an invited Auth identity without its approved workspace.
      await adminDb.auth.admin.deleteUser(userId);
      throw approvalError;
    }
    await audit(req.user.id, 'access_request.approved', 'access_request', request.id, { clientId: approval.client_id });
    await notifyUsers([userId], 'Client workspace activated', 'Your Imperial Technology client workspace is ready. Sign in to view your engagement.');
    res.json({ message: 'Client invited and access approved. Confirm email delivery is configured in Supabase.' });
  } catch (err) { next(err); }
});

router.get('/admin/clients', async (_req, res, next) => {
  try { const { data, error } = await adminDb.from('clients').select('id,name,company_name,email,status,created_at,primary_contact').order('created_at', { ascending: false }); if (error) throw error; res.json({ clients: data || [] }); }
  catch (err) { next(err); }
});
router.patch('/admin/clients/:id/status', async (req, res, next) => {
  try {
    if (!uuid.safeParse(req.params.id).success) return res.status(404).json({ error: 'Client not found.' });
    const parsed = statusSchema.safeParse(req.body);
    if (!parsed.success || parsed.data.status === 'archived') return res.status(400).json({ error: 'Client status must be active or suspended.' });
    const { data, error } = await adminDb.from('clients').update({ status: parsed.data.status }).eq('id', req.params.id).select('id,status').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Client not found.' });
    await audit(req.user.id, `client.${data.status}`, 'client', data.id);
    res.json({ client: data });
  } catch (err) { next(err); }
});
router.patch('/admin/users/:id/status', async (req, res, next) => {
  try {
    if (!uuid.safeParse(req.params.id).success) return res.status(404).json({ error: 'User not found.' });
    if (req.params.id === req.user.id) return res.status(400).json({ error: 'Administrators cannot suspend their own active session.' });
    const parsed = z.object({ status: z.enum(['active','suspended']) }).safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed);
    const { data, error } = await adminDb.from('profiles').update({ status: parsed.data.status }).eq('id', req.params.id).eq('role', 'client').select('id,status').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Client user not found.' });
    await audit(req.user.id, `user.${data.status}`, 'profile', data.id);
    res.json({ user: data });
  } catch (err) { next(err); }
});
router.get('/admin/tickets', async (_req, res, next) => {
  try {
    const { data, error } = await adminDb.from('support_tickets').select('id,subject,description,status,priority,created_at,updated_at,client_id,clients(company_name),projects(name)').order('created_at', { ascending: false }).limit(250);
    if (error) throw error;
    res.json({ tickets: data || [] });
  } catch (err) { next(err); }
});
router.patch('/admin/tickets/:id', async (req, res, next) => {
  try {
    if (!uuid.safeParse(req.params.id).success) return res.status(404).json({ error: 'Ticket not found.' });
    const parsed = z.object({ status: z.enum(['open','in_progress','waiting_on_client','resolved','closed']).optional(), priority: z.enum(['low','normal','high','urgent']).optional() }).strict().refine(v => Object.keys(v).length > 0).safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed);
    const { data, error } = await adminDb.from('support_tickets').update({ ...parsed.data, updated_at: new Date().toISOString() }).eq('id', req.params.id).select('id,status,priority,created_by').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Ticket not found.' });
    await audit(req.user.id, 'ticket.updated', 'support_ticket', data.id, parsed.data);
    await notifyUsers([data.created_by], 'Support ticket updated', `Your support ticket status is now ${data.status.replaceAll('_', ' ')}.`);
    res.json({ ticket: data });
  } catch (err) { next(err); }
});
router.get('/admin/users', async (_req, res, next) => {
  try {
    const { data, error } = await adminDb.from('profiles').select('id,full_name,company_name,role,status,created_at').eq('role', 'client').order('created_at', { ascending: false }).limit(250);
    if (error) throw error;
    res.json({ users: data || [] });
  } catch (err) { next(err); }
});
router.get('/admin/reports', async (_req, res, next) => {
  try {
    const { data, error } = await adminDb.from('security_reports').select('id,title,summary,published,published_at,project_id,projects(name,client_id,clients(company_name))').order('created_at', { ascending: false }).limit(250);
    if (error) throw error;
    res.json({ reports: data || [] });
  } catch (err) { next(err); }
});
router.get('/admin/projects', async (_req, res, next) => {
  try { const { data, error } = await adminDb.from('projects').select('id,name,description,status,progress,due_date,client_id,clients(company_name)').order('created_at', { ascending: false }); if (error) throw error; res.json({ projects: data || [] }); }
  catch (err) { next(err); }
});
router.post('/admin/projects', async (req, res, next) => {
  try {
    const parsed = projectSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed, 'Invalid project details.');
    const { data: client, error: clientError } = await adminDb.from('clients').select('id').eq('id', parsed.data.clientId).eq('status', 'active').maybeSingle();
    if (clientError) throw clientError;
    if (!client) return res.status(404).json({ error: 'Active client workspace not found.' });
    const { data, error } = await adminDb.from('projects').insert({ client_id: parsed.data.clientId, name: parsed.data.name, description: parsed.data.description, status: parsed.data.status, progress: parsed.data.progress, due_date: parsed.data.dueDate || null }).select('id,name,status,progress').single();
    if (error) throw error;
    await audit(req.user.id, 'project.created', 'project', data.id);
    await notifyClient(parsed.data.clientId, 'New project assigned', `A project has been added to your workspace: ${data.name}`);
    res.status(201).json({ project: data });
  } catch (err) { next(err); }
});
router.patch('/admin/projects/:id', async (req, res, next) => {
  try {
    if (!uuid.safeParse(req.params.id).success) return res.status(404).json({ error: 'Project not found.' });
    const parsed = z.object({ status: z.enum(['planning','active','on_hold','completed','archived']).optional(), progress: z.number().int().min(0).max(100).optional(), dueDate: z.iso.date().nullable().optional(), description: z.string().trim().max(3000).optional() }).strict().refine(v => Object.keys(v).length > 0).safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed);
    const patch = { ...(parsed.data.status ? { status: parsed.data.status } : {}), ...(parsed.data.progress !== undefined ? { progress: parsed.data.progress } : {}), ...(parsed.data.dueDate !== undefined ? { due_date: parsed.data.dueDate } : {}), ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}) };
    const { data, error } = await adminDb.from('projects').update(patch).eq('id', req.params.id).select('id,name,status,progress,due_date').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Project not found.' });
    await audit(req.user.id, 'project.updated', 'project', data.id, patch);
    const { data: projectOwner, error: ownerError } = await adminDb.from('projects').select('client_id').eq('id', data.id).single();
    if (ownerError) throw ownerError;
    await notifyClient(projectOwner.client_id, 'Project updated', `Project ${data.name} has a status or progress update.`);
    res.json({ project: data });
  } catch (err) { next(err); }
});
router.post('/admin/reports', async (req, res, next) => {
  try {
    const parsed = reportSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed);
    const { data: project, error: projectError } = await adminDb.from('projects').select('id,client_id').eq('id', parsed.data.projectId).maybeSingle();
    if (projectError) throw projectError;
    if (!project) return res.status(404).json({ error: 'Project not found.' });
    const { data, error } = await adminDb.from('security_reports').insert({ project_id: parsed.data.projectId, title: parsed.data.title, summary: parsed.data.summary, published: parsed.data.published, published_at: parsed.data.published ? new Date().toISOString() : null }).select('id,title,published').single();
    if (error) throw error;
    await audit(req.user.id, 'security_report.created', 'security_report', data.id);
    if (parsed.data.published) await notifyClient(project.client_id, 'Security report published', `A security report is now available: ${data.title}`);
    res.status(201).json({ report: data });
  } catch (err) { next(err); }
});
router.patch('/admin/reports/:id', async (req, res, next) => {
  try {
    if (!uuid.safeParse(req.params.id).success) return res.status(404).json({ error: 'Report not found.' });
    const parsed = z.object({ published: z.boolean() }).strict().safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed);
    const patch = { published: parsed.data.published, published_at: parsed.data.published ? new Date().toISOString() : null };
    const { data, error } = await adminDb.from('security_reports').update(patch).eq('id', req.params.id).select('id,title,published,published_at,project_id,projects(client_id)').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Report not found.' });
    await audit(req.user.id, parsed.data.published ? 'security_report.published' : 'security_report.unpublished', 'security_report', data.id);
    if (parsed.data.published) await notifyClient(data.projects.client_id, 'Security report published', `A security report is now available: ${data.title}`);
    res.json({ report: data });
  } catch (err) { next(err); }
});
router.post('/admin/reports/:id/upload-url', async (req, res, next) => {
  try {
    if (!uuid.safeParse(req.params.id).success) return res.status(404).json({ error: 'Report not found.' });
    const parsed = z.object({ fileName: z.string().trim().min(1).max(180), contentType: z.enum(['application/pdf','image/png','image/jpeg','text/plain','application/zip']), size: z.number().int().positive().max(15 * 1024 * 1024) }).safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed, 'File must be an allowed type and no larger than 15 MB.');
    const { data: report, error: reportError } = await adminDb.from('security_reports').select('id,project_id,projects(id,client_id)').eq('id', req.params.id).maybeSingle();
    if (reportError) throw reportError;
    if (!report) return res.status(404).json({ error: 'Report not found.' });
    const safeName = parsed.data.fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120);
    const path = `${report.projects.client_id}/${report.project_id}/${report.id}/${randomUUID()}-${safeName}`;
    const { data, error } = await adminDb.storage.from('client-private').createSignedUploadUrl(path, { upsert: false });
    if (error) throw error;
    await audit(req.user.id, 'report.file_upload_url_issued', 'security_report', report.id, { contentType: parsed.data.contentType, size: parsed.data.size });
    res.json({ path, token: data.token, signedUrl: data.signedUrl, bucket: 'client-private' });
  } catch (err) { next(err); }
});
router.post('/admin/reports/:id/attach-file', async (req, res, next) => {
  try {
    if (!uuid.safeParse(req.params.id).success) return res.status(404).json({ error: 'Report not found.' });
    const parsed = z.object({ path: z.string().min(1).max(600) }).safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed);
    const { data: report, error: reportError } = await adminDb.from('security_reports').select('id,project_id,projects(client_id)').eq('id', req.params.id).maybeSingle();
    if (reportError) throw reportError;
    if (!report) return res.status(404).json({ error: 'Report not found.' });
    const expectedPrefix = `${report.projects.client_id}/${report.project_id}/${report.id}/`;
    if (!parsed.data.path.startsWith(expectedPrefix) || parsed.data.path.includes('..')) return res.status(400).json({ error: 'File path does not belong to this report.' });
    const { data: objects, error: listError } = await adminDb.storage.from('client-private').list(expectedPrefix, { limit: 100 });
    if (listError) throw listError;
    const fileName = parsed.data.path.slice(expectedPrefix.length);
    if (!objects?.some(object => object.name === fileName)) return res.status(404).json({ error: 'Uploaded file was not found.' });
    const { error } = await adminDb.from('security_reports').update({ report_storage_path: parsed.data.path }).eq('id', report.id);
    if (error) throw error;
    await audit(req.user.id, 'report.file_attached', 'security_report', report.id);
    res.json({ message: 'Report file attached.' });
  } catch (err) { next(err); }
});
router.get('/client/reports/:id/download', async (req, res, next) => {
  try {
    if (!uuid.safeParse(req.params.id).success) return res.status(404).json({ error: 'Report not found.' });
    const ids = await clientIdsFor(req.user.id);
    const { data: projects, error: pErr } = await adminDb.from('projects').select('id').in('client_id', ids);
    if (pErr) throw pErr;
    const projectIds = (projects || []).map(p => p.id);
    if (!projectIds.length) return res.status(404).json({ error: 'Report not found.' });
    const { data: report, error } = await adminDb.from('security_reports').select('id,report_storage_path').eq('id', req.params.id).eq('published', true).in('project_id', projectIds).maybeSingle();
    if (error) throw error;
    if (!report?.report_storage_path) return res.status(404).json({ error: 'Published report file not found.' });
    const { data: signed, error: signedError } = await adminDb.storage.from('client-private').createSignedUrl(report.report_storage_path, 60);
    if (signedError) throw signedError;
    res.json({ url: signed.signedUrl, expiresIn: 60 });
  } catch (err) { next(err); }
});

router.post('/admin/reports/:id/findings', async (req, res, next) => {
  try {
    if (!uuid.safeParse(req.params.id).success) return res.status(404).json({ error: 'Report not found.' });
    const parsed = findingSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed);
    const { data: report, error: reportError } = await adminDb.from('security_reports').select('id').eq('id', req.params.id).maybeSingle();
    if (reportError) throw reportError;
    if (!report) return res.status(404).json({ error: 'Report not found.' });
    const { data, error } = await adminDb.from('vulnerabilities').insert({ report_id: report.id, ...parsed.data }).select('id,title,severity,status').single();
    if (error) throw error;
    await audit(req.user.id, 'finding.created', 'vulnerability', data.id, { reportId: report.id, severity: data.severity });
    res.status(201).json({ finding: data });
  } catch (err) { next(err); }
});
router.get('/admin/reports/:id/findings', async (req, res, next) => {
  try {
    if (!uuid.safeParse(req.params.id).success) return res.status(404).json({ error: 'Report not found.' });
    const { data: report, error: reportError } = await adminDb.from('security_reports').select('id').eq('id', req.params.id).maybeSingle();
    if (reportError) throw reportError;
    if (!report) return res.status(404).json({ error: 'Report not found.' });
    const { data, error } = await adminDb.from('vulnerabilities').select('id,title,severity,status,description,remediation,created_at').eq('report_id', report.id).order('created_at', { ascending: false });
    if (error) throw error;
    res.json({ findings: data || [] });
  } catch (err) { next(err); }
});
router.patch('/admin/findings/:id', async (req, res, next) => {
  try {
    if (!uuid.safeParse(req.params.id).success) return res.status(404).json({ error: 'Finding not found.' });
    const parsed = z.object({ status: z.enum(['open','accepted','remediated','verified']).optional(), remediation: z.string().trim().max(8000).optional() }).strict().refine(v => Object.keys(v).length > 0).safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed);
    const { data, error } = await adminDb.from('vulnerabilities').update(parsed.data).eq('id', req.params.id).select('id,status').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Finding not found.' });
    await audit(req.user.id, 'finding.updated', 'vulnerability', data.id, parsed.data);
    res.json({ finding: data });
  } catch (err) { next(err); }
});
router.get('/admin/audit-logs', async (_req, res, next) => {
  try { const { data, error } = await adminDb.from('audit_logs').select('id,actor_id,action,entity_type,entity_id,metadata,created_at').order('created_at', { ascending: false }).limit(200); if (error) throw error; res.json({ logs: data || [] }); }
  catch (err) { next(err); }
});

export default router;

