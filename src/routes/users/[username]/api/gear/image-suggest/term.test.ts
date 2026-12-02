import { describe, it, expect } from 'vitest';
import { _term } from './+server';

describe('image-suggest search term', () => {
  it('new kinds', () => {
    expect([_term('basket'), _term('portafilter'), _term('tamper'), _term('puckscreen'), _term('puckpaper')])
      .toEqual(['espresso basket', 'portafilter', 'espresso tamper', 'puck screen', 'puck paper']);
  });
  it('a brewer takes the word for its brew type', () => {
    expect([_term('dripper'), _term('dripper', 'pourover'), _term('dripper', 'Espresso'), _term('dripper', 'batch'), _term('dripper', 'soup')])
      .toEqual(['dripper', 'dripper', 'espresso machine', 'espresso machine', 'coffee brewer']);
  });
});
