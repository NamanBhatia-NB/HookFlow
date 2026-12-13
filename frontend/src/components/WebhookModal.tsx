import { useState, FormEvent, useEffect } from "react";
import { hookflowApi, WebhookEndpoint, CreateWebhookInput, UpdateWebhookInput } from "../api";
import { useToast } from "./Toast";

interface WebhookModalProps {
  authHeader: Record<string, string>;
  isEdit: boolean;
  initialData?: WebhookEndpoint;
  onClose: () => void;
  onSuccess: () => void;
}

export function WebhookModal({ authHeader, isEdit, initialData, onClose, onSuccess }: WebhookModalProps) {
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");
  const [eventTypes, setEventTypes] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { addToast } = useToast();

  useEffect(() => {
    if (isEdit && initialData) {
      setUrl(initialData.url);
      setDescription(initialData.description || "");
      setEventTypes(initialData.event_types.join(", "));
      setIsActive(initialData.is_active);
    } else {
      setUrl("");
      setDescription("");
      setEventTypes("order.created,user.signup");
      setIsActive(true);
    }
  }, [isEdit, initialData]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const eventTypesArray = eventTypes.split(",").map((s) => s.trim()).filter(Boolean);
      if (eventTypesArray.length === 0) {
        setError("At least one event type is required");
        setLoading(false);
        return;
      }

      if (isEdit && initialData) {
        const input: UpdateWebhookInput = {
          url: url.trim(),
          description: description.trim() || null,
          event_types: eventTypesArray,
          is_active: isActive,
        };
        await hookflowApi.updateWebhook(authHeader, initialData.id, input);
        addToast("Webhook updated!", "success");
      } else {
        const input: CreateWebhookInput = {
          url: url.trim(),
          description: description.trim() || undefined,
          event_types: eventTypesArray,
          is_active: isActive,
        };
        const res = await hookflowApi.createWebhook(authHeader, input);
        alert(`Webhook created!\n\nSigning secret (save this now):\n${res.signing_secret}`);
        addToast("Webhook created!", "success");
      }
      onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to ${isEdit ? "update" : "create"} webhook`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>{isEdit ? "Edit Webhook Endpoint" : "Create Webhook Endpoint"}</h3>
        <form onSubmit={handleSubmit} className="stack">
          <label>
            Target URL
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              type="url"
              placeholder="https://your-app.com/webhook"
              required
            />
          </label>
          <label>
            Description (optional)
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              type="text"
              placeholder="Order notifications"
            />
          </label>
          <label>
            Event Types (comma-separated)
            <input
              value={eventTypes}
              onChange={(e) => setEventTypes(e.target.value)}
              type="text"
              placeholder="order.created, user.signup, payment.completed"
              required
            />
          </label>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            Active
          </label>
          {error && <p className="error">{error}</p>}
          <div className="modal-actions">
            <button type="button" className="secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" disabled={loading}>
              {loading ? "Saving..." : isEdit ? "Update Webhook" : "Create Webhook"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
