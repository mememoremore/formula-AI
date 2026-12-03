<script setup lang="ts">
import { workspaceFeedback } from '~/utils/workspace-feedback'

const props = defineProps<{ id: string; ownerId: string; title: string }>()
const emit = defineEmits<{ updated: [] }>()
const open = ref(false),
  name = ref(''),
  feedback = ref(''),
  busy = ref(false)
const fetcher = useAccountFetch()

function beginNaming() {
  name.value = props.title || '对话'
  open.value = true
}

async function save() {
  if (busy.value) return
  busy.value = true
  feedback.value = ''
  try {
    await fetcher('/api/account/conversations/' + props.id, {
      method: 'PATCH',
      headers: { 'x-account-id': props.ownerId },
      body: { title: name.value, expectedTitle: props.title },
      retry: 0,
    })
    clearNuxtData('account-conversations-' + props.ownerId)
    open.value = false
    emit('updated')
  } catch (error) {
    feedback.value = workspaceFeedback(error, '名称保存失败。')
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <button class="icon-button" type="button" aria-label="命名对话" @click.prevent.stop="beginNaming">
    <AppIcon name="pencil" :size="17" />
  </button>
  <AppModal :open="open" title="命名对话" @close="!busy && (open = false)">
    <form class="stack" @submit.prevent.stop="save" @click.stop>
      <label>
        <span class="sr-only">对话名称</span>
        <input v-model="name" class="input" maxlength="100" required />
      </label>
      <p v-if="feedback" role="alert">{{ feedback }}</p>
      <button class="button button-primary" :disabled="busy">保存</button>
    </form>
  </AppModal>
</template>
<style scoped>
label {
  display: grid;
  gap: 10px;
}
</style>
