<script lang="ts">
  import { enhance } from '$app/forms';
  import SettingRow from '#lib/components/SettingRow.svelte';
  import { showToast } from '#lib/toast.svelte.ts';
  import { refreshTracked } from '#lib/urlState.ts';
  import { DATE_FORMAT_LABEL, type DateFormat } from '#lib/localDate.ts';

  // One select setting row: saves on change, toasts with Undo (the previous value posted back), and a bad value shows its
  // error under the row. `value` is what is saved; the select follows it after each save.
  let { name, label, help, value, options }: {
    name: 'brewingZone' | 'displayZone' | 'dateFormat' | 'defaultCaffeine'; label: string; help: string; value: string; options: readonly (readonly [string, string])[];
  } = $props();
  const shown = (v: string) =>
    name === 'dateFormat' ? DATE_FORMAT_LABEL[v as DateFormat] : v === 'browser' ? 'Browser time' : name === 'defaultCaffeine' ? v[0].toUpperCase() + v.slice(1) : v;
  const action = $derived(`set${name[0].toUpperCase()}${name.slice(1)}`);
  let error = $state<string | null>(null);
  const save: import('$app/forms').SubmitFunction = ({ formData }) => {
    const before = value;
    const v = String(formData.get('value') ?? '');
    return async ({ result, update }) => {
      if (result.type === 'failure') {
        error = `Could not save ${label.toLowerCase()}.`;
        (document.getElementById(`set-${name}`) as HTMLSelectElement).value = before; // back to what is saved
        return;
      }
      error = null;
      await update({ reset: false, navigate: false });
      if (result.type !== 'success') return;
      showToast(`${label} set to ${shown(v)}.`, {
        undo: async () => {
          const body = new FormData();
          body.set('value', before);
          const res = await fetch(`?/${action}`, { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } });
          const out = (await res.json().catch(() => null)) as { type?: string } | null;
          if (out?.type !== 'success') throw new Error('Could not undo that.');
          await refreshTracked();
        }
      });
    };
  };
</script>

<form method="POST" action="?/{action}" use:enhance={save}>
  <SettingRow {label} {help} for="set-{name}">
    <select class="ctl-select" id="set-{name}" name="value" {value} onchange={(e) => e.currentTarget.form?.requestSubmit()}>
      {#each options as [v, text] (v)}<option value={v}>{text}</option>{/each}
    </select>
  </SettingRow>
  {#if error}<p class="badge badge-urgent err" role="alert">{error}</p>{/if}
</form>

<style>
  p.err { white-space: normal; max-width: 100%; border-radius: var(--radius); padding: 0.3rem 0.8rem; margin: 0 var(--space-4) var(--space-3); }
</style>
