import type { CityState, ScenarioResult } from '../simulation/types';
import type { GeoDataset } from '../geography/openstreetmap';
import type { TransitFeed } from '../geography/gtfs';

export interface WorkspaceProject {
  id: string;
  name: string;
  updatedAt: string;
  state: CityState;
  dataset: GeoDataset | null;
  experiments: ScenarioResult[] | null;
  /** Imported static GTFS feed; kept optional for backward compatibility with v1 workspaces. */
  transitFeed?: TransitFeed | null;
}

const DATABASE = 'nexus-workspace';
const VERSION = 1;
const STORE = 'projects';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('This browser does not support local project storage.')); return; }
    const request = indexedDB.open(DATABASE, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open local project storage.'));
    request.onblocked = () => reject(new Error('Project storage is blocked by another open NEXUS tab. Close the other tab and retry.'));
  });
}

export async function listProjects(): Promise<WorkspaceProject[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
    request.onsuccess = () => { db.close(); resolve((request.result as WorkspaceProject[]).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))); };
    request.onerror = () => { db.close(); reject(request.error ?? new Error('Could not read saved projects.')); };
  });
}

export async function saveProject(project: WorkspaceProject): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(project);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error ?? new Error('Could not save project.')); };
    tx.onabort = () => { db.close(); reject(tx.error ?? new Error('Project save was cancelled.')); };
  });
}

export async function deleteProject(id: string): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error ?? new Error('Could not delete project.')); };
  });
}
