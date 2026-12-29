import type { WorkspaceProject } from './projects';

const SCHEMA = 'nexus-research-workspace/1.0';
const MAX_PACKAGE_BYTES = 100 * 1024 * 1024;

interface WorkspaceArchive {
  schema: typeof SCHEMA;
  exportedAt: string;
  checksum: string;
  project: WorkspaceProject;
}

function isTransitFeedShape(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const feed = value as Record<string, unknown>;
  const metadata = feed.metadata as Record<string, unknown> | null;
  const counts = feed.counts as Record<string, unknown> | null;
  return !!metadata && typeof metadata === 'object' &&
    typeof metadata.fileName === 'string' &&
    typeof metadata.importedAt === 'string' &&
    Array.isArray(feed.stops) && Array.isArray(feed.routes) &&
    Array.isArray(feed.connections) && Array.isArray(feed.shapes) &&
    Array.isArray(feed.calendars) && Array.isArray(feed.exceptions) &&
    !!counts && typeof counts === 'object' &&
    typeof counts.stops === 'number' && typeof counts.routes === 'number' &&
    typeof counts.trips === 'number' && typeof counts.connections === 'number';
}

async function sha256(value: string): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('This browser does not support secure workspace package verification.');
  const bytes = new TextEncoder().encode(value);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function payloadFor(archive: Omit<WorkspaceArchive, 'checksum'>): string {
  return JSON.stringify({ schema: archive.schema, exportedAt: archive.exportedAt, project: archive.project });
}

function isWorkspaceProject(value: unknown): value is WorkspaceProject {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === 'string' && item.id.length > 0 &&
    typeof item.name === 'string' && item.name.trim().length > 0 &&
    typeof item.updatedAt === 'string' &&
    !!item.state && typeof item.state === 'object' &&
    (item.dataset === null || (!!item.dataset && typeof item.dataset === 'object')) &&
    (item.experiments === null || Array.isArray(item.experiments)) &&
    (item.transitFeed === undefined || item.transitFeed === null || isTransitFeedShape(item.transitFeed));
}

/** Creates a self-contained, versioned workspace package with a SHA-256 integrity checksum. */
export async function createWorkspacePackage(project: WorkspaceProject): Promise<string> {
  if (!isWorkspaceProject(project)) throw new Error('The current workspace is incomplete and cannot be exported.');
  const archive: Omit<WorkspaceArchive, 'checksum'> = { schema: SCHEMA, exportedAt: new Date().toISOString(), project };
  const payload = payloadFor(archive);
  const output = JSON.stringify({ ...archive, checksum: await sha256(payload) }, null, 2);
  if (new TextEncoder().encode(output).byteLength > MAX_PACKAGE_BYTES) {
    throw new Error('This workspace exceeds the 100 MB portable package limit. Remove unusually large imported datasets before exporting.');
  }
  return output;
}

/** Validates package schema and integrity before returning a workspace for import. */
export async function readWorkspacePackage(input: string): Promise<WorkspaceProject> {
  if (new TextEncoder().encode(input).byteLength > MAX_PACKAGE_BYTES) {
    throw new Error('Workspace packages larger than 100 MB are not accepted.');
  }
  let parsed: unknown;
  try { parsed = JSON.parse(input); }
  catch { throw new Error('The selected file is not a valid NEXUS workspace package.'); }
  if (!parsed || typeof parsed !== 'object') throw new Error('The workspace package is empty or invalid.');
  const archive = parsed as Partial<WorkspaceArchive>;
  if (archive.schema !== SCHEMA) throw new Error('Unsupported workspace package version. Expected ' + SCHEMA + '.');
  if (typeof archive.exportedAt !== 'string' || typeof archive.checksum !== 'string' || !isWorkspaceProject(archive.project)) {
    throw new Error('The workspace package is missing required fields or has an invalid project structure.');
  }
  const expected = await sha256(payloadFor({ schema: SCHEMA, exportedAt: archive.exportedAt, project: archive.project }));
  if (expected !== archive.checksum) throw new Error('Workspace integrity check failed. The file may have been changed or corrupted.');
  return archive.project;
}
