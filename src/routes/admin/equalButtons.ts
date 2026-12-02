/**
 * Svelte action: every settings card gets `--btn-w` = the width of its widest button, so the buttons in one card's
 * right-hand column match (admin.css reads it). Phones keep their own layout. Re-measures on text changes, resize and font load.
 * ponytail: measured in JS because rows are separate flex boxes; a subgrid would match the widest row, not the widest button.
 */
export function equalButtons(node: HTMLElement) {
  const run = () => {
    const wide = matchMedia('(min-width: 601px)').matches;
    for (const card of node.querySelectorAll<HTMLElement>('.setting-card')) {
      card.style.setProperty('--btn-w', '0px');
      const buttons = [...card.querySelectorAll<HTMLElement>('.control .button')];
      card.style.setProperty('--btn-w', wide && buttons.length > 1 ? `${Math.ceil(Math.max(...buttons.map((b) => b.getBoundingClientRect().width)))}px` : '0px');
    }
  };
  let queued = 0;
  const later = () => { cancelAnimationFrame(queued); queued = requestAnimationFrame(run); };
  const mo = new MutationObserver(later);
  mo.observe(node, { childList: true, subtree: true, characterData: true });
  addEventListener('resize', later);
  void document.fonts.ready.then(later);
  run();
  return { destroy() { mo.disconnect(); removeEventListener('resize', later); cancelAnimationFrame(queued); } };
}
