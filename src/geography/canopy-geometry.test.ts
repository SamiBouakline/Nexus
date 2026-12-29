import { describe, expect, it } from 'vitest';
import { geoJsonPolygonAreaWithinBounds, sphericalBoundsAreaSquareMeters } from './canopy-geometry';

const bounds = { west: -79.4, south: 43.6, east: -79.39, north: 43.61 };

describe('observed canopy polygon clipping', () => {
  it('computes the full area of a polygon contained by the study bounds', () => {
    const geometry = {
      type: 'Polygon',
      coordinates: [[
        [-79.399, 43.601], [-79.391, 43.601],
        [-79.391, 43.609], [-79.399, 43.609],
        [-79.399, 43.601],
      ]],
    };
    const area = geoJsonPolygonAreaWithinBounds(geometry, bounds);
    expect(area).toBeGreaterThan(0);
    expect(area).toBeLessThan(sphericalBoundsAreaSquareMeters(bounds));
  });

  it('clips polygon area at the edges of the study bounds', () => {
    const inside = {
      type: 'Polygon',
      coordinates: [[
        [-79.4, 43.601], [-79.39, 43.601],
        [-79.39, 43.609], [-79.4, 43.609],
        [-79.4, 43.601],
      ]],
    };
    const half = {
      type: 'Polygon',
      coordinates: [[
        [-79.405, 43.601], [-79.395, 43.601],
        [-79.395, 43.609], [-79.405, 43.609],
        [-79.405, 43.601],
      ]],
    };
    const fullArea = geoJsonPolygonAreaWithinBounds(inside, bounds);
    const clippedArea = geoJsonPolygonAreaWithinBounds(half, bounds);
    expect(clippedArea).toBeGreaterThan(0);
    expect(clippedArea).toBeLessThan(fullArea);
    expect(clippedArea / fullArea).toBeGreaterThan(0.45);
    expect(clippedArea / fullArea).toBeLessThan(0.55);
  });

  it('subtracts polygon holes and supports multipolygons', () => {
    const donut = {
      type: 'Polygon',
      coordinates: [
        [[-79.399, 43.601], [-79.391, 43.601], [-79.391, 43.609], [-79.399, 43.609], [-79.399, 43.601]],
        [[-79.397, 43.603], [-79.393, 43.603], [-79.393, 43.607], [-79.397, 43.607], [-79.397, 43.603]],
      ],
    };
    const outerOnly = { type: 'Polygon', coordinates: [donut.coordinates[0]] };
    const donutArea = geoJsonPolygonAreaWithinBounds(donut, bounds);
    const outerArea = geoJsonPolygonAreaWithinBounds(outerOnly, bounds);
    expect(donutArea).toBeLessThan(outerArea);
    expect(geoJsonPolygonAreaWithinBounds({ type: 'MultiPolygon', coordinates: [donut.coordinates] }, bounds)).toBeCloseTo(donutArea, 4);
  });
});
