/**
 * fact-report-gate.test.tsx
 *
 * Task 5.1 (Phase 3 residuals) — mobile fact-report gate aligned to `!fact.source`.
 *
 * Asserts:
 *   a) A fact WITH `source` set (official/ministry fact) does NOT render the
 *      ContentReportControl trigger for that fact.
 *   b) A community fact (source falsy/absent) DOES render the trigger.
 *   c) A cascaded ancestor fact WITH `source` (official) also suppresses the
 *      trigger — same render path via displayFacts.
 *
 * ContentReportControl is NOT mocked here so its testID
 * (`moderation-trigger-fact-{contentId}`) is reachable.
 *
 * Mock pattern follows company-roster.test.tsx (same directory).
 */

import React from 'react';
import { renderWithProviders, waitFor, act } from '../../../../test/render';
import { aUser } from '../../../../test/factories';
import BusinessDetailScreen from '../index';

// ---------------------------------------------------------------------------
// Shared mock refs
// ---------------------------------------------------------------------------
let mockGetCatalogListing = jest.fn();
let mockCollectAncestors = jest.fn();
let mockGetListingFacts = jest.fn();
let mockGetAncestorFacts = jest.fn();
let mockUser: any = aUser({ id: 'user-abc', reputation_score: 50 });

const LISTING_ID = 'listing-001';

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

// Supabase — mocked before AppDataContext initialises a real client
jest.mock('@/src/services/supabase', () => ({
  supabase: {
    from: jest.fn(() => ({
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      order: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      then: (resolve: (v: any) => any) =>
        Promise.resolve({ data: [], error: null }).then(resolve),
    })),
    rpc: jest.fn(() => Promise.resolve({ data: [], error: null })),
    auth: {
      signInWithPassword: jest.fn(() => Promise.resolve({ data: null, error: null })),
      signUp: jest.fn(() => Promise.resolve({ data: null, error: null })),
      signOut: jest.fn(() => Promise.resolve({ error: null })),
      getSession: jest.fn(() =>
        Promise.resolve({ data: { session: null }, error: null })
      ),
    },
    storage: {
      from: jest.fn(() => ({
        upload: jest.fn(() => Promise.resolve({ data: null, error: null })),
        getPublicUrl: jest.fn(() => ({ data: { publicUrl: '' } })),
      })),
    },
  },
}));

jest.mock('expo-router', () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn() }),
  useLocalSearchParams: () => ({ id: LISTING_ID }),
}));

jest.mock('@/src/store/auth', () => ({
  useAuthStore: () => ({ user: mockUser }),
}));

jest.mock('@/src/services/database', () => ({
  DatabaseService: {
    getListing: jest.fn(() =>
      Promise.resolve({
        id: LISTING_ID,
        name: 'Test İşletme',
        average_rating: 4.0,
        total_reviews: 5,
        categories: [],
        is_claimed: false,
      })
    ),
    getListingFacts: (...args: any[]) => mockGetListingFacts(...args),
    getListingReviews: jest.fn(() => Promise.resolve([])),
    getListingPhotos: jest.fn(() => Promise.resolve([])),
    getAncestorFacts: (...args: any[]) => mockGetAncestorFacts(...args),
    isListingOwner: jest.fn(() => Promise.resolve(false)),
    getBlockedUserIds: jest.fn(() => Promise.resolve([])),
  },
}));

jest.mock('@/src/services/dynamodb', () => ({
  getListing: (...args: any[]) => mockGetCatalogListing(...args),
}));

jest.mock('@/src/services/ancestors', () => ({
  collectAncestors: (...args: any[]) => mockCollectAncestors(...args),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('@expo/vector-icons', () => ({
  Ionicons: () => null,
}));

// Avoid missing-module errors from photo utilities
jest.mock('@/src/lib/listingPhotos', () => ({
  pickHeroPhoto: jest.fn(() => null),
  heroView: jest.fn(() => ({ url: null, attribution: null, reportId: null, canFallback: false })),
}));

jest.mock('@/src/components/PhotoAttribution', () => ({
  PhotoAttribution: () => null,
}));

// NOTE: ContentReportControl is intentionally NOT mocked — we need its real
// testID (`moderation-trigger-fact-{id}`) to be present in the tree.

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Minimal catalog node */
function aNode(id: string, name = 'Brand', orgKind = 'brand') {
  return { id, name, orgKind, entityType: 'brand', owners: [] };
}

/** A community fact (no source) — should show the report control */
function aCommunityFact(id: string) {
  return {
    id,
    statement: 'A community-reported fact statement.',
    category: 'safety',
    verification_status: 'pending',
    helpful_count: 0,
    user_id: 'other-user-999',
    created_at: new Date().toISOString(),
    // source deliberately absent/falsy
    source: undefined,
  };
}

/** An official/ministry fact (source set) — should NOT show the report control */
function anOfficialFact(id: string) {
  return {
    id,
    statement: 'An official ministry fact statement.',
    category: 'safety',
    verification_status: 'verified',
    helpful_count: 0,
    user_id: 'system-user',
    created_at: new Date().toISOString(),
    source: {
      source_name: 'Tarım Bakanlığı',
      source_url: 'https://tarim.gov.tr',
    },
  };
}

/** A cascaded ancestor fact with source set (official) */
function anOfficialAncestorFact(id: string) {
  return {
    ...anOfficialFact(id),
    sourceTier: 'company',
    sourceName: 'Demirçe A.Ş.',
  };
}

function renderScreen() {
  return renderWithProviders(<BusinessDetailScreen />);
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

beforeEach(() => {
  jest.clearAllMocks();
  mockUser = aUser({ id: 'user-abc', reputation_score: 50 });
  mockGetCatalogListing.mockResolvedValue(aNode(LISTING_ID, 'Test İşletme', 'brand'));
  mockCollectAncestors.mockResolvedValue([]);
  mockGetAncestorFacts.mockResolvedValue([]);
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('BusinessDetailScreen — fact-report gate (!fact.source)', () => {
  it('does NOT render the report control for an official fact (source set)', async () => {
    const officialId = 'official-fact-1';
    mockGetListingFacts.mockResolvedValue([anOfficialFact(officialId)]);

    const { queryByTestId } = renderScreen();

    // Wait for facts to load
    await waitFor(() => {
      // The facts section heading should be present (data loaded)
      expect(queryByTestId('business-facts-section')).toBeTruthy();
    });

    // The report-control trigger must NOT be present for official facts
    expect(queryByTestId(`moderation-trigger-fact-${officialId}`)).toBeNull();
  });

  it('renders the report control for a community fact (no source)', async () => {
    const communityId = 'community-fact-1';
    mockGetListingFacts.mockResolvedValue([aCommunityFact(communityId)]);

    const { queryByTestId } = renderScreen();

    await waitFor(() => {
      expect(queryByTestId(`moderation-trigger-fact-${communityId}`)).toBeTruthy();
    });
  });

  it('suppresses the report control on a cascaded ancestor official fact', async () => {
    const ancestorFactId = 'ancestor-official-fact-1';
    // No own facts; ancestor fact has source
    mockGetListingFacts.mockResolvedValue([]);
    mockCollectAncestors.mockResolvedValue([
      { listingId: 'parent-001', name: 'Demirçe A.Ş.', orgKind: 'company' },
    ]);
    mockGetAncestorFacts.mockResolvedValue([anOfficialAncestorFact(ancestorFactId)]);

    const { queryByTestId } = renderScreen();

    await waitFor(() => {
      expect(queryByTestId('business-facts-section')).toBeTruthy();
    });

    // Allow ancestor facts effect to settle
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    expect(queryByTestId(`moderation-trigger-fact-${ancestorFactId}`)).toBeNull();
  });

  it('shows official AND community facts on the same page — only community gets the control', async () => {
    const officialId = 'official-fact-2';
    const communityId = 'community-fact-2';
    mockGetListingFacts.mockResolvedValue([
      anOfficialFact(officialId),
      aCommunityFact(communityId),
    ]);

    const { queryByTestId } = renderScreen();

    await waitFor(() => {
      expect(queryByTestId(`moderation-trigger-fact-${communityId}`)).toBeTruthy();
    });

    // Official fact still has no control
    expect(queryByTestId(`moderation-trigger-fact-${officialId}`)).toBeNull();
  });
});
