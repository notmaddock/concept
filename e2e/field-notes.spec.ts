import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { content, openWorkspace } from './editor-fixture'

async function slash(page: Page, query: string, label: string) {
  await page.keyboard.type('/' + query)
  await page.getByRole('option', { name: label, exact: true }).click()
}

test.beforeEach(async ({ page }) => {
  const create = await openWorkspace(page)
  await create.click()
  await expect(content(page)).toBeVisible({ timeout: 30_000 })
  await content(page).click()
})

test('changes callout type without losing formatting, exits on Enter and restores after reload', async ({
  page,
}) => {
  await slash(page, 'tip', 'Tip callout')
  const editor = content(page)
  await page.keyboard.type('Observe')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.press('Control+b')
  await page.keyboard.type('Carefully')
  await expect(editor.getByRole('note', { name: 'Tip' })).toContainText(
    'Observe',
  )
  await page.getByRole('menuitem', { name: 'Insert', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Callout', exact: true }).hover()
  await page.getByRole('menuitem', { name: 'Important', exact: true }).click()
  const note = editor.getByRole('note', { name: 'Important' })
  await expect(note.locator('strong')).toHaveText('Carefully')
  await expect(editor).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.type('Next')
  await expect(editor.locator('p')).toHaveText('Next')
  await expect(
    page.getByRole('button', { name: 'All changes saved locally' }),
  ).toBeVisible()
  await page.reload()
  await expect(note).toContainText('Observe', { timeout: 15000 })
})

async function submit(page: Page, name = 'Insert') {
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name, exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(content(page)).toBeFocused()
}

test('inserts, edits, undoes and reloads inline items in a sentence', async ({
  page,
}) => {
  const editor = content(page)
  await page.keyboard.type('Track ')
  await slash(page, 'status', 'Status')
  await page.getByLabel('Label', { exact: true }).fill('On schedule')
  await page.getByRole('button', { name: 'Green' }).click()
  await submit(page)
  await page.keyboard.type(' by ')
  await slash(page, 'date', 'Date')
  await page.getByLabel('Date', { exact: true }).fill('2026-03-08')
  await page.getByRole('button', { name: /ISO/ }).click()
  await submit(page)
  await page.keyboard.type(' at ')
  await slash(page, 'progress', 'Progress')
  await page.getByLabel('Percentage').fill('72')
  await submit(page)
  await expect(editor.locator('p')).toHaveText(
    'Track On schedule by 2026-03-08 at 72%',
  )
  const tag = editor.locator('[data-note-kind=status]')
  await tag.click()
  await page.getByLabel('Label', { exact: true }).fill('Complete')
  await submit(page, 'Save')
  await expect(tag).toHaveText('Complete')
  await page.keyboard.press('Control+z')
  await expect(tag).toHaveText('On schedule')
  await expect(
    page.getByRole('button', { name: 'All changes saved locally' }),
  ).toBeVisible()
  await page.reload()
  await expect(editor.locator('p')).toHaveText(
    'Track On schedule by 2026-03-08 at 72%',
    { timeout: 15000 },
  )
  await tag.click()
  await submit(page, 'Remove')
  await expect(tag).toHaveCount(0)
})

test('studies cards with a retry round and prints hidden answers', async ({
  page,
}) => {
  const editor = content(page)
  for (const [question, answer] of [
    ['First question', 'First answer'],
    ['Second question', 'Second answer'],
  ]) {
    await slash(page, 'flashcard', 'Flashcard')
    await page.getByLabel('Question').fill(question)
    await page.getByLabel('Answer').fill(answer)
    await submit(page)
  }
  const first = editor.getByText('First answer')
  await expect(first).toBeHidden()
  await editor.getByText('First question').click()
  await expect(first).toBeVisible()
  await page.getByRole('menuitem', { name: 'Tools' }).click()
  await page.getByRole('menuitem', { name: 'Study cards' }).click()
  const dialog = page.getByRole('dialog', { name: 'Study cards' })
  await expect(dialog).toContainText('First question')
  await dialog.getByText('Reveal answer').click()
  await expect(dialog).toContainText('First answer')
  await dialog.getByText('Review again').click()
  await expect(dialog).toContainText('Second question')
  await dialog.getByText('Reveal answer').click()
  await dialog.getByText('Got it').click()
  await dialog.getByText('Retry missed (1)').click()
  await expect(dialog).toContainText('First question')
  await dialog.getByText('Reveal answer').click()
  await dialog.getByText('Got it').click()
  await expect(dialog).toContainText('All cards mastered')
  await dialog.getByText('Done').click()
  await expect(editor.getByText('Second answer')).toBeHidden()
  await page.emulateMedia({ media: 'print' })
  await expect(editor.getByText('Second answer')).toBeVisible()
})

async function checkFigure(page: Page, name: string) {
  const editor = content(page)
  await editor
    .getByRole('button', { name: 'Expand ' + name.toLowerCase() })
    .click()
  const dialog = page.getByRole('dialog', { name })
  await dialog.getByRole('button', { name: 'Zoom in' }).click()
  await expect(dialog.getByRole('button', { name: 'Fit width' })).toHaveText(
    '150%',
  )
  const frame = dialog.getByRole('region', { name: 'Figure' })
  await expect
    .poll(() => frame.evaluate((el) => el.scrollWidth / el.clientWidth))
    .toBeGreaterThan(1.45)
  await dialog.getByRole('button', { name: 'Fit width' }).click()
  await expect(dialog.getByRole('button', { name: 'Fit width' })).toHaveText(
    '100%',
  )
  const file = page.waitForEvent('download')
  await dialog.getByText('Download PNG').click()
  const download = await file
  expect(download.suggestedFilename()).toBe(name + '.png')
  const stream = await download.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(chunk)
  const png = Buffer.concat(chunks)
  expect(png.subarray(1, 4).toString()).toBe('PNG')
  expect(png.readUInt32BE(16)).toBeGreaterThan(300)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
}

test('previews local math and Mermaid and edits the restored diagram', async ({
  page,
}) => {
  const editor = content(page)
  const dialog = page.getByRole('dialog')
  await slash(page, 'equation', 'Equation')
  await dialog.getByRole('button', { name: 'Integral' }).click()
  await expect(dialog.locator('.katex')).toBeVisible({ timeout: 15000 })
  await submit(page)
  await expect(editor.locator('.katex')).toBeVisible()
  await page.keyboard.type('Speed ')
  await slash(page, 'inline equation', 'Inline equation')
  await dialog.getByLabel('LaTeX').fill('v = d/t')
  await submit(page)
  await expect(
    editor.locator('[data-note-kind="inline-equation"] .katex'),
  ).toBeVisible()
  await page.keyboard.press('Enter')
  await slash(page, 'mermaid', 'Mermaid diagram')
  await dialog.getByText('Flowchart', { exact: true }).click()
  const img = dialog.locator('img[data-diagram]')
  await expect(img).toBeVisible({ timeout: 15000 })
  await expect
    .poll(() => img.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(50)
  await submit(page)
  await expect(editor.locator('img[data-diagram]')).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'All changes saved locally' }),
  ).toBeVisible()
  await page.reload()
  await expect(editor.locator('.katex')).toHaveCount(2, { timeout: 15000 })
  await expect(editor.locator('img[data-diagram]')).toBeVisible({
    timeout: 15000,
  })
  await checkFigure(page, 'Mermaid diagram')
  await editor.getByRole('button', { name: 'Edit mermaid diagram' }).click()
  await expect(dialog.getByLabel('Mermaid', { exact: true })).toHaveValue(
    /flowchart LR/,
  )
  await dialog.getByText('Sequence', { exact: true }).click()
  await submit(page, 'Save')
  await expect(editor.locator('img[data-diagram]')).toHaveAttribute(
    'alt',
    /sequenceDiagram/,
  )
})

test('traces a graph locally and calculates named values', async ({ page }) => {
  const editor = content(page)
  const dialog = page.getByRole('dialog')
  await slash(page, 'plot', 'Function plot')
  await dialog.getByLabel('y =', { exact: true }).fill('a * x')
  await submit(page)
  const plot = editor.locator('[data-note-kind=plot]')
  const image = plot.locator('img')
  await expect(image).toBeVisible()
  const listen = plot.getByRole('button', { name: 'Listen' })
  const stop = plot.getByRole('button', { name: 'Stop' })
  await listen.click()
  await expect(stop).toBeVisible()
  await stop.click()
  await expect(listen).toBeVisible()
  await listen.click()
  await expect(stop).toBeVisible()
  await expect(listen).toBeVisible()
  const parameter = plot.getByRole('slider', { name: 'Adjust a' })
  await parameter.focus()
  await parameter.press('ArrowRight')
  await expect(parameter).toHaveValue('2.1')
  const trace = plot.getByRole('slider', { name: 'Trace x' })
  await trace.focus()
  await trace.press('End')
  await expect(plot.locator('output')).toContainText('y = 16.8')
  await checkFigure(page, 'Function plot')
  await expect(
    page.getByRole('button', { name: 'All changes saved locally' }),
  ).toBeVisible()
  await page.reload()
  await expect(parameter).toHaveValue('2', { timeout: 15000 })
  await editor.locator('p').last().click()
  await slash(page, 'calc', 'Calculation')
  await dialog
    .getByLabel('Calculations')
    .fill('cost = 25\ncount = 4\nprice = cost * count')
  await expect(dialog.locator('dd').last()).toHaveText('100')
  await submit(page)
  await expect(editor.locator('dd').last()).toHaveText('100')
  await editor.getByRole('button', { name: 'Edit calculation' }).click()
  await dialog.getByLabel('Calculations').fill('1 / 0')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Line 1: Result is undefined.')).toBeVisible()
  await expect(dialog).toBeVisible()
})

test('draws, moves, erases and restores editable strokes', async ({ page }) => {
  const editor = content(page)
  const dialog = page.getByRole('dialog')
  await slash(page, 'draw', 'Sketch')
  const board = dialog.getByRole('img', { name: 'Drawing canvas' })
  await expect(board).toBeVisible()
  await expect(
    dialog.getByRole('button', { name: 'Undo stroke' }),
  ).toBeDisabled()
  await dialog.getByLabel('Alt text').fill('A signal receiver')
  const box = (await board.boundingBox())!
  async function drag(x: number, y: number, endX: number, endY: number) {
    await page.mouse.move(box.x + x * box.width, box.y + y * box.height)
    await page.mouse.down()
    await page.mouse.move(box.x + endX * box.width, box.y + endY * box.height, {
      steps: 10,
    })
    await page.mouse.up()
  }
  const paths = board.locator('path[pointer-events=none]')
  const choose = (name: string) =>
    dialog.getByRole('button', { name, exact: true }).click()
  await choose('Rectangle')
  await drag(0.25, 0.25, 0.75, 0.75)
  await expect(paths).toHaveCount(1)
  const first = await paths.first().getAttribute('d')
  await choose('Move stroke')
  await drag(0.25, 0.5, 0.15, 0.5)
  await expect(paths.first()).not.toHaveAttribute('d', first!)
  await choose('Pen')
  await choose('Teal')
  await drag(0.3, 0.45, 0.5, 0.55)
  await expect(paths).toHaveCount(2)
  await choose('Erase stroke')
  await board.click({ position: { x: 0.4 * box.width, y: 0.5 * box.height } })
  await expect(paths).toHaveCount(1)
  await choose('Undo stroke')
  await expect(paths).toHaveCount(2)
  await choose('Redo stroke')
  await expect(paths).toHaveCount(1)
  await choose('Undo stroke')
  await submit(page)
  const image = editor.getByRole('img', { name: 'A signal receiver' })
  await expect(image).toBeVisible()
  await checkFigure(page, 'Sketch')
  await expect(
    page.getByRole('button', { name: 'All changes saved locally' }),
  ).toBeVisible()
  await page.reload()
  await expect(image).toBeVisible({ timeout: 15000 })
  await editor.getByRole('button', { name: 'Edit sketch' }).click()
  await expect(paths).toHaveCount(2)
  await expect(dialog.getByLabel('Alt text')).toHaveValue('A signal receiver')
  await submit(page, 'Remove')
  await expect(image).toHaveCount(0)
})

test('preserves selected text for dates and only converts a selection that fits', async ({
  page,
}) => {
  const editor = content(page)
  const insert = async (name: string) => {
    await page.getByRole('menuitem', { name: 'Insert', exact: true }).click()
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  const sentence =
    'A longer passage for the notebook that will not fit inside a short label.'
  await page.keyboard.insertText(sentence)
  await page.keyboard.press('Shift+Home')
  await insert('Status')
  await expect(
    page.getByText('Select up to 60 characters to convert.'),
  ).toBeVisible()
  await expect(editor).toHaveText(sentence)
  await editor.click()
  await page.keyboard.press('End')
  await page.keyboard.press('Shift+Home')
  await insert('Date')
  await page.getByLabel('Date', { exact: true }).fill('2026-04-18')
  await page.getByRole('button', { name: /ISO/ }).click()
  await submit(page)
  await expect(editor).toHaveText(sentence + '2026-04-18')
  await page.keyboard.press('Enter')
  await page.keyboard.insertText('Draft')
  await page.keyboard.press('Shift+Home')
  await insert('Status')
  await expect(page.getByLabel('Label', { exact: true })).toHaveValue('Draft')
  await submit(page)
  await expect(editor.locator('[data-note-kind="status"]')).toHaveText('Draft')
})
