import { Platform } from 'react-native';
import storage from '../utils/storage';
import { announceRefund, isRefundMessage } from '../utils/refundNotice';
import { canCache, clearCopies, enqueue, flushQueue, newClientId, readCopy, saveCopy, setOffline } from './offline';

const DEV_HOST = Platform.OS === 'android' ? '10.0.2.2' : 'localhost';
export const API_BASE = __DEV__
  ? `http://${DEV_HOST}:4100/api`
  : 'https://leads-backend.pixelatenest.com/api';

class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
    this.name = 'ApiError';
  }
}

const NETWORK_MSG =
  'Cannot reach the server. Please check your internet connection and try again.';
const statusMsg = (s: number) =>
  s === 429
    ? 'Too many attempts. Please wait a minute and try again.'
    : s === 413
      ? 'That file is too large. Please choose a smaller one.'
      : s === 403
        ? 'You do not have permission to do this.'
        : s === 404
          ? 'We could not find what you were looking for.'
          : s >= 500
            ? 'Something went wrong on our side. Please try again in a moment.'
            : 'Something went wrong. Please try again.';

async function getToken(): Promise<string | null> {
  return storage.getItem('token');
}

export async function setToken(token: string): Promise<void> {
  await storage.setItem('token', token);
}

export async function removeToken(): Promise<void> {
  await storage.removeItem('token');
  await storage.removeItem('user');
  await clearCopies();
}

async function request<T>(
  endpoint: string,
  options: RequestInit = {},
): Promise<T> {
  const token = await getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Device-Platform': Platform.OS,
    'X-Device-Name': `${Platform.OS === 'ios' ? 'iOS' : 'Android'} ${Platform.Version}`,
    ...(options.headers as Record<string, string>),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  // The login screen shows the Terms + Privacy links, so any /auth call made from it counts as acceptance.
  // The server only records it when a session starts.
  let body = options.body;
  if (endpoint.startsWith('/auth/') && typeof body === 'string') {
    try {
      const parsed = JSON.parse(body);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
        body = JSON.stringify({ ...parsed, acceptTerms: true });
    } catch {}
  }

  const readable = (options.method || 'GET') === 'GET' && canCache(endpoint);
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${endpoint}`, {
      ...options,
      body,
      headers,
      // Mobile uses Bearer tokens; don't send the web session cookies iOS stores
      credentials: 'omit',
    });
  } catch {
    setOffline(true);
    // No internet: the last copy saved on this phone, when there is one.
    const copy = readable ? await readCopy(endpoint) : null;
    if (copy) return copy;
    throw new ApiError(NETWORK_MSG, 0);
  }
  setOffline(false);

  let data: any = {};
  try {
    const text = await response.text();
    if (text) data = JSON.parse(text);
    if (readable && response.ok && text) saveCopy(endpoint, text);
  } catch {}

  if (!response.ok) {
    if (isRefundMessage(data.message)) announceRefund(data.message);
    throw new ApiError(
      data.message || statusMsg(response.status),
      response.status,
    );
  }
  return data;
}

// Lead work that may be done without internet. It is sent now, or kept on the phone and sent later; the
// clientId makes sure the server saves it once even if it is sent twice.
async function sendOrQueue(endpoint: string, method: string, data: any): Promise<any> {
  const body = { ...data, clientId: newClientId() };
  try {
    return await request<any>(endpoint, { method, body: JSON.stringify(body) });
  } catch (e: any) {
    if (e.status !== 0) throw e;
    await enqueue({ clientId: body.clientId, endpoint, method, body: { ...body, clientAt: new Date().toISOString() } });
    return { success: true, queued: true, data: null };
  }
}
export const sendWaiting = async () =>
  (await getToken())
    ? flushQueue(w => request<any>(w.endpoint, { method: w.method, body: JSON.stringify(w.body) }))
    : { sent: 0, refused: [] as string[] };

export const authAPI = {
  login: (email: string, password: string) =>
    request<{ success: boolean; token: string; data: any }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  getMe: () => request<{ success: boolean; data: any }>('/auth/me'),
  updateProfile: (updates: any) =>
    request<{ success: boolean; data: any }>('/auth/me', {
      method: 'PUT',
      body: JSON.stringify(updates),
    }),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ success: boolean }>('/auth/change-password', {
      method: 'PUT',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
  sendPhoneOtp: () =>
    request<{ success: boolean; message?: string }>('/auth/phone/send-otp', {
      method: 'POST',
    }),
  verifyPhoneOtp: (otp: string) =>
    request<{ success: boolean; message?: string }>('/auth/phone/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ otp }),
    }),
  sendContactOtp: (type: 'email' | 'phone', value: string) =>
    request<{ success: boolean; message?: string }>('/auth/contact/send-otp', {
      method: 'POST',
      body: JSON.stringify({ type, value }),
    }),
  verifyContactOtp: (otp: string) =>
    request<{ success: boolean; message?: string; data: any }>(
      '/auth/contact/verify-otp',
      { method: 'POST', body: JSON.stringify({ otp }) },
    ),
  totpSetup: () =>
    request<{
      success: boolean;
      data: { otpauthUrl: string; qrCode: string; secret: string };
    }>('/auth/2fa/totp/setup', { method: 'POST' }),
  totpVerifySetup: (token: string) =>
    request<{ success: boolean; message?: string }>('/auth/2fa/totp/verify', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
  totpDisable: () =>
    request<{ success: boolean; message?: string }>('/auth/2fa/totp/disable', {
      method: 'POST',
    }),
  forgotPassword: (email: string) =>
    request<{ success: boolean; message?: string }>('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  forgotMethods: (email: string) =>
    request<{ success: boolean; data: { methods: string[] } }>(
      `/auth/forgot-password/methods?email=${encodeURIComponent(email)}`,
    ),
  forgotSendWhatsapp: (email: string) =>
    request<{ success: boolean }>('/auth/forgot-password/whatsapp', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  resetWithWhatsapp: (email: string, otp: string, password: string) =>
    request<{ success: boolean }>('/auth/reset-password/otp/whatsapp', {
      method: 'POST',
      body: JSON.stringify({ email, otp, password }),
    }),
  resetWithTotp: (email: string, token: string, password: string) =>
    request<{ success: boolean }>('/auth/reset-password/otp/totp', {
      method: 'POST',
      body: JSON.stringify({ email, token, password }),
    }),
  resetWithBackupCode: (email: string, code: string, password: string) =>
    request<{ success: boolean }>('/auth/reset/backup', {
      method: 'POST',
      body: JSON.stringify({ email, code, password }),
    }),
  resetPasskeyOptions: () =>
    request<{ success: boolean; data: any }>('/auth/reset/passkey-options'),
  resetWithPasskey: (payload: any) =>
    request<{ success: boolean }>('/auth/reset/passkey', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  loginSendOtp: (phone: string) =>
    request<{ success: boolean; message?: string }>('/auth/login/otp/send', {
      method: 'POST',
      body: JSON.stringify({ phone }),
    }),
  loginVerifyOtp: (phone: string, otp: string) =>
    request<{ success: boolean; token?: string; data: any }>(
      '/auth/login/otp/verify',
      {
        method: 'POST',
        body: JSON.stringify({ phone, otp }),
      },
    ),
  loginSendEmailOtp: (email: string) =>
    request<{ success: boolean; message?: string }>(
      '/auth/login/email-otp/send',
      { method: 'POST', body: JSON.stringify({ email }) },
    ),
  loginVerifyEmailOtp: (email: string, otp: string) =>
    request<{ success: boolean; token?: string; data: any }>(
      '/auth/login/email-otp/verify',
      { method: 'POST', body: JSON.stringify({ email, otp }) },
    ),
  verify2FA: (userId: string, token: string) =>
    request<{ success: boolean; token?: string; data: any }>(
      '/auth/2fa/verify',
      {
        method: 'POST',
        body: JSON.stringify({ userId, token }),
      },
    ),
  passkeyLoginOptions: () =>
    request<{ success: boolean; data: any }>('/auth/passkey/login-options'),
  biometricLogin: (payload: any) =>
    request<{ success: boolean; token?: string; data: any }>(
      '/auth/passkey/login',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  passkeyRegisterOptions: () =>
    request<{ success: boolean; data: any }>('/auth/passkey/register-options', {
      method: 'POST',
    }),
  passkeyRegister: (payload: any) =>
    request<{ success: boolean; message: string }>('/auth/passkey/register', {
      method: 'POST',
      body: JSON.stringify(payload),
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
    }>('/auth/passkey'),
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
    }>('/auth/sessions'),
  removeSession: (id: string) =>
    request<{ success: boolean }>(`/auth/sessions/${id}`, {
      method: 'DELETE',
    }),
  removeOtherSessions: () =>
    request<{ success: boolean }>('/auth/sessions', { method: 'DELETE' }),
  removeCurrentSession: async () => {
    const list = await request<{
      data: { _id: string; current: boolean }[];
    }>('/auth/sessions');
    const cur = list.data.find(s => s.current);
    if (cur)
      await request(`/auth/sessions/${cur._id}`, { method: 'DELETE' });
  },
  backupCodesStatus: () =>
    request<{
      success: boolean;
      data: { remaining: number; generatedAt: string | null };
    }>('/auth/backup-codes'),
  generateBackupCodes: (password: string) =>
    request<{ success: boolean; data: { codes: string[] } }>(
      '/auth/backup-codes',
      { method: 'POST', body: JSON.stringify({ password }) },
    ),
  passkeyDelete: (id: string) =>
    request<{ success: boolean }>(`/auth/passkey/${id}`, { method: 'DELETE' }),
};

export const leadsAPI = {
  // The whole list in pages of 500: onPage gets what has arrived so far, so the first leads show at once.
  getAllPages: async (params: Record<string, string> = {}, onPage?: (leads: any[]) => void) => {
    const extra = Object.entries(params).map(([k, v]) => `&${k}=${encodeURIComponent(v)}`).join('');
    const page = (n: number) => request<{ data: any[]; pages: number }>(`/leads?page=${n}&limit=500${extra}`);
    const first = await page(1);
    const byId = new Map<string, any>(first.data.map(l => [l._id, l]));
    onPage?.([...byId.values()]);
    for (let n = 2; n <= first.pages; n += 3) {
      const batch = [n, n + 1, n + 2].filter(x => x <= first.pages);
      for (const r of await Promise.all(batch.map(page))) r.data.forEach(l => byId.set(l._id, l));
      onPage?.([...byId.values()]);
    }
    return { data: [...byId.values()] };
  },
  merge: (id: string, from: string) =>
    request<any>(`/leads/${id}/merge`, { method: 'POST', body: JSON.stringify({ from }) }),
  addFile: (id: string, file: { url: string; name: string }) =>
    request<any>(`/leads/${id}/files`, { method: 'POST', body: JSON.stringify(file) }),
  removeFile: (id: string, fileId: string) =>
    request<any>(`/leads/${id}/files/${fileId}`, { method: 'DELETE' }),
  setOptOut: (id: string, optOut: boolean) =>
    request<any>(`/leads/${id}/whatsapp-opt-out`, { method: 'PUT', body: JSON.stringify({ optOut }) }),
  // Status change; works offline.
  updateStatus: (id: string, data: any) => sendOrQueue(`/leads/${id}`, 'PUT', data),
  // A call made from the phone's own dialler; works offline.
  logCall: (id: string, outcome: 'picked' | 'not_picked') => sendOrQueue(`/leads/${id}/calls`, 'POST', { outcome }),
  getAll: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<{ success: boolean; data: any[] }>(`/leads${qs}`);
  },
  getById: (id: string) =>
    request<{ success: boolean; data: any }>(`/leads/${id}`),
  create: (data: any) =>
    request<{ success: boolean; data: any }>('/leads', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  update: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/leads/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  delete: (id: string) =>
    request<{ success: boolean }>(`/leads/${id}`, { method: 'DELETE' }),
  bulkUpdateStatus: (
    leadIds: string[],
    status: string,
    remarks?: string,
    lostReason?: string,
    dates: { followUpDate?: Date; visitScheduledDate?: Date; visitActualDate?: Date } = {},
  ) =>
    request<{ success: boolean; updatedCount: number; skipped: any[] }>(
      '/leads/bulk-status',
      { method: 'POST', body: JSON.stringify({ leadIds, status, remarks, lostReason, ...dates }) },
    ),
  importBulk: (leads: any[], options: { assigneeIds?: string[]; sendWelcome?: boolean } = {}) =>
    request<{ success: boolean; count: number; message: string }>('/leads/import', {
      method: 'POST',
      body: JSON.stringify({ leads, ...options }),
    }),
  // Same email to many leads from the connected Gmail.
  bulkEmail: (leadIds: string[], subject: string, message: string) =>
    request<{ success: boolean; sentCount: number; skipped: { id: string; name: string; reason: string }[] }>(
      '/leads/bulk-email',
      { method: 'POST', body: JSON.stringify({ leadIds, subject, message }) },
    ),
  bulkAssign: (leadIds: string[], assignedTo: string) =>
    request<{ success: boolean; updatedCount: number; skippedCount: number }>(
      '/leads/bulk-assign',
      { method: 'POST', body: JSON.stringify({ leadIds, assignedTo }) },
    ),
  bulkDelete: (leadIds: string[]) =>
    request<{ success: boolean; deletedCount: number }>('/leads/bulk-delete', {
      method: 'POST',
      body: JSON.stringify({ leadIds }),
    }),
  addNote: (id: string, text: string) => sendOrQueue(`/leads/${id}/notes`, 'POST', { text }),
  // Correct the latest status-history entry (no new entry is added).
  editLatestStatus: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/leads/${id}/status-history/latest`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  convertToClient: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/leads/${id}/convert`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getSavedViews: () =>
    request<{ success: boolean; data: SavedView[] }>('/leads/saved-views'),
  createSavedView: (name: string, filters: Record<string, any>) =>
    request<{ success: boolean; data: SavedView }>('/leads/saved-views', {
      method: 'POST',
      body: JSON.stringify({ name, filters }),
    }),
  deleteSavedView: (id: string) =>
    request<{ success: boolean }>(`/leads/saved-views/${id}`, {
      method: 'DELETE',
    }),
};

export interface SavedView {
  _id: string;
  name: string;
  filters: Record<string, any>;
  createdBy: string;
  createdAt: string;
}

export const clientsAPI = {
  // Up to 1000 rows per call; the server skips duplicates and bad rows and says why.
  importBulk: (clients: Record<string, string>[]) =>
    request<{ success: boolean; imported: number; skipped: { row: number; name: string; reason: string }[]; message: string }>(
      '/clients/import',
      { method: 'POST', body: JSON.stringify({ clients }) },
    ),
  getAll: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<{ success: boolean; data: any[] }>(`/clients${qs}`);
  },
  getById: (id: string) =>
    request<{ success: boolean; data: any }>(`/clients/${id}`),
  create: (data: any) =>
    request<{ success: boolean; data: any }>('/clients', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  update: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/clients/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  delete: (id: string) =>
    request<{ success: boolean }>(`/clients/${id}`, { method: 'DELETE' }),
};

export const quotationsAPI = {
  // Approver says yes/no on a quotation waiting for approval.
  decideApproval: (id: string, decision: 'approve' | 'reject', remarks = '') =>
    request<{ success: boolean; data: any; autoSent?: { sent: boolean; reason?: string } | null }>(
      `/quotations/${id}/approval`,
      { method: 'POST', body: JSON.stringify({ decision, remarks }) },
    ),
  getAll: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<{ success: boolean; data: any[] }>(`/quotations${qs}`);
  },
  getById: (id: string) =>
    request<{ success: boolean; data: any }>(`/quotations/${id}`),
  create: (data: any) =>
    request<{ success: boolean; data: any }>('/quotations', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  update: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/quotations/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  delete: (id: string) =>
    request<{ success: boolean }>(`/quotations/${id}`, { method: 'DELETE' }),
};

export const productsAPI = {
  getAll: () => request<{ success: boolean; data: any[] }>('/products'),
  create: (data: any) =>
    request<{ success: boolean; data: any }>('/products', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  update: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/products/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  delete: (id: string) =>
    request<{ success: boolean }>(`/products/${id}`, { method: 'DELETE' }),
};

// Inventory: price books, sales orders, purchase orders, invoices (same list/create/update/remove
// shape as the backend's inventoryRoutes.js).
const inventoryResource = (path: string) => ({
  getAll: () => request<{ success: boolean; count: number; data: any[] }>(path),
  create: (data: any) =>
    request<{ success: boolean; data: any }>(path, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  update: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`${path}/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  delete: (id: string) =>
    request<{ success: boolean }>(`${path}/${id}`, { method: 'DELETE' }),
});
export const priceBooksAPI = inventoryResource('/price-books');
export const salesOrdersAPI = inventoryResource('/sales-orders');
export const purchaseOrdersAPI = inventoryResource('/purchase-orders');
export const invoicesAPI = inventoryResource('/invoices');

export const celebrationsAPI = {
  // Team birthdays and work/marriage anniversaries today.
  today: () => request<{ success: boolean; data: any[] }>('/celebrations'),
};

export const usersAPI = {
  getAll: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<{ success: boolean; data: any[] }>(`/users${qs}`);
  },
  getById: (id: string) =>
    request<{ success: boolean; data: any }>(`/users/${id}`),
  create: (data: any) =>
    request<{ success: boolean; data: any }>('/users', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  update: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/users/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  // transferTo: user id to get this person's leads, or '' to leave them unassigned.
  delete: (id: string, transferTo?: string) =>
    request<{ success: boolean; message?: string; leadsMoved?: number; movedTo?: string | null }>(
      `/users/${id}`,
      {
        method: 'DELETE',
        ...(transferTo !== undefined ? { body: JSON.stringify({ transferTo }) } : {}),
      },
    ),
  leadCount: (id: string) =>
    request<{ success: boolean; data: { count: number } }>(`/users/${id}/lead-count`),
  updateAutoAssign: (userIds: string[]) =>
    request<{ success: boolean }>('/users/auto-assign', {
      method: 'POST',
      body: JSON.stringify({ userIds }),
    }),
  addDocument: (
    userId: string,
    doc: { name: string; type: string; url: string },
  ) =>
    request<{ success: boolean; data: any }>(`/users/${userId}/documents`, {
      method: 'POST',
      body: JSON.stringify(doc),
    }),
  removeDocument: (userId: string, docId: string) =>
    request<{ success: boolean; data: any }>(
      `/users/${userId}/documents/${docId}`,
      {
        method: 'DELETE',
      },
    ),
};

export const rolesAPI = {
  getAll: () => request<{ success: boolean; data: any[] }>('/roles'),
  create: (data: { name: string; tier: string }) =>
    request<{ success: boolean; data: any }>('/roles', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  update: (id: string, data: { name?: string; tier?: string }) =>
    request<{ success: boolean; data: any }>(`/roles/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  delete: (id: string) =>
    request<{ success: boolean }>(`/roles/${id}`, { method: 'DELETE' }),
};

export const trashAPI = {
  list: () =>
    request<{ success: boolean; count: number; data: any[] }>('/trash'),
  restore: (type: string, id: string) =>
    request<{ success: boolean; message: string }>(
      `/trash/${type}/${id}/restore`,
      { method: 'POST' },
    ),
  purge: (type: string, id: string) =>
    request<{ success: boolean; message: string }>(`/trash/${type}/${id}`, {
      method: 'DELETE',
    }),
};

export const activityAPI = {
  getLogs: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<{
      success: boolean;
      count: number;
      total: number;
      page: number;
      pages: number;
      data: any[];
    }>(`/activity${qs}`);
  },
  getStats: () => request<{ success: boolean; data: any }>('/activity/stats'),
};

export const campaignAssignmentAPI = {
  getAll: (platform?: 'facebook' | 'linkedin') =>
    request<{ success: boolean; count: number; data: any[] }>(
      `/campaign-assignments${platform ? `?platform=${platform}` : ''}`,
    ),
  upsert: (data: {
    platform: 'facebook' | 'linkedin';
    campaignId: string;
    campaignName?: string;
    adAccountId?: string;
    assignedTo?: string;
    notes?: string;
  }) =>
    request<{ success: boolean; data: any }>('/campaign-assignments', {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  remove: (id: string) =>
    request<{ success: boolean; message: string }>(
      `/campaign-assignments/${id}`,
      {
        method: 'DELETE',
      },
    ),
};

export const reportsAPI = {
  getStatusHistory: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<{ success: boolean; data: any }>(
      `/leads/reports/status-history${qs}`,
    );
  },
};

export const campaignsAPI = {
  update: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/campaigns/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  // How many leads a campaign audience would reach, with a few names.
  resolveAudience: (body: any) =>
    request<{ success: boolean; data: { count: number; preview: any[] } }>('/campaigns/resolve-audience', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getAll: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<{ success: boolean; count: number; data: any[] }>(
      `/campaigns${qs}`,
    );
  },
  getById: (id: string) =>
    request<{ success: boolean; data: any }>(`/campaigns/${id}`),
  create: (data: any) =>
    request<{ success: boolean; data: any }>('/campaigns', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  launch: (id: string) =>
    request<{ success: boolean; data: any }>(`/campaigns/${id}/launch`, {
      method: 'POST',
    }),
  pause: (id: string) =>
    request<{ success: boolean; data: any }>(`/campaigns/${id}/pause`, {
      method: 'POST',
    }),
  cancel: (id: string) =>
    request<{ success: boolean; data: any }>(`/campaigns/${id}/cancel`, {
      method: 'POST',
    }),
  delete: (id: string) =>
    request<{ success: boolean }>(`/campaigns/${id}`, { method: 'DELETE' }),
};

export const funnelsAPI = {
  list: () => request<{ success: boolean; data: any[] }>('/funnels'),
  create: (body: any) =>
    request<{ success: boolean; data: any }>('/funnels', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  update: (id: string, body: any) =>
    request<{ success: boolean; data: any }>(`/funnels/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  remove: (id: string) =>
    request<{ success: boolean }>(`/funnels/${id}`, { method: 'DELETE' }),
  jobs: (id: string) =>
    request<{ success: boolean; data: any[] }>(`/funnels/${id}/jobs`),
  overview: () => request<{ success: boolean; data: any }>('/funnels/overview'),
  run: (id: string) =>
    request<{ success: boolean; data: { people: number } }>(`/funnels/${id}/run`, { method: 'POST' }),
};

export const dashboardAPI = {
  getStats: () => request<{ success: boolean; data: any }>('/dashboard/stats'),
  getLive: (windowMin: number, range?: { from: string; to: string }) =>
    request<{ success: boolean; data: any }>(
      `/dashboard/live?window=${windowMin}` +
        (range ? `&from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}` : ''),
    ),
  getMyPace: () =>
    request<{ success: boolean; data: any }>('/dashboard/my-pace'),
  // month: "YYYY-MM"; default is this month.
  getTargets: (month?: string) =>
    request<{ success: boolean; data: any }>(
      `/dashboard/targets${month ? `?month=${month}` : ''}`,
    ),
  getGeo: () => request<{ success: boolean; data: any }>('/dashboard/geo'),
  getInsights: (days: number, range?: { from: string; to: string }) =>
    request<{ success: boolean; data: any }>(
      `/dashboard/insights?days=${days}` +
        (range ? `&from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}` : ''),
    ),
};

export const indiamartAPI = {
  getMail: () => request<any>('/leads/indiamart/mail'),
  setMail: (data: { enabled: boolean; days: number }) =>
    request<any>('/leads/indiamart/mail', { method: 'PUT', body: JSON.stringify(data) }),
  runMail: () => request<any>('/leads/indiamart/mail/run', { method: 'POST' }),
  connect: (apiKey: string) =>
    request<{ success: boolean; message: string }>('/leads/indiamart/connect', {
      method: 'POST',
      body: JSON.stringify({ apiKey }),
    }),
  updateSettings: (assigneeIds: string[], batchSize?: number) =>
    request<{ success: boolean; message: string }>('/leads/indiamart/settings', {
      method: 'POST',
      body: JSON.stringify({ assigneeIds, batchSize }),
    }),
  disconnect: () => request<{ success: boolean; message: string }>('/leads/indiamart/disconnect', { method: 'POST' }),
  getStatus: () =>
    request<{ success: boolean; data: any }>('/leads/indiamart/status'),
  sync: (body: { start_time?: string; end_time?: string }) =>
    request<{ success: boolean; data: any; message: string }>(
      '/leads/indiamart/sync',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    ),
};

export const facebookAPI = {
  updateSettings: (assigneeIds: string[], batchSize?: number) =>
    request<{ success: boolean; message: string }>('/facebook/settings', {
      method: 'POST',
      body: JSON.stringify({ assigneeIds, batchSize }),
    }),
  sync: (pageId?: string, since?: string, until?: string) =>
    request<{ success: boolean; data: any; message: string }>(
      '/facebook/sync',
      {
        method: 'POST',
        body: JSON.stringify({ pageId, since, until }),
      },
    ),
  getAuthUrl: () =>
    request<{ success: boolean; data: { authUrl: string } }>(
      '/facebook/auth-url',
    ),
  getPages: () => request<{ success: boolean; data: any[] }>('/facebook/pages'),
  getForms: (pageId: string) =>
    request<{ success: boolean; data: any[] }>(
      `/facebook/forms?pageId=${pageId}`,
    ),
  connectPage: (
    pageId: string,
    selectedFormIds?: string[],
    allowedStates?: string[],
    defaultAssigneeId?: string,
    assign: { assigneeIds: string[]; assignBatchSize: number } = {
      assigneeIds: [],
      assignBatchSize: 1,
    },
  ) =>
    request<{ success: boolean; message: string; data: any }>(
      '/facebook/connect-page',
      {
        method: 'POST',
        body: JSON.stringify({
          pageId,
          selectedFormIds,
          allowedStates,
          defaultAssigneeId,
          ...assign,
        }),
      },
    ),
  getConnectedPages: () =>
    request<{ success: boolean; hasToken: boolean; data: any[] }>(
      '/facebook/connected-pages',
    ),
  disconnect: (pageId?: string) =>
    request<{ success: boolean; message: string }>('/facebook/disconnect', {
      method: 'POST',
      body: JSON.stringify({ pageId }),
    }),
  getMetaCampaigns: () =>
    request<{
      success: boolean;
      count: number;
      data: any[];
      adAccounts: any[];
    }>('/facebook/meta-campaigns'),
  getMetaCampaignInsights: (id: string, params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<{ success: boolean; data: any }>(
      `/facebook/meta-campaigns/${id}/insights${qs}`,
    );
  },
  createCampaign: (data: any) =>
    request<{ success: boolean; data: any }>('/facebook/meta-campaigns', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateCampaign: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/facebook/meta-campaigns/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  deleteCampaign: (id: string) =>
    request<{ success: boolean; message: string }>(
      `/facebook/meta-campaigns/${id}`,
      {
        method: 'DELETE',
      },
    ),
  getAllAdSets: () =>
    request<{ success: boolean; count: number; data: any[] }>(
      '/facebook/all-adsets',
    ),
  createAdSet: (data: any) =>
    request<{ success: boolean; data: any }>('/facebook/adsets', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateAdSet: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/facebook/adsets/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  deleteAdSet: (id: string) =>
    request<{ success: boolean; message: string }>(`/facebook/adsets/${id}`, {
      method: 'DELETE',
    }),
  getAllAds: () =>
    request<{ success: boolean; count: number; data: any[] }>(
      '/facebook/all-ads',
    ),
  createAd: (data: any) =>
    request<{ success: boolean; data: any }>('/facebook/ads', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateAd: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/facebook/ads/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  deleteAd: (id: string) =>
    request<{ success: boolean; message: string }>(`/facebook/ads/${id}`, {
      method: 'DELETE',
    }),
};

export const googleAdsAPI = {
  sync: (customerId?: string, since?: string) =>
    request<{ success: boolean; data: any; message: string }>(
      '/google-ads/sync',
      {
        method: 'POST',
        body: JSON.stringify({ customerId, since }),
      },
    ),
  getAuthUrl: () =>
    request<{ success: boolean; data: { authUrl: string } }>(
      '/google-ads/auth-url',
    ),
  getAccounts: () =>
    request<{
      success: boolean;
      data: { id: string; name: string; error?: string }[];
    }>('/google-ads/accounts'),
  getCampaigns: (customerId: string) =>
    request<{
      success: boolean;
      data: { id: string; name: string; status: string }[];
    }>(`/google-ads/campaigns?customerId=${customerId}`),
  connectAccount: (
    customerId: string,
    customerName?: string,
    selectedCampaignIds: string[] = [],
    allowedStates: string[] = [],
    defaultAssigneeId: string = '',
    loginCustomerId: string = '',
    assign: { assigneeIds: string[]; assignBatchSize: number } = {
      assigneeIds: [],
      assignBatchSize: 1,
    },
  ) =>
    request<{ success: boolean; message: string; data: any }>(
      '/google-ads/connect-account',
      {
        method: 'POST',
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
  getConnectedAccounts: () =>
    request<{ success: boolean; hasToken: boolean; data: any[] }>(
      '/google-ads/connected-accounts',
    ),
  disconnect: (customerId?: string) =>
    request<{ success: boolean; message: string }>('/google-ads/disconnect', {
      method: 'POST',
      body: JSON.stringify({ customerId }),
    }),
};

export const linkedinAdsAPI = {
  getAuthUrl: () =>
    request<{ success: boolean; data: { authUrl: string } }>(
      '/linkedin-ads/auth-url',
    ),
  getAccounts: () =>
    request<{ success: boolean; data: { id: string; name: string }[] }>(
      '/linkedin-ads/accounts',
    ),
  getForms: (adAccountId: string) =>
    request<{ success: boolean; data: { id: string; name: string }[] }>(
      `/linkedin-ads/forms?adAccountId=${adAccountId}`,
    ),
  getCampaigns: (adAccountId: string) =>
    request<{
      success: boolean;
      data: { id: string; name: string; status: string }[];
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
      '/linkedin-ads/connect-account',
      {
        method: 'POST',
        body: JSON.stringify(data),
      },
    ),
  getConnectedAccounts: () =>
    request<{ success: boolean; hasToken: boolean; data: any[] }>(
      '/linkedin-ads/connected-accounts',
    ),
  disconnect: (adAccountId?: string) =>
    request<{ success: boolean; message: string }>('/linkedin-ads/disconnect', {
      method: 'POST',
      body: JSON.stringify({ adAccountId }),
    }),
  sync: (adAccountId?: string, since?: string) =>
    request<{ success: boolean; message: string; data: any }>(
      '/linkedin-ads/sync',
      {
        method: 'POST',
        body: JSON.stringify({ adAccountId, since }),
      },
    ),
};

export const tradeindiaSyncAPI = {
  getStatus: () => request<{ success: boolean; data: any }>('/leads/tradeindia/status'),
  connect: (userId: string, profileId: string, apiKey: string, apiUrl: string) =>
    request<{ success: boolean; message: string }>('/leads/tradeindia/connect', {
      method: 'POST',
      body: JSON.stringify({ userId, profileId, apiKey, apiUrl }),
    }),
  updateSettings: (assigneeIds: string[], batchSize?: number) =>
    request<{ success: boolean; message: string }>('/leads/tradeindia/settings', {
      method: 'POST',
      body: JSON.stringify({ assigneeIds, batchSize }),
    }),
  disconnect: () => request<{ success: boolean; message: string }>('/leads/tradeindia/disconnect', { method: 'POST' }),
  sync: () =>
    request<{ success: boolean; data: any; message: string }>(
      '/tradeindia/sync',
      {
        method: 'POST',
      },
    ),
};

export const justdialSyncAPI = {
  getStatus: () => request<{ success: boolean; data: any }>('/leads/justdial/status'),
  connect: (apiKey?: string) =>
    request<{ success: boolean; message: string; data: { webhookUrl: string } }>('/leads/justdial/connect', {
      method: 'POST',
      body: JSON.stringify({ apiKey: apiKey || '' }),
    }),
  updateSettings: (assigneeIds: string[], batchSize?: number) =>
    request<{ success: boolean; message: string }>('/leads/justdial/settings', {
      method: 'POST',
      body: JSON.stringify({ assigneeIds, batchSize }),
    }),
  disconnect: () => request<{ success: boolean; message: string }>('/leads/justdial/disconnect', { method: 'POST' }),
  sync: () =>
    request<{ success: boolean; data: any; message: string }>(
      '/justdial/sync',
      {
        method: 'POST',
      },
    ),
};

export const deviceAPI = {
  saveFcmToken: (token: string, platform: string) =>
    request<{ success: boolean }>('/device/token', {
      method: 'POST',
      body: JSON.stringify({ token, platform }),
    }),
};

export const socialPlanAPI = {
  list: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<{ success: boolean; data: any[] }>(`/social-plans${qs}`);
  },
  create: (data: any) =>
    request<{ success: boolean; data: any }>('/social-plans', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  update: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/social-plans/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  remove: (id: string) =>
    request<{ success: boolean }>(`/social-plans/${id}`, { method: 'DELETE' }),
  submit: (id: string) =>
    request<{ success: boolean; data: any }>(`/social-plans/${id}/submit`, {
      method: 'PUT',
    }),
  approve: (id: string, note?: string) =>
    request<{ success: boolean; data: any }>(`/social-plans/${id}/approve`, {
      method: 'PUT',
      body: JSON.stringify({ note }),
    }),
  reject: (id: string, reason?: string) =>
    request<{ success: boolean; data: any }>(`/social-plans/${id}/reject`, {
      method: 'PUT',
      body: JSON.stringify({ reason }),
    }),
  schedule: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/social-plans/${id}/schedule`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
};

export const socialAPI = {
  getStats: () => request<{ success: boolean; data: any }>('/social/stats'),
  getEngagement: () =>
    request<{ success: boolean; data: any }>('/social/engagement'),
  getFollowers: (days: number) =>
    request<{ success: boolean; data: any }>(`/social/followers?days=${days}`),
  getGrowth: (months: 6 | 12 = 6) =>
    request<{ success: boolean; data: any }>(`/social/growth?months=${months}`),
  getPosts: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<{ success: boolean; data: any[] }>(`/social/posts${qs}`);
  },
  getAccounts: () =>
    request<{ success: boolean; data: any[] }>('/social/accounts'),
  createPost: (data: any) =>
    request<{ success: boolean; data: any }>('/social/posts', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updatePost: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/social/posts/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  deletePost: (id: string) =>
    request<{ success: boolean; message: string }>(`/social/posts/${id}`, {
      method: 'DELETE',
    }),
  approvePost: (id: string, note?: string) =>
    request<{ success: boolean; data: any }>(`/social/posts/${id}/approve`, {
      method: 'PUT',
      body: JSON.stringify({ note }),
    }),
  rejectPost: (id: string, reason: string) =>
    request<{ success: boolean; data: any }>(`/social/posts/${id}/reject`, {
      method: 'PUT',
      body: JSON.stringify({ reason }),
    }),
  submitPost: (id: string) =>
    request<{ success: boolean; data: any }>(`/social/posts/${id}/submit`, { method: 'PUT' }),
  disconnectAccount: (id: string) =>
    request<{ success: boolean; message: string }>(`/social/accounts/${id}`, { method: 'DELETE' }),
  // Pull the Facebook pages / Instagram accounts already connected under Integrations.
  importFromIntegration: () =>
    request<{ success: boolean; data: { connected: number } }>('/social/accounts/import-from-integration', {
      method: 'POST',
    }),
  getYouTubeAuthUrl: () =>
    request<{ success: boolean; data: { authUrl: string } }>('/social/auth/youtube'),
  publishPost: (id: string) =>
    request<{ success: boolean; data: any; message: string }>(
      `/social/posts/${id}/publish`,
      {
        method: 'POST',
      },
    ),
};

export async function uploadFile(
  fileUri: string,
  fileName: string,
  mimeType: string,
): Promise<string> {
  const token = await getToken();
  const formData = new FormData();
  formData.append('file', {
    uri: fileUri,
    name: fileName,
    type: mimeType,
  } as any);
  const res = await fetch(`${API_BASE}/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: formData,
  });
  const data = await res.json();
  if (!res.ok || !data.success)
    throw new Error(data.message || 'Upload failed');
  return data.url;
}

export const emailAPI = {
  getAuthUrl: () => request<{ success: boolean; data: { authUrl: string } }>('/email/gmail/auth-url'),
  getStatus: () =>
    request<{ success: boolean; data: { connected: boolean; emailAddress: string; lastSyncedAt: string | null } }>(
      '/email/gmail/status',
    ),
  disconnect: () => request<{ success: boolean; message: string }>('/email/gmail/disconnect', { method: 'POST' }),
  getThread: (leadId: string) => request<{ success: boolean; data: any[] }>(`/email/leads/${leadId}`),
  send: (leadId: string, data: { subject: string; bodyHtml: string; bodyText?: string }) =>
    request<{ success: boolean; data: any }>(`/email/leads/${leadId}/send`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
};

export const whatsappAPI = {
  // Upload a header image to Meta for a template; returns its media id/handle.
  uploadMedia: async (fileUri: string, fileName: string, mimeType: string) => {
    const token = await getToken();
    const fd = new FormData();
    fd.append('file', { uri: fileUri, name: fileName, type: mimeType } as any);
    const res = await fetch(`${API_BASE}/whatsapp/upload-media`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: fd,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) throw new Error(data.message || 'Upload failed');
    return data as { success: boolean; data: { mediaId: string; handle?: string; filename: string } };
  },
  getConversations: () =>
    request<{ success: boolean; data: any[] }>('/whatsapp/conversations'),
  sendMessage: (phone: string, message: string) =>
    request<{ success: boolean }>('/whatsapp/send', {
      method: 'POST',
      body: JSON.stringify({ phone, message }),
    }),
  getStatus: () => request<{ success: boolean; data: any }>('/whatsapp/status'),
  getConfig: () => request<{ success: boolean; data: any }>('/whatsapp/config'),
  replyToConversation: (data: { phone: string; text: string; phoneNumberId?: string }) =>
    request<{ success: boolean; data: any }>('/whatsapp/conversations/reply', { method: 'POST', body: JSON.stringify(data) }),
  convertToLead: (data: { phone: string; name?: string }) =>
    request<{ success: boolean; data: any }>('/whatsapp/conversations/convert', { method: 'POST', body: JSON.stringify(data) }),
  sendToLead: (body: {
    leadId: string;
    templateId?: string;
    variableMapping?: { position: number; fieldKey: string; customValue: string }[];
    messageType?: 'text' | 'document';
    messageText?: string;
    phoneNumberId?: string;
    documentId?: string;
  }) => request<{ success: boolean }>('/whatsapp/send', { method: 'POST', body: JSON.stringify(body) }),
  syncTemplates: () =>
    request<{ success: boolean; message: string }>('/whatsapp/templates/sync', { method: 'POST' }),
  submitTemplate: (id: string) =>
    request<{ success: boolean; message: string }>(`/whatsapp/templates/${id}/submit`, { method: 'POST' }),
  createTemplate: (data: any) =>
    request<{ success: boolean; data: any }>('/whatsapp/templates', { method: 'POST', body: JSON.stringify(data) }),
  updateTemplate: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/whatsapp/templates/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteTemplate: (id: string) =>
    request<{ success: boolean }>(`/whatsapp/templates/${id}`, { method: 'DELETE' }),
  sendQuotation: (body: {
    quotationId: string;
    templateId: string;
    phone: string;
    phoneNumberId?: string;
    variableMapping: string;
  }) =>
    request<{ success: boolean }>('/whatsapp/send-quotation', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getTemplates: () =>
    request<{ success: boolean; data: any[] }>('/whatsapp/templates'),
  getCampaigns: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<{ success: boolean; data: any[] }>(
      `/whatsapp/campaigns${qs}`,
    );
  },
  getMessageLogs: (params?: Record<string, string>) =>
    request<any>(
      `/whatsapp/message-logs${params ? '?' + new URLSearchParams(params).toString() : ''}`,
    ),
  getCampaign: (id: string) =>
    request<{ success: boolean; data: any }>(`/whatsapp/campaigns/${id}`),
  resendCampaign: (id: string) =>
    request<{ success: boolean; data: { resending: number } }>(
      `/whatsapp/campaigns/${id}/resend`,
      { method: 'POST' },
    ),
  getReplies: () =>
    request<{ success: boolean; count: number; data: any[] }>('/whatsapp/replies'),
  getAutomations: () =>
    request<{ success: boolean; data: any[] }>('/whatsapp/automations'),
  saveAutomations: (body: Record<string, { enabled: boolean; templateId: string }>) =>
    request<{ success: boolean }>('/whatsapp/automations', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  setup: (data: { accessToken: string; wabaId?: string }) =>
    request<{ success: boolean; message: string; data?: { warning?: string; added?: number } }>(
      '/whatsapp/setup',
      { method: 'POST', body: JSON.stringify(data) },
    ),
  addPhoneNumber: (data: {
    phoneNumberId: string;
    label?: string;
    businessName?: string;
    phoneNumber?: string;
  }) =>
    request<{ success: boolean; message: string; data: any }>('/whatsapp/phone-numbers', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  removePhoneNumber: (phoneNumberId: string) =>
    request<{ success: boolean; message: string }>(
      `/whatsapp/phone-numbers/${phoneNumberId}`,
      { method: 'DELETE' },
    ),
  syncPhoneNumbers: () =>
    request<{ success: boolean; data: { added: number } }>('/whatsapp/phone-numbers/sync', {
      method: 'POST',
    }),
  disconnect: () =>
    request<{ success: boolean; message: string }>('/whatsapp/disconnect', { method: 'POST' }),
  sendDocument: (body: {
    leadId: string;
    documentId: string;
    phoneNumberId?: string;
    messageText?: string;
  }) =>
    request<{ success: boolean }>('/whatsapp/send', { method: 'POST', body: JSON.stringify(body) }),
};

export interface VaultDocument {
  _id: string;
  name: string;
  category: string;
  fileName: string;
  mimeType: string;
  size: number;
  url: string;
  createdAt: string;
  uploadedBy?: { name: string };
}

// Vault files are served by the backend origin, not under /api.
export const documentFileUrl = (d: VaultDocument) =>
  String(API_BASE).replace(/\/api\/?$/, '') + d.url;

export const documentsAPI = {
  getAll: () => request<{ success: boolean; data: VaultDocument[] }>('/documents'),
  update: (id: string, data: { name?: string; category?: string }) =>
    request<{ success: boolean; data: VaultDocument }>(`/documents/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  remove: (id: string) =>
    request<{ success: boolean }>(`/documents/${id}`, { method: 'DELETE' }),
  async upload(fileUri: string, fileName: string, mimeType: string, name: string, category: string) {
    const token = await getToken();
    const form = new FormData();
    form.append('name', name);
    form.append('category', category);
    form.append('file', { uri: fileUri, name: fileName, type: mimeType } as any);
    const res = await fetch(`${API_BASE}/documents`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) throw new Error(data.message || 'Upload failed');
    return data as { success: boolean; data: VaultDocument };
  },
};

export const apiKeysAPI = {
  list: () => request<{ success: boolean; data: any[] }>('/api-keys'),
  generate: (
    name: string,
    fields?: any[],
    assign: { assigneeIds: string[]; assignBatchSize: number } = {
      assigneeIds: [],
      assignBatchSize: 1,
    },
  ) =>
    request<{ success: boolean; data: any }>('/api-keys', {
      method: 'POST',
      body: JSON.stringify({ name, fields: fields || [], ...assign }),
    }),
  revoke: (id: string) =>
    request<{ success: boolean; message: string }>(`/api-keys/${id}`, {
      method: 'DELETE',
    }),
};

export const supportAPI = {
  getAll: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<{ success: boolean; count: number; data: any[] }>(
      `/support${qs}`,
    );
  },
  getById: (id: string) =>
    request<{ success: boolean; data: any }>(`/support/${id}`),
  create: (data: { subject: string; description: string; priority?: string }) =>
    request<{ success: boolean; data: any }>('/support', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  update: (id: string, data: { subject?: string; description?: string; priority?: string }) =>
    request<{ success: boolean; data: any }>(`/support/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  remove: (id: string) => request<{ success: boolean; data: any }>(`/support/${id}`, { method: 'DELETE' }),
};

// Terms & Privacy acceptance (backend /api/legal). Used by components/TermsGate.
export const legalAPI = {
  status: async () => {
    const r: any = await request('/legal/status');
    return r.data ?? r;
  },
  accept: async () => {
    const r: any = await request('/legal/accept', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    return r.data ?? r;
  },
};

export const billingAPI = {
  getPlans: () => request<{ success: boolean; data: any }>('/billing/plans'),
  getSubscription: () =>
    request<{ success: boolean; data: any }>('/billing/subscription'),
  getInvoices: () =>
    request<{ success: boolean; data: any[] }>('/billing/invoices'),
  cancelSubscription: () =>
    request<{ success: boolean; message: string }>('/billing/cancel', { method: 'POST' }),
};

// Social Autopilot (backend: routes/autopilotRoutes.js). Same endpoints as the web app.
// Everything a campaign owns lives under /autopilot/campaigns/:id.
function autopilotCampaignApi(id: string) {
  const base = `/autopilot/campaigns/${id}`;
  const send = (path: string, method: string, body?: unknown) =>
    request<{ success: boolean }>(`${base}${path}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return {
    get: () => request<{ success: boolean; data: any }>(base),
    update: (body: Record<string, unknown>) => send('', 'PUT', body),
    remove: () => send('', 'DELETE'),
    run: () => send('/run', 'POST'),
    analyze: (accountId?: string) =>
      request<{ success: boolean; started: boolean }>(`${base}/analyze`, {
        method: 'POST',
        body: JSON.stringify({ accountId }),
      }),
    saveBrand: (patch: Record<string, unknown>) => send('/brand', 'PUT', patch),
    deleteLogo: (logoId: string) => send(`/logos/${logoId}`, 'DELETE'),
    addCompetitor: (c: { username?: string; notes?: string }) =>
      request<{ success: boolean; data: any }>(`${base}/competitors`, {
        method: 'POST',
        body: JSON.stringify(c),
      }),
    deleteCompetitor: (competitorId: string) =>
      send(`/competitors/${competitorId}`, 'DELETE'),
    deleteReference: (refId: string) => send(`/references/${refId}`, 'DELETE'),
  };
}

export const autopilotAPI = {
  // AI product photoshoot: an uploaded product photo re-shot in a style; returns the new photo URL.
  photoshoot: (photoUrl: string, style: string) =>
    request<{ success: boolean; url: string }>('/autopilot/photoshoot', {
      method: 'POST',
      body: JSON.stringify({ photoUrl, style }),
    }),
  overview: () => request<{ success: boolean; data: any }>('/autopilot'),
  createCampaign: (name: string) =>
    request<{ success: boolean; data: { id: string; name: string } }>(
      '/autopilot/campaigns',
      {
        method: 'POST',
        body: JSON.stringify({ name }),
      },
    ),
  campaign: autopilotCampaignApi,
  stats: (days: 7 | 30 | 90, campaignId?: string) =>
    request<{ success: boolean; data: any }>(
      `/autopilot/stats?days=${days}${campaignId ? `&campaignId=${campaignId}` : ''}`,
    ),
  revisePost: (id: string, feedback: string) =>
    request<{ success: boolean }>(`/autopilot/posts/${id}/revise`, {
      method: 'POST',
      body: JSON.stringify({ feedback }),
    }),
};

// Multipart calls (logo / reference image, brand intro text). fetch sets the multipart boundary itself.
async function autopilotForm(path: string, form: FormData): Promise<any> {
  const token = await getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message || 'Upload failed', res.status);
  return data;
}

export function uploadAutopilotLogo(
  campaignId: string,
  fileUri: string,
  fileName: string,
  mimeType: string,
) {
  const form = new FormData();
  form.append('file', { uri: fileUri, name: fileName, type: mimeType } as any);
  return autopilotForm(`/autopilot/campaigns/${campaignId}/logos`, form);
}

export function uploadAutopilotReference(
  campaignId: string,
  fileUri: string,
  fileName: string,
  mimeType: string,
) {
  const form = new FormData();
  form.append('file', { uri: fileUri, name: fileName, type: mimeType } as any);
  return autopilotForm(`/autopilot/campaigns/${campaignId}/references`, form);
}

// Text only: attaching a PDF needs a document picker, which the app does not ship (use the web app).
export function saveAutopilotIntro(campaignId: string, text: string) {
  const form = new FormData();
  form.append('text', text);
  return autopilotForm(`/autopilot/campaigns/${campaignId}/intro`, form);
}

// What the tenant used of the AI features in their plan this month.
export const aiUsageAPI = {
  get: () => request<{ success: boolean; data: any }>('/ai-usage'),
};

export const settingsAPI = {
  get: () => request<{ success: boolean; data: any }>('/settings'),
  update: (data: any) =>
    request<{ success: boolean; data: any }>('/settings', {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  saveNumbering: (body: Record<string, { format: string; next?: number }>) =>
    request<{ success: boolean; data: any }>('/settings/numbering', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
};

export const servicesAPI = {
  getAll: () =>
    request<{ success: boolean; count: number; data: any[] }>('/services'),
  getById: (id: string) =>
    request<{ success: boolean; data: any }>(`/services/${id}`),
  create: (data: any) =>
    request<{ success: boolean; data: any }>('/services', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  update: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/services/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  delete: (id: string) =>
    request<{ success: boolean }>(`/services/${id}`, { method: 'DELETE' }),
};

export const callsAPI = {
  manual: (leadId: string) =>
    request<{ success: boolean; message: string; data: any }>('/calls/manual', {
      method: 'POST',
      body: JSON.stringify({ leadId }),
    }),
};

export const aiCallingAPI = {
  getSettings: () => request<{ success: boolean; data: any }>('/ai-calling/settings'),
  updateSettings: (data: object) =>
    request<{ success: boolean; message: string; data: any }>('/ai-calling/settings', {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  testConnection: (apiKey?: string, agentId?: string) =>
    request<{ success: boolean; message: string }>('/ai-calling/test-connection', {
      method: 'POST',
      body: JSON.stringify({ apiKey, agentId }),
    }),
  callLead: (leadId: string) =>
    request<{ success: boolean; message: string; data: any }>(
      `/ai-calling/call-lead/${leadId}`,
      { method: 'POST' },
    ),
};

// ── In-app notifications (server inbox) + push device registration ─────────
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
  list: (page = 1) =>
    request<{
      success: boolean;
      data: AppNotification[];
      total: number;
      unread: number;
    }>(`/notifications?limit=50&page=${page}`),
  unreadCount: () =>
    request<{ success: boolean; unread: number }>('/notifications/unread-count'),
  markRead: (id: string) =>
    request<{ success: boolean }>(`/notifications/${id}/read`, {
      method: 'PATCH',
    }),
  markAllRead: () =>
    request<{ success: boolean }>('/notifications/read-all', { method: 'POST' }),
  clear: () =>
    request<{ success: boolean }>('/notifications', { method: 'DELETE' }),
  registerDevice: (fcmToken: string) =>
    request<{ success: boolean }>('/notifications/devices', {
      method: 'POST',
      body: JSON.stringify({ fcmToken, platform: Platform.OS }),
    }),
  removeDevice: (fcmToken?: string) =>
    request<{ success: boolean }>('/notifications/devices', {
      method: 'DELETE',
      body: JSON.stringify({ fcmToken }),
    }),
};

// ---------- Tasks ----------
export const tasksAPI = {
  getAll: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<{ success: boolean; count: number; data: any[] }>(`/tasks${qs}`);
  },
  getById: (id: string) => request<{ success: boolean; data: any }>(`/tasks/${id}`),
  create: (data: any) =>
    request<{ success: boolean; data: any }>('/tasks', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: string, data: any) =>
    request<{ success: boolean; data: any }>(`/tasks/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  setStatus: (id: string, status: string) =>
    request<{ success: boolean; data: any }>(`/tasks/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
  delete: (id: string) => request<{ success: boolean }>(`/tasks/${id}`, { method: 'DELETE' }),
  addComment: (id: string, text: string) =>
    request<{ success: boolean; data: any }>(`/tasks/${id}/comments`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),
};

export const meetingsAPI = {
  setup: () => request<any>('/meetings/setup'),
  connectUrl: () => request<any>('/google-calendar/connect?from=app'),
  disconnect: () => request<any>('/google-calendar', { method: 'DELETE' }),
  saveSettings: (data: any) => request<any>('/meetings/settings', { method: 'PUT', body: JSON.stringify(data) }),
  createTemplates: () => request<any>('/meetings/templates', { method: 'POST' }),
  slots: (params: Record<string, string>) =>
    request<any>(`/meetings/slots?${Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`),
  list: (params: Record<string, string>) =>
    request<any>(`/meetings?${Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`),
  book: (data: any) => request<any>('/meetings', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: string, data: any) => request<any>(`/meetings/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
};
