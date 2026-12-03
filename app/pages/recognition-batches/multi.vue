<script setup lang="ts">
definePageMeta({ middleware: 'auth' })
await navigateTo({ path: '/recognition-batches', query: { mode: 'multi' } }, { replace: true })
</script>
