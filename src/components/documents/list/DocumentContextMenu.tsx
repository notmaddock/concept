import { toast } from 'sonner'
import {
  downloadDocumentRecoveryCopy,
  setDocumentOfflineAvailable,
} from '#/lib/documents/document-storage'
import { deleteDocumentDialogCopy } from './delete-document-copy'
import { openContainingFolder } from '../open-containing-folder'
import {
  documentMenuContentClassName,
  documentMenuItemClassName,
} from '../navigation-menus/menu-styles'
import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { RenameDocumentDialog } from '../dialogs/RenameDocumentDialog'
import { documentHash } from '#/lib/documents/document-url'
import { driveFileUrl } from '#/lib/documents/drive/api'
import {
  DownloadIcon,
  ExternalLinkIcon,
  HardDriveDownloadIcon,
  FolderOpenIcon,
  PencilIcon,
  Trash2Icon,
} from 'lucide-react'
import type { ReactNode } from 'react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuCheckboxItem,
  ContextMenuTrigger,
  ContextMenuSeparator,
} from '#/components/ui/context-menu'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '#/components/ui/alert-dialog'

export function DocumentContextMenu({
  children,
  id,
  name,
  onRename,
  onDelete,
  driveFileId,
  driveResourceKey,
  offlineAvailable = false,
  readOnly = false,
  dirty = false,
}: {
  id: string
  offlineAvailable?: boolean
  driveFileId?: string
  driveResourceKey?: string
  readOnly?: boolean
  dirty?: boolean
  onRename?: (name: string) => Promise<boolean>
  children: ReactNode
  name: string
  onDelete: () => Promise<void>
}) {
  const [offlinePending, setOfflinePending] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [downloadingRecovery, setDownloadingRecovery] = useState(false)
  const deleteCopy = deleteDocumentDialogCopy({
    name,
    driveFileId,
    readOnly,
    dirty,
  })

  async function confirmDelete() {
    if (deleting || downloadingRecovery) return
    setDeleting(true)
    try {
      await onDelete()
      setConfirming(false)
    } finally {
      setDeleting(false)
    }
  }

  async function downloadRecoveryCopy() {
    if (deleting || downloadingRecovery) return
    setDownloadingRecovery(true)
    try {
      await downloadDocumentRecoveryCopy(id)
      toast.success('Recovery copy downloaded.')
    } catch (cause: unknown) {
      toast.error(
        cause instanceof Error
          ? cause.message
          : 'Could not download a recovery copy.',
        { id: 'document-recovery-copy' },
      )
    } finally {
      setDownloadingRecovery(false)
    }
  }

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger render={<div />}>{children}</ContextMenuTrigger>
        <ContextMenuContent className={documentMenuContentClassName}>
          <ContextMenuItem
            className={documentMenuItemClassName}
            render={
              <Link
                to="/"
                hash={documentHash(id)}
                target="_blank"
                rel="noopener noreferrer"
              />
            }
          >
            <ExternalLinkIcon /> Open in new tab
          </ContextMenuItem>
          {driveFileId && (
            <ContextMenuItem
              className={documentMenuItemClassName}
              render={
                <a
                  href={driveFileUrl(driveFileId)}
                  target="_blank"
                  rel="noopener noreferrer"
                />
              }
            >
              <ExternalLinkIcon /> Open in Google Drive
            </ContextMenuItem>
          )}
          {driveFileId && (
            <ContextMenuCheckboxItem
              className={documentMenuItemClassName}
              checked={offlineAvailable}
              disabled={offlinePending}
              onCheckedChange={(checked) => {
                setOfflinePending(true)
                void setDocumentOfflineAvailable(id, checked)
                  .catch((cause: unknown) =>
                    toast.error(
                      cause instanceof Error
                        ? cause.message
                        : 'Could not change offline availability.',
                      { id: 'document-offline-availability' },
                    ),
                  )
                  .finally(() => setOfflinePending(false))
              }}
            >
              <HardDriveDownloadIcon /> Available offline
            </ContextMenuCheckboxItem>
          )}
          {driveFileId && (
            <ContextMenuItem
              className={documentMenuItemClassName}
              onClick={() =>
                void openContainingFolder(driveFileId, driveResourceKey)
              }
            >
              <FolderOpenIcon /> Open containing folder
            </ContextMenuItem>
          )}
          {onRename && (
            <ContextMenuItem
              className={documentMenuItemClassName}
              onClick={() => setRenaming(true)}
            >
              <PencilIcon /> Rename
            </ContextMenuItem>
          )}
          <ContextMenuSeparator />
          <ContextMenuItem
            variant="destructive"
            className={documentMenuItemClassName}
            onClick={() => setConfirming(true)}
          >
            <Trash2Icon /> Delete document
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      {renaming && onRename && (
        <RenameDocumentDialog
          name={name}
          onRename={onRename}
          onClose={() => setRenaming(false)}
        />
      )}
      <AlertDialog
        open={confirming}
        onOpenChange={(open) => {
          if (!open && (deleting || downloadingRecovery)) return
          setConfirming(open)
        }}
      >
        <AlertDialogContent className="sm:max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>{deleteCopy.title}</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteCopy.description}
              {deleteCopy.unsyncedWarning && (
                <span className="mt-2 block font-medium text-foreground">
                  {deleteCopy.unsyncedWarning}
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-wrap">
            {deleteCopy.unsyncedWarning && (
              <AlertDialogAction
                variant="outline"
                disabled={deleting || downloadingRecovery}
                onClick={downloadRecoveryCopy}
              >
                <DownloadIcon />
                {downloadingRecovery
                  ? 'Downloading…'
                  : 'Download recovery copy'}
              </AlertDialogAction>
            )}
            <AlertDialogCancel disabled={deleting || downloadingRecovery}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleting || downloadingRecovery}
              onClick={confirmDelete}
            >
              {deleting
                ? deleteCopy.pendingActionLabel
                : deleteCopy.actionLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
