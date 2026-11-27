import { DocumentConversionError } from '../../../documents/formula-document'
import { requireAccountWriter } from '../../../utils/auth'
import { getDatabase } from '../../../utils/database'
import { readWorkspaceJson } from '../../../utils/request-body'
import { workspaceRequest } from '../../../utils/workspace-operation'
import { parseInput } from '../../../services/parse-input'
import { formulaImageInputSchema } from '../../../../shared/schemas/document-export'
import { formulaPng } from '../../../documents/formula-renderer'
import { reserveResource, releaseUnbound } from '../../../resources/leases'
import { MAX_DOCX_BYTES } from '../../../resources/policy'
export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event),
      db = getDatabase()
    const { formulas } = parseInput(
      formulaImageInputSchema,
      await readWorkspaceJson(event, 128 * 1024),
      '请选择最多20个有效公式。',
    )
    const lease = await reserveResource(db, {
      ownerId: user.id,
      purpose: 'FORMULA_RENDER',
      requestKey: crypto.randomUUID(),
      bytes: MAX_DOCX_BYTES,
    })
    try {
      const bytes = await formulaPng(formulas)
      if (bytes.length > MAX_DOCX_BYTES)
        throw createError({ statusCode: 413, message: '公式图片过大，请减少公式。' })
      setResponseHeader(event, 'Content-Type', 'image/png')
      setResponseHeader(event, 'Content-Disposition', 'inline')
      setResponseHeader(event, 'X-Content-Type-Options', 'nosniff')
      return bytes
    } catch (error) {
      if (error instanceof DocumentConversionError)
        throw createError({ statusCode: error.fatal ? 422 : 503, message: error.message })
      throw error
    } finally {
      await releaseUnbound(db, lease).catch(() => {})
    }
  }),
)
