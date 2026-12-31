# Geographic ingestion and provider operations

NEXUS imports a compact, user-selected OpenStreetMap window. This document describes the current request path, cache behaviour, limits and provider requirements.

## Request path

1. The browser calls `/api/osm/geocode?q=...` when the user explicitly starts a place search.
2. The Vercel geocoding function requests up to three place matches from the configured geocoder. By default it uses the public Nominatim service.
3. NEXUS selects the first valid coordinate pair and builds a compact bounding box around that result.
4. The browser requests `/api/osm/extract` with that bounding box.
5. The Vercel extraction function validates the bounds, builds a bounded Overpass query and attempts the configured Overpass endpoint. If that endpoint fails, it tries the managed public fallback endpoints.
6. The client retries one transient extraction failure, validates the returned payload and normalizes road geometry into a directed street graph.

The Vercel functions keep upstream requests off the browser, allow the provider to be changed without rebuilding the client bundle, and return structured errors.

## Cache and retry behaviour

- Place-search responses advertise one-hour browser caching and one-day shared/CDN caching, with stale revalidation.
- Map extracts advertise five-minute browser caching and three-hour shared/CDN caching, with stale revalidation.
- The client uses the browser HTTP cache and retains successfully imported datasets in memory for the current page lifetime.
- The extraction endpoint can fail over to another Overpass instance. The client makes one additional attempt after a short pause if the gateway still fails.
- Timeouts and upstream status errors are surfaced as actionable messages. NEXUS does not loop indefinitely on throttled providers.

CDN caching depends on the Vercel deployment and provider response. It is a resilience mechanism, not a storage or uptime guarantee.

## Provider configuration

Set these Vercel project environment variables to deliberately switch providers:

| Variable | Expected value | Default |
| --- | --- | --- |
| `NEXUS_NOMINATIM_URL` | Base URL of a compatible Nominatim service; NEXUS appends `/search` | `https://nominatim.openstreetmap.org` |
| `NEXUS_OVERPASS_ENDPOINT` | Full Overpass interpreter endpoint, including `/api/interpreter` | `https://overpass.private.coffee/api/interpreter` |

When configured, the Overpass endpoint is tried first; NEXUS then tries the public fallback endpoint list. Use a provider whose terms and capacity are appropriate for the application's actual traffic.

## Public-service requirements

The public Nominatim service is capacity constrained. Its usage policy sets an absolute maximum of one request per second for the application as a whole, requires an identifying User-Agent or Referer, asks applications to cache results and to be able to switch providers. NEXUS therefore keeps place search user-triggered, identifies itself from the server, caches responses, and exposes a provider environment variable. This default is suitable only for modest user-triggered use; it is not an unrestricted geocoding backend.

Overpass instances are shared infrastructure and may apply their own rate limits, capacity shedding or usage policies. Public instance availability and latency are not guaranteed. If import volume grows, move to an appropriately provisioned hosted service or self-managed instance rather than increasing retries or query frequency.

References:
- [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/)
- [Overpass API commons and usage guidance](https://dev.overpass-api.de/overpass-doc/en/preface/commons.html)
- [Overpass API instance overview](https://wiki.openstreetmap.org/wiki/Overpass_API)

## Current extract bounds and limits

- The client uses a compact search window extending approximately 0.006 degrees from the selected result in each direction.
- The API rejects boxes wider or taller than 0.04 degrees and validates latitude/longitude order and range.
- The gateway rejects Overpass responses above 50,000 elements.
- The normalizer rejects more than 12,000 supported features, 80,000 graph nodes or 160,000 directed graph edges.
- The extract currently requests highway ways, building ways, selected green-space ways, and amenity/shop/tourism nodes. It does not yet ingest relation-based multipolygons, GTFS transit feeds, traffic counts or population surfaces.

## Data quality and attribution

Invalid coordinates and duplicate OSM element IDs are discarded. Features without supported tags or valid geometry are ignored. Road ways are converted into directed edges using OSM one-way tags; routes use the imported geometry, not live traffic or transit data.

Displayed map data and GeoJSON exports must retain © OpenStreetMap contributors attribution. OpenStreetMap data is available under the Open Database License (ODbL). Review current source policies before increasing query frequency or changing providers.


## Environmental and realtime providers

The Open-Meteo server adapter uses the Forecast API for current weather-model fields and the Air Quality API for CAMS model concentrations/indices at the active study-area centre. The adapter intentionally records the provider basis as modelled and keeps it separate from local sensor observations. Independent canopy, land-surface-temperature and pollutant-monitor records can be imported with `src/geography/environment-observations.ts`; its CSV schema is documented in `docs/RESEARCH_PROTOCOL.md`.

GTFS-Realtime endpoints are configured only through the server environment variables in `.env.example`. The server decodes Protocol Buffer feeds using the official JavaScript GTFS-Realtime bindings, enforces HTTPS and a 5 MB response ceiling, and returns normalized trip updates, vehicle positions, alerts and feed warnings. No provider URL or API key is accepted from browser input.


## City of Toronto municipal tree inventory

For study envelopes intersecting Toronto's municipal coverage, `api/environment/toronto-trees.ts` queries the City of Toronto ArcGIS MapServer topographic mapping layers:
- Layer 9: treed-area polygons.
- Layer 10: individual tree-point features.

The endpoint uses the active WGS84 study-area bounding envelope and returns feature counts, source metadata and attribution. It does not download polygon geometries, calculate a clipped canopy area fraction, or imply that every public/private/natural-area tree is captured. Tree-point data is based on aerial imagery/LiDAR interpretation and may omit shadowed locations or features near tall buildings. The UI therefore labels these as inventory counts, not a canopy percentage. Outside Toronto coverage, this adapter returns an explicit unavailable response; it is not extrapolated to other cities.

Official source records: [Topographic Mapping – Treed Area](https://open.toronto.ca/dataset/topographic-mapping-treed-area/) and [Topographic Mapping – Physical Location of Trees](https://open.toronto.ca/dataset/topographic-mapping-physical-location-of-trees/). Review their current metadata, maintenance dates and Open Government Licence – Toronto terms before publication.
