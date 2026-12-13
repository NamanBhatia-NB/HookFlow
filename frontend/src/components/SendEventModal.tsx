import { useState, FormEvent, useEffect } from "react";
import { hookflowApi } from "../api";
import { useToast } from "./Toast";

interface SendEventModalProps {
  authHeader: Record<string, string>;
  webhookEventTypes: string[];
  onClose: () => void;
  onSuccess: () => void;
}

const EVENT_TEMPLATES: Record<string, object> = {
  "order.created": { order_id: "ord_123", amount: 99.99, customer: "user@example.com", items: [] },
  "user.signup": { user_id: "usr_456", email: "new@example.com", plan: "pro", source: "web" },
  "payment.completed": { payment_id: "pay_789", amount: 49.99, currency: "USD", method: "card" },
  "subscription.renewed": { subscription_id: "sub_111", plan: "pro", period_end: "2024-12-31" },
};

interface SavedTemplate {
  name: string;
  eventType: string;
  payload: object;
}

const STORAGE_KEY = "hookflow_event_templates";

function getSavedTemplates(): SavedTemplate[] {
  try {
    const data = localStorage.getItem(STORAGE_KEY);
    return data ? JSON.parse(data) : [];
  } catch {
    return [];
  }
}

function saveTemplates(templates: SavedTemplate[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(templates));
}

export function SendEventModal({ authHeader, webhookEventTypes, onClose, onSuccess }: SendEventModalProps) {
  const [eventType, setEventType] = useState(webhookEventTypes[0] || "order.created");
  const [payload, setPayload] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSaveTemplate, setShowSaveTemplate] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const { addToast } = useToast();

  const uniqueEventTypes = [...new Set(webhookEventTypes)];
  const savedTemplates = getSavedTemplates();

  useEffect(() => {
    if (eventType.startsWith("template:")) {
      const idx = parseInt(eventType.split(":")[1], 10);
      const t = savedTemplates[idx];
      if (t) {
        setPayload(JSON.stringify(t.payload, null, 2));
      }
    } else if (eventType === "custom") {
      setPayload("{\n  \n}");
    } else if (EVENT_TEMPLATES[eventType]) {
      setPayload(JSON.stringify(EVENT_TEMPLATES[eventType], null, 2));
    }
  }, [eventType, savedTemplates]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      let parsedPayload: Record<string, unknown>;
      try {
        parsedPayload = JSON.parse(payload);
      } catch {
        setError("Invalid JSON payload");
        setLoading(false);
        return;
      }

      const res = await hookflowApi.publishEvent(authHeader, {
        event_type: eventType.startsWith("template:") ? savedTemplates[parseInt(eventType.split(":")[1], 10)].eventType : eventType,
        payload: parsedPayload,
        idempotency_key: idempotencyKey || undefined,
      });

      addToast(`Event sent! ID: ${res.event.id}`, "success");
      onSuccess();
      setTimeout(onClose, 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send event");
    } finally {
      setLoading(false);
    }
  };

  const formatJson = () => {
    try {
      setPayload(JSON.stringify(JSON.parse(payload), null, 2));
    } catch {
      // Ignore
    }
  };

  const generateIdempotencyKey = () => {
    setIdempotencyKey(crypto.randomUUID());
  };

  const handleSaveTemplate = () => {
    try {
      const parsed = JSON.parse(payload);
      if (showSaveTemplate) {
        if (!templateName.trim()) {
          setError("Template name is required");
          return;
        }
        const templates = getSavedTemplates();
        templates.push({ name: templateName.trim(), eventType: eventType.startsWith("template:") ? savedTemplates[parseInt(eventType.split(":")[1], 10)].eventType : eventType, payload: parsed });
        saveTemplates(templates);
        setShowSaveTemplate(false);
        setTemplateName("");
        addToast("Template saved!", "success");
      } else {
        setShowSaveTemplate(true);
      }
    } catch {
      setError("Invalid JSON - cannot save template");
    }
  };

  const loadSavedTemplate = (t: SavedTemplate) => {
    setEventType(t.eventType);
    setPayload(JSON.stringify(t.payload, null, 2));
  };

  const deleteSavedTemplate = (index: number) => {
    const templates = getSavedTemplates();
    templates.splice(index, 1);
    saveTemplates(templates);
    addToast("Template deleted", "info");
  };

  const handleEventTypeChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value;
    if (val.startsWith("template:")) {
      setEventType(val);
    } else {
      setEventType(val);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Send Test Event</h3>
        <form onSubmit={handleSubmit} className="stack">
          <label>
            Event Type
            <select value={eventType} onChange={handleEventTypeChange} required>
              {uniqueEventTypes.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
              <option value="custom">Custom...</option>
              {savedTemplates.length > 0 && (
                <optgroup label="My Templates">
                  {savedTemplates.map((t, i) => (
                    <option key={i} value={`template:${i}`}>
                      {t.name} ({t.eventType})
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
          {eventType === "custom" && (
            <label>
              Custom Event Type
              <input
                value={eventType}
                onChange={(e) => setEventType(e.target.value)}
                placeholder="my.custom.event"
                required
              />
            </label>
          )}
          <label>
            Payload (JSON)
            <textarea
              value={payload}
              onChange={(e) => setPayload(e.target.value)}
              rows={8}
              required
            />
            <div className="textarea-actions">
              <button type="button" onClick={formatJson} className="secondary small">
                Format JSON
              </button>
              <button type="button" onClick={handleSaveTemplate} className="secondary small">
                {showSaveTemplate ? "Cancel" : "Save as Template"}
              </button>
            </div>
          </label>
          {showSaveTemplate && (
            <label>
              Template Name
              <input
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                placeholder="My Order Template"
                required
              />
            </label>
          )}
          <label>
            Idempotency Key (optional)
            <div className="input-with-button">
              <input
                value={idempotencyKey}
                onChange={(e) => setIdempotencyKey(e.target.value)}
                placeholder="auto-generated if empty"
              />
              <button type="button" onClick={generateIdempotencyKey} className="secondary small">
                Generate UUID
              </button>
            </div>
          </label>
          {savedTemplates.length > 0 && (
            <details className="saved-templates-list">
              <summary>Saved Templates ({savedTemplates.length})</summary>
              <ul>
                {savedTemplates.map((t, i) => (
                  <li key={i}>
                    <span onClick={() => loadSavedTemplate(t)} style={{ cursor: "pointer" }}>
                      {t.name} <code>({t.eventType})</code>
                    </span>
                    <button type="button" onClick={(e) => { e.preventDefault(); deleteSavedTemplate(i); }} className="small danger">Delete</button>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {error && <p className="error">{error}</p>}
          <div className="modal-actions">
            <button type="button" className="secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" disabled={loading}>
              {loading ? "Sending..." : "Send Event"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
