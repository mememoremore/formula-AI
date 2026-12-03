import { ref, watch, onMounted, onScopeDispose, type Ref } from 'vue'
import type { ImportedDocument } from '#shared/schemas/document-export'
import { useAccountFetch } from './useAccountFetch'
import { workspaceFeedback } from '~/utils/workspace-feedback'
import {
  readDocumentImportReceipt,
  storeDocumentImportReceipt,
  clearDocumentImportReceipt,
  documentFileHash,
  type DocumentImportReceipt,
} from '~/utils/document-import-receipt'

/** Persist only the uncertain upload identity; binary content must be explicitly reselected. */
export function useDocumentImport(owner: Ref<string | undefined>) {
  const fetcher = useAccountFetch()
  const file = ref<File>()
  const imported = ref<ImportedDocument>()
  const key = ref<string>()
  const busy = ref(false)
  const pending = ref(false)
  const feedback = ref('')
  const recoveryBlocked = ref(false)
  let originalReceipt: DocumentImportReceipt | undefined
  let active: AbortController | undefined
  let generation = 0

  function clear() {
    generation++
    active?.abort()
    file.value = undefined
    imported.value = undefined
    key.value = undefined
    originalReceipt = undefined
    pending.value = false
    busy.value = false
    recoveryBlocked.value = false
    feedback.value = ''
  }

  function recover() {
    if (!owner.value) return
    try {
      originalReceipt = readDocumentImportReceipt(owner.value)
      if (originalReceipt) {
        key.value = originalReceipt.key
        pending.value = true
        feedback.value = '上次上传回执未确认。请重新选择原DOCX，核对内容后确认原上传。'
      }
    } catch {
      recoveryBlocked.value = true
      pending.value = true
      feedback.value = '上传回执无法读取，暂不创建新上传。请先核对原上传。'
    }
  }

  watch(
    owner,
    () => {
      clear()
      if (import.meta.client) recover()
    },
    { flush: 'sync' },
  )
  onMounted(recover)
  onScopeDispose(() => {
    generation++
    active?.abort()
  })

  async function choose(value: File | undefined) {
    if (busy.value || recoveryBlocked.value || (pending.value && file.value) || !value) return
    if (!/\.docx$/i.test(value.name) || !value.size || value.size > 5 * 1024 * 1024) {
      feedback.value = '请选择不超过5MiB的DOCX文件。'
      return
    }

    const current = generation

    if (originalReceipt && pending.value) {
      busy.value = true
      try {
        const hash = await documentFileHash(value)

        if (current !== generation) return
        if (
          value.name !== originalReceipt.name ||
          value.size !== originalReceipt.size ||
          hash !== originalReceipt.hash
        ) {
          feedback.value = '所选文件不是原上传文档，请重新选择原文件。'
          return
        }
        file.value = value
        feedback.value = '已核对原文件，可以确认原上传。'
      } catch {
        if (current === generation) feedback.value = '无法核对文件内容，暂不上传。'
      } finally {
        if (current === generation) busy.value = false
      }
      return
    }
    clear()
    file.value = value
    key.value = crypto.randomUUID()
  }

  async function upload() {
    if (!file.value || !key.value || !owner.value || busy.value || recoveryBlocked.value) return

    const account = owner.value
    const current = ++generation
    const original = file.value
    const uploadKey = key.value

    active = new AbortController()
    busy.value = true
    feedback.value = ''

    let dispatched = false

    try {
      const hash = await documentFileHash(original)

      if (current !== generation || account !== owner.value) return
      originalReceipt = {
        owner: account,
        key: uploadKey,
        name: original.name,
        size: original.size,
        hash,
      }
      storeDocumentImportReceipt(originalReceipt)
      pending.value = true
      dispatched = true

      const value = await fetcher<ImportedDocument>('/api/account/document-exports/import', {
        method: 'POST',
        body: original,
        headers: {
          'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'x-account-id': account,
          'x-upload-key': uploadKey,
          'x-file-name': encodeURIComponent(original.name),
        },
        signal: active.signal,
        retry: 0,
        timeout: 30000,
      })

      if (current !== generation || owner.value !== account) return
      imported.value = value
      pending.value = false
      try {
        clearDocumentImportReceipt(account)
      } catch {
        feedback.value = '原文档已上传，但本机回执未清理；再次确认仍会返回同一文件。'
      }
    } catch (error) {
      if (current !== generation) return

      const status = (error as { statusCode?: number }).statusCode

      if (!dispatched) {
        feedback.value = '无法保存上传回执，暂未上传。请检查浏览器存储和文件读取权限。'
        return
      }
      if (status && status >= 400 && status < 500 && status !== 409) {
        pending.value = false
        try {
          clearDocumentImportReceipt(account)
        } catch {}
      }
      feedback.value = workspaceFeedback(
        error,
        pending.value
          ? '上传回执未知，请确认原上传。原文件和请求键保持不变。'
          : '上传未被接受，请检查文档后重试。',
      )
    } finally {
      if (current === generation) busy.value = false
    }
  }

  return { file, imported, key, busy, pending, feedback, recoveryBlocked, choose, upload, clear }
}
