import { buildEditorFromExtensions } from '@lexical/extension'
import { RichTextExtension } from '@lexical/rich-text'
import {
  $createTableSelectionFrom,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
  TableCellHeaderStates,
  TableExtension,
} from '@lexical/table'
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $setSelection,
  defineExtension,
} from 'lexical'
import type { LexicalEditorWithDispose } from 'lexical'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { $applyTableAction, $getTableActionTarget } from './table-actions'
import type { TableAction } from './table-actions'
import { $captureTableInsertion, $insertTable } from './table-commands'
import { tableTheme } from './table-theme'

const extension = defineExtension({
  name: 'test-tables',
  dependencies: [RichTextExtension, TableExtension],
  theme: tableTheme,
})

let editor: LexicalEditorWithDispose

beforeEach(() => {
  editor = buildEditorFromExtensions(extension)
  editor.update(
    () => {
      $getRoot().clear().append($createParagraphNode())
      $getRoot().selectStart()
    },
    { discrete: true },
  )
})

afterEach(() => editor.dispose())

function update(action: () => void) {
  editor.update(action, { discrete: true })
}

function $table() {
  const table = $getRoot().getChildren().find($isTableNode)
  if (!table) throw new Error('Expected a table.')
  return table
}

function $cell(row: number, column: number) {
  const tableRow = $table().getChildAtIndex(row)
  const cell = $isTableRowNode(tableRow)
    ? tableRow.getChildAtIndex(column)
    : null
  if (!$isTableCellNode(cell)) throw new Error('Expected a cell.')
  return cell
}

function run(action: TableAction) {
  update(() => {
    const target = $getTableActionTarget()
    if (!target) throw new Error('Expected a table selection.')
    $applyTableAction(action, target)
  })
}

describe('table editing', () => {
  it('inserts a header row and places the caret in the table', () => {
    update(() => $insertTable($captureTableInsertion(), 2, 3, true))

    editor.read(() => {
      expect($table().getChildrenSize()).toBe(2)
      expect($table().getColumnCount()).toBe(3)
      expect($cell(0, 2).hasHeaderState(TableCellHeaderStates.ROW)).toBe(true)
      expect($cell(1, 0).hasHeader()).toBe(false)
      expect($getTableActionTarget()?.cellKey).toBe($cell(0, 0).getKey())
      expect(() => $captureTableInsertion()).toThrow(
        'Choose a position outside the existing table.',
      )
    })
  })

  it('preserves content surrounding an insertion and rejects a changed target', () => {
    update(() => {
      const text = $createTextNode('beforeafter')
      $getRoot().clear().append($createParagraphNode().append(text))
      text.select(6, 6)
      $insertTable($captureTableInsertion(), 2, 2, false)
    })
    editor.read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getType()),
      ).toEqual(['paragraph', 'table', 'paragraph'])
      expect($getRoot().getFirstChild()?.getTextContent()).toBe('before')
      expect($getRoot().getLastChild()?.getTextContent()).toBe('after')
    })

    update(() => {
      const paragraph = $getRoot().getLastChildOrThrow()
      paragraph.selectEnd()
      const target = $captureTableInsertion()
      paragraph.remove()
      expect(() => $insertTable(target, 2, 2, false)).toThrow(
        'The insertion target changed.',
      )
    })
  })

  it('adds and deletes rows and columns and sets both kinds of header', () => {
    update(() => $insertTable($captureTableInsertion(), 2, 2, false))
    run('header-row')
    run('header-column')

    editor.read(() => {
      expect($cell(0, 0).getHeaderStyles()).toBe(TableCellHeaderStates.BOTH)
      expect($cell(0, 1).getHeaderStyles()).toBe(TableCellHeaderStates.ROW)
      expect($cell(1, 0).getHeaderStyles()).toBe(TableCellHeaderStates.COLUMN)
    })

    run('row-after')
    run('column-after')
    editor.read(() => {
      expect($table().getChildrenSize()).toBe(3)
      expect($table().getColumnCount()).toBe(3)
    })
    run('delete-column')
    run('delete-row')
    editor.read(() => {
      expect($table().getChildrenSize()).toBe(2)
      expect($table().getColumnCount()).toBe(2)
    })
  })

  it('preserves text when merging cells and restores the grid when splitting', () => {
    update(() => $insertTable($captureTableInsertion(), 2, 2, false))
    update(() => {
      const first = $cell(0, 0)
      const second = $cell(0, 1)
      first
        .clear()
        .append($createParagraphNode().append($createTextNode('first')))
      second
        .clear()
        .append($createParagraphNode().append($createTextNode('second')))
      $setSelection($createTableSelectionFrom($table(), first, second))
    })
    run('merge')
    editor.read(() => {
      expect($cell(0, 0).getColSpan()).toBe(2)
      expect($cell(0, 0).getTextContent()).toContain('first')
      expect($cell(0, 0).getTextContent()).toContain('second')
    })
    run('split')
    editor.read(() => {
      expect($cell(0, 0).getColSpan()).toBe(1)
      expect($cell(0, 1).getTextContent()).toBe('')
    })
  })

  it('keeps an editable paragraph after deleting the table', () => {
    update(() => {
      $insertTable($captureTableInsertion(), 2, 2, false)
      const table = $table()
      $getRoot()
        .getChildren()
        .forEach((node) => {
          if (!node.is(table)) node.remove()
        })
      $cell(0, 0).selectStart()
    })
    run('delete-table')
    editor.read(() =>
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getType()),
      ).toEqual(['paragraph']),
    )
  })

  it('inserts as many rows as the selection spans at the selection boundary', () => {
    update(() => $insertTable($captureTableInsertion(), 4, 2, false))
    update(() => {
      for (let row = 0; row < 4; row++) {
        $cell(row, 0)
          .clear()
          .append($createParagraphNode().append($createTextNode(`r${row}`)))
      }
      $setSelection(
        $createTableSelectionFrom($table(), $cell(1, 0), $cell(2, 0)),
      )
    })
    editor.read(() => {
      expect($getTableActionTarget()?.rowCount).toBe(2)
      expect($getTableActionTarget()?.columnCount).toBe(1)
    })
    run('row-after')
    editor.read(() => {
      expect($table().getChildrenSize()).toBe(6)
      expect($cell(0, 0).getTextContent()).toBe('r0')
      expect($cell(1, 0).getTextContent()).toBe('r1')
      expect($cell(2, 0).getTextContent()).toBe('r2')
      expect($cell(3, 0).getTextContent()).toBe('')
      expect($cell(4, 0).getTextContent()).toBe('')
      expect($cell(5, 0).getTextContent()).toBe('r3')
      // The caret lands in the new row nearest the selection.
      expect($getTableActionTarget()?.cellKey).toBe($cell(3, 0).getKey())
    })
    update(() => {
      $setSelection(
        $createTableSelectionFrom($table(), $cell(1, 0), $cell(2, 0)),
      )
    })
    run('row-before')
    editor.read(() => {
      expect($table().getChildrenSize()).toBe(8)
      expect($cell(0, 0).getTextContent()).toBe('r0')
      expect($cell(1, 0).getTextContent()).toBe('')
      expect($cell(2, 0).getTextContent()).toBe('')
      expect($cell(3, 0).getTextContent()).toBe('r1')
      expect($cell(4, 0).getTextContent()).toBe('r2')
    })
  })

  it('inserts as many columns as the selection spans at the selection boundary', () => {
    update(() => $insertTable($captureTableInsertion(), 2, 4, false))
    update(() => {
      for (let column = 0; column < 4; column++) {
        $cell(0, column)
          .clear()
          .append($createParagraphNode().append($createTextNode(`c${column}`)))
      }
      $setSelection(
        $createTableSelectionFrom($table(), $cell(0, 1), $cell(0, 2)),
      )
    })
    editor.read(() => {
      expect($getTableActionTarget()?.rowCount).toBe(1)
      expect($getTableActionTarget()?.columnCount).toBe(2)
    })
    run('column-after')
    editor.read(() => {
      expect($table().getColumnCount()).toBe(6)
      expect($cell(0, 0).getTextContent()).toBe('c0')
      expect($cell(0, 1).getTextContent()).toBe('c1')
      expect($cell(0, 2).getTextContent()).toBe('c2')
      expect($cell(0, 3).getTextContent()).toBe('')
      expect($cell(0, 4).getTextContent()).toBe('')
      expect($cell(0, 5).getTextContent()).toBe('c3')
      expect($getTableActionTarget()?.cellKey).toBe($cell(0, 3).getKey())
    })
    update(() => {
      $setSelection(
        $createTableSelectionFrom($table(), $cell(0, 1), $cell(0, 2)),
      )
    })
    run('column-before')
    editor.read(() => {
      expect($table().getColumnCount()).toBe(8)
      expect($cell(0, 0).getTextContent()).toBe('c0')
      expect($cell(0, 1).getTextContent()).toBe('')
      expect($cell(0, 2).getTextContent()).toBe('')
      expect($cell(0, 3).getTextContent()).toBe('c1')
      expect($cell(0, 4).getTextContent()).toBe('c2')
    })
  })

  it('inserts a single row for a caret inside a merged cell', () => {
    update(() => $insertTable($captureTableInsertion(), 3, 2, false))
    update(() => {
      $setSelection(
        $createTableSelectionFrom($table(), $cell(0, 0), $cell(1, 0)),
      )
    })
    run('merge')
    update(() => {
      $cell(0, 0).selectStart()
    })
    editor.read(() => {
      expect($cell(0, 0).getRowSpan()).toBe(2)
      // The menu label stays singular for a single-cell selection.
      expect($getTableActionTarget()?.rowCount).toBe(1)
    })
    run('row-after')
    editor.read(() => {
      expect($table().getChildrenSize()).toBe(4)
      expect($cell(0, 0).getRowSpan()).toBe(2)
    })
  })

  it('inserts a single row for a text range inside one merged cell', () => {
    update(() => $insertTable($captureTableInsertion(), 3, 2, false))
    update(() => {
      $setSelection(
        $createTableSelectionFrom($table(), $cell(0, 0), $cell(1, 0)),
      )
    })
    run('merge')
    update(() => {
      const text = $createTextNode('merged text')
      $cell(0, 0).clear().append($createParagraphNode().append(text))
      text.select(0, 6)
    })
    editor.read(() => {
      expect($getTableActionTarget()?.rowCount).toBe(1)
    })
    run('row-after')
    editor.read(() => {
      expect($table().getChildrenSize()).toBe(4)
      expect($cell(0, 0).getTextContent()).toBe('merged text')
    })
  })

  it('inserts a single column for a caret inside a merged cell', () => {
    update(() => $insertTable($captureTableInsertion(), 2, 3, false))
    update(() => {
      $setSelection(
        $createTableSelectionFrom($table(), $cell(0, 0), $cell(0, 1)),
      )
    })
    run('merge')
    update(() => {
      $cell(0, 0).selectStart()
    })
    editor.read(() => {
      expect($getTableActionTarget()?.columnCount).toBe(1)
    })
    run('column-after')
    editor.read(() => {
      const row = $table().getChildAtIndex(1)
      expect($isTableRowNode(row) ? row.getChildrenSize() : 0).toBe(4)
    })
  })

  it('inserts at the selection boundary for a backward drag selection', () => {
    update(() => $insertTable($captureTableInsertion(), 4, 2, false))
    update(() => {
      for (let row = 0; row < 4; row++) {
        $cell(row, 0)
          .clear()
          .append($createParagraphNode().append($createTextNode(`r${row}`)))
      }
      // Anchor below focus: a drag from row 2 up to row 0.
      $setSelection(
        $createTableSelectionFrom($table(), $cell(2, 0), $cell(0, 0)),
      )
    })
    editor.read(() => {
      expect($getTableActionTarget()?.rowCount).toBe(3)
    })
    run('row-before')
    editor.read(() => {
      expect($table().getChildrenSize()).toBe(7)
      expect($cell(0, 0).getTextContent()).toBe('')
      expect($cell(1, 0).getTextContent()).toBe('')
      expect($cell(2, 0).getTextContent()).toBe('')
      expect($cell(3, 0).getTextContent()).toBe('r0')
      expect($cell(6, 0).getTextContent()).toBe('r3')
    })
  })

  it('preserves header states when inserting rows next to a header row', () => {
    update(() => $insertTable($captureTableInsertion(), 3, 2, false))
    update(() => {
      $cell(0, 0).selectStart()
    })
    run('header-row')
    update(() => {
      $setSelection(
        $createTableSelectionFrom($table(), $cell(0, 0), $cell(1, 0)),
      )
    })
    run('row-after')
    editor.read(() => {
      expect($table().getChildrenSize()).toBe(5)
      expect($cell(0, 0).hasHeaderState(TableCellHeaderStates.ROW)).toBe(true)
      expect($cell(0, 1).hasHeaderState(TableCellHeaderStates.ROW)).toBe(true)
      expect($cell(2, 0).hasHeaderState(TableCellHeaderStates.ROW)).toBe(false)
      expect($cell(3, 0).hasHeaderState(TableCellHeaderStates.ROW)).toBe(false)
      expect($cell(4, 0).hasHeaderState(TableCellHeaderStates.ROW)).toBe(false)
    })
  })
})
