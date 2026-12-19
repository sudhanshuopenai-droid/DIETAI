import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CornerDownLeft,
  FilePlus2,
  FileText,
  Network,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { extractSearchSnippet, formatRelativeTime } from '../lib/markdown';
import { NoteItem } from '../types/workspace';

interface SearchModalProps {
  open: boolean;
  notes: NoteItem[];
  getFolderPathLabel: (folderId: string | null) => string;
  onClose: () => void;
  onSelectNote: (noteId: string) => void;
  onCreateNote: () => void;
  onOpenGraph: () => void;
  onOpenBackup: () => void;
}

export const SearchModal: React.FC<SearchModalProps> = ({
  open,
  notes,
  getFolderPathLabel,
  onClose,
  onSelectNote,
  onCreateNote,
  onOpenGraph,
  onOpenBackup,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return [...notes].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 10);
    }
    return notes
      .filter((note) => {
        const folder = getFolderPathLabel(note.folderId).toLowerCase();
        return (
          note.title.toLowerCase().includes(q) ||
          note.content.toLowerCase().includes(q) ||
          note.tags.some((t) => t.toLowerCase().includes(q)) ||
          folder.includes(q)
        );
      })
      .sort((a, b) => {
        const aTitle = a.title.toLowerCase().includes(q) ? 1 : 0;
        const bTitle = b.title.toLowerCase().includes(q) ? 1 : 0;
        if (aTitle !== bTitle) return bTitle - aTitle;
        return b.updatedAt - a.updatedAt;
      })
      .slice(0, 20);
  }, [notes, query, getFolderPathLabel]);

  useEffect(() => {
    if (activeIndex >= matches.length) {
      setActiveIndex(0);
    }
  }, [matches.length, activeIndex]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (matches.length ? (prev + 1) % matches.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        matches.length ? (prev - 1 + matches.length) % matches.length : 0
      );
    } else if (e.key === 'Enter' && matches[activeIndex]) {
      e.preventDefault();
      onSelectNote(matches[activeIndex].id);
      onClose();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-black/35 dark:bg-black/60 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick search"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-xl border border-[#E5E7EB] dark:border-[#232732] bg-white dark:bg-[#15181F] shadow-xl overflow-hidden"
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[#E5E7EB] dark:border-[#232732]">
          <Search className="w-4 h-4 text-[#6B7280] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Search titles, body text, folders, or tags…"
            className="flex-1 min-w-0 bg-transparent text-sm text-[#111827] dark:text-[#E6E8EC] placeholder:text-[#6B7280] outline-none"
          />
          <button
            type="button"
            aria-label="Close search"
            onClick={onClose}
            className="p-1 rounded text-[#6B7280] hover:text-[#111827] dark:hover:text-[#E6E8EC] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[360px] overflow-y-auto folio-scroll p-2">
          {matches.length === 0 ? (
            <div className="py-10 text-center text-sm text-[#6B7280] dark:text-[#848C9B]">
              No matching notes found.
            </div>
          ) : (
            matches.map((note, idx) => {
              const folderLabel = getFolderPathLabel(note.folderId);
              const snippet = extractSearchSnippet(note.content, query, 108);
              const isSelected = idx === activeIndex;
              return (
                <button
                  key={note.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    onSelectNote(note.id);
                    onClose();
                  }}
                  className={`w-full text-left px-3 py-2.5 rounded-lg flex items-start gap-3 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#EFF6FF] dark:bg-[#1E293B]'
                      : 'hover:bg-[#F3F4F6] dark:hover:bg-[#1D212B]'
                  }`}
                >
                  <FileText className="w-4 h-4 text-[#6B7280] dark:text-[#848C9B] mt-0.5 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-sm font-medium text-[#111827] dark:text-[#E6E8EC] truncate">
                        {note.title || 'Untitled'}
                      </span>
                      <span className="text-[11px] tabular-nums text-[#6B7280] dark:text-[#848C9B] whitespace-nowrap shrink-0">
                        {formatRelativeTime(note.updatedAt)}
                      </span>
                    </div>
                    <p className="text-xs text-[#6B7280] dark:text-[#848C9B] truncate mt-0.5">
                      {snippet}
                    </p>
                    <div className="text-[11px] text-[#6B7280] dark:text-[#848C9B] mt-1 flex items-center gap-1.5">
                      <span>{folderLabel || 'Unfiled'}</span>
                      {note.tags.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">
                            {note.tags.map((t) => `#${t}`).join(' · ')}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  {isSelected && (
                    <CornerDownLeft className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA] mt-1 shrink-0" />
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-t border-[#E5E7EB] dark:border-[#232732] bg-[#F9FAFB] dark:bg-[#12151B] text-xs text-[#6B7280] dark:text-[#848C9B]">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                onClose();
                onCreateNote();
              }}
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded hover:bg-[#E5E7EB]/70 dark:hover:bg-[#232732] hover:text-[#111827] dark:hover:text-[#E6E8EC] transition-colors cursor-pointer"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              New note
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenGraph();
              }}
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded hover:bg-[#E5E7EB]/70 dark:hover:bg-[#232732] hover:text-[#111827] dark:hover:text-[#E6E8EC] transition-colors cursor-pointer"
            >
              <Network className="w-3.5 h-3.5" />
              Graph view
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenBackup();
              }}
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded hover:bg-[#E5E7EB]/70 dark:hover:bg-[#232732] hover:text-[#111827] dark:hover:text-[#E6E8EC] transition-colors cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Sync &amp; backup
            </button>
          </div>
          <span className="hidden sm:inline">↑↓ navigate · Enter open · Esc close</span>
        </div>
      </div>
    </div>
  );
};
