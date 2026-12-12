import { safeReturnPath } from '#shared/navigation'
import type { AccountUser } from '#shared/types/account'

export default defineNuxtRouteMiddleware(async (to) => {
  if (!to.matched.length || to.path === '/login') return
  if (to.path.startsWith('/result/')) return navigateTo('/library', { replace: true })
  if (to.query.space === 'demo') {
    const query = { ...to.query }

    delete query.space
    delete query.demoVersionId
    if (to.path.startsWith('/ai')) delete query.formulaId
    return navigateTo({ path: to.path, query, hash: to.hash }, { replace: true })
  }

  try {
    if (import.meta.server && to.meta.serializeAccountSession === false) {
      const { user } = await useRequestFetch()<{ user: AccountUser | null }>(
        '/api/account/session',
        {
          timeout: 10_000,
          retry: 0,
        },
      )

      if (user) return
    } else {
      const session = useAccountSession()

      await session.refresh()

      if (session.error.value) throw session.error.value
      if (session.data.value?.user) return
    }
  } catch {
    throw createError({
      statusCode: 503,
      message: '账号服务暂时无法连接，请稍后重试。',
      fatal: true,
    })
  }

  return navigateTo(
    { path: '/login', query: { redirect: safeReturnPath(to.fullPath) } },
    { replace: true },
  )
})
