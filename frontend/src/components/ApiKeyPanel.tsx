import { useState, FormEvent } from "react";
import { hookflowApi, ApiKey, CreateApiKeyResponse } from "../api";
import { useToast } from "./Toast";
import { ConfirmModal } from "./ConfirmModal";

interface ApiKeyPanelProps {
  authHeader: Record<string, string>;
}

export function ApiKeyPanel({ authHeader }: ApiKeyPanelProps) {
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newKeyName, setNewKeyName] = useState("");
  const [creating, setCreating] = useState(false);

  const [showKeyCreatedModal, setShowKeyCreatedModal] = useState<CreateApiKeyResponse | null>(null);
  const [keyCopied, setKeyCopied] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);

  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [showRevokeConfirm, setShowRevokeConfirm] = useState(false);

  const { addToast } = useToast();

  const loadKeys = async () => {
    try {
      const res = await hookflowApi.listApiKeys(authHeader);
      setKeys(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load API keys");
    }
  };

  const handleCreateKey = async (e: FormEvent) => {
    e.preventDefault();
    if (!newKeyName.trim()) {
      setError("Key name is required");
      return;
    }
    setError(null);
    setCreating(true);
    try {
      const res = await hookflowApi.createApiKey(authHeader, newKeyName.trim());
      setShowKeyCreatedModal(res);
      setNewKeyName("");
      setShowCreateModal(false);
      await loadKeys();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create API key");
    } finally {
      setCreating(false);
    }
  };

  const handleCopyKey = async () => {
    if (showKeyCreatedModal) {
      await navigator.clipboard.writeText(showKeyCreatedModal.key);
      setKeyCopied(true);
      setTimeout(() => setKeyCopied(false), 2000);
    }
  };

  const handleRevoke = (key: ApiKey) => {
    setRevokingId(key.id);
    setShowRevokeConfirm(true);
  };

  const confirmRevoke = async () => {
    if (!revokingId) return;
    try {
      await hookflowApi.revokeApiKey(authHeader, revokingId);
      addToast("API key revoked", "success");
      await loadKeys();
    } catch (err) {
      addToast(err instanceof Error ? err.message : "Failed to revoke key", "error");
    } finally {
      setRevokingId(null);
      setShowRevokeConfirm(false);
    }
  };

  const formatDate = (dateStr: string | null) => {
    if (!dateStr) return "Never";
    return new Date(dateStr).toLocaleString();
  };

  return (
    <div>
      <section className="panel">
        <div className="panel-header">
          <h2>API Keys ({keys.length})</h2>
          <button type="button" onClick={() => setShowCreateModal(true)}>
            Create API Key
          </button>
        </div>

        {error && <p className="error">{error}</p>}

        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Prefix</th>
              <th>Last Used</th>
              <th>Status</th>
              <th>Created</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {keys.map((key) => (
              <tr key={key.id}>
                <td>{key.name}</td>
                <td><code>{key.key_prefix}...</code></td>
                <td>{formatDate(key.last_used_at)}</td>
                <td>
                  <span className={`badge ${key.revoked_at ? "fail" : "ok"}`}>
                    {key.revoked_at ? "Revoked" : "Active"}
                  </span>
                </td>
                <td>{formatDate(key.created_at)}</td>
                <td>
                  {!key.revoked_at && (
                    <button
                      type="button"
                      className="secondary small"
                      onClick={() => handleRevoke(key)}
                      disabled={revokingId === key.id}
                    >
                      Revoke
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {keys.length === 0 && (
              <tr>
                <td colSpan={6} className="muted center">
                  No API keys created yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      {showCreateModal && (
        <div className="modal-overlay" onClick={() => setShowCreateModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>Create API Key</h3>
            <form onSubmit={handleCreateKey} className="stack">
              <label>
                Key Name
                <input
                  value={newKeyName}
                  onChange={(e) => setNewKeyName(e.target.value)}
                  placeholder="Production Server"
                  required
                  maxLength={80}
                />
              </label>
              {error && <p className="error">{error}</p>}
              <div className="modal-actions">
                <button type="button" className="secondary" onClick={() => setShowCreateModal(false)}>
                  Cancel
                </button>
                <button type="submit" disabled={creating}>
                  {creating ? "Creating..." : "Create Key"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showKeyCreatedModal && (
        <div className="modal-overlay" onClick={() => { if (acknowledged) setShowKeyCreatedModal(null); }}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>API Key Created!</h3>
            <p className="muted small">Store this key securely. It will not be shown again.</p>
            <div className="key-display">
              <code>{showKeyCreatedModal.key}</code>
              <button
                type="button"
                className="copy-btn"
                onClick={handleCopyKey}
                disabled={keyCopied}
              >
                {keyCopied ? "Copied!" : "Copy"}
              </button>
            </div>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={acknowledged}
                onChange={(e) => setAcknowledged(e.target.checked)}
              />
              I have copied this key and stored it securely
            </label>
            <div className="modal-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => { setAcknowledged(false); setShowKeyCreatedModal(null); }}
                disabled={!acknowledged}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={showRevokeConfirm}
        onClose={() => { setShowRevokeConfirm(false); setRevokingId(null); }}
        onConfirm={confirmRevoke}
        title="Revoke API Key"
        message={<>Are you sure you want to revoke this API key? This action cannot be undone.</>}
        confirmText="Revoke"
        variant="danger"
        loading={revokingId !== null}
      />
    </div>
  );
}
