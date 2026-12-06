import { renderWithProviders, fireEvent } from '../../../test/render';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));

// Stop supabase.ts from throwing at module load (no env under jest):
jest.mock('@/src/services/supabase', () => ({ supabase: { from: jest.fn(), auth: {}, storage: {} } }));
// Avoid loading the real DynamoDB/search signer chain database.ts pulls in:
jest.mock('@/src/services/database', () => ({ DatabaseService: { deleteReview: jest.fn(), deleteFact: jest.fn() } }));
jest.mock('@/src/store/auth', () => ({ useAuthStore: () => ({ user: { id: 'u1' } }) }));

import { ContributionCard } from '../activity';

beforeEach(() => { mockPush.mockClear(); });

it('unlocked review: edit pushes to the review edit route with params', () => {
  const item = { id: 'r1', type: 'review', listing_id: 'l1', rating: 4, content: 'Hello', review_votes: [{ count: 0 }] };
  const { getByText } = renderWithProviders(<ContributionCard item={item} onDelete={jest.fn()} />);
  fireEvent.press(getByText(/Düzenle|Edit/));
  expect(mockPush).toHaveBeenCalledWith(expect.objectContaining({
    pathname: '/business/[id]/review',
    params: expect.objectContaining({ id: 'l1', reviewId: 'r1', content: 'Hello' }),
  }));
});

it('locked review (has votes): edit press shows locked alert, no push', () => {
  const item = { id: 'r1', type: 'review', listing_id: 'l1', rating: 4, content: 'Hello', review_votes: [{ count: 3 }] };
  const { getByText } = renderWithProviders(<ContributionCard item={item} onDelete={jest.fn()} />);
  fireEvent.press(getByText(/Düzenle|Edit/));
  expect(mockPush).not.toHaveBeenCalled();
});

it('unlocked fact: edit pushes to the fact edit route with params', () => {
  const item = { id: 'f1', type: 'fact', listing_id: 'l1', statement: 'Some fact', category: 'safety', verification_status: 'pending', fact_checks: [{ count: 0 }], fact_votes: [{ count: 0 }] };
  const { getByText } = renderWithProviders(<ContributionCard item={item} onDelete={jest.fn()} />);
  fireEvent.press(getByText(/Düzenle|Edit/));
  expect(mockPush).toHaveBeenCalledWith(expect.objectContaining({
    pathname: '/business/[id]/fact',
    params: expect.objectContaining({ id: 'l1', factId: 'f1', statement: 'Some fact', category: 'safety' }),
  }));
});
