<script lang="ts">
  let { data } = $props();
</script>

<!-- Our own repo files, rendered by renderGuide: trusted. -->
<!-- eslint-disable-next-line svelte/no-at-html-tags -->
{@html data.html}
