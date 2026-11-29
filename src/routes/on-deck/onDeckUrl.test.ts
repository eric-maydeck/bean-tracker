import { describe, it, expect } from 'vitest';
import { onDeckParams, parseOnDeckView, pickRedirect } from './onDeckUrl';

const p = (q: string) => new URLSearchParams(q);

describe('on-deck view param', () => {
  it('only the non-default view is explicit', () => {
    expect(parseOnDeckView(p('view=next'))).toBe('next');
    expect(parseOnDeckView(p('view=NEXT'))).toBe('next');
    expect(parseOnDeckView(p('view=open'))).toBeUndefined(); // the default never rides the URL
    expect(parseOnDeckView(p('view=bogus'))).toBeUndefined();
    expect(parseOnDeckView(p('view=pick'))).toBeUndefined(); // moved to /pick
    expect(parseOnDeckView(p(''))).toBeUndefined();
  });
  it('round trip, kept alongside show', () => {
    expect(onDeckParams({ show: 'decaf', view: 'next' }).toString()).toBe('show=decaf&view=next');
    expect(onDeckParams({ view: 'next' }).toString()).toBe('view=next');
    expect(onDeckParams({ show: 'all' }).toString()).toBe('show=all');
    expect(onDeckParams({}).toString()).toBe('');
  });
});

describe('old pick links', () => {
  const red = (q: string) => pickRedirect(new URLSearchParams(q));
  it('view=pick moves to /pick, view and show dropped, the rest kept', () => {
    expect(red('view=pick')).toBe('/pick');
    expect(red('view=PICK&show=decaf&game=d20&rules=abc_-1')).toBe('/pick?game=d20&rules=abc_-1');
    expect(red('view=pick&rules=default&roll=4&c=5&crit=fail')).toBe('/pick?rules=default&roll=4&c=5&crit=fail');
    expect(red('view=pick&coffees=custom&name=Blue+Bottle')).toBe('/pick?coffees=custom&name=Blue+Bottle');
    const name = 'A & B + Ünï';
    expect(new URL(red(new URLSearchParams({ view: 'pick', profile: name }).toString())!, 'http://x').searchParams.get('profile')).toBe(name);
  });
  it('anything else stays on /on-deck', () => {
    for (const q of ['', 'view=next', 'profile=Weekend', 'view=open&game=d20']) expect(red(q)).toBeNull();
  });
});
