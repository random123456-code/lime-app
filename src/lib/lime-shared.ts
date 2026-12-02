export const LIME_FIXED_RATE = 0.25;

export type Task = {
  id: number;
  name: string;
  pts: number;
  kind: 'q' | 't';
  st: 'open' | 'ok' | 'done' | 'sent' | 'idle' | 'run';
  start: number;
  photo?: string;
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
  theme?: string;
  language?: 'en' | 'de' | 'es' | 'fr';
  currency?: 'EUR' | 'USD' | 'GBP' | 'CAD' | 'AUD' | 'CHF';
};
