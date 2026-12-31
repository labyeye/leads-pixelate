import { announceRefund, isRefundMessage } from "@/lib/refundNotice";
const API_BASE = import.meta.env.VITE_API_URL || "/api";

class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
    this.name = "ApiError";
  }
}

// Auth is an httpOnly cookie set by the backend — invisible to JS, so there
// is nothing for an XSS payload to read here. Every request just needs to
// carry cookies (credentials: "include") and echo the CSRF cookie back as a
// header (double-submit pattern) on mutating requests.
function readCookie(name: string): string | null {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

function getCsrfToken(): string | null {
  return readCookie("csrf_token");
}

function hasSession(): boolean {
  // access_token is httpOnly (unreadable); csrf_token is set alongside it
  // in the same response, so its presence is a reliable "might be logged in"
  // signal without needing a network round trip.
  return !!readCookie("csrf_token");
}

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

let refreshInFlight: Promise<boolean> | null = null;

async function tryRefresh(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = fetch(`${API_BASE}/auth/refresh`, {
      method: "POST",
      credentials: "include",
      headers: { "X-Requested-With": "XMLHttpRequest" },
    })
      .then((res) => res.ok)
      .catch(() => false)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

const NETWORK_MSG =
  "Can't reach the server. Please check your internet connection and try again.";
const statusMsg = (s: number) =>
  s === 429
    ? "Too many attempts. Please wait a minute and try again."
    : s === 413
      ? "That file is too large. Please choose a smaller one."
      : s === 403
        ? "You don't have permission to do this."
        : s === 404
          ? "We couldn't find what you were looking for."
          : s >= 500
            ? "Something went wrong on our side. Please try again in a moment."
            : "Something went wrong. Please try again.";

// Reads an upload response without assuming JSON — proxies (nginx 413, 502, rate
// limits) answer with plain text/HTML, which would otherwise surface as
// "Unexpected token ... is not valid JSON".
async function readUploadResponse(res: Response, fallback: string) {
  const text = await res.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {}
  if (!res.ok) {
    throw new Error(
      data.message ||
        (res.status === 413 ? statusMsg(413) : `${fallback} (${res.status})`),
    );
  }
  return data;
}

async function request<T>(
  endpoint: string,
  options: RequestInit = {},
  _retried = false,
): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Requested-With": "XMLHttpRequest",
    ...(options.headers as Record<string, string>),
  };

  if (MUTATING_METHODS.has(method)) {
    const csrf = getCsrfToken();
    if (csrf) headers["X-CSRF-Token"] = csrf;
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${endpoint}`, {
      ...options,
      headers,
      credentials: "include",
    });
  } catch (e) {
    if ((e as Error)?.name === "AbortError") throw e; // the caller cancelled on purpose
    throw new ApiError(NETWORK_MSG, 0);
  }

  let data: any = {};
  try {
    const text = await response.text();
    if (text) data = JSON.parse(text);
  } catch {}

  if (!response.ok) {
    if (response.status === 401 && endpoint !== "/auth/me" && !_retried) {
      // Access token cookie likely expired (15 min lifetime) — refresh once
      // silently and retry before giving up and bouncing to /login.
      const refreshed = await tryRefresh();
      if (refreshed) {
        return request<T>(endpoint, options, true);
      }
      window.location.href = "/login";
    }
    if (
      response.status === 403 &&
      typeof data.message === "string" &&
      data.message.toLowerCase().includes("subscription")
    ) {
      window.dispatchEvent(new Event("subscription-expired"));
    }
    if (isRefundMessage(data.message)) announceRefund(data.message);
    throw new ApiError(
      data.message || statusMsg(response.status),
      response.status,
    );
  }

  return data;
}

export const authAPI = {
  login: (email: string, password: string) =>
    request<{ success: boolean; data: any }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  register: (userData: {
    name: string;
    email: string;
    password: string;
    companyName?: string;
    role?: string;
    phone?: string;
    department?: string;
  }) =>
    request<{ success: boolean; data: any }>("/auth/register", {
      method: "POST",
      body: JSON.stringify(userData),
    }),

  getMe: () => request<{ success: boolean; data: any }>("/auth/me"),

  updateProfile: (updates: {
    name?: string;
    phone?: string;
    department?: string;
  }) =>
    request<{ success: boolean; data: any }>("/auth/me", {
      method: "PUT",
      body: JSON.stringify(updates),
    }),

  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ success: boolean; data: any }>("/auth/change-password", {
      method: "PUT",
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

  logout: () =>
    request<{ success: boolean; message: string }>("/auth/logout", {
      method: "POST",
    }),

  forgotPassword: (email: string) =>
    request<{ success: boolean; message: string }>("/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),

  resetPassword: (token: string, password: string) =>
    request<{ success: boolean; message: string }>(
      `/auth/reset-password/${token}`,
      {
        method: "POST",
        body: JSON.stringify({ password }),
      },
    ),

  forgotPasswordMethods: (email: string) =>
    request<{ success: boolean; data: { methods: string[] } }>(
      `/auth/forgot-password/methods?email=${encodeURIComponent(email)}`,
    ),

  forgotPasswordWhatsapp: (email: string) =>
    request<{ success: boolean; message: string }>(
      "/auth/forgot-password/whatsapp",
      { method: "POST", body: JSON.stringify({ email }) },
    ),

  resetPasswordWithOtp: (email: string, otp: string, password: string) =>
    request<{ success: boolean; message: string }>(
      "/auth/reset-password/otp/whatsapp",
      { method: "POST", body: JSON.stringify({ email, otp, password }) },
    ),

  resetPasswordWithTotp: (email: string, token: string, password: string) =>
    request<{ success: boolean; message: string }>(
      "/auth/reset-password/otp/totp",
      { method: "POST", body: JSON.stringify({ email, token, password }) },
    ),

  sendPhoneOtp: () =>
    request<{ success: boolean; message: string }>("/auth/phone/send-otp", {
      method: "POST",
    }),

  verifyPhoneOtp: (otp: string) =>
    request<{ success: boolean; message: string }>("/auth/phone/verify-otp", {
      method: "POST",
      body: JSON.stringify({ otp }),
    }),

  totpSetup: () =>
    request<{
      success: boolean;
      data: { otpauthUrl: string; qrCode: string; secret: string };
    }>("/auth/2fa/totp/setup", { method: "POST" }),

  totpVerifySetup: (token: string) =>
    request<{ success: boolean; message: string }>("/auth/2fa/totp/verify", {
      method: "POST",
      body: JSON.stringify({ token }),
    }),

  totpDisable: () =>
    request<{ success: boolean; message: string }>("/auth/2fa/totp/disable", {
      method: "POST",
    }),

  // Login-time 2FA verification (called after email+password when requires2FA)
  verify2FA: (userId: string, token: string) =>
    request<{ success: boolean; data: any }>("/auth/2fa/verify", {
      method: "POST",
      body: JSON.stringify({ userId, token }),
    }),

  // WhatsApp phone OTP login (send + verify)
  loginSendOtp: (phone: string) =>
    request<{ success: boolean; message: string }>("/auth/login/otp/send", {
      method: "POST",
      body: JSON.stringify({ phone }),
    }),

  loginVerifyOtp: (phone: string, otp: string) =>
    request<{ success: boolean; data: any }>("/auth/login/otp/verify", {
      method: "POST",
      body: JSON.stringify({ phone, otp }),
    }),

  // Passkey / WebAuthn login
  passkeyLoginOptions: (email?: string) =>
    request<{ success: boolean; data: any }>(
      `/auth/passkey/login-options${email ? `?email=${encodeURIComponent(email)}` : ""}`,
    ),

  passkeyLogin: (assertion: object) =>
    request<{ success: boolean; data: any }>("/auth/passkey/login", {
      method: "POST",
      body: JSON.stringify(assertion),
    }),

  // Passkey registration (for Settings / Account Security)
  passkeyRegisterOptions: () =>
    request<{ success: boolean; data: any }>("/auth/passkey/register-options", {
      method: "POST",
    }),

  passkeyRegister: (credential: object) =>
    request<{ success: boolean; message: string }>("/auth/passkey/register", {
      method: "POST",
      body: JSON.stringify(credential),
    }),

  passkeyList: () =>
    request<{
      success: boolean;
      data: {
        _id: string;
        name: string;
        createdAt: string;
        lastUsedAt: string | null;
      }[];
    }>("/auth/passkey"),

  passkeyDelete: (id: string) =>
    request<{ success: boolean }>(`/auth/passkey/${id}`, { method: "DELETE" }),

  // Signed-in devices
  sessions: () =>
    request<{
      success: boolean;
      data: {
        _id: string;
        deviceName: string;
        platform: string;
        ip: string;
        createdAt: string;
        lastActiveAt: string;
        current: boolean;
      }[];
    }>("/auth/sessions"),

  removeSession: (id: string) =>
    request<{ success: boolean }>(`/auth/sessions/${id}`, { method: "DELETE" }),

  removeOtherSessions: () =>
    request<{ success: boolean }>("/auth/sessions", { method: "DELETE" }),

  // Backup codes
  backupCodesStatus: () =>
    request<{
      success: boolean;
      data: { remaining: number; generatedAt: string | null };
    }>("/auth/backup-codes"),

  generateBackupCodes: (password: string) =>
    request<{ success: boolean; data: { codes: string[] } }>(
      "/auth/backup-codes",
      { method: "POST", body: JSON.stringify({ password }) },
    ),

  // Email OTP login
  loginSendEmailOtp: (email: string) =>
    request<{ success: boolean; message: string }>(
      "/auth/login/email-otp/send",
      { method: "POST", body: JSON.stringify({ email }) },
    ),

  loginVerifyEmailOtp: (email: string, otp: string) =>
    request<{ success: boolean; data: any }>("/auth/login/email-otp/verify", {
      method: "POST",
      body: JSON.stringify({ email, otp }),
    }),

  // Verify a new / current email with a code sent to it
  sendContactOtp: (type: "email" | "phone", value: string) =>
    request<{ success: boolean; message: string }>("/auth/contact/send-otp", {
      method: "POST",
      body: JSON.stringify({ type, value }),
    }),

  verifyContactOtp: (otp: string) =>
    request<{ success: boolean; message: string; data: any }>(
      "/auth/contact/verify-otp",
      { method: "POST", body: JSON.stringify({ otp }) },
    ),

  // Password reset via backup code / passkey
  resetPasswordWithBackupCode: (email: string, code: string, password: string) =>
    request<{ success: boolean }>("/auth/reset/backup", {
      method: "POST",
      body: JSON.stringify({ email, code, password }),
    }),

  resetPasskeyOptions: () =>
    request<{ success: boolean; data: any }>("/auth/reset/passkey-options"),

  resetPasswordWithPasskey: (payload: object) =>
    request<{ success: boolean }>("/auth/reset/passkey", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};

export const aiCallingAPI = {
  getSettings: () =>
    request<{ success: boolean; data: any }>("/ai-calling/settings"),

  updateSettings: (settingsData: object) =>
    request<{ success: boolean; message: string; data: any }>(
      "/ai-calling/settings",
      {
        method: "PUT",
        body: JSON.stringify(settingsData),
      },
    ),

  testConnection: (apiKey?: string, agentId?: string) =>
    request<{ success: boolean; message: string; agent?: any }>(
      "/ai-calling/test-connection",
      {
        method: "POST",
        body: JSON.stringify({ apiKey, agentId }),
      },
    ),

  callLead: (leadId: string) =>
    request<{ success: boolean; message: string; data: any }>(
      `/ai-calling/call-lead/${leadId}`,
      {
        method: "POST",
      },
    ),

  getLeadCallLogs: (leadId: string) =>
    request<{ success: boolean; data: any[] }>(`/ai-calling/logs/${leadId}`),
};

// Manual calls: Twilio rings the agent, then the lead (backend: routes/callRoutes.js).
export const callsAPI = {
  manual: (body: { leadId: string; agentPhone?: string; remember?: boolean }) =>
    request<{
      success: boolean;
      message: string;
      data: { callLogId: string; callSid: string };
    }>("/calls/manual", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  status: (id: string) =>
    request<{
      success: boolean;
      data: { status: string; durationSeconds: number; errorReason: string };
    }>(`/calls/${id}`),
};

export interface AppNotification {
  _id: string;
  type: string;
  title: string;
  body: string;
  data?: { screen?: string; id?: string; phone?: string };
  read: boolean;
  createdAt: string;
}

export const notificationsAPI = {
  list: () =>
    request<{ success: boolean; data: AppNotification[]; unread: number }>(
      "/notifications?limit=30",
    ),
  unreadCount: () =>
    request<{ success: boolean; unread: number }>("/notifications/unread-count"),
  markRead: (id: string) =>
    request<{ success: boolean }>(`/notifications/${id}/read`, { method: "PATCH" }),
  markAllRead: () =>
    request<{ success: boolean }>("/notifications/read-all", { method: "POST" }),
  clear: () => request<{ success: boolean }>("/notifications", { method: "DELETE" }),
};

export const celebrationsAPI = {
  today: () => request<{ success: boolean; data: any[] }>("/celebrations"),
};

export const usersAPI = {
  getAll: (params?: Record<string, string>) => {
    const query = params ? "?" + new URLSearchParams(params).toString() : "";
    return request<{ success: boolean; count: number; data: any[] }>(
      `/users${query}`,
    );
  },
  getById: (id: string) =>
    request<{ success: boolean; data: any }>(`/users/${id}`),
  create: (userData: any) =>
    request<{ success: boolean; data: any }>("/users", {
      method: "POST",
      body: JSON.stringify(userData),
    }),
  update: (id: string, updates: any) =>
    request<{ success: boolean; data: any }>(`/users/${id}`, {
      method: "PUT",
      body: JSON.stringify(updates),
    }),
  // transferTo: user id to receive their leads, "" to leave them unassigned.
  delete: (id: string, transferTo?: string) =>
    request<{
      success: boolean;
      message: string;
      leadsMoved?: number;
      movedTo?: string | null;
    }>(`/users/${id}`, {
      method: "DELETE",
      body:
        transferTo === undefined ? undefined : JSON.stringify({ transferTo }),
    }),
  leadCount: (id: string) =>
    request<{ success: boolean; data: { count: number } }>(
      `/users/${id}/lead-count`,
    ),
  updateAutoAssign: (userIds: string[]) =>
    request<{ success: boolean; message: string }>("/users/auto-assign", {
      method: "POST",
      body: JSON.stringify({ userIds }),
    }),
  addDocument: (
    userId: string,
    doc: { name: string; type: string; url: string },
  ) =>
    request<{ success: boolean; data: any[] }>(`/users/${userId}/documents`, {
      method: "POST",
      body: JSON.stringify(doc),
    }),
  removeDocument: (userId: string, docId: string) =>
    request<{ success: boolean; data: any[] }>(
      `/users/${userId}/documents/${docId}`,
      { method: "DELETE" },
    ),
};

export interface Role {
  _id: string;
  name: string;
  tier:
    | "admin"
    | "sales_executive"
    | "service_manager"
    | "accountant"
    | "sales_manager"
    | "marketing_manager"
    | "telecaller";
  isDefault: boolean;
  userCount: number;
}

export const rolesAPI = {
  getAll: () => request<{ success: boolean; data: Role[] }>("/roles"),
  create: (data: { name: string; tier: string }) =>
    request<{ success: boolean; data: Role }>("/roles", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  update: (id: string, data: { name?: string; tier?: string }) =>
    request<{ success: boolean; data: Role }>(`/roles/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  delete: (id: string) =>
    request<{ success: boolean; message: string }>(`/roles/${id}`, {
      method: "DELETE",
    }),
};

export const uploadAPI = {
  upload: (file: File) => {
    const formData = new FormData();
    formData.append("file", file);
    const csrf = getCsrfToken();
    return fetch(`${API_BASE}/upload`, {
      method: "POST",
      credentials: "include",
      headers: {
        "X-Requested-With": "XMLHttpRequest",
        ...(csrf ? { "X-CSRF-Token": csrf } : {}),
      },
      body: formData,
    }).then(
      async (res) =>
        (await readUploadResponse(res, "Upload failed")) as {
          success: boolean;
          url: string;
        },
    );
  },
};

export const leadsAPI = {
  // The whole list in pages of 500: onPage gets what has arrived so far, so the first leads show at once.
  getAllPages: async (params: Record<string, string> = {}, onPage?: (leads: any[]) => void) => {
    const page = (n: number) =>
      request<{ data: any[]; pages: number }>(
        `/leads?${new URLSearchParams({ ...params, page: String(n), limit: "500" })}`,
      );
    const first = await page(1);
    const byId = new Map<string, any>(first.data.map((l) => [l._id, l]));
    onPage?.([...byId.values()]);
    for (let n = 2; n <= first.pages; n += 3) {
      const batch = [n, n + 1, n + 2].filter((x) => x <= first.pages);
      for (const r of await Promise.all(batch.map(page))) r.data.forEach((l) => byId.set(l._id, l));
      onPage?.([...byId.values()]);
    }
    return { data: [...byId.values()] };
  },
  merge: (id: string, from: string) =>
    request<any>(`/leads/${id}/merge`, { method: "POST", body: JSON.stringify({ from }) }),
  addFile: (id: string, file: { url: string; name: string }) =>
    request<any>(`/leads/${id}/files`, { method: "POST", body: JSON.stringify(file) }),
  removeFile: (id: string, fileId: string) =>
    request<any>(`/leads/${id}/files/${fileId}`, { method: "DELETE" }),
  setOptOut: (id: string, optOut: boolean) =>
    request<any>(`/leads/${id}/whatsapp-opt-out`, { method: "PUT", body: JSON.stringify({ optOut }) }),
  getAll: (params?: Record<string, string>) => {
    const query = params ? "?" + new URLSearchParams(params).toString() : "";
    return request<{
      success: boolean;
      count: number;
      total: number;
      data: any[];
    }>(`/leads${query}`);
  },
  getById: (id: string) =>
    request<{ success: boolean; data: any }>(`/leads/${id}`),
  create: (leadData: any) =>
    request<{ success: boolean; data: any }>("/leads", {
      method: "POST",
      body: JSON.stringify(leadData),
    }),
  update: (id: string, updates: any) =>
    request<{ success: boolean; data: any }>(`/leads/${id}`, {
      method: "PUT",
      body: JSON.stringify(updates),
    }),
  delete: (id: string) =>
    request<{ success: boolean; message: string }>(`/leads/${id}`, {
      method: "DELETE",
    }),
  // Correct the latest status change: its stage and/or remark. No new history entry is added.
  editLatestStatus: (
    id: string,
    body: { status?: string; remarks?: string; lostReason?: string; [k: string]: any },
  ) =>
    request<{ success: boolean; data: any }>(
      `/leads/${id}/status-history/latest`,
      { method: "PUT", body: JSON.stringify(body) },
    ),
  addNote: (id: string, text: string) =>
    request<{ success: boolean; data: any }>(`/leads/${id}/notes`, {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  convertToClient: (
    id: string,
    data: { address: string; businessType: string; remarks?: string },
  ) =>
    request<{ success: boolean; data: any; message: string }>(
      `/leads/${id}/convert`,
      {
        method: "POST",
        body: JSON.stringify(data),
      },
    ),
  bulkAssign: (leadIds: string[], assignedTo: string) =>
    request<{ success: boolean; updatedCount: number; skippedCount: number }>(
      "/leads/bulk-assign",
      {
        method: "POST",
        body: JSON.stringify({ leadIds, assignedTo }),
      },
    ),
  bulkUpdateStatus: (
    leadIds: string[],
    status: string,
    remarks?: string,
    extra: { lostReason?: string; followUpDate?: Date; visitScheduledDate?: Date; visitActualDate?: Date } = {},
  ) =>
    request<{
      success: boolean;
      updatedCount: number;
      skipped: { id: string; name: string; reason: string }[];
    }>("/leads/bulk-status", {
      method: "POST",
      body: JSON.stringify({ leadIds, status, remarks, ...extra }),
    }),
  bulkDelete: (leadIds: string[]) =>
    request<{ success: boolean; deletedCount: number; message: string }>(
      "/leads/bulk-delete",
      { method: "POST", body: JSON.stringify({ leadIds }) },
    ),
  bulkEmail: (leadIds: string[], subject: string, message: string) =>
    request<{
      success: boolean;
      sentCount: number;
      skipped: { id: string; name: string; reason: string }[];
    }>("/leads/bulk-email", {
      method: "POST",
      body: JSON.stringify({ leadIds, subject, message }),
    }),
  importBulk: (
    leads: any[],
    options: { source?: string; assigneeIds?: string[]; sendWelcome?: boolean } = {},
  ) =>
    request<{ success: boolean; count: number; duplicates: number; message: string }>(
      "/leads/import",
      { method: "POST", body: JSON.stringify({ leads, ...options }) },
    ),
  getColumnPreferences: () =>
    request<{ success: boolean; data: Record<string, boolean> }>(
      "/leads/column-preferences",
    ),
  updateColumnPreferences: (columns: Record<string, boolean>) =>
    request<{ success: boolean; data: Record<string, boolean> }>(
      "/leads/column-preferences",
      { method: "PUT", body: JSON.stringify({ columns }) },
    ),
  getSavedViews: () =>
    request<{ success: boolean; data: SavedView[] }>("/leads/saved-views"),
  createSavedView: (name: string, filters: Record<string, any>) =>
    request<{ success: boolean; data: SavedView }>("/leads/saved-views", {
      method: "POST",
      body: JSON.stringify({ name, filters }),
    }),
  updateSavedView: (
    id: string,
    updates: Partial<{ name: string; filters: Record<string, any> }>,
  ) =>
    request<{ success: boolean; data: SavedView }>(`/leads/saved-views/${id}`, {
      method: "PUT",
      body: JSON.stringify(updates),
    }),
  deleteSavedView: (id: string) =>
    request<{ success: boolean; data: {} }>(`/leads/saved-views/${id}`, {
      method: "DELETE",
    }),
};

export interface SavedView {
  _id: string;
  tenantId: string;
  name: string;
  filters: Record<string, any>;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export const reportsAPI = {
  getStatusHistory: (params?: Record<string, string>) => {
    const query = params ? "?" + new URLSearchParams(params).toString() : "";
    return request<{ success: boolean; count: number; data: any[] }>(
      `/leads/reports/status-history${query}`,
    );
  },
};

export const tradeindiaSyncAPI = {
  sync: () =>
    request<{ success: boolean; message: string; data: any }>(
      "/leads/tradeindia/sync",
      { method: "POST", body: JSON.stringify({}) },
    ),
  getStatus: () =>
    request<{ success: boolean; data: any }>("/leads/tradeindia/status"),
  connect: (
    userId: string,
    profileId: string,
    apiKey: string,
    apiUrl: string,
  ) =>
    request<{ success: boolean; message: string }>(
      "/leads/tradeindia/connect",
      {
        method: "POST",
        body: JSON.stringify({ userId, profileId, apiKey, apiUrl }),
      },
    ),
  disconnect: () =>
    request<{ success: boolean; message: string }>(
      "/leads/tradeindia/disconnect",
      { method: "POST" },
    ),
  updateSettings: (assigneeIds: string[], batchSize?: number) =>
    request<{ success: boolean; message: string }>(
      "/leads/tradeindia/settings",
      { method: "POST", body: JSON.stringify({ assigneeIds, batchSize }) },
    ),
};

export const justdialSyncAPI = {
  getStatus: () =>
    request<{ success: boolean; data: any }>("/leads/justdial/status"),
  connect: (apiKey?: string) =>
    request<{
      success: boolean;
      message: string;
      data: { webhookUrl: string };
    }>("/leads/justdial/connect", {
      method: "POST",
      body: JSON.stringify({ apiKey: apiKey || "" }),
    }),
  disconnect: () =>
    request<{ success: boolean; message: string }>(
      "/leads/justdial/disconnect",
      { method: "POST" },
    ),
  updateSettings: (assigneeIds: string[], batchSize?: number) =>
    request<{ success: boolean; message: string }>("/leads/justdial/settings", {
      method: "POST",
      body: JSON.stringify({ assigneeIds, batchSize }),
    }),
};

export const dashboardAPI = {
  getStats: () => request<{ success: boolean; data: any }>("/dashboard/stats"),
  getMyPace: () => request<{ success: boolean; data: any }>("/dashboard/my-pace"),
  // Leads by Indian state and by country (from phone code), with wins.
  getGeo: (range?: { from: string; to: string }) =>
    request<{ success: boolean; data: any }>(
      range
        ? `/dashboard/geo?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`
        : "/dashboard/geo",
    ),
  // range: exact ISO from/to (custom filter); without it, a rolling window ending now.
  getLive: (windowMin: number, range?: { from: string; to: string }) =>
    request<{ success: boolean; data: any }>(
      range
        ? `/dashboard/live?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`
        : `/dashboard/live?window=${windowMin}`,
    ),
  // month: "YYYY-MM"; default is this month.
  getTargets: (month?: string) =>
    request<{ success: boolean; data: any }>(
      `/dashboard/targets${month ? `?month=${month}` : ""}`,
    ),
  getInsights: (days = 90, range?: { from: string; to: string }) =>
    request<{ success: boolean; data: any }>(
      range
        ? `/dashboard/insights?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`
        : `/dashboard/insights?days=${days}`,
    ),
};

export const productsAPI = {
  getAll: (params?: Record<string, string>) => {
    const query = params ? "?" + new URLSearchParams(params).toString() : "";
    return request<{ success: boolean; count: number; data: any[] }>(
      `/products${query}`,
    );
  },
  create: (productData: any) =>
    request<{ success: boolean; data: any }>("/products", {
      method: "POST",
      body: JSON.stringify(productData),
    }),
  update: (id: string, productData: any) =>
    request<{ success: boolean; data: any }>(`/products/${id}`, {
      method: "PUT",
      body: JSON.stringify(productData),
    }),
  delete: (id: string) =>
    request<{ success: boolean }>(`/products/${id}`, { method: "DELETE" }),
};

// Inventory section: price books, sales orders, purchase orders, invoices (same list/create/update/remove shape).
const inventoryResource = (path: string) => ({
  getAll: () => request<{ success: boolean; count: number; data: any[] }>(path),
  create: (body: unknown) =>
    request<{ success: boolean; data: any }>(path, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  update: (id: string, body: unknown) =>
    request<{ success: boolean; data: any }>(`${path}/${id}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  remove: (id: string) =>
    request<{ success: boolean }>(`${path}/${id}`, { method: "DELETE" }),
});
export const priceBooksAPI = inventoryResource("/price-books");
export const salesOrdersAPI = inventoryResource("/sales-orders");
export const purchaseOrdersAPI = inventoryResource("/purchase-orders");
export const invoicesAPI = inventoryResource("/invoices");

export const billingAPI = {
  getPlans: () => request<{ success: boolean; data: any }>("/billing/plans"),
  getSubscription: () =>
    request<{ success: boolean; data: any }>(`/billing/subscription`),
  getInvoices: () =>
    request<{ success: boolean; data: any[] }>("/billing/invoices"),
  createOrder: (plan: string, billingCycle: "monthly" | "yearly") =>
    request<{
      success: boolean;
      data: {
        orderId: string;
        amount: number;
        currency: string;
        customerEmail: string;
        customerPhone: string;
        customerName: string;
        key: string;
      };
    }>("/billing/razorpay/create-order", {
      method: "POST",
      body: JSON.stringify({ plan, billingCycle }),
    }),
  verifyPayment: (payload: {
    razorpay_order_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
  }) =>
    request<{ success: boolean; message: string; data: any }>(
      "/billing/razorpay/verify",
      {
        method: "POST",
        body: JSON.stringify({
          razorpayOrderId: payload.razorpay_order_id,
          razorpayPaymentId: payload.razorpay_payment_id,
          razorpaySignature: payload.razorpay_signature,
        }),
      },
    ),
  cancelSubscription: () =>
    request<{ success: boolean; message: string }>("/billing/cancel", {
      method: "POST",
    }),
};

// Social Autopilot add-on (backend: routes/autopilotRoutes.js + billingRoutes.js).
// Multipart POST (logo / reference image, brand intro). fetch sets the multipart boundary itself.
function postForm<T>(
  endpoint: string,
  formData: FormData,
  failMessage: string,
): Promise<T> {
  const csrf = getCsrfToken();
  return fetch(`${API_BASE}${endpoint}`, {
    method: "POST",
    credentials: "include",
    headers: {
      "X-Requested-With": "XMLHttpRequest",
      ...(csrf ? { "X-CSRF-Token": csrf } : {}),
    },
    body: formData,
  }).then(async (res) => {
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || failMessage);
    return data as T;
  });
}

// Everything one Autopilot campaign owns: the same calls the wizard, setup and dashboard make.
function autopilotCampaignApi(id: string) {
  const base = `/autopilot/campaigns/${id}`;
  const send = (path: string, method: string, body?: unknown) =>
    request<{ success: boolean }>(`${base}${path}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return {
    get: () => request<{ success: boolean; data: any }>(base),
    update: (body: Record<string, unknown>) => send("", "PUT", body),
    remove: () => send("", "DELETE"),
    run: () => send("/run", "POST"),
    // The upcoming topics only (text, no image) — cheap, so it can be shown before the owner
    // agrees to spend on a sample image.
    previewPlan: () =>
      request<{
        success: boolean;
        data: {
          scheduledAt: string;
          platforms: string[];
          topic: string;
          angle: string;
          headline: string;
        }[];
      }>(`${base}/preview-plan`, { method: "POST" }),
    // One sample post from the current settings (nothing is scheduled).
    preview: () =>
      request<{
        success: boolean;
        data: {
          caption: string;
          hashtags: string[];
          images: string[];
          platforms: string[];
          format: "image" | "carousel" | "reel";
          topic: string;
          imagePrompt: string;
          story?: string;
          video?: string;
        };
      }>(`${base}/preview`, { method: "POST" }),
    analyze: (accountId?: string) =>
      request<{ success: boolean; started: boolean }>(`${base}/analyze`, {
        method: "POST",
        body: JSON.stringify({ accountId }),
      }),
    saveBrandProfile: (profile: Record<string, unknown>) =>
      send("/brand-profile", "PUT", profile),
    saveBrand: (patch: Record<string, unknown>) => send("/brand", "PUT", patch),
    saveIntro: (text: string, file?: File | null) => {
      const formData = new FormData();
      formData.append("text", text);
      if (file) formData.append("file", file);
      return postForm<{ success: boolean }>(
        `${base}/intro`,
        formData,
        "Could not save your brand intro",
      );
    },
    deleteIntroPdf: () => send("/intro/pdf", "DELETE"),
    uploadLogo: (file: File, name?: string) => {
      const formData = new FormData();
      formData.append("file", file);
      if (name) formData.append("name", name);
      return postForm<{
        success: boolean;
        data: { id: string; name: string; url: string };
      }>(`${base}/logos`, formData, "Logo upload failed");
    },
    deleteLogo: (logoId: string) => send(`/logos/${logoId}`, "DELETE"),
    // The AI presenter for talking reels: a consented photo, or an AI-made face from a description.
    uploadActor: (file: File, voice: string) => {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("voice", voice);
      formData.append("consent", "true");
      return postForm<{ success: boolean }>(
        `${base}/actor`,
        formData,
        "Photo upload failed",
      );
    },
    generateActor: (description: string, voice: string) =>
      send("/actor/generate", "POST", { description, voice }),
    saveActorVoice: (voice: string) => send("/actor", "PUT", { voice }),
    deleteActor: () => send("/actor", "DELETE"),
    addCompetitor: (c: { username?: string; notes?: string }) =>
      request<{
        success: boolean;
        data: { id: string; username: string; notes: string };
      }>(`${base}/competitors`, {
        method: "POST",
        body: JSON.stringify(c),
      }),
    deleteCompetitor: (competitorId: string) =>
      send(`/competitors/${competitorId}`, "DELETE"),
    uploadReference: (file: File, note?: string) => {
      const formData = new FormData();
      formData.append("file", file);
      if (note) formData.append("note", note);
      return postForm<{
        success: boolean;
        data: { id: string; url: string; note: string };
      }>(`${base}/references`, formData, "Image upload failed");
    },
    deleteReference: (refId: string) => send(`/references/${refId}`, "DELETE"),
  };
}
export type CampaignAPI = ReturnType<typeof autopilotCampaignApi>;

export const autopilotAPI = {
  // AI product photoshoot: one of our uploaded product photos re-shot in a style; returns the new photo URL.
  photoshoot: (photoUrl: string, style: string) =>
    request<{ success: boolean; url: string }>("/autopilot/photoshoot", {
      method: "POST",
      body: JSON.stringify({ photoUrl, style }),
    }),
  overview: () =>
    request<{ success: boolean; data: AutopilotOverview }>("/autopilot"),
  createCampaign: (name: string) =>
    request<{ success: boolean; data: { id: string; name: string } }>(
      "/autopilot/campaigns",
      {
        method: "POST",
        body: JSON.stringify({ name }),
      },
    ),
  campaign: autopilotCampaignApi,
  stats: (days: 7 | 30 | 90, campaignId?: string) =>
    request<{ success: boolean; data: AutopilotStats }>(
      `/autopilot/stats?days=${days}${campaignId ? `&campaignId=${campaignId}` : ""}`,
    ),
  revisePost: (id: string, feedback: string) =>
    request<{ success: boolean }>(`/autopilot/posts/${id}/revise`, {
      method: "POST",
      body: JSON.stringify({ feedback }),
    }),
};

// Tenant-level Autopilot state: the plan, the campaigns and which account belongs to which campaign.
export interface CampaignSummary {
  id: string;
  name: string;
  enabled: boolean;
  accountIds: string[];
  onboarded: boolean;
  running: boolean;
  lastError: string;
  monthPosts: number;
}
export interface AutopilotOverview {
  configured: boolean;
  trialDays: number;
  entitlement: {
    state: "none" | "trial" | "paid" | "expired";
    endsAt: string | null;
  };
  plan: string;
  limits: {
    plan: string;
    daysPerWeek: number;
    monthlyPosts: number;
    campaigns: number;
  };
  monthCount: number;
  monthlyCap: number;
  campaigns: CampaignSummary[];
  accounts: {
    _id: string;
    platform: string;
    accountName: string;
    profilePicture?: string;
    campaign: { id: string; name: string } | null;
  }[];
}

// Numbers behind the Autopilot dashboard and report (backend: services/autopilotStatsService.js).
export interface AutopilotStats {
  range: { days: number; since: string };
  totals: {
    generated: number;
    posted: number;
    pending: number;
    scheduled: number;
    rejected: number;
    failed: number;
    other: number;
  };
  rates: {
    approvalRate: number | null;
    avgApprovalHours: number | null;
    revisedPosts: number;
    revisions: number;
  };
  series: {
    date: string;
    generated: number;
    posted: number;
    rejected: number;
  }[];
  platforms: { platform: string; count: number }[];
  topics: { topic: string; count: number }[];
  byCampaign: {
    campaignId: string;
    name: string;
    generated: number;
    posted: number;
    rejected: number;
  }[];
  next: {
    scheduledAt: string;
    status: string;
    caption: string;
    platforms: string[];
  } | null;
}

// What the tenant used of the AI features in their plan this month (backend: routes/aiUsageRoutes.js).
export interface UsageMeter {
  used: number;
  limit: number;
}
export interface AIUsage {
  plan: { id: string; expiresAt: string | null };
  month: { start: string; resetsAt: string };
  autopilot: UsageMeter & {
    daysPerWeek: number;
    campaigns: { used: number; limit: number };
    enabled: boolean;
    state: "none" | "trial" | "paid" | "expired";
    endsAt: string | null;
  };
  aiCalls: UsageMeter;
  leads: UsageMeter;
  team: UsageMeter;
}
export const aiUsageAPI = {
  get: () => request<{ success: boolean; data: AIUsage }>("/ai-usage"),
};

export const facebookAPI = {
  getAuthUrl: () =>
    request<{ success: boolean; data: { authUrl: string } }>(
      "/facebook/auth-url",
    ),
  getPages: () =>
    request<{
      success: boolean;
      data: Array<{
        id: string;
        name: string;
        category: string;
        picture: string | null;
        fanCount: number;
        instagramUsername?: string;
      }>;
    }>("/facebook/pages"),
  getForms: (pageId: string) =>
    request<{
      success: boolean;
      data: Array<{
        id: string;
        name: string;
        status: string;
        leadsCount: number;
      }>;
    }>(`/facebook/forms?pageId=${pageId}`),
  connectPage: (
    pageId: string,
    selectedFormIds: string[],
    allowedStates: string[] = [],
    defaultAssigneeId: string = "",
    assign: { assigneeIds: string[]; assignBatchSize: number } = {
      assigneeIds: [],
      assignBatchSize: 1,
    },
  ) =>
    request<{ success: boolean; message: string; data: any }>(
      "/facebook/connect-page",
      {
        method: "POST",
        body: JSON.stringify({
          pageId,
          selectedFormIds,
          allowedStates,
          defaultAssigneeId,
          ...assign,
        }),
      },
    ),
  sync: (pageId?: string, since?: string, until?: string) =>
    request<{
      success: boolean;
      message: string;
      data: {
        created: number;
        skipped: number;
        pages?: Array<{
          pageName: string;
          created: number;
          skipped: number;
          error?: string;
        }>;
      };
    }>("/facebook/sync", {
      method: "POST",
      body: JSON.stringify({ pageId, since, until }),
    }),
  getConnectedPages: () =>
    request<{
      success: boolean;
      hasToken: boolean;
      data: Array<{
        pageId: string;
        pageName: string;
        instagramId?: string;
        instagramUsername?: string;
        selectedFormIds: string[];
        webhookVerified: boolean;
        connectedAt: string;
      }>;
    }>("/facebook/connected-pages"),
  disconnect: (pageId?: string) =>
    request<{ success: boolean; message: string }>("/facebook/disconnect", {
      method: "POST",
      body: JSON.stringify({ pageId }),
    }),
  updateSettings: (assigneeIds: string[], batchSize?: number) =>
    request<{ success: boolean; message: string }>("/facebook/settings", {
      method: "POST",
      body: JSON.stringify({ assigneeIds, batchSize }),
    }),
  getMetaCampaigns: () =>
    request<{
      success: boolean;
      count: number;
      data: any[];
      adAccounts: any[];
    }>("/facebook/meta-campaigns"),
  getMetaCampaignInsights: (
    id: string,
    opts?: { datePreset?: string; since?: string; until?: string },
  ) => {
    const params = new URLSearchParams();
    if (opts?.since && opts?.until) {
      params.set("since", opts.since);
      params.set("until", opts.until);
    } else if (opts?.datePreset) {
      params.set("datePreset", opts.datePreset);
    }
    const query = params.toString() ? `?${params.toString()}` : "";
    return request<{ success: boolean; data: any }>(
      `/facebook/meta-campaigns/${id}/insights${query}`,
    );
  },
  createCampaign: (data: any) =>
    request<{ success: boolean; data: any }>("/facebook/meta-campaigns", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateCampaign: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/facebook/meta-campaigns/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  deleteCampaign: (id: string) =>
    request<{ success: boolean; message: string }>(
      `/facebook/meta-campaigns/${id}`,
      { method: "DELETE" },
    ),
  getAdSets: (campaignId: string) =>
    request<{ success: boolean; count: number; data: any[] }>(
      `/facebook/meta-campaigns/${campaignId}/adsets`,
    ),
  createAdSet: (data: any) =>
    request<{ success: boolean; data: any }>("/facebook/adsets", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateAdSet: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/facebook/adsets/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  deleteAdSet: (id: string) =>
    request<{ success: boolean; message: string }>(`/facebook/adsets/${id}`, {
      method: "DELETE",
    }),
  getAds: (adSetId: string) =>
    request<{ success: boolean; count: number; data: any[] }>(
      `/facebook/adsets/${adSetId}/ads`,
    ),
  createAd: (data: any) =>
    request<{ success: boolean; data: any }>("/facebook/ads", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateAd: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/facebook/ads/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  deleteAd: (id: string) =>
    request<{ success: boolean; message: string }>(`/facebook/ads/${id}`, {
      method: "DELETE",
    }),
  getAllAdSets: () =>
    request<{ success: boolean; count: number; data: any[] }>(
      "/facebook/all-adsets",
    ),
  getAllAds: () =>
    request<{ success: boolean; count: number; data: any[] }>(
      "/facebook/all-ads",
    ),
};

export const campaignAssignmentAPI = {
  getAll: (platform?: "facebook" | "linkedin") =>
    request<{ success: boolean; count: number; data: any[] }>(
      `/campaign-assignments${platform ? `?platform=${platform}` : ""}`,
    ),
  upsert: (data: {
    platform: "facebook" | "linkedin";
    campaignId: string;
    campaignName?: string;
    adAccountId?: string;
    assignedTo?: string | null;
    notes?: string;
  }) =>
    request<{ success: boolean; data: any }>("/campaign-assignments", {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  remove: (id: string) =>
    request<{ success: boolean; message: string }>(
      `/campaign-assignments/${id}`,
      { method: "DELETE" },
    ),
};

export const linkedinAdsAPI = {
  getAuthUrl: () =>
    request<{ success: boolean; data: { authUrl: string } }>(
      "/linkedin-ads/auth-url",
    ),
  getAccounts: () =>
    request<{ success: boolean; data: Array<{ id: string; name: string }> }>(
      "/linkedin-ads/accounts",
    ),
  getForms: (adAccountId: string) =>
    request<{ success: boolean; data: Array<{ id: string; name: string }> }>(
      `/linkedin-ads/forms?adAccountId=${adAccountId}`,
    ),
  getCampaigns: (adAccountId: string) =>
    request<{
      success: boolean;
      data: Array<{ id: string; name: string; status: string }>;
    }>(`/linkedin-ads/campaigns?adAccountId=${adAccountId}`),
  connectAccount: (data: {
    adAccountId: string;
    adAccountName?: string;
    selectedFormIds?: string[];
    allowedStates?: string[];
    defaultAssigneeId?: string;
    assigneeIds?: string[];
    assignBatchSize?: number;
  }) =>
    request<{ success: boolean; message: string; data: any }>(
      "/linkedin-ads/connect-account",
      { method: "POST", body: JSON.stringify(data) },
    ),
  getConnectedAccounts: () =>
    request<{ success: boolean; data: any[]; hasToken: boolean }>(
      "/linkedin-ads/connected-accounts",
    ),
  disconnect: (adAccountId?: string) =>
    request<{ success: boolean; message: string }>("/linkedin-ads/disconnect", {
      method: "POST",
      body: JSON.stringify({ adAccountId }),
    }),
  sync: (adAccountId?: string, since?: string) =>
    request<{ success: boolean; message: string; data: any }>(
      "/linkedin-ads/sync",
      { method: "POST", body: JSON.stringify({ adAccountId, since }) },
    ),
};

export const googleAdsAPI = {
  getAuthUrl: () =>
    request<{ success: boolean; data: { authUrl: string } }>(
      "/google-ads/auth-url",
    ),
  getAccounts: () =>
    request<{
      success: boolean;
      data: Array<{ id: string; name: string; error?: string }>;
    }>("/google-ads/accounts"),
  getCampaigns: (customerId: string) =>
    request<{
      success: boolean;
      data: Array<{ id: string; name: string; status: string }>;
    }>(`/google-ads/campaigns?customerId=${customerId}`),
  connectAccount: (
    customerId: string,
    customerName: string,
    selectedCampaignIds: string[] = [],
    allowedStates: string[] = [],
    defaultAssigneeId: string = "",
    loginCustomerId: string = "",
    assign: { assigneeIds: string[]; assignBatchSize: number } = {
      assigneeIds: [],
      assignBatchSize: 1,
    },
  ) =>
    request<{ success: boolean; message: string; data: any }>(
      "/google-ads/connect-account",
      {
        method: "POST",
        body: JSON.stringify({
          customerId,
          customerName,
          selectedCampaignIds,
          allowedStates,
          defaultAssigneeId,
          loginCustomerId,
          ...assign,
        }),
      },
    ),
  sync: (customerId?: string, since?: string) =>
    request<{
      success: boolean;
      message: string;
      data: {
        created: number;
        updated: number;
        filtered: number;
        accounts?: Array<{
          customerName: string;
          created: number;
          updated: number;
          filtered: number;
          error?: string;
        }>;
      };
    }>("/google-ads/sync", {
      method: "POST",
      body: JSON.stringify({ customerId, since }),
    }),
  getConnectedAccounts: () =>
    request<{
      success: boolean;
      hasToken: boolean;
      data: Array<{
        customerId: string;
        customerName: string;
        selectedCampaignIds: string[];
        allowedStates: string[];
        connectedAt: string;
        webhookUrl: string;
      }>;
    }>("/google-ads/connected-accounts"),
  disconnect: (customerId?: string) =>
    request<{ success: boolean; message: string }>("/google-ads/disconnect", {
      method: "POST",
      body: JSON.stringify({ customerId }),
    }),
};

export interface LeadEmail {
  _id: string;
  leadId: string;
  userId: { _id: string; name: string; email: string } | string;
  provider: "gmail";
  direction: "outbound" | "inbound";
  from: string;
  to: string[];
  subject: string;
  bodyHtml: string;
  bodyText: string;
  snippet: string;
  sentAt: string;
}

export const emailAPI = {
  getAuthUrl: (from = "") =>
    request<{ success: boolean; data: { authUrl: string } }>(
      `/email/gmail/auth-url${from ? `?from=${from}` : ""}`,
    ),
  getStatus: () =>
    request<{
      success: boolean;
      data: {
        connected: boolean;
        emailAddress: string;
        lastSyncedAt: string | null;
      };
    }>("/email/gmail/status"),
  disconnect: () =>
    request<{ success: boolean; message: string }>("/email/gmail/disconnect", {
      method: "POST",
    }),
  getThread: (leadId: string) =>
    request<{ success: boolean; data: LeadEmail[] }>(`/email/leads/${leadId}`),
  send: (
    leadId: string,
    data: { subject: string; bodyHtml: string; bodyText?: string },
  ) =>
    request<{ success: boolean; data: LeadEmail }>(
      `/email/leads/${leadId}/send`,
      { method: "POST", body: JSON.stringify(data) },
    ),
};

export const clientsAPI = {
  getAll: (params?: Record<string, string>) => {
    const query = params ? "?" + new URLSearchParams(params).toString() : "";
    return request<{
      success: boolean;
      count: number;
      total: number;
      data: any[];
    }>(`/clients${query}`);
  },
  getById: (id: string) =>
    request<{ success: boolean; data: any }>(`/clients/${id}`),
  create: (data: any) =>
    request<{ success: boolean; data: any }>("/clients", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  update: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/clients/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  delete: (id: string) =>
    request<{ success: boolean; message: string }>(`/clients/${id}`, {
      method: "DELETE",
    }),
  importBulk: (clients: Record<string, string>[]) =>
    request<{
      success: boolean;
      imported: number;
      skipped: { row: number; name: string; reason: string }[];
      message: string;
    }>("/clients/import", {
      method: "POST",
      body: JSON.stringify({ clients }),
    }),
};

export const servicesAPI = {
  getAll: () =>
    request<{ success: boolean; count: number; data: any[] }>("/services"),
  getById: (id: string) =>
    request<{ success: boolean; data: any }>(`/services/${id}`),
  create: (data: any) =>
    request<{ success: boolean; data: any }>("/services", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  update: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/services/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  delete: (id: string) =>
    request<{ success: boolean; message: string }>(`/services/${id}`, {
      method: "DELETE",
    }),
};

export const quotationsAPI = {
  getAll: (params?: Record<string, string>) => {
    const query = params ? "?" + new URLSearchParams(params).toString() : "";
    return request<{
      success: boolean;
      count: number;
      total: number;
      data: any[];
    }>(`/quotations${query}`);
  },
  getById: (id: string) =>
    request<{ success: boolean; data: any }>(`/quotations/${id}`),
  create: (data: any) =>
    request<{ success: boolean; data: any }>("/quotations", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  update: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/quotations/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  decideApproval: (
    id: string,
    decision: "approve" | "reject",
    remarks = "",
  ) =>
    request<{
      success: boolean;
      data: any;
      autoSent?: { sent: boolean; reason?: string } | null;
    }>(`/quotations/${id}/approval`, {
      method: "POST",
      body: JSON.stringify({ decision, remarks }),
    }),
  delete: (id: string) =>
    request<{ success: boolean; message: string }>(`/quotations/${id}`, {
      method: "DELETE",
    }),
};

export const settingsAPI = {
  get: () =>
    request<{ success: boolean; data: any; isOwner?: boolean }>("/settings"),
  update: (settings: any) =>
    request<{ success: boolean; data: any }>("/settings", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),
  saveNumbering: (body: Record<string, { format: string; next?: number }>) =>
    request<{ success: boolean; data: any }>("/settings/numbering", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
};

export const indiamartAPI = {
  getMail: () => request<any>("/leads/indiamart/mail"),
  setMail: (data: { enabled: boolean; days: number }) =>
    request<any>("/leads/indiamart/mail", { method: "PUT", body: JSON.stringify(data) }),
  runMail: () => request<any>("/leads/indiamart/mail/run", { method: "POST" }),
  getStatus: () =>
    request<{ success: boolean; data: any }>("/leads/indiamart/status"),
  connect: (apiKey: string) =>
    request<{ success: boolean; message: string }>("/leads/indiamart/connect", {
      method: "POST",
      body: JSON.stringify({ apiKey }),
    }),
  disconnect: () =>
    request<{ success: boolean; message: string }>(
      "/leads/indiamart/disconnect",
      {
        method: "POST",
      },
    ),
  sync: (body?: { start_time?: string; end_time?: string }) =>
    request<{ success: boolean; message: string; data: any }>(
      "/leads/indiamart/sync",
      { method: "POST", body: JSON.stringify(body || {}) },
    ),
  updateSettings: (assigneeIds: string[], batchSize?: number) =>
    request<{ success: boolean; message: string }>(
      "/leads/indiamart/settings",
      { method: "POST", body: JSON.stringify({ assigneeIds, batchSize }) },
    ),
};

export const funnelsAPI = {
  list: () => request<{ success: boolean; data: any[] }>("/funnels"),
  create: (body: any) =>
    request<{ success: boolean; data: any }>("/funnels", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  update: (id: string, body: any) =>
    request<{ success: boolean; data: any }>(`/funnels/${id}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  remove: (id: string) =>
    request<{ success: boolean }>(`/funnels/${id}`, { method: "DELETE" }),
  jobs: (id: string) =>
    request<{ success: boolean; data: any[] }>(`/funnels/${id}/jobs`),
  overview: () => request<{ success: boolean; data: any }>("/funnels/overview"),
  run: (id: string) =>
    request<{ success: boolean; data: { people: number } }>(`/funnels/${id}/run`, { method: "POST" }),
};

export const whatsappAPI = {
  getStatus: () => request<{ success: boolean; data: any }>("/whatsapp/status"),
  getConfig: () => request<{ success: boolean; data: any }>("/whatsapp/config"),
  getAutomations: () =>
    request<{ success: boolean; data: any[] }>("/whatsapp/automations"),
  saveAutomations: (
    body: Record<string, { enabled: boolean; templateId: string }>,
  ) =>
    request<{ success: boolean }>("/whatsapp/automations", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  setup: (data: { accessToken: string; wabaId?: string }) =>
    request<{
      success: boolean;
      message: string;
      data?: { warning?: string; added?: number };
    }>("/whatsapp/setup", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  addPhoneNumber: (data: {
    phoneNumberId: string;
    label?: string;
    businessName?: string;
    phoneNumber?: string;
  }) =>
    request<{ success: boolean; message: string; data: any }>(
      "/whatsapp/phone-numbers",
      {
        method: "POST",
        body: JSON.stringify(data),
      },
    ),
  removePhoneNumber: (phoneNumberId: string) =>
    request<{ success: boolean; message: string }>(
      `/whatsapp/phone-numbers/${phoneNumberId}`,
      {
        method: "DELETE",
      },
    ),
  disconnect: () =>
    request<{ success: boolean; message: string }>("/whatsapp/disconnect", {
      method: "POST",
    }),
  syncTemplates: () =>
    request<{ success: boolean; message: string; data: any }>(
      "/whatsapp/templates/sync",
      { method: "POST" },
    ),

  submitTemplate: (id: string) =>
    request<{ success: boolean; message: string; data: any }>(
      `/whatsapp/templates/${id}/submit`,
      { method: "POST" },
    ),
  getTemplates: () =>
    request<{ success: boolean; count: number; data: any[] }>(
      "/whatsapp/templates",
    ),
  createTemplate: (data: any) =>
    request<{ success: boolean; data: any }>("/whatsapp/templates", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateTemplate: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/whatsapp/templates/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  deleteTemplate: (id: string) =>
    request<{ success: boolean; message: string }>(
      `/whatsapp/templates/${id}`,
      { method: "DELETE" },
    ),

  getCampaigns: () =>
    request<{ success: boolean; count: number; data: any[] }>(
      "/whatsapp/campaigns",
    ),
  getMessageLogs: (params?: Record<string, string>) =>
    request<any>(
      `/whatsapp/message-logs${params ? "?" + new URLSearchParams(params).toString() : ""}`,
    ),
  getCampaign: (id: string) =>
    request<{ success: boolean; data: any }>(`/whatsapp/campaigns/${id}`),
  createCampaign: (data: any) =>
    request<{ success: boolean; data: any }>("/whatsapp/campaigns", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  resendCampaign: (id: string) =>
    request<{ success: boolean; data: { resending: number } }>(
      `/whatsapp/campaigns/${id}/resend`,
      { method: "POST" },
    ),
  syncPhoneNumbers: () =>
    request<{ success: boolean; data: { added: number } }>(
      "/whatsapp/phone-numbers/sync",
      { method: "POST" },
    ),

  sendMessage: (data: {
    leadId: string;
    templateId?: string;
    variableMapping?: any[];
    messageType?: string;
    messageText?: string;
    phoneNumberId?: string;
    documentId?: string;
  }) =>
    request<{ success: boolean; data: any }>("/whatsapp/send", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  getConversations: () =>
    request<{ success: boolean; data: any[] }>("/whatsapp/conversations"),
  replyToConversation: (data: {
    phone: string;
    text: string;
    phoneNumberId?: string;
  }) =>
    request<{ success: boolean; data: any }>("/whatsapp/conversations/reply", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  convertToLead: (data: { phone: string; name?: string }) =>
    request<{ success: boolean; data: any }>("/whatsapp/conversations/convert", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  getReplies: () =>
    request<{ success: boolean; count: number; data: any[] }>(
      "/whatsapp/replies",
    ),

  sendQuotation: (fd: FormData) =>
    postForm<{ success: boolean }>(
      "/whatsapp/send-quotation",
      fd,
      "Could not send quotation",
    ),

  uploadMedia: (file: File) => {
    const formData = new FormData();
    formData.append("file", file);
    const csrf = getCsrfToken();
    return fetch(`${API_BASE}/whatsapp/upload-media`, {
      method: "POST",
      credentials: "include",
      headers: {
        "X-Requested-With": "XMLHttpRequest",
        ...(csrf ? { "X-CSRF-Token": csrf } : {}),
      },
      body: formData,
    }).then(async (res) => await readUploadResponse(res, "Upload failed"));
  },
};

export interface VaultDocument {
  _id: string;
  name: string;
  category: string;
  fileName: string;
  mimeType: string;
  size: number;
  url: string; // "/uploads/..." on the backend origin
  createdAt: string;
  uploadedBy?: { name: string };
}

// Absolute link to a vault file (served by the backend, not under /api).
export const documentFileUrl = (d: VaultDocument) =>
  String(API_BASE).replace(/\/api\/?$/, "") + d.url;

export const documentsAPI = {
  getAll: () =>
    request<{ success: boolean; data: VaultDocument[] }>("/documents"),
  upload: (file: File, name: string, category: string) => {
    const formData = new FormData();
    formData.append("name", name);
    formData.append("category", category);
    formData.append("file", file);
    const csrf = getCsrfToken();
    return fetch(`${API_BASE}/documents`, {
      method: "POST",
      credentials: "include",
      headers: {
        "X-Requested-With": "XMLHttpRequest",
        ...(csrf ? { "X-CSRF-Token": csrf } : {}),
      },
      body: formData,
    }).then(
      async (res) =>
        (await readUploadResponse(res, "Upload failed")) as {
          success: boolean;
          data: VaultDocument;
        },
    );
  },
  update: (id: string, data: { name?: string; category?: string }) =>
    request<{ success: boolean; data: VaultDocument }>(`/documents/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  remove: (id: string) =>
    request<{ success: boolean }>(`/documents/${id}`, { method: "DELETE" }),
};

export const socialPlanAPI = {
  list: (params?: Record<string, string>) => {
    const query = params ? "?" + new URLSearchParams(params).toString() : "";
    return request<{ success: boolean; count: number; data: any[] }>(
      `/social-plans${query}`,
    );
  },
  create: (data: any) =>
    request<{ success: boolean; data: any }>("/social-plans", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  update: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/social-plans/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  remove: (id: string) =>
    request<{ success: boolean }>(`/social-plans/${id}`, { method: "DELETE" }),
  submit: (id: string) =>
    request<{ success: boolean; data: any }>(`/social-plans/${id}/submit`, {
      method: "PUT",
    }),
  approve: (id: string, note?: string) =>
    request<{ success: boolean; data: any }>(`/social-plans/${id}/approve`, {
      method: "PUT",
      body: JSON.stringify({ note }),
    }),
  reject: (id: string, reason?: string) =>
    request<{ success: boolean; data: any }>(`/social-plans/${id}/reject`, {
      method: "PUT",
      body: JSON.stringify({ reason }),
    }),
  schedule: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/social-plans/${id}/schedule`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
};

export const socialAPI = {
  getStats: () => request<{ success: boolean; data: any }>("/social/stats"),
  getAnalytics: () =>
    request<{ success: boolean; data: any }>("/social/analytics"),
  getEngagement: () =>
    request<{ success: boolean; data: any }>("/social/engagement"),
  getFollowers: (days = 30) =>
    request<{ success: boolean; data: any }>(`/social/followers?days=${days}`),
  getGrowth: (months: 6 | 12 = 6) =>
    request<{ success: boolean; data: any }>(`/social/growth?months=${months}`),
  importInstagram: (accountIds?: string[]) =>
    request<{ success: boolean; data: any }>("/social/instagram/import", {
      method: "POST",
      body: JSON.stringify({ accountIds: accountIds || [] }),
    }),
  getPosts: (params?: Record<string, string>) => {
    const query = params ? "?" + new URLSearchParams(params).toString() : "";
    return request<{ success: boolean; count: number; data: any[] }>(
      `/social/posts${query}`,
    );
  },
  getPost: (id: string) =>
    request<{ success: boolean; data: any }>(`/social/posts/${id}`),
  createPost: (data: any) =>
    request<{ success: boolean; data: any }>("/social/posts", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updatePost: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/social/posts/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  deletePost: (id: string) =>
    request<{ success: boolean; message: string }>(`/social/posts/${id}`, {
      method: "DELETE",
    }),
  submitPost: (id: string) =>
    request<{ success: boolean; data: any }>(`/social/posts/${id}/submit`, {
      method: "PUT",
    }),
  approvePost: (id: string, note?: string) =>
    request<{ success: boolean; data: any }>(`/social/posts/${id}/approve`, {
      method: "PUT",
      body: JSON.stringify({ note }),
    }),
  rejectPost: (id: string, reason: string) =>
    request<{ success: boolean; data: any }>(`/social/posts/${id}/reject`, {
      method: "PUT",
      body: JSON.stringify({ reason }),
    }),
  publishPost: (id: string) =>
    request<{ success: boolean; data: any; message: string }>(
      `/social/posts/${id}/publish`,
      { method: "POST" },
    ),
  getAccounts: () =>
    request<{ success: boolean; count: number; data: any[] }>(
      "/social/accounts",
    ),
  connectAccount: (data: any) =>
    request<{ success: boolean; data: any }>("/social/accounts", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  disconnectAccount: (id: string) =>
    request<{ success: boolean; message: string }>(`/social/accounts/${id}`, {
      method: "DELETE",
    }),
  getFacebookAuthUrl: () =>
    request<{ success: boolean; data: { authUrl: string } }>(
      "/social/auth/facebook",
    ),
  getLinkedInAuthUrl: () =>
    request<{ success: boolean; data: { authUrl: string } }>(
      "/social/auth/linkedin",
    ),
  getYouTubeAuthUrl: () =>
    request<{ success: boolean; data: { authUrl: string } }>(
      "/social/auth/youtube",
    ),
  fetchFacebookPages: (userToken: string) =>
    request<{ success: boolean; data: any[] }>("/social/auth/facebook/pages", {
      method: "POST",
      body: JSON.stringify({ userToken }),
    }),
  getDisconnectedAccounts: () =>
    request<{ success: boolean; count: number; data: any[] }>(
      "/social/accounts?disconnected=1",
    ),
  reconnectAccount: (id: string) =>
    request<{ success: boolean; message: string }>(
      `/social/accounts/${id}/reconnect`,
      { method: "POST" },
    ),
  importFromIntegration: (signal?: AbortSignal) =>
    request<{ success: boolean; data: { connected: number } }>(
      "/social/accounts/import-from-integration",
      { method: "POST", signal },
    ),
};

export const campaignAPI = {
  getAll: (params?: Record<string, string>) => {
    const query = params ? "?" + new URLSearchParams(params).toString() : "";
    return request<{ success: boolean; count: number; data: any[] }>(
      `/campaigns${query}`,
    );
  },
  getById: (id: string) =>
    request<{ success: boolean; data: any }>(`/campaigns/${id}`),
  create: (data: any) =>
    request<{ success: boolean; data: any }>("/campaigns", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  update: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/campaigns/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  delete: (id: string) =>
    request<{ success: boolean; message: string }>(`/campaigns/${id}`, {
      method: "DELETE",
    }),
  launch: (id: string) =>
    request<{ success: boolean; data: any; message: string }>(
      `/campaigns/${id}/launch`,
      { method: "POST" },
    ),
  pause: (id: string) =>
    request<{ success: boolean; data: any }>(`/campaigns/${id}/pause`, {
      method: "POST",
    }),
  cancel: (id: string) =>
    request<{ success: boolean; data: any }>(`/campaigns/${id}/cancel`, {
      method: "POST",
    }),
  getStats: () => request<{ success: boolean; data: any }>("/campaigns/stats"),
  resolveAudience: (filters: any) =>
    request<{ success: boolean; data: { count: number; preview: any[] } }>(
      "/campaigns/resolve-audience",
      { method: "POST", body: JSON.stringify(filters) },
    ),
};

export const activityAPI = {
  getLogs: (params?: Record<string, string>) => {
    const query = params ? "?" + new URLSearchParams(params).toString() : "";
    return request<{
      success: boolean;
      count: number;
      total: number;
      page: number;
      pages: number;
      data: any[];
    }>(`/activity${query}`);
  },
  getStats: () => request<{ success: boolean; data: any }>("/activity/stats"),
};

export const apiKeysAPI = {
  list: () => request<{ success: boolean; data: any[] }>("/api-keys"),
  generate: (
    name: string,
    fields?: any[],
    assign: { assigneeIds: string[]; assignBatchSize: number } = {
      assigneeIds: [],
      assignBatchSize: 1,
    },
  ) =>
    request<{ success: boolean; data: any }>("/api-keys", {
      method: "POST",
      body: JSON.stringify({ name, fields: fields || [], ...assign }),
    }),
  revoke: (id: string) =>
    request<{ success: boolean; message: string }>(`/api-keys/${id}`, {
      method: "DELETE",
    }),
};

export const supportAPI = {
  getAll: (params?: Record<string, string>) => {
    const query = params ? "?" + new URLSearchParams(params).toString() : "";
    return request<{ success: boolean; count: number; data: any[] }>(
      `/support${query}`,
    );
  },
  getById: (id: string) =>
    request<{ success: boolean; data: any }>(`/support/${id}`),
  create: (data: { subject: string; description: string; priority?: string }) =>
    request<{ success: boolean; data: any }>("/support", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  update: (
    id: string,
    data: { subject?: string; description?: string; priority?: string },
  ) =>
    request<{ success: boolean; data: any }>(`/support/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  remove: (id: string) =>
    request<{ success: boolean; data: any }>(`/support/${id}`, {
      method: "DELETE",
    }),
};

export { hasSession, getCsrfToken, ApiError };

export const trashAPI = {
  list: () =>
    request<{ success: boolean; count: number; data: any[] }>("/trash"),
  restore: (type: string, id: string) =>
    request<{ success: boolean; message: string }>(
      `/trash/${type}/${id}/restore`,
      { method: "POST" },
    ),
  purge: (type: string, id: string) =>
    request<{ success: boolean; message: string }>(`/trash/${type}/${id}`, {
      method: "DELETE",
    }),
};

// Terms & Privacy acceptance (backend /api/legal). Used by components/TermsGate.
export const legalAPI = {
  status: async () => {
    const r: any = await request("/legal/status");
    return r.data ?? r;
  },
  accept: async () => {
    const r: any = await request("/legal/accept", { method: "POST", body: JSON.stringify({}) });
    return r.data ?? r;
  },
};

/* ---------- Tasks ---------- */

export type TaskStatus = "todo" | "in_progress" | "review" | "done";
export type TaskPriority = "low" | "medium" | "high" | "urgent";

export interface TaskRecipients {
  assignees: boolean;
  creator: boolean;
  client: boolean;
  custom: string[];
}
export interface TaskCondition {
  field: string;
  op: string;
  value: any;
}
export interface TaskAlertRule {
  _id?: string;
  name: string;
  enabled: boolean;
  trigger: string;
  offsetMinutes: number;
  repeat: "once" | "daily";
  conditions: TaskCondition[];
  email: {
    enabled: boolean;
    templateKey: string;
    subject: string;
    body: string;
    to: TaskRecipients;
  };
  whatsapp: {
    enabled: boolean;
    templateKey: string;
    text: string;
    waTemplateId: string | null;
    vars: string[];
    to: TaskRecipients;
  };
}
export interface TaskAttachment {
  _id?: string;
  kind: "file" | "image" | "video" | "audio" | "link" | "note";
  name: string;
  url: string;
  note?: string;
  size?: number;
}
export interface TaskItem {
  _id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignees: { _id: string; name: string; email?: string; phone?: string }[];
  createdBy?: { _id: string; name: string };
  startDate: string | null;
  dueDate: string | null;
  completedAt: string | null;
  tags: string[];
  checklist: { _id?: string; text: string; done: boolean }[];
  attachments: TaskAttachment[];
  client: any;
  lead: any;
  alerts: TaskAlertRule[];
  comments: { _id: string; userName: string; text: string; createdAt: string }[];
  createdAt: string;
}
export interface TaskLibraryItem {
  key: string;
  name: string;
  category: string;
  trigger: string;
  emoji: string;
  subject: string;
  email: string;
  whatsapp: string;
  waVars: string[];
}
export interface TaskEmailSettings {
  enabled: boolean;
  configured: boolean;
  provider: string;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  fromName: string;
  verifiedAt: string | null;
  lastError: string;
}
export interface TaskWaTemplate {
  _id: string;
  displayName: string;
  name: string;
  variableCount: number;
  bodyText: string;
}

export const tasksAPI = {
  getAll: (params?: Record<string, string>) => {
    const query = params ? "?" + new URLSearchParams(params).toString() : "";
    return request<{ success: boolean; count: number; data: TaskItem[] }>(`/tasks${query}`);
  },
  getStats: () =>
    request<{
      success: boolean;
      data: { total: number; open: number; overdue: number; dueToday: number; done: number; mine: number };
    }>("/tasks/stats"),
  getById: (id: string) => request<{ success: boolean; data: TaskItem }>(`/tasks/${id}`),
  create: (data: Record<string, any>) =>
    request<{ success: boolean; data: TaskItem }>("/tasks", { method: "POST", body: JSON.stringify(data) }),
  update: (id: string, data: Record<string, any>) =>
    request<{ success: boolean; data: TaskItem }>(`/tasks/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  setStatus: (id: string, status: TaskStatus) =>
    request<{ success: boolean; data: TaskItem }>(`/tasks/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) }),
  delete: (id: string) => request<{ success: boolean }>(`/tasks/${id}`, { method: "DELETE" }),
  addComment: (id: string, text: string) =>
    request<{ success: boolean; data: any }>(`/tasks/${id}/comments`, { method: "POST", body: JSON.stringify({ text }) }),
  getAlertLog: (id: string) => request<{ success: boolean; data: any[] }>(`/tasks/${id}/alert-log`),
  sendAlertNow: (id: string, ruleId: string) =>
    request<{ success: boolean; message: string; data: { sent: number } }>(`/tasks/${id}/alerts/${ruleId}/send`, { method: "POST" }),
  getLibrary: () =>
    request<{
      success: boolean;
      data: { variables: { key: string; label: string }[]; library: TaskLibraryItem[]; waTemplates: TaskWaTemplate[] };
    }>("/tasks/library"),
  getEmailSettings: () => request<{ success: boolean; data: TaskEmailSettings }>("/tasks/email-settings"),
  saveEmailSettings: (data: Record<string, any>) =>
    request<{ success: boolean; data: TaskEmailSettings; message: string }>("/tasks/email-settings", { method: "PUT", body: JSON.stringify(data) }),
  testEmail: (to?: string) =>
    request<{ success: boolean; message: string }>("/tasks/email-settings/test", { method: "POST", body: JSON.stringify({ to }) }),
  disconnectEmail: () => request<{ success: boolean }>("/tasks/email-settings", { method: "DELETE" }),
  getWhatsappInfo: () =>
    request<{ success: boolean; data: { connected: boolean; numbers: { label: string; phoneNumber: string }[] } }>("/tasks/whatsapp-info"),
  testWhatsapp: (phone: string, waTemplateId?: string) =>
    request<{ success: boolean; message: string }>("/tasks/whatsapp-test", { method: "POST", body: JSON.stringify({ phone, waTemplateId }) }),
};

export const meetingsAPI = {
  setup: () => request<any>("/meetings/setup"),
  connectUrl: () => request<any>("/google-calendar/connect"),
  disconnect: () => request<any>("/google-calendar", { method: "DELETE" }),
  saveSettings: (data: any) => request<any>("/meetings/settings", { method: "PUT", body: JSON.stringify(data) }),
  createTemplates: () => request<any>("/meetings/templates", { method: "POST" }),
  slots: (params: Record<string, string>) => request<any>(`/meetings/slots?${new URLSearchParams(params)}`),
  list: (params: Record<string, string>) => request<any>(`/meetings?${new URLSearchParams(params)}`),
  book: (data: any) => request<any>("/meetings", { method: "POST", body: JSON.stringify(data) }),
  update: (id: string, data: any) => request<any>(`/meetings/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
};

// Permission for the Nesto assistant (backend /api/nesto). Used by pages/ConnectNestoPage.
export const nestoAPI = {
  authorize: (challenge: string, state: string) =>
    request<{ data: { redirect: string } }>("/nesto/authorize", {
      method: "POST",
      body: JSON.stringify({ challenge, state }),
    }),
};
