import { currencies, type Currency } from './lime-i18n';

const CACHE_KEY = 'lime-currency-rates-v1';
const RATE_URL = 'https://api.frankfurter.dev/v1/latest?base=EUR&symbols=USD,GBP,CAD,AUD,CHF';

export type CurrencyRates = Record<Currency, number>;
export type DatedCurrencyRates = { rates: CurrencyRates; date: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const parseRates = (value: unknown): DatedCurrencyRates | null => {
  if (!isRecord(value) || typeof value.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.date)) return null;
  const raw = value.rates;
  if (!isRecord(raw)) return null;
  const rates = {} as CurrencyRates;
  for (const currency of currencies) {
    const rate = currency === 'EUR' ? 1 : raw[currency];
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) return null;
    rates[currency] = rate;
  }
  return { rates, date: value.date };
};

export const readCurrencyRateCache = (): DatedCurrencyRates | null => {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? parseRates(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
};

export const saveCurrencyRateCache = (data: DatedCurrencyRates) => {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(data));
  } catch {
    return false;
  }
  return true;
};

export const fetchCurrencyRates = async (signal?: AbortSignal): Promise<DatedCurrencyRates> => {
  const response = await fetch(RATE_URL, { signal, headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Exchange rate service returned ${response.status}.`);
  const data = parseRates(await response.json());
  if (!data) throw new Error('Exchange rate service returned invalid data.');
  return data;
};
