import React from 'react';
import { View, TouchableOpacity, ScrollView, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/src/theme/ThemeContext';
import { Tier } from '@/src/lib/ownership/tier';
import TierChip from './TierChip';

export interface LadderNode {
  /** Unique key for React reconciliation and testID generation */
  key: string;
  /** Display name shown in the chip */
  name: string;
  /** Corporate/entity tier */
  tier: Tier;
  /** If provided, the node becomes a TouchableOpacity */
  onPress?: () => void;
  /** Marks the current/active node — rendered as plain View even if onPress is set */
  isCurrent?: boolean;
}

interface Props {
  nodes: LadderNode[];
}

/**
 * Horizontal breadcrumb-style ownership chain.
 * Renders null when there are no nodes.
 * Pressable ancestors navigate to their business page; the current node is non-pressable.
 * Nodes are separated by chevron-forward icons.
 */
export default function OwnershipLadder({ nodes }: Props) {
  const { colors } = useTheme();

  if (nodes.length === 0) return null;

  return (
    <ScrollView
      testID="ownership-ladder"
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.container}
    >
      {nodes.map((node, index) => {
        const isLast = index === nodes.length - 1;
        const isPressable = !!node.onPress && !node.isCurrent;

        const chipEl = (
          <TierChip
            tier={node.tier}
            name={node.name}
            color={node.isCurrent || node.onPress ? colors.primary : undefined}
          />
        );

        const nodeEl = isPressable ? (
          <TouchableOpacity
            key={node.key}
            testID={`ladder-node-${node.key}`}
            onPress={node.onPress}
            activeOpacity={0.7}
          >
            {chipEl}
          </TouchableOpacity>
        ) : (
          <View
            key={node.key}
            testID={`ladder-node-${node.key}`}
          >
            {chipEl}
          </View>
        );

        return (
          <React.Fragment key={node.key}>
            {nodeEl}
            {!isLast && (
              <View testID={`ladder-sep-${index}`} style={styles.separator}>
                <Ionicons name="chevron-forward" size={12} color={colors.textTertiary} />
              </View>
            )}
          </React.Fragment>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  separator: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
