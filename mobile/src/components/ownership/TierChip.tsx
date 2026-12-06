import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/src/theme/ThemeContext';
import { Tier, TIER_I18N, TIER_ICON } from '@/src/lib/ownership/tier';

interface Props {
  tier: Tier;
  /** Optional display name shown after " · " separator */
  name?: string;
  /** Override icon + text color; defaults to colors.textSecondary */
  color?: string;
}

/**
 * Inline chip showing a tier icon + translated label, optionally a name.
 * Used in OwnershipLadder and anywhere a compact tier badge is needed.
 */
export default function TierChip({ tier, name, color }: Props) {
  const { t } = useTranslation();
  const { colors } = useTheme();

  const iconColor = color ?? colors.textSecondary;
  const label = t(TIER_I18N[tier]);
  const displayText = name ? `${label} · ${name}` : label;

  return (
    <View
      testID={`tier-chip-${tier}`}
      style={[styles.chip, { backgroundColor: colors.surfaceSecondary }]}
    >
      <Ionicons name={TIER_ICON[tier] as any} size={12} color={iconColor} />
      <Text style={[styles.label, { color: color ?? colors.textSecondary }]}>{displayText}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 3,
    gap: 4,
  },
  label: {
    fontSize: 11,
    fontWeight: '500',
  },
});
