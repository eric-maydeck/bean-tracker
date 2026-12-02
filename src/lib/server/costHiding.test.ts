import { describe, it, expect } from 'vitest';
import { createDb } from './db';
import { getCostHiding, setCostHiding, hiddenCosts } from './costHiding';

describe('cost hiding settings', () => {
  it('defaults to all off', () => {
    const db = createDb(':memory:');
    expect(getCostHiding(db)).toEqual({ all: false, backlog: false, stats: false });
    expect(hiddenCosts(db)).toEqual({ backlog: false, stats: false });
  });

  it('with the parent off, children keep their values but nothing is hidden', () => {
    const db = createDb(':memory:');
    setCostHiding(db, { all: false, backlog: true, stats: true });
    expect(hiddenCosts(db)).toEqual({ backlog: false, stats: false });
    expect(getCostHiding(db)).toEqual({ all: false, backlog: true, stats: true });
  });

  it('with the parent on, each child decides', () => {
    const db = createDb(':memory:');
    setCostHiding(db, { all: true, backlog: true, stats: false });
    expect(hiddenCosts(db)).toEqual({ backlog: true, stats: false });
  });
});
