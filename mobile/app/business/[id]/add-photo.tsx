import { useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, StyleSheet, Alert, Image } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/src/theme/ThemeContext';
import { DatabaseService } from '@/src/services/database';
import { useAuthStore } from '@/src/store/auth';

const MAX_MEDIA = 6;

// User-contributed storefront photos. Picked images are resized + re-encoded to
// WEBP (EXIF/GPS stripped) client-side by DatabaseService.uploadListingPhoto before
// upload; they land status='pending' and are hidden from the public until an admin
// approves them, so we tell the user that up front.
export default function AddStorefrontPhotoScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { user } = useAuthStore();

  const [mediaItems, setMediaItems] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [picking, setPicking] = useState(false);

  // Guests can't contribute — prompt to sign in.
  if (!user) {
    return (
      <View style={[styles.container, styles.centeredMessage, { backgroundColor: colors.background }]}>
        <Ionicons name="camera-outline" size={48} color={colors.textSecondary} />
        <Text style={[styles.guestTitle, { color: colors.text }]}>{t('business:contributePhoto.guest.title')}</Text>
        <Text style={[styles.guestSubtitle, { color: colors.textSecondary }]}>{t('business:contributePhoto.guest.subtitle')}</Text>
        <TouchableOpacity style={[styles.primaryButton, { backgroundColor: colors.primary }]} onPress={() => router.back()} activeOpacity={0.8}>
          <Text style={styles.primaryButtonText}>{t('business:contributePhoto.guest.back')}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const pickFromLibrary = async () => {
    if (picking) return;
    setPicking(true);
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(t('business:contributePhoto.permission.title'), t('business:contributePhoto.permission.library'));
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, quality: 0.9 });
      if (!result.canceled && result.assets[0]?.uri) {
        setMediaItems((prev) => [...prev, result.assets[0].uri]);
      }
    } finally {
      setPicking(false);
    }
  };

  const takePhoto = async () => {
    if (picking) return;
    setPicking(true);
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(t('business:contributePhoto.permission.title'), t('business:contributePhoto.permission.camera'));
        return;
      }
      const result = await ImagePicker.launchCameraAsync({ allowsEditing: true, quality: 0.9 });
      if (!result.canceled && result.assets[0]?.uri) {
        setMediaItems((prev) => [...prev, result.assets[0].uri]);
      }
    } finally {
      setPicking(false);
    }
  };

  const handleSubmit = async () => {
    if (mediaItems.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      await DatabaseService.uploadListingPhoto(id, mediaItems);
      Alert.alert(
        t('business:contributePhoto.success.title'),
        t('business:contributePhoto.success.message'),
        [{ text: t('business:contributePhoto.success.ok'), onPress: () => router.back() }],
      );
    } catch {
      Alert.alert(t('business:contributePhoto.error.title'), t('business:contributePhoto.error.message'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView style={styles.scrollView} contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 24 }]}>
        <View style={[styles.card, { backgroundColor: colors.surface }]}>
          <Text style={[styles.sectionLabel, { color: colors.textSecondary }]}>{t('business:contributePhoto.pickLabel', { count: mediaItems.length, max: MAX_MEDIA })}</Text>
          <View style={styles.mediaGrid}>
            {mediaItems.map((uri, index) => (
              <View key={`m-${index}`} style={styles.mediaItem}>
                <Image source={{ uri }} style={styles.mediaImage} />
                <TouchableOpacity
                  style={styles.mediaRemoveButton}
                  onPress={() => setMediaItems((prev) => prev.filter((_, i) => i !== index))}
                  testID={`add-photo-remove-${index}`}
                >
                  <Ionicons name="close" size={14} color="#fff" />
                </TouchableOpacity>
              </View>
            ))}
            {mediaItems.length < MAX_MEDIA && (
              <>
                <TouchableOpacity style={[styles.addMediaButton, { borderColor: colors.border }]} onPress={pickFromLibrary} disabled={picking} testID="add-photo-library">
                  <Ionicons name="images-outline" size={24} color={colors.textSecondary} />
                  <Text style={[styles.addMediaText, { color: colors.textSecondary }]}>{t('business:contributePhoto.fromLibrary')}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.addMediaButton, { borderColor: colors.border }]} onPress={takePhoto} disabled={picking} testID="add-photo-camera">
                  <Ionicons name="camera-outline" size={24} color={colors.textSecondary} />
                  <Text style={[styles.addMediaText, { color: colors.textSecondary }]}>{t('business:contributePhoto.takePhoto')}</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>

        <View style={styles.privacyNotice}>
          <Ionicons name="shield-checkmark-outline" size={16} color={colors.textSecondary} />
          <Text style={[styles.privacyText, { color: colors.textSecondary }]}>{t('business:contributePhoto.notice')}</Text>
        </View>

        <TouchableOpacity
          style={[styles.primaryButton, { backgroundColor: colors.primary }, (mediaItems.length === 0 || submitting) && styles.primaryButtonDisabled]}
          onPress={handleSubmit}
          disabled={mediaItems.length === 0 || submitting}
          activeOpacity={0.8}
          testID="add-photo-submit"
        >
          <Text style={styles.primaryButtonText}>{submitting ? t('business:contributePhoto.submitting') : t('business:contributePhoto.submit')}</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  centeredMessage: { justifyContent: 'center', alignItems: 'center', paddingHorizontal: 32, gap: 12 },
  guestTitle: { fontSize: 20, fontWeight: '700', textAlign: 'center' },
  guestSubtitle: { fontSize: 14, textAlign: 'center', lineHeight: 20, marginBottom: 8 },
  scrollView: { flex: 1 },
  scrollContent: { paddingHorizontal: 16, paddingTop: 20, gap: 16 },
  card: { borderRadius: 16, padding: 20, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.08, shadowRadius: 4, elevation: 2 },
  sectionLabel: { fontSize: 13, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 14 },
  mediaGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  mediaItem: { width: 88, height: 88, borderRadius: 12, overflow: 'hidden', position: 'relative' },
  mediaImage: { width: '100%', height: '100%' },
  mediaRemoveButton: { position: 'absolute', top: 4, right: 4, width: 22, height: 22, borderRadius: 11, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center' },
  addMediaButton: { width: 88, height: 88, borderRadius: 12, borderWidth: 1, borderStyle: 'dashed', justifyContent: 'center', alignItems: 'center', gap: 4 },
  addMediaText: { fontSize: 11, textAlign: 'center' },
  privacyNotice: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingHorizontal: 4 },
  privacyText: { flex: 1, fontSize: 12, lineHeight: 18 },
  primaryButton: { borderRadius: 12, paddingVertical: 16, alignItems: 'center' },
  primaryButtonDisabled: { opacity: 0.5 },
  primaryButtonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});
