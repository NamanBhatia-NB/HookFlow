import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  AnalyticsSummary,
  DeliveryItem,
  EventItem,
  hookflowApi,
  WebhookEndpoint,
  CreateWebhookInput,
  PublishEventInput,
  TestDelivery,
} from "./api";
import { TestReceiverPanel } from "./components/TestReceiverPanel";
import { SendEventModal } from "./components/SendEventModal";
import { ApiKeyPanel } from "./components/ApiKeyPanel";
import { WebhookModal } from "./components/WebhookModal";
import { WebhookDetailModal } from "./components/WebhookDetailModal";
import { ToastContainer, useToast } from "./components/Toast";

export function App() {
  const [authMode, setAuthMode] = useState<"login" | "apikey" | "register">("login");
  const [email, setEmail] = useState("demo@hookflow.dev");
  const [password, setPassword] = useState("DemoPass123!");
  const [name, setName] = useState("Demo User");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [authHeader, setAuthHeader] = useState<Record<string, string> | null>(null);

  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [endpoints, setEndpoints] = useState<WebhookEndpoint[]>([]);
  const [events, setEvents] = useState<EventItem[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [selectedDelivery, setSelectedDelivery] = useState<DeliveryItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [showCreateWebhook, setShowCreateWebhook] = useState(false);
  const [whUrl, setWhUrl] = useState("");
  const [whDescription, setWhDescription] = useState("");
  const [whEventTypes, setWhEventTypes] = useState("order.created,user.signup");
  const [whIsActive, setWhIsActive] = useState(true);

  const [showTestReceiver, setShowTestReceiver] = useState<{ endpointId: string } | null>(null);
  const [showSendEvent, setShowSendEvent] = useState(false);
  const [showWebhookDetail, setShowWebhookDetail] = useState<{ endpointId: string } | null>(null);

  const { toasts, removeToast } = useToast();

  const loadDashboard = useCallback(
    async (headers: Record<string, string>, filter: string) => {
      setLoading(true);
      setError(null);
      try {
        const [a, w, e, d] = await Promise.all([
          hookflowApi.getAnalytics(headers),
          hookflowApi.listWebhooks(headers),
          hookflowApi.listEvents(headers),
          hookflowApi.listDeliveries(headers, filter || undefined),
        ]);
        setAnalytics(a.analytics);
        setEndpoints(w.data);
        setEvents(e.data);
        setDeliveries(d.data);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load dashboard data");
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (authHeader) {
      void loadDashboard(authHeader, statusFilter);
    }
  }, [authHeader, statusFilter, loadDashboard]);

  async function handleConnect(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      if (authMode === "apikey") {
        if (!apiKeyInput.trim()) {
          setError("Please provide an API key");
          return;
        }
        setAuthHeader({ "X-API-Key": apiKeyInput.trim() });
      } else if (authMode === "register") {
        const res = await hookflowApi.register(email, name, password);
        setAuthHeader({ Authorization: `Bearer ${res.access_token}` });
      } else {
        const res = await hookflowApi.login(email, password);
        setAuthHeader({ Authorization: `Bearer ${res.access_token}` });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    }
  }

  async function handleInspectDelivery(id: string) {
    if (!authHeader) return;
    try {
      const res = await hookflowApi.getDeliveryDetail(authHeader, id);
      setSelectedDelivery(res.delivery);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load delivery attempts");
    }
  }

  async function handleToggleEndpoint(ep: WebhookEndpoint) {
    if (!authHeader) return;
    await hookflowApi.toggleWebhook(authHeader, ep.id, !ep.is_active);
    await loadDashboard(authHeader, statusFilter);
  }

  async function handleRetryDelivery(id: string) {
    if (!authHeader) return;
    await hookflowApi.retryDelivery(authHeader, id);
    await loadDashboard(authHeader, statusFilter);
    const res = await hookflowApi.getDeliveryDetail(authHeader, id);
    setSelectedDelivery(res.delivery);
  }

  async function handleCreateWebhook(e: FormEvent) {
    e.preventDefault();
    if (!authHeader) return;
    setError(null);
    try {
      const eventTypes = whEventTypes.split(",").map((s) => s.trim()).filter(Boolean);
      if (eventTypes.length === 0) {
        setError("At least one event type is required");
        return;
      }
      const input: CreateWebhookInput = {
        url: whUrl.trim(),
        description: whDescription.trim() || undefined,
        event_types: eventTypes,
        is_active: whIsActive,
      };
      const res = await hookflowApi.createWebhook(authHeader, input);
      alert(`Webhook created!\n\nSigning secret (save this now):\n${res.signing_secret}`);
      setShowCreateWebhook(false);
      setWhUrl("");
      setWhDescription("");
      setWhEventTypes("order.created,user.signup");
      setWhIsActive(true);
      await loadDashboard(authHeader, statusFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create webhook");
    }
  }

  const handleOpenTestReceiver = (endpointId: string) => {
    setShowTestReceiver({ endpointId });
  };

  const handleOpenSendEvent = () => {
    setShowSendEvent(true);
  };

  const handleSendEventSuccess = () => {
    setShowSendEvent(false);
    if (authHeader) {
      void loadDashboard(authHeader, statusFilter);
    }
  };

  const handleOpenWebhookDetail = (endpointId: string) => {
    setShowWebhookDetail({ endpointId });
  };

  const handleWebhookDetailRefresh = () => {
    if (authHeader) {
      void loadDashboard(authHeader, statusFilter);
    }
  };

  if (!authHeader) {
    return (
      <main className="container auth-box">
        <h1>HookFlow Dashboard</h1>
        <p className="muted">Monitor registered webhook endpoints, events, deliveries, and attempts.</p>
        <div className="tabs">
          <button
            type="button"
            className={authMode === "login" ? "active" : ""}
            onClick={() => setAuthMode("login")}
          >
            Email & Password
          </button>
          <button
            type="button"
            className={authMode === "register" ? "active" : ""}
            onClick={() => setAuthMode("register")}
          >
            Register
          </button>
          <button
            type="button"
            className={authMode === "apikey" ? "active" : ""}
            onClick={() => setAuthMode("apikey")}
          >
            API Key
          </button>
        </div>

        <form onSubmit={handleConnect} className="stack">
          {authMode === "login" ? (
            <>
              <label>
                Email
                <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" required />
              </label>
              <label>
                Password
                <input
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  type="password"
                  required
                />
              </label>
            </>
          ) : authMode === "register" ? (
            <>
              <label>
                Name
                <input value={name} onChange={(e) => setName(e.target.value)} type="text" required />
              </label>
              <label>
                Email
                <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" required />
              </label>
              <label>
                Password
                <input
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  type="password"
                  required
                  minLength={8}
                />
              </label>
            </>
          ) : (
            <label>
              API Key
              <input
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder="hf_live_..."
                required
              />
            </label>
          )}
          {error && <p className="error">{error}</p>}
          <button type="submit">{authMode === "register" ? "Create Account" : "Connect"}</button>
        </form>
      </main>
    );
  }

  const allEventTypes = endpoints.flatMap((e) => e.event_types);

  return (
    <>
      <main className="container">
        <header className="topbar">
          <div>
            <h1>HookFlow</h1>
            <span className="muted">Webhook Delivery & Monitoring</span>
          </div>
          <div className="actions">
            <button type="button" onClick={() => void loadDashboard(authHeader, statusFilter)}>
              {loading ? "Refreshing..." : "Refresh"}
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setAuthHeader(null);
                setSelectedDelivery(null);
              }}
            >
              Disconnect
            </button>
          </div>
        </header>

        {error && <p className="error">{error}</p>}

        {analytics && (
          <section className="stats-grid">
            <div className="stat-card">
              <span className="label">Total Events</span>
              <strong>{analytics.total_events}</strong>
            </div>
            <div className="stat-card">
              <span className="label">Succeeded</span>
              <strong className="ok">{analytics.successful_deliveries}</strong>
            </div>
            <div className="stat-card">
              <span className="label">Failed</span>
              <strong className="fail">{analytics.failed_deliveries}</strong>
            </div>
            <div className="stat-card">
              <span className="label">Pending</span>
              <strong>{analytics.pending_deliveries}</strong>
            </div>
            <div className="stat-card">
              <span className="label">Success Rate</span>
              <strong>{analytics.success_percentage}%</strong>
            </div>
            <div className="stat-card">
              <span className="label">Avg Duration</span>
              <strong>{analytics.average_delivery_duration_ms} ms</strong>
            </div>
          </section>
        )}

        <section className="panel">
          <div className="panel-header">
            <h2>Registered Endpoints ({endpoints.length})</h2>
            <button type="button" onClick={() => setShowCreateWebhook(true)}>
              Create Webhook
            </button>
          </div>
          <table>
            <thead>
              <tr>
                <th>URL</th>
                <th>Event Types</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {endpoints.map((ep) => (
                <tr key={ep.id} onClick={() => handleOpenWebhookDetail(ep.id)} style={{ cursor: "pointer" }}>
                  <td>
                    <code>{ep.url}</code>
                    {ep.description && <div className="muted small">{ep.description}</div>}
                  </td>
                  <td>{ep.event_types.join(", ")}</td>
                  <td>
                    <span className={`badge ${ep.is_active ? "SUCCEEDED" : "FAILED"}`}>
                      {ep.is_active ? "Active" : "Disabled"}
                    </span>
                  </td>
                  <td>
                    <button type="button" className="secondary" onClick={(e) => { e.stopPropagation(); handleOpenWebhookDetail(ep.id); }}>
                      Details
                    </button>
                    <button type="button" className="secondary" onClick={(e) => { e.stopPropagation(); handleOpenTestReceiver(ep.id); }}>
                      Test
                    </button>
                  </td>
                </tr>
              ))}
              {endpoints.length === 0 && (
                <tr>
                  <td colSpan={4} className="muted">
                    No endpoints registered.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>

        <ApiKeyPanel authHeader={authHeader} />

        <section className="panel">
          <div className="panel-header">
            <h2>Deliveries ({deliveries.length})</h2>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All Statuses</option>
              <option value="PENDING">PENDING</option>
              <option value="PROCESSING">PROCESSING</option>
              <option value="RETRYING">RETRYING</option>
              <option value="SUCCEEDED">SUCCEEDED</option>
              <option value="FAILED">FAILED</option>
            </select>
          </div>
          <table>
            <thead>
              <tr>
                <th>Event</th>
                <th>Endpoint</th>
                <th>Status</th>
                <th>Attempts</th>
                <th>HTTP / Duration</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {deliveries.map((d) => (
                <tr key={d.id}>
                  <td>
                    <strong>{d.event.event_type}</strong>
                    <div className="muted small">{new Date(d.created_at).toLocaleString()}</div>
                  </td>
                  <td>
                    <code>{d.endpoint.url}</code>
                  </td>
                  <td>
                    <span className={`badge ${d.status}`}>{d.status}</span>
                  </td>
                  <td>
                    {d.attempt_count}/{d.max_attempts}
                  </td>
                  <td>
                    {d.last_http_status ?? "-"} {d.last_duration_ms ? `(${d.last_duration_ms}ms)` : ""}
                  </td>
                  <td>
                    <button type="button" onClick={() => void handleInspectDelivery(d.id)}>
                      Attempts
                    </button>
                  </td>
                </tr>
              ))}
              {deliveries.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted">
                    No deliveries found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>

        {selectedDelivery && (
          <section className="panel">
            <div className="panel-header">
              <h2>Delivery Attempts - {selectedDelivery.event.event_type}</h2>
              <div className="actions">
                {selectedDelivery.status === "FAILED" && (
                  <button type="button" onClick={() => void handleRetryDelivery(selectedDelivery.id)}>
                    Manual Retry
                  </button>
                )}
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setSelectedDelivery(null)}
                >
                  Close
                </button>
              </div>
            </div>
            <p className="muted small">Delivery ID: {selectedDelivery.id}</p>
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Status</th>
                  <th>HTTP</th>
                  <th>Duration</th>
                  <th>Error / Response</th>
                  <th>Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {(selectedDelivery.attempts || []).map((a) => (
                  <tr key={a.id}>
                    <td>{a.attempt_number}</td>
                    <td>
                      <span className={`badge ${a.status}`}>{a.status}</span>
                    </td>
                    <td>{a.http_status ?? "-"}</td>
                    <td>{a.duration_ms} ms</td>
                    <td>{a.error_message || a.response_body || "OK"}</td>
                    <td>{new Date(a.attempted_at).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        <section className="panel">
          <div className="panel-header">
            <h2>Recent Events ({events.length})</h2>
            <button type="button" onClick={handleOpenSendEvent}>
              Send Test Event
            </button>
          </div>
          <table>
            <thead>
              <tr>
                <th>Event Type</th>
                <th>Idempotency Key</th>
                <th>Deliveries</th>
                <th>Created At</th>
              </tr>
            </thead>
            <tbody>
              {events.map((ev) => (
                <tr key={ev.id}>
                  <td>
                    <strong>{ev.event_type}</strong>
                  </td>
                  <td>{ev.idempotency_key || "-"}</td>
                  <td>{ev.delivery_count ?? "-"}</td>
                  <td>{new Date(ev.created_at).toLocaleString()}</td>
                </tr>
              ))}
              {events.length === 0 && (
                <tr>
                  <td colSpan={4} className="muted">
                    No events published yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>

        {showCreateWebhook && (
          <WebhookModal
            authHeader={authHeader}
            isEdit={false}
            onClose={() => setShowCreateWebhook(false)}
            onSuccess={() => { setShowCreateWebhook(false); if (authHeader) void loadDashboard(authHeader, statusFilter); }}
          />
        )}

        {showTestReceiver && (
          <TestReceiverPanel
            authHeader={authHeader}
            endpointId={showTestReceiver.endpointId}
            onClose={() => setShowTestReceiver(null)}
          />
        )}

        {showSendEvent && (
          <SendEventModal
            authHeader={authHeader}
            webhookEventTypes={allEventTypes}
            onClose={() => setShowSendEvent(false)}
            onSuccess={handleSendEventSuccess}
          />
        )}

        {showWebhookDetail && (
          <WebhookDetailModal
            authHeader={authHeader}
            endpointId={showWebhookDetail.endpointId}
            onClose={() => setShowWebhookDetail(null)}
            onRefresh={handleWebhookDetailRefresh}
          />
        )}
      </main>
      <ToastContainer toasts={toasts} onRemove={removeToast} />
    </>
  );
}
