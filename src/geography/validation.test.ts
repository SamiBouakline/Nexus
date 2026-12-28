import { describe, expect, it } from 'vitest';
import {
  compareAccessObservations,
  compareFacilityInventory,
  parseAccessObservationCsv,
  parseFacilityReferenceCsv,
} from './validation';
import type { GeoDataset } from './openstreetmap';
import type { AccessibilityAnalysis } from './accessibility';

const bounds = { west: -79.002, south: 42.999, east: -78.997, north: 43.002 };

const dataset: GeoDataset = {
  place: 'Fixture district',
  loadedAt: '2026-12-28T12:00:00.000Z',
  bounds,
  center: { lat: 43, lon: -79 },
  features: [
    { id: 'node/1', kind: 'amenity', name: 'Market A', tags: { shop: 'supermarket' }, coordinates: [[-79, 43]] },
    { id: 'node/2', kind: 'amenity', name: 'Market B', tags: { shop: 'supermarket' }, coordinates: [[-78.999, 43]] },
    { id: 'node/3', kind: 'amenity', name: 'Private clinic', tags: { healthcare: 'clinic', access: 'private' }, coordinates: [[-78.998, 43]] },
  ],
  nodes: [],
  edges: [],
  stats: { roads: 0, buildings: 0, greenSpaces: 0, amenities: 3, networkNodes: 0, networkEdges: 0 },
};

const summary = (category: AccessibilityAnalysis['summaries'][keyof AccessibilityAnalysis['summaries']]['category']) => ({
  category,
  facilityCount: 1,
  networkMatchedFacilities: 1,
  gridSamples: 2,
  networkMatchedSamples: 2,
  coverageWithin5MinPct: 10,
  coverageWithin10MinPct: 50,
  coverageWithin15MinPct: 75,
  medianWalkMinutes: 8,
});

const accessAnalysis = {
  schemaVersion: 'nexus-accessibility/1.0',
  generatedAt: '2026-12-28T12:00:00.000Z',
  place: 'Fixture district',
  datasetImportedAt: '2026-12-28T12:00:00.000Z',
  attribution: '© OpenStreetMap contributors (ODbL).',
  walkingSpeedKph: 4.8,
  sampleSpacingM: 100,
  maxSnapDistanceM: 120,
  legacyPedestrianAccessFallback: false,
  sampleMethod: 'fixture',
  networkMethod: 'fixture',
  samples: [
    {
      id: 'cell-0', lat: 43, lon: -79, nodeId: 'a', snapDistanceM: 0,
      distancesM: { education: null, healthcare: null, groceries: 480, parks: null, transit: null, community: null },
    },
    {
      id: 'cell-1', lat: 43, lon: -78.999, nodeId: 'b', snapDistanceM: 0,
      distancesM: { education: null, healthcare: null, groceries: 800, parks: null, transit: null, community: null },
    },
    {
      id: 'cell-2', lat: 43, lon: -78.998, nodeId: 'c', snapDistanceM: 0,
      distancesM: { education: null, healthcare: null, groceries: 1120, parks: null, transit: null, community: null },
    },
  ],
  summaries: {
    education: summary('education'),
    healthcare: summary('healthcare'),
    groceries: summary('groceries'),
    parks: summary('parks'),
    transit: summary('transit'),
    community: summary('community'),
  },
} as AccessibilityAnalysis;

describe('validation CSV ingestion', () => {
  it('parses facility inventories, aliases and quoted names', () => {
    const result = parseFacilityReferenceCsv(
      'facility_id,facility_name,lat,lon,service_category\nF-1,"Park, north",43.1,-79.2,parks',
    );
    expect(result.records).toEqual([{
      id: 'F-1', name: 'Park, north', lat: 43.1, lon: -79.2, category: 'parks',
    }]);
  });

  it('parses observed walking times and rejects invalid categories or times', () => {
    const result = parseAccessObservationCsv(
      'observation_id,site_name,latitude,longitude,category,observed_minutes\nT-1,Clinic,43,-79,healthcare,12.5',
    );
    expect(result.records[0].observedMinutes).toBe(12.5);
    expect(() => parseFacilityReferenceCsv('latitude,longitude,category\n43,-79,unknown')).toThrow(/category must be one of/);
    expect(() => parseAccessObservationCsv('latitude,longitude,category,observed_minutes\n43,-79,parks,-1')).toThrow(/between 0 and 240/);
    expect(() => parseFacilityReferenceCsv('latitude,longitude,category\n,-79,parks')).toThrow(/latitude must be a number/);
    expect(() => parseAccessObservationCsv('latitude,longitude,category,observed_minutes\n43,-79,parks,')).toThrow(/between 0 and 240/);
  });
});

describe('facility inventory validation', () => {
  it('matches reference facilities one-to-one within the chosen tolerance', () => {
    const references = parseFacilityReferenceCsv(
      'id,latitude,longitude,category\nR-1,43,-79,groceries\nR-2,43,-78.999,groceries',
    ).records;
    const result = compareFacilityInventory(dataset, references, 50);
    expect(result.matched).toBe(2);
    expect(result.falsePositives).toBe(0);
    expect(result.falseNegatives).toBe(0);
    expect(result.precision).toBe(1);
    expect(result.recall).toBe(1);
    expect(result.f1).toBe(1);
    expect(result.categories.find((item) => item.category === 'groceries')?.matched).toBe(2);
    expect(result.osmFacilityCount).toBe(2);
  });

  it('includes mapped park polygons as park inventory features', () => {
    const parkDataset = {
      ...dataset,
      features: [{
        id: 'way/park', kind: 'green' as const, name: 'Public park',
        tags: { leisure: 'park' },
        coordinates: [[-79.0002, 43], [-79.0001, 43], [-79.0001, 43.0001], [-79.0002, 43.0001], [-79.0002, 43]] as [number, number][],
      }],
    };
    const references = parseFacilityReferenceCsv(
      'id,latitude,longitude,category\nP-1,43.00005,-79.00015,parks',
    ).records;
    const result = compareFacilityInventory(parkDataset, references, 50);
    expect(result.osmFacilityCount).toBe(1);
    expect(result.matched).toBe(1);
    expect(result.categories.find((item) => item.category === 'parks')?.matched).toBe(1);
  });

  it('does not let one OSM feature satisfy multiple reference records', () => {
    const oneFeatureDataset = { ...dataset, features: [dataset.features[0]] };
    const references = parseFacilityReferenceCsv(
      'id,latitude,longitude,category\nR-1,43,-79,groceries\nR-2,43.00005,-79,groceries',
    ).records;
    const result = compareFacilityInventory(oneFeatureDataset, references, 100);
    expect(result.matched).toBe(1);
    expect(result.falseNegatives).toBe(1);
    expect(result.precision).toBe(1);
    expect(result.recall).toBe(0.5);
    expect(result.f1).toBeCloseTo(2 / 3, 8);
  });

  it('excludes explicitly private facilities and reports reference points outside the study area', () => {
    const references = parseFacilityReferenceCsv(
      'latitude,longitude,category\n43,-78.998,healthcare\n44,-79,parks',
    ).records;
    const result = compareFacilityInventory(dataset, references, 100);
    expect(result.osmFacilityCount).toBe(2);
    expect(result.referenceWithinArea).toBe(1);
    expect(result.referenceOutsideArea).toBe(1);
    expect(result.matched).toBe(0);
  });
});

describe('observed walking-time validation', () => {
  it('calculates MAE, RMSE, signed bias and correlation from independent observations', () => {
    const references = parseAccessObservationCsv(
      'id,latitude,longitude,category,observed_minutes\\nO-1,43,-79,groceries,3\\nO-2,43,-78.999,groceries,7\\nO-3,43,-78.998,groceries,11',
    ).records;ds;
    const result = compareAccessObservations(accessAnalysis, references, 75);
    expect(result.matched).toBe(3);
    expect(result.maeMinutes).toBeCloseTo(3, 8);
    expect(result.rmseMinutes).toBeCloseTo(3, 8);
    expect(result.meanBiasMinutes).toBeCloseTo(3, 8);
    expect(result.pearsonCorrelation).toBe(1);
  });

  it('separates observations with no model route from observations outside model coverage', () => {
    const references = parseAccessObservationCsv(
      'id,latitude,longitude,category,observed_minutes\nO-1,43,-79,healthcare,5\nO-2,43.01,-79,groceries,7',
    ).records;
    const result = compareAccessObservations(accessAnalysis, references, 75);
    expect(result.noModelRoute).toBe(1);
    expect(result.observationsOutsideArea).toBe(1);
    expect(result.matched).toBe(0);
    expect(result.maeMinutes).toBeNull();
  });
});
