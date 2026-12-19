import JSZip from 'jszip';
import {
  CloudBackupItem,
  FolderItem,
  LIMITS,
  NoteItem,
  clampTags,
  generateSafeId,
} from '../types/workspace';
import {
  downloadTextFile,
  formatMarkdownExport,
  formatStandaloneHtmlExport,
  slugifyFilename,
} from './markdown';

export interface WorkspaceArchivePayload {
  version: 1;
  exportedAt: string;
  folders: Array<{
    id: string;
    name: string;
    parentId: string | null;
    createdAt: number;
    updatedAt: number;
  }>;
  notes: Array<{
    id: string;
    folderId: string | null;
    title: string;
    content: string;
    tags: string[];
    isPinned: boolean;
    createdAt: number;
    updatedAt: number;
  }>;
}

interface ArchiveManifest {
  format: 'folio-archive-v1';
  exportedAt: string;
  folderCount: number;
  noteCount: number;
  checksum: string;
  data: WorkspaceArchivePayload;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(view: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return copy.buffer;
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', toArrayBuffer(bytes));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function deriveKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(new TextEncoder().encode(passphrase)),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations: 120_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export function buildPayload(
  folders: FolderItem[],
  notes: NoteItem[]
): WorkspaceArchivePayload {
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    folders: folders.map((f) => ({
      id: f.id,
      name: f.name.slice(0, LIMITS.FOLDER_NAME_MAX),
      parentId: f.parentId,
      createdAt: f.createdAt,
      updatedAt: f.updatedAt,
    })),
    notes: notes.map((n) => ({
      id: n.id,
      folderId: n.folderId,
      title: n.title.slice(0, LIMITS.NOTE_TITLE_MAX) || 'Untitled',
      content: n.content.slice(0, LIMITS.NOTE_CONTENT_MAX),
      tags: clampTags(n.tags),
      isPinned: Boolean(n.isPinned),
      createdAt: n.createdAt,
      updatedAt: n.updatedAt,
    })),
  };
}

export async function prepareCloudBackupFields(
  folders: FolderItem[],
  notes: NoteItem[],
  label: string,
  passphrase?: string
): Promise<{
  label: string;
  noteCount: number;
  folderCount: number;
  byteSize: number;
  encrypted: boolean;
  checksum: string;
  iv: string;
  salt: string;
  archiveData: string;
}> {
  const payload = buildPayload(folders, notes);
  const serialized = JSON.stringify(payload);
  const plainBytes = new TextEncoder().encode(serialized);

  if (plainBytes.byteLength > LIMITS.BACKUP_BYTE_MAX) {
    throw new Error(
      'Workspace exceeds the 900 KB cloud snapshot limit. Export a local ZIP archive instead.'
    );
  }

  const checksum = await sha256Hex(serialized);
  const cleanLabel = label.trim().slice(0, LIMITS.BACKUP_LABEL_MAX) || 'Workspace backup';

  let encrypted = false;
  let iv = '';
  let salt = '';
  let archiveData = '';

  if (passphrase && passphrase.trim().length > 0) {
    const saltBytes = crypto.getRandomValues(new Uint8Array(16));
    const ivBytes = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(passphrase, saltBytes);
    const cipherBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(ivBytes) },
      key,
      toArrayBuffer(plainBytes)
    );
    encrypted = true;
    salt = bytesToBase64(saltBytes);
    iv = bytesToBase64(ivBytes);
    archiveData = bytesToBase64(new Uint8Array(cipherBuf));
  } else {
    archiveData = bytesToBase64(plainBytes);
  }

  if (archiveData.length > LIMITS.BACKUP_ARCHIVE_MAX) {
    throw new Error(
      'Encoded backup exceeds the cloud snapshot size limit. Export a local ZIP archive instead.'
    );
  }

  return {
    label: cleanLabel,
    noteCount: payload.notes.length,
    folderCount: payload.folders.length,
    byteSize: plainBytes.byteLength,
    encrypted,
    checksum,
    iv,
    salt,
    archiveData,
  };
}

export async function decodeCloudBackup(
  backup: CloudBackupItem,
  passphrase?: string
): Promise<{ payload: WorkspaceArchivePayload; checksumValid: boolean }> {
  let serialized = '';

  if (backup.encrypted) {
    if (!passphrase || !passphrase.trim()) {
      throw new Error('This backup is encrypted. Enter your passphrase to restore it.');
    }
    try {
      const saltBytes = base64ToBytes(backup.salt);
      const ivBytes = base64ToBytes(backup.iv);
      const cipherBytes = base64ToBytes(backup.archiveData);
      const key = await deriveKey(passphrase, saltBytes);
      const plainBuf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: toArrayBuffer(ivBytes) },
        key,
        toArrayBuffer(cipherBytes)
      );
      serialized = new TextDecoder().decode(plainBuf);
    } catch {
      throw new Error('Unable to decrypt backup. Double-check your passphrase.');
    }
  } else {
    serialized = new TextDecoder().decode(base64ToBytes(backup.archiveData));
  }

  const computed = await sha256Hex(serialized);
  const checksumValid = computed === backup.checksum;
  if (!checksumValid) {
    throw new Error('Backup integrity check failed (SHA-256 mismatch).');
  }

  const parsed = JSON.parse(serialized) as WorkspaceArchivePayload;
  if (!parsed || !Array.isArray(parsed.folders) || !Array.isArray(parsed.notes)) {
    throw new Error('Backup payload structure is invalid.');
  }
  return { payload: parsed, checksumValid };
}

function getFolderPathSegments(folderId: string | null, folderMap: Map<string, FolderItem>): string[] {
  const parts: string[] = [];
  let cursor = folderId;
  let guard = 0;
  while (cursor && guard < 16) {
    const f = folderMap.get(cursor);
    if (!f) break;
    parts.unshift(slugifyFilename(f.name));
    cursor = f.parentId;
    guard++;
  }
  return parts;
}

export async function exportWorkspaceZip(options: {
  folders: FolderItem[];
  notes: NoteItem[];
  includeHtml: boolean;
  darkTheme: boolean;
  getFolderPathLabel: (folderId: string | null) => string;
}): Promise<{ filename: string; byteSize: number }> {
  const { folders, notes, includeHtml, darkTheme, getFolderPathLabel } = options;
  const zip = new JSZip();
  const folderMap = new Map(folders.map((f) => [f.id, f]));

  const payload = buildPayload(folders, notes);
  const checksum = await sha256Hex(JSON.stringify(payload));
  const manifest: ArchiveManifest = {
    format: 'folio-archive-v1',
    exportedAt: payload.exportedAt,
    folderCount: payload.folders.length,
    noteCount: payload.notes.length,
    checksum,
    data: payload,
  };

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));

  const usedMdPaths = new Set<string>();
  const usedHtmlPaths = new Set<string>();

  const uniquePath = (used: Set<string>, dir: string, base: string, ext: string): string => {
    let candidate = `${dir}/${base}.${ext}`;
    let counter = 2;
    while (used.has(candidate)) {
      candidate = `${dir}/${base}-${counter}.${ext}`;
      counter++;
    }
    used.add(candidate);
    return candidate;
  };

  for (const note of notes) {
    const segments = getFolderPathSegments(note.folderId, folderMap);
    const mdDir = segments.length > 0 ? `notes/${segments.join('/')}` : 'notes/unfiled';
    const baseName = slugifyFilename(note.title);
    const folderLabel = getFolderPathLabel(note.folderId);

    zip.file(
      uniquePath(usedMdPaths, mdDir, baseName, 'md'),
      formatMarkdownExport(note, folderLabel)
    );

    if (includeHtml) {
      const htmlDir = segments.length > 0 ? `html/${segments.join('/')}` : 'html/unfiled';
      zip.file(
        uniquePath(usedHtmlPaths, htmlDir, baseName, 'html'),
        formatStandaloneHtmlExport(note, folderLabel, darkTheme)
      );
    }
  }

  zip.file(
    'README.txt',
    [
      'Folio Workspace Archive',
      `Exported: ${payload.exportedAt}`,
      `Folders: ${payload.folders.length}`,
      `Notes: ${payload.notes.length}`,
      `SHA-256: ${checksum}`,
      '',
      'You can restore this archive anytime inside Folio under Sync & Backup -> Import Archive.',
      'Individual Markdown files live under /notes with YAML frontmatter.',
      includeHtml ? 'Standalone styled HTML versions live under /html.' : '',
    ]
      .filter(Boolean)
      .join('\n')
  );

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const dateStamp = new Date().toISOString().slice(0, 10);
  const filename = `folio-workspace-${dateStamp}.zip`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return { filename, byteSize: blob.size };
}

export async function importWorkspaceArchiveFile(file: File): Promise<{
  payload: WorkspaceArchivePayload;
  sourceLabel: string;
}> {
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.json')) {
    const text = await file.text();
    const parsed = JSON.parse(text) as Partial<ArchiveManifest & WorkspaceArchivePayload>;
    if (parsed.format === 'folio-archive-v1' && parsed.data) {
      const check = await sha256Hex(JSON.stringify(parsed.data));
      if (parsed.checksum && check !== parsed.checksum) {
        throw new Error('Archive checksum mismatch — file may be corrupted.');
      }
      return { payload: sanitizePayload(parsed.data), sourceLabel: file.name };
    }
    if (Array.isArray(parsed.folders) && Array.isArray(parsed.notes)) {
      return {
        payload: sanitizePayload(parsed as WorkspaceArchivePayload),
        sourceLabel: file.name,
      };
    }
    throw new Error('Unrecognized JSON archive format.');
  }

  if (lower.endsWith('.zip')) {
    const zip = await JSZip.loadAsync(file);
    const manifestEntry = zip.file('manifest.json');
    if (manifestEntry) {
      const manifestText = await manifestEntry.async('text');
      const manifest = JSON.parse(manifestText) as ArchiveManifest;
      if (manifest.format === 'folio-archive-v1' && manifest.data) {
        const computed = await sha256Hex(JSON.stringify(manifest.data));
        if (manifest.checksum && computed !== manifest.checksum) {
          throw new Error('ZIP archive checksum mismatch — file may be corrupted.');
        }
        return { payload: sanitizePayload(manifest.data), sourceLabel: file.name };
      }
    }

    // Fallback: import raw .md files from any ZIP folder structure
    const folderIdByPath = new Map<string, string>();
    const folders: WorkspaceArchivePayload['folders'] = [];
    const notes: WorkspaceArchivePayload['notes'] = [];
    const now = Date.now();

    const mdEntries = Object.values(zip.files).filter(
      (entry) => !entry.dir && entry.name.toLowerCase().endsWith('.md')
    );
    if (mdEntries.length === 0) {
      throw new Error('No manifest.json or .md files found inside the ZIP archive.');
    }

    for (const entry of mdEntries) {
      const content = await entry.async('text');
      const parts = entry.name.split('/').filter(Boolean);
      const fileName = parts.pop() || 'note.md';
      const dirParts = parts[0] === 'notes' ? parts.slice(1) : parts;

      let parentId: string | null = null;
      let runningPath = '';
      for (const seg of dirParts) {
        if (seg.toLowerCase() === 'unfiled') continue;
        runningPath = runningPath ? `${runningPath}/${seg}` : seg;
        let existingId = folderIdByPath.get(runningPath);
        if (!existingId) {
          existingId = generateSafeId('fld');
          folderIdByPath.set(runningPath, existingId);
          folders.push({
            id: existingId,
            name: seg.replace(/[-_]+/g, ' ').slice(0, LIMITS.FOLDER_NAME_MAX),
            parentId,
            createdAt: now,
            updatedAt: now,
          });
        }
        parentId = existingId;
      }

      const rawTitle = fileName.replace(/\.md$/i, '').replace(/[-_]+/g, ' ');
      const title = rawTitle.trim().slice(0, LIMITS.NOTE_TITLE_MAX) || 'Imported note';

      notes.push({
        id: generateSafeId('note'),
        folderId: parentId,
        title,
        content: content.slice(0, LIMITS.NOTE_CONTENT_MAX),
        tags: ['imported'],
        isPinned: false,
        createdAt: now,
        updatedAt: now,
      });
    }

    return {
      payload: sanitizePayload({ version: 1, exportedAt: new Date(now).toISOString(), folders, notes }),
      sourceLabel: file.name,
    };
  }

  throw new Error('Please select a Folio .zip or .json archive file.');
}

function sanitizePayload(raw: WorkspaceArchivePayload): WorkspaceArchivePayload {
  const now = Date.now();
  const folderIdMap = new Map<string, string>();
  const folders: WorkspaceArchivePayload['folders'] = [];

  for (const f of raw.folders.slice(0, 200)) {
    const safeId =
      typeof f.id === 'string' && LIMITS.ID_PATTERN.test(f.id) && f.id.length <= LIMITS.ID_MAX
        ? f.id
        : generateSafeId('fld');
    folderIdMap.set(f.id, safeId);
  }

  for (const f of raw.folders.slice(0, 200)) {
    const id = folderIdMap.get(f.id) || generateSafeId('fld');
    const parentId = f.parentId && folderIdMap.has(f.parentId) ? folderIdMap.get(f.parentId)! : null;
    folders.push({
      id,
      name: String(f.name || 'Folder').trim().slice(0, LIMITS.FOLDER_NAME_MAX) || 'Folder',
      parentId: parentId === id ? null : parentId,
      createdAt: typeof f.createdAt === 'number' ? f.createdAt : now,
      updatedAt: typeof f.updatedAt === 'number' ? f.updatedAt : now,
    });
  }

  const notes: WorkspaceArchivePayload['notes'] = raw.notes.slice(0, 500).map((n) => ({
    id:
      typeof n.id === 'string' && LIMITS.ID_PATTERN.test(n.id) && n.id.length <= LIMITS.ID_MAX
        ? n.id
        : generateSafeId('note'),
    folderId: n.folderId && folderIdMap.has(n.folderId) ? folderIdMap.get(n.folderId)! : null,
    title: String(n.title || 'Untitled').trim().slice(0, LIMITS.NOTE_TITLE_MAX) || 'Untitled',
    content: String(n.content || '').slice(0, LIMITS.NOTE_CONTENT_MAX),
    tags: Array.isArray(n.tags) ? clampTags(n.tags.map(String)) : [],
    isPinned: Boolean(n.isPinned),
    createdAt: typeof n.createdAt === 'number' ? n.createdAt : now,
    updatedAt: typeof n.updatedAt === 'number' ? n.updatedAt : now,
  }));

  return {
    version: 1,
    exportedAt: raw.exportedAt || new Date(now).toISOString(),
    folders,
    notes,
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function exportSingleNoteMarkdown(note: NoteItem, folderPath: string) {
  downloadTextFile(
    `${slugifyFilename(note.title)}.md`,
    formatMarkdownExport(note, folderPath),
    'text/markdown;charset=utf-8'
  );
}

export function exportSingleNoteHtml(note: NoteItem, folderPath: string, darkTheme: boolean) {
  downloadTextFile(
    `${slugifyFilename(note.title)}.html`,
    formatStandaloneHtmlExport(note, folderPath, darkTheme),
    'text/html;charset=utf-8'
  );
}
