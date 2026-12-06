import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/src/theme/ThemeContext';

/**
 * "Can't find it? Suggest a missing listing" call-to-action.
 * Shown in search / category empty states so a no-results dead-end becomes the
 * front door to the listing-suggestion flow (app/suggest-listing.tsx).
 */
export function SuggestListingCta() {
  const router = useRouter();
  const { t } = useTranslation();
  const { colors } = useTheme();

  return (
    <View style={styles.wrap}>
      <Text style={[styles.prompt, { color: colors.textSecondary }]}>{t('suggest:cta.missing')}</Text>
      <TouchableOpacity
        testID="suggest-listing-cta"
        style={[styles.button, { borderColor: colors.primary }]}
        onPress={() => router.push('/suggest-listing')}
        activeOpacity={0.8}
      >
        <Ionicons name="add-circle-outline" size={18} color={colors.primary} />
        <Text style={[styles.buttonText, { color: colors.primary }]}>{t('suggest:cta.action')}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', marginTop: 20, gap: 10 },
  prompt: { fontSize: 14, textAlign: 'center' },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1.5,
    borderRadius: 24,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  buttonText: { fontSize: 15, fontWeight: '600' },
});
