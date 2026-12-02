<script lang="ts">
  import SettingCard from '#lib/components/SettingCard.svelte';
  import { DATE_FORMAT_LABEL, type DateFormat } from '#lib/localDate.ts';
  import SettingSelect from '../SettingSelect.svelte';
  let { data } = $props();
  const FORMAT_OPTIONS = (Object.keys(DATE_FORMAT_LABEL) as DateFormat[]).map((k) => [k, DATE_FORMAT_LABEL[k]] as const);
  const zones = $derived(data.zones.map((z) => [z.value, z.label] as const));
</script>

<svelte:head>
  <title>Bean Tracker - Time and dates</title>
</svelte:head>

<h1>Time and dates</h1>
<p class="lead">Which clock your days follow, and how times are written.</p>

<SettingCard title="Time zones" id="time">
  <SettingSelect name="brewingZone" label="Brewing timezone" help="Where day and hour lines are drawn in your stats" value={data.settings.brewingZone} options={zones} />
  <SettingSelect name="displayZone" label="Display timezone" help="How update and upload times are shown" value={data.settings.displayZone} options={[['browser', 'Browser time'], ...zones]} />
</SettingCard>
<SettingCard title="Dates" id="dates">
  <SettingSelect name="dateFormat" label="Date format" help="How dates and times are written" value={data.settings.dateFormat} options={FORMAT_OPTIONS} />
</SettingCard>
