"use strict";

const MENU_PER_LOCALE = new Map([["meduza", require("../../config/menu_meduza.json")]]);
const FUORI = "Non abbinate al menù", QUADRATURA = "Differenza di quadratura", EXTRA = "Supplementi";
const normalizza = n => String(n ?? "").replace(/½/g, " 1/2 ").normalize("NFD").replace(/\p{M}/gu, "")
  .toLowerCase().replace(/[’'`]/g, "").replace(/&/g, " e ").replace(/[^a-z0-9]+/g, " ").trim();
// Chiave del lessico di cassa: come normalizza, ma il segno iniziale resta («+ NORCIA» aggiunta ≠ «NORCIA» pizza).
const chiaveCassa = n => { const t = String(n ?? "").trim(); return (/^[+-]/.test(t) ? t[0] : "") + normalizza(t); };
const centesimi = euro => Math.round((Number(euro) || 0) * 100);
const collatore = new Intl.Collator("it", { numeric: true });
const chiaveDoc = (lotto, id) => lotto + "|" + id;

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
  return { fonte: menu.fonte, gruppi, indice, lessico: new Map() };
}
const CATALOGHI = new Map([...MENU_PER_LOCALE].map(([locale, menu]) => [locale, prepara(menu)]));
// Lessico delle voci di cassa non presenti nel listino, per locale (scripts/genera_lessico_cassa.js).
for (const [locale, file] of [["meduza", "../../config/lessico_cassa_meduza.json"]]) {
  let l; try { l = require(file); } catch { continue; }
  for (const [k, v] of Object.entries(l.voci || {})) CATALOGHI.get(locale).lessico.set(k, v.gruppo);
}

function aggregaMenu(locale, righe, anagrafica, incasso, documenti = [], manuali = new Map(), modificabile = false) {
  const cat = CATALOGHI.get(locale);
  if (!cat) return null;
  const vociVendute = new Map(), gruppiVenduti = new Map(), altreVoci = new Map(), abbinamenti = new Map();
  // Come nel Registro Meduza: coperti positivi per documento, anche sulle parti dei conti divisi.
  const copDocumenti = new Map(documenti.filter(s => s.cop > 0 && (locale === "meduza" || (s.parti || 1) === 1)).map(s => [chiaveDoc(s.lotto, s.id), s.cop]));
  function registra(mappa, k, importo, doc) {
    if (!mappa.has(k)) mappa.set(k, { inc: 0, coperti: null, docs: new Set() });
    const x = mappa.get(k);
    x.inc += importo;
    if (copDocumenti.has(doc) && !x.docs.has(doc)) {
      x.docs.add(doc);
      x.coperti = (x.coperti || 0) + copDocumenti.get(doc);
    }
  }
  const abbina = aid => {
    if (!abbinamenti.has(aid)) {
      const art = anagrafica.get(aid), n = normalizza(art?.d), breve = normalizza(art?.breve);
      const a = cat.indice.get(n), b = cat.indice.get(breve);
      // Due nomi riconosciuti ma discordanti non si sovrascrivono. Le omonimie nello stesso
      // gruppo danno il fatturato di categoria, senza attribuirlo a un formato arbitrario.
      const candidati = a && b ? a.filter(x => b.some(y => y.id === x.id)) : a || b || [];
      const gruppo = candidati[0]?.gruppo;
      const scelto = manuali.get(chiaveCassa(art?.d)) || manuali.get(chiaveCassa(art?.breve));
      let esito = scelto && cat.gruppi.has(scelto) ? { gruppo: scelto, id: null, manuale: true } : gruppo && candidati.every(x => x.gruppo === gruppo)
        ? { gruppo, id: candidati.length === 1 ? candidati[0].id : null } : null;
      // Solo se il listino non conosce affatto la voce: lessico a corrispondenza esatta (D-347). Mai su nomi discordanti.
      if (!esito && !candidati.length && !(a && b)) {
        const l = cat.lessico.get(chiaveCassa(art?.d)) || cat.lessico.get(chiaveCassa(art?.breve));
        if (l && cat.gruppi.has(l)) esito = { gruppo: l, id: null };
      }
      abbinamenti.set(aid, esito);
    }
    return abbinamenti.get(aid);
  };
  // La scelta fatta a mano sulla riga stessa vince sul piatto a cui e' collegata (D-348): +X spostata in una categoria resta li'.
  const propria = aid => {
    const art = anagrafica.get(aid), g = manuali.get(chiaveCassa(art?.d)) || manuali.get(chiaveCassa(art?.breve));
    return g && cat.gruppi.has(g) ? { gruppo: g, id: null, manuale: true } : null;
  };
  let battuto = 0;
  for (const { lotto, tid, aid, padre, variante, inc } of righe) {
    const importo = centesimi(inc);
    battuto += importo;
    // Le aggiunte collegate seguono la portata. Se il padre non è riconosciuto, le sue varianti non lo riclassificano.
    const own = propria(aid);
    const m = own || (padre != null ? abbina(padre) : abbina(aid));
    const riconosciuta = m && (own || !variante || padre != null || m.gruppo === EXTRA);
    const gruppo = riconosciuta ? m.gruppo : FUORI;
    const doc = chiaveDoc(lotto, tid);
    registra(gruppiVenduti, gruppo, importo, doc);
    if (riconosciuta && m.id != null) registra(vociVendute, m.id, importo, doc);
    else {
      if (!altreVoci.has(gruppo)) altreVoci.set(gruppo, new Map());
      const articolo = own || !riconosciuta ? aid : padre ?? aid;
      const nome = anagrafica.get(articolo)?.d || "Articolo n. " + (articolo ?? "sconosciuto");
      registra(altreVoci.get(gruppo), nome, importo, doc);
    }
  }

  const metriche = (x, vuoto = null) => x ? { inc: x.inc / 100, coperti: x.coperti } : { inc: vuoto, coperti: vuoto };
  function altre(nome) {
    return [...(altreVoci.get(nome) || [])].sort((a, b) => Math.abs(b[1].inc) - Math.abs(a[1].inc) || collatore.compare(a[0], b[0]))
      .map(([n, x]) => ({ nome: n, ...(nome === FUORI ? {} : { dettaglio: "Voce di cassa: formato non identificato" }), spostabile: true, ...(manuali.has(chiaveCassa(n)) ? { manuale: true } : {}), ...metriche(x) }));
  }
  const gruppi = [...cat.gruppi].map(([nome, voci]) => ({ nome, inc: (gruppiVenduti.get(nome)?.inc || 0) / 100,
    coperti: gruppiVenduti.has(nome) ? gruppiVenduti.get(nome).coperti : copDocumenti.size ? 0 : null,
    voci: [...voci.map(({ id, ...voce }) => ({ ...voce, ...metriche(vociVendute.get(id)) })), ...altre(nome)] }));
  if (gruppiVenduti.has(FUORI)) gruppi.push({ nome: FUORI, ...metriche(gruppiVenduti.get(FUORI)), voci: altre(FUORI) });
  const diff = centesimi(incasso) - battuto;
  if (diff) gruppi.push({ nome: QUADRATURA, inc: diff / 100, coperti: null });
  const scelta = [...cat.gruppi.keys()].filter(g => g !== "Coperto");
  return { fonte: cat.fonte, gruppi, ...(modificabile ? { modificabile: true, scelta } : {}) };
}

async function leggiMenu(pz, tenant, documenti, anagrafica, incasso, manuali, modificabile) {
  // Stesse testate della dashboard, inclusi i lotti dopo mezzanotte. Il join usa la coppia esatta,
  // non il prodotto cartesiano delle liste di lotti e id. Le somme restano per documento/articolo/padre
  // per poter contare i coperti una sola volta per categoria. Nessuna riga grezza viene inviata al browser.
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
     SELECT r.lotto, r.tid, r.aid, pa.aid AS padre, r.o IS NOT NULL AS variante,
            sum(coalesce(CASE WHEN r.p ~ '^[+-]?[0-9]+([.][0-9]+)?$' THEN r.p::numeric END, 0)
              + coalesce(CASE WHEN r.d ~ '^[+-]?[0-9]+([.][0-9]+)?$' THEN r.d::numeric END, 0)) AS inc
       FROM righe r LEFT JOIN padri pa ON pa.lotto = r.lotto AND pa.tid = r.tid AND pa.h = r.o
      GROUP BY r.lotto, r.tid, r.aid, pa.aid, (r.o IS NOT NULL)`, [tenant, documenti.map(s => s.lotto), documenti.map(s => String(s.id)), [...new Set(documenti.map(s => s.lotto))]])).rows : [];
  return aggregaMenu(tenant, righe, anagrafica, incasso, documenti, manuali, modificabile);
}

module.exports = { normalizza, chiaveCassa, gruppiScelta: locale => [...(CATALOGHI.get(locale)?.gruppi.keys() || [])].filter(g => g !== "Coperto"), haMenu: locale => CATALOGHI.has(locale), aggregaMenu, leggiMenu };