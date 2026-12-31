import {
  noteKinds,
  noteOptions,
  OPEN_NOTE_COMMAND,
  STUDY_CARDS_COMMAND,
} from '#/components/nova/notes/commands'
import type { NoteKind } from '#/components/nova/notes/note'
import { calloutTypes } from '#/components/nova/callouts/CalloutNode'
import {
  calloutIcons,
  SET_CALLOUT_COMMAND,
} from '#/components/nova/callouts/commands'
import { INSERT_IMAGE_COMMAND } from '#/components/nova/images/commands'
import { OPEN_LINK_DIALOG_COMMAND } from '#/components/nova/plugins/LinkPlugin/commands'
import { insertCodeBlock } from '#/components/nova/plugins/CodePlugin/commands'
import { getEditorActionShortcut } from '#/components/nova/editor-shortcuts'
import { INSERT_PAGE_BREAK } from '#/components/nova/pages/PageBreakExtension'
import { TOGGLE_WORD_COUNT_COMMAND } from '#/components/nova/statistics/commands'
import { OPEN_FIND_COMMAND } from '#/components/nova/find/commands'
import { OPEN_INSERT_TABLE_DIALOG_COMMAND } from '#/components/nova/tables/commands'
import { INSERT_TABLE_OF_CONTENTS_COMMAND } from '#/components/nova/outline/commands'
import { SET_COLUMN_LAYOUT_COMMAND } from '#/components/nova/columns/commands'
import type { ColumnCount } from '#/components/nova/columns/commands'
import { exportFormats, importFormats } from '#/lib/documents/formats'
import type { ImportFormat } from '#/lib/documents/formats'
import type { ExportFormat } from '#/lib/documents/export'
import {
  DEFAULT_DOCUMENT_THEME_ID,
  documentThemes,
} from '#/lib/documents/document-themes'
import {
  getDocumentTheme,
  subscribeDocumentTheme,
} from '#/lib/documents/document-theme'
import { selectDocumentTheme } from '../theme/select-document-theme'
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { formatActions, formatSections } from './format-options'
import type { useFormatActions } from './use-format-actions'

import type { EditAction, useEditActions } from './use-edit-actions'
import { useDocumentWorkspace } from '../document-workspace-context'
import { DriveIcon } from '../icons/DriveIcon'
import {
  CodeIcon,
  CopyIcon,
  ImageIcon,
  Undo2Icon,
  Redo2Icon,
  ScissorsIcon,
  ClipboardPasteIcon,
  ClipboardTypeIcon,
  TextSelectIcon,
  Trash2Icon,
  RemoveFormattingIcon,
  DownloadIcon,
  FileDownIcon,
  FileTextIcon,
  FileTypeIcon,
  FolderOpenIcon,
  InfoIcon,
  LetterTextIcon,
  KeyboardIcon,
  LinkIcon,
  MonitorIcon,
  MoonIcon,
  PaletteIcon,
  PlusIcon,
  PrinterIcon,
  Settings2Icon,
  SearchIcon,
  Share2Icon,
  SparklesIcon,
  SunIcon,
  TableIcon,
  ListTreeIcon,
  Columns2Icon,
  Columns3Icon,
  PanelTopIcon,
} from 'lucide-react'
import { useTheme } from '#/components/theme-provider'

export { formatActions }

export type ActionShortcut = {
  keys: string[]
  macKeys?: string[]
}

type NavigationContext = {
  format: ReturnType<typeof useFormatActions>
  edit: ReturnType<typeof useEditActions>
  enabled?: boolean
  readOnly?: boolean
  drivePickerDisabled?: boolean
  onOpenDrive?: () => Promise<void>
  onImport?: (format: ImportFormat) => void
  onOpen?: () => void
  onDetails?: () => void
  onShowChangelog: () => void
  onShowKeyboardShortcuts?: () => void
  onShare: () => void
  onCopy?: () => void
  onDownload?: () => void | Promise<void>
  onSaveToDrive?: () => void | Promise<void>
  onExport: (format: ExportFormat) => Promise<void>
  onInsertImage?: () => void
  onInsertLink?: () => void
  onInsertCodeBlock?: () => void
  onInsertPageBreak: () => void
  onNote: (kind: NoteKind) => void
  onStudy: () => void
  onCallout: (kind: (typeof calloutTypes)[number]) => Promise<void>
  onInsertTable: () => void
  onInsertContents: () => void
  outlineOpen: boolean
  onOutlineToggle: () => void
  onSetColumns: (count: ColumnCount) => Promise<void>
  onPageSetup: () => void
  onWordCount: () => void
  onFind: () => void
  onCreate: () => Promise<void>
  onCreateSample: () => Promise<void>
  creating: boolean
  theme: ReturnType<typeof useTheme>['theme']
  setTheme: ReturnType<typeof useTheme>['setTheme']
  documentTheme: string
  setDocumentTheme: (id: string) => void
}

type ActionDefinition = {
  id: string
  label: string
  shortcut?: ActionShortcut
  menuLabel?: string
  keywords: string[]
  icon: typeof PlusIcon | typeof DriveIcon
  focusAfterSelect: 'editor' | 'action' | 'panel'
  onSelect: (context: NavigationContext) => void | Promise<void>
  disabled?: (context: NavigationContext) => boolean
  enabledWhenDisabled?: boolean
  toggle?: boolean
  checked?: (context: NavigationContext) => boolean | undefined
  separatorBefore?: boolean
}

type SubmenuDefinition = {
  id: string
  label: string
  icon: typeof PlusIcon
  children: MenuItemDefinition[]
}

type MenuItemDefinition = ActionDefinition | SubmenuDefinition

type MenuDefinition = {
  label: string
  wide?: boolean
  items: MenuItemDefinition[]
}

function editOption(
  id: EditAction,
  label: string,
  icon: typeof PlusIcon,
  separatorBefore = false,
): ActionDefinition {
  return {
    id,
    shortcut: getEditorActionShortcut(id),
    label,
    icon,
    keywords: id === 'paste-plain' ? ['plain text', 'clipboard'] : ['edit', id],
    focusAfterSelect: 'editor',
    separatorBefore,
    onSelect: (context) => context.edit.run(id),
    disabled: (context) => context.edit.disabled(id),
  }
}

export const documentNavigation: MenuDefinition[] = [
  {
    label: 'File',
    items: [
      {
        id: 'new-document',
        label: 'New document',
        keywords: ['create'],
        icon: PlusIcon,
        focusAfterSelect: 'action',
        enabledWhenDisabled: true,
        onSelect: (context) => context.onCreate(),
        disabled: (context) => context.creating,
      },
      {
        id: 'open',
        label: 'Open',
        keywords: ['open file'],
        icon: FolderOpenIcon,
        focusAfterSelect: 'action',
        enabledWhenDisabled: true,
        onSelect: (context) => context.onOpen?.(),
      },
      {
        id: 'import',
        label: 'Import from…',
        icon: FolderOpenIcon,
        children: importFormats.map((format) => ({
          id: `import-${format.id}`,
          label: `Import from ${format.label}`,
          menuLabel: format.label,
          keywords: format.extensions,
          icon: FileTextIcon,
          focusAfterSelect: 'action' as const,
          enabledWhenDisabled: true,
          onSelect: (context: NavigationContext) =>
            context.onImport?.(format.id),
        })),
      },
      {
        id: 'save-to-drive',
        label: 'Save to Google Drive',
        keywords: ['save', 'drive', 'cloud'],
        icon: DriveIcon,
        focusAfterSelect: 'action',
        onSelect: (context) => context.onSaveToDrive?.(),
        disabled: (context) => Boolean(context.readOnly),
      },
      {
        id: 'make-copy',
        label: 'Make a copy',
        keywords: ['duplicate'],
        icon: CopyIcon,
        focusAfterSelect: 'action',
        onSelect: (context) => context.onCopy?.(),
      },
      {
        id: 'share',
        label: 'Share',
        keywords: [],
        icon: Share2Icon,
        focusAfterSelect: 'action',
        onSelect: (context) => context.onShare(),
        separatorBefore: true,
      },
      {
        id: 'download',
        label: 'Download',
        keywords: [],
        icon: DownloadIcon,
        focusAfterSelect: 'action',
        onSelect: (context) => context.onDownload?.(),
      },
      {
        id: 'export',
        label: 'Export as...',
        icon: FileDownIcon,
        children: [
          {
            id: 'export-pdf',
            label: 'Export as PDF',
            menuLabel: 'PDF (.pdf)',
            keywords: ['download'],
            icon: FileTypeIcon,
            focusAfterSelect: 'action',
            onSelect: () => window.print(),
          },
          {
            id: 'export-word',
            label: 'Export as Word',
            menuLabel: 'Word (.docx)',
            keywords: ['docx'],
            icon: FileTextIcon,
            focusAfterSelect: 'action',
            onSelect: () => {},
            disabled: () => true,
          },
          ...exportFormats.map((format) => ({
            id: `export-${format.id}`,
            label:
              format.id === 'text'
                ? 'Export as plain text'
                : `Export as ${format.label}`,
            menuLabel: `${format.label} (.${format.extension})`,
            keywords: format.extensions,
            icon:
              format.id === 'markdown'
                ? LetterTextIcon
                : format.id === 'html'
                  ? FileTypeIcon
                  : FileTextIcon,
            focusAfterSelect: 'action' as const,
            onSelect: (context: NavigationContext) =>
              context.onExport(format.id),
          })),
        ],
      },
      {
        id: 'details',
        label: 'Details',
        keywords: ['document information'],
        icon: InfoIcon,
        focusAfterSelect: 'action',
        onSelect: (context) => context.onDetails?.(),
        separatorBefore: true,
      },
      {
        id: 'page-setup',
        label: 'Page setup',
        keywords: ['paper', 'margins'],
        icon: Settings2Icon,
        focusAfterSelect: 'action',
        onSelect: (context) => context.onPageSetup(),
        disabled: (context) => Boolean(context.readOnly),
      },
      {
        id: 'print',
        label: 'Print',
        shortcut: getEditorActionShortcut('print'),
        keywords: [],
        icon: PrinterIcon,
        focusAfterSelect: 'action',
        onSelect: () => window.print(),
      },
    ],
  },
  {
    label: 'Edit',
    wide: true,
    items: [
      ...(
        [
          ['undo', 'Undo', Undo2Icon],
          ['redo', 'Redo', Redo2Icon],
          ['cut', 'Cut', ScissorsIcon, true],
          ['copy', 'Copy', CopyIcon],
          ['paste', 'Paste', ClipboardPasteIcon],
          ['paste-plain', 'Paste without formatting', ClipboardTypeIcon],
          ['select-all', 'Select all', TextSelectIcon, true],
          ['delete-selection', 'Delete selection', Trash2Icon],
          ['clear-formatting', 'Clear formatting', RemoveFormattingIcon, true],
        ] as const
      ).map(([id, label, icon, sep]) => editOption(id, label, icon, sep)),
      {
        id: 'find',
        label: 'Find and replace',
        shortcut: getEditorActionShortcut('find'),
        keywords: ['search', 'replace text', 'find text'],
        icon: SearchIcon,
        focusAfterSelect: 'panel',
        onSelect: (context) => context.onFind(),
        separatorBefore: true,
      },
    ],
  },
  {
    label: 'View',
    items: [
      {
        id: 'document-outline',
        label: 'Document outline',
        keywords: ['sidebar', 'headings', 'navigate', 'contents'],
        icon: ListTreeIcon,
        toggle: true,
        checked: (context) => context.outlineOpen,
        focusAfterSelect: 'panel',
        onSelect: (context) => context.onOutlineToggle(),
      },
      {
        id: 'theme',
        label: 'Appearance',
        icon: PaletteIcon,
        children: (
          [
            ['light', 'Light theme', 'Light', SunIcon, ['appearance']],
            ['dark', 'Dark theme', 'Dark', MoonIcon, ['appearance']],
            [
              'system',
              'System theme',
              'System',
              MonitorIcon,
              ['appearance', 'automatic'],
            ],
          ] as const
        ).map(([id, label, menuLabel, icon, keywords]) => ({
          id: `theme-${id}`,
          label,
          menuLabel,
          keywords: [...keywords],
          icon,
          focusAfterSelect: 'editor' as const,
          onSelect: (context: NavigationContext) => context.setTheme(id),
          checked: (context: NavigationContext) => context.theme === id,
        })),
      },
      {
        id: 'document-theme',
        label: 'Document theme',
        icon: PaletteIcon,
        children: documentThemes.map((theme) => ({
          id: `document-theme-${theme.id}`,
          label: `${theme.label} theme`,
          menuLabel: theme.label,
          keywords: [
            'theme',
            'color',
            'background',
            theme.label.toLowerCase(),
            theme.id,
          ],
          icon: PaletteIcon,
          focusAfterSelect: 'editor' as const,
          onSelect: (context: NavigationContext) =>
            context.setDocumentTheme(theme.id),
          checked: (context: NavigationContext) =>
            context.documentTheme === theme.id,
          disabled: (context: NavigationContext) => Boolean(context.readOnly),
        })),
      },
    ],
  },
  {
    label: 'Insert',
    items: [
      {
        id: 'insert-table',
        label: 'Table',
        keywords: ['rows', 'columns', 'cells', 'grid'],
        icon: TableIcon,
        focusAfterSelect: 'panel',
        onSelect: (context) => context.onInsertTable(),
        disabled: (context) => Boolean(context.readOnly),
      },
      {
        id: 'insert-table-of-contents',
        label: 'Table of contents',
        keywords: ['toc', 'headings', 'contents', 'index'],
        icon: ListTreeIcon,
        focusAfterSelect: 'editor',
        onSelect: (context) => context.onInsertContents(),
        disabled: (context) => Boolean(context.readOnly),
      },
      {
        id: 'insert-image',
        label: 'Image',
        keywords: ['picture', 'photo'],
        icon: ImageIcon,
        focusAfterSelect: 'action',
        onSelect: (context) => context.onInsertImage?.(),
        disabled: (context) => Boolean(context.readOnly),
      },
      {
        id: 'insert-link',
        label: 'Link',
        keywords: ['url', 'hyperlink'],
        icon: LinkIcon,
        shortcut: getEditorActionShortcut('insert-link'),
        focusAfterSelect: 'action',
        onSelect: (context) => context.onInsertLink?.(),
        disabled: (context) => Boolean(context.readOnly),
      },
      {
        id: 'callout',
        label: 'Callout',
        icon: calloutIcons.Note,
        children: calloutTypes.map((kind) => ({
          id: `callout-${kind.toLowerCase()}`,
          label: `${kind} callout`,
          menuLabel: kind,
          icon: calloutIcons[kind],
          keywords: ['callout', 'alert', kind],
          focusAfterSelect: 'editor' as const,
          onSelect: (context: NavigationContext) => context.onCallout(kind),
          disabled: (context: NavigationContext) => Boolean(context.readOnly),
        })),
      },
      {
        id: 'insert-code-block',
        label: 'Code block',
        shortcut: getEditorActionShortcut('insert-code-block'),
        keywords: ['code', 'codeblock', 'snippet', 'fence', 'pre'],
        icon: CodeIcon,
        focusAfterSelect: 'editor',
        onSelect: (context) => context.onInsertCodeBlock?.(),
        disabled: (context) => Boolean(context.readOnly),
      },
      ...noteKinds.map((kind) => ({
        id: `insert-${kind}`,
        ...noteOptions[kind],
        focusAfterSelect: 'panel' as const,
        onSelect: (context: NavigationContext) => context.onNote(kind),
        disabled: (context: NavigationContext) => Boolean(context.readOnly),
      })),
      {
        id: 'insert-page-break',
        label: 'Page break',
        shortcut: getEditorActionShortcut('insert-page-break'),
        keywords: ['page', 'break', 'pagination'],
        icon: ScissorsIcon,
        focusAfterSelect: 'action',
        onSelect: (context) => context.onInsertPageBreak(),
        disabled: (context) => Boolean(context.readOnly),
      },
    ],
  },
  {
    label: 'Format',
    wide: true,
    items: [
      ...formatSections.map((section) => ({
        id: `format-${section.id}`,
        label: section.label,
        icon: section.icon,
        children: section.choices.map((choice) => ({
          id: choice.id,
          shortcut: choice.shortcut,
          label: choice.label,
          icon: section.icon,
          toggle: true,
          keywords: ['format', section.label],
          focusAfterSelect: 'editor' as const,
          onSelect: (context: NavigationContext) =>
            context.format.run(choice.action),
          disabled: (context: NavigationContext) => context.format.disabled,
          checked: (context: NavigationContext) =>
            context.format.checked(choice.action),
        })),
      })),
      {
        id: 'format-columns',
        label: 'Columns',
        icon: Columns2Icon,
        children: (
          [
            [1, 'One column', PanelTopIcon],
            [2, 'Two columns', Columns2Icon],
            [3, 'Three columns', Columns3Icon],
          ] as const
        ).map(([count, label, icon]) => ({
          id: `format-columns-${count}`,
          label,
          icon,
          keywords: [
            'layout',
            'section',
            `${count} columns`,
            ...(count === 1 ? ['remove columns'] : []),
          ],
          focusAfterSelect: 'editor' as const,
          disabled: (context: NavigationContext) => Boolean(context.readOnly),
          onSelect: (context: NavigationContext) => context.onSetColumns(count),
        })),
      },
    ],
  },
  {
    label: 'Tools',
    items: [
      {
        id: 'study-cards',
        label: 'Study cards',
        icon: noteOptions.flashcard.icon,
        keywords: ['review', 'quiz', 'deck', 'flashcards'],
        focusAfterSelect: 'panel',
        onSelect: (context) => context.onStudy(),
      },
      {
        id: 'word-count',
        label: 'Word count',
        shortcut: getEditorActionShortcut('word-count'),
        keywords: ['characters', 'statistics', 'length', 'selection'],
        icon: LetterTextIcon,
        focusAfterSelect: 'editor',
        onSelect: (context) => context.onWordCount(),
      },
    ],
  },
  {
    label: 'Help',
    items: [
      {
        id: 'create-sample',
        label: 'Create sample document',
        icon: FileTextIcon,
        keywords: ['showcase', 'example', 'tour', 'notebook', 'signal'],
        focusAfterSelect: 'action',
        enabledWhenDisabled: true,
        onSelect: (context) => context.onCreateSample(),
        disabled: (context) => context.creating,
      },
      {
        id: 'keyboard-shortcuts',
        label: 'Keyboard shortcuts',
        keywords: ['keyboard', 'hotkeys', 'key bindings', 'help'],
        icon: KeyboardIcon,
        focusAfterSelect: 'action',
        enabledWhenDisabled: true,
        onSelect: (context) => context.onShowKeyboardShortcuts?.(),
      },
      {
        id: 'whats-new',
        label: "What's new",
        keywords: ['changelog', 'release notes', 'updates', 'version'],
        icon: SparklesIcon,
        focusAfterSelect: 'action',
        enabledWhenDisabled: true,
        onSelect: (context) => context.onShowChangelog(),
      },
    ],
  },
]

export type NavigationOption = Omit<
  ActionDefinition,
  'onSelect' | 'disabled' | 'checked'
> & {
  group: string
  onSelect: () => void | Promise<void>
  disabled?: boolean
  checked?: boolean
}

export type NavigationMenuItem =
  | NavigationOption
  | (Omit<SubmenuDefinition, 'children'> & {
      disabled: boolean
      children: NavigationMenuItem[]
    })

export type NavigationActions = Pick<NavigationContext, 'edit' | 'format'>

const disabledActions: NavigationActions = {
  edit: { run: async () => {}, disabled: () => true },
  format: { run: async () => {}, disabled: true, checked: () => undefined },
}

export function useDocumentNavigationOptions(
  { edit, format }: NavigationActions = disabledActions,
  {
    onShowKeyboardShortcuts,
  }: Pick<NavigationContext, 'onShowKeyboardShortcuts'> = {},
) {
  const workspace = useDocumentWorkspace()
  const {
    enabled,
    creating,
    openDocument,
    openGoogleDrivePicker,
    driveConnected,
    driveLoading,
    pickerLoading,
    importDocument,
    copyDocument,
    shareDocument,
    showDetails,
    showChangelog,
    downloadDocument,
    saveToDrive,
    exportDocument,
    openPageSetup,
    outlineOpen,
    setOutlineOpen,
    createDocument,
    createSampleDocument,
    editorRef,
    focusEditor,
  } = workspace
  const { theme, setTheme } = useTheme()
  const readOnly = Boolean(
    workspace.document?.readOnly || workspace.document?.drive?.readOnly,
  )
  const documentId = workspace.document?.id ?? ''
  const documentTheme = useSyncExternalStore(
    useCallback(
      (listener: () => void) => subscribeDocumentTheme(documentId, listener),
      [documentId],
    ),
    () => getDocumentTheme(documentId),
    () => DEFAULT_DOCUMENT_THEME_ID,
  )
  return useMemo(() => {
    const context: NavigationContext = {
      edit,
      format,
      enabled: enabled,
      readOnly,
      creating: creating,
      onOpen: openDocument,
      onOpenDrive: openGoogleDrivePicker,
      drivePickerDisabled: !driveConnected || driveLoading || pickerLoading,
      onImport: importDocument,
      onCopy: copyDocument,
      onShare: shareDocument,
      onDetails: showDetails,
      onShowChangelog: showChangelog,
      onShowKeyboardShortcuts,
      onDownload: downloadDocument,
      onSaveToDrive: saveToDrive,
      onExport: exportDocument,
      onPageSetup: openPageSetup,
      onWordCount: () => {
        editorRef.current?.dispatchCommand(TOGGLE_WORD_COUNT_COMMAND, undefined)
        focusEditor()
      },
      onFind: () => {
        editorRef.current?.dispatchCommand(OPEN_FIND_COMMAND, undefined)
      },
      onInsertImage: () => {
        editorRef.current?.dispatchCommand(INSERT_IMAGE_COMMAND, undefined)
      },
      onInsertLink: () => {
        editorRef.current?.dispatchCommand(OPEN_LINK_DIALOG_COMMAND, undefined)
      },
      onInsertCodeBlock: () => {
        const editor = editorRef.current
        if (editor) insertCodeBlock(editor)
      },
      onInsertPageBreak: () => {
        editorRef.current?.dispatchCommand(INSERT_PAGE_BREAK, undefined)
      },
      onNote: (kind) => {
        editorRef.current?.dispatchCommand(OPEN_NOTE_COMMAND, { kind })
      },
      onStudy: () => {
        editorRef.current?.dispatchCommand(STUDY_CARDS_COMMAND, undefined)
      },
      onCallout: async (kind) => {
        const editor = editorRef.current
        if (!editor) return
        editor.dispatchCommand(SET_CALLOUT_COMMAND, kind)
        await Promise.resolve()
        if (editorRef.current === editor) focusEditor()
      },
      onInsertTable: () => {
        editorRef.current?.dispatchCommand(
          OPEN_INSERT_TABLE_DIALOG_COMMAND,
          undefined,
        )
      },
      onInsertContents: () => {
        editorRef.current?.dispatchCommand(
          INSERT_TABLE_OF_CONTENTS_COMMAND,
          undefined,
        )
      },
      outlineOpen: outlineOpen,
      onOutlineToggle: () => {
        setOutlineOpen(!outlineOpen)
        if (outlineOpen) focusEditor()
      },
      onSetColumns: async (count) => {
        const editor = editorRef.current
        if (!editor) return
        editor.dispatchCommand(SET_COLUMN_LAYOUT_COMMAND, count)
        await Promise.resolve()
        if (editorRef.current === editor) focusEditor()
      },
      onCreate: createDocument,
      onCreateSample: createSampleDocument,
      documentTheme,
      setDocumentTheme: (id) =>
        selectDocumentTheme(editorRef.current, id, readOnly),
      theme,
      setTheme,
    }
    const options: NavigationOption[] = []

    function bindItem(
      item: MenuItemDefinition,
      group: string,
    ): NavigationMenuItem {
      if ('children' in item) {
        const children = item.children.map((child) => bindItem(child, group))
        return {
          ...item,
          children,
          disabled: children.every((child) => child.disabled),
        }
      }

      const option: NavigationOption = {
        ...item,
        group,
        onSelect: () => item.onSelect(context),
        disabled:
          item.disabled?.(context) ||
          (context.enabled === false && !item.enabledWhenDisabled),
        checked: item.checked?.(context),
      }
      options.push(option)
      return option
    }

    return {
      menus: documentNavigation.map((menu) => ({
        ...menu,
        items: menu.items.map((item) => bindItem(item, menu.label)),
      })),
      options,
    }
  }, [
    edit,
    format,
    enabled,
    readOnly,
    creating,
    openDocument,
    openGoogleDrivePicker,
    driveConnected,
    driveLoading,
    pickerLoading,
    importDocument,
    copyDocument,
    shareDocument,
    showDetails,
    showChangelog,
    onShowKeyboardShortcuts,
    downloadDocument,
    saveToDrive,
    exportDocument,
    openPageSetup,
    editorRef,
    focusEditor,
    outlineOpen,
    setOutlineOpen,
    createDocument,
    createSampleDocument,
    documentTheme,
    theme,
    setTheme,
  ])
}

const actionShortcuts = new Map<string, ActionShortcut>()
function indexShortcuts(items: MenuItemDefinition[]) {
  for (const item of items) {
    if ('children' in item) indexShortcuts(item.children)
    else if (item.shortcut) actionShortcuts.set(item.id, item.shortcut)
  }
}
indexShortcuts(documentNavigation.flatMap((menu) => menu.items))

export function getDocumentActionShortcut(
  id: string,
): ActionShortcut | undefined {
  return actionShortcuts.get(id)
}
