// src/App.jsx
// Root component — handles auth state and wraps the tutor UI
import { useState, useEffect, useCallback } from "react";
import { supabase, signOut, fetchSessions, saveSession } from "./lib/supabase";
import AuthPage from "./AuthPage";
import SocraticTutor from "./SocraticTutor";

export default function App() {
  const [user, setUser]               = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [dbSessions, setDbSessions]   = useState([]); // sessions from Supabase

  const userId = user?.id ?? null;

  // ── Listen for auth state changes ──────────────────────────────
  useEffect(() => {
    let isMounted = true;

    supabase.auth
      .getSession()
      .then(({ data: { session } }) => {
        if (isMounted) setUser(session?.user ?? null);
      })
      .catch((err) => {
        console.error("Failed to retrieve auth session:", err);
        if (isMounted) setUser(null);
      })
      .finally(() => {
        if (isMounted) setAuthLoading(false);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!isMounted) return;
      const nextUser = session?.user ?? null;
      setUser((prev) => (prev?.id === nextUser?.id ? prev : nextUser));
      if (!nextUser) setDbSessions([]);
      setAuthLoading(false);
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  // ── Load session history when user logs in ─────────────────────
  const loadSessions = useCallback(async (id) => {
    if (!id) return;
    const { data, error } = await fetchSessions(id);
    if (error) {
      console.error("Failed to fetch sessions:", error);
      return;
    }
    if (data) setDbSessions(data);
  }, []);

  useEffect(() => {
    if (!userId) return;

    let isCancelled = false;

    fetchSessions(userId).then(({ data, error }) => {
      if (isCancelled) return;
      if (error) {
        console.error("Failed to fetch sessions:", error);
        return;
      }
      if (data) setDbSessions(data);
    });

    return () => {
      isCancelled = true;
    };
  }, [userId]);

  // ── Persist a session to Supabase ──────────────────────────────
  const persistSession = useCallback(
    async (sessionData) => {
      if (!userId) return { error: new Error("User not authenticated") };
      const result = await saveSession(userId, sessionData);
      if (!result?.error) {
        await loadSessions(userId);
      }
      return result;
    },
    [userId, loadSessions]
  );

  const handleSignOut = useCallback(async () => {
    await signOut();
    setUser(null);
    setDbSessions([]);
  }, []);

  // ── Render ─────────────────────────────────────────────────────
  if (authLoading) {
    return (
      <div
        style={{
          position: "fixed",
          inset: 0,
          background: "#050505",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontFamily: "'JetBrains Mono', monospace",
        }}
      >
        <div
          style={{
            color: "rgba(74,222,128,0.5)",
            fontSize: 11,
            letterSpacing: "0.15em",
          }}
        >
          LOADING...
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthPage onAuth={setUser} />;
  }

  return (
    <SocraticTutor
      user={user}
      dbSessions={userId ? dbSessions : []}
      onPersistSession={persistSession}
      onSignOut={handleSignOut}
    />
  );
}