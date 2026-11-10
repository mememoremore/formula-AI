import { accountReadKeys } from '../utils/account-cache'
import { emptyHomeRecent, loadHomeRecent } from '~/utils/home-overview'

/** Home owns its Nuxt snapshot; formula writes notify it through the cache bridge. */
export function useHomeOverview(session: ReturnType<typeof useAccountSession>) {
  const requestFetch = useAccountFetch()
  const ownerId = computed(() =>
    !session.error.value ? (session.data.value?.user?.id ?? null) : null,
  )
  const request = useAsyncData(
    accountReadKeys.home,
    (_app, { signal }) =>
      ownerId.value
        ? loadHomeRecent(ownerId.value, requestFetch, signal)
        : Promise.resolve(emptyHomeRecent()),
    { watch: [ownerId], lazy: true },
  )

  const recent = computed(() =>
    ownerId.value && request.data.value?.ownerId === ownerId.value
      ? request.data.value
      : emptyHomeRecent(),
  )
  const loading = computed(
    () =>
      session.status.value === 'pending' || (!!ownerId.value && request.status.value === 'pending'),
  )

  return {
    session,
    request,
    recent,
    loading,
    uploadTo: '/upload',
    cameraTo: '/upload?source=camera',
    libraryTo: '/library',
    retrySession: () => session.refresh(),
    retryRecent: () => request.refresh(),
  }
}
