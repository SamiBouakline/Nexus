export interface GeographicBounds {
  west: number; south: number; east: number; north: number;
}
type Position = [number, number];

function clipEdge(
  points: Position[],
  isInside: (point: Position) => boolean,
  intersect: (start: Position, end: Position) => Position,
): Position[] {
  if (!points.length) return [];
  const output: Position[] = [];
  let start = points[points.length - 1];
  for (const end of points) {
    const startInside = isInside(start);
    const endInside = isInside(end);
    if (endInside) {
      if (!startInside) output.push(intersect(start, end));
      output.push(end);
    } else if (startInside) {
      output.push(intersect(start, end));
    }
    start = end;
  }
  return output;
}

function clipRing(ring: Position[], bounds: GeographicBounds): Position[] {
  let points = ring;
  points = clipEdge(points, (p) => p[0] >= bounds.west, (a, b) => {
    const t = (bounds.west - a[0]) / (b[0] - a[0]);
    return [bounds.west, a[1] + t * (b[1] - a[1])];
  });
  points = clipEdge(points, (p) => p[0] <= bounds.east, (a, b) => {
    const t = (bounds.east - a[0]) / (b[0] - a[0]);
    return [bounds.east, a[1] + t * (b[1] - a[1])];
  });
  points = clipEdge(points, (p) => p[1] >= bounds.south, (a, b) => {
    const t = (bounds.south - a[1]) / (b[1] - a[1]);
    return [a[0] + t * (b[0] - a[0]), bounds.south];
  });
  points = clipEdge(points, (p) => p[1] <= bounds.north, (a, b) => {
    const t = (bounds.north - a[1]) / (b[1] - a[1]);
    return [a[0] + t * (b[0] - a[0]), bounds.north];
  });
  return points;
}

/** Spherical polygon area for WGS84 lon/lat rings (metres squared). */
function sphericalRingArea(ring: Position[]): number {
  if (ring.length < 3) return 0;
  const radius = 6_371_008.8;
  const radians = Math.PI / 180;
  let sum = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const current = ring[i];
    const next = ring[(i + 1) % ring.length];
    sum += (next[0] - current[0]) * radians *
      (2 + Math.sin(current[1] * radians) + Math.sin(next[1] * radians));
  }
  return Math.abs(sum * radius * radius / 2);
}

function ringAreaWithinBounds(value: unknown, bounds: GeographicBounds): number {
  if (!Array.isArray(value)) return 0;
  const ring = value.flatMap((position): Position[] => {
    if (!Array.isArray(position) || position.length < 2) return [];
    const lon = Number(position[0]), lat = Number(position[1]);
    return Number.isFinite(lon) && Number.isFinite(lat) ? [[lon, lat]] : [];
  });
  return sphericalRingArea(clipRing(ring, bounds));
}

function polygonAreaWithinBounds(value: unknown, bounds: GeographicBounds): number {
  if (!Array.isArray(value) || !value.length) return 0;
  const outer = ringAreaWithinBounds(value[0], bounds);
  const holes = value.slice(1).reduce((total: number, ring: unknown) => total + ringAreaWithinBounds(ring, bounds), 0);
  return Math.max(0, outer - holes);
}

/**
 * Computes a polygon or multipolygon footprint clipped to a WGS84 rectangular
 * study boundary. This is suitable for screening city treed-area polygons,
 * not a substitute for a projected-area GIS overlay or parcel-level survey.
 */
export function geoJsonPolygonAreaWithinBounds(
  geometry: unknown,
  bounds: GeographicBounds,
): number {
  if (!geometry || typeof geometry !== 'object') return 0;
  const record = geometry as { type?: unknown; coordinates?: unknown };
  if (record.type === 'Polygon') return polygonAreaWithinBounds(record.coordinates, bounds);
  if (record.type === 'MultiPolygon' && Array.isArray(record.coordinates)) {
    return record.coordinates.reduce((total: number, polygon: unknown) => total + polygonAreaWithinBounds(polygon, bounds), 0);
  }
  return 0;
}

export function sphericalBoundsAreaSquareMeters(bounds: GeographicBounds): number {
  const radius = 6_371_008.8;
  const radians = Math.PI / 180;
  return radius * radius *
    Math.abs((bounds.east - bounds.west) * radians) *
    Math.abs(Math.sin(bounds.north * radians) - Math.sin(bounds.south * radians));
}
