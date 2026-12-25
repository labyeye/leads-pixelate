// Works without internet: the last leads seen are kept on the phone, and status updates, notes and call
// logs made offline wait in a queue until the server can be reached. api.ts is the only caller.
import storage from '../utils/storage';
import AsyncStorage from '@react-native-async-storage/async-storage';

const CACHE = 'cache:';
const QUEUE = 'offline_queue';
// Lead lists without date filters, single leads, and the settings/lists their screens need.
const KEEP = /^\/(leads(\?page=\d+&limit=\d+)?|leads\/[a-f0-9]{24}|settings|products)$/;

export interface Waiting {
  clientId: string;
  userId: string;
  endpoint: string;
  method: string;
  body: any;
}
type State = { offline: boolean; waiting: number };
let state: State = { offline: false, waiting: 0 };
const listeners = new Set<(s: State) => void>();
const update = (patch: Partial<State>) => {
  const next = { ...state, ...patch };
  if (next.offline === state.offline && next.waiting === state.waiting) return;
  state = next;
  listeners.forEach(l => l(state));
};
export const getOfflineState = () => state;
export function onOfflineChange(l: (s: State) => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
export const setOffline = (offline: boolean) => update({ offline });

export const canCache = (endpoint: string) => KEEP.test(endpoint);
export async function saveCopy(endpoint: string, text: string) {
  // Android can't read back rows over about 2 MB.
  if (text.length > 1_500_000) return;
  try {
    await storage.setItem(CACHE + endpoint, text);
  } catch {
    // Storage is full: drop the single leads and keep the lists.
    const keys = await AsyncStorage.getAllKeys().catch(() => [] as readonly string[]);
    await storage.multiRemove(keys.filter(k => k.startsWith(`${CACHE}/leads/`))).catch(() => {});
  }
}
export async function readCopy(endpoint: string): Promise<any | null> {
  try {
    const text = await storage.getItem(CACHE + endpoint);
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}
/** On logout: nothing of this account's leads stays on the phone (unsent work stays, tied to its user). */
export async function clearCopies() {
  const keys = await AsyncStorage.getAllKeys().catch(() => [] as readonly string[]);
  await storage.multiRemove(keys.filter(k => k.startsWith(CACHE))).catch(() => {});
}

const userId = async () => {
  try {
    const u = JSON.parse((await storage.getItem('user')) || '{}');
    return String(u._id || u.id || '');
  } catch {
    return '';
  }
};

// One change to the queue at a time, so two quick updates can't overwrite each other.
let chain: Promise<any> = Promise.resolve();
const locked = <T,>(fn: () => Promise<T>): Promise<T> => {
  const next = chain.then(fn, fn);
  chain = next.catch(() => {});
  return next;
};
const readQueue = async (): Promise<Waiting[]> => {
  try {
    return JSON.parse((await storage.getItem(QUEUE)) || '[]');
  } catch {
    return [];
  }
};

export const newClientId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export async function enqueue(item: Omit<Waiting, 'userId'>) {
  const me = await userId();
  await locked(async () => {
    const q = await readQueue();
    q.push({ ...item, userId: me });
    await storage.setItem(QUEUE, JSON.stringify(q));
    update({ waiting: q.filter(x => x.userId === me).length });
  });
  await showOnPhone(item);
}

// Puts a waiting change into the saved copies, so the lead looks updated while still offline.
async function showOnPhone({ endpoint, method, body }: Omit<Waiting, 'userId'>) {
  const id = endpoint.split('/')[2];
  const now = body.clientAt;
  const patch = (l: any) => {
    if (method === 'PUT') {
      const { clientId: _c, clientAt: _a, ...fields } = body;
      return {
        ...l,
        ...fields,
        ...(l.statusHistory && {
          statusHistory: [...l.statusHistory, { status: body.status, remarks: body.remarks, timestamp: now }],
        }),
      };
    }
    if (endpoint.endsWith('/notes')) return { ...l, notes: [...(l.notes || []), { text: body.text, addedAt: now }] };
    return l;
  };
  const one = await readCopy(`/leads/${id}`);
  if (one?.data) await saveCopy(`/leads/${id}`, JSON.stringify({ ...one, data: patch(one.data) }));
  if (method !== 'PUT') return;
  const keys = await AsyncStorage.getAllKeys().catch(() => [] as readonly string[]);
  for (const k of keys.filter(x => x.startsWith(`${CACHE}/leads?`))) {
    const endpointOf = k.slice(CACHE.length);
    const list = await readCopy(endpointOf);
    if (!list?.data?.some((l: any) => l._id === id)) continue;
    list.data = list.data.map((l: any) => (l._id === id ? patch(l) : l));
    await saveCopy(endpointOf, JSON.stringify(list));
    return;
  }
}

let sending = false;
/**
 * Sends what is waiting, oldest first. `send` resolves when saved and rejects with { status, message }.
 * No connection or a busy server: stop and keep the rest. Refused by the server: drop it and report why.
 */
export async function flushQueue(send: (w: Waiting) => Promise<any>): Promise<{ sent: number; refused: string[] }> {
  const result = { sent: 0, refused: [] as string[] };
  if (sending) return result;
  sending = true;
  try {
    const me = await userId();
    const mine = (await locked(readQueue)).filter(x => x.userId === me);
    update({ waiting: mine.length });
    for (const w of mine) {
      try {
        await send(w);
        result.sent++;
      } catch (e: any) {
        const s = e?.status || 0;
        if (!s || s === 401 || s === 429 || s >= 500) break;
        result.refused.push(e.message);
      }
      await locked(async () => {
        const q = (await readQueue()).filter(x => x.clientId !== w.clientId);
        await storage.setItem(QUEUE, JSON.stringify(q));
        update({ waiting: q.filter(x => x.userId === me).length });
      });
    }
  } finally {
    sending = false;
  }
  return result;
}
