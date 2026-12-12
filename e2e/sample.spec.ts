import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { content, openWorkspace } from './editor-fixture'

const menu = (page: Page, name: string) =>
  page.getByRole('menuitem', { name, exact: true })

async function verifySample(page: Page) {
  const editor = content(page)
  await expect(
    editor.getByRole('heading', { name: 'The four-second signal' }),
  ).toBeVisible({ timeout: 20_000 })
  await expect(editor.getByRole('note')).toHaveCount(5)
  await expect(editor.locator('[data-note-kind=flashcard]')).toHaveCount(3)
  await expect(editor.locator('[data-note-kind=details]')).toHaveCount(2)
  await expect(
    editor.locator('[data-note-kind=calculation] dd').last(),
  ).toHaveText('4')
  await expect(editor.locator('progress')).toHaveJSProperty('value', 75)
  await expect(editor.locator('time')).toHaveAttribute('datetime', '2026-12-12')
  await expect(editor.locator('[data-note-kind=status]')).toHaveText(
    'Night shift',
  )
  await expect(editor.locator('.katex')).toHaveCount(2)
  const images = editor.locator(
    'img[data-diagram],img[data-plot],img[data-sketch]',
  )
  await expect(images).toHaveCount(4, { timeout: 15_000 })
  await expect
    .poll(() =>
      images.evaluateAll((elements) =>
        elements.every(
          (image) => (image as HTMLImageElement).naturalWidth > 50,
        ),
      ),
    )
    .toBe(true)
  await expect(
    page.getByRole('button', { name: 'All changes saved locally' }),
  ).toBeVisible()
}

test.beforeEach(async ({ page }) => {
  await openWorkspace(page)
  await menu(page, 'Help').click()
  await menu(page, 'Create sample document').click()
  await verifySample(page)
  await expect(
    content(page).getByRole('heading', { name: 'The four-second signal' }),
  ).toBeInViewport()
})

test('reopens a local sample, follows the checklist and fits a phone viewport', async ({
  page,
}) => {
  const editor = content(page)
  const task = editor.getByRole('checkbox', {
    name: 'Test a separate power supply',
  })
  const progress = editor.locator('[data-note-kind=progress]')
  await expect(editor.locator('[data-plot-legend] output')).toHaveText(
    'x = 6   y = 0',
  )
  await task.click({ position: { x: 6, y: 10 } })
  await expect(task).toBeChecked()
  await expect(progress).toHaveText('100%')
  await page.keyboard.press('Control+z')
  await expect(progress).toHaveText('75%')
  await progress.click()
  const dialog = page.getByRole('dialog')
  const toggle = dialog.getByRole('switch', {
    name: 'Follow document checklist',
  })
  await expect(toggle).toBeChecked()
  await toggle.click()
  await expect(dialog.getByLabel('Percentage')).toHaveValue('75')
  await toggle.click()
  await dialog.getByText('Save', { exact: true }).click()
  await expect(dialog).toBeHidden()
  await page.reload()
  await verifySample(page)
  await expect(
    editor.getByRole('heading', { name: 'The four-second signal' }),
  ).toBeInViewport()
  await page.setViewportSize({ width: 390, height: 844 })
  await editor.getByText('Reveal the second signal').click()
  await expect(editor.getByText(/Nine small cycles/)).toBeVisible()
  await expect
    .poll(() => editor.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1)
  await editor.getByRole('button', { name: 'Expand function plot' }).click()
  await dialog.getByRole('button', { name: 'Zoom in' }).click()
  await expect(dialog.getByText('150%')).toBeVisible()
})

test('shares edits across tabs, keeps exploration private and protects newer edits', async ({
  page,
  context,
}) => {
  const other = await context.newPage()
  await other.goto(page.url())
  await verifySample(other)
  const editor = content(page)
  const peer = content(other)

  const slider = editor.getByRole('slider', { name: 'Adjust a' })
  await slider.press('Home')
  await expect(slider).toHaveValue('-5')
  await editor.getByText('What happens when a reaches zero?').click()
  await expect(editor.getByText(/Only the faster wave/)).toBeVisible()
  await peer
    .getByRole('checkbox', { name: 'Test a separate power supply' })
    .click({ position: { x: 6, y: 10 } })
  await expect(editor.locator('progress')).toHaveJSProperty('value', 100)
  await expect(peer.getByRole('slider', { name: 'Adjust a' })).toHaveValue('2')
  await expect(peer.getByText(/Only the faster wave/)).toBeHidden()

  await editor.getByText('Night shift').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Label', { exact: true }).fill('Local draft')
  await peer.getByText('Night shift').click()
  await other.getByLabel('Label', { exact: true }).fill('Day shift')
  await other.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(
    page.locator('[contenteditable=true] [data-note-kind=status]'),
  ).toHaveText('Day shift')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText(/This item changed while/)).toBeVisible()
  await expect(dialog.getByLabel('Label', { exact: true })).toHaveValue(
    'Local draft',
  )
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(editor.getByText('Day shift')).toBeVisible()
  await other.close()
})

async function download(page: Page, label: string, extension: string) {
  await menu(page, 'File').click()
  if (label !== 'Download') await menu(page, 'Export as...').hover()
  const pending = page.waitForEvent('download')
  await menu(page, label).click()
  const file = await pending
  expect(file.suggestedFilename()).toBe('Signal Station 07.' + extension)
  const stream = await file.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(chunk)
  return Buffer.concat(chunks)
}

for (const format of ['concept', 'html'] as const) {
  test('round trips the whole sample through ' + format, async ({ page }) => {
    const original = page.url()
    const native = format === 'concept'
    const buffer = await download(
      page,
      native ? 'Download' : 'HTML (.html)',
      format,
    )
    if (!native) {
      const html = buffer.toString()
      expect(html.match(/<math /g)).toHaveLength(2)
      expect(html.match(/src="data:image\/svg\+xml/g)).toHaveLength(4)
      expect(html).not.toContain('<script')
    }
    await menu(page, 'File').click()
    if (native) {
      await menu(page, 'Open').click()
      await page.getByRole('button', { name: /This device/ }).click()
    } else {
      await menu(page, 'Import from…').hover()
      await menu(page, 'HTML').click()
    }
    const dialog = page.getByRole('dialog')
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'Sample.' + format,
      mimeType: native ? 'application/octet-stream' : 'text/html',
      buffer,
    })
    await dialog.getByLabel('Document name').fill('Reopened')
    await dialog
      .getByRole('button', {
        name: native ? 'Open document' : 'Import document',
        exact: true,
      })
      .click()
    await expect(dialog).toBeHidden()
    await expect(page).not.toHaveURL(original)
    await expect(
      page.getByRole('textbox', { name: 'Document name' }),
    ).toHaveValue('Reopened')
    await verifySample(page)
  })
}

test('copies editable math, drawings and figures across documents', async ({
  page,
}) => {
  const original = page.url()
  await content(page)
    .getByRole('heading', { name: 'The four-second signal' })
    .click()
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Control+c')
  await menu(page, 'File').click()
  await menu(page, 'New document').click()
  await expect(page).not.toHaveURL(original)
  await expect(
    page.getByRole('textbox', { name: 'Document name' }),
  ).toHaveValue('Untitled document')
  await content(page).click()
  await page.keyboard.press('Control+v')
  await verifySample(page)
  await expect(
    page.getByText('External images were pasted as alt text.'),
  ).toHaveCount(0)
  await content(page)
    .getByRole('button', { name: 'Edit equation', exact: true })
    .click()
  await expect(page.getByLabel('LaTeX')).toHaveValue(/0\.25/)
})

test('exports standalone HTML and readable Markdown', async ({
  page,
  browser,
}) => {
  const html = await download(page, 'HTML (.html)', 'html')
  const reader = await browser.newContext({ offline: true })
  try {
    const standalone = await reader.newPage()
    const requests: string[] = []
    standalone.on('request', (request) => requests.push(request.url()))
    await standalone.setContent(html.toString())
    await expect(standalone.locator('math')).toHaveCount(2)
    await expect(standalone.locator('mfrac').first()).toBeVisible()
    await expect(standalone.locator('details')).toHaveCount(5)
    const sizes = await standalone
      .locator('img')
      .evaluateAll((elements: HTMLImageElement[]) =>
        elements.map((el) => el.naturalWidth),
      )
    expect(sizes).toHaveLength(4)
    expect(Math.min(...sizes)).toBeGreaterThan(50)
    expect(requests.filter((url) => /^https?:/.test(url))).toEqual([])
  } finally {
    await reader.close()
  }
  const markdown = (await download(page, 'Markdown (.md)', 'md')).toString()
  for (const text of [
    '> [!TIP]',
    '> [!CAUTION]',
    '$T = 4',
    '$$\nf = ',
    '```mermaid\nflowchart LR',
    'frequency = cycles / seconds',
    'A desk fan and a radio receiver',
    'Why repeat the fan test?',
  ])
    expect(markdown).toContain(text)
})

test('prints a light page with readable table headers, figures and unfolded answers', async ({
  page,
}) => {
  const editor = content(page)
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark')
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light')
  await expect(editor.getByRole('columnheader').first()).toHaveCSS(
    'background-color',
    'rgb(242, 239, 232)',
  )
  await expect(editor.locator('img[data-sketch]')).toHaveCSS('filter', 'none')
  await expect(
    editor.getByText('Four seconds. Three cycles fit into twelve seconds.'),
  ).toBeVisible()
  await expect(editor.getByRole('button', { name: 'Listen' })).toHaveCount(0)
})
