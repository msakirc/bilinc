import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

// Per-file react-i18next mock (overrides the global setup stub) so we can drive
// the active language and spy on changeLanguage.
const i18n = vi.hoisted(() => ({ language: "tr", changeLanguage: vi.fn() }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n }),
}));
const persistLocale = vi.hoisted(() => vi.fn());
vi.mock("./I18nProvider", () => ({ persistLocale }));

const { useLanguage } = await import("./useLanguage");

beforeEach(() => {
  i18n.language = "tr";
  i18n.changeLanguage.mockReset();
  persistLocale.mockReset();
});

describe("useLanguage", () => {
  it("reports the resolved active language", () => {
    const { result } = renderHook(() => useLanguage());
    expect(result.current.language).toBe("tr");
  });

  it("setLanguage changes i18n and persists the choice", () => {
    const { result } = renderHook(() => useLanguage());
    act(() => result.current.setLanguage("en"));
    expect(i18n.changeLanguage).toHaveBeenCalledWith("en");
    expect(persistLocale).toHaveBeenCalledWith("en");
  });

  it("toggle flips tr → en", () => {
    const { result } = renderHook(() => useLanguage());
    act(() => result.current.toggle());
    expect(i18n.changeLanguage).toHaveBeenCalledWith("en");
  });

  it("toggle flips en → tr", () => {
    i18n.language = "en";
    const { result } = renderHook(() => useLanguage());
    act(() => result.current.toggle());
    expect(i18n.changeLanguage).toHaveBeenCalledWith("tr");
  });
});
