export const LIME_FIXED_RATE = 0.25;
export type Theme = 'lime' | 'strawberry' | 'blueberry' | 'lemon' | 'orange' | 'grape';

export type Task = {
  id: number;
  name: string;
  pts: number;
  kind: 'q' | 't';
  st: 'open' | 'ok' | 'done' | 'sent' | 'idle' | 'run';
  start: number;
  rateUnit?: 'per-10-minutes';
  accruedPoints?: number;
  photo?: string;
};

export const migrateLegacyLongTermTaskRate = (task: Task): Task => {
  if (task.kind !== 't' || task.rateUnit === 'per-10-minutes') return task;
  // Legacy long-term prices were per hour; normalize them to the new 10-minute basis once.
  return { ...task, pts: task.pts / 6, rateUnit: 'per-10-minutes' };
};

export type Wish = {
  id: number;
  name: string;
  url: string;
  img: string;
  eur: number;
  bought: boolean;
};

export type DeviceState = {
  role: 'user' | 'provider';
  tab: number;
  rate: number;
  balance: number;
  tasks: Task[];
  wish: Wish[];
  notes: { t: string; d: string }[];
  unread: number;
  theme?: Theme;
  themeMode?: 'light' | 'dark';
  language?: 'en' | 'de' | 'es' | 'fr';
  currency?: 'EUR' | 'USD' | 'GBP' | 'CAD' | 'AUD' | 'CHF';
  tutorialCompleted?: boolean;
  userName?: string;
  providerName?: string;
};
