// Fictional demo dataset for NEXT_PUBLIC_DEMO_MODE=1.
//
// EVERY business, brand, company, product, person, address, phone, barcode,
// review and fact below is invented. Names are deliberately "kurgu/örnek/
// hayal/masal/taslak/senaryo"-flavoured so nobody mistakes them for real
// entities. Only the category taxonomy, cities and districts (public reference
// data, generated from mobile/db seeds) are real.
//
// One source of truth feeds three projections:
//   - demoTables      → rows for the in-memory Supabase emulator (fakeSupabase.ts)
//   - demoRpc         → the read RPCs the public pages call
//   - demoCatalogItems→ DynamoDB-style serving items (fakeCatalog.ts) + search rows

import categoriesJson from "./categories.json";
import citiesJson from "./cities.json";
import districtsJson from "./districts.json";

export type Row = Record<string, unknown>;

// ── deterministic ids ──────────────────────────────────────────────────
function hash32(s: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}
export function demoId(key: string): string {
  const hex = [0x811c9dc5, 0x01000193, 0x5bd1e995, 0x27d4eb2f]
    .map((seed) => hash32(key, seed).toString(16).padStart(8, "0"))
    .join("");
  // RFC-4122-shaped (version nibble 5, variant 8) so any uuid-ish check passes.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const ANCHOR = Date.UTC(2026, 10, 30, 9, 0, 0); // 2026-11-30 09:00Z
const daysAgo = (d: number, h = 0) => new Date(ANCHOR - d * 86_400_000 + h * 3_600_000).toISOString();

const FOLD: Record<string, string> = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", â: "a", î: "i", û: "u" };
export function trFold(s: string): string {
  return s
    .replace(/İ/g, "i")
    .replace(/I/g, "ı")
    .toLowerCase()
    .replace(/[çğıöşüâîû]/g, (c) => FOLD[c] ?? c);
}
const slugify = (s: string) =>
  trFold(s)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

// ── reference data ─────────────────────────────────────────────────────
const categories = categoriesJson as Row[];
const cities = citiesJson as Row[];
const districts = districtsJson as Row[];
const districtId = (cityCode: string, name: string) =>
  (districts.find((d) => d.city_code === cityCode && d.name === name)?.id as number | undefined) ?? null;

// ── users ──────────────────────────────────────────────────────────────
interface UserSpec {
  key: string;
  username: string;
  display: string;
  type: "consumer" | "business_owner" | "admin";
  rep: number;
  cred: "novice" | "contributor" | "trusted" | "expert";
  since: number;
}
const USERS: UserSpec[] = [
  { key: "u_ayse", username: "kahvesever_ayse", display: "Ayşe K.", type: "consumer", rep: 340, cred: "trusted", since: 320 },
  { key: "u_mert", username: "gezgin_mert", display: "Mert T.", type: "consumer", rep: 620, cred: "expert", since: 410 },
  { key: "u_zeynep", username: "titiz_zeynep", display: "Zeynep D.", type: "consumer", rep: 135, cred: "contributor", since: 200 },
  { key: "u_can", username: "tadimci_can", display: "Can Ö.", type: "consumer", rep: 45, cred: "novice", since: 60 },
  { key: "u_elif", username: "mahalle_elif", display: "Elif S.", type: "consumer", rep: 215, cred: "contributor", since: 250 },
  { key: "u_bora", username: "bora_inceler", display: "Bora A.", type: "consumer", rep: 510, cred: "trusted", since: 380 },
  { key: "u_owner", username: "kurgu_isletmeci", display: "Kurgu İşletmeci", type: "business_owner", rep: 90, cred: "contributor", since: 150 },
  { key: "u_system", username: "bilinc_kayitlar", display: "Bilinç Resmi Kayıtlar", type: "admin", rep: 0, cred: "expert", since: 420 },
];
const uid = (k: string) => demoId(k);

// ── catalog (businesses, brands, companies, holdings, products) ───────
interface ListingSpec {
  key: string;
  name: string;
  type: "business" | "product" | "brand";
  orgKind?: "holding" | "company" | "brand";
  cat?: string;
  city?: string;
  district?: string;
  address?: string;
  lat?: number;
  lon?: number;
  parent?: string; // product → brand (parentId)
  brand?: string; // business → chain brand (brandId)
  owner?: string; // brand/company → owning company/holding (owners edge)
  desc: string;
  created: number; // days ago
  barcode?: string;
}

const L: ListingSpec[] = [
  // Holdings / companies / brands (ownership chains)
  { key: "h_guc", name: "Güç Holding", type: "brand", orgKind: "holding", desc: "Kurgusal bir sanayi holdingi. Beyaz eşya ve elektronik şirketlerinin çatı kuruluşu olarak demo amaçlı oluşturuldu.", created: 300 },
  { key: "c_demirce", name: "Demirçe A.Ş.", type: "brand", orgKind: "company", cat: "beyaz-esya", owner: "h_guc", desc: "Güç Holding'e bağlı kurgusal beyaz eşya ve elektronik üreticisi.", created: 290 },
  { key: "br_tevo", name: "Tevo", type: "brand", orgKind: "brand", cat: "beyaz-esya", owner: "c_demirce", desc: "Demirçe A.Ş.'nin kurgusal beyaz eşya markası.", created: 280 },
  { key: "br_yanki", name: "Yankı", type: "brand", orgKind: "brand", cat: "ses-goruntu", owner: "c_demirce", desc: "Demirçe A.Ş.'nin kurgusal ses sistemleri markası.", created: 275 },
  { key: "h_kurgu", name: "Kurgu Holding", type: "brand", orgKind: "holding", desc: "Tekstil, enerji ve elektronik alanlarında faaliyet gösteren kurgusal bir holding.", created: 310 },
  { key: "br_yeltek", name: "Yeltek", type: "brand", orgKind: "company", cat: "televizyon", owner: "h_kurgu", desc: "Hem üretici şirket hem tüketici markası olan kurgusal elektronik firması.", created: 270 },
  { key: "br_ulfet", name: "Ülfet", type: "brand", orgKind: "brand", cat: "tatli-atistirmalik", desc: "Kurgusal bisküvi ve çikolata markası.", created: 260 },
  { key: "br_sutkoy", name: "Sütköy", type: "brand", orgKind: "brand", cat: "sut-urunleri", desc: "Kurgusal süt ürünleri markası.", created: 255 },
  { key: "br_izgul", name: "İzgül Çiftliği", type: "brand", orgKind: "brand", cat: "peynir", desc: "Kurgusal bir peynir üreticisi.", created: 250 },
  { key: "br_sepetci", name: "Sepetçi", type: "brand", orgKind: "brand", cat: "market-bakkal", desc: "Kurgusal ulusal süpermarket zinciri.", created: 240 },
  { key: "br_fincanzade", name: "Fincanzade", type: "brand", orgKind: "brand", cat: "kafe-bar", desc: "Kurgusal kahve dükkânı zinciri.", created: 235 },

  // Products
  { key: "p_tevo_buz", name: "Tevo No-Frost Buzdolabı TK-500", type: "product", cat: "beyaz-esya", parent: "br_tevo", barcode: "8690000100015", desc: "500 litre, A++ enerji sınıfı (kurgusal ürün).", created: 120 },
  { key: "p_tevo_cam", name: "Tevo Çamaşır Makinesi TÇ-8", type: "product", cat: "beyaz-esya", parent: "br_tevo", barcode: "8690000100022", desc: "8 kg kapasiteli, 1200 devir (kurgusal ürün).", created: 115 },
  { key: "p_yanki_hop", name: "Yankı Taşınabilir Bluetooth Hoparlör", type: "product", cat: "ses-goruntu", parent: "br_yanki", barcode: "8690000100039", desc: "Suya dayanıklı, 12 saat pil ömrü (kurgusal ürün).", created: 100 },
  { key: "p_yeltek_tv", name: "Yeltek 55 inç 4K Televizyon", type: "product", cat: "televizyon", parent: "br_yeltek", barcode: "8690000100046", desc: "55 inç, 4K UHD, akıllı TV (kurgusal ürün).", created: 95 },
  { key: "p_ulfet_gofret", name: "Ülfet Çikolatalı Gofret 36 g", type: "product", cat: "tatli-atistirmalik", parent: "br_ulfet", barcode: "8690000100053", desc: "Fındık kremalı, sütlü çikolata kaplı gofret (kurgusal ürün).", created: 90 },
  { key: "p_ulfet_bitter", name: "Ülfet Bitter Çikolata %60 80 g", type: "product", cat: "tatli-atistirmalik", parent: "br_ulfet", barcode: "8690000100060", desc: "%60 kakao oranlı bitter çikolata (kurgusal ürün).", created: 85 },
  { key: "p_sutkoy_peynir", name: "Sütköy Tam Yağlı Beyaz Peynir 500 g", type: "product", cat: "peynir", parent: "br_sutkoy", barcode: "8690000100077", desc: "İnek sütünden tam yağlı beyaz peynir (kurgusal ürün).", created: 80 },
  { key: "p_sutkoy_ayran", name: "Sütköy Ayran 1 L", type: "product", cat: "ayran", parent: "br_sutkoy", barcode: "8690000100084", desc: "Pastörize ayran (kurgusal ürün).", created: 75 },
  { key: "p_izgul_kasar", name: "İzgül Taze Kaşar Peyniri 1000 g", type: "product", cat: "peynir", parent: "br_izgul", barcode: "8690000100091", desc: "Taze kaşar peyniri (kurgusal ürün).", created: 70 },
  { key: "p_fincan_filtre", name: "Fincanzade Filtre Kahve 250 g", type: "product", cat: "sicak-icecek", parent: "br_fincanzade", barcode: "8690000100107", desc: "Orta kavrum çekirdek kahve (kurgusal ürün).", created: 65 },

  // Businesses
  { key: "b_kurgukahve", name: "Kurgu Kahve Moda", type: "business", cat: "kafe-bar", city: "34", district: "Kadıköy", address: "Örnek Sk. No:12, Moda", lat: 40.9845, lon: 29.027, desc: "Üçüncü dalga kahve ve ev yapımı tatlılar sunan kurgusal bir kafe.", created: 210 },
  { key: "b_ornekfirin", name: "Örnek Fırın & Pastane", type: "business", cat: "firin-pastane", city: "34", district: "Beşiktaş", address: "Deneme Cd. No:4", lat: 41.043, lon: 29.006, desc: "Taş fırın ekmekleri ve glutensiz ürünleriyle bilinen kurgusal fırın.", created: 205 },
  { key: "b_hayalkofte", name: "Hayal Köftecisi", type: "business", cat: "restoran-lokanta", city: "34", district: "Fatih", address: "Masal Sk. No:7", lat: 41.0186, lon: 28.95, desc: "1950'lerden beri aynı tarifle köfte yapan kurgusal bir lokanta.", created: 200 },
  { key: "b_maviyunus", name: "Mavi Yunus Balık Evi", type: "business", cat: "restoran-lokanta", city: "35", district: "Karşıyaka", address: "Kurgu Kordon No:21", lat: 38.46, lon: 27.11, desc: "Günlük balık ve meze sunan kurgusal sahil restoranı.", created: 190 },
  { key: "b_masaleczane", name: "Masal Eczanesi", type: "business", cat: "eczane", city: "06", district: "Çankaya", address: "Hayal Bulvarı No:15", lat: 39.918, lon: 32.862, desc: "Mahalle eczanesi (kurgusal).", created: 185 },
  { key: "b_taslakkuafor", name: "Taslak Kuaför", type: "business", cat: "kuafor-berber", city: "35", district: "Konak", address: "Deneme Pasajı No:3", lat: 38.419, lon: 27.128, desc: "Kadın ve erkek kuaförü (kurgusal).", created: 180 },
  { key: "b_kurmacaspor", name: "Kurmaca Spor Salonu", type: "business", cat: "spor-salonu", city: "16", district: "Nilüfer", address: "Senaryo Cd. No:40", lat: 40.213, lon: 28.983, desc: "Fitness, pilates ve grup dersleri sunan kurgusal spor salonu.", created: 175 },
  { key: "b_senaryootel", name: "Senaryo Otel Kaleiçi", type: "business", cat: "otel", city: "07", district: "Muratpaşa", address: "Kurgu Kapısı Sk. No:9", lat: 36.885, lon: 30.704, desc: "Tarihi konakta 18 odalı butik otel (kurgusal).", created: 170 },
  { key: "b_ornekdis", name: "Örnek Ağız ve Diş Sağlığı Polikliniği", type: "business", cat: "hastane-klinik", city: "06", district: "Çankaya", address: "Taslak Sk. No:2", lat: 39.905, lon: 32.86, desc: "Özel diş polikliniği (kurgusal).", created: 160 },
  { key: "b_patiklinik", name: "Pati Dostu Veteriner Kliniği", type: "business", cat: "veteriner", city: "34", district: "Üsküdar", address: "Hayal Mah. No:18", lat: 41.023, lon: 29.015, desc: "Kedi ve köpekler için veteriner kliniği (kurgusal).", created: 150 },
  { key: "b_hayaloto", name: "Hayal Oto Yıkama", type: "business", cat: "oto-yikama", city: "16", district: "Osmangazi", address: "Örnek Sanayi Sitesi No:11", lat: 40.195, lon: 29.06, desc: "İç-dış detaylı oto yıkama (kurgusal).", created: 140 },
  { key: "b_kurgukitap", name: "Kurgu Kırtasiye & Kitap", type: "business", cat: "kirtasiye", city: "26", district: "Tepebaşı", address: "Masal Çarşısı No:6", lat: 39.79, lon: 30.5, desc: "Kırtasiye ve ikinci el kitap (kurgusal).", created: 130 },
  { key: "b_lalecicek", name: "Kurgulale Çiçekçilik", type: "business", cat: "cicekci", city: "35", district: "Bornova", address: "Deneme Sk. No:27", lat: 38.467, lon: 27.221, desc: "Mahalle çiçekçisi (kurgusal).", created: 125 },
  { key: "b_yeltekservis", name: "Yeltek Yetkili Servis Kadıköy", type: "business", cat: "teknik-servis", brand: "br_yeltek", city: "34", district: "Kadıköy", address: "Kurgu Cd. No:88", lat: 40.99, lon: 29.03, desc: "Bağımsız işletilen kurgusal yetkili servis.", created: 110 },
  { key: "b_tevobayi", name: "Tevo Bayi Nilüfer", type: "business", cat: "elektronik-magazasi", brand: "br_tevo", city: "16", district: "Nilüfer", address: "Taslak Bulvarı No:5", lat: 40.22, lon: 28.97, desc: "Bağımsız kurgusal bayi.", created: 105 },
  { key: "b_sepetci_bornova", name: "Sepetçi Market Bornova", type: "business", cat: "market-bakkal", brand: "br_sepetci", city: "35", district: "Bornova", address: "Örnek Cd. No:101", lat: 38.462, lon: 27.215, desc: "Sepetçi zincirinin kurgusal şubesi.", created: 100 },
  { key: "b_sepetci_cankaya", name: "Sepetçi Market Çankaya", type: "business", cat: "market-bakkal", brand: "br_sepetci", city: "06", district: "Çankaya", address: "Deneme Bulvarı No:50", lat: 39.91, lon: 32.85, desc: "Sepetçi zincirinin kurgusal şubesi.", created: 95 },
  { key: "b_fincan_alsancak", name: "Fincanzade Alsancak", type: "business", cat: "kafe-bar", brand: "br_fincanzade", city: "35", district: "Konak", address: "Kurgu Sk. No:14, Alsancak", lat: 38.437, lon: 27.143, desc: "Fincanzade zincirinin kurgusal şubesi.", created: 90 },
  { key: "b_fincan_besiktas", name: "Fincanzade Beşiktaş", type: "business", cat: "kafe-bar", brand: "br_fincanzade", city: "34", district: "Beşiktaş", address: "Hayal Meydanı No:1", lat: 41.042, lon: 29.009, desc: "Fincanzade zincirinin kurgusal şubesi.", created: 45 },
];
const lid = (k: string) => demoId("listing:" + k);
const byKey = new Map(L.map((s) => [s.key, s]));

// ── reviews ────────────────────────────────────────────────────────────
type RSpec = [listing: string, user: string, rating: number, title: string, content: string, days: number, helpful?: number, reply?: string];
const R: RSpec[] = [
  ["b_kurgukahve", "u_ayse", 5, "Mahallenin en iyi filtre kahvesi", "Çekirdekler her hafta değişiyor, baristalar demleme yöntemini anlatmaktan keyif alıyor. Havuçlu kek de çok başarılı.", 12, 14, "Güzel yorumunuz için teşekkür ederiz, yeni çekirdeklerimizi de bekleriz!"],
  ["b_kurgukahve", "u_can", 4, "Sakin ve temiz", "Hafta içi öğleden sonra çalışmak için ideal. Hafta sonu biraz kalabalık oluyor.", 30, 3],
  ["b_kurgukahve", "u_zeynep", 3, "Fiyatlar biraz yüksek", "Kahve güzel ama tatlı porsiyonları fiyatına göre küçük.", 45, 6],
  ["b_ornekfirin", "u_mert", 5, "Taş fırın ekmeği gerçekten farklı", "Ekşi mayalı köy ekmeği ertesi gün bile tazeliğini koruyor. Glutensiz ürünlerin ayrı rafta olması çok önemli.", 8, 22],
  ["b_ornekfirin", "u_elif", 4, "Sabah erken açık", "07.00'de açık olması işe giderken çok işime yarıyor. Poğaçalar bazen bitmiş oluyor.", 26, 4],
  ["b_hayalkofte", "u_bora", 5, "Klasik lezzet", "Köftenin kıvamı, piyazın sosu, hepsi yerinde. Servis hızlı.", 5, 18],
  ["b_hayalkofte", "u_can", 4, "Öğle arası kalabalık", "Lezzet harika ama 12.30 civarı yer bulmak zor.", 20, 2],
  ["b_hayalkofte", "u_ayse", 2, "Bu sefer hayal kırıklığı", "Köfteler kuru geldi, ayran da ılıktı. Belki yoğun bir güne denk geldim.", 34, 9, "Yaşadığınız deneyim için üzgünüz; o gün soğutucumuz arızalanmıştı, değiştirdik. Tekrar bekleriz."],
  ["b_maviyunus", "u_mert", 4, "Taze balık, güzel manzara", "Levrek ızgara çok iyiydi. Mezeler taze. Hesap biraz kabarık.", 15, 11],
  ["b_maviyunus", "u_zeynep", 2, "Soğuk zincir konusunda tedirgin oldum", "Teşhirdeki balıklar buz üzerinde değildi. Lezzet fena değildi ama hijyen konusunda daha dikkatli olmalılar.", 40, 15, "Geri bildiriminiz için teşekkürler. Teşhir dolabımızı yeniledik, soğuk zincir kayıtlarımızı da artık her gün tutuyoruz."],
  ["b_masaleczane", "u_elif", 5, "Çok ilgililer", "Reçetemdeki ilacın muadilini sabırla anlattılar. Nöbet günleri kapıda net yazıyor.", 18, 7],
  ["b_taslakkuafor", "u_ayse", 4, "Randevuya sadık", "Randevu saatinde başladılar, fön çekimi çok iyi.", 22, 3],
  ["b_taslakkuafor", "u_zeynep", 3, "Fiyat listesi yok", "Hizmet güzel ama fiyat listesi asılı değil, sorunca söylüyorlar.", 50, 8],
  ["b_kurmacaspor", "u_bora", 5, "Ekipman yeni ve bakımlı", "Aletler temiz, antrenörler ilgili. Duşlar hiç beklemeden kullanılabiliyor.", 9, 12],
  ["b_kurmacaspor", "u_can", 3, "Akşam saatleri çok kalabalık", "18.00-20.00 arası makine sırası oluyor. Sabah saatleri çok daha rahat.", 28, 5],
  ["b_senaryootel", "u_mert", 5, "Tarihi atmosfer, modern konfor", "Oda küçük ama çok şık. Kahvaltıda yerel ürünler vardı. Personel çok nazik.", 60, 13],
  ["b_senaryootel", "u_elif", 4, "Konum harika", "Kaleiçi'nde her yere yürüme mesafesinde. Otopark yok, bunu bilerek gelin.", 75, 6],
  ["b_ornekdis", "u_zeynep", 4, "Ağrısız tedavi", "Kanal tedavisi beklediğimden çok daha rahat geçti. Ücretler önceden yazılı verildi.", 33, 4],
  ["b_patiklinik", "u_ayse", 5, "Kedim için çok özenliler", "Aşı takvimini mesajla hatırlatıyorlar. Muayene ücreti makul.", 14, 9],
  ["b_patiklinik", "u_bora", 2, "Gece acilde kimse yoktu", "Hafta sonu gece aradığımızda telefona çıkan olmadı. Gündüz hizmeti iyi ama 7/24 yazmasınlar.", 38, 11, "Hafta sonu gece acil hizmetimiz maalesef yok; tabelamızı ve web sayfamızı güncelledik. Bilgilendirmeniz için teşekkürler."],
  ["b_hayaloto", "u_can", 4, "Detaylı iç temizlik", "Koltuk yıkama dahil iki saat sürdü ama sonuç çok iyi.", 19, 2],
  ["b_kurgukitap", "u_elif", 5, "İkinci el kitap cenneti", "Raflar düzenli, aradığım baskıyı buldum. Öğrencilere indirim var.", 27, 5],
  ["b_lalecicek", "u_mert", 4, "Taze çiçek", "Aranjman fotoğraftakiyle birebir aynıydı, zamanında teslim edildi.", 41, 3],
  ["b_yeltekservis", "u_bora", 3, "İşini biliyorlar ama yavaş", "Televizyonun anakartı değişti, parça gelmesi 3 hafta sürdü. Bilgilendirme iyiydi.", 16, 8],
  ["b_tevobayi", "u_zeynep", 4, "Kurulum dahil", "Buzdolabını aldığım gün kurdular, eskiyi de götürdüler.", 24, 3],
  ["b_sepetci_bornova", "u_ayse", 3, "Raf ve kasa fiyatı farklı", "İki üründe raftaki etiketle kasadaki fiyat farklı çıktı. Fark iade edildi ama dikkat etmek lazım.", 11, 16],
  ["b_sepetci_cankaya", "u_mert", 4, "Geniş ürün yelpazesi", "Yerel üretici reyonu güzel. Otoparkı geniş.", 35, 4],
  ["b_fincan_alsancak", "u_elif", 4, "Zincir ama samimi", "Baristalar müdavimleri tanıyor. Bitki sütü seçenekleri ücretsiz.", 7, 5],
  ["b_fincan_besiktas", "u_can", 3, "Yeni şube, henüz oturmamış", "Siparişler biraz geç geldi, mekân çok güzel ama.", 3, 1],
  ["p_tevo_buz", "u_bora", 4, "Sessiz ve geniş", "Gece neredeyse hiç ses yapmıyor. Kapı rafları biraz dar.", 44, 10],
  ["p_tevo_cam", "u_zeynep", 2, "Kapı kilidi arızalandı", "Altıncı ayda kapı kilidi çalışmaz oldu, garanti kapsamında değiştirildi.", 52, 14],
  ["p_yanki_hop", "u_can", 3, "Ses güzel, şarjda ısınıyor", "Ses kalitesi fiyatına göre iyi ama şarj olurken belirgin şekilde ısınıyor.", 29, 12],
  ["p_yeltek_tv", "u_mert", 4, "Görüntü kaliteli", "4K içeriklerde renkler çok canlı. Arayüz zaman zaman yavaşlıyor.", 48, 7],
  ["p_ulfet_gofret", "u_ayse", 3, "Küçüldü ama fiyat aynı", "Paket 40 gramdan 36 grama düşmüş, fiyat değişmemiş. Lezzet aynı.", 21, 25],
  ["p_ulfet_bitter", "u_elif", 5, "Tam kıvamında", "Fazla şekerli değil, kakao oranı yazanla uyumlu.", 55, 3],
  ["p_sutkoy_peynir", "u_bora", 4, "Kahvaltıların vazgeçilmezi", "Tuz oranı dengeli, kolay dağılmıyor.", 63, 4],
  ["p_sutkoy_ayran", "u_can", 4, "Köpüklü ve ferah", "Fazla tuzlu değil, köpüğü güzel.", 17, 2],
  ["p_izgul_kasar", "u_zeynep", 1, "Erimiyor, plastik gibi", "Tostta hiç erimedi ve yağlı bir tat bıraktı. Resmi kayıttaki bulguyla da örtüşüyor.", 13, 19],
  ["p_fincan_filtre", "u_mert", 4, "Dengeli kavrum", "Asiditesi düşük, sütlü içmeye uygun.", 37, 3],
  ["br_fincanzade", "u_bora", 4, "Şubeler arasında tutarlı", "Hangi şubeye gitsem aynı kalitede kahve alabiliyorum.", 31, 4],
  ["br_tevo", "u_elif", 3, "Satış sonrası hizmet orta", "Ürünler sağlam ama çağrı merkezine ulaşmak zor.", 58, 6],
];

// ── facts ──────────────────────────────────────────────────────────────
interface FactSpec {
  key: string;
  listing: string;
  user: string;
  statement: string;
  category: string;
  status: "verified" | "disputed" | "pending" | "needs_review";
  days: number;
  helpful: number;
  source?: { source: string; url: string };
  evidence?: string;
  reply?: string;
  checks?: [verify: number, dispute: number];
}
const F: FactSpec[] = [
  // Official-record style (fictional) — rendered with an official-source chip.
  { key: "f_izgul", listing: "p_izgul_kasar", user: "u_system", category: "health", status: "verified", days: 13, helpful: 41,
    statement: "İzgül Çiftliği — Taze Kaşar Peyniri 1000 g: Bitkisel yağ tespit edildi. (Kurgusal demo kaydı)",
    source: { source: "demo:tarim", url: "https://example.org/demo/resmi-kayit/tarim-0001" } },
  { key: "f_yanki", listing: "p_yanki_hop", user: "u_system", category: "safety", status: "verified", days: 27, helpful: 18,
    statement: "Yankı — Taşınabilir Bluetooth Hoparlör: Şarj sırasında aşırı ısınma riski nedeniyle piyasadan toplatma kararı. (Kurgusal demo kaydı)",
    source: { source: "demo:gubis", url: "https://example.org/demo/resmi-kayit/gubis-0001" } },
  { key: "f_tevo_cam", listing: "p_tevo_cam", user: "u_system", category: "safety", status: "verified", days: 49, helpful: 12,
    statement: "Tevo — Çamaşır Makinesi TÇ-8: Kapı kilidinin çalışma sırasında açılabilmesi nedeniyle yaralanma riski. (Kurgusal demo kaydı)",
    source: { source: "demo:eu", url: "https://example.org/demo/resmi-kayit/eu-0001" },
    reply: "Etkilenen seri numaralı ürünler için ücretsiz kilit değişimi kampanyası başlattık." },
  // Company / holding level — cascades down the ownership ladder.
  { key: "f_demirce_labor", listing: "c_demirce", user: "u_bora", category: "labor", status: "disputed", days: 33, helpful: 9,
    statement: "Demirçe A.Ş. fabrikasında fazla mesai ücretlerinin iki aya kadar geç ödendiği yönünde çalışan beyanları var.",
    evidence: "https://example.org/demo/haber/demirce-mesai", checks: [4, 6],
    reply: "Tüm fazla mesai ödemeleri bordroyla birlikte yapılmaktadır; iddiaları kabul etmiyoruz." },
  { key: "f_guc_env", listing: "h_guc", user: "u_mert", category: "environmental", status: "verified", days: 70, helpful: 7,
    statement: "Güç Holding, 2026 sürdürülebilirlik raporunda üretim tesislerindeki karbon emisyonunu bir önceki yıla göre %12 azalttığını açıkladı.",
    evidence: "https://example.org/demo/rapor/guc-surdurulebilirlik-2026", checks: [7, 0] },
  // Community-reported
  { key: "f_kahve_access", listing: "b_kurgukahve", user: "u_ayse", category: "other", status: "verified", days: 40, helpful: 15,
    statement: "Mekân tekerlekli sandalye erişimine uygun; girişte rampa ve geniş tuvalet bulunuyor.", checks: [6, 0] },
  { key: "f_firin_gluten", listing: "b_ornekfirin", user: "u_mert", category: "quality", status: "verified", days: 25, helpful: 20,
    statement: "Glutensiz ürünler ayrı tezgâhta ve ayrı fırında hazırlanıyor.", checks: [8, 1] },
  { key: "f_kofte_kiyma", listing: "b_hayalkofte", user: "u_bora", category: "quality", status: "verified", days: 19, helpful: 10,
    statement: "Köfteler her sabah dükkânda, müşterinin görebileceği şekilde çekilen kıymayla hazırlanıyor.", checks: [5, 0] },
  { key: "f_balik_zincir", listing: "b_maviyunus", user: "u_zeynep", category: "health", status: "verified", days: 39, helpful: 17,
    statement: "Belediye denetiminde balık teşhir dolabında soğuk zincir ihlali tespit edildi ve işletmeye uyarı verildi.",
    evidence: "https://example.org/demo/denetim/mavi-yunus", checks: [9, 1],
    reply: "Denetimde belirtilen eksiklik aynı gün giderildi; yeni teşhir dolabı alındı." },
  { key: "f_sepetci_fiyat", listing: "b_sepetci_bornova", user: "u_ayse", category: "legal", status: "disputed", days: 11, helpful: 13,
    statement: "Raf etiketindeki fiyat ile kasada okunan fiyat arasında birden fazla üründe fark olduğu bildirildi.", checks: [5, 4] },
  { key: "f_spor_sertifika", listing: "b_kurmacaspor", user: "u_bora", category: "labor", status: "verified", days: 22, helpful: 6,
    statement: "Antrenörlerin sigortalı ve sertifikalı olduğu, salon girişinde belgeleriyle ilan ediliyor.", checks: [4, 0] },
  { key: "f_ulfet_gramaj", listing: "br_ulfet", user: "u_elif", category: "quality", status: "verified", days: 21, helpful: 33,
    statement: "Ülfet Çikolatalı Gofret'in gramajı aynı raf fiyatıyla 40 g'dan 36 g'a düşürüldü (gizli küçültme).",
    evidence: "https://example.org/demo/fotograf/ulfet-ambalaj", checks: [11, 1] },
  { key: "f_otel_plastik", listing: "b_senaryootel", user: "u_mert", category: "environmental", status: "verified", days: 66, helpful: 5,
    statement: "Otel, tüm odalarda tek kullanımlık plastik banyo ürünlerini kaldırdı.", checks: [3, 0] },
  { key: "f_veteriner_acil", listing: "b_patiklinik", user: "u_bora", category: "other", status: "disputed", days: 38, helpful: 8,
    statement: "Klinik '7/24 acil' ilan etmesine rağmen hafta sonu geceleri hizmet verilmiyor.", checks: [3, 3],
    reply: "Hafta sonu gece acil hizmetimiz bulunmadığını tabelamıza ekledik." },
  { key: "f_eczane_pending", listing: "b_masaleczane", user: "u_can", category: "other", status: "pending", days: 2, helpful: 0,
    statement: "Eczane pazar günleri de açık (topluluk doğrulaması bekleniyor)." },
];

// ── table rows ─────────────────────────────────────────────────────────
const users: Row[] = USERS.map((u) => ({
  id: uid(u.key),
  username: u.username,
  display_name: u.display,
  avatar_url: null,
  user_type: u.type,
  reputation_score: u.rep,
  credibility_level: u.cred,
  created_at: daysAgo(u.since),
  last_active: daysAgo(1),
  is_active: true,
}));

const reviews: Row[] = R.map(([lk, uk, rating, title, content, days, helpful = 0], i) => ({
  id: demoId(`review:${i}`),
  listing_id: lid(lk),
  user_id: uid(uk),
  rating,
  title,
  content,
  helpful_count: helpful,
  status: "active",
  is_flagged: false,
  created_at: daysAgo(days, i % 9),
  updated_at: daysAgo(days, i % 9),
  edited_at: null,
  listing_name: byKey.get(lk)!.name,
  listing_slug: slugify(byKey.get(lk)!.name),
  review_aspect: null,
}));

const reviewResponses: Row[] = R.flatMap(([lk, , , , , days, , reply], i) =>
  reply
    ? [{
        id: demoId(`review_response:${i}`),
        review_id: demoId(`review:${i}`),
        listing_id: lid(lk),
        user_id: uid("u_owner"),
        content: reply,
        created_at: daysAgo(days - 1),
        updated_at: daysAgo(days - 1),
      }]
    : [],
);

const facts: Row[] = F.map((f) => ({
  id: demoId(`fact:${f.key}`),
  listing_id: lid(f.listing),
  user_id: uid(f.user),
  statement: f.statement,
  category: f.category,
  verification_status: f.status,
  truth_guarantee: false,
  helpful_count: f.helpful,
  is_flagged: false,
  created_at: daysAgo(f.days),
  updated_at: daysAgo(f.days),
  edited_at: null,
  evidence_url: f.evidence ?? null,
  listing_name: byKey.get(f.listing)!.name,
  listing_slug: slugify(byKey.get(f.listing)!.name),
  record_state: null,
}));

const factSources: Row[] = F.flatMap((f) =>
  f.source
    ? [{
        id: demoId(`fact_source:${f.key}`),
        fact_id: demoId(`fact:${f.key}`),
        source: f.source.source,
        external_key: `demo:${f.key}`,
        source_url: f.source.url,
        raw_json: { demo: true },
        created_at: daysAgo(f.days),
      }]
    : [],
);

const factResponses: Row[] = F.flatMap((f) =>
  f.reply
    ? [{
        id: demoId(`fact_response:${f.key}`),
        fact_id: demoId(`fact:${f.key}`),
        listing_id: lid(f.listing),
        user_id: uid("u_owner"),
        content: f.reply,
        created_at: daysAgo(f.days - 2),
        updated_at: daysAgo(f.days - 2),
      }]
    : [],
);

const voters = ["u_ayse", "u_mert", "u_zeynep", "u_can", "u_elif", "u_bora", "u_owner"];
const factChecks: Row[] = F.flatMap((f) => {
  const [v, d] = f.checks ?? [0, 0];
  return Array.from({ length: v + d }, (_, i) => ({
    id: demoId(`fact_check:${f.key}:${i}`),
    fact_id: demoId(`fact:${f.key}`),
    user_id: demoId(`voter:${voters[i % voters.length]}:${i}`),
    vote: i < v ? "verify" : "dispute",
    comment: null,
    evidence_url: null,
    created_at: daysAgo(Math.max(0, f.days - 1 - (i % 5))),
  }));
});

// Ratings/counters derived from the reviews above.
const stats = new Map<string, { n: number; sum: number }>();
for (const r of reviews) {
  const s = stats.get(r.listing_id as string) ?? { n: 0, sum: 0 };
  s.n += 1;
  s.sum += r.rating as number;
  stats.set(r.listing_id as string, s);
}
const ratingOf = (id: string) => {
  const s = stats.get(id);
  return s ? Math.round((s.sum / s.n) * 100) / 100 : 0;
};
const reviewCountOf = (id: string) => stats.get(id)?.n ?? 0;

const listings: Row[] = L.map((s) => ({
  id: lid(s.key),
  slug: slugify(s.name),
  name: s.name,
  description: s.desc,
  entity_type: s.type,
  status: "active",
  parent_id: s.parent ? lid(s.parent) : null,
  city_code: s.city ?? null,
  district_id: s.city && s.district ? districtId(s.city, s.district) : null,
  address_line: s.address ?? null,
  latitude: s.lat ?? null,
  longitude: s.lon ?? null,
  merged_into_id: null,
  average_rating: ratingOf(lid(s.key)),
  total_reviews: reviewCountOf(lid(s.key)),
  created_by: null,
  created_at: daysAgo(s.created),
  updated_at: daysAgo(Math.max(0, s.created - 10)),
  source: "demo",
  source_id: s.key,
}));

export const demoTables: Record<string, Row[]> = {
  users,
  listings,
  reviews,
  review_responses: reviewResponses,
  review_photos: [],
  review_votes: [],
  facts,
  fact_sources: factSources,
  fact_responses: factResponses,
  fact_checks: factChecks,
  fact_votes: [],
  listing_photos: [],
  categories,
  cities,
  districts,
  user_blocks: [],
  subscriptions: [],
  listing_claims: [],
  listing_edits: [],
  listing_suggestions: [],
  content_reports: [],
  moderation_log: [],
  ownership_overrides: [],
  user_push_tokens: [],
};

// ── catalog serving items (DynamoDB shape) ─────────────────────────────
const cityName = (code?: string) => cities.find((c) => c.code === code)?.name as string | undefined;
const invRating = (r: number) => String(Math.round((5 - r) * 1000)).padStart(5, "0");

export const demoCatalogItems: Row[] = L.map((s) => {
  const id = lid(s.key);
  const rating = ratingOf(id);
  const parentKey = s.parent ?? (s.type === "business" ? s.brand : s.owner);
  const item: Row = {
    PK: `L#${id}`,
    SK: "META",
    name: s.name,
    slug: slugify(s.name),
    entityType: s.type,
    status: "active",
    description: s.desc,
    rating,
    totalReviews: reviewCountOf(id),
    source: "demo",
    sourceId: s.key,
    createdAt: daysAgo(s.created),
    updatedAt: daysAgo(Math.max(0, s.created - 10)),
    GSI3PK: `TYPE#${s.type}`,
    GSI3SK: daysAgo(s.created),
  };
  if (s.orgKind) item.orgKind = s.orgKind;
  if (s.cat) {
    item.categories = [{ slug: s.cat, primary: true }];
    item.GSI1PK = `CAT#${s.cat}`;
    item.GSI1SK = `R#${invRating(rating)}#${id}`;
  }
  if (s.city) {
    item.cityCode = s.city;
    item.district = s.district;
    item.addressLine = `${s.address}, ${s.district}/${cityName(s.city)}`;
    item.latitude = s.lat;
    item.longitude = s.lon;
    item.GSI2PK = `CITY#${s.city}`;
    item.GSI2SK = `CAT#${s.cat}#R#${invRating(rating)}#${id}`;
    item.contacts = { phone: "+90 000 000 00 00", website: "https://example.com" };
    item.hours = [1, 2, 3, 4, 5, 6, 0].map((day) =>
      day === 0 ? { day, closed: true } : { day, open: "09:00", close: day === 6 ? "16:00" : "20:00" },
    );
  }
  if (s.parent) item.parentId = `L#${lid(s.parent)}`;
  if (s.brand) item.brandId = `L#${lid(s.brand)}`;
  if (s.owner) {
    item.owners = [{ owner_id: lid(s.owner), edge_kind: "owned_by", proportion: null, valid_from: "2020-01-01", valid_to: null, rank: "normal" }];
  }
  if (parentKey) item.GSI4PK = `PARENT#L#${lid(parentKey)}`;
  if (s.barcode) {
    item.productData = { barcode: s.barcode, allBarcodes: [s.barcode], brand: s.parent ? byKey.get(s.parent)!.name : undefined };
  }
  return item;
});

// ── RPCs used by public pages ──────────────────────────────────────────
const listingCountByCat = new Map<string, number>();
for (const s of L) if (s.cat) listingCountByCat.set(s.cat, (listingCountByCat.get(s.cat) ?? 0) + 1);
const catById = new Map(categories.map((c) => [c.id as string, c]));

function catRow(c: Row) {
  const parent = c.parent_id ? catById.get(c.parent_id as string) : undefined;
  const ownCount = listingCountByCat.get(c.slug as string) ?? 0;
  const childCount = c.parent_id
    ? 0
    : categories.filter((x) => x.parent_id === c.id).reduce((n, x) => n + (listingCountByCat.get(x.slug as string) ?? 0), 0);
  return {
    id: c.id,
    slug: c.slug,
    name: c.name,
    name_en: c.name_en,
    icon: c.icon,
    parent_id: c.parent_id,
    parent_slug: parent?.slug ?? null,
    parent_name: parent?.name ?? null,
    listing_count: ownCount + childCount,
  };
}

export const demoRpc: Record<string, (args: Record<string, unknown>) => unknown> = {
  get_category_tree: () =>
    categories.map((c) => ({ ...catRow(c), depth: c.parent_id ? 1 : 0 })),
  get_categories_for_type: ({ p_entity_type, p_parent_only }) =>
    categories
      .filter((c) => (c.allowed_types as string[]).includes(String(p_entity_type)))
      .filter((c) => !p_parent_only || !c.parent_id)
      .sort((a, b) => (a.sort_order as number) - (b.sort_order as number))
      .map(catRow),
  get_user_profile: ({ p_user_id }) => {
    const u = users.find((x) => x.id === p_user_id);
    if (!u) return [];
    const own = facts.filter((f) => f.user_id === u.id);
    const helpful = reviews.filter((r) => r.user_id === u.id).reduce((n, r) => n + (r.helpful_count as number), 0);
    return [{
      id: u.id,
      username: u.username,
      display_name: u.display_name,
      avatar_url: null,
      reputation_score: u.reputation_score,
      credibility_level: u.credibility_level,
      member_since: u.created_at,
      total_reviews: reviews.filter((r) => r.user_id === u.id).length,
      total_facts: own.length,
      verified_facts: own.filter((f) => f.verification_status === "verified").length,
      helpful_votes_received: helpful,
    }];
  },
  get_listing_stats: ({ p_listing_id }) => {
    const rs = reviews.filter((r) => r.listing_id === p_listing_id);
    const fs = facts.filter((f) => f.listing_id === p_listing_id);
    const by = (n: number) => rs.filter((r) => r.rating === n).length;
    return [{
      total_reviews: rs.length,
      average_rating: ratingOf(String(p_listing_id)),
      rating_1: by(1), rating_2: by(2), rating_3: by(3), rating_4: by(4), rating_5: by(5),
      total_facts: fs.length,
      verified_facts: fs.filter((f) => f.verification_status === "verified").length,
      disputed_facts: fs.filter((f) => f.verification_status === "disputed").length,
      total_photos: 0,
    }];
  },
  // Same scoring as db/trending.sql (reviews*3 + verified facts*5 + helpful), but
  // over the whole demo set — the fictional dates don't track the real clock.
  get_trending_listings: ({ p_limit }) => {
    const limit = Math.max(0, Math.min(Number(p_limit ?? 5), 50));
    return L.filter((s) => s.type === "business")
      .map((s) => {
        const id = lid(s.key);
        const rs = reviews.filter((r) => r.listing_id === id);
        const vf = facts.filter((f) => f.listing_id === id && f.verification_status === "verified").length;
        const score = rs.length * 3 + vf * 5 + rs.reduce((n, r) => n + (r.helpful_count as number), 0);
        return { listing_id: id, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  },
};
