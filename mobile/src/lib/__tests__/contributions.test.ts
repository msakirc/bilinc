import { isContributionLocked } from '../contributions';

describe('isContributionLocked', () => {
  it('review: unlocked when no votes', () => {
    expect(isContributionLocked({ type: 'review', review_votes: [{ count: 0 }] })).toBe(false);
    expect(isContributionLocked({ type: 'review' })).toBe(false);
  });

  it('review: locked once any review_votes row exists', () => {
    expect(isContributionLocked({ type: 'review', review_votes: [{ count: 1 }] })).toBe(true);
  });

  it('fact: unlocked when pending and no votes', () => {
    expect(isContributionLocked({
      type: 'fact', verification_status: 'pending',
      fact_checks: [{ count: 0 }], fact_votes: [{ count: 0 }],
    })).toBe(false);
  });

  it('fact: locked when not pending', () => {
    expect(isContributionLocked({ type: 'fact', verification_status: 'verified' })).toBe(true);
  });

  it('fact: locked when a fact_check vote exists', () => {
    expect(isContributionLocked({
      type: 'fact', verification_status: 'pending', fact_checks: [{ count: 1 }],
    })).toBe(true);
  });

  it('fact: locked when a fact_vote exists', () => {
    expect(isContributionLocked({
      type: 'fact', verification_status: 'pending', fact_votes: [{ count: 1 }],
    })).toBe(true);
  });

  it('fact: missing verification_status fails safe (locked)', () => {
    expect(isContributionLocked({ type: 'fact' })).toBe(true);
  });
});
