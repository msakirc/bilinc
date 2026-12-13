#!/usr/bin/env python3
"""Bilinc -- map a raw Overture/FSQ place category to a Bilinç taxonomy slug.

The catalog jsonl carries `public.category` (the raw Overture/FSQ snake_case label,
99.9% filled) but only 19.5% carry a `public.category_slug`, AND the slugs that *are*
present came from older per-scraper maps that emit values NOT in the live `categories`
table (`otel-konaklama`, `akaryakit`, `oto-servis`, bare `egitim`). A category slug that
isn't a real `categories` row makes the category browse (DynamoDB GSI1 `CAT#<slug>`)
silently return nothing.

This module is the single, canonical raw->slug map, targeting ONLY slugs that exist in
`db/categories_seed.sql` (allowed_types ∋ business). It is applied at BUILD time over the
existing jsonl (no re-scrape) by `search_index.py` and `catalog_serving.py`, so both the
search index and the serving items agree.

Coverage strategy:
  1. exact passthrough for values that are already a valid taxonomy slug,
  2. SLUG_ALIASES to repair the stale slugs older scrapers wrote,
  3. EXACT for the high-volume raw categories (and where a keyword rule would misfire),
  4. NONCOMMERCIAL -> None: civic / natural / government / industrial / transit POIs are
     not reviewable consumer businesses, so they get NO commercial slug (and are flagged
     for down-rank via is_noncommercial),
  5. ordered KEYWORD_RULES (most specific first) for the long tail,
  6. a few safe NONCOMMERCIAL_HINTS, then None.

Pure stdlib, no I/O -> unit-testable offline.
"""

# Business-assignable slugs that exist in db/categories_seed.sql (allowed_types ∋ business).
# A mapping target MUST be in this set or the category browse breaks.
VALID_BUSINESS_SLUGS = frozenset({
    # yiyecek-icecek
    "restoran-lokanta", "kafe-bar", "firin-pastane", "market-bakkal",
    "kasap", "manav", "balikci",
    # saglik-guzellik
    "hastane-klinik", "doktor-uzman", "eczane", "kuafor-berber",
    "guzellik-salonu", "spa-masaj", "spor-salonu", "medikal-malzeme",
    # moda
    "giyim-magazasi", "ayakkabi", "saat-taki", "gozluk", "terzi",
    # ev-yasam
    "mobilya-magazasi", "yapi-market", "ev-tadilat", "cicekci", "hediyelik",
    # teknoloji
    "elektronik-magazasi", "teknik-servis",
    # otomotiv
    "benzin-istasyonu", "oto-yikama", "oto-tamir", "lastikci", "oto-galeri",
    "arac-kiralama", "otopark", "yedek-parca",
    # egitim
    "okul", "kurs", "ozel-ders", "surucu-kursu", "kirtasiye",
    # eglence
    "sinema", "tiyatro", "muze", "park-lunapark", "gece-kulubu",
    "oyun-salonu", "bowling", "hobi", "muzik-aletleri", "muzik-market", "parti-kostum",
    # spor-outdoor
    "spor-salonu-tesis", "bisiklet", "spor-magazasi", "av-malzemeleri",
    # hizmetler
    "banka-finans", "sigorta", "avukat-hukuk", "noter", "emlak",
    "nakliyat", "temizlik-hizmeti", "kargo-kurye", "fotografci", "organizasyon", "guvenlik-sistemleri",
    # konaklama-seyahat
    "otel", "pansiyon-hostel", "apart-kiralik", "seyahat-acentesi", "karavan-alani",
    # bebek-evcil
    "bebek-magazasi", "pet-shop", "veteriner",
})

# Per-L1 "Diğer" (Other) catch-all slugs. A commercial POI that maps to no precise slug
# but IS classifiable to an L1 parent lands here, so it shows under that parent with an
# honest "<L1> – Diğer" label instead of a blank chip. Added to VALID so the map-target
# guard test accepts router output too.
L1_DIGER = {
    "yiyecek-icecek": "yiyecek-diger",
    "saglik-guzellik": "saglik-diger",
    "moda": "moda-diger",
    "ev-yasam": "ev-diger",
    "teknoloji": "teknoloji-diger",
    "otomotiv": "otomotiv-diger",
    "egitim": "egitim-diger",
    "eglence": "eglence-diger",
    "spor-outdoor": "spor-diger",
    "hizmetler": "hizmetler-diger",
    "konaklama-seyahat": "konaklama-diger",
    "bebek-evcil": "bebek-diger",
}
DIGER_SLUGS = frozenset(L1_DIGER.values())
VALID_BUSINESS_SLUGS = VALID_BUSINESS_SLUGS | DIGER_SLUGS

# Stale slugs emitted by older scraper maps -> their current-taxonomy equivalent.
SLUG_ALIASES = {
    "otel-konaklama": "otel",
    "akaryakit": "benzin-istasyonu",
    "oto-servis": "oto-tamir",
    "egitim": "okul",          # older overture/osm maps used the L1 root for schools
    "beauty_salon": "guzellik-salonu",
}

# Raw categories that are NOT reviewable consumer businesses. Mapped to None (no slug);
# is_noncommercial() returns True so the index builder can down-rank them.
NONCOMMERCIAL = frozenset({
    # natural features
    "mountain", "beach", "lake", "forest", "river", "national_park",
    "nature_reserve", "botanical_garden", "park", "garden", "island",
    "hot_spring", "waterfall", "scenic_lookout", "field", "plateau", "valley",
    "structure_and_geography", "bridge", "monument", "tunnel", "dam",
    # civic / government / public
    "landmark_and_historical_building", "public_plaza", "town_hall", "courthouse",
    "post_office", "police_department", "fire_station", "city_hall",
    "central_government_office", "local_and_state_government_offices",
    "public_and_government_association", "public_service_and_government",
    "armed_forces_branch", "military_base", "embassy", "prison",
    "political_party_office", "political_organization", "government_department",
    "community_services_non_profits", "non_governmental_association",
    "social_service_organizations", "community_center", "cultural_center",
    "religious_organization", "church_cathedral", "mosque", "temple", "synagogue",
    "shrine", "cemetery", "library", "voting_or_polling_center",
    # transit / infrastructure
    "transportation", "bus_station", "train_station", "airport", "subway",
    "metro_station", "tram_station", "ferry", "port", "harbor", "marina",
    "toll_booth", "rest_area", "gas_pump", "ev_charging_station", "weigh_station",
    # industrial / agricultural / B2B-plant
    "farm", "agriculture", "ranch", "vineyard", "orchard", "mining",
    "chemical_plant", "power_plant", "factory", "warehouse_industrial",
    "industrial_company", "commercial_industrial", "oil_and_gas",
    "water_treatment_equipment_and_services", "recycling_center", "landfill",
    "energy_company", "utility_company",
    # too-generic containers / venues / labels (no single reviewable subject)
    "shopping", "shopping_center", "shopping_mall", "shopping_district",
    "retail", "business", "professional_services", "arts_and_entertainment",
    "attractions_and_activities", "active_life", "eat_and_drink",
    "health_and_medical", "automotive", "travel", "structure", "neighborhood",
    "topic_publisher", "topic_concert_venue",
    # offices / B2B service companies (commercial, but not consumer-reviewable) ->
    # no consumer category + down-ranked out of consumer search.
    "corporate_office", "coworking_space", "campus_building", "storage_facility",
    "software_development", "information_technology_company", "telecommunications_company",
    "advertising_agency", "media_agency", "broadcasting_media_production", "web_designer",
    "automation_services", "occupational_safety", "medical_research_and_development",
    "appraisal_services_office", "staffing_agency", "employment_agency",
    # industrial / agricultural / heavy trade
    "machine_shop", "metal_fabricator", "metal_supplier", "plastic_fabrication_company",
    "agricultural_service", "agricultural_cooperatives", "industrial_equipment",
    "appliance_manufacturer", "auto_company_manufacturer",
    # transit / natural landmarks (tail)
    "taxi_service", "ferry_boat_company", "castle", "hiking_trail", "ruins",
    "fountain", "pier",
    # (B) B2B / utility / civic tail -> down-rank, never a consumer category
    "fire_department", "jail_and_prison", "funeral_services_and_cemeteries",
    "condominium", "animal_shelter", "youth_organizations", "music_production",
    "print_media", "media_news_company", "radio_station", "professional_sports_team",
    "pharmaceutical_companies", "iron_and_steel_industry", "electric_utility_provider",
    "public_utility_company", "internet_service_provider", "television_service_providers",
    "translating_and_interpreting_services", "energy_equipment_and_solution",
    "b2b_science_and_technology", "b2b_electronic_equipment",
})

# Exact raw-category -> slug. High-volume rows + cases a keyword rule would misroute.
EXACT = {
    # --- food: restaurants ---
    "restaurant": "restoran-lokanta",
    "turkish_restaurant": "restoran-lokanta",
    "fast_food_restaurant": "restoran-lokanta",
    "steakhouse": "restoran-lokanta",
    "seafood_restaurant": "restoran-lokanta",
    "doner_kebab": "restoran-lokanta",
    "kebab_restaurant": "restoran-lokanta",
    "barbecue_restaurant": "restoran-lokanta",
    "pizza_restaurant": "restoran-lokanta",
    "mediterranean_restaurant": "restoran-lokanta",
    "burger_restaurant": "restoran-lokanta",
    "buffet_restaurant": "restoran-lokanta",
    "breakfast_and_brunch_restaurant": "restoran-lokanta",
    "diner": "restoran-lokanta",
    "chicken_restaurant": "restoran-lokanta",
    "soup_restaurant": "restoran-lokanta",
    "middle_eastern_restaurant": "restoran-lokanta",
    "italian_restaurant": "restoran-lokanta",
    "fish_and_chips_restaurant": "restoran-lokanta",
    "comfort_food_restaurant": "restoran-lokanta",
    "food_court": "restoran-lokanta",
    "food_stand": "restoran-lokanta",
    "food_truck": "restoran-lokanta",
    "creperie": "restoran-lokanta",
    # --- food: cafe / bar ---
    "cafe": "kafe-bar",
    "coffee_shop": "kafe-bar",
    "tea_room": "kafe-bar",
    "bar": "kafe-bar",
    "pub": "kafe-bar",
    "lounge": "kafe-bar",
    "hookah_bar": "kafe-bar",
    "cocktail_bar": "kafe-bar",
    "wine_bar": "kafe-bar",
    "sports_bar": "kafe-bar",
    "beer_bar": "kafe-bar",
    "bistro": "kafe-bar",
    "juice_bar": "kafe-bar",
    "smoothie_juice_bar": "kafe-bar",
    # --- food: nightlife ---
    "dance_club": "gece-kulubu",
    "night_club": "gece-kulubu",
    "nightclub": "gece-kulubu",
    # --- food: bakery / sweets ---
    "bakery": "firin-pastane",
    "desserts": "firin-pastane",
    "dessert_shop": "firin-pastane",
    "ice_cream_shop": "firin-pastane",
    "bagel_shop": "firin-pastane",
    "chocolatier": "firin-pastane",
    "candy_store": "firin-pastane",
    "pastry_shop": "firin-pastane",
    "patisserie": "firin-pastane",
    "cupcakes": "firin-pastane",
    "donut_shop": "firin-pastane",
    # --- food: grocery / fresh ---
    "supermarket": "market-bakkal",
    "grocery_store": "market-bakkal",
    "convenience_store": "market-bakkal",
    "health_food_store": "market-bakkal",
    "gourmet_store": "market-bakkal",
    "organic_grocery": "market-bakkal",
    "liquor_store": "market-bakkal",
    "tobacco_shop": "market-bakkal",
    "delicatessen": "market-bakkal",
    "farmers_market": "manav",
    "fruits_and_vegetables": "manav",
    "greengrocer": "manav",
    "butcher_shop": "kasap",
    "butcher": "kasap",
    "fish_market": "balikci",
    "seafood_market": "balikci",
    # --- beauty / personal care ---
    "beauty_and_spa": "guzellik-salonu",
    "beauty_salon": "guzellik-salonu",
    "spas": "spa-masaj",
    "spa": "spa-masaj",
    "massage": "spa-masaj",
    "massage_therapy": "spa-masaj",
    "nail_salon": "guzellik-salonu",
    "cosmetic_and_beauty_supplies": "guzellik-salonu",
    "beauty_product_supplier": "guzellik-salonu",
    "skin_care": "guzellik-salonu",
    "tattoo_and_piercing": "guzellik-salonu",
    "hair_salon": "kuafor-berber",
    "barber": "kuafor-berber",
    "hair_removal": "guzellik-salonu",
    # --- fitness ---
    "gym": "spor-salonu",
    "fitness": "spor-salonu",
    "pilates_studio": "spor-salonu",
    "yoga_studio": "spor-salonu",
    "fitness_trainer": "spor-salonu",
    # --- health: doctors ---
    "doctor": "doktor-uzman",
    "dentist": "doktor-uzman",
    "psychologist": "doktor-uzman",
    "nutritionist": "doktor-uzman",
    "physical_therapy": "doktor-uzman",
    "plastic_surgeon": "doktor-uzman",
    "counseling_and_mental_health": "doktor-uzman",
    "optometrist": "doktor-uzman",
    "chiropractor": "doktor-uzman",
    "dermatologist": "doktor-uzman",
    "ophthalmologist": "doktor-uzman",
    # --- health: facilities ---
    "hospital": "hastane-klinik",
    "medical_center": "hastane-klinik",
    "emergency_room": "hastane-klinik",
    "clinic": "hastane-klinik",
    "medical_service_organizations": "hastane-klinik",
    "medical_lab": "hastane-klinik",
    "laboratory_testing": "hastane-klinik",
    "pharmacy": "eczane",
    "surgical_appliances_and_supplies": "medikal-malzeme",
    "medical_supply": "medikal-malzeme",
    "veterinarian": "veteriner",
    # --- fashion ---
    "clothing_store": "giyim-magazasi",
    "womens_clothing_store": "giyim-magazasi",
    "mens_clothing_store": "giyim-magazasi",
    "childrens_clothing_store": "giyim-magazasi",
    "boutique": "giyim-magazasi",
    "fashion": "giyim-magazasi",
    "fashion_accessories_store": "giyim-magazasi",
    "bridal_shop": "giyim-magazasi",
    "lingerie_store": "giyim-magazasi",
    "thrift_store": "giyim-magazasi",
    "fabric_store": "terzi",
    "linen": "giyim-magazasi",
    "b2b_textiles": "giyim-magazasi",
    "shoe_store": "ayakkabi",
    "jewelry_store": "saat-taki",
    "jewelry_and_watches_manufacturer": "saat-taki",
    "watch_store": "saat-taki",
    "eyewear_and_optician": "gozluk",
    "tailor": "terzi",
    "sewing_and_alterations": "terzi",
    "luggage_store": "giyim-magazasi",
    # --- home / furniture / hardware ---
    "furniture_store": "mobilya-magazasi",
    "home_goods_store": "mobilya-magazasi",
    "mattress_store": "mobilya-magazasi",
    "carpet_store": "mobilya-magazasi",
    "lighting_store": "mobilya-magazasi",
    "interior_design": "mobilya-magazasi",
    "antique_store": "mobilya-magazasi",
    "kitchen_and_bath": "mobilya-magazasi",
    "hardware_store": "yapi-market",
    "building_supply_store": "yapi-market",
    "home_improvement_store": "yapi-market",
    "paint_store": "yapi-market",
    "garden_center": "yapi-market",
    "nursery_and_gardening": "yapi-market",
    # --- home services / trades ---
    "home_cleaning": "temizlik-hizmeti",
    "carpet_cleaning": "temizlik-hizmeti",
    "dry_cleaning": "temizlik-hizmeti",
    "laundry_service": "temizlik-hizmeti",
    "construction_services": "ev-tadilat",
    "contractor": "ev-tadilat",
    "home_developer": "ev-tadilat",
    "engineering_services": "ev-tadilat",
    "architectural_designer": "ev-tadilat",
    "electrician": "ev-tadilat",
    "plumbing": "ev-tadilat",
    "hvac_services": "ev-tadilat",
    "windows_installation": "ev-tadilat",
    "solar_installation": "ev-tadilat",
    "damage_restoration": "ev-tadilat",
    "key_and_locksmith": "ev-tadilat",
    "appliance_repair_service": "ev-tadilat",
    "glass_and_mirror_sales_service": "ev-tadilat",
    "elevator_service": "ev-tadilat",
    # --- technology ---
    "electronics": "elektronik-magazasi",
    "electronics_store": "elektronik-magazasi",
    "appliance_store": "elektronik-magazasi",
    "mobile_phone_store": "elektronik-magazasi",
    "computer_store": "elektronik-magazasi",
    "it_service_and_computer_repair": "teknik-servis",
    "computer_repair": "teknik-servis",
    # --- automotive ---
    "automotive_repair": "oto-tamir",
    "automotive_services_and_repair": "oto-tamir",
    "auto_detailing": "oto-tamir",
    "auto_customization": "oto-tamir",
    "motorcycle_repair": "oto-tamir",
    "car_wash": "oto-yikama",
    "car_dealer": "oto-galeri",
    "automotive_dealer": "oto-galeri",
    "auto_company": "oto-galeri",
    "motorcycle_dealer": "oto-galeri",
    "auto_manufacturers_and_distributors": "oto-galeri",
    "car_rental_agency": "arac-kiralama",
    "gas_station": "benzin-istasyonu",
    "tire_dealer_and_repair": "lastikci",
    "automotive_parts_and_accessories": "yedek-parca",
    "auto_parts_store": "yedek-parca",
    "parking": "otopark",
    "parking_lot": "otopark",
    "car_park": "otopark",
    # --- education ---
    "elementary_school": "okul",
    "high_school": "okul",
    "middle_school": "okul",
    "preschool": "okul",
    "primary_school": "okul",
    "private_school": "okul",
    "school": "okul",
    "day_care_preschool": "okul",
    "college_university": "okul",
    "university": "okul",
    "medical_school": "okul",
    "vocational_and_technical_school": "okul",
    "education": "kurs",
    "educational_services": "kurs",
    "language_school": "kurs",
    "dance_school": "kurs",
    "music_school": "kurs",
    "art_school": "kurs",
    "tutoring_center": "ozel-ders",
    "driving_school": "surucu-kursu",
    "bookstore": "kirtasiye",
    "office_supplies": "kirtasiye",
    "stationery_store": "kirtasiye",
    # --- entertainment ---
    "arcade": "oyun-salonu",
    "musical_instrument_store": "muzik-aletleri",
    "music_and_dvd_store": "muzik-market",
    "party_supply": "parti-kostum",
    "costume_store": "parti-kostum",
    "cinema": "sinema",
    "movie_theater": "sinema",
    "theatre": "tiyatro",
    "theater": "tiyatro",
    "performing_arts": "tiyatro",
    "museum": "muze",
    "art_gallery": "muze",
    "amusement_park": "park-lunapark",
    "water_park": "park-lunapark",
    "theme_park": "park-lunapark",
    "bowling": "bowling",
    "bowling_alley": "bowling",
    # --- sports / outdoor ---
    "sports_and_recreation_venue": "spor-salonu-tesis",
    "stadium_arena": "spor-salonu-tesis",
    "swimming_pool": "spor-salonu-tesis",
    "soccer_field": "spor-salonu-tesis",
    "soccer_stadium": "spor-salonu-tesis",
    "sports_club_and_league": "spor-salonu-tesis",
    "sports_club": "spor-salonu-tesis",
    "bicycle_shop": "bisiklet",
    "gun_and_ammo": "av-malzemeleri",
    # --- financial / professional services ---
    "bank_credit_union": "banka-finans",
    "banks": "banka-finans",
    "atms": "banka-finans",
    "atm": "banka-finans",
    "financial_service": "banka-finans",
    "financial_advising": "banka-finans",
    "accountant": "banka-finans",
    "currency_exchange": "banka-finans",
    "insurance_agency": "sigorta",
    "lawyer": "avukat-hukuk",
    "legal_services": "avukat-hukuk",
    "notary_public": "noter",
    "home_security": "guvenlik-sistemleri",
    # --- real estate ---
    "real_estate": "emlak",
    "real_estate_agent": "emlak",
    "property_management": "emlak",
    "real_estate_developer": "emlak",
    "real_estate_service": "emlak",
    "appraisal_services": "emlak",
    # --- logistics ---
    "freight_and_cargo_service": "kargo-kurye",
    "shipping_center": "kargo-kurye",
    "courier_service": "kargo-kurye",
    "package_locker": "kargo-kurye",
    "moving_company": "nakliyat",
    "movers": "nakliyat",
    # --- photography / events ---
    "event_photography": "fotografci",
    "photographer": "fotografci",
    "photography_studio": "fotografci",
    "event_planning": "organizasyon",
    "wedding_planning": "organizasyon",
    # --- accommodation / travel ---
    "hotel": "otel",
    "accommodation": "otel",
    "motel": "otel",
    "resort": "otel",
    "bed_and_breakfast": "pansiyon-hostel",
    "hostel": "pansiyon-hostel",
    "guest_house": "pansiyon-hostel",
    "holiday_rental_home": "apart-kiralik",
    "vacation_rental": "apart-kiralik",
    "campground": "apart-kiralik",
    "rv_park": "karavan-alani",
    "travel_services": "seyahat-acentesi",
    "travel": "seyahat-acentesi",
    "tours": "seyahat-acentesi",
    "travel_agency": "seyahat-acentesi",
    "travel_agent": "seyahat-acentesi",
    # --- pets / baby ---
    "pet_store": "pet-shop",
    "pet_shop": "pet-shop",
    "pet_groomer": "pet-shop",
    "pet_service": "pet-shop",
    "baby_store": "bebek-magazasi",
    "childrens_store": "bebek-magazasi",
    "toy_store": "bebek-magazasi",
    "kids_store": "bebek-magazasi",
    # --- high-volume tail (triaged from real-data coverage run) ---
    "printing_services": "kirtasiye",
    "office_equipment": "kirtasiye",
    "department_store": "giyim-magazasi",
    "sports_wear": "giyim-magazasi",
    "superstore": "market-bakkal",
    "discount_store": "market-bakkal",
    "wine_shop": "market-bakkal",
    "deli": "market-bakkal",
    "sandwich_shop": "restoran-lokanta",
    "brewery": "kafe-bar",
    "music_venue": "tiyatro",
    "auditorium": "tiyatro",
    "history_museum": "muze",
    "science_museum": "muze",
    "sightseeing_tour_agency": "seyahat-acentesi",
    "towing_service": "oto-tamir",
    "auto_body_shop": "oto-tamir",
    "auto_glass_service": "oto-tamir",
    "landscaping": "ev-tadilat",
    # --- categories added 2026-06-27 to close the top taxonomy gaps ---
    "flowers_and_gifts_shop": "cicekci",
    "florist": "cicekci",
    "flower_shop": "cicekci",
    "souvenir_shop": "hediyelik",
    "gift_shop": "hediyelik",
    "gift_store": "hediyelik",
    "arts_and_crafts": "hobi",
    "hobby_shop": "hobi",
    "craft_store": "hobi",
    "art_supply_store": "hobi",
    "sporting_goods": "spor-magazasi",
    "outdoor_gear": "spor-magazasi",
    "hunting_and_fishing_supplies": "spor-magazasi",
    "sports_equipment": "spor-magazasi",
    # --- (A) tail rows that DO fit an existing slug (no new category) ---
    "caterer": "restoran-lokanta",
    "catering": "restoran-lokanta",
    "food": "restoran-lokanta",
    "beer_garden": "kafe-bar",
    "winery": "kafe-bar",
    "cheese_shop": "market-bakkal",
    "fishmonger": "balikci",
    "travel_agents": "seyahat-acentesi",
    "automobile_leasing": "arac-kiralama",
    "auto_restoration_services": "oto-tamir",
    "handyman": "ev-tadilat",
    "carpenter": "ev-tadilat",
    "pest_control_service": "ev-tadilat",
    "well_drilling": "ev-tadilat",
    "martial_arts_club": "spor-salonu",
    "pool_billiards": "oyun-salonu",
    "obstetrician_and_gynecologist": "doktor-uzman",
    "naturopathic_holistic": "doktor-uzman",
    "comic_books_store": "hobi",
    "comedy_club": "tiyatro",
    "home_and_garden": "yapi-market",
    "race_track": "spor-salonu-tesis",
    "vitamins_and_supplements": "eczane",
}

# Ordered keyword rules for the long tail. First substring hit wins, so the list is
# most-specific -> most-general. Only clearly-commercial needles (a noncommercial tail
# row that escapes EXACT/NONCOMMERCIAL just stays unmapped -- never mis-bucketed).
KEYWORD_RULES = [
    # food (specific restaurant types before the generic "restaurant")
    ("kebab", "restoran-lokanta"),
    ("steak", "restoran-lokanta"),
    ("pizza", "restoran-lokanta"),
    ("burger", "restoran-lokanta"),
    ("seafood", "restoran-lokanta"),
    ("sushi", "restoran-lokanta"),
    ("noodle", "restoran-lokanta"),
    ("restaurant", "restoran-lokanta"),
    ("coffee", "kafe-bar"),
    ("cafe", "kafe-bar"),
    ("tea_", "kafe-bar"),
    ("bakery", "firin-pastane"),
    ("dessert", "firin-pastane"),
    ("pastry", "firin-pastane"),
    ("ice_cream", "firin-pastane"),
    ("supermarket", "market-bakkal"),
    ("grocery", "market-bakkal"),
    ("butcher", "kasap"),
    # beauty / health
    ("barber", "kuafor-berber"),
    ("hair_", "kuafor-berber"),
    ("nail", "guzellik-salonu"),
    ("beauty", "guzellik-salonu"),
    ("cosmetic", "guzellik-salonu"),
    ("massage", "spa-masaj"),
    ("dentist", "doktor-uzman"),
    ("dental", "doktor-uzman"),
    ("physician", "doktor-uzman"),
    ("therapist", "doktor-uzman"),
    ("clinic", "hastane-klinik"),
    ("hospital", "hastane-klinik"),
    ("pharmacy", "eczane"),
    ("veterin", "veteriner"),
    ("gym", "spor-salonu"),
    ("fitness", "spor-salonu"),
    # fashion
    ("clothing", "giyim-magazasi"),
    ("apparel", "giyim-magazasi"),
    ("shoe", "ayakkabi"),
    ("footwear", "ayakkabi"),
    ("jewelry", "saat-taki"),
    ("watch", "saat-taki"),
    ("eyewear", "gozluk"),
    ("optic", "gozluk"),
    ("tailor", "terzi"),
    # home / tech / auto
    ("furniture", "mobilya-magazasi"),
    ("hardware", "yapi-market"),
    ("building_supply", "yapi-market"),
    ("electronics", "elektronik-magazasi"),
    ("computer", "teknik-servis"),
    ("phone_store", "elektronik-magazasi"),
    ("car_wash", "oto-yikama"),
    ("car_rental", "arac-kiralama"),
    ("car_dealer", "oto-galeri"),
    ("tire", "lastikci"),
    ("auto_part", "yedek-parca"),
    ("automotive_repair", "oto-tamir"),
    ("car_repair", "oto-tamir"),
    ("gas_station", "benzin-istasyonu"),
    ("parking", "otopark"),
    # education / services
    ("school", "okul"),
    ("university", "okul"),
    ("college", "okul"),
    ("bookstore", "kirtasiye"),
    ("stationery", "kirtasiye"),
    ("insurance", "sigorta"),
    ("lawyer", "avukat-hukuk"),
    ("attorney", "avukat-hukuk"),
    ("legal", "avukat-hukuk"),
    ("notary", "noter"),
    ("real_estate", "emlak"),
    ("bank", "banka-finans"),
    ("cargo", "kargo-kurye"),
    ("freight", "kargo-kurye"),
    ("courier", "kargo-kurye"),
    ("photograph", "fotografci"),
    ("hotel", "otel"),
    ("hostel", "pansiyon-hostel"),
    ("pet_", "pet-shop"),
    ("cleaning", "temizlik-hizmeti"),
    ("museum", "muze"),
    ("sandwich", "restoran-lokanta"),
    ("towing", "oto-tamir"),
    ("brewery", "kafe-bar"),
    ("body_shop", "oto-tamir"),
    ("auto_repair", "oto-tamir"),
    ("florist", "cicekci"),
    ("flower", "cicekci"),
    ("souvenir", "hediyelik"),
    ("sporting", "spor-magazasi"),
    ("craft", "hobi"),
    # (A) tail keyword catches -> existing slugs
    ("caterer", "restoran-lokanta"),
    ("catering", "restoran-lokanta"),
    ("fishmonger", "balikci"),
    ("cheese", "market-bakkal"),
    ("travel_agent", "seyahat-acentesi"),
    ("leasing", "arac-kiralama"),
    ("handyman", "ev-tadilat"),
    ("carpenter", "ev-tadilat"),
    ("pest_control", "ev-tadilat"),
    ("well_drilling", "ev-tadilat"),
    ("martial_arts", "spor-salonu"),
    ("billiards", "oyun-salonu"),
    ("pool_hall", "oyun-salonu"),
    ("obstetric", "doktor-uzman"),
    ("gynecolog", "doktor-uzman"),
    ("pediatric", "doktor-uzman"),
    ("cardiolog", "doktor-uzman"),
    ("orthoped", "doktor-uzman"),
    ("urolog", "doktor-uzman"),
    ("neurolog", "doktor-uzman"),
    ("oncolog", "doktor-uzman"),
    ("naturopath", "doktor-uzman"),
    ("comic", "hobi"),
    ("comedy", "tiyatro"),
    ("supplement", "eczane"),
    ("gastropub", "kafe-bar"),
    ("laundr", "temizlik-hizmeti"),
    ("roofing", "ev-tadilat"),
    ("lumber", "yapi-market"),
]

# Very safe substrings that mark a tail row non-commercial (checked AFTER the keyword
# rules so they never override a commercial match). Each is distinctive enough that it
# won't appear inside a commercial label.
NONCOMMERCIAL_HINTS = (
    "government", "municipal", "ministry", "embassy", "consulate",
    "military", "armed_forces", "religious", "mosque", "church", "temple",
    "cemetery", "natural_feature", "mountain", "_park_", "national_park",
    "transit", "railway", "manufactur", "industrial", "wholesale",
    "non_profit", "nonprofit", "_association", "political",
    "_agency", "fabricat", "machine_shop", "coworking", "_trail",
    "software", "broadcast", "advertising",
    # (B) B2B / utility / civic tail
    "b2b", "_provider", "utility", "_industry", "funeral", "cemeter",
    "jail", "prison", "shelter", "condominium", "interpreting", "_organizations",
    "airport", "palace",
)


def map_category_slug(value) -> str | None:
    """Map a raw Overture/FSQ category (or a legacy slug) to a valid Bilinç slug, or None.

    Returns only slugs present in db/categories_seed.sql (allowed_types ∋ business).
    None means "no commercial category" -- either genuinely non-commercial or unmapped.
    """
    if not value:
        return None
    v = str(value).strip().lower()
    if not v:
        return None
    if v in VALID_BUSINESS_SLUGS:
        return v
    if v in SLUG_ALIASES:
        return SLUG_ALIASES[v]
    if v in EXACT:
        return EXACT[v]
    if v in NONCOMMERCIAL:
        return None
    for needle, slug in KEYWORD_RULES:
        if needle in v:
            return slug
    for hint in NONCOMMERCIAL_HINTS:
        if hint in v:
            return None
    return None


def is_noncommercial(value) -> bool:
    """True when a raw category is a civic / natural / government / industrial / transit
    POI -- not a reviewable consumer business. Used to down-rank in the search index."""
    if not value:
        return False
    v = str(value).strip().lower()
    if v in NONCOMMERCIAL:
        return True
    return any(hint in v for hint in NONCOMMERCIAL_HINTS)


# Coarse raw-category -> L1 parent. Last resort for commercial rows that fit no precise
# slug: route to the parent's "<L1> – Diğer" bucket so the row shows under a real parent
# instead of category-less. Ordered most-distinctive -> most-general; first hit wins, and
# L1s are ordered so a domain word (e.g. "veterin", "dental") beats a generic one. Only
# reached AFTER the precise map AND the non-commercial filter, so mild fuzziness is benign.
PARENT_KEYWORDS = [
    # bebek-evcil (distinctive)
    ("veterin", "bebek-evcil"), ("pet_", "bebek-evcil"), ("animal", "bebek-evcil"),
    ("baby", "bebek-evcil"), ("child", "bebek-evcil"), ("kids", "bebek-evcil"),
    ("nursery", "bebek-evcil"), ("toy", "bebek-evcil"),
    # saglik-guzellik
    ("surg", "saglik-guzellik"), ("medical", "saglik-guzellik"), ("health", "saglik-guzellik"),
    ("dental", "saglik-guzellik"), ("pharma", "saglik-guzellik"), ("clinic", "saglik-guzellik"),
    ("therap", "saglik-guzellik"), ("optic", "saglik-guzellik"), ("hearing", "saglik-guzellik"),
    ("prosthet", "saglik-guzellik"), ("wellness", "saglik-guzellik"), ("rehab", "saglik-guzellik"),
    ("nursing", "saglik-guzellik"), ("diagnos", "saglik-guzellik"), ("laborator", "saglik-guzellik"),
    ("treatment", "saglik-guzellik"), ("audiolog", "saglik-guzellik"),
    # otomotiv
    ("motorcycle", "otomotiv"), ("motorbike", "otomotiv"), ("vehicle", "otomotiv"),
    ("auto", "otomotiv"), ("car_", "otomotiv"), ("truck", "otomotiv"), ("tire", "otomotiv"),
    # konaklama-seyahat
    ("hotel", "konaklama-seyahat"), ("motel", "konaklama-seyahat"), ("resort", "konaklama-seyahat"),
    ("lodging", "konaklama-seyahat"), ("rv_park", "konaklama-seyahat"), ("camp", "konaklama-seyahat"),
    ("vacation", "konaklama-seyahat"), ("travel", "konaklama-seyahat"), ("tour", "konaklama-seyahat"),
    ("hostel", "konaklama-seyahat"), ("guest", "konaklama-seyahat"), ("lodge", "konaklama-seyahat"),
    # egitim
    ("school", "egitim"), ("educat", "egitim"), ("tutor", "egitim"), ("academ", "egitim"),
    ("training", "egitim"), ("librar", "egitim"), ("univers", "egitim"), ("college", "egitim"),
    ("course", "egitim"),
    # spor-outdoor
    ("sport", "spor-outdoor"), ("athlet", "spor-outdoor"), ("tennis", "spor-outdoor"),
    ("basketball", "spor-outdoor"), ("soccer", "spor-outdoor"), ("golf", "spor-outdoor"),
    ("_court", "spor-outdoor"), ("stadium", "spor-outdoor"), ("ski", "spor-outdoor"),
    ("climb", "spor-outdoor"), ("hunt", "spor-outdoor"), ("_fish", "spor-outdoor"),
    ("gun", "spor-outdoor"), ("ammo", "spor-outdoor"), ("boat", "spor-outdoor"),
    ("marine", "spor-outdoor"), ("yacht", "spor-outdoor"), ("racing", "spor-outdoor"),
    ("surf", "spor-outdoor"), ("horse", "spor-outdoor"),
    # eglence
    ("music", "eglence"), ("instrument", "eglence"), ("art", "eglence"), ("gallery", "eglence"),
    ("entertain", "eglence"), ("club", "eglence"), ("venue", "eglence"), ("dvd", "eglence"),
    ("film", "eglence"), ("cinema", "eglence"), ("theat", "eglence"), ("dance", "eglence"),
    ("aquarium", "eglence"), ("zoo", "eglence"), ("amusement", "eglence"), ("game", "eglence"),
    ("hobby", "eglence"), ("casino", "eglence"), ("karaoke", "eglence"), ("exhibit", "eglence"),
    ("playground", "eglence"), ("movie", "eglence"),
    # moda
    ("cloth", "moda"), ("fashion", "moda"), ("apparel", "moda"), ("shoe", "moda"),
    ("jewel", "moda"), ("textile", "moda"), ("boutique", "moda"), ("_wear", "moda"),
    ("leather", "moda"), ("footwear", "moda"), ("costume", "moda"),
    # teknoloji
    ("electronic", "teknoloji"), ("computer", "teknoloji"), ("phone", "teknoloji"),
    ("digital", "teknoloji"), ("camera", "teknoloji"), ("appliance", "teknoloji"),
    ("telecom", "teknoloji"), ("internet", "teknoloji"), ("audio", "teknoloji"),
    # yiyecek-icecek
    ("food", "yiyecek-icecek"), ("restaurant", "yiyecek-icecek"), ("grocer", "yiyecek-icecek"),
    ("bakery", "yiyecek-icecek"), ("cheese", "yiyecek-icecek"), ("meat", "yiyecek-icecek"),
    ("beverage", "yiyecek-icecek"), ("coffee", "yiyecek-icecek"), ("confection", "yiyecek-icecek"),
    ("brew", "yiyecek-icecek"), ("dairy", "yiyecek-icecek"), ("_market", "yiyecek-icecek"),
    # ev-yasam
    ("home", "ev-yasam"), ("furniture", "ev-yasam"), ("garden", "ev-yasam"), ("build", "ev-yasam"),
    ("construct", "ev-yasam"), ("hardware", "ev-yasam"), ("decor", "ev-yasam"), ("granite", "ev-yasam"),
    ("stone", "ev-yasam"), ("security", "ev-yasam"), ("plumb", "ev-yasam"), ("paint", "ev-yasam"),
    ("kitchen", "ev-yasam"), ("interior", "ev-yasam"), ("landscap", "ev-yasam"), ("renovat", "ev-yasam"),
    ("tile", "ev-yasam"), ("glass", "ev-yasam"), ("window", "ev-yasam"), ("carpent", "ev-yasam"),
    # hizmetler (broad -> last, catches the service-y remainder)
    ("bank", "hizmetler"), ("financ", "hizmetler"), ("insur", "hizmetler"), ("legal", "hizmetler"),
    ("law", "hizmetler"), ("notary", "hizmetler"), ("estate", "hizmetler"), ("account", "hizmetler"),
    ("consult", "hizmetler"), ("invest", "hizmetler"), ("passport", "hizmetler"), ("visa", "hizmetler"),
    ("logistic", "hizmetler"), ("courier", "hizmetler"), ("cargo", "hizmetler"), ("ship", "hizmetler"),
    ("employ", "hizmetler"), ("staff", "hizmetler"), ("photo", "hizmetler"), ("design", "hizmetler"),
    ("print", "hizmetler"), ("event", "hizmetler"), ("rental", "hizmetler"), ("repair", "hizmetler"),
    ("survey", "hizmetler"), ("packing", "hizmetler"), ("service", "hizmetler"),
]


def parent_bucket_slug(value) -> str | None:
    """Coarse fallback: map a commercial raw category to its L1 parent's "Diğer" slug, or
    None if no parent is identifiable. Last resort, after the precise map + non-commercial
    filter -- gives an otherwise category-less business an honest "<L1> – Diğer" home."""
    if not value:
        return None
    v = str(value).strip().lower()
    if not v:
        return None
    for needle, l1 in PARENT_KEYWORDS:
        if needle in v:
            return L1_DIGER[l1]
    return None


def effective_category_slug(rec: dict) -> str | None:
    """Catalog record -> best valid category slug, remapping the raw category at build time.

    Three tiers: (1) the precise map of the RAW `public.category` (consistent + corrects
    the stale slugs older scrapers wrote), falling back to any pre-set `category_slug`;
    (2) None for non-commercial POIs; (3) the L1 "<parent> – Diğer" bucket for a commercial
    row that fits no precise slug -- so it still shows under a real parent, not blank."""
    pub = rec.get("public") or {}
    raw = pub.get("category")
    slug_field = pub.get("category_slug")
    precise = map_category_slug(raw) or map_category_slug(slug_field)
    if precise:
        return precise
    if is_noncommercial(raw):
        return None
    return parent_bucket_slug(raw) or parent_bucket_slug(slug_field)


def effective_district(rec: dict) -> str | None:
    """Catalog record -> district (ilçe) name, or None. Carried into the search row + the
    serving item so a card can show a locality without the full street address."""
    pub = rec.get("public") or {}
    d = (pub.get("district") or "").strip()
    return d or None
