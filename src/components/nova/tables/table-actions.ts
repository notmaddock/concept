import {
  $createTableSelectionFrom,
  $deleteTableColumnAtSelection,
  $deleteTableRowAtSelection,
  $findCellNode,
  $findTableNode,
  $getTableCellNodeRect,
  $insertTableColumnAtNode,
  $insertTableColumnAtSelection,
  $insertTableRowAtNode,
  $insertTableRowAtSelection,
  $isTableCellNode,
  $isTableSelection,
  $mergeCells,
  $setTableColumnIsHeader,
  $setTableRowIsHeader,
  $unmergeCellNode,
  TableCellHeaderStates,
} from '@lexical/table'
import type { TableCellNode, TableRowNode } from '@lexical/table'
import {
  $addUpdateTag,
  $createParagraphNode,
  $getNodeByKey,
  $getSelection,
  $isRangeSelection,
  $setSelection,
  HISTORY_PUSH_TAG,
} from 'lexical'
import type { NodeKey } from 'lexical'

export type TableAction =
  | 'row-before'
  | 'row-after'
  | 'column-before'
  | 'column-after'
  | 'header-row'
  | 'header-column'
  | 'merge'
  | 'split'
  | 'delete-row'
  | 'delete-column'
  | 'delete-table'

export interface TableActionTarget {
  anchorKey: NodeKey
  cellKey: NodeKey
  tableKey: NodeKey
  headerRow: boolean
  headerColumn: boolean
  mergedCell: boolean
  rowCount: number
  columnCount: number
}

interface CellRect {
  rowIndex: number
  columnIndex: number
  rowSpan: number
  colSpan: number
}

function $span(anchor: CellRect, focus: CellRect) {
  return {
    rowCount:
      Math.max(
        anchor.rowIndex + anchor.rowSpan,
        focus.rowIndex + focus.rowSpan,
      ) - Math.min(anchor.rowIndex, focus.rowIndex),
    columnCount:
      Math.max(
        anchor.columnIndex + anchor.colSpan,
        focus.columnIndex + focus.colSpan,
      ) - Math.min(anchor.columnIndex, focus.columnIndex),
  }
}

export function $getTableActionTarget(): TableActionTarget | null {
  const selection = $getSelection()
  if (!$isRangeSelection(selection) && !$isTableSelection(selection))
    return null

  const anchor = $findCellNode(selection.anchor.getNode())
  const focus = $findCellNode(selection.focus.getNode())
  const table = focus && $findTableNode(focus)
  if (!anchor || !focus || !table || !table.is($findTableNode(anchor)))
    return null

  let rowCount = 1
  let columnCount = 1
  if (!anchor.is(focus)) {
    const anchorRect = $getTableCellNodeRect(anchor)
    const focusRect = $getTableCellNodeRect(focus)
    if (anchorRect && focusRect) {
      ;({ rowCount, columnCount } = $span(anchorRect, focusRect))
    }
  }

  return {
    anchorKey: anchor.getKey(),
    cellKey: focus.getKey(),
    tableKey: table.getKey(),
    headerRow: focus.hasHeaderState(TableCellHeaderStates.ROW),
    headerColumn: focus.hasHeaderState(TableCellHeaderStates.COLUMN),
    mergedCell: focus.getColSpan() > 1 || focus.getRowSpan() > 1,
    rowCount,
    columnCount,
  }
}

function $selectedCells(): {
  anchorCell: TableCellNode
  focusCell: TableCellNode
  anchorRect: CellRect
  focusRect: CellRect
} | null {
  const selection = $getSelection()
  if (!$isRangeSelection(selection) && !$isTableSelection(selection))
    return null
  const anchorCell = $findCellNode(selection.anchor.getNode())
  const focusCell = $findCellNode(selection.focus.getNode())
  if (!anchorCell || !focusCell) return null
  const anchorRect = $getTableCellNodeRect(anchorCell)
  const focusRect = $getTableCellNodeRect(focusCell)
  if (!anchorRect || !focusRect) return null
  return { anchorCell, focusCell, anchorRect, focusRect }
}

export function $applyTableAction(
  action: TableAction,
  target: TableActionTarget,
) {
  const anchor = $getNodeByKey(target.anchorKey)
  const focus = $getNodeByKey(target.cellKey)
  const table = $isTableCellNode(focus) ? $findTableNode(focus) : null
  if (
    !$isTableCellNode(anchor) ||
    !anchor.isAttached() ||
    !$isTableCellNode(focus) ||
    !focus.isAttached() ||
    !table ||
    table.getKey() !== target.tableKey ||
    !table.is($findTableNode(anchor))
  ) {
    throw new Error('The table selection changed. Select the cells again.')
  }

  $addUpdateTag(HISTORY_PUSH_TAG)
  const live = $getTableActionTarget()
  if (anchor.is(focus)) {
    if (live?.anchorKey !== target.anchorKey || live.cellKey !== target.cellKey)
      focus.selectStart()
  } else if (
    !$isTableSelection($getSelection()) ||
    live?.anchorKey !== target.anchorKey ||
    live.cellKey !== target.cellKey
  ) {
    $setSelection($createTableSelectionFrom(table, anchor, focus))
  }
  const parent = table.getParentOrThrow()
  switch (action) {
    case 'row-before':
    case 'row-after': {
      const insertAfter = action === 'row-after'
      const cells = $selectedCells()
      // A caret or text range inside one (possibly merged) cell selects a
      // single row, matching the menu label from $getTableActionTarget.
      const count =
        cells && !cells.anchorCell.is(cells.focusCell)
          ? $span(cells.anchorRect, cells.focusRect).rowCount
          : 1
      if (!cells || count <= 1) {
        $insertTableRowAtSelection(insertAfter)
          ?.getFirstDescendant()
          ?.selectStart()
        break
      }
      const { anchorCell, focusCell, anchorRect, focusRect } = cells
      // Match $insertTableRowAtSelection's reference cell, then repeat the
      // insertion so the new rows stack against the selection boundary.
      const reference = insertAfter
        ? anchorRect.rowIndex + anchorRect.rowSpan >
          focusRect.rowIndex + focusRect.rowSpan
          ? anchorCell
          : focusCell
        : focusRect.rowIndex < anchorRect.rowIndex
          ? focusCell
          : anchorCell
      let inserted: TableRowNode | null = null
      for (let index = 0; index < count; index++) {
        inserted = $insertTableRowAtNode(reference, insertAfter) ?? inserted
      }
      inserted?.getFirstDescendant()?.selectStart()
      break
    }
    case 'column-before':
    case 'column-after': {
      const insertAfter = action === 'column-after'
      const cells = $selectedCells()
      const count =
        cells && !cells.anchorCell.is(cells.focusCell)
          ? $span(cells.anchorRect, cells.focusRect).columnCount
          : 1
      if (!cells || count <= 1) {
        $insertTableColumnAtSelection(insertAfter)?.selectStart()
        break
      }
      const { anchorCell, focusCell, anchorRect, focusRect } = cells
      const reference = insertAfter
        ? anchorRect.columnIndex + anchorRect.colSpan >
          focusRect.columnIndex + focusRect.colSpan
          ? anchorCell
          : focusCell
        : focusRect.columnIndex < anchorRect.columnIndex
          ? focusCell
          : anchorCell
      let inserted: TableCellNode | null = null
      for (let index = 0; index < count; index++) {
        inserted =
          $insertTableColumnAtNode(reference, insertAfter, false) ?? inserted
      }
      inserted?.selectStart()
      break
    }
    case 'header-row':
    case 'header-column': {
      const rect = $getTableCellNodeRect(focus)
      if (!rect) return
      if (action === 'header-row') {
        $setTableRowIsHeader(
          table,
          rect.rowIndex,
          !focus.hasHeaderState(TableCellHeaderStates.ROW),
        )
      } else {
        $setTableColumnIsHeader(
          table,
          rect.columnIndex,
          !focus.hasHeaderState(TableCellHeaderStates.COLUMN),
        )
      }
      break
    }
    case 'merge': {
      const selection = $getSelection()
      if ($isTableSelection(selection)) {
        $mergeCells(selection.getNodes().filter($isTableCellNode))?.selectEnd()
      }
      break
    }
    case 'split':
      $unmergeCellNode(focus)
      focus.selectStart()
      break
    case 'delete-row':
      $deleteTableRowAtSelection()
      break
    case 'delete-column':
      $deleteTableColumnAtSelection()
      break
    case 'delete-table':
      table.selectPrevious()
      table.remove()
      break
  }

  if (parent.isEmpty()) {
    const paragraph = $createParagraphNode()
    parent.append(paragraph)
    paragraph.selectStart()
  }
}
