import { useState, useRef, useEffect } from "react";

// ─── FASTAPI BACKEND URL (override with VITE_BACKEND_URL in frontend/.env) ────
const BACKEND_URL = (import.meta.env.VITE_BACKEND_URL || "http://localhost:8000").replace(/\/$/, "");
const REQUEST_TIMEOUT_MS = 300_000; // local models on CPU can be slow
// ngrok's free tier shows an HTML warning page to browsers unless this header is sent.
// Harmless for any other host.
const JSON_HEADERS = { "Content-Type": "application/json", "ngrok-skip-browser-warning": "1" };

// ─── CONSTANTS ────────────────────────────────────────────────────────────────
const MAX_HINTS = 6;
const HINT_STAGES = {
  1: "Conceptual Hint",
  2: "Logical Direction",
  3: "Algorithmic Hint",
  4: "Edge Case Awareness",
  5: "Pseudocode Guidance",
  6: "🎯 Full Solution",
};

const DIFFICULTY_CONFIG = {
  beginner:     { label: "Beginner",     color: "#4ade80", bg: "rgba(74,222,128,0.08)",  hint: "More hints, gentle guidance" },
  intermediate: { label: "Intermediate", color: "#facc15", bg: "rgba(250,204,21,0.08)",  hint: "Balanced hints & questions" },
  advanced:     { label: "Advanced",     color: "#f87171", bg: "rgba(248,113,113,0.08)", hint: "Questions over explanations" },
};

// ─── HELPERS ──────────────────────────────────────────────────────────────────
// FastAPI returns `detail` as a string for our errors but as an array for validation errors.
async function readError(res) {
  try {
    const body = await res.json();
    if (typeof body.detail === "string") return body.detail;
    if (Array.isArray(body.detail)) return body.detail.map((d) => d.msg).join("; ");
  } catch { /* body was not JSON */ }
  return `Backend error (${res.status})`;
}

function networkMessage(err) {
  if (err?.name === "TimeoutError" || err?.name === "AbortError")
    return "The model took too long to respond. Try again, or use a smaller model.";
  if (err instanceof TypeError)
    return `Could not reach the backend at ${BACKEND_URL}. Is uvicorn running on port 8000?`;
  return err?.message || "Something went wrong.";
}

// Messages as the API / Supabase store them (no UI-only fields, no error bubbles).
function toApiMessages(msgs) {
  return msgs
    .filter((m) => !m.isError && m.content)
    .map((m) => ({ role: m.role, content: m.isNextHint ? "Please give me the next hint." : m.content }));
}

// Normalise a Supabase row into what the sidebar renders.
function dbSessionToItem(row) {
  const msgs = Array.isArray(row.messages) ? row.messages : [];
  const firstUser = msgs.find((m) => m.role === "user")?.content || row.topic || "Session";
  return {
    id: row.id,
    preview: firstUser.slice(0, 36),
    difficulty: row.difficulty || "intermediate",
    time: row.updated_at
      ? new Date(row.updated_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      : "",
    row,
  };
}
function detectCode(text) {
  return /```|function |def |class |import |#include|SELECT |var |let |const /.test(text);
}

function MessageContent({ text }) {
  const parts = [];
  const lines = text.split("\n");
  let inCode = false;
  let codeLines = [];
  let codeLang = "";
  lines.forEach((line, i) => {
    if (line.startsWith("```")) {
      if (!inCode) { inCode = true; codeLang = line.slice(3).trim(); }
      else {
        parts.push(
          <pre key={`c${i}`} style={{ background:"rgba(74,222,128,0.04)",border:"1px solid rgba(74,222,128,0.2)",borderRadius:6,padding:"12px 14px",margin:"8px 0",overflowX:"auto" }}>
            <div style={{ fontSize:9,letterSpacing:"0.1em",color:"rgba(74,222,128,0.5)",textTransform:"uppercase",marginBottom:6 }}>{codeLang||"code"}</div>
            <code style={{ color:"#a8ffcc",fontSize:12,fontFamily:"'JetBrains Mono',monospace",whiteSpace:"pre" }}>{codeLines.join("\n")}</code>
          </pre>
        );
        inCode=false; codeLines=[]; codeLang="";
      }
      return;
    }
    if (inCode) { codeLines.push(line); return; }
    if (!line.trim()) { parts.push(<div key={i} style={{height:8}}/>); return; }
    if (/^\d+\./.test(line)) {
      parts.push(<div key={i} style={{padding:"4px 0 4px 14px",borderLeft:"2px solid rgba(74,222,128,0.35)",margin:"4px 0",color:"rgba(200,255,220,0.9)",fontSize:13}}>{line}</div>);
      return;
    }
    if (line.startsWith("**") && line.endsWith("**")) {
      parts.push(<div key={i} style={{fontWeight:700,color:"#e2ffd4",marginBottom:2}}>{line.slice(2,-2)}</div>);
      return;
    }
    parts.push(<div key={i} style={{marginBottom:2,lineHeight:1.7}}>{line}</div>);
  });
  return <>{parts}</>;
}

// ─── MAIN COMPONENT ───────────────────────────────────────────────────────────
export default function SocraticTutor({ user, dbSessions = [], onPersistSession, onSignOut }) {
  const [messages, setMessages]               = useState([]);
  const [input, setInput]                     = useState("");
  const [difficulty, setDifficulty]           = useState("intermediate");
  const [loading, setLoading]                 = useState(false);
  const [hintLevel, setHintLevel]             = useState(0);
  const [solutionRevealed, setSolutionRevealed] = useState(false);
  const [sessionId, setSessionId]             = useState(null); // from backend
  const [isCode, setIsCode]                   = useState(false);
  const [sidebarOpen, setSidebarOpen]         = useState(true);
  const [sessionHistory, setSessionHistory]   = useState([]);
  const allSessions = [
    ...sessionHistory,
    ...dbSessions.filter((r) => !sessionHistory.find((l) => l.id === r.id)).map(dbSessionToItem),
  ];
  const [showWelcome, setShowWelcome]         = useState(true);
  const [studentProfile, setStudentProfile]   = useState(null);
  const [backendStatus, setBackendStatus]     = useState("checking"); // checking | online | offline
  const bottomRef  = useRef(null);
  const textareaRef = useRef(null);

  // ── Check backend on mount ──────────────────────────────────────────────────
  useEffect(() => {
    checkBackend();
  }, []);

  async function checkBackend() {
    try {
      const res = await fetch(`${BACKEND_URL}/health`, { headers: { "ngrok-skip-browser-warning": "1" }, signal: AbortSignal.timeout(8000) });
      const data = await res.json();
      if (data.status === "healthy") setBackendStatus("online");
      else setBackendStatus(data.ollama ? "no-model" : "no-ollama");
    } catch {
      setBackendStatus("offline");
    }
  }

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, loading]);
  useEffect(() => { setIsCode(detectCode(input)); }, [input]);
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, 200) + "px";
    }
  }, [input]);

  // ── Persist to Supabase (never lets a DB failure break the chat) ────────────
  async function persist(id, msgs, level, solved, topic, diff) {
    if (!onPersistSession || !id) return;
    try {
      const { error } = (await onPersistSession({
        session_id: id,
        topic:      topic || "Unknown",
        difficulty: diff || difficulty,
        hint_level: level,
        messages:   toApiMessages(msgs),
        is_solved:  solved,
      })) || {};
      if (error) console.warn("Could not save session:", error.message || error);
    } catch (e) {
      console.warn("Could not save session:", e);
    }
  }

  // ── SEND MESSAGE → POST /ask ────────────────────────────────────────────────
  async function sendMessage(userMessage) {
    if (!userMessage.trim() || loading) return;
    setShowWelcome(false);
    setLoading(true);

    const userMsg = {
      role: "user",
      content: userMessage,
      display: userMessage,
      isCode: isCode,
    };
    const updated = [...messages, userMsg];
    setMessages(updated);
    setInput("");

    try {
      const res = await fetch(`${BACKEND_URL}/ask`, {
        method: "POST",
        headers: JSON_HEADERS,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        body: JSON.stringify({
          session_id:  sessionId,
          message:     userMessage,
          difficulty:  difficulty,
          attempt:     isCode ? userMessage : "",
          // lets the backend rebuild the session if it restarted or this was loaded from history
          history:     toApiMessages(messages).slice(-12),
          hint_level:  hintLevel,
        }),
      });
      if (!res.ok) throw new Error(await readError(res));
      const data = await res.json();

      if (data.session_id) setSessionId(data.session_id);
      if (data.student_profile) setStudentProfile(data.student_profile);
      if (typeof data.hint_level === "number") setHintLevel(data.hint_level);

      const assistantMsg = { role: "assistant", content: data.response, type: "hint" };
      const finalMsgs = [...updated, assistantMsg];
      setMessages(finalMsgs);
      setBackendStatus("online");

      persist(data.session_id, finalMsgs, data.hint_level ?? hintLevel, solutionRevealed,
              data.student_profile?.topic, data.difficulty);

      // Track in sidebar
      setSessionHistory((prev) => {
        const exists = prev.find((s) => s.id === data.session_id);
        if (exists) return prev.map((s) => s.id === data.session_id ? { ...s, count: s.count + 1 } : s);
        return [{
          id:         data.session_id,
          preview:    userMessage.slice(0, 36),
          difficulty: data.difficulty || difficulty,
          count:      1,
          time:       new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        }, ...prev];
      });

    } catch (err) {
      setMessages([...updated, {
        role:    "assistant",
        content: `❌ ${networkMessage(err)}`,
        isError: true,
      }]);
      if (err instanceof TypeError) setBackendStatus("no-ollama");
    }
    setLoading(false);
  }

  // ── NEXT HINT → POST /next-hint ─────────────────────────────────────────────
  async function requestNextHint() {
    if (!sessionId || loading) return;
    setLoading(true);
    const nextLevel = Math.min(hintLevel + 1, MAX_HINTS);
    const isFinal   = nextLevel >= MAX_HINTS;

    const userMsg = {
      role:          "user",
      content:       `[Stage ${nextLevel}: ${HINT_STAGES[nextLevel]}]`,
      display:       `[Stage ${nextLevel}: ${HINT_STAGES[nextLevel]}]`,
      isNextHint:    true,
      isFinalReveal: isFinal,
    };
    const updated = [...messages, userMsg];
    setMessages(updated);

    try {
      const res = await fetch(`${BACKEND_URL}/next-hint`, {
        method: "POST",
        headers: JSON_HEADERS,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        body: JSON.stringify({
          session_id: sessionId,
          difficulty,
          history:    toApiMessages(messages).slice(-12),
          hint_level: hintLevel,
        }),
      });
      if (!res.ok) throw new Error(await readError(res));
      const data = await res.json();

      setHintLevel(data.hint_level);
      if (data.is_final) setSolutionRevealed(true);
      if (data.student_profile) setStudentProfile(data.student_profile);

      const finalMsgs = [...updated, {
        role:       "assistant",
        content:    data.response,
        isSolution: data.is_final,
        hintStage:  data.hint_stage,
        type:       data.is_final ? "solution" : "hint",
      }];
      setMessages(finalMsgs);
      persist(sessionId, finalMsgs, data.hint_level, !!data.is_final,
              data.student_profile?.topic || studentProfile?.topic, difficulty);

    } catch (err) {
      // drop the optimistic "[Stage n]" bubble so the UI and the hint counter stay in sync
      setMessages([...messages, {
        role:    "assistant",
        content: `❌ ${networkMessage(err)}`,
        isError: true,
      }]);
    }
    setLoading(false);
  }

  // ── RESET ───────────────────────────────────────────────────────────────────
  async function reset() {
    if (sessionId) {
      try {
        await fetch(`${BACKEND_URL}/reset`, {
          method: "POST",
          headers: JSON_HEADERS,
          body: JSON.stringify({ session_id: sessionId }),
        });
      } catch (e) {
        console.debug("reset: backend not reachable, clearing locally", e);
      }
    }
    setMessages([]);
    setHintLevel(0);
    setSolutionRevealed(false);
    setInput("");
    setShowWelcome(true);
    setSessionId(null);
    setStudentProfile(null);
  }

  // ── Open a past session from the sidebar ────────────────────────────────────
  function openSession(item) {
    const row = item.row;
    if (!row || !Array.isArray(row.messages) || row.messages.length === 0) return;
    const level = row.hint_level || 0;
    setMessages(row.messages.map((m) => ({
      ...m,
      type: m.role === "assistant" ? "hint" : undefined,
      isSolution: m.role === "assistant" && level >= MAX_HINTS && m === row.messages[row.messages.length - 1],
    })));
    setSessionId(row.id);
    setHintLevel(level);
    setSolutionRevealed(!!row.is_solved || level >= MAX_HINTS);
    setDifficulty(row.difficulty || "intermediate");
    setStudentProfile(null);
    setShowWelcome(false);
  }

  function handleKey(e) {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(input); }
  }

  const dcfg         = DIFFICULTY_CONFIG[difficulty];
  const hintsLeft    = MAX_HINTS - hintLevel;
  const isLastHint   = hintLevel + 1 >= MAX_HINTS;

  // ── RENDER ──────────────────────────────────────────────────────────────────
  return (
    <>
      <style>{`
        *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
        html, body, #root { width: 100% !important; height: 100% !important; overflow: hidden !important; background: #080808 !important; }
        ::-webkit-scrollbar { width: 3px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: rgba(74,222,128,0.15); border-radius: 2px; }
        @keyframes blink { 0%,100%{opacity:1} 50%{opacity:0.15} }
        @keyframes pop { 0%{opacity:0;transform:translateY(10px)} 100%{opacity:1;transform:translateY(0)} }
        @keyframes bounce { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-5px)} }
        @keyframes glow { 0%,100%{box-shadow:0 0 8px rgba(74,222,128,0.2)} 50%{box-shadow:0 0 16px rgba(74,222,128,0.4)} }
        .msg-pop { animation: pop 0.22s ease forwards; }
        .sidebar-row:hover { background: rgba(74,222,128,0.05) !important; }
        .eg-btn:hover { background: rgba(74,222,128,0.1) !important; color: #4ade80 !important; }
        .send-btn:hover:not(:disabled) { filter: brightness(1.1); }
        .hint-btn:hover:not(:disabled) { filter: brightness(1.1); }
        textarea { caret-color: #4ade80; }
        textarea:focus { outline: none; }
        .input-wrap:focus-within { border-color: rgba(74,222,128,0.4) !important; box-shadow: 0 0 0 3px rgba(74,222,128,0.05) !important; }
      `}</style>

      <div style={{ fontFamily:"'JetBrains Mono',monospace", background:"#080808", color:"#e0e0e0", position:"fixed", inset:0, display:"flex", flexDirection:"column", overflow:"hidden" }}>

        {/* DOT GRID */}
        <div style={{ position:"absolute", inset:0, pointerEvents:"none", zIndex:0, backgroundImage:"radial-gradient(rgba(74,222,128,0.065) 1px, transparent 1px)", backgroundSize:"24px 24px" }} />

        {/* ═══ HEADER ═══ */}
        <header style={{ position:"relative", zIndex:20, flexShrink:0, height:52, display:"flex", alignItems:"center", justifyContent:"space-between", padding:"0 18px", borderBottom:"1px solid rgba(74,222,128,0.1)", background:"rgba(8,8,8,0.98)" }}>
          <div style={{ display:"flex", alignItems:"center", gap:14 }}>
            <button onClick={() => setSidebarOpen(s => !s)} style={{ background:"none", border:"none", cursor:"pointer", color: sidebarOpen ? "rgba(74,222,128,0.7)" : "rgba(255,255,255,0.25)", fontSize:16, padding:"4px 6px", lineHeight:1, transition:"color 0.2s" }}>☰</button>
            <div style={{ display:"flex", alignItems:"baseline", gap:7 }}>
              <span style={{ fontSize:16, color:"#4ade80", fontWeight:800, fontFamily:"'Syne',sans-serif" }}>⊕ Socratic</span>
              <span style={{ fontSize:9, color:"rgba(74,222,128,0.32)", letterSpacing:"0.2em", textTransform:"uppercase" }}>AI Tutor</span>
            </div>
            {/* Backend status indicator */}
            <div style={{ display:"flex", alignItems:"center", gap:5, padding:"2px 10px", border:`1px solid ${backendStatus === "online" ? "rgba(74,222,128,0.14)" : "rgba(248,113,113,0.3)"}`, borderRadius:20 }}>
              <span style={{ width:5, height:5, borderRadius:"50%", background: backendStatus === "online" ? "#4ade80" : backendStatus === "checking" ? "#facc15" : "#f87171", animation:"blink 2.5s infinite", display:"inline-block" }} />
              <span style={{ fontSize:9, color: backendStatus === "online" ? "rgba(74,222,128,0.5)" : "rgba(248,113,113,0.7)", letterSpacing:"0.1em" }}>
                {backendStatus === "online" ? "BACKEND ONLINE"
                  : backendStatus === "offline" ? "BACKEND OFFLINE"
                  : backendStatus === "no-ollama" ? "OLLAMA OFFLINE"
                  : backendStatus === "no-model" ? "MODEL NOT INSTALLED"
                  : "CHECKING..."}
              </span>
            </div>
          </div>

          <div style={{ display:"flex", alignItems:"center", gap:10 }}>
            {/* Difficulty selector */}
            <div style={{ display:"flex", gap:2, background:"rgba(255,255,255,0.03)", border:"1px solid rgba(255,255,255,0.06)", borderRadius:7, padding:"3px" }}>
              {Object.entries(DIFFICULTY_CONFIG).map(([key, cfg]) => (
                <button key={key} onClick={() => setDifficulty(key)} title={cfg.hint} style={{
                  padding:"4px 13px", fontSize:10, letterSpacing:"0.05em", borderRadius:5,
                  border:"none", cursor:"pointer", fontFamily:"'JetBrains Mono',monospace",
                  fontWeight: difficulty === key ? 600 : 400,
                  background: difficulty === key ? cfg.bg : "transparent",
                  color: difficulty === key ? cfg.color : "rgba(255,255,255,0.28)",
                  transition:"all 0.18s",
                }}>{cfg.label}</button>
              ))}
            </div>
            <button onClick={reset} style={{ padding:"5px 13px", background:"rgba(248,113,113,0.07)", border:"1px solid rgba(248,113,113,0.18)", borderRadius:6, color:"#f87171", fontSize:10, cursor:"pointer", fontFamily:"'JetBrains Mono',monospace" }}>Reset</button>
            {user && (
              <div style={{ display:"flex", alignItems:"center", gap:8, padding:"3px 10px", background:"rgba(74,222,128,0.05)", border:"1px solid rgba(74,222,128,0.15)", borderRadius:20 }}>
                <div style={{ width:20, height:20, borderRadius:"50%", background:"rgba(74,222,128,0.15)", border:"1px solid rgba(74,222,128,0.3)", display:"flex", alignItems:"center", justifyContent:"center", fontSize:9, color:"#4ade80", fontWeight:700 }}>
                  {(user.user_metadata?.username || user.email || "U")[0].toUpperCase()}
                </div>
                <span style={{ fontSize:9, color:"rgba(74,222,128,0.6)", maxWidth:100, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
                  {user.user_metadata?.username || user.email?.split("@")[0] || "user"}
                </span>
                <button onClick={onSignOut} title="Sign out" style={{ background:"none", border:"none", cursor:"pointer", color:"rgba(248,113,113,0.5)", fontSize:10, padding:"0 2px", lineHeight:1 }}>⏻</button>
              </div>
            )}
          </div>
        </header>

        {/* ═══ BODY ═══ */}
        <div style={{ display:"flex", flex:1, overflow:"hidden", position:"relative", zIndex:1 }}>

          {/* ── SIDEBAR ── */}
          <aside style={{ width: sidebarOpen ? 240 : 0, flexShrink:0, overflow:"hidden", transition:"width 0.25s ease", borderRight: sidebarOpen ? "1px solid rgba(74,222,128,0.08)" : "none", background:"rgba(8,8,8,0.9)", display:"flex", flexDirection:"column" }}>
            <div style={{ width:240, display:"flex", flexDirection:"column", height:"100%", overflowY:"auto" }}>

              {/* Sessions */}
              <div style={{ padding:"14px 12px 8px", flexShrink:0 }}>
                <div style={{ fontSize:9, letterSpacing:"0.16em", color:"rgba(74,222,128,0.3)", marginBottom:9, textTransform:"uppercase" }}>Sessions</div>
                <button onClick={reset} style={{ width:"100%", padding:"8px 10px", background:"transparent", border:"1px dashed rgba(74,222,128,0.2)", borderRadius:7, color:"rgba(74,222,128,0.55)", fontSize:11, cursor:"pointer", display:"flex", alignItems:"center", gap:6, fontFamily:"'JetBrains Mono',monospace" }}>
                  <span style={{ fontSize:15, color:"#4ade80", lineHeight:1 }}>+</span> New Session
                </button>
              </div>

              <div style={{ flex:1, overflowY:"auto" }}>
                {allSessions.length === 0 ? (
                  <div style={{ padding:"24px 14px", fontSize:11, color:"rgba(255,255,255,0.16)", textAlign:"center", lineHeight:1.7 }}>No sessions yet.<br/>Ask your first question.</div>
                ) : allSessions.map((s) => (
                  <div key={s.id} className="sidebar-row" onClick={() => openSession(s)} style={{ padding:"10px 14px", borderBottom:"1px solid rgba(255,255,255,0.03)", cursor:"pointer", transition:"background 0.15s" }}>
                    <div style={{ fontSize:11, color:"rgba(255,255,255,0.6)", marginBottom:4, whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>{s.preview}…</div>
                    <div style={{ display:"flex", justifyContent:"space-between", fontSize:9 }}>
                      <span style={{ color: DIFFICULTY_CONFIG[s.difficulty]?.color }}>{s.difficulty}</span>
                      <span style={{ color:"rgba(255,255,255,0.22)" }}>{s.time}</span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Hint Progress Tracker */}
              <div style={{ padding:"14px 12px", borderTop:"1px solid rgba(74,222,128,0.07)", flexShrink:0 }}>
                <div style={{ fontSize:9, letterSpacing:"0.15em", color:"rgba(74,222,128,0.3)", marginBottom:9, textTransform:"uppercase" }}>Hint Progress</div>
                <div style={{ display:"flex", gap:4, marginBottom:6 }}>
                  {Array.from({ length: MAX_HINTS }).map((_, i) => (
                    <div key={i} style={{
                      flex:1, height:5, borderRadius:2,
                      background: i < hintLevel ? (i === MAX_HINTS - 1 ? "#facc15" : "#4ade80") : "rgba(74,222,128,0.1)",
                      border:`1px solid ${i < hintLevel ? (i === MAX_HINTS - 1 ? "#facc15" : "#4ade80") : "rgba(74,222,128,0.12)"}`,
                      transition:"all 0.35s",
                    }} />
                  ))}
                </div>
                {hintLevel > 0 && (
                  <div style={{ fontSize:9, color: hintLevel >= MAX_HINTS ? "#facc15" : "#4ade80", textAlign:"center", marginBottom:3 }}>
                    {HINT_STAGES[hintLevel]}
                  </div>
                )}
                <div style={{ fontSize:10, color:"rgba(74,222,128,0.38)", textAlign:"center" }}>
                  {solutionRevealed ? "✅ Solution Revealed" : hintLevel === 0 ? "No hints used yet" : `${hintsLeft} hint${hintsLeft !== 1 ? "s" : ""} left`}
                </div>
              </div>

              {/* Student Profile Card */}
              {studentProfile && (
                <div style={{ margin:"0 10px 10px", padding:"11px 12px", background:"rgba(74,222,128,0.03)", border:"1px solid rgba(74,222,128,0.1)", borderRadius:7, flexShrink:0 }}>
                  <div style={{ fontSize:9, letterSpacing:"0.12em", color:"rgba(74,222,128,0.4)", marginBottom:8, textTransform:"uppercase" }}>Student Profile</div>
                  <div style={{ display:"flex", justifyContent:"space-between", marginBottom:5 }}>
                    <span style={{ fontSize:10, color:"rgba(255,255,255,0.4)" }}>Topic</span>
                    <span style={{ fontSize:10, color:"#4ade80" }}>{studentProfile.topic || "—"}</span>
                  </div>
                  <div style={{ display:"flex", justifyContent:"space-between", marginBottom:5 }}>
                    <span style={{ fontSize:10, color:"rgba(255,255,255,0.4)" }}>Score</span>
                    <span style={{ fontSize:10, color:"#facc15" }}>{studentProfile.understanding_score}/100</span>
                  </div>
                  <div style={{ display:"flex", justifyContent:"space-between", marginBottom:5 }}>
                    <span style={{ fontSize:10, color:"rgba(255,255,255,0.4)" }}>Mood</span>
                    <span style={{ fontSize:10, color:"rgba(255,255,255,0.6)" }}>{studentProfile.emotional_state || "—"}</span>
                  </div>
                  <div style={{ display:"flex", justifyContent:"space-between" }}>
                    <span style={{ fontSize:10, color:"rgba(255,255,255,0.4)" }}>Struggle</span>
                    <span style={{ fontSize:10, color: studentProfile.struggle_level === "High" ? "#f87171" : studentProfile.struggle_level === "Medium" ? "#facc15" : "#4ade80" }}>
                      {studentProfile.struggle_level || "—"}
                    </span>
                  </div>
                </div>
              )}

              {/* Mode card */}
              <div style={{ margin:"0 10px 14px", padding:"11px 12px", background:dcfg.bg, border:`1px solid ${dcfg.color}20`, borderRadius:7, flexShrink:0 }}>
                <div style={{ display:"flex", alignItems:"center", gap:6, marginBottom:4 }}>
                  <div style={{ width:6, height:6, borderRadius:"50%", background:dcfg.color }} />
                  <span style={{ color:dcfg.color, fontSize:11, fontWeight:600 }}>{dcfg.label} Mode</span>
                </div>
                <div style={{ fontSize:10, color:"rgba(255,255,255,0.3)", lineHeight:1.5 }}>{dcfg.hint}</div>
              </div>
            </div>
          </aside>

          {/* ── MAIN CHAT COLUMN ── */}
          <div style={{ flex:1, display:"flex", flexDirection:"column", overflow:"hidden", minWidth:0 }}>

            {/* Messages */}
            <div style={{ flex:1, overflowY:"auto", overflowX:"hidden" }}>
              <div style={{ maxWidth:780, margin:"0 auto", padding:"28px 28px 8px", width:"100%" }}>

                {/* Backend / Ollama problems */}
                {["offline", "no-ollama", "no-model"].includes(backendStatus) && (
                  <div style={{ padding:"12px 16px", background:"rgba(248,113,113,0.06)", border:"1px solid rgba(248,113,113,0.25)", borderRadius:8, marginBottom:20, fontSize:12, color:"#fca5a5", lineHeight:1.7 }}>
                    {backendStatus === "offline" && (<>
                      ⚠️ <strong>Backend is offline.</strong> From the <code>backend/</code> folder run:<br/>
                      <code style={{ fontSize:11, color:"#f87171" }}>uvicorn backend_main:app --reload --port 8000</code>
                    </>)}
                    {backendStatus === "no-ollama" && (<>
                      ⚠️ <strong>Ollama isn't running.</strong> Start it with <code style={{ fontSize:11, color:"#f87171" }}>ollama serve</code> (or open the Ollama app).
                    </>)}
                    {backendStatus === "no-model" && (<>
                      ⚠️ <strong>The tutor model isn't installed in Ollama.</strong> Create it with:<br/>
                      <code style={{ fontSize:11, color:"#f87171" }}>ollama create socratic-tutor -f training/Modelfile</code>
                    </>)}
                    <div style={{ marginTop:8 }}>
                      <button onClick={checkBackend} style={{ background:"none", border:"1px solid rgba(248,113,113,0.35)", borderRadius:5, color:"#f87171", fontSize:10, padding:"3px 10px", cursor:"pointer", fontFamily:"inherit" }}>Re-check</button>
                    </div>
                  </div>
                )}

                {/* Welcome screen */}
                {showWelcome && (
                  <div style={{ textAlign:"center", padding:"60px 20px 40px", animation:"pop 0.4s ease" }}>
                    <div style={{ fontSize:44, marginBottom:18 }}>⊕</div>
                    <h1 style={{ fontFamily:"'Syne',sans-serif", fontSize:28, fontWeight:800, color:"#4ade80", marginBottom:10 }}>Your Socratic AI Tutor</h1>
                    <p style={{ fontSize:13, color:"rgba(255,255,255,0.35)", lineHeight:1.75, maxWidth:480, margin:"0 auto 12px" }}>
                      Powered by your own fine-tuned model via Ollama.
                    </p>
                    <p style={{ fontSize:12, color:"rgba(255,255,255,0.25)", lineHeight:1.7, maxWidth:460, margin:"0 auto 32px" }}>
                      Ask a question → get Socratic hints → click <strong style={{color:"rgba(74,222,128,0.6)"}}>Hint 1/6</strong> for progressive guidance → after 6 hints the <strong style={{color:"rgba(250,204,21,0.7)"}}>full solution</strong> is revealed.
                    </p>
                    <div style={{ display:"flex", gap:10, justifyContent:"center", flexWrap:"wrap" }}>
                      {["Implement binary search", "Explain recursion", "How does BFS work?", "Solve two sum problem"].map((eg) => (
                        <button key={eg} className="eg-btn" onClick={() => { setInput(eg); textareaRef.current?.focus(); }} style={{
                          padding:"8px 16px", background:"rgba(74,222,128,0.04)", border:"1px solid rgba(74,222,128,0.16)", borderRadius:22,
                          color:"rgba(74,222,128,0.6)", fontSize:11, cursor:"pointer", fontFamily:"'JetBrains Mono',monospace", transition:"all 0.18s",
                        }}>{eg}</button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Chat messages */}
                {messages.map((msg, i) => (
                  <div key={i} className="msg-pop" style={{ display:"flex", flexDirection: msg.role === "user" ? "row-reverse" : "row", alignItems:"flex-start", gap:12, marginBottom:22 }}>

                    {/* Avatar */}
                    <div style={{
                      width:32, height:32, borderRadius:"50%", flexShrink:0,
                      display:"flex", alignItems:"center", justifyContent:"center",
                      fontSize:12, fontWeight:700,
                      background: msg.role === "user" ? "rgba(250,204,21,0.1)" : msg.isSolution ? "rgba(250,204,21,0.15)" : "rgba(74,222,128,0.1)",
                      border:`1px solid ${msg.role === "user" ? "rgba(250,204,21,0.28)" : msg.isSolution ? "rgba(250,204,21,0.4)" : "rgba(74,222,128,0.22)"}`,
                      color: msg.role === "user" ? "#facc15" : msg.isSolution ? "#facc15" : "#4ade80",
                    }}>{msg.role === "user" ? "U" : "⊕"}</div>

                    {/* Bubble */}
                    <div style={{
                      maxWidth:"78%", padding:"12px 16px",
                      borderRadius: msg.role === "user" ? "16px 4px 16px 16px" : "4px 16px 16px 16px",
                      fontSize:13.5, lineHeight:1.72, wordBreak:"break-word",
                      ...(msg.role === "user" ? {
                        background:"rgba(250,204,21,0.055)", border:"1px solid rgba(250,204,21,0.16)", color:"#f5f0dc",
                      } : msg.isSolution ? {
                        background:"rgba(250,204,21,0.04)", border:"1px solid rgba(250,204,21,0.2)", color:"#fef9e7",
                      } : msg.isError ? {
                        background:"rgba(248,113,113,0.05)", border:"1px solid rgba(248,113,113,0.22)", color:"#fca5a5",
                      } : {
                        background:"rgba(74,222,128,0.04)", border:"1px solid rgba(74,222,128,0.12)", color:"#d4f5e2",
                      }),
                    }}>
                      {/* Message label */}
                      {msg.role === "user" && !msg.isNextHint && (
                        <div style={{ fontSize:9, letterSpacing:"0.12em", color:"rgba(250,204,21,0.4)", marginBottom:6, textTransform:"uppercase" }}>
                          {msg.isCode ? "📋 Code Input" : "💬 Question"}
                        </div>
                      )}
                      {msg.role === "user" && msg.isNextHint && (
                        <div style={{ fontSize:9, letterSpacing:"0.12em", color: msg.isFinalReveal ? "rgba(250,204,21,0.5)" : "rgba(74,222,128,0.4)", marginBottom:6, textTransform:"uppercase" }}>
                          {msg.isFinalReveal ? "🎯 Final Reveal Requested" : "💡 Hint Requested"}
                        </div>
                      )}
                      {msg.role === "assistant" && (
                        <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:7 }}>
                          <span style={{ fontSize:9, letterSpacing:"0.12em", color: msg.isSolution ? "rgba(250,204,21,0.6)" : "rgba(74,222,128,0.42)", textTransform:"uppercase" }}>
                            {msg.isSolution ? "🎯 Full Solution" : "🔍 Socratic Hint"}
                          </span>
                          {msg.hintStage && (
                            <span style={{ fontSize:9, padding:"1px 7px", background: msg.isSolution ? "rgba(250,204,21,0.12)" : "rgba(74,222,128,0.09)", border:`1px solid ${msg.isSolution ? "rgba(250,204,21,0.3)" : "rgba(74,222,128,0.18)"}`, borderRadius:10, color: msg.isSolution ? "#facc15" : "#4ade80" }}>
                              {msg.hintStage}
                            </span>
                          )}
                        </div>
                      )}

                      {/* Content */}
                      {msg.role === "assistant" ? (
                        <MessageContent text={msg.content} />
                      ) : (
                        <div style={{ whiteSpace:"pre-wrap" }}>{msg.display || msg.content}</div>
                      )}
                    </div>
                  </div>
                ))}

                {/* Typing indicator */}
                {loading && (
                  <div className="msg-pop" style={{ display:"flex", alignItems:"flex-start", gap:12, marginBottom:22 }}>
                    <div style={{ width:32, height:32, borderRadius:"50%", background:"rgba(74,222,128,0.1)", border:"1px solid rgba(74,222,128,0.22)", display:"flex", alignItems:"center", justifyContent:"center", fontSize:12, color:"#4ade80" }}>⊕</div>
                    <div style={{ padding:"14px 18px", background:"rgba(74,222,128,0.04)", border:"1px solid rgba(74,222,128,0.12)", borderRadius:"4px 16px 16px 16px", display:"flex", alignItems:"center", gap:12 }}>
                      {[0,1,2].map((j) => (
                        <div key={j} style={{ width:6, height:6, borderRadius:"50%", background:"#4ade80", animation:`bounce 1.1s ease-in-out ${j*0.18}s infinite` }} />
                      ))}
                      <span style={{ fontSize:11, color:"rgba(74,222,128,0.38)", marginLeft:2 }}>
                        {isLastHint && !solutionRevealed ? "Preparing full solution…" : "Thinking socratically…"}
                      </span>
                    </div>
                  </div>
                )}

                <div ref={bottomRef} />
              </div>
            </div>

            {/* ═══ INPUT BAR ═══ */}
            <div style={{ flexShrink:0, borderTop:"1px solid rgba(74,222,128,0.07)", background:"rgba(8,8,8,0.97)", padding:"14px 28px 18px" }}>
              <div style={{ maxWidth:780, margin:"0 auto" }}>

                {/* Code detected banner */}
                {isCode && input.length > 15 && (
                  <div style={{ fontSize:10, color:"#4ade80", letterSpacing:"0.08em", background:"rgba(74,222,128,0.05)", border:"1px solid rgba(74,222,128,0.15)", borderBottom:"none", borderRadius:"8px 8px 0 0", padding:"5px 14px", display:"flex", alignItems:"center", gap:6 }}>
                    <span>📋</span> Code detected — will be analyzed Socratically
                  </div>
                )}

                {/* Input box */}
                <div className="input-wrap" style={{ display:"flex", alignItems:"flex-end", gap:8, background:"rgba(255,255,255,0.025)", border:"1px solid rgba(74,222,128,0.18)", borderRadius: isCode && input.length > 15 ? "0 0 12px 12px" : 12, padding:"10px 10px 10px 16px", transition:"border-color 0.2s, box-shadow 0.2s" }}>
                  <textarea
                    ref={textareaRef}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={handleKey}
                    placeholder="Ask a question or paste code…  (Enter to send · Shift+Enter for new line)"
                    rows={1}
                    style={{ flex:1, background:"none", border:"none", outline:"none", color:"#e2e2e2", fontSize:13.5, lineHeight:1.62, resize:"none", fontFamily:"'JetBrains Mono',monospace", minHeight:24, maxHeight:200, overflow:"auto", paddingRight:4 }}
                  />
                  <div style={{ display:"flex", gap:6, flexShrink:0, paddingBottom:1 }}>

                    {/* Next Hint button */}
                    <button
                      className="hint-btn"
                      onClick={requestNextHint}
                      disabled={loading || solutionRevealed || !sessionId}
                      title={
                        !sessionId ? "Ask a question first" :
                        solutionRevealed ? "Solution already revealed" :
                        isLastHint ? "Reveal Full Solution" :
                        `Get Stage ${hintLevel + 1} Hint`
                      }
                      style={{
                        padding:"7px 13px",
                        background: solutionRevealed ? "rgba(255,255,255,0.03)" : isLastHint ? "rgba(250,204,21,0.12)" : "rgba(74,222,128,0.07)",
                        border:`1px solid ${solutionRevealed ? "rgba(255,255,255,0.08)" : isLastHint ? "rgba(250,204,21,0.4)" : "rgba(74,222,128,0.22)"}`,
                        borderRadius:8,
                        color: solutionRevealed ? "rgba(255,255,255,0.2)" : isLastHint ? "#facc15" : "#4ade80",
                        fontSize:11,
                        cursor: loading || solutionRevealed || !sessionId ? "not-allowed" : "pointer",
                        fontFamily:"'JetBrains Mono',monospace",
                        fontWeight:600,
                        opacity: loading || solutionRevealed || !sessionId ? 0.35 : 1,
                        whiteSpace:"nowrap",
                        transition:"all 0.18s",
                      }}
                    >
                      {solutionRevealed ? "✅ Solved" : isLastHint ? "🎯 Reveal Solution" : `Hint ${hintLevel + 1}/${MAX_HINTS} ↑`}
                    </button>

                    {/* Ask button */}
                    <button
                      className="send-btn"
                      onClick={() => sendMessage(input)}
                      disabled={loading || !input.trim()}
                      style={{ padding:"7px 18px", background:"#4ade80", border:"none", borderRadius:8, color:"#080808", fontSize:11, cursor:"pointer", fontFamily:"'JetBrains Mono',monospace", fontWeight:700, opacity: loading || !input.trim() ? 0.35 : 1, transition:"all 0.18s", letterSpacing:"0.04em" }}
                    >Ask →</button>
                  </div>
                </div>

                {/* Status bar */}
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginTop:8, fontSize:9, letterSpacing:"0.07em", color:"rgba(255,255,255,0.18)" }}>
                  <span>
                    {sessionId ? `Session ${sessionId.slice(0,8)}` : "No active session"} · Stage {hintLevel}/{MAX_HINTS} · {solutionRevealed ? "✅ Solved" : `${hintsLeft} hints left`}
                  </span>
                  <div style={{ display:"flex", alignItems:"center", gap:5 }}>
                    <div style={{ width:5, height:5, borderRadius:"50%", background:dcfg.color }} />
                    <span style={{ color:dcfg.color }}>{dcfg.label}</span>
                    <span style={{ marginLeft:10, opacity:0.6 }}>Shift+Enter = new line</span>
                  </div>
                </div>
              </div>
            </div>

          </div>
        </div>
      </div>
    </>
  );
}
