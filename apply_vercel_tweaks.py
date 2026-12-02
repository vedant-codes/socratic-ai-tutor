"""
Run from the repo root:   python apply_vercel_tweaks.py
Makes 3 small edits to frontend/src/SocraticTutor.jsx (ngrok header) and creates
frontend/vercel.json. Safe to run twice; keeps your file's line endings.
"""
import pathlib, re, sys

jsx = pathlib.Path("frontend/src/SocraticTutor.jsx")
if not jsx.exists():
    sys.exit("Run this from the repo root (the folder that contains 'frontend').")

raw = jsx.read_bytes().decode("utf-8")
crlf = "\r\n" in raw
s = raw.replace("\r\n", "\n")

if "JSON_HEADERS" in s:
    print("SocraticTutor.jsx: already updated, skipping")
else:
    if "REQUEST_TIMEOUT_MS" not in s or "readError" not in s:
        sys.exit("This SocraticTutor.jsx does not have the earlier fixes (readError / REQUEST_TIMEOUT_MS).\n"
                 "Copy frontend/src/SocraticTutor.jsx from socratic-ai-tutor-fixed-v2.zip first, then re-run this script.")
    s, n1 = re.subn(r'(const REQUEST_TIMEOUT_MS = [^\n]*\n)',
        r'\1// ngrok free tier shows an HTML warning page to browsers unless this header is sent.\n'
        r'// Harmless for any other host.\n'
        r'const JSON_HEADERS = { "Content-Type": "application/json", "ngrok-skip-browser-warning": "1" };\n', s, count=1)
    s, n2 = re.subn(r'headers: \{ "Content-Type": "application/json" \},', 'headers: JSON_HEADERS,', s)
    s, n3 = re.subn(r'fetch\(`\$\{BACKEND_URL\}/health`, \{ signal: AbortSignal\.timeout\(5000\) \}\)',
        'fetch(`${BACKEND_URL}/health`, { headers: { "ngrok-skip-browser-warning": "1" }, signal: AbortSignal.timeout(8000) })', s)
    print(f"edits applied: constant={n1}, fetch headers={n2} (expect 3), health={n3}")
    if n1 != 1 or n2 < 1 or n3 != 1:
        sys.exit("Some edits did not match; no file was changed. Send me the output above.")
    jsx.write_bytes((s.replace("\n", "\r\n") if crlf else s).encode("utf-8"))
    print("SocraticTutor.jsx updated")

vj = pathlib.Path("frontend/vercel.json")
if vj.exists():
    print("vercel.json already exists, skipping")
else:
    vj.write_text('{\n  "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }]\n}\n', encoding="utf-8")
    print("created frontend/vercel.json")
