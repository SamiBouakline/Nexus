import { describe, expect, it } from 'vitest';
import type { WorkspaceProject } from './projects';
import { createWorkspacePackage, readWorkspacePackage } from './package';

const project: WorkspaceProject = {
  id: 'test-project',
  name: 'Toronto baseline',
  updatedAt: '2026-12-28T12:00:00.000Z',
  state: {} as WorkspaceProject['state'],
  dataset: null,
  experiments: null,
};

const transitFeed: NonNullable<WorkspaceProject['transitFeed']> = {
  metadata: {
    fileName: 'agency-gtfs.zip', sourceUrl: 'https://agency.example/gtfs.zip',
    licence: 'Open data', importedAt: '2026-12-28T12:00:00.000Z',
    sha256: 'feed-hash', agencyNames: ['Example Transit'], agencyTimezones: ['America/Toronto'],
  },
  stops: [{ id: 'A', name: 'Alpha', lat: 43.65, lon: -79.38 }],
  routes: [],
  connections: [],
  shapes: [],
  calendars: [],
  exceptions: [],
  transferRulesPresent: false,
  frequenciesPresent: false,
  counts: { agencies: 1, stops: 1, routes: 0, trips: 0, connections: 0, shapeLines: 0, skippedFrequencyTrips: 0, invalidStopTimeRows: 0 },
  warnings: [],
};

describe('portable workspace packages', () => {
  it('round-trips a project with schema and integrity metadata', async () => {
    const content = await createWorkspacePackage(project);
    const imported = await readWorkspacePackage(content);
    expect(imported.id).toBe(project.id);
    expect(imported.name).toBe(project.name);
    expect(imported.dataset).toBeNull();
    expect(imported.experiments).toBeNull();
  });

  it('round-trips an imported GTFS feed with its source fingerprint', async () => {
    const content = await createWorkspacePackage({ ...project, transitFeed });
    const imported = await readWorkspacePackage(content);
    expect(imported.transitFeed?.metadata.sha256).toBe('feed-hash');
    expect(imported.transitFeed?.stops[0].id).toBe('A');
  });

  it('rejects malformed imported GTFS data in a workspace package', async () => {
    const malformed = { ...project, transitFeed: { metadata: {}, stops: [] } } as unknown as WorkspaceProject;
    await expect(createWorkspacePackage(malformed)).rejects.toThrow(/incomplete/);
  });

  it('rejects modified package content and unknown schema versions', async () => {
    const content = await createWorkspacePackage(project);
    const changed = content.replace('Toronto baseline', 'Altered baseline');
    await expect(readWorkspacePackage(changed)).rejects.toThrow(/integrity check/);
    await expect(readWorkspacePackage('{"schema":"nexus-research-workspace/999"}')).rejects.toThrow(/Unsupported/);
  });
});
