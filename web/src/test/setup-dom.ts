// jsdom test setup for *.test.tsx (React component / hook tests).
// - jest-dom matchers (toBeInTheDocument, toBeDisabled, ...)
// - RTL auto-cleanup between tests
// - lightweight react-i18next stub so components render without booting a real
//   i18n instance: t() returns the key (or the provided defaultValue), which is
//   enough for behavioural assertions (roles, clicks, counts, structure).
import "@testing-library/jest-dom/vitest";
import React from "react";
import { afterEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";

afterEach(() => cleanup());

// next/link -> plain <a> (so href + click navigation are assertable in jsdom).
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    React.createElement("a", { href, ...rest }, children),
}));

// next/image -> plain <img>, dropping Next-only props that <img> would warn on.
vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt?: string }) =>
    React.createElement("img", { src, alt: alt ?? "" }),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts && "defaultValue" in opts ? String(opts.defaultValue) : key,
    i18n: { language: "tr", changeLanguage: () => Promise.resolve() },
  }),
  Trans: ({ children }: { children: React.ReactNode }) => children,
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
