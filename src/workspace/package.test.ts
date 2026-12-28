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

describe('portable workspace packages', () => {
  it('round-trips a project with schema and integrity metadata', async () => {
    const content = await createWorkspacePackage(project);
    const imported = await readWorkspacePackage(content);
    expect(imported.id).toBe(project.id);
    expect(imported.name).toBe(project.name);
    expect(imported.dataset).toBeNull();
    expect(imported.experiments).toBeNull();
  });

  it('rejects modified package content and unknown schema versions', async () => {
    const content = await createWorkspacePackage(project);
    const changed = content.replace('Toronto baseline', 'Altered baseline');
    await expect(readWorkspacePackage(changed)).rejects.toThrow(/integrity check/);
    await expect(readWorkspacePackage('{"schema":"nexus-research-workspace/999"}')).rejects.toThrow(/Unsupported/);
  });
});
