const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.join(__dirname, "..");
const previewPath = path.join(root, "private", "preview.html");
const logoPath = path.join(root, "static", "logo-tuka.png");
const pythonCommands = process.platform === "win32"
  ? [{ command: "py", prefix: ["-3"] }, { command: "python", prefix: [] }, { command: "python3", prefix: [] }]
  : [{ command: "python3", prefix: [] }, { command: "python", prefix: [] }];

let generated = false;
for (const { command, prefix } of pythonCommands) {
  const result = spawnSync(command, [...prefix, "scripts/seed.py", "--preview"], {
    cwd: root,
    stdio: "inherit",
  });
  if (result.error?.code === "ENOENT") continue;
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
  generated = true;
  break;
}

if (!generated) {
  console.error("Python 3 non trovato: impossibile generare la fixture sintetica.");
  process.exit(1);
}

const check = spawnSync(process.execPath, ["scripts/check_preview.js"], {
  cwd: root,
  env: { ...process.env, VERCEL_ENV: "preview" },
  stdio: "inherit",
});
if (check.error) {
  console.error(check.error.message);
  process.exit(1);
}
if (check.status !== 0) process.exit(check.status ?? 1);

const previewHtml = fs.readFileSync(previewPath, "utf8");
const banner = `<aside id="mdz-preview-banner" role="note" aria-label="Anteprima di design" style="display:flex;align-items:center;gap:8px;padding:7px 14px;background:#111922;color:#e6edf3;border-bottom:1px solid #344252;font:12px/1.4 -apple-system,system-ui,sans-serif"><strong>Anteprima di design</strong><span>· Sessione temporanea, nessuna modifica viene salvata.</span></aside>`;
const headers = {
  "Cache-Control": "no-store, private",
  "Content-Security-Policy": "default-src 'self' 'unsafe-inline' data:; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
};

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url || "/", "http://localhost").pathname;
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { ...headers, Allow: "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" });
    return res.end("metodo non consentito nell'anteprima di design");
  }
  if (pathname === "/logout") {
    res.writeHead(302, { ...headers, Location: "/" });
    return res.end();
  }
  if (pathname === "/" || pathname === "/index.html") {
    res.writeHead(200, { ...headers, "Content-Type": "text/html; charset=utf-8" });
    return res.end(req.method === "HEAD" ? undefined : previewHtml.replace("<body>", () => "<body>" + banner));
  }
  if (pathname === "/logo-tuka.png" && fs.existsSync(logoPath)) {
    res.writeHead(200, { ...headers, "Content-Type": "image/png" });
    return res.end(req.method === "HEAD" ? undefined : fs.readFileSync(logoPath));
  }
  if (pathname.startsWith("/api/")) {
    res.writeHead(503, { ...headers, "Content-Type": "application/json; charset=utf-8" });
    return res.end(req.method === "HEAD" ? undefined : JSON.stringify({ errore: "API disattivate nell'anteprima di design." }));
  }
  res.writeHead(404, { ...headers, "Content-Type": "text/plain; charset=utf-8" });
  res.end("non trovato");
});

server.on("error", error => {
  console.error("Preview server non avviato: " + error.message);
  process.exitCode = 1;
});
server.listen(3000, "0.0.0.0", () => {
  console.log("Anteprima design pronta su http://localhost:3000 — dati sintetici, API disattivate");
});
