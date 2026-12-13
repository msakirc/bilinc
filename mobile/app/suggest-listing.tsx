import { useEffect, useMemo, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, ScrollView, FlatList, StyleSheet, Alert } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/src/theme/ThemeContext';
import { DatabaseService } from '@/src/services/database';
import { useAuthStore } from '@/src/store/auth';
import { City } from '@/src/types';

const NAME_MAX = 200;
const NOTE_MAX = 500;
const CATEGORY_MAX = 120;

const TYPES: { key: 'business' | 'product' | 'brand'; ionicon: string }[] = [
  { key: 'business', ionicon: 'storefront-outline' },
  { key: 'product', ionicon: 'cube-outline' },
  { key: 'brand', ionicon: 'pricetags-outline' },
];

export default function SuggestListingScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { user } = useAuthStore();

  const [name, setName] = useState('');
  const [entityType, setEntityType] = useState<'business' | 'product' | 'brand'>('business');
  const [cityCode, setCityCode] = useState<string | null>(null);
  const [categoryHint, setCategoryHint] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [cities, setCities] = useState<City[]>([]);
  const [cityPickerOpen, setCityPickerOpen] = useState(false);
  const [cityFilter, setCityFilter] = useState('');

  useEffect(() => {
    DatabaseService.getCities()
      .then(setCities)
      .catch(() => setCities([]));
  }, []);

  const selectedCityName = useMemo(
    () => cities.find((c) => c.code === cityCode)?.name ?? null,
    [cities, cityCode]
  );

  const filteredCities = useMemo(() => {
    const q = cityFilter.trim().toLocaleLowerCase('tr');
    if (!q) return cities;
    return cities.filter((c) => c.name.toLocaleLowerCase('tr').includes(q));
  }, [cities, cityFilter]);

  const cityRequired = entityType === 'business';
  const isSubmitDisabled =
    submitting ||
    name.trim().length < 2 ||
    (cityRequired && !cityCode);

  const handleSubmit = async () => {
    if (name.trim().length < 2) {
      Alert.alert(t('errors:title'), t('suggest:validation.nameTooShort'));
      return;
    }
    if (cityRequired && !cityCode) {
      Alert.alert(t('errors:title'), t('suggest:validation.cityRequired'));
      return;
    }
    setSubmitting(true);
    try {
      await DatabaseService.submitListingSuggestion({
        name,
        entityType,
        cityCode: cityRequired ? cityCode : null,
        categoryHint,
        note,
      });
      Alert.alert(t('suggest:success.title'), t('suggest:success.body'), [
        { text: t('suggest:success.done'), onPress: () => router.back() },
      ]);
    } catch (error) {
      console.error('Submit listing suggestion error:', error);
      const code = (error as { code?: string })?.code;
      const msg =
        code === '23505' ? t('suggest:error.duplicate')
        : code === '53400' ? t('suggest:error.tooMany')
        : t('suggest:error.body');
      Alert.alert(t('suggest:error.title'), msg);
    } finally {
      setSubmitting(false);
    }
  };

  // Guest / signed-out: the suggestion is pinned to auth.uid() by RLS, so a
  // session is required. Prompt to sign in rather than silently failing.
  if (!user) {
    return (
      <View style={[styles.container, styles.centered, { backgroundColor: colors.background }]}>
        <Ionicons name="lock-closed-outline" size={40} color={colors.textTertiary} />
        <Text style={[styles.authText, { color: colors.text }]}>{t('suggest:error.authRequired')}</Text>
        <TouchableOpacity
          style={styles.primaryButton}
          onPress={() => router.replace('/(auth)/login')}
          activeOpacity={0.8}
        >
          <Text style={styles.primaryButtonText}>{t('auth:login.submit')}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 24 }]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.intro}>
          <Text style={[styles.introTitle, { color: colors.text }]}>{t('suggest:title')}</Text>
          <Text style={[styles.introSubtitle, { color: colors.textSecondary }]}>{t('suggest:subtitle')}</Text>
        </View>

        {/* Name */}
        <View style={[styles.card, { backgroundColor: colors.surface }]}>
          <Text style={styles.sectionLabel}>{t('suggest:form.name')}</Text>
          <TextInput
            testID="suggest-name"
            style={[styles.input, { color: colors.text, backgroundColor: colors.input, borderColor: colors.border }]}
            placeholder={t('suggest:form.namePlaceholder')}
            placeholderTextColor={colors.textTertiary}
            value={name}
            onChangeText={setName}
            maxLength={NAME_MAX}
          />
        </View>

        {/* Type */}
        <View style={[styles.card, { backgroundColor: colors.surface }]}>
          <Text style={styles.sectionLabel}>{t('suggest:form.type')}</Text>
          <View style={styles.chipsRow}>
            {TYPES.map((tp) => {
              const selected = entityType === tp.key;
              return (
                <TouchableOpacity
                  key={tp.key}
                  testID={`suggest-type-${tp.key}`}
                  style={[styles.chip, selected && styles.chipSelected]}
                  onPress={() => setEntityType(tp.key)}
                  activeOpacity={0.7}
                >
                  <Ionicons name={tp.ionicon as any} size={14} color={selected ? '#fff' : '#4A4A4A'} />
                  <Text style={[styles.chipLabel, selected && styles.chipLabelSelected]}>
                    {t('suggest:type.' + tp.key)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* City (businesses) */}
        {cityRequired && (
          <View style={[styles.card, { backgroundColor: colors.surface }]}>
            <Text style={styles.sectionLabel}>{t('suggest:form.city')}</Text>
            <TouchableOpacity
              testID="suggest-city"
              style={[styles.selectInput, { backgroundColor: colors.input, borderColor: colors.border }]}
              onPress={() => setCityPickerOpen((v) => !v)}
              activeOpacity={0.7}
            >
              <Text style={[styles.selectText, { color: selectedCityName ? colors.text : colors.textTertiary }]}>
                {selectedCityName ?? t('suggest:form.cityPlaceholder')}
              </Text>
              <Ionicons name={cityPickerOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textTertiary} />
            </TouchableOpacity>

            {cityPickerOpen && (
              <View style={[styles.cityPanel, { borderColor: colors.border }]}>
                <TextInput
                  style={[styles.input, { color: colors.text, backgroundColor: colors.input, borderColor: colors.border, marginBottom: 8 }]}
                  placeholder={t('suggest:form.cityPlaceholder')}
                  placeholderTextColor={colors.textTertiary}
                  value={cityFilter}
                  onChangeText={setCityFilter}
                  autoCapitalize="none"
                />
                <FlatList
                  data={filteredCities}
                  keyExtractor={(c) => c.code}
                  style={styles.cityList}
                  keyboardShouldPersistTaps="handled"
                  nestedScrollEnabled
                  renderItem={({ item }) => (
                    <TouchableOpacity
                      testID={`suggest-city-${item.code}`}
                      style={styles.cityRow}
                      onPress={() => {
                        setCityCode(item.code);
                        setCityPickerOpen(false);
                        setCityFilter('');
                      }}
                    >
                      <Text style={[styles.cityRowText, { color: colors.text }]}>{item.name}</Text>
                      {item.code === cityCode && <Ionicons name="checkmark" size={16} color={colors.primary} />}
                    </TouchableOpacity>
                  )}
                />
              </View>
            )}
          </View>
        )}

        {/* Category hint */}
        <View style={[styles.card, { backgroundColor: colors.surface }]}>
          <Text style={styles.sectionLabel}>{t('suggest:form.categoryOptional')}</Text>
          <TextInput
            testID="suggest-category"
            style={[styles.input, { color: colors.text, backgroundColor: colors.input, borderColor: colors.border }]}
            placeholder={t('suggest:form.categoryPlaceholder')}
            placeholderTextColor={colors.textTertiary}
            value={categoryHint}
            onChangeText={setCategoryHint}
            maxLength={CATEGORY_MAX}
          />
        </View>

        {/* Note */}
        <View style={[styles.card, { backgroundColor: colors.surface }]}>
          <Text style={styles.sectionLabel}>{t('suggest:form.noteOptional')}</Text>
          <TextInput
            testID="suggest-note"
            style={[styles.textArea, { color: colors.text, backgroundColor: colors.input, borderColor: colors.border }]}
            placeholder={t('suggest:form.notePlaceholder')}
            placeholderTextColor={colors.textTertiary}
            value={note}
            onChangeText={setNote}
            maxLength={NOTE_MAX}
            multiline
            textAlignVertical="top"
          />
        </View>

        {/* Actions */}
        <View style={styles.actionsSection}>
          <TouchableOpacity
            testID="suggest-submit"
            style={[styles.primaryButton, isSubmitDisabled && styles.primaryButtonDisabled]}
            onPress={handleSubmit}
            disabled={isSubmitDisabled}
            activeOpacity={0.8}
          >
            <Text style={styles.primaryButtonText}>
              {submitting ? t('suggest:form.submitting') : t('suggest:form.submit')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.secondaryButton, { backgroundColor: colors.surface, borderColor: colors.primary }]}
            onPress={() => router.back()}
            activeOpacity={0.8}
          >
            <Text style={styles.secondaryButtonText}>{t('common:actions.cancel')}</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FAF9F7' },
  centered: { justifyContent: 'center', alignItems: 'center', padding: 32, gap: 16 },
  authText: { fontSize: 15, textAlign: 'center', lineHeight: 22 },
  scrollView: { flex: 1 },
  scrollContent: { paddingHorizontal: 16, paddingTop: 20, gap: 16 },

  intro: { gap: 6 },
  introTitle: { fontSize: 20, fontWeight: '700' },
  introSubtitle: { fontSize: 14, lineHeight: 20 },

  card: {
    backgroundColor: 'white',
    borderRadius: 16,
    padding: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#757575',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 14,
  },
  input: {
    fontSize: 16,
    color: '#1A1A1A',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    padding: 14,
    backgroundColor: '#FAFAFA',
  },
  textArea: {
    minHeight: 90,
    fontSize: 16,
    color: '#1A1A1A',
    lineHeight: 22,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    padding: 14,
    backgroundColor: '#FAFAFA',
  },

  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F0EDE8',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 6,
  },
  chipSelected: { backgroundColor: '#1B4D3E' },
  chipLabel: { fontSize: 14, fontWeight: '500', color: '#4A4A4A' },
  chipLabelSelected: { color: 'white' },

  selectInput: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    padding: 14,
    backgroundColor: '#FAFAFA',
  },
  selectText: { fontSize: 16 },
  cityPanel: {
    marginTop: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    padding: 10,
  },
  cityList: { maxHeight: 220 },
  cityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E5E7EB',
  },
  cityRowText: { fontSize: 15 },

  actionsSection: { gap: 12, marginTop: 4 },
  primaryButton: {
    backgroundColor: '#1B4D3E',
    borderRadius: 12,
    paddingVertical: 16,
    paddingHorizontal: 24,
    alignItems: 'center',
    shadowColor: '#1B4D3E',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 3,
  },
  primaryButtonDisabled: { opacity: 0.5 },
  primaryButtonText: { color: 'white', fontSize: 16, fontWeight: '600' },
  secondaryButton: {
    backgroundColor: 'white',
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#1B4D3E',
  },
  secondaryButtonText: { color: '#1B4D3E', fontSize: 16, fontWeight: '600' },
});
