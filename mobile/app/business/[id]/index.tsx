import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, ActivityIndicator, RefreshControl, Platform, Linking, TextInput, Alert, KeyboardAvoidingView, Image } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/src/theme/ThemeContext';
import { DatabaseService } from '@/src/services/database';
import { collectAncestors } from '@/src/services/ancestors';
import { getListing as getCatalogListing, getBrandProducts, batchGetCards } from '@/src/services/dynamodb';
import { useAuthStore } from '@/src/store/auth';
import { formatRelativeDate } from '@/src/i18n/format';
import { factSourceKey } from '@/src/utils/factSource';
import ContentReportControl from '@/src/components/moderation/ContentReportControl';
import { PhotoAttribution } from '@/src/components/PhotoAttribution';
import { pickHeroPhoto, heroView } from '@/src/lib/listingPhotos';
import OwnershipLadder from '@/src/components/ownership/OwnershipLadder';
import TierChip from '@/src/components/ownership/TierChip';
import { tierOf } from '@/src/lib/ownership/tier';
import type { ListingPhoto } from '@/src/types';

// Owner-response block: shows any existing business reply, and — when the viewer
// is the verified owner of this listing — a compose/edit affordance.
// Module-scope (not nested in the screen) so its local draft state survives the
// parent re-rendering while the composer is open.
function OwnerReply({
  targetType,
  item,
  isOwner,
  listingId,
  colors,
  onSaved,
}: {
  targetType: 'fact' | 'review';
  item: any;
  isOwner: boolean;
  listingId: string;
  colors: any;
  onSaved: (targetType: 'fact' | 'review', itemId: string, content: string, responseId?: string | null) => void;
}) {
  const { t } = useTranslation();
  const existing: string | null = item.ownerResponse ?? null;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(existing || '');
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    const content = draft.trim();
    if (!content || saving) return;
    setSaving(true);
    try {
      const saved = targetType === 'review'
        ? await DatabaseService.submitReviewResponse({ reviewId: item.id, listingId, content })
        : await DatabaseService.submitFactResponse({ factId: item.id, listingId, content });
      setOpen(false);
      // Optimistic local patch — avoids a full listing+facts+reviews+owner refetch.
      // Thread the saved row id so a first-time reply's ownerResponseId isn't left
      // stale (null until the next refetch otherwise).
      onSaved(targetType, item.id, content, saved?.id ?? null);
    } catch {
      Alert.alert(t('business:ownerReply.errorTitle'), t('business:ownerReply.error'));
    } finally {
      setSaving(false);
    }
  };

  if (!existing && !isOwner) return null;

  return (
    <View style={{ marginTop: 10, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }}>
      {existing && !open && (
        <View style={{ borderLeftWidth: 2, borderLeftColor: colors.primary, paddingLeft: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 4 }}>
            <Ionicons name="business" size={11} color={colors.primary} />
            <Text style={{ fontSize: 10, fontWeight: '700', color: colors.primary }}>{t('business:ownerResponse')}</Text>
          </View>
          <Text style={{ fontSize: 13, color: colors.textSecondary, lineHeight: 18 }}>{existing}</Text>
        </View>
      )}

      {isOwner && !open && (
        <TouchableOpacity
          testID={`owner-reply-${targetType}-${item.id}`}
          onPress={() => { setDraft(existing || ''); setOpen(true); }}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: existing ? 8 : 0 }}
        >
          <Ionicons name={existing ? 'create-outline' : 'arrow-undo-outline'} size={14} color={colors.primary} />
          <Text style={{ fontSize: 12, fontWeight: '600', color: colors.primary }}>
            {existing ? t('business:ownerReply.edit') : t('business:ownerReply.reply')}
          </Text>
        </TouchableOpacity>
      )}

      {open && (
        <View>
          <TextInput
            testID={`owner-reply-input-${targetType}-${item.id}`}
            value={draft}
            onChangeText={setDraft}
            placeholder={t('business:ownerReply.placeholder')}
            placeholderTextColor={colors.textTertiary}
            multiline
            maxLength={2000}
            style={{
              minHeight: 64, borderWidth: 1, borderColor: colors.border, borderRadius: 10,
              padding: 10, fontSize: 13, color: colors.text, backgroundColor: colors.surfaceSecondary,
              textAlignVertical: 'top',
            }}
          />
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 8 }}>
            <Text style={{ fontSize: 11, color: draft.length > 1900 ? colors.disputed : colors.textTertiary }}>
              {draft.length}/2000
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity onPress={() => setOpen(false)} style={{ paddingHorizontal: 14, paddingVertical: 8 }}>
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.textSecondary }}>{t('common:actions.cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                testID={`owner-reply-submit-${targetType}-${item.id}`}
                disabled={saving || !draft.trim()}
                onPress={submit}
                style={{ paddingHorizontal: 16, paddingVertical: 8, borderRadius: 18, backgroundColor: colors.primary, opacity: saving || !draft.trim() ? 0.5 : 1 }}
              >
                <Text style={{ fontSize: 13, fontWeight: '700', color: '#fff' }}>
                  {saving ? t('business:ownerReply.saving') : t('business:ownerReply.submit')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      )}
    </View>
  );
}

export default function BusinessDetailScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors, isDark } = useTheme();
  const { user } = useAuthStore();
  const insets = useSafeAreaInsets();

  const [userRating, setUserRating] = useState(0);
  const [votes, setVotes] = useState<Record<string, 'up' | 'down' | null>>({});
  const [expandedReviews, setExpandedReviews] = useState<Record<string, boolean>>({});
  const [listing, setListing] = useState<any>(null);
  const [photos, setPhotos] = useState<ListingPhoto[]>([]);
  const [heroFailed, setHeroFailed] = useState(false);
  const [heroFellBack, setHeroFellBack] = useState(false);
  const [facts, setFacts] = useState<any[]>([]);
  const [ancestorFacts, setAncestorFacts] = useState<any[]>([]);
  const [reviews, setReviews] = useState<any[]>([]);
  const [tagsisWarning, setTagsisWarning] = useState<any>(null);
  const [dataLoading, setDataLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [blockedIds, setBlockedIds] = useState<Set<string>>(new Set());
  const [isOwner, setIsOwner] = useState(false);
  const [subsidiaries, setSubsidiaries] = useState<any[]>([]);
  const [parents, setParents] = useState<any[]>([]);
  const [catalogItem, setCatalogItem] = useState<any>(null);

  const loadBlocked = async () => {
    try {
      const ids = await DatabaseService.getBlockedUserIds();
      setBlockedIds(new Set(ids));
    } catch {
      // non-fatal: an unavailable block list just means nothing is filtered
    }
  };

  const loadBusinessData = async () => {
    if (!id) return;
    try {
      const [listingData, factsData, reviewsData, photosData] = await Promise.all([
        DatabaseService.getListing(id).catch(() => null),
        DatabaseService.getListingFacts(id, 5).catch(() => []),
        DatabaseService.getListingReviews(id, 5).catch(() => []),
        DatabaseService.getListingPhotos(id).catch(() => []),
      ]);
      if (listingData) {
        setListing(listingData);
        try {
          // RAW catalog item (camelCase, carries owners/orgKind/brandId).
          const catNode = await getCatalogListing(id);
          setCatalogItem(catNode ?? null);
          const ancestors = catNode
            ? await collectAncestors(catNode, getCatalogListing)
            : [];
          const ancFacts = ancestors.length
            ? await DatabaseService.getAncestorFacts(ancestors, 5)
            : [];
          setAncestorFacts(ancFacts);

          // Ownership ladder: expose parents for ALL node types so that
          // brand/product/business pages show the breadcrumb too (not just org nodes).
          setParents(ancestors);

          // Company/holding roster: populate subsidiaries (§3b).
          // GSI4-parent projection is INCLUDE and does NOT project orgKind/entityType,
          // so cards from getBrandProducts alone can't drive the tier chip (default to
          // "brand"). After getting child ids from GSI4, batch-fetch their full L# META
          // items via batchGetCards to get accurate orgKind+entityType.
          const orgKind = catNode?.orgKind;
          if (orgKind === 'company' || orgKind === 'holding') {
            try {
              const gsi4Cards = await getBrandProducts(id, 50);
              if (gsi4Cards.length === 0) {
                setSubsidiaries([]);
              } else {
                const childIds = gsi4Cards.map((c) => c.id);
                // BatchGetItem reorders; restore GSI4 order so the roster is stable.
                const enriched = await batchGetCards(childIds);
                const byId = new Map(enriched.map((c) => [c.id, c]));
                setSubsidiaries(childIds.map((cid) => byId.get(cid)).filter(Boolean) as any[]);
              }
            } catch {
              setSubsidiaries([]);
            }
          } else {
            setSubsidiaries([]);
          }
        } catch {
          setAncestorFacts([]);
          setSubsidiaries([]);
          setParents([]);
          setCatalogItem(null);
        }
      }
      if (factsData.length > 0) setFacts(factsData);
      if (reviewsData.length > 0) setReviews(reviewsData);
      setPhotos(photosData);
      setHeroFailed(false);
      setHeroFellBack(false);

      // Check for tağşiş — look for safety-category verified facts
      const safetyFacts = factsData.filter((f: any) => f.category === 'safety' && f.verification_status === 'verified');
      if (safetyFacts.length > 0) {
        setTagsisWarning(safetyFacts[0]);
      }

      // Verified business owners get a reply affordance on each review/fact.
      // The RLS INSERT policy is the real gate; this only toggles the UI.
      if (user) {
        setIsOwner(await DatabaseService.isListingOwner(id).catch(() => false));
      } else {
        setIsOwner(false);
      }
    } catch (error) {
      console.log('Business data unavailable');
    } finally {
      setDataLoading(false);
    }
  };

  useEffect(() => { loadBusinessData(); loadBlocked(); }, [id, user?.id]);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadBusinessData();
    setRefreshing(false);
  };

  // Optimistic patch after an owner posts/edits a reply — splices the new
  // ownerResponse into local state instead of re-running loadBusinessData().
  const patchOwnerResponse = (targetType: 'fact' | 'review', itemId: string, content: string, responseId?: string | null) => {
    if (targetType === 'fact') {
      setFacts((prev) => prev.map((f) => (f.id === itemId ? { ...f, ownerResponse: content, ownerResponseId: responseId ?? f.ownerResponseId } : f)));
    } else {
      setReviews((prev) => prev.map((r) => (r.id === itemId ? { ...r, ownerResponse: content, ownerResponseId: responseId ?? r.ownerResponseId } : r)));
    }
  };

  const handleVote = async (itemId: string, voteType: 'up' | 'down', itemType: 'fact' | 'review') => {
    if (!user) {
      router.push('/(auth)/login');
      return;
    }
    const currentVote = votes[itemId];
    const newVote = currentVote === voteType ? null : voteType;
    setVotes(prev => ({ ...prev, [itemId]: newVote }));
    try {
      if (newVote === null) {
        if (itemType === 'fact') await DatabaseService.deleteFactVote(itemId);
        else await DatabaseService.deleteReviewVote(itemId);
      } else {
        const dbVoteType = newVote === 'up' ? 'helpful' : 'not_helpful';
        if (itemType === 'fact') await DatabaseService.voteOnFact(itemId, dbVoteType);
        else await DatabaseService.voteOnReview(itemId, dbVoteType);
      }
    } catch {
      setVotes(prev => ({ ...prev, [itemId]: currentVote || null }));
    }
  };

  const biz = listing;
  // Hide content authored by users the viewer has blocked (App Store 1.2).
  const displayFacts = [...facts, ...ancestorFacts].filter((f: any) => !blockedIds.has(f.user_id));
  const displayReviews = reviews.filter((r: any) => !blockedIds.has(r.user_id));

  // Helpers
  const getTitle = (f: any) => f.statement || f.title;
  const getName = (item: any) => item.user?.username || item.user;
  const getScore = (item: any) => item.user?.reputation_score ?? item.score;
  const getLevel = (item: any) => item.user?.credibility_level || item.level;
  const getStatus = (f: any) => f.verification_status || f.status;
  // Official/ministry facts carry a `source`; resolve the institution label.
  // User-reported facts have no source → returns null → show username instead.
  const factSourceLabel = (f: any) => {
    const key = factSourceKey(f.source?.source);
    return key ? t('common:factSource.' + key, { defaultValue: t('common:factSource.other') }) : null;
  };
  const getTime = (item: any) => {
    if (item.timeAgo) return item.timeAgo;
    if (!item.created_at) return '';
    return formatRelativeDate(item.created_at);
  };

  const statusMap: Record<string, { bg: string; label: string; icon: keyof typeof Ionicons.glyphMap }> = {
    verified: { bg: colors.verified, label: t('common:verification.verified'), icon: 'checkmark-circle' },
    pending: { bg: colors.pending, label: t('common:verification.pending'), icon: 'time' },
    disputed: { bg: colors.disputed, label: t('common:verification.disputed'), icon: 'alert-circle' },
  };

  if (!biz) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center', paddingTop: insets.top + 40 }}>
        {dataLoading
          ? <ActivityIndicator size="large" color={colors.primary} />
          : <Text style={{ fontSize: 15, color: colors.textSecondary }}>{t('business:notFound')}</Text>}
      </View>
    );
  }

  const rating = biz.average_rating || 0;
  const reviewCount = biz.total_reviews || 0;
  // Hero: a Supabase `listing_photos` row (Panoramax hotlink / user / owner) wins
  // over the DynamoDB serving photo and carries the mandatory CC-BY-SA credit.
  const servingUrl = biz.photos?.find((p: any) => p.primary)?.url ?? biz.photos?.[0]?.url;
  const hero = pickHeroPhoto(photos, servingUrl);
  // heroView owns the fallback invariant (drops attribution + report id once we
  // fall back to the serving image). See src/lib/listingPhotos.ts.
  const hv = heroView(hero, servingUrl, heroFellBack);
  const onHeroError = () => (hv.canFallback ? setHeroFellBack(true) : setHeroFailed(true));
  // Catalog categories come as { slug, primary } objects; legacy/mock data came
  // as plain strings. Normalize to label strings (primary first) so they can be
  // rendered in <Text> — rendering the raw object crashes with "Objects are not
  // valid as a React child".
  const cats: string[] = (biz.categories || (biz.category_name ? [biz.category_name] : []))
    .slice()
    .sort((a: any, b: any) => (b?.primary ? 1 : 0) - (a?.primary ? 1 : 0))
    .map((c: any) => (typeof c === 'string' ? c : c?.slug))
    .filter(Boolean);

  const shadow = {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: isDark ? 0.25 : 0.06,
    shadowRadius: 6,
    elevation: 2,
  };

  const VoteButton = ({ itemId, dir, type, count }: { itemId: string; dir: 'up' | 'down'; type: 'fact' | 'review'; count: number }) => {
    const active = votes[itemId] === dir;
    const c = dir === 'up' ? colors.verified : colors.disputed;
    return (
      <TouchableOpacity
        activeOpacity={0.6}
        testID={`${type}-vote-${dir}-${itemId}`}
        onPress={() => handleVote(itemId, dir, type)}
        style={[s.voteBtn, { backgroundColor: active ? (isDark ? `${c}33` : `${c}18`) : colors.surfaceSecondary }]}
      >
        <Ionicons name={dir === 'up' ? 'thumbs-up' : 'thumbs-down'} size={13} color={active ? c : colors.textTertiary} />
        <Text style={{ fontSize: 12, fontWeight: '600', color: active ? c : colors.textSecondary }}>{count + (active ? 1 : 0)}</Text>
      </TouchableOpacity>
    );
  };

  const Star = ({ filled, size = 16 }: { filled: boolean; size?: number }) => (
    <Ionicons name={filled ? 'star' : 'star-outline'} size={size} color={filled ? colors.starFilled : colors.starEmpty} />
  );

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{ paddingBottom: 40 }}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
    >
      {dataLoading && <ActivityIndicator size="small" color={colors.primary} style={{ marginTop: 16 }} />}

      {/* Hero image — edge-to-edge */}
      <View style={{ width: '100%', height: 220 + insets.top, backgroundColor: colors.surfaceSecondary }}>
        {hv.url && !heroFailed ? (
          <>
            {/* Panoramax hotlinks can 404 (GDPR deletion); onError → serving fallback → icon. */}
            <Image
              source={{ uri: hv.url }}
              onError={onHeroError}
              style={{ width: '100%', height: '100%' }}
              resizeMode="cover"
            />
            {/* Mandatory CC-BY-SA credit for Panoramax/Commons (null for user/owner). */}
            {hv.attribution ? (
              <View style={{ position: 'absolute', left: 12, bottom: 12 }}>
                <PhotoAttribution attribution={hv.attribution} />
              </View>
            ) : null}
            {/* Per-photo takedown — reports content_type='listing_photo' (decide_report
                'hide' → status='rejected'). Report-only (no author to block). Only on a
                real listing_photos row (the serving fallback has no id to report). */}
            {hv.reportId ? (
              <View style={{ position: 'absolute', right: 12, bottom: 12, backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 14, padding: 5 }}>
                <ContentReportControl contentType="listing_photo" contentId={hv.reportId} color="#fff" />
              </View>
            ) : null}
          </>
        ) : (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="storefront-outline" size={72} color={colors.textTertiary} />
          </View>
        )}
        {/* Floating back + share buttons */}
        <View style={{ position: 'absolute', top: insets.top + 8, left: 16, right: 16, flexDirection: 'row', justifyContent: 'space-between' }}>
          <TouchableOpacity
            onPress={() => router.back()}
            style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: isDark ? 'rgba(0,0,0,0.5)' : 'rgba(255,255,255,0.9)', alignItems: 'center', justifyContent: 'center' }}
          >
            <Ionicons name="arrow-back" size={20} color={isDark ? '#fff' : '#1A1A1A'} />
          </TouchableOpacity>
          <TouchableOpacity
            style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: isDark ? 'rgba(0,0,0,0.5)' : 'rgba(255,255,255,0.9)', alignItems: 'center', justifyContent: 'center' }}
          >
            <Ionicons name="share-outline" size={18} color={isDark ? '#fff' : '#1A1A1A'} />
          </TouchableOpacity>
        </View>
      </View>

      <View style={{ padding: 16, marginTop: -24 }}>
        {/* Info Card — overlaps hero image slightly */}
        <View style={[s.card, shadow, { backgroundColor: colors.surface, padding: 16 }]}>
          {/* Business name */}
          <Text style={{ fontSize: 20, fontWeight: '700', color: colors.text, marginBottom: 8 }}>{biz.name}</Text>

          {/* Rating row — number first (hero), then stars as confirmation, then count */}
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
            <Text style={{ fontSize: 22, fontWeight: '800', color: colors.text }}>{rating.toFixed(1)}</Text>
            <View style={{ flexDirection: 'row', gap: 1, marginLeft: 8 }}>
              {[1, 2, 3, 4, 5].map(i => <Star key={i} filled={i <= Math.round(rating)} size={15} />)}
            </View>
            <Text style={{ fontSize: 13, color: colors.textTertiary, marginLeft: 6 }}>({reviewCount})</Text>
          </View>

          {/* Category tags + claimed */}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {cats.map((c: string, i: number) => (
              <View key={c} style={[s.pill, { backgroundColor: i === 0 ? colors.primary : colors.surfaceSecondary }]}>
                <Text style={{ fontSize: 12, fontWeight: '500', color: i === 0 ? '#fff' : colors.textSecondary }}>{c}</Text>
              </View>
            ))}
            {(biz.is_claimed || biz.claimed) && (
              <View style={[s.pill, { backgroundColor: colors.verified }]}>
                <Ionicons name="checkmark-circle" size={12} color="#fff" />
                <Text style={{ fontSize: 12, fontWeight: '600', color: '#fff', marginLeft: 2 }}>{t('business:claimedBadge')}</Text>
              </View>
            )}
          </View>

          {/* Location + OSM attribution (ODbL requires visible attribution for OSM-sourced data) */}
          {(biz.district_name || biz.city_name || biz.address) && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 10 }}>
              <Ionicons name="location-outline" size={13} color={colors.textTertiary} />
              <Text style={{ fontSize: 12, color: colors.textTertiary }}>
                {biz.address || [biz.district_name, biz.city_name].filter(Boolean).join(', ')}
              </Text>
            </View>
          )}
          <Text style={{ fontSize: 10, color: colors.textTertiary, marginTop: 6 }}>
            {t('business:osmAttribution')}
          </Text>
        </View>

        {/* Tağşiş Warning Banner — auto-detected */}
        {tagsisWarning && (
          <View style={[shadow, { backgroundColor: isDark ? 'rgba(239,68,68,0.15)' : '#FEF2F2', borderRadius: 12, padding: 14, marginBottom: 8, borderLeftWidth: 3, borderLeftColor: '#EF4444' }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
              <Ionicons name="warning" size={16} color="#EF4444" />
              <Text style={{ fontSize: 13, fontWeight: '700', color: '#DC2626' }}>{t('business:tagsis.title')}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: '#EF4444', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6 }}>
                <Ionicons name="shield" size={9} color="#fff" />
                <Text style={{ fontSize: 9, fontWeight: '700', color: '#fff' }}>{t('business:tagsis.official')}</Text>
              </View>
            </View>
            <Text style={{ fontSize: 13, color: isDark ? '#FCA5A5' : '#991B1B', lineHeight: 18 }}>
              {tagsisWarning.statement || t('business:tagsis.defaultStatement')}
            </Text>
            {factSourceLabel(tagsisWarning) ? (
              <TouchableOpacity
                disabled={!tagsisWarning.source?.source_url}
                onPress={() => tagsisWarning.source?.source_url && Linking.openURL(tagsisWarning.source.source_url)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 }}
              >
                <Text style={{ fontSize: 11, color: colors.textTertiary, flexShrink: 1 }}>
                  {t('common:factSource.label')}: {factSourceLabel(tagsisWarning)}
                </Text>
                {tagsisWarning.source?.source_url && <Ionicons name="open-outline" size={11} color={colors.textTertiary} />}
              </TouchableOpacity>
            ) : (
              <Text style={{ fontSize: 11, color: colors.textTertiary, marginTop: 4 }}>
                {t('business:tagsis.source')}
              </Text>
            )}
          </View>
        )}

        {/* Rate this */}
        <View style={[s.card, shadow, { backgroundColor: colors.surface, padding: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }]}>
          <Text style={{ fontSize: 13, color: colors.textSecondary, marginRight: 4 }}>{t('business:rate')}</Text>
          {[1, 2, 3, 4, 5].map(i => (
            <TouchableOpacity key={i} onPress={() => setUserRating(i)} style={{ padding: 4 }}>
              <Ionicons name={i <= userRating ? 'star' : 'star-outline'} size={24} color={i <= userRating ? colors.starFilled : colors.starEmpty} />
            </TouchableOpacity>
          ))}
        </View>

        {/* Ownership ladder — parent chain top-down, current node last; hidden for lone nodes */}
        {parents.length > 0 && (
          <View style={{ marginBottom: 8 }}>
            <OwnershipLadder
              nodes={[
                ...[...parents].reverse().map((p: any) => ({
                  key: p.listingId,
                  name: p.name,
                  tier: tierOf({ orgKind: p.orgKind }),
                  onPress: () => router.push(`/business/${p.listingId}` as any),
                })),
                {
                  key: 'self',
                  name: catalogItem?.name ?? biz.name,
                  tier: tierOf({ orgKind: catalogItem?.orgKind, entityType: catalogItem?.entityType }),
                  isCurrent: true,
                },
              ]}
            />
          </View>
        )}

        {/* Company / Holding Roster — subsidiaries only (parents now in ladder above) */}
        {subsidiaries.length > 0 && (
          <View testID="company-roster" style={[s.card, shadow, { backgroundColor: colors.surface, padding: 14, marginBottom: 8 }]}>
            <View>
              <Text style={{ fontSize: 12, fontWeight: '700', color: colors.textSecondary, letterSpacing: 0.3, marginBottom: 6, textTransform: 'uppercase' }}>
                {t('business:company.subsidiaries')}
              </Text>
              {subsidiaries.map((sub: any) => (
                <TouchableOpacity
                  key={sub.id}
                  onPress={() => router.push(`/business/${sub.id}` as any)}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }}
                >
                  <TierChip tier={tierOf({ orgKind: sub.orgKind, entityType: sub.entityType })} />
                  <Text style={{ fontSize: 13, color: colors.text, flex: 1 }}>{sub.name}</Text>
                  <Ionicons name="chevron-forward" size={14} color={colors.textTertiary} />
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}

        {/* Facts */}
        <View style={{ marginTop: 8 }}>
          <Text testID="business-facts-section" style={{ fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: 12, letterSpacing: 0.3 }}>
            {t('business:sections.facts')}{displayFacts.length > 0 ? ` (${displayFacts.length})` : ''}
          </Text>

          {!dataLoading && displayFacts.length === 0 && (
            <View style={[s.card, shadow, { backgroundColor: colors.surface, padding: 16, alignItems: 'center' }]}>
              <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text, marginBottom: 4 }}>{t('business:empty.noFacts')}</Text>
              <Text style={{ fontSize: 12, color: colors.textTertiary }}>{t('business:empty.noFactsSubtitle')}</Text>
            </View>
          )}

          {displayFacts.map(fact => {
            const st = statusMap[getStatus(fact)] || { bg: colors.textTertiary, label: t('common:verification.' + getStatus(fact), { defaultValue: getStatus(fact) }) };
            const name = getName(fact);
            return (
              <View key={fact.id} style={[s.card, shadow, { backgroundColor: colors.surface, padding: 14, marginBottom: 10 }]}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <View style={[s.pill, { backgroundColor: st.bg, gap: 4 }]}>
                    <Ionicons name={st.icon || 'help-circle'} size={11} color="#fff" />
                    <Text style={{ fontSize: 10, fontWeight: '700', color: '#fff' }}>{st.label}</Text>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={{ fontSize: 11, color: colors.textTertiary }}>{getTime(fact)}</Text>
                    {!fact.source && (
                      <ContentReportControl
                        contentType="fact"
                        contentId={fact.id}
                        authorId={fact.user_id}
                        authorName={getName(fact)}
                        onBlocked={loadBlocked}
                      />
                    )}
                  </View>
                </View>

                {fact.sourceTier && (
                  <View style={{ marginBottom: 8 }}>
                    <TierChip tier={fact.sourceTier} name={fact.sourceName} />
                  </View>
                )}

                <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text, lineHeight: 20, marginBottom: 10 }}>
                  {getTitle(fact)}
                </Text>

                {factSourceLabel(fact) ? (
                  <TouchableOpacity
                    disabled={!fact.source?.source_url}
                    onPress={() => fact.source?.source_url && Linking.openURL(fact.source.source_url)}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 }}
                  >
                    <Ionicons name="shield-checkmark" size={14} color={colors.primary} />
                    <Text style={{ fontSize: 12, fontWeight: '600', color: colors.primary, flexShrink: 1 }}>
                      {t('common:factSource.label')}: {factSourceLabel(fact)}
                    </Text>
                    {fact.source?.source_url && <Ionicons name="open-outline" size={12} color={colors.primary} />}
                  </TouchableOpacity>
                ) : (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 }}>
                    <View style={[s.avatarSm, { backgroundColor: colors.primary }]}>
                      <Text style={{ fontSize: 10, fontWeight: '700', color: '#fff' }}>{typeof name === 'string' ? name[0] : '?'}</Text>
                    </View>
                    <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text }}>{name}</Text>
                    <Text style={{ fontSize: 11, color: colors.textTertiary }}>· {t('business:score', { count: getScore(fact) })}</Text>
                  </View>
                )}

                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }}>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <VoteButton itemId={fact.id} dir="up" type="fact" count={Math.max(fact.helpful_count ?? 0, 0)} />
                    <VoteButton itemId={fact.id} dir="down" type="fact" count={0} />
                  </View>
                </View>

                <OwnerReply targetType="fact" item={fact} isOwner={isOwner} listingId={id!} colors={colors} onSaved={patchOwnerResponse} />
              </View>
            );
          })}
        </View>

        {/* Actions */}
        <View style={{ gap: 10, marginVertical: 16 }}>
          <TouchableOpacity
            testID="business-write-review"
            style={[s.actionBtn, { backgroundColor: colors.primary }]}
            onPress={() => router.push(`/business/${id}/review`)}
          >
            <Text style={{ color: '#fff', fontSize: 15, fontWeight: '600' }}>{t('business:actions.writeReview')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            testID="business-report-fact"
            style={[s.actionBtn, { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: colors.primary }]}
            onPress={() => router.push(`/business/${id}/fact`)}
          >
            <Text style={{ color: colors.primary, fontSize: 15, fontWeight: '600' }}>{t('business:actions.reportFact')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            testID="business-add-photo"
            style={[s.actionBtn, { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: colors.primary, flexDirection: 'row', gap: 8 }]}
            onPress={() => router.push(`/business/${id}/add-photo`)}
          >
            <Ionicons name="camera-outline" size={18} color={colors.primary} />
            <Text style={{ color: colors.primary, fontSize: 15, fontWeight: '600' }}>{t('business:actions.addPhoto')}</Text>
          </TouchableOpacity>
          {!!user && (
            <TouchableOpacity
              testID="business-claim-ownership"
              style={[s.actionBtn, { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: colors.info ?? '#6366F1', flexDirection: 'row', gap: 8 }]}
              onPress={() => router.push(`/business/${id}/claim`)}
            >
              <Ionicons name="storefront-outline" size={18} color={colors.info ?? '#6366F1'} />
              <Text style={{ color: colors.info ?? '#6366F1', fontSize: 15, fontWeight: '600' }}>
                {t('business:actions.claimOwnership')}
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Reviews */}
        <Text testID="business-reviews-section" style={{ fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: 12, letterSpacing: 0.3 }}>
          {t('business:sections.reviews')}
        </Text>

        {!dataLoading && displayReviews.length === 0 && (
          <View style={[s.card, shadow, { backgroundColor: colors.surface, padding: 16, alignItems: 'center' }]}>
            <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text, marginBottom: 4 }}>{t('business:empty.noReviews')}</Text>
            <Text style={{ fontSize: 12, color: colors.textTertiary }}>{t('business:empty.noReviewsSubtitle')}</Text>
          </View>
        )}

        {displayReviews.map(review => {
          const name = getName(review);
          const expanded = expandedReviews[review.id];
          return (
            <View key={review.id} style={[s.card, shadow, { backgroundColor: colors.surface, padding: 14, marginBottom: 10 }]}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <View style={[s.avatarSm, { backgroundColor: colors.primary }]}>
                    <Text style={{ fontSize: 10, fontWeight: '700', color: '#fff' }}>{typeof name === 'string' ? name[0] : '?'}</Text>
                  </View>
                  <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text }}>{name}</Text>
                  <Text style={{ fontSize: 11, color: colors.textTertiary }}>· {t('business:score', { count: getScore(review) })}</Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={{ fontSize: 11, color: colors.textTertiary }}>{getTime(review)}</Text>
                  <ContentReportControl
                    contentType="review"
                    contentId={review.id}
                    authorId={review.user_id}
                    authorName={getName(review)}
                    onBlocked={loadBlocked}
                  />
                </View>
              </View>

              <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
                <Text style={{ fontSize: 14, fontWeight: '700', color: colors.starFilled, marginRight: 4 }}>{review.rating}.0</Text>
                {[1, 2, 3, 4, 5].map(i => (
                  <Star key={i} filled={i <= review.rating} size={12} />
                ))}
              </View>

              <Text
                style={{ fontSize: 13, color: colors.textSecondary, lineHeight: 19 }}
                numberOfLines={expanded ? undefined : 3}
              >
                {review.content}
              </Text>
              {!expanded && review.content?.length > 90 && (
                <TouchableOpacity onPress={() => setExpandedReviews(p => ({ ...p, [review.id]: true }))}>
                  <Text style={{ fontSize: 12, color: colors.primary, fontWeight: '500', marginTop: 4 }}>{t('business:readMore')}</Text>
                </TouchableOpacity>
              )}

              {Array.isArray(review.review_photos) && review.review_photos.length > 0 && (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                  {review.review_photos.map((photo: { id: string; url: string }) => (
                    <TouchableOpacity
                      key={photo.id}
                      onPress={() => Linking.openURL(photo.url)}
                      accessibilityLabel={t('review:photoAlt')}
                    >
                      <Image
                        source={{ uri: photo.url }}
                        style={{ width: 72, height: 72, borderRadius: 8, backgroundColor: colors.surfaceSecondary }}
                      />
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }}>
                <VoteButton itemId={review.id} dir="up" type="review" count={Math.max(review.helpful_count ?? 0, 0)} />
                <VoteButton itemId={review.id} dir="down" type="review" count={0} />
              </View>

              <OwnerReply targetType="review" item={review} isOwner={isOwner} listingId={id!} colors={colors} onSaved={patchOwnerResponse} />
            </View>
          );
        })}

        <TouchableOpacity style={[s.actionBtn, { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: colors.info }]}>
          <Text style={{ color: colors.info, fontSize: 14, fontWeight: '600' }}>{t('business:actions.seeAllReviews')}</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  card: { borderRadius: 12, marginBottom: 8 },
  tag: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 10 },
  pill: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 12 },
  avatarSm: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  voteBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12 },
  actionBtn: { borderRadius: 24, height: 48, alignItems: 'center', justifyContent: 'center' },
});
