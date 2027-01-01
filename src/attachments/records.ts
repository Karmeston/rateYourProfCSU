import { inlinePreviewMimeTypes, type SupplementFile } from '../../shared/community.ts';

type StoredFileRow = {
  id: string;
  supplement_id: string;
  original_name: string;
  content_type: string;
  size_bytes: number;
  created_at: string;
  sha256?: string;
};

export type StoredFileAccess = {
  id: string;
  supplement_id: string;
  course_id: number;
  visitor_id: string;
  r2_key: string;
  original_name: string;
  content_type: string;
  size_bytes: number;
  sha256: string;
  status: string;
  withdrawn_at: string | null;
  is_listed: number;
  deleted_at: string | null;
};

export function formatSupplementFile(
  row: Omit<StoredFileRow, 'supplement_id'>,
  includeHash = false,
): SupplementFile {
  return {
    id: row.id,
    originalName: row.original_name,
    contentType: row.content_type,
    sizeBytes: row.size_bytes,
    previewable: inlinePreviewMimeTypes.has(row.content_type),
    created_at: row.created_at,
    ...(includeHash && row.sha256 ? { sha256: row.sha256 } : {}),
  };
}

export async function listSupplementFiles(
  db: D1Database,
  supplementIds: string[],
  includeHash = false,
) {
  const bySupplement = new Map<string, SupplementFile[]>();
  if (!supplementIds.length) return bySupplement;
  const rows = await db
    .prepare(
      `SELECT id, supplement_id, original_name, content_type, size_bytes, created_at${includeHash ? ', sha256' : ''}
      FROM course_supplement_files
      WHERE supplement_id IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL AND storage_state='ready'
      ORDER BY position ASC, created_at ASC, id ASC`,
    )
    .bind(JSON.stringify(supplementIds))
    .all<StoredFileRow>();
  for (const row of rows.results) {
    const list = bySupplement.get(row.supplement_id) ?? [];
    list.push(formatSupplementFile(row, includeHash));
    bySupplement.set(row.supplement_id, list);
  }
  return bySupplement;
}

export async function readFileRecord(db: D1Database, fileId: string) {
  return db
    .prepare(
      `SELECT f.id, f.supplement_id, f.course_id, f.visitor_id, f.r2_key,
        f.original_name, f.content_type, f.size_bytes, f.sha256, f.deleted_at,
        s.status, s.withdrawn_at, c.is_listed
      FROM course_supplement_files f
      JOIN course_supplements s ON s.id = f.supplement_id
      JOIN courses c ON c.id = f.course_id
      WHERE f.id = ? AND f.storage_state='ready'`,
    )
    .bind(fileId)
    .first<StoredFileAccess>();
}
