import { crc32, deflateSync } from 'node:zlib'
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { content, openWorkspace } from './editor-fixture'

function pngChunk(type: string, data: Buffer) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body) >>> 0)
  return Buffer.concat([length, body, crc])
}

function solidPng(width: number, height: number) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1)
    for (let x = 0; x < width; x++) {
      raw[row + 1 + x * 4] = 36
      raw[row + 2 + x * 4] = 96
      raw[row + 3 + x * 4] = 180
      raw[row + 4 + x * 4] = 255
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

const imageFile = {
  name: 'signal.png',
  mimeType: 'image/png',
  buffer: solidPng(96, 64),
}

async function createDocument(page: Page) {
  const create = await openWorkspace(page)
  await create.click()
  const editor = content(page)
  await expect(editor).toBeVisible({ timeout: 30_000 })
  await editor.click()
  return editor
}

async function insertImage(page: Page, editor: Locator) {
  await page.getByRole('menuitem', { name: 'Insert', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Image', exact: true }).click()
  await page
    .locator('input[aria-label="Choose images"]')
    .setInputFiles(imageFile)
  const image = editor.locator('img').first()
  await expect(image).toBeVisible({ timeout: 15_000 })
  await expect
    .poll(() =>
      image.evaluate((element) => (element as HTMLImageElement).naturalWidth),
    )
    .toBe(96)
  return editor.getByRole('button', { name: 'Image', exact: true })
}

async function openSavedDocument(page: Page) {
  await page
    .getByRole('button', { name: /Untitled document/ })
    .first()
    .click({ timeout: 30_000 })
  await expect(content(page)).toBeVisible({ timeout: 30_000 })
}

test('creates a local document, edits it and keeps edits after reload', async ({
  page,
}) => {
  const editor = await createDocument(page)
  await page.keyboard.type('cross-browser note one')
  await expect(
    page.getByRole('button', { name: 'All changes saved locally' }),
  ).toBeVisible()
  await page.reload()
  await openSavedDocument(page)
  const note = content(page).getByText('cross-browser note one')
  await expect(note).toBeVisible({ timeout: 30_000 })
  await note.click()
  await page.keyboard.press('End')
  await page.keyboard.type(' and two')
  await expect(
    page.getByRole('button', { name: 'All changes saved locally' }),
  ).toBeVisible()
  await page.reload()
  await openSavedDocument(page)
  await expect(
    content(page).getByText('cross-browser note one and two'),
  ).toBeVisible({ timeout: 30_000 })
  await expect(editor.locator('p')).toHaveCount(1)
})

interface ClipboardCapture {
  type: string
  text: string
  html: string
}

test('falls back to text and HTML copy data and keeps the selection on cut when rich image clipboard is unavailable', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'ClipboardItem', {
      value: undefined,
      configurable: true,
    })
  })
  const editor = await createDocument(page)
  await page.keyboard.insertText('clipboard fallback note')
  await insertImage(page, editor)
  await page.evaluate(() => {
    const w = window as unknown as { clipboardCaptures: ClipboardCapture[] }
    w.clipboardCaptures = []
    for (const type of ['copy', 'cut']) {
      document.addEventListener(type, (event) => {
        const data = (event as ClipboardEvent).clipboardData
        w.clipboardCaptures.push({
          type,
          text: data?.getData('text/plain') ?? '',
          html: data?.getData('text/html') ?? '',
        })
      })
    }
  })
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  const copyFailure = page.getByText('This browser cannot copy embedded images')
  await page.keyboard.press('ControlOrMeta+c')
  await expect(copyFailure.first()).toBeVisible()
  await expect(editor.locator('img')).toHaveCount(1)
  const cutFailure = page.getByText('The cut failed and the selection was kept')
  await page.keyboard.press('ControlOrMeta+x')
  await expect(cutFailure.first()).toBeVisible()
  await expect(editor.locator('img')).toHaveCount(1)
  await expect(content(page).getByText('clipboard fallback note')).toBeVisible()
  const captures = await page.evaluate(
    () =>
      (window as unknown as { clipboardCaptures: ClipboardCapture[] })
        .clipboardCaptures,
  )
  expect(captures.map((capture) => capture.type)).toEqual(['copy', 'cut'])
  const copy = captures.find((capture) => capture.type === 'copy')
  expect(copy?.text).toContain('clipboard fallback note')
  expect(copy?.text).toContain('[Image]')
  expect(copy?.html).toContain('<img')
})

test('focuses, selects and resizes an image with the keyboard without stray paragraphs', async ({
  page,
}) => {
  const editor = await createDocument(page)
  await page.keyboard.insertText('before image')
  const block = await insertImage(page, editor)
  const paragraphs = await editor.locator('p').count()
  await block.focus()
  await expect(block).toBeFocused()
  await page.keyboard.press('Space')
  await expect(block).toHaveAttribute('aria-pressed', 'true')
  const handle = page.getByRole('button', {
    name: 'Resize image from bottom right',
  })
  await expect(handle).toBeVisible()
  const widthBefore = (await block.boundingBox())!.width
  await handle.focus()
  await expect(handle).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect
    .poll(async () => (await block.boundingBox())!.width)
    .toBeGreaterThan(widthBefore)
  await page.keyboard.press('ArrowLeft')
  await expect
    .poll(async () => (await block.boundingBox())!.width)
    .toBeLessThanOrEqual(widthBefore + 1)
  await page.keyboard.press('Enter')
  await expect(editor.locator('p')).toHaveCount(paragraphs)
  await page.keyboard.press('Space')
  await expect(editor.locator('p')).toHaveCount(paragraphs)
  await expect(block).toHaveAttribute('aria-pressed', 'true')
})

test('keeps the image retry control keyboard usable without stray paragraphs', async ({
  page,
}) => {
  const editor = await createDocument(page)
  await insertImage(page, editor)
  await expect(
    page.getByRole('button', { name: 'All changes saved locally' }),
  ).toBeVisible()
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('concept-assets', 1)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const request = db
        .transaction('assets', 'readonly')
        .objectStore('assets')
        .getAllKeys()
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('assets', 'readwrite')
      for (const key of keys) transaction.objectStore('assets').delete(key)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
    })
    db.close()
  })
  await page.reload()
  await openSavedDocument(page)
  const status = content(page).getByRole('status')
  await expect(status).toContainText('Image unavailable')
  const retry = page.getByRole('button', { name: 'Retry', exact: true })
  await expect(retry).toBeVisible()
  const paragraphs = await content(page).locator('p').count()
  await retry.focus()
  await expect(retry).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(content(page).locator('p')).toHaveCount(paragraphs)
  await expect(status).toContainText('Image unavailable')
})
