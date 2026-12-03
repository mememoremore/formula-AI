import { requireAccountWriter } from '../../../utils/auth'
import { getDatabase } from '../../../utils/database'
import { getObjectStore } from '../../../utils/storage'
import { readLimitedBody } from '../../../utils/request-body'
import { workspaceRequest } from '../../../utils/workspace-operation'
import { beginDocumentImport, importDocument } from '../../../services/document-import'
import { releaseUnbound } from '../../../resources/leases'
import { resourceIdPattern } from '../../../../shared/resource-id'
import { MAX_DOCX_BYTES } from '../../../resources/policy'
import { docxMimeType } from '../../../documents/formula-document'
export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event),
      db = getDatabase()
    const key = getHeader(event, 'x-upload-key') ?? ''
    if (!resourceIdPattern.test(key))
      throw createError({ statusCode: 400, message: '上传编号无效。' })
    if (getHeader(event, 'content-type')?.split(';')[0] !== docxMimeType)
      throw createError({ statusCode: 415, message: '请选择DOCX文档。' })
    let name: string
    try {
      name = decodeURIComponent(getHeader(event, 'x-file-name') ?? '')
    } catch {
      throw createError({ statusCode: 400, message: '文件名称编码无效。' })
    }
    const lease = await beginDocumentImport(
      db,
      user.id,
      key,
      Number(getHeader(event, 'content-length')),
    )
    try {
      return await importDocument(
        db,
        getObjectStore(),
        { ownerId: user.id, key, name, data: await readLimitedBody(event, MAX_DOCX_BYTES) },
        lease,
      )
    } finally {
      await releaseUnbound(db, lease).catch(() => {})
    }
  }),
)
