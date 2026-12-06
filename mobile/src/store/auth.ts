import { create } from 'zustand';
import { supabase } from '../services/supabase';
import { AuthState, User } from '../types';

// Dev-only logger. Production builds must not emit auth diagnostics — they
// previously leaked PII (usernames, derived emails, user IDs, full error
// objects) into device/log streams, a KVKK exposure.
const devError = (msg: string, err?: unknown) => {
  if (__DEV__) console.error(msg, err);
};

export const useAuthStore = create<AuthState>()((set, get) => ({
  user: null,
  session: null,
  loading: true,

  signIn: async (username: string, password: string) => {
    set({ loading: true });
    try {
      // For username-based auth, we'll use email format: username@app.com
      // Normalize (trim + lowercase) so casing/whitespace can't fork accounts
      // across platforms — must match web (web/src/store/auth.ts).
      const email = `${username.trim().toLowerCase()}@app.com`;

      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) throw error;

      // Fetch user profile from users table
      const { data: profile, error: profileError } = await supabase
        .from('users')
        .select('*')
        .eq('id', data.user!.id)
        .single();

      if (profileError) throw profileError;

      set({
        user: profile as User,
        session: data.session,
        loading: false,
      });
    } catch (error) {
      devError('Sign in failed', error);
      set({ loading: false });
      throw error;
    }
  },

  signUp: async (username: string, password: string) => {
    set({ loading: true });
    try {
      const email = `${username.trim().toLowerCase()}@app.com`;

      const { data, error } = await supabase.auth.signUp({
        email,
        password,
      });

      if (error) throw error;

      // Create user profile with explicit types
      const userData = {
        id: data.user!.id,
        username: username.trim().toLowerCase(),
        user_type: 'consumer',
        reputation_score: 0,
        credibility_level: 'novice',
        is_active: true,
      };

      const { data: profile, error: profileError } = await supabase
        .from('users')
        .insert(userData)
        .select()
        .single();

      if (profileError) throw profileError;

      set({
        user: profile as User,
        session: data.session,
        loading: false,
      });
    } catch (error) {
      devError('Sign up failed', error);
      set({ loading: false });
      throw error;
    }
  },

  signOut: async () => {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    set({ user: null, session: null, loading: false });
  },

  refreshUser: async () => {
    try {
      const { data, error } = await supabase.auth.getSession();

      if (error) {
        // Transient/network error — cannot distinguish from "has session" vs "no session".
        // Do NOT clear the existing user/session; preserve prior auth state.
        devError('Session check error (transient — preserving existing state)', error);
        set({ loading: false });
        return;
      }

      const session = data?.session;

      if (session?.user) {
        const { data: profile, error: profileError } = await supabase
          .from('users')
          .select('*')
          .eq('id', session.user.id)
          .single();

        if (profileError) {
          // Profile DB error is transient — keep the valid session alive.
          // Do NOT log the user out; leave user as-is.
          devError('Profile fetch error (transient — preserving session)', profileError);
          set({ loading: false });
          return;
        }

        set({
          user: profile as User,
          session,
          loading: false,
        });
      } else {
        // Genuine logout: getSession returned no error AND no session.
        set({ user: null, session: null, loading: false });
      }
    } catch (error) {
      // Unexpected thrown exception (e.g. network rejection).
      // Preserve existing state — do not log out on network failure.
      devError('Refresh user failed (unexpected)', error);
      set({ loading: false });
    }
  },
}));
