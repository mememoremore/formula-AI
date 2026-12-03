import { requireAccountUser } from '../../../../utils/auth'
import { getDatabase } from '../../../../utils/database'
import { getObjectStore } from '../../../../utils/storage'
import { workspaceRequest } from '../../../../utils/workspace-operation'
import { readDocumentExport } from '../../../../database/document-exports'
import { docxMimeType } from '../../../../documents/formula-document'
import { MAX_DOCX_BYTES } from '../../../../resources/policy'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountUser(event)
    const expectedOwner = getHeader(event, 'x-account-id')
    if (expectedOwner && expectedOwner !== user.id)
      throw createError({ statusCode: 403, message: '账号已变化，请刷新页面。' })
    const id = getRouterParam(event, 'id') ?? ''
    const task = await readDocumentExport(getDatabase(), user.id, id)
    if (!task.downloadUrl)
      throw createError({ statusCode: 409, message: '文档还未生成成功，请稍后再试。' })
    const stored = await getDatabase().documentExportTask.findFirstOrThrow({
      where: { id, ownerId: user.id },
      include: { file: true },
    })
    const store = getObjectStore()
    const file = stored.file
    if (
      !file ||
      file.ownerId !== user.id ||
      file.kind !== 'DOCX' ||
      file.status !== 'READY' ||
      file.mimeType !== docxMimeType ||
      file.bucket !== store.bucket ||
      file.sizeBytes <= 0 ||
      file.sizeBytes > MAX_DOCX_BYTES ||
      !file.objectKey.startsWith(user.id + '/documents/exports/' + id + '/')
    )
      throw createError({ statusCode: 503, message: '下载文件暂时不可用。' })
    const body = await store.get(file.objectKey)
    if (body.length !== file.sizeBytes || body.length > MAX_DOCX_BYTES)
      throw createError({ statusCode: 503, message: '下载文件暂时不可用。' })
    // eslint-disable-next-line no-control-regex -- Strip header control characters from the stored filename.
    const filename = file.name.replace(/[\u0000-\u001f\u007f]/g, '')
    setResponseHeader(event, 'Content-Type', docxMimeType)
    setResponseHeader(
      event,
      'Content-Disposition',
      `attachment; filename="formulas.docx"; filename*=UTF-8''${encodeURIComponent(filename).replace(/'/g, '%27')}`,
    )
    setResponseHeader(event, 'Cache-Control', 'private, no-store')
    setResponseHeader(event, 'X-Content-Type-Options', 'nosniff')
    return body
  }),
)
