import { useState, useEffect } from "react";
import { hookflowApi, WebhookEndpoint } from "../api";
import { useToast } from "./Toast";
import { ConfirmModal } from "./ConfirmModal";
import { WebhookModal } from "./WebhookModal";

interface WebhookDetailModalProps {
  authHeader: Record<string, string>;
  endpointId: string;
  onClose: () => void;
  onRefresh: () => void;
}

export function WebhookDetailModal({ authHeader, endpointId, onClose, onRefresh }: WebhookDetailModalProps) {
  const [webhook, setWebhook] = useState<WebhookEndpoint | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showRotateConfirm, setShowRotateConfirm] = useState(false);
  const [showNewSecret, setShowNewSecret] = useState<{ endpoint: WebhookEndpoint; signing_secret: string } | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const { addToast } = useToast();

  useEffect(() => {
    const fetchWebhook = async () => {
      try {
        setLoading(true);
        const res = await hookflowApi.getWebhook(authHeader, endpointId);
        setWebhook(res.endpoint);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load webhook");
      } finally {
        setLoading(false);
      }
    };
    fetchWebhook();
  }, [authHeader, endpointId]);

  const handleRotateSecret = async () => {
    if (!webhook) return;
    try {
      const res = await hookflowApi.rotateWebhookSecret(authHeader, webhook.id);
      setShowNewSecret(res);
      addToast("Signing secret rotated!", "success");
      onRefresh();
    } catch (err) {
      addToast(err instanceof Error ? err.message : "Failed to rotate secret", "error");
    }
  };

  const handleDelete = async () => {
    if (!webhook) return;
    try {
      await hookflowApi.deleteWebhook(authHeader, webhook.id);
      addToast("Webhook deleted", "success");
      onRefresh();
      onClose();
    } catch (err) {
      addToast(err instanceof Error ? err.message : "Failed to delete webhook", "error");
    }
  };

  const handleEditSuccess = () => {
    setShowEditModal(false);
    onRefresh();
  };

  const formatDate = (dateStr: string) => new Date(dateStr).toLocaleString();

  if (loading) {
    return (
      <div className="modal-overlay" onClick={onClose}>
        <div className="modal" onClick={(e) => e.stopPropagation()}>
          <p className="muted center">Loading...</p>
        </div>
      </div>
    );
  }

  if (error || !webhook) {
    return (
      <div className="modal-overlay" onClick={onClose}>
        <div className="modal" onClick={(e) => e.stopPropagation()}>
          <h3>Error</h3>
          <p className="error">{error || "Webhook not found"}</p>
          <div className="modal-actions">
            <button type="button" className="secondary" onClick={onClose}>Close</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="modal-overlay" onClick={onClose}>
        <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
          <div className="modal-header">
            <h3>Webhook Details</h3>
            <button className="close-btn" onClick={onClose}>{"\u2715"}</button>
          </div>

          <div className="detail-grid">
            <div className="detail-item">
              <span className="detail-label">URL</span>
              <code className="detail-value">{webhook.url}</code>
            </div>
            <div className="detail-item">
              <span className="detail-label">Description</span>
              <span className="detail-value">{webhook.description || <span className="muted">—</span>}</span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Event Types</span>
              <span className="detail-value">{webhook.event_types.join(", ")}</span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Secret Prefix</span>
              <code className="detail-value">{webhook.secret_prefix}...</code>
            </div>
            <div className="detail-item">
              <span className="detail-label">Status</span>
              <span className={`badge ${webhook.is_active ? "ok" : "fail"}`}>
                {webhook.is_active ? "Active" : "Disabled"}
              </span>
            </div>
            <div className="detail-item">
              <span className="detail-label">Created</span>
              <span className="detail-value">{formatDate(webhook.created_at)}</span>
            </div>
          </div>

          <div className="modal-actions">
            <button type="button" className="secondary" onClick={() => setShowEditModal(true)}>
              Edit
            </button>
            <button type="button" className="secondary" onClick={() => setShowRotateConfirm(true)}>
              Rotate Secret
            </button>
            <button type="button" onClick={() => {
              if (webhook) hookflowApi.toggleWebhook(authHeader, webhook.id, !webhook.is_active);
              onRefresh();
            }}>
              {webhook.is_active ? "Disable" : "Enable"}
            </button>
            <button type="button" className="secondary" onClick={() => setShowDeleteConfirm(true)}>
              Delete
            </button>
            <button type="button" onClick={onClose}>Close</button>
          </div>
        </div>
      </div>

      {showEditModal && (
        <WebhookModal
          authHeader={authHeader}
          isEdit={true}
          initialData={webhook}
          onClose={() => setShowEditModal(false)}
          onSuccess={handleEditSuccess}
        />
      )}

      <ConfirmModal
        isOpen={showRotateConfirm}
        onClose={() => setShowRotateConfirm(false)}
        onConfirm={handleRotateSecret}
        title="Rotate Signing Secret"
        message={<>
          <p>This will generate a new signing secret. The old secret will stop working immediately.</p>
          <p className="muted small">Make sure to update your webhook receiver with the new secret.</p>
        </>}
        confirmText="Rotate Secret"
        variant="primary"
      />

      {showNewSecret && (
        <div className="modal-overlay" onClick={() => { if (acknowledged) setShowNewSecret(null); }}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>Secret Rotated!</h3>
            <p className="muted small">Store this new secret securely. The old secret is now invalid.</p>
            <div className="key-display">
              <code>{showNewSecret.signing_secret}</code>
              <button type="button" className="copy-btn" onClick={async () => {
                await navigator.clipboard.writeText(showNewSecret.signing_secret);
                addToast("Copied!", "success");
              }}>
                Copy
              </button>
            </div>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={acknowledged}
                onChange={(e) => setAcknowledged(e.target.checked)}
              />
              I have copied this secret and updated my receiver
            </label>
            <div className="modal-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => { setAcknowledged(false); setShowNewSecret(null); }}
                disabled={!acknowledged}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={handleDelete}
        title="Delete Webhook"
        message={<>
          <p>Are you sure you want to delete <strong>{webhook?.description || webhook?.url}</strong>?</p>
          <p className="muted small">This action cannot be undone. All delivery history will be preserved.</p>
        </>}
        confirmText="Delete"
        variant="danger"
      />
    </>
  );
}
