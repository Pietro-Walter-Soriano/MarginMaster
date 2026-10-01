#!/usr/bin/env bash
# MEDUZA · collega il Postgres gestito al progetto Vercel, DOPO che i termini del
# provider sono stati accettati nel browser (passo umano, una volta sola).
#
# Perche' uno script e non i comandi a mano: la parte che si sbaglia non e' creare il
# database, e' collegarlo al progetto e propagare DATABASE_URL nell'ambiente giusto.
# Un database creato e non collegato non da' errore: da' un sito che risponde 503.
set -euo pipefail
cd "$(dirname "$0")/.."
V=node_modules/.bin/vercel
PROV="${1:-neon}"     # neon | supabase | prisma/prisma-postgres
NOME="${2:-meduza-pg}"

echo "→ provider: $PROV · risorsa: $NOME"
# NB: `integration add` non ha --yes (CLI 59.x). I flag giusti sono -n/--name,
# -e/--environment, --no-claim. Il nome va passato qui: se lo genera Vercel,
# `integration-resource connect` sotto non sa piu' cosa collegare.
$V integration add "$PROV" -n "$NOME" -e production -e preview -e development --no-claim || {
  echo
  echo "✗ Se dice 'Waiting for terms acceptance': i termini non sono ancora accettati."
  echo "  Apri l'URL che ha stampato, accetta, e rilancia questo script."
  exit 1
}

echo "→ risorse sul team:"
$V integration-resource list || true

echo
echo "→ collego la risorsa al progetto gestionale-meduza"
$V integration-resource connect "$NOME" --yes || true

echo
echo "→ variabili d'ambiente in produzione (deve comparire DATABASE_URL o POSTGRES_URL):"
$V env ls production

cat <<'FINE'

Se DATABASE_URL c'e', il resto e' in tre comandi:
  node scripts/sync.js --url="$(node_modules/.bin/vercel env pull /dev/stdout --environment=production | grep -m1 DATABASE_URL | cut -d= -f2- | tr -d '"')"
  node scripts/web_guscio.js
  node_modules/.bin/vercel deploy --prod --yes

Il primo carica 8.000 fatture nel database gestito (~3 minuti, la maggior parte e' latenza
di rete verso il provider: in locale sono 200 s con 59.314 righe).
FINE
