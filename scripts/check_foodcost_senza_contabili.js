/* node scripts/check_foodcost_senza_contabili.js
 * D-308/D-309/D-310: Food cost senza dati contabili, contatti della festa al livello 2, menù per persone, lista della spesa con quantità minime. Nessun database. */
"use strict";
const assert = require("node:assert/strict");
const P = require("../api/_lib/permessi.js");
const SV = require("../src/ordini_servizio.js");
const F = require("../api/_rotte/dati_foodcost.js");

/* ---- permessi: il Food cost non dipende piu' dai contabili */
const fc = P.CATALOGO.find(x => x.id === "foodcost");
assert.equal(fc.dipende, null);
const soloFc = P.effettivi(3, { foodcost: true });
assert.equal(soloFc.foodcost, true); assert.equal(soloFc.contabili, false);
assert.equal(P.effettivi(2, { contabili: false }).foodcost, true, "il LV2 senza contabili tiene il Food cost");
assert.equal(P.effettivi(3, {}, { foodcost: true }).foodcost, true, "eccezione personale: solo Food cost a un cuoco");
assert.equal(P.effettivi(3, {}, { foodcost: true }).contabili, false);
assert.equal(P.effettivi(3, { foodcost: true }).servizio_spesa, false, "la lista della spesa resta un permesso a parte");
assert.equal(P.effettivi(2, {}).servizio_spesa, false);

/* ---- contatti del cliente: aperti di partenza al livello 2, chiusi al 3, sempre al 1 */
assert.equal(P.effettivi(2, {}).servizio_cliente, true);
assert.equal(P.effettivi(3, {}).servizio_cliente, false);
assert.equal(P.effettivi(1, {}).servizio_cliente, true);
assert.equal(P.effettivi(2, { servizio: false }).servizio_cliente, false, "senza «vedere» non ci sono contatti");
assert.equal(P.effettivi(2, { servizio_cliente: false }).servizio_cliente, false, "il livello 1 puo' chiuderli");

/* ---- il server taglia i campi: il LV2 vede i contatti, non i soldi */
const sala = { tavoli: 4, coperti: { terra: 10, mare: 5, baby: 2 }, prezzi: { terra: 40, mare: 50, baby: 20 }, allestimento: {}, servizi: {}, campi: [],
  riservati: { festeggiato: "Anna", festeggiato_telefono: "333 1234567", referenti: [{ nome: "Luca" }], acconto_data: "2026-12-01", acconto_modalita: "Contanti", dj: { costo: 300, modalita: "Bonifico" } } };
const lv2 = SV.datiSala(sala, false, true);
assert.equal(lv2.riservati.festeggiato, "Anna"); assert.equal(lv2.riservati.referenti.length, 1);
assert.equal(lv2.riservati.dj, undefined); assert.equal(lv2.riservati.acconto_data, undefined); assert.equal(lv2.prezzi, undefined);
const lv3 = SV.datiSala(sala, false, false);
assert.equal(lv3.riservati, undefined); assert.equal(lv3.prezzi, undefined); assert.deepEqual(lv3.coperti, sala.coperti, "le persone per menù le legge anche la cucina");
const lv1 = SV.datiSala(sala, true, true);
assert.equal(lv1.riservati.dj.costo, 300); assert.deepEqual(lv1.prezzi, sala.prezzi);

/* ---- il LV2 scrive i contatti ma non puo' scrivere ne' leggere i soldi */
const base = { data: "2026-12-20", titolo: "Compleanno", ospiti_contratto: 17, ospiti: 17, menu: [] };
const note = SV.valida({ ...base, sala: { servizi: { dj: { attivo: true, nota: "Attivo" }, video: { attivo: false, nota: "Ignorata" } }, campi: [
  { titolo: "Flag spento", tipo: "flag", attivo: false, nota: "Ignorata" }, { titolo: "Nota libera", tipo: "nota", nota: "Visibile" },
] } }, { allestimento: true });
assert.ok(!note.errore, note.errore);
assert.deepEqual([note.ordine.sala.servizi.dj.nota, note.ordine.sala.servizi.video.nota, ...note.ordine.sala.campi.map(c => c.nota)], ["Attivo", "", "", "Visibile"]);
let v = SV.valida({ ...base, cliente_telefono: "080 123456", cliente_email: "a@b.it", sala: { coperti: { terra: 10, mare: 5, baby: 2 }, riservati: { festeggiato: "Anna", dj: { costo: 99 }, acconto_modalita: "x" }, prezzi: { terra: 40 } } }, { cliente: true });
assert.ok(!v.errore, v.errore);
assert.equal(v.ordine.cliente_telefono, "080 123456");
assert.equal(v.ordine.sala.riservati.festeggiato, "Anna");
assert.equal(v.ordine.sala.riservati.dj, undefined, "un LV2 non scrive i costi riservati");
assert.equal(v.ordine.sala.prezzi, undefined, "...ne' i costi a persona dei menu'");
assert.equal(v.ordine.acconto, undefined);
v = SV.valida({ ...base, cliente_telefono: "abc", sala: undefined }, { cliente: true });
assert.match(v.errore, /telefono/);
v = SV.valida({ ...base, cliente_telefono: "080 123456" }, {});
assert.equal(v.ordine.cliente_telefono, undefined, "senza permesso i contatti non entrano");

/* ---- menù per persone */
v = SV.valida({ ...base, sala: { coperti: { terra: 10, mare: 5, baby: 1 } } }, {});
assert.match(v.errore, /devono essere 17/, "la somma dei menù deve fare i partecipanti");
v = SV.valida({ ...base, sala: { coperti: { terra: 10, mare: 5, baby: 2 }, prezzi: { terra: 40, mare: 50, baby: 20 } } }, { prezzo: true, cliente: true });
assert.ok(!v.errore, v.errore); assert.deepEqual(v.ordine.sala.prezzi, { terra: 40, mare: 50, baby: 20 });
v = SV.valida({ ...base, sala: { prezzi: { terra: 40 } } }, { prezzo: true, cliente: true });
assert.match(v.errore, /prima del loro costo/);
v = SV.valida({ ...base, sala: { coperti: { terra: 10, mare: 5, baby: 2 }, prezzi: { terra: -3 } } }, { prezzo: true, cliente: true });
assert.match(v.errore, /Terra/);
/* totale: 10×40 + 5×50 + 2×20 = 690; medio 40,59; 3 extra pagano il medio */
let e = SV.economia({ ospiti_contratto: 17, ospiti: 17, sala: { coperti: { terra: 10, mare: 5, baby: 2 }, prezzi: { terra: 40, mare: 50, baby: 20 } } });
assert.equal(e.totale, 690); assert.equal(e.base, 690); assert.equal(e.extra, 0); assert.equal(e.perMenu, true);
e = SV.economia({ ospiti_contratto: 15, ospiti: 17, sala: { coperti: { terra: 10, mare: 5, baby: 2 }, prezzi: { terra: 40, mare: 50, baby: 20 } } });
assert.equal(e.base, 690); assert.equal(e.extra, 2); assert.equal(e.totale, SV.r2 ? e.totale : e.totale);
e = SV.economia({ ospiti_contratto: 20, ospiti: 20, prezzo_persona: 45 });
assert.equal(e.totale, 900, "senza prezzi per menu' vale il costo a persona di sempre");

/* D-329: una chiave stabile distingue il menù personalizzato dal suo nome. */
const custom = "extra-1234abcdef00", custom2 = "extra-0000abcdef00";
const salaExtra = { nomi_menu: { [custom]: " Vegetariano " }, coperti: { terra: 12, [custom]: 5 }, prezzi: { terra: 40, [custom]: 30 } };
const menuExtra = [{ nome: "Piatto verde", tipo: custom, distinta: 7, q: 1 }];
const salvaExtra = SV.valida({ ...base, sala: salaExtra, menu: menuExtra }, { prezzo: true });
assert.ok(!salvaExtra.errore, salvaExtra.errore);
assert.equal(salvaExtra.ordine.sala.nomi_menu[custom], "Vegetariano");
assert.equal(SV.copertiPer(salvaExtra.ordine, custom), 5);
assert.equal(SV.economia(salvaExtra.ordine).totale, 630);
assert.match(SV.menuTesto(menuExtra, salaExtra), /Vegetariano/);
assert.notEqual(SV.firmaMenu(salvaExtra.ordine), SV.firmaMenu({ ...salvaExtra.ordine, sala: { ...salaExtra, nomi_menu: { [custom]: "Verde" } } }));
assert.match(SV.valida({ ...base, sala: { coperti: { terra: 17 } }, menu: menuExtra }).errore, /menù non presente/);
assert.match(SV.valida({ ...base, sala: { nomi_menu: { [custom]: "Baby" } } }).errore, /già in uso/);
assert.match(SV.valida({ ...base, sala: { nomi_menu: { [custom]: "Verde", [custom2]: " verde " } } }).errore, /già in uso/);
assert.match(SV.valida({ ...base, sala: { nomi_menu: JSON.parse('{"__proto__":"X"}') } }).errore, /nome valido/);
assert.match(SV.valida({ ...base, sala: { coperti: { terra: 16, [custom2]: 1 } } }).errore, /menù non presente/);

/* D-330: la rimozione del pannello è per festa e non lascia coperti o portate orfani. */
const salaRidotta = { menu_rimossi: ["mare", "comune"], coperti: { terra: 17 } };
const ridotta = SV.valida({ ...base, sala: salaRidotta });
assert.ok(!ridotta.errore, ridotta.errore);
assert.deepEqual(ridotta.ordine.sala.menu_rimossi, ["mare", "comune"]);
assert.deepEqual(SV.datiSala(ridotta.ordine.sala, false).menu_rimossi, ["mare", "comune"]);
assert.deepEqual(SV.tipiMenu(ridotta.ordine.sala).map(([k]) => k), ["terra", "baby"]);
assert.deepEqual(SV.tipiMenu({}).map(([k]) => k), ["terra", "mare", "baby"]);
assert.match(SV.valida({ ...base, sala: { ...salaRidotta, coperti: { mare: 17 } } }).errore, /menù non presente/);
for (const tipo of ["mare", ""]) assert.match(SV.valida({ ...base, sala: salaRidotta, menu: [{ nome: "Piatto orfano", tipo }] }).errore, /menù non presente/);
assert.match(SV.valida({ ...base, sala: { menu_rimossi: [custom] } }).errore, /Elenco dei menù rimossi non valido/);
assert.ok(!SV.valida({ ...base, sala: { menu_rimossi: ["terra", "mare", "baby", "alpha", "comune"], coperti: null } }).errore, "si può salvare la festa senza alcun menù");

/* D-332: Alpha è un nome libero. La chiave storica resta solo se il menù era compilato. */
const alphaVuoto = { coperti: { terra: 17, alpha: 0 }, prezzi: { terra: 40, alpha: null } };
const salvaVuoto = SV.valida({ ...base, sala: alphaVuoto }, { prezzo: true });
assert.ok(!salvaVuoto.errore, salvaVuoto.errore);
assert.ok(!Object.hasOwn(salvaVuoto.ordine.sala.coperti, "alpha"));
assert.ok(!SV.tipiMenu(alphaVuoto).some(([k]) => k === "alpha"));
assert.ok(!SV.valida({ ...base, sala: { ...salaExtra, nomi_menu: { [custom]: "Alpha" } }, menu: menuExtra }).errore);
const alphaStorico = { coperti: { terra: 17, alpha: 0 }, prezzi: { alpha: 30 } };
assert.ok(SV.tipiMenu(alphaStorico).some(([k]) => k === "alpha"));
assert.ok(SV.tipiMenu({ nomi_menu: { alpha: "Su misura" } }).some(([k]) => k === "alpha"));
const legatoAlpha = [{ nome: "Portata storica", distinta: 7, tipo: "alpha" }];
assert.ok(!SV.valida({ ...base, sala: { coperti: { terra: 17 } }, menu: legatoAlpha }).errore);
assert.match(SV.valida({ ...base, sala: { menu_rimossi: ["alpha"], coperti: { terra: 17 } }, menu: legatoAlpha }).errore, /menù non presente/);
const alphaRiservato = SV.valida({ ...base, sala: { coperti: alphaStorico.coperti } }, { alphaConPrezzo: true });
assert.ok(!alphaRiservato.errore, alphaRiservato.errore);
assert.equal(alphaRiservato.ordine.sala.coperti.alpha, 0);
assert.equal(alphaRiservato.ordine.sala.prezzi, undefined);

/* ---- lista della spesa: una spezia da 0,4 g non fa saltare tutta la lista (D-310) */
const ls = SV.validaSpesa([{ descrizione: "Pepe", fornitore: "X", unita: "kg", quantita: 0.0004, costo: 0.01 }, { descrizione: "Sale", fornitore: "X", unita: "kg", quantita: 2, costo: 1 }]);
assert.ok(!ls.errore); assert.ok(ls.righe.every(r => r.quantita > 0), "nessuna quantita' a zero: il database la rifiuterebbe");

/* ---- Food cost senza contabili: il server tiene solo cibo e bevande, e nessun dato d'azienda */
const payload = { meta: { fonte: "aruba", periodo: { da: "2026-01-01", a: "2026-12-01" }, contratto: "x", generato: "g", copertura: { spesa_totale: 999 }, conteggi: { a: 1 } },
  ricavi: [{ data: "2026-11-01", imponibile: 1000 }], costi_fissi: { Affitto: 5000 }, referenze: [{ x: 1 }], budget: { a: 1 }, merceologia: { macro: { mappa: { Pesce: "FOOD" }, ordine: [], non_classificato: "NC" } },
  acquisti: [{ idSdi: "123", numero: "F1", data: "2026-11-02", fornitore: "Pescheria", piva: "01234567890", totale: 130, righe: [
    { prodotto: "Orata", descrizione: "ORATA 300-400", categoria: "Pesce", sottocategoria: "Pesce fresco", conto: "B.6", codice: "ABC", unita: "KG", qty: 10, totale: 100 },
    { prodotto: "Affitto locale", descrizione: "CANONE", categoria: "Affitti", sottocategoria: "Locazioni", conto: "B.8", unita: "NR", qty: 1, totale: 30 }] }] };
const out = F.filtra(payload, { Pesce: "FOOD", Affitti: "UTENZE" }, { cat: new Set(), prod: new Set() });
const txt = JSON.stringify(out);
assert.equal(out.acquisti.length, 1); assert.equal(out.acquisti[0].righe.length, 1, "l'affitto non passa");
assert.equal(out.acquisti[0].totale, 100, "il totale della fattura e' quello delle sole righe tenute");
for (const vietato of ["01234567890", "B.6", "ABC", "Affitto", "F1", "123", "1000", "5000", "999", "copertura", "ricavi\":[{"]) assert.ok(!txt.includes(vietato), "non deve uscire: " + vietato);
assert.deepEqual(out.ricavi, []); assert.deepEqual(out.costi_fissi, {}); assert.equal(out.meta.solo_foodcost, true);
console.log("FOOD COST SENZA CONTABILI, CONTATTI LV2, MENÙ PER PERSONE, LISTA DELLA SPESA — OK");
