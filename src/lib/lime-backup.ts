import type { DeviceState, Task, Wish } from './lime-shared';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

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
  value.start >= 0 &&
  (value.rateUnit === undefined || value.rateUnit === 'per-10-minutes') &&
  (value.accruedPoints === undefined || (typeof value.accruedPoints === 'number' && Number.isFinite(value.accruedPoints) && value.accruedPoints >= 0 && value.accruedPoints < 1)) &&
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

const isDeviceState = (value: unknown): value is DeviceState =>
  isRecord(value) &&
  (value.role === 'user' || value.role === 'provider') &&
  typeof value.tab === 'number' &&
  Number.isInteger(value.tab) &&
  value.tab >= 0 &&
  value.tab <= 2 &&
  typeof value.rate === 'number' &&
  Number.isFinite(value.rate) &&
  typeof value.balance === 'number' &&
  Number.isFinite(value.balance) &&
  value.balance >= 0 &&
  Array.isArray(value.tasks) &&
  value.tasks.every(isTask) &&
  Array.isArray(value.wish) &&
  value.wish.every(isWish) &&
  Array.isArray(value.notes) &&
  value.notes.every(note => isRecord(note) && typeof note.t === 'string' && typeof note.d === 'string') &&
  typeof value.unread === 'number' &&
  Number.isSafeInteger(value.unread) &&
  value.unread >= 0 &&
  (value.theme === undefined || typeof value.theme === 'string') &&
  (value.themeMode === undefined || value.themeMode === 'light' || value.themeMode === 'dark') &&
  (value.language === undefined || value.language === 'en' || value.language === 'de' || value.language === 'es' || value.language === 'fr') &&
  (value.currency === undefined || value.currency === 'EUR' || value.currency === 'USD' || value.currency === 'GBP' || value.currency === 'CAD' || value.currency === 'AUD' || value.currency === 'CHF') &&
  (value.tutorialCompleted === undefined || typeof value.tutorialCompleted === 'boolean') &&
  (value.userName === undefined || (typeof value.userName === 'string' && value.userName.length > 0 && value.userName.length <= 32 && value.userName.trim() === value.userName)) &&
  (value.providerName === undefined || (typeof value.providerName === 'string' && value.providerName.length > 0 && value.providerName.length <= 32 && value.providerName.trim() === value.providerName));

export const serializeBackup = (state: DeviceState) => JSON.stringify({
  format: 'lime-app-backup',
  version: 1,
  exportedAt: new Date().toISOString(),
  state,
}, null, 2);

export const parseBackup = (contents: string): DeviceState => {
  let backup: unknown;
  try {
    backup = JSON.parse(contents);
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  if (!isRecord(backup) || backup.format !== 'lime-app-backup' || backup.version !== 1 || !isDeviceState(backup.state)) {
    throw new Error('That file is not a valid Lime backup.');
  }
  return backup.state;
};
