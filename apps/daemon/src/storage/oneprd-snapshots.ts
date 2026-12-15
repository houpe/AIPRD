import type Database from 'better-sqlite3';

let store: { db: Database.Database; projectsRoot: string } | undefined;

export function bindSnapshots(db: Database.Database, projectsRoot: string) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS oneprd_snapshots (' +
    'project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, ' +
    'digest TEXT NOT NULL, content_json TEXT NOT NULL, PRIMARY KEY (project_id, digest))',
  );
  store = { db, projectsRoot };
}

export function readSnapshot(projectsRoot: string, projectId: string, digest: string) {
  if (store?.projectsRoot !== projectsRoot || !store.db.open) return;
  return store.db.prepare('SELECT content_json FROM oneprd_snapshots WHERE project_id = ? AND digest = ?')
    .pluck().get(projectId, digest) as string | undefined;
}

export function writeSnapshot(projectsRoot: string, projectId: string, digest: string, content: string) {
  if (store?.projectsRoot !== projectsRoot || !store.db.open) return;
  store.db.prepare(
    'INSERT OR REPLACE INTO oneprd_snapshots (project_id, digest, content_json) ' +
    'SELECT id, ?, ? FROM projects WHERE id = ?',
  ).run(digest, content, projectId);
}
