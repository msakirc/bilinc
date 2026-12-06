import { describe, it, expect } from "vitest";
import { getLegalDoc, LEGAL_DOCS, LEGAL_URLS, KVKK_CONSENT_TEXT } from "./legal";

describe("getLegalDoc", () => {
  it.each(["kosullar", "gizlilik", "kvkk"])("returns the %s doc", (key) => {
    const doc = getLegalDoc(key);
    expect(doc).not.toBeNull();
    expect(doc!.key).toBe(key);
    expect(doc!.title.length).toBeGreaterThan(0);
    expect(doc!.body.length).toBeGreaterThan(200);
  });

  it("returns null for unknown / missing keys", () => {
    for (const k of [undefined, "", "nope", "terms", "privacy"]) {
      expect(getLegalDoc(k as string)).toBeNull();
    }
  });
});

describe("LEGAL_DOCS content", () => {
  // Draft contracts/notices carry the lawyer-review banner. The data-sources
  // attribution page (veri-kaynaklari) is a factual notice and deliberately does NOT.
  const DRAFT_KEYS = ["kosullar", "gizlilik", "kvkk", "isletme-dogrulama", "icerik-kaldirma"] as const;

  it("every draft legal doc carries the draft banner until lawyer review", () => {
    for (const key of DRAFT_KEYS) {
      expect(LEGAL_DOCS[key].body.startsWith("TASLAK")).toBe(true);
    }
  });

  it("the attribution page is a factual notice without the TASLAK banner", () => {
    expect(LEGAL_DOCS["veri-kaynaklari"].body.startsWith("TASLAK")).toBe(false);
  });

  it("the attribution page credits the license-required sources", () => {
    const body = LEGAL_DOCS["veri-kaynaklari"].body;
    expect(body).toContain("OpenStreetMap katkıda bulunanlar");
    expect(body).toContain("ODbL");
    expect(body).toContain("Overture Maps");
    expect(body).toContain("Apache License 2.0");
  });

  it("titles are Turkish with correct diacritics", () => {
    expect(LEGAL_DOCS.kosullar.title).toBe("Kullanım Koşulları");
    expect(LEGAL_DOCS.gizlilik.title).toBe("Gizlilik Politikası");
    expect(LEGAL_DOCS.kvkk.title).toBe("KVKK Aydınlatma Metni");
  });

  it("KVKK doc surfaces the exact register-form consent text", () => {
    expect(LEGAL_DOCS.kvkk.body).toContain(KVKK_CONSENT_TEXT);
    expect(KVKK_CONSENT_TEXT).toContain("KVKK m. 9");
    expect(KVKK_CONSENT_TEXT).toContain("açık rıza");
  });
});

describe('LEGAL_DOCS["icerik-kaldirma"] (notice-and-takedown)', () => {
  const doc = LEGAL_DOCS["icerik-kaldirma"];

  it("resolves with the right key/title", () => {
    expect(getLegalDoc("icerik-kaldirma")).toBe(doc);
    expect(doc.title).toBe("İçerik Kaldırma ve Şikayet");
  });

  it("describes the 5651 uyar-kaldır procedure + the in-app control", () => {
    expect(doc.body).toContain("5651");
    expect(doc.body).toContain("uyar-kaldır");
    expect(doc.body).toContain("Şikayet et");
  });

  it("keeps the abuse-contact PLACEHOLDER for legal finalization", () => {
    expect(doc.body).toContain("[PLACEHOLDER");
  });

  it("is published under /yasal and reachable from LEGAL_URLS", () => {
    expect(LEGAL_URLS.noticeAndTakedown).toBe("/yasal/icerik-kaldirma");
    expect(getLegalDoc(LEGAL_URLS.noticeAndTakedown.split("/").pop()!)).toBe(doc);
  });
});

describe("LEGAL_URLS", () => {
  it("point under /yasal/ and match the doc keys", () => {
    expect(LEGAL_URLS.terms).toBe("/yasal/kosullar");
    expect(LEGAL_URLS.privacy).toBe("/yasal/gizlilik");
    expect(LEGAL_URLS.kvkk).toBe("/yasal/kvkk");
    for (const url of Object.values(LEGAL_URLS)) {
      const key = url.split("/").pop()!;
      expect(getLegalDoc(key)).not.toBeNull();
    }
  });
});
