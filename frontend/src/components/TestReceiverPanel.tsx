import { useEffect, useRef, useState } from "react";
import { hookflowApi, TestDelivery } from "../api";

interface TestReceiverPanelProps {
  authHeader: Record<string, string>;
  endpointId: string;
  onClose: () => void;
}

export function TestReceiverPanel({ authHeader, endpointId, onClose }: TestReceiverPanelProps) {
  const [deliveries, setDeliveries] = useState<TestDelivery[]>([]);
  const [connected, setConnected] = useState(false);
  const [copied, setCopied] = useState(false);
  const eventSourceRef = useRef<EventSource | null>(null);
  const testUrl = hookflowApi.getTestReceiverUrl(endpointId);

  useEffect(() => {
    // Initial fetch
    hookflowApi.getTestDeliveries(authHeader, endpointId).then((res) => {
      setDeliveries(res.data);
    });

    // SSE connection
    const es = hookflowApi.createTestReceiverStream(endpointId);
    eventSourceRef.current = es;

    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);

    es.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === "initial" || msg.type === "update") {
          setDeliveries(msg.data);
        }
      } catch {
        // Ignore parse errors
      }
    };

    return () => {
      es.close();
      eventSourceRef.current = null;
    };
  }, [authHeader, endpointId]);

  const copyUrl = async () => {
    await navigator.clipboard.writeText(testUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const formatJson = (obj: unknown) =>
    JSON.stringify(obj, null, 2).slice(0, 500) + (JSON.stringify(obj).length > 500 ? "..." : "");

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Test Receiver for Endpoint</h3>
          <button className="close-btn" onClick={onClose}>
            {"\u2715"}
          </button>
        </div>

        <div className="test-receiver-content">
          <div className="url-section">
            <label>Test Webhook URL</label>
            <div className="url-input-group">
              <input value={testUrl} readOnly />
              <button onClick={copyUrl} className={copied ? "copied" : ""}>
                {copied ? "Copied!" : "Copy"}
              </button>
            </div>
            <p className="muted small">POST to this URL to test your webhook. HMAC signature verified.</p>
          </div>

          <div className="status-bar">
            <span className={connected ? "status-connected" : "status-disconnected"}>
              {connected ? "Live" : "Disconnected"}
            </span>
            <span className="muted">{deliveries.length} deliveries received</span>
          </div>

          <table className="deliveries-table">
            <thead>
              <tr>
                <th>Event Type</th>
                <th>Payload</th>
                <th>Signature</th>
                <th>Received</th>
              </tr>
            </thead>
            <tbody>
              {deliveries.map((d) => (
                <tr key={d.id}>
                  <td>
                    <code>{d.event_type}</code>
                  </td>
                  <td>
                    <pre>{formatJson(d.payload)}</pre>
                  </td>
                  <td>
                    <span className={`badge ${d.signature_valid ? "ok" : "fail"}`}>
                      {d.signature_valid ? "Valid" : "Invalid"}
                    </span>
                  </td>
                  <td>{new Date(d.received_at).toLocaleString()}</td>
                </tr>
              ))}
              {deliveries.length === 0 && (
                <tr>
                  <td colSpan={4} className="muted center">
                    No test deliveries yet. Send a request to the URL above.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
