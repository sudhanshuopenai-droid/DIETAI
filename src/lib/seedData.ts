import { FolderItem, NoteItem } from '../types/workspace';

export function buildStarterWorkspace(ownerId: string): {
  folders: FolderItem[];
  notes: NoteItem[];
} {
  const now = Date.now();
  const min = 60_000;
  const hour = 60 * min;

  const folders: FolderItem[] = [
    {
      id: 'fld-guides',
      ownerId,
      name: 'Guides',
      parentId: null,
      createdAt: now - 48 * hour,
      updatedAt: now - 48 * hour,
    },
    {
      id: 'fld-engineering',
      ownerId,
      name: 'Engineering',
      parentId: null,
      createdAt: now - 36 * hour,
      updatedAt: now - 36 * hour,
    },
    {
      id: 'fld-architecture',
      ownerId,
      name: 'Architecture',
      parentId: 'fld-engineering',
      createdAt: now - 24 * hour,
      updatedAt: now - 24 * hour,
    },
  ];

  const notes: NoteItem[] = [
    {
      id: 'note-welcome',
      ownerId,
      folderId: 'fld-guides',
      title: 'Welcome to Folio',
      tags: ['getting-started', 'guide'],
      isPinned: true,
      createdAt: now - 48 * hour,
      updatedAt: now - 2 * hour,
      content: `# Welcome to Folio

A calm, distraction-free workspace for Markdown notes, technical specs, and long-form documentation.

> Good documentation removes friction for your future self. Write cleanly, organize lightly, and let search do the heavy lifting.

## Key Capabilities

- **Collapsible folder tree** — Nest folders cleanly inside the left sidebar, or keep notes unfiled.
- **Tag filtering** — Click any tag in the sidebar to narrow down your list instantaneously.
- **Instant full-text search** — Press \`Ctrl/Cmd + K\` from anywhere to jump straight to a note or heading.
- **Split-pane live preview** — Write on the left, read polished editorial typography on the right, and drag the divider to resize.
- **One-click export** — Download any note as a clean \`.md\` file or a standalone styled \`.html\` document.

## Interactive Checklist

- [x] Explore the split-pane live preview
- [x] Toggle dark or light appearance in the sidebar
- [ ] Click a checkbox right here in the preview to update the Markdown source
- [ ] Try creating a nested subfolder under **Engineering**
- [ ] Export this document as standalone HTML

## Related Documentation

- [[HTTP API Design Guidelines]] — REST endpoint structure and error envelopes
- [[Production Release Checklist]] — Pre-flight checks before deploying
- [[Product Sync Notes — Week 51|Latest Product Sync]] — Open follow-ups and priorities

## Keyboard Shortcuts

| Action | Shortcut |
| --- | --- |
| Quick Search | \`Cmd / Ctrl + K\` |
| Bold Selection | \`Cmd / Ctrl + B\` |
| Italic Selection | \`Cmd / Ctrl + I\` |
| Focus Mode | \`Cmd / Ctrl + \\\\\` |
| Save Now | \`Cmd / Ctrl + S\` |
| Indent Line | \`Tab\` |
`,
    },
    {
      id: 'note-api-conventions',
      ownerId,
      folderId: 'fld-architecture',
      title: 'HTTP API Design Guidelines',
      tags: ['api', 'backend', 'reference'],
      isPinned: false,
      createdAt: now - 30 * hour,
      updatedAt: now - 6 * hour,
      content: `# HTTP API Design Guidelines

Consistent endpoints, predictable errors, and explicit pagination keep services straightforward to consume across teams.

## Response Envelope

Return resource objects directly for single-item fetches, and wrap collections with pagination metadata:

\`\`\`json
{
  "items": [
    {
      "id": "doc_8f21a",
      "title": "Q4 Roadmap",
      "updatedAt": "2026-11-12T09:15:00Z"
    }
  ],
  "nextCursor": "eyJpZCI6ImRvY184ZjIxYSJ9"
}
\`\`\`

## Error Formatting

Use standard HTTP status codes paired with a stable machine-readable \`code\`:

\`\`\`ts
export interface ApiError {
  code: 'invalid_argument' | 'not_found' | 'conflict' | 'rate_limited';
  message: string;
  requestId: string;
}
\`\`\`

## Status Codes at a Glance

| Code | Meaning | Client Action |
| --- | --- | --- |
| \`200\` | Success | Render returned payload |
| \`201\` | Created | Navigate to or store new resource ID |
| \`400\` | Validation failure | Surface field-level message to user |
| \`404\` | Resource missing | Show empty or deleted state |
| \`429\` | Rate limit hit | Exponential backoff with jitter |

## Naming Rules

1. Use plural nouns for collections (\`/documents\`, \`/folders\`, \`/revisions\`).
2. Keep query parameters in \`camelCase\` (\`folderId\`, \`updatedAfter\`, \`limit\`).
3. Never break an existing response field without a major version bump.

See also: [[Production Release Checklist]] before shipping breaking endpoint changes.
`,
    },
    {
      id: 'note-release-checklist',
      ownerId,
      folderId: 'fld-engineering',
      title: 'Production Release Checklist',
      tags: ['ops', 'checklist', 'reference'],
      isPinned: false,
      createdAt: now - 20 * hour,
      updatedAt: now - 14 * hour,
      content: `# Production Release Checklist

Run through these checks before promoting a build to production. Verify any API changes against [[HTTP API Design Guidelines]].

## Pre-Flight

- [x] All CI checks green on main branch
- [x] Database migrations verified against staging snapshot
- [ ] Environment secrets rotated if changed this cycle
- [ ] Rollback procedure linked in the release thread

## Verification Commands

\`\`\`bash
# Run type check and production bundle
npm run lint && npm run build

# Smoke test health endpoint
curl -fsS https://app.example.com/healthz | jq .
\`\`\`

## Post-Release Notes

Monitor error rates and p95 latency for **30 minutes** following deployment. If checkout or auth latency climbs above baseline for two consecutive intervals, initiate rollback immediately.

Return to [[Welcome to Folio]] for workspace shortcuts.
`,
    },
    {
      id: 'note-weekly-sync',
      ownerId,
      folderId: null,
      title: 'Product Sync Notes — Week 51',
      tags: ['meetings', 'roadmap', 'guide'],
      isPinned: false,
      createdAt: now - 10 * hour,
      updatedAt: now - 45 * min,
      content: `# Product Sync Notes — Week 51

**Attendees:** Maya, Devon, Priya, Sam  
**Focus:** Editor responsiveness, folder organization, and HTML export polish.

## Decisions Made

- Keep the workspace chrome quiet — hide secondary formatting actions when Focus Mode is active.
- Default new notes to the currently selected folder so filing stays effortless.
- Exported HTML should be fully self-contained with zero external stylesheet requests.
- Ship the [[Production Release Checklist]] updates alongside the cloud backup release.

## Open Follow-Ups

- [x] Add draggable split-pane divider with ratio memory
- [ ] Draft keyboard navigation guide for [[Welcome to Folio]]
- [ ] Review dark-mode contrast ratios on code syntax tokens

## Next Meeting

Review beta feedback on Tuesday at 10:00 AM PT.
`,
    },
  ];

  return { folders, notes };
}
