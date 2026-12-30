export type DeleteDocumentKind = 'local' | 'drive' | 'view-only'

export interface DeleteDocumentDialogCopy {
  kind: DeleteDocumentKind
  title: string
  description: string
  actionLabel: string
  pendingActionLabel: string
  unsyncedWarning?: string
}

export function deleteDocumentKind({
  driveFileId,
  readOnly,
}: {
  driveFileId?: string
  readOnly?: boolean
}): DeleteDocumentKind {
  if (!driveFileId) return 'local'
  return readOnly ? 'view-only' : 'drive'
}

export function deleteDocumentDialogCopy({
  name,
  driveFileId,
  readOnly,
  dirty,
}: {
  name: string
  driveFileId?: string
  readOnly?: boolean
  dirty?: boolean
}): DeleteDocumentDialogCopy {
  const kind = deleteDocumentKind({ driveFileId, readOnly })
  const base: Omit<DeleteDocumentDialogCopy, 'unsyncedWarning'> =
    kind === 'local'
      ? {
          kind,
          title: `Delete “${name}” permanently?`,
          description: `“${name}” is stored only in this browser. Deleting it permanently removes the document, its images, and its local data.`,
          actionLabel: 'Delete permanently',
          pendingActionLabel: 'Deleting…',
        }
      : kind === 'drive'
        ? {
            kind,
            title: `Move “${name}” to trash?`,
            description: `The file will be moved to trash in Google Drive and the local cached copy will be removed. You can restore it from Drive trash.`,
            actionLabel: 'Move to trash',
            pendingActionLabel: 'Moving to trash…',
          }
        : {
            kind,
            title: `Remove “${name}” from your library?`,
            description: `This view-only file stays in Google Drive. Only its entry in your library and the local cached copy will be removed.`,
            actionLabel: 'Remove from library',
            pendingActionLabel: 'Removing…',
          }
  return {
    ...base,
    unsyncedWarning: dirty
      ? `“${name}” has unpublished changes. Download a recovery copy first, or those changes will be lost.`
      : undefined,
  }
}
