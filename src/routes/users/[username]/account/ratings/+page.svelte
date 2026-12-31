<script lang="ts">
  import { enhance } from '$app/forms';
  import SettingCard from '#lib/components/SettingCard.svelte';
  import SettingRow from '#lib/components/SettingRow.svelte';
  import Switch from '#lib/components/Switch.svelte';
  import { showToast } from '#lib/toast.svelte.ts';
  import { BQ_STEPS, customScaleError, SCALE_PRESETS, siteRatingText, type Scale } from '#lib/rating.ts';
  import type { PageData } from './$types';
  let { data, form } = $props();

  const KINDS = ['bean', 'brew'] as const;
  const SOURCE = { export: 'Read from your export.', ratings: 'Worked out from your ratings.', you: 'Set by you.', unread: 'Not read yet: your next import reads it.' };
  const OFF = 'Turn on site ratings to change this.';

  // What the form holds for what is saved. Numbers are kept as typed; null is "not picked".
  function init(d: PageData) {
    const s = d.settings;
    const fallback: Scale = d.hasBq ? { min: 0, ...d.bq.bean.inUse } : SCALE_PRESETS['10'];
    const custom = s.custom ?? (s.scale && s.scale !== 'bq' && s.scale !== 'custom' ? SCALE_PRESETS[s.scale] : fallback);
    const own = (k: 'bean' | 'brew') => ({ max: String(d.bq[k].inUse.max), step: String(d.bq[k].inUse.step), useBq: false });
    return {
      siteOn: s.siteOn, scale: s.scale, min: String(custom.min), max: String(custom.max), step: String(custom.step),
      zeroIsScore: s.zeroIsScore, showOnPages: s.showOnPages, commentsPublic: s.commentsPublic, wins: s.wins, shownOn: s.shownOn,
      sendRating: s.sendRating, sendComment: s.sendComment, sendZero: s.sendZero,
      bean: own('bean'), brew: own('brew')
    };
  }
  let v = $state(init(data));

  const num = (t: string) => (t.trim() ? Number(t) : NaN);
  const typed = (x: { min: string; max: string; step: string }): Scale => ({ min: num(x.min), max: num(x.max), step: num(x.step) });

  // The fields the form posts. A BQ scale is posted only when changed.
  function fields(x: ReturnType<typeof init>): [string, string][] {
    // With site ratings off a broken custom scale can't be fixed, so the saved scale is posted instead.
    const keep = !x.siteOn && x.scale === 'custom' && !!customScaleError(typed(x));
    const { scale: was, custom } = data.settings;
    const scale = keep ? (was === 'custom' && !custom ? null : was) : x.scale;
    const c = keep ? custom : x;
    return [
      ['siteOn', String(x.siteOn)], ['scale', scale ?? ''],
      ...(scale === 'custom' ? [['min', String(c!.min)], ['max', String(c!.max)], ['step', String(c!.step)]] as [string, string][] : []),
      ['zero', x.zeroIsScore ? 'score' : 'unrated'], ['showOnPages', String(x.showOnPages ?? '')],
      ['comments', x.commentsPublic ? 'public' : 'private'], ['wins', x.wins], ['shownOn', x.shownOn],
      ['sendRating', x.sendRating], ['sendComment', x.sendComment], ['sendZero', x.sendZero],
      ...KINDS.flatMap((k): [string, string][] => {
        const { max, step, useBq } = x[k];
        const { inUse } = data.bq[k];
        if (useBq) return [[`${k}Scale`, 'bq']];
        return max === String(inUse.max) && step === String(inUse.step) ? [] : [[`${k}Scale`, 'set'], [`${k}Max`, max], [`${k}Step`, step]];
      })
    ];
  }
  const dirty = $derived(JSON.stringify(fields(v)) !== JSON.stringify(fields(init(data))));

  const picked = $derived(v.scale === null || (v.scale === 'bq' && !data.hasBq) ? (data.hasBq ? 'bq' : '10') : v.scale);
  const bqShown = (k: 'bean' | 'brew') => (v[k].useBq ? data.bqOwn[k]! : { max: num(v[k].max), step: num(v[k].step) });
  const site = $derived<Scale>(
    picked === 'bq' ? { min: 0, ...bqShown('bean') }
    : picked === 'custom' ? typed(v)
    : SCALE_PRESETS[picked]
  );
  const customError = $derived(picked === 'custom' ? customScaleError(site) : null);
  // A stored 8.5 out of 10, on the scale picked here; no line while the scale is invalid.
  const example = $derived(!customError && site.max > 0 && site.step > 0 ? `A coffee rated 8.5 out of 10 shows as ${siteRatingText(8.5, site)}` : '');
  const anyAside = $derived(KINDS.some((k) => data.bq[k].suggestFive || data.bq[k].source === 'you'));
  const showOnPages = $derived(v.showOnPages ?? v.siteOn);
  // Why "A rating of 0" is disabled, or null.
  const zeroOff = $derived(
    !v.siteOn ? OFF
    : v.sendRating === 'off' ? 'Only when ratings are sent to BQ.'
    : !(v.zeroIsScore && site.min === 0) ? 'Only when 0 is a real score.'
    : null
  );
  // Without BQ data a comment only shows with site ratings on.
  const commentsOff = $derived(!v.siteOn && !data.hasBq);

  const save: import('$app/forms').SubmitFunction = () => async ({ result, update }) => {
    await update({ navigate: false, reset: false });
    if (result.type !== 'success') return;
    v = init(data);
    showToast('Ratings saved.');
  };
</script>

<svelte:head>
  <title>Bean Tracker - Ratings</title>
</svelte:head>

<h1>Ratings</h1>
<p class="lead">Rate your coffees, and choose how ratings are shown.</p>

<form method="POST" use:enhance={save}>
  {#each fields(v) as [name, value] (name)}<input type="hidden" {name} {value} />{/each}

  <SettingCard title="Coffee ratings" id="coffee-ratings">
    <SettingRow label="Rate coffees on the site" help="Give each coffee a rating and a comment.">
      <Switch name="sw-site" bind:checked={v.siteOn} label="Rate coffees on the site" />
    </SettingRow>
    <SettingRow label="Rating scale" help={v.siteOn ? example : OFF} for="rating-scale" child disabled={!v.siteOn}>
      <select class="ctl-select" id="rating-scale" disabled={!v.siteOn} value={picked} onchange={(e) => (v.scale = e.currentTarget.value as typeof v.scale)}>
        {#if data.hasBq}<option value="bq">Match BQ</option>{/if}
        <option value="10">1-10</option>
        <option value="5">1-5</option>
        <option value="100">1-100</option>
        <option value="custom">Custom</option>
      </select>
    </SettingRow>
    {#if picked === 'custom'}
      <SettingRow label="Custom scale" help="The lowest and highest rating, and the step between ratings." child stack disabled={!v.siteOn}>
        <div class="nums">
          <label>Minimum<input type="number" step="any" inputmode="decimal" value={v.min} oninput={(e) => (v.min = e.currentTarget.value)} disabled={!v.siteOn} /></label>
          <label>Maximum<input type="number" step="any" inputmode="decimal" value={v.max} oninput={(e) => (v.max = e.currentTarget.value)} disabled={!v.siteOn} /></label>
          <label>Step<input type="number" step="any" inputmode="decimal" value={v.step} oninput={(e) => (v.step = e.currentTarget.value)} disabled={!v.siteOn} /></label>
        </div>
      </SettingRow>
      {#if customError && v.siteOn}<p class="badge badge-urgent err under" role="alert">{customError}</p>{/if}
    {/if}
    <SettingRow label="What 0 means" for="rating-zero" child stack disabled={!v.siteOn || site.min !== 0}
      help={!v.siteOn ? OFF : site.min !== 0 ? 'Only for a scale that starts at 0.' : 'What a rating of 0 is saved as.'}>
      <select class="ctl-select" id="rating-zero" disabled={!v.siteOn || site.min !== 0} value={v.zeroIsScore ? 'score' : 'unrated'} onchange={(e) => (v.zeroIsScore = e.currentTarget.value === 'score')}>
        <option value="unrated">No rating, like BQ</option>
        <option value="score">A real score of 0</option>
      </select>
    </SettingRow>
    <SettingRow label="Show coffee ratings on coffee pages" help="The rating and the comment on each coffee's page. Stats still shows ratings when this is off.">
      <Switch name="sw-pages" bind:checked={() => showOnPages, (x) => (v.showOnPages = data.settings.showOnPages === null && x === v.siteOn ? null : x)} label="Show coffee ratings on coffee pages" />
    </SettingRow>
    <SettingRow label="Comments are" help={commentsOff ? OFF : `Who can read a coffee's comment${data.hasBq ? ', including your BQ notes on it' : ''}.`} for="rating-comments" stack disabled={commentsOff}>
      <select class="ctl-select" id="rating-comments" disabled={commentsOff} value={v.commentsPublic ? 'public' : 'private'} onchange={(e) => (v.commentsPublic = e.currentTarget.value === 'public')}>
        <option value="private">Private</option>
        <option value="public">Public with your Coffees section</option>
      </select>
    </SettingRow>
  </SettingCard>

  {#if data.hasBq}
    <SettingCard title="With Bean Conqueror" id="with-bq">
      <SettingRow label="When a coffee has both" help={v.siteOn ? 'Which rating Stats counts, and which comment a coffee shows.' : OFF} for="rating-wins" stack disabled={!v.siteOn}>
        <select class="ctl-select pick" id="rating-wins" bind:value={v.wins} disabled={!v.siteOn}>
          <option value="site">Use the site's</option>
          <option value="bq">Use BQ's</option>
        </select>
      </SettingRow>
      <SettingRow label="Ratings are shown on" help={v.siteOn ? 'You always enter a rating on your own scale.' : OFF} for="rating-shown" stack disabled={!v.siteOn}>
        <select class="ctl-select pick" id="rating-shown" bind:value={v.shownOn} disabled={!v.siteOn}>
          <option value="bq">BQ's scale</option>
          <option value="site">Your scale</option>
          <option value="own">Each on its own scale</option>
        </select>
      </SettingRow>
      <SettingRow label="Send ratings to BQ" help={v.siteOn ? 'Export to BQ writes your rating to the bean.' : OFF} for="rating-send" stack disabled={!v.siteOn}>
        <select class="ctl-select pick" id="rating-send" bind:value={v.sendRating} disabled={!v.siteOn}>
          <option value="off">Don't send</option>
          <option value="blank">Only when BQ has none</option>
          <option value="always">Always, replacing BQ's</option>
        </select>
      </SettingRow>
      <SettingRow label="A rating of 0" help={zeroOff ?? 'BQ reads 0 as no rating.'} for="rating-send-zero" child stack disabled={!!zeroOff}>
        <select class="ctl-select pick" id="rating-send-zero" bind:value={v.sendZero} disabled={!!zeroOff}>
          <option value="skip">Don't send it</option>
          <option value="lowest">Send BQ's lowest rating</option>
          <option value="note">Only add a note</option>
          <option value="both">Send BQ's lowest rating and add a note</option>
        </select>
      </SettingRow>
      <SettingRow label="Send comments to BQ" help={v.siteOn ? "Export to BQ writes your comment to the bean's notes." : OFF} for="rating-send-comment" stack disabled={!v.siteOn}>
        <select class="ctl-select pick" id="rating-send-comment" bind:value={v.sendComment} disabled={!v.siteOn}>
          <option value="off">Don't send</option>
          <option value="append">Add below BQ's notes</option>
          <option value="replace">Replace BQ's notes</option>
        </select>
      </SettingRow>
      {#each KINDS as k (k)}
        {@const bq = data.bq[k]}
        {@const unread = bq.source === 'unread'}
        {@const locked = unread || v[k].useBq}
        {@const step = v[k].useBq ? String(data.bqOwn[k]!.step) : v[k].step}
        <div data-scale={k}>
          <SettingRow label="BQ {k} scale" stack
            help={v[k].useBq ? "BQ's own, once you save." : `${SOURCE[bq.source]}${bq.suggestFive ? ' Your ratings never go above 5.' : ''}`}>
            <div class="nums">
              <label>Maximum<input type="number" step="1" inputmode="numeric" aria-label="BQ {k} maximum" disabled={locked}
                value={v[k].useBq ? String(data.bqOwn[k]!.max) : v[k].max} oninput={(e) => (v[k].max = e.currentTarget.value)} /></label>
              <label>Step<select class="ctl-select" aria-label="BQ {k} step" disabled={locked} value={step} onchange={(e) => (v[k].step = e.currentTarget.value)}>
                {#each [...new Set([...BQ_STEPS.map(String), step])] as s (s)}<option value={s}>{s}</option>{/each}
              </select></label>
              {#if anyAside}
                <span class="aside">
                  {#if bq.suggestFive}
                    <button type="button" class="button button-secondary" onclick={() => (v[k].max = '5')}>Is your scale 5?</button>
                  {/if}
                  {#if bq.source === 'you'}
                    <button type="button" class="toggle-chip" aria-pressed={v[k].useBq} onclick={() => (v[k].useBq = !v[k].useBq)}>Use BQ's</button>
                  {/if}
                </span>
              {/if}
            </div>
          </SettingRow>
          {#each data.aboveMax[k] as line (line)}<p class="above">{line}</p>{/each}
        </div>
      {/each}
    </SettingCard>
  {/if}

  {#if form && 'ratingsError' in form && form.ratingsError}<p class="badge badge-urgent err" role="alert">{form.ratingsError}</p>{/if}
  <div class="form-actions"><button class="button button-solid button-success" type="submit" disabled={!dirty || (!!customError && v.siteOn)}>Save</button></div>
</form>

<style>
  /* The BQ card: a picker is as wide as a scale's two boxes together. */
  form { container-type: inline-size; --box: 8.75rem; } /* two fit "Send BQ's lowest rating and add a note" */
  [data-scale] .nums :is(input, select) { width: var(--box); }
  .pick { width: calc(2 * var(--box) + var(--space-2)); }
  .nums { --h: 2.25rem; display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: flex-end; gap: var(--space-2); }
  .nums label { display: flex; flex-direction: column; font-size: 0.8rem; color: var(--color-text-muted); }
  .nums input { box-sizing: border-box; width: 5rem; height: var(--h); }
  .nums select { height: var(--h); min-width: 5rem; }
  .nums button { height: var(--h); margin: 0; padding-block: 0; }
  .nums .toggle-chip { font: inherit; font-size: 0.85rem; }
  /* One width for either button, held empty too, so the fields line up across the two rows. */
  .aside, .aside button { width: 8.5rem; }
  .aside { order: -1; } /* the boxes stay at the row's edge, under the pickers */
  .nums .toggle-chip:not([aria-pressed='true']) { color: var(--color-text); }
  .above { margin: 0; padding: 0 var(--space-4) var(--space-3); color: var(--chip-text); }
  p.err { white-space: normal; max-width: 100%; border-radius: var(--radius); padding: 0.3rem 0.8rem; margin: 0 var(--space-4) var(--space-3); }
  p.err.under { margin-left: calc(var(--space-4) + var(--space-6)); } /* under its indented row */
  form > p.err { margin-inline: 0; }
  @media (max-width: 640px) {
    /* Larger text there; on a narrow phone, two boxes are the row. */
    form { --box: min(10rem, calc(50cqw - var(--space-4) - var(--space-1) - 1px)); }
    .nums { --h: 44px; }
  }
  /* Too narrow to sit beside the text: every control takes its own line, a child row's from the same edge. */
  @container (max-width: 48rem) {
    form :global(#with-bq .setting-row) { flex-wrap: wrap; }
    form :global(#with-bq .text) { flex-basis: 100%; }
    form :global(#with-bq .control) { max-width: 100%; justify-content: flex-start; }
    form :global(#with-bq .child .control) { margin-left: calc(-1 * var(--space-6)); width: calc(100% + var(--space-6)); max-width: none; }
    .nums { justify-content: flex-start; }
    .aside { width: auto; order: 0; }
  }
  @container (max-width: 22.25rem) {
    .pick { font-size: 14px; } /* else the longest option is cut off here */
  }
</style>
