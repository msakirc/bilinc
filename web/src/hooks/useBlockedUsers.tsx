"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { useAuthStore } from "@/store/auth";
import { DatabaseService } from "@/lib/database";

interface BlockedUsers {
  /** Set of blocked author ids, for client-side UGC filtering. */
  blocked: Set<string>;
  /** Hide an author immediately after a successful block (no refetch). */
  block: (id: string) => void;
}

const BlockedUsersContext = createContext<BlockedUsers | null>(null);

// Core state: loads the current user's block list once and exposes the Set +
// the immediate-hide callback. `enabled` lets the standalone path stay dormant
// when a page provider is already supplying the value (avoids a redundant fetch).
function useBlockedUsersState(enabled: boolean): BlockedUsers {
  const user = useAuthStore((s) => s.user);
  const [blocked, setBlocked] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    // Always resolve asynchronously (guests resolve to []) so we never call
    // setState synchronously inside the effect body.
    Promise.resolve(user ? (DatabaseService.getBlockedUserIds?.() ?? []) : [])
      .then((ids: string[]) => {
        if (active) setBlocked(new Set(ids));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user, enabled]);

  const block = useCallback((id: string) => {
    setBlocked((prev) => new Set(prev).add(id));
  }, []);

  return { blocked, block };
}

// Page-level provider: one block list shared by every UGC list under it, so
// blocking an author from a review also hides their facts on the same page
// immediately — without each list fetching the block list independently.
// Mount on any page that renders multiple UGC lists (e.g. business detail).
export function BlockedUsersProvider({ children }: { children: ReactNode }) {
  const value = useBlockedUsersState(true);
  return <BlockedUsersContext.Provider value={value}>{children}</BlockedUsersContext.Provider>;
}

// Consumes the page provider when present (shared Set + shared `block`);
// otherwise falls back to a self-contained instance — for single-list surfaces
// (home teaser cards) and tests that render one list with no provider.
export function useBlockedUsers(): BlockedUsers {
  const ctx = useContext(BlockedUsersContext);
  // `ctx` is stable for a given tree position (provider present or not), so the
  // `enabled` flag never flips between renders — Rules of Hooks are respected.
  const standalone = useBlockedUsersState(!ctx);
  return ctx ?? standalone;
}
