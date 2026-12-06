#!/usr/bin/env python3
"""
Bilinc -- shared catalog primitives for the multi-source ingest pipeline.

Strategy (2026-06-20): Supabase + Turso are PAUSED. There is no primary catalog.
Every scraper fetches whatever is commercially-free, writes a NORMALISED record
to a local file (DB-independent), and a single merge step (`merge-catalog.py`)
dedupes across ALL sources into a canonical per-entity-type catalog. A loader
(later, when the DB is back) pushes the merged output.

    scraper_A ─┐
    scraper_B ─┼─►  data/raw/<source>.jsonl  ──►  merge-catalog.py  ──►  data/catalog/<type>.jsonl
    scraper_C ─┘        (one record per row)          (union-find dedup)      (one record per real entity)

This module = the shared contract: the normalised record shape, the local sink,
and the text/geo helpers the dedup engine reuses. Pure stdlib — no scraper needs
a new dependency to adopt it.
"""

import re
import json
import math
import uuid
import unicodedata
from functools import lru_cache
from pathlib import Path

# Stable uuid5 namespace for canonical ids. NEVER change this value -- it would
# re-id the entire catalog. Shared by the live resolver (_mint) and the offline
# backfill (canonical_id_for) so a go-forward scrape and a full rebuild agree.
NAMESPACE = uuid.UUID("6f4a1e2c-1d3b-4a5c-9e7f-0a1b2c3d4e5f")

DATA_DIR = Path(__file__).parent / "data"
RAW_DIR = DATA_DIR / "raw"
CATALOG_DIR = DATA_DIR / "catalog"

# Entity types. dedup key strategy differs per type (see merge-catalog.py).
ENTITY_BUSINESS = "business"   # POIs: shops, restaurants, venues (FSQ/Overture/OSM/NSI)
ENTITY_PRODUCT = "product"     # packaged goods w/ barcode (Open*Facts)
ENTITY_BRAND = "brand"         # companies/brands (Wikidata/NSI)
ENTITY_WORK = "work"           # creative works: games, music, film (RAWG/MusicBrainz)
ENTITY_TYPES = {ENTITY_BUSINESS, ENTITY_PRODUCT, ENTITY_BRAND, ENTITY_WORK}

# Strong identity keys. Two records sharing ANY of these = the same entity,
# regardless of type-specific fuzzy logic. Add new key names here as sources grow.
STRONG_KEYS = ("gtin", "mbid", "wikidata", "gers", "fsq", "osm")

# Keys that identify a BRAND/operator, not a specific physical place. On a business POI
# they come from `brand:wikidata` / `operator:wikidata` (or a known-brand resolver) and
# name the chain, not the branch -- so using one as a business identity collapses every
# same-brand branch AND the brand entity into one blob via the uncapped strong-key union.
# Identity-bearing only for the ABSTRACT types (brand/product/work); for a business the
# location ids (gers/fsq/osm) are identity. See identity_keys().
BRAND_LEVEL_KEYS = frozenset({"wikidata"})


def identity_keys(entity_type, keys) -> dict:
    """The strong keys that identify THIS record. For a business, drop brand-level keys
    (wikidata) so a chain QID never merges distinct branches or pulls a brand entity into
    a POI cluster. Abstract types (brand/product/work) keep every key."""
    if not keys:
        return {}
    if entity_type == ENTITY_BUSINESS:
        return {k: v for k, v in keys.items() if k not in BRAND_LEVEL_KEYS}
    return dict(keys)

TR_MAP = {
    'ş': 's', 'Ş': 'S', 'ı': 'i', 'İ': 'I', 'ğ': 'g', 'Ğ': 'G',
    'ü': 'u', 'Ü': 'U', 'ö': 'o', 'Ö': 'O', 'ç': 'c', 'Ç': 'C',
}

# Python str.lower() decomposes 'İ' (U+0130) into 'i' + U+0307 (COMBINING DOT ABOVE),
# a two-char sequence. When tr_fold runs AFTER .lower() (name_tokens/slugify), TR_MAP's
# precomposed 'İ' rule never fires and the stray U+0307 survives -- name_tokens' regex
# then splits the word on it (İstanbul -> 'i stanbul' -> the 'stanbul' fragment). Strip it.
# NFC composition below can't recompose 'i' + U+0307 (no precomposed lowercase form; the
# only precomposed dotted-I is the *capital* İ), so the explicit strip is still required.
_COMBINING_DOT_ABOVE = chr(0x0307)


def tr_fold(s: str) -> str:
    # NFC first: some source feeds (e.g. ~800 Overture names) carry DECOMPOSED Turkish
    # letters -- 'ç' as c + U+0327, 'ü' as u + U+0308, etc. Left decomposed, TR_MAP's
    # precomposed rules miss them and name_tokens' regex splits the word on the combining
    # mark (same fragment bug as capital-İ). NFC recomposes them so TR_MAP can fold.
    s = unicodedata.normalize('NFC', s)
    for tr, en in TR_MAP.items():
        s = s.replace(tr, en)
    return s.replace(_COMBINING_DOT_ABOVE, '')


def slugify(name: str) -> str:
    slug = tr_fold(name.lower())
    slug = re.sub(r'[^a-z0-9\s-]', '', slug)
    slug = re.sub(r'[\s_]+', '-', slug)
    slug = re.sub(r'-+', '-', slug).strip('-')[:60]
    return slug


def name_tokens(name: str) -> set:
    folded = tr_fold((name or "").lower())
    folded = re.sub(r'[^a-z0-9\s]', ' ', folded)
    return {t for t in folded.split() if len(t) > 1}


def name_jaccard(a: str, b: str) -> float:
    ta, tb = name_tokens(a), name_tokens(b)
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / len(ta | tb)


# --- place-name qualification (civic/public POIs) -------------------------
# Catalog sources (Overture/OSM) carry civic POIs under their bare generic name
# -- hundreds of rows literally named "Kaymakamlık" / "Belediye" with nothing to
# tell them apart on a list. When the source DOES know the row's district (ilçe),
# qualify the name with it ("Kaymakamlık" + "Konak" -> "Konak Kaymakamlığı") so the
# entity is self-differentiating in search, with no extra display data needed.
#
# Keys are tr_fold+lowercased bare terms; values are the Turkish genitive form
# that follows a district name. Only DISTRICT-level offices live here -- province
# offices (valilik) would be mis-qualified by an ilçe, so they're omitted.
CIVIC_PLACE_TERMS = {
    "kaymakamlik": "Kaymakamlığı",
    "kaymakamligi": "Kaymakamlığı",
    "belediye": "Belediyesi",
    "belediyesi": "Belediyesi",
    "belediye baskanligi": "Belediye Başkanlığı",
    "muhtarlik": "Muhtarlığı",
    "muhtarligi": "Muhtarlığı",
    "adliye": "Adliyesi",
    "adliyesi": "Adliyesi",
    "nufus mudurlugu": "Nüfus Müdürlüğü",
    "ilce nufus mudurlugu": "Nüfus Müdürlüğü",
    "emniyet mudurlugu": "Emniyet Müdürlüğü",
    "ilce emniyet mudurlugu": "Emniyet Müdürlüğü",
    "ilce milli egitim mudurlugu": "İlçe Milli Eğitim Müdürlüğü",
    "ilce saglik mudurlugu": "İlçe Sağlık Müdürlüğü",
    "ilce tarim mudurlugu": "İlçe Tarım Müdürlüğü",
}

# Structural words that trail an otherwise-bare civic name ("Kaymakamlık Binası").
# Stripped before lookup so the qualifier still fires.
_CIVIC_TRAILING = (" binasi", " hizmet binasi", " ek binasi", " yerleskesi")


def qualify_place_name(name: str, district: str | None) -> str:
    """District-qualify a bare civic place name; return others unchanged.

    "Kaymakamlık" + "Konak" -> "Konak Kaymakamlığı". A no-op unless `name` is
    (essentially) one of CIVIC_PLACE_TERMS. Idempotent: if the district is already
    in the name, returns it untouched, so re-runs never double-prefix.
    """
    if not name or not district:
        return name
    folded = tr_fold(name).lower().strip()
    dist = district.strip()
    if not dist or tr_fold(dist).lower() in folded:
        return name
    core = folded
    for suffix in _CIVIC_TRAILING:
        if core.endswith(suffix):
            core = core[: -len(suffix)].strip()
            break
    qualified = CIVIC_PLACE_TERMS.get(core)
    return f"{dist} {qualified}" if qualified else name


def index_districts(districts) -> dict:
    """Build {city_code: {folded_district_name: slug}} from district rows.

    districts: iterable of mappings with code/name/slug (the `districts` table).
    """
    idx: dict = {}
    for d in districts:
        code = d.get("code") or d.get("city_code")
        nm = d.get("name")
        if code and nm:
            idx.setdefault(str(code), {})[tr_fold(nm).lower().strip()] = d.get("slug")
    return idx


def resolve_district_slug(idx: dict, city_code, district_name) -> str | None:
    """Match a free-form district name to its slug within a city, or None."""
    if not city_code or not district_name:
        return None
    return idx.get(str(city_code), {}).get(tr_fold(district_name).lower().strip())


# 81 Turkish provinces by plate code. Lets offline scrapers resolve a source's
# province NAME (Overture `region`, OSM is_in, ...) to the catalog city_code with
# no DB round-trip — without it, geocoded POIs land in the catalog city-less and a
# search card has no locality to show.
_TR_PROVINCE_NAMES = {
    "01": "Adana", "02": "Adıyaman", "03": "Afyonkarahisar", "04": "Ağrı",
    "05": "Amasya", "06": "Ankara", "07": "Antalya", "08": "Artvin", "09": "Aydın",
    "10": "Balıkesir", "11": "Bilecik", "12": "Bingöl", "13": "Bitlis", "14": "Bolu",
    "15": "Burdur", "16": "Bursa", "17": "Çanakkale", "18": "Çankırı", "19": "Çorum",
    "20": "Denizli", "21": "Diyarbakır", "22": "Edirne", "23": "Elazığ",
    "24": "Erzincan", "25": "Erzurum", "26": "Eskişehir", "27": "Gaziantep",
    "28": "Giresun", "29": "Gümüşhane", "30": "Hakkari", "31": "Hatay",
    "32": "Isparta", "33": "Mersin", "34": "İstanbul", "35": "İzmir", "36": "Kars",
    "37": "Kastamonu", "38": "Kayseri", "39": "Kırklareli", "40": "Kırşehir",
    "41": "Kocaeli", "42": "Konya", "43": "Kütahya", "44": "Malatya", "45": "Manisa",
    "46": "Kahramanmaraş", "47": "Mardin", "48": "Muğla", "49": "Muş", "50": "Nevşehir",
    "51": "Niğde", "52": "Ordu", "53": "Rize", "54": "Sakarya", "55": "Samsun",
    "56": "Siirt", "57": "Sinop", "58": "Sivas", "59": "Tekirdağ", "60": "Tokat",
    "61": "Trabzon", "62": "Tunceli", "63": "Şanlıurfa", "64": "Uşak", "65": "Van",
    "66": "Yozgat", "67": "Zonguldak", "68": "Aksaray", "69": "Bayburt",
    "70": "Karaman", "71": "Kırıkkale", "72": "Batman", "73": "Şırnak", "74": "Bartın",
    "75": "Ardahan", "76": "Iğdır", "77": "Yalova", "78": "Karabük", "79": "Kilis",
    "80": "Osmaniye", "81": "Düzce",
}
_TR_PROVINCE_CODE = {tr_fold(n).lower(): c for c, n in _TR_PROVINCE_NAMES.items()}


def province_code(name) -> str | None:
    """Map a Turkish province NAME to its plate code ('İzmir' -> '35'), or None."""
    if not name:
        return None
    return _TR_PROVINCE_CODE.get(tr_fold(str(name)).lower().strip())


# Overture's `region` (il) is sparse, but many rows DO carry a `locality` (ilçe).
# The districts table is the single source of truth for ilçe->il, so resolve the
# city_code from the district name offline. district.sql lives one dir up (db/).
_DISTRICTS_SQL = Path(__file__).resolve().parent.parent / "db" / "districts.sql"


@lru_cache(maxsize=1)
def _district_province_index() -> dict:
    """Folded district name -> province plate code, ONLY for names unique to ONE
    province. District names repeat nationwide (e.g. 'Merkez', 'Çukurova' is fine
    but 'Merkez' is in dozens of ils); an ambiguous name maps to multiple codes, so
    we drop it -- never assign a wrong city. Parsed offline from db/districts.sql;
    returns {} if the file is absent (helper then no-ops)."""
    name_to_codes: dict = {}
    try:
        text = _DISTRICTS_SQL.read_text(encoding="utf-8")
    except OSError:
        return {}
    # Rows look like:  ('01', 'Aladağ', 'aladag'),
    for code, name in re.findall(r"\('(\d{2})',\s*'([^']*)'", text):
        key = tr_fold(name).lower().strip()
        if key:
            name_to_codes.setdefault(key, set()).add(code)
    return {k: next(iter(v)) for k, v in name_to_codes.items() if len(v) == 1}


def district_province_code(district_name) -> str | None:
    """Province plate code for an UNAMBIGUOUS Turkish district (ilçe) name
    ('Çeşme' -> '35'), else None. Use to backfill city_code when the source gives a
    district but no province. Ambiguous names (in >1 province) return None."""
    if not district_name:
        return None
    return _district_province_index().get(tr_fold(str(district_name)).lower().strip())


# Province centroids (plate code -> (lat, lon)) for the SPATIAL fallback: when a
# row has coordinates but no usable admin text. Turkey's 81 provinces tile the
# whole country, so EVERY coordinate resolves -- there is no business "outside a
# city". Nearest-centroid (great-circle) is approximate near province borders but
# exact enough at province granularity; mirrors osm-scraper-v2.find_nearest_city.
_TR_PROVINCE_CENTROIDS = {
    "01": (37.0, 35.3), "02": (37.8, 38.3), "03": (38.7, 30.5), "04": (39.7, 43.1),
    "05": (40.7, 35.8), "06": (39.9, 32.9), "07": (36.9, 30.7), "08": (41.2, 41.8),
    "09": (37.8, 27.8), "10": (39.6, 27.9), "11": (40.1, 30.0), "12": (39.1, 40.5),
    "13": (38.4, 42.1), "14": (40.7, 31.6), "15": (37.7, 30.3), "16": (40.2, 29.0),
    "17": (40.2, 26.4), "18": (40.6, 33.6), "19": (40.5, 34.9), "20": (37.8, 29.1),
    "21": (37.9, 40.2), "22": (41.7, 26.6), "23": (38.7, 39.2), "24": (39.8, 39.5),
    "25": (39.9, 41.3), "26": (39.8, 30.5), "27": (37.1, 37.4), "28": (40.9, 38.4),
    "29": (40.5, 39.5), "30": (37.6, 43.7), "31": (36.2, 36.2), "32": (37.8, 30.6),
    "33": (36.8, 34.6), "34": (41.0, 29.0), "35": (38.4, 27.1), "36": (40.6, 43.1),
    "37": (41.4, 33.8), "38": (38.7, 35.5), "39": (41.7, 27.2), "40": (39.1, 34.2),
    "41": (40.8, 29.9), "42": (37.9, 32.5), "43": (39.4, 29.9), "44": (38.4, 38.3),
    "45": (38.6, 27.4), "46": (37.6, 36.9), "47": (37.3, 40.7), "48": (37.2, 28.4),
    "49": (38.7, 41.5), "50": (38.6, 34.7), "51": (38.0, 34.7), "52": (41.0, 37.9),
    "53": (41.0, 40.5), "54": (40.7, 30.4), "55": (41.3, 36.3), "56": (37.9, 42.0),
    "57": (42.0, 35.2), "58": (39.8, 37.0), "59": (41.0, 27.5), "60": (40.3, 36.6),
    "61": (41.0, 39.7), "62": (39.1, 39.5), "63": (37.2, 38.8), "64": (38.7, 29.4),
    "65": (38.5, 43.4), "66": (39.8, 34.8), "67": (41.5, 31.8), "68": (38.4, 34.0),
    "69": (40.3, 40.2), "70": (37.2, 33.2), "71": (39.8, 33.5), "72": (37.9, 41.1),
    "73": (37.5, 42.5), "74": (41.6, 32.3), "75": (41.1, 42.7), "76": (39.9, 44.0),
    "77": (40.7, 29.3), "78": (41.2, 32.6), "79": (36.7, 37.1), "80": (37.1, 36.2),
    "81": (40.8, 31.2),
}


def province_code_from_latlon(lat, lon) -> str | None:
    """Nearest Turkish province plate code for a coordinate (41.0,29.0 -> '34'), or
    None if lat/lon are missing/invalid. The last-resort city_code fallback for rows
    with coordinates but no resolvable admin text -- every TR coordinate lands in
    some province, so this never leaves a geocoded row city-less."""
    if lat is None or lon is None:
        return None
    try:
        la, lo = float(lat), float(lon)
    except (TypeError, ValueError):
        return None
    best_code, best = None, float("inf")
    for code, (clat, clon) in _TR_PROVINCE_CENTROIDS.items():
        d = haversine_m(la, lo, clat, clon)
        if d < best:
            best, best_code = d, code
    return best_code


def haversine_m(lat1, lon1, lat2, lon2):
    R = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R * math.asin(math.sqrt(a))


# Sentinel values that masquerade as strong keys -- pandas NaN stringifies to
# "nan" (truthy), empty cells to "", etc. None of these identify an entity; if
# they survive, merge-catalog's strong-key union false-merges every record that
# carries one onto a single bogus cluster.
_KEY_SENTINELS = {"", "nan", "none", "null", "na", "n/a"}


def _clean_key_value(name: str, value) -> str | None:
    """Return a usable strong-key string, or None to drop the key.

    gtin is barcode-numeric (GTIN-8/12/13/14): strip the pandas float artifact
    ".0", then require 8-14 digits. Other keys (wikidata Q-ids, mbid UUIDs, osm
    ids) are free-form -- only the sentinel filter applies.
    """
    v = str(value).strip()
    if v.lower() in _KEY_SENTINELS:
        return None
    if name == "gtin":
        if v.endswith(".0"):          # numeric pandas column stringifies "123.0"
            v = v[:-2]
        if not (v.isdigit() and 8 <= len(v) <= 14):
            return None
    return v


def make_record(
    *, entity_type: str, source: str, source_id: str, name: str,
    keys: dict | None = None, lat=None, lon=None,
    public: dict | None = None, private: dict | None = None,
    aliases: list | None = None, attrs: dict | None = None,
) -> dict:
    """Build a normalised catalog record.

    keys    : strong identity keys, e.g. {"gtin": "...", "wikidata": "Q..."}.
              Only include keys that are genuinely present.
    public  : client-visible fields {website, socials, category_slug, address,
              city_code, ...}.
    private : NEVER client-visible {phone, email}. Loader routes these to the
              private contacts store. Keeps personal data out of the catalog.
    attrs   : type-specific extras (e.g. product brand, game year, ingredients).
    """
    assert entity_type in ENTITY_TYPES, f"bad entity_type {entity_type}"
    assert name and len(name) >= 2, "record needs a name"
    rec = {
        "entity_type": entity_type,
        "name": name[:255],
        "source": source,
        "source_id": source_id,
        "keys": {
            k: cv for k, v in (keys or {}).items()
            if (cv := _clean_key_value(k, v)) is not None
        },
        "lat": float(lat) if lat is not None else None,
        "lon": float(lon) if lon is not None else None,
        "public": public or {},
        "private": private or {},
        "aliases": aliases or [],
        "attrs": attrs or {},
    }
    return rec


def mint_id(entity_type, keys, source, source_id) -> str:
    """Deterministic canonical id (uuid5) for a single record.

    Keyed records seed on the sorted strong keys, so any record carrying the same
    key(s) mints the SAME id -- in the live resolver and the offline backfill alike.
    Keyless records seed on their OWN source identity (source#source_id), NOT on
    cluster membership, so the id stays stable as the corpus grows. The keyed seed
    mirrors catalog_backfill.canonical_id_for's single-record case.

    Brand-level keys (wikidata on a business) are excluded from the seed -- they are not
    this record's identity, and seeding on them would collide every same-brand branch.
    """
    key_parts = sorted(f"{kn}:{v}" for kn, v in identity_keys(entity_type, keys).items() if v)
    if key_parts:
        seed = f"{entity_type}:keys:" + "\x1f".join(key_parts)
    else:
        seed = f"{entity_type}:members:{source}#{source_id}"
    return uuid.uuid5(NAMESPACE, seed).hex


def write_records(source: str, records: list[dict]) -> Path:
    """Overwrite data/raw/<source>.jsonl with this source's records.

    Overwrite (not append) → a re-run of a scraper is idempotent. Stable
    source_id means the merge step dedupes correctly even across overlapping
    re-runs of different sources.
    """
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    path = RAW_DIR / f"{source}.jsonl"
    with open(path, "w", encoding="utf-8") as f:
        for r in records:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    return path


def iter_raw():
    """Yield every record across data/raw/*.jsonl."""
    if not RAW_DIR.exists():
        return
    for path in sorted(RAW_DIR.glob("*.jsonl")):
        with open(path, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line:
                    yield json.loads(line)


# --- fuzzy matchers (relocated from merge-catalog.py; importable home) ---
BIZ_RADIUS_M = 120.0
BIZ_TIGHT_M = 60.0
BIZ_JACCARD = 0.5
# A business cluster's bounding-box diagonal cap. Pairwise matches are <=120m, but
# union-find transitivity (A~B, B~C) can chain distinct tenants of one venue (a mall,
# a hotel strip) into a sprawling blob. Capping the cluster's geographic spread breaks
# that chaining while leaving genuine same-place clusters (<120m) untouched.
BIZ_DIAMETER_CAP_M = 200.0


def bbox_diameter_m(bbox):
    """Corner-to-corner distance (m) of a (min_lat, min_lon, max_lat, max_lon) box."""
    return haversine_m(bbox[0], bbox[1], bbox[2], bbox[3])
PRODUCT_JACCARD = 0.6
BRAND_JACCARD = 0.7
WORK_JACCARD = 0.7


# Generic business-type / filler tokens (Turkish-folded, lowercase). Two distinct
# businesses sharing ONLY these + geo proximity ("X Hukuk Bürosu" vs "Y Hukuk Bürosu",
# 50m apart) must not merge -- this is the dominant over-merge driver. A merge needs a
# shared NON-generic token (a real name) or an identical token set.
GENERIC_BIZ_TOKENS = frozenset({
    # lodging / food / drink
    "otel", "hotel", "motel", "butik", "apart", "pansiyon", "hostel", "resort", "spa",
    "beach", "club", "bar", "pub", "cafe", "kafe", "restoran", "restaurant", "lokanta",
    "restoranı", "bistro", "cay", "bahcesi", "kahve",
    # personal services
    "eczane", "eczanesi", "guzellik", "salonu", "salon", "estetik", "merkezi", "merkez",
    "kuafor", "kuaforu", "berber", "bayan", "erkek", "spor", "fitness",
    # retail / generic
    "market", "supermarket", "bakkal", "magaza", "magazasi", "sube", "subesi", "deposu",
    "depo", "ticaret", "sanayi", "urunleri", "sirketi", "san", "tic", "ltd", "sti", "as",
    # professional / civic / auto / property
    "hukuk", "buro", "burosu", "avukat", "avukatlik", "danismanlik", "noter", "noterligi",
    "rent", "car", "oto", "otopark", "garaj", "servis", "banka", "bankasi", "atm",
    "gayrimenkul", "emlak", "yapi", "insaat", "mimarlik", "klinik", "hastane", "hastanesi",
    "tip", "saglik", "ocagi", "klinigi", "dis", "veteriner", "kliniği",
    "avm", "forum", "mall", "plaza", "is", "ofis", "ofisi", "kuyumcu", "kuyumculuk",
    "muhtarligi", "muhtarlik", "camii", "okulu", "okul", "anaokulu",
    # connectors / filler
    "ve", "the", "and", "by",
    # frequent place qualifiers (geo already bounds the city, so these are noise)
    "istanbul", "ankara", "izmir", "bursa", "antalya", "alacati", "cesme", "bodrum",
    "kusadasi", "nevsehir", "kapadokya", "cappadocia", "mahallesi", "mahalle", "cad",
    "caddesi", "sokak", "sk", "no", "kat",
    # shopping-venue suffixes -- every tenant of a mall shares these, so a bare
    # "<Mall> AVM" record hubs the whole mall together. Treat as type words.
    "center", "centre", "piazza", "podium", "outlet", "residence", "tower", "towers",
    "meydan", "kule", "square", "citys", "galleria", "vista", "park", "point", "city",
    # named Turkish malls/venues (the recurring hub anchors observed in the catalog)
    "kurgu", "cevahir", "kanyon", "akmerkez", "istinye", "akasya", "palladium",
    "capitol", "metrocity", "vialand", "emaar", "marmarapark", "agora", "kozzy",
    "nautilus", "profila", "watergarden", "mavibahce", "espark", "anatolium", "panora",
    "kentpark", "taurus", "atlantis", "cepa", "armada", "ankamall", "akbati", "viaport",
    "marmara", "podyum", "highway", "optimum", "historia", "aqua", "florya",
    # category / retail words (EN + TR) -- "X Shoes" / "Y Pırlanta" share only these
    "shoes", "shoe", "store", "shop", "coffee", "kids", "home", "food", "fashion",
    "wear", "jeans", "tekstil", "pirlanta", "optik", "ayakkabi", "giyim", "kozmetik",
    "mobilya", "pastane", "pastanesi", "firin", "firini", "kasap", "manav", "aksesuar",
    "hirdavat", "nalbur", "kirtasiye", "hali", "mefrusat", "perde", "esya", "saat",
    "gozluk", "gozlukcu", "kuyumcusu", "petshop", "otomotiv", "elektrik", "elektronik",
    "aydinlatma", "kablo", "nakliyat", "lojistik", "kargo", "teknik", "bilgisayar",
    # frequent İstanbul/İzmir district & neighbourhood names (city already bounds geo)
    "galata", "nisantasi", "kadikoy", "besiktas", "bakirkoy", "maltepe", "balcova",
    "uskudar", "beyoglu", "atasehir", "umraniye", "pendik", "kartal", "zeytinburnu",
    "sariyer", "beylikduzu", "esenyurt", "kucukcekmece", "fatih", "sisli", "levent",
    "etiler", "taksim", "karakoy", "ortakoy", "bebek", "moda", "bostanci", "goztepe",
    "erenkoy", "suadiye", "sahil", "merkez",
    # all 81 Turkish provinces -- pure place qualifiers (geo already bounds the city), so a
    # shared province + mall name must not carry a merge ("Ekranmarkt Kocaeli Gebze Plaza"
    # vs "Vitrinkent Kocaeli Gebze Plaza" are different stores). Distinct names still differ.
    "adana", "adiyaman", "afyonkarahisar", "agri", "amasya", "artvin", "aydin",
    "balikesir", "bilecik", "bingol", "bitlis", "bolu", "burdur", "canakkale", "cankiri",
    "corum", "denizli", "diyarbakir", "edirne", "elazig", "erzincan", "erzurum",
    "eskisehir", "gaziantep", "giresun", "gumushane", "hakkari", "hatay", "isparta",
    "mersin", "kars", "kastamonu", "kayseri", "kirklareli", "kirsehir", "kocaeli",
    "konya", "kutahya", "malatya", "manisa", "kahramanmaras", "mardin", "mugla", "mus",
    "nigde", "ordu", "rize", "sakarya", "samsun", "siirt", "sinop", "sivas", "tekirdag",
    "tokat", "trabzon", "tunceli", "sanliurfa", "usak", "van", "yozgat", "zonguldak",
    "aksaray", "bayburt", "karaman", "kirikkale", "batman", "sirnak", "bartin", "ardahan",
    "igdir", "yalova", "karabuk", "kilis", "osmaniye", "duzce",
    # Residual un-listed mall / venue / İstanbul-neighbourhood / campus tokens surfaced by the
    # >=10-source blob analysis (2026-07). GEO_STOPWORDS covers official DISTRICTS; these are
    # the venue/neighbourhood/institution names that still hubbed a mall's distinct tenants.
    # Bounded hand top-up; adding to the generic set only REDUCES merges (never a wrong merge).
    "torium", "erasta", "axis", "effect", "zafer", "ncity", "ceylan", "karavil", "mng",
    "perpa", "astoria", "perlavista", "marka", "kuzu", "torun", "cave", "meydani", "kent",
    "bahcekent", "canpark", "arenapark", "sapphire", "metrocity", "novada", "sporthink",
    # İstanbul neighbourhoods (not in the district gazetteer)
    "bostanli", "akaretler", "kurucesme", "maslak", "karsiyaka", "menemen",
    # generic venue/category words + mall codes seen binding blobs
    "muzik", "evi", "of", "meydan", "42", "365", "dunyasi", "tavuk",
    # university campus hubs (institution names that fused faculty/clinic sub-units)
    "gazi", "hacettepe", "universitesi", "fakultesi",
    # Round 2 (2026-07): the remaining >=10-source blobs -- more un-listed malls/venues,
    # İstanbul/Antalya neighbourhoods, a museum, and the generic second-hand/used-parts
    # "spam listing" tokens whose members chain on boilerplate.
    # (The 'stanbul'/'deni'/'zli'/'nferno' capital-İ fold FRAGMENTS that used to live here
    # are gone -- tr_fold now strips U+0307 so İstanbul->'istanbul', DENİZLİ->'denizli'
    # (both already generic above) and İnferno->'inferno' (a distinctive name, not generic).)
    "plus", "camlik", "kizilay", "atakoy", "aura", "ahl", "buyaka", "via", "flat",
    "mandarin", "oriental", "carsisi", "misir", "kemer", "otogari", "cep", "alibeykoy",
    "pablo", "dubh", "linn", "turizm", "boutique", "mevlana", "muzesi", "tepretogullari",
    # generic used-goods / spare-parts / clearance commerce words (spam-listing chains)
    "kumas", "alanlar", "cikma", "parca", "yedek", "ikinci", "kinci", "spot", "alim",
    "esya", "el",
    # Round 3 (2026-07): the tr_fold İ-fix folds İ-venue names consistently for the first
    # time (İ-initial venue names/İletişim no longer fragment), which UN-MASKED a tail of
    # mall/venue tenant-hubs the broken fold had been accidentally splitting apart. Member
    # analysis of the >=10-source blobs showed each collapsed 10-13 DISTINCT tenants of one
    # venue (e.g. Örnek AVM: Kavrul Kahve + Parlaktek + Bakımcı + Güzelce + FormaFit...). These
    # are un-listed mall/venue names, İstanbul neighbourhoods, and business-TYPE words that
    # bind different shops. Genericizing them only removes venue-only binds (invariant: never
    # a wrong merge -- a real tenant still needs its own distinctive token + the geo/jaccard
    # gates). Malls/venues:
    "kipa", "istinyepark", "midtown", "orion", "margi", "venezia", "istmarina", "primemall",
    "ozkurgu", "marina", "tepe", "toptancilar", "sitesi", "residences", "residence",
    # İstanbul neighbourhoods (not in the district gazetteer):
    "balat", "yenikapi", "cihangir", "yenikoy",
    # business-TYPE word that hubbed same-type shops (X İletişim = different telecom dealers):
    "iletisim",
    # ferry/pier TYPE words -- the İDO Yenikapı terminal cluster hubbed its route-listings
    # plus 2 food tenants (Kavrul Kahve/Burger Kralı) on these; unambiguous generics either way:
    "feribot", "iskelesi", "hizli", "otobusu",
    # Round 4 (2026-07-13): the FULL SCRAPER RE-RUN brought fresh, far denser data (OSM
    # 3.5K->143K, Overture +54K), which surfaced 56 more venue/landmark/facility hubs (max 39)
    # -- the same over-merge class, now at scale. Member analysis (5M Sepetçi = Kozmetika+Timsahlı+
    # Parlaktek+... ; 17 Burda = Koşucu+Eczacım+Bakımcı+ATM ; Örnek Anıtı = 6 different hotels on
    # the landmark ; Seyhan Devlet Hastanesi = 3 hospitals on facility-type words). Only the
    # VENUE/LANDMARK/TYPE token is genericized -- the tenant BRAND (Koşucu/Kozmetika/...) is left
    # distinctive. Invariant holds (only reduces merges). This is a bounded hand round; the
    # durable fix is a geo-local hub detector (deferred). NOTE: 'sepetci' is deliberately NOT
    # here -- it's a real supermarket BRAND (two Sepetçi stores must still merge), so the
    # 5M-Sepetçi-AVM tenant hub is an ACCEPTED residual: a brand-anchored mall can't be
    # dissolved by a static stoplist without breaking that brand's store dedup (only the
    # geo-local detector distinguishes the two). Malls/venues:
    "5m", "atrium", "212", "burda", "esas", "next", "level", "nata", "vega",
    "folkart", "hilltown", "modoko", "power", "one", "ada", "ispark",
    # landmarks / neighbourhoods not in the district gazetteer:
    "inegol", "alsancak", "bayramyeri", "eyup", "sultanahmet", "goreme", "taxim",
    "subayevleri", "cebeci", "iskenderun", "hagia", "sophia", "old", "assos",
    # business-TYPE / facility descriptors (generically correct regardless of hubs):
    "hastanesi", "poliklinigi", "poliklinik", "cerrahi", "servisi", "acil", "agiz",
    "arastirma", "binasi", "yetkili", "saticisi", "satici", "kiralama", "kaporta", "boya",
    "bakim", "fermuar", "esarp", "sal", "fur", "leather", "suites", "belediye", "lojmanlari",
    "aritma", "distributorlugu", "bilisim", "shopping", "kervansaray", "dondurmacisi",
})

# Build-time additions to the generic set (empty by default so pure-matcher tests are
# unaffected). merge-catalog.py calls set_extra_generic() once at merge start with
# catalog_hubs.build_extra_generic(...) = GEO_STOPWORDS − SINGLE_TOKEN_BRANDS.
#
# PERF: match_business runs on millions of candidate pairs, so it must NOT rebuild the
# union per call. EXTRA_GENERIC can hold ~20k+ tokens; `GENERIC_BIZ_TOKENS | EXTRA_GENERIC`
# per pair is O(len(union)) and made the 1.7M merge effectively hang. Instead we precompute
# the merged set ONCE here and the matcher does the cheap `ta - _EFFECTIVE_GENERIC`
# (O(len(name tokens))). Always mutate EXTRA_GENERIC via set_extra_generic() so the cache
# stays in sync.
EXTRA_GENERIC: frozenset = frozenset()
_EFFECTIVE_GENERIC: frozenset = GENERIC_BIZ_TOKENS   # == GENERIC_BIZ_TOKENS | EXTRA_GENERIC


def set_extra_generic(tokens) -> None:
    """Set the build-time extra generic tokens and refresh the precomputed union."""
    global EXTRA_GENERIC, _EFFECTIVE_GENERIC
    EXTRA_GENERIC = frozenset(tokens)
    _EFFECTIVE_GENERIC = GENERIC_BIZ_TOKENS | EXTRA_GENERIC


# Dense dealer/service-brand names: appliance / electronics / HVAC / telecom brands whose
# authorized dealers + service shops number in the hundreds-to-thousands as INDEPENDENT
# businesses, each named just "<Brand>" or "<Brand> Yetkili Servis" and carrying NO brand
# key in the raw data (measured 2026-07-14: 1,649 "Yeltek", 1,010 "Demirçe", 900 "Tevo"
# POIs, zero with a brand/wikidata/operator tag). The brand is their ONLY shared token, so
# fuzzy-merging two of them collapses distinct shops into one entity -> a single bad dealer's
# review/fact smears the brand + every other dealer (defamation-class). This list gates that
# (see match_business). NOT retail chains (Sepetçi/Ucuzcu/B202/Voltaş): those are a separate,
# deferred problem (sparse-ish branches + legit same-branch fuzzy dedup). Tokens are
# tr_fold+lowercased to match name_tokens(). Curated launch list; the durable fix is the
# geo-local hub detector (a token shared by N mutually-non-matching businesses in one geo
# cluster). See docs/handoff/2026-07-14-yeltek-brand-business-dealer-design.md.
KNOWN_DEALER_BRANDS = frozenset({
    "yeltek", "demirce", "tevo", "profila", "altintek", "regalis", "yanki",
    "parlaktek", "ekranci", "kuvvet", "simsek", "isilti",
    "sicaksu", "isitan", "kazantas", "kombis", "ferrosu", "isikent", "termika",
    "mavihat", "telsinyal",
})


def _shared_real_tokens(ta, tb):
    """Shared tokens that are NOT generic business-type/filler words."""
    return (ta & tb) - GENERIC_BIZ_TOKENS


def match_business(a, b, *, require_geo=True):
    if a.get("lat") is None or b.get("lat") is None:
        # Online: never name-only merge a geo-less business (cross-city false merge).
        return False if require_geo else name_jaccard(a["name"], b["name"]) >= 0.8
    d = haversine_m(a["lat"], a["lon"], b["lat"], b["lon"])
    if d > BIZ_RADIUS_M:
        return False
    ta, tb = name_tokens(a.get("name", "")), name_tokens(b.get("name", ""))
    if not ta or not tb:
        return False
    # Match on DISCRIMINATING tokens only (drop generic type / venue / district words).
    # A name with NO discriminating token is a pure venue/type label ("Kurgu Center",
    # "Shoes", "Eczane") that identifies no specific business -- left to merge it would
    # hub a whole mall/category together (jaccard("Shoes","Anduz Shoes")=0.5). Such rows
    # never fuzzy-merge; their dupes dedupe via location strong keys (gers/osm/fsq).
    ra, rb = ta - _EFFECTIVE_GENERIC, tb - _EFFECTIVE_GENERIC
    if not ra or not rb:
        return False
    shared = ra & rb
    if not shared:                 # must share a DISCRIMINATING (non-generic) token
        return False
    # Dealer/service-brand guard: if the brand name is the ONLY thing binding two records
    # (e.g. two independent "Yeltek" / "Yeltek Yetkili Servis" shops), they are DISTINCT
    # businesses -- do NOT fuzzy-merge. A same-shop dupe still dedupes via its location
    # strong key (gers/osm/fsq); this only blocks the bare-brand swarm collapse.
    if shared <= KNOWN_DEALER_BRANDS:
        return False
    # Similarity stays on ALL tokens (the calibrated 0.5 threshold). Computing it on real
    # tokens alone over-merges "same-first-name, different-shop" (smaller denominator), so
    # the gate above -- not the score -- is what kills venue/category hubs.
    jac = len(ta & tb) / len(ta | tb)
    if jac >= BIZ_JACCARD:
        return True
    # Subset fallback for very close pairs ("Sepetçi" <= "Sepetçi Jet 5M"); >=2 tokens each
    # so an unlisted single-token venue can't hub via subset.
    return (ta <= tb or tb <= ta) and d <= BIZ_TIGHT_M and min(len(ta), len(tb)) >= 2


def match_product(a, b):
    # Products fuzzy-merge ONLY when both carry the SAME brand. Brand-less or
    # mismatched-brand pairs are never name-merged: generic product-type names
    # ("doğal kaynak suyu", "karışık meyve suyu", "taze kaşar") are identical across
    # companies and would otherwise false-merge different brands' products -- landing
    # one brand's facts on another's. Brand-less products dedupe on gtin instead.
    # Distinct barcodes = distinct SKUs (flavor/size variants of one brand). The barcode
    # is authoritative -- the strong-key tier already merges same-gtin pairs, so two
    # gtin-bearing products that reach the fuzzy matcher are different products.
    ga = (a.get("keys") or {}).get("gtin")
    gb = (b.get("keys") or {}).get("gtin")
    if ga and gb and ga != gb:
        return False
    ba = tr_fold((a.get("attrs", {}).get("brand") or "").lower())
    bb = tr_fold((b.get("attrs", {}).get("brand") or "").lower())
    if not (ba and bb and ba == bb):
        return False
    return name_jaccard(a.get("name", ""), b.get("name", "")) >= PRODUCT_JACCARD


def match_brand(a, b):
    return name_jaccard(a.get("name", ""), b.get("name", "")) >= BRAND_JACCARD


def match_work(a, b):
    ya = a.get("attrs", {}).get("year")
    yb = b.get("attrs", {}).get("year")
    if ya and yb and ya != yb:
        return False
    return name_jaccard(a.get("name", ""), b.get("name", "")) >= WORK_JACCARD


MATCHERS = {
    ENTITY_BUSINESS: match_business,
    ENTITY_PRODUCT: match_product,
    ENTITY_BRAND: match_brand,
    ENTITY_WORK: match_work,
}


def matcher_for(etype):
    return MATCHERS.get(etype)
