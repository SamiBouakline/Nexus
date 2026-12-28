type GeoBounds = { west: number; south: number; east: number; north: number };
import { parseReferenceGeoJson } from './reference-data';
import type { ReferenceImportResult } from './reference-data';

export const TORONTO_PARKS_FACILITIES_SOURCE = {
  name: 'City of Toronto Parks and Recreation Facilities',
  datasetUrl: 'https://open.toronto.ca/dataset/parks-and-recreation-facilities/',
  serviceUrl: 'https://services1.arcgis.com/9NvE8jKNWWlDGsUJ/ArcGIS/rest/services/City_of_Toronto_Parks_and_Recreation_Facilities/FeatureServer/2',
  licence: 'Open Government Licence – Toronto',
  asOfDate: '2026-04-22',
};

const PAGE_SIZE = 2000;
const MAX_FEATURES = 10_000;

export function boundsIntersectToronto(bounds: GeoBounds): boolean {
  const toronto = { west: -79.72, south: 43.58, east: -79.05, north: 43.86 };
  return bounds.east >= toronto.west && bounds.west <= toronto.east &&
    bounds.north >= toronto.south && bounds.south <= toronto.north;
}

/**
 * Fetches the City of Toronto's published park/community-centre point inventory
 * from its ArcGIS FeatureServer, clipped to the active study-area envelope.
 */
export async function fetchTorontoParkFacilities(bounds: GeoBounds): Promise<ReferenceImportResult> {
  if (!boundsIntersectToronto(bounds)) {
    throw new Error('The official Toronto reference layer does not cover this study area. Use a local GeoJSON or zipped Shapefile for another municipality.');
  }

  const features: unknown[] = [];
  let offset = 0;
  while (offset < MAX_FEATURES) {
    const url = new URL(TORONTO_PARKS_FACILITIES_SOURCE.serviceUrl + '/query');
    url.searchParams.set('where', '1=1');
    url.searchParams.set('outFields', 'FID,ASSET_NAME,TYPE,LOCATIONID');
    url.searchParams.set('returnGeometry', 'true');
    url.searchParams.set('outSR', '4326');
    url.searchParams.set('f', 'geojson');
    url.searchParams.set('resultRecordCount', String(PAGE_SIZE));
    url.searchParams.set('resultOffset', String(offset));
    url.searchParams.set('geometry', JSON.stringify({
      xmin: bounds.west, ymin: bounds.south, xmax: bounds.east, ymax: bounds.north,
      spatialReference: { wkid: 4326 },
    }));
    url.searchParams.set('geometryType', 'esriGeometryEnvelope');
    url.searchParams.set('inSR', '4326');
    url.searchParams.set('spatialRel', 'esriSpatialRelIntersects');

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20_000);
    let response: Response;
    try {
      response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/geo+json, application/json' } });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw new Error('The Toronto open-data service timed out. Retry or import the source file manually.');
      throw new Error('Could not reach the Toronto open-data service. Check the connection or import the source file manually.');
    } finally {
      window.clearTimeout(timeout);
    }
    if (!response.ok) throw new Error('Toronto open data returned HTTP ' + response.status + '. Retry later or use the source download.');
    const page = await response.json() as { type?: string; features?: unknown[]; error?: { message?: string } };
    if (page.error) throw new Error('Toronto open-data query failed: ' + (page.error.message ?? 'unknown service error'));
    if (page.type !== 'FeatureCollection' || !Array.isArray(page.features)) throw new Error('Toronto open data returned an unexpected response. Use the downloadable source file instead.');
    features.push(...page.features);
    if (page.features.length < PAGE_SIZE) break;
    offset += page.features.length;
  }
  if (!features.length) throw new Error('The Toronto reference service returned no records inside this study-area boundary.');
  if (features.length >= MAX_FEATURES) throw new Error('The Toronto service reached the ' + MAX_FEATURES.toLocaleString() + ' feature safety cap. Narrow the study boundary and retry.');

  return parseReferenceGeoJson({ type: 'FeatureCollection', features }, 'parks');
}
