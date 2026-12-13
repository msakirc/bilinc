/**
 * company-roster.test.tsx
 *
 * Phase 3 §3b — mobile subsidiary roster + ownership ladder.
 *
 * Asserts:
 *   a) An orgKind:"holding" node with children + a parent renders
 *      - `ownership-ladder` showing the parent chain
 *      - `company-roster` showing subsidiaries (children only)
 *      - a `tier-chip-*` badge on each subsidiary row
 *   b) A normal orgKind:"brand" node with no children does NOT render
 *      the `company-roster` section (queryByTestId returns null).
 *   c) The `ownership-ladder` is NOT rendered for lone nodes (no parents).
 *   d) A subsidiary card with orgKind='company' renders `tier-chip-company`.
 *
 * Mock pattern follows fact-tier.test.tsx (same directory).
 * Change log: switched from getCompanyOverview (DatabaseService) to
 * getBrandProducts (dynamodb) — eliminates the redundant GetItem call.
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
let mockGetBrandProducts = jest.fn();
let mockBatchGetCards = jest.fn();
let mockUser: any = aUser({ id: 'user-abc', reputation_score: 50 });

const LISTING_ID = 'holding-001';
const CHILD_ID = 'child-brand-001';
const CHILD_COMPANY_ID = 'child-company-001';
const PARENT_ID = 'parent-001';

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
        name: 'Güç Holding',
        average_rating: 4.0,
        total_reviews: 10,
        categories: [],
        is_claimed: false,
      })
    ),
    getListingFacts: jest.fn(() => Promise.resolve([])),
    getListingReviews: jest.fn(() => Promise.resolve([])),
    getListingPhotos: jest.fn(() => Promise.resolve([])),
    getAncestorFacts: jest.fn(() => Promise.resolve([])),
    isListingOwner: jest.fn(() => Promise.resolve(false)),
    getBlockedUserIds: jest.fn(() => Promise.resolve([])),
  },
}));

jest.mock('@/src/services/dynamodb', () => ({
  getListing: (...args: any[]) => mockGetCatalogListing(...args),
  getBrandProducts: (...args: any[]) => mockGetBrandProducts(...args),
  batchGetCards: (...args: any[]) => mockBatchGetCards(...args),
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

jest.mock('@/src/components/moderation/ContentReportControl', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('@/src/components/PhotoAttribution', () => ({
  PhotoAttribution: () => null,
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Minimal catalog node returned by getCatalogListing */
function aNode(id: string, name: string, orgKind = 'brand') {
  return { id, name, orgKind, entityType: 'brand', owners: [] };
}

/** CatalogListingCard shape returned by getBrandProducts (camelCase) */
function aCard(id: string, name: string, entityType = 'brand', orgKind?: string) {
  return {
    id,
    name,
    slug: name.toLowerCase().replace(/\s+/g, '-'),
    entityType,
    orgKind,
    cityCode: undefined,
    rating: 0,
    totalReviews: 0,
    photos: [],
  };
}

function renderScreen() {
  return renderWithProviders(<BusinessDetailScreen />);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

beforeEach(() => {
  jest.clearAllMocks();
  mockUser = aUser({ id: 'user-abc', reputation_score: 50 });
  // Default safe: batchGetCards echoes what getBrandProducts returned (id-only stub).
  // Individual tests that need enrichment override this.
  mockBatchGetCards.mockResolvedValue([]);
});

describe('BusinessDetailScreen — company roster (Phase 3 §3b)', () => {
  it('renders ownership-ladder for parent chain and company-roster for subsidiaries', async () => {
    // Holding catalog node
    mockGetCatalogListing.mockResolvedValue(aNode(LISTING_ID, 'Güç Holding', 'holding'));

    // One parent ancestor
    mockCollectAncestors.mockResolvedValue([
      { listingId: PARENT_ID, name: 'Üst Kuruluş', orgKind: 'holding' },
    ]);

    // getBrandProducts returns id-bearing cards (GSI4 projection — no orgKind).
    // batchGetCards returns the enriched full cards with orgKind.
    const childCard = aCard(CHILD_ID, 'Demirçe', 'brand');
    mockGetBrandProducts.mockResolvedValue([childCard]);
    mockBatchGetCards.mockResolvedValue([childCard]);

    const { getByTestId, getByText } = renderScreen();

    // Ownership ladder renders for parent chain
    await waitFor(() => {
      expect(getByTestId('ownership-ladder')).toBeTruthy();
    });

    // Parent name visible (in ladder) — name is embedded in TierChip combined text (e.g. "Holding · Üst Kuruluş")
    expect(getByTestId(`ladder-node-${PARENT_ID}`)).toBeTruthy();
    expect(getByText(/Üst Kuruluş/)).toBeTruthy();

    // Company roster renders for subsidiaries only
    expect(getByTestId('company-roster')).toBeTruthy();

    // Child name visible (in roster)
    expect(getByText('Demirçe')).toBeTruthy();
  });

  it('subsidiary row shows a tier-chip for brand entityType', async () => {
    mockGetCatalogListing.mockResolvedValue(aNode(LISTING_ID, 'Güç Holding', 'holding'));

    mockCollectAncestors.mockResolvedValue([
      { listingId: PARENT_ID, name: 'Üst Kuruluş', orgKind: 'holding' },
    ]);

    const childCard = aCard(CHILD_ID, 'Demirçe', 'brand');
    mockGetBrandProducts.mockResolvedValue([childCard]);
    mockBatchGetCards.mockResolvedValue([childCard]);

    const { getByTestId } = renderScreen();

    await waitFor(() => {
      expect(getByTestId('company-roster')).toBeTruthy();
    });

    // A tier-chip badge should appear for the 'brand' entity_type subsidiary
    expect(getByTestId('tier-chip-brand')).toBeTruthy();
  });

  it('subsidiary row shows tier-chip-company when card carries orgKind=company', async () => {
    mockGetCatalogListing.mockResolvedValue(aNode(LISTING_ID, 'Güç Holding', 'holding'));

    mockCollectAncestors.mockResolvedValue([
      { listingId: PARENT_ID, name: 'Üst Kuruluş', orgKind: 'holding' },
    ]);

    // getBrandProducts returns a GSI4 stub (no orgKind in projection).
    // batchGetCards returns the enriched card with orgKind='company' —
    // this is what drives the tier chip to 'company' instead of 'brand'.
    const gsi4Stub = aCard(CHILD_COMPANY_ID, 'Demirçe A.Ş.', 'brand');
    const enrichedCard = aCard(CHILD_COMPANY_ID, 'Demirçe A.Ş.', 'brand', 'company');
    mockGetBrandProducts.mockResolvedValue([gsi4Stub]);
    mockBatchGetCards.mockResolvedValue([enrichedCard]);

    const { getByTestId } = renderScreen();

    await waitFor(() => {
      expect(getByTestId('company-roster')).toBeTruthy();
    });

    // orgKind='company' takes priority over entityType='brand' in tierOf
    expect(getByTestId('tier-chip-company')).toBeTruthy();
  });

  it('does NOT render company-roster for a normal brand node with no children', async () => {
    // Regular brand node (no orgKind = company/holding)
    mockGetCatalogListing.mockResolvedValue(aNode(LISTING_ID, 'Tevo', 'brand'));

    // No ancestors
    mockCollectAncestors.mockResolvedValue([]);

    // getBrandProducts should NOT be called, but guard against it anyway
    mockGetBrandProducts.mockResolvedValue([]);

    const { queryByTestId } = renderScreen();

    // Give effects time to resolve
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });

    expect(queryByTestId('company-roster')).toBeNull();
  });

  it('does NOT render company-roster for company node when getBrandProducts returns no children', async () => {
    mockGetCatalogListing.mockResolvedValue(aNode(LISTING_ID, 'Demirçe A.Ş.', 'company'));

    mockCollectAncestors.mockResolvedValue([]);

    mockGetBrandProducts.mockResolvedValue([]);

    const { queryByTestId } = renderScreen();

    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });

    expect(queryByTestId('company-roster')).toBeNull();
  });

  it('does NOT render ownership-ladder for a lone holding node (no parents)', async () => {
    // Holding node with subsidiaries but NO parent ancestors
    mockGetCatalogListing.mockResolvedValue(aNode(LISTING_ID, 'Güç Holding', 'holding'));

    mockCollectAncestors.mockResolvedValue([]); // no parents

    const childCard = aCard(CHILD_ID, 'Demirçe', 'brand');
    mockGetBrandProducts.mockResolvedValue([childCard]);
    mockBatchGetCards.mockResolvedValue([childCard]);

    const { queryByTestId, getByTestId } = renderScreen();

    await waitFor(() => {
      expect(getByTestId('company-roster')).toBeTruthy();
    });

    // No ladder when there are no parents
    expect(queryByTestId('ownership-ladder')).toBeNull();
  });

  it('resets roster state on error — company-roster NOT rendered when collectAncestors throws (Bug W3)', async () => {
    // Simulate an orgKind=holding catalog node so the roster branch runs, but
    // collectAncestors throws — the inner catch must reset subsidiaries+parents.
    mockGetCatalogListing.mockResolvedValue(aNode(LISTING_ID, 'Güç Holding', 'holding'));
    mockCollectAncestors.mockRejectedValue(new Error('network error'));
    // getBrandProducts should NOT be reached (collectAncestors throws first)
    mockGetBrandProducts.mockResolvedValue([]);

    const { queryByTestId } = renderScreen();

    // Allow async effects to settle
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });

    // The catch block must have reset roster state — roster must NOT be visible
    expect(queryByTestId('company-roster')).toBeNull();
    expect(queryByTestId('ownership-ladder')).toBeNull();
  });

  it('renders ownership-ladder for a BRAND node with ancestors — leaf nodes show breadcrumb (scope fix)', async () => {
    // Bug: parents was only set inside the isOrgNode gate, so brand/product/business
    // nodes never showed the ownership ladder even when ancestors were computed.
    // Fix: setParents(ancestors) is now unconditional; setSubsidiaries stays org-only.
    mockGetCatalogListing.mockResolvedValue(aNode(LISTING_ID, 'Tevo', 'brand'));

    // Brand node has a parent company
    mockCollectAncestors.mockResolvedValue([
      { listingId: PARENT_ID, name: 'Demirçe A.Ş.', orgKind: 'company' },
    ]);

    // getBrandProducts should NOT be called for a brand (not org node)
    mockGetBrandProducts.mockResolvedValue([]);

    const { getByTestId, queryByTestId } = renderScreen();

    // Ownership ladder must render because the brand has a parent
    await waitFor(() => {
      expect(getByTestId('ownership-ladder')).toBeTruthy();
    });

    // Company roster must NOT render (brand has no subsidiaries)
    expect(queryByTestId('company-roster')).toBeNull();
  });
});
