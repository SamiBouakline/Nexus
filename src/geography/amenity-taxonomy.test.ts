import { describe, expect, it } from 'vitest';
import { auditMapDataQuality, classifyAmenity } from './amenity-taxonomy';
import type { GeoDataset } from './openstreetmap';

describe('key-aware OSM place classification', () => {
  it('classifies common shop values outside a small list as retail', () => {
    expect(classifyAmenity({ shop: 'clothes' })).toBe('retail');
    expect(classifyAmenity({ shop: 'mobile_phone' })).toBe('retail');
    expect(classifyAmenity({ shop: 'books' })).toBe('retail');
  });

  it('recognizes health, education, food, transport, leisure, culture and services', () => {
    expect(classifyAmenity({ healthcare: 'physiotherapist' })).toBe('health');
    expect(classifyAmenity({ amenity: 'childcare' })).toBe('education');
    expect(classifyAmenity({ shop: 'supermarket' })).toBe('food');
    expect(classifyAmenity({ amenity: 'charging_station' })).toBe('mobility');
    expect(classifyAmenity({ public_transport: 'platform' })).toBe('mobility');
    expect(classifyAmenity({ leisure: 'fitness_centre' })).toBe('recreation');
    expect(classifyAmenity({ tourism: 'museum' })).toBe('community');
    expect(classifyAmenity({ office: 'lawyer' })).toBe('retail');
    expect(classifyAmenity({ craft: 'carpenter' })).toBe('retail');
    expect(classifyAmenity({ amenity: 'social_facility' })).toBe('community');
    expect(classifyAmenity({ amenity: 'social_facility', social_facility: 'nursing_home' })).toBe('health');
  });

  it('does not guess categories for unknown or vacant values', () => {
    expect(classifyAmenity({ amenity: 'unlisted_local_tag' })).toBe('other');
    expect(classifyAmenity({ shop: 'vacant' })).toBe('other');
    expect(classifyAmenity({ shop: 'no' })).toBe('other');
  });

  it('audits classification, name tags, geometry and legacy network metadata', () => {
    const dataset: GeoDataset = {
      place: 'Audit fixture', loadedAt: '2026-12-28T00:00:00.000Z',
      bounds: { west: -79.001, south: 42.999, east: -78.999, north: 43.001 },
      center: { lat: 43, lon: -79 }, source: 'overpass.example',
      features: [
        { id: 'node/1', kind: 'amenity', name: 'Market', tags: { name: 'Market', shop: 'clothes' }, coordinates: [[-79, 43]] },
        { id: 'node/2', kind: 'amenity', name: 'unknown', tags: { amenity: 'unlisted_local_tag' }, coordinates: [[-79, 43]] },
        { id: 'way/3', kind: 'road', name: 'Road', tags: { highway: 'residential' }, coordinates: [[-79, 43], [-78.999, 43]] },
        { id: 'way/4', kind: 'building', name: 'Building', tags: { building: 'yes' }, coordinates: [[-79, 43], [-78.999, 43], [-78.999, 43.001], [-79, 43], [-79, 43]] },
      ],
      nodes: [], edges: [
        { from: 'a', to: 'b', distanceM: 80, highway: 'residential', walkable: true, walkReverse: true },
        { from: 'b', to: 'c', distanceM: 80, highway: 'residential' },
      ],
      stats: { roads: 1, buildings: 1, greenSpaces: 0, amenities: 2, networkNodes: 0, networkEdges: 2 },
    };
    const report = auditMapDataQuality(dataset);
    expect(report.placeCount).toBe(2);
    expect(report.classifiedPlaceCount).toBe(1);
    expect(report.unclassifiedPlaceCount).toBe(1);
    expect(report.classificationCoveragePct).toBe(50);
    expect(report.namedPlaceCount).toBe(1);
    expect(report.networkScreeningCoveragePct).toBe(50);
    expect(report.unscreenedNetworkEdgeCount).toBe(1);
    expect(report.provider).toBe('overpass.example');
    expect(report.unclassifiedTagCounts[0]).toEqual({ key: 'amenity', value: 'unlisted_local_tag', count: 1 });
    expect(report.pointGeometryCount).toBe(2);
    expect(report.lineGeometryCount).toBe(1);
    expect(report.areaGeometryCount).toBe(1);
  });
});
