import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react-native';

// Storefront photos (content_type='listing_photo') have no author user, so the
// control must render in a report-only mode (no Block). Reviews/facts keep Block.
// jest hoists jest.mock above the file, so factory refs must be `mock`-prefixed.

jest.mock('@/src/theme/ThemeContext', () => ({
  useTheme: () => ({ colors: new Proxy({}, { get: () => '#000' }) }),
}));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
const mockAuth = { user: { id: 'viewer' } as { id: string } | null };
jest.mock('@/src/store/auth', () => ({ useAuthStore: () => ({ user: mockAuth.user }) }));
jest.mock('@/src/services/database', () => ({
  DatabaseService: { reportContent: jest.fn(), blockUser: jest.fn() },
}));

import ContentReportControl from '../ContentReportControl';

beforeEach(() => {
  mockPush.mockReset();
  mockAuth.user = { id: 'viewer' };
});

describe('ContentReportControl', () => {
  it('is report-only (no Block) for an author-less storefront photo', () => {
    render(<ContentReportControl contentType="listing_photo" contentId="p1" />);
    fireEvent.press(screen.getByTestId('moderation-trigger-listing_photo-p1'));
    expect(screen.getByTestId('moderation-report')).toBeTruthy();
    expect(screen.queryByTestId('moderation-block')).toBeNull();
  });

  it('offers Block when the author is known (review/fact)', () => {
    render(<ContentReportControl contentType="review" contentId="r1" authorId="someoneElse" />);
    fireEvent.press(screen.getByTestId('moderation-trigger-review-r1'));
    expect(screen.getByTestId('moderation-block')).toBeTruthy();
  });

  it('renders nothing on the viewer own content', () => {
    render(<ContentReportControl contentType="review" contentId="r1" authorId="viewer" />);
    expect(screen.queryByTestId('moderation-trigger-review-r1')).toBeNull();
  });
});
