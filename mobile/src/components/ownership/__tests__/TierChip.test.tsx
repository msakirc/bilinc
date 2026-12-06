/**
 * Tests for TierChip — the inline tier label chip used in ownership displays.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';

// Mock useTheme before importing the component
jest.mock('@/src/theme/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      surfaceSecondary: '#F3F4F6',
      textSecondary: '#6B7280',
    },
  }),
}));

// i18n: return the last key segment as the "translated" string so tests can assert on readable values
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key.split('.').pop() ?? key,
  }),
}));

import TierChip from '../TierChip';
import { Tier } from '@/src/lib/ownership/tier';

describe('TierChip', () => {
  it('renders tier label and testID for "brand"', () => {
    render(<TierChip tier="brand" />);
    expect(screen.getByTestId('tier-chip-brand')).toBeTruthy();
    // t('common:tier.brand') → 'brand' (last key segment)
    expect(screen.getByText('brand')).toBeTruthy();
  });

  it('renders tier label and testID for "holding"', () => {
    render(<TierChip tier="holding" />);
    expect(screen.getByTestId('tier-chip-holding')).toBeTruthy();
    expect(screen.getByText('holding')).toBeTruthy();
  });

  it('renders tier label and testID for "company"', () => {
    render(<TierChip tier="company" />);
    expect(screen.getByTestId('tier-chip-company')).toBeTruthy();
    expect(screen.getByText('company')).toBeTruthy();
  });

  it('renders tier label and testID for "product"', () => {
    render(<TierChip tier="product" />);
    expect(screen.getByTestId('tier-chip-product')).toBeTruthy();
    expect(screen.getByText('product')).toBeTruthy();
  });

  it('renders tier label and testID for "business"', () => {
    render(<TierChip tier="business" />);
    expect(screen.getByTestId('tier-chip-business')).toBeTruthy();
    expect(screen.getByText('business')).toBeTruthy();
  });

  it('renders tier label and testID for "work"', () => {
    render(<TierChip tier="work" />);
    expect(screen.getByTestId('tier-chip-work')).toBeTruthy();
    expect(screen.getByText('work')).toBeTruthy();
  });

  it('shows " · " separator and name when name is provided', () => {
    render(<TierChip tier="brand" name="Tevo" />);
    expect(screen.getByText('brand · Tevo')).toBeTruthy();
  });

  it('applies the color prop to text (not just the icon)', () => {
    render(<TierChip tier="brand" color="#FF0000" />);
    // The translated label is "brand" (last segment of key via the mock).
    // toHaveStyle checks that the color override reaches the Text node.
    expect(screen.getByText('brand')).toHaveStyle({ color: '#FF0000' });
  });

  it('falls back to textSecondary color when no color prop', () => {
    render(<TierChip tier="brand" />);
    expect(screen.getByText('brand')).toHaveStyle({ color: '#6B7280' });
  });

  it('renders without name when name is not provided', () => {
    render(<TierChip tier="company" />);
    // Should NOT contain " · " separator
    expect(screen.queryByText(/·/)).toBeNull();
  });
});
