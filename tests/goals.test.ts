import { describe, expect, it } from 'vitest';
import { AREA_IDS, DEFAULT_AREAS, type Goal } from '../src/core/index';
import { goalCategory } from '../src/ui/GoalsView';

const g = (area_id: string | null): Goal => ({ id: 'g', title: 'x', horizon: 'short', steps: [], area_id });

describe('goal filter', () => {
  it('sorts goals into academic, career and personal by their area', () => {
    expect(goalCategory(g(AREA_IDS.academics), DEFAULT_AREAS)).toBe('academic');
    expect(goalCategory(g(AREA_IDS.career), DEFAULT_AREAS)).toBe('career');
    expect(goalCategory(g(AREA_IDS.writing), DEFAULT_AREAS)).toBe('personal');
    expect(goalCategory(g(AREA_IDS.health), DEFAULT_AREAS)).toBe('personal');
    expect(goalCategory(g(null), DEFAULT_AREAS)).toBe('personal');
  });
});
