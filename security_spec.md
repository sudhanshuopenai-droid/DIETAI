# Security Specification — Folio Markdown Workspace

## 1. Data Invariants
1. **Strict Ownership Isolation**: Every `folders/{folderId}`, `notes/{noteId}`, and `workspaces/{userId}` document belongs to exactly one authenticated, email-verified user (`ownerId == request.auth.uid`). No cross-user reads, lists, creates, updates, or deletes are permitted.
2. **No Shadow Fields**: `create` rules enforce both `keys().hasAll(...)` and `keys().hasOnly(...)`; `update` rules enforce action-scoped `incoming().diff(existing()).affectedKeys().hasOnly(...)`.
3. **Immutable Identity & Creation Metadata**: `id`, `ownerId`, and `createdAt` can never be changed after creation.
4. **Temporal Integrity**: `createdAt` must equal `request.time` on `create`; `updatedAt` must equal `request.time` on both `create` and `update`.
5. **Path & Reference Integrity**: Document IDs satisfy `^[a-zA-Z0-9_\-]+$` with max length 128. When `folderId` or `parentId` is non-null on `create`, the referenced parent folder must exist and belong to `request.auth.uid`.
6. **Bounded Payloads**: `name` <= 80 chars, `title` <= 160 chars, `content` <= 200,000 chars, `tags` list <= 15 entries (element type & length validated).
7. **No PII Storage**: Emails, phone numbers, and addresses are never stored in Firestore documents.

## 2. Adversarial "Dirty Dozen" Payloads (All Must Be Denied)
1. **Unauthenticated read/write**: Read `/notes/note-1` with `auth == null` -> `PERMISSION_DENIED`.
2. **Unverified email write**: Create `/notes/note-1` with `email_verified: false` -> `PERMISSION_DENIED`.
3. **Identity spoofing on create**: User A creates `/notes/note-1` with `ownerId: "user-b"` -> `PERMISSION_DENIED`.
4. **Ownership transfer on update**: User A updates `/notes/note-1` changing `ownerId` to `"user-b"` -> `PERMISSION_DENIED`.
5. **Shadow field injection on create**: Create `/notes/note-1` with extra field `isAdmin: true` -> `PERMISSION_DENIED`.
6. **Shadow field injection on update**: Update `/notes/note-1` adding `published: true` -> `PERMISSION_DENIED`.
7. **Forged timestamp**: Create `/notes/note-1` with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time` -> `PERMISSION_DENIED`.
8. **Immutable `createdAt` mutation**: Update `/notes/note-1` altering `createdAt` -> `PERMISSION_DENIED`.
9. **ID poisoning**: Create `/folders/bad id with spaces!` or >128 chars -> `PERMISSION_DENIED`.
10. **Cross-user folder reference**: User A creates `/notes/note-1` with `folderId` pointing to User B's folder -> `PERMISSION_DENIED`.
11. **Unbounded array / invalid tag**: Create `/notes/note-1` with 20 tags or non-string tag `[123]` -> `PERMISSION_DENIED`.
12. **Blanket list query**: User A queries `collection('notes')` without `where('ownerId', '==', uid)` -> `PERMISSION_DENIED`.

## 3. Red Team Audit Summary
- **Identity Spoofing**: Blocked by `ownerId == request.auth.uid` in validation helper + immutability check on update.
- **Shadow Updates**: Blocked by `hasAll` + `hasOnly` on create and `affectedKeys().hasOnly(...)` on update.
- **Query Trust Test**: `allow list` explicitly checks `resource.data.ownerId == request.auth.uid`.
- **Value Poisoning**: `isValidFolder`, `isValidNote`, and `isValidWorkspace` wrap every `create` and `update`.
- **PII Isolation**: Zero PII fields exist in any schema; `workspaces/{userId}` disallows `list`.
- **Note**: Before broad production sharing, review and test these rules using the Firebase Emulator Suite (`@firebase/rules-unit-testing`).
