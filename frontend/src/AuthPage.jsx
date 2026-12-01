// src/AuthPage.jsx
import { useState, useEffect, useRef } from "react";
import { signInEmail, signUpEmail, signInGoogle, sendPasswordReset } from "./lib/supabase";

// ── ASCII logo ────────────────────────────────────────────────────
const ASCII_LOGO = `
 ███████╗ ██████╗  ██████╗██████╗  █████╗ ████████╗██╗ ██████╗
 ██╔════╝██╔═══██╗██╔════╝██╔══██╗██╔══██╗╚══██╔══╝██║██╔════╝
 ███████╗██║   ██║██║     ██████╔╝███████║   ██║   ██║██║
 ╚════██║██║   ██║██║     ██╔══██╗██╔══██║   ██║   ██║██║
 ███████║╚██████╔╝╚██████╗██║  ██║██║  ██║   ██║   ██║╚██████╗
 ╚══════╝ ╚═════╝  ╚═════╝╚═╝  ╚═╝╚═╝  ╚═╝   ╚═╝   ╚═╝ ╚═════╝`.trim();

// ── Typewriter hook ───────────────────────────────────────────────
function useTypewriter(text, speed = 18, startDelay = 0) {
  const [displayed, setDisplayed] = useState("");
  const [done, setDone] = useState(false);
  useEffect(() => {
    setDisplayed("");
    setDone(false);
    let i = 0;
    const timer = setTimeout(() => {
      const iv = setInterval(() => {
        i++;
        setDisplayed(text.slice(0, i));
        if (i >= text.length) { clearInterval(iv); setDone(true); }
      }, speed);
      return () => clearInterval(iv);
    }, startDelay);
    return () => clearTimeout(timer);
  }, [text]);
  return { displayed, done };
}

// ── Blinking cursor ───────────────────────────────────────────────
function Cursor({ active = true }) {
  const [vis, setVis] = useState(true);
  useEffect(() => {
    if (!active) return;
    const iv = setInterval(() => setVis(v => !v), 530);
    return () => clearInterval(iv);
  }, [active]);
  return (
    <span style={{ display:"inline-block", width:8, height:14, background: vis && active ? "#4ade80" : "transparent", verticalAlign:"middle", marginLeft:2 }} />
  );
}

// ── Terminal input ────────────────────────────────────────────────
function TermInput({ prompt, type="text", value, onChange, placeholder, autoFocus, error, onKeyDown }) {
  const ref = useRef();
  useEffect(() => { if (autoFocus && ref.current) ref.current.focus(); }, [autoFocus]);
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ display:"flex", alignItems:"center", gap:8, borderBottom:`1px solid ${error ? "rgba(248,113,113,0.6)" : "rgba(74,222,128,0.3)"}`, paddingBottom:4 }}>
        <span style={{ color:"rgba(74,222,128,0.6)", fontSize:11, fontFamily:"'JetBrains Mono',monospace", whiteSpace:"nowrap" }}>{prompt}</span>
        <input
          ref={ref}
          type={type}
          value={value}
          onChange={onChange}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          autoFocus={autoFocus}
          style={{
            flex:1, background:"transparent", border:"none", outline:"none",
            color:"#e0e0e0", fontSize:12, fontFamily:"'JetBrains Mono',monospace",
            caretColor:"#4ade80",
          }}
        />
      </div>
      {error && (
        <div style={{ color:"#f87171", fontSize:10, fontFamily:"'JetBrains Mono',monospace", marginTop:4 }}>
          [ERROR] {error}
        </div>
      )}
    </div>
  );
}

// ── Status line ───────────────────────────────────────────────────
function StatusLine({ text, type="info" }) {
  const colors = { info:"rgba(74,222,128,0.7)", error:"#f87171", success:"#4ade80", warn:"#facc15" };
  const prefix = { info:"[INFO]", error:"[ERROR]", success:"[OK]", warn:"[WARN]" };
  return (
    <div style={{ color:colors[type], fontSize:10, fontFamily:"'JetBrains Mono',monospace", marginBottom:6, lineHeight:1.5 }}>
      {prefix[type]} {text}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════
export default function AuthPage({ onAuth }) {
  const [mode, setMode]           = useState("login");    // login | register | forgot
  const [email, setEmail]         = useState("");
  const [password, setPassword]   = useState("");
  const [username, setUsername]   = useState("");
  const [confirm, setConfirm]     = useState("");
  const [loading, setLoading]     = useState(false);
  const [status, setStatus]       = useState(null);       // { text, type }
  const [errors, setErrors]       = useState({});
  const [bootDone, setBootDone]   = useState(false);
  const [showForm, setShowForm]   = useState(false);
  const [logLines, setLogLines]   = useState([]);

  // ── Boot sequence ───────────────────────────────────────────────
  const bootMessages = [
    { text:"Initializing SocraticBot v2.0 ...", delay:0 },
    { text:"Loading pedagogical engine ............ [OK]", delay:320 },
    { text:"Connecting knowledge base ............. [OK]", delay:580 },
    { text:"Adaptive tutoring system ready ........ [OK]", delay:860 },
    { text:"Awaiting user authentication ...", delay:1100 },
  ];

  useEffect(() => {
    bootMessages.forEach(({ text, delay }) => {
      setTimeout(() => {
        setLogLines(prev => [...prev, text]);
        if (delay === 1100) {
          setTimeout(() => { setBootDone(true); setTimeout(() => setShowForm(true), 300); }, 500);
        }
      }, delay);
    });
  }, []);

  // ── Helpers ─────────────────────────────────────────────────────
  function clearState() {
    setEmail(""); setPassword(""); setUsername(""); setConfirm("");
    setErrors({}); setStatus(null);
  }

  function switchMode(m) { clearState(); setMode(m); }

  function validate() {
    const e = {};
    if (!email)    e.email    = "Email is required";
    else if (!/\S+@\S+\.\S+/.test(email)) e.email = "Invalid email format";
    if (mode !== "forgot") {
      if (!password)         e.password = "Password is required";
      else if (password.length < 6) e.password = "Minimum 6 characters";
    }
    if (mode === "register") {
      if (!username)    e.username = "Username is required";
      if (confirm !== password) e.confirm = "Passwords do not match";
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  // ── Submit ───────────────────────────────────────────────────────
  async function handleSubmit(e) {
    e?.preventDefault();
    if (!validate()) return;
    setLoading(true);
    setStatus({ text:"Processing request ...", type:"info" });

    try {
      if (mode === "login") {
        const { data, error } = await signInEmail(email, password);
        if (error) throw error;
        setStatus({ text:"Authentication successful. Loading session ...", type:"success" });
        setTimeout(() => onAuth(data.user), 800);

      } else if (mode === "register") {
        const { data, error } = await signUpEmail(email, password, username);
        if (error) throw error;
        setStatus({ text:"Account created. Check your email to confirm, then login.", type:"success" });
        setTimeout(() => switchMode("login"), 2500);

      } else if (mode === "forgot") {
        const { error } = await sendPasswordReset(email);
        if (error) throw error;
        setStatus({ text:`Password reset link sent to ${email}. Check your inbox.`, type:"success" });
      }
    } catch (err) {
      setStatus({ text: err.message || "Authentication failed. Try again.", type:"error" });
    }
    setLoading(false);
  }

  async function handleGoogle() {
    setLoading(true);
    setStatus({ text:"Redirecting to Google OAuth ...", type:"info" });
    try {
      const { error } = await signInGoogle();
      if (error) throw error;
      // Redirect handled by Supabase — onAuth called from App via auth state change
    } catch (err) {
      setStatus({ text: err.message, type:"error" });
      setLoading(false);
    }
  }

  function handleKey(e) {
    if (e.key === "Enter") handleSubmit();
  }

  const modeConfig = {
    login:    { title:"USER LOGIN",          cmd:"auth.login()",   btn:"LOGIN",         sub:"register" },
    register: { title:"NEW USER REGISTRATION", cmd:"auth.register()", btn:"CREATE ACCOUNT", sub:"login" },
    forgot:   { title:"PASSWORD RECOVERY",   cmd:"auth.reset()",   btn:"SEND RESET LINK", sub:"login" },
  };
  const cfg = modeConfig[mode];

  // ════════════════════════════════════════════════════════════════
  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@300;400;500;600;700&family=Syne:wght@700;800&display=swap');
        *, *::before, *::after { box-sizing:border-box; margin:0; padding:0; }
        html, body, #root { width:100%; height:100%; overflow:hidden; background:#050505; }
        @keyframes fadeIn  { from{opacity:0;transform:translateY(8px)} to{opacity:1;transform:none} }
        @keyframes scanline { 0%{top:-10%} 100%{top:110%} }
        @keyframes glitch1 { 0%,100%{clip-path:inset(40% 0 55% 0)} 20%{clip-path:inset(10% 0 80% 0)} 60%{clip-path:inset(70% 0 5% 0)} }
        @keyframes blink   { 0%,100%{opacity:1} 50%{opacity:0} }
        @keyframes pulse   { 0%,100%{box-shadow:0 0 0 0 rgba(74,222,128,0.3)} 50%{box-shadow:0 0 0 8px rgba(74,222,128,0)} }
        input::placeholder { color:rgba(74,222,128,0.2); }
        input:-webkit-autofill { -webkit-box-shadow:0 0 0 100px #0a0a0a inset !important; -webkit-text-fill-color:#e0e0e0 !important; }
        .form-slide { animation: fadeIn 0.35s ease forwards; }
        .tab-btn:hover { background:rgba(74,222,128,0.07) !important; }
        .g-btn:hover   { background:rgba(255,255,255,0.06) !important; border-color:rgba(255,255,255,0.2) !important; }
        .sub-link:hover { color:#4ade80 !important; }
      `}</style>

      <div style={{ position:"fixed", inset:0, fontFamily:"'JetBrains Mono',monospace", background:"#050505", display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", overflow:"hidden" }}>

        {/* ── dot grid bg ── */}
        <div style={{ position:"absolute", inset:0, backgroundImage:"radial-gradient(rgba(74,222,128,0.06) 1px, transparent 1px)", backgroundSize:"22px 22px", pointerEvents:"none" }} />

        {/* ── scanline effect ── */}
        <div style={{ position:"absolute", inset:0, pointerEvents:"none", overflow:"hidden", zIndex:1 }}>
          <div style={{ position:"absolute", left:0, right:0, height:"3%", background:"linear-gradient(transparent,rgba(74,222,128,0.03),transparent)", animation:"scanline 8s linear infinite" }} />
        </div>

        {/* ── corner decorations ── */}
        {[["0","0"],["0","auto"],["auto","0"],["auto","auto"]].map(([t,b],i) => (
          <div key={i} style={{ position:"absolute", top:t==="0"?16:"auto", bottom:b==="auto"?"auto":16, left:i<2?16:"auto", right:i>=2?16:"auto", width:24, height:24, borderTop:t==="0"?"2px solid rgba(74,222,128,0.25)":"none", borderBottom:b!=="auto"?"2px solid rgba(74,222,128,0.25)":"none", borderLeft:i<2?"2px solid rgba(74,222,128,0.25)":"none", borderRight:i>=2?"2px solid rgba(74,222,128,0.25)":"none", pointerEvents:"none" }} />
        ))}

        {/* ── boot sequence ── */}
        {!showForm ? (
          <div style={{ zIndex:2, width:"min(520px,90vw)", padding:"0 8px" }}>
            {/* ASCII logo */}
            <pre style={{ color:"#4ade80", fontSize:"clamp(3px,1.1vw,8px)", lineHeight:1.2, marginBottom:20, opacity:0.85, textAlign:"center", overflow:"hidden" }}>
              {ASCII_LOGO}
            </pre>
            {logLines.map((line, i) => (
              <div key={i} style={{ color:line.includes("[OK]")?"rgba(74,222,128,0.8)":"rgba(74,222,128,0.45)", fontSize:11, lineHeight:1.8, animation:"fadeIn 0.2s ease" }}>
                {line}
              </div>
            ))}
            {bootDone && <div style={{ color:"rgba(74,222,128,0.4)", fontSize:11, marginTop:4 }}>_ <Cursor /></div>}
          </div>
        ) : (

          /* ── main auth terminal ── */
          <div className="form-slide" style={{ zIndex:2, width:"min(480px,92vw)" }}>

            {/* Terminal window chrome */}
            <div style={{ background:"rgba(10,10,10,0.96)", border:"1px solid rgba(74,222,128,0.18)", borderRadius:6, overflow:"hidden", boxShadow:"0 0 60px rgba(74,222,128,0.06), 0 24px 80px rgba(0,0,0,0.8)" }}>

              {/* Title bar */}
              <div style={{ padding:"8px 14px", background:"rgba(74,222,128,0.06)", borderBottom:"1px solid rgba(74,222,128,0.1)", display:"flex", alignItems:"center", justifyContent:"space-between" }}>
                <div style={{ display:"flex", gap:7, alignItems:"center" }}>
                  {["#f87171","#facc15","#4ade80"].map((c,i) => (
                    <div key={i} style={{ width:10, height:10, borderRadius:"50%", background:c, opacity:0.7 }} />
                  ))}
                </div>
                <span style={{ color:"rgba(74,222,128,0.45)", fontSize:9, letterSpacing:"0.2em" }}>
                  SOCRATICBOT — {cfg.title}
                </span>
                <span style={{ color:"rgba(74,222,128,0.25)", fontSize:9 }}>zsh</span>
              </div>

              {/* Terminal body */}
              <div style={{ padding:"20px 22px 22px" }}>

                {/* Prompt header */}
                <div style={{ marginBottom:16 }}>
                  <div style={{ color:"rgba(74,222,128,0.4)", fontSize:10, marginBottom:4 }}>
                    ┌─[socraticbot@tutor]─[~/auth]
                  </div>
                  <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                    <span style={{ color:"rgba(74,222,128,0.4)", fontSize:10 }}>└─$ </span>
                    <span style={{ color:"#4ade80", fontSize:11, fontWeight:600 }}>{cfg.cmd}</span>
                    <Cursor active={true} />
                  </div>
                </div>

                {/* Mode tabs */}
                <div style={{ display:"flex", gap:3, marginBottom:18, background:"rgba(255,255,255,0.02)", border:"1px solid rgba(74,222,128,0.1)", borderRadius:4, padding:3 }}>
                  {[
                    { key:"login",    label:"[ LOGIN ]" },
                    { key:"register", label:"[ REGISTER ]" },
                    { key:"forgot",   label:"[ RESET ]" },
                  ].map(({ key, label }) => (
                    <button key={key} className="tab-btn" onClick={() => switchMode(key)} style={{
                      flex:1, padding:"5px 4px", background: mode===key ? "rgba(74,222,128,0.1)" : "transparent",
                      border: mode===key ? "1px solid rgba(74,222,128,0.3)" : "1px solid transparent",
                      borderRadius:3, color: mode===key ? "#4ade80" : "rgba(74,222,128,0.3)",
                      fontSize:9, cursor:"pointer", fontFamily:"'JetBrains Mono',monospace",
                      fontWeight: mode===key ? 600 : 400, letterSpacing:"0.05em", transition:"all 0.15s",
                    }}>{label}</button>
                  ))}
                </div>

                {/* Status message */}
                {status && <StatusLine text={status.text} type={status.type} />}

                {/* Form fields */}
                <div className="form-slide" key={mode}>

                  {mode === "register" && (
                    <TermInput
                      prompt="~/username >"
                      value={username}
                      onChange={e => setUsername(e.target.value)}
                      placeholder="enter username"
                      autoFocus
                      error={errors.username}
                      onKeyDown={handleKey}
                    />
                  )}

                  <TermInput
                    prompt="~/email    >"
                    type="email"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    placeholder="user@example.com"
                    autoFocus={mode !== "register"}
                    error={errors.email}
                    onKeyDown={handleKey}
                  />

                  {mode !== "forgot" && (
                    <TermInput
                      prompt="~/password >"
                      type="password"
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      placeholder="••••••••"
                      error={errors.password}
                      onKeyDown={handleKey}
                    />
                  )}

                  {mode === "register" && (
                    <TermInput
                      prompt="~/confirm  >"
                      type="password"
                      value={confirm}
                      onChange={e => setConfirm(e.target.value)}
                      placeholder="confirm password"
                      error={errors.confirm}
                      onKeyDown={handleKey}
                    />
                  )}
                </div>

                {/* Submit button */}
                <button
                  onClick={handleSubmit}
                  disabled={loading}
                  style={{
                    width:"100%", marginTop:6, padding:"10px",
                    background: loading ? "rgba(74,222,128,0.08)" : "#4ade80",
                    border:"none", borderRadius:4,
                    color: loading ? "#4ade80" : "#050505",
                    fontSize:11, fontWeight:700, cursor: loading ? "not-allowed" : "pointer",
                    fontFamily:"'JetBrains Mono',monospace", letterSpacing:"0.12em",
                    transition:"all 0.2s", animation: !loading ? "pulse 2s infinite" : "none",
                  }}
                >
                  {loading ? "PROCESSING..." : `> ${cfg.btn}`}
                </button>

                {/* Divider */}
                {mode !== "forgot" && (
                  <>
                    <div style={{ display:"flex", alignItems:"center", gap:10, margin:"14px 0 12px" }}>
                      <div style={{ flex:1, height:1, background:"rgba(74,222,128,0.1)" }} />
                      <span style={{ color:"rgba(74,222,128,0.25)", fontSize:9, letterSpacing:"0.1em" }}>OR</span>
                      <div style={{ flex:1, height:1, background:"rgba(74,222,128,0.1)" }} />
                    </div>

                    {/* Google button */}
                    <button
                      className="g-btn"
                      onClick={handleGoogle}
                      disabled={loading}
                      style={{
                        width:"100%", padding:"9px 14px",
                        background:"transparent",
                        border:"1px solid rgba(255,255,255,0.1)", borderRadius:4,
                        color:"rgba(255,255,255,0.65)", fontSize:11,
                        cursor:"pointer", fontFamily:"'JetBrains Mono',monospace",
                        display:"flex", alignItems:"center", justifyContent:"center", gap:10,
                        transition:"all 0.2s",
                      }}
                    >
                      {/* Google G icon */}
                      <svg width="14" height="14" viewBox="0 0 24 24">
                        <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                        <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                        <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                        <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
                      </svg>
                      Continue with Google
                    </button>
                  </>
                )}

                {/* Bottom links */}
                <div style={{ marginTop:14, display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                  {mode === "login" && (
                    <>
                      <button className="sub-link" onClick={() => switchMode("forgot")} style={{ background:"none", border:"none", color:"rgba(74,222,128,0.35)", fontSize:9, cursor:"pointer", fontFamily:"'JetBrains Mono',monospace", transition:"color 0.15s" }}>
                        forgot password?
                      </button>
                      <button className="sub-link" onClick={() => switchMode("register")} style={{ background:"none", border:"none", color:"rgba(74,222,128,0.35)", fontSize:9, cursor:"pointer", fontFamily:"'JetBrains Mono',monospace", transition:"color 0.15s" }}>
                        no account? register →
                      </button>
                    </>
                  )}
                  {mode === "register" && (
                    <button className="sub-link" onClick={() => switchMode("login")} style={{ background:"none", border:"none", color:"rgba(74,222,128,0.35)", fontSize:9, cursor:"pointer", fontFamily:"'JetBrains Mono',monospace", transition:"color 0.15s" }}>
                      ← already have an account? login
                    </button>
                  )}
                  {mode === "forgot" && (
                    <button className="sub-link" onClick={() => switchMode("login")} style={{ background:"none", border:"none", color:"rgba(74,222,128,0.35)", fontSize:9, cursor:"pointer", fontFamily:"'JetBrains Mono',monospace", transition:"color 0.15s" }}>
                      ← back to login
                    </button>
                  )}
                </div>

                {/* Footer */}
                <div style={{ marginTop:16, paddingTop:10, borderTop:"1px solid rgba(74,222,128,0.06)", display:"flex", justifyContent:"space-between" }}>
                  <span style={{ color:"rgba(74,222,128,0.2)", fontSize:8, letterSpacing:"0.1em" }}>SOCRATICBOT v2.0</span>
                  <span style={{ color:"rgba(74,222,128,0.2)", fontSize:8, letterSpacing:"0.1em" }}>ADAPTIVE ITS</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
