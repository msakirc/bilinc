import { pickHeroPhoto, heroView } from '../listingPhotos';
import type { ListingPhoto } from '../../types';

const photo = (over: Partial<ListingPhoto> = {}): ListingPhoto => ({
  id: 'p1',
  listing_id: 'l1',
  uploaded_by: 'sys',
  url: 'https://cdn.example/p1.jpg',
  source: 'panoramax',
  attribution: 'Ali Veli, CC BY-SA 4.0 — Panoramax (https://p.x/1)',
  is_primary: false,
  status: 'active',
  sort_order: 0,
  created_at: '2026-07-11',
  ...over,
});

describe('pickHeroPhoto', () => {
  it('returns null when there are no photos and no fallback', () => {
    expect(pickHeroPhoto([], undefined)).toBeNull();
  });

  it('uses the DynamoDB serving fallback url (no attribution, no id) when no rows', () => {
    expect(pickHeroPhoto([], 'https://serving/x.jpg')).toEqual({
      id: null,
      url: 'https://serving/x.jpg',
      attribution: null,
    });
  });

  it('prefers a listing_photos row over the serving fallback and exposes its id', () => {
    const r = pickHeroPhoto([photo({ id: 'row-1', url: 'https://cdn/a.jpg' })], 'https://serving/x.jpg');
    expect(r!.url).toBe('https://cdn/a.jpg');
    expect(r!.id).toBe('row-1');
  });

  it('picks the is_primary row over the first row', () => {
    const r = pickHeroPhoto(
      [photo({ id: 'a', url: 'https://cdn/a.jpg' }), photo({ id: 'b', url: 'https://cdn/b.jpg', is_primary: true })],
      undefined,
    );
    expect(r!.url).toBe('https://cdn/b.jpg');
  });

  it('carries the row attribution through, null for user photos', () => {
    expect(pickHeroPhoto([photo()], undefined)!.attribution).toContain('CC BY-SA 4.0');
    expect(pickHeroPhoto([photo({ source: 'user', attribution: null })], undefined)!.attribution).toBeNull();
  });
});

describe('heroView', () => {
  const rowHero = { id: 'row-1', url: 'https://cdn/row.jpg', attribution: 'geovelo, CC-BY-SA 4.0 — Panoramax (https://p.x/1)' };

  it('before fallback: exposes row url/attribution/report id', () => {
    const v = heroView(rowHero, 'https://serving/x.jpg', false);
    expect(v.url).toBe('https://cdn/row.jpg');
    expect(v.attribution).toBe(rowHero.attribution);
    expect(v.reportId).toBe('row-1');
    expect(v.canFallback).toBe(true);
  });

  it('after fallback: serving url, DROPS attribution + report id', () => {
    const v = heroView(rowHero, 'https://serving/x.jpg', true);
    expect(v.url).toBe('https://serving/x.jpg');
    expect(v.attribution).toBeNull();
    expect(v.reportId).toBeNull();
    expect(v.canFallback).toBe(false);
  });

  it('no fallback when serving equals row url / no serving / serving-only hero', () => {
    expect(heroView({ ...rowHero, url: 'https://same/x.jpg' }, 'https://same/x.jpg', false).canFallback).toBe(false);
    expect(heroView(rowHero, undefined, false).canFallback).toBe(false);
    expect(heroView({ id: null, url: 'https://serving/x.jpg', attribution: null }, 'https://serving/x.jpg', false).canFallback).toBe(false);
  });

  it('undefined url for a null hero', () => {
    expect(heroView(null, undefined, false).url).toBeUndefined();
  });
});
