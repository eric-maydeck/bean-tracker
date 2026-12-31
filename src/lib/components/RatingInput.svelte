<script lang="ts">
  import { isOnScale, offScaleText, sliderMarks, snapToScale, type Scale } from '#lib/rating.ts';

  let {
    scale,
    value = $bindable(''),
    name,
    label = `Your rating, ${scale.min}-${scale.max}`,
    error = $bindable(null)
  }: { scale: Scale; value?: string; name?: string; label?: string; error?: string | null } = $props();

  const id = $props.id();
  const marks = $derived(sliderMarks(scale));
  const at = (v: number) => `${((v - scale.min) / (scale.max - scale.min)) * 100}%`;
  // A maximum off the step grid (matched to BQ) is off the native steps too, so the box can't use them.
  const onGrid = $derived(isOnScale(scale.max, { ...scale, max: Infinity }));
  // What the slider shows: the typed number, or the middle while unrated.
  const current = $derived(value === '' ? snapToScale((scale.min + scale.max) / 2, scale) : Number(value));
  // A number box reports unreadable text as '', which must not pass as "unrated".
  let unreadable = $state(false);
  // The message waits until the box is left or Enter is pressed ("4.2" is on the way to "4.25"); `error` doesn't wait.
  let typing = $state(false);
  const problem = $derived(
    unreadable || (value !== '' && !isOnScale(Number(value), scale))
      ? offScaleText(scale)
      : null
  );
  const message = $derived(typing ? null : problem);
  $effect(() => {
    error = problem;
  });

  function typed(e: Event & { currentTarget: HTMLInputElement }) {
    typing = true;
    unreadable = e.currentTarget.validity.badInput;
    value = e.currentTarget.value;
  }
  function pick(el: HTMLInputElement, v: number) {
    typing = false;
    unreadable = false;
    value = el.value = String(snapToScale(v, scale));
  }
  // step="any" lets the thumb reach a maximum that is off the step grid, so arrows step by hand.
  function arrows(e: KeyboardEvent & { currentTarget: HTMLInputElement }) {
    const dir = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (!dir) return;
    e.preventDefault();
    // The first press while unrated picks the value the thumb already sits on.
    if (value === '') return pick(e.currentTarget, current);
    const steps = (current - scale.min) / scale.step;
    const next = dir > 0 ? Math.floor(steps + 1e-6) + 1 : Math.ceil(steps - 1e-6) - 1;
    pick(e.currentTarget, scale.min + next * scale.step);
  }
  // In the box only Up and Down may step: Left and Right move the caret.
  function boxKeys(e: KeyboardEvent & { currentTarget: HTMLInputElement }) {
    if (e.key === 'Enter') typing = false;
    else if (!onGrid && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) arrows(e);
  }
</script>

<div class="form-field group-field">
  <label for={id}>{label}</label>
  <div class="rating-row">
    <input {id} {name} type="number" inputmode="decimal" min={scale.min} max={scale.max} step={onGrid ? scale.step : 'any'} {value} oninput={typed} onblur={() => (typing = false)} onkeydown={boxKeys} aria-invalid={message !== null} aria-describedby={message ? `${id}-error` : undefined} />
    <div class="tick-slider rating-slider" class:unrated={value === ''}>
      <input type="range" min={scale.min} max={scale.max} step="any" aria-label="{label}, slider" aria-valuetext={value === '' ? 'Not rated' : `${value} of ${scale.max}`} value={current} oninput={(e) => pick(e.currentTarget, +e.currentTarget.value)} onclick={(e) => value === '' && pick(e.currentTarget, current)} onkeydown={arrows} />
      <div class="ticks" aria-hidden="true">
        {#each marks.small as v (v)}<span class="tick wide" style:left={at(v)}></span>{/each}
        {#each marks.few as v (v)}<span class="tick narrow" style:left={at(v)}></span>{/each}
        {#each marks.labeled as v (v)}
          <span class="tick tick-major" style:left={at(v)}><span class="tick-label">{v}</span></span>
        {/each}
      </div>
    </div>
  </div>
  {#if message}<p id="{id}-error" class="badge badge-urgent rating-error" role="alert">{message}</p>{/if}
</div>

<style>
  .rating-error {
    align-self: flex-start;
  }
  .rating-row {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
  }
  .rating-row > input {
    width: 5.5rem;
    min-height: 44px;
    font-size: 16px; /* no iOS zoom on focus */
  }
  .rating-slider {
    flex: 1;
    min-width: 0;
    container-type: inline-size;
  }
  .narrow {
    display: none;
  }
  /* A narrow slider (the coffee form's column, a phone) gets fewer notches. */
  @container (max-width: 250px) {
    .wide {
      display: none;
    }
    .narrow {
      display: block;
    }
  }
  .rating-slider input[type='range'] {
    height: 44px;
    border: 0;
  }
  .unrated input[type='range'] {
    opacity: 0.45;
  }
  .rating-slider .ticks {
    margin-top: -8px;
  }
</style>
