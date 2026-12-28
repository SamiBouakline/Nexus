export const config = { maxDuration: 60 };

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

function validBox(values: number[]) {
  const [west, south, east, north] = values;
  return values.every(Number.isFinite) &&
    west >= -180 && east <= 180 && west < east &&
    south >= -85 && north <= 85 && south < north &&
    east - west <= 0.04 && north - south <= 0.04;
}

/**
 * Same-origin Overpass proxy. A provider can be switched with
 * NEXUS_OVERPASS_ENDPOINT without changing the client bundle.
 */
export async function GET(request: Request): Promise<Response> {
  if (request.method !== 'GET') return json({ error: 'Use GET for map extraction.' }, 405);

  const params = new URL(request.url).searchParams;
  const values = ['west', 'south', 'east', 'north'].map((key) => Number(params.get(key)));
  if (!validBox(values)) {
    return json({ error: 'The map area is invalid or too large. Search for a more specific neighbourhood.' }, 400);
  }

  const [west, south, east, north] = values;
  const bbox = [south, west, north, east].join(',');
  const query = [
    '[out:json][timeout:28][maxsize:67108864];(',
    'way["highway"]["area"!="yes"](' + bbox + ');',
    'way["building"](' + bbox + ');',
    'way["leisure"~"park|garden|nature_reserve|playground|recreation_ground|sports_centre"](' + bbox + ');',
    'node["leisure"~"park|garden|nature_reserve|playground|recreation_ground|sports_centre"](' + bbox + ');',
    'way["landuse"~"grass|forest|recreation_ground"](' + bbox + ');',
    'way["amenity"](' + bbox + ');',
    'node["amenity"](' + bbox + ');',
    'way["shop"](' + bbox + ');',
    'node["shop"](' + bbox + ');',
    'way["office"](' + bbox + ');',
    'node["office"](' + bbox + ');',
    'way["craft"](' + bbox + ');',
    'node["craft"](' + bbox + ');',
    'way["tourism"](' + bbox + ');',
    'node["tourism"](' + bbox + ');',
    'way["healthcare"](' + bbox + ');',
    'node["healthcare"](' + bbox + ');',
    'way["public_transport"](' + bbox + ');',
    'node["public_transport"](' + bbox + ');',
    'way["railway"~"station|halt|tram_stop|subway_entrance|platform"](' + bbox + ');',
    'node["railway"~"station|halt|tram_stop|subway_entrance|platform"](' + bbox + ');',
    'node["highway"="bus_stop"](' + bbox + ');',
    ');out geom;',
  ].join('');

  const configured = env.NEXUS_OVERPASS_ENDPOINT?.trim().replace(/\/$/, '');
  const endpoints = [...new Set([
    configured,
    'https://overpass.private.coffee/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ].filter((value): value is string => Boolean(value)))];

  const failures: string[] = [];
  for (const endpoint of endpoints) {
    try {
      const url = endpoint + (endpoint.includes('?') ? '&' : '?') + 'data=' + encodeURIComponent(query);
      const response = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'NEXUS-Urban-Research/1.0 (https://github.com/SamiBouakline/Nexus)',
        },
        signal: AbortSignal.timeout(38_000),
      });

      if (!response.ok) {
        failures.push(new URL(endpoint).host + ' returned HTTP ' + response.status);
        if (response.status === 400) break;
        continue;
      }

      const payload = await response.json() as { elements?: unknown[]; remark?: string };
      if (!Array.isArray(payload.elements)) {
        failures.push(new URL(endpoint).host + ' returned malformed map data');
        continue;
      }
      if (payload.elements.length > 50_000) {
        return json({
          error: 'This map window contains too much data. Search for a smaller neighbourhood.',
        }, 413);
      }
      if (payload.remark) {
        failures.push(new URL(endpoint).host + ' reported an incomplete extract');
        continue;
      }

      return json(
        { elements: payload.elements, source: new URL(endpoint).host },
        200,
        'public, max-age=300, s-maxage=10800, stale-while-revalidate=86400',
      );
    } catch {
      failures.push(new URL(endpoint).host + ' timed out or could not be reached');
    }
  }

  return json({
    error: 'Map data providers could not complete this extract. ' +
      (failures.slice(0, 3).join('; ') || 'No provider responded.') +
      '. Try again shortly or search for a smaller neighbourhood.',
  }, 503);
}
