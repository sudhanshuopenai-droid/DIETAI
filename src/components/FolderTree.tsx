import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  Trash2,
} from 'lucide-react';
import { CollectionFilter, FolderItem, LIMITS } from '../types/workspace';

interface FolderTreeProps {
  folders: FolderItem[];
  noteCounts: Map<string, number>;
  collectionFilter: CollectionFilter;
  expandedIds: Set<string>;
  onToggleExpand: (folderId: string) => void;
  onSelectFolder: (folderId: string) => void;
  onCreateFolder: (name: string, parentId: string | null) => void;
  onRenameFolder: (folderId: string, name: string) => void;
  onDeleteFolder: (folderId: string) => void;
}

export const FolderTree: React.FC<FolderTreeProps> = ({
  folders,
  noteCounts,
  collectionFilter,
  expandedIds,
  onToggleExpand,
  onSelectFolder,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
}) => {
  const [creatingParentId, setCreatingParentId] = useState<string | null | undefined>(undefined);
  const [draftName, setDraftName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const childrenByParent = useMemo(() => {
    const map = new Map<string | null, FolderItem[]>();
    const idSet = new Set(folders.map((f) => f.id));
    for (const folder of folders) {
      const parentKey = folder.parentId && idSet.has(folder.parentId) ? folder.parentId : null;
      const list = map.get(parentKey) || [];
      list.push(folder);
      map.set(parentKey, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.name.localeCompare(b.name));
    }
    return map;
  }, [folders]);

  const countSubtreeNotes = (folderId: string): number => {
    let total = noteCounts.get(folderId) || 0;
    const kids = childrenByParent.get(folderId) || [];
    for (const k of kids) {
      total += countSubtreeNotes(k.id);
    }
    return total;
  };

  const submitCreate = () => {
    const trimmed = draftName.trim().slice(0, LIMITS.FOLDER_NAME_MAX);
    if (trimmed && creatingParentId !== undefined) {
      onCreateFolder(trimmed, creatingParentId);
    }
    setCreatingParentId(undefined);
    setDraftName('');
  };

  const submitRename = () => {
    const trimmed = renameValue.trim().slice(0, LIMITS.FOLDER_NAME_MAX);
    if (trimmed && renamingId) {
      onRenameFolder(renamingId, trimmed);
    }
    setRenamingId(null);
    setRenameValue('');
  };

  const renderBranch = (parentId: string | null, depth: number): React.ReactNode => {
    const items = childrenByParent.get(parentId) || [];
    return (
      <>
        {items.map((folder) => {
          const kids = childrenByParent.get(folder.id) || [];
          const hasKids = kids.length > 0;
          const isExpanded = expandedIds.has(folder.id);
          const isActive =
            collectionFilter.type === 'folder' && collectionFilter.folderId === folder.id;
          const totalCount = countSubtreeNotes(folder.id);

          return (
            <div key={folder.id}>
              <div
                className={`group flex items-center gap-1 rounded-md pr-1.5 transition-colors duration-150 ${
                  isActive
                    ? 'bg-[#E5E7EB]/85 dark:bg-[#232732] text-[#111827] dark:text-[#E6E8EC] font-medium'
                    : 'text-[#4B5563] dark:text-[#B1B7C3] hover:bg-[#E5E7EB]/50 dark:hover:bg-[#1D212B] hover:text-[#111827] dark:hover:text-[#E6E8EC]'
                }`}
                style={{ paddingLeft: `${8 + depth * 14}px` }}
              >
                <button
                  type="button"
                  aria-label={isExpanded ? 'Collapse folder' : 'Expand folder'}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (hasKids) onToggleExpand(folder.id);
                  }}
                  className={`w-5 h-5 flex items-center justify-center rounded shrink-0 transition-colors ${
                    hasKids
                      ? 'text-[#6B7280] hover:text-[#111827] dark:hover:text-[#E6E8EC] cursor-pointer'
                      : 'text-transparent pointer-events-none'
                  }`}
                >
                  {isExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                </button>

                {renamingId === folder.id ? (
                  <input
                    autoFocus
                    type="text"
                    value={renameValue}
                    maxLength={LIMITS.FOLDER_NAME_MAX}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onBlur={submitRename}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') submitRename();
                      if (e.key === 'Escape') {
                        setRenamingId(null);
                        setRenameValue('');
                      }
                    }}
                    className="flex-1 min-w-0 my-1 px-1.5 py-0.5 text-[13px] rounded border border-[#2563EB] bg-white dark:bg-[#0F1115] text-[#111827] dark:text-[#E6E8EC] outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => onSelectFolder(folder.id)}
                    className="flex-1 min-w-0 flex items-center gap-2 py-1.5 text-left text-[13px] cursor-pointer"
                  >
                    {isExpanded && hasKids ? (
                      <FolderOpen className="w-3.5 h-3.5 shrink-0 text-[#6B7280] dark:text-[#848C9B]" />
                    ) : (
                      <Folder className="w-3.5 h-3.5 shrink-0 text-[#6B7280] dark:text-[#848C9B]" />
                    )}
                    <span className="truncate">{folder.name}</span>
                  </button>
                )}

                {renamingId !== folder.id && (
                  <div className="flex items-center shrink-0">
                    <span className="text-[11px] tabular-nums text-[#6B7280] dark:text-[#848C9B] px-1 group-hover:hidden">
                      {totalCount}
                    </span>
                    <div className="hidden group-hover:flex items-center gap-0.5">
                      <button
                        type="button"
                        title="New subfolder"
                        aria-label="New subfolder"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!isExpanded) onToggleExpand(folder.id);
                          setCreatingParentId(folder.id);
                          setDraftName('');
                        }}
                        className="p-1 rounded hover:bg-[#D1D5DB]/70 dark:hover:bg-[#2F3545] text-[#6B7280] hover:text-[#111827] dark:hover:text-[#E6E8EC] cursor-pointer"
                      >
                        <FolderPlus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        title="Rename folder"
                        aria-label="Rename folder"
                        onClick={(e) => {
                          e.stopPropagation();
                          setRenamingId(folder.id);
                          setRenameValue(folder.name);
                        }}
                        className="p-1 rounded hover:bg-[#D1D5DB]/70 dark:hover:bg-[#2F3545] text-[#6B7280] hover:text-[#111827] dark:hover:text-[#E6E8EC] cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        title="Delete folder"
                        aria-label="Delete folder"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteFolder(folder.id);
                        }}
                        className="p-1 rounded hover:bg-red-100 dark:hover:bg-red-950/60 text-[#6B7280] hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {creatingParentId === folder.id && (
                <div
                  className="py-1 pr-2"
                  style={{ paddingLeft: `${28 + depth * 14}px` }}
                >
                  <input
                    autoFocus
                    type="text"
                    placeholder="Subfolder name…"
                    value={draftName}
                    maxLength={LIMITS.FOLDER_NAME_MAX}
                    onChange={(e) => setDraftName(e.target.value)}
                    onBlur={submitCreate}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') submitCreate();
                      if (e.key === 'Escape') {
                        setCreatingParentId(undefined);
                        setDraftName('');
                      }
                    }}
                    className="w-full px-2 py-1 text-[13px] rounded-md border border-[#2563EB] bg-white dark:bg-[#0F1115] text-[#111827] dark:text-[#E6E8EC] outline-none"
                  />
                </div>
              )}

              {hasKids && isExpanded && renderBranch(folder.id, depth + 1)}
            </div>
          );
        })}
      </>
    );
  };

  return (
    <div className="space-y-0.5">
      <div className="flex items-center justify-between px-2.5 pb-1">
        <span className="text-[12px] font-medium text-[#6B7280] dark:text-[#848C9B]">
          Folders
        </span>
        <button
          type="button"
          title="New folder"
          aria-label="New folder"
          onClick={() => {
            setCreatingParentId(null);
            setDraftName('');
          }}
          className="p-1 rounded hover:bg-[#E5E7EB]/70 dark:hover:bg-[#232732] text-[#6B7280] hover:text-[#111827] dark:hover:text-[#E6E8EC] transition-colors cursor-pointer"
        >
          <FolderPlus className="w-3.5 h-3.5" />
        </button>
      </div>

      {creatingParentId === null && (
        <div className="px-2 pb-1">
          <input
            autoFocus
            type="text"
            placeholder="Folder name…"
            value={draftName}
            maxLength={LIMITS.FOLDER_NAME_MAX}
            onChange={(e) => setDraftName(e.target.value)}
            onBlur={submitCreate}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitCreate();
              if (e.key === 'Escape') {
                setCreatingParentId(undefined);
                setDraftName('');
              }
            }}
            className="w-full px-2.5 py-1 text-[13px] rounded-md border border-[#2563EB] bg-white dark:bg-[#0F1115] text-[#111827] dark:text-[#E6E8EC] outline-none"
          />
        </div>
      )}

      {folders.length === 0 && creatingParentId === undefined ? (
        <p className="px-2.5 py-1.5 text-[12px] text-[#6B7280] dark:text-[#848C9B]">
          No folders yet
        </p>
      ) : (
        renderBranch(null, 0)
      )}
    </div>
  );
};
