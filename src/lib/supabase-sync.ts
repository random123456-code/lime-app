import { createClient, type RealtimeChannel } from '@supabase/supabase-js';
import { LIME_FIXED_RATE, migrateLegacyLongTermTaskRate, type DeviceState, type Task, type Wish } from './lime-shared';

export type SharedState = Pick<DeviceState, 'rate' | 'balance' | 'tasks' | 'wish' | 'notes' | 'unread' | 'userName' | 'providerName'>;
export type FamilySnapshot = { state: SharedState; updatedAt: string };

const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

export const supabase = url && anonKey
  ? createClient(url, anonKey, { auth: { persistSession: true, autoRefreshToken: true } })
  : null;

export const syncConfigured = Boolean(supabase);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isDisplayName = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 32 && value.trim() === value;

const isTask = (value: unknown): value is Task =>
  isRecord(value) &&
  Number.isSafeInteger(value.id) &&
  typeof value.name === 'string' &&
  typeof value.pts === 'number' &&
  Number.isFinite(value.pts) &&
  value.pts > 0 &&
  (value.kind === 'q' || value.kind === 't') &&
  (value.st === 'open' || value.st === 'ok' || value.st === 'done' || value.st === 'sent' || value.st === 'idle' || value.st === 'run') &&
  typeof value.start === 'number' &&
  Number.isFinite(value.start) &&
  (value.rateUnit === undefined || value.rateUnit === 'per-10-minutes') &&
  (value.accruedPoints === undefined || (typeof value.accruedPoints === 'number' && Number.isFinite(value.accruedPoints) && value.accruedPoints >= 0 && value.accruedPoints < 1)) &&
  value.start >= 0 &&
  (value.photo === undefined || typeof value.photo === 'string');

const isWish = (value: unknown): value is Wish =>
  isRecord(value) &&
  Number.isSafeInteger(value.id) &&
  typeof value.name === 'string' &&
  typeof value.url === 'string' &&
  typeof value.img === 'string' &&
  typeof value.eur === 'number' &&
  Number.isFinite(value.eur) &&
  value.eur > 0 &&
  typeof value.bought === 'boolean';

export const parseSharedState = (value: unknown): SharedState | null => {
  if (
    !isRecord(value) ||
    value.rate !== LIME_FIXED_RATE ||
    typeof value.balance !== 'number' ||
    !Number.isFinite(value.balance) ||
    value.balance < 0 ||
    !Array.isArray(value.tasks) ||
    !value.tasks.every(isTask) ||
    !Array.isArray(value.wish) ||
    !value.wish.every(isWish) ||
    !Array.isArray(value.notes) ||
    !value.notes.every(note => isRecord(note) && typeof note.t === 'string' && typeof note.d === 'string') ||
    typeof value.unread !== 'number' ||
    !Number.isSafeInteger(value.unread) ||
    value.unread < 0 ||
    (value.userName !== undefined && !isDisplayName(value.userName)) ||
    (value.providerName !== undefined && !isDisplayName(value.providerName))
  ) return null;

  return {
    rate: value.rate,
    balance: value.balance,
    tasks: value.tasks.map(migrateLegacyLongTermTaskRate),
    wish: value.wish,
    notes: value.notes,
    unread: value.unread,
    ...(isDisplayName(value.userName) ? { userName: value.userName } : {}),
    ...(isDisplayName(value.providerName) ? { providerName: value.providerName } : {}),
  };
};

export const sharedState = (state: DeviceState): SharedState => ({
  rate: state.rate,
  balance: state.balance,
  tasks: state.tasks,
  wish: state.wish,
  notes: state.notes,
  unread: state.unread,
  ...(state.userName ? { userName: state.userName } : {}),
  ...(state.providerName ? { providerName: state.providerName } : {}),
});

export const mergeSharedState = (state: DeviceState, remote: SharedState): DeviceState => ({
  ...state,
  ...remote,
  userName: remote.userName ?? state.userName,
  providerName: remote.providerName ?? state.providerName,
});

export const ensureAnonymousSession = async () => {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (sessionData.session) return sessionData.session.user.id;

  const { data, error } = await supabase.auth.signInAnonymously();
  if (error) throw error;
  if (!data.user) throw new Error('Supabase did not return an anonymous user.');
  return data.user.id;
};

export const loadFamilyState = async (familyId: string) => {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('lime_families')
    .select('state, updated_at')
    .eq('id', familyId)
    .single();
  if (error) throw error;
  const state = parseSharedState(data.state);
  if (!state || typeof data.updated_at !== 'string') throw new Error('The saved family data is invalid.');
  return { state, updatedAt: data.updated_at };
};

export const createFamily = async (state: SharedState) => {
  if (!supabase) throw new Error('Supabase is not configured.');
  await ensureAnonymousSession();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const inviteCode = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  const { data, error } = await supabase.rpc('create_lime_family', {
    p_invite_code: inviteCode,
    p_state: state,
  });
  if (error) throw error;
  if (typeof data !== 'string') throw new Error('The server did not return a family ID.');
  const snapshot = await loadFamilyState(data);
  return { familyId: data, inviteCode, ...snapshot };
};

export const joinFamily = async (inviteCode: string) => {
  if (!supabase) throw new Error('Supabase is not configured.');
  await ensureAnonymousSession();
  const { data, error } = await supabase.rpc('join_lime_family', { p_invite_code: inviteCode });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : null;
  if (!isRecord(row) || typeof row.family_id !== 'string' || typeof row.updated_at !== 'string') {
    throw new Error('The server returned an invalid family response.');
  }
  const state = parseSharedState(row.state);
  if (!state) throw new Error('The saved family data is invalid.');
  return { familyId: row.family_id, state, updatedAt: row.updated_at };
};

export const saveFamilyState = async (familyId: string, state: SharedState, expectedUpdatedAt: string) => {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('lime_families')
    .update({ state, updated_at: new Date().toISOString() })
    .eq('id', familyId)
    .eq('updated_at', expectedUpdatedAt)
    .select('updated_at')
    .maybeSingle();
  if (error) throw error;
  if (!data || typeof data.updated_at !== 'string') {
    throw new Error('Family data changed on another device. Resolve the sync conflict before continuing.');
  }
  return data.updated_at;
};

export const subscribeToFamily = (
  familyId: string,
  onState: (snapshot: FamilySnapshot) => void,
  onStatus: (status: string) => void,
): RealtimeChannel => {
  if (!supabase) throw new Error('Supabase is not configured.');
  return supabase
    .channel(`lime-family-${familyId}`)
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'lime_families', filter: `id=eq.${familyId}` },
      payload => {
        if (!isRecord(payload.new)) {
          onStatus('Invalid update received');
          return;
        }
        const state = parseSharedState(payload.new.state);
        if (!state || typeof payload.new.updated_at !== 'string') {
          onStatus('Invalid update received');
          return;
        }
        onState({ state, updatedAt: payload.new.updated_at });
      },
    )
    .subscribe(status => {
      onStatus(status === 'SUBSCRIBED' ? 'Connected' : status.replaceAll('_', ' ').toLowerCase());
    });
};

export const leaveFamily = async (familyId: string) => {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.rpc('leave_lime_family', { p_family_id: familyId });
  if (error) throw error;
};

