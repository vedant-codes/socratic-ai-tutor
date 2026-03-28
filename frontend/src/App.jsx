import { useState, useRef, useEffect } from "react";

const ANTHROPIC_API = "https://api.anthropic.com/v1/messages";

const SYSTEM_PROMPT = (difficulty) => `You are Socrates, an AI tutor who NEVER gives direct answers or complete solutions.

STRICT RULES:
1. NEVER provide final answers, complete code, or direct outputs.
2. ALWAYS guide with questions, hints, and reasoning prompts.
3. If the user asks for the answer directly, REFUSE politely and redirect with a question.
4. Break problems into smaller sub-problems.
5. Point out mistakes but do NOT fix them — ask the user to think about why it's wrong.
6. Encourage the user to reason out loud.

DIFFICULTY: ${difficulty.toUpperCase()}
${difficulty === "beginner" ? "- Give more detailed hints\n- Explain concepts simply\n- Be extra encouraging" : ""}
${difficulty === "intermediate" ? "- Balanced hints\n- Assume basic knowledge\n- Push thinking further" : ""}
${difficulty === "advanced" ? "- Minimal hints\n- Ask deep probing questions\n- Challenge assumptions\n- Almost never explain, only question" : ""}

STYLE: Respond concisely. Use numbered steps for hint sequences. Use code blocks only for showing WRONG patterns (never correct ones). Always end with a guiding question.`;

const DIFFICULTY_CONFIG = {
  beginner:     { label: "Beginner",     color: "#4ade80", bg: "rgba(74,222,128,0.08)",  hint: "More hints, gentle guidance" },
  intermediate: { label: "Intermediate", color: "#facc15", bg: "rgba(250,204,21,0.08)",  hint: "Balanced hints & questions" },
  advanced:     { label: "Advanced",     color: "#f87171", bg: "rgba(248,113,113,0.08)", hint: "Questions over explanations" },
};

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
          <pre key={`c${i}`} style={{ background:"rgba(248,113,113,0.05)",border:"1px solid rgba(248,113,113,0.2)",borderRadius:6,padding:"12px 14px",margin:"8px 0",overflowX:"auto",position:"relative" }}>
            <div style={{ fontSize:9,letterSpacing:"0.1em",color:"rgba(248,113,113,0.5)",textTransform:"uppercase",marginBottom:6 }}>{codeLang||"code"}</div>
            <code style={{ color:"#f87171",fontSize:12,fontFamily:"'JetBrains Mono',monospace" }}>{codeLines.join("\n")}</code>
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
    parts.push(<div key={i} style={{marginBottom:2}}>{line}</div>);
  });
  return <>{parts}</>;
}

export default function SocraticTutor() {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [difficulty, setDifficulty] = useState("intermediate");
  const [loading, setLoading] = useState(false);
  const [hintLevel, setHintLevel] = useState(0);
  const [sessionId] = useState(() => Math.random().toString(36).slice(2, 10));
  const [isCode, setIsCode] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sessions, setSessions] = useState([]);
  const [showWelcome, setShowWelcome] = useState(true);
  const bottomRef = useRef(null);
  const textareaRef = useRef(null);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, loading]);
  useEffect(() => { setIsCode(detectCode(input)); }, [input]);
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, 200) + "px";
    }
  }, [input]);

  const apiMessages = messages.map((m) => ({ role: m.role, content: m.content }));

  async function sendMessage(userMessage, isNextHint = false) {
    if (!userMessage.trim() && !isNextHint) return;
    setShowWelcome(false);
    setLoading(true);

    const content = isNextHint
      ? `Give me the next hint. I'm on hint level ${hintLevel + 1}. Be slightly more specific than before but still do NOT give the answer.`
      : userMessage;

    const userMsg = { role: "user", content, display: isNextHint ? null : userMessage, isNextHint, isCode: isCode && !isNextHint };
    const updated = [...messages, userMsg];
    setMessages(updated);
    setInput("");

    try {
      const res = await fetch(ANTHROPIC_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "claude-sonnet-4-20250514",
          max_tokens: 1000,
          system: SYSTEM_PROMPT(difficulty),
          messages: [...apiMessages, { role: "user", content }],
        }),
      });
      const data = await res.json();
      const aiText = data.content?.map((b) => b.text || "").join("") || "Something went wrong. Please try again.";
      setMessages([...updated, { role: "assistant", content: aiText }]);
      if (isNextHint) setHintLevel((h) => h + 1);
      setSessions((prev) => {
        const exists = prev.find((s) => s.id === sessionId);
        if (exists) return prev.map((s) => s.id === sessionId ? { ...s, count: s.count + 1 } : s);
        return [{ id: sessionId, preview: userMessage.slice(0, 36), difficulty, count: 1, time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) }, ...prev];
      });
    } catch {
      setMessages([...updated, { role: "assistant", content: "Connection error. Check your API key and network.", isError: true }]);
    }
    setLoading(false);
  }

  function reset() {
    setMessages([]); setHintLevel(0); setInput(""); setShowWelcome(true);
  }

  function handleKey(e) {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(input); }
  }

  const dcfg = DIFFICULTY_CONFIG[difficulty];

  return (
    <>
      <style>{`
        *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
        html, body, #root { width: 100% !important; height: 100% !important; overflow: hidden !important; background: #080808 !important; }
        @import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@300;400;500;600&family=Syne:wght@700;800&display=swap');
        ::-webkit-scrollbar { width: 3px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: rgba(74,222,128,0.15); border-radius: 2px; }
        @keyframes blink { 0%,100%{opacity:1} 50%{opacity:0.15} }
        @keyframes pop { 0%{opacity:0;transform:translateY(10px)} 100%{opacity:1;transform:translateY(0)} }
        @keyframes bounce { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-5px)} }
        .msg-pop { animation: pop 0.22s ease forwards; }
        .sidebar-row:hover { background: rgba(74,222,128,0.05) !important; }
        .eg-btn:hover { background: rgba(74,222,128,0.1) !important; color: #4ade80 !important; }
        .send-btn:hover:not(:disabled) { filter: brightness(1.1); }
        .hint-btn:hover:not(:disabled) { background: rgba(74,222,128,0.12) !important; }
        textarea { caret-color: #4ade80; }
        textarea:focus { outline: none; }
        .input-wrap:focus-within { border-color: rgba(74,222,128,0.4) !important; box-shadow: 0 0 0 3px rgba(74,222,128,0.05) !important; }
      `}</style>

      <div style={{
        fontFamily: "'JetBrains Mono', monospace",
        background: "#080808",
        color: "#e0e0e0",
        position: "fixed",
        inset: 0,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      }}>

        {/* DOT GRID */}
        <div style={{
          position: "absolute", inset: 0, pointerEvents: "none", zIndex: 0,
          backgroundImage: "radial-gradient(rgba(74,222,128,0.065) 1px, transparent 1px)",
          backgroundSize: "24px 24px",
        }} />

        {/* ═══ HEADER ═══ */}
        <header style={{
          position: "relative", zIndex: 20, flexShrink: 0,
          height: 52, display: "flex", alignItems: "center", justifyContent: "space-between",
          padding: "0 18px",
          borderBottom: "1px solid rgba(74,222,128,0.1)",
          background: "rgba(8,8,8,0.98)",
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <button onClick={() => setSidebarOpen(s => !s)} style={{
              background: "none", border: "none", cursor: "pointer",
              color: sidebarOpen ? "rgba(74,222,128,0.7)" : "rgba(255,255,255,0.25)",
              fontSize: 16, padding: "4px 6px", lineHeight: 1, transition: "color 0.2s",
            }}>☰</button>

            <div style={{ display: "flex", alignItems: "baseline", gap: 7 }}>
              <span style={{ fontSize: 16, color: "#4ade80", fontWeight: 800, fontFamily: "'Syne',sans-serif", letterSpacing: "0.02em" }}>⊕ Socratic</span>
              <span style={{ fontSize: 9, color: "rgba(74,222,128,0.32)", letterSpacing: "0.2em", textTransform: "uppercase" }}>AI Tutor</span>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 5, padding: "2px 10px", border: "1px solid rgba(74,222,128,0.14)", borderRadius: 20 }}>
              <span style={{ width: 5, height: 5, borderRadius: "50%", background: "#4ade80", animation: "blink 2.5s infinite", display: "inline-block" }} />
              <span style={{ fontSize: 9, color: "rgba(74,222,128,0.5)", letterSpacing: "0.1em" }}>ACTIVE</span>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div style={{ display: "flex", gap: 2, background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.06)", borderRadius: 7, padding: "3px" }}>
              {Object.entries(DIFFICULTY_CONFIG).map(([key, cfg]) => (
                <button key={key} onClick={() => setDifficulty(key)} title={cfg.hint} style={{
                  padding: "4px 13px", fontSize: 10, letterSpacing: "0.05em", borderRadius: 5,
                  border: "none", cursor: "pointer", fontFamily: "'JetBrains Mono',monospace",
                  fontWeight: difficulty === key ? 600 : 400,
                  background: difficulty === key ? cfg.bg : "transparent",
                  color: difficulty === key ? cfg.color : "rgba(255,255,255,0.28)",
                  transition: "all 0.18s",
                }}>{cfg.label}</button>
              ))}
            </div>

            <button onClick={reset} style={{
              padding: "5px 13px", background: "rgba(248,113,113,0.07)",
              border: "1px solid rgba(248,113,113,0.18)", borderRadius: 6,
              color: "#f87171", fontSize: 10, cursor: "pointer",
              fontFamily: "'JetBrains Mono',monospace", letterSpacing: "0.05em",
            }}>Reset</button>
          </div>
        </header>

        {/* ═══ BODY ═══ */}
        <div style={{ display: "flex", flex: 1, overflow: "hidden", position: "relative", zIndex: 1 }}>

          {/* ── SIDEBAR ── */}
          <aside style={{
            width: sidebarOpen ? 240 : 0,
            flexShrink: 0,
            overflow: "hidden",
            transition: "width 0.25s ease",
            borderRight: sidebarOpen ? "1px solid rgba(74,222,128,0.08)" : "none",
            background: "rgba(8,8,8,0.9)",
            display: "flex",
            flexDirection: "column",
          }}>
            <div style={{ width: 240, display: "flex", flexDirection: "column", height: "100%", overflowY: "auto" }}>
              <div style={{ padding: "14px 12px 8px", flexShrink: 0 }}>
                <div style={{ fontSize: 9, letterSpacing: "0.16em", color: "rgba(74,222,128,0.3)", marginBottom: 9, textTransform: "uppercase" }}>Sessions</div>
                <button onClick={reset} className="new-btn" style={{
                  width: "100%", padding: "8px 10px", background: "transparent",
                  border: "1px dashed rgba(74,222,128,0.2)", borderRadius: 7,
                  color: "rgba(74,222,128,0.55)", fontSize: 11, cursor: "pointer",
                  display: "flex", alignItems: "center", gap: 6,
                  fontFamily: "'JetBrains Mono',monospace", transition: "background 0.2s",
                }}>
                  <span style={{ fontSize: 15, color: "#4ade80", lineHeight: 1 }}>+</span> New Session
                </button>
              </div>

              <div style={{ flex: 1, overflowY: "auto" }}>
                {sessions.length === 0 ? (
                  <div style={{ padding: "24px 14px", fontSize: 11, color: "rgba(255,255,255,0.16)", textAlign: "center", lineHeight: 1.7 }}>
                    No sessions yet.<br />Ask your first question.
                  </div>
                ) : sessions.map((s) => (
                  <div key={s.id} className="sidebar-row" style={{
                    padding: "10px 14px", borderBottom: "1px solid rgba(255,255,255,0.03)",
                    cursor: "pointer", transition: "background 0.15s",
                  }}>
                    <div style={{ fontSize: 11, color: "rgba(255,255,255,0.6)", marginBottom: 4, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{s.preview}…</div>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 9 }}>
                      <span style={{ color: DIFFICULTY_CONFIG[s.difficulty]?.color }}>{s.difficulty}</span>
                      <span style={{ color: "rgba(255,255,255,0.22)" }}>{s.time}</span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Hint Level */}
              <div style={{ padding: "14px 12px", borderTop: "1px solid rgba(74,222,128,0.07)", flexShrink: 0 }}>
                <div style={{ fontSize: 9, letterSpacing: "0.15em", color: "rgba(74,222,128,0.3)", marginBottom: 9, textTransform: "uppercase" }}>Hint Depth</div>
                <div style={{ display: "flex", gap: 4, marginBottom: 6 }}>
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} style={{
                      flex: 1, height: 5, borderRadius: 2,
                      background: i < hintLevel ? "#4ade80" : "rgba(74,222,128,0.1)",
                      border: `1px solid ${i < hintLevel ? "#4ade80" : "rgba(74,222,128,0.12)"}`,
                      transition: "all 0.35s",
                    }} />
                  ))}
                </div>
                <div style={{ fontSize: 10, color: "rgba(74,222,128,0.38)", textAlign: "center" }}>Level {hintLevel} of 6</div>
              </div>

              {/* Mode card */}
              <div style={{ margin: "0 10px 14px", padding: "11px 12px", background: dcfg.bg, border: `1px solid ${dcfg.color}20`, borderRadius: 7, flexShrink: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
                  <div style={{ width: 6, height: 6, borderRadius: "50%", background: dcfg.color }} />
                  <span style={{ color: dcfg.color, fontSize: 11, fontWeight: 600 }}>{dcfg.label} Mode</span>
                </div>
                <div style={{ fontSize: 10, color: "rgba(255,255,255,0.3)", lineHeight: 1.5 }}>{dcfg.hint}</div>
              </div>
            </div>
          </aside>

          {/* ── MAIN COLUMN ── */}
          <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", minWidth: 0 }}>

            {/* Messages */}
            <div style={{ flex: 1, overflowY: "auto", overflowX: "hidden" }}>
              <div style={{ maxWidth: 780, margin: "0 auto", padding: "28px 28px 8px", width: "100%" }}>

                {/* Welcome */}
                {showWelcome && (
                  <div style={{ textAlign: "center", padding: "72px 20px 40px", animation: "pop 0.4s ease" }}>
                    <div style={{ fontSize: 44, marginBottom: 18 }}>⊕</div>
                    <h1 style={{ fontFamily: "'Syne',sans-serif", fontSize: 28, fontWeight: 800, color: "#4ade80", marginBottom: 10, letterSpacing: "-0.01em" }}>
                      Your Socratic AI Tutor
                    </h1>
                    <p style={{ fontSize: 13.5, color: "rgba(255,255,255,0.38)", lineHeight: 1.75, maxWidth: 460, margin: "0 auto 36px" }}>
                      I will <em style={{ color: "rgba(248,113,113,0.8)", fontStyle:"normal" }}>never</em> give you the answer.<br />
                      I will help you <em style={{ color: "rgba(74,222,128,0.8)", fontStyle:"normal" }}>discover</em> it through questions and hints.
                    </p>
                    <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
                      {["Implement binary search", "Explain recursion", "Debug my Python loop", "Solve a DP problem"].map((eg) => (
                        <button key={eg} className="eg-btn" onClick={() => { setInput(eg); textareaRef.current?.focus(); }} style={{
                          padding: "8px 16px", background: "rgba(74,222,128,0.04)",
                          border: "1px solid rgba(74,222,128,0.16)", borderRadius: 22,
                          color: "rgba(74,222,128,0.6)", fontSize: 11, cursor: "pointer",
                          fontFamily: "'JetBrains Mono',monospace", transition: "all 0.18s",
                        }}>{eg}</button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Chat messages */}
                {messages.map((msg, i) => (
                  <div key={i} className="msg-pop" style={{
                    display: "flex",
                    flexDirection: msg.role === "user" ? "row-reverse" : "row",
                    alignItems: "flex-start",
                    gap: 12, marginBottom: 22,
                  }}>
                    <div style={{
                      width: 32, height: 32, borderRadius: "50%", flexShrink: 0,
                      display: "flex", alignItems: "center", justifyContent: "center",
                      fontSize: 12, fontWeight: 700,
                      background: msg.role === "user" ? "rgba(250,204,21,0.1)" : "rgba(74,222,128,0.1)",
                      border: `1px solid ${msg.role === "user" ? "rgba(250,204,21,0.28)" : "rgba(74,222,128,0.22)"}`,
                      color: msg.role === "user" ? "#facc15" : "#4ade80",
                    }}>{msg.role === "user" ? "U" : "⊕"}</div>

                    <div style={{
                      maxWidth: "78%", padding: "12px 16px",
                      borderRadius: msg.role === "user" ? "16px 4px 16px 16px" : "4px 16px 16px 16px",
                      fontSize: 13.5, lineHeight: 1.72, wordBreak: "break-word",
                      ...(msg.role === "user" ? {
                        background: "rgba(250,204,21,0.055)",
                        border: "1px solid rgba(250,204,21,0.16)",
                        color: "#f5f0dc",
                      } : {
                        background: msg.isError ? "rgba(248,113,113,0.05)" : "rgba(74,222,128,0.04)",
                        border: `1px solid ${msg.isError ? "rgba(248,113,113,0.22)" : "rgba(74,222,128,0.12)"}`,
                        color: msg.isError ? "#fca5a5" : "#d4f5e2",
                      }),
                    }}>
                      {msg.role === "user" && !msg.isNextHint && (
                        <div style={{ fontSize: 9, letterSpacing: "0.12em", color: "rgba(250,204,21,0.4)", marginBottom: 6, textTransform: "uppercase" }}>
                          {msg.isCode ? "📋 Code Input" : "💬 Question"}
                        </div>
                      )}
                      {msg.role === "assistant" && (
                        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 7 }}>
                          <span style={{ fontSize: 9, letterSpacing: "0.12em", color: "rgba(74,222,128,0.42)", textTransform: "uppercase" }}>🔍 Socratic Hint</span>
                          {hintLevel > 0 && i === messages.length - 1 && (
                            <span style={{ fontSize: 9, padding: "1px 7px", background: "rgba(74,222,128,0.09)", border: "1px solid rgba(74,222,128,0.18)", borderRadius: 10, color: "#4ade80" }}>
                              Level {hintLevel}
                            </span>
                          )}
                        </div>
                      )}
                      {msg.isNextHint ? (
                        <span style={{ color: "rgba(74,222,128,0.4)", fontStyle: "italic", fontSize: 12 }}>[Requested next hint]</span>
                      ) : msg.role === "assistant" ? (
                        <MessageContent text={msg.content} />
                      ) : (
                        <div style={{ whiteSpace: "pre-wrap" }}>{msg.display || msg.content}</div>
                      )}
                    </div>
                  </div>
                ))}

                {/* Typing indicator */}
                {loading && (
                  <div className="msg-pop" style={{ display: "flex", alignItems: "flex-start", gap: 12, marginBottom: 22 }}>
                    <div style={{ width: 32, height: 32, borderRadius: "50%", background: "rgba(74,222,128,0.1)", border: "1px solid rgba(74,222,128,0.22)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, color: "#4ade80" }}>⊕</div>
                    <div style={{ padding: "14px 18px", background: "rgba(74,222,128,0.04)", border: "1px solid rgba(74,222,128,0.12)", borderRadius: "4px 16px 16px 16px", display: "flex", alignItems: "center", gap: 12 }}>
                      {[0, 1, 2].map((j) => (
                        <div key={j} style={{ width: 6, height: 6, borderRadius: "50%", background: "#4ade80", animation: `bounce 1.1s ease-in-out ${j * 0.18}s infinite` }} />
                      ))}
                      <span style={{ fontSize: 11, color: "rgba(74,222,128,0.38)", marginLeft: 2 }}>Thinking socratically…</span>
                    </div>
                  </div>
                )}

                <div ref={bottomRef} />
              </div>
            </div>

            {/* ═══ INPUT BAR ═══ */}
            <div style={{
              flexShrink: 0,
              borderTop: "1px solid rgba(74,222,128,0.07)",
              background: "rgba(8,8,8,0.97)",
              padding: "14px 28px 18px",
            }}>
              <div style={{ maxWidth: 780, margin: "0 auto" }}>
                {isCode && input.length > 15 && (
                  <div style={{
                    fontSize: 10, color: "#4ade80", letterSpacing: "0.08em",
                    background: "rgba(74,222,128,0.05)", border: "1px solid rgba(74,222,128,0.15)",
                    borderBottom: "none", borderRadius: "8px 8px 0 0",
                    padding: "5px 14px", display: "flex", alignItems: "center", gap: 6,
                  }}>
                    <span>📋</span> Code detected — I'll guide without fixing it
                  </div>
                )}

                {/* Input container */}
                <div className="input-wrap" style={{
                  display: "flex", alignItems: "flex-end", gap: 8,
                  background: "rgba(255,255,255,0.025)",
                  border: "1px solid rgba(74,222,128,0.18)",
                  borderRadius: isCode && input.length > 15 ? "0 0 12px 12px" : 12,
                  padding: "10px 10px 10px 16px",
                  transition: "border-color 0.2s, box-shadow 0.2s",
                }}>
                  <textarea
                    ref={textareaRef}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={handleKey}
                    placeholder="Ask a question or paste code…  (Enter to send · Shift+Enter for new line)"
                    rows={1}
                    style={{
                      flex: 1, background: "none", border: "none", outline: "none",
                      color: "#e2e2e2", fontSize: 13.5, lineHeight: 1.62,
                      resize: "none", fontFamily: "'JetBrains Mono',monospace",
                      minHeight: 24, maxHeight: 200, overflow: "auto",
                      paddingRight: 4,
                    }}
                  />
                  <div style={{ display: "flex", gap: 6, flexShrink: 0, paddingBottom: 1 }}>
                    <button
                      className="hint-btn"
                      onClick={() => sendMessage("", true)}
                      disabled={loading}
                      title="Get next hint"
                      style={{
                        padding: "7px 13px",
                        background: "rgba(74,222,128,0.07)",
                        border: "1px solid rgba(74,222,128,0.22)",
                        borderRadius: 8, color: "#4ade80", fontSize: 11,
                        cursor: "pointer", fontFamily: "'JetBrains Mono',monospace",
                        fontWeight: 600, opacity: loading ? 0.35 : 1,
                        whiteSpace: "nowrap", transition: "all 0.18s",
                      }}
                    >Next Hint ↑</button>
                    <button
                      className="send-btn"
                      onClick={() => sendMessage(input)}
                      disabled={loading || !input.trim()}
                      title="Send (Enter)"
                      style={{
                        padding: "7px 18px", background: "#4ade80",
                        border: "none", borderRadius: 8,
                        color: "#080808", fontSize: 11, cursor: "pointer",
                        fontFamily: "'JetBrains Mono',monospace", fontWeight: 700,
                        opacity: loading || !input.trim() ? 0.35 : 1,
                        transition: "all 0.18s", letterSpacing: "0.04em",
                      }}
                    >Ask →</button>
                  </div>
                </div>

                {/* Status */}
                <div style={{
                  display: "flex", justifyContent: "space-between", alignItems: "center",
                  marginTop: 8, fontSize: 9, letterSpacing: "0.07em", color: "rgba(255,255,255,0.18)",
                }}>
                  <span>Session {sessionId} · Hints used: {hintLevel}</span>
                  <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                    <div style={{ width: 5, height: 5, borderRadius: "50%", background: dcfg.color }} />
                    <span style={{ color: dcfg.color }}>{dcfg.label}</span>
                    <span style={{ marginLeft: 10, opacity: 0.6 }}>Shift+Enter = new line</span>
                  </div>
                </div>
              </div>
            </div>

          </div>{/* end main column */}
        </div>{/* end body */}
      </div>
    </>
  );
}
