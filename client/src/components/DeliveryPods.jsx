import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Download,
  FileCheck2,
  FileText,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  UploadCloud,
  XCircle
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { api } from '../lib/api';
import './DeliveryPods.css';

const MAX_FILE_SIZE = 15 * 1024 * 1024;

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'text/plain',
  'application/zip',
  'application/x-zip-compressed'
]);

const dateTime = value => {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '—' : parsed.toLocaleString();
};

const bytes = value => {
  const size = Number(value || 0);
  if (!size) return '0 B';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(2)} MB`;
};

const readable = value =>
  String(value || 'unknown')
    .replaceAll('_', ' ')
    .replace(/\b\w/g, char => char.toUpperCase());

const podReference = pod =>
  pod?.pod_reference || pod?.reference || pod?.id || 'Delivery record';

const podStatus = pod =>
  pod?.delivery_status || pod?.status || 'awaiting_client_acceptance';

const statusClass = status => {
  if (status === 'accepted') return 'accepted';
  if (status === 'changes_requested') return 'changes_requested';
  return 'awaiting_client_acceptance';
};

const errorText = error =>
  error?.message || 'The operation could not be completed. Please try again.';

export function DeliveryPods({ admin }) {
  const [pods, setPods] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState(null);
  const [evidence, setEvidence] = useState([]);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [file, setFile] = useState(null);
  const [feedback, setFeedback] = useState('');

  const listEndpoint = admin ? '/admin/pods' : '/client/pods';
  const detailEndpoint = admin ? '/admin/pods' : '/client/pods';

  const selectedPod = useMemo(
    () => pods.find(pod => pod.id === selectedId) || detail?.pod || null,
    [pods, selectedId, detail]
  );

  const loadPods = useCallback(async (preferredId = '') => {
    setLoading(true);
    setError('');
    setMessage('');

    try {
      const result = await api(listEndpoint);
      const nextPods = Array.isArray(result.pods) ? result.pods : [];

      setPods(nextPods);

      const nextId =
        (preferredId && nextPods.some(pod => pod.id === preferredId)
          ? preferredId
          : '') ||
        nextPods[0]?.id ||
        '';

      setSelectedId(nextId);

      if (!nextId) {
        setDetail(null);
        setEvidence([]);
      }

      return nextId;
    } catch (err) {
      setError(errorText(err));
      setPods([]);
      setSelectedId('');
      setDetail(null);
      setEvidence([]);
      return '';
    } finally {
      setLoading(false);
    }
  }, [listEndpoint]);

  const loadDetail = useCallback(async id => {
    if (!id) return;

    setDetailLoading(true);
    setError('');

    try {
      const result = await api(`${detailEndpoint}/${id}`);
      setDetail(result);
      setEvidence(Array.isArray(result.evidence) ? result.evidence : []);
    } catch (err) {
      setError(errorText(err));
      setDetail(null);
      setEvidence([]);
    } finally {
      setDetailLoading(false);
    }
  }, [detailEndpoint]);

  useEffect(() => {
    loadPods();
  }, [loadPods]);

  useEffect(() => {
    if (selectedId) {
      loadDetail(selectedId);
    } else {
      setDetail(null);
      setEvidence([]);
    }
  }, [selectedId, loadDetail]);

  async function refresh() {
    const id = await loadPods(selectedId);
    if (id) await loadDetail(id);
  }

  function selectPod(id) {
    setError('');
    setMessage('');
    setFeedback('');
    setFile(null);
    setSelectedId(id);
  }

  function validateFile(selectedFile) {
    if (!selectedFile) return 'Choose a file first.';
    if (selectedFile.size <= 0) return 'The selected file is empty.';
    if (selectedFile.size > MAX_FILE_SIZE) {
      return 'The selected file exceeds the 15 MB limit.';
    }
    if (!ALLOWED_MIME_TYPES.has(selectedFile.type)) {
      return 'Unsupported file type. Upload a PDF, PNG, JPG, TXT or ZIP file.';
    }
    return '';
  }

  async function uploadEvidence(event) {
    event.preventDefault();
    if (!selectedId || !file || busy) return;

    const validationError = validateFile(file);
    if (validationError) {
      setError(validationError);
      return;
    }

    setBusy(true);
    setError('');
    setMessage('');

    try {
      const ticket = await api(
        `${detailEndpoint}/${selectedId}/evidence/upload-url`,
        {
          method: 'POST',
          body: JSON.stringify({
            file_name: file.name,
            mime_type: file.type,
            file_size_bytes: file.size
          })
        }
      );

      const upload = ticket.upload;

      if (!upload?.path || !upload?.token || upload.bucket !== 'client-private') {
        throw new Error('The server returned an invalid private upload ticket.');
      }

      const { error: storageError } = await supabase.storage
        .from(upload.bucket)
        .uploadToSignedUrl(upload.path, upload.token, file, {
          contentType: file.type,
          upsert: false
        });

      if (storageError) throw storageError;

      await api(`${detailEndpoint}/${selectedId}/evidence/attach`, {
        method: 'POST',
        body: JSON.stringify({
          storage_path: upload.path,
          file_name: upload.file_name,
          mime_type: upload.expected_mime_type
        })
      });

      setMessage('Evidence uploaded, verified and attached to this POD.');
      setFile(null);

      const input = document.getElementById('pod-evidence-file');
      if (input) input.value = '';

      await loadDetail(selectedId);
      await loadPods(selectedId);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function downloadEvidence(evidenceItem) {
    if (!selectedId || !evidenceItem?.id || busy) return;

    setBusy(true);
    setError('');
    setMessage('');

    try {
      const result = await api(
        `${detailEndpoint}/${selectedId}/evidence/${evidenceItem.id}/download`
      );

      if (!result.signed_url) {
        throw new Error('The server did not return a secure download link.');
      }

      window.location.assign(result.signed_url);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitDecision(decision) {
    if (!selectedId || busy) return;

    const cleanFeedback = feedback.trim();

    if (
      decision === 'changes_requested' &&
      (cleanFeedback.length < 10 || cleanFeedback.length > 3000)
    ) {
      setError('Change-request feedback must be between 10 and 3000 characters.');
      return;
    }

    const confirmed = window.confirm(
      decision === 'accepted'
        ? 'Confirm that you accept this delivery? This action will be recorded.'
        : 'Submit this change request? Your feedback will be recorded.'
    );

    if (!confirmed) return;

    setBusy(true);
    setError('');
    setMessage('');

    try {
      await api(`/client/pods/${selectedId}/decision`, {
        method: 'PATCH',
        body: JSON.stringify(
          decision === 'accepted'
            ? { decision: 'accepted' }
            : { decision: 'changes_requested', feedback: cleanFeedback }
        )
      });

      setMessage(
        decision === 'accepted'
          ? 'Delivery accepted. Your decision has been recorded.'
          : 'Change request submitted and recorded.'
      );

      setFeedback('');
      await loadPods(selectedId);
      await loadDetail(selectedId);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const pod = detail?.pod || selectedPod;
  const status = podStatus(pod);
  const canDecide = !admin && status === 'awaiting_client_acceptance';

  return (
    <div className="pod-workspace">
      <div className="pod-toolbar">
        <div>
          <p>
            {admin
              ? 'Review verified deployments, attach private evidence and monitor client decisions.'
              : 'Review your delivery records, download evidence and explicitly accept or request changes.'}
          </p>
        </div>

        <button
          type="button"
          className="table-action"
          onClick={refresh}
          disabled={loading || detailLoading || busy}
        >
          <RefreshCw size={13} />
          REFRESH
        </button>
      </div>

      {error && (
        <div className="pod-message pod-message-error" role="alert">
          <AlertTriangle size={16} />
          <span>{error}</span>
        </div>
      )}

      {message && (
        <div className="pod-message pod-message-success" role="status">
          <CheckCircle2 size={16} />
          <span>{message}</span>
        </div>
      )}

      {loading ? (
        <div className="pod-loading">
          <LoaderCircle className="spin" size={18} />
          LOADING DELIVERY RECORDS...
        </div>
      ) : (
        <div className="pod-layout">
          <section className="portal-panel pod-list-panel">
            <div className="panel-head">
              <h3>{admin ? 'DELIVERY REGISTER' : 'YOUR DELIVERIES'}</h3>
              <span>{pods.length} RECORDS</span>
            </div>

            {pods.length ? (
              <div className="pod-list">
                {pods.map(item => {
                  const itemStatus = podStatus(item);

                  return (
                    <button
                      type="button"
                      key={item.id}
                      className={`pod-list-item ${selectedId === item.id ? 'selected' : ''}`}
                      onClick={() => selectPod(item.id)}
                    >
                      <span className="pod-list-icon">
                        <FileCheck2 size={17} />
                      </span>

                      <span className="pod-list-copy">
                        <b>{podReference(item)}</b>
                        <small>
                          {item.projects?.name ||
                            item.project_name ||
                            item.project?.name ||
                            'Project delivery'}
                        </small>
                        <small>{dateTime(item.created_at)}</small>
                      </span>

                      <span className={`pod-status ${statusClass(itemStatus)}`}>
                        {readable(itemStatus)}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="empty-state">
                {admin
                  ? 'No proof-of-delivery records have been generated yet. A verified deployment webhook creates these records.'
                  : 'No deliveries have been issued to your workspace yet.'}
              </div>
            )}
          </section>

          <section className="portal-panel pod-detail-panel">
            {!selectedId || !pod ? (
              <div className="empty-state">
                Select a delivery record to inspect its details.
              </div>
            ) : detailLoading ? (
              <div className="pod-loading">
                <LoaderCircle className="spin" size={18} />
                LOADING DELIVERY DETAILS...
              </div>
            ) : (
              <>
                <div className="panel-head pod-detail-heading">
                  <div>
                    <span className="eyebrow">IMMUTABLE DELIVERY SNAPSHOT</span>
                    <h3>{podReference(pod)}</h3>
                  </div>

                  <span className={`pod-status ${statusClass(status)}`}>
                    {readable(status)}
                  </span>
                </div>

                <div className="pod-snapshot">
                  <SnapshotField
                    label="PROJECT"
                    value={pod.projects?.name || pod.project_name || pod.project?.name}
                  />

                  {admin && (
                    <SnapshotField
                      label="CLIENT"
                      value={
                        pod.clients?.company_name ||
                        pod.client_name ||
                        pod.clients?.name
                      }
                    />
                  )}

                  <SnapshotField label="ENVIRONMENT" value={pod.environment} />
                  <SnapshotField
                    label="PROVIDER"
                    value={pod.provider || 'GitHub Actions'}
                  />
                  <SnapshotField label="REPOSITORY" value={pod.repository} full />
                  <SnapshotField label="BRANCH" value={pod.branch} />
                  <SnapshotField label="COMMIT" value={pod.commit_sha} code full />
                  <SnapshotField label="CREATED" value={dateTime(pod.created_at)} />
                  <SnapshotField label="ACCEPTED" value={dateTime(pod.accepted_at)} />
                  <SnapshotField
                    label="DEPLOYMENT EVENT"
                    value={pod.deployment_event_id}
                    code
                    full
                  />
                </div>

                {pod.summary && (
                  <div className="pod-summary">
                    <h4><FileText size={15} /> DELIVERY SUMMARY</h4>
                    <p>{pod.summary}</p>
                  </div>
                )}

                {status === 'accepted' && (
                  <div className="pod-decision-state accepted">
                    <CheckCircle2 size={18} />
                    <div>
                      <b>DELIVERY ACCEPTED</b>
                      <small>
                        {pod.accepted_at
                          ? `Accepted ${dateTime(pod.accepted_at)}`
                          : 'The client has accepted this delivery.'}
                      </small>
                    </div>
                  </div>
                )}

                {status === 'changes_requested' && (
                  <div className="pod-decision-state changes">
                    <AlertTriangle size={18} />
                    <div>
                      <b>CHANGES REQUESTED</b>
                      <small>
                        {pod.client_feedback || 'The client requested changes.'}
                      </small>
                      {pod.changes_requested_at && (
                        <small>
                          Submitted {dateTime(pod.changes_requested_at)}
                        </small>
                      )}
                    </div>
                  </div>
                )}

                <section className="pod-evidence">
                  <div className="panel-head">
                    <h4><LockKeyhole size={15} /> PRIVATE DELIVERY EVIDENCE</h4>
                    <span>{evidence.length} FILES</span>
                  </div>

                  {evidence.length ? (
                    evidence.map(item => (
                      <div className="pod-evidence-row" key={item.id}>
                        <FileText size={18} />
                        <div>
                          <b>{item.file_name}</b>
                          <small>
                            {item.mime_type} · {bytes(item.file_size_bytes)}
                          </small>
                          <small>SHA-256: {item.sha256 || 'Not available'}</small>
                          <small>Added {dateTime(item.created_at)}</small>
                        </div>

                        <button
                          type="button"
                          className="table-action"
                          onClick={() => downloadEvidence(item)}
                          disabled={busy}
                        >
                          <Download size={13} />
                          DOWNLOAD
                        </button>
                      </div>
                    ))
                  ) : (
                    <div className="empty-state">
                      No evidence files have been attached to this delivery.
                    </div>
                  )}
                </section>

                {admin && (
                  <section className="pod-upload">
                    <h4><UploadCloud size={15} /> ATTACH DELIVERY EVIDENCE</h4>
                    <p>
                      Files are uploaded to private storage using a short-lived
                      upload intent. The server verifies the uploaded object
                      before registering it against this delivery.
                    </p>

                    <form className="admin-form" onSubmit={uploadEvidence}>
                      <label>
                        Evidence file (PDF, PNG, JPG, TXT or ZIP; maximum 15 MB)
                        <input
                          id="pod-evidence-file"
                          type="file"
                          accept=".pdf,.png,.jpg,.jpeg,.txt,.zip,application/pdf,image/png,image/jpeg,text/plain,application/zip"
                          onChange={event => {
                            setError('');
                            setFile(event.target.files?.[0] || null);
                          }}
                        />
                      </label>

                      {file && (
                        <small className="pod-file-selected">
                          SELECTED: {file.name} · {bytes(file.size)}
                        </small>
                      )}

                      <button
                        type="submit"
                        className="button"
                        disabled={busy || !file}
                      >
                        {busy ? (
                          <>
                            <LoaderCircle size={15} className="spin" />
                            PROCESSING...
                          </>
                        ) : (
                          <>
                            <UploadCloud size={15} />
                            UPLOAD AND ATTACH EVIDENCE
                          </>
                        )}
                      </button>
                    </form>
                  </section>
                )}

                {canDecide && (
                  <section className="pod-client-decision">
                    <h4><ShieldCheck size={15} /> CLIENT ACCEPTANCE</h4>
                    <p>
                      Review the deployment details and evidence above.
                      Acceptance is an explicit action and will be recorded
                      against this delivery.
                    </p>

                    <label>
                      Change-request feedback (required only when requesting changes)
                      <textarea
                        value={feedback}
                        maxLength={3000}
                        minLength={10}
                        placeholder="Describe the specific changes or corrections required..."
                        onChange={event => setFeedback(event.target.value)}
                      />
                    </label>

                    <small className="pod-feedback-count">
                      {feedback.trim().length} / 3000 characters
                    </small>

                    <div className="pod-decision-actions">
                      <button
                        type="button"
                        className="pod-accept-button"
                        onClick={() => submitDecision('accepted')}
                        disabled={busy}
                      >
                        <Check size={15} />
                        ACCEPT DELIVERY
                      </button>

                      <button
                        type="button"
                        className="pod-change-button"
                        onClick={() => submitDecision('changes_requested')}
                        disabled={
                          busy ||
                          feedback.trim().length < 10 ||
                          feedback.trim().length > 3000
                        }
                      >
                        <XCircle size={15} />
                        REQUEST CHANGES
                      </button>
                    </div>
                  </section>
                )}

                {!admin && status !== 'awaiting_client_acceptance' && (
                  <div className="pod-decision-state">
                    <Activity size={17} />
                    <div>
                      <b>DECISION RECORDED</b>
                      <small>
                        This delivery is no longer awaiting a client decision.
                      </small>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function SnapshotField({ label, value, code = false, full = false }) {
  return (
    <div className={full ? 'pod-full-row' : ''}>
      <span>{label}</span>
      {code ? <code>{value || '—'}</code> : <b>{value || '—'}</b>}
    </div>
  );
}
