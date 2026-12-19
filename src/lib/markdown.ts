import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/common';
import { marked, Renderer, Tokens } from 'marked';
import { NoteItem } from '../types/workspace';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Extracts [[Target]] and [[Target|Alias]] wiki-links outside fenced and inline code.
 */
export function extractWikiLinks(source: string): string[] {
  const withoutFences = source.replace(/(```|~~~)[\s\S]*?\1/g, ' ');
  const withoutInline = withoutFences.replace(/`[^`\n]+`/g, ' ');
  const matches = withoutInline.matchAll(/\[\[([^\]|\n]+)(?:\|[^\]\n]*)?\]\]/g);
  const seen = new Set<string>();
  const targets: string[] = [];
  for (const m of matches) {
    const target = m[1].trim();
    const key = target.toLowerCase();
    if (target && !seen.has(key)) {
      seen.add(key);
      targets.push(target);
    }
  }
  return targets;
}

function preprocessWikiLinks(
  source: string,
  knownTitles?: Set<string>
): string {
  // Split around fenced code blocks and inline code so code stays untouched
  const parts = source.split(/((?:```|~~~)[\s\S]*?(?:```|~~~)|`[^`\n]+`)/g);
  return parts
    .map((segment, idx) => {
      if (idx % 2 === 1) return segment;
      return segment.replace(
        /\[\[([^\]|\n]+)(?:\|([^\]\n]*))?\]\]/g,
        (_match, rawTarget: string, rawAlias?: string) => {
          const target = rawTarget.trim();
          const label = (rawAlias || target).trim();
          if (!target) return _match;
          const exists = knownTitles ? knownTitles.has(target.toLowerCase()) : true;
          const cls = exists ? 'folio-wiki-link' : 'folio-wiki-link folio-wiki-link-missing';
          const titleAttr = exists
            ? `Open "${escapeHtml(target)}"`
            : `Create "${escapeHtml(target)}"`;
          return `<a href="#wiki" class="${cls}" data-wiki-link="${escapeHtml(
            target
          )}" title="${titleAttr}">${escapeHtml(label)}</a>`;
        }
      );
    })
    .join('');
}

export function renderMarkdown(source: string, knownTitles?: Set<string>): string {
  let taskIndex = 0;

  const renderer = new Renderer();

  renderer.code = ({ text, lang }: Tokens.Code) => {
    const cleanLang = (lang || '').trim().split(/\s+/)[0].toLowerCase();
    let highlighted = '';
    let resolvedLang = 'text';

    if (cleanLang && hljs.getLanguage(cleanLang)) {
      highlighted = hljs.highlight(text, { language: cleanLang }).value;
      resolvedLang = cleanLang;
    } else if (text.trim().length > 0 && cleanLang !== 'text' && cleanLang !== 'plain') {
      const auto = hljs.highlightAuto(text);
      if (auto.relevance >= 5 && auto.language) {
        highlighted = auto.value;
        resolvedLang = auto.language;
      } else {
        highlighted = escapeHtml(text);
      }
    } else {
      highlighted = escapeHtml(text);
    }

    return `<div class="folio-code-wrap"><div class="folio-code-header"><span>${escapeHtml(
      resolvedLang
    )}</span><button type="button" class="folio-copy-btn" data-copy-code="true">Copy</button></div><pre><code class="hljs language-${escapeHtml(
      resolvedLang
    )}">${highlighted}</code></pre></div>`;
  };

  renderer.table = function (token: Tokens.Table) {
    const headerCells = token.header
      .map((cell, i) => {
        const align = token.align[i] ? ` style="text-align:${token.align[i]}"` : '';
        return `<th${align}>${this.parser.parseInline(cell.tokens)}</th>`;
      })
      .join('');

    const bodyRows = token.rows
      .map((row) => {
        const cells = row
          .map((cell, i) => {
            const align = token.align[i] ? ` style="text-align:${token.align[i]}"` : '';
            return `<td${align}>${this.parser.parseInline(cell.tokens)}</td>`;
          })
          .join('');
        return `<tr>${cells}</tr>`;
      })
      .join('');

    return `<div class="folio-table-wrap"><table><thead><tr>${headerCells}</tr></thead><tbody>${bodyRows}</tbody></table></div>`;
  };

  renderer.listitem = function (item: Tokens.ListItem) {
    const body = this.parser.parse(item.tokens);
    if (item.task) {
      const currentIdx = taskIndex++;
      const checkedAttr = item.checked ? ' checked="checked"' : '';
      const checkedClass = item.checked ? ' is-checked' : '';
      // Remove default checkbox rendered by marked inside body so we render one clean interactive checkbox
      const cleanedBody = body
        .replace(/<input[^>]*type=["']checkbox["'][^>]*>\s*/i, '')
        .replace(/^<p>([\s\S]*?)<\/p>\s*$/i, '<span>$1</span>');
      return `<li class="task-list-item${checkedClass}"><input type="checkbox" data-task-index="${currentIdx}"${checkedAttr} /><div>${cleanedBody}</div></li>`;
    }
    return `<li>${body}</li>`;
  };

  const preprocessed = preprocessWikiLinks(source || '', knownTitles);
  const rawHtml = marked.parse(preprocessed, {
    gfm: true,
    breaks: true,
    renderer,
    async: false,
  }) as string;

  return DOMPurify.sanitize(rawHtml, {
    ADD_ATTR: ['data-task-index', 'data-copy-code', 'data-wiki-link', 'checked', 'target', 'rel', 'title'],
  });
}

/**
 * Toggle the N-th GFM task list checkbox inside raw Markdown source
 * (skipping lines inside fenced code blocks).
 */
export function toggleMarkdownTaskAtIndex(source: string, targetIndex: number): string {
  const lines = source.split('\n');
  let inFence = false;
  let current = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const match = line.match(/^(\s*[-*+]\s+\[)([ xX])(\]\s*.*)$/);
    if (match) {
      if (current === targetIndex) {
        const nextMark = match[2].toLowerCase() === 'x' ? ' ' : 'x';
        lines[i] = `${match[1]}${nextMark}${match[3]}`;
        return lines.join('\n');
      }
      current++;
    }
  }
  return source;
}

export function getDocumentStats(content: string): {
  words: number;
  chars: number;
  readingMinutes: number;
  lines: number;
} {
  const trimmed = content.trim();
  if (!trimmed) {
    return { words: 0, chars: 0, readingMinutes: 0, lines: 1 };
  }
  const words = trimmed.split(/\s+/).filter(Boolean).length;
  const chars = content.length;
  const readingMinutes = Math.max(1, Math.ceil(words / 220));
  const lines = content.split('\n').length;
  return { words, chars, readingMinutes, lines };
}

export function extractExcerpt(content: string, maxLength = 110): string {
  const plain = content
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#+\s+/gm, '')
    .replace(/^>\s+/gm, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~]/g, '')
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s*/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!plain) return 'Empty document';
  if (plain.length <= maxLength) return plain;
  return `${plain.slice(0, maxLength).trimEnd()}…`;
}

export function extractSearchSnippet(content: string, query: string, maxLength = 120): string {
  const q = query.trim().toLowerCase();
  if (!q) return extractExcerpt(content, maxLength);

  const flat = content
    .replace(/```/g, '')
    .replace(/^#+\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  const idx = flat.toLowerCase().indexOf(q);
  if (idx === -1) return extractExcerpt(content, maxLength);

  const start = Math.max(0, idx - 34);
  const end = Math.min(flat.length, idx + q.length + 72);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < flat.length ? '…' : '';
  return `${prefix}${flat.slice(start, end)}${suffix}`;
}

export function slugifyFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return slug || 'untitled-note';
}

export function formatMarkdownExport(note: NoteItem, folderPath: string): string {
  const frontmatter: string[] = [
    '---',
    `title: "${note.title.replace(/"/g, '\\"')}"`,
  ];
  if (folderPath) {
    frontmatter.push(`folder: "${folderPath.replace(/"/g, '\\"')}"`);
  }
  if (note.tags.length > 0) {
    frontmatter.push(`tags: [${note.tags.map((t) => `"${t}"`).join(', ')}]`);
  }
  frontmatter.push(`updated: "${new Date(note.updatedAt).toISOString()}"`);
  frontmatter.push('---', '');
  return `${frontmatter.join('\n')}\n${note.content}`;
}

export function formatStandaloneHtmlExport(
  note: NoteItem,
  folderPath: string,
  darkTheme: boolean
): string {
  const bodyHtml = renderMarkdown(note.content)
    // Remove interactive copy button chrome for exported static document
    .replace(/<button[^>]*class="folio-copy-btn"[^>]*>.*?<\/button>/gi, '');

  const metaParts: string[] = [];
  if (folderPath) metaParts.push(escapeHtml(folderPath));
  if (note.tags.length > 0) metaParts.push(note.tags.map((t) => `#${escapeHtml(t)}`).join(' · '));
  metaParts.push(
    escapeHtml(
      new Date(note.updatedAt).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      })
    )
  );

  const bg = darkTheme ? '#0F1115' : '#FAFAFA';
  const surface = darkTheme ? '#15181F' : '#F3F4F6';
  const codeHead = darkTheme ? '#12151B' : '#FFFFFF';
  const border = darkTheme ? '#232732' : '#E5E7EB';
  const ink = darkTheme ? '#E6E8EC' : '#111827';
  const muted = darkTheme ? '#848C9B' : '#6B7280';
  const accent = darkTheme ? '#60A5FA' : '#2563EB';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(note.title)}</title>
  <style>
    :root { color-scheme: ${darkTheme ? 'dark' : 'light'}; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 48px 24px 80px;
      background: ${bg};
      color: ${ink};
      font-family: Georgia, 'Times New Roman', serif;
      font-size: 17px;
      line-height: 1.75;
    }
    main { max-width: 740px; margin: 0 auto; }
    .meta {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      font-size: 13px;
      color: ${muted};
      margin-bottom: 24px;
      padding-bottom: 16px;
      border-bottom: 1px solid ${border};
    }
    h1, h2, h3, h4 {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      letter-spacing: -0.02em;
      line-height: 1.28;
      margin-top: 2em;
      margin-bottom: 0.65em;
    }
    h1 { font-size: 2rem; margin-top: 0; padding-bottom: 0.5rem; border-bottom: 1px solid ${border}; }
    h2 { font-size: 1.4rem; }
    h3 { font-size: 1.15rem; }
    a { color: ${accent}; text-underline-offset: 3px; }
    blockquote {
      margin: 1.5em 0;
      padding: 0.9em 1.2em;
      background: ${surface};
      border: 1px solid ${border};
      border-radius: 8px;
      font-style: italic;
    }
    blockquote > :last-child { margin-bottom: 0; }
    :not(pre) > code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.85em;
      background: ${surface};
      border: 1px solid ${border};
      border-radius: 4px;
      padding: 0.12em 0.35em;
    }
    .folio-code-wrap {
      margin: 1.4em 0;
      background: ${surface};
      border: 1px solid ${border};
      border-radius: 8px;
      overflow: hidden;
    }
    .folio-code-header {
      padding: 6px 12px;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      font-size: 12px;
      color: ${muted};
      background: ${codeHead};
      border-bottom: 1px solid ${border};
    }
    pre {
      margin: 0;
      padding: 14px 16px;
      overflow-x: auto;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 13.5px;
      line-height: 1.6;
    }
    .folio-table-wrap {
      margin: 1.4em 0;
      border: 1px solid ${border};
      border-radius: 8px;
      overflow-x: auto;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      font-size: 14px;
    }
    th, td {
      padding: 9px 12px;
      text-align: left;
      border-bottom: 1px solid ${border};
    }
    th { background: ${surface}; font-weight: 600; }
    tbody tr:last-child td { border-bottom: 0; }
    hr { border: 0; border-top: 1px solid ${border}; margin: 2em 0; }
    .task-list-item { list-style: none; margin-left: -1.5em; display: flex; gap: 0.55em; align-items: flex-start; }
    .task-list-item input { margin-top: 0.42em; }
    .is-checked { color: ${muted}; text-decoration: line-through; }
    img { max-width: 100%; border-radius: 8px; border: 1px solid ${border}; }
    @media print {
      body { background: #fff; color: #111; padding: 0; }
      .folio-code-wrap, blockquote, .folio-table-wrap { break-inside: avoid; }
    }
  </style>
</head>
<body>
  <main>
    <div class="meta">${metaParts.join(' &nbsp;·&nbsp; ')}</div>
    ${bodyHtml}
  </main>
</body>
</html>`;
}

export function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatRelativeTime(timestamp: number): string {
  const diff = Date.now() - timestamp;
  if (diff < 60_000) return 'Just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)}d ago`;
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

export interface FormattingActionResult {
  nextValue: string;
  selectionStart: number;
  selectionEnd: number;
}

export function applyInlineWrap(
  value: string,
  start: number,
  end: number,
  prefix: string,
  suffix: string,
  placeholder: string
): FormattingActionResult {
  const selected = value.slice(start, end);
  if (selected) {
    const nextValue = value.slice(0, start) + prefix + selected + suffix + value.slice(end);
    return {
      nextValue,
      selectionStart: start + prefix.length,
      selectionEnd: end + prefix.length,
    };
  }
  const nextValue = value.slice(0, start) + prefix + placeholder + suffix + value.slice(end);
  return {
    nextValue,
    selectionStart: start + prefix.length,
    selectionEnd: start + prefix.length + placeholder.length,
  };
}

export function applyLinePrefix(
  value: string,
  start: number,
  end: number,
  prefix: string
): FormattingActionResult {
  const lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
  const lineEndRaw = value.indexOf('\n', end);
  const lineEnd = lineEndRaw === -1 ? value.length : lineEndRaw;
  const block = value.slice(lineStart, lineEnd);
  const lines = block.split('\n');
  const nextBlock = lines.map((line) => `${prefix}${line}`).join('\n');
  const nextValue = value.slice(0, lineStart) + nextBlock + value.slice(lineEnd);
  return {
    nextValue,
    selectionStart: lineStart + prefix.length,
    selectionEnd: lineStart + nextBlock.length,
  };
}
