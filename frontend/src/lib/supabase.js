// src/lib/supabase.js
// ─────────────────────────────────────────────────────────────────
// Replace the two values below with your actual Supabase project
// credentials from: https://app.supabase.com → Settings → API
// ─────────────────────────────────────────────────────────────────
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL  = 'https://stkqysrgajogigytytzw.supabase.co';
const SUPABASE_ANON = 'sb_publishable_Ci9FXXDQ1_ElXrd0aza8mw_MaHVvzMO';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON, {
  auth: {
    autoRefreshToken:    true,
    persistSession:      true,
    detectSessionInUrl:  true,   // handles Google OAuth redirect
  },
});

// ── Auth helpers ──────────────────────────────────────────────────

export async function signUpEmail(email, password, username) {
  return supabase.auth.signUp({
    email,
    password,
    options: { data: { username } },
  });
}

export async function signInEmail(email, password) {
  return supabase.auth.signInWithPassword({ email, password });
}

export async function signInGoogle() {
  return supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: window.location.origin,
      queryParams: { access_type: 'offline', prompt: 'consent' },
    },
  });
}

export async function sendPasswordReset(email) {
  return supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${window.location.origin}/reset-password`,
  });
}

export async function signOut() {
  return supabase.auth.signOut();
}

export async function getUser() {
  const { data: { user } } = await supabase.auth.getUser();
  return user;
}

// ── Session history helpers ───────────────────────────────────────

export async function saveSession(userId, sessionData) {
  return supabase.from('sessions').upsert({
    id:           sessionData.session_id,
    user_id:      userId,
    topic:        sessionData.topic        || 'Unknown',
    difficulty:   sessionData.difficulty   || 'intermediate',
    hint_level:   sessionData.hint_level   || 0,
    messages:     sessionData.messages     || [],
    is_solved:    sessionData.is_solved    || false,
    updated_at:   new Date().toISOString(),
  }, { onConflict: 'id' });
}

export async function fetchSessions(userId) {
  return supabase
    .from('sessions')
    .select('*')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(50);
}

export async function deleteSession(sessionId) {
  return supabase.from('sessions').delete().eq('id', sessionId);
}

export async function fetchUserProfile(userId) {
  return supabase.from('profiles').select('*').eq('id', userId).single();
}
