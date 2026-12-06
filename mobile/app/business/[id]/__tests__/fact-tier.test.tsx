/**
 * Tier-picker tests for the report-fact modal (Phase 3 §3a).
 *
 * Asserts:
 *   1) default submit goes against the current node id (n1)
 *   2) opting up to an ancestor writes the fact against the ancestor id (a1)
 *   3) when there are no ancestors, no tier-picker is rendered
 *
 * Mock pattern follows claim.test.tsx (same directory).
 */

import React from 'react';
import { renderWithProviders, fireEvent, waitFor, act } from '../../../../test/render';
import { aUser } from '../../../../test/factories';
import ReportFactScreen from '../fact';

const LISTING_ID = 'n1';
const ANCESTOR_ID = 'a1';

// ---------------------------------------------------------------------------
// Shared mock refs
// ---------------------------------------------------------------------------
let mockBack = jest.fn();
let mockSubmitFact = jest.fn();
let mockUpdateFact = jest.fn();
let mockGetCatalogListing = jest.fn();
let mockCollectAncestors = jest.fn();
let mockUser: any = aUser({ id: 'user-abc', reputation_score: 200 });
// Mutable search-params so individual tests can inject factId for edit mode
let mockSearchParams: Record<string, string> = { id: LISTING_ID };

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

// Supabase — must be mocked before AppDataContext initialises a real client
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
  useRouter: () => ({ back: mockBack, push: jest.fn() }),
  useLocalSearchParams: () => mockSearchParams,
}));

jest.mock('@/src/store/auth', () => ({
  useAuthStore: () => ({ user: mockUser }),
}));

jest.mock('@/src/services/database', () => ({
  DatabaseService: {
    submitFact: (...args: any[]) => mockSubmitFact(...args),
    updateFact: (...args: any[]) => mockUpdateFact(...args),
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

// Ionicons — avoid font loading issues (also mocked globally in jest.setup.js,
// but restated here for clarity and per-test override safety)
jest.mock('@expo/vector-icons', () => ({
  Ionicons: () => null,
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
/** Minimal catalog node returned by getCatalogListing */
function aNode(id: string, name: string, orgKind = 'brand') {
  return { id, name, orgKind, entityType: 'brand', owners: [] };
}

/**
 * Fill the minimum required fields on the fact form so the submit
 * button becomes enabled: statement (≥20 chars), one category,
 * truth-guarantee checkbox.
 */
async function fillAndSubmit(getByTestId: (id: string) => any) {
  await act(async () => {
    fireEvent.changeText(
      getByTestId('fact-statement'),
      'A verifiable fact of at least 20 characters.'
    );
    fireEvent.press(getByTestId('fact-category-safety'));
    fireEvent.press(getByTestId('fact-truth-guarantee'));
  });
  await act(async () => {
    fireEvent.press(getByTestId('fact-submit'));
  });
}

function renderFactScreen() {
  return renderWithProviders(<ReportFactScreen />);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
beforeEach(() => {
  jest.clearAllMocks();
  mockUser = aUser({ id: 'user-abc', reputation_score: 200 });
  mockSearchParams = { id: LISTING_ID }; // reset to create mode each test
  mockSubmitFact.mockResolvedValue({ id: 'fact-new' });
  mockUpdateFact.mockResolvedValue({ id: 'fact-updated' });
  // Default: current node resolves, one ancestor exists
  mockGetCatalogListing.mockResolvedValue(aNode(LISTING_ID, 'Tevo'));
  mockCollectAncestors.mockResolvedValue([
    { listingId: ANCESTOR_ID, name: 'Demirçe', orgKind: 'company' },
  ]);
});

describe('ReportFactScreen — tier picker', () => {
  it('defaults to current node and submits against it', async () => {
    const { getByTestId } = renderFactScreen();

    // Wait for the tier picker to appear (ancestors resolved)
    await waitFor(() => {
      expect(getByTestId('tier-picker')).toBeTruthy();
    });

    // Each option renders a TierChip — current node (brand orgKind/entityType) → tier-chip-brand
    expect(getByTestId('tier-chip-brand')).toBeTruthy();
    // The ancestor option (company orgKind) → tier-chip-company
    expect(getByTestId('tier-chip-company')).toBeTruthy();

    await fillAndSubmit(getByTestId);

    await waitFor(() => {
      expect(mockSubmitFact).toHaveBeenCalledWith(
        expect.objectContaining({ listingId: LISTING_ID })
      );
    });
  });

  it('opting up to an ancestor writes the fact against the ancestor id', async () => {
    const { getByTestId } = renderFactScreen();

    // Wait for ancestor option to appear
    await waitFor(() => {
      expect(getByTestId(`tier-option-${ANCESTOR_ID}`)).toBeTruthy();
    });

    // Select the ancestor
    await act(async () => {
      fireEvent.press(getByTestId(`tier-option-${ANCESTOR_ID}`));
    });

    await fillAndSubmit(getByTestId);

    await waitFor(() => {
      expect(mockSubmitFact).toHaveBeenCalledWith(
        expect.objectContaining({ listingId: ANCESTOR_ID })
      );
    });
  });

  it('no ancestors -> no tier-picker rendered, submits against current node', async () => {
    mockCollectAncestors.mockResolvedValue([]);

    const { queryByTestId, getByTestId } = renderFactScreen();

    // Give the effect time to resolve (no ancestors)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    expect(queryByTestId('tier-picker')).toBeNull();

    await fillAndSubmit(getByTestId);

    await waitFor(() => {
      expect(mockSubmitFact).toHaveBeenCalledWith(
        expect.objectContaining({ listingId: LISTING_ID })
      );
    });
  });

  it('edit mode: tier-picker is NOT rendered even when ancestors exist (Bug W2)', async () => {
    // Put the screen into edit mode by supplying a factId param
    mockSearchParams = {
      id: LISTING_ID,
      factId: 'existing-fact-id',
      statement: 'An existing fact statement that is long enough.',
      category: 'safety',
    };

    // ancestors are present — without the fix the picker would appear
    mockCollectAncestors.mockResolvedValue([
      { listingId: ANCESTOR_ID, name: 'Demirçe', orgKind: 'company' },
    ]);

    const { queryByTestId } = renderFactScreen();

    // Allow any async effects to settle
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    // Tier picker must NOT be rendered in edit mode
    expect(queryByTestId('tier-picker')).toBeNull();

    // getCatalogListing should NOT have been called (effect skipped in edit mode)
    expect(mockGetCatalogListing).not.toHaveBeenCalled();
  });
});
