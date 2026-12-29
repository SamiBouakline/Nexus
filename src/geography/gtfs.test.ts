import { describe, expect, it } from 'vitest';
import {
  describeTransitRouteType,
  findScheduledJourney,
  formatGtfsClock,
  importGtfsZip,
  parseDepartureInput,
  parseGtfsTextFiles,
  parseGtfsTime,
} from './gtfs';

const files = {
  'agency.txt': [
    'agency_id,agency_name,agency_url,agency_timezone',
    'agency-1,"North, Transit",https://transit.example,America/Toronto',
  ].join('\n'),
  'stops.txt': [
    'stop_id,stop_name,stop_lat,stop_lon,location_type',
    'A,Alpha Station,43.6500,-79.3800,0',
    'B,Beta Station,43.6600,-79.3700,0',
    'C,Gamma Station,43.6700,-79.3600,0',
    'D,Delta Station,43.6800,-79.3500,0',
  ].join('\n'),
  'routes.txt': [
    'route_id,agency_id,route_short_name,route_long_name,route_type,route_color,route_text_color',
    'bus,agency-1,12,Harbour bus,3,246B52,FFFFFF',
    'rail,agency-1,1,North line,1,315D8C,FFFFFF',
  ].join('\n'),
  'trips.txt': [
    'route_id,service_id,trip_id,shape_id',
    'bus,weekday,bus-1,shape-bus',
    'rail,weekday,rail-too-soon,',
    'rail,weekday,rail-valid,',
    'bus,sunday,sunday-trip,',
  ].join('\n'),
  'stop_times.txt': [
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type',
    'bus-1,08:35:00,08:35:00,A,1,0,0',
    'bus-1,08:45:00,08:45:00,B,2,0,0',
    'bus-1,09:00:00,09:00:00,C,3,0,0',
    'rail-too-soon,08:47:00,08:47:00,B,1,0,0',
    'rail-too-soon,08:55:00,08:55:00,D,2,0,0',
    'rail-valid,08:50:00,08:50:00,B,1,0,0',
    'rail-valid,08:57:00,08:57:00,D,2,0,0',
    'sunday-trip,25:15:00,25:15:00,C,1,0,0',
    'sunday-trip,25:25:00,25:25:00,D,2,0,0',
  ].join('\n'),
  'calendar.txt': [
    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
    'weekday,1,1,1,1,1,0,0,20261201,20261231',
    'sunday,0,0,0,0,0,0,0,20261201,20261231',
  ].join('\n'),
  'calendar_dates.txt': [
    'service_id,date,exception_type',
    'sunday,20261227,1',
    'weekday,20261229,2',
  ].join('\n'),
  'shapes.txt': [
    'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence',
    'shape-bus,43.6500,-79.3800,1',
    'shape-bus,43.6600,-79.3700,2',
    'shape-bus,43.6700,-79.3600,3',
  ].join('\n'),
};


function storedZip(entries: Record<string, string>): ArrayBuffer {
  const encoder = new TextEncoder();
  const crcTable = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
    crcTable[index] = value >>> 0;
  }
  const checksum = (bytes: Uint8Array) => {
    let crc = 0xffffffff;
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  };
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;
  let centralSize = 0;
  const entriesArray = Object.entries(entries);
  for (const [name, value] of entriesArray) {
    const nameBytes = encoder.encode(name);
    const data = encoder.encode(value);
    const crc = checksum(data);
    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(8, 0, true);
    localView.setUint32(14, crc, true);
    localView.setUint32(18, data.length, true);
    localView.setUint32(22, data.length, true);
    localView.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);
    localParts.push(local);

    const central = new Uint8Array(46 + nameBytes.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, data.length, true);
    centralView.setUint32(24, data.length, true);
    centralView.setUint16(28, nameBytes.length, true);
    centralView.setUint32(42, localOffset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);
    localOffset += local.length;
    centralSize += central.length;
  }
  const directoryOffset = localOffset;
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, entriesArray.length, true);
  endView.setUint16(10, entriesArray.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, directoryOffset, true);
  const result = new Uint8Array(directoryOffset + centralSize + end.length);
  let offset = 0;
  for (const part of [...localParts, ...centralParts, end]) {
    result.set(part, offset);
    offset += part.length;
  }
  return result.buffer;
}

async function makeFeed() {
  return parseGtfsTextFiles(files, {
    fileName: 'test-gtfs.zip',
    sourceUrl: 'https://transit.example/gtfs.zip',
    licence: 'Open data',
    importedAt: '2026-12-28T12:00:00.000Z',
    sha256: 'abc123',
  });
}

describe('GTFS schedule ingestion', () => {
  it('parses quoted CSV fields, route shapes and service metadata', async () => {
    const feed = await makeFeed();
    expect(feed.metadata.agencyNames).toEqual(['North, Transit']);
    expect(feed.metadata.agencyTimezones).toEqual(['America/Toronto']);
    expect(feed.stops).toHaveLength(4);
    expect(feed.routes).toHaveLength(2);
    expect(feed.connections).toHaveLength(5);
    expect(feed.shapes).toHaveLength(1);
    expect(feed.counts.connections).toBe(5);
  });

  it('extracts recognised tables from ZIP archives and verifies entry checksums', async () => {
    const minimal = {
      'agency.txt': files['agency.txt'],
      'stops.txt': files['stops.txt'],
      'routes.txt': files['routes.txt'],
      'trips.txt': files['trips.txt'],
      'stop_times.txt': files['stop_times.txt'],
      'calendar.txt': files['calendar.txt'],
      'calendar_dates.txt': files['calendar_dates.txt'],
    };
    const archive = storedZip(minimal);
    const feed = await importGtfsZip(archive, { fileName: 'stored-gtfs.zip' });
    expect(feed.counts.connections).toBe(5);
    const corrupted = archive.slice(0);
    new Uint8Array(corrupted)[45] ^= 0x01;
    await expect(importGtfsZip(corrupted, { fileName: 'corrupt-gtfs.zip' })).rejects.toThrow(/integrity check failed/i);
  });

  it('rejects malformed ZIP uploads', async () => {
    await expect(importGtfsZip(new Uint8Array([1, 2, 3, 4]).buffer, { fileName: 'not-a-zip.zip' }))
      .rejects.toThrow(/not a readable ZIP/i);
  });

  it('requires the essential static schedule tables and a service calendar', async () => {
    await expect(parseGtfsTextFiles({ 'agency.txt': files['agency.txt'] }, { fileName: 'empty.zip' }))
      .rejects.toThrow(/missing required GTFS tables/i);
    const noCalendar = { ...files };
    delete (noCalendar as Record<string, string>)['calendar.txt'];
    delete (noCalendar as Record<string, string>)['calendar_dates.txt'];
    await expect(parseGtfsTextFiles(noCalendar, { fileName: 'no-calendar.zip' }))
      .rejects.toThrow(/service calendar is required/i);
  });

  it('excludes a whole trip when a stop-time is malformed instead of bridging across it', async () => {
    const amended = {
      ...files,
      'stop_times.txt': files['stop_times.txt'] + '\nbus-1,09:10:00,09:10:00,UNKNOWN,4,0,0',
    };
    const feed = await parseGtfsTextFiles(amended, { fileName: 'invalid-stop-time.zip' });
    expect(feed.connections.some((connection) => connection.tripId === 'bus-1')).toBe(false);
    expect(feed.warnings.some((warning) => warning.includes('Every affected trip was excluded entirely'))).toBe(true);
  });

  it('validates coordinates and ignores non-platform station locations', async () => {
    const amended = {
      ...files,
      'stops.txt': files['stops.txt'] + '\nBAD,Bad latitude,91,-79,0\nSTATION,Parent station,43.6,-79.3,1',
    };
    const feed = await parseGtfsTextFiles(amended, { fileName: 'stops.zip' });
    expect(feed.stops.some((stop) => stop.id === 'BAD' || stop.id === 'STATION')).toBe(false);
    expect(feed.warnings.some((warning) => warning.includes('stop rows were skipped'))).toBe(true);
  });

  it('expands frequency-based service windows and labels exact_times=0 as approximate', async () => {
    const amended = {
      ...files,
      'frequencies.txt': [
        'trip_id,start_time,end_time,headway_secs,exact_times',
        'bus-1,08:30:00,09:00:00,600,0',
      ].join('\\n'),
    };
    const feed = await parseGtfsTextFiles(amended, { fileName: 'frequency-feed.zip' });
    expect(feed.counts.expandedFrequencyDepartures).toBe(3);
    expect(feed.counts.approximateFrequencyDepartures).toBe(3);
    expect(feed.connections.filter((connection) => connection.frequencyBased)).toHaveLength(6);
    const journey = findScheduledJourney(feed, 'A', 'B', '2026-12-28', '08:41', 3);
    expect(journey?.frequencyBased).toBe(true);
    expect(journey?.frequencyApproximation).toBe(true);
    expect(journey?.firstDeparture).toBe(8 * 3600 + 50 * 60);
  });

  it('expands exact frequency departures without marking them approximate', async () => {
    const amended = {
      ...files,
      'frequencies.txt': [
        'trip_id,start_time,end_time,headway_secs,exact_times',
        'bus-1,08:30:00,09:00:00,600,1',
      ].join('\\n'),
    };
    const feed = await parseGtfsTextFiles(amended, { fileName: 'exact-frequency-feed.zip' });
    const journey = findScheduledJourney(feed, 'A', 'B', '2026-12-28', '08:41', 3);
    expect(journey?.frequencyBased).toBe(true);
    expect(journey?.frequencyApproximation).toBe(false);
    expect(journey?.firstDeparture).toBe(8 * 3600 + 50 * 60);
  });

  it('applies prohibited and timed transfer rules to trip-to-trip connections', async () => {
    const prohibited = await parseGtfsTextFiles({
      ...files,
      'transfers.txt': [
        'from_stop_id,to_stop_id,from_route_id,to_route_id,transfer_type',
        'B,B,bus,rail,3',
      ].join('\\n'),
    }, { fileName: 'prohibited-transfer.zip' });
    expect(prohibited.transferRules).toHaveLength(1);
    expect(findScheduledJourney(prohibited, 'A', 'D', '2026-12-28', '08:30', 0)).toBeNull();

    const timed = await parseGtfsTextFiles({
      ...files,
      'transfers.txt': [
        'from_stop_id,to_stop_id,from_route_id,to_route_id,transfer_type',
        'B,B,bus,rail,1',
      ].join('\\n'),
    }, { fileName: 'timed-transfer.zip' });
    const journey = findScheduledJourney(timed, 'A', 'D', '2026-12-28', '08:30', 10);
    expect(journey?.legs[1].departure).toBe(8 * 3600 + 47 * 60);
  });

  it('enforces feed-specific minimum transfer time', async () => {
    const feed = await parseGtfsTextFiles({
      ...files,
      'transfers.txt': [
        'from_stop_id,to_stop_id,transfer_type,min_transfer_time',
        'B,B,2,600',
      ].join('\\n'),
    }, { fileName: 'minimum-transfer.zip' });
    expect(findScheduledJourney(feed, 'A', 'D', '2026-12-28', '08:30', 0)).toBeNull();
  });

});

describe('scheduled connection scan', () => {
  it('finds the earliest arrival and respects the selected transfer buffer', async () => {
    const feed = await makeFeed();
    const journey = findScheduledJourney(feed, 'A', 'D', '2026-12-28', '08:30', 3);
    expect(journey).not.toBeNull();
    expect(journey?.legs).toHaveLength(2);
    expect(journey?.legs[0].routeLabel).toBe('12');
    expect(journey?.legs[1].routeLabel).toBe('1');
    expect(journey?.legs[1].departure).toBe(8 * 3600 + 50 * 60);
    expect(journey?.arrival).toBe(8 * 3600 + 57 * 60);
    expect(journey?.transfers).toBe(1);
    expect(journey?.initialWaitMinutes).toBe(5);
  });

  it('allows through-riding without applying a transfer buffer', async () => {
    const feed = await makeFeed();
    const journey = findScheduledJourney(feed, 'A', 'C', '2026-12-28', '08:30', 20);
    expect(journey?.legs).toHaveLength(1);
    expect(journey?.legs[0].tripId).toBe('bus-1');
    expect(journey?.legs[0].toStopId).toBe('C');
  });

  it('applies calendar exceptions and supports service times after midnight', async () => {
    const feed = await makeFeed();
    const journey = findScheduledJourney(feed, 'C', 'D', '2026-12-27', '25:00', 3);
    expect(journey?.arrival).toBe(25 * 3600 + 25 * 60);
    expect(journey?.legs[0].tripId).toBe('sunday-trip');
    expect(findScheduledJourney(feed, 'A', 'D', '2026-12-28', '08:30', 3)?.legs[0].tripId).toBe('bus-1');
  });

  it('returns no itinerary where service is inactive and rejects invalid requests', async () => {
    const feed = await makeFeed();
    expect(() => findScheduledJourney(feed, 'A', 'D', '2026-12-29', '08:30', 3)).toThrow(/no calendar service is active/i);
    expect(() => findScheduledJourney(feed, 'A', 'A', '2026-12-28', '08:30')).toThrow(/different stops/i);
    expect(() => findScheduledJourney(feed, 'A', 'D', '2026-02-30', '08:30')).toThrow(/valid service date/i);
    expect(() => findScheduledJourney(feed, 'A', 'D', '2026-12-28', '100:30')).toThrow(/valid GTFS service time/i);
  });
});

describe('GTFS time and labels', () => {
  it('parses extended service-day clock values and formats the next day', () => {
    expect(parseGtfsTime('25:15:00')).toBe(25 * 3600 + 15 * 60);
    expect(parseGtfsTime('100:00:00')).toBeNull();
    expect(parseDepartureInput('25:15')).toBe(25 * 3600 + 15 * 60);
    expect(parseDepartureInput('100:00')).toBeNull();
    expect(formatGtfsClock(25 * 3600 + 15 * 60)).toBe('01:15 +1d');
    expect(describeTransitRouteType(3)).toBe('Bus');
  });
});
