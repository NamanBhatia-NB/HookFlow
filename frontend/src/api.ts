export interface AnalyticsSummary {
  total_events: number;
  total_deliveries: number;
  successful_deliveries: number;
  failed_deliveries: number;
  pending_deliveries: number;
  success_percentage: number;
  average_delivery_duration_ms: number;
  total_attempts: number;
}

export interface WebhookEndpoint {
  id: string;
  url: string;
  description: string | null;
  event_types: string[];
  secret_prefix: string;
  is_active: boolean;
  created_at: string;
}

export interface CreateWebhookInput {
  url: string;
  description?: string;
  event_types: string[];
  is_active?: boolean;
}

export interface UpdateWebhookInput {
  url?: string;
  description?: string | null;
  event_types?: string[];
  is_active?: boolean;
}

export interface EventItem {
  id: string;
  event_type: string;
  payload: Record<string, unknown>;
  idempotency_key: string | null;
  delivery_count?: number;
  created_at: string;
}

export interface PublishEventInput {
  event_type: string;
  payload: Record<string, unknown>;
  idempotency_key?: string;
}

export interface DeliveryAttempt {
  id: string;
  attempt_number: number;
  status: "SUCCEEDED" | "FAILED";
  http_status: number | null;
  duration_ms: number;
  error_message: string | null;
  error_code: string | null;
  response_body: string | null;
  retryable: boolean;
  attempted_at: string;
}

export interface DeliveryItem {
  id: string;
  event_id: string;
  endpoint_id: string;
  status: "PENDING" | "PROCESSING" | "RETRYING" | "SUCCEEDED" | "FAILED";
  attempt_count: number;
  max_attempts: number;
  last_http_status: number | null;
  last_error: string | null;
  last_duration_ms: number | null;
  created_at: string;
  event: { id: string; event_type: string; payload?: Record<string, unknown> };
  endpoint: { id: string; url: string; description: string | null };
  attempts?: DeliveryAttempt[];
}

export interface TestDelivery {
  id: string;
  event_type: string;
  payload: Record<string, unknown>;
  headers: Record<string, string>;
  signature_valid: boolean;
  received_at: string;
}

export interface ApiKey {
  id: string;
  name: string;
  key_prefix: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface CreateApiKeyResponse {
  api_key: ApiKey;
  key: string;
}

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:3000/api/v1";

async function apiRequest<T>(
  path: string,
  authHeader: Record<string, string>,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...authHeader,
      ...(init?.headers || {}),
    },
  });

  if (res.status === 204) {
    return undefined as T;
  }

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || `Request failed (${res.status})`);
  }
  return data as T;
}

export const hookflowApi = {
  async login(email: string, password: string): Promise<{ access_token: string }> {
    return apiRequest("/auth/login", {}, { method: "POST", body: JSON.stringify({ email, password }) });
  },
  async register(email: string, name: string, password: string): Promise<{ access_token: string; user: { id: string; email: string; name: string } }> {
    return apiRequest("/auth/register", {}, { method: "POST", body: JSON.stringify({ email, name, password }) });
  },
  async getAnalytics(auth: Record<string, string>): Promise<{ analytics: AnalyticsSummary }> {
    return apiRequest("/analytics", auth);
  },
  async listWebhooks(auth: Record<string, string>): Promise<{ data: WebhookEndpoint[] }> {
    return apiRequest("/webhooks", auth);
  },
  async createWebhook(auth: Record<string, string>, input: CreateWebhookInput): Promise<{ endpoint: WebhookEndpoint; signing_secret: string }> {
    return apiRequest("/webhooks", auth, { method: "POST", body: JSON.stringify(input) });
  },
  async updateWebhook(auth: Record<string, string>, id: string, input: UpdateWebhookInput): Promise<{ endpoint: WebhookEndpoint }> {
    return apiRequest(`/webhooks/${id}`, auth, { method: "PATCH", body: JSON.stringify(input) });
  },
  async getWebhook(auth: Record<string, string>, id: string): Promise<{ endpoint: WebhookEndpoint }> {
    return apiRequest(`/webhooks/${id}`, auth);
  },
  async rotateWebhookSecret(auth: Record<string, string>, id: string): Promise<{ endpoint: WebhookEndpoint; signing_secret: string }> {
    return apiRequest(`/webhooks/${id}/rotate-secret`, auth, { method: "POST" });
  },
  async deleteWebhook(auth: Record<string, string>, id: string): Promise<void> {
    await apiRequest(`/webhooks/${id}`, auth, { method: "DELETE" });
  },
  async toggleWebhook(auth: Record<string, string>, id: string, enable: boolean): Promise<void> {
    await apiRequest(`/webhooks/${id}/${enable ? "enable" : "disable"}`, auth, { method: "POST" });
  },
  async listEvents(auth: Record<string, string>): Promise<{ data: EventItem[] }> {
    return apiRequest("/events?limit=15", auth);
  },
  async publishEvent(auth: Record<string, string>, input: PublishEventInput): Promise<{ event: EventItem }> {
    return apiRequest("/events", auth, { method: "POST", body: JSON.stringify(input) });
  },
  async listDeliveries(
    auth: Record<string, string>,
    statusFilter?: string,
  ): Promise<{ data: DeliveryItem[] }> {
    const query = statusFilter ? `?limit=25&status=${encodeURIComponent(statusFilter)}` : "?limit=25";
    return apiRequest(`/deliveries${query}`, auth);
  },
  async getDeliveryDetail(
    auth: Record<string, string>,
    id: string,
  ): Promise<{ delivery: DeliveryItem }> {
    return apiRequest(`/deliveries/${id}`, auth);
  },
  async retryDelivery(auth: Record<string, string>, id: string): Promise<void> {
    await apiRequest(`/deliveries/${id}/retry`, auth, { method: "POST" });
  },

  // Test Receiver
  async getTestDeliveries(auth: Record<string, string>, endpointId: string): Promise<{ data: TestDelivery[] }> {
    return apiRequest(`/test-receiver/${endpointId}`, auth);
  },
  getTestReceiverUrl(endpointId: string): string {
    return `${API_BASE}/test-receiver/${endpointId}`;
  },
  createTestReceiverStream(endpointId: string): EventSource {
    return new EventSource(`${API_BASE}/test-receiver/${endpointId}/stream`);
  },

  // API Keys
  async listApiKeys(auth: Record<string, string>): Promise<{ data: ApiKey[] }> {
    return apiRequest("/api-keys", auth);
  },
  async createApiKey(auth: Record<string, string>, name: string): Promise<CreateApiKeyResponse> {
    return apiRequest("/api-keys", auth, { method: "POST", body: JSON.stringify({ name }) });
  },
  async revokeApiKey(auth: Record<string, string>, keyId: string): Promise<ApiKey> {
    return apiRequest(`/api-keys/${keyId}`, auth, { method: "DELETE" });
  },
};
