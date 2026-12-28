import type { GeoDataset, GeoFeature } from './openstreetmap';

export const AMENITY_CATEGORIES = ['education', 'health', 'food', 'retail', 'mobility', 'recreation', 'community', 'other'] as const;
export type AmenityCategory = typeof AMENITY_CATEGORIES[number];

export const AMENITY_STYLE: Record<AmenityCategory, { label: string; color: string; glyph: string }> = {
  education: { label: 'Education', color: '#83b9e5', glyph: 'E' },
  health: { label: 'Health', color: '#e58c83', glyph: '+' },
  food: { label: 'Food & drink', color: '#e6b56d', glyph: 'F' },
  retail: { label: 'Retail & services', color: '#c6a0df', glyph: 'R' },
  mobility: { label: 'Mobility', color: '#82c8b5', glyph: 'M' },
  recreation: { label: 'Recreation', color: '#a8c879', glyph: 'P' },
  community: { label: 'Civic & culture', color: '#e3a5c2', glyph: 'C' },
  other: { label: 'Other / unclassified', color: '#aeb6ad', glyph: '?' },
};

const valuesFor = (tags: Record<string, string>, key: string) =>
  (tags[key] ?? '').toLowerCase().split(';').map(value => value.trim()).filter(Boolean);
const has = (tags: Record<string, string>, key: string, values: readonly string[]) =>
  valuesFor(tags, key).some(value => values.includes(value));

const FOOD_AMENITIES = ['restaurant','cafe','fast_food','food_court','bar','pub','biergarten','ice_cream','food_sharing'] as const;
const FOOD_SHOPS = ['supermarket','convenience','greengrocer','butcher','bakery','deli','seafood','cheese','dairy','farm','frozen_food','health_food','beverages','coffee','tea','confectionery','chocolate','spices','pasta','wine'] as const;
const EDUCATION_AMENITIES = ['school','university','college','kindergarten','childcare','library','driving_school','language_school','music_school','prep_school','training'] as const;
const HEALTH_AMENITIES = ['hospital','clinic','doctors','dentist','pharmacy','veterinary','nursing_home','blood_donation','blood_bank'] as const;
const MOBILITY_AMENITIES = ['bus_station','bus_stop','taxi','fuel','charging_station','bicycle_rental','bicycle_parking','car_rental','car_sharing','ferry_terminal','parking','parking_entrance','parking_space','vehicle_inspection','car_wash'] as const;
const COMMUNITY_AMENITIES = ['community_centre','social_facility','place_of_worship','townhall','post_office','post_box','arts_centre','theatre','cinema','fire_station','police','ambulance_station','courthouse','embassy','bank','atm','public_building','toilets','drinking_water','shelter','bench','recycling','waste_disposal','telephone'] as const;

/** Classifies primary OSM tags by key and value; unsupported values remain unclassified. */
export function classifyAmenity(tags: Record<string, string>): AmenityCategory {
  if (
    valuesFor(tags, 'healthcare').some(value => value !== 'no' && value !== 'none') ||
    has(tags, 'amenity', HEALTH_AMENITIES) ||
    (has(tags, 'amenity', ['social_facility']) && has(tags, 'social_facility', ['nursing_home','assisted_living','care_home']))
  ) return 'health';
  if (has(tags, 'amenity', EDUCATION_AMENITIES) || has(tags, 'office', ['educational_institution'])) return 'education';
  if (has(tags, 'amenity', FOOD_AMENITIES) || has(tags, 'shop', FOOD_SHOPS)) return 'food';
  if (
    has(tags, 'amenity', MOBILITY_AMENITIES) ||
    valuesFor(tags, 'public_transport').some(value => value !== 'no') ||
    has(tags, 'railway', ['station','halt','tram_stop','subway_entrance','platform']) ||
    has(tags, 'highway', ['bus_stop'])
  ) return 'mobility';
  if (
    valuesFor(tags, 'leisure').some(value => value !== 'no') ||
    has(tags, 'tourism', ['zoo','aquarium','theme_park','attraction','camp_site','picnic_site']) ||
    has(tags, 'amenity', ['playground','sports_centre','fitness_centre','stadium','swimming_pool'])
  ) return 'recreation';
  if (
    has(tags, 'amenity', COMMUNITY_AMENITIES) ||
    has(tags, 'tourism', ['museum','gallery','artwork','information','viewpoint','visitor_centre']) ||
    has(tags, 'office', ['government','ngo','association','diplomatic','religion'])
  ) return 'community';
  if (has(tags, 'amenity', ['marketplace'])) return 'retail';

  // Covers shop values beyond a short list, e.g. clothes, books and mobile phones.
  if (valuesFor(tags, 'shop').some(value => !['no','none','vacant','yes'].includes(value))) return 'retail';
  // Craft businesses and most professional offices describe mapped services.
  if (
    valuesFor(tags, 'craft').some(value => value !== 'no') ||
    valuesFor(tags, 'office').some(value => !['no','none'].includes(value))
  ) return 'retail';
  return 'other';
}

export interface UnclassifiedTagCount { key: string; value: string; count: number; }
export interface MapDataQuality {
  featureCount: number;
  placeCount: number;
  categoryCounts: Record<AmenityCategory, number>;
  classifiedPlaceCount: number;
  unclassifiedPlaceCount: number;
  classificationCoveragePct: number | null;
  namedPlaceCount: number;
  nameCoveragePct: number | null;
  pointGeometryCount: number;
  areaGeometryCount: number;
  lineGeometryCount: number;
  networkEdgeCount: number;
  screenedNetworkEdgeCount: number;
  unscreenedNetworkEdgeCount: number;
  networkScreeningCoveragePct: number | null;
  provider: string | null;
  unclassifiedTagCounts: UnclassifiedTagCount[];
}

const PRIMARY_TAG_KEYS = ['amenity','shop','healthcare','leisure','public_transport','railway','highway','tourism','office','craft'] as const;
function primaryTag(feature: GeoFeature): { key: string; value: string } {
  for (const key of PRIMARY_TAG_KEYS) {
    const value = valuesFor(feature.tags, key)[0];
    if (value) return { key, value };
  }
  return { key: 'tag', value: 'unclassified' };
}

/** Describes completeness of the imported extract without treating OSM absence as real-world absence. */
export function auditMapDataQuality(dataset: GeoDataset): MapDataQuality {
  const places = dataset.features.filter(feature => feature.kind === 'amenity');
  const categoryCounts = Object.fromEntries(AMENITY_CATEGORIES.map(category => [category, 0])) as Record<AmenityCategory, number>;
  const tagCounts = new Map<string, UnclassifiedTagCount>();
  let namedPlaceCount = 0;
  for (const feature of places) {
    const category = classifyAmenity(feature.tags);
    categoryCounts[category] += 1;
    if (feature.tags.name?.trim() || feature.tags['name:en']?.trim()) namedPlaceCount += 1;
    if (category === 'other') {
      const tag = primaryTag(feature);
      const key = tag.key + '=' + tag.value;
      const current = tagCounts.get(key);
      if (current) current.count += 1;
      else tagCounts.set(key, { ...tag, count: 1 });
    }
  }

  let pointGeometryCount = 0, areaGeometryCount = 0, lineGeometryCount = 0;
  for (const feature of dataset.features) {
    const coords = feature.coordinates;
    if (coords.length <= 1) pointGeometryCount += 1;
    else {
      const first = coords[0], last = coords[coords.length - 1];
      if (coords.length >= 4 && Math.abs(first[0] - last[0]) < 1e-8 && Math.abs(first[1] - last[1]) < 1e-8) areaGeometryCount += 1;
      else lineGeometryCount += 1;
    }
  }

  const networkEdgeCount = dataset.edges.length;
  const screenedNetworkEdgeCount = dataset.edges.filter(edge => typeof edge.walkable === 'boolean').length;
  const unclassifiedPlaceCount = categoryCounts.other;
  const classifiedPlaceCount = places.length - unclassifiedPlaceCount;
  return {
    featureCount: dataset.features.length, placeCount: places.length, categoryCounts,
    classifiedPlaceCount, unclassifiedPlaceCount,
    classificationCoveragePct: places.length ? classifiedPlaceCount / places.length * 100 : null,
    namedPlaceCount, nameCoveragePct: places.length ? namedPlaceCount / places.length * 100 : null,
    pointGeometryCount, areaGeometryCount, lineGeometryCount,
    networkEdgeCount, screenedNetworkEdgeCount,
    unscreenedNetworkEdgeCount: networkEdgeCount - screenedNetworkEdgeCount,
    networkScreeningCoveragePct: networkEdgeCount ? screenedNetworkEdgeCount / networkEdgeCount * 100 : null,
    provider: dataset.source ?? null,
    unclassifiedTagCounts: [...tagCounts.values()].sort((a,b) => b.count - a.count).slice(0,6),
  };
}
