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

test('clears formatting from the selection popover in a single click', async ({
  page,
}) => {
  const editor = page.locator('[data-document-content]')
  await editor.click()
  await page.keyboard.press('Control+b')
  await page.keyboard.type('Bold')
  await page.keyboard.press('Control+Shift+ArrowLeft')
  await expect(editor.locator('strong')).toHaveCount(1)

  const toolbar = page.getByRole('toolbar', { name: 'Text formatting' })
  await expect(toolbar).toBeVisible()
  await toolbar.getByRole('button', { name: 'Clear formatting' }).click()
  await expect(editor.locator('strong')).toHaveCount(0)
  await expect(editor).toContainText('Bold')
})
