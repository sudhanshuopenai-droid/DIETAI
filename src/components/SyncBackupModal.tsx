import React, { useRef, useState } from 'react';
import {
  Archive,
  CloudUpload,
  Download,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  WorkspaceArchivePayload,
  exportWorkspaceZip,
  formatBytes,
  importWorkspaceArchiveFile,
} from '../lib/backup';
import { CloudBackupItem, FolderItem, NoteItem } from '../types/workspace';

interface SyncBackupModalProps {
  open: boolean;
  isSignedIn: boolean;
  folders: FolderItem[];
  notes: NoteItem[];
  backups: CloudBackupItem[];
  backupsLoading: boolean;
  darkTheme: boolean;
  getFolderPathLabel: (folderId: string | null) => string;
  onClose: () => void;
  onSignIn: () => void;
  onCreateCloudBackup: (label: string, passphrase?: string) => Promise<void>;
  onRestoreCloudBackup: (
    backup: CloudBackupItem,
    mode: 'merge' | 'replace',
    passphrase?: string
  ) => Promise<void>;
  onDeleteCloudBackup: (backupId: string) => Promise<void>;
  onImportPayload: (
    payload: WorkspaceArchivePayload,
    mode: 'merge' | 'replace',
    sourceLabel: string
  ) => Promise<void>;
  onRefreshBackups: () => Promise<void>;
  onNotify: (message: string, tone?: 'info' | 'error') => void;
}

export const SyncBackupModal: React.FC<SyncBackupModalProps> = ({
  open,
  isSignedIn,
  folders,
  notes,
  backups,
  backupsLoading,
  darkTheme,
  getFolderPathLabel,
  onClose,
  onSignIn,
  onCreateCloudBackup,
  onRestoreCloudBackup,
  onDeleteCloudBackup,
  onImportPayload,
  onRefreshBackups,
  onNotify,
}) => {
  const [label, setLabel] = useState('');
  const [encryptBackup, setEncryptBackup] = useState(true);
  const [passphrase, setPassphrase] = useState('');
  const [includeHtmlInZip, setIncludeHtmlInZip] = useState(true);
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace'>('merge');
  const [pendingRestoreId, setPendingRestoreId] = useState<string | null>(null);
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const handleBackupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorText(null);
    if (encryptBackup && passphrase.trim().length < 6) {
      setErrorText('Enter a passphrase of at least 6 characters, or turn off encryption.');
      return;
    }
    setBusy(true);
    try {
      const backupLabel =
        label.trim() || `Snapshot — ${new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
      await onCreateCloudBackup(backupLabel, encryptBackup ? passphrase : undefined);
      setLabel('');
      setPassphrase('');
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Unable to create cloud backup.');
    } finally {
      setBusy(false);
    }
  };

  const handleZipExport = async () => {
    setErrorText(null);
    setBusy(true);
    try {
      const result = await exportWorkspaceZip({
        folders,
        notes,
        includeHtml: includeHtmlInZip,
        darkTheme,
        getFolderPathLabel,
      });
      onNotify(`Downloaded ${result.filename} (${formatBytes(result.byteSize)})`);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to build ZIP archive.');
    } finally {
      setBusy(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorText(null);
    setBusy(true);
    try {
      const { payload, sourceLabel } = await importWorkspaceArchiveFile(file);
      await onImportPayload(payload, restoreMode, sourceLabel);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Unable to import archive.');
    } finally {
      setBusy(false);
    }
  };

  const executeRestore = async (backup: CloudBackupItem) => {
    setErrorText(null);
    setBusy(true);
    try {
      await onRestoreCloudBackup(
        backup,
        restoreMode,
        backup.encrypted ? restorePassphrase : undefined
      );
      setPendingRestoreId(null);
      setRestorePassphrase('');
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Unable to restore backup.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 dark:bg-black/65 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Sync and backup"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-xl border border-[#E5E7EB] dark:border-[#232732] bg-white dark:bg-[#15181F] shadow-xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#E5E7EB] dark:border-[#232732]">
          <div>
            <h2 className="text-base font-semibold text-[#111827] dark:text-[#E6E8EC]">
              Sync &amp; Backup
            </h2>
            <p className="text-xs text-[#6B7280] dark:text-[#848C9B] mt-0.5 tabular-nums">
              {folders.length} folders · {notes.length} notes currently in workspace
            </p>
          </div>
          <button
            type="button"
            aria-label="Close sync and backup"
            onClick={onClose}
            className="p-1.5 rounded-md text-[#6B7280] hover:text-[#111827] dark:hover:text-[#E6E8EC] hover:bg-[#F3F4F6] dark:hover:bg-[#232732] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto folio-scroll p-5 space-y-6">
          {errorText && (
            <div className="px-3.5 py-2.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
              {errorText}
            </div>
          )}

          {/* Section 1: Local ZIP Archive */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#111827] dark:text-[#E6E8EC]">
              <Archive className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA]" />
              <span>Local Archive (.zip)</span>
            </div>
            <p className="text-xs text-[#4B5563] dark:text-[#B1B7C3] leading-relaxed">
              Export every folder, Markdown file (with frontmatter), and a SHA-256 verified manifest
              as a single compressed archive. You can also import a previously exported{' '}
              <span className="font-mono">.zip</span> or <span className="font-mono">.json</span>{' '}
              backup.
            </p>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-[#4B5563] dark:text-[#B1B7C3] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeHtmlInZip}
                  onChange={(e) => setIncludeHtmlInZip(e.target.checked)}
                  className="rounded accent-[#2563EB]"
                />
                Include standalone HTML exports
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleZipExport}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#2563EB] text-white hover:bg-[#1D4ED8] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export ZIP archive
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-[#232732] text-[#111827] dark:text-[#E6E8EC] hover:bg-[#F3F4F6] dark:hover:bg-[#232732] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import archive
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".zip,.json"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </div>
            </div>

            <div className="flex items-center gap-3 text-xs text-[#6B7280] dark:text-[#848C9B] pt-1">
              <span>When importing or restoring:</span>
              <div className="inline-flex items-center p-0.5 rounded-md bg-[#F3F4F6] dark:bg-[#0F1115] border border-[#E5E7EB] dark:border-[#232732]">
                <button
                  type="button"
                  onClick={() => setRestoreMode('merge')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                    restoreMode === 'merge'
                      ? 'bg-white dark:bg-[#232732] text-[#111827] dark:text-[#E6E8EC]'
                      : 'text-[#6B7280] dark:text-[#848C9B]'
                  }`}
                >
                  Merge
                </button>
                <button
                  type="button"
                  onClick={() => setRestoreMode('replace')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                    restoreMode === 'replace'
                      ? 'bg-white dark:bg-[#232732] text-[#111827] dark:text-[#E6E8EC]'
                      : 'text-[#6B7280] dark:text-[#848C9B]'
                  }`}
                >
                  Replace all
                </button>
              </div>
            </div>
          </section>

          <hr className="border-[#E5E7EB] dark:border-[#232732]" />

          {/* Section 2: Cloud Backup Snapshots */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#111827] dark:text-[#E6E8EC]">
                <ShieldCheck className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA]" />
                <span>Cloud Backup Snapshots</span>
              </div>
              {isSignedIn && (
                <button
                  type="button"
                  disabled={backupsLoading}
                  onClick={() => void onRefreshBackups()}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded hover:bg-[#F3F4F6] dark:hover:bg-[#232732] text-[#6B7280] hover:text-[#111827] dark:hover:text-[#E6E8EC] cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${backupsLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              )}
            </div>

            {!isSignedIn ? (
              <div className="rounded-lg border border-[#E5E7EB] dark:border-[#232732] bg-[#FAFAFA] dark:bg-[#0F1115] p-4 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-[#4B5563] dark:text-[#B1B7C3] max-w-sm">
                  Sign in with Google to save private, SHA-256 verified cloud snapshots with optional
                  AES-256 passphrase encryption.
                </p>
                <button
                  type="button"
                  onClick={onSignIn}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg bg-[#2563EB] text-white hover:bg-[#1D4ED8] transition-colors cursor-pointer whitespace-nowrap"
                >
                  Sign in with Google
                </button>
              </div>
            ) : (
              <>
                <form
                  onSubmit={handleBackupSubmit}
                  className="rounded-lg border border-[#E5E7EB] dark:border-[#232732] bg-[#FAFAFA] dark:bg-[#0F1115] p-3.5 space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={label}
                      maxLength={80}
                      onChange={(e) => setLabel(e.target.value)}
                      placeholder="Snapshot label (optional)"
                      className="px-3 py-2 text-xs rounded-md border border-[#E5E7EB] dark:border-[#232732] bg-white dark:bg-[#15181F] text-[#111827] dark:text-[#E6E8EC] outline-none focus:border-[#2563EB]"
                    />
                    {encryptBackup && (
                      <input
                        type="password"
                        value={passphrase}
                        onChange={(e) => setPassphrase(e.target.value)}
                        placeholder="Encryption passphrase (min 6 chars)"
                        className="px-3 py-2 text-xs rounded-md border border-[#E5E7EB] dark:border-[#232732] bg-white dark:bg-[#15181F] text-[#111827] dark:text-[#E6E8EC] outline-none focus:border-[#2563EB]"
                      />
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 text-xs text-[#4B5563] dark:text-[#B1B7C3] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={encryptBackup}
                        onChange={(e) => setEncryptBackup(e.target.checked)}
                        className="rounded accent-[#2563EB]"
                      />
                      <Lock className="w-3.5 h-3.5 text-[#6B7280]" />
                      Encrypt client-side with AES-256-GCM
                    </label>

                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#2563EB] text-white hover:bg-[#1D4ED8] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <CloudUpload className="w-3.5 h-3.5" />
                      {busy ? 'Working…' : 'Create cloud backup'}
                    </button>
                  </div>
                </form>

                <div className="space-y-2">
                  {backupsLoading && backups.length === 0 ? (
                    <div className="py-6 text-center text-xs text-[#6B7280] dark:text-[#848C9B]">
                      Loading backups…
                    </div>
                  ) : backups.length === 0 ? (
                    <div className="py-6 text-center text-xs text-[#6B7280] dark:text-[#848C9B]">
                      No cloud backups saved yet.
                    </div>
                  ) : (
                    backups.map((b) => {
                      const isExpanded = pendingRestoreId === b.id;
                      return (
                        <div
                          key={b.id}
                          className="rounded-lg border border-[#E5E7EB] dark:border-[#232732] px-3.5 py-3 bg-white dark:bg-[#12151B]"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-[#111827] dark:text-[#E6E8EC] truncate">
                                {b.label}
                              </div>
                              <div className="text-[11px] text-[#6B7280] dark:text-[#848C9B] tabular-nums mt-0.5 flex flex-wrap items-center gap-1.5">
                                <span>
                                  {new Date(b.createdAt).toLocaleString(undefined, {
                                    month: 'short',
                                    day: 'numeric',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>{b.noteCount} notes</span>
                                <span aria-hidden="true">·</span>
                                <span>{b.folderCount} folders</span>
                                <span aria-hidden="true">·</span>
                                <span>{formatBytes(b.byteSize)}</span>
                                <span aria-hidden="true">·</span>
                                <span>{b.encrypted ? 'AES-256 encrypted' : 'Verified SHA-256'}</span>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  if (b.encrypted) {
                                    setPendingRestoreId(isExpanded ? null : b.id);
                                    setRestorePassphrase('');
                                  } else {
                                    void executeRestore(b);
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-[#E5E7EB] dark:border-[#232732] text-[#111827] dark:text-[#E6E8EC] hover:bg-[#F3F4F6] dark:hover:bg-[#232732] cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                                Restore
                              </button>
                              <button
                                type="button"
                                aria-label="Delete backup"
                                disabled={busy}
                                onClick={() => void onDeleteCloudBackup(b.id)}
                                className="p-1.5 rounded-md text-[#6B7280] hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {isExpanded && b.encrypted && (
                            <div className="mt-3 pt-3 border-t border-[#E5E7EB] dark:border-[#232732] flex flex-wrap items-center gap-2">
                              <input
                                type="password"
                                autoFocus
                                value={restorePassphrase}
                                onChange={(e) => setRestorePassphrase(e.target.value)}
                                placeholder="Enter backup passphrase"
                                className="flex-1 min-w-[180px] px-2.5 py-1.5 text-xs rounded-md border border-[#E5E7EB] dark:border-[#232732] bg-[#FAFAFA] dark:bg-[#0F1115] text-[#111827] dark:text-[#E6E8EC] outline-none focus:border-[#2563EB]"
                              />
                              <button
                                type="button"
                                disabled={busy || !restorePassphrase.trim()}
                                onClick={() => void executeRestore(b)}
                                className="px-3 py-1.5 text-xs font-medium rounded-md bg-[#2563EB] text-white hover:bg-[#1D4ED8] disabled:opacity-50 cursor-pointer"
                              >
                                Unlock &amp; restore
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
