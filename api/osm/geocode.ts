export const config = { maxDuration: 15 };

type PlaceResult = {
  lat: string;
  lon: string;
  display_name: string;
  boundingbox?: string[];
  type?: string;
  category?: string;
};

const env = (globalThis as typeof globalThis & {
  process?: { env?: Record<string, string | undefined> };
}).process?.env ?? {};

function json(body: unknown, status = 200, cache = 'private, no-store') {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/** A small, user-triggered geocoding endpoint. Results are CDN-cacheable. */
export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'GET') return json({ error: 'Use GET for place search.' }, 405);

  const query = new URL(request.url).searchParams.get('q')?.trim() ?? '';
  if (query.length < 2 || query.length > 120) {
    return json({ error: 'Enter a place name between 2 and 120 characters.' }, 400);
  }

  const base = (env.NEXUS_NOMINATIM_URL || 'https://nominatim.openstreetmap.org').replace(/\/$/, '');
  const upstream = new URL(base + '/search');
  upstream.searchParams.set('format', 'jsonv2');
  upstream.searchParams.set('limit', '3');
  upstream.searchParams.set('addressdetails', '1');
  upstream.searchParams.set('q', query);

  try {
    const response = await fetch(upstream, {
      headers: {
        Accept: 'application/json',
        'Accept-Language': 'en',
        'User-Agent': 'NEXUS-Urban-Research/1.0 (https://github.com/SamiBouakline/Nexus)',
        Referer: 'https://nexus-sami-9157.vercel.app/',
      },
      signal: AbortSignal.timeout(12_000),
    });

    if (!response.ok) {
      const status = response.status === 429 ? 429 : 503;
      return json({
        error: response.status === 429
          ? 'Place search is temporarily rate-limited. Please wait before trying again.'
          : 'The place-search provider is temporarily unavailable.',
        upstreamStatus: response.status,
      }, status, 'private, no-store');
    }

    const payload = await response.json() as PlaceResult[];
    if (!Array.isArray(payload)) return json({ error: 'Place search returned an unexpected response.' }, 502);
    const results = payload.slice(0, 3).filter((place) =>
      Number.isFinite(Number(place.lat)) &&
      Number.isFinite(Number(place.lon)) &&
      typeof place.display_name === 'string',
    );

    return json(results, 200, 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
  } catch {
    return json({
      error: 'Place search timed out or could not be reached. Check your connection and retry.',
    }, 503, 'private, no-store');
  }
}
