import { onMounted, onScopeDispose, type Ref } from 'vue'

/** 两类公式编辑共用确认规则；仅编辑器打开时保护，成功缓存的本机草稿允许直接离开。 */
export function useFormulaDraftGuard(
  open: Ref<boolean>,
  dirty: Ref<boolean>,
  saving: Ref<boolean>,
  persisted?: Ref<boolean>,
) {
  function canLeave() {
    if (!open.value) return true
    if (saving.value) return false
    return (
      !dirty.value || persisted?.value === true || window.confirm('公式修改尚未保存，确定放弃吗？')
    )
  }

  onBeforeRouteLeave(canLeave)
  onBeforeRouteUpdate(canLeave)

  function beforeUnload(event: BeforeUnloadEvent) {
    if (!open.value || (!saving.value && (!dirty.value || persisted?.value === true))) return
    event.preventDefault()
    event.returnValue = ''
  }

  onMounted(() => window.addEventListener('beforeunload', beforeUnload))
  onScopeDispose(() => {
    if (typeof window !== 'undefined') window.removeEventListener('beforeunload', beforeUnload)
  })
  return { canLeave }
}
