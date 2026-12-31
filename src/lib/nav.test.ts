import { describe, expect, it } from 'vitest';
import { ACCOUNT_PAGES, accountPagesFor, MAIN_ROWS, rowsFor, PHONE_BAR, isCurrent, panelFor, pendingStatsTab, statsGroups, statsTabOf, statsViewHref, icon } from './nav';

describe('nav model', () => {
  it('statsTabOf reads the view case-insensitively; none or unknown is Overview', () => {
    expect(statsTabOf(new URL('http://x/stats?tab=Records'))).toBe('records');
    expect(statsTabOf(new URL('http://x/stats'))).toBe('overview');
    expect(statsTabOf(new URL('http://x/stats?tab=nope'))).toBe('overview');
  });
  it('pendingStatsTab is the view being navigated to, only on /stats', () => {
    expect(pendingStatsTab(new URL('http://x/stats?tab=gear'))).toBe('gear');
    expect(pendingStatsTab(new URL('http://x/coffees?tab=gear'))).toBeNull();
    expect(pendingStatsTab(null)).toBeNull();
  });
  it('panelFor opens the stats panel only on /stats', () => {
    expect(panelFor('/stats')).toBe('stats');
    expect(panelFor('/coffees')).toBe('main');
    expect(panelFor('/statsx')).toBe('main');
    expect(panelFor('/help')).toBe('help');
    expect(panelFor('/help/stats')).toBe('help');
    expect(panelFor('/helpful')).toBe('main');
    expect(panelFor('/account')).toBe('account');
    expect(panelFor('/account/privacy')).toBe('account');
    expect(panelFor('/account/security/totp')).toBe('account');
    expect(panelFor('/accounts')).toBe('main');
  });
  it('ACCOUNT_PAGES lists the eight subpages once', () => {
    expect(ACCOUNT_PAGES.map((p) => p.slug)).toEqual(['profile', 'privacy', 'security', 'time', 'brewing', 'ratings', 'bean-conqueror', 'data']);
  });
  it('accountPagesFor hides Security only while viewing as someone', () => {
    expect(accountPagesFor(false)).toEqual(ACCOUNT_PAGES);
    expect(accountPagesFor(true).map((p) => p.slug)).toEqual(['profile', 'privacy', 'time', 'brewing', 'ratings', 'bean-conqueror', 'data']);
  });
  it('isCurrent counts a recipe page as Recipes', () => {
    expect(isCurrent('/recipes', '/recipes/v60-hoffmann')).toBe(true);
    expect(isCurrent('/stats', '/coffees')).toBe(false);
  });
  it('statsViewHref swaps the remembered tab', () => {
    expect(statsViewHref('habits', 'tab=gear&range=1w')).toBe('/stats?tab=habits&range=1w');
    expect(statsViewHref('habits', null)).toBe('/stats?tab=habits');
    expect(statsViewHref('overview', null)).toBe('/stats?tab=overview');
    expect(statsViewHref('overview', 'tab=gear')).toBe('/stats?tab=overview');
    const r = statsViewHref('overview', 'range=1w');
    expect(r).toContain('range=1w');
    expect(r).not.toContain('tab=gear');
  });
  it('statsGroups drops Pours for a person with no pour-over or immersion brews', () => {
    expect(statsGroups(false).flatMap((g) => g.tabs)).toContain('pours');
    expect(statsGroups(false, false, false).find((g) => g.label === 'Lab')!.tabs).toEqual(['sweetspots', 'brewing', 'water', 'gear']);
    expect(statsGroups(false, true, false).flatMap((g) => g.tabs)).not.toContain('spend');
  });
  it('statsGroups shows Recaps only when asked', () => {
    expect(statsGroups(false).some((g) => g.label === 'Recaps')).toBe(false);
    expect(statsGroups(true).at(-1)?.label).toBe('Recaps');
  });
  it('statsGroups drops the Spend tab while stats costs are hidden', () => {
    expect(statsGroups(false).flatMap((g) => g.tabs)).toContain('spend');
    expect(statsGroups(false, true).flatMap((g) => g.tabs)).not.toContain('spend');
    expect(statsGroups(false, true).find((g) => g.label === 'Habits')!.tabs).toEqual(['habits', 'consumption']);
  });
  it('MAIN_ROWS order and children', () => {
    expect(MAIN_ROWS.map((r) => r.label)).toEqual(['Coffees', 'On Deck', 'Pick for me', 'Subscriptions', 'Stats', 'Gear', 'Water', 'Recipes']);
    expect(PHONE_BAR.map((h) => MAIN_ROWS.find((r) => r.href === h)!).map((r) => r.bar ?? r.label)).toEqual(['Coffees', 'On Deck', 'Pick', 'Stats']);
    expect(MAIN_ROWS.filter((r) => r.children).map((r) => r.label)).toEqual(['Stats']);
  });
  it('icon picks the fill variant when current', () => {
    const gear = MAIN_ROWS.find((r) => r.label === 'Gear')!;
    expect(icon(gear, true)).toBe('gear-fill');
    expect(icon(gear, false)).toBe('gear');
  });
});

describe('rowsFor', () => {
  it('drops rows of hidden sections, Coffees section takes On Deck and Subscriptions along', () => {
    const labels = rowsFor(['stats', 'water']).map((r) => r.label);
    expect(labels).toEqual(['Stats', 'Water']);
  });
  it('keeps every row when visible is absent', () => expect(rowsFor(undefined)).toEqual(MAIN_ROWS));
});
