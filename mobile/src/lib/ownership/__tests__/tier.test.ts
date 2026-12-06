import { tierOf, TIER_I18N, TIER_ICON, Tier } from '../tier';

const ALL_TIERS: Tier[] = ['holding', 'company', 'brand', 'product', 'business', 'work'];

describe('tierOf', () => {
  // orgKind takes priority
  it('orgKind="holding" → "holding"', () => {
    expect(tierOf({ orgKind: 'holding' })).toBe('holding');
  });
  it('orgKind="company" → "company"', () => {
    expect(tierOf({ orgKind: 'company' })).toBe('company');
  });
  it('orgKind="brand" → "brand"', () => {
    expect(tierOf({ orgKind: 'brand' })).toBe('brand');
  });

  // orgKind wins over entityType
  it('orgKind="company" + entityType="business" → "company"', () => {
    expect(tierOf({ orgKind: 'company', entityType: 'business' })).toBe('company');
  });

  // entityType fallback when no orgKind
  it('entityType="product" (no orgKind) → "product"', () => {
    expect(tierOf({ entityType: 'product' })).toBe('product');
  });
  it('entityType="business" (no orgKind) → "business"', () => {
    expect(tierOf({ entityType: 'business' })).toBe('business');
  });
  it('entityType="work" (no orgKind) → "work"', () => {
    expect(tierOf({ entityType: 'work' })).toBe('work');
  });

  // Unknown/null inputs default to "brand"
  it('unknown orgKind and no entityType → "brand"', () => {
    expect(tierOf({ orgKind: 'unknown-thing' })).toBe('brand');
  });
  it('null orgKind and null entityType → "brand"', () => {
    expect(tierOf({ orgKind: null, entityType: null })).toBe('brand');
  });
  it('empty object → "brand"', () => {
    expect(tierOf({})).toBe('brand');
  });
});

describe('TIER_I18N', () => {
  it('has all 6 tiers with "common:tier.*" keys', () => {
    for (const t of ALL_TIERS) {
      expect(TIER_I18N[t]).toBe(`common:tier.${t}`);
    }
  });
});

describe('TIER_ICON', () => {
  it('has all 6 tiers with non-empty icon strings', () => {
    for (const t of ALL_TIERS) {
      expect(typeof TIER_ICON[t]).toBe('string');
      expect(TIER_ICON[t].length).toBeGreaterThan(0);
    }
  });
});
