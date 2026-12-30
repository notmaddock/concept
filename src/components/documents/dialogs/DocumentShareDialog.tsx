import { Button } from '#/components/ui/button'
import { driveFileUrl } from '#/lib/documents/drive/api'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog'

export function DocumentShareDialog({
  open,
  onOpenChange,
  onSaveToDrive,
  onDownload,
  driveAvailable,
  driveFileId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaveToDrive: () => void
  onDownload: () => void
  driveAvailable: boolean
  driveFileId?: string
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {driveFileId ? 'Share in Google Drive' : 'Sharing is unavailable'}
          </DialogTitle>
          <DialogDescription>
            {driveFileId
              ? 'Google Drive controls who can access this document. Manage sharing in Drive.'
              : driveAvailable
                ? 'Documents stored in the local library can’t be shared. To edit collaboratively, save a copy to Google Drive.'
                : 'Documents stored in the local library can’t be shared. Download a copy to share it from another service.'}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          {driveFileId ? (
            <Button
              nativeButton={false}
              render={
                <a
                  href={driveFileUrl(driveFileId)}
                  target="_blank"
                  rel="noopener noreferrer"
                />
              }
            >
              Open in Google Drive
            </Button>
          ) : (
            <Button
              onClick={() => {
                onOpenChange(false)
                if (driveAvailable) onSaveToDrive()
                else onDownload()
              }}
            >
              {driveAvailable ? 'Save to Google Drive' : 'Download a copy'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
