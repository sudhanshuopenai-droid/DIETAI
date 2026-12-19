import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Bold,
  CheckSquare,
  Code,
  Code2,
  Folder,
  Hash,
  Heading2,
  Italic,
  Link2,
  List,
  Minus,
  Quote,
  Strikethrough,
  Table,
  X,
} from 'lucide-react';
import {
  applyInlineWrap,
  applyLinePrefix,
  getDocumentStats,
  renderMarkdown,
  toggleMarkdownTaskAtIndex,
} from '../lib/markdown';
import {
  FolderItem,
  LIMITS,
  NoteItem,
  ViewMode,
  normalizeTag,
} from '../types/workspace';

interface MarkdownEditorPaneProps {
  note: NoteItem;
  allNotes: NoteItem[];
  folders: FolderItem[];
  backlinks: NoteItem[];
  viewMode: ViewMode;
  focusMode: boolean;
  saveStatus: 'saved' | 'saving' | 'local';
  onUpdateNote: (patch: Partial<Pick<NoteItem, 'title' | 'content' | 'tags' | 'folderId'>>) => void;
  onOpenWikiLink: (targetTitle: string) => void;
  onOpenNoteById: (noteId: string) => void;
  onNotify: (message: string) => void;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
}

export const MarkdownEditorPane: React.FC<MarkdownEditorPaneProps> = ({
  note,
  allNotes,
  folders,
  backlinks,
  viewMode,
  focusMode,
  saveStatus,
  onUpdateNote,
  onOpenWikiLink,
  onOpenNoteById,
  onNotify,
  textareaRef,
}) => {
  const previewScrollRef = useRef<HTMLDivElement | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const syncLockRef = useRef<'none' | 'editor' | 'preview'>('none');

  const [splitRatio, setSplitRatio] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('folio-split-ratio'));
      return saved >= 30 && saved <= 70 ? saved : 50;
    } catch {
      return 50;
    }
  });
  const [tagDraft, setTagDraft] = useState('');
  const [draggingSplit, setDraggingSplit] = useState(false);

  const knownTitles = useMemo(
    () => new Set(allNotes.map((n) => n.title.trim().toLowerCase()).filter(Boolean)),
    [allNotes]
  );

  const renderedHtml = useMemo(
    () => renderMarkdown(note.content, knownTitles),
    [note.content, knownTitles]
  );

  const stats = useMemo(() => getDocumentStats(note.content), [note.content]);

  const applyFormat = (
    kind:
      | 'bold'
      | 'italic'
      | 'strike'
      | 'h2'
      | 'quote'
      | 'code'
      | 'codeblock'
      | 'ul'
      | 'task'
      | 'link'
      | 'wiki'
      | 'table'
      | 'hr'
  ) => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const val = note.content;

    let res = { nextValue: val, selectionStart: start, selectionEnd: end };
    switch (kind) {
      case 'bold':
        res = applyInlineWrap(val, start, end, '**', '**', 'bold text');
        break;
      case 'italic':
        res = applyInlineWrap(val, start, end, '*', '*', 'italic text');
        break;
      case 'strike':
        res = applyInlineWrap(val, start, end, '~~', '~~', 'strikethrough');
        break;
      case 'code':
        res = applyInlineWrap(val, start, end, '`', '`', 'code');
        break;
      case 'link':
        res = applyInlineWrap(val, start, end, '[', '](https://)', 'link text');
        break;
      case 'wiki':
        res = applyInlineWrap(val, start, end, '[[', ']]', 'Note Title');
        break;
      case 'h2':
        res = applyLinePrefix(val, start, end, '## ');
        break;
      case 'quote':
        res = applyLinePrefix(val, start, end, '> ');
        break;
      case 'ul':
        res = applyLinePrefix(val, start, end, '- ');
        break;
      case 'task':
        res = applyLinePrefix(val, start, end, '- [ ] ');
        break;
      case 'codeblock': {
        const selected = val.slice(start, end) || '// code here';
        const snippet = `\n\`\`\`ts\n${selected}\n\`\`\`\n`;
        res = {
          nextValue: val.slice(0, start) + snippet + val.slice(end),
          selectionStart: start + 7,
          selectionEnd: start + 7 + selected.length,
        };
        break;
      }
      case 'table': {
        const table = `\n| Column A | Column B |\n| --- | --- |\n| Value 1 | Value 2 |\n`;
        res = {
          nextValue: val.slice(0, start) + table + val.slice(end),
          selectionStart: start + table.length,
          selectionEnd: start + table.length,
        };
        break;
      }
      case 'hr': {
        const hr = `\n---\n`;
        res = {
          nextValue: val.slice(0, start) + hr + val.slice(end),
          selectionStart: start + hr.length,
          selectionEnd: start + hr.length,
        };
        break;
      }
    }

    onUpdateNote({ content: res.nextValue.slice(0, LIMITS.NOTE_CONTENT_MAX) });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(res.selectionStart, res.selectionEnd);
    });
  };

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      applyFormat('bold');
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'i') {
      e.preventDefault();
      applyFormat('italic');
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const nextValue = note.content.slice(0, start) + '  ' + note.content.slice(end);
      onUpdateNote({ content: nextValue });
      requestAnimationFrame(() => el.setSelectionRange(start + 2, start + 2));
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      const start = el.selectionStart;
      const lineStart = note.content.lastIndexOf('\n', start - 1) + 1;
      const currentLine = note.content.slice(lineStart, start);
      const taskMatch = currentLine.match(/^(\s*[-*+]\s+\[[ xX]\]\s+)(.*)$/);
      const bulletMatch = currentLine.match(/^(\s*[-*+]\s+)(.*)$/);
      const numMatch = currentLine.match(/^(\s*)(\d+)\.\s+(.*)$/);

      if (taskMatch) {
        e.preventDefault();
        const insert = taskMatch[2].trim() === '' ? '' : `\n${taskMatch[1].replace(/\[[xX]\]/, '[ ]')}`;
        const replaceFrom = taskMatch[2].trim() === '' ? lineStart : start;
        const nextValue = note.content.slice(0, replaceFrom) + insert + note.content.slice(el.selectionEnd);
        onUpdateNote({ content: nextValue });
        const pos = replaceFrom + insert.length;
        requestAnimationFrame(() => el.setSelectionRange(pos, pos));
      } else if (bulletMatch) {
        e.preventDefault();
        const insert = bulletMatch[2].trim() === '' ? '' : `\n${bulletMatch[1]}`;
        const replaceFrom = bulletMatch[2].trim() === '' ? lineStart : start;
        const nextValue = note.content.slice(0, replaceFrom) + insert + note.content.slice(el.selectionEnd);
        onUpdateNote({ content: nextValue });
        const pos = replaceFrom + insert.length;
        requestAnimationFrame(() => el.setSelectionRange(pos, pos));
      } else if (numMatch) {
        e.preventDefault();
        const insert =
          numMatch[3].trim() === '' ? '' : `\n${numMatch[1]}${Number(numMatch[2]) + 1}. `;
        const replaceFrom = numMatch[3].trim() === '' ? lineStart : start;
        const nextValue = note.content.slice(0, replaceFrom) + insert + note.content.slice(el.selectionEnd);
        onUpdateNote({ content: nextValue });
        const pos = replaceFrom + insert.length;
        requestAnimationFrame(() => el.setSelectionRange(pos, pos));
      }
    }
  };

  const handleEditorScroll = () => {
    if (viewMode !== 'split' || syncLockRef.current === 'preview') return;
    const editor = textareaRef.current;
    const preview = previewScrollRef.current;
    if (!editor || !preview) return;
    const maxEditor = editor.scrollHeight - editor.clientHeight;
    const maxPreview = preview.scrollHeight - preview.clientHeight;
    if (maxEditor <= 0 || maxPreview <= 0) return;
    syncLockRef.current = 'editor';
    preview.scrollTop = (editor.scrollTop / maxEditor) * maxPreview;
    requestAnimationFrame(() => {
      syncLockRef.current = 'none';
    });
  };

  const handlePreviewScroll = () => {
    if (viewMode !== 'split' || syncLockRef.current === 'editor') return;
    const editor = textareaRef.current;
    const preview = previewScrollRef.current;
    if (!editor || !preview) return;
    const maxEditor = editor.scrollHeight - editor.clientHeight;
    const maxPreview = preview.scrollHeight - preview.clientHeight;
    if (maxEditor <= 0 || maxPreview <= 0) return;
    syncLockRef.current = 'preview';
    editor.scrollTop = (preview.scrollTop / maxPreview) * maxEditor;
    requestAnimationFrame(() => {
      syncLockRef.current = 'none';
    });
  };

  const handlePreviewClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;

    // Interactive task checkbox
    if (target instanceof HTMLInputElement && target.dataset.taskIndex !== undefined) {
      const idx = Number(target.dataset.taskIndex);
      if (!Number.isNaN(idx)) {
        const nextContent = toggleMarkdownTaskAtIndex(note.content, idx);
        onUpdateNote({ content: nextContent });
      }
      return;
    }

    // Copy button inside rendered code block
    const copyBtn = target.closest('[data-copy-code]') as HTMLElement | null;
    if (copyBtn) {
      const wrap = copyBtn.closest('.folio-code-wrap');
      const codeEl = wrap?.querySelector('pre code');
      if (codeEl?.textContent) {
        void navigator.clipboard.writeText(codeEl.textContent);
        const orig = copyBtn.textContent;
        copyBtn.textContent = 'Copied';
        setTimeout(() => {
          copyBtn.textContent = orig || 'Copy';
        }, 1200);
        onNotify('Code copied to clipboard');
      }
      return;
    }

    // Wiki-link navigation
    const wikiAnchor = target.closest('a[data-wiki-link]') as HTMLAnchorElement | null;
    if (wikiAnchor) {
      e.preventDefault();
      const linkTarget = wikiAnchor.dataset.wikiLink;
      if (linkTarget) onOpenWikiLink(linkTarget);
    }
  };

  const handleAddTag = () => {
    const clean = normalizeTag(tagDraft);
    setTagDraft('');
    if (!clean || note.tags.includes(clean)) return;
    if (note.tags.length >= LIMITS.TAGS_MAX_COUNT) {
      onNotify(`Up to ${LIMITS.TAGS_MAX_COUNT} tags per note`);
      return;
    }
    onUpdateNote({ tags: [...note.tags, clean] });
  };

  const handleRemoveTag = (tag: string) => {
    onUpdateNote({ tags: note.tags.filter((t) => t !== tag) });
  };

  const startSplitDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDraggingSplit(true);
    const onMove = (ev: PointerEvent) => {
      const rect = splitContainerRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      const clamped = Math.max(30, Math.min(70, pct));
      setSplitRatio(clamped);
      try {
        localStorage.setItem('folio-split-ratio', String(Math.round(clamped)));
      } catch {
        // ignore
      }
    };
    const onUp = () => {
      setDraggingSplit(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const toolbarButtons: Array<{
    id: Parameters<typeof applyFormat>[0];
    label: string;
    icon: React.ReactNode;
  }> = [
    { id: 'bold', label: 'Bold (Cmd+B)', icon: <Bold className="w-3.5 h-3.5" /> },
    { id: 'italic', label: 'Italic (Cmd+I)', icon: <Italic className="w-3.5 h-3.5" /> },
    { id: 'strike', label: 'Strikethrough', icon: <Strikethrough className="w-3.5 h-3.5" /> },
    { id: 'h2', label: 'Heading', icon: <Heading2 className="w-3.5 h-3.5" /> },
    { id: 'quote', label: 'Blockquote', icon: <Quote className="w-3.5 h-3.5" /> },
    { id: 'code', label: 'Inline code', icon: <Code className="w-3.5 h-3.5" /> },
    { id: 'codeblock', label: 'Code block', icon: <Code2 className="w-3.5 h-3.5" /> },
    { id: 'ul', label: 'Bullet list', icon: <List className="w-3.5 h-3.5" /> },
    { id: 'task', label: 'Task list', icon: <CheckSquare className="w-3.5 h-3.5" /> },
    { id: 'link', label: 'Link', icon: <Link2 className="w-3.5 h-3.5" /> },
    { id: 'wiki', label: 'Wiki-link [[...]]', icon: <Hash className="w-3.5 h-3.5" /> },
    { id: 'table', label: 'Table', icon: <Table className="w-3.5 h-3.5" /> },
    { id: 'hr', label: 'Divider', icon: <Minus className="w-3.5 h-3.5" /> },
  ];

  const showEditor = viewMode === 'edit' || viewMode === 'split';
  const showPreview = viewMode === 'preview' || viewMode === 'split';

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-[#FAFAFA] dark:bg-[#0F1115]">
      {/* Note metadata header (clean unboxed text, no pills) */}
      <div className={`px-6 lg:px-8 pt-5 pb-3 border-b border-[#ECEEF1] dark:border-[#1D212B] ${focusMode ? 'max-w-3xl mx-auto w-full border-b-0 pt-8' : ''}`}>
        <input
          type="text"
          value={note.title}
          maxLength={LIMITS.NOTE_TITLE_MAX}
          onChange={(e) => onUpdateNote({ title: e.target.value })}
          placeholder="Untitled document"
          className="w-full bg-transparent text-2xl font-bold tracking-tight text-[#111827] dark:text-[#E6E8EC] placeholder:text-[#9CA3AF] dark:placeholder:text-[#4B5563] outline-none"
        />

        {!focusMode && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mt-2.5 text-xs text-[#6B7280] dark:text-[#848C9B]">
            <label className="inline-flex items-center gap-1.5">
              <Folder className="w-3.5 h-3.5 shrink-0" />
              <select
                value={note.folderId || ''}
                aria-label="Folder"
                onChange={(e) => onUpdateNote({ folderId: e.target.value || null })}
                className="bg-transparent text-xs text-[#4B5563] dark:text-[#B1B7C3] outline-none cursor-pointer hover:text-[#111827] dark:hover:text-[#E6E8EC]"
              >
                <option value="" className="bg-white dark:bg-[#15181F]">Unfiled</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id} className="bg-white dark:bg-[#15181F]">
                    {f.name}
                  </option>
                ))}
              </select>
            </label>

            <span aria-hidden="true">·</span>

            <div className="flex flex-wrap items-center gap-2">
              {note.tags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 text-xs text-[#4B5563] dark:text-[#B1B7C3]"
                >
                  <span>#{tag}</span>
                  <button
                    type="button"
                    aria-label={`Remove tag ${tag}`}
                    onClick={() => handleRemoveTag(tag)}
                    className="text-[#9CA3AF] hover:text-[#111827] dark:hover:text-[#E6E8EC] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
              {note.tags.length < LIMITS.TAGS_MAX_COUNT && (
                <input
                  type="text"
                  value={tagDraft}
                  maxLength={LIMITS.TAG_MAX}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      handleAddTag();
                    }
                  }}
                  onBlur={() => {
                    if (tagDraft.trim()) handleAddTag();
                  }}
                  placeholder="+ add tag"
                  className="w-20 bg-transparent text-xs text-[#111827] dark:text-[#E6E8EC] placeholder:text-[#9CA3AF] dark:placeholder:text-[#6B7280] outline-none"
                />
              )}
            </div>
          </div>
        )}
      </div>

      {/* Formatting toolbar (only when editing outside focus mode) */}
      {showEditor && !focusMode && (
        <div className="flex items-center gap-0.5 px-5 lg:px-7 py-1.5 border-b border-[#ECEEF1] dark:border-[#1D212B] overflow-x-auto bg-white/60 dark:bg-[#12151B]/60">
          {toolbarButtons.map((btn) => (
            <button
              key={btn.id}
              type="button"
              title={btn.label}
              aria-label={btn.label}
              onClick={() => applyFormat(btn.id)}
              className="p-1.5 rounded-md text-[#6B7280] dark:text-[#848C9B] hover:text-[#111827] dark:hover:text-[#E6E8EC] hover:bg-[#E5E7EB]/65 dark:hover:bg-[#232732] transition-colors shrink-0 cursor-pointer"
            >
              {btn.icon}
            </button>
          ))}
        </div>
      )}

      {/* Main split / edit / preview canvas */}
      <div
        ref={splitContainerRef}
        className={`flex-1 min-h-0 flex ${draggingSplit ? 'select-none cursor-col-resize' : ''}`}
      >
        {showEditor && (
          <div
            className="min-w-0 flex flex-col h-full"
            style={
              viewMode === 'split'
                ? { width: `${splitRatio}%` }
                : { width: '100%' }
            }
          >
            <textarea
              ref={textareaRef}
              value={note.content}
              maxLength={LIMITS.NOTE_CONTENT_MAX}
              onChange={(e) => onUpdateNote({ content: e.target.value })}
              onKeyDown={handleEditorKeyDown}
              onScroll={handleEditorScroll}
              spellCheck
              placeholder="Write in Markdown… Use [[Note Title]] to link to other documents."
              className={`folio-editor folio-scroll flex-1 w-full resize-none bg-transparent text-[14px] text-[#111827] dark:text-[#E6E8EC] placeholder:text-[#9CA3AF] dark:placeholder:text-[#4B5563] outline-none py-6 ${
                viewMode === 'edit'
                  ? 'max-w-3xl mx-auto px-6 lg:px-8'
                  : 'px-6 lg:px-8'
              }`}
            />
          </div>
        )}

        {viewMode === 'split' && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize editor and preview panes"
            onPointerDown={startSplitDrag}
            className="w-px shrink-0 relative bg-[#E5E7EB] dark:bg-[#232732] cursor-col-resize group"
          >
            <div className="absolute inset-y-0 -left-1.5 -right-1.5 group-hover:bg-[#2563EB]/15 transition-colors" />
          </div>
        )}

        {showPreview && (
          <div
            ref={previewScrollRef}
            onScroll={handlePreviewScroll}
            onClick={handlePreviewClick}
            className="min-w-0 flex-1 h-full overflow-y-auto folio-scroll bg-white dark:bg-[#12151B]"
          >
            <div
              className={`px-6 lg:px-10 py-7 ${
                viewMode === 'preview' ? 'max-w-3xl mx-auto' : 'max-w-2xl mx-auto'
              }`}
            >
              {note.content.trim() ? (
                <article
                  className="folio-prose"
                  dangerouslySetInnerHTML={{ __html: renderedHtml }}
                />
              ) : (
                <p className="text-sm text-[#6B7280] dark:text-[#848C9B] italic">
                  Live preview updates as you type.
                </p>
              )}

              {backlinks.length > 0 && !focusMode && (
                <div className="mt-12 pt-6 border-t border-[#E5E7EB] dark:border-[#232732]">
                  <div className="text-xs font-medium text-[#6B7280] dark:text-[#848C9B] mb-2.5 tabular-nums">
                    Linked mentions ({backlinks.length})
                  </div>
                  <div className="space-y-1">
                    {backlinks.map((bl) => (
                      <button
                        key={bl.id}
                        type="button"
                        onClick={() => onOpenNoteById(bl.id)}
                        className="w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-md text-left text-xs text-[#4B5563] dark:text-[#B1B7C3] hover:bg-[#F3F4F6] dark:hover:bg-[#1D212B] hover:text-[#111827] dark:hover:text-[#E6E8EC] transition-colors cursor-pointer"
                      >
                        <span className="truncate font-medium">{bl.title}</span>
                        <ArrowUpRight className="w-3.5 h-3.5 text-[#6B7280] shrink-0" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Minimal footer strip (real document info only) */}
      <div className="flex items-center justify-between px-6 lg:px-8 py-1.5 border-t border-[#ECEEF1] dark:border-[#1D212B] text-[11px] text-[#6B7280] dark:text-[#848C9B] tabular-nums bg-[#FAFAFA] dark:bg-[#0F1115]">
        <span>
          {saveStatus === 'saving'
            ? 'Saving…'
            : saveStatus === 'saved'
            ? 'Synced to cloud'
            : 'Saved locally'}
        </span>
        <span>
          {stats.words.toLocaleString()} words · {stats.chars.toLocaleString()} chars ·{' '}
          {stats.readingMinutes} min read
        </span>
      </div>
    </div>
  );
};
