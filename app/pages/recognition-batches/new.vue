<script setup lang="ts">
definePageMeta({ middleware: 'auth' })
await navigateTo({ path: '/recognition-batches' }, { replace: true })
</script>
