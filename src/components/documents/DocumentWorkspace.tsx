import { openContainingFolder } from './open-containing-folder'
import {
  DocumentWorkspaceProvider,
  useDocumentWorkspace,
} from './document-workspace-context'
import {
  lazy,
  Suspense,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react'
import { Link } from '@tanstack/react-router'
import {
  FileTextIcon,
  PlusIcon,
  LoaderCircleIcon,
  Settings2Icon,
} from 'lucide-react'
import { DocumentSaveStatus } from './status/DocumentSaveStatus'
import { DocumentAccessStatus } from './status/DocumentAccessStatus'
import { DocumentThemeButton } from './theme/DocumentThemeButton'
import {
  findCollaboratorCaret,
  revealCollaboratorCaret,
} from './status/collaborator-cursor'
import { toast } from 'sonner'
import { ProvidersDialog } from './dialogs/ProvidersDialog'
import { Button } from '#/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '#/components/ui/tooltip'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '#/components/ui/empty'
import { Input } from '#/components/ui/input'
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarGroupContent,
  SidebarHeader,
  SidebarFooter,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from '#/components/ui/sidebar'
import { DocumentNavigation } from './DocumentNavigation'
import { DocumentList } from './list/DocumentList'
import { DocumentLoading } from './status/DocumentLoading'
import {
  isLiveCollaborationEnabled,
  setLiveCollaborationEnabled,
  subscribeLiveCollaboration,
} from '#/lib/documents/realtime/preferences'
import type { RealtimeState } from '#/lib/documents/realtime/realtime'
import { DriveIcon } from './icons/DriveIcon'
import { ChangelogButton } from './ChangelogButton'
import { APP_VERSION } from '#/version'
import { AppToaster } from '#/components/app-toaster'

const DocumentEditor = lazy(() =>
  import('./DocumentEditor').then((module) => ({
    default: module.DocumentEditor,
  })),
)

export function DocumentWorkspace({ id }: { id?: string }) {
  return (
    <DocumentWorkspaceProvider id={id}>
      <AppToaster />
      <DocumentWorkspaceContent id={id} />
    </DocumentWorkspaceProvider>
  )
}

function DocumentWorkspaceContent({ id }: { id?: string }) {
  const {
    documents,
    document,
    loaded,
    error,
    creating,
    createDocument,
    renameDocument,
    renameDocumentById,
    deleteDocument,
    documentRef,
    editorRef,
    cursorsContainerRef,
    pageSetupOpen,
    onPageSetupOpenChange,
    outlineOpen,
    setOutlineOpen,
    focusEditor,
    saveStatus,
    driveLoading,
    driveConnected,
    connectDrive,
    disconnectDrive,
    saveToDrive,
    syncNow,
    setOfflineAvailable,
    connectionRevision,
    openGoogleDrivePicker,
    pickerLoading,
    downloadDocument,
  } = useDocumentWorkspace()
  const [providersOpen, setProvidersOpen] = useState(false)
  const [outlineContainer, setOutlineContainer] = useState<HTMLElement | null>(
    null,
  )
  const liveCollaboration = useSyncExternalStore(
    subscribeLiveCollaboration,
    isLiveCollaborationEnabled,
    () => true,
  )

  return (
    <SidebarProvider className="h-svh min-h-0 overflow-hidden">
      <CloseSidebarOnNavigation id={document?.id} />
      <Sidebar variant="inset">
        <SidebarHeader className="gap-4 p-4">
          <div className="flex items-center gap-1.5">
            <Link
              to="/"
              className="flex items-center gap-2 px-2 py-1 font-semibold"
            >
              <FileTextIcon className="size-5" /> Concept
            </Link>
            <Tooltip>
              <TooltipTrigger
                render={
                  <span
                    tabIndex={0}
                    aria-label="Pre-alpha"
                    className="font-mono text-sm font-semibold text-orange-500 select-none cursor-default focus-visible:outline-none dark:text-orange-400"
                  />
                }
              >
                α
              </TooltipTrigger>
              <TooltipContent>
                Concept is in pre-alpha, expect issues!
              </TooltipContent>
            </Tooltip>
          </div>
          <Button onClick={createDocument} disabled={creating}>
            <PlusIcon /> New document
          </Button>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel>
              Documents
              {(!loaded || driveLoading) && (
                <LoaderCircleIcon
                  aria-label="Loading document sources"
                  className="ml-2 size-3 animate-spin"
                />
              )}
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <DocumentList
                documents={documents}
                activeId={document?.id}
                loading={!loaded && !error}
                onRename={renameDocumentById}
                onDelete={deleteDocument}
              />
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                onClick={() => setProvidersOpen(true)}
                tooltip="Manage providers"
              >
                <Settings2Icon />
                <span>Manage providers</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
          <p className="px-2 text-xs text-muted-foreground">v{APP_VERSION}</p>
        </SidebarFooter>
      </Sidebar>
      <ProvidersDialog
        open={providersOpen}
        onOpenChange={setProvidersOpen}
        connected={driveConnected}
        loading={driveLoading}
        onConnect={connectDrive}
        onDisconnect={disconnectDrive}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-sidebar">
        <header className="z-10 shrink-0 px-4 py-1.5 md:px-6">
          <div className="@container/document-header flex items-center gap-3">
            <SidebarTrigger />
            <DocumentName
              key={document ? `${document.id}:${document.name}` : 'library'}
              name={document?.name ?? 'Documents'}
              onSave={
                document && !document.readOnly && !document.drive?.readOnly
                  ? renameDocument
                  : undefined
              }
            />
            {document && (
              <div className="flex shrink-0 items-center gap-1">
                <DocumentSaveStatus
                  status={saveStatus}
                  provider={document.drive ? 'google-drive' : undefined}
                  onOpenContainingFolder={
                    document.drive
                      ? () =>
                          void openContainingFolder(
                            document.drive!.fileId,
                            document.drive!.resourceKey,
                          )
                      : undefined
                  }
                  onRetry={syncNow}
                  onDownload={document.drive ? undefined : downloadDocument}
                  onConnect={() => {
                    void connectDrive()
                  }}
                  onSaveToDrive={saveToDrive}
                  onOfflineChange={
                    document.drive ? setOfflineAvailable : undefined
                  }
                />
                <DocumentAccessStatus
                  readOnly={Boolean(
                    document.readOnly || document.drive?.readOnly,
                  )}
                  realtime={
                    (saveStatus as { realtime?: RealtimeState }).realtime
                  }
                  storageName={document.drive ? 'Google Drive' : undefined}
                  liveCollaboration={liveCollaboration}
                  onLiveCollaborationChange={setLiveCollaborationEnabled}
                  onJumpToCollaborator={(collaborator) => {
                    const caret = findCollaboratorCaret(
                      cursorsContainerRef.current,
                      collaborator,
                    )
                    if (!caret) {
                      toast.error(
                        `${collaborator.name ?? 'That collaborator'} is not editing right now.`,
                        { id: 'realtime-jump' },
                      )
                      return
                    }
                    revealCollaboratorCaret(caret)
                  }}
                />
                <DocumentThemeButton />
              </div>
            )}
            <div className="ml-auto flex shrink-0 items-center gap-1">
              <ChangelogButton />
            </div>
          </div>
          <DocumentNavigation />
        </header>
        <main
          aria-label="Document workspace"
          className="flex min-h-0 flex-1 items-start overflow-y-auto overscroll-contain px-2 py-4 [scrollbar-gutter:stable] md:px-6"
        >
          {document ? (
            <div
              data-document-sheet
              className="mx-auto flex min-h-full min-w-0 max-w-[960px] flex-1 flex-col rounded-lg bg-card text-card-foreground shadow-sm"
            >
              <Suspense fallback={<DocumentLoading />}>
                <DocumentEditor
                  key={`${document.id}:${connectionRevision}`}
                  documentRef={documentRef}
                  id={document.id}
                  editorRef={editorRef}
                  pageSetupOpen={pageSetupOpen}
                  onPageSetupOpenChange={onPageSetupOpenChange}
                  outlineContainer={outlineOpen ? outlineContainer : null}
                  onOutlineClose={() => {
                    setOutlineOpen(false)
                    focusEditor()
                  }}
                  onConnectDrive={() => {
                    void connectDrive()
                  }}
                />
              </Suspense>
            </div>
          ) : !loaded && !error ? (
            <DocumentLoading
              label={id ? 'Opening document…' : 'Loading documents…'}
            />
          ) : (
            <Empty className="min-h-full flex-1 rounded-xl bg-card p-8">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <FileTextIcon />
                </EmptyMedia>
                <EmptyTitle>
                  {!loaded
                    ? 'Loading documents…'
                    : id?.startsWith('G')
                      ? 'Access denied or document not found'
                      : id && error
                        ? 'Could not open this document'
                        : id
                          ? 'Document not found'
                          : 'What would you like to write?'}
                </EmptyTitle>
                <EmptyDescription>
                  {!loaded
                    ? 'Opening your local library.'
                    : id?.startsWith('G')
                      ? 'Google Drive requires selecting shared files with the file picker to grant access.'
                      : error
                        ? error
                        : id
                          ? 'This document is not available in this browser.'
                          : 'Choose a document from the sidebar, or start something new.'}
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent className="flex-row flex-wrap justify-center gap-2">
                {id?.startsWith('G') && !driveConnected && (
                  <Button
                    disabled={driveLoading}
                    onClick={() => {
                      void connectDrive()
                    }}
                  >
                    <DriveIcon className="size-4" />
                    Connect Google Drive
                  </Button>
                )}
                {(!id || id.startsWith('G')) && driveConnected && (
                  <Button
                    disabled={pickerLoading || driveLoading}
                    onClick={() => {
                      void openGoogleDrivePicker()
                    }}
                  >
                    <DriveIcon className="size-4" />
                    Open the Google Drive file picker
                  </Button>
                )}
                <Button
                  variant={id?.startsWith('G') ? 'outline' : 'default'}
                  onClick={createDocument}
                  disabled={creating}
                >
                  <PlusIcon /> New document
                </Button>
              </EmptyContent>
            </Empty>
          )}
          {document && outlineOpen && (
            <aside
              ref={setOutlineContainer}
              className="fixed right-2 top-24 z-20 flex max-h-[calc(100svh-7rem)] w-56 max-w-[calc(100vw-1rem)] shrink-0 flex-col rounded-lg border bg-popover text-popover-foreground shadow-lg print:hidden xl:sticky xl:right-auto xl:top-0 xl:ml-4 xl:shadow-none"
            />
          )}
        </main>
      </div>
    </SidebarProvider>
  )
}

function DocumentName({
  name,
  onSave,
}: {
  name: string
  onSave?: (name: string) => Promise<void>
}) {
  const [value, setValue] = useState(name)
  return (
    <Input
      aria-label={onSave ? 'Document name' : 'Workspace name'}
      readOnly={!onSave}
      tabIndex={onSave ? 0 : -1}
      value={value}
      size={Math.max(1, value.length)}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => {
        void onSave?.(value)
      }}
      onKeyDown={(event) => {
        if (!onSave) return
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') {
          setValue(name)
          event.preventDefault()
        }
      }}
      className="h-8 w-auto min-w-0 max-w-[min(28rem,calc(100vw-9rem))] [field-sizing:content] border-transparent bg-transparent text-lg! shadow-none hover:border-input focus-visible:bg-background read-only:pointer-events-none"
    />
  )
}

function CloseSidebarOnNavigation({ id }: { id?: string }) {
  const { setOpenMobile } = useSidebar()
  useEffect(() => {
    setOpenMobile(false)
  }, [id, setOpenMobile])
  return null
}
