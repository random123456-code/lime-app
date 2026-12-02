import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { ArrowRight, Bell, Camera, Check, Clock3, Gift, List, Moon, Plus, Play, Settings, ShoppingBag, Star, Sun, Timer, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { checkDeviceNotificationPermission, requestDeviceNotificationPermission, showDeviceNotification } from '@/lib/device-notifications';
import { parseBackup, serializeBackup } from '@/lib/lime-backup';
import { LIME_FIXED_RATE, migrateLegacyLongTermTaskRate, type DeviceState, type Task, type Theme, type Wish } from '@/lib/lime-shared';
import { fetchCurrencyRates, readCurrencyRateCache, saveCurrencyRateCache, type CurrencyRates } from '@/lib/currency-rates';
import { currencies, currencyName, euroAmount, formatMoney, languageNames, languages, localeFor, translate, type Currency, type Language } from '@/lib/lime-i18n';
import {
  createFamily as createCloudFamily,
  ensureAnonymousSession,
  type FamilySnapshot,
  joinFamily as joinCloudFamily,
  leaveFamily,
  loadFamilyState,
  mergeSharedState,
  saveFamilyState,
  sharedState,
  subscribeToFamily,
  supabase,
  syncConfigured,
} from '@/lib/supabase-sync';
import limeCSS from '../styles/lime.css?raw';

export type State = DeviceState;
const KEY = 'questapp-v2';
const FAMILY_KEY = 'questapp-family-v1';
const INVITE_KEY = 'questapp-invite-v1';
const themes: Theme[] = ['lime', 'strawberry', 'blueberry', 'lemon', 'orange', 'grape'];
const themeLabels: Record<Theme, string> = {
  lime: 'Lime',
  strawberry: 'Strawberry',
  blueberry: 'Blueberry',
  lemon: 'Lemon',
  orange: 'Orange',
  grape: 'Grape',
};
type TutorialVisual = 'user-quests' | 'user-timer' | 'user-wishes' | 'provider-quests' | 'provider-tasks' | 'provider-alerts';
const tutorialVisuals: Record<TutorialVisual, { icons: [LucideIcon, LucideIcon, LucideIcon]; labels: [string, string, string] }> = {
  'user-quests': { icons: [List, Camera, Check], labels: ['Quests', 'Submit', 'Claim'] },
  'user-timer': { icons: [Timer, Play, Check], labels: ['Long term', 'Start', 'Stop'] },
  'user-wishes': { icons: [Gift, Plus, Star], labels: ['Wishlist', 'Add', 'Balance'] },
  'provider-quests': { icons: [List, Camera, Check], labels: ['New quest', 'photo waiting', 'Approve'] },
  'provider-tasks': { icons: [Timer, Clock3, Check], labels: ['Long term', 'per 10 minutes', 'Delete'] },
  'provider-alerts': { icons: [Bell, ShoppingBag, Settings], labels: ['Alerts', 'Purchases', 'Settings'] },
};
const tutorialSlides: Record<State['role'], { title: string; body: string; visual: TutorialVisual }[]> = {
  user: [
    { title: 'Complete quests', body: 'Choose a quest, take a photo, and send it to your provider. Once approved, claim your points.', visual: 'user-quests' },
    { title: 'Earn with long-term tasks', body: 'Start a task timer while you work. Stop it when you finish to earn points for your time.', visual: 'user-timer' },
    { title: 'Spend points on wishes', body: 'Add a wish with its price, then exchange your points for it when you have enough.', visual: 'user-wishes' },
  ],
  provider: [
    { title: 'Create quests', body: 'Set a task and price. Review submitted photos, then approve them or ask for another try.', visual: 'provider-quests' },
    { title: 'Set ongoing tasks', body: 'Add long-term tasks with a reward per 10 minutes. They stay until you remove them.', visual: 'provider-tasks' },
    { title: 'Track rewards', body: 'Check Alerts for purchases. Change language, currency, and themes in Settings.', visual: 'provider-alerts' },
  ],
};
const legacyThemes: Record<string, Theme> = {
  pink: 'strawberry',
  ocean: 'blueberry',
  mint: 'lime',
  sunny: 'lemon',
  lavender: 'grape',
  grapefruit: 'strawberry',
  'blood-orange': 'strawberry',
  yuzu: 'lemon',
  kiwi: 'lime',
};
export const defaultState = (): State => ({ role: 'user', tab: 0, rate: .25, balance: 0, tasks: [], wish: [], notes: [], unread: 0, theme: 'lime', language: 'en', currency: 'EUR', themeMode: 'light', tutorialCompleted: false });
export const fixedRate = LIME_FIXED_RATE;
export const restoreState = (saved: Partial<State>): State => {
  const savedRole = (saved as { role?: string }).role;
  const role = savedRole === 'parent' ? 'provider' : savedRole === 'kid' ? 'user' : undefined;
  const hasSavedRole = ['user', 'provider', 'parent', 'kid'].includes(String(savedRole));
  const savedTheme = saved.theme as string | undefined;
  const theme = savedTheme && themes.includes(savedTheme as Theme) ? savedTheme as Theme : legacyThemes[savedTheme ?? ''] ?? 'lime';
  return {
    ...defaultState(),
    ...saved,
    ...(role ? { role } : {}),
    theme,
    tutorialCompleted: typeof saved.tutorialCompleted === 'boolean' ? saved.tutorialCompleted : hasSavedRole,
    rate: fixedRate,
    tasks: (saved.tasks ?? []).map(migrateLegacyLongTermTaskRate),
    themeMode: saved.themeMode === 'dark' ? 'dark' : 'light',
    language: languages.includes(saved.language as Language) ? saved.language : 'en',
    currency: currencies.includes(saved.currency as Currency) ? saved.currency : 'EUR',
    userName: typeof saved.userName === 'string' && saved.userName.trim() ? saved.userName.trim().slice(0, 32) : undefined,
    providerName: typeof saved.providerName === 'string' && saved.providerName.trim() ? saved.providerName.trim().slice(0, 32) : undefined,
  };
};
const browserPreferences = (): Pick<State, 'language' | 'currency'> => {
  const parts = (typeof navigator === 'undefined' ? 'en-US' : navigator.language || 'en-US').split(/[-_]/);
  const language = languages.includes(parts[0] as Language) ? parts[0] as Language : 'en';
  return { language, currency: 'EUR' };
};
export const pointsCost = (price: number, rate: number) => Math.ceil(price / rate);
export const pointsToEur = (points: number, rate: number) => points * rate;
export const timerPoints = (milliseconds: number, pointsPerTenMinutes: number, accruedPoints = 0) => {
  const total = milliseconds / 600000 * pointsPerTenMinutes + accruedPoints;
  const points = Math.floor(total + 1e-9);
  return { points, accruedPoints: Math.max(0, total - points) };
};
const parseLocalizedAmount = (value: string) => Number(value.trim().replace(/\s/g, '').replace(',', '.'));
const hms = (seconds: number) => { const s = Math.max(0, Math.floor(seconds)); return [Math.floor(s / 3600), Math.floor(s % 3600 / 60), s % 60].map(n => String(n).padStart(2, '0')).join(':'); };
const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
const guess = (url: string) => { try { const part = new URL(url).pathname.split('/').filter(Boolean).map(decodeURIComponent).sort((a, b) => b.length - a.length)[0] ?? ''; const name = part.replace(/\.[a-z]{2,5}$/i, '').replace(/[-_+]+/g, ' ').trim(); return name.length > 2 && !/^\d+$/.test(name) ? name.slice(0, 60) : host(url); } catch { return ''; } };

export const Route = createFileRoute('/')({
  component: Lime,
});

function Lime() {
  const [s, setS] = useState<State>(defaultState);
  const [loaded, setLoaded] = useState(false);
  const [roleChosen, setRoleChosen] = useState(false);
  const [setupStep, setSetupStep] = useState<'preferences' | 'role'>('preferences');
  const [setupUsername, setSetupUsername] = useState('');
  const [tutorialStep, setTutorialStep] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const [prod, setProd] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const [wdraft, setWdraft] = useState('');
  const [settings, setSettings] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [restorePending, setRestorePending] = useState<State | null>(null);
  const [message, setMessage] = useState('');
  const [now, setNow] = useState(0);
  const [notification, setNotification] = useState<string>('unsupported');
  const [currencyRates, setCurrencyRates] = useState<Partial<CurrencyRates>>(() => readCurrencyRateCache()?.rates ?? { EUR: 1 });
  const [currencyRateDate, setCurrencyRateDate] = useState(() => readCurrencyRateCache()?.date ?? '');
  const [currencyRateStatus, setCurrencyRateStatus] = useState<'loading' | 'live' | 'cached' | 'error'>(() => readCurrencyRateCache() ? 'cached' : 'loading');
  const [ratesBusy, setRatesBusy] = useState(false);
  const [syncFamilyId, setSyncFamilyId] = useState<string | null>(null);
  const [syncCode, setSyncCode] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [confirmJoin, setConfirmJoin] = useState(false);
  const [syncStatus, setSyncStatus] = useState(syncConfigured ? 'Not connected' : 'Not configured');
  const [syncError, setSyncError] = useState('');
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncReady, setSyncReady] = useState(false);
  const [syncConflict, setSyncConflict] = useState<FamilySnapshot | null>(null);
  const gear = useRef<HTMLButtonElement>(null);
  const settingsPage = useRef<HTMLElement>(null);
  const tn = useRef<HTMLInputElement>(null), tp = useRef<HTMLInputElement>(null);
  const wl = useRef<HTMLInputElement>(null), wn = useRef<HTMLInputElement>(null), wp = useRef<HTMLInputElement>(null);
  const backupFile = useRef<HTMLInputElement>(null);
  const syncChannel = useRef<ReturnType<typeof subscribeToFamily> | null>(null);
  const skipSyncWrite = useRef(false);
  const lastUploaded = useRef<string | null>(null);
  const syncVersion = useRef<string | null>(null);
  const syncConflictRef = useRef<FamilySnapshot | null>(null);
  const writeQueue = useRef<Promise<void>>(Promise.resolve());
  const timerNeedsResumeNotice = useRef(false);
  const notificationId = useRef(0);
  const stateRef = useRef(s);
  stateRef.current = s;
  const language = s.language ?? 'en';
  const languageRef = useRef(language);
  languageRef.current = language;
  const currency = s.currency ?? 'EUR';
  const themeMode = s.themeMode ?? 'light';
  const t = (key: string, values: Record<string, string | number> = {}) => translate(language, key, values);
  const money = (euros: number) => formatMoney(euros, currency, currencyRates, language);
  const formatPoints = (points: number) => new Intl.NumberFormat(localeFor[language], { maximumFractionDigits: 2 }).format(points);
  useEffect(() => {
    const root = document.documentElement;
    const previousMode = root.dataset.mode;
    root.dataset.mode = themeMode;
    return () => {
      if (previousMode === undefined) delete root.dataset.mode;
      else root.dataset.mode = previousMode;
    };
  }, [themeMode]);
  const refreshCurrencyRates = async () => {
    setRatesBusy(true);
    setCurrencyRateStatus('loading');
    try {
      const latest = await fetchCurrencyRates();
      setCurrencyRates(latest.rates);
      setCurrencyRateDate(latest.date);
      setCurrencyRateStatus('live');
      saveCurrencyRateCache(latest);
    } catch {
      const cached = readCurrencyRateCache();
      if (cached) {
        setCurrencyRates(cached.rates);
        setCurrencyRateDate(cached.date);
        setCurrencyRateStatus('cached');
      } else {
        setCurrencyRates({ EUR: 1 });
        setCurrencyRateStatus('error');
      }
    } finally {
      setRatesBusy(false);
    }
  };
  const reportSyncConflict = (snapshot: FamilySnapshot) => {
    syncConflictRef.current = snapshot;
    setSyncConflict(snapshot);
    setSyncReady(false);
    setSyncStatus('Sync conflict');
    setSyncError('Both devices changed family data. Choose which version to keep.');
  };
  const receiveFamilySnapshot = (snapshot: FamilySnapshot) => {
    const serialized = JSON.stringify(snapshot.state);
    const current = stateRef.current;
    const localSerialized = JSON.stringify(sharedState(current));
    if (localSerialized !== lastUploaded.current && localSerialized !== serialized) {
      reportSyncConflict(snapshot);
      return;
    }
    syncVersion.current = snapshot.updatedAt;
    lastUploaded.current = serialized;
    if (localSerialized === serialized) return;
    const notifications: { title: string; message: string; name: string }[] = [];
    if (current.role === 'user') {
      for (const task of snapshot.state.tasks) {
        if (task.kind === 'q' && !current.tasks.some(existing => existing.id === task.id)) {
          notifications.push({ title: 'New quest', message: 'A new quest was added: {name}', name: task.name });
        }
      }
    } else {
      for (const task of snapshot.state.tasks) {
        const previous = current.tasks.find(existing => existing.id === task.id);
        if (task.st === 'sent' && previous?.st !== 'sent') {
          notifications.push({ title: 'Approval needed', message: 'Quest submitted for approval: {name}', name: task.name });
        }
      }
      for (const wish of snapshot.state.wish) {
        const previous = current.wish.find(existing => existing.id === wish.id);
        if (wish.bought && previous?.bought !== true) {
          notifications.push({ title: 'Purchase request', message: 'Purchase requested: {name}', name: wish.name });
        }
      }
    }
    for (const notification of notifications) {
      const body = translate(languageRef.current, notification.message, { name: notification.name });
      setMessage(body);
      notificationId.current = notificationId.current % 2147483646 + 1;
      void showDeviceNotification(notificationId.current, translate(languageRef.current, notification.title), body).catch(error => {
        console.error('Could not display a device notification.', error);
        setMessage(translate(languageRef.current, 'Could not show a device notification. The alert is still in Lime.'));
      });
    }
    skipSyncWrite.current = true;
    setS(current => mergeSharedState(current, snapshot.state));
  };
  const receiveFamilyStatus = (status: string) => {
    if (!(syncConflictRef.current && status === 'Connected')) setSyncStatus(status);
    if (status.includes('error') || status.includes('timed out')) {
      setSyncError('Check your connection and Supabase setup.');
    }
  };
  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const saved = JSON.parse(raw) as Partial<State>;
        if (Array.isArray(saved.tasks) && Array.isArray(saved.wish) && Array.isArray(saved.notes)) {
          const restored = restoreState(saved);
          setS(restored);
          setRoleChosen(['user', 'provider', 'parent', 'kid'].includes(String(saved.role)));
          timerNeedsResumeNotice.current = restored.tasks.some(task => task.st === 'run');
        }
      } else setS({ ...defaultState(), ...browserPreferences() });
    } catch {
      setS({ ...defaultState(), ...browserPreferences() });
    }
    setNow(Date.now()); setLoaded(true);
    void checkDeviceNotificationPermission().then(setNotification).catch(error => {
      console.error('Could not check device notification permission.', error);
      setNotification('unsupported');
    });
  }, []);
  useEffect(() => { if (loaded && roleChosen) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { setMessage(t('Device storage is full. Changes may not be saved.')); } } }, [s, loaded, roleChosen]);
  useEffect(() => {
    if (!loaded || !roleChosen) return;
    const savedFamilyId = localStorage.getItem(FAMILY_KEY);
    setSyncCode(localStorage.getItem(INVITE_KEY) ?? '');
    if (!syncConfigured) {
      if (savedFamilyId) setSyncFamilyId(savedFamilyId);
      setSyncReady(true);
      setSyncStatus(savedFamilyId ? 'Supabase setup required to reconnect' : 'Not configured');
      return;
    }
    if (!savedFamilyId) { setSyncReady(true); return; }
    setSyncFamilyId(savedFamilyId);
    let cancelled = false;
    setSyncStatus('Connecting');
    void (async () => {
      try {
        await ensureAnonymousSession();
        const remote = await loadFamilyState(savedFamilyId);
        if (cancelled) return;
        const remoteSerialized = JSON.stringify(remote.state);
        const localSerialized = JSON.stringify(sharedState(stateRef.current));
        lastUploaded.current = remoteSerialized;
        syncVersion.current = remote.updatedAt;
        const hasLocalChanges = localSerialized !== remoteSerialized;
        if (hasLocalChanges) {
          reportSyncConflict(remote);
        } else {
          skipSyncWrite.current = true;
          setS(current => mergeSharedState(current, remote.state));
        }
        syncChannel.current = subscribeToFamily(savedFamilyId, receiveFamilySnapshot, receiveFamilyStatus);
        if (hasLocalChanges) {
          setSyncStatus('Sync conflict');
        } else {
          setSyncStatus('Connected');
          setSyncReady(true);
        }
      } catch (error) {
        if (cancelled) return;
        setSyncStatus('Sync unavailable');
        setSyncError(error instanceof Error ? error.message : 'Could not load family data.');
      }
    })();
    return () => {
      cancelled = true;
      if (syncChannel.current && supabase) {
        void supabase.removeChannel(syncChannel.current);
        syncChannel.current = null;
      }
    };
  }, [loaded, roleChosen]);
  useEffect(() => {
    if (loaded && roleChosen && timerNeedsResumeNotice.current) {
      timerNeedsResumeNotice.current = false;
      setMessage(t('A timer kept running while Lime was closed.'));
    }
  }, [loaded, roleChosen]);
  useEffect(() => {
    if (!loaded || !syncReady || !syncFamilyId || !supabase || skipSyncWrite.current) {
      if (skipSyncWrite.current) skipSyncWrite.current = false;
      return;
    }
    const familyId = syncFamilyId;
    const snapshot = sharedState(s);
    const serialized = JSON.stringify(snapshot);
    if (serialized === lastUploaded.current) return;
    const timeout = window.setTimeout(() => {
      writeQueue.current = writeQueue.current.then(async () => {
        if (syncConflictRef.current || serialized === lastUploaded.current) return;
        const version = syncVersion.current;
        if (!version) throw new Error('Reconnect before syncing family changes.');
        setSyncStatus('Syncing');
        syncVersion.current = await saveFamilyState(familyId, snapshot, version);
        lastUploaded.current = serialized;
        setSyncStatus('Connected');
        setSyncError('');
      }).catch(async error => {
        if (error instanceof Error && error.message.includes('changed on another device')) {
          try {
            reportSyncConflict(await loadFamilyState(familyId));
          } catch (loadError) {
            setSyncStatus('Sync unavailable');
            setSyncError(loadError instanceof Error ? loadError.message : 'Could not load the latest family data.');
          }
        } else {
          setSyncStatus('Sync unavailable');
          setSyncError(error instanceof Error ? error.message : 'Could not save family data.');
          setMessage(t('Saved on this device, but could not sync.'));
        }
      });
    }, 350);
    return () => clearTimeout(timeout);
  }, [s, loaded, roleChosen, syncReady, syncFamilyId]);
  useEffect(() => { if (!s.tasks.some(t => t.st === 'run')) return; const interval = window.setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(interval); }, [s.tasks]);
  useEffect(() => { if (!message) return; const timeout = window.setTimeout(() => setMessage(''), 2600); return () => clearTimeout(timeout); }, [message]);
  useEffect(() => { document.documentElement.lang = localeFor[language]; }, [language]);
  useEffect(() => { void refreshCurrencyRates(); }, []);
  useEffect(() => {
    if (settings) settingsPage.current?.focus();
    else gear.current?.focus();
  }, [settings]);
  const updateTask = (id: number, patch: Partial<Task>) => setS(prev => ({ ...prev, tasks: prev.tasks.map(t => t.id === id ? { ...t, ...patch } : t) }));
  const tab = (index: number) => { setS(prev => ({ ...prev, tab: index, unread: prev.role === 'provider' && index === 2 ? 0 : prev.unread })); setOpen(null); setProd(null); setDraft(''); setWdraft(''); setSettings(false); };
  const addTask = () => {
    const name = tn.current?.value.trim() ?? '', price = parseLocalizedAmount(tp.current?.value ?? ''), rate = currencyRates[currency];
    if (!name || !(price > 0)) { setMessage(t('Enter a task and a price')); return; }
    if (!rate) { setMessage(t('Currency rates unavailable. Connect to the internet to refresh them.')); return; }
    const kind = s.tab === 0 ? 'q' : 't', pts = pointsCost(euroAmount(price, currency, currencyRates), s.rate);
    setS(prev => ({ ...prev, tasks: [...prev.tasks, { id: Date.now(), name, pts, kind, st: kind === 'q' ? 'open' : 'idle', start: 0, rateUnit: kind === 't' ? 'per-10-minutes' : undefined }] }));
    if (tn.current) tn.current.value = ''; if (tp.current) tp.current.value = '';
  };
  const addWish = () => {
    const link = wl.current?.value.trim() ?? ''; let name = wn.current?.value.trim() ?? ''; const price = parseLocalizedAmount(wp.current?.value ?? ''), rate = currencyRates[currency]; let url = '';
    if (link) { try { const u = new URL(/^https?:\/\//i.test(link) ? link : 'https://' + link); if (!/^https?:$/.test(u.protocol)) throw new Error(); url = u.href; } catch { setMessage(t('That link doesn’t look right')); return; } }
    if (!name && url) name = guess(url);
    if (!name || !(price > 0)) { setMessage(t('Add a link or name, and the price')); return; }
    if (!rate) { setMessage(t('Currency rates unavailable. Connect to the internet to refresh them.')); return; }
    setS(prev => ({ ...prev, wish: [...prev.wish, { id: Date.now(), name, url, img: wdraft, eur: euroAmount(price, currency, currencyRates), bought: false }] })); setWdraft('');
    for (const ref of [wl, wn, wp]) if (ref.current) ref.current.value = '';
  };
  const photo = async (event: ChangeEvent<HTMLInputElement>, wishlist: boolean) => {
    const file = event.target.files?.[0]; if (!file) return;
    try {
      const data = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onerror = reject; reader.onload = () => { if (typeof reader.result === 'string') resolve(reader.result); else reject(new Error()); }; reader.readAsDataURL(file); });
      const image = new Image(); image.src = data; await image.decode(); const canvas = document.createElement('canvas'); const scale = Math.min(1, 360 / image.width); canvas.width = image.width * scale; canvas.height = image.height * scale; const ctx = canvas.getContext('2d'); if (!ctx) return; ctx.drawImage(image, 0, 0, canvas.width, canvas.height); const resized = canvas.toDataURL('image/jpeg', .6); if (wishlist) setWdraft(resized); else setDraft(resized);
    } catch { setMessage(t('Could not open this photo. Try another image.')); }
  };
  const exportBackup = () => {
    const blob = new Blob([serializeBackup(s)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `lime-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMessage(t('Backup downloaded'));
  };
  const importBackupFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      setRestorePending({ ...restoreState(parseBackup(await file.text())), role: stateRef.current.role });
    } catch (error) {
      setMessage(t(error instanceof Error ? error.message : 'Could not read that backup.'));
    }
  };
  const restoreBackup = () => {
    if (!restorePending) return;
    setS(current => ({ ...restorePending, role: current.role }));
    setRestorePending(null);
    setMessage(t('Backup restored'));
  };
  const chooseRole = (role: State['role']) => {
    const username = setupUsername.trim();
    if (!username) {
      setSetupStep('preferences');
      setMessage(t('Enter your username'));
      return;
    }
    setTutorialStep(0);
    setS(current => ({
      ...current,
      role,
      tab: 0,
      ...(role === 'user' ? { userName: username } : { providerName: username }),
    }));
    setRoleChosen(true);
  };
  const finishTutorial = () => setS(current => ({ ...current, tutorialCompleted: true }));
  const buy = (wish: Wish) => {
    const cost = pointsCost(wish.eur, s.rate); if (wish.bought || s.balance < cost) return;
    const price = money(wish.eur);
    const note = s.userName
      ? t('{username} bought “{name}” for {price}', { username: s.userName, name: wish.name, price })
      : t('Your user bought “{name}” for {price}', { name: wish.name, price });
    setS(prev => ({ ...prev, balance: prev.balance - cost, wish: prev.wish.map(w => w.id === wish.id ? { ...w, bought: true } : w), notes: [...prev.notes, { t: note, d: new Date().toLocaleString(localeFor[language]) }], unread: prev.unread + 1 })); setProd(null); setMessage(t('Purchase request saved.'));
  };
  const watchFamily = (familyId: string) => {
    if (syncChannel.current && supabase) void supabase.removeChannel(syncChannel.current);
    syncChannel.current = subscribeToFamily(familyId, receiveFamilySnapshot, receiveFamilyStatus);
  };
  const saveFamilyLocally = (familyId: string, inviteCode: string, snapshot: FamilySnapshot) => {
    setSyncFamilyId(familyId);
    setSyncCode(inviteCode);
    try {
      localStorage.setItem(FAMILY_KEY, familyId);
      localStorage.setItem(INVITE_KEY, inviteCode);
    } catch {
      setSyncError('The family is connected, but this browser could not save its connection.');
    }
    lastUploaded.current = JSON.stringify(snapshot.state);
    syncVersion.current = snapshot.updatedAt;
    syncConflictRef.current = null;
    setSyncConflict(null);
    setSyncReady(true);
    watchFamily(familyId);
  };
  const createSharedFamily = async () => {
    if (!syncConfigured) { setSyncError('Add the Supabase settings described in README.md first.'); return; }
    setSyncBusy(true);
    setSyncError('');
    try {
      const state = sharedState(stateRef.current);
      const result = await createCloudFamily(state);
      saveFamilyLocally(result.familyId, result.inviteCode, { state, updatedAt: result.updatedAt });
      setSyncStatus('Connected');
      setMessage(t('Family created. Share the code with your other device.'));
    } catch (error) {
      setSyncStatus('Sync unavailable');
      setSyncError(error instanceof Error ? error.message : 'Could not create a family.');
    } finally {
      setSyncBusy(false);
    }
  };
  const joinSharedFamily = async () => {
    const code = joinCode.trim().replace(/[\s-]/g, '').toLowerCase();
    if (!/^[0-9a-f]{32}$/.test(code)) { setSyncError('Enter the complete 32-character family code.'); return; }
    setSyncBusy(true);
    setSyncError('');
    try {
      const result = await joinCloudFamily(code);
      setS(current => mergeSharedState(current, result.state));
      saveFamilyLocally(result.familyId, code, { state: result.state, updatedAt: result.updatedAt });
      setConfirmJoin(false);
      setJoinCode('');
      setSyncStatus('Connected');
      setMessage(t('This device is now connected to the family.'));
    } catch (error) {
      setSyncStatus('Sync unavailable');
      setSyncError(error instanceof Error ? error.message : 'Could not join that family.');
    } finally {
      setSyncBusy(false);
    }
  };
  const reconnectFamily = async () => {
    if (!syncFamilyId) return;
    setSyncBusy(true);
    setSyncError('');
    try {
      await ensureAnonymousSession();
      const remote = await loadFamilyState(syncFamilyId);
      const localSerialized = JSON.stringify(sharedState(stateRef.current));
      const remoteSerialized = JSON.stringify(remote.state);
      lastUploaded.current = remoteSerialized;
      syncVersion.current = remote.updatedAt;
      if (localSerialized !== remoteSerialized) {
        reportSyncConflict(remote);
      } else {
        skipSyncWrite.current = true;
        setS(current => mergeSharedState(current, remote.state));
        syncConflictRef.current = null;
        setSyncConflict(null);
        setSyncReady(true);
      }
      watchFamily(syncFamilyId);
      setSyncStatus(localSerialized !== remoteSerialized ? 'Sync conflict' : 'Connected');
    } catch (error) {
      setSyncStatus('Sync unavailable');
      setSyncError(error instanceof Error ? error.message : 'Could not reconnect.');
    } finally {
      setSyncBusy(false);
    }
  };
  const disconnectFamily = async () => {
    if (!syncFamilyId) return;
    setSyncBusy(true);
    try {
      await leaveFamily(syncFamilyId);
      if (syncChannel.current && supabase) await supabase.removeChannel(syncChannel.current);
      syncChannel.current = null;
      localStorage.removeItem(FAMILY_KEY);
      localStorage.removeItem(INVITE_KEY);
      setSyncFamilyId(null);
      setSyncCode('');
      setSyncReady(true);
      lastUploaded.current = null;
      syncVersion.current = null;
      syncConflictRef.current = null;
      setSyncConflict(null);
      setSyncStatus('Not connected');
      setSyncError('');
      setMessage(t('This device was disconnected.'));
    } catch (error) {
      setSyncError(error instanceof Error ? error.message : 'Could not disconnect this device.');
    } finally {
      setSyncBusy(false);
    }
  };
  const copyInviteCode = async () => {
    try {
      await navigator.clipboard.writeText(syncCode);
      setMessage(t('Family code copied'));
    } catch {
      setMessage(t('Select and copy the family code manually.'));
    }
  };
  const useRemoteFamilyData = () => {
    if (!syncConflict) return;
    syncVersion.current = syncConflict.updatedAt;
    lastUploaded.current = JSON.stringify(syncConflict.state);
    syncConflictRef.current = null;
    setSyncConflict(null);
    setSyncReady(true);
    skipSyncWrite.current = true;
    setS(current => mergeSharedState(current, syncConflict.state));
    setSyncStatus('Connected');
    setSyncError('');
  };
  const keepLocalFamilyData = async () => {
    if (!syncConflict || !syncFamilyId) return;
    const snapshot = sharedState(stateRef.current);
    setSyncBusy(true);
    setSyncError('');
    try {
      const updatedAt = await saveFamilyState(syncFamilyId, snapshot, syncConflict.updatedAt);
      syncVersion.current = updatedAt;
      lastUploaded.current = JSON.stringify(snapshot);
      syncConflictRef.current = null;
      setSyncConflict(null);
      setSyncReady(true);
      setSyncStatus('Connected');
      setSyncError('');
    } catch (error) {
      try {
        reportSyncConflict(await loadFamilyState(syncFamilyId));
      } catch (loadError) {
        setSyncStatus('Sync unavailable');
        setSyncError(loadError instanceof Error ? loadError.message : error instanceof Error ? error.message : 'Could not resolve the sync conflict.');
      }
    } finally {
      setSyncBusy(false);
    }
  };
  const isUser = s.role === 'user', names = isUser ? [t('Quests'), t('Long term'), t('Balance')] : [t('Quests'), t('Long term'), t('Alerts')];
  const ownDisplayName = isUser ? s.userName : s.providerName;
  const familyDisplayName = isUser ? s.providerName : s.userName;
  const currentTutorial = tutorialSlides[s.role][tutorialStep];
  const currentTutorialVisual = tutorialVisuals[currentTutorial.visual];
  const lastTutorialStep = tutorialStep === tutorialSlides[s.role].length - 1;
  const selected = s.wish.find(w => w.id === prod);
  const formattedRateDate = currencyRateDate
    ? new Intl.DateTimeFormat(localeFor[language], { dateStyle: 'medium' }).format(new Date(`${currencyRateDate}T12:00:00`))
    : '';
  return <><style>{limeCSS}</style><div id="app" data-theme={s.theme && themes.includes(s.theme) ? s.theme : 'lime'} data-mode={themeMode} data-tab={s.tab} aria-label="Lime">
    {loaded && !roleChosen && setupStep === 'preferences' && <main className="role-setup" aria-labelledby="role-title">
      <h1 id="role-title">{t('Welcome to Lime')}</h1>
      <p>{t('Enter your username, then choose your language and currency.')}</p>
      <label className="setup-field"><span>{t('Username')}</span><input value={setupUsername} onChange={event => setSetupUsername(event.target.value)} maxLength={32} autoComplete="nickname" autoCapitalize="words" aria-label={t('Username')} /></label>
      <span className="hint">{t('This display name is shared with your connected family.')}</span>
      <label className="setup-field"><span>{t('Language')}</span><select className="settings-select" aria-label={t('Language')} value={language} onChange={event => setS(prev => ({ ...prev, language: event.target.value as Language }))}>{languages.map(option => <option value={option} key={option}>{languageNames[option]}</option>)}</select></label>
      <label className="setup-field"><span>{t('Currency')}</span><select className="settings-select" aria-label={t('Currency')} value={currency} onChange={event => setS(prev => ({ ...prev, currency: event.target.value as Currency }))}>{currencies.map(option => <option value={option} key={option}>{option} — {currencyName(language, option)}</option>)}</select></label>
      <Button className="btn role-choice" onClick={() => {
        const username = setupUsername.trim();
        if (!username) {
          setMessage(t('Enter your username'));
          return;
        }
        setSetupUsername(username);
        setSetupStep('role');
      }}>{t('Next')}</Button>
    </main>}
    {loaded && !roleChosen && setupStep === 'role' && <main className="role-setup" aria-labelledby="role-title">
      <h1 id="role-title">{t('Choose your role')}</h1>
      <p>{t('Choose how this device will use Lime.')}</p>
      <p className="hint">{t('Language')}: {languageNames[language]} · {t('Currency')}: {currency}</p>
      <p className="hint">{t('You can only have one role on this device.')}</p>
      <Button className="btn no role-choice" onClick={() => setSetupStep('preferences')}>{t('Back')}</Button>
      <Button className="btn role-choice" onClick={() => chooseRole('user')}>{t('Continue as user')}</Button>
      <Button className="btn role-choice" onClick={() => chooseRole('provider')}>{t('Continue as provider')}</Button>
    </main>}
    {loaded && roleChosen && !s.tutorialCompleted && !settings && <main className="tutorial" aria-label={t('Your Lime guide')}>
      <div className="tutorial-heading">
        <h1>{t('Your Lime guide')}</h1>
        <span className="hint" role="status">{t('Step {current} of {total}', { current: tutorialStep + 1, total: tutorialSlides[s.role].length })}</span>
      </div>
      <article className="card tutorial-card" key={`${s.role}-${tutorialStep}`} aria-labelledby="tutorial-step-title" aria-live="polite">
        <span className="tutorial-step-number" aria-hidden="true">{tutorialStep + 1}</span>
        <div className="tutorial-visual" aria-hidden="true">{currentTutorialVisual.icons.map((Icon, index) => <div className="tutorial-visual-node" key={index}>
          <span className="tutorial-visual-icon" data-step={index}><Icon size={24} strokeWidth={2.2} /></span>
          <span className="tutorial-visual-label">{t(currentTutorialVisual.labels[index])}</span>
          {index < 2 && <ArrowRight className="tutorial-visual-arrow" size={18} />}
        </div>)}</div>
        <h2 id="tutorial-step-title">{t(currentTutorial.title)}</h2>
        <p>{t(currentTutorial.body)}</p>
      </article>
      <div className="tutorial-actions">
        <Button className="btn no tutorial-skip" onClick={finishTutorial}>{t('Skip tutorial')}</Button>
        <div className="frm">
          <Button className="btn no" disabled={tutorialStep === 0} onClick={() => setTutorialStep(step => step - 1)}>{t('Previous')}</Button>
          <Button className="btn" onClick={() => lastTutorialStep ? finishTutorial() : setTutorialStep(step => step + 1)}>{t(lastTutorialStep ? 'Start using Lime' : 'Next')}</Button>
        </div>
      </div>
    </main>}
    {loaded && roleChosen && s.tutorialCompleted && !settings && <>
    <div className="top"><div className="top-brand"><img className="top-logo" src={`${import.meta.env.BASE_URL}icons/lime-mark.png`} alt="Lime logo" /><div className="top-brand-label">
      <span>{t(isUser ? 'User view' : 'Provider view')}</span>
      {ownDisplayName && <span className="hint">{t('Name: {name}', { name: ownDisplayName })}</span>}
      {familyDisplayName && <span className="hint">{t(isUser ? 'Provider: {name}' : 'User: {name}', { name: familyDisplayName })}</span>}
    </div></div>{isUser && <div className="top-right"><Button className="chip" aria-label={t('Balance: {balance} points', { balance: s.balance })} onClick={() => tab(2)}>{s.balance}✱</Button></div>}</div>
    <div className="tabs" role="tablist" aria-label={t('Views')}>{names.map((name, i) => <Button variant="ghost" key={name} className={`tab${s.tab === i ? ' on' : ''}`} role="tab" aria-selected={s.tab === i} onClick={() => tab(i)}>{name}{!isUser && i === 2 && s.unread > 0 && <span className="badge">{s.unread}</span>}</Button>)}</div>
    <main key={`${s.role}-${s.tab}`}>
      {isUser && s.tab === 0 && <>
        {!s.tasks.some(task => task.kind === 'q' && task.st !== 'done') && <div className="empty">{t('No quests yet. Your provider adds them in the provider view.')}</div>}
        {s.tasks.filter(task => task.kind === 'q' && task.st !== 'done').map(task => task.st === 'ok'
          ? <Button key={task.id} className="claim" onClick={() => { setS(prev => ({ ...prev, balance: prev.balance + task.pts, tasks: prev.tasks.map(item => item.id === task.id ? { ...item, st: 'done' } : item) })); setMessage(`+${task.pts}✱`); }}><span>{t('Claim')}</span><span>{task.pts}✱</span></Button>
          : task.st === 'sent'
            ? <div key={task.id} className="card waiting"><div className="row"><span className="name">{task.name}</span><span className="pts">{task.pts}✱</span></div><span className="hint">{t('Waiting for a provider to check your photo…')}</span></div>
            : open === task.id
              ? <div key={task.id} className="card"><div className="row"><span className="name">{task.name}</span><span className="pts">{task.pts}✱</span></div><label className="photo">{draft ? <img src={draft} alt={t('Your photo')} /> : t('Take photo')}<input type="file" aria-label={t('Quest photo')} accept="image/*" capture="environment" onChange={event => void photo(event, false)} /></label><Button className="btn" disabled={!draft} onClick={() => { setS(prev => ({ ...prev, tasks: prev.tasks.map(item => item.id === task.id ? { ...item, st: 'sent', photo: draft } : item), unread: prev.unread + 1 })); setOpen(null); setDraft(''); setMessage(t('Sent to your provider')); }}>{t('Submit')}</Button></div>
              : <Button variant="ghost" key={task.id} className="card tap" onClick={() => { setOpen(task.id); setDraft(''); }}><span className="row"><span className="name">{task.name}</span><span className="pts">{task.pts}✱</span></span></Button>)}
      </>}
      {isUser && s.tab === 1 && <>
        {!s.tasks.some(task => task.kind === 't') && <div className="empty">{t('No long-term tasks yet. Your provider adds them in the provider view.')}</div>}
        {s.tasks.filter(task => task.kind === 't').map(task => <div className="card" key={task.id}>
          <span className="name">{task.name}</span><span className="pts">{formatPoints(task.pts)}✱ {t('per 10 minutes')}</span>
          <span className="hint">{t(task.st === 'run' ? 'timer running' : 'start timer')}</span><span className="timer">{hms(task.st === 'run' ? (now - task.start) / 1000 : 0)}</span>
          <Button className={`btn${task.st === 'run' ? ' no' : ''}`} onClick={() => {
            if (task.st === 'run') {
              const { points, accruedPoints } = timerPoints(Date.now() - task.start, task.pts, task.accruedPoints);
              setS(prev => ({ ...prev, balance: prev.balance + points, tasks: prev.tasks.map(item => item.id === task.id ? { ...item, st: 'idle', accruedPoints } : item) }));
              setMessage(`+${points}✱${t(' earned')}`);
            } else {
              const time = Date.now(); setNow(time); updateTask(task.id, { st: 'run', start: time });
            }
          }}>{t(task.st === 'run' ? 'Stop' : 'Start')}</Button>
        </div>)}
      </>}
      {isUser && s.tab === 2 && (selected
        ? <>
          <Button className="btn no" onClick={() => setProd(null)}>{t('Back')}</Button>
          <div className="card"><div className="row"><span className="name">{selected.name}</span><span className="pts">{pointsCost(selected.eur, s.rate)}✱</span></div>
            <div className={`pic${selected.img ? ' has-image' : ''}`}>{selected.img ? <img src={selected.img} alt={selected.name} /> : selected.name}</div>
            {selected.url && <a className="hint" href={selected.url} target="_blank" rel="noopener noreferrer">{t('Open product page ({host})', { host: host(selected.url) })}</a>}
            <span className="hint">{selected.bought ? t('already bought') : s.balance < pointsCost(selected.eur, s.rate) ? t('you need {points}✱ more', { points: pointsCost(selected.eur, s.rate) - s.balance }) : t('ready to trade')}</span>
            <Button className="btn" disabled={selected.bought || s.balance < pointsCost(selected.eur, s.rate)} onClick={() => buy(selected)}>{t('Trade ✱ for Product')}</Button>
          </div>
        </>
        : <>
          <div className="bal"><div><span className="big">{s.balance}✱</span></div></div><h2>{t('Wishlist')}</h2>
          <div className="frm wishlist-form">
            <input ref={wl} type="text" className="product-link" placeholder={t('Paste product link')} aria-label={t('Paste product link')} />
            <label className="photo wishlist-photo">{wdraft ? <img src={wdraft} alt={t('Product picture')} /> : t('Add picture')}<input type="file" aria-label={t('Product picture')} accept="image/*" onChange={event => void photo(event, true)} /></label>
            <input ref={wn} type="text" placeholder={t('Name (optional)')} aria-label={t('Name (optional)')} />
            <input ref={wp} type="number" className="product-price" min="0" step="0.01" placeholder={t('Price {currency}', { currency })} aria-label={t('Price {currency}', { currency })} />
            <Button className="btn" onClick={addWish}>{t('Add')}</Button>
          </div>
          {!s.wish.length && <div className="empty">{t('Add something you want. Its price turns into ✱ automatically.')}</div>}
          <div className="grid">{s.wish.map(wish => <Button variant="ghost" className={`card prod${wish.bought ? ' done' : ''}`} key={wish.id} onClick={() => setProd(wish.id)}>{wish.img && <img src={wish.img} alt="" />}<span>{wish.name}</span><span className="pts">{wish.bought ? t('bought ✓') : `${pointsCost(wish.eur, s.rate)}✱`}</span></Button>)}</div>
        </>)}
      {!isUser && s.tab < 2 && <>
        <div className="card" key={s.tab}><span className="name">{t(s.tab === 0 ? 'New quest' : 'New long-term task')}</span>
          <div className="frm task-form"><input ref={tn} type="text" placeholder={t(s.tab === 0 ? 'e.g. Make your bed' : 'e.g. Study')} aria-label={t('Task')} />
            <input ref={tp} className="task-points" type="number" min="0" step="0.01" placeholder={t(s.tab === 0 ? 'Price {currency}' : 'Price {currency} / 10 min', { currency })} aria-label={t(s.tab === 0 ? 'Price {currency}' : 'Price {currency} / 10 min', { currency })} /></div>
          <Button className="btn" onClick={addTask}>{t('Add task')}</Button>
        </div>
        {s.tasks.filter(task => task.kind === (s.tab === 0 ? 'q' : 't')).map(task => <div className="card" key={task.id}>
          <div className="row"><span className="name">{task.name}</span><span className="pts">{money(pointsToEur(task.pts, s.rate))}{task.kind === 't' ? ` / ${t('per 10 minutes')}` : ''}</span></div>
          <span className="hint">{t(task.st === 'sent' ? 'photo waiting' : task.st === 'ok' ? 'approved, user can claim' : task.st === 'done' ? 'done' : task.st === 'run' ? 'timer running' : 'open')}</span>
          {task.st === 'sent' && <><img className="submitted-photo" src={task.photo} alt={t('Submitted photo')} /><div className="frm"><Button className="btn" onClick={() => updateTask(task.id, { st: 'ok' })}>{t('Approve')}</Button><Button className="btn no" onClick={() => updateTask(task.id, { st: 'open' })}>{t('Try again')}</Button></div></>}
          {task.st === 'done' && task.kind === 'q' && <Button className="btn no" onClick={() => updateTask(task.id, { st: 'open' })}>{t('Repeat quest')}</Button>}
          <Button className="btn no" onClick={() => setS(prev => ({ ...prev, tasks: prev.tasks.filter(item => item.id !== task.id) }))}>{t('Delete')}</Button>
        </div>)}
      </>}
      {!isUser && s.tab === 2 && <>
        <div className="card"><span className="name">{t('Exchange rate')}</span><span className="pts">{t('1 point = {money}', { money: money(fixedRate) })}</span><span className="hint">{t('User balance: {money}', { money: money(pointsToEur(s.balance, s.rate)) })}</span></div>
        <h2>{t('Purchases')}</h2>{!s.notes.length && <div className="empty">{t('No purchases yet. You’ll be notified here.')}</div>}
        {s.notes.slice().reverse().map((note, i) => <div className="card" key={i}><span>{note.t}</span><span className="hint">{note.d}</span></div>)}
      </>}
    </main>
    <Button ref={gear} className="gear" variant="ghost" aria-label={t('Settings')} title={t('Settings')} onClick={() => { setSettings(true); setConfirm(false); }}><Settings size={28} /></Button>
    </>}
    {loaded && roleChosen && settings && <section className="settings-page" ref={settingsPage} tabIndex={-1} aria-label={t('Settings')}>
      <header className="settings-header"><Button className="btn no" onClick={() => setSettings(false)}>{t('Back')}</Button><h1 className="name">{t('Settings')}</h1></header>
      <section className="settings-group" aria-labelledby="settings-preferences">
        <h2 id="settings-preferences">{t('Preferences')}</h2>
        <div className="settings-grid">
          <div className="card"><span className="name">{t('Language')}</span><select className="settings-select" aria-label={t('Language')} value={language} onChange={event => setS(prev => ({ ...prev, language: event.target.value as Language }))}>{languages.map(option => <option value={option} key={option}>{languageNames[option]}</option>)}</select></div>
          <div className="card">
            <span className="name">{t('Currency')}</span>
            <select className="settings-select" aria-label={t('Currency')} value={currency} onChange={event => setS(prev => ({ ...prev, currency: event.target.value as Currency }))}>
              {currencies.map(option => <option value={option} key={option}>{option} — {currencyName(language, option)}</option>)}
            </select>
            <span className="hint">{t('Amounts are stored in euros and converted using the latest available exchange rate.')}</span>
            <span className="hint" role="status">{currencyRateStatus === 'loading' ? t('Loading exchange rates…') : currencyRateStatus === 'error' ? t('Could not load exchange rates. Euro remains available.') : currencyRateStatus === 'cached' ? t('Using saved exchange rates from {date}.', { date: formattedRateDate }) : t('Rates updated {date}', { date: formattedRateDate })}</span>
            <Button className="btn no" disabled={ratesBusy} onClick={() => void refreshCurrencyRates()}>{ratesBusy ? t('Loading exchange rates…') : t('Refresh rates')}</Button>
          </div>
          <div className="card settings-theme">
            <span className="name">{t('Theme')}</span>
            <div className="mode-options" role="group" aria-label={t('Theme')}>
              <Button className="btn no mode-button" aria-pressed={themeMode === 'light'} onClick={() => setS(prev => ({ ...prev, themeMode: 'light' }))}><Sun size={20} aria-hidden="true" />{t('Light mode')}</Button>
              <Button className="btn no mode-button" aria-pressed={themeMode === 'dark'} onClick={() => setS(prev => ({ ...prev, themeMode: 'dark' }))}><Moon size={20} aria-hidden="true" />{t('Dark mode')}</Button>
            </div>
            <span className="name">{t('Color theme')}</span>
            <div className="frm">{themes.map(theme => <Button variant="ghost" className="sw" data-theme={theme} key={theme} aria-label={t(themeLabels[theme])} aria-pressed={(s.theme ?? 'lime') === theme} onClick={() => setS(prev => ({ ...prev, theme }))}><span /><span /><span /><em>{t(themeLabels[theme])}</em></Button>)}</div>
          </div>
        </div>
      </section>
      <section className="settings-group" aria-labelledby="settings-family">
        <h2 id="settings-family">{t('Family & data')}</h2>
        <div className="settings-grid">
          <div className="card">
            <span className="name">{t('Device sharing')}</span>
            <span className="hint">{t(syncStatus)}</span>
            {!syncConfigured && <span className="hint">{t('Add your Supabase URL and publishable key to .env.local, then restart the app. Setup steps are in README.md.')}</span>}
            {syncConfigured && !syncFamilyId && <>
              <span className="hint">{t('Create a family on the device with your current data, then enter its code on another device.')}</span>
              <Button className="btn" disabled={syncBusy} onClick={() => void createSharedFamily()}>{syncBusy ? t('Connecting…') : t('Create family code')}</Button>
              <div className="frm device-join">
                <input value={joinCode} onChange={event => { setJoinCode(event.target.value); setConfirmJoin(false); }} placeholder={t('Paste family code')} aria-label={t('Paste family code')} />
                <Button className="btn" disabled={syncBusy || !joinCode.trim()} onClick={() => {
                  if (!confirmJoin) {
                    setSyncError('');
                    setConfirmJoin(true);
                  } else void joinSharedFamily();
                }}>{confirmJoin ? t('Replace data & join') : t('Join family')}</Button>
              </div>
              {confirmJoin && <div className="frm device-actions"><span className="hint">{t('Joining replaces this device’s tasks, points and wishlist.')}</span><Button className="btn no" onClick={() => setConfirmJoin(false)}>{t('Cancel')}</Button></div>}
            </>}
            {syncConfigured && syncFamilyId && <>
              <span className="hint">{t('Share this code only with people in your household.')}</span>
              <div className="sharing-code">{syncCode || t('Code saved on this device')}</div>
              {syncCode && <Button className="btn no" onClick={() => void copyInviteCode()}>{t('Copy family code')}</Button>}
              {syncStatus !== 'Connected' && <Button className="btn" disabled={syncBusy} onClick={() => void reconnectFamily()}>{syncBusy ? t('Connecting…') : t('Reconnect')}</Button>}
              <Button className="btn no" disabled={syncBusy} onClick={() => void disconnectFamily()}>{t('Disconnect this device')}</Button>
            </>}
            {syncConflict && <div className="card" role="alert">
              <span className="hint">{t('Both devices changed shared data. Choose which version to keep; the other version will be replaced.')}</span>
              <div className="frm device-actions">
                <Button className="btn no" disabled={syncBusy} onClick={useRemoteFamilyData}>{t('Use other device’s data')}</Button>
                <Button className="btn" disabled={syncBusy} onClick={() => void keepLocalFamilyData()}>{syncBusy ? t('Saving…') : t('Keep this device’s data')}</Button>
              </div>
            </div>}
            {syncError && <span className="hint" role="alert">{t(syncError)}</span>}
          </div>
          <div className="card">
            <span className="name">{t('Backup and restore')}</span>
            <span className="hint">{t('Save your tasks, points, wishlist and photos in a backup file.')}</span>
            <Button className="btn" onClick={exportBackup}>{t('Download backup')}</Button>
            <input ref={backupFile} type="file" accept=".json,application/json" hidden onChange={event => void importBackupFile(event)} />
            <Button className="btn no" onClick={() => backupFile.current?.click()}>{t('Choose backup to restore')}</Button>
            {restorePending && <div className="card">
              <span className="hint">{t('Restoring replaces this device’s current data. Continue?')}</span>
              <div className="frm device-actions"><Button className="btn no" onClick={() => setRestorePending(null)}>{t('Cancel')}</Button><Button className="btn" onClick={restoreBackup}>{t('Replace data')}</Button></div>
            </div>}
          </div>
        </div>
      </section>
      <section className="settings-group" aria-labelledby="settings-device">
        <h2 id="settings-device">{t('Device')}</h2>
        <div className="settings-grid">
          <div className="card">
            <span className="name">{t('Notifications')}</span>
            <span className="hint">{notification === 'granted' ? t('On for this device.') : notification === 'unsupported' ? t('Not available on this device.') : notification === 'denied' ? t('Blocked. Allow them in your device settings.') : t('When Lime is open, get alerts for new quests, approval requests, and purchase requests.')}</span>
            {notification === 'default' && <Button className="btn" onClick={async () => {
              try {
                const result = await requestDeviceNotificationPermission();
                setNotification(result);
                setMessage(t(result === 'granted' ? 'Notifications on' : result === 'unsupported' ? 'Not available here' : 'Notifications blocked'));
              } catch (error) {
                console.error('Could not request device notification permission.', error);
                setMessage(t('Could not enable notifications.'));
              }
            }}>{t('Turn on')}</Button>}
          </div>
          {!isUser && <div className="card"><span className="name">{t('Exchange rate')}</span><span className="hint">{t('1 point = {money}', { money: money(fixedRate) })}.</span></div>}
          <div className="card settings-danger">
            <span className="name">{t('Start over')}</span>
            <span className="hint">{t('Resets Lime data on this device. When device sharing is connected, the reset also applies across the family.')}</span>
            {!confirm ? <Button className="btn no" onClick={() => setConfirm(true)}>{t('Reset app')}</Button> : <>
              <span className="hint" role="alert">{t('This cannot be undone. Download a backup first if you may need this data.')}</span>
              <div className="frm device-actions">
                <Button className="btn no" onClick={() => setConfirm(false)}>{t('Cancel')}</Button>
                <Button className="btn" onClick={() => { setS({ ...defaultState(), role: s.role, theme: s.theme, themeMode: s.themeMode, language: s.language, currency: s.currency, tutorialCompleted: s.tutorialCompleted, userName: s.userName, providerName: s.providerName }); setConfirm(false); setSettings(false); setOpen(null); setProd(null); setDraft(''); setWdraft(''); setMessage(t('App reset')); }}>{t('Delete everything')}</Button>
              </div>
            </>}
          </div>
        </div>
      </section>
    </section>}
    {message && <div className="toast" role="status">{message}</div>}
  </div></>;
}
