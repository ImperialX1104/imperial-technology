
import { Router } from 'express';
import { randomUUID, createHash } from 'node:crypto';
import { z } from 'zod';
import { adminDb } from '../lib/supabase.js';

export const clientPodRouter = Router();
export const adminPodRouter = Router();

const uuidSchema = z.string().uuid();

const decisionSchema = z.discriminatedUnion('decision', [
  z.object({
    decision: z.literal('accepted')
  }).strict(),

  z.object({
    decision: z.literal('changes_requested'),
    feedback: z.string().trim().min(10).max(3000)
  }).strict()
]);

const allowedEvidenceMimes = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'text/plain',
  'application/zip'
];

const podFields = [
  'id',
  'reference',
  'project_id',
  'client_id',
  'deployment_event_id',
  'environment',
  'repository',
  'branch',
  'commit_sha',
  'delivery_status',
  'summary',
  'client_feedback',
  'accepted_by',
  'accepted_at',
  'changes_requested_by',
  'changes_requested_at',
  'created_at',
  'updated_at'
].join(',');

const evidenceFields = [
  'id',
  'pod_id',
  'file_name',
  'mime_type',
  'file_size_bytes',
  'sha256',
  'created_at'
].join(',');

const MAX_EVIDENCE_SIZE = 15 * 1024 * 1024;
const UPLOAD_INTENT_TTL_MS = 15 * 60 * 1000;

// =========================================================
// SHARED HELPERS
// =========================================================

async function getClientIds(userId) {
  // The existing schema has no client_members.status column.
  // Membership is restricted to active clients.
  const { data, error } = await adminDb
    .from('client_members')
    .select('client_id,clients!inner(status)')
    .eq('user_id', userId)
    .eq('clients.status', 'active');

  if (error) throw error;

  return [
    ...new Set(
      (data || [])
        .map(row => row.client_id)
        .filter(Boolean)
    )
  ];
}

async function notifyUsers(userIds, title, body) {
  const ids = [
    ...new Set((userIds || []).filter(Boolean))
  ];

  if (!ids.length) return;

  const { error } = await adminDb
    .from('notifications')
    .insert(
      ids.map(user_id => ({
        user_id,
        title,
        body
      }))
    );

  if (error) throw error;
}

async function notifyAdmins(title, body) {
  const { data, error } = await adminDb
    .from('profiles')
    .select('id')
    .eq('role', 'admin')
    .eq('status', 'active');

  if (error) throw error;

  await notifyUsers(
    (data || []).map(profile => profile.id),
    title,
    body
  );
}

async function notifyClient(clientId, title, body) {
  const { data, error } = await adminDb
    .from('client_members')
    .select('user_id,profiles!inner(status)')
    .eq('client_id', clientId)
    .eq('profiles.status', 'active');

  if (error) throw error;

  await notifyUsers(
    (data || []).map(member => member.user_id),
    title,
    body
  );
}

async function notifySafely(req, title, body, clientId = null) {
  try {
    if (clientId) {
      await notifyClient(clientId, title, body);
    } else {
      await notifyAdmins(title, body);
    }
  } catch (error) {
    // Notifications must never undo a committed POD operation.
    req.log?.error(
      { err: error },
      'POD notification delivery failed'
    );
  }
}

function safeEvidenceName(value) {
  return value
    .normalize('NFKC')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '.')
    .slice(0, 140) || 'evidence';
}

function detectEvidenceMime(buffer) {
  if (
    buffer.length >= 5 &&
    buffer.subarray(0, 5).toString('ascii') === '%PDF-'
  ) {
    return 'application/pdf';
  }

  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
    )
  ) {
    return 'image/png';
  }

  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return 'image/jpeg';
  }

  if (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    [
      [0x03, 0x04],
      [0x05, 0x06],
      [0x07, 0x08]
    ].some(pair =>
      buffer[2] === pair[0] &&
      buffer[3] === pair[1]
    )
  ) {
    return 'application/zip';
  }

  if (buffer.length > 0 && !buffer.includes(0)) {
    try {
      new TextDecoder('utf-8', {
        fatal: true
      }).decode(buffer);

      return 'text/plain';
    } catch {
      return null;
    }
  }

  return null;
}

async function signedEvidenceUrl(podId, evidenceId) {
  const { data: evidence, error: evidenceError } = await adminDb
    .from('delivery_evidence')
    .select(
      'id,pod_id,file_name,storage_path,mime_type,file_size_bytes,sha256'
    )
    .eq('id', evidenceId)
    .eq('pod_id', podId)
    .maybeSingle();

  if (evidenceError) throw evidenceError;
  if (!evidence) return null;

  // Explicitly request Content-Disposition: attachment.
  const { data, error } = await adminDb.storage
    .from('client-private')
    .createSignedUrl(
      evidence.storage_path,
      60,
      { download: evidence.file_name }
    );

  if (error) throw error;

  return {
    evidence: {
      id: evidence.id,
      file_name: evidence.file_name,
      mime_type: evidence.mime_type,
      file_size_bytes: evidence.file_size_bytes,
      sha256: evidence.sha256
    },
    signed_url: data.signedUrl,
    expires_in_seconds: 60
  };
}

async function getAdminPod(podId) {
  const { data, error } = await adminDb
    .from('proof_of_deliveries')
    .select('id,reference,client_id,project_id')
    .eq('id', podId)
    .maybeSingle();

  if (error) throw error;

  return data;
}

function invalidUuid(res) {
  return res.status(400).json({
    error: 'Invalid resource ID.'
  });
}

function rpcError(error, fallbackMessage) {
  const message = String(error?.message || '');

  // Do not expose database internals to the API caller.
  if (
    message.includes('already been accepted') ||
    message.includes('not eligible for a client decision')
  ) {
    return {
      status: 409,
      message: 'This POD is no longer available for that decision.'
    };
  }

  if (
    message.includes('Upload authorization') ||
    message.includes('already used')
  ) {
    return {
      status: 409,
      message: 'Upload authorization is missing, expired or already used.'
    };
  }

  if (message.includes('POD not found')) {
    return {
      status: 404,
      message: 'POD not found.'
    };
  }

  return {
    status: 500,
    message: fallbackMessage
  };
}

// =========================================================
// CLIENT ROUTES
// Mounted after requireAuth.
// =========================================================

// List PODs belonging to active client memberships.
clientPodRouter.get('/client/pods', async (req, res, next) => {
  try {
    const clientIds = await getClientIds(req.user.id);

    if (!clientIds.length) {
      return res.json({ pods: [] });
    }

    const { data, error } = await adminDb
      .from('proof_of_deliveries')
      .select(podFields)
      .in('client_id', clientIds)
      .order('created_at', { ascending: false });

    if (error) throw error;

    return res.json({
      pods: data || []
    });
  } catch (error) {
    next(error);
  }
});

// Retrieve one authorized POD and its evidence metadata.
clientPodRouter.get('/client/pods/:id', async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) {
      return invalidUuid(res);
    }

    const clientIds = await getClientIds(req.user.id);

    if (!clientIds.length) {
      return res.status(404).json({
        error: 'POD not found.'
      });
    }

    const { data: pod, error } = await adminDb
      .from('proof_of_deliveries')
      .select(podFields)
      .eq('id', req.params.id)
      .in('client_id', clientIds)
      .maybeSingle();

    if (error) throw error;

    if (!pod) {
      return res.status(404).json({
        error: 'POD not found.'
      });
    }

    const { data: evidence, error: evidenceError } = await adminDb
      .from('delivery_evidence')
      .select(evidenceFields)
      .eq('pod_id', pod.id)
      .order('created_at', { ascending: true });

    if (evidenceError) throw evidenceError;

    return res.json({
      pod,
      evidence: evidence || []
    });
  } catch (error) {
    next(error);
  }
});

// Client decision: atomic POD update and audit through migration 007.
// Acceptance is always an explicit client action.
clientPodRouter.patch(
  '/client/pods/:id/decision',
  async (req, res, next) => {
    try {
      if (!uuidSchema.safeParse(req.params.id).success) {
        return invalidUuid(res);
      }

      const parsed = decisionSchema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          error: 'Invalid delivery decision.',
          details: parsed.error.flatten().fieldErrors
        });
      }

      const clientIds = await getClientIds(req.user.id);

      if (!clientIds.length) {
        return res.status(404).json({
          error: 'POD not found.'
        });
      }

      const { data, error } = await adminDb.rpc(
        'process_client_pod_decision',
        {
          p_pod_id: req.params.id,
          p_actor_id: req.user.id,
          p_client_ids: clientIds,
          p_decision: parsed.data.decision,
          p_feedback: parsed.data.feedback || null
        }
      );

      if (error) {
        req.log?.error(
          { err: error },
          'Atomic client POD decision failed'
        );

        const mapped = rpcError(
          error,
          'Unable to save the delivery decision.'
        );

        return res.status(mapped.status).json({
          error: mapped.message
        });
      }

      if (!data?.pod) {
        return res.status(500).json({
          error: 'The delivery decision could not be confirmed.'
        });
      }

      const updated = data.pod;
      const accepted = parsed.data.decision === 'accepted';

      await notifySafely(
        req,
        accepted
          ? 'Client accepted a Proof of Delivery'
          : 'Client requested delivery changes',
        `${updated.reference}: ${
          accepted
            ? 'The client accepted the delivery.'
            : 'The client submitted a change request.'
        }`
      );

      return res.json({
        success: true,
        pod: updated
      });
    } catch (error) {
      next(error);
    }
  }
);

// Client private evidence download.
clientPodRouter.get(
  '/client/pods/:podId/evidence/:evidenceId/download',
  async (req, res, next) => {
    try {
      if (
        !uuidSchema.safeParse(req.params.podId).success ||
        !uuidSchema.safeParse(req.params.evidenceId).success
      ) {
        return invalidUuid(res);
      }

      const clientIds = await getClientIds(req.user.id);

      if (!clientIds.length) {
        return res.status(404).json({
          error: 'Evidence not found.'
        });
      }

      const { data: pod, error } = await adminDb
        .from('proof_of_deliveries')
        .select('id')
        .eq('id', req.params.podId)
        .in('client_id', clientIds)
        .maybeSingle();

      if (error) throw error;

      if (!pod) {
        return res.status(404).json({
          error: 'Evidence not found.'
        });
      }

      const result = await signedEvidenceUrl(
        pod.id,
        req.params.evidenceId
      );

      if (!result) {
        return res.status(404).json({
          error: 'Evidence not found.'
        });
      }

      return res.json(result);
    } catch (error) {
      next(error);
    }
  }
);

// =========================================================
// ADMIN ROUTES
// Mounted after /admin requireAdmin.
// =========================================================

// List PODs.
adminPodRouter.get('/pods', async (req, res, next) => {
  try {
    const { data, error } = await adminDb
      .from('proof_of_deliveries')
      .select(podFields)
      .order('created_at', { ascending: false })
      .limit(500);

    if (error) throw error;

    return res.json({
      pods: data || []
    });
  } catch (error) {
    next(error);
  }
});

// Retrieve POD details and evidence metadata.
adminPodRouter.get('/pods/:id', async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) {
      return invalidUuid(res);
    }

    const { data: pod, error } = await adminDb
      .from('proof_of_deliveries')
      .select(podFields)
      .eq('id', req.params.id)
      .maybeSingle();

    if (error) throw error;

    if (!pod) {
      return res.status(404).json({
        error: 'POD not found.'
      });
    }

    const { data: evidence, error: evidenceError } = await adminDb
      .from('delivery_evidence')
      .select(evidenceFields)
      .eq('pod_id', pod.id)
      .order('created_at', { ascending: true });

    if (evidenceError) throw evidenceError;

    return res.json({
      pod,
      evidence: evidence || []
    });
  } catch (error) {
    next(error);
  }
});

// Admin private evidence download.
adminPodRouter.get(
  '/pods/:podId/evidence/:evidenceId/download',
  async (req, res, next) => {
    try {
      if (
        !uuidSchema.safeParse(req.params.podId).success ||
        !uuidSchema.safeParse(req.params.evidenceId).success
      ) {
        return invalidUuid(res);
      }

      const { data: pod, error } = await adminDb
        .from('proof_of_deliveries')
        .select('id')
        .eq('id', req.params.podId)
        .maybeSingle();

      if (error) throw error;

      if (!pod) {
        return res.status(404).json({
          error: 'POD not found.'
        });
      }

      const result = await signedEvidenceUrl(
        pod.id,
        req.params.evidenceId
      );

      if (!result) {
        return res.status(404).json({
          error: 'Evidence not found.'
        });
      }

      return res.json(result);
    } catch (error) {
      next(error);
    }
  }
);

// =========================================================
// ADMIN EVIDENCE UPLOAD
// =========================================================

const evidenceUploadSchema = z.object({
  file_name: z.string().trim().min(1).max(180),
  mime_type: z.enum(allowedEvidenceMimes),
  file_size_bytes: z.number().int().min(1).max(MAX_EVIDENCE_SIZE)
}).strict();

const evidenceAttachSchema = z.object({
  storage_path: z.string().min(1).max(700),
  file_name: z.string().trim().min(1).max(180),
  mime_type: z.enum(allowedEvidenceMimes)
}).strict();

// Create a signed upload URL and persist its authorization intent.
adminPodRouter.post(
  '/pods/:id/evidence/upload-url',
  async (req, res, next) => {
    try {
      if (!uuidSchema.safeParse(req.params.id).success) {
        return invalidUuid(res);
      }

      const parsed = evidenceUploadSchema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          error: 'Invalid evidence upload details.',
          details: parsed.error.flatten().fieldErrors
        });
      }

      const pod = await getAdminPod(req.params.id);

      if (!pod) {
        return res.status(404).json({
          error: 'POD not found.'
        });
      }

      const fileName = safeEvidenceName(
        parsed.data.file_name
      );

      const storagePath =
        `${pod.client_id}/${pod.project_id}/${pod.id}/${randomUUID()}-${fileName}`;

      const { data, error } = await adminDb.storage
        .from('client-private')
        .createSignedUploadUrl(storagePath, {
          upsert: false
        });

      if (error) throw error;

      const expiresAt = new Date(
        Date.now() + UPLOAD_INTENT_TTL_MS
      ).toISOString();

      const { error: intentError } = await adminDb
        .from('delivery_evidence_upload_intents')
        .insert({
          pod_id: pod.id,
          storage_path: storagePath,
          expected_file_name: fileName,
          expected_mime_type: parsed.data.mime_type,
          expected_file_size_bytes: parsed.data.file_size_bytes,
          created_by: req.user.id,
          expires_at: expiresAt
        });

      if (intentError) {
        await adminDb.storage
          .from('client-private')
          .remove([storagePath]);

        throw intentError;
      }

      return res.status(201).json({
        upload: {
          bucket: 'client-private',
          path: storagePath,
          token: data.token,
          file_name: fileName,
          expected_mime_type: parsed.data.mime_type,
          expected_size_bytes: parsed.data.file_size_bytes,
          max_size_bytes: MAX_EVIDENCE_SIZE,
          expires_at: expiresAt
        }
      });
    } catch (error) {
      next(error);
    }
  }
);

// Verify the actual uploaded object before registering evidence.
// Database intent consumption, evidence insertion and audit are atomic.
adminPodRouter.post(
  '/pods/:id/evidence/attach',
  async (req, res, next) => {
    try {
      if (!uuidSchema.safeParse(req.params.id).success) {
        return invalidUuid(res);
      }

      const parsed = evidenceAttachSchema.safeParse(req.body);

      if (!parsed.success) {
        return res.status(400).json({
          error: 'Invalid evidence attachment details.',
          details: parsed.error.flatten().fieldErrors
        });
      }

      const pod = await getAdminPod(req.params.id);

      if (!pod) {
        return res.status(404).json({
          error: 'POD not found.'
        });
      }

      const storagePath = parsed.data.storage_path;
      const expectedPrefix =
        `${pod.client_id}/${pod.project_id}/${pod.id}/`;

      if (
        !storagePath.startsWith(expectedPrefix) ||
        storagePath.split('/').length !== 4 ||
        storagePath.includes('..')
      ) {
        return res.status(400).json({
          error: 'Evidence storage path does not belong to this POD.'
        });
      }

      const requestedFileName = safeEvidenceName(
        parsed.data.file_name
      );

      const { data: intent, error: intentError } = await adminDb
        .from('delivery_evidence_upload_intents')
        .select(
          'id,expected_file_name,expected_mime_type,expected_file_size_bytes,expires_at,used_at'
        )
        .eq('pod_id', pod.id)
        .eq('storage_path', storagePath)
        .eq('created_by', req.user.id)
        .is('used_at', null)
        .gt('expires_at', new Date().toISOString())
        .maybeSingle();

      if (intentError) throw intentError;

      if (!intent) {
        return res.status(409).json({
          error: 'Upload authorization is missing, expired or already used.'
        });
      }

      if (
        requestedFileName !== intent.expected_file_name ||
        parsed.data.mime_type !== intent.expected_mime_type
      ) {
        return res.status(400).json({
          error: 'Evidence details do not match the original upload authorization.'
        });
      }

      const { data: object, error: downloadError } = await adminDb.storage
        .from('client-private')
        .download(storagePath);

      if (downloadError || !object) {
        return res.status(400).json({
          error: 'Uploaded evidence could not be retrieved.'
        });
      }

      const bytes = Buffer.from(
        await object.arrayBuffer()
      );

      if (
        bytes.length < 1 ||
        bytes.length > MAX_EVIDENCE_SIZE
      ) {
        await adminDb.storage
          .from('client-private')
          .remove([storagePath]);

        return res.status(400).json({
          error: 'Evidence file exceeds the permitted size.'
        });
      }

      const detectedMime = detectEvidenceMime(bytes);

      if (
        bytes.length !== Number(intent.expected_file_size_bytes) ||
        !detectedMime ||
        detectedMime !== intent.expected_mime_type
      ) {
        await adminDb.storage
          .from('client-private')
          .remove([storagePath]);

        return res.status(400).json({
          error: 'Uploaded file does not match its authorized size or content type.'
        });
      }

      const sha256 = createHash('sha256')
        .update(bytes)
        .digest('hex');

      const { data, error: registerError } = await adminDb.rpc(
        'register_pod_evidence',
        {
          p_pod_id: pod.id,
          p_actor_id: req.user.id,
          p_storage_path: storagePath,
          p_file_name: intent.expected_file_name,
          p_mime_type: detectedMime,
          p_file_size_bytes: bytes.length,
          p_sha256: sha256
        }
      );

      if (registerError) {
        req.log?.error(
          { err: registerError },
          'Atomic POD evidence registration failed'
        );

        const mapped = rpcError(
          registerError,
          'Unable to register the uploaded evidence.'
        );

        return res.status(mapped.status).json({
          error: mapped.message
        });
      }

      if (!data?.evidence) {
        return res.status(500).json({
          error: 'Evidence registration could not be confirmed.'
        });
      }

      await notifySafely(
        req,
        'New delivery evidence available',
        `${pod.reference}: new delivery evidence has been added.`,
        pod.client_id
      );

      return res.status(201).json({
        success: true,
        evidence: data.evidence
      });
    } catch (error) {
      next(error);
    }
  }
);
