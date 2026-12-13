-- ============================================================
-- Add 4 L2 business categories to close the top catalog taxonomy gaps
-- (florist / gift shop / sporting goods / hobby-crafts). These had no Bilinç
-- bucket, so ~5% of commercial catalog listings mapped to no category_slug.
-- Mirrors the inserts added to db/categories_seed.sql (source of truth for a
-- fresh seed); this file is the idempotent migration for the already-seeded
-- PROD categories table. Apply AFTER categories_seed.sql. Safe to re-run.
-- Pairs with mobile/py/catalog_categories.py (raw category -> slug map).
-- ============================================================

BEGIN;

INSERT INTO categories (slug, name, name_en, icon, parent_id, allowed_types, sort_order)
VALUES ('cicekci', 'Çiçekçi', 'Florist', 'flower',
  (SELECT id FROM categories WHERE slug = 'ev-yasam'),
  '{business}', 13)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO categories (slug, name, name_en, icon, parent_id, allowed_types, sort_order)
VALUES ('hediyelik', 'Hediyelik Eşya', 'Gift Shop', 'gift',
  (SELECT id FROM categories WHERE slug = 'ev-yasam'),
  '{business}', 14)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO categories (slug, name, name_en, icon, parent_id, allowed_types, sort_order)
VALUES ('spor-magazasi', 'Spor Mağazası', 'Sporting Goods Store', 'basketball',
  (SELECT id FROM categories WHERE slug = 'spor-outdoor'),
  '{business,brand}', 7)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO categories (slug, name, name_en, icon, parent_id, allowed_types, sort_order)
VALUES ('hobi', 'Hobi & El Sanatları', 'Hobby & Crafts', 'color-palette',
  (SELECT id FROM categories WHERE slug = 'eglence'),
  '{business}', 9)
ON CONFLICT (slug) DO NOTHING;

-- Owner-approved L2 promotions (2026-07-09): 7 raw categories promoted from Diğer buckets
-- to their own precise L2 slugs. Mirrors inserts added to db/categories_seed.sql.
INSERT INTO categories (slug, name, name_en, icon, parent_id, allowed_types, sort_order)
VALUES ('medikal-malzeme', 'Medikal Malzeme', 'Medical Supplies', 'medkit',
  (SELECT id FROM categories WHERE slug = 'saglik-guzellik'),
  '{business}', 13)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO categories (slug, name, name_en, icon, parent_id, allowed_types, sort_order)
VALUES ('muzik-aletleri', 'Müzik Aletleri', 'Musical Instruments', 'musical-notes',
  (SELECT id FROM categories WHERE slug = 'eglence'),
  '{business}', 10)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO categories (slug, name, name_en, icon, parent_id, allowed_types, sort_order)
VALUES ('muzik-market', 'Müzik & DVD', 'Music & DVD Store', 'disc',
  (SELECT id FROM categories WHERE slug = 'eglence'),
  '{business}', 11)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO categories (slug, name, name_en, icon, parent_id, allowed_types, sort_order)
VALUES ('parti-kostum', 'Parti & Kostüm', 'Party & Costume', 'sparkles',
  (SELECT id FROM categories WHERE slug = 'eglence'),
  '{business}', 12)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO categories (slug, name, name_en, icon, parent_id, allowed_types, sort_order)
VALUES ('av-malzemeleri', 'Av & Silah Malzemeleri', 'Hunting & Firearms', 'trail-sign',
  (SELECT id FROM categories WHERE slug = 'spor-outdoor'),
  '{business}', 8)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO categories (slug, name, name_en, icon, parent_id, allowed_types, sort_order)
VALUES ('guvenlik-sistemleri', 'Güvenlik Sistemleri', 'Security Systems', 'shield-checkmark',
  (SELECT id FROM categories WHERE slug = 'hizmetler'),
  '{business}', 11)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO categories (slug, name, name_en, icon, parent_id, allowed_types, sort_order)
VALUES ('karavan-alani', 'Karavan Alanı', 'RV Park', 'bonfire',
  (SELECT id FROM categories WHERE slug = 'konaklama-seyahat'),
  '{business}', 5)
ON CONFLICT (slug) DO NOTHING;

-- "Diğer" (Other) catch-alls — one per L1 (sort 99 = last). Home for catalog
-- businesses that fit no precise L2 slug but DO belong to an L1 parent, so they
-- show as "Diğer <L1>" instead of category-less. Driven by
-- catalog_categories.parent_bucket_slug(). Mirrors db/categories_seed.sql.
INSERT INTO categories (slug, name, name_en, icon, parent_id, allowed_types, sort_order) VALUES
  ('yiyecek-diger',   'Diğer Yiyecek & İçecek',     'Other Food & Beverage',        'ellipsis-horizontal', (SELECT id FROM categories WHERE slug = 'yiyecek-icecek'),    '{business}', 99),
  ('saglik-diger',    'Diğer Sağlık & Güzellik',    'Other Health & Beauty',        'ellipsis-horizontal', (SELECT id FROM categories WHERE slug = 'saglik-guzellik'),   '{business}', 99),
  ('moda-diger',      'Diğer Moda',                 'Other Fashion',                'ellipsis-horizontal', (SELECT id FROM categories WHERE slug = 'moda'),             '{business}', 99),
  ('ev-diger',        'Diğer Ev & Yaşam',           'Other Home & Living',          'ellipsis-horizontal', (SELECT id FROM categories WHERE slug = 'ev-yasam'),         '{business}', 99),
  ('teknoloji-diger', 'Diğer Teknoloji',            'Other Technology',             'ellipsis-horizontal', (SELECT id FROM categories WHERE slug = 'teknoloji'),        '{business}', 99),
  ('otomotiv-diger',  'Diğer Otomotiv',             'Other Automotive',             'ellipsis-horizontal', (SELECT id FROM categories WHERE slug = 'otomotiv'),         '{business}', 99),
  ('egitim-diger',    'Diğer Eğitim',               'Other Education',              'ellipsis-horizontal', (SELECT id FROM categories WHERE slug = 'egitim'),           '{business}', 99),
  ('eglence-diger',   'Diğer Eğlence',              'Other Entertainment',          'ellipsis-horizontal', (SELECT id FROM categories WHERE slug = 'eglence'),          '{business}', 99),
  ('spor-diger',      'Diğer Spor & Outdoor',       'Other Sports & Outdoor',       'ellipsis-horizontal', (SELECT id FROM categories WHERE slug = 'spor-outdoor'),      '{business}', 99),
  ('hizmetler-diger', 'Diğer Hizmetler',            'Other Services',               'ellipsis-horizontal', (SELECT id FROM categories WHERE slug = 'hizmetler'),        '{business}', 99),
  ('konaklama-diger', 'Diğer Konaklama & Seyahat',  'Other Accommodation & Travel', 'ellipsis-horizontal', (SELECT id FROM categories WHERE slug = 'konaklama-seyahat'), '{business}', 99),
  ('bebek-diger',     'Diğer Bebek & Evcil',        'Other Baby & Pets',            'ellipsis-horizontal', (SELECT id FROM categories WHERE slug = 'bebek-evcil'),      '{business}', 99)
ON CONFLICT (slug) DO NOTHING;

-- Refresh the browse-count materialized view so the new categories surface.
REFRESH MATERIALIZED VIEW category_stats;

COMMIT;
