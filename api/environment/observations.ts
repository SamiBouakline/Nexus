export const config = { maxDuration: 20 };

type EnvLike = typeof globalThis & { process?: { env?: Record<string, string | undefined> } };
const env = (globalThis as EnvLike).process?.env ?? {};

function json(body: unknown, status = 200, cache = 'private, no-store') {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' },
  });
}

function validCoordinate(value: number, min: number, max: number) {
  return Number.isFinite(value) && value >= min && value <= max;
}

async function fetchJson(url: URL) {
  const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error('Provider returned HTTP ' + response.status + '.');
  return response.json() as Promise<Record<string, unknown>>;
}

/**
 * Returns model-grid weather and CAMS air-quality data for one study-area centroid.
 * These are gridded model estimates, not local sensor-station measurements.
 */
export async function GET(request: Request): Promise<Response> {
  if (request.method !== 'GET') return json({ error: 'Use GET for environmental observations.' }, 405);
  const params = new URL(request.url).searchParams;
  const latitude = Number(params.get('lat'));
  const longitude = Number(params.get('lon'));
  if (!validCoordinate(latitude, -90, 90) || !validCoordinate(longitude, -180, 180)) {
    return json({ error: 'Provide a valid WGS84 latitude and longitude.' }, 400);
  }

  const weather = new URL('https://api.open-meteo.com/v1/forecast');
  weather.search = new URLSearchParams({
    latitude: String(latitude), longitude: String(longitude), timezone: 'auto',
    current: 'temperature_2m,relative_humidity_2m,apparent_temperature,wind_speed_10m,precipitation',
    hourly: 'temperature_2m,relative_humidity_2m,apparent_temperature,wind_speed_10m,precipitation,cloud_cover',
    forecast_days: '2', past_days: '1',
  }).toString();

  const air = new URL('https://air-quality-api.open-meteo.com/v1/air-quality');
  air.search = new URLSearchParams({
    latitude: String(latitude), longitude: String(longitude), timezone: 'auto',
    current: 'pm2_5,pm10,nitrogen_dioxide,ozone,european_aqi,us_aqi',
    hourly: 'pm2_5,pm10,nitrogen_dioxide,ozone,european_aqi',
    forecast_days: '2', past_days: '1',
  }).toString();

  const [weatherResult, airResult] = await Promise.allSettled([fetchJson(weather), fetchJson(air)]);
  const weatherData = weatherResult.status === 'fulfilled' ? weatherResult.value : null;
  const airData = airResult.status === 'fulfilled' ? airResult.value : null;
  if (!weatherData && !airData) {
    return json({
      error: 'Environmental providers could not return data. ' +
        [weatherResult, airResult].map((result) => result.status === 'rejected'
          ? (result.reason instanceof Error ? result.reason.message : 'Provider unavailable') : '').filter(Boolean).join(' '),
    }, 502);
  }

  const weatherCurrent = weatherData && typeof weatherData.current === 'object' ? weatherData.current : null;
  const airCurrent = airData && typeof airData.current === 'object' ? airData.current : null;
  return json({
    schema: 'nexus-environmental-observations/1.0',
    retrievedAt: new Date().toISOString(),
    location: { requestedLatitude: latitude, requestedLongitude: longitude },
    weather: weatherData ? {
      source: 'Open-Meteo Forecast API',
      sourceUrl: 'https://open-meteo.com/en/docs',
      classification: 'gridded weather model output',
      modelCoordinates: { latitude: weatherData.latitude, longitude: weatherData.longitude },
      timezone: weatherData.timezone,
      current: weatherCurrent,
      hourly: weatherData.hourly ?? null,
      units: weatherData.current_units ?? weatherData.hourly_units ?? null,
    } : null,
    airQuality: airData ? {
      source: 'Open-Meteo Air Quality API / CAMS',
      sourceUrl: 'https://open-meteo.com/en/docs/air-quality-api',
      classification: 'gridded atmospheric-composition model output',
      nominalResolution: '11 km CAMS Europe / 45 km CAMS global; domain selected by provider',
      modelCoordinates: { latitude: airData.latitude, longitude: airData.longitude },
      timezone: airData.timezone,
      current: airCurrent,
      hourly: airData.hourly ?? null,
      units: airData.current_units ?? airData.hourly_units ?? null,
    } : null,
    partialFailures: [
      ...(weatherResult.status === 'rejected' ? ['Weather: provider unavailable'] : []),
      ...(airResult.status === 'rejected' ? ['Air quality: provider unavailable'] : []),
    ],
    limitations: [
      'Weather and air-quality values are gridded model output, not measurements from a street-level station.',
      'The returned value represents the provider grid cell nearest the study-area centroid, not every street or block.',
      'These endpoints do not provide land-surface temperature or measured urban tree-canopy cover.',
      'Retain the provider, retrieval time, model coordinates, units and dataset version with any exported analysis.',
    ],
  }, 200, 'public, max-age=120, s-maxage=120, stale-while-revalidate=300');
}
