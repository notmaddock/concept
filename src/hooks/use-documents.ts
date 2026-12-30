import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useNavigate } from '@tanstack/react-router'
import { documentStorage } from '#/lib/documents/document-storage'
import { documentHash } from '#/lib/documents/document-url'
import { normalizeDocumentName, packageLimits } from '#/lib/documents/limits'
import type {
  DocumentInfo,
  DocumentStorage,
  SingleDocumentChange,
} from '#/lib/documents/storage'

export function useDocuments(
  id?: string,
  storage: DocumentStorage = documentStorage,
) {
  const navigate = useNavigate()
  const [documents, setDocuments] = useState<Array<DocumentInfo>>([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const createPending = useRef(false)
  const deletePending = useRef(new Set<string>())
  const document = documents.find((item) => item.id === id)
  const hasDocument = Boolean(document)
  const lookupTarget = useRef<
    { id: string; storage: DocumentStorage } | undefined
  >(undefined)
  const [lookup, setLookup] = useState<{
    id: string
    pending: boolean
    error?: string
  }>()
  const activeId = useRef(id)
  useEffect(() => {
    activeId.current = id
  }, [id])

  useEffect(() => {
    let active = true
    let reading = false
    const changesDuringRead = new Map<string, SingleDocumentChange>()
    const refresh = () => {
      if (reading) return
      reading = true
      changesDuringRead.clear()
      const startedAt = performance.now()
      void storage
        .list()
        .then((items) => {
          performance.measure('concept:library-read', { start: startedAt })
          if (!active) return
          const reconciled = new Map(items.map((item) => [item.id, item]))
          for (const change of changesDuringRead.values()) {
            if (change.type === 'upsert')
              reconciled.set(change.document.id, change.document)
            else reconciled.delete(change.id)
          }
          setDocuments(
            changesDuringRead.size
              ? [...reconciled.values()].sort(
                  (a, b) => b.updatedAt - a.updatedAt,
                )
              : items,
          )
          setLoaded(true)
          setError('')
        })
        .catch(() => {
          if (active) {
            setLoaded(true)
            setError(
              'Could not open local documents. Check that browser storage is available, then reload.',
            )
          }
        })
        .finally(() => {
          reading = false
          changesDuringRead.clear()
        })
    }
    const unsubscribe = storage.subscribe((change) => {
      const changes = change.type === 'batch' ? change.changes : [change]
      if (!changes.length) return
      if (reading)
        for (const item of changes)
          changesDuringRead.set(
            item.type === 'upsert' ? item.document.id : item.id,
            item,
          )
      const hasUpsert = changes.some((item) => item.type === 'upsert')
      setDocuments((items) => {
        const next = new Map(items.map((item) => [item.id, item]))
        for (const item of changes) {
          if (item.type === 'upsert') next.set(item.document.id, item.document)
          else next.delete(item.id)
        }
        const list = [...next.values()]
        return hasUpsert ? list.sort((a, b) => b.updatedAt - a.updatedAt) : list
      })
      const net = new Map<string, SingleDocumentChange>()
      for (const item of changes)
        net.set(item.type === 'upsert' ? item.document.id : item.id, item)
      const openId = activeId.current
      const activeChange = openId === undefined ? undefined : net.get(openId)
      if (
        activeChange?.type === 'delete' &&
        !deletePending.current.has(activeChange.id)
      )
        void navigate({ to: '/' })
    })
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      active = false
      unsubscribe()
      window.removeEventListener('focus', refresh)
    }
  }, [storage, navigate])

  useEffect(() => {
    if (!id || !loaded || error) return
    if (
      lookupTarget.current?.id === id &&
      lookupTarget.current.storage === storage
    )
      return
    lookupTarget.current = { id, storage }
    if (hasDocument) {
      setLookup({ id, pending: false })
      return
    }
    let active = true
    setLookup({ id, pending: true })
    void storage
      .get(id)
      .then((found) => {
        if (!active) return
        if (found)
          setDocuments((items) =>
            items.some((item) => item.id === found.id)
              ? items
              : [...items, found].sort((a, b) => b.updatedAt - a.updatedAt),
          )
        setLookup({ id, pending: false })
      })
      .catch((cause: unknown) => {
        if (!active) return
        const missing =
          typeof cause === 'object' &&
          cause !== null &&
          'status' in cause &&
          cause.status === 404
        setLookup({
          id,
          pending: false,
          error: missing
            ? undefined
            : cause instanceof Error
              ? cause.message
              : 'Could not open this document.',
        })
      })
    return () => {
      active = false
      lookupTarget.current = undefined
    }
  }, [id, loaded, error, storage, hasDocument])

  const createDocument = useCallback(
    async (
      create?: () => Promise<{ document: DocumentInfo; heading?: string }>,
    ) => {
      if (createPending.current) return
      createPending.current = true
      setCreating(true)
      try {
        const { document: created, heading } = create
          ? await create()
          : { document: await storage.create(), heading: undefined }
        setDocuments((items) => [
          created,
          ...items.filter((item) => item.id !== created.id),
        ])
        setError('')
        const hash = documentHash(created.id)
        await navigate({ to: '/', hash: heading ? hash + '~' + heading : hash })
      } catch {
        setError('Could not create the document. Please try again.')
      } finally {
        createPending.current = false
        setCreating(false)
      }
    },
    [storage, navigate],
  )

  async function renameDocumentById(documentId: string, name: string) {
    const target = documents.find((item) => item.id === documentId)
    if (!target || target.readOnly || target.drive?.readOnly) return false
    const trimmedName = normalizeDocumentName(name)
    if (trimmedName === undefined) {
      toast.error(
        name.trim()
          ? `Document names are limited to ${packageLimits.nameCharacters} characters.`
          : 'The document name cannot be blank.',
        { id: `document-rename:${documentId}` },
      )
      return false
    }
    if (trimmedName === target.name) return true
    try {
      const updated = await storage.rename(documentId, trimmedName)
      setDocuments((items) =>
        items.map((item) => (item.id === updated.id ? updated : item)),
      )
      setError('')
    } catch {
      setError('')
      toast.error('Could not save the document name. Please try again.', {
        id: `drive-rename:${documentId}`,
      })
      return false
    }
    return true
  }

  async function renameDocument(name: string) {
    if (document && !document.readOnly && !document.drive?.readOnly)
      return renameDocumentById(document.id, name)
    return false
  }

  async function deleteDocument(documentId: string) {
    deletePending.current.add(documentId)
    try {
      await storage.delete(documentId)
      setDocuments((items) => items.filter((item) => item.id !== documentId))
      setError('')
      if (documentId === id) await navigate({ to: '/' })
    } catch {
      setError('Could not delete the document. Please try again.')
    } finally {
      deletePending.current.delete(documentId)
    }
  }

  return {
    documents,
    document,
    loaded:
      loaded &&
      (Boolean(error) ||
        !id ||
        hasDocument ||
        (lookup?.id === id && !lookup.pending)),
    error:
      error ||
      (!hasDocument && lookup && lookup.id === id ? (lookup.error ?? '') : ''),
    creating,
    createDocument,
    renameDocument,
    renameDocumentById,
    deleteDocument,
  }
}
