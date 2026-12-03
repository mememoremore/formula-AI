import { onScopeDispose } from 'vue'

export function useSelectionHold() {
  let hold:
    { pointerId: number; x: number; y: number; timer: ReturnType<typeof setTimeout> } | undefined
  let suppressClick = false

  function cancelHold() {
    if (hold) clearTimeout(hold.timer)
    hold = undefined
  }

  function startHold(event: PointerEvent, enter?: () => boolean) {
    if (!event.isPrimary || event.button !== 0) return

    cancelHold()
    suppressClick = false
    if (!enter) return
    if (event.target instanceof Element && event.target.closest('button, input')) return

    hold = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      timer: setTimeout(() => {
        hold = undefined
        suppressClick = enter()
      }, 500),
    }
  }

  function moveHold(event: PointerEvent) {
    if (hold?.pointerId !== event.pointerId) return
    if (Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > 10) cancelHold()
  }

  function preventHoldClick(event: MouseEvent) {
    if (!suppressClick || event.detail === 0) return

    suppressClick = false
    event.preventDefault()
    event.stopPropagation()
  }

  onScopeDispose(cancelHold)

  return { startHold, moveHold, cancelHold, preventHoldClick }
}
