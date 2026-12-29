import { describe, expect, it } from 'vitest';
import {
  describeTransitRouteType,
  findScheduledJourney,
  formatGtfsClock,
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
    'weekday,20261228,2',
  ].join('\n'),
  'shapes.txt': [
    'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence',
    'shape-bus,43.6500,-79.3800,1',
    'shape-bus,43.6600,-79.3700,2',
    'shape-bus,43.6700,-79.3600,3',
  ].join('\n'),
};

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

  it('requires the essential static schedule tables and a service calendar', async () => {
    await expect(parseGtfsTextFiles({ 'agency.txt': files['agency.txt'] }, { fileName: 'empty.zip' }))
      .rejects.toThrow(/missing required GTFS tables/i);
    const noCalendar = { ...files };
    delete (noCalendar as Record<string, string>)['calendar.txt'];
    delete (noCalendar as Record<string, string>)['calendar_dates.txt'];
    await expect(parseGtfsTextFiles(noCalendar, { fileName: 'no-calendar.zip' }))
      .rejects.toThrow(/service calendar is required/i);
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
    expect(findScheduledJourney(feed, 'A', 'D', '2026-12-28', '08:30', 3)).not.toBeNull();
    expect(findScheduledJourney(feed, 'A', 'D', '2026-12-28', '08:30', 3)?.legs[0].tripId).toBe('bus-1');
  });

  it('returns no itinerary where service is inactive and rejects invalid requests', async () => {
    const feed = await makeFeed();
    expect(findScheduledJourney(feed, 'A', 'D', '2026-12-29', '23:59', 3)).toBeNull();
    expect(() => findScheduledJourney(feed, 'A', 'A', '2026-12-28', '08:30')).toThrow(/different stops/i);
    expect(() => findScheduledJourney(feed, 'A', 'D', '2026-02-30', '08:30')).toThrow(/valid service date/i);
    expect(() => findScheduledJourney(feed, 'A', 'D', '2026-12-28', '48:30')).toThrow(/valid GTFS service time/i);
  });
});

describe('GTFS time and labels', () => {
  it('parses extended service-day clock values and formats the next day', () => {
    expect(parseGtfsTime('25:15:00')).toBe(25 * 3600 + 15 * 60);
    expect(parseGtfsTime('100:00:00')).toBeNull();
    expect(parseDepartureInput('25:15')).toBe(25 * 3600 + 15 * 60);
    expect(parseDepartureInput('48:00')).toBeNull();
    expect(formatGtfsClock(25 * 3600 + 15 * 60)).toBe('01:15 +1d');
    expect(describeTransitRouteType(3)).toBe('Bus');
  });
});
