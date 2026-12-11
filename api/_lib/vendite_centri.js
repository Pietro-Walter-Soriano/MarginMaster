"use strict";

// Regole per locale, indipendenti dai centri di costo. I nomi sono quelli del Registro,
// dopo classificazione del menù, lessico e correzioni manuali.
const MAPPE = new Map([["meduza", [
  ["cucina", "Cucina", ["Antipasti", "Taglieri", "Carpacci e Tartare", "Primi", "Contorni", "Dolci"]],
  ["braceria", "Braceria", ["Carni"]],
  ["pizzeria", "Pizzeria", ["Pizze"]],
  ["drink", "Bar / Drink", ["Vini", "Birre", "Analcolici", "Amari", "Rum Experience", "Cocktail"]],
  ["sala", "Sala", ["Coperto"]],
  ["comuni", "Ricavi comuni", ["Supplementi"]],
]]]);
const centesimi = n => Math.round(n * 100);

function aggregaCentri(locale, menu, totale) {
  const mappa = MAPPE.get(locale);
  if (!mappa) return null;
  const centri = new Map(), perCategoria = new Map(), nonAttribuito = { id: "non-attribuito", nome: "Non attribuiti", cent: 0, categorie: [] };
  for (const [id, nome, categorie] of mappa) {
    const centro = { id, nome, cent: 0, categorie: [] };
    centri.set(id, centro);
    for (const c of categorie) perCategoria.set(c, centro);
  }
  let ripartito = 0;
  for (const { nome, inc } of menu?.gruppi || []) {
    if (nome === "Differenza di quadratura") continue;
    const cent = centesimi(inc);
    const c = perCategoria.get(nome) || nonAttribuito;
    c.cent += cent; ripartito += cent;
    c.categorie.push({ nome, inc });
  }
  const centTotale = centesimi(totale);
  // Non distribuire eventuali scarti. Mantieni la riconciliazione in centesimi anche
  // se in futuro cambia la rappresentazione della quadratura nel Registro.
  return {
    totale: centTotale / 100, attribuiti: (ripartito - nonAttribuito.cent) / 100,
    nonAttribuiti: nonAttribuito.cent / 100, quadratura: (centTotale - ripartito) / 100,
    centri: [...centri.values(), nonAttribuito].map(({ cent, ...c }) => ({ ...c, inc: cent / 100 })),
  };
}

module.exports = { aggregaCentri, haCentri: locale => MAPPE.has(locale) };