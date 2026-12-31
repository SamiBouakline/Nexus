export const config = { maxDuration: 15 };

const env = (globalThis as typeof globalThis & {
  process?: { env?: Record<string, string | undefined> };
}).process?.env ?? {};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=900', 'X-Content-Type-Options': 'nosniff' },
  });
}

function validCoordinate(value: string | null, limit: number): number | null {
  if (value === null || value.trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && Math.abs(number) <= limit ? number : null;
}

export async function GET(request: Request): Promise<Response> {
  if (request.method !== 'GET') return json({ error: 'Use GET to retrieve environmental observations.' }, 405);
  const params = new URL(request.url).searchParams;
  const latitude = validCoordinate(params.get('lat'), 90);
  const longitude = validCoordinate(params.get('lon'), 180);
  if (latitude === null || longitude === null) return json({ error: 'Provide valid WGS84 lat and lon coordinates.' }, 400);

  const weatherBase = env.NEXUS_OPEN_METEO_BASE_URL || 'https://api.open-meteo.com/v1/forecast';
  const airBase = env.NEXUS_AIR_QUALITY_BASE_URL || 'https://air-quality-api.open-meteo.com/v1/air-quality';
  const weatherUrl = new URL(weatherBase);
  weatherUrl.search = new URLSearchParams({
    latitude: String(latitude), longitude: String(longitude),
    current: 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,wind_speed_10m',
    timezone: 'auto',
  }).toString();
  const airUrl = new URL(airBase);
  airUrl.search = new URLSearchParams({
    latitude: String(latitude), longitude: String(longitude),
    current: 'pm2_5,pm10,nitrogen_dioxide,ozone,us_aqi,european_aqi',
    timezone: 'auto',
  }).toString();

  const [weatherResult, airResult] = await Promise.allSettled([
    fetch(weatherUrl, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8_000) }),
    fetch(airUrl, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8_000) }),
  ]);
  const errors: string[] = [];
  let weather: unknown = null;
  let airQuality: unknown = null;

  if (weatherResult.status === 'fulfilled' && weatherResult.value.ok) weather = await weatherResult.value.json();
  else errors.push('Weather model data is unavailable.');
  if (airResult.status === 'fulfilled' && airResult.value.ok) airQuality = await airResult.value.json();
  else errors.push('Air-quality model data is unavailable.');
  if (!weather && !airQuality) return json({ error: 'Environmental data providers did not return a usable response.', warnings: errors }, 502);

  return json({
    studyPoint: { latitude, longitude },
    fetchedAt: new Date().toISOString(),
    weather,
    airQuality,
    provenance: {
      weather: weather ? {
        provider: 'Open-Meteo Forecast API',
        basis: 'modelled',
        interpretation: 'Current model conditions at the nearest selected weather grid cell; not a street-level sensor reading.',
        variables: ['2 m air temperature', 'apparent temperature', 'relative humidity', 'precipitation', '10 m wind speed'],
        attribution: 'Open-Meteo; underlying national weather service models. Review provider attribution and terms before redistribution.',
        url: 'https://open-meteo.com/en/docs',
      } : null,
      airQuality: airQuality ? {
        provider: 'Open-Meteo Air Quality API / Copernicus Atmosphere Monitoring Service',
        basis: 'modelled',
        interpretation: 'Modelled air-quality concentrations and AQI at the nearest selected grid cell; not a regulatory monitor or street-canyon measurement.',
        variables: ['PM2.5', 'PM10', 'nitrogen dioxide', 'ozone', 'US AQI', 'European AQI'],
        attribution: 'Open-Meteo and Copernicus Atmosphere Monitoring Service. Review dataset licence and attribution before redistribution.',
        url: 'https://open-meteo.com/en/docs/air-quality-api',
      } : null,
    },
    warnings: errors,
  });
}
