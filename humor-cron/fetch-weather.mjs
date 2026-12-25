// Noted: hourly weather and air quality for Home. One IQAir call an hour (about 720 a month of the free plan's 10,000)
// is written to Firestore shared/weather, and every phone and browser reads that. The key stays in the
// IQAIR_API_KEY repository secret; it is never logged or written to Firestore.
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const PLACE = { city: 'Dhaka', state: 'Dhaka', country: 'Bangladesh' };

/** IQAir's answer → the shared/weather doc, or null when it holds nothing usable. */
export function toDoc(body, now = Date.now()) {
  const c = body?.status === 'success' ? body.data?.current : null;
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const temp = num(c?.weather?.tp), aqi = num(c?.pollution?.aqius);
  if (temp == null && aqi == null) return null;
  // The time of the measurement, not of the fetch, so the apps can hide old readings.
  const times = [temp != null && c.weather.ts, aqi != null && c.pollution.ts].filter(Boolean).map((t) => Date.parse(t)).filter(Number.isFinite);
  return { city: PLACE.city, temp, aqi, icon: String(c?.weather?.ic ?? ''), at: times.length ? Math.min(...times) : now, source: 'IQAir', updatedAt: now };
}

async function main() {
  const key = process.env.IQAIR_API_KEY;
  if (!key) { console.log('weather: IQAIR_API_KEY is not set, skipping'); return; }
  const r = await fetch(`https://api.airvisual.com/v2/city?${new URLSearchParams({ ...PLACE, key })}`, { signal: AbortSignal.timeout(15000) });
  const body = await r.json().catch(() => null);
  const doc = toDoc(body);
  if (!doc) throw new Error(`IQAir answered ${r.status} (${String(body?.data?.message ?? body?.status ?? 'no JSON').replaceAll(key, '***')})`);
  if (process.env.DRY_RUN) { console.log(`weather (dry run, nothing saved): ${JSON.stringify(doc)}`); return; }
  const account = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || '{}');
  if (!account.project_id) throw new Error('FIREBASE_SERVICE_ACCOUNT secret is missing');
  initializeApp({ credential: cert(account) });
  await getFirestore().collection('shared').doc('weather').set(doc);
  console.log(`weather: ${doc.temp}°, AQI ${doc.aqi}, measured ${new Date(doc.at).toISOString()}`);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  main().catch((e) => { console.error(`weather: ${e.message}`); process.exit(1); });
}
