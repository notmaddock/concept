import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

export const content = (page: Page) =>
  page.getByRole('textbox', { name: 'Document content' })

export async function openWorkspace(page: Page) {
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
  return create
}
