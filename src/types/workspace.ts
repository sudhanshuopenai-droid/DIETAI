export type ViewMode = 'edit' | 'split' | 'preview';
export type SortOption = 'updated' | 'created' | 'title';
export type ThemeMode = 'light' | 'dark';
export type CollectionFilter =
  | { type: 'all' }
  | { type: 'pinned' }
  | { type: 'unfiled' }
  | { type: 'folder'; folderId: string };

export interface FolderItem {
  id: string;
  ownerId: string;
  name: string;
  parentId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface NoteItem {
  id: string;
  ownerId: string;
  folderId: string | null;
  title: string;
  content: string;
  tags: string[];
  isPinned: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface WorkspacePrefs {
  ownerId: string;
  theme: ThemeMode;
  seeded: boolean;
}

export interface CloudBackupItem {
  id: string;
  ownerId: string;
  label: string;
  noteCount: number;
  folderCount: number;
  byteSize: number;
  encrypted: boolean;
  checksum: string;
  iv: string;
  salt: string;
  archiveData: string;
  createdAt: number;
}

/**
 * Validation constants synchronized verbatim with firebase-blueprint.json
 * and firestore.rules.
 */
export const LIMITS = {
  ID_MAX: 128,
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  FOLDER_NAME_MIN: 1,
  FOLDER_NAME_MAX: 80,
  NOTE_TITLE_MIN: 1,
  NOTE_TITLE_MAX: 160,
  NOTE_CONTENT_MAX: 200000,
  TAGS_MAX_COUNT: 15,
  TAG_MIN: 1,
  TAG_MAX: 32,
  BACKUP_LABEL_MAX: 80,
  BACKUP_ARCHIVE_MAX: 750000,
  BACKUP_BYTE_MAX: 900000,
  FIRESTORE_QUERY_LIMIT: 250,
  BACKUPS_QUERY_LIMIT: 20,
} as const;

export function generateSafeId(prefix: string): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  const raw = `${prefix}-${random}`.replace(/[^a-zA-Z0-9_-]/g, '');
  return raw.slice(0, LIMITS.ID_MAX);
}

export function normalizeTag(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, LIMITS.TAG_MAX);
}

export function clampTags(tags: string[]): string[] {
  const unique: string[] = [];
  for (const raw of tags) {
    const clean = normalizeTag(raw);
    if (clean.length >= LIMITS.TAG_MIN && !unique.includes(clean)) {
      unique.push(clean);
    }
    if (unique.length >= LIMITS.TAGS_MAX_COUNT) break;
  }
  return unique;
}
