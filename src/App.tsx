import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Archive,
  Copy,
  Download,
  FileCode2,
  FilePlus2,
  FileText,
  Inbox,
  LogIn,
  LogOut,
  Maximize2,
  Menu,
  Minimize2,
  Moon,
  MoreHorizontal,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Search,
  ShieldCheck,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { FolderTree } from './components/FolderTree';
import { GraphView } from './components/GraphView';
import { MarkdownEditorPane } from './components/MarkdownEditorPane';
import { SearchModal } from './components/SearchModal';
import { SyncBackupModal } from './components/SyncBackupModal';
import {
  WorkspaceArchivePayload,
  decodeCloudBackup,
  exportSingleNoteHtml,
  exportSingleNoteMarkdown,
  prepareCloudBackupFields,
} from './lib/backup';
import {
  OperationType,
  auth,
  db,
  getFirestoreUpgradeUrl,
  handleFirestoreError,
  isQuotaExceededError,
  signInWithGoogle,
  signOutUser,
} from './lib/firebase';
import {
  extractExcerpt,
  extractSearchSnippet,
  extractWikiLinks,
  formatMarkdownExport,
  formatRelativeTime,
  formatStandaloneHtmlExport,
} from './lib/markdown';
import { buildStarterWorkspace } from './lib/seedData';
import {
  CloudBackupItem,
  CollectionFilter,
  FolderItem,
  LIMITS,
  NoteItem,
  SortOption,
  ThemeMode,
  ViewMode,
  clampTags,
  generateSafeId,
} from './types/workspace';

const LOCAL_STORAGE_KEY = 'folio-local-workspace-v1';

function tsToMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number') return val;
  if (val && typeof val === 'object' && 'seconds' in val) {
    const s = (val as { seconds: number }).seconds;
    return s * 1000;
  }
  return Date.now();
}

function loadLocalWorkspace(): { folders: FolderItem[]; notes: NoteItem[] } {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { folders?: FolderItem[]; notes?: NoteItem[] };
      if (Array.isArray(parsed.folders) && Array.isArray(parsed.notes)) {
        return { folders: parsed.folders, notes: parsed.notes };
      }
    }
  } catch {
    // ignore corrupted local storage
  }
  return buildStarterWorkspace('local');
}

function saveLocalWorkspace(folders: FolderItem[], notes: NoteItem[]) {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify({ folders, notes }));
  } catch {
    // ignore quota errors
  }
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [folders, setFolders] = useState<FolderItem[]>(() => loadLocalWorkspace().folders);
  const [notes, setNotes] = useState<NoteItem[]>(() => loadLocalWorkspace().notes);
  const [loadingCloud, setLoadingCloud] = useState(false);

  const [collectionFilter, setCollectionFilter] = useState<CollectionFilter>({ type: 'all' });
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortOption, setSortOption] = useState<SortOption>('updated');
  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<string>>(
    () => new Set(['fld-guides', 'fld-engineering'])
  );
  const [activeNoteId, setActiveNoteId] = useState<string | null>(() => {
    const initial = loadLocalWorkspace().notes;
    return initial[0]?.id ?? null;
  });

  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [showGraph, setShowGraph] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [noteListOpen, setNoteListOpen] = useState(true);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

  const [theme, setTheme] = useState<ThemeMode>(() =>
    document.documentElement.classList.contains('dark') ? 'dark' : 'light'
  );

  const [backups, setBackups] = useState<CloudBackupItem[]>([]);
  const [backupsLoading, setBackupsLoading] = useState(false);

  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'local'>('local');
  const [toast, setToast] = useState<{ message: string; tone: 'info' | 'error' } | null>(null);
  const [quotaNotice, setQuotaNotice] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingWritesRef = useRef<
    Map<string, Partial<Pick<NoteItem, 'title' | 'content' | 'tags'>>>
  >(new Map());
  const saveTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  const notify = useCallback((message: string, tone: 'info' | 'error' = 'info') => {
    setToast({ message, tone });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const reportError = useCallback(
    (err: unknown, op: OperationType, path: string | null) => {
      if (isQuotaExceededError(err)) {
        setQuotaNotice(
          'Daily Firestore free-tier quota reached. Changes will remain visible locally until midnight Pacific.'
        );
        notify('Cloud quota exceeded — try again tomorrow or export a ZIP backup.', 'error');
        return;
      }
      handleFirestoreError(err, op, path);
    },
    [notify]
  );

  // Sync theme class on <html>
  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    try {
      localStorage.setItem('folio-theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // Subscribe to Firebase Auth
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        const local = loadLocalWorkspace();
        setFolders(local.folders);
        setNotes(local.notes);
        setBackups([]);
        setSaveStatus('local');
        setActiveNoteId((prev) =>
          local.notes.some((n) => n.id === prev) ? prev : local.notes[0]?.id ?? null
        );
      }
    });
    return unsub;
  }, []);

  // Persist local guest workspace to localStorage when signed out
  useEffect(() => {
    if (authReady && !user) {
      saveLocalWorkspace(folders, notes);
    }
  }, [authReady, user, folders, notes]);

  // Live Firestore subscriptions when authenticated (strictly gated & bounded)
  const uid = user?.uid;
  useEffect(() => {
    if (!authReady || !uid) return;
    setLoadingCloud(true);
    setSaveStatus('saved');

    const foldersQ = query(
      collection(db, 'folders'),
      where('ownerId', '==', uid),
      limit(LIMITS.FIRESTORE_QUERY_LIMIT)
    );
    const notesQ = query(
      collection(db, 'notes'),
      where('ownerId', '==', uid),
      limit(LIMITS.FIRESTORE_QUERY_LIMIT)
    );

    let foldersReady = false;
    let notesReady = false;

    const unsubFolders = onSnapshot(
      foldersQ,
      (snap) => {
        const next: FolderItem[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: String(data.ownerId || uid),
            name: String(data.name || 'Untitled folder'),
            parentId: typeof data.parentId === 'string' ? data.parentId : null,
            createdAt: tsToMillis(data.createdAt),
            updatedAt: tsToMillis(data.updatedAt),
          };
        });
        setFolders(next);
        setExpandedFolderIds((prev) => {
          if (prev.size > 0) return prev;
          return new Set(next.filter((f) => f.parentId === null).map((f) => f.id));
        });
        foldersReady = true;
        if (foldersReady && notesReady) setLoadingCloud(false);
      },
      (err) => reportError(err, OperationType.LIST, 'folders')
    );

    const unsubNotes = onSnapshot(
      notesQ,
      (snap) => {
        const next: NoteItem[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: String(data.ownerId || uid),
            folderId: typeof data.folderId === 'string' ? data.folderId : null,
            title: String(data.title || 'Untitled'),
            content: String(data.content || ''),
            tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
            isPinned: Boolean(data.isPinned),
            createdAt: tsToMillis(data.createdAt),
            updatedAt: tsToMillis(data.updatedAt),
          };
        });
        // Preserve in-flight local edits for notes with pending debounced writes
        const merged = next.map((remote) => {
          const pending = pendingWritesRef.current.get(remote.id);
          return pending ? { ...remote, ...pending } : remote;
        });
        setNotes(merged);
        setActiveNoteId((prev) => {
          if (prev && merged.some((n) => n.id === prev)) return prev;
          return merged.sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id ?? null;
        });
        notesReady = true;
        if (foldersReady && notesReady) setLoadingCloud(false);
      },
      (err) => reportError(err, OperationType.LIST, 'notes')
    );

    // Load user workspace preferences once
    getDoc(doc(db, 'workspaces', uid))
      .then((snap) => {
        if (snap.exists()) {
          const prefTheme = snap.data().theme;
          if (prefTheme === 'light' || prefTheme === 'dark') setTheme(prefTheme);
        }
      })
      .catch(() => {
        // ignore non-critical pref load failure
      });

    return () => {
      unsubFolders();
      unsubNotes();
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      pendingWritesRef.current.clear();
    };
  }, [authReady, uid, reportError]);

  const flushPendingNoteWrites = useCallback(async () => {
    if (!uid || pendingWritesRef.current.size === 0) return;
    const entries = Array.from(pendingWritesRef.current.entries());
    pendingWritesRef.current.clear();
    setSaveStatus('saving');
    try {
      for (const [noteId, patch] of entries) {
        const cleanPatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
        if (patch.title !== undefined) {
          cleanPatch.title =
            patch.title.trim().slice(0, LIMITS.NOTE_TITLE_MAX) || 'Untitled';
        }
        if (patch.content !== undefined) {
          cleanPatch.content = patch.content.slice(0, LIMITS.NOTE_CONTENT_MAX);
        }
        if (patch.tags !== undefined) {
          cleanPatch.tags = clampTags(patch.tags);
        }
        await updateDoc(doc(db, 'notes', noteId), cleanPatch);
      }
      setSaveStatus('saved');
    } catch (err) {
      reportError(err, OperationType.UPDATE, 'notes');
    }
  }, [uid, reportError]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchModalOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        e.preventDefault();
        setFocusMode((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (uid) {
          void flushPendingNoteWrites().then(() => notify('Saved to cloud'));
        } else {
          saveLocalWorkspace(folders, notes);
          notify('Saved locally');
        }
      } else if (e.key === 'Escape') {
        setExportMenuOpen(false);
        setMoreMenuOpen(false);
        if (focusMode && !searchModalOpen && !backupModalOpen) {
          setFocusMode(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [uid, folders, notes, flushPendingNoteWrites, notify, focusMode, searchModalOpen, backupModalOpen]);

  // Close popovers on outside click
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (exportMenuOpen && exportMenuRef.current && !exportMenuRef.current.contains(target)) {
        setExportMenuOpen(false);
      }
      if (moreMenuOpen && moreMenuRef.current && !moreMenuRef.current.contains(target)) {
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [exportMenuOpen, moreMenuOpen]);

  // Helpers
  const folderMap = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);

  const getFolderPathLabel = useCallback(
    (folderId: string | null): string => {
      if (!folderId) return '';
      const parts: string[] = [];
      let cursor: string | null = folderId;
      let guard = 0;
      while (cursor && guard < 16) {
        const f = folderMap.get(cursor);
        if (!f) break;
        parts.unshift(f.name);
        cursor = f.parentId;
        guard++;
      }
      return parts.join(' / ');
    },
    [folderMap]
  );

  const getSubtreeIds = useCallback(
    (rootId: string): Set<string> => {
      const result = new Set<string>([rootId]);
      let added = true;
      while (added) {
        added = false;
        for (const f of folders) {
          if (f.parentId && result.has(f.parentId) && !result.has(f.id)) {
            result.add(f.id);
            added = true;
          }
        }
      }
      return result;
    },
    [folders]
  );

  const noteCountsByFolder = useMemo(() => {
    const map = new Map<string, number>();
    for (const n of notes) {
      if (n.folderId) map.set(n.folderId, (map.get(n.folderId) || 0) + 1);
    }
    return map;
  }, [notes]);

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of notes) {
      for (const t of n.tags) counts.set(t, (counts.get(t) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [notes]);

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const subtree =
      collectionFilter.type === 'folder' ? getSubtreeIds(collectionFilter.folderId) : null;

    const list = notes.filter((n) => {
      if (collectionFilter.type === 'pinned' && !n.isPinned) return false;
      if (collectionFilter.type === 'unfiled' && n.folderId !== null) return false;
      if (subtree && (!n.folderId || !subtree.has(n.folderId))) return false;
      if (selectedTags.length > 0 && !selectedTags.every((t) => n.tags.includes(t))) {
        return false;
      }
      if (q) {
        const folderLabel = getFolderPathLabel(n.folderId).toLowerCase();
        const match =
          n.title.toLowerCase().includes(q) ||
          n.content.toLowerCase().includes(q) ||
          n.tags.some((t) => t.toLowerCase().includes(q)) ||
          folderLabel.includes(q);
        if (!match) return false;
      }
      return true;
    });

    return list.sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      if (sortOption === 'title') return a.title.localeCompare(b.title);
      if (sortOption === 'created') return b.createdAt - a.createdAt;
      return b.updatedAt - a.updatedAt;
    });
  }, [notes, collectionFilter, selectedTags, searchQuery, sortOption, getSubtreeIds, getFolderPathLabel]);

  const activeNote = useMemo(
    () => notes.find((n) => n.id === activeNoteId) || null,
    [notes, activeNoteId]
  );

  const backlinksForActiveNote = useMemo(() => {
    if (!activeNote) return [];
    const target = activeNote.title.trim().toLowerCase();
    if (!target) return [];
    return notes.filter(
      (n) =>
        n.id !== activeNote.id &&
        extractWikiLinks(n.content).some((link) => link.toLowerCase() === target)
    );
  }, [notes, activeNote]);

  // Actions
  const toggleTheme = () => {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    if (uid) {
      const ref = doc(db, 'workspaces', uid);
      getDoc(ref)
        .then((snap) => {
          if (snap.exists()) {
            return updateDoc(ref, { theme: next, updatedAt: serverTimestamp() });
          }
          return setDoc(ref, {
            ownerId: uid,
            theme: next,
            seeded: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        })
        .catch(() => {
          // non-blocking preference sync
        });
    }
  };

  const handleSignIn = async () => {
    try {
      await signInWithGoogle();
      notify('Signed in with Google');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in cancelled';
      if (!msg.includes('popup-closed-by-user')) {
        notify('Unable to sign in. Please try again.', 'error');
      }
    }
  };

  const handleSignOut = async () => {
    await flushPendingNoteWrites();
    await signOutUser();
    notify('Signed out — local workspace active');
  };

  const handleCreateNote = async (presetTitle?: string) => {
    const id = generateSafeId('note');
    const folderId =
      collectionFilter.type === 'folder' ? collectionFilter.folderId : null;
    const now = Date.now();
    const title = (presetTitle || 'Untitled note').trim().slice(0, LIMITS.NOTE_TITLE_MAX) || 'Untitled note';
    const newNote: NoteItem = {
      id,
      ownerId: uid || 'local',
      folderId,
      title,
      content: `# ${title}\n\n`,
      tags: selectedTags.slice(0, LIMITS.TAGS_MAX_COUNT),
      isPinned: false,
      createdAt: now,
      updatedAt: now,
    };

    setNotes((prev) => [newNote, ...prev]);
    setActiveNoteId(id);
    setShowGraph(false);
    setMobileDrawerOpen(false);

    if (uid) {
      setSaveStatus('saving');
      try {
        await setDoc(doc(db, 'notes', id), {
          id,
          ownerId: uid,
          folderId,
          title,
          content: newNote.content,
          tags: newNote.tags,
          isPinned: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setSaveStatus('saved');
      } catch (err) {
        reportError(err, OperationType.CREATE, `notes/${id}`);
      }
    }
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const handleUpdateNote = (
    patch: Partial<Pick<NoteItem, 'title' | 'content' | 'tags' | 'folderId'>>
  ) => {
    if (!activeNote) return;
    const noteId = activeNote.id;
    const now = Date.now();

    setNotes((prev) =>
      prev.map((n) => (n.id === noteId ? { ...n, ...patch, updatedAt: now } : n))
    );

    if (!uid) {
      setSaveStatus('local');
      return;
    }

    // Immediate save for folder moves; debounced >= 1s for content/title/tags
    if (patch.folderId !== undefined && Object.keys(patch).length === 1) {
      setSaveStatus('saving');
      updateDoc(doc(db, 'notes', noteId), {
        folderId: patch.folderId,
        updatedAt: serverTimestamp(),
      })
        .then(() => setSaveStatus('saved'))
        .catch((err) => reportError(err, OperationType.UPDATE, `notes/${noteId}`));
      return;
    }

    const existingPending = pendingWritesRef.current.get(noteId) || {};
    pendingWritesRef.current.set(noteId, { ...existingPending, ...patch });
    setSaveStatus('saving');
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void flushPendingNoteWrites();
    }, 1050);
  };

  const handleTogglePin = async () => {
    if (!activeNote) return;
    const nextPinned = !activeNote.isPinned;
    const noteId = activeNote.id;
    setNotes((prev) =>
      prev.map((n) => (n.id === noteId ? { ...n, isPinned: nextPinned, updatedAt: Date.now() } : n))
    );
    if (uid) {
      try {
        await updateDoc(doc(db, 'notes', noteId), {
          isPinned: nextPinned,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        reportError(err, OperationType.UPDATE, `notes/${noteId}`);
      }
    }
    notify(nextPinned ? 'Note pinned' : 'Note unpinned');
  };

  const handleDuplicateNote = async () => {
    if (!activeNote) return;
    const id = generateSafeId('note');
    const now = Date.now();
    const copyTitle = `${activeNote.title} (Copy)`.slice(0, LIMITS.NOTE_TITLE_MAX);
    const dup: NoteItem = {
      ...activeNote,
      id,
      ownerId: uid || 'local',
      title: copyTitle,
      isPinned: false,
      createdAt: now,
      updatedAt: now,
    };
    setNotes((prev) => [dup, ...prev]);
    setActiveNoteId(id);
    if (uid) {
      try {
        await setDoc(doc(db, 'notes', id), {
          id,
          ownerId: uid,
          folderId: dup.folderId,
          title: dup.title,
          content: dup.content,
          tags: clampTags(dup.tags),
          isPinned: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        reportError(err, OperationType.CREATE, `notes/${id}`);
      }
    }
    notify('Note duplicated');
  };

  const handleDeleteNote = async (noteId: string) => {
    pendingWritesRef.current.delete(noteId);
    const remaining = notes.filter((n) => n.id !== noteId);
    setNotes(remaining);
    if (activeNoteId === noteId) {
      setActiveNoteId(remaining[0]?.id ?? null);
    }
    if (uid) {
      try {
        await deleteDoc(doc(db, 'notes', noteId));
      } catch (err) {
        reportError(err, OperationType.DELETE, `notes/${noteId}`);
      }
    }
    notify('Note deleted');
  };

  const handleCreateFolder = async (name: string, parentId: string | null) => {
    const id = generateSafeId('fld');
    const now = Date.now();
    const cleanName = name.trim().slice(0, LIMITS.FOLDER_NAME_MAX);
    if (!cleanName) return;
    const folder: FolderItem = {
      id,
      ownerId: uid || 'local',
      name: cleanName,
      parentId,
      createdAt: now,
      updatedAt: now,
    };
    setFolders((prev) => [...prev, folder]);
    if (parentId) {
      setExpandedFolderIds((prev) => new Set(prev).add(parentId));
    }
    if (uid) {
      try {
        await setDoc(doc(db, 'folders', id), {
          id,
          ownerId: uid,
          name: cleanName,
          parentId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        reportError(err, OperationType.CREATE, `folders/${id}`);
      }
    }
  };

  const handleRenameFolder = async (folderId: string, name: string) => {
    const cleanName = name.trim().slice(0, LIMITS.FOLDER_NAME_MAX);
    if (!cleanName) return;
    setFolders((prev) =>
      prev.map((f) => (f.id === folderId ? { ...f, name: cleanName, updatedAt: Date.now() } : f))
    );
    if (uid) {
      try {
        await updateDoc(doc(db, 'folders', folderId), {
          name: cleanName,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        reportError(err, OperationType.UPDATE, `folders/${folderId}`);
      }
    }
  };

  const handleDeleteFolder = async (folderId: string) => {
    const subtree = getSubtreeIds(folderId);
    setFolders((prev) => prev.filter((f) => !subtree.has(f.id)));
    setNotes((prev) =>
      prev.map((n) =>
        n.folderId && subtree.has(n.folderId) ? { ...n, folderId: null } : n
      )
    );
    if (collectionFilter.type === 'folder' && subtree.has(collectionFilter.folderId)) {
      setCollectionFilter({ type: 'all' });
    }
    if (uid) {
      try {
        const batch = writeBatch(db);
        for (const n of notes) {
          if (n.folderId && subtree.has(n.folderId)) {
            batch.update(doc(db, 'notes', n.id), {
              folderId: null,
              updatedAt: serverTimestamp(),
            });
          }
        }
        for (const fid of subtree) {
          batch.delete(doc(db, 'folders', fid));
        }
        await batch.commit();
      } catch (err) {
        reportError(err, OperationType.WRITE, 'folders');
      }
    }
    notify('Folder removed — notes moved to Unfiled');
  };

  const handleImportStarterDocs = async () => {
    if (!uid) return;
    const starter = buildStarterWorkspace(uid);
    try {
      const batch = writeBatch(db);
      for (const f of starter.folders) {
        batch.set(doc(db, 'folders', f.id), {
          id: f.id,
          ownerId: uid,
          name: f.name,
          parentId: f.parentId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      for (const n of starter.notes) {
        batch.set(doc(db, 'notes', n.id), {
          id: n.id,
          ownerId: uid,
          folderId: n.folderId,
          title: n.title,
          content: n.content,
          tags: clampTags(n.tags),
          isPinned: n.isPinned,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      batch.set(doc(db, 'workspaces', uid), {
        ownerId: uid,
        theme,
        seeded: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setExpandedFolderIds(new Set(['fld-guides', 'fld-engineering']));
      setActiveNoteId('note-welcome');
      notify('Starter documentation imported');
    } catch (err) {
      reportError(err, OperationType.WRITE, 'notes');
    }
  };

  const handleOpenWikiLink = (targetTitle: string) => {
    const match = notes.find(
      (n) => n.title.trim().toLowerCase() === targetTitle.trim().toLowerCase()
    );
    if (match) {
      setActiveNoteId(match.id);
      setShowGraph(false);
    } else {
      void handleCreateNote(targetTitle);
      notify(`Created "${targetTitle}"`);
    }
  };

  // Cloud Backups (loaded on demand to stay quota-lean)
  const loadBackups = useCallback(async () => {
    if (!uid) return;
    setBackupsLoading(true);
    try {
      const q = query(
        collection(db, 'backups'),
        where('ownerId', '==', uid),
        limit(LIMITS.BACKUPS_QUERY_LIMIT)
      );
      const snap = await getDocs(q);
      const list: CloudBackupItem[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: String(data.ownerId || uid),
            label: String(data.label || 'Snapshot'),
            noteCount: Number(data.noteCount || 0),
            folderCount: Number(data.folderCount || 0),
            byteSize: Number(data.byteSize || 0),
            encrypted: Boolean(data.encrypted),
            checksum: String(data.checksum || ''),
            iv: String(data.iv || ''),
            salt: String(data.salt || ''),
            archiveData: String(data.archiveData || ''),
            createdAt: tsToMillis(data.createdAt),
          };
        })
        .sort((a, b) => b.createdAt - a.createdAt);
      setBackups(list);
    } catch (err) {
      reportError(err, OperationType.LIST, 'backups');
    } finally {
      setBackupsLoading(false);
    }
  }, [uid, reportError]);

  const handleOpenBackupModal = () => {
    setBackupModalOpen(true);
    if (uid) {
      void flushPendingNoteWrites().then(() => loadBackups());
    }
  };

  const handleCreateCloudBackup = async (label: string, passphrase?: string) => {
    if (!uid) return;
    await flushPendingNoteWrites();
    const id = generateSafeId('bkp');
    const fields = await prepareCloudBackupFields(folders, notes, label, passphrase);
    try {
      await setDoc(doc(db, 'backups', id), {
        id,
        ownerId: uid,
        ...fields,
        createdAt: serverTimestamp(),
      });
      await loadBackups();
      notify(
        fields.encrypted
          ? 'Encrypted cloud backup saved'
          : 'Cloud backup snapshot saved'
      );
    } catch (err) {
      reportError(err, OperationType.CREATE, `backups/${id}`);
    }
  };

  const applyArchivePayload = async (
    payload: WorkspaceArchivePayload,
    mode: 'merge' | 'replace',
    sourceLabel: string
  ) => {
    const owner = uid || 'local';
    const idMap = new Map<string, string>();
    const existingFolderIds = new Set(folders.map((f) => f.id));

    const nextFolders: FolderItem[] = payload.folders.map((f) => {
      const targetId =
        mode === 'merge' && existingFolderIds.has(f.id) ? f.id : f.id;
      idMap.set(f.id, targetId);
      return {
        id: targetId,
        ownerId: owner,
        name: f.name,
        parentId: f.parentId,
        createdAt: f.createdAt,
        updatedAt: Date.now(),
      };
    });

    const fixedFolders = nextFolders.map((f) => ({
      ...f,
      parentId: f.parentId && idMap.has(f.parentId) ? idMap.get(f.parentId)! : null,
    }));

    const nextNotes: NoteItem[] = payload.notes.map((n) => ({
      id: n.id,
      ownerId: owner,
      folderId: n.folderId && idMap.has(n.folderId) ? idMap.get(n.folderId)! : null,
      title: n.title,
      content: n.content,
      tags: clampTags(n.tags),
      isPinned: n.isPinned,
      createdAt: n.createdAt,
      updatedAt: Date.now(),
    }));

    if (!uid) {
      if (mode === 'replace') {
        setFolders(fixedFolders);
        setNotes(nextNotes);
        setActiveNoteId(nextNotes[0]?.id ?? null);
      } else {
        const folderById = new Map(folders.map((f) => [f.id, f]));
        fixedFolders.forEach((f) => folderById.set(f.id, f));
        const noteById = new Map(notes.map((n) => [n.id, n]));
        nextNotes.forEach((n) => noteById.set(n.id, n));
        setFolders(Array.from(folderById.values()));
        setNotes(Array.from(noteById.values()));
      }
      notify(`Imported ${nextNotes.length} notes from ${sourceLabel}`);
      setBackupModalOpen(false);
      return;
    }

    try {
      // Write in safe chunks under Firestore's 500-op batch limit
      const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

      if (mode === 'replace') {
        const incomingFolderIds = new Set(fixedFolders.map((f) => f.id));
        const incomingNoteIds = new Set(nextNotes.map((n) => n.id));
        for (const n of notes) {
          if (!incomingNoteIds.has(n.id)) {
            ops.push((b) => b.delete(doc(db, 'notes', n.id)));
          }
        }
        for (const f of folders) {
          if (!incomingFolderIds.has(f.id)) {
            ops.push((b) => b.delete(doc(db, 'folders', f.id)));
          }
        }
      }

      for (const f of fixedFolders) {
        ops.push((b) =>
          b.set(doc(db, 'folders', f.id), {
            id: f.id,
            ownerId: uid,
            name: f.name,
            parentId: f.parentId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }
      for (const n of nextNotes) {
        ops.push((b) =>
          b.set(doc(db, 'notes', n.id), {
            id: n.id,
            ownerId: uid,
            folderId: n.folderId,
            title: n.title,
            content: n.content,
            tags: clampTags(n.tags),
            isPinned: n.isPinned,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }

      for (let i = 0; i < ops.length; i += 400) {
        const batch = writeBatch(db);
        for (const apply of ops.slice(i, i + 400)) apply(batch);
        await batch.commit();
      }

      notify(`Restored ${nextNotes.length} notes from ${sourceLabel}`);
      setBackupModalOpen(false);
    } catch (err) {
      reportError(err, OperationType.WRITE, 'notes');
    }
  };

  const handleRestoreCloudBackup = async (
    backup: CloudBackupItem,
    mode: 'merge' | 'replace',
    passphrase?: string
  ) => {
    const { payload } = await decodeCloudBackup(backup, passphrase);
    await applyArchivePayload(payload, mode, backup.label);
  };

  const handleDeleteCloudBackup = async (backupId: string) => {
    if (!uid) return;
    try {
      await deleteDoc(doc(db, 'backups', backupId));
      setBackups((prev) => prev.filter((b) => b.id !== backupId));
      notify('Backup deleted');
    } catch (err) {
      reportError(err, OperationType.DELETE, `backups/${backupId}`);
    }
  };

  const activeCollectionLabel = useMemo(() => {
    if (collectionFilter.type === 'all') return 'All Notes';
    if (collectionFilter.type === 'pinned') return 'Pinned';
    if (collectionFilter.type === 'unfiled') return 'Unfiled';
    return getFolderPathLabel(collectionFilter.folderId) || 'Folder';
  }, [collectionFilter, getFolderPathLabel]);

  const toggleTagFilter = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#F3F4F6] dark:bg-[#15181F] text-[#111827] dark:text-[#E6E8EC]">
      {/* Brand row */}
      <div className="flex items-center justify-between px-4 h-12 shrink-0 border-b border-[#E5E7EB] dark:border-[#232732]">
        <span className="text-[16px] font-bold tracking-tight whitespace-nowrap">
          Folio
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label="Toggle theme"
            onClick={toggleTheme}
            className="p-1.5 rounded-md text-[#6B7280] hover:text-[#111827] dark:hover:text-[#E6E8EC] hover:bg-[#E5E7EB]/70 dark:hover:bg-[#232732] transition-colors cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            title="Collapse sidebar"
            aria-label="Collapse sidebar"
            onClick={() => {
              setSidebarOpen(false);
              setMobileDrawerOpen(false);
            }}
            className="p-1.5 rounded-md text-[#6B7280] hover:text-[#111827] dark:hover:text-[#E6E8EC] hover:bg-[#E5E7EB]/70 dark:hover:bg-[#232732] transition-colors cursor-pointer"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Search bar */}
      <div className="p-3 shrink-0">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#6B7280] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search notes…"
            className="w-full pl-8 pr-12 py-1.5 text-[13px] rounded-lg border border-[#E5E7EB] dark:border-[#232732] bg-white dark:bg-[#0F1115] text-[#111827] dark:text-[#E6E8EC] placeholder:text-[#6B7280] outline-none focus:border-[#2563EB] transition-colors"
          />
          {searchQuery ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setSearchQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#111827] dark:hover:text-[#E6E8EC] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setSearchModalOpen(true)}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-mono text-[#6B7280] dark:text-[#848C9B] hover:text-[#111827] dark:hover:text-[#E6E8EC] cursor-pointer"
            >
              ⌘K
            </button>
          )}
        </div>
      </div>

      {/* Scrollable tree & tags */}
      <div className="flex-1 overflow-y-auto folio-scroll px-2 pb-4 space-y-5">
        {/* Quick views */}
        <nav className="space-y-0.5" aria-label="Workspace views">
          {[
            {
              key: 'all' as const,
              label: 'All Notes',
              icon: <FileText className="w-3.5 h-3.5 shrink-0" />,
              count: notes.length,
            },
            {
              key: 'pinned' as const,
              label: 'Pinned',
              icon: <Pin className="w-3.5 h-3.5 shrink-0" />,
              count: notes.filter((n) => n.isPinned).length,
            },
            {
              key: 'unfiled' as const,
              label: 'Unfiled',
              icon: <Inbox className="w-3.5 h-3.5 shrink-0" />,
              count: notes.filter((n) => n.folderId === null).length,
            },
          ].map((item) => {
            const active = collectionFilter.type === item.key && !showGraph;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setCollectionFilter({ type: item.key });
                  setShowGraph(false);
                }}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-[13px] transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#E5E7EB]/85 dark:bg-[#232732] text-[#111827] dark:text-[#E6E8EC] font-medium'
                    : 'text-[#4B5563] dark:text-[#B1B7C3] hover:bg-[#E5E7EB]/50 dark:hover:bg-[#1D212B] hover:text-[#111827] dark:hover:text-[#E6E8EC]'
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </span>
                <span className="text-[11px] tabular-nums text-[#6B7280] dark:text-[#848C9B]">
                  {item.count}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => {
              setShowGraph(true);
              setMobileDrawerOpen(false);
            }}
            className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-[13px] transition-colors cursor-pointer ${
              showGraph
                ? 'bg-[#EFF6FF] dark:bg-[#1E293B] text-[#2563EB] dark:text-[#60A5FA] font-medium'
                : 'text-[#4B5563] dark:text-[#B1B7C3] hover:bg-[#E5E7EB]/50 dark:hover:bg-[#1D212B] hover:text-[#111827] dark:hover:text-[#E6E8EC]'
            }`}
          >
            <span className="flex items-center gap-2 truncate">
              <Network className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Graph View</span>
            </span>
          </button>
        </nav>

        {/* Collapsible folder tree */}
        <FolderTree
          folders={folders}
          noteCounts={noteCountsByFolder}
          collectionFilter={collectionFilter}
          expandedIds={expandedFolderIds}
          onToggleExpand={(id) =>
            setExpandedFolderIds((prev) => {
              const next = new Set(prev);
              if (next.has(id)) next.delete(id);
              else next.add(id);
              return next;
            })
          }
          onSelectFolder={(folderId) => {
            setCollectionFilter({ type: 'folder', folderId });
            setShowGraph(false);
          }}
          onCreateFolder={(name, parentId) => void handleCreateFolder(name, parentId)}
          onRenameFolder={(folderId, name) => void handleRenameFolder(folderId, name)}
          onDeleteFolder={(folderId) => void handleDeleteFolder(folderId)}
        />

        {/* Tag filtering */}
        <div className="space-y-1">
          <div className="flex items-center justify-between px-2.5 pb-1">
            <span className="text-[12px] font-medium text-[#6B7280] dark:text-[#848C9B]">
              Tags
            </span>
            {selectedTags.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedTags([])}
                className="text-[11px] text-[#2563EB] dark:text-[#60A5FA] hover:underline cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
          {allTags.length === 0 ? (
            <p className="px-2.5 py-1 text-[12px] text-[#6B7280] dark:text-[#848C9B]">
              No tags yet
            </p>
          ) : (
            <div className="space-y-0.5">
              {allTags.map(([tag, count]) => {
                const active = selectedTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTagFilter(tag)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1 rounded-md text-[13px] transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#EFF6FF] dark:bg-[#1E293B] text-[#2563EB] dark:text-[#60A5FA] font-medium'
                        : 'text-[#4B5563] dark:text-[#B1B7C3] hover:bg-[#E5E7EB]/50 dark:hover:bg-[#1D212B] hover:text-[#111827] dark:hover:text-[#E6E8EC]'
                    }`}
                  >
                    <span className="truncate">#{tag}</span>
                    <span className="text-[11px] tabular-nums text-[#6B7280] dark:text-[#848C9B]">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Bottom sync & account area */}
      <div className="p-2.5 border-t border-[#E5E7EB] dark:border-[#232732] space-y-1.5 shrink-0">
        <button
          type="button"
          onClick={handleOpenBackupModal}
          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-[13px] text-[#4B5563] dark:text-[#B1B7C3] hover:bg-[#E5E7EB]/70 dark:hover:bg-[#232732] hover:text-[#111827] dark:hover:text-[#E6E8EC] transition-colors cursor-pointer"
        >
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">Sync &amp; Backup</span>
        </button>

        {user ? (
          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
            <div className="min-w-0">
              <div className="text-xs font-medium text-[#111827] dark:text-[#E6E8EC] truncate">
                {user.displayName || 'Synced account'}
              </div>
              <div className="text-[11px] text-[#6B7280] dark:text-[#848C9B] truncate">
                Cloud sync active
              </div>
            </div>
            <button
              type="button"
              title="Sign out"
              aria-label="Sign out"
              onClick={() => void handleSignOut()}
              className="p-1.5 rounded-md text-[#6B7280] hover:text-[#111827] dark:hover:text-[#E6E8EC] hover:bg-[#E5E7EB]/70 dark:hover:bg-[#232732] shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void handleSignIn()}
            className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#111827] dark:bg-[#E6E8EC] text-white dark:text-[#0F1115] hover:opacity-90 transition-opacity cursor-pointer"
          >
            <LogIn className="w-3.5 h-3.5" />
            Sign in to sync
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-[#FAFAFA] dark:bg-[#0F1115] text-[#111827] dark:text-[#E6E8EC]">
      {/* Desktop collapsible sidebar */}
      {!focusMode && sidebarOpen && (
        <aside className="hidden lg:block w-[248px] shrink-0 h-full border-r border-[#E5E7EB] dark:border-[#232732]">
          {sidebarContent}
        </aside>
      )}

      {/* Mobile slide-over drawer */}
      {mobileDrawerOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden flex bg-black/40"
          onClick={() => setMobileDrawerOpen(false)}
        >
          <aside
            className="w-[272px] max-w-[85vw] h-full border-r border-[#E5E7EB] dark:border-[#232732]"
            onClick={(e) => e.stopPropagation()}
          >
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Middle Note List Column */}
      {!focusMode && !showGraph && noteListOpen && (
        <section className="hidden md:flex flex-col w-[264px] shrink-0 h-full border-r border-[#E5E7EB] dark:border-[#232732] bg-white dark:bg-[#12151B]">
          <div className="h-12 px-3.5 flex items-center justify-between gap-2 border-b border-[#E5E7EB] dark:border-[#232732] shrink-0">
            <h2 className="text-[13px] font-semibold truncate">{activeCollectionLabel}</h2>
            <button
              type="button"
              title="New note"
              aria-label="New note"
              onClick={() => void handleCreateNote()}
              className="p-1.5 rounded-md text-[#6B7280] hover:text-[#111827] dark:hover:text-[#E6E8EC] hover:bg-[#F3F4F6] dark:hover:bg-[#232732] transition-colors shrink-0 cursor-pointer"
            >
              <FilePlus2 className="w-4 h-4" />
            </button>
          </div>

          <div className="px-3.5 py-2 flex items-center justify-between gap-2 border-b border-[#ECEEF1] dark:border-[#1D212B] text-[11px] text-[#6B7280] dark:text-[#848C9B]">
            <span className="tabular-nums">
              {filteredNotes.length} {filteredNotes.length === 1 ? 'note' : 'notes'}
            </span>
            <select
              aria-label="Sort notes"
              value={sortOption}
              onChange={(e) => setSortOption(e.target.value as SortOption)}
              className="bg-transparent text-[11px] text-[#4B5563] dark:text-[#B1B7C3] outline-none cursor-pointer"
            >
              <option value="updated" className="bg-white dark:bg-[#15181F]">Updated</option>
              <option value="created" className="bg-white dark:bg-[#15181F]">Created</option>
              <option value="title" className="bg-white dark:bg-[#15181F]">Title A–Z</option>
            </select>
          </div>

          <div className="flex-1 overflow-y-auto folio-scroll divide-y divide-[#ECEEF1] dark:divide-[#1D212B]">
            {loadingCloud ? (
              <div className="p-4 space-y-3">
                {[1, 2, 3].map((k) => (
                  <div key={k} className="animate-pulse space-y-2">
                    <div className="h-3.5 w-2/3 rounded bg-[#E5E7EB] dark:bg-[#232732]" />
                    <div className="h-3 w-full rounded bg-[#F3F4F6] dark:bg-[#1D212B]" />
                  </div>
                ))}
              </div>
            ) : filteredNotes.length === 0 ? (
              <div className="p-5 text-center space-y-3">
                <p className="text-xs text-[#6B7280] dark:text-[#848C9B]">
                  {searchQuery || selectedTags.length > 0
                    ? 'No notes match your current filters.'
                    : 'No notes in this view yet.'}
                </p>
                {searchQuery || selectedTags.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSelectedTags([]);
                    }}
                    className="text-xs font-medium text-[#2563EB] dark:text-[#60A5FA] hover:underline cursor-pointer"
                  >
                    Reset filters
                  </button>
                ) : (
                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCreateNote()}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg bg-[#2563EB] text-white hover:bg-[#1D4ED8] transition-colors cursor-pointer"
                    >
                      New note
                    </button>
                    {uid && notes.length === 0 && (
                      <button
                        type="button"
                        onClick={() => void handleImportStarterDocs()}
                        className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-[#232732] text-[#4B5563] dark:text-[#B1B7C3] hover:bg-[#F3F4F6] dark:hover:bg-[#1D212B] transition-colors cursor-pointer"
                      >
                        Import starter docs
                      </button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              filteredNotes.map((note) => {
                const isActive = note.id === activeNoteId;
                const snippet = searchQuery.trim()
                  ? extractSearchSnippet(note.content, searchQuery, 92)
                  : extractExcerpt(note.content, 92);
                const folderName = note.folderId ? folderMap.get(note.folderId)?.name : null;

                return (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => {
                      setActiveNoteId(note.id);
                      setShowGraph(false);
                    }}
                    className={`w-full text-left px-3.5 py-3 transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#EFF6FF]/80 dark:bg-[#172033]'
                        : 'hover:bg-[#F9FAFB] dark:hover:bg-[#15181F]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span
                        className={`text-[13px] font-medium truncate ${
                          isActive
                            ? 'text-[#1D4ED8] dark:text-[#93C5FD]'
                            : 'text-[#111827] dark:text-[#E6E8EC]'
                        }`}
                      >
                        {note.title || 'Untitled'}
                      </span>
                      {note.isPinned && (
                        <Pin className="w-3 h-3 text-[#2563EB] dark:text-[#60A5FA] mt-0.5 shrink-0" />
                      )}
                    </div>
                    <p className="text-[12px] text-[#6B7280] dark:text-[#848C9B] line-clamp-2 mt-1 leading-snug">
                      {snippet}
                    </p>
                    <div className="text-[11px] text-[#6B7280] dark:text-[#848C9B] mt-1.5 flex items-center gap-1.5 tabular-nums truncate">
                      <span>{formatRelativeTime(note.updatedAt)}</span>
                      {folderName && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{folderName}</span>
                        </>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>
      )}

      {/* Main Content Stage */}
      <main className="flex-1 min-w-0 flex flex-col h-full">
        {quotaNotice && (
          <div className="px-4 py-2 bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between gap-3">
            <span>
              {quotaNotice}{' '}
              <a
                href={getFirestoreUpgradeUrl()}
                target="_blank"
                rel="noreferrer"
                className="underline font-medium"
              >
                Open database usage
              </a>
            </span>
            <button
              type="button"
              onClick={() => setQuotaNotice(null)}
              aria-label="Dismiss notice"
              className="p-0.5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Single-line calm top toolbar */}
        <header className="h-12 px-3 lg:px-5 flex items-center justify-between gap-4 border-b border-[#E5E7EB] dark:border-[#232732] bg-white dark:bg-[#12151B] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              aria-label="Open menu"
              onClick={() => setMobileDrawerOpen(true)}
              className="lg:hidden p-1.5 rounded-md text-[#6B7280] hover:text-[#111827] dark:hover:text-[#E6E8EC] hover:bg-[#F3F4F6] dark:hover:bg-[#232732] cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>

            {(!sidebarOpen || focusMode) && (
              <button
                type="button"
                title={focusMode ? 'Exit focus mode' : 'Open sidebar'}
                aria-label={focusMode ? 'Exit focus mode' : 'Open sidebar'}
                onClick={() => {
                  if (focusMode) setFocusMode(false);
                  else setSidebarOpen(true);
                }}
                className="hidden lg:inline-flex p-1.5 rounded-md text-[#6B7280] hover:text-[#111827] dark:hover:text-[#E6E8EC] hover:bg-[#F3F4F6] dark:hover:bg-[#232732] cursor-pointer"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            )}

            <span className="text-[13px] font-medium text-[#4B5563] dark:text-[#B1B7C3] truncate">
              {showGraph
                ? 'Graph View'
                : activeNote
                ? getFolderPathLabel(activeNote.folderId) || 'Unfiled'
                : 'Folio'}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!showGraph && activeNote && (
              <div className="hidden sm:flex items-center p-0.5 rounded-lg bg-[#F3F4F6] dark:bg-[#15181F] border border-[#E5E7EB] dark:border-[#232732]">
                {(['edit', 'split', 'preview'] as ViewMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setViewMode(mode)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      viewMode === mode
                        ? 'bg-white dark:bg-[#232732] text-[#111827] dark:text-[#E6E8EC] shadow-xs'
                        : 'text-[#6B7280] dark:text-[#848C9B] hover:text-[#111827] dark:hover:text-[#E6E8EC]'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              title="Open Quick Search (Cmd+K)"
              aria-label="Quick search"
              onClick={() => setSearchModalOpen(true)}
              className="md:hidden p-1.5 rounded-md text-[#6B7280] hover:text-[#111827] dark:hover:text-[#E6E8EC] hover:bg-[#F3F4F6] dark:hover:bg-[#232732] cursor-pointer"
            >
              <Search className="w-4 h-4" />
            </button>

            <button
              type="button"
              title={showGraph ? 'Back to editor' : 'Open knowledge graph'}
              onClick={() => setShowGraph((v) => !v)}
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showGraph
                  ? 'border-[#2563EB] bg-[#EFF6FF] dark:bg-[#1E293B] text-[#2563EB] dark:text-[#60A5FA]'
                  : 'border-[#E5E7EB] dark:border-[#232732] text-[#4B5563] dark:text-[#B1B7C3] hover:text-[#111827] dark:hover:text-[#E6E8EC] hover:bg-[#F3F4F6] dark:hover:bg-[#232732]'
              }`}
            >
              <Network className="w-3.5 h-3.5" />
              Graph
            </button>

            {/* Export dropdown */}
            {!showGraph && activeNote && (
              <div ref={exportMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setExportMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md bg-[#2563EB] text-white hover:bg-[#1D4ED8] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export
                </button>
                {exportMenuOpen && (
                  <div className="absolute right-0 mt-1.5 w-52 rounded-lg border border-[#E5E7EB] dark:border-[#232732] bg-white dark:bg-[#15181F] shadow-lg py-1 z-30">
                    <button
                      type="button"
                      onClick={() => {
                        exportSingleNoteMarkdown(
                          activeNote,
                          getFolderPathLabel(activeNote.folderId)
                        );
                        setExportMenuOpen(false);
                        notify('Exported Markdown file');
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-[#111827] dark:text-[#E6E8EC] hover:bg-[#F3F4F6] dark:hover:bg-[#232732] cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5 text-[#6B7280]" />
                      Download Markdown (.md)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        exportSingleNoteHtml(
                          activeNote,
                          getFolderPathLabel(activeNote.folderId),
                          theme === 'dark'
                        );
                        setExportMenuOpen(false);
                        notify('Exported standalone HTML file');
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-[#111827] dark:text-[#E6E8EC] hover:bg-[#F3F4F6] dark:hover:bg-[#232732] cursor-pointer"
                    >
                      <FileCode2 className="w-3.5 h-3.5 text-[#6B7280]" />
                      Download HTML (.html)
                    </button>
                    <div className="my-1 border-t border-[#E5E7EB] dark:border-[#232732]" />
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(
                          formatMarkdownExport(
                            activeNote,
                            getFolderPathLabel(activeNote.folderId)
                          )
                        );
                        setExportMenuOpen(false);
                        notify('Copied Markdown to clipboard');
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-[#111827] dark:text-[#E6E8EC] hover:bg-[#F3F4F6] dark:hover:bg-[#232732] cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5 text-[#6B7280]" />
                      Copy Markdown
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(
                          formatStandaloneHtmlExport(
                            activeNote,
                            getFolderPathLabel(activeNote.folderId),
                            theme === 'dark'
                          )
                        );
                        setExportMenuOpen(false);
                        notify('Copied HTML to clipboard');
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-[#111827] dark:text-[#E6E8EC] hover:bg-[#F3F4F6] dark:hover:bg-[#232732] cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5 text-[#6B7280]" />
                      Copy HTML
                    </button>
                    <div className="my-1 border-t border-[#E5E7EB] dark:border-[#232732]" />
                    <button
                      type="button"
                      onClick={() => {
                        setExportMenuOpen(false);
                        handleOpenBackupModal();
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-[#111827] dark:text-[#E6E8EC] hover:bg-[#F3F4F6] dark:hover:bg-[#232732] cursor-pointer"
                    >
                      <Archive className="w-3.5 h-3.5 text-[#6B7280]" />
                      Export full archive (.zip)
                    </button>
                  </div>
                )}
              </div>
            )}

            {!showGraph && activeNote && (
              <button
                type="button"
                title={focusMode ? 'Exit focus mode (Cmd+\\)' : 'Focus mode (Cmd+\\)'}
                aria-label={focusMode ? 'Exit focus mode' : 'Enter focus mode'}
                onClick={() => setFocusMode((v) => !v)}
                className="p-1.5 rounded-md text-[#6B7280] hover:text-[#111827] dark:hover:text-[#E6E8EC] hover:bg-[#F3F4F6] dark:hover:bg-[#232732] transition-colors cursor-pointer"
              >
                {focusMode ? (
                  <Minimize2 className="w-4 h-4" />
                ) : (
                  <Maximize2 className="w-4 h-4" />
                )}
              </button>
            )}

            {!showGraph && activeNote && !focusMode && (
              <div ref={moreMenuRef} className="relative">
                <button
                  type="button"
                  aria-label="Note actions"
                  onClick={() => setMoreMenuOpen((v) => !v)}
                  className="p-1.5 rounded-md text-[#6B7280] hover:text-[#111827] dark:hover:text-[#E6E8EC] hover:bg-[#F3F4F6] dark:hover:bg-[#232732] transition-colors cursor-pointer"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>
                {moreMenuOpen && (
                  <div className="absolute right-0 mt-1.5 w-44 rounded-lg border border-[#E5E7EB] dark:border-[#232732] bg-white dark:bg-[#15181F] shadow-lg py-1 z-30">
                    <button
                      type="button"
                      onClick={() => {
                        void handleTogglePin();
                        setMoreMenuOpen(false);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-[#111827] dark:text-[#E6E8EC] hover:bg-[#F3F4F6] dark:hover:bg-[#232732] cursor-pointer"
                    >
                      <Pin className="w-3.5 h-3.5 text-[#6B7280]" />
                      {activeNote.isPinned ? 'Unpin note' : 'Pin note'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void handleDuplicateNote();
                        setMoreMenuOpen(false);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-[#111827] dark:text-[#E6E8EC] hover:bg-[#F3F4F6] dark:hover:bg-[#232732] cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5 text-[#6B7280]" />
                      Duplicate
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNoteListOpen((v) => !v);
                        setMoreMenuOpen(false);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-[#111827] dark:text-[#E6E8EC] hover:bg-[#F3F4F6] dark:hover:bg-[#232732] cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5 text-[#6B7280]" />
                      {noteListOpen ? 'Hide note list' : 'Show note list'}
                    </button>
                    <div className="my-1 border-t border-[#E5E7EB] dark:border-[#232732]" />
                    <button
                      type="button"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        void handleDeleteNote(activeNote.id);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete note
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </header>

        {/* Active View */}
        {showGraph ? (
          <div className="flex-1 min-h-0">
            <GraphView
              notes={notes}
              activeNoteId={activeNoteId}
              darkTheme={theme === 'dark'}
              getFolderPathLabel={getFolderPathLabel}
              onOpenNote={(id) => {
                setActiveNoteId(id);
                setShowGraph(false);
              }}
              onClose={() => setShowGraph(false)}
            />
          </div>
        ) : activeNote ? (
          <MarkdownEditorPane
            note={activeNote}
            allNotes={notes}
            folders={folders}
            backlinks={backlinksForActiveNote}
            viewMode={viewMode}
            focusMode={focusMode}
            saveStatus={uid ? saveStatus : 'local'}
            onUpdateNote={handleUpdateNote}
            onOpenWikiLink={handleOpenWikiLink}
            onOpenNoteById={(id) => setActiveNoteId(id)}
            onNotify={(msg) => notify(msg)}
            textareaRef={textareaRef}
          />
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <FileText className="w-8 h-8 text-[#9CA3AF] dark:text-[#4B5563] mb-3" />
            <h2 className="text-base font-semibold text-[#111827] dark:text-[#E6E8EC] mb-1">
              {loadingCloud ? 'Loading your workspace…' : 'Select or create a note'}
            </h2>
            <p className="text-xs text-[#6B7280] dark:text-[#848C9B] max-w-xs mb-5">
              Write cleanly in Markdown with live split-pane preview, wiki-links, and one-click
              export.
            </p>
            {!loadingCloud && (
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleCreateNote()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#2563EB] text-white hover:bg-[#1D4ED8] transition-colors cursor-pointer"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  Create note
                </button>
                {uid && notes.length === 0 && (
                  <button
                    type="button"
                    onClick={() => void handleImportStarterDocs()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-[#232732] text-[#111827] dark:text-[#E6E8EC] hover:bg-[#F3F4F6] dark:hover:bg-[#1D212B] transition-colors cursor-pointer"
                  >
                    Import starter docs
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Modals */}
      <SearchModal
        open={searchModalOpen}
        notes={notes}
        getFolderPathLabel={getFolderPathLabel}
        onClose={() => setSearchModalOpen(false)}
        onSelectNote={(id) => {
          setActiveNoteId(id);
          setShowGraph(false);
        }}
        onCreateNote={() => void handleCreateNote()}
        onOpenGraph={() => setShowGraph(true)}
        onOpenBackup={handleOpenBackupModal}
      />

      <SyncBackupModal
        open={backupModalOpen}
        isSignedIn={Boolean(uid)}
        folders={folders}
        notes={notes}
        backups={backups}
        backupsLoading={backupsLoading}
        darkTheme={theme === 'dark'}
        getFolderPathLabel={getFolderPathLabel}
        onClose={() => setBackupModalOpen(false)}
        onSignIn={() => void handleSignIn()}
        onCreateCloudBackup={handleCreateCloudBackup}
        onRestoreCloudBackup={handleRestoreCloudBackup}
        onDeleteCloudBackup={handleDeleteCloudBackup}
        onImportPayload={applyArchivePayload}
        onRefreshBackups={loadBackups}
        onNotify={notify}
      />

      {/* Quiet Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-10 left-1/2 -translate-x-1/2 z-50 px-3.5 py-2 rounded-lg text-xs font-medium shadow-md border ${
            toast.tone === 'error'
              ? 'bg-red-50 dark:bg-red-950 border-red-200 dark:border-red-800 text-red-700 dark:text-red-200'
              : 'bg-[#111827] dark:bg-[#E6E8EC] border-transparent text-white dark:text-[#0F1115]'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
