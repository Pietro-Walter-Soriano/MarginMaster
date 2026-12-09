"use strict";

const MENU_PER_LOCALE = new Map([["meduza", require("../../config/menu_meduza.json")]]);
const FUORI = "Non abbinate al menù", QUADRATURA = "Differenza di quadratura", EXTRA = "Supplementi";
const normalizza = n => String(n ?? "").replace(/½/g, " 1/2 ").normalize("NFD").replace(/\p{M}/gu, "")
  .toLowerCase().replace(/[’'`]/g, "").replace(/&/g, " e ").replace(/[^a-z0-9]+/g, " ").trim();
const centesimi = euro => Math.round((Number(euro) || 0) * 100);
const collatore = new Intl.Collator("it", { numeric: true });

function prepara(menu) {
  const gruppi = new Map(), indice = new Map();
  const registra = (gruppo, voce, aliases) => {
    if (!gruppi.has(gruppo)) gruppi.set(gruppo, []);
    gruppi.get(gruppo).push(voce);
    for (const n of new Set(aliases.map(normalizza))) {
      if (!n) continue;
      if (!indice.has(n)) indice.set(n, []);
      indice.get(n).push({ gruppo, id: voce.id });
    }
  };
  for (const { nome: sezione, gruppo, voci } of menu.sezioni) {
    for (const [id, nome, prezzi, dettaglio] of voci) {
      const aliases = [nome];
      for (const [, formato] of prezzi) {
        if (!formato || formato === "/etto") continue;
        aliases.push(nome + " " + formato);
        // «½ tagliere» anteposto a «Tagliere Iberico» non ripete la parola tagliere.
        const [quantita, tipo] = formato.split(" ");
        aliases.push((tipo && normalizza(nome).startsWith(normalizza(tipo) + " ") ? quantita : formato) + " " + nome);
      }
      if (gruppo === "Pizze") aliases.push("pizza " + nome);
      registra(gruppo, { id, nome, sezione, prezzi, ...(dettaglio ? { dettaglio } : {}) }, aliases);
    }
  }
  for (const [nome, prezzo] of menu.supplementi) {
    const gruppo = nome === "Coperto" ? nome : EXTRA;
    registra(gruppo, { id: nome, nome, sezione: gruppo, prezzi: [[prezzo]] }, nome === "Coperto" ? [nome, "Coperti"] : [nome]);
  }
  return { fonte: menu.fonte, gruppi, indice };
}
const CATALOGHI = new Map([...MENU_PER_LOCALE].map(([locale, menu]) => [locale, prepara(menu)]));

function aggregaMenu(locale, righe, anagrafica, incasso) {
  const cat = CATALOGHI.get(locale);
  if (!cat) return null;
  const importi = new Map(), incGruppi = new Map(), fuori = new Map(), abbinamenti = new Map();
  const aggiungi = (m, k, importo) => m.set(k, (m.get(k) || 0) + importo);
  const abbina = aid => {
    if (!abbinamenti.has(aid)) {
      const art = anagrafica.get(aid), n = normalizza(art?.d), breve = normalizza(art?.breve);
      const a = cat.indice.get(n), b = cat.indice.get(breve);
      // Due nomi riconosciuti ma discordanti non si sovrascrivono. Le omonimie nello stesso
      // gruppo danno il fatturato di categoria, senza attribuirlo a un formato arbitrario.
      const candidati = a && b ? a.filter(x => b.some(y => y.id === x.id)) : a || b || [];
      const gruppo = candidati[0]?.gruppo;
      abbinamenti.set(aid, gruppo && candidati.every(x => x.gruppo === gruppo)
        ? { gruppo, id: candidati.length === 1 ? candidati[0].id : null } : null);
    }
    return abbinamenti.get(aid);
  };
  let battuto = 0;
  for (const { aid, padre, variante, inc } of righe) {
    const importo = centesimi(inc);
    battuto += importo;
    // Le aggiunte collegate seguono la portata. Se il padre non è riconosciuto, le sue varianti non lo riclassificano.
    const m = padre != null ? abbina(padre) : abbina(aid);
    if (m && (!variante || padre != null || m.gruppo === EXTRA)) {
      if (m.id != null) aggiungi(importi, m.id, importo);
      aggiungi(incGruppi, m.gruppo, importo);
    }
    else aggiungi(fuori, anagrafica.get(aid)?.d || "Articolo n. " + (aid ?? "sconosciuto"), importo);
  }

  const gruppi = [...cat.gruppi].map(([nome, voci]) => ({ nome, inc: (incGruppi.get(nome) || 0) / 100,
    voci: voci.map(({ id, ...voce }) => ({ ...voce, inc: importi.has(id) ? importi.get(id) / 100 : null })) }));
  if (fuori.size) {
    const voci = [...fuori].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]) || collatore.compare(a[0], b[0]));
    gruppi.push({ nome: FUORI, inc: voci.reduce((s, v) => s + v[1], 0) / 100,
      voci: voci.map(([nome, inc]) => ({ nome, inc: inc / 100 })) });
  }
  const diff = centesimi(incasso) - battuto;
  if (diff) gruppi.push({ nome: QUADRATURA, inc: diff / 100 });
  return { fonte: cat.fonte, gruppi };
}

async function leggiMenu(pz, tenant, documenti, anagrafica, incasso) {
  // Stesse testate della dashboard, inclusi i lotti dopo mezzanotte. Il join usa la coppia esatta,
  // non il prodotto cartesiano delle liste di lotti e id. Dal DB tornano solo somme per articolo/padre.
  const righe = documenti.length ? (await pz.query(
    `WITH selezione AS (
       SELECT DISTINCT lotto, tid FROM unnest($2::text[], $3::text[]) AS s(lotto, tid)
     ), righe AS MATERIALIZED (
       SELECT z.lotto, s.tid, z.dati->>'article_id' AS aid, nullif(z.dati->>'hash_code', '') AS h,
              nullif(nullif(z.dati->>'owner_hash_code', ''), '0') AS o, z.dati->>'price' AS p, z.dati->>'discount' AS d
         FROM zmenu_dato z JOIN selezione s ON s.lotto = z.lotto AND s.tid = z.dati->>'transaction_id'
        WHERE z.tenant_id = $1 AND z.tabella = 'trans_articles' AND z.lotto = ANY($4::text[])
     ), padri AS (
       SELECT lotto, tid, h, min(aid) AS aid FROM righe WHERE h IS NOT NULL AND o IS NULL
        GROUP BY lotto, tid, h HAVING count(*) = 1
     )
     SELECT r.aid, pa.aid AS padre, r.o IS NOT NULL AS variante,
            sum(coalesce(CASE WHEN r.p ~ '^[+-]?[0-9]+([.][0-9]+)?$' THEN r.p::numeric END, 0)
              + coalesce(CASE WHEN r.d ~ '^[+-]?[0-9]+([.][0-9]+)?$' THEN r.d::numeric END, 0)) AS inc
       FROM righe r LEFT JOIN padri pa ON pa.lotto = r.lotto AND pa.tid = r.tid AND pa.h = r.o
      GROUP BY r.aid, pa.aid, (r.o IS NOT NULL)`, [tenant, documenti.map(s => s.lotto), documenti.map(s => String(s.id)), [...new Set(documenti.map(s => s.lotto))]])).rows : [];
  return aggregaMenu(tenant, righe, anagrafica, incasso);
}

module.exports = { haMenu: locale => CATALOGHI.has(locale), aggregaMenu, leggiMenu };