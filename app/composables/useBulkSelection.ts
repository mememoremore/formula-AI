import { computed, ref, toValue, watch, type MaybeRefOrGetter } from 'vue'

/** Selection belongs to a visible account/filter context; pagination never selects new rows. */
export function useBulkSelection<T extends { id: string }>(
  items: MaybeRefOrGetter<readonly T[]>,
  context: MaybeRefOrGetter<string>,
  locked: MaybeRefOrGetter<boolean> = false,
) {
  const selected = ref<string[]>([])
  const selectedItems = computed(() => {
    const ids = new Set(selected.value)

    return toValue(items).filter((item) => ids.has(item.id))
  })

  function clear() {
    selected.value = []
  }

  watch(() => toValue(context), clear, { flush: 'sync' })
  watch(
    () => toValue(items).map((item) => item.id),
    (ids) => {
      const visible = new Set(ids)

      selected.value = selected.value.filter((id) => visible.has(id))
    },
    { flush: 'sync' },
  )

  function toggle(id: string) {
    if (toValue(locked) || !toValue(items).some((item) => item.id === id)) return
    if (selected.value.includes(id)) selected.value = selected.value.filter((value) => value !== id)
    else if (selected.value.length < 100) selected.value = [...selected.value, id]
  }

  function selectAll() {
    if (!toValue(locked))
      selected.value = toValue(items)
        .slice(0, 100)
        .map((item) => item.id)
  }

  return { selected, selectedItems, clear, toggle, selectAll }
}
