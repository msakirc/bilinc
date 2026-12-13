import React, { useState } from 'react';
import { View, Text, Modal, Pressable, TouchableOpacity, TextInput, StyleSheet, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useRouter } from 'expo-router';
import { useTheme } from '@/src/theme/ThemeContext';
import { useAuthStore } from '@/src/store/auth';
import { DatabaseService } from '@/src/services/database';

type Reason = 'spam' | 'offensive' | 'false_info' | 'harassment' | 'other';
const REASONS: Reason[] = ['spam', 'offensive', 'false_info', 'harassment', 'other'];

interface Props {
  contentType: 'review' | 'fact' | 'listing_photo';
  contentId: string;
  authorId?: string;
  authorName?: string;
  /** Called after a successful block so the parent can hide the author's content. */
  onBlocked?: (authorId: string) => void;
  color?: string;
}

/**
 * Per-item moderation control (ellipsis → Report / Block user). Required by
 * App Store guideline 1.2 for user-generated content, and the per-photo takedown
 * path for storefront imagery (content_type='listing_photo'). Hidden for the
 * viewer's own content. Block is offered only when an author is known — a
 * storefront photo (Panoramax/scraper) has no author user, so it is report-only.
 */
export default function ContentReportControl({
  contentType,
  contentId,
  authorId,
  authorName,
  onBlocked,
  color,
}: Props) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const router = useRouter();
  const { user } = useAuthStore();

  const [menuOpen, setMenuOpen] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  // Nothing to moderate on your own content. An unknown author is still
  // reportable (report-only) — needed for author-less storefront photos.
  if (authorId && authorId === user?.id) return null;

  const requireAuth = (): boolean => {
    if (!user) {
      router.push('/(auth)/login');
      return false;
    }
    return true;
  };

  const openMenu = () => {
    if (!requireAuth()) return;
    setMenuOpen(true);
  };

  const submitReport = async (reason: Reason) => {
    setReasonOpen(false);
    setBusy(true);
    try {
      const trimmed = note.trim();
      await DatabaseService.reportContent({ contentType, contentId, reason, ...(trimmed ? { note: trimmed } : {}) });
      Alert.alert(t('common:moderation.reportedTitle'), t('common:moderation.reportedMessage'));
    } catch (err: any) {
      // 23505 = unique_violation → already reported by this user.
      const msg =
        err?.code === '23505'
          ? t('common:moderation.alreadyReported')
          : t('common:moderation.reportErrorMessage');
      Alert.alert(t('common:moderation.reportErrorTitle'), msg);
    } finally {
      setBusy(false);
    }
  };

  const confirmBlock = () => {
    if (!authorId) return;
    setMenuOpen(false);
    Alert.alert(
      t('common:moderation.blockConfirmTitle'),
      t('common:moderation.blockConfirmMessage', { name: authorName || '' }),
      [
        { text: t('common:actions.cancel'), style: 'cancel' },
        {
          text: t('common:moderation.blockConfirmYes'),
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            try {
              await DatabaseService.blockUser(authorId);
              onBlocked?.(authorId);
              Alert.alert(t('common:moderation.blockedTitle'), t('common:moderation.blockedMessage'));
            } catch {
              Alert.alert(t('common:moderation.blockErrorTitle'), t('common:moderation.blockErrorMessage'));
            } finally {
              setBusy(false);
            }
          },
        },
      ]
    );
  };

  return (
    <>
      <TouchableOpacity
        testID={`moderation-trigger-${contentType}-${contentId}`}
        onPress={openMenu}
        disabled={busy}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        accessibilityLabel={t('common:moderation.menuTitle')}
      >
        <Ionicons name="ellipsis-horizontal" size={16} color={color || colors.textTertiary} />
      </TouchableOpacity>

      {/* Action menu */}
      <Modal visible={menuOpen} transparent animationType="fade" onRequestClose={() => setMenuOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setMenuOpen(false)}>
          <Pressable style={[styles.sheet, { backgroundColor: colors.surface }]}>
            <Text style={[styles.sheetTitle, { color: colors.textTertiary }]}>
              {t('common:moderation.menuTitle')}
            </Text>
            <TouchableOpacity
              testID="moderation-report"
              style={styles.row}
              onPress={() => {
                setMenuOpen(false);
                setNote('');
                setReasonOpen(true);
              }}
            >
              <Ionicons name="flag-outline" size={18} color={colors.text} />
              <Text style={[styles.rowText, { color: colors.text }]}>{t('common:moderation.report')}</Text>
            </TouchableOpacity>
            {authorId ? (
              <TouchableOpacity testID="moderation-block" style={styles.row} onPress={confirmBlock}>
                <Ionicons name="ban-outline" size={18} color={colors.disputed || '#EF4444'} />
                <Text style={[styles.rowText, { color: colors.disputed || '#EF4444' }]}>
                  {t('common:moderation.block')}
                </Text>
              </TouchableOpacity>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      {/* Reason picker */}
      <Modal visible={reasonOpen} transparent animationType="fade" onRequestClose={() => setReasonOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setReasonOpen(false)}>
          <Pressable style={[styles.sheet, { backgroundColor: colors.surface }]}>
            <Text style={[styles.sheetTitle, { color: colors.text, fontSize: 15, fontWeight: '700' }]}>
              {t('common:moderation.reportTitle')}
            </Text>
            <Text style={[styles.sheetSub, { color: colors.textTertiary }]}>
              {t('common:moderation.reportSubtitle')}
            </Text>
            <TextInput
              testID="moderation-note"
              value={note}
              onChangeText={setNote}
              placeholder={t('common:moderation.detailPlaceholder')}
              placeholderTextColor={colors.textTertiary}
              multiline
              maxLength={1000}
              style={[
                styles.note,
                { borderColor: colors.border, color: colors.text, backgroundColor: colors.surfaceSecondary },
              ]}
            />
            {REASONS.map((r) => (
              <TouchableOpacity
                key={r}
                testID={`moderation-reason-${r}`}
                style={styles.row}
                disabled={busy}
                onPress={() => submitReport(r)}
              >
                <Text style={[styles.rowText, { color: colors.text }]}>
                  {t('common:moderation.reasons.' + r)}
                </Text>
              </TouchableOpacity>
            ))}
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 32,
  },
  sheetTitle: { fontSize: 12, fontWeight: '600', marginBottom: 8, textTransform: 'uppercase', letterSpacing: 0.5 },
  sheetSub: { fontSize: 13, marginBottom: 8 },
  note: {
    minHeight: 56,
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    fontSize: 14,
    marginBottom: 8,
    textAlignVertical: 'top',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 },
  rowText: { fontSize: 15, fontWeight: '500' },
});
