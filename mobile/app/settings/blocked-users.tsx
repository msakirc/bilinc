import { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/src/theme/ThemeContext';
import { DatabaseService } from '@/src/services/database';

interface BlockedUser {
  id: string;
  username: string;
  display_name: string | null;
}

// Self-service "manage blocked users" — the mobile counterpart of the block action
// in ContentReportControl and the web /engellenenler screen. Lets a user see who
// they've blocked and unblock them (App Store 1.2 requires block to be reversible).
export default function BlockedUsersScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const { colors } = useTheme();

  const [blocked, setBlocked] = useState<BlockedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setBlocked(await DatabaseService.getBlockedUsers());
    } catch {
      // non-fatal: an unavailable block list just shows the empty state
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleUnblock = async (id: string) => {
    if (removingId) return;
    setRemovingId(id);
    try {
      await DatabaseService.unblockUser(id);
      setBlocked((prev) => prev.filter((b) => b.id !== id));
    } catch {
      Alert.alert(t('common:moderation.blockErrorTitle'), t('common:moderation.unblockError'));
    } finally {
      setRemovingId(null);
    }
  };

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}
      showsVerticalScrollIndicator={false}
    >
      <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
        {t('common:moderation.manageSubtitle')}
      </Text>

      {blocked.length === 0 ? (
        <View style={[styles.emptyCard, { backgroundColor: colors.surface }]}>
          <Ionicons name="ban-outline" size={28} color={colors.textTertiary} />
          <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
            {t('common:moderation.manageEmpty')}
          </Text>
        </View>
      ) : (
        <View style={[styles.card, { backgroundColor: colors.surface }]}>
          {blocked.map((b, index) => (
            <View
              key={b.id}
              style={[
                styles.row,
                index < blocked.length - 1 && { borderBottomWidth: 1, borderBottomColor: colors.border },
              ]}
            >
              <View style={[styles.avatar, { backgroundColor: colors.primary }]}>
                <Text style={styles.avatarText}>{(b.username || '?')[0].toUpperCase()}</Text>
              </View>
              <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
                {b.display_name || b.username || t('common:moderation.unknownUser')}
              </Text>
              <TouchableOpacity
                testID={`unblock-${b.id}`}
                onPress={() => handleUnblock(b.id)}
                disabled={removingId === b.id}
                style={[styles.unblockBtn, { borderColor: colors.border }]}
                activeOpacity={0.7}
              >
                {removingId === b.id ? (
                  <ActivityIndicator size="small" color={colors.textSecondary} />
                ) : (
                  <Text style={[styles.unblockText, { color: colors.textSecondary }]}>
                    {t('common:moderation.unblock')}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { padding: 16, gap: 16 },
  subtitle: { fontSize: 13, lineHeight: 19 },
  card: {
    borderRadius: 16,
    paddingHorizontal: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, gap: 12 },
  avatar: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  name: { flex: 1, fontSize: 15, fontWeight: '600' },
  unblockBtn: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7, minWidth: 88, alignItems: 'center' },
  unblockText: { fontSize: 13, fontWeight: '600' },
  emptyCard: {
    borderRadius: 16,
    padding: 28,
    alignItems: 'center',
    gap: 10,
  },
  emptyText: { fontSize: 14, textAlign: 'center' },
});
