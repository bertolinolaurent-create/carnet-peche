/* features.js — Bloc 3 : dictée vocale, photos, carte & zones, GPX, import Excel, sauvegarde, hors-ligne.
   La partie "pure" (analyse de texte, lecture de tableaux) est testable sans navigateur. */
(function (root) {
'use strict';

/* =====================================================================
   1. PARTIE PURE
   ===================================================================== */
const strip = s => String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasWord = (t, kw) => new RegExp('(^|[^a-z0-9])' + escRe(kw) + '($|[^a-z0-9])').test(t);

/* ---- nombres en toutes lettres (reconnaissance vocale) ---- */
const UNITS = { zero: 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16 };
const TENS = { vingt: 20, vingts: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60 };
function teenAt(t, k) {
  const w = t[k]; if (w == null) return null;
  if (w === 'dix' && (t[k + 1] === 'sept' || t[k + 1] === 'huit' || t[k + 1] === 'neuf')) return [10 + UNITS[t[k + 1]], 2];
  if (w in UNITS && UNITS[w] >= 1) return [UNITS[w], 1];
  return null;
}
function numAt(t, i) {
  const w = t[i]; if (w == null) return null;
  if (w === 'quatre' && (t[i + 1] === 'vingt' || t[i + 1] === 'vingts')) {
    let v = 80, j = i + 2; const n = teenAt(t, j); if (n && n[0] <= 19) { v += n[0]; j += n[1]; } return [v, j - i];
  }
  if (w in TENS) {
    let v = TENS[w], j = i + 1; if (t[j] === 'et' && (t[j + 1] === 'un' || t[j + 1] === 'une' || t[j + 1] === 'onze')) j++;
    const n = teenAt(t, j); if (n && ((v === 60 && n[0] <= 19) || (v < 60 && n[0] <= 9))) { v += n[0]; j += n[1]; } return [v, j - i];
  }
  const n = teenAt(t, i); if (n) return n; if (w === 'zero') return [0, 1]; return null;
}
function convertWords(text) {
  const t = text.split(/\s+/).filter(Boolean), out = [];
  for (let i = 0; i < t.length;) { const r = numAt(t, i); if (r) { out.push(String(r[0])); i += r[1]; } else out.push(t[i++]); }
  return out.join(' ').replace(/(\d+)\s+virgule\s+(\d+)/g, '$1.$2');
}
const prep = text => convertWords(strip(text).replace(/-/g, ' ').replace(/°/g, ' degres ').replace(/(\d)\s*,\s*(\d)/g, '$1.$2').replace(/[,;:!?]+/g, ' ').replace(/\s+/g, ' ').trim()).replace(/(\d)\s*x\s*(\d)/g, '$1x$2');

const STRATA_KW = { surface: ['stickbait', 'stick bait', 'popper', 'sammy', 'asturie'], artist: ['artist', 'poisson nageur', 'pn', 'jerkbait', 'jerk bait', 'minnow'], souple: ['souple', 'shad', 'slug', 'grattage', 'fond'] };
const SPECIES_RE = [['Loup', /(^|[^a-z])(loups?|bars?)($|[^a-z])/], ['Daurade', /(^|[^a-z])(daurades?|dorades?|dodos?)($|[^a-z])/], ['Seiche', /(^|[^a-z])seiches?($|[^a-z])/]];

const DEF_LURES = {
  models: [{ name: 'Patchinko', kw: ['patchinko', 'patchinco', 'patchinko 2'] }, { name: 'Asturie', kw: ['asturie', 'asturies'] }, { name: 'Dynastic', kw: ['dynastic', 'dynastique'] }, { name: 'Yo-Zuri', kw: ['yozuri', 'yo zuri', 'yoyo', 'yo yo', 'yozouri'] }, { name: 'Mister Joe', kw: ['mister joe', 'mr joe', 'mistere joe', 'mister jo'] }, { name: 'Artist', kw: ['artist'] }, { name: 'Chihuahua', kw: ['chihuahua', 'chiwawa', 'chihuahuas'] }],
  colors: [{ name: 'Blanc', kw: ['blanc'] }, { name: 'Ghost', kw: ['ghost', 'goste'] }, { name: 'Transparent', kw: ['transparent'] }, { name: 'Bleu', kw: ['bleu'] }, { name: 'Jaune fluo', kw: ['jaune fluo'] }, { name: 'Vert', kw: ['vert'] }, { name: 'Sardine', kw: ['sardine'] }, { name: 'Maquereau', kw: ['maquereau'] }, { name: 'Brillant', kw: ['brillant'] }, { name: 'Nacré', kw: ['nacre', 'nacré'] }, { name: 'Pearl', kw: ['pearl', 'perle', 'peurl'] }, { name: 'Lemon', kw: ['lemon', 'citron'] }]
};
const getLures = () => { const x = (S().extras || {}).lures; return x && x.models && x.colors ? x : DEF_LURES; };
function matchList(t, list, many) {
  const items = []; list.forEach(it => [it.name].concat(it.kw || []).forEach(k => { const kk = prep(k); if (kk) items.push([kk, it.name]); })); items.sort((a, b) => b[0].length - a[0].length);
  const found = []; let rest = ' ' + t + ' ';
  items.forEach(([kk, name]) => { const re = new RegExp('(^|[^a-z0-9])' + escRe(kk) + '(?=$|[^a-z0-9])'); const m = re.exec(rest); if (m && !found.some(x => x.name === name)) { found.push({ name, idx: m.index }); rest = rest.slice(0, m.index + m[1].length) + ' '.repeat(kk.length) + rest.slice(m.index + m[1].length + kk.length); } });
  found.sort((a, b) => a.idx - b.idx); return many ? found.map(x => x.name) : (found[0] ? [found[0].name] : []);
}
function parseCatch(text, zones, lures) {
  const t = prep(text), r = { species: null, size: null, weight: null, zoneId: '', zoneName: '', strata: '', bait: [], water: null, wpt: '', lureModel: '', lureColor: '', depthM: null, heard: t };
  let best = Infinity; SPECIES_RE.forEach(([n, re]) => { const m = re.exec(t); if (m && m.index < best) { best = m.index; r.species = n; } });
  let m = /(\d+(?:\.\d+)?)\s*(?:cm|centimetres?)(?![a-z])/.exec(t) || /\btaille\s*(?:de\s*)?(\d+(?:\.\d+)?)/.exec(t); if (m) r.size = parseFloat(m[1]);
  m = /\b(?:point|waypoint|wpt|marque|mark)\s*(?:numero\s*|n\s*)?(\d{1,4})\b/.exec(t); if (m) r.wpt = m[1].padStart(3, '0');
  m = /\beau\b\D{0,14}?(\d{1,2}(?:\.\d+)?)/.exec(t); if (m) r.water = parseFloat(m[1]);
  else { m = /(\d{1,2}(?:\.\d+)?)\s*degres?/.exec(t); if (m && +m[1] >= 5 && +m[1] <= 35) r.water = parseFloat(m[1]); }
  m = /\b(?:poids|pese|pesait|pesant)\s*(?:de\s*)?(\d+(?:\.\d+)?)\s*(kg|kilos?|grammes?|g)?\b/.exec(t) || /(\d+(?:\.\d+)?)\s*(kg|kilos?)\b/.exec(t);
  if (m) { let v = parseFloat(m[1]); const u = m[2] || ''; if (/^g/.test(u) || (!u && v > 20)) v /= 1000; r.weight = +v.toFixed(3); }
  if (r.size == null && r.species) {            // secours : un nombre isolé plausible
    const re = /(?:^|\s)(\d+(?:\.\d+)?)(?=\s|$)/g; let x; while ((x = re.exec(t))) { const before = t.slice(0, x.index).split(' ').pop(); const v = parseFloat(x[1]); if (v >= 10 && v <= 90 && !/^(point|eau|poids|wpt|waypoint|numero|marque|mark|n|prof|profondeur|metre|metres|de|d)$/.test(before) && !new RegExp('^\\s*(degres|kg|kilos?|g)\\b').test(t.slice(x.index + x[0].length))) { r.size = v; break; } }
  }
  if (r.species === 'Loup') { let bi = Infinity; Object.keys(STRATA_KW).forEach(k => STRATA_KW[k].forEach(w => { const re = new RegExp('(^|[^a-z0-9])' + escRe(w) + '($|[^a-z0-9])').exec(t); if (re && re.index < bi) { bi = re.index; r.strata = k; } })); }
  if (r.species === 'Loup') {
    const lu = lures || DEF_LURES; r.lureModel = matchList(t, lu.models, false)[0] || ''; r.lureColor = matchList(t, lu.colors, true).join(' / ');
    m = /\bprof(?:ondeur)?\s*(?:de\s*|d\s*)?(\d+(?:\.\d+)?)(?:\s*(metres?|m|centimetres?|cm)\b)?(?:\s+(\d{1,2})\b)?/.exec(t) || /(\d+(?:\.\d+)?)\s*(metres?)\b(?:\s+(\d{1,2})\b)?/.exec(t);
    if (m) { let v = parseFloat(m[1]); const u = m[2] || ''; if (/^c/.test(u)) v /= 100; else if (m[3] && /^m/.test(u)) v += m[3].length === 1 ? +m[3] / 10 : +m[3] / 100; if (v > 0 && v <= 10) r.depthM = +v.toFixed(2); }
  }
  if (r.species === 'Daurade') { if (/(^|[^a-z])crabes?($|[^a-z])/.test(t)) r.bait.push('crabe'); if (/(^|[^a-z])(vers?|arenicoles?|nereis)($|[^a-z])/.test(t)) r.bait.push('vers'); }
  let bl = 0; (zones || []).forEach(z => (z.kw || []).concat([z.name]).forEach(k => { const kk = prep(k); if (kk && kk.length > bl && hasWord(t, kk)) { bl = kk.length; r.zoneId = z.id; r.zoneName = z.name; } }));
  return r;
}

/* ---- lecture de tableaux Excel (mises en page variées) ---- */
const MONTHS = { jan: 1, janv: 1, fev: 2, fevr: 2, mar: 3, mars: 3, avr: 4, avril: 4, mai: 5, juin: 6, juil: 7, jul: 7, aou: 8, aout: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad2 = n => String(n).padStart(2, '0');
function serialToKey(n) { return new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000).toISOString().slice(0, 10); }
function toDateKey(cell, defaultYear) {
  if (cell == null || cell === '') return null;
  if (cell instanceof Date) return cell.getFullYear() + '-' + pad2(cell.getMonth() + 1) + '-' + pad2(cell.getDate());
  if (typeof cell === 'number') return cell > 20000 && cell < 80000 ? serialToKey(cell) : null;
  const s = strip(cell).trim(); let m;
  if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s))) return m[1] + '-' + m[2] + '-' + m[3];
  if ((m = /^(\d{1,2})[\/\.](\d{1,2})[\/\.](\d{2,4})$/.exec(s))) return (m[3].length === 2 ? '20' + m[3] : m[3]) + '-' + pad2(+m[2]) + '-' + pad2(+m[1]);
  if ((m = /^(\d{1,2})[\s\-]*([a-z]+)\.?$/.exec(s)) && MONTHS[m[2]] && defaultYear) return defaultYear + '-' + pad2(MONTHS[m[2]]) + '-' + pad2(+m[1]);
  return null;
}
function parseWeight(v) {
  if (v == null || v === '') return null; if (typeof v === 'number') return v > 0 ? v : null;
  const m = /^([\d.]+)\s*(kg|kilos?|gr|g)?/.exec(strip(v).replace(',', '.').replace(/\s+/g, '')); if (!m) return null;
  const x = parseFloat(m[1]); if (!(x > 0)) return null; return /^(gr|g)$/.test(m[2] || '') ? x / 1000 : x;
}
function parseHour(v) {
  if (v == null || v === '') return null; if (typeof v === 'number' && v < 1) { const mins = Math.round(v * 1440); return pad2(Math.floor(mins / 60)) + ':' + pad2(mins % 60); }
  const m = /^(\d{1,2})\s*[h:]\s*(\d{2})?/.exec(strip(v).trim()); return m ? pad2(+m[1]) + ':' + (m[2] || '00') : null;
}
const ZONE_SYN = [['planches', 'rouge'], ['abimes', 'rouge'], ['2 voies', 'vert-fonce'], ['parking voile', 'vert-fonce'], ['bassine', 'turquoise'], ['chevaux', 'jaune'], ['gregau', 'violet'], ['greagau', 'violet'], ['ponton', 'violet']];
function zoneFromLieu(lieu, zones) {
  if (!lieu) return null; const t = prep(lieu); let id = null, bl = 0;
  (zones || []).forEach(z => (z.kw || []).forEach(k => { const kk = prep(k); if (kk && kk.length > bl && hasWord(t, kk)) { bl = kk.length; id = z.id; } }));
  if (id) return id;
  for (const [k, z] of ZONE_SYN) if (t.includes(k) && (!zones || zones.some(q => q.id === z))) return z;
  return null;
}
const speciesOf = txt => { const t = strip(txt); return /\b(loups?|bars?)\b/.test(t) ? 'Loup' : /\b(daurades?|dorades?|dodos?)\b/.test(t) ? 'Daurade' : /\bseiches?\b/.test(t) ? 'Seiche' : null; };
const ROLE_LABELS = { date: 'Date', size: 'Taille (cm)', species: 'Espèce', weight: 'Poids', zone: 'Lieu / zone', lure: 'Leurre', wpt: 'Point GPS', hour: 'Heure', notes: 'Notes' };

function detectSheet(rows, sheetName, fileYear) {
  let h = -1;
  for (let i = 0; i < Math.min(rows.length, 12); i++) { const r = rows[i] || []; if (r.some(c => typeof c === 'string' && /^date/.test(strip(c).trim()))) { h = i; break; } }
  if (h < 0) return { name: sheetName, ok: false, reason: 'Aucune colonne « Date » trouvée', headerRow: -1, headers: [], roles: {} };
  const hdr = (rows[h] || []).map(c => (c == null ? '' : String(c).trim())), nh = hdr.map(strip);
  const wide = []; nh.forEach((x, i) => { const m = /^(loup|daurade|dorade|seiche)s?\b.*\b(cm|taille)\b/.exec(x); if (m) wide.push({ col: i, species: speciesOf(m[1]) }); });
  const cfg = { name: sheetName, ok: true, headerRow: h, headers: hdr, defaultYear: fileYear || null, fileYear: fileYear || null, roles: {}, wide, fixedSpecies: null };
  const first = re => { const i = nh.findIndex(x => re.test(x)); return i < 0 ? null : i; };
  cfg.roles.date = first(/^date/);
  if (wide.length) { cfg.layout = 'wide'; return cfg; }
  cfg.layout = 'long';
  cfg.roles.size = first(/^taille/); if (cfg.roles.size == null) cfg.roles.size = nh.findIndex(x => /\bcm\b/.test(x) && !/longueur/.test(x)); if (cfg.roles.size < 0) cfg.roles.size = null;
  cfg.roles.species = first(/esp[eè]ce/); cfg.roles.weight = first(/poids|weight|^kg$/); cfg.roles.zone = first(/lieu|zone|spot|secteur/);
  cfg.roles.lure = first(/leurre|strate/); cfg.roles.wpt = first(/wpt|waypoint|^point/); cfg.roles.hour = first(/heure/); cfg.roles.notes = first(/note|comment|remarque/);
  cfg.lengthCol = first(/^longueur/);
  if (cfg.roles.weight == null) {   // colonne de poids sans titre (ex. « 1,3 kg », « 830 gr »)
    for (let c = 0; c < hdr.length; c++) { if (hdr[c]) continue; const vals = rows.slice(h + 1).map(r => (r || [])[c]).filter(v => v != null && v !== ''); if (vals.length && vals.every(v => typeof v === 'string' && /\d\s*(kg|kilos?|gr?)\b/i.test(v))) { cfg.roles.weight = c; break; } }
  }
  const sp = speciesOf(sheetName) || (cfg.roles.size != null ? speciesOf(hdr[cfg.roles.size]) : null) || (nh.map(speciesOf).find(Boolean) || null);
  cfg.fixedSpecies = cfg.roles.species == null ? sp : null;
  return cfg;
}
function extractSheet(rows, cfg) {
  const out = [], rej = []; let cur = null, lieu = null, grp = {};
  if (!cfg.ok || cfg.roles.date == null) return { catches: out, rejected: rej, warnings: [] };
  const R = cfg.roles, cell = (row, i) => (i == null ? null : row[i]);
  for (let r = cfg.headerRow + 1; r < rows.length; r++) {
    const row = rows[r] || []; if (row.some(c => typeof c === 'string' && /^total/.test(strip(c).trim()))) break;
    const d = toDateKey(row[R.date], cfg.defaultYear); if (d) { cur = d; lieu = null; }
    const common = () => {
      const z = cell(row, R.zone); if (typeof z === 'string' && z.trim()) lieu = z.trim();
      if (cfg.lengthCol != null && typeof row[cfg.lengthCol] === 'string' && row[cfg.lengthCol].trim()) lieu = row[cfg.lengthCol].trim();
      const lure = strip(cell(row, R.lure) || ''); let strata = ''; Object.keys(STRATA_KW).forEach(k => { if (!strata && STRATA_KW[k].some(w => hasWord(lure, w))) strata = k; });
      if (!strata && lieu && /artist/.test(strip(lieu))) strata = 'artist';
      const wp = cell(row, R.wpt);
      return { weight: parseWeight(cell(row, R.weight)), strata, lieu, wpt: wp != null && wp !== '' ? String(wp).replace(/\D/g, '').padStart(3, '0') : '', hhmm: parseHour(cell(row, R.hour)), notes: (cell(row, R.notes) || '') + '' };
    };
    const push = (species, size, srcCol) => {
      if (!cur) { rej.push({ row: r + 1, why: 'date manquante' }); return; }
      const c = common(); const rec = { date: cur, species, size, weight: c.weight, lieu: c.lieu || '', zone: null, strata: species === 'Loup' ? c.strata : '', wpt: c.wpt, hhmm: c.hhmm, notes: c.notes, row: r + 1 };
      if (cfg.fileYear && +cur.slice(0, 4) !== +cfg.fileYear) rec.otherYear = true;
      out.push(rec); (grp[cur + '|' + species] = grp[cur + '|' + species] || { n: 0, decl: 0 }).n++;
    };
    if (cfg.layout === 'wide') { cfg.wide.forEach(w => { const v = row[w.col]; if (typeof v === 'number' && v > 0) push(w.species, v); else if (typeof v === 'string' && v.trim() && !/[a-z]/i.test(v)) { const x = parseFloat(v.replace(',', '.')); if (x > 0) push(w.species, x); else rej.push({ row: r + 1, why: 'taille illisible « ' + v + ' »' }); } }); continue; }
    const v = cell(row, R.size); if (v == null || v === '') continue;
    const x = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
    if (!(x > 0)) { rej.push({ row: r + 1, why: 'taille illisible « ' + v + ' »' }); continue; }
    const sp = R.species != null ? speciesOf(row[R.species]) : cfg.fixedSpecies; if (!sp) { rej.push({ row: r + 1, why: 'espèce inconnue' }); continue; }
    push(sp, x);
  }
  const nb = cfg.headers.findIndex(x => /nombre/.test(strip(x))), warnings = [];
  if (nb >= 0 && cfg.layout === 'long') { // « n en nombre » déclaré sur la 1re ligne de chaque sortie
    const decl = {}; let cd = null;
    for (let r = cfg.headerRow + 1; r < rows.length; r++) { const row = rows[r] || []; if (row.some(c => typeof c === 'string' && /^total/.test(strip(c).trim()))) break; const d = toDateKey(row[R.date], cfg.defaultYear); if (d) cd = d; if (cd && typeof row[nb] === 'number') decl[cd] = row[nb]; }
    Object.keys(decl).forEach(d => { const sp = cfg.fixedSpecies; const got = out.filter(o => o.date === d && (!sp || o.species === sp)).length; if (got && got !== decl[d]) warnings.push(d + ' : ' + decl[d] + ' annoncés, ' + got + ' tailles listées'); });
  }
  return { catches: out, rejected: rej, warnings };
}
const Pure = { strip, convertWords, prep, parseCatch, toDateKey, parseWeight, parseHour, zoneFromLieu, detectSheet, extractSheet, speciesOf, ROLE_LABELS, STRATA_KW };
root.CPFeatures = Pure;
if (typeof module !== 'undefined' && module.exports) module.exports = Pure;
if (typeof document === 'undefined') return;

/* =====================================================================
   2. OUTILS DOM COMMUNS
   ===================================================================== */
const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => [...(r || document).querySelectorAll(s)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CP = root.CP = root.CP || {}; CP.onRender = CP.onRender || [];
const toast = m => CP.toast && CP.toast(m);
const S = () => CP.state;
const _libs = {};
function loadScript(src) { return _libs[src] || (_libs[src] = new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => { delete _libs[src]; rej(new Error('Impossible de charger ' + src)); }; document.head.appendChild(s); })); }
function loadCss(href) { if (!_libs[href]) { _libs[href] = 1; const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; document.head.appendChild(l); } }
const download = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
const today = () => CP.core.dateKey(Date.now());

/* ---- Mode hors-ligne : service worker ---- */
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => {});

/* =====================================================================
   3. DICTÉE VOCALE
   ===================================================================== */
function fillForm(r) {
  ['fLureModel', 'fLureColor', 'fDepth'].forEach(id => { const e = $('#' + id); if (e) e.value = ''; });
  const set = (id, v) => { const e = $('#' + id); if (e && v != null && v !== '') { e.value = v; e.classList.add('filled'); setTimeout(() => e.classList.remove('filled'), 2500); } };
  if (r.species) { set('fSpecies', r.species); $('#fSpecies').dispatchEvent(new Event('change')); }
  set('fSize', r.size); set('fWeight', r.weight); set('fWater', r.water); set('fWpt', r.wpt); if (r.zoneId) set('fZone', r.zoneId); if (r.strata) set('fStrata', r.strata); set('fLureModel', r.lureModel); set('fLureColor', r.lureColor); set('fDepth', r.depthM); if (r.species === 'Daurade') document.querySelectorAll('.fBait').forEach(x => { x.checked = (r.bait || []).includes(x.value); });
  const chips = [r.species, r.size != null ? r.size + ' cm' : null, r.weight ? r.weight + ' kg' : null, r.zoneName, r.lureModel || null, r.lureColor || null, r.depthM != null ? 'prof. ' + String(r.depthM).replace('.', ',') + ' m' : null, r.strata ? { surface: 'surface', artist: 'artist / poisson nageur', souple: 'souple' }[r.strata] : null, r.bait && r.bait.length ? 'appât ' + r.bait.join(' + ') : null, r.wpt ? 'point ' + r.wpt : null, r.water != null ? 'eau ' + r.water + ' °C' : null].filter(Boolean);
  const miss = []; if (!r.species) miss.push('espèce'); if (r.size == null) miss.push('taille'); if (!r.zoneId) miss.push('zone (le GPS sera utilisé)');
  $('#voiceResult').innerHTML = chips.length ? '<b>Compris :</b> ' + chips.map(esc).join(' · ') + (miss.length ? '<br><span style="color:var(--danger)">Manque : ' + miss.join(', ') + '</span>' : '') + '<br>Vérifiez les champs puis appuyez sur « Enregistrer la prise ».' : 'Rien de reconnu. Exemple : « Loup 48 cm, cassure, surface, stickbait, point 14, eau 17 degrés ».';
}
function analyse() { const t = $('#voiceText').value.trim(); if (!t) { toast('Écrivez ou dictez une phrase.'); return; } fillForm(parseCatch(t, S().zones, getLures())); }
function setupVoice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition, btn = $('#btnVoice');
  $('#btnParse').addEventListener('click', analyse);
  $('#voiceText').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); analyse(); } });
  /* Dictée longue : écoute jusqu'à « enregistrer poisson », 8 s de silence, 60 s au total, ou un nouvel appui */
  const KEY = /\benregistre[rz]?\s+(?:le\s+|la\s+|ce\s+)?(?:poisson|prise)\b/i, SIL = 8000, MAXV = 60000;
  let V = null;
  const merge = res => { const parts = []; Array.from(res).forEach(r => { const t = String(r[0].transcript || '').trim(); if (!t) return; if (parts.length && t.toLowerCase().startsWith(parts[parts.length - 1].toLowerCase())) parts[parts.length - 1] = t; else parts.push(t); }); return parts.join(' '); };
  const stopV = (auto) => {
    if (!V) return; const v = V; V = null; clearTimeout(v.sil); clearTimeout(v.cap); try { v.rec.onend = null; v.rec.stop(); } catch (e) {}
    btn.classList.remove('listening'); btn.setAttribute('aria-label', 'Dictée vocale');
    const full = (v.acc + ' ' + v.cur).trim(), hasKey = KEY.test(full), txt = full.replace(KEY, '').replace(/\s+/g, ' ').trim();
    if (!txt) { toast("Rien entendu. Appuyez sur le micro et réessayez."); return; }
    $('#voiceText').value = txt; analyse();
    if (hasKey) {
      if (!(parseFloat(String($('#fSize').value).replace(',', '.')) > 0)) { toast('« Enregistrer poisson » entendu, mais la taille n\'a pas été comprise : rien n\'est enregistré. Complétez puis appuyez sur Enregistrer.'); return; }
      $('#btnSaveCatch').click();
    } else toast('Dictée terminée. Vérifiez puis appuyez sur Enregistrer (ou redictez en finissant par « enregistrer poisson »).');
  };
  const startV = v => {
    const rec = new SR(); v.rec = rec; rec.lang = 'fr-FR'; rec.continuous = true; rec.interimResults = true; rec.maxAlternatives = 1;
    rec.onresult = e => {
      v.cur = merge(e.results); $('#voiceText').value = (v.acc + ' ' + v.cur).trim();
      clearTimeout(v.sil); v.sil = setTimeout(() => stopV(true), SIL);
      if (KEY.test(v.acc + ' ' + v.cur)) stopV(true);
    };
    rec.onerror = e => { if (e.error === 'no-speech' || e.error === 'aborted') return; if (V === v) { toast('Micro : ' + (e.error === 'not-allowed' ? 'autorisation refusée' : e.error) + '. Vous pouvez dicter au clavier.'); stopV(); } };
    rec.onend = () => { if (V !== v) return; v.acc = (v.acc + ' ' + v.cur).trim(); v.cur = ''; try { startV(v); } catch (e) { stopV(); } };   // Android coupe parfois seul : on relance
    rec.start();
  };
  btn.addEventListener('click', () => {
    if (V) { stopV(); return; }
    if (!SR || navigator.onLine === false) { $('#voiceText').focus(); toast(SR ? 'Hors-ligne : utilisez le micro du clavier, puis « Analyser ».' : 'Micro intégré indisponible : utilisez le micro du clavier, puis « Analyser ».'); return; }
    V = { acc: '', cur: '', rec: null, sil: null, cap: null }; btn.classList.add('listening'); btn.setAttribute('aria-label', 'Je vous écoute… appuyez pour arrêter');
    V.sil = setTimeout(() => stopV(true), SIL + 4000); V.cap = setTimeout(() => stopV(true), MAXV);
    try { startV(V); toast('Parlez. Terminez par « enregistrer poisson ».'); } catch (e) { V = null; btn.classList.remove('listening'); }
  });
}

/* =====================================================================
   4. PHOTOS
   ===================================================================== */
async function compress(file, max, q) {
  max = max || 800; q = q || 0.78; let bmp;
  try { bmp = await createImageBitmap(file); } catch (e) { bmp = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = URL.createObjectURL(file); }); }
  const w0 = bmp.width, h0 = bmp.height, sc = Math.min(1, max / Math.max(w0, h0)), w = Math.round(w0 * sc), h = Math.round(h0 * sc), cv = document.createElement('canvas');
  cv.width = w; cv.height = h; cv.getContext('2d').drawImage(bmp, 0, 0, w, h);
  return new Promise((res, rej) => cv.toBlob(b => b ? res({ blob: b, w, h }) : rej(new Error('compression impossible')), 'image/jpeg', q));
}
let pendingPhoto = null;
CP.takePhoto = () => { const id = pendingPhoto; pendingPhoto = null; const p = $('#photoPrev'); if (p) p.innerHTML = ''; return id; };
async function storePhoto(file) { const c = await compress(file); return CP.db.put('photos', { ts: Date.now(), blob: c.blob, w: c.w, h: c.h }).then(id => ({ id, size: c.blob.size })); }
async function removePhotoById(id) { if (id != null) await CP.db.del('photos', id); }
let _urls = [];
function overlay(html, onClose) {
  const o = document.createElement('div'); o.className = 'overlay'; o.innerHTML = '<div class="ovbox">' + html + '</div>';
  const close = () => { o.remove(); onClose && onClose(); }; o.addEventListener('click', e => { if (e.target === o || e.target.closest('[data-close]')) close(); }); document.body.appendChild(o); return { el: o, close };
}
async function openViewer(photoId) {
  const p = await CP.db.get('photos', photoId); if (!p) { toast('Photo introuvable.'); return; }
  const c = S().catches.find(x => x.photoId === photoId), url = URL.createObjectURL(p.blob);
  const cap = c ? esc(c.species) + ' ' + c.size + ' cm · ' + CP.core.fmtDateFr(c.date) : 'Photo du ' + new Date(p.ts).toLocaleDateString('fr-FR');
  const ov = overlay('<img src="' + url + '" alt=""><p>' + cap + '</p><div class="row"><button class="btn danger small" data-del>Supprimer</button><button class="btn ghost small" data-close>Fermer</button></div>', () => URL.revokeObjectURL(url));
  $('[data-del]', ov.el).addEventListener('click', async () => {
    if (!confirm('Supprimer cette photo ?')) return; await removePhotoById(photoId);
    const cc = S().catches.find(x => x.photoId === photoId); if (cc) { cc.photoId = null; await CP.saveCatch(cc); } ov.close(); CP.renderAll();
  });
}
async function renderAlbum() {
  const g = $('#albumGrid'); if (!g || !CP.db) return; _urls.forEach(u => URL.revokeObjectURL(u)); _urls = [];
  const ps = (await CP.db.all('photos')).sort((a, b) => b.ts - a.ts);
  if (!ps.length) { g.className = ''; g.innerHTML = '<p class="muted">Aucune photo. Ajoutez-en avec le bouton Photo d\'une prise, ou l\'icône appareil photo du journal.</p>'; return; }
  g.className = 'album'; g.innerHTML = ps.map(p => { const url = URL.createObjectURL(p.blob); _urls.push(url); const c = S().catches.find(x => x.photoId === p.id); return '<button class="ph" data-ph="' + p.id + '" aria-label="Voir la photo"><img src="' + url + '" alt=""><span>' + (c ? esc(c.species) + ' ' + c.size + ' cm' : '') + '</span></button>'; }).join('');
}
function setupPhotos() {
  $('#fPhoto').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return; try {
      if (pendingPhoto != null) await removePhotoById(pendingPhoto); const r = await storePhoto(f); pendingPhoto = r.id;
      $('#photoPrev').innerHTML = CP.ico('camera', 18) + ' Photo prête (' + Math.round(r.size / 1024) + ' Ko) · <button class="btn ghost small" id="btnPhotoDrop">retirer</button>';
      $('#btnPhotoDrop').addEventListener('click', async () => { await removePhotoById(pendingPhoto); pendingPhoto = null; $('#photoPrev').innerHTML = ''; });
    } catch (er) { toast('Photo impossible : ' + er.message); } e.target.value = '';
  });
  const pick = $('#journalList'), inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*'; inp.hidden = true; document.body.appendChild(inp); let target = null;
  pick.addEventListener('click', async e => {
    const b = e.target.closest('[data-photo]'); if (!b) return; const c = S().catches.find(x => x.id === +b.dataset.photo); if (!c) return;
    if (c.photoId) openViewer(c.photoId); else { target = c; inp.click(); }
  });
  inp.addEventListener('change', async () => {
    const f = inp.files[0]; if (!f || !target) return; try { const r = await storePhoto(f); target.photoId = r.id; await CP.saveCatch(target); toast('Photo ajoutée'); CP.renderAll(); } catch (er) { toast('Photo impossible : ' + er.message); } inp.value = ''; target = null;
  });
  $('#albumGrid').addEventListener('click', e => { const b = e.target.closest('[data-ph]'); if (b) openViewer(+b.dataset.ph); });
  $('.subtabs[data-group="outils"]').addEventListener('click', e => { if (e.target.closest('[data-sub="album"]')) renderAlbum(); });
  CP.onRender.push(() => { if ($('.subview[data-sub="album"]').classList.contains('active')) renderAlbum(); });
}

/* =====================================================================
   5. ZONES, NOTES PRÉDICTIVES ET CARTE
   ===================================================================== */
const SAFETY_RULE = { violet: 'ponton', turquoise: 'vidourle', 'bleu-mer': 'espiguette' };
const LV = { green: '<i class="cd ok"></i>', orange: '<i class="cd pr"></i>', red: '<i class="cd df"></i>' };
function zoneScores(key) {
  const st = S(), sim = CP.similar(15, key), good = sim.list.filter(x => x.score >= 0.4); let src, basis;
  if (sim.hasMeteo && good.length >= 3) { src = good.flatMap(x => x.catches.map(c => [c, x.score])); basis = good.length + ' journées aux conditions semblables'; } else { src = st.catches.map(c => [c, 1]); basis = 'tout votre historique (pas assez de météo comparable)'; }
  const v = {}, dd = {}; src.forEach(([c, w]) => { if (!c.zone) return; (dd[c.zone] = dd[c.zone] || new Set()).add(c.date); const m = CP.core.isMaille(c, st.params), big = (c.species === 'Loup' && c.size >= 45) || (c.species === 'Daurade' && c.size >= 30); v[c.zone] = (v[c.zone] || 0) + w * (m ? 1 : 0.3) * (big ? 1.5 : 1); });
  const mx = Math.max(0, ...Object.values(v)), stars = {}; Object.keys(v).forEach(z => { stars[z] = Math.max(1, Math.ceil(5 * v[z] / mx)); }); const days = {}; Object.keys(dd).forEach(z => { days[z] = dd[z].size; }); return { stars, basis, days };
}
function renderZones() {
  const ul = $('#zoneList'); if (!ul || !CP.state) return; const st = S(); let note = $('#zoneNote'); if (!note) { note = document.createElement('p'); note.id = 'zoneNote'; note.className = 'muted'; ul.parentNode.insertBefore(note, ul); }
  const sc = zoneScores(); let saf = null; try { const B = CP.buildBriefing(CP.targetDay()); saf = B && B.saf; } catch (e) {}
  const tk = CP.targetDay(), isToday = tk === new Date().toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' }); note.textContent = 'Pastilles de sécurité et notes calculées pour ' + (isToday ? "AUJOURD'HUI" : 'DEMAIN') + ' (' + tk.split('-').reverse().join('/') + '). Note de 1 à 5 étoiles d\'après ' + sc.basis + ' ; elle est relative (la meilleure zone a toujours 5 étoiles) et le nombre de journées derrière chaque note est indiqué (moins de 5 journées : peu fiable). « — » = pas encore de prise dans cette zone.';
  ul.innerHTML = st.zones.map(z => {
    const stars = sc.stars[z.id], rule = SAFETY_RULE[z.id] || 'kayak', lv = saf && saf[rule] ? LV[saf[rule].level] + ' ' : '';
    return '<li data-z="' + esc(z.id) + '"><i style="background:' + esc(z.color) + '"></i><div class="zinfo"><b>' + esc(z.name) + '</b>' + (z.provisional ? ' <small class="muted">(à positionner)</small>' : '') + '<div class="zmeta">' + lv + (stars ? '<span class="zstars">' + CP.starsHtml(stars, 5, 14) + ' <small class="' + ((sc.days[z.id] || 0) < 5 ? 'zfew' : 'muted') + '">' + (sc.days[z.id] || 0) + ' j' + ((sc.days[z.id] || 0) < 5 ? ' : peu fiable' : '') + '</small></span>' : '<span class="muted">—</span>') + '</div></div>' +
      '<div class="zbtns"><button class="btn ghost small" data-act="go" aria-label="Voir sur la carte">' + CP.ico('search', 20) + '</button><button class="btn ghost small" data-act="draw" aria-label="Tracer la zone">' + CP.ico('edit', 20) + '</button><button class="btn ghost small" data-act="center" aria-label="Placer le centre">' + CP.ico('pin', 20) + '</button><button class="btn ghost small" data-act="kw" aria-label="Mots-clés vocaux">' + CP.ico('tag', 20) + '</button></div></li>' +
      '<li class="zkw" data-kwfor="' + esc(z.id) + '" hidden><label>Mots-clés vocaux (séparés par des virgules)<input class="field" value="' + esc((z.kw || []).join(', ')) + '"></label>' + (/^z\d+$/.test(z.id) ? '<button class="btn danger small" data-act="delzone">Supprimer cette zone</button>' : '') + '</li>';
  }).join('');
}
let map = null, zoneLayer = null, catchLayer = null, heatLayer = null, HM = { mode: 'w', year: null, sp: 'Loup', spread: 350, pts: false }, base = {}, baseName = 'sat', edit = null, me = null;
async function ensureMap() {
  if (map) { map.invalidateSize(); return map; }
  loadCss('leaflet.css'); await loadScript('leaflet.js'); const el = $('#map'); el.className = 'map'; el.textContent = '';
  map = L.map(el, { zoomControl: true }).setView([43.56, 4.11], 13);
  base.sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Imagerie © Esri' });
  base.plan = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' });
  base[baseName].addTo(map); zoneLayer = L.layerGroup().addTo(map); catchLayer = L.layerGroup().addTo(map);
  heatLayer = makeHeatLayer().addTo(map); await buildHeatBar(); map.on('click', onMapClick); drawMap(); return map;
}
/* ---- Carte des prises : 7 jours (points) | 30 jours / saison / tout (chaleur) ---- */
const spWord = n => HM.sp === 'Daurade' ? 'daurade' + (n > 1 ? 's' : '') : HM.sp === 'both' ? 'prise' + (n > 1 ? 's' : '') : 'loup' + (n > 1 ? 's' : '');
const hmLab = () => HM.mode === 'y' ? 'l\'année ' + HM.year : HM_LAB[HM.mode];
const HM_LAB = { w: '7 derniers jours', m: '30 derniers jours', s: 'la saison', a: 'tout l\'historique' };
function heatCatches() {
  const st = S(), now = Date.now(), np = CP.core.parisParts(now), sy = np.m >= 3 ? np.y : np.y - 1, d0 = sy + '-03-01', d1 = sy + '-12-31';
  const all = st.catches.filter(c => (HM.sp === 'both' ? (c.species === 'Loup' || c.species === 'Daurade') : c.species === HM.sp) && c.lat != null && c.lon != null && isFinite(c.lat) && isFinite(c.lon));
  const f = { w: c => c.ts >= now - 7 * 864e5, m: c => c.ts >= now - 30 * 864e5, s: c => c.date >= d0 && c.date <= d1, a: () => true, y: c => String(c.date || '').slice(0, 4) === String(HM.year) }[HM.mode];
  return { sel: all.filter(f), withGps: all.length, total: st.catches.length };
}
function makeHeatLayer() {
  const Lay = L.Layer.extend({
    onAdd(m) { this._m = m; this._c = L.DomUtil.create('canvas', 'heatcv'); this._c.style.pointerEvents = 'none'; m.getPanes().overlayPane.appendChild(this._c); m.on('moveend zoomend resize', this.redraw, this); this.redraw(); },
    onRemove(m) { m.off('moveend zoomend resize', this.redraw, this); L.DomUtil.remove(this._c); },
    redraw() {
      const m = this._m; if (!m || !this._c) return; const sz = m.getSize(), c = this._c; c.width = sz.x; c.height = sz.y; L.DomUtil.setPosition(c, m.containerPointToLayerPoint([0, 0]));
      const g = c.getContext('2d'); g.clearRect(0, 0, sz.x, sz.y); if (HM.mode === 'w') return;
      const pts = heatCatches().sel; if (!pts.length) return;
      const mpp = 156543.03 * Math.cos(m.getCenter().lat * Math.PI / 180) / Math.pow(2, m.getZoom()), R = Math.max(5, Math.min(70, HM.spread / mpp / 2)), w = Math.ceil(sz.x / 2), h = Math.ceil(sz.y / 2), grid = new Float32Array(w * h), R2 = R * R;
      pts.forEach(p => { const q = m.latLngToContainerPoint([p.lat, p.lon]), px = q.x / 2, py = q.y / 2; if (px < -R || py < -R || px > w + R || py > h + R) return;
        const x0 = Math.max(0, Math.floor(px - R)), x1 = Math.min(w - 1, Math.ceil(px + R)), y0 = Math.max(0, Math.floor(py - R)), y1 = Math.min(h - 1, Math.ceil(py + R));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const d = ((x - px) * (x - px) + (y - py) * (y - py)) / R2; if (d < 1) { const k = 1 - d; grid[y * w + x] += k * k; } } });
      let mx = 1e-6; for (let i = 0; i < grid.length; i++) if (grid[i] > mx) mx = grid[i];
      const off = document.createElement('canvas'); off.width = w; off.height = h; const oc = off.getContext('2d'), im = oc.createImageData(w, h), d = im.data;
      const ST = [[0, 30, 64, 200], [.25, 0, 190, 230], [.5, 250, 230, 40], [.75, 250, 140, 20], [1, 225, 25, 25]];
      for (let i = 0; i < grid.length; i++) { const v = grid[i] / mx; if (v < .06) continue; const u = Math.min(1, (v - .06) / .94); let k = 1; while (k < 4 && u > ST[k][0]) k++; const a = ST[k - 1], b = ST[k], t = (u - a[0]) / (b[0] - a[0]), o = i * 4;
        d[o] = a[1] + (b[1] - a[1]) * t; d[o + 1] = a[2] + (b[2] - a[2]) * t; d[o + 2] = a[3] + (b[3] - a[3]) * t; d[o + 3] = Math.min(200, 60 + v * 260); }
      oc.putImageData(im, 0, 0); g.imageSmoothingEnabled = true; g.drawImage(off, 0, 0, sz.x, sz.y);
    }
  });
  return new Lay();
}
function drawCatches() {
  if (!map || !catchLayer) return; catchLayer.clearLayers(); const r = heatCatches(), st = S();
  if (heatLayer) heatLayer.redraw();
  $('#map').classList.toggle('heatmode', HM.mode !== 'w');
  if (HM.mode === 'w' || HM.pts) r.sel.slice(0, 600).forEach(c => {
    const z = st.zones.find(q => q.id === c.zone), big = HM.mode === 'w';
    const col = z ? z.color : '#888', mk = big ? L.marker([c.lat, c.lon], { icon: L.divIcon({ className: 'ptdot', iconSize: [20, 20], iconAnchor: [10, 10], html: '<span style="background:' + esc(col) + '">' + (c.species === 'Daurade' ? 'D' : 'L') + '</span>' }) }) : L.circleMarker([c.lat, c.lon], { radius: 3, color: c.species === 'Daurade' ? '#111' : '#fff', weight: 1, fillColor: col, fillOpacity: 0.95 });
    mk.bindPopup('<b>' + esc(c.species) + ' ' + (c.size || '?') + ' cm</b><br>' + esc(z ? z.name : 'sans zone') + ' · ' + CP.core.fmtDateFr(c.date) + (c.hhmm ? ' ' + esc(c.hhmm) : '') + '<br><button type="button" class="btn ghost small" data-rmpt="' + c.id + '">Retirer ce point de la carte</button>');
    mk.on('popupopen', e => { const b = e.popup.getElement().querySelector('[data-rmpt]'); if (b) b.onclick = async () => { c.lat = null; c.lon = null; await CP.db.put('prises', c); map.closePopup(); drawMap(); toast('Point retiré (la prise est conservée).'); }; });
    mk.addTo(catchLayer);
  });
  const inf = $('#heatInfo'); if (inf) inf.textContent = r.sel.length ? r.sel.length + ' ' + spWord(r.sel.length) + ' avec position sur ' + hmLab() + (HM.mode === 'w' ? '. Touchez un point.' : HM.mode === 'y' ? '.' : HM.mode === 'm' ? ' : où ça mord en ce moment.' : HM.mode === 'a' ? ' : vos endroits favoris.' : '.') : 'Aucun' + (HM.sp === 'Daurade' ? 'e daurade' : HM.sp === 'both' ? 'e prise' : ' loup') + ' avec position sur ' + hmLab() + '. Les prises enregistrées dans l\'appli avec la localisation autorisée apparaissent ici.';
  const lg = $('#heatLeg'); if (lg) lg.hidden = HM.mode === 'w';
}
async function buildHeatBar() {
  if ($('#heatBar')) return; HM.spread = await CP.db.cfgGet('heatSpread', 350);
  const bar = document.createElement('div'); bar.id = 'heatBar'; bar.className = 'heatbar';
  bar.innerHTML = '<div class="simseg" id="heatSp" role="group" aria-label="Espèce"><button type="button" class="on" data-hsp="Loup">Loup</button><button type="button" data-hsp="Daurade">Daurade</button><button type="button" data-hsp="both">Les deux</button></div>' + '<div class="simseg" id="heatSeg" role="group" aria-label="Période"><button type="button" class="on" data-hm="w">7 jours</button><button type="button" data-hm="m">30 jours</button><button type="button" data-hm="s">Saison</button><button type="button" data-hm="a">Tout</button><select id="heatYear" aria-label="Année"></select></div>' +
    '<label class="heatopt"><input type="checkbox" id="heatCnt"> Chiffres par zone</label><label class="heatopt" id="heatPtsL"><input type="checkbox" id="heatPts"> Points</label>' +
    '<label class="heatopt heatspr" id="heatSprL">Étalement <input type="range" id="heatSpr" min="100" max="600" step="50" value="' + HM.spread + '"></label>' +
    '<div class="heatleg" id="heatLeg" hidden><span>Moins de prises</span><i></i><span>Plus de prises</span></div><div class="muted" id="heatInfo"></div>';
  const m = $('#map'); ($('#mapCtl') || m.parentNode).appendChild(bar);
  const ys = [...new Set(S().catches.map(c => String(c.date || '').slice(0, 4)).filter(y => /^\d{4}$/.test(y)))].sort().reverse(), sel = $('#heatYear');
  sel.innerHTML = '<option value="">Année</option>' + ys.map(y => '<option value="' + y + '">' + y + '</option>').join('');
  sel.onchange = () => { if (!sel.value) return; HM.mode = 'y'; HM.year = sel.value; HM.pts = false; $('#heatPts').checked = false; bar.querySelectorAll('[data-hm]').forEach(x => x.classList.remove('on')); sel.classList.add('on'); upd(); drawMap(); };
  const upd = () => { $('#heatPtsL').hidden = $('#heatSprL').hidden = HM.mode === 'w'; };
  bar.querySelectorAll('[data-hm]').forEach(b => b.onclick = () => { HM.mode = b.dataset.hm; HM.pts = false; sel.value = ''; sel.classList.remove('on'); $('#heatPts').checked = false; bar.querySelectorAll('[data-hm]').forEach(x => x.classList.toggle('on', x === b)); upd(); drawMap(); });
  bar.querySelectorAll('[data-hsp]').forEach(b => b.onclick = () => { HM.sp = b.dataset.hsp; bar.querySelectorAll('[data-hsp]').forEach(x => x.classList.toggle('on', x === b)); drawMap(); });
  $('#heatCnt').onchange = e => $('#map').classList.toggle('nocount', !e.target.checked); $('#map').classList.add('nocount');
  $('#heatPts').onchange = e => { HM.pts = e.target.checked; drawCatches(); };
  $('#heatSpr').oninput = e => { HM.spread = +e.target.value; if (heatLayer) heatLayer.redraw(); };
  $('#heatSpr').onchange = () => CP.db.cfgSet('heatSpread', HM.spread);
  upd();
}
function drawMap() {
  if (!map) return; zoneLayer.clearLayers(); catchLayer.clearLayers(); const st = S(), pts = [];
  st.zones.forEach(z => {
    if (z.polygon && z.polygon.length >= 3) { const ll = z.polygon.map(p => [p.lat, p.lon]); L.polygon(ll, { color: z.color, weight: 2, fillOpacity: 0.35 }).bindTooltip(z.name).addTo(zoneLayer); ll.forEach(p => pts.push(p)); }
    else { L.circleMarker([z.lat, z.lon], { radius: 11, color: z.color, weight: 3, dashArray: '4 3', fillOpacity: 0.25 }).bindTooltip(z.name + (z.provisional ? ' (à positionner)' : '')).addTo(zoneLayer); pts.push([z.lat, z.lon]); }
  });
  /* Chiffre « loups de la saison » au centre de chaque zone (1er mars → 31 décembre ; jusqu'à fin février on garde la saison précédente) */
  const nowP = CP.core.parisParts(Date.now()), sy = nowP.m >= 3 ? nowP.y : nowP.y - 1, d0 = sy + '-03-01', d1 = sy + '-12-31', cnt = {}, tt = { Loup: 0, Daurade: 0 }, noZ = { Loup: 0, Daurade: 0 };
  const nowT = Date.now(), inP = { w: c => c.ts >= nowT - 7 * 864e5, m: c => c.ts >= nowT - 30 * 864e5, s: c => c.date >= d0 && c.date <= d1, a: () => true, y: c => String(c.date || '').slice(0, 4) === String(HM.year) }[HM.mode], spList = HM.sp === 'both' ? ['Loup', 'Daurade'] : [HM.sp];
  st.catches.forEach(c => { if (spList.indexOf(c.species) < 0 || !inP(c)) return; tt[c.species]++; if (c.zone && st.zones.some(z => z.id === c.zone)) { const o = cnt[c.zone] || (cnt[c.zone] = { Loup: 0, Daurade: 0 }); o[c.species]++; } else noZ[c.species]++; });
  st.zones.forEach(z => {
    const o = cnt[z.id] || { Loup: 0, Daurade: 0 }, hex = String(z.color || '#888').replace('#', ''), lum = hex.length === 6 ? (0.299 * parseInt(hex.slice(0, 2), 16) + 0.587 * parseInt(hex.slice(2, 4), 16) + 0.114 * parseInt(hex.slice(4, 6), 16)) : 0, ink = lum > 150 ? '#0f172a' : '#ffffff';
    const rows = spList.filter(k => o[k] > 0), none = !rows.length;
    const html = none ? '<span style="background:' + esc(z.color) + ';color:' + ink + '">0</span>' : '<span class="zc" style="background:' + esc(z.color) + ';color:' + ink + '">' + rows.map(k => '<i><em>' + k + '</em><b>' + o[k] + '</b></i>').join('') + '</span>';
    const w = none ? 44 : 80, h = none ? 44 : rows.length * 18 + 8;
    L.marker([z.lat, z.lon], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'zcount' + (none ? ' zero' : ''), iconSize: [w, h], iconAnchor: [w / 2, h / 2], html }) }).addTo(zoneLayer);
  });
  let cap = $('#mapCaption'); if (!cap) { cap = document.createElement('p'); cap.id = 'mapCaption'; cap.className = 'muted'; $('#map').parentNode.insertBefore(cap, $('#map').nextSibling); }
  const part = k => tt[k] + ' ' + k.toLowerCase() + (tt[k] > 1 ? 's' : '') + (noZ[k] ? ' (dont ' + noZ[k] + ' sans zone)' : '');
  cap.textContent = 'Chiffres par zone = ' + spList.map(part).join(' et ') + ' sur ' + (HM.mode === 's' ? 'la saison (1er mars au 31 décembre ' + sy + ')' : hmLab()) + '.';
  drawCatches();
  if (!drawMap.fitted && pts.length) { drawMap.fitted = true; map.fitBounds(L.latLngBounds(pts).pad(0.15)); }
}
function tools(html) { $('#mapTools').innerHTML = html || ''; $('#mapTools').hidden = !html; }
function startEdit(z, mode) {
  ensureMap().then(() => {
    edit = { id: z.id, mode, pts: [], layer: L.layerGroup().addTo(map) };
    const draw = () => tools(mode === 'poly' ? '<b>Tracer « ' + esc(z.name) + ' »</b> : touchez la carte pour chaque coin (' + edit.pts.length + ' point' + (edit.pts.length > 1 ? 's' : '') + ').<div class="row"><button class="btn small" data-mt="done"' + (edit.pts.length < 3 ? ' disabled' : '') + '>Terminer</button><button class="btn ghost small" data-mt="undo">Retirer le dernier</button><button class="btn ghost small" data-mt="cancel">Annuler</button></div>' : '<b>Centre de « ' + esc(z.name) + ' »</b> : touchez la carte à l\'endroit voulu.<div class="row"><button class="btn ghost small" data-mt="cancel">Annuler</button></div>');
    edit.redraw = draw; draw(); CP.showTab('carte'); $('#map').scrollIntoView({ block: 'center' });
  });
}
function endEdit() { if (edit && edit.layer) edit.layer.remove(); edit = null; tools(''); }
async function commitZone(id, patch) { const zones = S().zones.map(z => z.id === id ? Object.assign({}, z, patch, { provisional: false }) : z); await CP.saveZones(zones); drawMap(); }
function onMapClick(e) {
  if (!edit) return; const z = S().zones.find(q => q.id === edit.id); if (!z) return;
  if (edit.mode === 'center') { commitZone(z.id, { lat: e.latlng.lat, lon: e.latlng.lng }).then(() => { toast('Centre enregistré'); endEdit(); }); return; }
  edit.pts.push({ lat: e.latlng.lat, lon: e.latlng.lng }); edit.layer.clearLayers();
  L.polyline(edit.pts.map(p => [p.lat, p.lon]), { color: z.color, weight: 3 }).addTo(edit.layer); edit.pts.forEach(p => L.circleMarker([p.lat, p.lon], { radius: 5, color: z.color, fillOpacity: 1 }).addTo(edit.layer)); edit.redraw();
}
function setupMap() {
  document.addEventListener('cp:tab', e => { if (e.detail === 'carte') ensureMap().then(() => { setTimeout(() => map.invalidateSize(), 50); drawMap(); }).catch(er => { $('#map').textContent = 'Carte indisponible : ' + er.message; }); });
  $$('[data-map]').forEach(b => b.addEventListener('click', async () => {
    baseName = b.dataset.map; $$('[data-map]').forEach(x => { x.classList.toggle('active', x === b); x.classList.toggle('ghost', x !== b); });
    if (map) { Object.keys(base).forEach(k => map.removeLayer(base[k])); base[baseName].addTo(map); base[baseName].bringToBack(); }
  }));
  $('#mapTools').addEventListener('click', async e => {
    const b = e.target.closest('[data-mt]'); if (!b) return; const a = b.dataset.mt;
    if (a === 'cancel') endEdit(); else if (a === 'undo' && edit) { edit.pts.pop(); edit.layer.clearLayers(); const z = S().zones.find(q => q.id === edit.id); if (edit.pts.length) { L.polyline(edit.pts.map(p => [p.lat, p.lon]), { color: z.color, weight: 3 }).addTo(edit.layer); } edit.redraw(); }
    else if (a === 'done' && edit && edit.pts.length >= 3) { const pts = edit.pts, lat = pts.reduce((s, p) => s + p.lat, 0) / pts.length, lon = pts.reduce((s, p) => s + p.lon, 0) / pts.length; await commitZone(edit.id, { polygon: pts, lat, lon }); toast('Zone enregistrée'); endEdit(); }
    else if (a === 'create') {
      const name = $('#nzName').value.trim(); if (!name) { toast('Donnez un nom à la zone.'); return; }
      const z = { id: 'z' + Date.now(), name, color: $('#nzColor').value, kw: [name.toLowerCase()], lat: map ? map.getCenter().lat : 43.56, lon: map ? map.getCenter().lng : 4.11, polygon: null, provisional: true };
      await CP.saveZones(S().zones.concat([z])); tools(''); startEdit(z, 'poly');
    }
  });
  $('#btnAddZone').addEventListener('click', () => { CP.showTab('carte'); tools('<b>Nouvelle zone</b><label>Nom<input id="nzName" class="field" placeholder="Ex. : Pointe du phare"></label><label>Couleur<input id="nzColor" class="field" type="color" value="#F97316" style="padding:2px"></label><div class="row"><button class="btn small" data-mt="create">Créer et tracer</button><button class="btn ghost small" data-mt="cancel">Annuler</button></div>'); });
  $('#btnLocate').addEventListener('click', async () => {
    const pos = await CP.getPosition(); if (!pos) { toast('Position indisponible (autorisez la localisation).'); return; } await ensureMap();
    if (me) me.remove(); me = L.circleMarker([pos.lat, pos.lon], { radius: 8, color: '#fff', weight: 2, fillColor: '#2563EB', fillOpacity: 1 }).addTo(map); map.setView([pos.lat, pos.lon], Math.max(map.getZoom(), 16));
    const r = CP.core.assignZone(pos, S().zones); if (r) toast('Vous êtes dans / près de : ' + r.zone.name + (r.dist ? ' (' + r.dist + ' m)' : ''));
  });
  const list = $('#zoneList');
  list.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]'); if (!b) return; const li = b.closest('li'), id = (li.dataset.z || li.dataset.kwfor), z = S().zones.find(q => q.id === id); if (!z) return;
    if (b.dataset.act === 'kw') { const k = $('[data-kwfor="' + id + '"]', list); k.hidden = !k.hidden; }
    else if (b.dataset.act === 'draw') startEdit(z, 'poly'); else if (b.dataset.act === 'center') startEdit(z, 'center');
    else if (b.dataset.act === 'go') { CP.showTab('carte'); await ensureMap(); setTimeout(() => { map.invalidateSize(); if (z.polygon) map.fitBounds(L.latLngBounds(z.polygon.map(p => [p.lat, p.lon])).pad(0.3)); else map.setView([z.lat, z.lon], 16); }, 80); }
    else if (b.dataset.act === 'delzone') { if (confirm('Supprimer la zone « ' + z.name + ' » ? Les prises déjà classées gardent leur zone.')) await CP.saveZones(S().zones.filter(q => q.id !== id)); }
  });
  list.addEventListener('change', async e => { const li = e.target.closest('[data-kwfor]'); if (!li) return; const kw = e.target.value.split(',').map(x => x.trim()).filter(Boolean); await CP.saveZones(S().zones.map(z => z.id === li.dataset.kwfor ? Object.assign({}, z, { kw }) : z)); toast('Mots-clés enregistrés'); });
  CP.getMap = () => map; CP.zonesUI = renderZones; CP.zoneScores = zoneScores; CP.onRender.push(() => { renderZones(); drawMap(); });
}

/* =====================================================================
   6. IMPORT GPX
   ===================================================================== */
function parseGpx(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml'); if (doc.querySelector('parsererror')) throw new Error('fichier GPX illisible');
  return [...doc.getElementsByTagName('wpt')].map(w => { const g = n => { const e = w.getElementsByTagName(n)[0]; return e ? e.textContent.trim() : ''; }; const nm = g('name'), t = Date.parse(g('time')); return { lat: parseFloat(w.getAttribute('lat')), lon: parseFloat(w.getAttribute('lon')), name: nm, num: (nm.match(/\d+/) || [''])[0].replace(/^0+(?=\d)/, ''), time: isNaN(t) ? null : t }; }).filter(w => isFinite(w.lat) && isFinite(w.lon));
}
async function importGpx(file) {
  const wpts = parseGpx(await file.text()), st = S(), used = new Set(); let matched = 0, byNum = 0, byTime = 0; const lost = [];
  for (const w of wpts) {
    let c = null;
    if (w.num) c = st.catches.find(x => !used.has(x.id) && x.wpt && x.wpt.replace(/^0+(?=\d)/, '') === w.num && (!w.time || Math.abs(x.ts - w.time) < 36 * 3600000));
    if (c) byNum++;
    if (!c && w.time) { c = st.catches.find(x => !used.has(x.id) && Math.abs(x.ts - w.time) <= 10 * 60000); if (c) byTime++; }
    if (!c) { lost.push(w); continue; }
    used.add(c.id); matched++; c.lat = w.lat; c.lon = w.lon; const r = CP.core.assignZone({ lat: w.lat, lon: w.lon }, st.zones);
    if (r) { c.zone = r.zone.id; c.zoneNote = r.confirm ? 'à confirmer (' + r.dist + ' m)' : ''; } await CP.saveCatch(c);
  }
  $('#gpxReport').innerHTML = '<b>' + wpts.length + ' points lus</b> : ' + matched + ' rapprochés de vos prises (' + byNum + ' par numéro, ' + byTime + ' par heure), ' + lost.length + ' sans prise correspondante' + (lost.length ? ' : ' + lost.slice(0, 12).map(w => esc(w.name || '?')).join(', ') + (lost.length > 12 ? '…' : '') : '') + '.';
  toast(matched + ' prises placées sur la carte'); CP.renderAll();
}

/* =====================================================================
   7. IMPORT EXCEL
   ===================================================================== */
let imp = null;
function summarizeImp() {
  const by = {}; imp.sheets.forEach(s => { if (!s.include) return; s.res.catches.forEach(c => { const d = imp.fix && c.otherYear ? imp.fileYear + c.date.slice(4) : c.date; const k = d.slice(0, 4) + ' · ' + c.species; by[k] = (by[k] || 0) + 1; }); });
  return by;
}
function renderImport() {
  const box = $('#importPreview'); box.className = ''; const hdrOpts = (s, sel) => '<option value="">—</option>' + s.cfg.headers.map((h, i) => '<option value="' + i + '"' + (sel === i ? ' selected' : '') + '>' + esc((i + 1) + '. ' + (h || '(sans titre)')) + '</option>').join('');
  const other = imp.sheets.reduce((n, s) => n + (s.include ? s.res.catches.filter(c => c.otherYear).length : 0), 0), by = summarizeImp(), total = Object.values(by).reduce((a, b) => a + b, 0);
  box.innerHTML = '<p><b>' + esc(imp.fileName) + '</b> · année du fichier : <input id="impYear" class="field" style="width:6em;display:inline-block;min-height:36px" type="number" value="' + (imp.fileYear || '') + '"></p>' +
    imp.sheets.map((s, si) => '<div class="impsheet"><label class="shead"><input type="checkbox" data-inc="' + si + '" ' + (s.include ? 'checked' : '') + (s.cfg.ok ? '' : ' disabled') + '> <span>Feuille « ' + esc(s.cfg.name) + ' » : ' + (s.cfg.ok ? s.res.catches.length + ' prises' + (s.cfg.layout === 'wide' ? ' (colonnes par espèce)' : '') : 'non reconnue') + '</span></label>' +
      '<details ' + (s.cfg.ok ? '' : 'open') + '><summary>Colonnes et détails</summary>' +
      (s.cfg.ok ? (s.cfg.layout === 'long' ? '<div class="grid2">' + Object.keys(ROLE_LABELS).map(r => '<label>' + ROLE_LABELS[r] + '<select class="field" data-sheet="' + si + '" data-role="' + r + '">' + hdrOpts(s, s.cfg.roles[r]) + '</select></label>').join('') +
        (s.cfg.roles.species == null ? '<label>Espèce de la feuille<select class="field" data-sheet="' + si + '" data-role="fixed"><option value="">— à choisir —</option>' + ['Loup', 'Daurade', 'Seiche'].map(x => '<option' + (s.cfg.fixedSpecies === x ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></label>' : '') + '</div>' : '<p class="muted">Colonnes détectées par espèce : ' + s.cfg.wide.map(w => esc(w.species + ' (col. ' + (w.col + 1) + ')')).join(', ') + '.</p>') : '<p class="muted">' + esc(s.cfg.reason || '') + '</p>') +
      (s.res.warnings.length ? '<p class="muted">' + CP.ico('alert', 16) + ' ' + s.res.warnings.slice(0, 8).map(esc).join('<br>' + CP.ico('alert', 16) + ' ') + '</p>' : '') + (s.res.rejected.length ? '<p class="muted">Lignes ignorées : ' + s.res.rejected.slice(0, 8).map(x => 'ligne ' + x.row + ' (' + esc(x.why) + ')').join(', ') + (s.res.rejected.length > 8 ? '…' : '') + '</p>' : '') + '</details></div>').join('') +
    '<div class="item"><b>À importer : ' + total + ' prises</b><br>' + (Object.keys(by).sort().map(k => esc(k) + ' : ' + by[k]).join('<br>') || '<span class="muted">rien de reconnu</span>') + '</div>' +
    (other ? '<label class="warn"><input type="checkbox" id="impFix" ' + (imp.fix ? 'checked' : '') + '> ' + other + ' prises ont une date d\'une autre année que le fichier (' + imp.fileYear + '). Cocher pour les ramener à ' + imp.fileYear + ' (utile si c\'est une faute de frappe).</label>' : '') +
    '<div class="row"><button class="btn" id="btnImpGo"' + (total ? '' : ' disabled') + '>Importer ' + total + ' prises</button><button class="btn ghost" id="btnImpCancel">Annuler</button></div><p class="muted">Les prises déjà présentes (même date, espèce et taille) ne sont pas ajoutées deux fois.</p>';
}
function reparse(si) { const s = imp.sheets[si]; s.res = extractSheet(s.rows, s.cfg); }
async function openExcel(file) {
  const box = $('#importPreview'); box.className = 'placeholder'; box.textContent = 'Lecture du fichier…';
  try {
    await loadScript('xlsx.full.min.js'); const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' }), ym = /(20\d\d)/.exec(file.name), fileYear = ym ? +ym[1] : new Date().getFullYear();
    imp = { fileName: file.name, fileYear, fix: false, sheets: wb.SheetNames.map(n => { const rows = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null, blankrows: true }), cfg = detectSheet(rows, n, fileYear), s = { rows, cfg, include: cfg.ok }; s.res = extractSheet(rows, cfg); return s; }) };
    renderImport();
  } catch (e) { box.className = 'placeholder'; box.textContent = 'Fichier illisible : ' + e.message; }
}
function setupImport() {
  $('#xlsxInput').addEventListener('change', e => { const f = e.target.files[0]; if (f) openExcel(f); e.target.value = ''; });
  const box = $('#importPreview');
  box.addEventListener('change', e => {
    if (!imp) return; const t = e.target;
    if (t.id === 'impYear') { imp.fileYear = +t.value || imp.fileYear; imp.sheets.forEach((s, i) => { s.cfg.defaultYear = imp.fileYear; s.cfg.fileYear = imp.fileYear; reparse(i); }); }
    else if (t.id === 'impFix') imp.fix = t.checked; else if (t.dataset.inc != null) imp.sheets[+t.dataset.inc].include = t.checked;
    else if (t.dataset.role) { const s = imp.sheets[+t.dataset.sheet]; if (t.dataset.role === 'fixed') s.cfg.fixedSpecies = t.value || null; else s.cfg.roles[t.dataset.role] = t.value === '' ? null : +t.value; reparse(+t.dataset.sheet); }
    renderImport();
  });
  box.addEventListener('click', async e => {
    if (e.target.id === 'btnImpCancel') { imp = null; box.className = 'placeholder'; box.textContent = 'Aperçu et correspondance des colonnes'; return; }
    if (e.target.id !== 'btnImpGo' || !imp) return; const st = S(), list = [];
    imp.sheets.forEach(s => { if (!s.include) return; s.res.catches.forEach(c => { let date = c.date; if (imp.fix && c.otherYear) date = imp.fileYear + date.slice(4); list.push(Object.assign({}, c, { date, zone: zoneFromLieu(c.lieu, st.zones) })); }); });
    try { const r = await CP.importPrises({ catches: list }); box.className = 'placeholder'; box.textContent = r.added + ' prises ajoutées, ' + r.dup + ' déjà présentes.'; imp = null; toast(r.added + ' prises ajoutées'); CP.renderAll(); if (r.added && navigator.onLine) { CP.enrichSay('Récupération de la météo…'); CP.enrich(); } }
    catch (er) { toast('Import impossible : ' + er.message); }
  });
}

/* =====================================================================
   8. EXPORT, SAUVEGARDE, RESTAURATION
   ===================================================================== */
function catchRows() {
  const st = S(), zn = id => { const z = st.zones.find(x => x.id === id); return z ? z.name : ''; };
  return st.catches.slice().sort((a, b) => a.ts - b.ts).map(c => ({ 'Date': c.date, 'Heure': c.hhmm || '', 'Espèce': c.species, 'Taille (cm)': c.size, 'Poids (kg)': c.weight != null ? c.weight : '', 'Poids estimé': c.weightEst ? 'oui' : '', 'Zone': zn(c.zone), 'Leurre (strate)': c.strata || '', 'Modèle du leurre': c.lureModel || '', 'Couleur du leurre': c.lureColor || '', 'Profondeur (m)': c.depthM != null ? c.depthM : '', 'Appât (daurade)': c.bait && c.bait.length ? c.bait.join(' + ') : '', 'Eau (°C)': c.water != null ? c.water : '', 'Point GPS': c.wpt || '', 'Courant': c.current || '', 'Vent (km/h)': c.meteo ? Math.round(c.meteo.wind) : '', 'Rafales (km/h)': c.meteo ? Math.round(c.meteo.gust) : '', 'Direction (°)': c.meteo ? Math.round(c.meteo.dir) : '', 'Pression (hPa)': c.meteo ? Math.round(c.meteo.press) : '', 'Âge lune (j)': c.moonAge != null ? c.moonAge : '', 'Latitude': c.lat != null ? c.lat : '', 'Longitude': c.lon != null ? c.lon : '', 'Notes': c.notes || '' }));
}
async function buildXlsx() {
  await loadScript('xlsx.full.min.js'); const st = S(), wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(catchRows()), 'Prises');
  const sess = (await CP.db.all('sessions')).sort((a, b) => a.start - b.start).map(s => ({ 'Début': new Date(s.start).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }), 'Mode': s.mode, 'Durée (min)': s.cpue ? s.cpue.minutes : '', 'Distance (km)': +(s.dist || 0).toFixed(2), 'Étoiles': s.stars, 'Prises maillées': s.cpue ? s.cpue.mailles : '', 'Maillées / heure': s.cpue && s.cpue.perHour != null ? +s.cpue.perHour.toFixed(2) : '', 'Maillées / km': s.cpue && s.cpue.perKm != null ? +s.cpue.perKm.toFixed(2) : '', 'Bredouille': s.blank ? 'oui' : '' }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sess.length ? sess : [{ 'Info': 'Aucune session enregistrée' }]), 'Sessions');
  const years = [...new Set(st.catches.map(c => c.date.slice(0, 4)))].sort(), wp = { loup: st.params.weight.loup, daurade: st.params.weight.daurade }, cum = [];
  years.forEach(y => ['Loup', 'Daurade'].forEach(sp => { const cs = st.catches.filter(c => c.date.slice(0, 4) === y && c.species === sp); if (!cs.length) return; const kg = cs.reduce((t, c) => t + (c.weight > 0 ? c.weight : (CP.core.estWeightKg(sp, c.size, wp) || 0)), 0); cum.push({ 'Année': y, 'Espèce': sp, 'Nombre': cs.length, 'Longueur cumulée (m)': +(cs.reduce((t, c) => t + c.size, 0) / 100).toFixed(2), 'Poids cumulé (kg, en partie estimé)': +kg.toFixed(2) }); }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(cum.length ? cum : [{ 'Info': 'Aucune prise' }]), 'Cumuls');
  return new Blob([XLSX.write(wb, { type: 'array', bookType: 'xlsx' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
async function buildZip() {
  await loadScript('jszip.min.js'); const st = S(), z = new JSZip(), photos = await CP.db.all('photos'), sessions = await CP.db.all('sessions');
  z.file('prises.json', JSON.stringify(st.catches)); z.file('sessions.json', JSON.stringify(sessions));
  z.file('config.json', JSON.stringify({ version: 1, saved: new Date().toISOString(), params: st.params, zones: st.zones, extras: st.extras || {}, fiche: st.fiche || null, blanks: st.blanks || [], preds: st.preds || {}, waterLog: st.waterLog || [], baits: await CP.db.cfgGet('baits', []) }));
  const idx = []; photos.forEach(p => { z.file('photos/' + p.id + '.jpg', p.blob); idx.push({ id: p.id, ts: p.ts, w: p.w, h: p.h }); }); z.file('photos.json', JSON.stringify(idx));
  z.file('prises.xlsx', await buildXlsx());
  return z.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}
async function markSaved(kind) { await CP.db.cfgSet('unsaved', 0); await CP.db.cfgSet('lastBackup', { at: Date.now(), kind }); showBackup(); }
async function showBackup() { const lb = await CP.db.cfgGet('lastBackup', null), n = await CP.db.cfgGet('unsaved', 0); $('#backupStatus').textContent = lb ? 'Dernière sauvegarde : ' + new Date(lb.at).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' }) + ' (' + lb.kind + ')' + (n ? ' · ' + n + ' prise(s) ajoutée(s) depuis.' : '.') : 'Aucune sauvegarde pour l\'instant.' + (n ? ' ' + n + ' prise(s) non sauvegardée(s).' : ''); }
async function shareFile(blob, name, type) {
  const f = new File([blob], name, { type });
  if (navigator.canShare && navigator.canShare({ files: [f] })) { try { await navigator.share({ files: [f], title: name }); return true; } catch (e) { if (e.name === 'AbortError') return false; } }
  download(blob, name); return true;
}
function setupBackup() {
  const stamp = () => today();
  $('#btnExportXlsx').addEventListener('click', async e => { const b = e.target; b.disabled = true; try { download(await buildXlsx(), 'carnet-peche-' + stamp() + '.xlsx'); await markSaved('Excel'); toast('Export Excel prêt'); } catch (er) { toast('Export impossible : ' + er.message); } b.disabled = false; });
  $('#btnExportZip').addEventListener('click', async e => { const b = e.target; b.disabled = true; try { download(await buildZip(), 'carnet-peche-' + stamp() + '.zip'); await markSaved('zip'); toast('Sauvegarde téléchargée'); } catch (er) { toast('Sauvegarde impossible : ' + er.message); } b.disabled = false; });
  $('#btnShareBackup').addEventListener('click', async e => { const b = e.target; b.disabled = true; try { if (await shareFile(await buildZip(), 'carnet-peche-' + stamp() + '.zip', 'application/zip')) { await markSaved('partagée'); toast('Sauvegarde envoyée'); } } catch (er) { toast('Partage impossible : ' + er.message); } b.disabled = false; });
  $('#restoreInput').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      await loadScript('jszip.min.js'); const z = await JSZip.loadAsync(f), pr = JSON.parse(await z.file('prises.json').async('string')), st = S();
      if (!confirm('Remplacer les données de ce téléphone (' + st.catches.length + ' prises) par celles de la sauvegarde (' + pr.length + ' prises) ?')) return;
      const ses = z.file('sessions.json') ? JSON.parse(await z.file('sessions.json').async('string')) : [], cfg = z.file('config.json') ? JSON.parse(await z.file('config.json').async('string')) : {}, idx = z.file('photos.json') ? JSON.parse(await z.file('photos.json').async('string')) : [];
      for (const s of ['prises', 'sessions', 'photos']) await CP.db.clear(s);
      for (const c of pr) await CP.db.put('prises', c); for (const s of ses) await CP.db.put('sessions', s);
      for (const p of idx) { const fl = z.file('photos/' + p.id + '.jpg'); if (fl) await CP.db.put('photos', { id: p.id, ts: p.ts, w: p.w, h: p.h, blob: await fl.async('blob') }); }
      if (cfg.params) await CP.db.cfgSet('params', cfg.params); if (cfg.zones) await CP.db.cfgSet('zones', cfg.zones); if (cfg.extras) await CP.db.cfgSet('extras', cfg.extras); if (cfg.waterLog) { await CP.db.cfgSet('waterLog', cfg.waterLog); } if (cfg.blanks) { await CP.db.cfgSet('blanks', cfg.blanks); } if (cfg.baits) await CP.db.cfgSet('baits', cfg.baits); if (cfg.preds) await CP.db.cfgSet('preds', cfg.preds);
      await CP.reload(); await markSaved('restaurée'); toast('Sauvegarde restaurée : ' + pr.length + ' prises');
    } catch (er) { toast('Restauration impossible : ' + er.message); }
  });
  showBackup(); CP.onRender.push(showBackup);
}

/* =====================================================================
   9. DÉMARRAGE
   ===================================================================== */

/* ===== Appâts : notation en 1 clic, conditions auto, statistiques ===== */
const BAIT_KINDS = { 'Crabes': 'crab', 'Vers du Ponant': 'worm' }, RATE = [{ e: 'Pas bonne', i: 'sad', t: 'Pas bonne' }, { e: 'Bonne', i: 'thumb', t: 'Bonne' }, { e: 'Très bonne', i: 'wow', t: 'Très bonne' }], MIN_PRED = 10, MIN_BUCKET = 3;
let bKind = 'Vers du Ponant', baitsCache = [];
const MOIS_FR = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
function condAt(ts) {
  const C = CP.core, st = S(), tp = st.params.tide, rows = st.forecast || [];
  const ex = C.findExtrema(C.levelSeries(ts - 14 * 3600000, ts + 14 * 3600000, 10, tp, rows)), prev = ex.filter(e => e.t <= ts).pop(), next = ex.find(e => e.t > ts); let phase = null;
  if (prev && next) { if (Math.min(ts - prev.t, next.t - ts) <= 3600000) { const e = ts - prev.t <= next.t - ts ? prev : next; phase = e.type === 'low' ? 'Marée basse' : 'Marée haute'; } else phase = prev.type === 'low' ? 'Marée montante' : 'Marée descendante'; }
  const m = C.meteoAt(rows, ts), mo = C.moonInfo(ts), t = mo.tide || '';
  return { phase, hour: C.parisParts(ts).h, month: C.parisParts(ts).m, wind: m ? Math.round(m.wind) : null, gust: m ? Math.round(m.gust) : null, dir: m ? m.dir : null, press: m ? Math.round(m.press) : null, temp: m ? Math.round(m.temp * 10) / 10 : null, moon: /vives/i.test(t) ? 'Vives-eaux' : /mortes/i.test(t) ? 'Mortes-eaux' : 'Entre les deux', moonAge: mo.age, sea: C.seaAt(st.marine, ts) };
}
const FACTORS = [
  ['Marée', c => c.phase], ['Moment de la journée', c => c.hour < 9 ? 'Tôt le matin (avant 9h)' : c.hour < 12 ? 'Matinée (9h–12h)' : c.hour < 17 ? 'Après-midi (12h–17h)' : 'Soir (après 17h)'],
  ['Vent', c => c.wind == null ? null : c.wind < 10 ? 'Calme (moins de 10 km/h)' : c.wind < 20 ? 'Modéré (10–20 km/h)' : 'Fort (20 km/h et +)'],
  ['Température de l\'air', c => c.temp == null ? null : c.temp < 8 ? 'Froid (moins de 8°)' : c.temp < 15 ? 'Frais (8–15°)' : c.temp < 22 ? 'Doux (15–22°)' : 'Chaud (22° et +)'],
  ['Lune / coefficient', c => c.moon], ['Mois', c => MOIS_FR[c.month - 1]]];
function learn(kind) {
  const L = baitsCache.filter(b => b.kind === kind && b.rate != null && b.cond), out = FACTORS.map(([name, fn]) => { const g = {}; L.forEach(b => { const k = fn(b.cond); if (k == null) return; (g[k] = g[k] || []).push(b.rate); }); return { name, fn, g: Object.entries(g).map(([k, v]) => ({ k, n: v.length, avg: v.reduce((s, x) => s + x, 0) / v.length })).sort((a, b) => b.avg - a.avg) }; });
  return { L, out };
}
function scoreCond(model, c) { const s = []; model.out.forEach(f => { const k = f.fn(c); const r = k == null ? null : f.g.find(x => x.k === k); if (r && r.n >= MIN_BUCKET) s.push(r.avg / 2); }); return s.length >= 2 ? Math.round(100 * s.reduce((a, b) => a + b, 0) / s.length) : null; }
const hh = h => h + 'h';
function renderBaitAdvice() {
  const box = $('#baitAdvice'); if (!box || !CP.state) return; const C = CP.core, st = S(), model = learn(bKind), n = model.L.length, today = C.dateKey(Date.now()); let out = '';
  if (n < MIN_PRED) {
    out = '<p>Pas encore assez de récoltes notées pour <b>' + bKind + '</b> : <b>' + n + ' / ' + MIN_PRED + '</b>. Notez chaque sortie, les prévisions personnalisées arrivent après ' + MIN_PRED + ' notes.</p><div class="sr-bar"><i style="width:' + Math.round(100 * n / MIN_PRED) + '%"></i></div><h3>En attendant : repères de marée basse</h3>';
    for (let i = 0; i < 3; i++) { const key = C.addDays(today, i), B = CP.buildBriefing(key), k = B.tt && B.tt.keys; out += '<div class="item"><b>' + (['Aujourd\'hui', 'Demain', 'Après-demain'][i]) + '</b> <small class="muted">' + C.fmtDateFr(key) + '</small><br>' + (k && k.basse ? 'Marée basse vers <b>' + C.fmtTime(k.basse) + '</b>' + (B.sum ? ' · vent ' + Math.round(B.sum.wind) + ' km/h' : '') : '<span class="muted">Pas de marée basse nette estimée.</span>') + '</div>'; }
  } else {
    out = '<p class="muted">D\'après vos ' + n + ' récoltes de ' + bKind + ' et les prévisions.</p>';
    for (let i = 0; i < 3; i++) {
      const key = C.addDays(today, i), d0 = C.dayStartMs(key), hrs = []; for (let h = 6; h <= 21; h++) { const ts = d0 + h * 3600000 + 1800000; if (ts < Date.now() - 1800000) continue; const sc = scoreCond(model, condAt(ts)); if (sc != null) hrs.push({ h, sc }); }
      hrs.sort((a, b) => b.sc - a.sc); const top = hrs.slice(0, 3).sort((a, b) => a.h - b.h);
      out += '<div class="item"><b>' + (['Aujourd\'hui', 'Demain', 'Après-demain'][i]) + '</b> <small class="muted">' + C.fmtDateFr(key) + '</small><br>' + (top.length ? top.map(x => '<span class="chip ' + (x.sc >= 66 ? 'g' : x.sc >= 40 ? 'y' : 'r') + '">' + hh(x.h) + ' · ' + x.sc + ' %</span>').join(' ') : '<span class="muted">Pas de prévision exploitable (connectez-vous une fois).</span>') + '</div>';
    }
    out += '<p class="muted">Le pourcentage compare les conditions prévues à celles de vos meilleures récoltes. Il s\'affine à chaque note.</p>';
  }
  box.className = ''; box.innerHTML = out;
}
function renderBaitStats() {
  const box = $('#baitStats'); if (!box) return; const model = learn(bKind);
  if (!model.L.length) { box.className = 'placeholder'; box.textContent = 'Les statistiques apparaîtront dès votre première récolte notée.'; return; }
  const tot = [0, 0, 0]; model.L.forEach(b => tot[b.rate]++);
  box.className = ''; box.innerHTML = '<div class="bigrow">' + RATE.map((r, i) => '<div class="bigstat"><div class="bs-sp">' + r.e + ' ' + r.t + '</div><div class="bs-n">' + tot[i] + '</div></div>').join('') + '</div>' +
    model.out.map(f => f.g.length ? '<h3>' + f.name + '</h3>' + f.g.map((x, i) => { const p = Math.round(100 * x.avg / 2); return '<div class="stratarow"><div class="sr-top"><span>' + (i === 0 && x.n >= MIN_BUCKET ? '<span class="pkstar">' + CP.ico('star', 14) + '</span> ' : '') + esc(x.k) + '</span><b>' + p + ' %</b></div><div class="sr-bar"><i style="width:' + p + '%"></i></div><small class="muted">' + x.n + ' récolte' + (x.n > 1 ? 's' : '') + (x.n < MIN_BUCKET ? ' · trop peu pour conclure' : '') + '</small></div>'; }).join('') : '').join('') +
    '<p class="muted">100 % = toutes les récoltes dans ces conditions étaient « très bonnes ». L\'étoile marque les meilleures conditions (3 récoltes minimum).</p>';
}
async function renderBaits() {
  if (!$('#baitAdvice')) return; baitsCache = await CP.db.cfgGet('baits', []);
  const pl = $('#bPlaces'); if (pl) pl.innerHTML = [...new Set(baitsCache.map(b => b.place).filter(Boolean))].map(n => '<option value="' + esc(n) + '">').join('');
  renderBaitAdvice(); renderBaitStats();
}
function initBaits() {
  if (!$('#bKind')) return; const p2 = n => String(n).padStart(2, '0');
  const setNow = () => { const d = new Date(); $('#bDate').value = d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); $('#bTime').value = p2(d.getHours()) + ':' + p2(d.getMinutes()); }; setNow();
  $('#bKind').addEventListener('click', e => { const b = e.target.closest('[data-kind]'); if (!b) return; bKind = b.dataset.kind; $$('#bKind button').forEach(x => x.classList.toggle('active', x === b)); renderBaits(); });
  document.addEventListener('click', async e => {
    const r = e.target.closest('.rate'); if (r && $('#bKind')) {
      const kind = r.dataset.kind; bKind = kind; $$('#bKind button').forEach(x => x.classList.toggle('active', x.dataset.kind === kind)); const rate = +r.dataset.rate, date = $('#bDate').value, hhmm = $('#bTime').value || '00:00', ts0 = new Date(date + 'T' + hhmm).getTime(), ts = isNaN(ts0) ? Date.now() : ts0, cond = condAt(ts);
      const list = await CP.db.cfgGet('baits', []); list.push({ id: Date.now(), ts, date, hhmm, kind, rate, cond, place: $('#bPlace').value.trim(), notes: $('#bNotes').value.trim() });
      await CP.db.cfgSet('baits', list); const n = (await CP.db.cfgGet('unsaved', 0)) + 1; await CP.db.cfgSet('unsaved', n);
      $('#bNotes').value = ''; setNow(); toast(kind + ' : ' + RATE[rate].e + ', enregistré'); renderBaits(); return;
    }
    if (e.target.closest('#btnBaitUndo')) { const list = await CP.db.cfgGet('baits', []); const i = list.length - 1; if (i < 0) { toast('Aucune note à annuler.'); return; } list.splice(i, 1); await CP.db.cfgSet('baits', list); toast('Dernière note annulée'); renderBaits(); }
  });
  CP.onRender.push(renderBaits); renderBaits();
  document.querySelector('.subtabs[data-group="outils"] [data-sub="appats"]').addEventListener('click', renderBaits); document.querySelector('#tabbar [data-tab="outils"]').addEventListener('click', renderBaits);
}
function init() { initBaits();
  setupVoice(); setupLureCfg(); setupPhotos(); setupMap(); setupImport(); setupBackup();
  $('#gpxInput').addEventListener('change', async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { await importGpx(f); } catch (er) { $('#gpxReport').textContent = 'Import GPX impossible : ' + er.message; } });
  renderZones(); initCalib(); initBlanks(); initFill();
}

/* ===== Sorties sans prise passées + calibrage de la marée ===== */
function parisOffsetMs(utcMs) { const p = CP.core.parisParts(utcMs); return (((p.h - new Date(utcMs).getUTCHours()) + 36) % 24 - 12) * 3600000; }
function parseTideCsv(text, tz) {
  const lines = text.replace(/\r/g, '').split('\n').filter(l => l.trim()), out = [];
  for (const l of lines) {
    const dm = l.match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::\d{2})?(Z)?|(\d{2})\/(\d{2})\/(\d{4})[ T](\d{2}):(\d{2})/);
    if (!dm) continue; let y, mo, d, h, mi;
    if (dm[1]) { y = +dm[1]; mo = +dm[2]; d = +dm[3]; h = +dm[4]; mi = +dm[5]; } else { d = +dm[7]; mo = +dm[8]; y = +dm[9]; h = +dm[10]; mi = +dm[11]; }
    let ms = Date.UTC(y, mo - 1, d, h, mi); if (tz === 'local' && !dm[6]) ms -= parisOffsetMs(ms);
    const tail = l.slice(l.indexOf(dm[0]) + dm[0].length).replace(/^[\sZ]+/, ''), sep = /[;\t]/.test(tail) ? /[;\t]/ : /,/, rest = tail.split(sep).map(s => parseFloat(s.trim().replace(',', '.'))).filter(v => isFinite(v));
    if (!rest.length) continue; out.push({ t: ms, v: rest[0] });
  }
  if (out.length > 5) { const vs = out.map(o => o.v), span = Math.max.apply(null, vs) - Math.min.apply(null, vs), k = span < 5 ? 100 : 1; return out.map(o => ({ t: o.t, cm: o.v * k })); }   // étendue < 5 : mètres -> cm
  return [];
}
let calibData = [];
function initCalib() {
  if (!$('#calibFile')) return; const refresh = () => { const tp = CP.state.params.tide, ci = tp.calibInfo; $('#calibState').innerHTML = tp.calibrated && ci ? CP.ico('check', 16) + ' Modèle calibré sur ' + Math.round((ci.to - ci.from) / 86400000) + ' jours de mesures (' + new Date(ci.from).toLocaleDateString('fr-FR') + ' à ' + new Date(ci.to).toLocaleDateString('fr-FR') + '), écart moyen ' + ci.rms.toFixed(1).replace('.', ',') + ' cm (avant : ' + ci.rms0.toFixed(1).replace('.', ',') + ' cm).' : CP.ico('alert', 16) + ' Modèle non calibré (valeurs par défaut).'; }; refresh(); CP.onRender.push(refresh);
  const read = async () => { const f = $('#calibFile').files[0]; if (!f) return; calibData = parseTideCsv(await f.text(), $('#calibTz').value); $('#btnCalib').disabled = calibData.length < 240; $('#calibPreview').textContent = calibData.length ? calibData.length + ' mesures lues, du ' + new Date(calibData[0].t).toLocaleDateString('fr-FR') + ' au ' + new Date(calibData[calibData.length - 1].t).toLocaleDateString('fr-FR') + (calibData.length < 240 ? ' : trop peu (minimum 10 jours).' : '.') : 'Fichier non reconnu : il faut une colonne date/heure puis une colonne hauteur (m ou cm).'; };
  $('#calibFile').addEventListener('change', read); $('#calibTz').addEventListener('change', read);
  $('#btnCalib').addEventListener('click', async () => {
    const C = CP.core, st = CP.state; $('#btnCalib').disabled = true; $('#calibPreview').textContent = 'Calcul en cours…';
    let press = []; try { const rows = await C.fetchArchive(st.params.lat, st.params.lon, C.dateKey(calibData[0].t), C.dateKey(calibData[calibData.length - 1].t)); press = rows.map(r => ({ t: r.t, press: r.press })); } catch (e) { /* sans pression */ }
    const r = C.fitTide(calibData, press, st.params.tide);
    if (!r.ok) { $('#calibPreview').textContent = r.reason; $('#btnCalib').disabled = false; return; }
    if (r.rms > r.rms0 * 0.9) { $('#calibPreview').textContent = 'Le calibrage n\'améliore pas l\'écart (' + r.rms.toFixed(1) + ' cm contre ' + r.rms0.toFixed(1) + ' cm) : modèle conservé.'; $('#btnCalib').disabled = false; return; }
    Object.assign(st.params.tide, { amp: r.amp, lag: r.lag, baro: r.baro, calibrated: true, calibInfo: { n: r.n, from: r.from, to: r.to, rms: r.rms, rms0: r.rms0, usedPressure: r.usedPressure } });
    await CP.db.cfgSet('params', st.params); $('#calibPreview').textContent = 'Calibrage enregistré' + (r.usedPressure ? '' : ' (sans correction de pression : connexion absente)') + '.'; refresh(); CP.renderAll && CP.renderAll(); CP.toast && CP.toast('Marée calibrée');
  });
  $('#btnCalibReset').addEventListener('click', async () => { const st = CP.state, d = CP.core.DEFAULTS.tide; Object.assign(st.params.tide, { amp: { ...d.amp }, lag: { ...d.lag }, baro: d.baro, calibrated: false, calibInfo: null }); await CP.db.cfgSet('params', st.params); refresh(); CP.renderAll && CP.renderAll(); });
}

/* ===== Compléter les prises existantes (zone, leurre, heure) + sorties sans prise passées ===== */
let fillPlan = null;
const normZ = s => strip(String(s || '')).replace(/[^a-z0-9]+/g, ' ').trim();
function zoneIdFromText(txt, zones) { if (!txt) return null; const t = normZ(txt); const exact = zones.find(z => normZ(z.name) === t); if (exact) return exact.id; const part = zones.find(z => normZ(z.name).includes(t) || t.includes(normZ(z.name))); return part ? part.id : zoneFromLieu(txt, zones); }
function dateFromCell(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' && v > 30000 && v < 80000) { const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0'); }
  const s = String(v).trim(); let m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/); if (m) return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[1] + '-' + m[2] + '-' + m[3] : null;
}
function strataFromText(t) { const s = strip(String(t || '')); if (!s) return ''; if (/surface/.test(s)) return 'surface'; if (/artist|nageur/.test(s)) return 'artist'; if (/souple|fond/.test(s)) return 'souple'; let r = ''; Object.keys(STRATA_KW).forEach(k => { if (!r && STRATA_KW[k].some(w => hasWord(s, w))) r = k; }); return r; }
function planFill(wb) {
  const st = CP.state, C = CP.core, plan = { days: [], blanks: [], nz: 0, ns: 0, nh: 0, nc: 0, noDay: 0, badZone: [] };
  const ws = wb.Sheets['Journées à compléter'];
  if (ws) { const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null }); rows.slice(1).forEach(r => {
    const date = dateFromCell(r[0]); if (!date) return; const zt = r[6] != null ? String(r[6]).trim() : '', lt = r[7] != null ? String(r[7]).trim() : '', ht = r[8];
    if (!zt && !lt && (ht == null || ht === '')) return; const hh = parseHour(ht), zid = zt ? zoneIdFromText(zt, st.zones) : null, sk = strataFromText(lt);
    if (zt && !zid) plan.badZone.push(zt); const list = st.catches.filter(c => c.date === date); if (!list.length) { plan.noDay++; return; }
    const ch = []; list.forEach(c => { const o = { c }; if (zid && !c.zone) { o.zone = zid; plan.nz++; } if (sk && c.species === 'Loup' && !c.strata) { o.strata = sk; plan.ns++; } if (hh && (!c.hhmm || c.hourEst)) { o.hhmm = hh; plan.nh++; } if (o.zone || o.strata || o.hhmm) { ch.push(o); } });
    if (ch.length) plan.days.push({ date, ch }); }); }
  const wb2 = wb.Sheets['Sorties sans prise'];
  if (wb2) { const rows = XLSX.utils.sheet_to_json(wb2, { header: 1, raw: true, defval: null }); const seen = new Set((st.blanks || []).map(b => b.date)); rows.slice(1).forEach(r => { const date = dateFromCell(r[0]); if (!date || seen.has(date) || st.catches.some(c => c.date === date)) return; seen.add(date); plan.blanks.push({ date, hhmm: parseHour(r[1]) || '08:00' }); }); }
  plan.nc = new Set(plan.days.flatMap(d => d.ch.map(o => o.c.id))).size; return plan;
}
function initFill() {
  const inp = $('#fillInput'); if (!inp) return; const prev = $('#fillPreview'), go = $('#btnFillGo');
  inp.addEventListener('change', async () => {
    const f = inp.files[0]; if (!f) return; go.disabled = true; fillPlan = null; setTimeout(() => { inp.value = ''; }, 0);
    try { await loadScript('xlsx.full.min.js'); const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' }); const p = planFill(wb); fillPlan = p;
      prev.className = ''; prev.innerHTML = '<b>Aperçu</b><ul class="kv"><li>' + p.nc + ' prise' + (p.nc > 1 ? 's' : '') + ' complétée' + (p.nc > 1 ? 's' : '') + ' (' + p.days.length + ' journée' + (p.days.length > 1 ? 's' : '') + ')</li><li>Zones ajoutées : <b>' + p.nz + '</b> · leurres : <b>' + p.ns + '</b> · heures : <b>' + p.nh + '</b></li><li>Sorties sans prise à ajouter : <b>' + p.blanks.length + '</b></li>' + (p.noDay ? '<li class="muted">' + p.noDay + ' date(s) sans prise dans l\'appli (ignorées)</li>' : '') + (p.badZone.length ? '<li class="muted">Zones non reconnues : ' + esc([...new Set(p.badZone)].join(', ')) + '</li>' : '') + '</ul><p class="muted">Seules les cases vides sont remplies. Rien n\'est écrasé.</p>';
      go.disabled = !(p.nc || p.blanks.length);
    } catch (e) { prev.className = 'placeholder'; prev.textContent = 'Fichier illisible : ' + e.message; }
  });
  go.addEventListener('click', async () => {
    if (!fillPlan) return; go.disabled = true; const p = fillPlan, C = CP.core, st = CP.state; prev.textContent = 'Application en cours…';
    for (const d of p.days) for (const o of d.ch) { const c = o.c; if (o.zone) c.zone = o.zone; if (o.strata) c.strata = o.strata; if (o.hhmm) { const [h, m] = o.hhmm.split(':').map(Number); c.hhmm = o.hhmm; c.hourEst = false; c.ts = C.dayStartMs(c.date) + h * 3600000 + m * 60000; c.meteo = null; c.moonAge = C.moonInfo(c.ts).age; } await CP.db.put('prises', c); }
    let nb = 0; for (const b of p.blanks) { const [h, m] = b.hhmm.split(':').map(Number); if (await CP.addBlank(C.dayStartMs(b.date) + h * 3600000 + m * 60000)) nb++; }
    st.catches.sort((a, b) => b.ts - a.ts); fillPlan = null; prev.textContent = p.nc + ' prises complétées, ' + nb + ' sorties sans prise ajoutées.'; toast('Prises complétées'); CP.renderAll && CP.renderAll(); CP.enrich && CP.enrich();
  });
}
function initBlanks() {
  const b = $('#btnAddBlank'); if (!b) return; $('#blDate').value = CP.core.dateKey(Date.now() - 86400000);
  b.addEventListener('click', async () => { const d = $('#blDate').value, h = ($('#blTime').value || '08:00').split(':'); if (!d) return; const ts = CP.core.dayStartMs(d) + (+h[0]) * 3600000 + (+h[1]) * 60000; const ok = await CP.addBlank(ts); CP.toast && CP.toast(ok ? 'Sortie sans prise ajoutée' : 'Ce jour a déjà une prise ou une sortie'); if (ok && CP.enrich) CP.enrich(); });
}
if (CP.ready) init(); else document.addEventListener('cp:ready', init, { once: true });

/* ===== Mes leurres et couleurs (mots-clés pour la dictée) ===== */
function setupLureCfg() {
  const box = $('#lureCfg'); if (!box) return;
  const save = async lu => { const S0 = S(); S0.extras = S0.extras || {}; S0.extras.lures = lu; await CP.db.cfgSet('extras', S0.extras); };
  const kwOf = s => String(s || '').split(',').map(x => x.trim()).filter(Boolean);
  const render = () => {
    const lu = JSON.parse(JSON.stringify(getLures()));
    const sec = (key, title) => '<h3>' + title + '</h3><ul class="lurelist">' + lu[key].map((it, i) => '<li><b>' + esc(it.name) + '</b><input class="field" data-k="' + key + '" data-i="' + i + '" value="' + esc((it.kw || []).join(', ')) + '" aria-label="Mots-clés de ' + esc(it.name) + '" placeholder="mots dits à voix haute, séparés par des virgules"><button class="btn ghost small" data-del="' + key + ':' + i + '" aria-label="Supprimer ' + esc(it.name) + '">' + CP.ico('ban', 18) + '</button></li>').join('') + '</ul>' +
      '<div class="row"><input class="field" id="lcN_' + key + '" placeholder="Nouveau nom" maxlength="30"><input class="field" id="lcK_' + key + '" placeholder="mots-clés (virgules)"><button class="btn small" data-add="' + key + '">' + CP.ico('plus', 16) + ' Ajouter</button></div>';
    box.innerHTML = sec('models', 'Modèles') + sec('colors', 'Couleurs') + '<div class="row"><button class="btn ghost small" id="lcReset">Remettre la liste de départ</button></div>';
    box.querySelectorAll('input[data-k]').forEach(inp => inp.addEventListener('change', async () => { const l2 = JSON.parse(JSON.stringify(getLures())); l2[inp.dataset.k][+inp.dataset.i].kw = kwOf(inp.value); await save(l2); toast('Mots-clés enregistrés'); }));
    box.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => { const [k, i] = b.dataset.del.split(':'); const l2 = JSON.parse(JSON.stringify(getLures())); l2[k].splice(+i, 1); await save(l2); render(); }));
    box.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', async () => { const k = b.dataset.add, n = $('#lcN_' + k).value.trim(); if (!n) { toast('Indiquez un nom.'); return; } const l2 = JSON.parse(JSON.stringify(getLures())); l2[k].push({ name: n, kw: kwOf($('#lcK_' + k).value) }); await save(l2); render(); toast('Ajouté : ' + n); }));
    $('#lcReset').addEventListener('click', async () => { if (!confirm('Remettre les listes de départ ? Vos ajouts seront perdus.')) return; await save(JSON.parse(JSON.stringify(DEF_LURES))); render(); });
  };
  render(); CP.onRender.push(() => { if (!box.contains(document.activeElement)) render(); });
}
})(typeof window !== 'undefined' ? window : globalThis);
