/**
 * Tests for OwnershipLadder — horizontal scrollable breadcrumb chain.
 */
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react-native';

jest.mock('@/src/theme/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      surfaceSecondary: '#F3F4F6',
      textSecondary: '#6B7280',
      textTertiary: '#9CA3AF',
      primary: '#1B4D3E',
    },
  }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key.split('.').pop() ?? key,
  }),
}));

import OwnershipLadder, { LadderNode } from '../OwnershipLadder';

const baseNodes: LadderNode[] = [
  { key: 'h1', name: 'Güç', tier: 'holding' },
  { key: 'c1', name: 'Demirçe', tier: 'company' },
  { key: 'b1', name: 'Tevo', tier: 'brand', isCurrent: true },
];

describe('OwnershipLadder', () => {
  it('renders null when nodes=[]', () => {
    const { toJSON } = render(<OwnershipLadder nodes={[]} />);
    expect(toJSON()).toBeNull();
  });

  it('renders testID="ownership-ladder" when nodes are present', () => {
    render(<OwnershipLadder nodes={baseNodes} />);
    expect(screen.getByTestId('ownership-ladder')).toBeTruthy();
  });

  it('renders all node testIDs in order', () => {
    render(<OwnershipLadder nodes={baseNodes} />);
    expect(screen.getByTestId('ladder-node-h1')).toBeTruthy();
    expect(screen.getByTestId('ladder-node-c1')).toBeTruthy();
    expect(screen.getByTestId('ladder-node-b1')).toBeTruthy();
  });

  it('fires onPress when a pressable node is tapped', () => {
    const onPress = jest.fn();
    const nodes: LadderNode[] = [
      { key: 'c1', name: 'Demirçe', tier: 'company', onPress },
      { key: 'b1', name: 'Tevo', tier: 'brand', isCurrent: true },
    ];
    render(<OwnershipLadder nodes={nodes} />);
    fireEvent.press(screen.getByTestId('ladder-node-c1'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('does NOT fire onPress for isCurrent node (not a TouchableOpacity)', () => {
    const onPress = jest.fn();
    const nodes: LadderNode[] = [
      { key: 'b1', name: 'Tevo', tier: 'brand', isCurrent: true, onPress },
    ];
    render(<OwnershipLadder nodes={nodes} />);
    // Pressing the non-touchable node should not invoke handler
    // (isCurrent renders as a plain View, not a TouchableOpacity)
    fireEvent.press(screen.getByTestId('ladder-node-b1'));
    expect(onPress).not.toHaveBeenCalled();
  });

  it('renders a single node without separators', () => {
    const nodes: LadderNode[] = [
      { key: 'b1', name: 'Tevo', tier: 'brand' },
    ];
    render(<OwnershipLadder nodes={nodes} />);
    expect(screen.getByTestId('ladder-node-b1')).toBeTruthy();
    // No separator testIDs for a single node
    expect(screen.queryByTestId('ladder-sep-0')).toBeNull();
  });

  it('renders separators between nodes', () => {
    render(<OwnershipLadder nodes={baseNodes} />);
    // 3 nodes → 2 separators (between 0-1 and 1-2)
    expect(screen.getByTestId('ladder-sep-0')).toBeTruthy();
    expect(screen.getByTestId('ladder-sep-1')).toBeTruthy();
  });
});
