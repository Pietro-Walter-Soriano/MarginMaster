const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const auth = require("../api/_lib/auth.js");
const gate = require("../api/gate.js");

const previewPath = path.join(process.cwd(), "private", "preview.html");
assert.ok(fs.existsSync(previewPath), "private/preview.html non generato");
const previewHtml = fs.readFileSync(previewPath, "utf8");
assert.ok(previewHtml.includes("DATI SINTETICI DIMOSTRATIVI"), "fixture senza avviso dati sintetici");
assert.ok(previewHtml.includes("window.MEDUZA_DESIGN_PREVIEW = true"), "manca il blocco offline delle API");
assert.ok(previewHtml.includes("API disattivate nell'anteprima di design."), "le scritture demo non sono bloccate");
assert.ok(!/\"fonte\"\s*:\s*\"aruba\"|fonte_dati\s*[:=]\s*[\"']reale/i.test(previewHtml), "fixture marcata come dati reali");

const keys = ["VERCEL_ENV", "MEDUZA_USER", "MEDUZA_PASS_HASH", "MEDUZA_COOKIE_SECRET"];
const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));

function response() {
  return {
    statusCode: 0,
    headers: {},
    body: "",
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    end(body = "") { this.body = String(body); },
  };
}

(async () => {
  try {
    process.env.VERCEL_ENV = "preview";
    delete process.env.MEDUZA_USER;
    delete process.env.MEDUZA_PASS_HASH;
    delete process.env.MEDUZA_COOKIE_SECRET;

    const get = response();
    await gate({ method: "GET", url: "/", headers: {} }, get);
    assert.equal(get.statusCode, 200, "Preview deve funzionare senza credenziali");
    assert.ok(get.body.includes("id=\"mdz-preview-banner\""), "manca il banner di anteprima");
    assert.ok(get.body.includes("DATI SINTETICI DIMOSTRATIVI"), "Preview non serve la fixture sintetica");
    assert.equal(get.headers["set-cookie"], undefined, "Preview non deve creare una sessione");

    const head = response();
    await gate({ method: "HEAD", url: "/", headers: {} }, head);
    assert.equal(head.statusCode, 200, "HEAD Preview deve rispondere 200");
    assert.equal(head.body, "", "HEAD Preview non deve avere body");

    const logout = response();
    await gate({ method: "GET", url: "/logout", headers: {} }, logout);
    assert.equal(logout.statusCode, 302, "Esci deve tornare alla preview senza creare una sessione");
    assert.equal(logout.headers.location, "/", "Esci deve riportare alla preview");

    const post = response();
    await gate({ method: "POST", url: "/", headers: {} }, post);
    assert.equal(post.statusCode, 405, "Preview non deve accettare login o scritture");

    const api = await auth.accesso({ headers: {} }, { errore: null }, "contabili");
    assert.equal(api.codice, 503, "le API devono restare disattivate in Preview");

    process.env.VERCEL_ENV = "production";
    const production = response();
    await gate({ method: "GET", url: "/", headers: {} }, production);
    assert.equal(production.statusCode, 503, "Production deve mantenere il gate credenziali");
    assert.ok(production.body.includes("Demo non configurata"), "il gate Production non e' rimasto attivo");

    console.log(`PREVIEW OK — HTML sintetico ${Math.round(Buffer.byteLength(previewHtml) / 1024)} KB, senza login e senza API; Production resta protetta`);
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
})().catch(error => {
  console.error("PREVIEW FAIL — " + error.message);
  process.exitCode = 1;
});
