import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  const welcome = page.getByRole('alertdialog', { name: 'Welcome to Concept!' })
  const newDocument = page.getByRole('button', { name: 'New document' }).first()
  await expect(welcome.or(newDocument)).toBeVisible({ timeout: 30_000 })
  if (await welcome.isVisible()) {
    await welcome.getByRole('checkbox').click()
    await page.getByRole('button', { name: 'Acknowledge' }).click()
    await expect(welcome).toBeHidden()
  }
  await newDocument.click()
  await expect(page.locator('[data-document-content]')).toBeVisible({
    timeout: 30_000,
  })
})

test('focuses the editor when clicking an empty part of the page', async ({
  page,
}) => {
  const editor = page.locator('[data-document-content]')
  const sheet = page.locator('[data-document-sheet]')
  const box = await sheet.boundingBox()
  if (!box) throw new Error('Expected the document sheet to be visible.')
  // Click near the bottom of the sheet, far below the content.
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 24)
  await expect(editor).toBeFocused()
  await page.keyboard.type('typed after clicking the page')
  await expect(editor).toContainText('typed after clicking the page')
})
