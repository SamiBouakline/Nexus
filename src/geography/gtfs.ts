export interface TransitStop {
  id: string;
  name: string;
  lat: number;
  lon: number;
  parentStation?: string;
  wheelchairBoarding?: number;
}

export interface TransitRoute {
  id: string;
  shortName: string;
  longName: string;
  type: number;
  color: string;
  textColor: string;
}

export interface TransitShape {
  id: string;
  routeId: string;
  points: [number, number][];
}

export interface TransitConnection {
  /** Unique run ID; frequency departures receive a deterministic suffix. */
  tripId: string;
  /** Original trips.txt ID, retained for transfer-rule matching. */
  sourceTripId?: string;
  serviceId: string;
  routeId: string;
  fromStopId: string;
  toStopId: string;
  departure: number;
  arrival: number;
  pickupAllowed: boolean;
  dropoffAllowed: boolean;
  frequencyBased?: boolean;
  frequencyExactTimes?: boolean;
  frequencyHeadwaySeconds?: number;
}

export interface TransitTransferRule {
  fromStopId: string;
  toStopId: string;
  fromRouteId?: string;
  toRouteId?: string;
  fromTripId?: string;
  toTripId?: string;
  transferType: 0 | 1 | 2 | 3;
  minTransferTimeSeconds?: number;
}

export interface TransitCalendarRule {
  serviceId: string;
  startDate: string;
  endDate: string;
  weekdays: [boolean, boolean, boolean, boolean, boolean, boolean, boolean];
}

export interface TransitServiceException {
  serviceId: string;
  date: string;
  exceptionType: 1 | 2;
}

export interface TransitFeed {
  metadata: {
    fileName: string;
    sourceUrl: string;
    licence: string;
    importedAt: string;
    sha256: string;
    agencyNames: string[];
    agencyTimezones: string[];
  };
  stops: TransitStop[];
  routes: TransitRoute[];
  connections: TransitConnection[];
  shapes: TransitShape[];
  calendars: TransitCalendarRule[];
  exceptions: TransitServiceException[];
  /** Optional to preserve compatibility with workspaces created before transfer-rule support. */
  transferRules?: TransitTransferRule[];
  transferRulesPresent: boolean;
  frequenciesPresent: boolean;
  counts: {
    agencies: number;
    stops: number;
    routes: number;
    trips: number;
    connections: number;
    shapeLines: number;
    skippedFrequencyTrips: number;
    expandedFrequencyDepartures?: number;
    approximateFrequencyDepartures?: number;
    transferRules?: number;
    invalidStopTimeRows: number;
  };
  warnings: string[];
}

export interface TransitJourneyLeg {
  tripId: string;
  routeId: string;
  routeLabel: string;
  routeType: number;
  fromStopId: string;
  fromStopName: string;
  toStopId: string;
  toStopName: string;
  departure: number;
  arrival: number;
  stopCount: number;
  frequencyBased?: boolean;
  frequencyExactTimes?: boolean;
  frequencyHeadwaySeconds?: number;
}

export interface TransitJourney {
  serviceDate: string;
  requestedDeparture: number;
  firstDeparture: number;
  arrival: number;
  totalMinutes: number;
  initialWaitMinutes: number;
  transfers: number;
  legs: TransitJourneyLeg[];
  feedSha256: string;
  transferBufferMinutes: number;
  frequencyBased: boolean;
  frequencyApproximation: boolean;
}

export interface GtfsImportMetadata {
  fileName: string;
  sourceUrl?: string;
  licence?: string;
  importedAt?: string;
  sha256?: string;
}

const MAX_ARCHIVE_BYTES = 80 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 120 * 1024 * 1024;
const MAX_CSV_ROWS = 600_000;
const MAX_CONNECTIONS = 900_000;
const REQUIRED_FILES = ['agency.txt', 'routes.txt', 'trips.txt', 'stop_times.txt', 'stops.txt'] as const;
const OPTIONAL_FILES = ['calendar.txt', 'calendar_dates.txt', 'shapes.txt', 'frequencies.txt', 'transfers.txt'] as const;

type CsvRow = Record<string, string>;

function csvRows(source: string, fileName: string): CsvRow[] {
  const input = source.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quoted) {
      if (character === '"') {
        if (input[index + 1] === '"') {
          field += '"';
          index += 1;
        } else quoted = false;
      } else field += character;
      continue;
    }

    if (character === '"' && field.length === 0) quoted = true;
    else if (character === ',') {
      row.push(field);
      field = '';
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && input[index + 1] === '\n') index += 1;
      row.push(field);
      field = '';
      if (row.some((value) => value.trim() !== '')) rows.push(row);
      row = [];
      if (rows.length > MAX_CSV_ROWS) throw new Error(fileName + ' exceeds the ' + MAX_CSV_ROWS.toLocaleString() + ' row import limit.');
    } else field += character;
  }
  if (quoted) throw new Error(fileName + ' contains an unterminated quoted field.');
  if (field.length || row.length) {
    row.push(field);
    if (row.some((value) => value.trim() !== '')) rows.push(row);
  }
  if (!rows.length) return [];

  const headers = rows[0].map((header) => header.trim());
  if (headers.some((header) => !header) || new Set(headers).size !== headers.length) {
    throw new Error(fileName + ' has blank or duplicate column names.');
  }
  return rows.slice(1).map((values) => {
    const item: CsvRow = Object.create(null) as CsvRow;
    headers.forEach((header, column) => { item[header] = (values[column] ?? '').trim(); });
    return item;
  });
}


function numeric(value: string | undefined): number | null {
  if (value === undefined || value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseGtfsTime(value: string | undefined): number | null {
  if (!value) return null;
  const match = /^(\d{1,3}):([0-5]\d):([0-5]\d)$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  if (!Number.isInteger(hours) || hours > 99) return null;
  return hours * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

export function parseDepartureInput(value: string): number | null {
  const match = /^(\d{1,2}):([0-5]\d)(?::([0-5]\d))?$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  if (hours > 99) return null;
  return hours * 3600 + Number(match[2]) * 60 + Number(match[3] ?? '0');
}

function validCompactDate(value: string): boolean {
  if (!/^\d{8}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(4, 6));
  const day = Number(value.slice(6, 8));
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function isoToCompact(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const compact = match.slice(1).join('');
  return validCompactDate(compact) ? compact : null;
}

function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (!globalThis.crypto?.subtle) return Promise.resolve('unavailable');
  return globalThis.crypto.subtle.digest('SHA-256', buffer).then((digest) =>
    [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join(''),
  ).catch(() => 'unavailable');
}

function routeTypeLabel(type: number): string {
  const labels: Record<number, string> = {
    0: 'Tram / streetcar', 1: 'Subway / metro', 2: 'Rail', 3: 'Bus',
    4: 'Ferry', 5: 'Cable tram', 6: 'Aerial lift', 7: 'Funicular',
    11: 'Trolleybus', 12: 'Monorail',
  };
  return labels[type] ?? 'Other / extended route type';
}

export function describeTransitRouteType(type: number): string {
  return routeTypeLabel(type);
}

function parseTextFiles(files: Record<string, string>, metadata: GtfsImportMetadata): TransitFeed {
  const missing = REQUIRED_FILES.filter((name) => !files[name]);
  if (missing.length) throw new Error('This archive is missing required GTFS tables: ' + missing.join(', ') + '.');

  const warnings: string[] = [];
  const agencies = csvRows(files['agency.txt'], 'agency.txt');
  const stopRows = csvRows(files['stops.txt'], 'stops.txt');
  const routeRows = csvRows(files['routes.txt'], 'routes.txt');
  const tripRows = csvRows(files['trips.txt'], 'trips.txt');
  const stopTimeRows = csvRows(files['stop_times.txt'], 'stop_times.txt');
  const calendarRows = files['calendar.txt'] ? csvRows(files['calendar.txt'], 'calendar.txt') : [];
  const exceptionRows = files['calendar_dates.txt'] ? csvRows(files['calendar_dates.txt'], 'calendar_dates.txt') : [];
  const frequencyRows = files['frequencies.txt'] ? csvRows(files['frequencies.txt'], 'frequencies.txt') : [];
  const transferRows = files['transfers.txt'] ? csvRows(files['transfers.txt'], 'transfers.txt') : [];
  const shapeRows = files['shapes.txt'] ? csvRows(files['shapes.txt'], 'shapes.txt') : [];

  if (!agencies.length) throw new Error('agency.txt contains no agency records.');
  if (!calendarRows.length && !exceptionRows.length) {
    throw new Error('A service calendar is required: include calendar.txt, calendar_dates.txt, or both.');
  }

  const agencyNames = [...new Set(agencies.map((row) => row.agency_name).filter(Boolean))];
  const agencyTimezones = [...new Set(agencies.map((row) => row.agency_timezone).filter(Boolean))];
  if (!agencyTimezones.length) warnings.push('No agency_timezone value was found. Schedule times are shown as feed-local times without timezone conversion.');
  if (agencyTimezones.length > 1) warnings.push('This feed contains multiple agency time zones. Schedule times are interpreted using the feed service-day clock; agency-specific daylight-saving conversion is not applied.');

  const stops = new Map<string, TransitStop>();
  let invalidStopRows = 0;
  stopRows.forEach((row) => {
    const id = row.stop_id;
    const name = row.stop_name;
    const lat = numeric(row.stop_lat);
    const lon = numeric(row.stop_lon);
    const locationType = Number(row.location_type || 0);
    if (!id || !name || lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180 ||
        !Number.isInteger(locationType) || locationType !== 0) {
      invalidStopRows += 1;
      return;
    }
    if (stops.has(id)) {
      invalidStopRows += 1;
      return;
    }
    stops.set(id, {
      id, name, lat, lon,
      ...(row.parent_station ? { parentStation: row.parent_station } : {}),
      ...(numeric(row.wheelchair_boarding) !== null ? { wheelchairBoarding: Number(row.wheelchair_boarding) } : {}),
    });
  });
  if (!stops.size) throw new Error('No usable stop/platform locations with valid WGS84 coordinates were found in stops.txt.');
  if (invalidStopRows) warnings.push(invalidStopRows.toLocaleString() + ' stop rows were skipped because identifiers, names, coordinates, or location_type were missing or invalid.');

  const routes = new Map<string, TransitRoute>();
  routeRows.forEach((row, index) => {
    const id = row.route_id;
    const type = numeric(row.route_type);
    if (!id || type === null || !Number.isInteger(type) || routes.has(id)) {
      warnings.push('Invalid or duplicate route record near routes.txt row ' + (index + 2) + ' was skipped.');
      return;
    }
    const color = /^[0-9a-fA-F]{6}$/.test(row.route_color ?? '') ? '#' + row.route_color : '#7e9f82';
    const textColor = /^[0-9a-fA-F]{6}$/.test(row.route_text_color ?? '') ? '#' + row.route_text_color : '#ffffff';
    routes.set(id, { id, shortName: row.route_short_name ?? '', longName: row.route_long_name ?? '', type, color, textColor });
  });
  if (!routes.size) throw new Error('routes.txt contains no usable routes.');

  const trips = new Map<string, { routeId: string; serviceId: string; shapeId: string }>();
  tripRows.forEach((row, index) => {
    const id = row.trip_id;
    const routeId = row.route_id;
    const serviceId = row.service_id;
    if (!id || !routeId || !serviceId || !routes.has(routeId) || trips.has(id)) {
      warnings.push('Invalid, duplicate, or unresolved trip near trips.txt row ' + (index + 2) + ' was skipped.');
      return;
    }
    trips.set(id, { routeId, serviceId, shapeId: row.shape_id ?? '' });
  });

  const calendars: TransitCalendarRule[] = [];
  for (const [index, row] of calendarRows.entries()) {
    const serviceId = row.service_id;
    const startDate = row.start_date;
    const endDate = row.end_date;
    if (!serviceId || !validCompactDate(startDate) || !validCompactDate(endDate) || startDate > endDate) {
      warnings.push('Invalid service calendar near calendar.txt row ' + (index + 2) + ' was skipped.');
      continue;
    }
    const weekdays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
      .map((field) => row[field] === '1') as TransitCalendarRule['weekdays'];
    calendars.push({ serviceId, startDate, endDate, weekdays });
  }

  const exceptions: TransitServiceException[] = [];
  for (const [index, row] of exceptionRows.entries()) {
    const serviceId = row.service_id;
    const date = row.date;
    const exceptionType = Number(row.exception_type);
    if (!serviceId || !validCompactDate(date) || (exceptionType !== 1 && exceptionType !== 2)) {
      warnings.push('Invalid service exception near calendar_dates.txt row ' + (index + 2) + ' was skipped.');
      continue;
    }
    exceptions.push({ serviceId, date, exceptionType });
  }

  const frequencyWindowsByTrip = new Map<string, Array<{
    start: number; end: number; headway: number; exactTimes: boolean;
  }>>();
  for (const [index, row] of frequencyRows.entries()) {
    const tripId = row.trip_id;
    const start = parseGtfsTime(row.start_time);
    const end = parseGtfsTime(row.end_time);
    const headway = numeric(row.headway_secs);
    if (!tripId || !trips.has(tripId) || start === null || end === null || start >= end ||
        headway === null || !Number.isInteger(headway) || headway < 1 || headway > 86_400 ||
        (row.exact_times !== undefined && row.exact_times !== '' && row.exact_times !== '0' && row.exact_times !== '1')) {
      warnings.push('Invalid frequencies.txt record near row ' + (index + 2) + ' was skipped.');
      continue;
    }
    const windows = frequencyWindowsByTrip.get(tripId) ?? [];
    windows.push({ start, end, headway, exactTimes: row.exact_times === '1' });
    frequencyWindowsByTrip.set(tripId, windows);
  }

  const transferRules: TransitTransferRule[] = [];
  let unsupportedTransferRows = 0;
  for (const [index, row] of transferRows.entries()) {
    const fromStopId = row.from_stop_id;
    const toStopId = row.to_stop_id;
    const transferType = Number(row.transfer_type ?? '0');
    const minTransferTimeSeconds = numeric(row.min_transfer_time);
    if (!fromStopId || !toStopId || !stops.has(fromStopId) || !stops.has(toStopId) ||
        !Number.isInteger(transferType) || transferType < 0 || transferType > 3 ||
        (transferType === 2 && (minTransferTimeSeconds === null || minTransferTimeSeconds < 0)) ||
        (minTransferTimeSeconds !== null && minTransferTimeSeconds < 0)) {
      unsupportedTransferRows += 1;
      warnings.push('Invalid or unsupported transfer rule near transfers.txt row ' + (index + 2) + ' was skipped. Types 0–3 with known stop IDs are currently supported.');
      continue;
    }
    const fromRouteId = row.from_route_id || undefined;
    const toRouteId = row.to_route_id || undefined;
    const fromTripId = row.from_trip_id || undefined;
    const toTripId = row.to_trip_id || undefined;
    if ((fromRouteId && !routes.has(fromRouteId)) || (toRouteId && !routes.has(toRouteId)) ||
        (fromTripId && !trips.has(fromTripId)) || (toTripId && !trips.has(toTripId))) {
      unsupportedTransferRows += 1;
      warnings.push('Transfer rule near transfers.txt row ' + (index + 2) + ' refers to an unknown route or trip and was skipped.');
      continue;
    }
    transferRules.push({
      fromStopId, toStopId,
      ...(fromRouteId ? { fromRouteId } : {}),
      ...(toRouteId ? { toRouteId } : {}),
      ...(fromTripId ? { fromTripId } : {}),
      ...(toTripId ? { toTripId } : {}),
      transferType: transferType as TransitTransferRule['transferType'],
      ...(minTransferTimeSeconds !== null ? { minTransferTimeSeconds } : {}),
    });
  }
  transferRules.sort((a, b) =>
    (Number(Boolean(b.fromTripId)) + Number(Boolean(b.toTripId)) + Number(Boolean(b.fromRouteId)) + Number(Boolean(b.toRouteId))) -
    (Number(Boolean(a.fromTripId)) + Number(Boolean(a.toTripId)) + Number(Boolean(a.fromRouteId)) + Number(Boolean(a.toRouteId))),
  );
  if (unsupportedTransferRows) warnings.push(unsupportedTransferRows.toLocaleString() + ' transfer rows were not applied. NEXUS currently supports transfer_type 0–3; in-seat transfer types 4 and 5 are not yet modelled.');

  const timesByTrip = new Map<string, Array<{ stopId: string; sequence: number; arrival: number; departure: number; pickup: number; dropoff: number }>>();
  const invalidTimeTripIds = new Set<string>();
  let invalidStopTimeRows = 0;
  for (const row of stopTimeRows) {
    const tripId = row.trip_id;
    if (!tripId || !trips.has(tripId)) {
      invalidStopTimeRows += 1;
      continue;
    }
    const stopId = row.stop_id;
    const sequence = numeric(row.stop_sequence);
    const arrivalRaw = row.arrival_time || row.departure_time;
    const departureRaw = row.departure_time || row.arrival_time;
    const arrival = parseGtfsTime(arrivalRaw);
    const departure = parseGtfsTime(departureRaw);
    if (!stopId || !stops.has(stopId) || sequence === null || !Number.isInteger(sequence) || arrival === null || departure === null) {
      invalidStopTimeRows += 1;
      invalidTimeTripIds.add(tripId);
      continue;
    }
    const list = timesByTrip.get(tripId) ?? [];
    list.push({
      stopId, sequence, arrival, departure,
      pickup: Number(row.pickup_type || 0),
      dropoff: Number(row.drop_off_type || 0),
    });
    timesByTrip.set(tripId, list);
  }

  const connections: TransitConnection[] = [];
  const skippedFrequencyTrips = 0;
  let invalidTrips = 0;
  let expandedFrequencyDepartures = 0;
  let approximateFrequencyDepartures = 0;

  for (const [tripId, trip] of trips) {
    if (invalidTimeTripIds.has(tripId)) {
      invalidTrips += 1;
      continue;
    }
    const tripTimes = timesByTrip.get(tripId);
    if (!tripTimes || tripTimes.length < 2) {
      invalidTrips += 1;
      continue;
    }
    tripTimes.sort((a, b) => a.sequence - b.sequence);
    if (tripTimes.some((time, index) => index > 0 && (
      time.sequence <= tripTimes[index - 1].sequence ||
      time.arrival < tripTimes[index - 1].departure
    ))) {
      invalidTrips += 1;
      continue;
    }

    const baseConnections: TransitConnection[] = [];
    let invalidConnection = false;
    for (let index = 0; index < tripTimes.length - 1; index += 1) {
      const from = tripTimes[index];
      const to = tripTimes[index + 1];
      if (to.arrival < from.departure) { invalidConnection = true; break; }
      baseConnections.push({
        tripId, sourceTripId: tripId,
        serviceId: trip.serviceId, routeId: trip.routeId,
        fromStopId: from.stopId, toStopId: to.stopId,
        departure: from.departure, arrival: to.arrival,
        pickupAllowed: from.pickup !== 1,
        dropoffAllowed: to.dropoff !== 1,
      });
    }
    if (invalidConnection || !baseConnections.length) {
      invalidTrips += 1;
      continue;
    }

    const frequencyWindows = frequencyWindowsByTrip.get(tripId) ?? [];
    if (!frequencyWindows.length) {
      for (const connection of baseConnections) connections.push(connection);
    } else {
      const firstTemplateDeparture = tripTimes[0].departure;
      for (const window of frequencyWindows) {
        const count = Math.ceil((window.end - window.start) / window.headway);
        if (count > 5_000 || expandedFrequencyDepartures + count > 100_000) {
          throw new Error('Frequency expansion exceeds NEXUS’s per-trip or per-feed departure safety limit.');
        }
        for (let slot = 0; slot < count; slot += 1) {
          const firstDeparture = window.start + slot * window.headway;
          if (firstDeparture >= window.end) break;
          const shift = firstDeparture - firstTemplateDeparture;
          const runId = tripId + '@' + String(firstDeparture).padStart(6, '0');
          for (const connection of baseConnections) {
            connections.push({
              ...connection,
              tripId: runId,
              sourceTripId: tripId,
              departure: connection.departure + shift,
              arrival: connection.arrival + shift,
              frequencyBased: true,
              frequencyExactTimes: window.exactTimes,
              frequencyHeadwaySeconds: window.headway,
            });
          }
          expandedFrequencyDepartures += 1;
          if (!window.exactTimes) approximateFrequencyDepartures += 1;
        }
      }
    }

    if (connections.length > MAX_CONNECTIONS) throw new Error('This feed exceeds NEXUS’s ' + MAX_CONNECTIONS.toLocaleString() + ' scheduled-connection safety limit.');
  }
  if (!connections.length) throw new Error('No routable scheduled connections were built. Check trip references, stop coordinates, and stop_times values.');
  connections.sort((a, b) => a.departure - b.departure || a.arrival - b.arrival || a.tripId.localeCompare(b.tripId));

  if (invalidStopTimeRows) warnings.push(invalidStopTimeRows.toLocaleString() + ' stop-time rows were invalid. Every affected trip was excluded entirely to avoid inventing a direct connection across a missing or invalid stop-time. GTFS stop-time interpolation is not currently implemented.');
  if (invalidTrips) warnings.push(invalidTrips.toLocaleString() + ' trips were excluded because they had fewer than two usable stops or non-monotonic stop sequences/times.');
  if (frequencyRows.length && !frequencyWindowsByTrip.size) warnings.push('frequencies.txt was present but no usable frequency departure windows were found.');
  if (approximateFrequencyDepartures) warnings.push(approximateFrequencyDepartures.toLocaleString() + ' expanded headway-based departures use exact_times=0. Their generated slots are representative headway anchors, not published clock-time trips; actual arrivals can vary within the headway.');
  if (!shapeRows.length) warnings.push('No shapes.txt geometry was supplied. Stop-level timetable analysis is available; route lines cannot be drawn from this feed.');

  const shapePoints = new Map<string, Array<{ sequence: number; lon: number; lat: number }>>();
  for (const row of shapeRows) {
    const id = row.shape_id;
    const lat = numeric(row.shape_pt_lat);
    const lon = numeric(row.shape_pt_lon);
    const sequence = numeric(row.shape_pt_sequence);
    if (!id || lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180 || sequence === null) continue;
    const list = shapePoints.get(id) ?? [];
    list.push({ sequence, lon, lat });
    shapePoints.set(id, list);
  }
  const routeByShape = new Map<string, string>();
  for (const trip of trips.values()) if (trip.shapeId && !routeByShape.has(trip.shapeId)) routeByShape.set(trip.shapeId, trip.routeId);
  const shapes: TransitShape[] = [];
  for (const [id, points] of shapePoints) {
    if (points.length < 2) continue;
    points.sort((a, b) => a.sequence - b.sequence);
    shapes.push({ id, routeId: routeByShape.get(id) ?? '', points: points.map((point) => [point.lon, point.lat]) });
  }

  if (connections.length > 500_000) warnings.push('Large timetable loaded. Schedule searches run over a substantial static connection table and may take several seconds.');
  if (transferRules.length) warnings.push('Feed-specific transfer rules are applied by stop pair and matching route/trip qualifiers. Stop pathways, station-level indoor walking paths and elevator outages are not included.');
  if (OPTIONAL_FILES.some((name) => files[name]) === false) warnings.push('Optional GTFS tables such as shapes, calendar exceptions, transfers and frequencies may be absent; interpret coverage accordingly.');

  return {
    metadata: {
      fileName: metadata.fileName,
      sourceUrl: metadata.sourceUrl ?? '',
      licence: metadata.licence ?? '',
      importedAt: metadata.importedAt ?? new Date().toISOString(),
      sha256: metadata.sha256 ?? 'unavailable',
      agencyNames, agencyTimezones,
    },
    stops: [...stops.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
    routes: [...routes.values()].sort((a, b) => a.type - b.type || a.shortName.localeCompare(b.shortName)),
    connections,
    shapes,
    calendars,
    exceptions,
    transferRules,
    transferRulesPresent: transferRows.length > 0,
    frequenciesPresent: frequencyRows.length > 0,
    counts: {
      agencies: agencies.length, stops: stops.size, routes: routes.size, trips: trips.size,
      connections: connections.length, shapeLines: shapes.length, skippedFrequencyTrips,
      expandedFrequencyDepartures, approximateFrequencyDepartures, transferRules: transferRules.length,
      invalidStopTimeRows,
    },
    warnings: [...new Set(warnings)],
  };
}

/** Parse already-extracted GTFS text tables. Exposed separately for focused regression tests. */
export async function parseGtfsTextFiles(files: Record<string, string>, metadata: GtfsImportMetadata): Promise<TransitFeed> {
  const fallback = { ...metadata, sha256: metadata.sha256 ?? 'not-provided' };
  return parseTextFiles(files, fallback);
}

function findEndOfCentralDirectory(view: DataView): number {
  const minimum = Math.max(0, view.byteLength - 65_557);
  for (let offset = view.byteLength - 22; offset >= minimum; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) return offset;
  }
  throw new Error('The uploaded file is not a readable ZIP archive.');
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const GTFS_TABLES = new Set<string>([...REQUIRED_FILES, ...OPTIONAL_FILES]);

async function unzipGtfsTables(buffer: ArrayBuffer): Promise<Record<string, string>> {
  if (buffer.byteLength > MAX_ARCHIVE_BYTES) throw new Error('The GTFS archive exceeds the 80 MB compressed-file limit.');
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const eocd = findEndOfCentralDirectory(view);
  const diskNumber = view.getUint16(eocd + 4, true);
  const centralDisk = view.getUint16(eocd + 6, true);
  const entriesOnDisk = view.getUint16(eocd + 8, true);
  const entryCount = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralOffset = view.getUint32(eocd + 16, true);

  if (diskNumber !== 0 || centralDisk !== 0 || entriesOnDisk !== entryCount) throw new Error('Multi-disk ZIP archives are not supported.');
  if (entryCount === 0xffff || centralOffset === 0xffffffff || centralSize === 0xffffffff) throw new Error('ZIP64 archives are not supported by this importer.');
  if (entryCount > 2_000 || centralOffset + centralSize > buffer.byteLength) throw new Error('The ZIP directory is malformed or contains too many entries.');

  const decoder = new TextDecoder();
  const selected = new Map<string, { path: string; method: number; crc: number; compressed: number; expanded: number; localOffset: number; flags: number }>();
  let cursor = centralOffset;
  let declaredExpanded = 0;
  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > buffer.byteLength || view.getUint32(cursor, true) !== 0x02014b50) throw new Error('The ZIP central directory contains an invalid entry.');
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const crc = view.getUint32(cursor + 16, true);
    const compressed = view.getUint32(cursor + 20, true);
    const expanded = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const nameStart = cursor + 46;
    const path = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength)).replace(/\\/g, '/');
    cursor = nameStart + nameLength + extraLength + commentLength;
    if (path.endsWith('/')) continue;
    const baseName = path.split('/').pop()?.toLowerCase() ?? '';
    if (!GTFS_TABLES.has(baseName)) continue;
    if (flags & 1) throw new Error('Encrypted ZIP entries are not supported.');
    if (method !== 0 && method !== 8) throw new Error('The GTFS ZIP uses an unsupported compression method for ' + baseName + '.');
    declaredExpanded += expanded;
    if (declaredExpanded > MAX_EXPANDED_BYTES) throw new Error('The GTFS archive expands beyond the 120 MB safety limit.');
    const previous = selected.get(baseName);
    if (!previous || (!path.includes('/') && previous.path.includes('/'))) {
      selected.set(baseName, { path, method, crc, compressed, expanded, localOffset, flags });
    }
  }

  const output: Record<string, string> = {};
  let expandedTotal = 0;
  for (const [name, entry] of selected) {
    if (entry.localOffset + 30 > buffer.byteLength || view.getUint32(entry.localOffset, true) !== 0x04034b50) throw new Error('Invalid local ZIP header for ' + name + '.');
    const localNameLength = view.getUint16(entry.localOffset + 26, true);
    const localExtraLength = view.getUint16(entry.localOffset + 28, true);
    const dataStart = entry.localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + entry.compressed;
    if (dataEnd > buffer.byteLength) throw new Error('Truncated ZIP data for ' + name + '.');
    const compressedBytes = bytes.subarray(dataStart, dataEnd);
    let fileBytes: Uint8Array;
    if (entry.method === 0) fileBytes = compressedBytes.slice();
    else {
      if (typeof DecompressionStream === 'undefined') throw new Error('This browser does not support DEFLATE ZIP extraction. Try a current Chromium or Firefox browser.');
      const stream = new Blob([compressedBytes]).stream().pipeThrough(new DecompressionStream('deflate-raw' as CompressionFormat));
      fileBytes = new Uint8Array(await new Response(stream).arrayBuffer());
    }
    if (fileBytes.byteLength !== entry.expanded || crc32(fileBytes) !== entry.crc) throw new Error('ZIP integrity check failed for ' + name + '.');
    expandedTotal += fileBytes.byteLength;
    if (expandedTotal > MAX_EXPANDED_BYTES) throw new Error('The extracted GTFS tables exceed the 120 MB safety limit.');
    output[name] = new TextDecoder('utf-8', { fatal: false }).decode(fileBytes);
  }
  return output;
}

/** Read only recognised GTFS text tables from a standard ZIP archive and build a validated static schedule. */
export async function importGtfsZip(buffer: ArrayBuffer, metadata: GtfsImportMetadata): Promise<TransitFeed> {
  const files = await unzipGtfsTables(buffer);
  const sha256 = await sha256Hex(buffer);
  return parseTextFiles(files, { ...metadata, sha256 });
}

function activeServices(feed: TransitFeed, compactDate: string): Set<string> {
  const year = Number(compactDate.slice(0, 4));
  const month = Number(compactDate.slice(4, 6));
  const day = Number(compactDate.slice(6, 8));
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const weekdayIndex = weekday === 0 ? 6 : weekday - 1;
  const active = new Set<string>();
  for (const calendar of feed.calendars) {
    if (compactDate >= calendar.startDate && compactDate <= calendar.endDate && calendar.weekdays[weekdayIndex]) {
      active.add(calendar.serviceId);
    }
  }
  for (const exception of feed.exceptions) {
    if (exception.date !== compactDate) continue;
    if (exception.exceptionType === 1) active.add(exception.serviceId);
    else active.delete(exception.serviceId);
  }
  return active;
}

interface JourneyPathNode {
  connection: TransitConnection;
  previous: JourneyPathNode | null;
}

interface StopLabel {
  arrival: number;
  path: JourneyPathNode | null;
}

/**
 * Earliest-arrival Connection Scan Algorithm for one service date.
 * Transfers use a caller-selected global buffer; feed-specific transfers.txt
 * rules and frequency-based headways are surfaced as import limitations.
 */
export function findScheduledJourney(
  feed: TransitFeed,
  originStopId: string,
  destinationStopId: string,
  serviceDate: string,
  departureInput: string,
  transferBufferMinutes = 3,
): TransitJourney | null {
  if (originStopId === destinationStopId) throw new Error('Choose two different stops.');
  const origin = feed.stops.find((stop) => stop.id === originStopId);
  const destination = feed.stops.find((stop) => stop.id === destinationStopId);
  if (!origin || !destination) throw new Error('The selected origin or destination stop is not in the imported feed.');
  const date = isoToCompact(serviceDate);
  if (!date) throw new Error('Enter a valid service date.');
  const requestedDeparture = parseDepartureInput(departureInput);
  if (requestedDeparture === null) throw new Error('Enter a valid GTFS service time such as 08:30 or 25:15.');
  if (!Number.isFinite(transferBufferMinutes) || transferBufferMinutes < 0 || transferBufferMinutes > 30) {
    throw new Error('The interchange buffer must be between 0 and 30 minutes.');
  }

  const services = activeServices(feed, date);
  if (!services.size) throw new Error('No calendar service is active on ' + serviceDate + ' in this feed.');
  const labels = new Map<string, StopLabel>([[originStopId, { arrival: requestedDeparture, path: null }]]);
  const onboard = new Map<string, Map<string, JourneyPathNode>>();
  const transferBufferSeconds = transferBufferMinutes * 60;
  const transferRules = feed.transferRules ?? [];

  const transferFor = (
    previous: TransitConnection,
    next: TransitConnection,
    fromStopId: string,
    toStopId: string,
  ): TransitTransferRule | null => transferRules.find((rule) =>
    rule.fromStopId === fromStopId && rule.toStopId === toStopId &&
    (!rule.fromRouteId || rule.fromRouteId === previous.routeId) &&
    (!rule.toRouteId || rule.toRouteId === next.routeId) &&
    (!rule.fromTripId || rule.fromTripId === (previous.sourceTripId ?? previous.tripId)) &&
    (!rule.toTripId || rule.toTripId === (next.sourceTripId ?? next.tripId)),
  ) ?? null;

  for (const connection of feed.connections) {
    if (!services.has(connection.serviceId) || connection.departure < requestedDeparture) continue;
    let priorPath: JourneyPathNode | null = null;
    const onTrip = onboard.get(connection.fromStopId)?.get(connection.tripId);
    if (onTrip) {
      priorPath = onTrip;
    } else {
      if (!connection.pickupAllowed) continue;
      const candidates: Array<{ label: StopLabel; previousStopId: string }> = [];
      const directLabel = labels.get(connection.fromStopId);
      if (directLabel) candidates.push({ label: directLabel, previousStopId: connection.fromStopId });
      for (const rule of transferRules) {
        if (rule.toStopId === connection.fromStopId && rule.fromStopId !== connection.fromStopId) {
          const label = labels.get(rule.fromStopId);
          if (label) candidates.push({ label, previousStopId: rule.fromStopId });
        }
      }

      let chosen: StopLabel | null = null;
      for (const candidate of candidates) {
        const { label, previousStopId } = candidate;
        if (!label.path) {
          if (previousStopId !== originStopId) continue;
          if (!chosen || label.arrival < chosen.arrival) chosen = label;
          continue;
        }
        const rule = transferFor(label.path.connection, connection, previousStopId, connection.fromStopId);
        if (rule?.transferType === 3) continue;
        if (previousStopId !== connection.fromStopId && !rule) continue;
        const minimumTransferSeconds = rule?.transferType === 1 ? 0
          : rule?.transferType === 2 ? (rule.minTransferTimeSeconds ?? Infinity)
          : rule?.transferType === 0 ? (rule.minTransferTimeSeconds ?? transferBufferSeconds)
          : transferBufferSeconds;
        if (label.arrival + minimumTransferSeconds > connection.departure) continue;
        if (!chosen || label.arrival > chosen.arrival) chosen = label;
      }
      if (!chosen) continue;
      priorPath = chosen.path;
    }

    const nextPath: JourneyPathNode = { connection, previous: priorPath };
    const atStop = onboard.get(connection.toStopId) ?? new Map<string, JourneyPathNode>();
    atStop.set(connection.tripId, nextPath);
    onboard.set(connection.toStopId, atStop);

    if (connection.dropoffAllowed) {
      const current = labels.get(connection.toStopId);
      if (!current || connection.arrival < current.arrival) {
        labels.set(connection.toStopId, { arrival: connection.arrival, path: nextPath });
      }
    }
  }

  const result = labels.get(destinationStopId);
  if (!result?.path) return null;
  const path: TransitConnection[] = [];
  let pointer: JourneyPathNode | null = result.path;
  while (pointer) {
    path.push(pointer.connection);
    pointer = pointer.previous;
  }
  path.reverse();
  if (!path.length) return null;

  const legs: TransitJourneyLeg[] = [];
  const stopById = new Map(feed.stops.map((stop) => [stop.id, stop]));
  const routeById = new Map(feed.routes.map((route) => [route.id, route]));
  for (const connection of path) {
    const previous = legs[legs.length - 1];
    if (previous && previous.tripId === connection.tripId) {
      previous.toStopId = connection.toStopId;
      previous.toStopName = stopById.get(connection.toStopId)?.name ?? connection.toStopId;
      previous.arrival = connection.arrival;
      previous.stopCount += 1;
    } else {
      const route = routeById.get(connection.routeId);
      legs.push({
        tripId: connection.tripId,
        routeId: connection.routeId,
        routeLabel: route?.shortName || route?.longName || connection.routeId,
        routeType: route?.type ?? -1,
        fromStopId: connection.fromStopId,
        fromStopName: stopById.get(connection.fromStopId)?.name ?? connection.fromStopId,
        toStopId: connection.toStopId,
        toStopName: stopById.get(connection.toStopId)?.name ?? connection.toStopId,
        departure: connection.departure,
        arrival: connection.arrival,
        stopCount: 1,
        frequencyBased: connection.frequencyBased ?? false,
        frequencyExactTimes: connection.frequencyExactTimes ?? true,
        ...(connection.frequencyHeadwaySeconds ? { frequencyHeadwaySeconds: connection.frequencyHeadwaySeconds } : {}),
      });
    }
  }
  const firstDeparture = path[0].departure;
  return {
    serviceDate,
    requestedDeparture,
    firstDeparture,
    arrival: result.arrival,
    totalMinutes: (result.arrival - requestedDeparture) / 60,
    initialWaitMinutes: (firstDeparture - requestedDeparture) / 60,
    transfers: Math.max(0, legs.length - 1),
    legs,
    feedSha256: feed.metadata.sha256,
    transferBufferMinutes,
    frequencyBased: legs.some((leg) => leg.frequencyBased),
    frequencyApproximation: legs.some((leg) => leg.frequencyBased && leg.frequencyExactTimes === false),
  };
}

export function formatGtfsClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const displayHours = hours % 24;
  const suffix = hours >= 24 ? ' +' + Math.floor(hours / 24) + 'd' : '';
  return String(displayHours).padStart(2, '0') + ':' + String(minutes).padStart(2, '0') +
    (seconds ? ':' + String(seconds).padStart(2, '0') : '') + suffix;
}
