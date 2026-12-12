// Movimenti nel database (Supabase): leggere l'elenco, aprire un movimento, salvarlo.
// Richiede dati-articoli.js (CAMPI_ARTICOLO, articoloDalDb). La giacenza si aggiorna da sola:
// la vista "giacenze" somma le righe dei movimenti Definitivi/Evasi (vedi database/01-tabelle.sql).
// L'anno di acquisto di un carico è l'anno della sua data (data_movimento).

// Nomi delle sedi del database (id → nome), letti una volta
let nomiSediDb = null;
async function nomeSedeDb(db, id) {
  if (!nomiSediDb) {
    const { data, error } = await db.from("sedi").select("id, nome");
    if (error) throw error;
    nomiSediDb = new Map(data.map(s => [s.id, s.nome]));
  }
  return nomiSediDb.get(id) || id || "";
}

// Elenco dei movimenti di un tipo per la sede, nella forma delle righe di avviaElenco().
// inArrivo: movimenti fatti da altre sedi verso questa (es. trasferimenti ricevuti); la controparte è la sede che manda.
// Per i trasferimenti la controparte è la sede di arrivo, per gli altri il fornitore.
async function elencoMovimentiDb(db, tipo, sedeId, pagina, { inArrivo = false } = {}) {
  const leggi = campi => db.from("movimenti")
    .select("id, stato, protocollo, numero_documento, data_movimento, data_documento, data_bolla, causale, spese, sede_id, sede_altra_id, fornitori(ragione_sociale), clienti(nome), movimenti_righe(quantita, totale" + (tipo === "riallineamento" ? ", quantita_contata, prezzo, azione" : "") + ")" + campi)
    .eq("tipo", tipo).eq(inArrivo ? "sede_altra_id" : "sede_id", sedeId)
    .order("data_movimento", { ascending: false }).order("id", { ascending: false });
  let { data, error } = await leggi(", ricevuto_il");
  // database senza la colonna della ricezione (15-ricezione-trasferimenti.sql non ancora eseguito): tutto come ricevuto
  if (error && error.code === "42703") ({ data, error } = await leggi(""));
  if (error) throw error;
  const righe = [];
  for (const m of data) {
    // Inventario: il valore dei pezzi CONTATI (pezzi contati × costo). La somma delle righe (−giacenza e +contati) darebbe la sola differenza di valore,
    // e con i pezzi contati uguali a quelli in giacenza è zero.
    const totArt = Math.round(m.movimenti_righe.reduce((s, r) => s + (tipo === "riallineamento" ? (r.azione == null ? (+r.quantita_contata || 0) * +r.prezzo : 0) : +r.totale), 0) * 100) / 100;
    const cpNome = inArrivo ? await nomeSedeDb(db, m.sede_id)
      : m.sede_altra_id ? await nomeSedeDb(db, m.sede_altra_id) : m.clienti ? m.clienti.nome : m.fornitori ? m.fornitori.ragione_sociale : "";
    righe.push({
      id: m.id, chiave: "db-" + m.id, url: `${pagina}?db=${m.id}`,
      prot: m.protocollo || "", doc: m.numero_documento || "", dataDoc: m.data_documento || "",
      // Trasferimenti: chi riceve vede "Da ricevere" finché non conferma; chi manda vede l'etichetta "da confermare"
      stato: tipo !== "trasferimento_a_filiale" ? m.stato : !inArrivo ? m.stato
        : !["Definitivo", "Evaso"].includes(m.stato) ? m.stato : daRicevere(m) ? "Da ricevere" : "Ricevuto",
      tag: tipo === "trasferimento_a_filiale" && !inArrivo && ["Definitivo", "Evaso"].includes(m.stato)
        ? (daRicevere(m) ? { testo: "da confermare", colore: "#0891b2" } : { testo: "ricevuto", colore: "#18a058" }) : null,
      data: m.data_movimento, bolla: m.data_bolla || "", causale: m.causale || "",
      cpNome, totArt, tot: Math.round((totArt + +m.spese) * 100) / 100,
      nArt: m.movimenti_righe.reduce((s, r) => s + +r.quantita, 0), lab: "",
      // per la colonna "Arrivato" degli ordini: un ordine evaso è stato preparato
      ricevuti: m.stato === "Evaso" ? m.movimenti_righe.reduce((s, r) => s + +r.quantita, 0) : 0
    });
  }
  return righe;
}

// Tutti i movimenti della sede (pagina Tutti i Movimenti): ogni tipo con il suo nome e la sua scheda,
// più i trasferimenti arrivati da altre sedi. I tipi senza scheda (es. giacenza iniziale) si vedono ma non si aprono.
const TIPI_DB = [
  ["carico_fornitore", "Carico da Fornitore", "carico.html"], ["ordine_fornitore", "Ordine a Fornitore", "ordine.html"],
  ["trasferimento_a_filiale", "Trasferimento a Filiale", "trasferimento.html"], ["vendite_giornaliere", "Vendite Giornaliere", "vendita.html"],
  ["aumento_giacenza", "Aumento Giacenza", "aumento.html"], ["diminuzione_giacenza", "Diminuzione Giacenza", "diminuzione.html"], ["riallineamento", "Inventario", "riallineamento.html"], ["ordine_cliente", "Ordine da Cliente", "ordine-cliente.html"], ["scarico_cliente", "Scarico a Cliente", "ordine-cliente.html"], ["esistenza", "Giacenza iniziale", null], ["montaggio", "Montaggio", null]
];
async function elencoTuttiMovimentiDb(db, sedeId) {
  const gruppi = await Promise.all(TIPI_DB.map(([tipo, nome, pagina]) =>
    elencoMovimentiDb(db, tipo, sedeId, pagina || "").then(righe => righe.map(r => ({ ...r, tipo: nome, url: pagina ? r.url : null })))));
  const arrivi = (await elencoMovimentiDb(db, "trasferimento_a_filiale", sedeId, "trasferimento.html", { inArrivo: true }))
    .map(r => ({ ...r, tipo: "Trasferimento da Filiale", chiave: "arr-" + r.id }));
  return gruppi.flat().concat(arrivi).sort((a, b) => (b.data || "").localeCompare(a.data || "") || b.id - a.id);
}

// Giacenza di una sede divisa per anno di acquisto (lotti), per tutti gli articoli: Map articolo_id → Map anno → pezzi.
// Stesse regole della scheda Giacenza dell'articolo (caricaGiacenzaVera in articolo.html): le entrate vanno nel loro anno
// (anno_acquisto del movimento, altrimenti l'anno della data; i trasferimenti ricevuti nell'anno di ricezione), le uscite
// tolgono dal lotto più vecchio; se si va sotto zero si toglie dall'anno in corso. Usata dagli Excel dell'inventario e da Giacenze.
// Una riga con il suo anno (inventario per anno, database/38) entra in quell'anno.
// In più lotti.inizioAnno: Map articolo_id → giacenza al 1° gennaio dell'anno in corso (colonna "Q. iniz." di Giacenze).
async function lottiSedeDb(db, sedeId) {
  const STATI_OK = ["Definitivo", "Evaso"], annoOggi = new Date().getFullYear();
  const { data: tipi, error: e1 } = await db.from("tipi_movimento").select("codice, segno");
  if (e1) throw e1;
  const segno = new Map((tipi || []).map(t => [t.codice, +t.segno || 0]));
  // anno di acquisto della singola riga (inventario per anno, database/38): se la colonna non c'è ancora si legge senza
  const conAnnoRiga = !(await db.from("movimenti_righe").select("anno_acquisto").limit(1)).error;
  const leggi = async filtro => {
    const tutte = [];
    for (let da = 0; ; da += 1000) {
      const { data, error } = await filtro(db.from("movimenti_righe")
        .select(`id, articolo_id, quantita${conAnnoRiga ? ", anno_acquisto" : ""}, movimenti!inner(id, tipo, stato, sede_id, sede_altra_id, data_movimento, anno_acquisto, ricevuto_il)`))
        .order("id").range(da, da + 999);
      if (error) throw error;
      tutte.push(...data);
      if (data.length < 1000) break;
    }
    return tutte;
  };
  const [proprie, ricevute] = await Promise.all([
    leggi(q => q.eq("movimenti.sede_id", sedeId).in("movimenti.stato", STATI_OK)),
    leggi(q => q.eq("movimenti.tipo", "trasferimento_a_filiale").eq("movimenti.sede_altra_id", sedeId).in("movimenti.stato", STATI_OK).not("movimenti.ricevuto_il", "is", null))
  ]);
  const eventi = [];
  proprie.forEach(r => {
    const m = r.movimenti, q = +r.quantita * (segno.get(m.tipo) || 0);
    if (q) eventi.push({ art: r.articolo_id, data: m.data_movimento, id: m.id, q, anno: r.anno_acquisto || m.anno_acquisto || +m.data_movimento.slice(0, 4) });
  });
  ricevute.forEach(r => {
    const m = r.movimenti;
    if (m.sede_id !== sedeId) eventi.push({ art: r.articolo_id, data: m.ricevuto_il.slice(0, 10), id: m.id, q: +r.quantita, anno: +m.ricevuto_il.slice(0, 4) });
  });
  // stesso movimento: prima le uscite, poi le entrate (l'inventario toglie tutta la giacenza e rimette i contati anno per anno)
  eventi.sort((x, y) => x.data.localeCompare(y.data) || x.id - y.id || x.q - y.q);
  const lotti = new Map(), inizio = `${annoOggi}-01-01`;
  lotti.inizioAnno = new Map();
  eventi.forEach(e => {
    if (e.data < inizio) lotti.inizioAnno.set(e.art, (lotti.inizioAnno.get(e.art) || 0) + e.q);
    if (!lotti.has(e.art)) lotti.set(e.art, new Map());
    const l = lotti.get(e.art);
    if (e.q > 0) { l.set(e.anno, (l.get(e.anno) || 0) + e.q); return; }
    let resta = -e.q;
    [...l.keys()].sort((a, b) => a - b).forEach(anno => {
      const x = Math.min(resta, Math.max(0, l.get(anno)));
      if (x > 0) { l.set(anno, l.get(anno) - x); resta -= x; }
    });
    if (resta > 0) l.set(annoOggi, (l.get(annoOggi) || 0) - resta);
  });
  return lotti;
}

// Inventario in corso nella sede (riallineamento provvisorio): le pagine di vendita e scarico lo dicono in alto in rosso
async function avvisaInventarioInCorso(db, sedeId, vendite = false) {
  if (!db) return null;
  const { data } = await db.from("movimenti").select("id, data_movimento").eq("tipo", "riallineamento").eq("sede_id", sedeId).eq("stato", "Provvisorio").limit(1);
  if (!data || !data.length) return null;
  const m = data[0], dove = document.querySelector("main.content");
  if (dove) dove.insertAdjacentHTML("afterbegin", `<div class="banner ann" style="margin-bottom:12px">📋 <span><b>Inventario in corso</b> in questa sede (aperto il ${dataIt(m.data_movimento)}):
    ${vendite ? "le vendite sono <b>bloccate</b> finché l'inventario non è confermato o annullato." : "non fare vendite né scarichi finché non è confermato."} <a href="riallineamento.html?db=${m.id}" style="color:inherit;font-weight:700">Apri l'inventario</a></span></div>`);
  return m;
}

// Trasferimento arrivato ma non ancora confermato da chi riceve (ricevuto_il manca solo se la colonna esiste)
const daRicevere = m => "ricevuto_il" in m && !m.ricevuto_il;

// Trasferimenti verso questa sede da confermare (merce in arrivo): [{ id, data, da, articoli, pezzi }]
async function trasferimentiDaRicevereDb(db, sedeId) {
  const { data, error } = await db.from("movimenti").select("id, data_movimento, sede_id, ricevuto_il, movimenti_righe(quantita)")
    .eq("tipo", "trasferimento_a_filiale").eq("sede_altra_id", sedeId).in("stato", ["Definitivo", "Evaso"]).is("ricevuto_il", null)
    .order("data_movimento", { ascending: true });
  if (error) { if (error.code === "42703") return []; throw error; }
  const lista = [];
  for (const m of data) lista.push({ id: m.id, data: m.data_movimento, da: await nomeSedeDb(db, m.sede_id), articoli: m.movimenti_righe.length,
    pezzi: Math.round(m.movimenti_righe.reduce((s, r) => s + +r.quantita, 0) * 100) / 100 });
  return lista;
}

// La sede che riceve conferma l'arrivo: da adesso la merce è nella sua giacenza
async function confermaRicezioneDb(db, id) {
  const { data: { session } } = await db.auth.getSession();
  const { data, error } = await db.from("movimenti").update({ ricevuto_il: new Date().toISOString(), ricevuto_da: session ? session.user.email : null })
    .eq("id", id).is("ricevuto_il", null).select("id");
  if (error) throw error;
  if (!data || !data.length) throw new Error("già confermato (o annullato) da qualcun altro: ricarica la pagina");
}

// ---------- Ordini alle sedi e INEVASI (vista "inevasi", database/14-inevasi.sql) ----------
// Righe della vista con l'articolo (forma di ARTICOLI) e la giacenza della sede che deve mandare la merce.
// filtro: { sede_fornitrice } o { sede_richiedente }, e facoltativi ordine_id / stato_ordine; soloResiduo: solo righe con qualcosa da mandare
// Ordini di questa sede a un'altra sede già preparati (Evaso) con articoli ancora da mandare: scheda "Con inevasi".
// Map id ordine → pezzi ancora da mandare (serve anche alla colonna "Arrivato" di Ordini a Fornitori).
async function ordiniConInevasiDb(db, sedeId) {
  const { data, error } = await db.from("inevasi").select("ordine_id, sede_fornitrice, residuo")
    .eq("sede_richiedente", sedeId).eq("stato_ordine", "Evaso").gt("residuo", 0);
  if (error) throw error;
  const mancano = new Map();
  data.filter(r => r.sede_fornitrice !== sedeId).forEach(r => mancano.set(r.ordine_id, (mancano.get(r.ordine_id) || 0) + +r.residuo));
  // anche gli ordini ai fornitori esterni arrivati in parte (inevasi dei fornitori, database/39)
  const { data: forn, error: e2 } = await db.from("inevasi_fornitori").select("ordine_id, residuo").eq("sede_richiedente", sedeId).gt("residuo", 0);
  if (!e2) (forn || []).forEach(r => mancano.set(r.ordine_id, (mancano.get(r.ordine_id) || 0) + +r.residuo));
  return mancano;
}

async function inevasiDb(db, filtro, { soloResiduo = true } = {}) {
  let q = db.from("inevasi").select("*");
  Object.entries(filtro).forEach(([k, v]) => { q = Array.isArray(v) ? q.in(k, v) : q.eq(k, v); });
  const { data, error } = await q.order("data_ordine", { ascending: true }).order("ordine_riga_id", { ascending: true });
  if (error) throw error;
  // un ordine di una sede al fornitore che è lei stessa (es. Magazzino Centrale → "MAGAZZINO CENTRALE") non è un ordine di una filiale
  const righe = data.filter(r => r.sede_richiedente !== r.sede_fornitrice && (!soloResiduo || +r.residuo > 0));
  if (!righe.length) return [];
  const ids = [...new Set(righe.map(r => r.articolo_id))];
  const { data: art, error: e2 } = await db.from("articoli").select(CAMPI_ARTICOLO).in("id", ids);
  if (e2) throw e2;
  const sedi = [...new Set(righe.map(r => r.sede_fornitrice))];
  const { data: giac } = await db.from("giacenze").select("sede_id, articolo_id, quantita").in("sede_id", sedi).in("articolo_id", ids);
  const g = new Map((giac || []).map(x => [x.sede_id + "|" + x.articolo_id, +x.quantita]));
  const articoli = new Map(art.map(a => [a.id, a]));
  for (const r of righe) {
    r.ordinata = +r.ordinata; r.trasferita = +r.trasferita; r.annullata = +r.annullata; r.residuo = +r.residuo;
    r.nomeRichiedente = await nomeSedeDb(db, r.sede_richiedente);
    r.articolo = articoloDalDb(articoli.get(r.articolo_id), g.get(r.sede_fornitrice + "|" + r.articolo_id) ?? 0);
  }
  return righe;
}

// ---------- Ordini a un fornitore esterno e carichi (la merce arriva con un "Carico da fornitore") ----------
// Ordini aperti (Provvisori o Definitivi) della sede verso il fornitore, con quello che deve ancora arrivare.
// Le righe dei carichi Definitivi collegate con ordine_riga_id contano come arrivate.
// [{ id, prot, data, stato, righe: [{ rigaId, articolo, prezzo, ordinata, arrivata, residuo }] }] (solo ordini con qualcosa da arrivare)
// fornitoreId null = ordini di tutti i fornitori (riquadro in Carichi da Fornitori), tranne quelli a una sede (arrivano come trasferimento)
async function ordiniDaCaricareDb(db, fornitoreId, sedeId) {
  let q = db.from("movimenti")
    .select(`id, protocollo, data_movimento, stato, fornitore_id, fornitori(ragione_sociale, sede_collegata), movimenti_righe(id, quantita, prezzo, articoli(${CAMPI_ARTICOLO}))`)
    .eq("tipo", "ordine_fornitore").eq("sede_id", sedeId).in("stato", ["Provvisorio", "Definitivo"])
    .order("data_movimento", { ascending: true });
  if (fornitoreId) q = q.eq("fornitore_id", fornitoreId);
  let { data, error } = await q;
  if (error) throw error;
  if (!fornitoreId) data = data.filter(m => !(m.fornitori && m.fornitori.sede_collegata && m.fornitori.sede_collegata !== sedeId));
  const ids = data.flatMap(m => m.movimenti_righe.map(r => r.id));
  const arrivate = new Map();
  if (ids.length) {
    const { data: car, error: e2 } = await db.from("movimenti_righe").select("ordine_riga_id, quantita, movimenti(tipo, stato)").in("ordine_riga_id", ids);
    if (e2) throw e2;
    car.filter(r => r.movimenti && r.movimenti.tipo === "carico_fornitore" && ["Definitivo", "Evaso"].includes(r.movimenti.stato))
      .forEach(r => arrivate.set(r.ordine_riga_id, (arrivate.get(r.ordine_riga_id) || 0) + +r.quantita));
  }
  return data.map(m => ({
    id: m.id, prot: m.protocollo || "#" + m.id, data: m.data_movimento, stato: m.stato,
    fornitoreId: m.fornitore_id, fornitore: m.fornitori ? m.fornitori.ragione_sociale : "",
    righe: m.movimenti_righe.sort((a, b) => a.id - b.id).map(r => {
      const arrivata = arrivate.get(r.id) || 0;
      return { rigaId: r.id, articolo: articoloDalDb(r.articoli, null), prezzo: +r.prezzo, ordinata: +r.quantita, arrivata, residuo: Math.max(0, +r.quantita - arrivata) };
    }).filter(r => r.residuo > 0)
  })).filter(o => o.righe.length);
}

// Dopo un carico Definitivo: gli ordini collegati diventano Evasi anche se sono arrivati solo in parte (deciso con l'utente
// il 27/11/2026): quello che manca resta negli INEVASI DEL FORNITORE (vista inevasi_fornitori, database/39-inevasi-fornitori.sql)
async function evadiOrdiniArrivatiDb(db, ordineIds) {
  if (!ordineIds.length) return;
  const { error } = await db.from("movimenti").update({ stato: "Evaso", modificato_il: new Date().toISOString() })
    .in("id", ordineIds).eq("tipo", "ordine_fornitore").in("stato", ["Provvisorio", "Definitivo"]);
  if (error) throw error;
}

// ---------- Eliminare un carico, un ordine o un trasferimento (chiesto dall'utente il 29/11/2026) ----------
// Il movimento sparisce del tutto (righe comprese); resta solo la riga "Movimento eliminato" in Attività Utenti.
// Non si elimina se: altri movimenti sono collegati alle sue righe (ordine già arrivato in tutto o in parte, carico/trasferimento
// da cui è nato altro); il trasferimento è già stato ricevuto; togliere la merce del carico porterebbe la giacenza sotto zero
// (pezzi già venduti o mandati via). Gli ordini Evasi da cui veniva tornano Definitivi se non è arrivato altro.
// Restituisce null se si può eliminare, altrimenti il motivo.
async function motivoNonEliminabileDb(db, mov) {
  // (08/12/2026, database/46) inventario confermato con movimenti dopo: lo dice il database (stessa regola del trigger)
  if (mov.tipo === "riallineamento" && ["Definitivo", "Evaso"].includes(mov.stato)) {
    const { data: motivo, error } = await db.rpc("motivo_non_eliminabile", { p_id: mov.id });
    if (!error && motivo) return motivo;
  }
  const { data: righe, error } = await db.from("movimenti_righe").select("id, articolo_id, quantita").eq("movimento_id", mov.id);
  if (error) throw error;
  const ids = righe.map(r => r.id);
  if (ids.length) {
    const { data: coll, error: e2 } = await db.from("movimenti_righe").select("id, movimenti!inner(id, tipo, stato)").in("ordine_riga_id", ids).neq("movimenti.stato", "Annullato");
    if (e2) throw e2;
    const altri = (coll || []).filter(c => c.movimenti.id !== mov.id);
    if (altri.length) return mov.tipo.startsWith("ordine")
      ? `una parte di questo ordine è già arrivata (movimento #${altri[0].movimenti.id}). Prima va annullato o eliminato quel movimento.`
      : `è collegato al movimento #${altri[0].movimenti.id}: prima va annullato o eliminato quello.`;
  }
  if (mov.tipo === "trasferimento_a_filiale" && mov.ricevuto_il && mov.stato !== "Annullato")
    return "la sede che lo riceve lo ha già confermato come ricevuto: la merce è già nella sua giacenza.";
  // merce entrata con questo movimento (carico, aumento…): dopo averla tolta la giacenza non deve andare sotto zero
  if (["Definitivo", "Evaso"].includes(mov.stato) && righe.length) {
    const { data: tipo } = await db.from("tipi_movimento").select("segno").eq("codice", mov.tipo).maybeSingle();
    if (tipo && +tipo.segno > 0) {
      const pezzi = new Map();
      righe.forEach(r => pezzi.set(r.articolo_id, (pezzi.get(r.articolo_id) || 0) + +r.quantita));
      const { data: giac, error: e3 } = await db.from("giacenze").select("articolo_id, quantita").eq("sede_id", mov.sede_id).in("articolo_id", [...pezzi.keys()]);
      if (e3) throw e3;
      const g = new Map((giac || []).map(x => [x.articolo_id, +x.quantita]));
      const sotto = [...pezzi].filter(([art, q]) => (g.get(art) || 0) - q < -0.001);
      if (sotto.length) {
        const { data: art } = await db.from("articoli").select("id, codice").in("id", sotto.map(s => s[0]));
        const cod = new Map((art || []).map(a => [a.id, a.codice]));
        return `alcuni pezzi sono già stati venduti o mandati via e la giacenza andrebbe sotto zero (${sotto.slice(0, 5).map(([a, q]) =>
          `${cod.get(a) || a}: in giacenza ${g.get(a) || 0}, nel movimento ${q}`).join("; ")}${sotto.length > 5 ? "…" : ""}).`;
      }
    }
  }
  return null;
}
// Ordini da cui viene un movimento (righe con ordine_riga_id): da leggere PRIMA di eliminarlo o annullarlo
async function ordiniDiOrigineDb(db, mov) {
  const { data: righe } = await db.from("movimenti_righe").select("ordine_riga_id").eq("movimento_id", mov.id).not("ordine_riga_id", "is", null);
  const rigaOrd = [...new Set((righe || []).map(r => r.ordine_riga_id))];
  const { data: ordRighe } = rigaOrd.length ? await db.from("movimenti_righe").select("id, movimento_id").in("id", rigaOrd) : { data: [] };
  return [...new Set((ordRighe || []).map(r => r.movimento_id))].filter(id => id !== mov.id);
}
async function eliminaMovimentoDb(db, mov) {
  const motivo = await motivoNonEliminabileDb(db, mov);
  if (motivo) throw new Error("Non si può eliminare: " + motivo);
  const ordini = await ordiniDiOrigineDb(db, mov);
  const { data: tolti, error } = await db.from("movimenti").delete().eq("id", mov.id).select("id");
  if (error) throw error;
  // Supabase non dà errore se non può cancellare (permessi): in quel caso non torna nessuna riga
  if (Array.isArray(tolti) && !tolti.length) throw new Error("il database non ha cancellato il movimento (permessi o già eliminato da qualcun altro): ricarica la pagina");
  await riapriOrdiniDb(db, ordini);
}
// Annullare (resta nell'elenco barrato come Annullato): stessi controlli dell'eliminazione
async function annullaMovimentoDb(db, mov) {
  if (mov.stato === "Annullato") throw new Error("Non si può annullare: è già annullato.");
  const motivo = await motivoNonEliminabileDb(db, mov);
  if (motivo) throw new Error("Non si può annullare: " + motivo);
  const ordini = await ordiniDiOrigineDb(db, mov);
  const { data: fatti, error } = await db.from("movimenti").update({ stato: "Annullato", modificato_il: new Date().toISOString() })
    .eq("id", mov.id).neq("stato", "Annullato").select("id");
  if (error) throw error;
  if (Array.isArray(fatti) && !fatti.length) throw new Error("il database non ha annullato il movimento (permessi o già annullato da qualcun altro): ricarica la pagina");
  await riapriOrdiniDb(db, ordini);
}
// Ordini Evasi che, tolto un carico o un trasferimento, non hanno più niente di arrivato: tornano Definitivi (da caricare / da preparare)
async function riapriOrdiniDb(db, ordini) {
  for (const o of ordini) {
    const { data: suoi } = await db.from("movimenti_righe").select("id").eq("movimento_id", o);
    const ids = (suoi || []).map(r => r.id);
    const { data: ancora } = ids.length ? await db.from("movimenti_righe").select("id, movimenti!inner(stato)").in("ordine_riga_id", ids).neq("movimenti.stato", "Annullato").limit(1) : { data: [] };
    if (!ancora || !ancora.length)
      await db.from("movimenti").update({ stato: "Definitivo", modificato_il: new Date().toISOString() }).eq("id", o).eq("stato", "Evaso");
  }
}

// Tasto 🗑️ Elimina delle schede (carico, ordine, trasferimento): controlla, chiede conferma, elimina e torna all'elenco
async function eliminaDaScheda(mov, nome, elenco) {
  if (!mov) return;
  const db = await dbPronto;
  try {
    const motivo = await motivoNonEliminabileDb(db, mov);
    if (motivo) { avviso("Non si può eliminare: " + motivo, true); return; }
    const merce = mov.tipo === "trasferimento_a_filiale" && ["Definitivo", "Evaso"].includes(mov.stato) ? "\nLa merce torna nella giacenza di questa sede e gli articoli tornano negli inevasi."
      : mov.tipo === "carico_fornitore" && ["Definitivo", "Evaso"].includes(mov.stato) ? "\nLa merce di questo carico esce dalla giacenza."
      : "";
    if (!confirm(`ELIMINARE ${nome}?\n\nSparisce del tutto dagli elenchi e non si può recuperare (resta solo la riga in Attività Utenti).${merce}`)) return;
    await eliminaMovimentoDb(db, mov);
    avviso(nome[0].toUpperCase() + nome.slice(1) + " eliminato");
    setTimeout(() => location.href = elenco, 900);
  } catch (err) { avviso((/^Non si può/.test(err.message) ? "" : "Errore nell'eliminare: ") + err.message, true); }
}

// Voce "Annulla movimento" del menu ⋮ negli elenchi (ordini, carichi, trasferimenti): controlla, chiede conferma, annulla e ricarica
async function annullaDaElenco(id) {
  const db = await dbPronto;
  try {
    const { data: mov, error } = await db.from("movimenti").select("*").eq("id", id).maybeSingle();
    if (error) throw error;
    if (!mov) { avviso("Movimento non trovato: ricarica la pagina", true); return; }
    if (mov.stato === "Annullato") { avviso("Questo movimento è già annullato"); return; }
    const motivo = await motivoNonEliminabileDb(db, mov);
    if (motivo) { avviso("Non si può annullare: " + motivo, true); return; }
    const nome = { ordine_fornitore: "l'ordine", carico_fornitore: "il carico", trasferimento_a_filiale: "il trasferimento" }[mov.tipo] || "il movimento";
    const definitivo = ["Definitivo", "Evaso"].includes(mov.stato);
    const merce = mov.tipo === "trasferimento_a_filiale" && definitivo ? "\nLa merce torna nella giacenza di questa sede e gli articoli tornano negli inevasi."
      : mov.tipo === "carico_fornitore" && definitivo ? "\nLa merce di questo carico esce dalla giacenza."
      : mov.tipo === "ordine_fornitore" ? "\nNon sarà più da caricare né da preparare." : "";
    if (!confirm(`Annullare ${nome} ${mov.protocollo || "#" + mov.id}?\n\nResta nell'elenco barrato come Annullato.${merce}`)) return;
    await annullaMovimentoDb(db, mov);
    avviso(nome[0].toUpperCase() + nome.slice(1) + " annullato");
    setTimeout(() => location.reload(), 900);
  } catch (err) { avviso((/^Non si può/.test(err.message) ? "" : "Errore nell'annullare: ") + err.message, true); }
}

// ---------- Inevasi dei fornitori esterni (vista inevasi_fornitori, database/39) ----------
// Articoli ordinati a un fornitore in ordini già Evasi (carico arrivato in parte) e non ancora arrivati.
// filtro: { sede_richiedente } e facoltativi { ordine_id, ordine_riga_id: [..], fornitore_id }. Ogni riga ha l'articolo con la giacenza della sede.
// Se la vista non c'è ancora (file 39 non eseguito) restituisce [] senza errore.
async function inevasiFornitoriDb(db, filtro, { soloResiduo = true } = {}) {
  let q = db.from("inevasi_fornitori").select("*");
  if (soloResiduo) q = q.gt("residuo", 0);
  Object.entries(filtro).forEach(([k, v]) => { q = Array.isArray(v) ? q.in(k, v) : q.eq(k, v); });
  const { data, error } = await q.order("data_ordine", { ascending: true }).order("ordine_riga_id", { ascending: true });
  if (error) { if (error.code === "42P01" || /inevasi_fornitori/.test(error.message || "")) return []; throw error; }
  if (!data.length) return [];
  const ids = [...new Set(data.map(r => r.articolo_id))];
  const { data: art, error: e2 } = await db.from("articoli").select(CAMPI_ARTICOLO).in("id", ids);
  if (e2) throw e2;
  const sedi = [...new Set(data.map(r => r.sede_richiedente))];
  const { data: giac } = await db.from("giacenze").select("sede_id, articolo_id, quantita").in("sede_id", sedi).in("articolo_id", ids);
  const g = new Map((giac || []).map(x => [x.sede_id + "|" + x.articolo_id, +x.quantita]));
  const articoli = new Map(art.map(a => [a.id, a]));
  return data.map(r => ({ ...r, ordinata: +r.ordinata, arrivata: +r.arrivata, annullata: +r.annullata, residuo: +r.residuo, prezzo: +r.prezzo,
    articolo: articoloDalDb(articoli.get(r.articolo_id), g.get(r.sede_richiedente + "|" + r.articolo_id) ?? 0) }));
}

// Cancella (in tutto o in parte) un inevaso: resta registrato chi, quando, quanto e perché
async function annullaInevasoDb(db, ordineRigaId, quantita, motivo) {
  const { data: { session } } = await db.auth.getSession();
  const { error } = await db.from("inevasi_annullati").insert({
    ordine_riga_id: ordineRigaId, quantita, motivo: motivo || null, annullato_da: session ? session.user.email : null
  });
  if (error) throw error;
}

// Registro delle cancellazioni per un insieme di righe d'ordine (dal più recente)
async function inevasiAnnullatiDb(db, ordineRigaIds) {
  if (!ordineRigaIds.length) return [];
  const { data, error } = await db.from("inevasi_annullati").select("*").in("ordine_riga_id", ordineRigaIds).order("annullato_il", { ascending: false });
  if (error) throw error;
  return data;
}

// Un movimento con le sue righe; ogni riga ha l'articolo nella forma di ARTICOLI (con la giacenza della sede)
async function leggiMovimentoDb(db, id, sedeId) {
  // aggiunto_il (ora della riga, vendite e-commerce: database/26-ora-righe.sql) solo se la colonna c'è già
  const leggi = extra => db.from("movimenti")
    .select(`*, fornitori(id, codice, ragione_sociale), clienti(*), movimenti_righe(id, quantita, quantita_ordinata, ordine_riga_id, prezzo, sconto, etichette, totale${extra}, articoli(${CAMPI_ARTICOLO}))`)
    .eq("id", id).maybeSingle();
  let { data: m, error } = await leggi(", aggiunto_il");
  if (error && (error.code === "42703" || /aggiunto_il/.test(error.message))) ({ data: m, error } = await leggi(""));
  if (error) throw error;
  if (!m) return null;
  VERSIONI_MOV[m.id] = m.modificato_il;
  const ids = m.movimenti_righe.map(r => r.articoli.id);
  const { data: giac } = ids.length ? await db.from("giacenze").select("articolo_id, quantita").eq("sede_id", sedeId).in("articolo_id", ids) : { data: [] };
  const giacenza = new Map((giac || []).map(g => [g.articolo_id, +g.quantita]));
  m.righe = m.movimenti_righe.sort((a, b) => a.id - b.id).map(r => ({ ...r, articolo: articoloDalDb(r.articoli, giacenza.get(r.articoli.id) ?? null) }));
  return m;
}

// Salva un movimento: nuovo (id vuoto) o esistente (le righe vengono sostituite).
// mov: campi della tabella movimenti; righe: [{ articolo_id, quantita, quantita_ordinata, prezzo, sconto, etichette }]
// Restituisce l'id del movimento.
// Di solito salva con la funzione del database salva_movimento (database/27-funzioni-movimenti.sql): tutto o niente,
// controllo della giacenza e numero di bolla dati dal database. Se la funzione non c'è ancora, salva come prima.
let funzioniDbAssenti = false;
const funzioneMancante = e => e && (e.code === "PGRST202" || e.code === "42883" || /Could not find the function/i.test(e.message || ""));
// Versione di ogni movimento aperto (modificato_il letto da leggiMovimentoDb): salvando, il database controlla che nessun altro
// computer l'abbia cambiato nel frattempo (database/28-lavoro-in-contemporanea.sql)
const VERSIONI_MOV = {};
// Risposte del database quando si lavora da più computer insieme → errori con un codice e un messaggio chiaro
function erroreLavoroInsieme(error) {
  const [codice, a, b] = String(error.message || "").split("|");
  let e = null;
  if (codice === "CONFLITTO") e = Object.assign(new Error(`Questa scheda è stata cambiata da ${a} (${b}) mentre la stavi modificando: per non cancellare il suo lavoro le tue modifiche non sono state salvate. Ricarica la pagina e rifalle.`), { code: "CONFLITTO", chi: a, quando: b });
  if (codice === "GIORNATA_ESISTE") e = Object.assign(new Error(`Un altro computer ha appena creato la giornata di questo giorno (#${a}).`), { code: "GIORNATA_ESISTE", idAltra: +a });
  if (codice === "ORDINE_GIA_CARICATO") e = Object.assign(new Error(`Questi articoli dell'ordine risultano già arrivati (forse un collega ha appena fatto lo stesso carico): ${a}.`), { code: "ORDINE_GIA_CARICATO" });
  if (codice === "ORDINE_GIA_PREPARATO") e = Object.assign(new Error(`Nel frattempo un altro computer ha già mandato questi articoli dell'ordine: ${a}. Ricarica la pagina per vedere quanto resta da mandare.`), { code: "ORDINE_GIA_PREPARATO" });
  // (database/63) l'ordine è stato annullato o cambiato da chi l'aveva fatto proprio mentre lo si preparava: il testo è già chiaro
  if (codice === "ORDINE_ANNULLATO" || codice === "ORDINE_CAMBIATO") e = Object.assign(new Error(String(error.message).split("|").slice(1).join("|")), { code: codice });
  // (database/72) sede in cui l'utente ha solo la lettura: il testo è già in italiano
  if (codice === "SEDE_NON_TUA") e = Object.assign(new Error(String(error.message).split("|").slice(1).join("|")), { code: codice });
  if (codice === "QUANTITA_DECIMALE") e = Object.assign(new Error(`Le quantità devono essere numeri interi, senza virgola (${a}).`), { code: "QUANTITA_DECIMALE" });
  // (database/64) un solo inventario in corso per sede
  if (codice === "INVENTARIO_GIA_APERTO") e = Object.assign(new Error(`In ${b || "questa sede"} c'è già un inventario in corso (#${a}): continua a contare in quello, oppure annullalo prima di aprirne un altro.`), { code: codice, idAltro: +a });
  return e || error;
}
// Quantità sempre intere (09/12/2026, database/51): anche le stoffe a metri si contano a numeri interi
const quantitaIntera = q => q == null || Number(q) === Math.trunc(Number(q));
// ---------- Codice di invio unico (11/12/2026, database/70) ----------
// Ogni salvataggio manda un codice unico; se la risposta non arriva (database bloccato o spento) il codice resta "in dubbio"
// e viene riusato: il database riconosce lo stesso invio e non registra il movimento due volte. Il codice è salvato sul
// computer per scheda (pagina + movimento + tipo), così vale anche dopo aver ricaricato la pagina.
function chiaveScheda() {
  const q = new URLSearchParams(location.search);
  const db = q.get("db");
  ["stampa", "modifica", "db"].forEach(k => q.delete(k));
  return location.pathname.split("/").pop() + "|" + (db ? "db=" + db : "nuovo?" + [...q].sort().map(([k, v]) => k + "=" + v).join("&"));
}
const PREFISSO_INVIO = "gestionale.invio:";
const chiaveInvio = tipo => PREFISSO_INVIO + chiaveScheda() + "|" + (tipo || "");
const leggiInvio = tipo => { try { return JSON.parse(localStorage.getItem(chiaveInvio(tipo)) || "null"); } catch { return null; } };
const scriviInvio = (tipo, v) => { try { v ? localStorage.setItem(chiaveInvio(tipo), JSON.stringify(v)) : localStorage.removeItem(chiaveInvio(tipo)); } catch { /* senza memoria (o nelle prove automatiche) vale solo in questa pagina */ } };
const INVII_PAGINA = {};
// nuovoCodiceInvio e rpcConTempo stanno in js/layout.js; qui un ripiego se il file è usato da solo (prove automatiche)
const nuovoCodice = () => typeof nuovoCodiceInvio === "function" ? nuovoCodiceInvio()
  : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === "x" ? r : (r & 3) | 8).toString(16); });
const chiamaDb = (db, nome, args, opz) => typeof rpcConTempo === "function" ? rpcConTempo(db, nome, args, opz) : db.rpc(nome, args);
const rimuoviInvio = k => { try { localStorage.removeItem(k); } catch { /* niente */ } };
// Il codice per questo salvataggio; se l'ultimo invio era rimasto senza risposta, prima chiede al database se era arrivato
async function prendiInvio(db, tipo) {
  const inv = leggiInvio(tipo) || INVII_PAGINA[tipo] || { codice: nuovoCodice(), inDubbio: false, quando: Date.now() };
  if (inv.inDubbio) {
    const { data: gia, error } = await chiamaDb(db, "esito_invio", { p_codice: inv.codice }, { ms: 15000 });
    if (error && error.code === "SERVER_NON_RISPONDE") throw error;
    if (!error && gia) {
      invioConfermato(tipo);
      throw Object.assign(new Error(`Il salvataggio interrotto prima era già arrivato al server (movimento #${gia}): non l'ho registrato una seconda volta. Apri il movimento dall'elenco per controllarlo.`), { code: "GIA_SALVATO", id: +gia });
    }
  }
  INVII_PAGINA[tipo] = inv;
  scriviInvio(tipo, inv);
  return inv;
}
function invioInDubbio(tipo, inv) { INVII_PAGINA[tipo] = { ...inv, inDubbio: true }; scriviInvio(tipo, INVII_PAGINA[tipo]); }
function invioConfermato(tipo) {
  delete INVII_PAGINA[tipo]; scriviInvio(tipo, null);
  if (typeof bozzaSalvata === "function") bozzaSalvata();   // js/bozza-locale.js: il lavoro è sul server, la copia sul computer non serve più
}
// All'apertura di una scheda: gli invii rimasti in dubbio (pagina chiusa o ricaricata dopo un blocco) sono arrivati?
async function controllaInviiInSospeso(db) {
  const pref = PREFISSO_INVIO + chiaveScheda() + "|";
  const chiavi = [];
  try { for (let i = 0; i < localStorage.length; i++) if (localStorage.key(i).startsWith(pref)) chiavi.push(localStorage.key(i)); } catch { return []; }
  const arrivati = [];
  for (const k of chiavi) {
    let inv; try { inv = JSON.parse(localStorage.getItem(k)); } catch { continue; }
    if (!inv || !inv.inDubbio) continue;
    const { data: gia, error } = await chiamaDb(db, "esito_invio", { p_codice: inv.codice }, { ms: 15000 });
    if (!error && gia) { rimuoviInvio(k); arrivati.push(+gia); }
  }
  return arrivati;
}
async function salvaMovimentoDb(db, mov, righe, id) {
  const conVirgola = righe.find(r => !quantitaIntera(r.quantita) || !quantitaIntera(r.quantita_contata));
  if (conVirgola) throw Object.assign(new Error(`Le quantità devono essere numeri interi, senza virgola (${conVirgola.quantita_contata ?? conVirgola.quantita}).`), { code: "QUANTITA_DECIMALE" });
  if (!funzioniDbAssenti) {
    // codice di invio (database/70): resta lo stesso finché il salvataggio non è confermato, anche ricaricando la pagina
    const inv = await prendiInvio(db, mov.tipo);
    const conVersione = { ...mov, _invio: inv.codice, ...(id && VERSIONI_MOV[id] ? { _versione: VERSIONI_MOV[id] } : {}) };
    const { data, error } = await chiamaDb(db, "salva_movimento", { p_id: id || null, p_mov: conVersione, p_righe: righe });
    if (!error) { invioConfermato(mov.tipo); return data; }
    if (error.code === "SERVER_NON_RISPONDE") { invioInDubbio(mov.tipo, inv); throw error; }
    if (!funzioneMancante(error)) throw erroreLavoroInsieme(error);
    funzioniDbAssenti = true;
  }
  return salvaMovimentoVecchio(db, mov, righe, id);
}
async function salvaMovimentoVecchio(db, mov, righe, id) {
  const nuovo = !id;
  // le indicazioni per il database (_versione, _oltre_ok…) non sono colonne
  mov = Object.fromEntries(Object.entries(mov).filter(([k]) => !k.startsWith("_")));
  // senza la funzione del database il numero di bolla vuoto lo calcola la pagina
  if (["ordine_cliente", "scarico_cliente"].includes(mov.tipo) && !mov.numero_documento)
    mov = { ...mov, numero_documento: await prossimaBollaClienteDb(db, mov.sede_id, String(mov.data_bolla || mov.data_movimento || new Date().toISOString()).slice(0, 4)) };
  if (id) {
    const { error } = await db.from("movimenti").update({ ...mov, modificato_il: new Date().toISOString() }).eq("id", id);
    if (error) throw error;
    const { error: e2 } = await db.from("movimenti_righe").delete().eq("movimento_id", id);
    if (e2) throw e2;
  } else {
    const { data: { session } } = await db.auth.getSession();
    const { data, error } = await db.from("movimenti").insert({ ...mov, creato_da: session ? session.user.email : null }).select("id").single();
    if (error) throw error;
    id = data.id;
  }
  if (righe.length) {
    const { error } = await db.from("movimenti_righe").insert(righe.map(r => ({ ...r, movimento_id: id })));
    if (error) {
      // un movimento nuovo senza righe non deve restare: si toglie e si segnala l'errore
      if (nuovo) await db.from("movimenti").delete().eq("id", id);
      throw error;
    }
  }
  return id;
}

// ---------- Ordini da clienti (ordine-cliente.html) ----------
// Prossimo numero di bolla del DDT della sede nell'anno, come nel gestionale attuale: "3/2026".
// La numerazione è una sola per ordini e scarichi a clienti (lo scarico nato da un ordine tiene il numero dell'ordine).
async function prossimaBollaClienteDb(db, sedeId, anno) {
  const { data, error } = await db.from("movimenti").select("numero_documento")
    .in("tipo", ["ordine_cliente", "scarico_cliente"]).eq("sede_id", sedeId).like("numero_documento", `%/${anno}`);
  if (error) throw error;
  const max = (data || []).reduce((m, r) => Math.max(m, parseInt(r.numero_documento, 10) || 0), 0);
  return `${max + 1}/${anno}`;
}

// Scarico della merce di un ordine da cliente (finestra "Vuoi scalare la merce dalla giacenza?" prima del DDT).
// Lo scarico è un movimento "scarico_cliente" Definitivo con le stesse righe, collegate all'ordine con ordine_riga_id:
// così si sa che quell'ordine è già stato scalato e non si scala due volte. Da quale anno di acquisto scalare: da decidere.
async function scaricoDiOrdineDb(db, ordineRigaIds) {
  if (!ordineRigaIds.length) return null;
  const { data, error } = await db.from("movimenti_righe").select("movimento_id, movimenti(id, tipo, stato)").in("ordine_riga_id", ordineRigaIds);
  if (error) throw error;
  const s = (data || []).find(r => r.movimenti && r.movimenti.tipo === "scarico_cliente" && r.movimenti.stato !== "Annullato");
  return s ? s.movimenti.id : null;
}
async function scaricaOrdineClienteDb(db, ordine, righe) {
  // con la funzione del database: scarico + ordine Evaso tutto insieme, e mai due volte
  if (!funzioniDbAssenti) {
    const { data, error } = await chiamaDb(db, "scala_ordine_cliente", { p_ordine: ordine.id }, { cosa: "lo scarico" });
    if (!error) return data;
    if (!funzioneMancante(error)) throw error;
  }
  return salvaMovimentoVecchio(db, {
    tipo: "scarico_cliente", stato: "Definitivo", sede_id: ordine.sede_id, cliente_id: ordine.cliente_id,
    data_movimento: new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10), data_documento: ordine.data_bolla || ordine.data_movimento,
    numero_documento: ordine.numero_documento, data_bolla: ordine.data_bolla, causale: `Scarico dell'ordine da cliente #${ordine.id}`, spese: 0
  }, righe.map(r => ({ articolo_id: r.articoli.id, quantita: +r.quantita, prezzo: +r.prezzo, sconto: +r.sconto || 0, etichette: 0, ordine_riga_id: r.id })));
}

// ---------- Montaggio di articoli (es. calice = nodo in alabastro + coppa), deciso con l'utente il 29/11/2026 ----------
// Nella scheda dell'articolo montato ("Composto da") ci sono i pezzi e quanti ne servono per uno (articoli.componenti).
// I pezzi non si vendono mai da soli: dopo un carico Definitivo che porta dei pezzi si propone di montare
// tutti gli articoli possibili con i pezzi in giacenza (numero modificabile, es. pezzi rotti).
// Restituisce [{ prodotto, componenti: [{ articolo, q, giac, nelCarico }], massimo }] (solo articoli con almeno un pezzo nel carico).
// soloArticoloId: solo quell'articolo composto, con i pezzi già in giacenza (tasto "Monta adesso" della scheda articolo)
async function montaggiPossibiliDb(db, sedeId, righeCarico, soloArticoloId) {
  const { data, error } = await db.from("articoli").select("id, codice, descrizione, barcode, costo_netto, prezzo_vendita_ivato, attivo, componenti").neq("componenti", "[]");
  if (error) { if (/componenti/.test(error.message || "") || error.code === "42703") return []; throw error; }
  const nelCarico = new Map();
  righeCarico.forEach(r => nelCarico.set(r.articolo_id, (nelCarico.get(r.articolo_id) || 0) + +r.quantita));
  const composti = (data || []).filter(a => a.attivo !== false && Array.isArray(a.componenti) && a.componenti.length
    && (soloArticoloId ? a.id === soloArticoloId : a.componenti.some(c => nelCarico.has(c.articolo_id))));
  if (!composti.length) return [];
  const idPezzi = [...new Set(composti.flatMap(a => a.componenti.map(c => c.articolo_id)))];
  const [{ data: pezzi }, { data: giac }] = await Promise.all([
    db.from("articoli").select("id, codice, descrizione, costo_netto").in("id", idPezzi),
    db.from("giacenze").select("articolo_id, quantita").eq("sede_id", sedeId).in("articolo_id", idPezzi)
  ]);
  const P = new Map((pezzi || []).map(x => [x.id, x])), G = new Map((giac || []).map(x => [x.articolo_id, +x.quantita]));
  return composti.map(a => {
    const componenti = a.componenti.map(c => ({ articolo: P.get(c.articolo_id) || { id: c.articolo_id, codice: c.articolo_id, descrizione: "", costo_netto: 0 },
      q: +c.quantita || 1, giac: G.get(c.articolo_id) || 0, nelCarico: nelCarico.get(c.articolo_id) || 0 }));
    return { prodotto: a, componenti, massimo: Math.max(0, Math.floor(Math.min(...componenti.map(c => c.giac / c.q)) + 1e-9)) };
  });
}
// Costo dell'articolo montato: per ora la somma dei pezzi (il calcolo del costo è ancora da decidere con l'utente)
const costoMontato = voce => Math.round(voce.componenti.reduce((s, c) => s + (+c.articolo.costo_netto || 0) * c.q, 0) * 100) / 100;
// Salva il montaggio: +articoli montati (anno del montaggio), −pezzi. voci: [{ voce, n }]. Restituisce l'id del movimento.
async function salvaMontaggioDb(db, sedeId, voci, caricoId, origine = "carico") {
  const oggi = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10), anno = new Date().getFullYear();
  const righe = [];
  voci.filter(x => x.n > 0).forEach(({ voce, n }) => {
    righe.push({ articolo_id: voce.prodotto.id, quantita: n, prezzo: costoMontato(voce), sconto: 0, etichette: n, anno_acquisto: anno });
    voce.componenti.forEach(c => righe.push({ articolo_id: c.articolo.id, quantita: -Math.round(n * c.q * 100) / 100, prezzo: +c.articolo.costo_netto || 0, sconto: 0, etichette: 0 }));
  });
  if (!righe.length) return null;
  return salvaMovimentoDb(db, { tipo: "montaggio", stato: "Definitivo", sede_id: sedeId, data_movimento: oggi, anno_acquisto: anno,
    ordine_collegato_id: caricoId || null, causale: caricoId ? `Montaggio da${origine === "aumento" ? "ll'aumento giacenza" : "l carico"} #${caricoId}` : "Montaggio con i pezzi in giacenza", spese: 0 }, righe);
}
// Finestra "Montaggio" dopo un carico Definitivo. Si risolve quando l'utente ha finito; restituisce true se ha aperto le etichette.
// Tasto "🧩 Monta" nella scheda di un carico o aumento già salvato e Definitivo: compare solo se con i suoi pezzi
// (e quelli in giacenza) si può montare almeno un articolo composto; apre la stessa finestra del salvataggio.
async function tastoMontaggio(movDb, origine) {
  const b = document.getElementById("btnMonta");
  if (!b || !movDb || movDb.stato !== "Definitivo") return;
  const db = await dbPronto;
  const righe = movDb.righe.map(r => ({ articolo_id: r.articolo.id, quantita: +r.quantita }));
  try { if (!(await montaggiPossibiliDb(db, movDb.sede_id, righe)).some(v => v.massimo > 0)) return; } catch (e) { return; }
  if (document.body.classList.contains("in-modifica")) return;
  b.hidden = false;
  // chiusa la finestra si ricarica la pagina (giacenze aggiornate); true = sta già andando alle etichette
  b.onclick = async () => { b.disabled = true; const fatto = await proponiMontaggio(db, movDb.sede_id, righe, movDb.id, origine); if (fatto === false) location.reload(); else if (fatto === null) b.disabled = false; };
}
// origine: "carico" (carico da fornitore) o "aumento" (aumento giacenza, dal 29/11/2026)
async function proponiMontaggio(db, sedeId, righeCarico, caricoId, origine = "carico", soloArticoloId = null) {
  let possibili;
  try { possibili = (await montaggiPossibiliDb(db, sedeId, righeCarico, soloArticoloId)).filter(v => v.massimo > 0); }
  catch (err) { avviso("Non sono riuscito a controllare gli articoli da montare: " + err.message, true); return false; }
  // null = la finestra non si è aperta (niente da montare): chi chiama non deve ricaricare la pagina, se no l'avviso sparisce (09/12/2026)
  if (!possibili.length) { if (soloArticoloId) avviso("Con i pezzi in giacenza in questa sede non si può montare nemmeno un pezzo", true); return null; }
  const e = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const fin = document.createElement("div");
  fin.className = "modal-bg show";
  fin.innerHTML = `<div class="modal" role="dialog" aria-label="Montaggio" style="width:min(820px,100%)">
    <h2>🧩 Montaggio</h2>
    <p>${soloArticoloId ? "Con i pezzi che ci sono in giacenza si può montare questo articolo." : "Con i pezzi arrivati si possono montare questi articoli."} Correggi il numero se qualche pezzo è rotto o non va montato adesso:
      i pezzi usati escono dalla giacenza ed entrano gli articoli montati, con l'anno <b>${new Date().getFullYear()}</b>.</p>
    <div class="table-wrap"><table><thead><tr><th>Articolo montato</th><th>Pezzi (codice x per 1 + arrivati = in giacenza)</th><th class="num">Costo</th><th class="num" style="width:120px">Da montare</th></tr></thead>
    <tbody>${possibili.map((v, i) => `<tr>
      <td><span class="codice">${e(v.prodotto.codice)}</span> <b>${e(v.prodotto.descrizione)}</b></td>
      <td style="font-size:.85rem">${v.componenti.map(c => `${e(c.articolo.codice)} x${c.q} + ${c.nelCarico} = ${c.giac}`).join("<br>")}</td>
      <td class="num" title="Per ora la somma dei pezzi: il calcolo del costo è da decidere">${numero(costoMontato(v))}</td>
      <td class="num"><input type="number" min="0" max="${v.massimo}" step="1" value="${v.massimo}" data-i="${i}" style="width:90px;text-align:right"> <small>max ${v.massimo}</small></td>
    </tr>`).join("")}</tbody></table></div>
    <p id="montEsito" hidden></p>
    <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:16px" id="montTasti">
      <button type="button" class="btn btn-ghost" data-az="no">Non montare adesso</button>
      <button type="button" class="btn btn-primary" data-az="si">🧩 Monta</button>
    </div></div>`;
  document.body.appendChild(fin);
  return new Promise(fatto => {
    fin.addEventListener("click", async ev => {
      const b = ev.target.closest("[data-az]");
      if (!b) return;
      if (b.dataset.az === "no" || b.dataset.az === "chiudi") { fin.remove(); fatto(false); return; }
      if (b.dataset.az === "etichette") { fin.remove(); fatto(true); location.href = "etichette.html?da=sessione"; return; }
      const voci = [...fin.querySelectorAll("input[data-i]")].map(inp => ({ voce: possibili[+inp.dataset.i], n: Math.max(0, Math.floor(+inp.value || 0)) }));
      const troppi = voci.find(x => x.n > x.voce.massimo);
      if (troppi) { avviso(`${troppi.voce.prodotto.codice}: con i pezzi in giacenza se ne possono montare al massimo ${troppi.voce.massimo}`, true); return; }
      if (!voci.some(x => x.n > 0)) { fin.remove(); fatto(false); return; }
      b.disabled = true;
      try {
        const id = await salvaMontaggioDb(db, sedeId, voci, caricoId, origine);
        registra("Montaggio", voci.filter(x => x.n).map(x => `${x.n} × ${x.voce.prodotto.codice}`).join(", ") + ` (movimento #${id})`);
        // etichette degli articoli montati (anno del montaggio, costo cifrato = costo dai pezzi)
        sessionStorage.setItem("etichette", JSON.stringify({ titolo: `Montaggio #${id}`, ritorno: location.pathname.split("/").pop() + location.search,
          righe: voci.filter(x => x.n).map(x => ({ art: { codice: x.voce.prodotto.codice, descr: x.voce.prodotto.descrizione, barcode: x.voce.prodotto.barcode || "",
            costo: costoMontato(x.voce), prezzo: +x.voce.prodotto.prezzo_vendita_ivato || 0 }, n: x.n, anno: new Date().getFullYear() })) }));
        fin.querySelector("#montEsito").hidden = false;
        fin.querySelector("#montEsito").innerHTML = `✅ Montati: <b>${voci.filter(x => x.n).map(x => `${x.n} × ${e(x.voce.prodotto.codice)}`).join(", ")}</b> (movimento #${id}).`;
        fin.querySelectorAll("input[data-i]").forEach(inp => inp.disabled = true);
        fin.querySelector("#montTasti").innerHTML = `<button type="button" class="btn btn-ghost" data-az="chiudi">Chiudi</button>
          <button type="button" class="btn btn-primary" data-az="etichette">🏷️ Stampa etichette dei montati</button>`;
      } catch (err) {
        b.disabled = false;
        avviso("Montaggio non salvato: " + err.message, true);
      }
    });
  });
}
