import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

const content = (page: Page) =>
  page.getByRole('textbox', { name: 'Document content' })

async function slash(page: Page, query: string, label: string) {
  await page.keyboard.type('/' + query)
  await page.getByRole('option', { name: label, exact: true }).click()
}

test.beforeEach(async ({ page }) => {
  page.setDefaultTimeout(12_000)
  await page.goto('/')
  const welcome = page.getByRole('alertdialog', { name: 'Welcome to Concept!' })
  const create = page.getByRole('button', { name: 'New document' }).first()
  await expect(welcome.or(create)).toBeVisible({ timeout: 30_000 })
  if (await welcome.isVisible()) {
    await welcome.getByRole('checkbox').click()
    await welcome.getByRole('button', { name: 'Acknowledge' }).click()
    await expect(welcome).toBeHidden()
  }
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
