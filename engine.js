/* engine.js — Bloc 2 : IndexedDB, étoiles, poids, météo, lune, niveau d'eau, CPUE, session.
   La partie "cœur" (calculs) est pure et testable ; la partie DOM n'est activée que dans un navigateur. */
(function (root) {
'use strict';

/* ============ 1. PARAMÈTRES PAR DÉFAUT (tous modifiables dans Outils > Réglages) ============ */
const DEFAULTS = {
  maille: { loup: 30, daurade: 23 },
  big: { loup: 45, daurade: 30 },                         // seuil « gros poisson » (cm) pour les stats de tailles
  simMin: 70,                                           // seuil de ressemblance (%) des jours semblables affichés
  weight: { loup: { a: 0.0080, b: 3.03 }, daurade: { a: 0.0166, b: 2.98 } },   // W(g) = a * L(cm)^b
  tide: {
    amp: { M2: 3.0, S2: 1.5, K1: 2.5, O1: 1.2 },       // cm, valeurs modestes à calibrer
    lag: { M2: 0, S2: 0, K1: 0, O1: 0 },               // degrés
    baro: 1.0,                                          // cm par hPa d'écart à 1013,25 (baromètre inversé)
    windK: 0.01,                                        // cm par (km/h)² de vent vers/depuis la côte
    onshoreFrom: 170,                                   // direction d'où vient un vent "de mer" (S-SE) à La Grande-Motte
    calibrated: false,
    weak: 0.6, strong: 1.5                              // seuils de pente (cm/h) : faible < weak < moyen < strong
  },
  lat: 43.56, lon: 4.085
};
const RECORDS_SEED = [
  { species: 'Loup', size: 63, weight: 2.2, date: '2023-09-10', note: 'Kayak Ponant' },
  { species: 'Daurade', size: 43, weight: null, date: '2022-06-06', note: 'provisoire' },
  { species: 'Daurade', size: 42, weight: null, date: '2024-07-10', note: '' },
  { species: 'Daurade', size: 41, weight: null, date: '2024-07-02', note: '' }
];
const ZONES_DEFAULT = [
  { id: 'violet',    name: 'Port Grégau Belambra',        color: '#8B5CF6', kw: ['port grégau','grégau','belambra','ponton','violet','greagau','cailloux'], lat: 43.5600, lon: 4.0990 },
  { id: 'vert-fonce',name: '2x2 voies et parking voile',  color: '#15803D', kw: ['2x2 voies','2 voies','deux fois deux','parking voile','windsurf','vert foncé'], lat: 43.5640, lon: 4.1100 },
  { id: 'rouge',     name: 'Abîmes et planches',          color: '#DC2626', kw: ['abîmes','abimes','planches','planches bouchon','vif abimes','rouge'], lat: 43.5530, lon: 4.1020 },
  { id: 'jaune',     name: 'Chevaux bouées milieu',       color: '#EAB308', kw: ['chevaux','bouées','milieu','centre','jaune'], lat: 43.5565, lon: 4.1150 },
  { id: 'noir',      name: 'Filets virage',               color: '#1E293B', kw: ['filets','virage','coude','noir'], lat: 43.5520, lon: 4.1300 },
  { id: 'vert-fluo', name: 'Cassure terrain de foot',     color: '#22C55E', kw: ['cassure','terrain de foot','foot','vert fluo'], lat: 43.5585, lon: 4.1350 },
  { id: 'turquoise', name: 'Canal du Vidourle (Bassine)', color: '#06B6D4', kw: ['bassine','bassine artist','canal','canal du vidourle','vidourle','port de pêche'], lat: 43.5640, lon: 4.1380 },
  { id: 'bleu-mer',  name: "Plage de l'Espiguette",       color: '#0284C7', kw: ['espiguette','plage','phare','port camargue','bord'], lat: 43.4900, lon: 4.1350 }
].map(z => Object.assign({ polygon: null, provisional: true }, z));

function deepMerge(base, over) {
  const out = Array.isArray(base) ? base.slice() : Object.assign({}, base);
  if (over && typeof over === 'object') {
    Object.keys(over).forEach(k => {
      out[k] = (base && typeof base[k] === 'object' && base[k] && !Array.isArray(base[k]) && over[k] && typeof over[k] === 'object')
        ? deepMerge(base[k], over[k]) : over[k];
    });
  }
  return out;
}

/* ============ 2. TEMPS (Europe/Paris) ============ */
const TZ = 'Europe/Paris';
const pad = n => String(n).padStart(2, '0');
const fmtParts = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function parisParts(ms) { const o = {}; fmtParts.formatToParts(new Date(ms)).forEach(p => o[p.type] = p.value); return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour, mi: +o.minute }; }
function dateKey(ms) { const p = parisParts(ms); return p.y + '-' + pad(p.m) + '-' + pad(p.d); }
function parisOffsetMin(ms) { const p = parisParts(ms); return (Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - Math.floor(ms / 60000) * 60000) / 60000; }
function dayStartMs(key) {
  const [y, m, d] = key.split('-').map(Number); const base = Date.UTC(y, m - 1, d);
  const t = base - parisOffsetMin(base) * 60000; return base - parisOffsetMin(t) * 60000;
}
function addDays(key, n) { const [y, m, d] = key.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); }
const timeFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const fmtTime = ms => timeFmt.format(ms);
const hourOf = ms => { const p = parisParts(ms); return p.h + p.mi / 60; };
const fmtDateFr = key => { const [y, m, d] = key.split('-'); return d + '/' + m + '/' + y; };
function catchTs(date, hhmm) { const h = hhmm ? (+hhmm.split(':')[0] + (+hhmm.split(':')[1] || 0) / 60) : 7; return dayStartMs(date) + Math.round(h * 3600000); }

/* ============ 3. ÉTOILES, CATÉGORIES, POIDS ============ */
const cnt = (p, f) => p.filter(f).length;
function starsLoup(p, maille) {
  maille = maille || 30; const m = cnt(p, x => x >= maille), n = cnt(p, x => x < maille);
  if (m >= 5 || p.some(x => x >= 45)) return 4;
  if ((m >= 2 && m <= 4) || p.some(x => x >= 35)) return 3;
  if (m === 1 || n >= 10) return 2;
  if (n >= 1) return 1; return 0;
}
function starsDaurade(p, maille) {
  maille = maille || 23; const m = cnt(p, x => x >= maille), g = cnt(p, x => x >= 30), n = cnt(p, x => x < maille);
  if (m > 10 || g >= 2 || p.some(x => x >= 40)) return 4;
  if (m >= 2 || g >= 1) return 3;
  if (m === 1 || n >= 10) return 2;
  if (n >= 1) return 1; return 0;
}
function starsSeiche(p) {                       // les < 12 cm ne comptent pas dans les seuils de nombre
  const big = p.filter(x => x >= 12);
  if (big.length > 5 || p.some(x => x > 23)) return 4;
  if (big.length >= 3 || p.some(x => x > 18)) return 3;
  if (big.length >= 1) return 2;
  return p.length ? 1 : 0;
}
function sessionStars(catches, params) {
  const ml = params ? params.maille.loup : 30, md = params ? params.maille.daurade : 23;
  const by = sp => catches.filter(c => c.species === sp && c.size > 0).map(c => c.size);
  return Math.max(starsLoup(by('Loup'), ml), starsDaurade(by('Daurade'), md), starsSeiche(by('Seiche')));
}
function category(species, size, params) {
  if (species === 'Loup') { const m = params.maille.loup; return size < m ? 'Non maillé' : size < 35 ? 'Portion' : size < 45 ? 'Belle pièce' : size <= 60 ? 'Grosse pièce' : 'Exceptionnel'; }
  if (species === 'Daurade') { const m = params.maille.daurade; return size < m ? 'Non maillée' : size < 26 ? 'Portion' : size < 30 ? 'Belle daurade' : size < 40 ? 'Grosse daurade' : 'Exceptionnelle'; }
  if (species === 'Seiche') return size < 12 ? 'Petite' : size <= 18 ? 'Moyenne' : size <= 23 ? 'Belle' : 'Très grosse';
  return '';
}
const isMaille = (c, params) => (c.species === 'Loup' && c.size >= params.maille.loup) || (c.species === 'Daurade' && c.size >= params.maille.daurade);
const starString = n => n + ' étoile' + (n > 1 ? 's' : '');
function estWeightKg(species, size, wp) { const k = wp && wp[species === 'Loup' ? 'loup' : species === 'Daurade' ? 'daurade' : '']; if (!k || !(size > 0)) return null; return k.a * Math.pow(size, k.b) / 1000; }
function calibrateWeights(catches, defaults) {     // régression log-log, dès 10 poissons pesés par espèce
  const out = {}; ['Loup', 'Daurade'].forEach(sp => {
    const pts = catches.filter(c => c.species === sp && c.size > 0 && c.weight > 0 && !c.weightEst).map(c => [Math.log(c.size), Math.log(c.weight * 1000)]);
    if (pts.length < 10) return;
    const n = pts.length, sx = pts.reduce((s, p) => s + p[0], 0), sy = pts.reduce((s, p) => s + p[1], 0);
    const sxx = pts.reduce((s, p) => s + p[0] * p[0], 0), sxy = pts.reduce((s, p) => s + p[0] * p[1], 0);
    const den = n * sxx - sx * sx; if (Math.abs(den) < 1e-9) return;
    const b = (n * sxy - sx * sy) / den, a = Math.exp((sy - b * sx) / n);
    if (b >= 2 && b <= 4 && isFinite(a)) out[sp === 'Loup' ? 'loup' : 'daurade'] = { a, b, n };
  }); return out;
}

/* ============ 4. LUNE & SOLEIL ============ */
const SYN = 29.530588853, MOON_REF = Date.UTC(2000, 0, 6, 18, 14);
function moonInfo(ms) {
  const age = (((ms - MOON_REF) / 86400000) % SYN + SYN) % SYN, frac = age / SYN;
  const illum = Math.round((1 - Math.cos(2 * Math.PI * frac)) / 2 * 100);
  const name = age < 1.0 || age > SYN - 1.0 ? 'Nouvelle lune' : age < 6.4 ? 'Premier croissant' : age < 8.4 ? 'Premier quartier' : age < 13.8 ? 'Gibbeuse croissante'
    : age < 15.8 ? 'Pleine lune' : age < 21.0 ? 'Gibbeuse décroissante' : age < 23.0 ? 'Dernier quartier' : 'Dernier croissant';
  const dSyz = Math.min(age, Math.abs(age - SYN / 2), SYN - age), dQuad = Math.min(Math.abs(age - SYN / 4), Math.abs(age - 3 * SYN / 4));
  const tide = dSyz <= 2 ? 'vives-eaux (courants du Grau potentiellement plus marqués)' : dQuad <= 2 ? 'mortes-eaux (courants du Grau plus faibles)' : 'coefficient intermédiaire';
  return { age: +age.toFixed(1), illum, name, tide, spring: dSyz <= 2, neap: dQuad <= 2 };
}
function sunTimes(key, lat, lon) {          // équation du lever/coucher (précision ~ quelques minutes)
  const [y, m, d] = key.split('-').map(Number), rad = Math.PI / 180;
  const n = Math.round(Date.UTC(y, m - 1, d, 12) / 86400000 + 2440587.5 - 2451545.0 + 0.0008);
  const Js = n - lon / 360, M = (357.5291 + 0.98560028 * Js) % 360;
  const C = 1.9148 * Math.sin(M * rad) + 0.02 * Math.sin(2 * M * rad) + 0.0003 * Math.sin(3 * M * rad);
  const lam = (M + C + 180 + 102.9372) % 360;
  const Jt = 2451545.0 + Js + 0.0053 * Math.sin(M * rad) - 0.0069 * Math.sin(2 * lam * rad);
  const sd = Math.sin(lam * rad) * Math.sin(23.4397 * rad), cd = Math.cos(Math.asin(sd));
  const cw = (Math.sin(-0.833 * rad) - Math.sin(lat * rad) * sd) / (Math.cos(lat * rad) * cd);
  const w = Math.acos(Math.max(-1, Math.min(1, cw))) / rad, toMs = J => (J - 2440587.5) * 86400000;
  return { sunrise: toMs(Jt - w / 360), sunset: toMs(Jt + w / 360) };
}

/* ============ 5. NIVEAU D'EAU (indice estimé) ============ */
const SPEED = { M2: 28.9841042, S2: 30.0, K1: 15.0410686, O1: 13.9430356 };   // °/h (info)
const norm360 = x => ((x % 360) + 360) % 360;
function tideArgs(ms) {
  const dJ = ms / 86400000 + 2440587.5 - 2451545.0, T = dJ / 36525;
  const s = norm360(218.3164477 + 481267.88123421 * T), h = norm360(280.46646 + 36000.76983 * T);
  const Tau = norm360(15 * (((ms / 3600000) % 24 + 24) % 24) + 180);
  return { M2: 2 * Tau - 2 * s + 2 * h, S2: 2 * Tau, K1: Tau + h - 90, O1: Tau - 2 * s + h + 90 };
}
function harmonic(ms, tp) {
  const V = tideArgs(ms), rad = Math.PI / 180;
  let sum = 0; Object.keys(V).forEach(k => { sum += tp.amp[k] * Math.cos((V[k] - tp.lag[k]) * rad); }); return sum;
}
function prepMeteo(rows, tp) {            // pré-calcule composante vers la côte et terme de vent
  return (rows || []).slice().sort((a, b) => a.t - b.t).map(r => {
    const c = r.wind != null && r.dir != null ? r.wind * Math.cos((r.dir - tp.onshoreFrom) * Math.PI / 180) : 0;
    return { t: r.t, press: r.press, windTerm: tp.windK * Math.sign(c) * c * c };
  });
}
function interp(arr, ms, key) {
  if (!arr.length) return null; if (ms <= arr[0].t) return arr[0][key]; if (ms >= arr[arr.length - 1].t) return arr[arr.length - 1][key];
  let lo = 0, hi = arr.length - 1; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (arr[mid].t <= ms) lo = mid; else hi = mid; }
  const a = arr[lo], b = arr[hi]; if (a[key] == null || b[key] == null) return a[key] != null ? a[key] : b[key];
  return a[key] + (b[key] - a[key]) * (ms - a.t) / (b.t - a.t);
}
function levelAt(ms, tp, pm) {
  let lv = harmonic(ms, tp);
  if (pm && pm.length) { const p = interp(pm, ms, 'press'), w = interp(pm, ms, 'windTerm'); if (p != null) lv -= tp.baro * (p - 1013.25); if (w != null) lv += w; }
  return lv;
}
function levelSeries(startMs, endMs, stepMin, tp, rows) {
  const pm = prepMeteo(rows, tp), out = [];
  for (let t = startMs; t <= endMs; t += stepMin * 60000) out.push({ t, v: levelAt(t, tp, pm) }); return out;
}

/* Calibrage du modèle sur des mesures réelles (moindres carrés) : mesures {t (ms UTC), cm}, pression {t, press} facultative */
function solveLinear(A, b) {
  const n = b.length, M = A.map((r, i) => r.concat([b[i]]));
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    if (Math.abs(M[p][i]) < 1e-12) return null; [M[i], M[p]] = [M[p], M[i]];
    for (let r = i + 1; r < n; r++) { const f = M[r][i] / M[i][i]; for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c]; }
  }
  const x = new Array(n); for (let i = n - 1; i >= 0; i--) { let s = M[i][n]; for (let c = i + 1; c < n; c++) s -= M[i][c] * x[c]; x[i] = s / M[i][i]; } return x;
}
function fitTide(series, pressRows, tp0) {
  const H = 3600000, byHour = new Map(); (series || []).forEach(p => { if (p.cm != null && isFinite(p.cm)) { const k = Math.round(p.t / H); if (!byHour.has(k)) byHour.set(k, []); byHour.get(k).push(p.cm); } });
  const pm = (pressRows || []).slice().sort((a, b) => a.t - b.t).filter(r => r.press != null), pts = [], rad = Math.PI / 180, K = ['M2', 'S2', 'K1', 'O1'];
  byHour.forEach((v, k) => { const t = k * H, cm = v.reduce((s, x) => s + x, 0) / v.length, p = pm.length ? interp(pm, t, 'press') : null; pts.push({ t, cm, p }); });
  if (pts.length < 24 * 10) return { ok: false, reason: 'Pas assez de mesures (au moins 10 jours d\'enregistrements horaires).' };
  const useP = pm.length > 0 && pts.every(p => p.p != null), ncol = 1 + 8 + (useP ? 1 : 0);
  const row = p => { const V = tideArgs(p.t), r = [1]; K.forEach(k => { r.push(Math.cos(V[k] * rad), Math.sin(V[k] * rad)); }); if (useP) r.push(p.p - 1013.25); return r; };
  const A = Array.from({ length: ncol }, () => new Array(ncol).fill(0)), b = new Array(ncol).fill(0);
  pts.forEach(p => { const r = row(p); for (let i = 0; i < ncol; i++) { b[i] += r[i] * p.cm; for (let j = 0; j < ncol; j++) A[i][j] += r[i] * r[j]; } });
  const x = solveLinear(A, b); if (!x) return { ok: false, reason: 'Calcul impossible avec ces données.' };
  const amp = {}, lag = {}; K.forEach((k, i) => { const a = x[1 + 2 * i], s = x[2 + 2 * i]; amp[k] = Math.hypot(a, s); lag[k] = norm360(Math.atan2(s, a) / rad); });
  let baro = tp0 ? tp0.baro : 1; if (useP) { const g = -x[ncol - 1]; baro = (g >= 0.2 && g <= 2) ? g : baro; }
  const res = pts.map(p => { const r = row(p); let m = 0; for (let i = 0; i < ncol; i++) m += r[i] * x[i]; return p.cm - m; }), mean = pts.reduce((s, p) => s + p.cm, 0) / pts.length;
  const rms = Math.sqrt(res.reduce((s, e) => s + e * e, 0) / res.length), rms0 = Math.sqrt(pts.reduce((s, p) => s + (p.cm - mean) * (p.cm - mean), 0) / pts.length);
  return { ok: true, amp, lag, baro, rms, rms0, n: pts.length, from: pts[0].t, to: pts[pts.length - 1].t, usedPressure: useP, rawG: useP ? -x[ncol - 1] : null };
}
function slopeAt(ms, tp, rows) { const pm = prepMeteo(rows, tp); return (levelAt(ms + 1800000, tp, pm) - levelAt(ms - 1800000, tp, pm)); }   // cm/h
function currentIndex(slope, tp) {
  const a = Math.abs(slope), force = a < tp.weak ? 'faible' : a < tp.strong ? 'moyen' : 'fort';
  const sens = a < 0.15 ? 'étale' : slope > 0 ? 'entrant (vers l\'étang)' : 'sortant (vers la mer)'; return { sens, force, slope: +slope.toFixed(2) };
}
function findExtrema(series, minProm) {
  const ex = []; minProm = minProm == null ? 0.3 : minProm;
  for (let i = 1; i < series.length - 1; i++) {
    const a = series[i - 1].v, b = series[i].v, c = series[i + 1].v;
    if (b > a && b >= c) ex.push({ type: 'high', t: series[i].t, v: b }); else if (b < a && b <= c) ex.push({ type: 'low', t: series[i].t, v: b });
  }
  const out = []; ex.forEach(e => { const l = out[out.length - 1]; if (l && l.type === e.type) { if ((e.type === 'high' && e.v > l.v) || (e.type === 'low' && e.v < l.v)) out[out.length - 1] = e; } else out.push(e); });
  return out.filter((e, i, arr) => { const nb = arr[i - 1] || arr[i + 1]; return !nb || Math.abs(e.v - nb.v) >= minProm; });
}
function tideKeyTimes(key, tp, rows) {
  const d0 = dayStartMs(key), d1 = dayStartMs(addDays(key, 1)), series = levelSeries(d0 - 14 * 3600000, d1 + 14 * 3600000, 10, tp, rows);
  const ex = findExtrema(series), inDay = ex.filter(e => e.t >= d0 && e.t < d1);
  const H = inDay.find(e => e.type === 'high'); let keys = null;
  if (H) { const i = ex.indexOf(H), prevLow = ex.slice(0, i).reverse().find(e => e.type === 'low'), nextLow = ex.slice(i + 1).find(e => e.type === 'low');
    keys = { debutMontee: prevLow ? prevLow.t : null, finMontee: H.t, debutBaisse: H.t, basse: nextLow ? nextLow.t : null }; }
  return { series: series.filter(s => s.t >= d0 && s.t <= d1), extrema: inDay, keys, d0, d1 };
}

/* ============ 6. MÉTÉO : résumé, sécurité, pics ============ */
const STORM = new Set([95, 96, 99]);
function circMean(degs) { if (!degs.length) return null; const r = Math.PI / 180, x = degs.reduce((s, d) => s + Math.cos(d * r), 0), y = degs.reduce((s, d) => s + Math.sin(d * r), 0); return norm360(Math.atan2(y, x) / r); }
const cardinal = d => d == null ? '—' : ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][Math.round(d / 45) % 8];
function summarize(rows, key, h0, h1) {
  const d0 = dayStartMs(key), a = d0 + h0 * 3600000, b = d0 + h1 * 3600000, r = (rows || []).filter(x => x.t >= a && x.t <= b);
  if (!r.length) return null; const avg = f => { const v = r.map(f).filter(x => x != null); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
  const mx = f => Math.max.apply(null, r.map(f).filter(x => x != null));
  const press = r.map(x => x.press).filter(x => x != null);
  return { wind: avg(x => x.wind), gust: mx(x => x.gust), dir: circMean(r.map(x => x.dir).filter(x => x != null)), press: avg(x => x.press),
    pressTrend: press.length > 1 ? press[press.length - 1] - press[0] : null, storm: r.some(x => STORM.has(x.code)), tMin: Math.min.apply(null, r.map(x => x.temp).filter(x => x != null)), tMax: mx(x => x.temp), n: r.length };
}
const WAVE_ORANGE = 1.0, WAVE_RED = 1.5;   // seuils indicatifs de l'appli (houle du modèle Open-Meteo, large de la côte), pas une règle officielle
function safety(s) {
  if (!s) return null; const g = s.gust != null ? s.gust : s.wind, w = s.wind != null ? s.wind : 0, fmt = v => Math.round(v);
  const L = (lvl, txt) => ({ level: lvl, text: txt });
  return {
    kayak: s.storm ? L('red', 'Interdit : orage prévu') : g >= 30 ? L('red', 'Interdit : rafales ' + fmt(g) + ' km/h (≥ 30)') : w >= 20 ? L('orange', 'Prudence : vent moyen ' + fmt(w) + ' km/h (idéal < 20)') : L('green', 'Praticable : vent ' + fmt(w) + ' km/h, rafales ' + fmt(g)),
    espiguette: s.storm ? L('red', 'Interdit : orage prévu') : g > 30 ? L('red', 'Interdit : rafales ' + fmt(g) + ' km/h (> 30)') : s.wave != null && s.wave >= WAVE_RED ? L('red', 'Déconseillé : houle prévue ' + String(s.wave.toFixed(1)).replace('.', ',') + ' m (seuil de l\'appli : ' + String(WAVE_RED).replace('.', ',') + ' m)') : s.wave != null && s.wave >= WAVE_ORANGE ? L('orange', 'Prudence : houle prévue ' + String(s.wave.toFixed(1)).replace('.', ',') + ' m (seuil de l\'appli : ' + String(WAVE_ORANGE).replace('.', ',') + ' m)') : L('green', 'Praticable : rafales ' + fmt(g) + ' km/h' + (s.wave != null ? ', houle ' + String(s.wave.toFixed(1)).replace('.', ',') + ' m' : ', houle inconnue')),
    ponton: s.storm ? L('red', 'Orage prévu : à éviter') : L('green', 'Praticable (hors orage)'),
    vidourle: s.storm ? L('red', 'Orage prévu : à éviter') : L('green', 'Praticable (hors orage)')
  };
}
function activityPeaks(key, tt, lat, lon) {
  const sun = sunTimes(key, lat, lon), P = [], H = 3600000;
  P.push({ label: 'Aube', a: sun.sunrise - 0.75 * H, b: sun.sunrise + 1.25 * H }, { label: 'Crépuscule', a: sun.sunset - 1.25 * H, b: sun.sunset + 0.75 * H });
  (tt.extrema || []).forEach(e => { if (e.t > sun.sunrise - H && e.t < sun.sunset + H) P.push({ label: e.type === 'high' ? 'Étale haute' : 'Étale basse', a: e.t - 0.75 * H, b: e.t + 0.75 * H }); });
  P.forEach(p => { p.major = P.some(q => q !== p && (q.label === 'Aube' || q.label === 'Crépuscule') !== (p.label === 'Aube' || p.label === 'Crépuscule') && q.a < p.b && q.b > p.a && (p.label === 'Aube' || p.label === 'Crépuscule')); });
  return { sun, peaks: P.sort((x, y) => x.a - y.a) };
}

/* ============ 7. CONDITIONS IDENTIQUES ============ */
const angDiff = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
function similarity(t, c) {      // t / c : {wind, dir, press, pTrend, cloud, moonAge, doy} (critère absent = ignoré, poids renormalisés)
  const sc = (diff, tol) => diff == null ? null : Math.max(0, 1 - diff / tol), has = k => t[k] != null && c[k] != null, parts = [
    [0.25, sc(has('wind') ? Math.abs(t.wind - c.wind) : null, 10)],
    [0.15, sc(has('dir') ? angDiff(t.dir, c.dir) : null, 90)],
    [0.10, sc(has('press') ? Math.abs(t.press - c.press) : null, 6)],
    [0.15, sc(has('pTrend') ? Math.abs(t.pTrend - c.pTrend) : null, 4)],
    [0.10, sc(has('cloud') ? Math.abs(t.cloud - c.cloud) : null, 50)],
    [0.10, sc(Math.min(Math.abs(t.moonAge - c.moonAge), SYN - Math.abs(t.moonAge - c.moonAge)), 4)],
    [0.15, sc(Math.min(Math.abs(t.doy - c.doy), 365 - Math.abs(t.doy - c.doy)), 60)]
  ].filter(p => p[1] != null), w = parts.reduce((s, p) => s + p[0], 0);
  return w ? parts.reduce((s, p) => s + p[0] * p[1], 0) / w : 0;
}
const doyOf = key => { const [y, m, d] = key.split('-').map(Number); return Math.floor((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 0)) / 86400000); };
function similarDays(catches, targetKey, targetMeteoAt, topN, blanks) {
  const groups = {}, ref = {}; catches.forEach(c => { if (c.meteo && c.date && c.date < targetKey) (groups[c.date] = groups[c.date] || []).push(c); });
  Object.keys(groups).forEach(d => { ref[d] = groups[d][0]; });
  const haveCatchDay = new Set(catches.map(c => c.date));      // une sortie bredouille n'est comptée que si aucun poisson ce jour-là
  (blanks || []).forEach(b => { if (b.meteo && b.date && b.date < targetKey && !haveCatchDay.has(b.date) && !groups[b.date]) { groups[b.date] = []; ref[b.date] = b; } });
  const tMs = dayStartMs(targetKey), tMoon = moonInfo(tMs + 12 * 3600000).age, res = [];
  Object.keys(groups).forEach(date => {
    const g = groups[date], r = ref[date], hr = hourOf(r.ts), tm = targetMeteoAt(hr); if (!tm) return;
    const score = similarity({ wind: tm.wind, dir: tm.dir, press: tm.press, pTrend: tm.pTrend, cloud: tm.cloud, moonAge: tMoon, doy: doyOf(targetKey) },
      { wind: r.meteo.wind, dir: r.meteo.dir, press: r.meteo.press, pTrend: r.meteo.pTrend, cloud: r.meteo.cloud, moonAge: r.moonAge != null ? r.moonAge : moonInfo(r.ts).age, doy: doyOf(date) });
    res.push({ date, score, catches: g, blank: g.length === 0, ref: r.meteo, tm, refMoon: r.moonAge != null ? r.moonAge : moonInfo(r.ts).age });
  });
  res.sort((a, b) => b.score - a.score); const out = res.slice(0, topN || 5); out.total = res.length; out.close = res.filter(x => x.score >= 0.6).length; out.blanks = res.filter(x => x.blank).length; return out;
}

/* Contrôle de fiabilité : pour chaque journée passée, on regarde ce que ses jours semblables (uniquement antérieurs, hors ±3 jours) auraient annoncé, puis ce qui s'est réellement passé. */
const _btCache = {};
function backtest(catches, sp, K, gap, blanks) {
  K = K || 10; gap = gap == null ? 3 : gap;
  const ck = sp + '|' + catches.length + '|' + (catches[0] ? catches[0].ts : 0) + '|' + (blanks ? blanks.length : 0); if (_btCache[ck]) return _btCache[ck];
  const g = {}; catches.forEach(c => { if (c.meteo && c.date) { const d = g[c.date] || (g[c.date] = { date: c.date, m: c.meteo, moon: c.moonAge, ts: c.ts, has: false }); if (c.species === sp) d.has = true; } });
  (blanks || []).forEach(b => { if (b.meteo && b.date && !g[b.date]) g[b.date] = { date: b.date, m: b.meteo, moon: b.moonAge, ts: b.ts, has: false }; });   // sorties sans prise : jours où l'espèce n'a pas été prise
  const D = Object.keys(g).sort().map(k => g[k]), dayN = k => Math.round(Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10)) / 86400000), out = { n: 0, base: 0, hi: { n: 0, y: 0 }, lo: { n: 0, y: 0 } };
  const feat = d => ({ wind: d.m.wind, dir: d.m.dir, press: d.m.press, pTrend: d.m.pTrend, cloud: d.m.cloud, moonAge: d.moon != null ? d.moon : moonInfo(d.ts).age, doy: doyOf(d.date) }), F = D.map(feat);
  let ys = 0;
  D.forEach((t, i) => {
    const pool = []; for (let j = 0; j < i; j++) if (dayN(t.date) - dayN(D[j].date) > gap) pool.push(j); if (pool.length < K) return;
    const top = pool.map(j => [similarity(F[i], F[j]), j]).sort((a, b) => b[0] - a[0]).slice(0, K), p = top.filter(x => D[x[1]].has).length / K, y = t.has ? 1 : 0;
    out.n++; ys += y; if (p >= 0.6) { out.hi.n++; out.hi.y += y; } else if (p <= 0.3) { out.lo.n++; out.lo.y += y; }
  });
  out.base = out.n ? ys / out.n : 0; _btCache[ck] = out; return out;
}
function strataAdvice(similar, allCatches) {
  const count = list => { const o = { surface: 0, artist: 0, souple: 0 }; list.forEach(c => { if (c.species === 'Loup' && o[c.strata] != null) o[c.strata]++; }); return o; };
  let src = similar.filter(s => s.score >= 0.5).reduce((a, s) => a.concat(s.catches), []), basis = 'conditions semblables';
  let o = count(src); if (!o.surface && !o.artist && !o.souple) { o = count(allCatches); basis = 'toutes vos prises'; }
  const best = Object.keys(o).sort((a, b) => o[b] - o[a])[0]; if (!o[best]) return null;
  return { strata: best, counts: o, basis, label: { surface: 'Surface (stickbait, popper)', artist: 'Artist / poisson nageur', souple: 'Souple (fond)' }[best] };
}

/* ============ 8. CPUE ============ */
function cpue(session, catches, params) {
  const mailles = catches.filter(c => isMaille(c, params)).length, min = session.end ? (session.end - session.start) / 60000 : 0, km = session.dist || 0;
  return { mailles, perSortie: mailles, perHour: min >= 15 ? mailles / (min / 60) : null, perKm: km >= 0.05 ? mailles / km : null, minutes: Math.round(min), km };
}

/* ============ 9. GÉOREPÉRAGE ============ */
function haversine(a, b) { const R = 6371000, r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r; const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); }
function inPolygon(pt, poly) { let ins = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a.lat > pt.lat) !== (b.lat > pt.lat) && pt.lon < (b.lon - a.lon) * (pt.lat - a.lat) / (b.lat - a.lat) + a.lon) ins = !ins; } return ins; }
function assignZone(pt, zones) {
  const hit = zones.find(z => z.polygon && z.polygon.length >= 3 && inPolygon(pt, z.polygon)); if (hit) return { zone: hit, dist: 0, confirm: false };
  let best = null, bd = Infinity; zones.forEach(z => { const d = haversine(pt, z); if (d < bd) { bd = d; best = z; } });
  return best ? { zone: best, dist: Math.round(bd), confirm: bd > 300 || !!best.provisional } : null;
}

/* ============ 10. ALERTE .ics ============ */
function buildIcs(url, now) {
  const key = dateKey(now || Date.now()), p = key.split('-').map(Number); let start = key;
  if (p[1] < 3) start = p[0] + '-03-01';
  const ds = start.replace(/-/g, '') + 'T170000', stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Carnet de peche//FR', 'BEGIN:VEVENT', 'UID:carnet-briefing@carnet-peche', 'DTSTAMP:' + stamp, 'DTSTART:' + ds, 'DTEND:' + start.replace(/-/g, '') + 'T171500',
    'RRULE:FREQ=DAILY;BYMONTH=3,4,5,6,7,8,9,10,11,12', 'SUMMARY:Fiche pêche de demain', 'DESCRIPTION:Ouvrir la fiche tactique J+1\\n' + url, 'URL:' + url,
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Fiche pêche de demain', 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
}

/* ============ 11. OPEN-METEO ============ */
const HOURLY = 'temperature_2m,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,weather_code,cloud_cover';
function parseOM(j) {
  const h = j && j.hourly; if (!h || !h.time) return [];
  return h.time.map((t, i) => ({ t: Date.parse(t + ':00Z'), temp: h.temperature_2m[i], press: h.pressure_msl[i], wind: h.wind_speed_10m[i], dir: h.wind_direction_10m[i], gust: h.wind_gusts_10m[i], code: h.weather_code[i], cloud: h.cloud_cover ? h.cloud_cover[i] : null })).filter(r => r.wind != null);
}
const omUrl = (kind, lat, lon, extra) => (kind === 'archive' ? 'https://archive-api.open-meteo.com/v1/archive?' : 'https://api.open-meteo.com/v1/forecast?') +
  'latitude=' + lat + '&longitude=' + lon + '&hourly=' + HOURLY + '&wind_speed_unit=kmh&timezone=UTC' + extra;
async function fetchJson(url) { const r = await fetch(url); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }
const MF_URL = (lat, lon) => 'https://api.open-meteo.com/v1/meteofrance?latitude=' + lat + '&longitude=' + lon + '&hourly=' + HOURLY + '&wind_speed_unit=kmh&timezone=UTC&forecast_days=3&past_days=1';
async function fetchForecast(lat, lon) {      // 1) Météo-France AROME (1,5 km) ; 2) repli : modèle standard Open-Meteo
  try { const rows = parseOM(await fetchJson(MF_URL(lat, lon))); if (rows.length >= 24 && rows.filter(r => r.press != null && r.dir != null).length >= rows.length * 0.8) { rows.src = 'Météo-France AROME / ARPEGE'; return rows; } } catch (e) { /* repli */ }
  const rows = parseOM(await fetchJson(omUrl('forecast', lat, lon, '&forecast_days=3&past_days=1'))); rows.src = 'Open-Meteo (modèle standard)'; return rows;
}
const marineUrl = (lat, lon) => 'https://marine-api.open-meteo.com/v1/marine?latitude=' + lat + '&longitude=' + lon + '&hourly=sea_surface_temperature,wave_height,wave_period,sea_level_height_msl&timezone=UTC&forecast_days=3&past_days=1';
function parseMarine(j) {
  const h = j && j.hourly; if (!h || !h.time) return []; const g = (a, i) => a && a[i] != null ? a[i] : null;
  return h.time.map((t, i) => ({ t: Date.parse(t + ':00Z'), sst: g(h.sea_surface_temperature, i), wave: g(h.wave_height, i), wper: g(h.wave_period, i), sl: g(h.sea_level_height_msl, i) })).filter(r => r.sst != null || r.wave != null || r.sl != null);
}
async function fetchMarine(lat, lon) { for (const d of [0, -0.05, -0.1]) { try { const rows = parseMarine(await fetchJson(marineUrl((lat + d).toFixed(3), lon))); if (rows.length) return rows; } catch (e) { /* essai suivant */ } } return []; }
function seaAt(rows, ms) { let best = null, bd = Infinity; (rows || []).forEach(r => { const d = Math.abs(r.t - ms); if (d < bd) { bd = d; best = r; } }); return best && bd <= 5400000 ? { sst: best.sst, wave: best.wave, wper: best.wper, sl: best.sl } : null; }
const fetchArchive = (lat, lon, d0, d1) => fetchJson(omUrl('archive', lat, lon, '&start_date=' + d0 + '&end_date=' + d1)).then(parseOM);
const fetchRecent = (lat, lon) => fetchJson(omUrl('forecast', lat, lon, '&past_days=7&forecast_days=1')).then(parseOM);
function meteoAt(rows, ms) {
  let best = null, bd = Infinity, prev = null, pd = Infinity; (rows || []).forEach(r => { const d = Math.abs(r.t - ms); if (d < bd) { bd = d; best = r; } const e = Math.abs(r.t - (ms - 3 * 3600000)); if (e < pd) { pd = e; prev = r; } });
  if (!(best && bd <= 5400000)) return null;
  const pTrend = prev && pd <= 5400000 && prev.press != null && best.press != null ? +(best.press - prev.press).toFixed(1) : null;
  return { wind: best.wind, gust: best.gust, dir: best.dir, press: best.press, code: best.code, temp: best.temp, cloud: best.cloud != null ? best.cloud : null, pTrend };
}

const Core = { DEFAULTS, RECORDS_SEED, ZONES_DEFAULT, deepMerge, parisParts, dateKey, dayStartMs, addDays, fmtTime, hourOf, fmtDateFr, catchTs,
  starsLoup, starsDaurade, starsSeiche, sessionStars, category, isMaille, starString, estWeightKg, calibrateWeights, moonInfo, sunTimes,
  harmonic, levelAt, levelSeries, slopeAt, currentIndex, findExtrema, tideKeyTimes, circMean, cardinal, summarize, safety, activityPeaks,
  similarity, similarDays, backtest, strataAdvice, fitTide, tideArgs, fetchMarine, seaAt, parseMarine, cpue, haversine, inPolygon, assignZone, buildIcs, parseOM, meteoAt, fetchForecast, fetchArchive, fetchRecent, doyOf };
root.CPCore = Core;
if (typeof module !== 'undefined' && module.exports) module.exports = Core;
if (typeof document === 'undefined') return;

/* ============ 12. INDEXEDDB (4 stores) ============ */
const DB_NAME = 'carnet-peche', STORES = ['prises', 'sessions', 'photos', 'config'];
let _db = null;
function openDB() {
  return new Promise((res, rej) => {
    const rq = indexedDB.open(DB_NAME, 1);
    rq.onupgradeneeded = () => { const d = rq.result; STORES.forEach(s => { if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, s === 'config' ? { keyPath: 'key' } : { keyPath: 'id', autoIncrement: true }); }); };
    rq.onsuccess = () => { _db = rq.result; res(_db); }; rq.onerror = () => rej(rq.error);
  });
}
const tx = (s, mode, fn) => new Promise((res, rej) => { const t = _db.transaction(s, mode), st = t.objectStore(s); let out; const r = fn(st); if (r) r.onsuccess = () => { out = r.result; }; t.oncomplete = () => res(out); t.onerror = t.onabort = () => rej(t.error); });
const db = {
  all: s => tx(s, 'readonly', st => st.getAll()), get: (s, k) => tx(s, 'readonly', st => st.get(k)),
  put: (s, v) => tx(s, 'readwrite', st => st.put(v)), del: (s, k) => tx(s, 'readwrite', st => st.delete(k)), clear: s => tx(s, 'readwrite', st => st.clear()),
  cfgGet: async (k, d) => { const r = await tx('config', 'readonly', st => st.get(k)); return r ? r.value : d; },
  cfgSet: (k, v) => tx('config', 'readwrite', st => st.put({ key: k, value: v }))
};

/* ============ 13. APPLICATION (DOM) ============ */
const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => [...(r || document).querySelectorAll(s)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const toast = m => (window.CP && CP.toast) ? CP.toast(m) : null;
const S = { params: deepMerge(DEFAULTS, {}), wParams: null, zones: [], catches: [], forecast: null, fetched: 0, active: null, watch: null, timer: null, last: null };

function weightParams() { const cal = S.cal || {}; return { loup: cal.loup || S.params.weight.loup, daurade: cal.daurade || S.params.weight.daurade }; }
const tomorrowKey = () => addDays(dateKey(Date.now()), 1);
function targetDay() { const now = Date.now(), k = dateKey(now); return parisParts(now).h >= 17 ? addDays(k, 1) : k; }
function inSeason(key) { const m = +key.split('-')[1]; return m >= 3; }

async function loadState() {
  S.params = deepMerge(DEFAULTS, await db.cfgGet('params', {}));
  S.zones = await db.cfgGet('zones', null) || ZONES_DEFAULT.map(z => Object.assign({}, z));
  S.catches = (await db.all('prises')).sort((a, b) => b.ts - a.ts);
  S.cal = calibrateWeights(S.catches); S.active = await db.cfgGet('activeSession', null); S.extras = await db.cfgGet('extras', {});
  const fc = await db.cfgGet('meteo:forecast', null); if (fc) { S.forecast = fc.rows; S.fetched = fc.fetched; S.forecastSrc = fc.src || ''; }
  S.blanks = await db.cfgGet('blanks', []); S.preds = await db.cfgGet('preds', {}); try { S.sessDays = new Set((await db.all('sessions')).filter(x => x && x.start).map(x => dateKey(x.start))); } catch (e) { S.sessDays = new Set(); } S.waterLog = await db.cfgGet('waterLog', []); const mr = await db.cfgGet('marine:forecast', null); if (mr) { S.marine = mr.rows; S.marineFetched = mr.fetched; }
}

async function refreshForecast(force) {
  if (!force && S.fetched && Date.now() - S.fetched < 3 * 3600000) return;
  try { const rows = await fetchForecast(S.params.lat, S.params.lon); if (rows.length) { S.forecast = rows; S.fetched = Date.now(); S.forecastSrc = rows.src || ''; await db.cfgSet('meteo:forecast', { rows, fetched: S.fetched, src: S.forecastSrc }); } }
  catch (e) { /* hors-ligne : on garde le dernier relevé */ }
  try { const mr = await fetchMarine(S.params.lat, S.params.lon); if (mr.length) { S.marine = mr; S.marineFetched = Date.now(); await db.cfgSet('marine:forecast', { rows: mr, fetched: S.marineFetched }); } } catch (e) { /* marine facultative */ }
}

/* ---- Briefing ---- */
function tideSvg(tt) {
  const W = 340, H = 150, pl = 34, pr = 8, pt = 14, pb = 22, s = tt.series; if (!s.length) return '';
  const vs = s.map(p => p.v), mn = Math.min.apply(null, vs) - 0.5, mx = Math.max.apply(null, vs) + 0.5;
  const X = t => pl + (t - tt.d0) / (tt.d1 - tt.d0) * (W - pl - pr), Y = v => pt + (mx - v) / (mx - mn) * (H - pt - pb);
  let d = ''; s.forEach((p, i) => { d += (i ? 'L' : 'M') + X(p.t).toFixed(1) + ' ' + Y(p.v).toFixed(1); });
  let g = ''; for (let h = 0; h <= 24; h += 6) g += '<line x1="' + X(tt.d0 + h * 3600000) + '" x2="' + X(tt.d0 + h * 3600000) + '" y1="' + pt + '" y2="' + (H - pb) + '" stroke="var(--line)"/><text x="' + X(tt.d0 + h * 3600000) + '" y="' + (H - 6) + '" font-size="12" text-anchor="middle" fill="var(--muted)">' + h + 'h</text>';
  const lab = tt.extrema.map(e => '<circle cx="' + X(e.t) + '" cy="' + Y(e.v) + '" r="3.5" fill="var(--gold)"/><text x="' + X(e.t) + '" y="' + (Y(e.v) + (e.type === 'high' ? -7 : 14)) + '" font-size="12" text-anchor="middle" fill="var(--text)">' + fmtTime(e.t) + '</text>').join('');
  const now = Date.now(), nowX = now >= tt.d0 && now <= tt.d1 ? '<line x1="' + X(now) + '" x2="' + X(now) + '" y1="' + pt + '" y2="' + (H - pb) + '" stroke="var(--danger)" stroke-dasharray="3 3"/>' : '';
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Courbe du niveau d\'eau estimé">' + g + '<text x="2" y="' + (pt + 4) + '" font-size="12" fill="var(--muted)">' + Math.round(mx) + ' cm</text><text x="2" y="' + (H - pb) + '" font-size="12" fill="var(--muted)">' + Math.round(mn) + '</text><path d="' + d + '" fill="none" stroke="var(--accent)" stroke-width="2.2"/>' + nowX + lab + '</svg>';
}
const dot = l => '<span class="dot ' + l + '"></span>';
function buildBriefing(key, fromHr) {
  const rows = S.forecast || [], tp = S.params.tide, tt = tideKeyTimes(key, tp, rows), mid = dayStartMs(key) + 12 * 3600000, moon = moonInfo(mid);
  const sum = summarize(rows, key, fromHr == null ? 5 : fromHr, 21), waveMax = (() => { const a = dayStartMs(key) + (fromHr == null ? 5 : fromHr) * 3600000, b = dayStartMs(key) + 21 * 3600000, v = (S.marine || []).filter(x => x.t >= a && x.t <= b && x.wave != null).map(x => x.wave); return v.length ? Math.max.apply(null, v) : null; })(); if (sum) sum.wave = waveMax;
  const pk = activityPeaks(key, tt, S.params.lat, S.params.lon);
  const nowSlope = slopeAt(Date.now(), tp, rows), cur = currentIndex(nowSlope, tp);
  const tMeteo = hr => meteoAt(rows, dayStartMs(key) + hr * 3600000), sim = similarDays(S.catches, key, tMeteo, 5, S.blanks);
  const pool = similarDays(S.catches, key, tMeteo, 40, S.blanks);
  return { key, tt, moon, sum, saf: safety(sum), pk, cur, sim, pool, strata: strataAdvice(sim, S.catches), hasMeteo: !!sum };
}
const dFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
function simVerdict(cs) {          // couleur d'après les étoiles de la journée (même barème que les sessions)
  const st = sessionStars(cs, S.params); return st >= 3 ? { c: 'green', t: 'Belle pêche', st } : st === 2 ? { c: 'yellow', t: 'Résultat moyen', st } : { c: 'red', t: 'Mauvaise journée', st };
}
let SIMSP = null, SIMMORE = false;
const shortD = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }), midD = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const curWord = (slope, tp) => currentIndex(slope, tp).sens.split(' ')[0];
function catchCurrent(c, tp) {
  if (c.current === 'entrant' || c.current === 'sortant') return [c.current, true]; if (c.current === 'nul') return ['étale', true];
  return c.ts ? [curWord(slopeAt(c.ts, tp, []), tp), false] : null;
}
const fmtH = h => { const H = Math.floor(h), M = Math.round((h - H) * 60); return H + ' h' + (M ? ' ' + String(M).padStart(2, '0') : ''); };
const hourDec = c => { const m = /^(\d{1,2}):(\d{2})/.exec(c.hhmm || ''); return m ? +m[1] + +m[2] / 60 : null; };
function bestWindow(hs) {
  if (hs.length < 3) return null; let best = null;
  for (let st = 4; st <= 19; st += 0.5) { const n = hs.filter(h => h >= st && h < st + 3).length; if (!best || n > best.n) best = { st, n }; }
  return best.n >= 2 ? { a: best.st, b: best.st + 3, n: best.n, tot: hs.length } : null;
}
const topOf = (arr, fn) => { const o = {}; arr.forEach(x => { const k = fn(x); if (k) o[k] = (o[k] || 0) + 1; }); const e = Object.entries(o).sort((a, b) => b[1] - a[1]); return e.length ? { k: e[0][0], n: e[0][1], all: e } : null; };
function simChips(s, key) {
  const r = s.ref, t = s.tm; if (!r || !t) return '';
  const lvl = (d, ok, pr) => d <= ok ? 'ok' : d <= pr ? 'pr' : 'df', out = [];
  if (r.wind != null && t.wind != null) out.push([lvl(Math.abs(r.wind - t.wind), 3, 8), 'Vent ' + Math.round(r.wind) + ' km/h']);
  if (r.dir != null && t.dir != null) out.push([lvl(angDiff(r.dir, t.dir), 30, 70), cardinal(r.dir)]);
  if (r.press != null && t.press != null) { const ar = r.pTrend == null ? '' : r.pTrend > 1 ? ' en hausse' : r.pTrend < -1 ? ' en baisse' : ' stable', l1 = lvl(Math.abs(r.press - t.press), 3, 6), l2 = r.pTrend != null && t.pTrend != null ? lvl(Math.abs(r.pTrend - t.pTrend), 1.5, 3) : 'ok', W = { ok: 0, pr: 1, df: 2 }; out.push([W[l1] >= W[l2] ? l1 : l2, Math.round(r.press) + ' hPa' + ar]); }
  if (r.cloud != null && t.cloud != null) out.push([lvl(Math.abs(r.cloud - t.cloud), 20, 40), r.cloud < 30 ? 'dégagé' : r.cloud < 70 ? 'variable' : 'couvert']);
  if (key && s.date) { const dd = Math.abs(doyOf(key) - doyOf(s.date)), dz = Math.min(dd, 365 - dd), mn = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'short' }).format(new Date(s.date + 'T12:00:00Z')); out.push([lvl(dz, 20, 45), 'Saison ' + mn]); }
  return out.map(([l, tx]) => '<span class="cchip"><i class="cd ' + l + '"></i>' + esc(tx) + '</span>').join('');
}
function simHtml(B, lbl) {
  const pool0 = B.pool || [], minP = (S.params.simMin || 70) / 100, pool = pool0.filter(s => s.score >= minP);
  if (!pool0.length) return '<span class="muted">Pas encore de prises archivées avec météo. Lancez l\'enrichissement dans Outils › Import Excel.</span>';
  if (!pool.length) return '<p class="muted nodays">Aucun jour passé semblable à ' + lbl + ' (ressemblance ≥ ' + Math.round(minP * 100) + ' %).</p>';
  const key = B.key, tp = S.params.tide, sp = daurOff(key) ? 'Loup' : (SIMSP || fishPriority(key, B).first), clr = SPCLR[sp], zn = id => { const z = S.zones.find(x => x.id === id); return z ? z.name : ''; };
  const mine = pool.map(s => Object.assign({}, s, { cs: s.catches.filter(c => c.species === sp) })), top = mine, used = mine, nd = mine.length;
  const hit = top.filter(s => s.cs.length).length, pass = sp === 'Loup' ? 'du loup' : 'de la daurade', close = pool.length;
  const conf = close >= 6 ? ['bonne', 'ok'] : close >= 3 ? ['moyenne', 'pr'] : ['faible', 'df'];
  const seg = (daurOff(key) ? ['Loup'] : ['Loup', 'Daurade']).map(x => '<button type="button" class="' + (x === sp ? 'on' : '') + '" data-simsp="' + x + '" aria-pressed="' + (x === sp) + '">' + ico('fish', 18) + ' ' + x + '</button>').join('');
  const sum = hit ? '<b>' + hit + '</b> jour' + (hit > 1 ? 's' : '') + ' semblable' + (hit > 1 ? 's' : '') + ' sur <b>' + top.length + '</b> ' + (hit > 1 ? 'ont' : 'a') + ' donné ' + pass + '.' : 'Aucun des <b>' + top.length + '</b> jours semblables n\'a donné ' + pass.replace('du ', 'de ').replace('de la ', 'de ') + '.';
  // ---- plan
  const cs = used.reduce((a, s) => a.concat(s.cs), []), rows = [];
  if (cs.length) {
    const z = topOf(cs.filter(c => c.zone), c => zn(c.zone)); if (z) rows.push(['pin', 'Zone', z.k, z.n + ' prise' + (z.n > 1 ? 's' : '') + ' sur ' + cs.filter(c => c.zone).length]);
    const hs = cs.map(hourDec).filter(h => h != null), w = bestWindow(hs); let win = w;
    if (w) { const sr = (() => { const p = parisParts(B.pk.sun.sunrise); return p.h + p.mi / 60; })(), ss = (() => { const p = parisParts(B.pk.sun.sunset); return p.h + p.mi / 60; })(); const rel = w.a <= sr + 1.5 && w.b >= sr - 1 ? ' · autour du lever du soleil' : w.a <= ss + 1 && w.b >= ss - 1.5 ? ' · autour du coucher du soleil' : ''; rows.push(['clock', 'Créneau', fmtH(w.a) + ' à ' + fmtH(w.b), w.n + ' prise' + (w.n > 1 ? 's' : '') + ' sur ' + w.tot + rel]); }
    if (sp === 'Loup') { const t = topOf(cs.filter(c => c.strata), c => STRATA_LBL[c.strata] || c.strata); if (t) rows.push(['fish', 'Technique', t.k, t.n + ' sur ' + cs.filter(c => c.strata).length]); }
    else { const bs = []; cs.forEach(c => (c.bait || []).forEach(b => bs.push(b))); const t = topOf(bs, b => b[0].toUpperCase() + b.slice(1)); if (t) rows.push(['fish', 'Appât', t.k, t.n + ' sur ' + cs.filter(c => c.bait && c.bait.length).length]); }
    const cur = cs.map(c => catchCurrent(c, tp)).filter(Boolean), tc = topOf(cur, x => x[0]);
    if (tc) { const obs = cur.filter(x => x[1]).length, tgt = win ? curWord(slopeAt(dayStartMs(key) + (win.a + 1.5) * 3600000, tp, S.forecast), tp) : null;
      rows.push(['wave', 'Courant', tc.k, tc.n + ' sur ' + cur.length + (obs === cur.length ? ' (observé)' : obs ? ' (' + obs + ' observé' + (obs > 1 ? 's' : '') + ')' : ' (estimé)') + (tgt ? ' · ' + lbl + ' à ce créneau : ' + tgt + (tp.calibrated ? '' : ' (indicatif)') : '')]); }
  }
  const plan = nd < 3 || !rows.length ? '' : '<div class="plan"><div class="plantitle">Plan suggéré par vos jours semblables (' + sp.toLowerCase() + ')</div>' + rows.map(r => '<div class="planrow"><span class="pic">' + ico(r[0], 20) + '</span><div><span class="pl">' + r[1] + '</span> <b>' + esc(r[2]) + '</b>' + (r[3] ? '<div class="ps">' + esc(r[3]) + '</div>' : '') + '</div></div>').join('');
  // ---- frise horaire
  const hrs = cs.map(hourDec).filter(h => h != null), X = h => 10 + (h - 5) * (320 / 17), cnt = {}; hrs.forEach(h => { const k = Math.floor(h); if (k >= 5 && k <= 21) cnt[k] = (cnt[k] || 0) + 1; });
  const mx = Math.max(1, ...Object.values(cnt)), w2 = bestWindow(hrs); let fr = '';
  if (nd >= 3 && rows.length && hrs.length >= 2) {
    const sr = parisParts(B.pk.sun.sunrise), ss = parisParts(B.pk.sun.sunset), xr = X(sr.h + sr.mi / 60), xs = X(ss.h + ss.mi / 60);
    if (w2) fr += '<rect x="' + X(w2.a) + '" y="6" width="' + (X(w2.b) - X(w2.a)) + '" height="40" rx="4" fill="' + clr + '" opacity="0.13"/>';
    fr += '<line x1="10" y1="46" x2="330" y2="46" stroke="var(--line)"/><line x1="' + xr + '" y1="6" x2="' + xr + '" y2="46" stroke="var(--gold)" stroke-dasharray="3 3"/><line x1="' + xs + '" y1="6" x2="' + xs + '" y2="46" stroke="var(--muted)" stroke-dasharray="3 3"/>';
    Object.keys(cnt).forEach(k => { const hgt = 6 + 30 * cnt[k] / mx; fr += '<rect x="' + (X(+k) + 3) + '" y="' + (46 - hgt) + '" width="13" height="' + hgt + '" rx="2" fill="' + clr + '"/><text x="' + (X(+k) + 9.5) + '" y="' + (46 - hgt - 2) + '" text-anchor="middle" font-size="12" fill="var(--text)">' + cnt[k] + '</text>'; });
    [6, 9, 12, 15, 18, 21].forEach(h => { fr += '<text x="' + X(h) + '" y="59" text-anchor="middle" font-size="12" fill="var(--muted)">' + h + ' h</text>'; });
    fr = '<svg viewBox="0 0 340 62" width="100%" role="img" aria-label="Heures des prises dans les jours semblables : trait doré lever du soleil, trait gris coucher du soleil">' + fr + '</svg><div class="ps">Prises par heure · trait doré : lever · trait gris : coucher</div>';
  }
  // ---- cartes
  const cardsSrc = mine.filter(s => !s.blank).slice(0, SIMMORE ? 10 : 5);
  const cards = cardsSrc.map(s => {
    const v = simVerdict(s.cs), pct = Math.round(s.score * 100), k = s.cs.length, other = s.catches.length - k;
    const nm = sp === 'Loup' ? ['loup', 'loups', 'pris', 'pris'] : ['daurade', 'daurades', 'prise', 'prises'], res = k ? '<span class="rchip" style="--rc:' + clr + '">' + ico('fish', 20) + ' <b>' + k + '</b> ' + (k > 1 ? nm[1] : nm[0]) + ' ' + (k > 1 ? nm[3] : nm[2]) + '</span>' : '<span class="rchip none"><span class="fx no">' + ico('fish', 20) + '</span> Pas de ' + nm[0] + '</span>';
    const det = k ? s.cs.map(c => { const cu = catchCurrent(c, tp); return '<div>' + esc(c.species) + ' ' + c.size + ' cm' + (c.hhmm ? ' · ' + esc(c.hhmm) : '') + (c.zone ? ' · ' + esc(zn(c.zone)) : '') + (c.strata ? ' · ' + esc(STRATA_LBL[c.strata] || c.strata) : '') + (c.lureModel ? ' · ' + esc(c.lureModel) : '') + (c.lureColor ? ' ' + esc(c.lureColor) : '') + (c.depthM != null ? ' · prof. ' + String(c.depthM).replace('.', ',') + ' m' : '') + (c.bait && c.bait.length ? ' · ' + esc(c.bait.join(' + ')) : '') + (cu ? ' · courant ' + cu[0] + (cu[1] ? '' : ' (estimé)') : '') + '</div>'; }).join('') : 'Aucune prise de ' + (sp === 'Loup' ? 'loup' : 'daurade') + ' ce jour-là' + (other ? ' (' + other + ' autre' + (other > 1 ? 's' : '') + ' poisson' + (other > 1 ? 's' : '') + ').' : '.');
    return '<details class="sim ' + v.c + (pct < 40 ? ' faint' : '') + '"><summary><div class="simhead"><span class="simdate">' + midD.format(new Date(s.date + 'T12:00:00Z')) + '</span><span class="simpct">' + pct + ' %</span></div><div class="simbar"><i style="width:' + pct + '%"></i></div><div class="rrow">' + res + '</div><div class="crow">' + simChips(s, key) + '</div></summary><div class="simdet">' + det + '</div></details>';
  }).join('');
  const more = mine.filter(s => !s.blank).length > 5 ? '<button type="button" class="btn ghost small" id="simMore">' + (SIMMORE ? 'Voir moins' : 'Voir plus de jours') + '</button>' : '';
  // ---- bredouilles (dates seulement)
  const bl = mine.filter(s => s.blank && s.score >= 0.5), blTxt = bl.length ? '<div class="blankline">' + ico('ban', 16) + ' Bredouilles (' + bl.length + ') : ' + bl.slice(0, 2).map(s => shortD.format(new Date(s.date + 'T12:00:00Z'))).join(' · ') + (bl.length > 2 ? ' +' + (bl.length - 2) : '') + '</div>' : '';
  const bt = backtest(S.catches, sp, undefined, undefined, S.blanks), nm1 = sp === 'Loup' ? 'du loup' : 'de la daurade', pc = x => Math.round(100 * x);
  const rel = bt.hi.n >= 8 && bt.lo.n >= 8 ? '<p class="simrel"><b>Fiabilité mesurée sur vos ' + bt.n + ' sorties</b> (anciennes et nouvelles, bredouilles comprises) : les jours annoncés bons ont donné ' + nm1 + ' <b>' + pc(bt.hi.y / bt.hi.n) + ' %</b> du temps, les jours annoncés mauvais <b>' + pc(bt.lo.y / bt.lo.n) + ' %</b> (en moyenne ' + pc(bt.base) + ' %).' + (S.blanks.length < 30 ? ' Vos sorties sans prise sont peu notées, ce qui gonfle ces chiffres.' : '') + '</p>' : '<p class="simrel muted">Pas assez de sorties passées avec météo pour mesurer la fiabilité.</p>';
  return '<div class="simseg" role="group" aria-label="Espèce">' + seg + '</div><div class="simtop"><span class="simsum">' + sum + '</span><span class="cchip conf">' + close + ' jours semblables trouvés</span></div>' + rel +
    (plan ? plan + fr + '</div>' : '') + cards + more + blTxt +
    '<p class="muted simlegend">Bande verte : belle pêche (3–4 étoiles) · orange : moyenne · rouge : mauvaise. Points : <i class="cd ok"></i> pareil que ' + lbl + ' <i class="cd pr"></i> presque pareil <i class="cd df"></i> différent. Seuil de ressemblance : ' + Math.round(minP * 100) + ' % (réglable dans Outils › Réglages). La saison pèse lourd dans les résultats : sur vos données, le loup se prend surtout d\'août à décembre et la daurade d\'avril à juillet. La météo et la lune affinent, elles ne décident pas.</p>';
}
const SPCLR = { Loup: 'var(--accent)', Daurade: 'var(--gold)' };
function seasonHtml(key) {
  const m = +key.split('-')[1], dau = S.catches.filter(c => c.species === 'Daurade' && +c.date.split('-')[1] >= 1 && +c.date.split('-')[1] <= 3).length;
  const loup = (m === 12 || m <= 3) ? '<b>Loup</b> : période de reproduction en Méditerranée (de décembre à mars). Les poissons reproducteurs sont plus vulnérables : pensez à la remise à l\'eau des gros sujets.' : '<b>Loup</b> : hors période de reproduction (prochaine : de décembre à mars).';
  const dor = m >= 4 && m <= 9 ? '<b>Daurade</b> : présente dans les lagunes et les zones côtières pour se nourrir (d\'avril à septembre).' : m >= 10 ? '<b>Daurade</b> : migration automnale des lagunes vers la mer pour se reproduire (d\'octobre à décembre) : peu présente dans l\'étang.' : '<b>Daurade</b> : saison creuse en lagune' + (dau ? ' (votre historique : ' + dau + ' daurade' + (dau > 1 ? 's' : '') + ' de janvier à mars).' : ' (aucune prise de janvier à mars dans votre historique).');
  return '<p>' + ico('fish', 18) + ' ' + loup + '</p><p>' + ico('fish', 18) + ' ' + dor + '</p><p class="muted">Sources : Ifremer / FAO (loup), Parc national des Calanques et Ifremer (daurade). Information, sans effet sur les calculs.</p>';
}
function waterHtml(key) {
  const le = (S.waterLog || []).slice(-1)[0], fresh = le && Date.now() - le.ts < 24 * 3600000, d0w = dayStartMs(key);
  if (fresh && le.ts >= d0w - 24 * 3600000 && le.ts <= d0w + 36 * 3600000) return '<div class="wmc"><span class="ic">' + ico('therm') + '</span><span class="bn">' + String(le.v).replace('.', ',') + ' °C</span><span class="bs">Étang, mesuré à ' + fmtTime(le.ts) + '</span><span class="bs">(sondeur)</span></div>';
  const t7 = dayStartMs(key) + 7 * 3600000; let best = null, bd = Infinity; (S.marine || []).forEach(r => { const d = Math.abs(r.t - t7); if (d < bd) { bd = d; best = r; } });
  const fr = (v, d) => v == null ? '—' : v.toFixed(d).replace('.', ',');
  if (!best || bd > 3 * 3600000 || best.sst == null) return '<div class="wmc"><span class="ic">' + ico('therm') + '</span><span class="bn">—</span><span class="bs">Eau à 7 h : connexion requise</span></div>';
  return '<div class="wmc"><span class="ic">' + ico('therm') + '</span><span class="bn">' + fr(best.sst, 1) + ' °C</span><span class="bs">Eau de mer à 7 h' + (best.wave != null ? ' · houle ' + fr(best.wave, 1) + ' m' : '') + '</span><span class="bs">valeur mer, pas étang</span></div>';
}
function moonHtml(mn) { return '<div class="wmc"><span class="ic">' + ico('moon') + '</span><span class="bn" style="font-size:1.15rem">' + esc(mn.name) + '</span><span class="bs">' + mn.illum + ' % · ' + esc(mn.tide) + '</span></div>'; }
function tideNote(key, lbl) {
  const tp = S.params.tide, ci = tp.calibInfo;
  return tp.calibrated && ci ? '<p class="muted">Indice calibré sur ' + Math.round((ci.to - ci.from) / 86400000) + ' jours de mesures réelles (écart moyen ' + ci.rms.toFixed(1).replace('.', ',') + ' cm) pour ' + lbl + ' ' + fmtDateFr(key) + '.</p>'
    : '<p class="warnline">' + ico('alert', 18) + ' Indice non calibré pour ' + lbl + ' ' + fmtDateFr(key) + ' : en Méditerranée la marée astronomique est très faible et la météo domine. Les heures d\'étale peuvent être décalées. Calibrage possible dans Outils › Réglages.</p>';
}

/* ===== Grille visuelle de 6 cases (coup d'œil) ===== */

const SVG = (p, s) => '<svg viewBox="0 0 24 24" width="' + (s || 36) + '" height="' + (s || 36) + '" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
const CLOUD = 'M7 18a4 4 0 0 1-.5-7.97 5.5 5.5 0 0 1 10.6-1.43A4.5 4.5 0 0 1 17.5 18z', CLOUD_UP = 'M7 15a4 4 0 0 1-.5-7.97 5.5 5.5 0 0 1 10.6-1.43A4.5 4.5 0 0 1 17.5 15z';
const IC = {
  wind: '<path d="M4 8h9a2.5 2.5 0 1 0-2.3-3.4M3 12h15a2.5 2.5 0 1 1-2.3 3.4M5 16h5a2.5 2.5 0 1 1-2.3 3.4"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/>',
  cloudsun: '<circle cx="8" cy="8" r="2.6"/><path d="M8 2.5v1M2.5 8h1M4.1 4.1l.7.7M11.9 4.1l-.7.7"/><path d="M9 20a3.5 3.5 0 0 1-.3-7 4.8 4.8 0 0 1 9.2 1A3.5 3.5 0 0 1 17.5 20z"/>',
  cloud: '<path d="' + CLOUD + '"/>', rain: '<path d="' + CLOUD_UP + '"/><path d="M8 18l-1 2.5M12 18l-1 2.5M16 18l-1 2.5"/>', storm: '<path d="' + CLOUD_UP + '"/><path d="M12.5 14.5l-2.5 3h3.5l-2.5 3.5"/>',
  wave: '<path d="M3 9.5c2.2-2.2 4.3-2.2 6.5 0s4.3 2.2 6.5 0 3.3-1.6 5 0M3 15c2.2-2.2 4.3-2.2 6.5 0s4.3 2.2 6.5 0 3.3-1.6 5 0"/>',
  pin: '<path d="M12 21s-6-5.5-6-10a6 6 0 0 1 12 0c0 4.5-6 10-6 10z"/><circle cx="12" cy="11" r="2.2"/>',
  walker: '<circle cx="9" cy="4.5" r="1.8"/><path d="M9 8v5l-2.5 6M9 13l2.5 6M9 9.5l4 2M13 11.5L21 4M21 4v7"/><circle cx="21" cy="12.5" r=".9"/>',
  kayak: '<circle cx="12" cy="5.5" r="1.8"/><path d="M12 7.5v3.5M2.5 16c5 3 14 3 19 0-5-3-14-3-19 0zM6 9.5l12 5.5"/>',
  fish: '<path d="M3 12c3.5-5 10-6 14-2.5L21 7v10l-4-2.5C13 18 6.5 17 3 12z"/><circle cx="8.5" cy="11" r=".6"/>',
  trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>', camera: '<path d="M4 8h3l1.5-2h7L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.2"/>', image: '<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="M4 17l5-4 4 3 3-2 4 3"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
  therm: '<path d="M10 14V5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0z"/><path d="M12 9v6"/>', moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
  ban: '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>', clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>', up: '<path d="M12 19V5M6 11l6-6 6 6"/>', down: '<path d="M12 5v14M6 13l6 6 6-6"/>'
};
const ico = (k, s) => SVG(IC[k], s);
Object.assign(IC, {
  sunrise: '<path d="M3 18h18M7 18a5 5 0 0 1 10 0M12 5v5M9.5 7.5L12 5l2.5 2.5"/>', sunset: '<path d="M3 18h18M7 18a5 5 0 0 1 10 0M12 10V5M9.5 7.5L12 10l2.5-2.5"/>',
  calendar: '<rect x="4" y="5.5" width="16" height="14.5" rx="2"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
  bolt: '<path d="M13 3L5 13.5h6L10 21l8-10.5h-6z"/>',
  boat: '<path d="M3 16h18l-2.5 4h-13z"/><path d="M12 3v13M12 4l6 10h-6M12 8l-5 6h5"/>', walk: '<circle cx="13" cy="4.5" r="1.7"/><path d="M12 8l-3 2.5 1 3.5M12 8l3 2.5 2 .5M10 14l-1 6M10 14l4 2.5.5 3.5"/>', percent: '<path d="M19 5L5 19"/><circle cx="7" cy="7" r="2"/><circle cx="17" cy="17" r="2"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6"/>',
  play: '<path d="M8 5.5v13l10-6.5z"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  locate: '<circle cx="12" cy="12" r="3.5"/><circle cx="12" cy="12" r="7.5"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>',
  search: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5.5 5.5"/>',
  edit: '<path d="M4 20l1-4.5L16.5 4a2 2 0 0 1 3 3L8 18.5z"/><path d="M14.5 6l3 3"/>',
  tag: '<path d="M3.5 12.5V4.5a1 1 0 0 1 1-1h8l8 8a1.5 1.5 0 0 1 0 2.1l-6.4 6.4a1.5 1.5 0 0 1-2.1 0z"/><circle cx="8" cy="8" r="1.3"/>',
  alert: '<path d="M12 4l9 15.5H3z"/><path d="M12 10v4.5M12 17.2v.1"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L3.5 9.7l5.9-.8z"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>', chart: '<path d="M5 20V10M12 20V4M19 20v-7"/>',
  worm: '<path d="M4 16c2-6 4-6 6-2s4 4 6-1 3-5 4-4"/><circle cx="19.6" cy="9.8" r=".7"/>',
  crab: '<ellipse cx="12" cy="13.5" rx="5.5" ry="4"/><path d="M6.5 11.5L3.5 7.5M3.5 7.5l2-.5M3.5 7.5l.3 2M17.5 11.5l3-4M20.5 7.5l-2-.5M20.5 7.5l-.3 2M8 17l-2 3M11 17.5l-.8 3M13 17.5l.8 3M16 17l2 3"/>',
  sad: '<circle cx="12" cy="12" r="9"/><path d="M9 9.5v.5M15 9.5v.5M8.5 16c1-1.5 2.2-2 3.5-2s2.5.5 3.5 2"/>',
  thumb: '<path d="M7 11v9H4v-9zM7 11l3.5-7a2 2 0 0 1 2.5 2.4L12.3 10H18a2 2 0 0 1 2 2.4l-1.2 6A2 2 0 0 1 16.8 20H7"/>',
  wow: '<circle cx="12" cy="12" r="9"/><path d="M9 9.5v.5M15 9.5v.5M8 13.5c1 3 2.5 4 4 4s3-1 4-4z"/>',
  arrowur: '<path d="M7 17L17 7M9 7h8v8"/>', arrowdr: '<path d="M7 7l10 10M17 9v8H9"/>', arrowr: '<path d="M5 12h14M13 6l6 6-6 6"/>'
});
const starsHtml = (n, max, sz) => { let h = ''; for (let i = 0; i < max; i++) h += '<span class="st ' + (i < n ? 'on' : 'off') + '">' + SVG(IC.star, sz || 14) + '</span>'; return '<span class="stars" role="img" aria-label="' + n + ' sur ' + max + '">' + h + '</span>'; };
function refreshLureLists() { const cnt = k => { const m = {}; S.catches.forEach(c => { if (c[k]) m[c[k]] = (m[c[k]] || 0) + 1; }); return Object.keys(m).sort((a, b) => m[b] - m[a]).slice(0, 30); }; [['dlModels', 'lureModel'], ['dlColors', 'lureColor']].forEach(([id, k]) => { const d = document.getElementById(id); if (d) d.innerHTML = cnt(k).map(x => '<option value="' + esc(x) + '">').join(''); }); }
function hydrateIcons(root) { (root || document).querySelectorAll('[data-ico]').forEach(e => { if (!e.querySelector('svg')) e.insertAdjacentHTML('afterbegin', ico(e.dataset.ico, +e.dataset.s || 18)); }); }

const RAIN_STRONG = new Set([65, 67, 82, 75, 86]), RAIN_ANY = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82]);
// Pas de daurade dans les propositions de tactique du 15 novembre au 31 décembre (choix de l'utilisateur : il ne la pêche plus à cette période).
const daurOff = key => { const p = String(key).split('-'), m = +p[1], d = +p[2]; return m === 12 || (m === 11 && d >= 15); };
function fishPriority(key, B) {
  const m = +key.split('-')[1], pool = [], good = (B.sim || []).filter(x => x.score >= 0.4 && !x.blank);
  if (good.length >= 3) good.forEach(x => x.catches.forEach(c => pool.push([c, x.score]))); else { const tdoy = doyOf(key); S.catches.forEach(c => { const d = Math.abs(doyOf(c.date) - tdoy); if (Math.min(d, 365 - d) <= 45) pool.push([c, 1]); }); }
  const v = { Loup: 0, Daurade: 0 }; pool.forEach(([c, w]) => { if (v[c.species] != null) v[c.species] += w * (isMaille(c, S.params) ? 1 : 0.3); });
  const tot = v.Loup + v.Daurade; let share; if (tot < 1) share = (m >= 4 && m <= 9) ? 0.3 : 0.8; else share = v.Loup / tot;   // part du loup
  const first = share >= 0.5 ? 'Loup' : 'Daurade', sh = first === 'Loup' ? share : 1 - share;
  if (daurOff(key)) return { first: 'Loup', second: null, n: pool.length, data: tot >= 1 };
  return { first, second: sh <= 0.8 ? (first === 'Loup' ? 'Daurade' : 'Loup') : null, n: pool.length, data: tot >= 1 };
}
// Silhouettes (loup : PhyloPic, Andrew Hoadley, CC0 ; daurade : image fournie par l'utilisateur). Même longueur d'affichage pour les deux (viewBox de 1536 de large).
const FISH_LOUP = '<svg class="fishsvg" viewBox="0 0 1536 705" fill="currentColor" aria-hidden="true"><g transform="translate(0,705) scale(0.1,-0.1)"><path d="M6337 6935 c-235 -359 -418 -526 -491 -446 -24 27 -43 94 -51 185 -4 43 -11 74 -14 69 -4 -4 -31 -64 -61 -133 -62 -145 -166 -358 -218 -445 -109 -184 -193 -239 -238 -154 -19 39 -44 151 -44 206 0 23 -4 44 -8 47 -5 3 -68 -189 -140 -427 -73 -238 -143 -468 -157 -513 l-25 -81 -100 -7 c-237 -15 -657 -85 -945 -157 -997 -250 -2050 -744 -3210 -1507 -461 -303 -503 -338 -567 -467 -44 -89 -53 -140 -52 -300 0 -137 2 -154 24 -199 189 -390 1564 -786 4087 -1177 l142 -22 127 -236 c373 -695 620 -1111 660 -1111 34 0 6 136 -56 275 -16 36 -28 65 -26 65 2 0 25 -27 51 -60 60 -74 160 -158 256 -216 93 -55 297 -124 308 -105 11 18 39 198 47 301 3 47 1 134 -5 193 -39 362 -215 618 -567 823 -43 25 -68 43 -54 40 123 -26 232 -31 640 -31 510 1 824 22 1585 106 400 44 1302 158 1372 174 18 4 46 -23 170 -172 81 -98 202 -239 268 -313 l120 -134 3 44 c2 25 7 49 12 54 15 15 57 -30 121 -129 32 -49 66 -99 74 -110 l16 -20 -6 20 c-17 49 -35 122 -35 143 0 63 79 21 224 -119 57 -54 111 -99 121 -99 24 0 298 276 471 475 531 610 924 1144 924 1254 0 27 -7 34 -49 56 -56 28 -87 62 -96 107 -7 28 -3 35 26 60 51 42 183 104 283 133 296 85 735 71 1174 -36 179 -44 283 -83 407 -154 329 -187 1050 -557 1410 -722 294 -135 423 -189 585 -243 160 -55 244 -69 280 -50 21 11 22 17 17 74 -16 167 -195 584 -624 1458 -176 359 -214 443 -208 466 9 44 82 150 368 544 512 704 670 968 685 1145 4 59 3 63 -26 92 -26 26 -38 31 -80 31 -317 0 -1205 -385 -2332 -1010 -465 -258 -458 -256 -820 -247 -310 8 -567 45 -1090 157 -198 43 -568 131 -610 146 -9 3 21 25 79 57 52 29 116 72 142 98 70 65 68 84 -25 223 -156 234 -494 674 -730 951 -163 189 -415 440 -505 500 -73 50 -73 50 -155 50 -73 0 -89 -4 -161 -38 -109 -52 -217 -126 -369 -252 -162 -135 -478 -449 -715 -712 -100 -112 -190 -207 -201 -213 -37 -20 -153 -10 -474 39 -71 11 -131 23 -134 25 -3 3 18 53 46 112 29 58 52 108 52 111 0 2 -17 -9 -37 -25 -63 -49 -102 -65 -119 -51 -20 16 -13 56 31 174 19 49 32 91 31 93 -2 1 -26 -11 -54 -28 -130 -81 -144 16 -47 309 25 74 43 136 41 139 -3 2 -26 -14 -53 -36 -68 -57 -162 -112 -193 -112 -88 0 -64 124 94 484 l17 38 -28 -20 c-15 -11 -41 -35 -58 -52 -69 -74 -194 -156 -221 -146 -33 13 4 184 67 308 33 65 21 62 -45 -9 -137 -147 -219 -165 -255 -55 -26 80 -23 381 6 523 3 16 2 29 -3 29 -5 -1 -40 -48 -77 -105z"/></g></svg>';
const FISH_DAU = '<svg class="fishsvg" viewBox="0 0 1536 917" fill="currentColor" aria-hidden="true"><path d="M2 459 L2 467 L4 471 L12 475 L22 475 L26 480 L28 488 L23 494 L3 496 L0 499 L1 507 L6 514 L11 515 L35 533 L66 548 L84 553 L151 588 L176 597 L221 623 L282 652 L344 677 L400 695 L405 702 L405 716 L407 724 L416 731 L421 746 L427 780 L425 802 L431 825 L441 847 L454 859 L480 916 L482 913 L488 881 L508 848 L524 826 L542 789 L546 771 L547 724 L550 720 L730 718 L760 707 L769 706 L771 710 L772 729 L776 731 L784 726 L788 726 L804 758 L814 769 L819 771 L822 768 L823 759 L830 753 L834 753 L854 765 L860 765 L868 762 L908 768 L935 768 L953 765 L973 757 L987 746 L1001 738 L1035 710 L1051 693 L1064 672 L1088 621 L1093 604 L1092 584 L1094 582 L1123 582 L1137 585 L1159 595 L1175 599 L1210 613 L1223 620 L1267 656 L1300 680 L1369 723 L1430 749 L1475 763 L1495 765 L1488 760 L1440 711 L1435 700 L1412 663 L1411 656 L1405 644 L1401 622 L1390 586 L1390 571 L1387 563 L1388 540 L1391 523 L1399 503 L1410 482 L1422 467 L1426 451 L1433 439 L1454 414 L1486 382 L1499 374 L1515 360 L1534 350 L1535 348 L1524 347 L1452 358 L1410 367 L1350 383 L1323 392 L1290 406 L1226 439 L1202 446 L1179 450 L1158 451 L1136 448 L1107 441 L1101 438 L1096 432 L1101 425 L1113 422 L1142 422 L1148 417 L1152 406 L1151 384 L1145 364 L1138 350 L1103 299 L1074 268 L1068 266 L1035 242 L1010 230 L968 215 L925 205 L909 205 L885 209 L875 208 L869 203 L870 195 L859 202 L850 205 L844 201 L842 196 L843 186 L847 179 L839 182 L822 193 L808 179 L807 176 L812 163 L811 159 L805 161 L797 168 L788 172 L782 171 L778 168 L772 155 L772 147 L776 134 L771 135 L751 148 L745 148 L737 141 L732 130 L733 114 L738 107 L727 111 L710 122 L702 119 L697 113 L695 107 L695 96 L701 78 L698 78 L667 102 L660 94 L659 82 L671 54 L654 63 L636 79 L631 79 L626 74 L625 67 L628 57 L638 41 L638 36 L607 59 L601 60 L599 57 L599 44 L602 34 L609 21 L602 24 L578 43 L570 43 L566 39 L563 30 L564 18 L570 1 L538 31 L530 36 L527 31 L527 18 L529 9 L533 3 L532 0 L514 19 L496 42 L447 114 L444 115 L440 112 L437 103 L436 91 L434 92 L415 128 L409 142 L407 152 L402 157 L375 161 L347 169 L329 170 L313 176 L295 189 L260 205 L213 233 L165 276 L111 315 L90 336 L49 387 L24 422 L14 442 L6 451Z"/></svg>';
const fishSil = sp => sp === 'Loup' ? FISH_LOUP : FISH_DAU;
function renderGrid(key, sfx, B, zs) {
  const box = $('#grid' + sfx); if (!box) return; if (!B.hasMeteo) { box.innerHTML = '<p class="muted">Pas de météo en mémoire : connectez-vous une fois.</p>'; return; }
  const d0 = dayStartMs(key), m7 = meteoAt(S.forecast, d0 + 7 * 3600000), win = (S.forecast || []).filter(r => r.t >= d0 + 5 * 3600000 && r.t <= d0 + 21 * 3600000);
  const tile = (cls, ic, main, sub, go, extra) => '<button type="button" class="bt ' + cls + '" data-go="' + go + '"><span class="ic">' + ic + '</span>' + main + (sub ? '<span class="bs">' + sub + '</span>' : '') + (extra || '') + '</button>';
  const f0 = v => v == null ? '—' : Math.round(v);
  // 1. vent + pression (7 h)
  let t1; if (m7) { const sf = safety({ wind: m7.wind, gust: m7.gust }), lv = sf.kayak.level, tr = B.sum && B.sum.pressTrend != null ? (B.sum.pressTrend > 2 ? ico('arrowur', 14) : B.sum.pressTrend < -2 ? ico('arrowdr', 14) : ico('arrowr', 14)) : '';
    t1 = tile(lv === 'red' ? 'r' : lv === 'orange' ? 'a' : 'g', ico('wind'), '<span class="bn"><span class="warr" style="transform:rotate(' + Math.round(((m7.dir || 0) + 180) % 360) + 'deg)">' + ico('up', 22) + '</span> ' + f0(m7.wind) + '</span>', 'km/h ' + (m7.dir != null ? cardinal(m7.dir) : '') + ' · raf. ' + f0(m7.gust) + '<br>' + f0(m7.press) + ' hPa ' + tr + ' · 7 h', 'wind'); } else t1 = tile('n', ico('wind'), '<span class="bn">—</span>', '', 'wind');
  // 2. température 7 h + ciel (rouge si orage / pluie forte, sinon bleu)
  const storm = win.some(r => STORM.has(r.code)), strong = win.some(r => RAIN_STRONG.has(r.code)), rain = win.some(r => RAIN_ANY.has(r.code)), cl = m7 && m7.cloud != null ? m7.cloud : null;
  const sky = storm ? [ico('storm'), 'Orage', 'r'] : strong ? [ico('rain'), 'Pluie forte', 'r'] : rain ? [ico('rain'), 'Averses', 'b'] : cl == null ? [ico('cloudsun'), 'Ciel ?', 'b'] : cl >= 60 ? [ico('cloud'), 'Couvert', 'b'] : cl >= 20 ? [ico('cloudsun'), 'Dégagé', 'b'] : [ico('sun'), 'Ensoleillé', 'b'];
  const t2 = tile(sky[2], sky[0], '<span class="bn">' + (m7 && m7.temp != null ? Math.round(m7.temp) + ' °C' : '—') + '</span>', sky[1] + ' · 7 h', 'sky');
  // 3. marée (sans code couleur)
  const ser = B.tt.series || [], lo = ser.length ? ser.reduce((a, b) => b.v < a.v ? b : a) : null, hi = ser.length ? ser.reduce((a, b) => b.v > a.v ? b : a) : null;
  // 4. zones : top 3 (noms exacts), hors zones interdites
  const sf = B.saf; let t4;
  const top = S.zones.filter(z => zs && zs.stars[z.id]).filter(z => { const rule = ({ violet: 'ponton', turquoise: 'vidourle', 'bleu-mer': 'espiguette' })[z.id] || 'kayak'; return !(sf && sf[rule] && sf[rule].level === 'red'); }).sort((a, b) => zs.stars[b.id] - zs.stars[a.id]).slice(0, 3);
  if (top.length) t4 = tile(zs.stars[top[0].id] >= 4 ? 'g' : 'a', ico('pin'), '<span class="zl">' + top.map((z, i) => '<span><i style="background:' + esc(z.color) + '"></i>' + (i + 1) + '. ' + esc(z.name) + ' ' + starsHtml(zs.stars[z.id], 5, 12) + ' <small>' + ((zs.days || {})[z.id] || 0) + ' j</small></span>').join('') + '</span>', '', 'zones');
  else if (zs && S.zones.some(z => zs.stars[z.id])) t4 = tile('r', ico('ban'), '<span class="bn" style="font-size:16px">Zones déconseillées</span>', 'orage, rafales ou houle', 'zones');
  else t4 = tile('n', ico('pin'), '<span class="bn" style="font-size:16px">Pas assez de prises</span>', 'dans les zones', 'zones');
  // 5. type de pêche
  let t5; if (sf) { const lv = sf.kayak.level; t5 = lv === 'red' ? tile('a', ico('walker'), '<span class="bn" style="font-size:18px">À pied</span>', 'embarcation interdite', 'fiche') : tile(lv === 'orange' ? 'a' : 'g', ico('kayak'), '<span class="bn" style="font-size:18px">En embarcation</span>', lv === 'orange' ? 'prudence' : 'ou à pied', 'fiche'); } else t5 = tile('n', ico('walker'), '<span class="bn">—</span>', '', 'fiche');
  // 6. poisson visé
  const fp = fishPriority(key, B), t6 = tile('g', fishSil(fp.first), '<span class="bn">' + fp.first + '</span>', '', 'sim', '');
  box.innerHTML = t1 + t2 + t4 + t5 + t6;
}
function tideCardHtml(key, B, today) {
  const rows = S.forecast || [], tp = S.params.tide, ex = B.tt.extrema || [];
  const T = today ? Date.now() : dayStartMs(key) + 7 * 3600000;
  let ban = '';
  try {
    const nx = findExtrema(levelSeries(T - 14 * 3600000, T + 14 * 3600000, 10, tp, rows)).find(x => x.t > T);
    if (nx) { const rise = nx.type === 'high'; ban = '<div class="tidebanner ' + (rise ? 'in' : 'out') + '">' + ico(rise ? 'up' : 'down', 22) + '<b>' + (rise ? 'Courant rentrant' : 'Courant sortant') + '</b><span>' + (today ? 'jusqu\'à ' : 'à 7 h, jusqu\'à ') + fmtTime(nx.t) + '</span></div>'; }
  } catch (err) { ban = ''; }
  const lines = ex.map(x => '<li>' + ico(x.type === 'high' ? 'up' : 'down', 16) + '<span><b>' + (x.type === 'high' ? 'Haute ' : 'Basse ') + fmtTime(x.t) + '</b></span><small>' + (x.type === 'high' ? 'fin de montée' : 'début de montée') + '</small></li>').join('');
  const sun = B.pk && B.pk.sun ? '<div class="sunrow"><span>' + ico('sunrise', 20) + ' Lever ' + fmtTime(B.pk.sun.sunrise) + '</span><span>' + ico('sunset', 20) + ' Coucher ' + fmtTime(B.pk.sun.sunset) + '</span></div>' : '';
  return ban + (lines ? '<ul class="tideln">' + lines + '</ul>' : '<p class="muted">Pas assez de variation estimée ce jour.</p>') + sun + (S.params.tide.calibrated ? '' : '<p class="tidenote">Heures estimées, modèle non calibré.</p>');
}
function renderDay(key, sfx, lbl, today) {
  const q = id => $('#' + id + sfx), h = parisParts(Date.now()).h, from = today ? Math.min(Math.max(h, 5), 20) : null, B = buildBriefing(key, from);
  q('tideChart').className = ''; q('tideChart').innerHTML = tideCardHtml(key, B, today);
  const k = B.tt.keys, f = t => t ? fmtTime(t) : '—';
  q('tideTimes').innerHTML = '';
  const mn = B.moon; q('moonBox').className = ''; q('moonBox').innerHTML = moonHtml(mn);
  q('peaksBox').className = ''; q('peaksBox').innerHTML = '<ul class="kv">' + B.pk.peaks.filter(p => !/^Étale/.test(p.label)).map(p => '<li>' + (p.major ? '<span class="pkstar">' + SVG(IC.star, 14) + '</span> ' : '') + p.label + ' : ' + fmtTime(p.a) + '–' + fmtTime(p.b) + '</li>').join('') + '</ul><p class="muted">L\'étoile marque l\'aube ou le crépuscule combiné à un changement de courant. Règle générale de pêche, pas calculée sur vos prises.</p>';
  const sb = q('similarBox'); sb.className = ''; sb.innerHTML = simHtml(B, lbl);
  if (q('waterBox')) { q('waterBox').className = ''; q('waterBox').innerHTML = waterHtml(key); }
  renderGrid(key, sfx, B, window.CP && CP.zoneScores ? CP.zoneScores(key) : null);
  B.from = from; return B;
}
const fmtLong = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
const longDate = key => fmtLong.format(new Date(key + 'T12:00:00Z'));
function renderBriefing() {
  if (!$('#tideChart')) return; const key = tomorrowKey(), k0 = dateKey(Date.now()), B = renderDay(key, '', 'demain', false), B0 = renderDay(k0, 'T', "aujourd'hui", true); freezePred(key, B); freezePred(k0, B0);
  { const sb = $('#seasonBoxO'); if (sb) { sb.className = ''; sb.innerHTML = seasonHtml(k0); $('#seasonDate').textContent = 'Informations pour ' + longDate(k0) + '. Sans effet sur les calculs.'; } }
  const srcTxt = '<br><small>Météo : ' + esc(S.forecastSrc || 'modèle Open-Meteo') + '</small>'; $('#banTomorrow').innerHTML = ico('calendar', 20) + ' Prévisions de demain : ' + longDate(key) + srcTxt; $('#banToday').innerHTML = ico('sun', 20) + " Conditions d'aujourd'hui : " + longDate(k0) + ' (mis à jour ' + fmtTime(Date.now()) + ')' + srcTxt;
  const tb = $('#todayBody'); tb.className = '';
  tb.innerHTML = B0.hasMeteo ? ficheHtml({ key: k0, title: "Conditions d'aujourd'hui, " + longDate(k0), range: 'de ' + B0.from + 'h à 21h', sum: B0.sum, saf: B0.saf, keys: B0.tt.keys, moon: B0.moon, strata: B0.strata }) : '<p class="muted">Pas de météo en mémoire. Connectez-vous une fois pour récupérer les prévisions.</p>';
  const st = $('#fiche-status'); const pinned = S.fiche && S.fiche.key === key;
  if (!B.hasMeteo) st.textContent = 'Pas de météo en mémoire. Connectez-vous une fois pour récupérer les prévisions.';
  else if (!pinned) st.textContent = 'Prévisions du ' + new Date(S.fetched).toLocaleString('fr-FR', { timeZone: TZ, dateStyle: 'short', timeStyle: 'short' }) + '. Fiche non générée.';
  renderFiche(B);
}
function ficheHtml(F) {
  if (!F) return ''; const sf = F.saf, row = (n, o) => o ? '<li>' + dot(o.level) + '<b>' + n + '</b> : ' + esc(o.text) + '</li>' : '';
  return '<div class="fiche"><h3>' + esc(F.title || ('Fiche de demain, ' + fmtDateFr(F.key))) + '</h3><p class="muted">Prévisions ' + (F.range || 'de 5h à 21h') + '</p>' + (F.sum ? '<p>Vent ' + Math.round(F.sum.wind) + ' km/h (rafales ' + Math.round(F.sum.gust) + ') du ' + cardinal(F.sum.dir) + ' · pression ' + Math.round(F.sum.press) + ' hPa' + (F.sum.pressTrend != null ? ' (' + (F.sum.pressTrend >= 0 ? '+' : '') + F.sum.pressTrend.toFixed(1) + ')' : '') + (F.sum.storm ? ' · orage prévu' : '') + '</p>' : '<p class="muted">Pas de météo disponible.</p>') +
    (sf ? '<ul class="kv">' + row('Kayak / annexe', sf.kayak) + row("Plage de l'Espiguette", sf.espiguette) + row('Ponton Grégau', sf.ponton) + row('Canal du Vidourle', sf.vidourle) + '</ul>' : '') +
    (F.keys ? '<p>Marée (indice) : haute <b>' + fmtTime(F.keys.finMontee) + '</b>, basse <b>' + (F.keys.basse ? fmtTime(F.keys.basse) : '—') + '</b>.</p>' : '') +
    '<p>' + esc(F.moon.name) + ' (' + F.moon.illum + ' %), ' + esc(F.moon.tide) + '</p>' + (F.strata ? '<p>Leurre à loup conseillé : <b>' + esc(F.strata.label) + '</b> (' + esc(F.strata.basis) + ').</p>' : '') +
    '<p class="muted">Aide à la décision : vérifiez la météo marine officielle avant de sortir.</p></div>';
}
function renderFiche(B) {
  let box = $('#ficheBody'); if (!box) { box = document.createElement('div'); box.id = 'ficheBody'; $('#fiche-j1').insertBefore(box, $('#fiche-j1 .row')); }
  box.innerHTML = S.fiche && S.fiche.key === B.key ? ficheHtml(S.fiche) : '';
}
async function generateFiche(auto) {
  await refreshForecast(true); const key = tomorrowKey(); if (!auto && !inSeason(key)) toast('Hors saison (1er mars – 31 décembre) : fiche générée quand même.');
  const B = buildBriefing(key); if (!B.hasMeteo) { if (!auto) toast('Aucune météo disponible. Connectez-vous une fois.'); return; }
  S.fiche = { key, generated: Date.now(), sum: B.sum, saf: B.saf, keys: B.tt.keys, moon: B.moon, strata: B.strata, sim: B.sim.map(s => ({ date: s.date, score: s.score })) };
  await db.cfgSet('fiche', S.fiche); renderBriefing(); toast((auto ? 'Fiche automatique du ' : 'Fiche du ') + fmtDateFr(key) + (auto ? ' prête.' : ' figée.'));
}
function ficheText(F) {
  const t = ['Fiche pêche du ' + fmtDateFr(F.key)]; if (F.sum) t.push('Vent ' + Math.round(F.sum.wind) + ' km/h, rafales ' + Math.round(F.sum.gust) + ' (' + cardinal(F.sum.dir) + '), pression ' + Math.round(F.sum.press) + ' hPa' + (F.sum.storm ? ', ORAGE' : ''));
  if (F.saf) t.push('Kayak : ' + F.saf.kayak.text, 'Espiguette : ' + F.saf.espiguette.text);
  if (F.keys) t.push('Marée (indice) : haute ' + fmtTime(F.keys.finMontee) + (F.keys.basse ? ', basse ' + fmtTime(F.keys.basse) : ''));
  t.push('Lune : ' + F.moon.name + ' ' + F.moon.illum + ' %'); if (F.strata) t.push('Leurre loup : ' + F.strata.label); return t.join('\n');
}

/* ---- Zones ---- */
function fillZones() {
  const sel = $('#fZone'); if (sel) sel.innerHTML = '<option value="">Auto (GPS)</option>' + S.zones.map(z => '<option value="' + esc(z.id) + '">' + esc(z.name) + '</option>').join('');
  const ul = $('#zoneList'); if (ul && !(root.CP && root.CP.zonesUI)) ul.innerHTML = S.zones.map(z => '<li><i style="background:' + esc(z.color) + '"></i><span>' + esc(z.name) + (z.provisional ? ' <small class="muted">(position à régler)</small>' : '') + '</span></li>').join('');
}
function getPosition() { return new Promise(res => { if (!navigator.geolocation) return res(null); navigator.geolocation.getCurrentPosition(p => res({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }), () => res(null), { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }); }); }

/* ---- Session ---- */
const fmtChrono = ms => { const s = Math.floor(ms / 1000); return pad(Math.floor(s / 3600)) + ':' + pad(Math.floor(s % 3600 / 60)) + ':' + pad(s % 60); };
function sessionCatches() { return S.active ? S.catches.filter(c => c.sessionId === S.active.id) : []; }
function sessCount() {
  const box = $('#sessCount'); if (!box) return; const act = !!S.active, td = dateKey(Date.now());
  const list = act ? sessionCatches() : S.catches.filter(c => c.date === td);
  const fish = list.filter(c => c.species !== 'Seiche'), m = fish.filter(c => isMaille(c, S.params)).length, n = fish.length - m, pc = fish.length ? Math.round(m * 100 / fish.length) : null, se = list.length - fish.length;
  box.innerHTML = '<div class="sc sc-m"><b>' + m + '</b><span>maillé' + (m > 1 ? 's' : '') + '</span></div><div class="sc sc-n"><b>' + n + '</b><span>non maillé' + (n > 1 ? 's' : '') + '</span></div><div class="sc sc-p"><b>' + ico('percent', 22) + ' ' + (pc == null ? '—' : pc) + '</b><span>maillé</span></div>';
  $('#scTitle').textContent = (act ? 'Cette session' : "Aujourd'hui (pas de session en cours)") + (se ? ' · ' + se + ' seiche' + (se > 1 ? 's' : '') : '');
}
function renderSession() {
  sessCount();
  const a = S.active, po = !$('#startPanel').hidden || !$('#cancelPanel').hidden; $('#endRow').hidden = !a || !$('#cancelPanel').hidden; $('#startRow').hidden = !!a || po; $('#startLbl').hidden = !!a || po;
  $('#distKm').textContent = (a ? a.dist : 0).toFixed(2).replace('.', ','); $('#distSteps').textContent = a ? Math.round(a.dist * 1320) : 0;
  $('#sessStars').innerHTML = starsHtml(a ? sessionStars(sessionCatches(), S.params) : 0, 4, 18);
}
const GAP_MS = 120000, V_MAX = 9;   // coupure = plus de 2 min sans point ; vitesse plausible maxi en kayak/à pied : 9 km/h
function gpsAcc(a) { return a.gps || (a.gps = { cov: 0, est: 0, lost: 0, estKm: 0 }); }
function startWatch() {
  if (!navigator.geolocation || S.watch != null) return; let n = 0;
  S.watch = navigator.geolocation.watchPosition(p => {
    if (!S.active || p.coords.accuracy > 30) return; const a = S.active, g = gpsAcc(a), t = Date.now(), pt = { lat: p.coords.latitude, lon: p.coords.longitude };
    const seen = S.lastSeen || (a.lastSeen || null);
    let flag = 0;
    if (S.last) {
      const d = haversine(S.last, pt), dt = seen ? t - seen : 0;
      if (dt > GAP_MS && d >= 50) {                                   // coupure : estimé en ligne droite si la vitesse est plausible
        if (d / 1000 / (dt / 3600000) <= V_MAX) { a.dist += d / 1000; g.estKm += d / 1000; g.est += dt; flag = 1; } else { g.lost += dt; flag = 2; }
      } else {
        if (d > 200) { S.lastSeen = t; return; }                      // saut aberrant du GPS
        g.cov += dt;
        if (d < 4) { S.lastSeen = t; if (++n % 5 === 0) saveActive(); return; }
        a.dist += d / 1000;
      }
    }
    { const tk = a.track || (a.track = []), lp = tk[tk.length - 1]; if (!lp || flag || haversine({ lat: lp[0], lon: lp[1] }, pt) >= 12) tk.push([+pt.lat.toFixed(5), +pt.lon.toFixed(5), t].concat(flag ? [flag] : [])); }
    S.last = pt; S.lastSeen = t; a.last = pt; a.lastSeen = t; if (++n % 5 === 0) saveActive();
  }, () => {}, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
}
function saveActive() { if (S.active) { if (S.last) S.active.last = S.last; if (S.lastSeen) S.active.lastSeen = S.lastSeen; db.cfgSet('activeSession', S.active); } }
function restartWatch() { if (S.watch != null && navigator.geolocation) navigator.geolocation.clearWatch(S.watch); S.watch = null; startWatch(); }
function stopWatch() { if (S.watch != null && navigator.geolocation) navigator.geolocation.clearWatch(S.watch); S.watch = null; S.last = null; S.lastSeen = null; }
/* Écran gardé allumé pendant la session (Screen Wake Lock) */
function showWake() { const e = $('#gpsInfo'); if (!e) return; if (!S.active) { e.hidden = true; return; } e.hidden = false; e.className = 'muted gpsinfo ' + (S.wakeOk ? 'ok' : 'ko'); e.textContent = S.wakeOk ? 'Écran gardé allumé · GPS actif' : ('wakeLock' in navigator ? "Écran non maintenu allumé : l'appli doit rester visible (ou désactivez l'économie d'énergie)." : "Ce navigateur ne peut pas garder l'écran allumé : le GPS s'arrêtera au verrouillage."); }
async function wakeOn() {
  if (!S.active) return; try { if (S.wl && !S.wl.released) { S.wakeOk = true; return showWake(); } if (!('wakeLock' in navigator)) { S.wakeOk = false; return showWake(); }
    S.wl = await navigator.wakeLock.request('screen'); S.wakeOk = true; S.wl.addEventListener('release', () => { S.wakeOk = false; showWake(); }); } catch (e) { S.wakeOk = false; } showWake();
}
function wakeOff() { try { if (S.wl) S.wl.release(); } catch (e) {} S.wl = null; S.wakeOk = false; showWake(); }
function gpsSummary(g, startTs, endTs) {   // couverture GPS de la session
  const tot = Math.max(0, endTs - startTs); if (!g || !tot) return null; return { cov: g.cov, est: g.est, lost: g.lost, estKm: g.estKm, tot };
}
async function startSession(mode, info) {
  info = info || {};
  S.active = { id: Date.now(), start: Date.now(), mode, wx: info.wx || null, air: info.air != null ? info.air : null, water: info.water != null ? info.water : undefined, dist: 0, touches: 0, touchLog: [], blank: false, pred: predFor(Date.now()), gps: { cov: 0, est: 0, lost: 0, estKm: 0 }, track: [] }; S.last = null; S.lastSeen = Date.now(); S.active.lastSeen = S.lastSeen; if (S.active.water === undefined) delete S.active.water; await db.cfgSet('activeSession', S.active);
  if (info.water != null) { S.waterLog = (S.waterLog || []).concat([{ ts: Date.now(), v: info.water }]).slice(-500); await db.cfgSet('waterLog', S.waterLog); renderBriefing(); }
  { const k = dateKey(Date.now()); if (!S.preds) S.preds = {}; if (S.active.pred && !S.preds[k]) { S.preds[k] = S.active.pred; db.cfgSet('preds', S.preds); } } startWatch(); wakeOn(); tickStart(); renderSession(); const pre = $('#sessSummary'); if (pre) pre.innerHTML = '';
  if (mode === 'kayak' && S.forecast) { const B = buildBriefing(dateKey(Date.now())); if (B.saf && B.saf.kayak.level === 'red') toast('Sécurité : ' + B.saf.kayak.text); }
}
function tickStart() { clearInterval(S.timer); S.timer = setInterval(renderSession, 1000); }
function curWater(ts, maxH) { const L = (S.waterLog || []).filter(w => w.ts <= ts + 3600000 && ts - w.ts <= (maxH || 8) * 3600000); return L.length ? L[L.length - 1].v : null; }
async function addBlank(ts, water) {
  const date = dateKey(ts); if (S.catches.some(c => c.date === date) || (S.blanks || []).some(b => b.date === date)) return false;
  const b = { id: Date.now(), ts, date, hhmm: fmtTime(ts), meteo: meteoAt(S.forecast, ts), moonAge: moonInfo(ts).age, water: water != null ? water : curWater(ts) };
  S.blanks = (S.blanks || []).concat([b]); await db.cfgSet('blanks', S.blanks); return true;
}
async function endSession() {
  const a = S.active; if (!a) return; a.end = Date.now(); { const g = gpsAcc(a), ls = S.lastSeen || a.lastSeen || a.start; if (a.end - ls > GAP_MS) g.lost += a.end - ls; } stopWatch(); wakeOff(); clearInterval(S.timer);
  const cs = sessionCatches(), stars = sessionStars(cs, S.params), c = cpue(a, cs, S.params), rec = Object.assign({}, a, { stars, cpue: c, catches: cs.length });
  const wEnd = a.water != null ? a.water : curWater(Date.now());
  if (cs.length === 0 && a.end - a.start >= 900000) await addBlank(a.start, wEnd);   // bredouille automatique (15 min minimum)
  const saved = Object.assign({ id: a.id, water: wEnd, start: a.start, end: a.end, mode: a.mode, dist: a.dist, gps: gpsSummary(a.gps, a.start, a.end), track: a.track || [], touches: a.touches, wx: a.wx || null, air: a.air != null ? a.air : null, touchLog: a.touchLog || [], pred: a.pred || null, blank: cs.length === 0, stars, cpue: c, catches: cs.length, note: '' }, sessSnapshot(a));
  await db.put('sessions', saved); if (S.sessDays) S.sessDays.add(dateKey(a.start));
  S.active = null; await db.cfgSet('activeSession', null); showWake(); S.lastId = null; renderLast();
  let box = $('#sessSummary'); if (!box) { box = document.createElement('div'); box.id = 'sessSummary'; box.className = 'card'; $('#tab-session').insertBefore(box, $('#tab-session .card:nth-of-type(2)')); }
  const f = (v, u) => v == null ? '<span class="muted">non calculé</span>' : v.toFixed(2).replace('.', ',') + ' ' + u;
  box.innerHTML = '<h2>Bilan de session ' + starsHtml(stars, 4, 18) + '</h2><ul class="kv"><li>Durée : ' + c.minutes + ' min · ' + c.km.toFixed(2).replace('.', ',') + ' km</li><li>Prises maillées : <b>' + c.perSortie + '</b></li><li>Par heure : ' + f(c.perHour, '/ h') + (c.minutes < 15 ? ' <small class="muted">(durée &lt; 15 min)</small>' : '') + '</li><li>Par km : ' + f(c.perKm, '/ km') + '</li></ul>';
  renderSession(); toast('Session terminée : ' + starString(stars)); showSessFiche(saved.id);
}

/* ---- Prises ---- */
function readForm() {
  const v = id => $('#' + id).value, num = id => { const x = parseFloat(String(v(id)).replace(',', '.')); return isFinite(x) ? x : null; };
  return { species: v('fSpecies'), size: num('fSize'), weight: num('fWeight'), zoneId: v('fZone'), strata: v('fSpecies') === 'Loup' ? v('fStrata') : '', lureModel: v('fSpecies') === 'Loup' ? v('fLureModel').trim() : '', lureColor: v('fSpecies') === 'Loup' ? v('fLureColor').trim() : '', depthM: v('fSpecies') === 'Loup' ? num('fDepth') : null, bait: v('fSpecies') === 'Daurade' ? [...document.querySelectorAll('.fBait:checked')].map(x => x.value) : [], water: num('fWater') != null ? num('fWater') : curWater(Date.now()), wpt: v('fWpt').trim(), current: v('fCurrent'), notes: v('fNotes').trim() };
}
async function addCatch(f, opts) {
  opts = opts || {}; const now = opts.ts || Date.now(), date = opts.date || dateKey(now), hhmm = opts.hhmm || (pad(parisParts(now).h) + ':' + pad(parisParts(now).mi));
  const ts = opts.ts || catchTs(date, hhmm); let zone = f.zoneId || null, zoneNote = '', lat = null, lon = null;
  let gpsLater = false;
  if (zone && opts.gps !== false) gpsLater = true;
  if (!zone && opts.gps !== false) { const pos = await getPosition(); if (pos) { lat = pos.lat; lon = pos.lon; const r = assignZone(pos, S.zones); if (r) { zone = r.zone.id; zoneNote = r.confirm ? 'à confirmer (' + r.dist + ' m)' : ''; } } }
  const wp = weightParams(); let weight = f.weight, weightEst = false;
  if (!(weight > 0)) { const e = estWeightKg(f.species, f.size, wp); if (e != null) { weight = +e.toFixed(3); weightEst = true; } else weight = null; }
  const meteo = meteoAt(S.forecast, ts), sea = seaAt(S.marine, ts), rec = { sea, ts, date, hhmm, species: f.species, size: f.size, weight, weightEst, zone, zoneNote, strata: f.strata || '', lureModel: f.lureModel || '', lureColor: f.lureColor || '', depthM: f.depthM != null ? f.depthM : null, bait: f.bait || [], water: f.water, wpt: f.wpt || '', current: f.current || '', notes: f.notes || '',
    sessionId: S.active ? S.active.id : null, meteo: meteo || null, moonAge: moonInfo(ts).age, lat, lon, photoId: (root.CP && root.CP.takePhoto) ? root.CP.takePhoto() : null };
  rec.id = await db.put('prises', rec); if (gpsLater) getPosition().then(async pos => { if (!pos) return; rec.lat = pos.lat; rec.lon = pos.lon; rec.gpsAcc = Math.round(pos.acc || 0); if (!S.catches.includes(rec)) return; await db.put('prises', rec); document.dispatchEvent(new CustomEvent('cp:catches')); }).catch(() => {}); S.catches.unshift(rec); S.catches.sort((a, b) => b.ts - a.ts); S.cal = calibrateWeights(S.catches);
  const n = (await db.cfgGet('unsaved', 0)) + 1; await db.cfgSet('unsaved', n); if (n >= 5) toast(n + ' prises non sauvegardées : Outils › Réglages › Sauvegarde');
  document.dispatchEvent(new CustomEvent('cp:catches')); return rec;
}
function fillForm(r) {
  const set = (id, v) => { const x = $('#' + id); if (x) x.value = v == null ? '' : v; };
  set('fSpecies', r.species); $('#fSpecies').dispatchEvent(new Event('change')); set('fSize', r.size); set('fWeight', r.weightEst ? '' : r.weight); set('fZone', r.zone || ''); set('fStrata', r.strata); set('fLureModel', r.lureModel); set('fLureColor', r.lureColor); set('fDepth', r.depthM); set('fWater', r.water); set('fWpt', r.wpt); set('fCurrent', r.current); set('fNotes', r.notes);
  document.querySelectorAll('.fBait').forEach(x => { x.checked = (r.bait || []).includes(x.value); });
}
function clearForm() { ['fSize', 'fWeight', 'fWpt', 'fNotes', 'fWater', 'fLureModel', 'fLureColor', 'fDepth'].forEach(i => $('#' + i).value = ''); $('#fCurrent').value = ''; document.querySelectorAll('.fBait').forEach(x => x.checked = false); }
async function saveCatch() {
  const f = readForm(); if (!(f.size > 0)) { toast('Indiquez la taille (cm).'); return; }
  const old = S.editing; let rec;
  if (old) {   // correction : la nouvelle version garde l'heure, la session, la position et la photo de l'ancienne
    rec = await addCatch(f, { ts: old.ts, date: old.date, hhmm: old.hhmm, gps: false }); rec.sessionId = old.sessionId; rec.lat = old.lat; rec.lon = old.lon; if (old.gpsAcc != null) rec.gpsAcc = old.gpsAcc; if (rec.photoId == null) rec.photoId = old.photoId; if (!f.zoneId) { rec.zone = old.zone; rec.zoneNote = old.zoneNote; }
    await db.put('prises', rec); await db.del('prises', old.id); S.catches = S.catches.filter(c => c.id !== old.id); S.editing = null;
  } else rec = await addCatch(f);
  S.lastId = rec.id; clearForm();
  const cat = category(rec.species, rec.size, S.params); toast((old ? 'Prise corrigée : ' : '') + rec.species + ' ' + rec.size + ' cm · ' + cat + (rec.zoneNote ? ' · zone ' + rec.zoneNote : '')); renderAll(); renderLast();
}
/* Démarrage (météo, eau, air) et annulation d'une session */
function initStart() {
  let mode = null, wx = ''; const $p = $('#startPanel'), $c = $('#cancelPanel');
  const num = (id, lo, hi) => { const x = parseFloat(String($(id).value).replace(',', '.')); return isFinite(x) && x >= lo && x <= hi ? x : null; };
  const open = m => { mode = m; wx = ''; $('#startTitle').textContent = m === 'kayak' ? 'Départ en kayak / bateau' : 'Départ à pied'; document.querySelectorAll('.wxbtn').forEach(b => b.setAttribute('aria-pressed', 'false')); $('#sWater').value = ''; $('#sAir').value = ''; $p.hidden = false; renderSession(); };
  $('#btnStartKayak').addEventListener('click', () => open('kayak')); $('#btnStartFoot').addEventListener('click', () => open('pied'));
  document.querySelectorAll('.wxbtn').forEach(b => b.addEventListener('click', () => { wx = wx === b.dataset.wx ? '' : b.dataset.wx; document.querySelectorAll('.wxbtn').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.wx === wx))); }));
  $('#btnGoBack').addEventListener('click', () => { $p.hidden = true; renderSession(); });
  $('#btnGo').addEventListener('click', async () => {
    const wv = String($('#sWater').value).trim(), av = String($('#sAir').value).trim(), water = num('#sWater', 0, 35), air = num('#sAir', -15, 45);
    if (wv && water == null) return toast("Eau : entrez une température entre 0 et 35 °C.");
    if (av && air == null) return toast("Air : entrez une température entre -15 et 45 °C.");
    $p.hidden = true; await startSession(mode, { wx: wx || null, water, air });
  });
  $('#btnCancelSess').addEventListener('click', () => { $c.hidden = false; renderSession(); });
  $('#btnCancelBack').addEventListener('click', () => { $c.hidden = true; renderSession(); });
  const cancel = async withCatches => {
    const a = S.active; if (!a) { $c.hidden = true; return; }
    if (withCatches) { const del = sessionCatches(); for (const c of del) { await db.del('prises', c.id); if (c.photoId != null) { try { await db.del('photos', c.photoId); } catch (e) {} } } const ids = new Set(del.map(c => c.id)); S.catches = S.catches.filter(c => !ids.has(c.id)); S.cal = calibrateWeights(S.catches); }
    stopWatch(); wakeOff(); clearInterval(S.timer); S.active = null; await db.cfgSet('activeSession', null); S.lastId = null; S.editing = null; $c.hidden = true;
    renderAll(); renderLast(); showWake(); toast(withCatches ? 'Session et prises supprimées.' : 'Session annulée.');
  };
  $('#btnCancelAll').addEventListener('click', () => cancel(true)); $('#btnCancelOnly').addEventListener('click', () => cancel(false));
}
/* Dernière prise : Annuler (avec Rétablir pendant 10 s) / Modifier */
function renderLast() {
  const box = $('#lastCatch'); if (!box) return; box.hidden = false;
  if (S.undoRec) { box.className = 'lastcatch undo'; box.innerHTML = '<span>Prise annulée</span><button type="button" class="btn" data-last="restore">Rétablir</button>'; return; }
  if (S.editing) { box.className = 'lastcatch edit'; box.innerHTML = '<span>Correction de la prise de ' + esc(S.editing.hhmm || '') + ' : modifiez le formulaire puis enregistrez.</span><button type="button" class="btn ghost" data-last="abort">Abandonner</button>'; return; }
  const c = S.lastId != null ? S.catches.find(x => x.id === S.lastId) : null; if (!c) { box.hidden = true; box.innerHTML = ''; return; }
  const z = S.zones.find(x => x.id === c.zone);
  box.className = 'lastcatch'; box.innerHTML = '<small class="muted">Dernière prise · ' + esc(c.hhmm || '') + '</small><b>' + esc(c.species) + ' ' + c.size + ' cm · ' + esc(category(c.species, c.size, S.params)) + (z ? ' · ' + esc(z.name) : '') + '</b><div class="row"><button type="button" class="btn" data-last="undo">Annuler</button><button type="button" class="btn ghost" data-last="edit">Modifier</button></div>';
}
function initLast() {
  const box = $('#lastCatch'); if (!box) return;
  const finalize = async () => { const r = S.undoRec; S.undoRec = null; if (r && r.photoId != null && root.CP && CP.db) { try { await CP.db.del('photos', r.photoId); } catch (e) {} } renderLast(); };
  box.addEventListener('click', async e => {
    const b = e.target.closest('[data-last]'); if (!b) return; const act = b.dataset.last;
    if (act === 'undo') { const r = S.catches.find(x => x.id === S.lastId); if (!r) return; await db.del('prises', r.id); S.catches = S.catches.filter(x => x.id !== r.id); S.undoRec = r; S.lastId = null; S.cal = calibrateWeights(S.catches); clearTimeout(S.undoT); S.undoT = setTimeout(finalize, 10000); renderAll(); renderLast(); }
    else if (act === 'restore') { const r = S.undoRec; if (!r) return; clearTimeout(S.undoT); S.undoRec = null; await db.put('prises', r); S.catches.push(r); S.catches.sort((a, b2) => b2.ts - a.ts); S.cal = calibrateWeights(S.catches); S.lastId = r.id; renderAll(); renderLast(); toast('Prise rétablie'); }
    else if (act === 'edit') { const r = S.catches.find(x => x.id === S.lastId); if (!r) return; S.editing = r; fillForm(r); renderLast(); const t = $('#fSize'); if (t) { t.scrollIntoView({ block: 'center', behavior: 'smooth' }); t.focus(); } }
    else if (act === 'abort') { S.editing = null; clearForm(); renderLast(); }
  });
}
const MOIS = ['', 'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
const JM = { y: null, m: null }; let _thumbUrls = [];
function jYears() { const ys = new Set([String(new Date().getFullYear())]); S.catches.forEach(c => ys.add(c.date.slice(0, 4))); return [...ys].sort(); }
function jLastMonth(y) { let m = 3; S.catches.forEach(c => { if (c.date.slice(0, 4) === y) { const k = +c.date.slice(5, 7); if (k >= 3 && k > m) m = k; } }); return m; }
function jSet(y, m) { JM.y = y; JM.m = m; renderJournal(); }
function renderJournal() {
  const box = $('#journalList'); if (!box) return;
  const now = new Date(), cy = String(now.getFullYear()), cm = now.getMonth() + 1, ys = jYears();
  if (!JM.y || !ys.includes(JM.y)) { JM.y = cy; JM.m = cm >= 3 ? cm : jLastMonth(cy); }
  if (JM.m == null) JM.m = jLastMonth(JM.y);
  const y = JM.y, i = ys.indexOf(y);
  const cnt = {}; for (let m = 3; m <= 12; m++) cnt[m] = { Loup: 0, Daurade: 0 };
  S.catches.forEach(c => { if (c.date.slice(0, 4) !== y) return; const m = +c.date.slice(5, 7); if (cnt[m] && cnt[m][c.species] != null) cnt[m][c.species]++; });
  const tot = { Loup: 0, Daurade: 0 }; for (let m = 3; m <= 12; m++) { tot.Loup += cnt[m].Loup; tot.Daurade += cnt[m].Daurade; }
  const t = $('#journalTitle'); if (t) t.textContent = 'Cumul par mois';
  $('#jYear').textContent = y; $('#jPrev').disabled = i <= 0; $('#jNext').disabled = i >= ys.length - 1;
  $('#jTotal').innerHTML = 'Saison ' + y + ' : <b>' + tot.Loup + '</b> loup' + (tot.Loup > 1 ? 's' : '') + ' · <b>' + tot.Daurade + '</b> daurade' + (tot.Daurade > 1 ? 's' : '');
  const row = (cls, n, v) => '<span class="mr ' + cls + '">' + ico('fish', 18) + '<span class="mn">' + n + '</span><b>' + v + '</b></span>';
  $('#monthGrid').innerHTML = Array.from({ length: 10 }, (_, k) => k + 3).map(m => { const c = cnt[m], z = !c.Loup && !c.Daurade;
    return '<button class="mt' + (m === JM.m ? ' on' : '') + (z ? ' zero' : '') + '" data-m="' + m + '" aria-pressed="' + (m === JM.m) + '"><span class="mname">' + MOIS[m] + '</span>' + row('l', 'Loup', c.Loup) + row('d', 'Daurade', c.Daurade) + '</button>'; }).join('');
  const list = S.catches.filter(c => c.date.slice(0, 4) === y && +c.date.slice(5, 7) === JM.m);
  const nt = $('#journalNote'); if (nt) nt.textContent = MOIS[JM.m] + ' ' + y + ' · ' + list.length + ' prise' + (list.length > 1 ? 's' : '');
  _thumbUrls.forEach(u => URL.revokeObjectURL(u)); _thumbUrls = [];
  if (!list.length) { box.className = 'placeholder'; box.textContent = 'Aucune prise en ' + MOIS[JM.m].toLowerCase() + ' ' + y + '.'; return; }
  box.className = ''; const zn = id => { const z = S.zones.find(x => x.id === id); return z ? z.name : ''; };
  box.innerHTML = list.map(c => '<div class="item jitem"><div class="jtxt"><b>' + esc(c.species) + ' ' + c.size + ' cm</b> · ' + esc(category(c.species, c.size, S.params)) + (c.weight ? ' · ' + (c.weightEst ? '≈ ' : '') + c.weight.toFixed(2).replace('.', ',') + ' kg' : '') +
    '<br><small class="muted">' + fmtDateFr(c.date) + ' ' + esc(c.hhmm || '') + (c.zone ? ' · ' + esc(zn(c.zone)) : '') + (c.strata ? ' · ' + esc(STRATA_LBL[c.strata] || c.strata) : '') + (c.bait && c.bait.length ? ' · ' + esc(c.bait.join(' + ')) : '') + (c.wpt ? ' · WPT ' + esc(c.wpt) : '') + '</small></div>' +
    '<button class="thumb' + (c.photoId ? '' : ' none') + '" data-photo="' + c.id + '" aria-label="' + (c.photoId ? 'Voir la photo' : 'Ajouter une photo') + '">' + (c.photoId ? '<img alt="" data-thumb="' + c.photoId + '">' : ico('camera', 20)) + '</button>' +
    '<button class="btn ghost small" data-del="' + c.id + '" aria-label="Supprimer">' + ico('x', 16) + '</button></div>').join('');
  box.querySelectorAll('img[data-thumb]').forEach(async im => { try { const p = await db.get('photos', +im.dataset.thumb); if (p && p.blob && im.isConnected) { const u = URL.createObjectURL(p.blob); _thumbUrls.push(u); im.src = u; } } catch (e) {} });
}
function initJournalNav() {
  const ys = () => jYears();
  $('#jPrev').addEventListener('click', () => { const a = ys(), i = a.indexOf(JM.y); if (i > 0) jSet(a[i - 1], jLastMonth(a[i - 1])); });
  $('#jNext').addEventListener('click', () => { const a = ys(), i = a.indexOf(JM.y); if (i < a.length - 1) { const y = a[i + 1], cy = String(new Date().getFullYear()); jSet(y, y === cy ? Math.max(3, new Date().getMonth() + 1) : jLastMonth(y)); } });
  $('#monthGrid').addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (b) jSet(JM.y, +b.dataset.m); });
  const card = $('#journalCard'); let x0 = null, y0 = null;
  card.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  card.addEventListener('touchend', e => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null; if (Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(dy)) $(dx < 0 ? '#jNext' : '#jPrev').click(); }, { passive: true });
}
const STRATA_LBL = { surface: 'Surface', artist: 'Artist / poisson nageur', souple: 'Souple' };
function aggregate(year) {
  const wp = weightParams(), r = { Loup: { n: 0, len: 0, kg: 0, est: false }, Daurade: { n: 0, len: 0, kg: 0, est: false } }, strata = { surface: 0, artist: 0, souple: 0 };
  S.catches.forEach(c => { if (year !== 'Total' && c.date.slice(0, 4) !== year) return; const a = r[c.species]; if (!a) return; a.n++; a.len += (c.size || 0) / 100;
    const w = c.weight > 0 ? c.weight : estWeightKg(c.species, c.size, wp); if (w) { a.kg += w; if (!(c.weight > 0) || c.weightEst) a.est = true; } if (c.species === 'Loup' && strata[c.strata] != null) strata[c.strata]++; });
  return { r, strata };
}
function seicheLine(y) {
  const sc = (S.extras && S.extras.seiches) || {}, n = y === 'Total' ? Object.keys(sc).reduce((t, k) => t + sc[k], 0) : sc[y];
  return n ? '<div class="item"><b>Seiches</b> : ' + n + ' <small class="muted">(total annuel déclaré, sans tailles)</small></div>' : '';
}
function renderRecords() {
  const ys = $('#yearSel'), cy = String(new Date().getFullYear());
  if (ys && ![...ys.options].some(o => o.value === cy || o.text === cy)) { const o = document.createElement('option'); o.textContent = cy; o.value = cy; ys.insertBefore(o, [...ys.options].find(x => x.text === 'Total') || null); }
  const y = ys ? ys.value : 'Total', A = aggregate(y), f = (v) => v.toFixed(2).replace('.', ',');
  $('#cumulBox').className = ''; $('#cumulBox').innerHTML = '<div class="bigrow">' + ['Loup', 'Daurade'].map(sp => { const a = A.r[sp]; return '<div class="bigstat"><div class="bs-sp">' + ico('fish', 22) + ' ' + sp + '</div><div class="bs-n">' + a.n + '</div><div class="bs-l">' + f(a.len) + ' m cumulés</div><div class="bs-l">' + (a.est ? '≈ ' : '') + f(a.kg) + ' kg</div></div>'; }).join('') + '</div>' + seicheLine(y) + '<p class="muted">≈ : poids en partie estimé (W = a·L^b).</p>';
  // techniques de leurres (loup) par année
  const sy = $('#strataYearSel'), cur = sy ? sy.value : '';
  if (sy) { const yrs = new Set([cy]); S.catches.forEach(c => yrs.add(c.date.slice(0, 4))); const arr = [...yrs].sort(); const want = cur || cy; sy.innerHTML = arr.map(v => '<option' + (v === want ? ' selected' : '') + '>' + v + '</option>').join('') + '<option' + (want === 'Total' ? ' selected' : '') + '>Total</option>'; }
  const SA = aggregate(sy ? sy.value : 'Total').strata, tot = SA.surface + SA.artist + SA.souple, sb = $('#strataBox'); sb.className = '';
  sb.innerHTML = [['surface', 'Surface (stickbait, popper…)'], ['artist', 'Artist / poisson nageur'], ['souple', 'Souple (fond)']].map(([k, l]) => { const p = tot ? Math.round(SA[k] * 100 / tot) : 0; return '<div class="stratarow"><div class="sr-top"><span>' + l + '</span><b>' + SA[k] + '</b></div><div class="sr-bar"><i style="width:' + p + '%"></i></div></div>'; }).join('') + (tot ? '' : '<p class="muted">Aucune prise de loup avec technique renseignée pour cette période. Cette information n\'était pas notée avant : elle sera utile à partir de la prochaine saison.</p>');
  renderBaitStats();
  const seen = new Set(), recs = S.catches.filter(c => c.species === 'Loup' || c.species === 'Daurade').map(c => ({ species: c.species, size: c.size }))
    .concat(RECORDS_SEED.map(r => ({ species: r.species, size: r.size })));
  const best = sp => recs.filter(r => r.species === sp).reduce((m, r) => Math.max(m, r.size || 0), 0);
  const rb = $('#recordsBox'); rb.className = ''; rb.innerHTML = '<div class="bigrow">' + [['Loup', ico('fish', 22)], ['Daurade', ico('fish', 22)]].map(([sp, ic]) => '<div class="bigstat"><div class="bs-sp">' + ic + ' ' + sp + '</div><div class="bs-n">' + best(sp) + '<small> cm</small></div><div class="bs-l">plus gros enregistré</div></div>').join('') + '</div>';
}
function renderBaitStats() {
  const box = $('#baitBox'); if (!box) return; box.className = '';
  const dau = S.catches.filter(c => c.species === 'Daurade'), withB = dau.filter(c => c.bait && c.bait.length), noB = dau.length - withB.length;
  if (!withB.length) { box.className = 'placeholder'; box.innerHTML = 'Aucune daurade avec appât noté pour l\'instant. Cochez « Crabe » ou « Vers » à l\'enregistrement d\'une daurade : les statistiques apparaîtront ici.' + (noB ? '<br><small>' + noB + ' daurade' + (noB > 1 ? 's' : '') + ' ancienne' + (noB > 1 ? 's' : '') + ' sans appât noté.</small>' : ''); return; }
  const zn = id => { const z = S.zones.find(x => x.id === id); return z ? z.name : 'zone inconnue'; };
  const slot = c => { const h = parseInt(String(c.hhmm || '').slice(0, 2), 10); if (isNaN(h)) return null; return h < 10 ? 'matin (avant 10 h)' : h < 17 ? 'journée (10 h à 17 h)' : 'soir (après 17 h)'; };
  const windC = c => { const w = c.meteo && c.meteo.wind; return w == null ? null : w < 10 ? 'vent faible (< 10 km/h)' : w < 20 ? 'vent modéré (10 à 20 km/h)' : 'vent fort (≥ 20 km/h)'; };
  const skyC = c => { const m = c.meteo; if (!m) return null; if (m.code != null && m.code >= 51) return 'pluie'; if (m.cloud != null) return m.cloud >= 60 ? 'ciel couvert' : 'ciel dégagé'; return null; };
  const top = (list, fn, n) => { const o = {}; list.forEach(c => { const k = fn(c); if (k) o[k] = (o[k] || 0) + 1; }); return Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => esc(k) + ' ×' + v).join(', '); };
  const tot = withB.length, NAMES = { crabe: 'Crabe', vers: 'Vers' };
  let h = '';
  ['crabe', 'vers'].forEach(b => {
    const l = withB.filter(c => c.bait.includes(b)), p = Math.round(l.length * 100 / tot);
    h += '<div class="stratarow"><div class="sr-top"><span>' + NAMES[b] + '</span><b>' + l.length + '</b></div><div class="sr-bar"><i style="width:' + p + '%"></i></div></div>';
    if (l.length) { const z = top(l, c => c.zone ? zn(c.zone) : null, 3), t = top(l, slot, 3), w = top(l, windC, 3), s = top(l, skyC, 3);
      h += '<div class="baitsec">' + (z ? '<p class="baitline"><b>Où :</b> ' + z + '</p>' : '') + (t ? '<p class="baitline"><b>Quand :</b> ' + t + '</p>' : '') + (w || s ? '<p class="baitline"><b>Temps :</b> ' + [w, s].filter(Boolean).join(' · ') + '</p>' : '') + '</div>'; }
  });
  h += '<p class="muted">' + tot + ' daurade' + (tot > 1 ? 's' : '') + ' avec appât noté' + (noB ? ' · ' + noB + ' ancienne' + (noB > 1 ? 's' : '') + ' sans appât' : '') + '. Une daurade prise avec crabe et vers est comptée dans les deux. Avec peu de prises, ces chiffres restent indicatifs.</p>';
  box.innerHTML = h;
}

/* ---- Carnet › Tailles (poissons maillés uniquement dans les moyennes) ---- */
const TL = { sp: 'Loup' };
const TL_CLASSES = { Loup: { cuts: [35, 40, 45], names: ['30-34', '35-39', '40-44', '45 et plus'], op: [0.25, 0.45, 0.7, 1] }, Daurade: { cuts: [26, 30], names: ['23-25', '26-29', '30 et plus'], op: [0.3, 0.6, 1] } };
const fn1 = x => (Number.isInteger(x) ? String(x) : x.toFixed(1)).replace('.', ',');
const medianOf = a => { const v = a.slice().sort((x, y) => x - y), m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const meanOf = a => a.reduce((s, x) => s + x, 0) / a.length;
function renderTailles() {
  const root_ = $('#tlYears'); if (!root_) return;
  const sp = TL.sp, k = sp === 'Loup' ? 'loup' : 'daurade', clr = SPCLR[sp], big = (S.params.big || {})[k] || (sp === 'Loup' ? 45 : 30), cl = TL_CLASSES[sp];
  const all = S.catches.filter(c => c.species === sp && c.size > 0), mail = all.filter(c => isMaille(c, S.params));
  document.querySelectorAll('#tlSeg button').forEach(b => { const on = b.dataset.tlsp === sp; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  const tsOf = c => c.ts || Date.parse(c.date + 'T12:00:00Z'), last = mail.slice().sort((a, b) => tsOf(a) - tsOf(b)).slice(-10), plural = sp === 'Loup' ? 'loups' : 'daurades';
  const tr = $('#tlTrend'); tr.hidden = !last.length;
  if (last.length) tr.innerHTML = 'Moyenne de vos ' + (last.length < 10 ? last.length + ' ' : '10 ' + (sp === 'Loup' ? 'derniers ' : 'dernières ')) + (last.length < 10 ? (sp === 'Loup' ? 'derniers ' : 'dernières ') : '') + plural + ' maillé' + (sp === 'Loup' ? 's' : 'es') + ' : <b>' + fn1(Math.round(meanOf(last.map(c => c.size)) * 10) / 10) + ' cm</b>';
  if (!mail.length) { ['#tlYears', '#tlMonths', '#tlClasses'].forEach(i => { $(i).innerHTML = '<p class="muted">Pas encore de ' + plural + ' maillé' + (sp === 'Loup' ? 's' : 'es') + ' enregistré' + (sp === 'Loup' ? 's' : 'es') + '.</p>'; }); $('#tlLeg').innerHTML = ''; $('#tlThr').textContent = ''; return; }
  // --- par an
  const yrs = mail.map(c => +c.date.slice(0, 4)), y0 = Math.min(...yrs), y1 = Math.max(...yrs); let prev = null;
  const rowsY = []; for (let y = y0; y <= y1; y++) {
    const v = mail.filter(c => +c.date.slice(0, 4) === y).map(c => c.size);
    if (!v.length) { rowsY.push('<div class="tlrow"><b class="tly">' + y + '</b><span class="muted">pas de données</span></div>'); continue; }
    const mean = Math.round(meanOf(v) * 10) / 10, dl = prev != null ? Math.round((mean - prev) * 10) / 10 : null; prev = mean;
    const app = all.filter(c => !c.imported && +c.date.slice(0, 4) === y), mm = app.filter(c => isMaille(c, S.params)).length, pc = app.length ? Math.round(100 * mm / app.length) : null;
    const mbar = pc == null ? '<span class="muted tls">% maillés : non noté</span>' : '<div class="tlbar" style="margin-top:4px"><i style="width:' + pc + '%;background:' + clr + '"></i><i style="width:' + (100 - pc) + '%;background:var(--line)"></i></div><span class="muted tls">' + pc + ' % maillés · ' + (100 - pc) + ' % non maillés (sur ' + app.length + ' prise' + (app.length > 1 ? 's' : '') + ' notée' + (app.length > 1 ? 's' : '') + ' dans l\'appli)</span>';
    rowsY.push('<div class="tlrow"><b class="tly">' + y + '</b><div style="flex:1"><div class="tlmain"><span class="tlmean">' + fn1(mean) + ' cm</span><span class="muted tls">' + v.length + ' prise' + (v.length > 1 ? 's' : '') + ' · médiane ' + fn1(medianOf(v)) + ' · max ' + Math.max(...v) + '</span>' + (dl != null ? '<span class="tld ' + (dl >= 0 ? 'up' : 'dn') + '">' + (dl >= 0 ? '+' : '') + fn1(dl) + '</span>' : '') + '</div>' + mbar + '</div></div>');
  }
  root_.innerHTML = rowsY.join('');
  // --- par mois (toutes années)
  const MN = ['', 'Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sept', 'Oct', 'Nov', 'Déc'], stat = {}; let best = null;
  for (let m = 3; m <= 12; m++) { const v = mail.filter(c => +c.date.slice(5, 7) === m).map(c => c.size); stat[m] = v.length ? { n: v.length, med: medianOf(v), max: Math.max(...v), pg: Math.round(100 * v.filter(x => x >= big).length / v.length) } : null; if (stat[m] && stat[m].n >= 8 && (!best || stat[m].pg > stat[best].pg || (stat[m].pg === stat[best].pg && stat[m].n > stat[best].n))) best = m; }
  $('#tlMonths').innerHTML = Array.from({ length: 10 }, (_, i) => i + 3).map(m => { const t = stat[m];
    if (!t) return '<div class="tlmo off"><span class="tlmn">' + MN[m] + '</span><span class="muted tls">aucune prise</span><span></span></div>';
    const low = t.n < 8; return '<div class="tlmo' + (low ? ' low' : '') + (m === best ? ' best' : '') + '"><span class="tlmn">' + MN[m] + '</span><div><div class="tlbar"><i style="width:' + t.pg + '%;background:' + clr + '"></i></div><span class="muted tls">médiane ' + fn1(t.med) + ' cm · max ' + t.max + ' · ' + t.n + ' prise' + (t.n > 1 ? 's' : '') + (low ? ' · peu de données' : '') + (m === best ? ' · meilleur mois' : '') + '</span></div><b class="tlpg">' + t.pg + ' %</b></div>'; }).join('');
  $('#tlThr').textContent = 'Barre et pourcentage = part de gros poissons, c\'est-à-dire ' + big + ' cm et plus (réglable dans Outils › Réglages). Mois grisé : moins de 8 prises, peu de données.';
  // --- classes par an
  const clsOf = x => { let i = 0; while (i < cl.cuts.length && x >= cl.cuts[i]) i++; return i; }, rowsC = [];
  for (let y = y0; y <= y1; y++) { const v = mail.filter(c => +c.date.slice(0, 4) === y).map(c => c.size); if (!v.length) { rowsC.push('<div class="tlrow"><b class="tly">' + y + '</b><span class="muted">pas de données</span></div>'); continue; }
    const cnt = cl.names.map(() => 0); v.forEach(x => cnt[clsOf(x)]++);
    rowsC.push('<div class="tlrow"><b class="tly">' + y + '</b><div style="flex:1"><div class="tlbar tall">' + cnt.map((n, i) => '<i style="width:' + (100 * n / v.length) + '%;background:' + clr + ';opacity:' + cl.op[i] + '"></i>').join('') + '</div><span class="muted tls">' + cnt.join(' · ') + '</span></div></div>'); }
  $('#tlClasses').innerHTML = rowsC.join('');
  $('#tlLeg').innerHTML = cl.names.map((n, i) => '<span><i class="tlsw" style="background:' + clr + ';opacity:' + cl.op[i] + '"></i> ' + n + ' cm</span>').join('');
}
document.addEventListener('click', e => { const b = e.target.closest('[data-tlsp]'); if (b) { TL.sp = b.dataset.tlsp; renderTailles(); } });
/* ============ 14. FICHES DE SESSION ============ */
const TOUCH_LBL = { touche: 'Touche', suivi: 'Suivi', decroche: 'Décroché' };
const fmtDur = m => { m = Math.max(0, Math.round(m)); const h = Math.floor(m / 60); return h ? h + ' h ' + pad(m % 60) : m + ' min'; };
const fr1 = (v, d) => v.toFixed(d == null ? 1 : d).replace('.', ',');
function sessCatches(rec) { const end = rec.end || rec.start; return S.catches.filter(c => c.sessionId === rec.id || (c.ts != null && c.ts >= rec.start && c.ts <= end)).sort((a, b) => a.ts - b.ts); }
function sessEvents(rec, cs) {
  return cs.map(c => ({ ts: c.ts, k: 'c', c })).concat((rec.touchLog || []).map(t => ({ ts: t.ts, k: 't', type: t.type }))).sort((a, b) => a.ts - b.ts);
}
// Pic = série d'au moins 3 événements espacés de moins de 30 min (la plus chargée) ; calme = trou de 30 min ou plus sans événement.
function activityZones(ev, start, end) {
  const GAP = 30 * 60000, W = e => e.k === 'c' ? 1 : 0.5; let best = null, cur = [];
  const flush = () => { if (cur.length >= 3) { const w = cur.reduce((s, e) => s + W(e), 0); if (!best || w > best.w) best = { a: cur[0].ts, b: cur[cur.length - 1].ts, w, n: cur.length, cat: cur.filter(e => e.k === 'c').length, tou: cur.filter(e => e.k === 't').length }; } cur = []; };
  ev.forEach(e => { if (cur.length && e.ts - cur[cur.length - 1].ts > GAP) flush(); cur.push(e); }); flush();
  const calm = [], pts = [start].concat(ev.map(e => Math.min(Math.max(e.ts, start), end)), [end]);
  for (let i = 1; i < pts.length; i++) if (pts[i] - pts[i - 1] >= GAP) calm.push({ a: pts[i - 1], b: pts[i] });
  return { pic: best, calm };
}
function actCurve(ev, start, end) {
  const s = 9 * 60000, step = Math.max(120000, Math.round((end - start) / 300)), pts = []; let mx = 0;
  for (let t = start; t <= end + 1; t += step) { let v = 0; ev.forEach(e => { v += (e.k === 'c' ? 1 : 0.5) * Math.exp(-Math.pow(t - e.ts, 2) / (2 * s * s)); }); pts.push([t, v]); if (v > mx) mx = v; }
  return { pts, mx };
}
function tideSegs(rec) {
  const ex = (rec.tideEx || []).slice().sort((a, b) => a.t - b.t); if (!ex.length) return [];
  const cuts = [rec.start].concat(ex.filter(e => e.t > rec.start + 60000 && e.t < rec.end - 60000).map(e => e.t), [rec.end]), out = [];
  for (let i = 0; i < cuts.length - 1; i++) { const nx = ex.find(e => e.t > cuts[i] + 1000); out.push({ a: cuts[i], b: cuts[i + 1], up: nx ? nx.type === 'high' : true }); }
  return out;
}
function friseSvg(rec, cs, ev) {
  const end = rec.end || rec.start, dur = Math.max(1, end - rec.start), X0 = 20, X1 = 320, X = t => X0 + (Math.min(Math.max(t, rec.start), end) - rec.start) / dur * (X1 - X0);
  if (!ev.length) return '<p class="muted">Aucune prise ni touche enregistrée pendant cette session : pas de frise.</p>';
  const z = activityZones(ev, rec.start, end), cv = actCurve(ev, rec.start, end), f1 = n => (+n).toFixed(1); let g = '';
  z.calm.forEach(c => { const w = X(c.b) - X(c.a); g += '<rect class="fr-calm" x="' + f1(X(c.a)) + '" y="22" width="' + f1(w) + '" height="78"/>'; if (w >= 44) g += '<text class="fr-t" x="' + f1(X(c.a) + w / 2) + '" y="36" text-anchor="middle">' + (w >= 76 ? "peu d'activité" : 'calme') + '</text>'; });
  if (z.pic) { const w = X(z.pic.b) - X(z.pic.a); g += '<rect class="fr-pic" x="' + f1(X(z.pic.a)) + '" y="22" width="' + f1(w) + '" height="78"/>'; if (w >= 40) g += '<text class="fr-t fr-tp" x="' + f1(X(z.pic.a) + w / 2) + '" y="36" text-anchor="middle">' + (w >= 76 ? "pic d'activité" : 'pic') + '</text>'; }
  const sun = rec.sun || {}; [['lever', sun.sunrise], ['coucher', sun.sunset]].forEach(([l, t]) => { if (t && t > rec.start && t < end) g += '<line class="fr-sun" x1="' + f1(X(t)) + '" y1="22" x2="' + f1(X(t)) + '" y2="100"/><text class="fr-t" x="' + f1(X(t)) + '" y="14" text-anchor="middle">' + l + ' ' + fmtTime(t) + '</text>'; });
  g += '<polyline class="fr-curve" points="' + cv.pts.map(p => f1(X(p[0])) + ',' + f1(100 - (cv.mx ? p[1] / cv.mx * 52 : 0))).join(' ') + '"/><line class="fr-axis" x1="20" y1="100" x2="320" y2="100"/>';
  ev.forEach(e => { const x = X(e.ts);
    if (e.k === 'c') { const c = e.c, r = Math.max(5, Math.min(15, (c.size || 30) * 0.22 - 1)), cl = c.species === 'Seiche' ? 'fr-sei' : isMaille(c, S.params) ? 'fr-ok' : 'fr-no'; g += '<circle class="' + cl + '" cx="' + f1(x) + '" cy="78" r="' + f1(r) + '"/><text class="fr-cm" x="' + f1(x) + '" y="' + f1(78 - r - 4) + '" text-anchor="middle">' + (c.size != null ? String(c.size).replace('.', ',') : '') + '</text>'; }
    else g += '<g class="fr-x"><line x1="' + f1(x - 4) + '" y1="88" x2="' + f1(x + 4) + '" y2="96"/><line x1="' + f1(x + 4) + '" y1="88" x2="' + f1(x - 4) + '" y2="96"/></g>'; });
  tideSegs(rec).forEach(s => { const w = X(s.b) - X(s.a); if (w < 1) return; g += '<rect class="' + (s.up ? 'fr-up' : 'fr-down') + '" x="' + f1(X(s.a)) + '" y="108" width="' + f1(w) + '" height="14"/>'; if (w >= 40) g += '<text class="fr-t" x="' + f1(X(s.a) + w / 2) + '" y="119" text-anchor="middle">' + (w >= 150 ? (s.up ? 'marée montante, courant rentrant' : 'marée descendante, courant sortant') : w >= 70 ? (s.up ? 'montante' : 'descendante') : (s.up ? 'monte' : 'baisse')) + '</text>'; });
  const stepH = dur > 5 * 3600000 ? 2 : 1; let t0 = Math.ceil(rec.start / 3600000) * 3600000; for (let t = t0; t < end; t += stepH * 3600000) { const x = X(t); if (x > X0 + 14 && x < X1 - 14) g += '<text class="fr-t" x="' + f1(x) + '" y="142" text-anchor="middle">' + fmtTime(t) + '</text>'; }
  g += '<text class="fr-t" x="20" y="156">départ ' + fmtTime(rec.start) + '</text><text class="fr-t" x="320" y="156" text-anchor="end">fin ' + fmtTime(end) + '</text>';
  return '<svg class="frise" viewBox="0 0 340 162" width="100%" role="img" aria-label="Frise de la session : prises, touches et activité">' + g + '</svg>' +
    '<div class="fr-leg"><span><i class="fr-ok"></i> maillé</span><span><i class="fr-no"></i> sous la maille</span><span><b class="fr-xl">✕</b> touche, suivi, décroché</span><span>tailles en cm</span></div>';
}
function predFromB(B) {
  try { if (!B || !B.hasMeteo) return null; const sp = fishPriority(B.key, B).first, minP = (S.params.simMin || 70) / 100, pool = (B.pool || []).filter(s => s.score >= minP);
    return { sp, n: pool.length, hit: pool.filter(s => s.catches.some(c => c.species === sp)).length, ts: Date.now() }; } catch (e) { return null; }
}
function predFor(ts) { try { return predFromB(buildBriefing(dateKey(ts))); } catch (e) { return null; } }
// La prévision d'un jour est figée la première fois que le Briefing la calcule (jamais après coup).
function freezePred(key, B) {
  if (!S.preds) S.preds = {}; if (S.preds[key] || key < dateKey(Date.now())) return; const p = predFromB(B); if (!p || !p.n) return;   // sans jours semblables : on réessaie plus tard, rien n'est figé
  S.preds[key] = p; db.cfgSet('preds', S.preds);
}
// Verdict du jour : favorable = au moins 50 % des jours semblables avaient donné l'espèce visée ; « pris » = au moins un poisson maillé de cette espèce.
function predVerdict(key) {
  const pr = (S.preds || {})[key]; if (!pr || !pr.n) return null;
  const outing = S.catches.some(c => c.date === key) || (S.blanks || []).some(b => b.date === key) || (S.sessDays && S.sessDays.has(key)); if (!outing) return null;
  const got = S.catches.filter(c => c.date === key && c.species === pr.sp && isMaille(c, S.params)).length, fav = pr.hit / pr.n >= 0.5;
  return { ok: fav === (got > 0), fav, got, sp: pr.sp, hit: pr.hit, n: pr.n };
}
const pastille = v => v ? '<span class="pv ' + (v.ok ? 'pv-ok' : 'pv-ko') + '">Prévision ' + (v.ok ? 'valable' : 'ratée') + '</span>' : '';
function predDetail(v) { const nm = v.sp === 'Loup' ? 'loup' : 'daurade'; return (v.fav ? 'Favorable' : 'Peu favorable') + (v.sp === 'Loup' ? ' au loup' : ' à la daurade') + ' (' + v.hit + ' jour' + (v.hit > 1 ? 's' : '') + ' semblable' + (v.hit > 1 ? 's' : '') + ' sur ' + v.n + ') · résultat : ' + (v.got ? v.got + ' ' + nm + (v.got > 1 ? 's' : '') + ' maillé' + (v.got > 1 ? 's' : '') + ' pris' : 'aucun ' + nm + ' maillé pris'); }
function sessSnapshot(a) {
  const mid = Math.round((a.start + a.end) / 2), snap = {};
  try { snap.cond = { meteo: meteoAt(S.forecast, mid), moon: (() => { const m = moonInfo(mid); return { name: m.name, illum: m.illum }; })() }; } catch (e) { snap.cond = {}; }
  try { snap.tideEx = findExtrema(levelSeries(a.start - 14 * 3600000, a.end + 14 * 3600000, 10, S.params.tide, S.forecast || [])).map(e => ({ t: e.t, type: e.type })); } catch (e) { snap.tideEx = []; }
  try { const s = sunTimes(dateKey(a.start), S.params.lat, S.params.lon); snap.sun = { sunrise: s.sunrise, sunset: s.sunset }; } catch (e) {}
  return snap;
}
/* ---- Tracé GPS de la session (fiche) ---- */
const TR_C0 = [249, 168, 212], TR_C1 = [91, 33, 182];   // rose clair -> violet foncé
const trCol = a => { a = Math.max(0, Math.min(1, a)); return '#' + [0, 1, 2].map(i => Math.round(TR_C0[i] + (TR_C1[i] - TR_C0[i]) * a).toString(16).padStart(2, '0')).join(''); };
const KIND_COL = { m: '#16a34a', n: '#f59e0b', s: '#0ea5e9' };
let SESSD = null, SESSMAP = null;
function traceData(rec, cs) {
  const tr = (rec.track || []).filter(p => p && isFinite(p[0]) && isFinite(p[1]) && isFinite(p[2])); if (tr.length < 2) return null;
  const near = ts => { let b = tr[0], bd = Infinity; tr.forEach(p => { const d = Math.abs(p[2] - ts); if (d < bd) { bd = d; b = p; } }); return b; };
  const t0 = tr[0][2], t1 = Math.max(tr[tr.length - 1][2], t0 + 1);
  const catches = cs.map((c, i) => { const p = c.lat != null && c.lon != null ? [c.lat, c.lon] : near(c.ts); return { n: i + 1, lat: p[0], lon: p[1], kind: c.species === 'Seiche' ? 's' : (isMaille(c, S.params) ? 'm' : 'n') }; });
  const evs = (rec.touchLog || []).map(e => { const p = e.lat != null && e.lon != null ? [e.lat, e.lon] : near(e.ts); return { lat: p[0], lon: p[1], type: e.type }; });
  const a = tr[0], b = tr[tr.length - 1], same = haversine({ lat: a[0], lon: a[1] }, { lat: b[0], lon: b[1] }) < 150;
  const marks = catches.map(c => [c.lat, c.lon]).concat(evs.map(e => [e.lat, e.lon])), hz = (z, p) => haversine({ lat: z.lat, lon: z.lon }, { lat: p[0], lon: p[1] });
  const zones = S.zones.filter(z => z.lat != null && z.lon != null).map(z => Object.assign({}, z, { _u: marks.some(m => hz(z, m) < 500) })).filter(z => z._u || tr.some((p, i) => i % 2 === 0 && hz(z, p) < 420));   // zones utilisées ou traversées
  return { tr, t0, t1, catches, evs, same, a, b, zones };
}
const flagP = (x, y, col, dir) => '<path d="M' + x + ' ' + y + 'V' + (y - 26) + '" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><path d="M' + x + ' ' + (y - 26) + 'h' + 18 * dir + 'l' + (-5.5 * dir) + ' 6.5l' + 5.5 * dir + ' 6.5H' + x + 'z" fill="' + col + '" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/>';
function flagsSvg(D, P) {   // départ = drapeau vert, arrivée = drapeau rouge ; même lieu : un socle, deux drapeaux
  const [xa, ya] = P(D.a[0], D.a[1]), [xb, yb] = P(D.b[0], D.b[1]), f = v => +v.toFixed(1);
  if (D.same) return '<circle cx="' + f(xa) + '" cy="' + f(ya) + '" r="8" fill="#fff" stroke="#5b21b6" stroke-width="2.4"/>' + flagP(f(xa - 3), f(ya - 2), '#16a34a', -1) + flagP(f(xa + 3), f(ya - 2), '#dc2626', 1);
  return '<circle cx="' + f(xa) + '" cy="' + f(ya) + '" r="3.5" fill="#fff"/>' + flagP(f(xa), f(ya), '#16a34a', 1) + '<circle cx="' + f(xb) + '" cy="' + f(yb) + '" r="3.5" fill="#fff"/>' + flagP(f(xb), f(yb), '#dc2626', 1);
}
function mapSvg(D, box, W, pad, big, labels) {
  const lat0 = (box[0] + box[2]) / 2, kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 111320;
  const x0 = box[1] * kx, x1 = box[3] * kx, y0 = box[0] * ky, y1 = box[2] * ky, sc = (W - pad[0] - pad[1]) / (x1 - x0), H = Math.round((y1 - y0) * sc + pad[2] + pad[3]);
  const P = (la, lo) => [pad[0] + (lo * kx - x0) * sc, H - (pad[3] + (la * ky - y0) * sc)], inb = (la, lo) => la >= box[0] && la <= box[2] && lo >= box[1] && lo <= box[3];
  const o = ['<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Tracé de la sortie" style="border-radius:12px;display:block;background:#0b2a40"><rect width="' + W + '" height="' + H + '" fill="#0b2a40"/>'];
  D.zones.forEach(z => {
    if (!inb(z.lat, z.lon) && !(z.polygon && z.polygon.some(p => inb(p.lat, p.lon)))) return;
    if (z.polygon && z.polygon.length >= 3) { const pts = z.polygon.map(p => P(p.lat, p.lon).map(v => v.toFixed(1)).join(',')).join(' '); o.push('<polygon points="' + pts + '" fill="' + esc(z.color) + '" fill-opacity=".2" stroke="' + esc(z.color) + '" stroke-width="1.4"/>'); }
    else { const [cx, cy] = P(z.lat, z.lon), r = 420 * sc; o.push('<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="' + r.toFixed(1) + '" fill="' + esc(z.color) + '" fill-opacity=".16" stroke="' + esc(z.color) + '" stroke-width="1.2" stroke-dasharray="4 3"/>'); if (labels) { const hw = z.name.length * 3.2, lx = Math.max(hw + 4, Math.min(W - hw - 4, cx)); o.push('<text x="' + lx.toFixed(1) + '" y="' + Math.min(H - 26, cy + r + 14).toFixed(1) + '" font-size="' + (10.5 * big).toFixed(1) + '" fill="' + esc(z.color) + '" text-anchor="middle" font-weight="600">' + esc(z.name) + '</text>'); } }
  });
  const L = (x1 - x0) > 2000 ? 500 : 200; o.push('<path d="M' + (W - 12 - L * sc).toFixed(1) + ' ' + (H - 12) + ' h' + (L * sc).toFixed(1) + '" stroke="#cbd5e1" stroke-width="2"/><text x="' + (W - 12 - L * sc).toFixed(1) + '" y="' + (H - 17) + '" font-size="9.5" fill="#cbd5e1">' + L + ' m</text>');
  const seg = (p, q, k) => { const a = P(p[0], p[1]), b = P(q[0], q[1]); return '<path d="M' + a[0].toFixed(1) + ' ' + a[1].toFixed(1) + 'L' + b[0].toFixed(1) + ' ' + b[1].toFixed(1) + '" ' + k + ' fill="none" stroke-linecap="round"/>'; };
  const line = []; for (let i = 0; i < D.tr.length - 1; i++) { const p = D.tr[i], q = D.tr[i + 1]; if (!(inb(p[0], p[1]) || inb(q[0], q[1])) || q[3] === 2) continue; line.push([p, q]); }
  line.forEach(([p, q]) => o.push(seg(p, q, 'stroke="#fff" stroke-opacity=".5" stroke-width="' + (6.5 * big).toFixed(1) + '"')));
  line.forEach(([p, q]) => o.push(q[3] === 1 ? seg(p, q, 'stroke="#fde68a" stroke-width="' + (3 * big).toFixed(1) + '" stroke-dasharray="2 5"') : seg(p, q, 'stroke="' + trCol(((p[2] + q[2]) / 2 - D.t0) / (D.t1 - D.t0)) + '" stroke-width="' + (3.4 * big).toFixed(1) + '"')));
  if (inb(D.a[0], D.a[1]) || inb(D.b[0], D.b[1])) o.push(flagsSvg(D, P));
  D.catches.forEach(c => { if (!inb(c.lat, c.lon)) return; const [x, y] = P(c.lat, c.lon); o.push('<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="' + (9 * big).toFixed(1) + '" fill="' + KIND_COL[c.kind] + '" stroke="#fff" stroke-width="1.6"/><text x="' + x.toFixed(1) + '" y="' + (y + 4 * big).toFixed(1) + '" font-size="' + (11 * big).toFixed(1) + '" fill="#fff" text-anchor="middle" font-weight="700">' + c.n + '</text>'); });
  D.evs.forEach(e => { if (!inb(e.lat, e.lon)) return; const [x, y] = P(e.lat, e.lon), d = 'M' + (x - 5).toFixed(1) + ' ' + (y - 5).toFixed(1) + 'l10 10M' + (x + 5).toFixed(1) + ' ' + (y - 5).toFixed(1) + 'l-10 10'; o.push('<path d="' + d + '" stroke="#fff" stroke-width="5.4" stroke-linecap="round"/><path d="' + d + '" stroke="#ef4444" stroke-width="3.2" stroke-linecap="round"/>'); });
  o.push('</svg>'); return o.join('');
}
function traceBlock(rec, cs, print) {
  const D = traceData(rec, cs); SESSD = D; if (!D) return '';
  const laAll = D.tr.map(p => p[0]).concat(D.catches.map(c => c.lat), D.evs.map(e => e.lat)), loAll = D.tr.map(p => p[1]).concat(D.catches.map(c => c.lon), D.evs.map(e => e.lon)), mLa = 0.0055, mLo = 0.0075;
  const box = [Math.min.apply(0, laAll) - mLa, Math.min.apply(0, loAll) - mLo, Math.max.apply(0, laAll) + mLa, Math.max.apply(0, loAll) + mLo];
  const main = mapSvg(D, box, 340, [10, 10, 14, 22], 1, true);
  const wide = (box[3] - box[1]) * 111320 * Math.cos(box[0] * Math.PI / 180) > 1500, marks = D.catches.map(c => [c.lat, c.lon]).concat(D.evs.map(e => [e.lat, e.lon]));
  const zs = D.zones.filter(z => z._u).slice(0, 4);
  const ins = wide && zs.length ? '<div class="sf-ins" style="grid-template-columns:repeat(' + Math.min(2, zs.length) + ',minmax(0,1fr))">' + zs.map(z => '<div><p class="muted">Zoom : ' + esc(z.name) + '</p>' + mapSvg(D, [z.lat - 0.0075, z.lon - 0.0105, z.lat + 0.0075, z.lon + 0.0105], 165, [6, 6, 8, 8], 0.85, false) + '</div>').join('') + '</div>' : '';
  const flag = c => '<svg width="14" height="16" viewBox="0 0 14 16" style="vertical-align:-3px"><path d="M2 15V1" stroke="#64748b" stroke-width="1.6"/><path d="M2 1h10l-3 3.5 3 3.5H2z" fill="' + c + '"/></svg>';
  const dot = c => '<b class="lg-dot" style="background:' + c + '"></b>';
  const hasS = D.catches.some(c => c.kind === 's');
  const legend = '<div class="sf-leg"><span><i class="lg-bar"></i>' + fmtTime(D.t0) + ' → ' + fmtTime(D.t1) + '</span><span>' + dot(KIND_COL.m) + ' maillé</span><span>' + dot(KIND_COL.n) + ' non maillé</span>' + (hasS ? '<span>' + dot(KIND_COL.s) + ' seiche</span>' : '') + (D.evs.length ? '<span class="lg-x">✕ <em>touche / suivi / décroché</em></span>' : '') + (D.tr.some(p => p[3] === 1) ? '<span><b class="lg-gap"></b> coupure GPS (estimé)</span>' : '') + '<span>' + flag('#16a34a') + ' départ ' + fmtTime(D.a[2]) + ' · ' + flag('#dc2626') + ' arrivée ' + fmtTime(D.b[2]) + (D.same ? ' <em>(même point)</em>' : '') + '</span></div>';
  return '<h4>Tracé de la sortie</h4><div class="sf-map">' + (print ? '' : '<div id="sfLeaf" hidden></div>') + '<div id="sfSvg">' + main + ins + '</div>' + (print ? '' : '<div class="row"><button type="button" class="btn ghost small" id="sfMapToggle" hidden>Voir le dessin simplifié</button></div>') + legend + '<p class="muted sf-note">Les numéros suivent la liste des prises ci-dessous.</p></div>';
}
let _leaf = null;
function loadLeaf() { if (window.L) return Promise.resolve(); if (_leaf) return _leaf; _leaf = new Promise((res, rej) => { if (!document.querySelector('link[href^="leaflet.css"]')) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'leaflet.css'; document.head.appendChild(l); } const s = document.createElement('script'); s.src = 'leaflet.js'; s.onload = res; s.onerror = () => { _leaf = null; rej(new Error('leaflet')); }; document.head.appendChild(s); }); return _leaf; }
async function initSessMap(id) {
  const box = $('#sfLeaf'), D = SESSD; if (!box || !D || navigator.onLine === false) return;
  try { await loadLeaf(); } catch (e) { return; }
  if (!SESSOPEN || SESSOPEN.id !== id || !document.body.contains(box)) return;
  try {
    box.hidden = false; if (SESSMAP) { SESSMAP.remove(); SESSMAP = null; }
    const m = SESSMAP = L.map(box, { zoomControl: true }); L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Imagerie © Esri' }).addTo(m);
    const bounds = L.latLngBounds(D.tr.map(p => [p[0], p[1]]));
    D.zones.forEach(z => { if (z.polygon && z.polygon.length >= 3) L.polygon(z.polygon.map(p => [p.lat, p.lon]), { color: z.color, weight: 2, fillOpacity: 0.2 }).bindTooltip(z.name).addTo(m); else if (bounds.pad(0.4).contains([z.lat, z.lon])) L.circle([z.lat, z.lon], { radius: 420, color: z.color, weight: 2, dashArray: '4 3', fillOpacity: 0.15 }).bindTooltip(z.name).addTo(m); });
    for (let i = 0; i < D.tr.length - 1; i++) { const p = D.tr[i], q = D.tr[i + 1]; if (q[3] === 2) continue; const ll = [[p[0], p[1]], [q[0], q[1]]]; L.polyline(ll, { color: '#fff', opacity: 0.5, weight: 8, lineCap: 'round' }).addTo(m); L.polyline(ll, q[3] === 1 ? { color: '#fde68a', weight: 3, dashArray: '2 7' } : { color: trCol(((p[2] + q[2]) / 2 - D.t0) / (D.t1 - D.t0)), weight: 4, lineCap: 'round' }).addTo(m); }
    const ic = (html, w, h, ax, ay) => L.divIcon({ className: 'sfpin', html, iconSize: [w, h], iconAnchor: [ax, ay] });
    const fl = (col, dir) => '<path d="M0 0V-26" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><path d="M0 -26h' + 18 * dir + 'l' + (-5.5 * dir) + ' 6.5l' + 5.5 * dir + ' 6.5H0z" fill="' + col + '" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/>';
    const svgIcon = inner => '<svg width="64" height="50" viewBox="-32 -38 64 50" style="overflow:visible">' + inner + '</svg>';
    if (D.same) L.marker([D.a[0], D.a[1]], { icon: ic(svgIcon('<circle r="8" fill="#fff" stroke="#5b21b6" stroke-width="2.4"/><g transform="translate(-3,-2)">' + fl('#16a34a', -1) + '</g><g transform="translate(3,-2)">' + fl('#dc2626', 1) + '</g>'), 64, 50, 32, 38) }).addTo(m);
    else { L.marker([D.a[0], D.a[1]], { icon: ic(svgIcon('<circle r="3.5" fill="#fff"/>' + fl('#16a34a', 1)), 64, 50, 32, 38) }).addTo(m); L.marker([D.b[0], D.b[1]], { icon: ic(svgIcon('<circle r="3.5" fill="#fff"/>' + fl('#dc2626', 1)), 64, 50, 32, 38) }).addTo(m); }
    D.catches.forEach(c => L.marker([c.lat, c.lon], { icon: ic('<div class="sfnum" style="background:' + KIND_COL[c.kind] + '">' + c.n + '</div>', 24, 24, 12, 12), zIndexOffset: 500 }).addTo(m));
    D.evs.forEach(e => L.marker([e.lat, e.lon], { icon: ic('<svg width="20" height="20" viewBox="-10 -10 20 20"><path d="M-5-5l10 10M5-5l-10 10" stroke="#fff" stroke-width="5.4" stroke-linecap="round"/><path d="M-5-5l10 10M5-5l-10 10" stroke="#ef4444" stroke-width="3.2" stroke-linecap="round"/></svg>', 20, 20, 10, 10), zIndexOffset: 400 }).addTo(m));
    m.fitBounds(bounds.pad(0.2)); setTimeout(() => m.invalidateSize(), 80);
    $('#sfSvg').hidden = true; const t = $('#sfMapToggle'); if (t) { t.hidden = false; t.textContent = 'Voir le dessin simplifié'; }
  } catch (e) { box.hidden = true; }
}
function sessFicheHtml(rec, print) {
  const cs = sessCatches(rec), ev = sessEvents(rec, cs), end = rec.end || rec.start, dur = (end - rec.start) / 60000, p = S.params, zn = id => { const z = S.zones.find(x => x.id === id); return z ? z.name : ''; };
  const gpsTxt = (() => { const g = rec.gps; if (!g || !g.tot) return ''; const f = ms => { const m = Math.round(ms / 60000), h = Math.floor(m / 60); return h ? h + ' h ' + String(m % 60).padStart(2, '0') : m + ' min'; }; const cov = g.cov + g.est, pc = Math.round(Math.min(100, cov * 100 / g.tot)); return 'GPS actif ' + f(g.cov) + ' sur ' + f(g.tot) + (g.est > 60000 ? ', dont ' + f(g.est) + " estimés en ligne droite (≈ " + fr1(g.estKm, 2) + ' km)' : '') + (g.lost > 120000 ? ', ' + f(g.lost) + ' sans aucune donnée' : '') + '.' + (pc < 80 || g.lost > 0.15 * g.tot ? ' <b class="sf-not">Couverture faible : la distance est probablement sous-estimée.</b>' : ''); })();
  const fish = cs.filter(c => c.species !== 'Seiche'), mail = fish.filter(c => isMaille(c, p)), pct = fish.length ? Math.round(mail.length * 100 / fish.length) : null, km = rec.dist || 0, hasKm = km >= 0.05;
  const big = cs.slice().sort((a, b) => (b.size || 0) - (a.size || 0))[0], key = dateKey(rec.start), cond = rec.cond || {}, m = cond.meteo, tl = rec.touchLog || [];
  const tile = (cls, lab, val, sub, extra) => '<div class="sf-tile ' + cls + '"><div class="sf-l">' + lab + '</div><div class="sf-v">' + val + '</div>' + (sub ? '<div class="sf-s">' + sub + '</div>' : '') + (extra || '') + '</div>';
  const tap = (go, cls, lab, val, sub, extra) => '<button type="button" class="sf-tile sf-tap ' + cls + '" data-sf="' + go + '" aria-expanded="' + (print ? 'true' : 'false') + '"><div class="sf-l">' + lab + ' <small>(toucher)</small></div><div class="sf-v">' + val + '</div>' + (sub ? '<div class="sf-s">' + sub + '</div>' : '') + (extra || '') + '</button>';
  const kv = (l, v) => '<tr><td>' + l + '</td><td>' + v + '</td></tr>';
  let h = '<div class="sf" data-sid="' + rec.id + '"><div class="sf-head"><div><h3>Fiche de session</h3><p class="muted">' + longDate(key) + (print ? ' · fiche générée le ' + fmtDateFr(dateKey(Date.now())) : '') + '</p></div><div class="muted sf-mode">' + (rec.mode === 'kayak' ? 'kayak / annexe' : 'à pied') + '</div></div>';
  h += '<div class="sf-grid">' + tap('chart', 'sf-dur', 'Durée', fmtDur(dur), fmtTime(rec.start) + ' → ' + fmtTime(end))
    + tap('dist', 'sf-dist', 'Distance', hasKm ? fr1(km, 2) + ' km' : 'non mesurée', rec.mode === 'pied' && hasKm ? Math.round(km * 1320) + ' pas' : '', hasKm && fish.length ? '<div class="sf-s sf-b">' + fr1(mail.length / km, 2) + ' maillé / km</div>' : '')
    + tile('', 'Prises', String(cs.length), dur >= 15 && cs.length ? fr1(cs.length / (dur / 60)) + ' prise / heure' : '')
    + tile('', 'Plus gros', big ? (big.size != null ? String(big.size).replace('.', ',') + ' cm' : '—') : '—', big ? esc(big.species) + (big.weight ? ' · ' + fr1(big.weight, 2) + ' kg' : '') : '')
    + tile('sf-wide', 'Poissons maillés', pct == null ? '—' : pct + ' %', fish.length ? mail.length + ' sur ' + fish.length + (fish.every(c => c.species === 'Loup') ? ' (maille loup ' + p.maille.loup + ' cm)' : ' (maille de l\'espèce)') : 'aucune prise à mesurer') + '</div>';
  // panneaux dépliables (toujours ouverts dans le PDF)
  const z = ev.length ? activityZones(ev, rec.start, end) : { pic: null, calm: [] };
  h += '<div class="sf-panel" id="sfChart"' + (print ? '' : ' hidden') + '><h4>Rythme de la session</h4>' + friseSvg(rec, cs, ev)
    + (ev.length ? '<table class="sf-kv">' + kv("Pic d'activité", z.pic ? fmtTime(z.pic.a) + ' à ' + fmtTime(z.pic.b) + ' · ' + z.pic.cat + ' prise' + (z.pic.cat > 1 ? 's' : '') + (z.pic.tou ? ', ' + z.pic.tou + ' touche' + (z.pic.tou > 1 ? 's' : '') : '') : 'aucun (moins de 3 événements rapprochés)')
      + kv("Peu d'activité", z.calm.length ? z.calm.map(c => fmtTime(c.a) + ' à ' + fmtTime(c.b)).join(' · ') : 'aucun trou de 30 min ou plus') + '</table><p class="muted sf-note">Pic : au moins 3 événements espacés de moins de 30 min. Calme : 30 min ou plus sans prise ni touche (pause, déplacement ou absence de poisson, l\'appli ne peut pas distinguer).</p>' : '') + '</div>';
  h += '<div class="sf-panel" id="sfDist"' + (print ? '' : ' hidden') + '><h4>Distance et maillés</h4>' + (hasKm ? '<table class="sf-kv">' + kv('Poissons maillés par km', '<b>' + fr1(mail.length / km, 2) + '</b> (' + mail.length + ' sur ' + fr1(km, 2) + ' km)') + kv('Toutes les prises par km', fr1(cs.length / km, 2) + ' (' + cs.length + ' prise' + (cs.length > 1 ? 's' : '') + ')') + kv('Un maillé tous les', mail.length ? fr1(km / mail.length, 1) + ' km' : 'aucun maillé') + kv('Moyenne de vos sessions', '<span class="muted">dès 5 sessions notées</span>') + '</table><p class="muted sf-note">Le kilométrage vient du GPS de la session.' + (gpsTxt ? ' ' + gpsTxt : '') + '</p>' : '<p class="muted">Distance non mesurée (GPS inactif ou session trop courte).</p>') + '</div>';
  h += traceBlock(rec, cs, print);
  // conditions
  const cr = (() => { const ex = (rec.tideEx || []).find(e => e.t > rec.start); return ex ? (ex.type === 'high' ? 'rentrant' : 'sortant') + ' au départ' : null; })();
  const tideLine = (rec.tideEx || []).filter(e => e.t >= rec.start - 3 * 3600000 && e.t <= end + 6 * 3600000).slice(0, 3).map(e => (e.type === 'high' ? 'haute ' : 'basse ') + fmtTime(e.t)).join(' · ');
  const sky = m ? (m.code != null && m.code >= 51 ? 'pluie' : m.cloud != null ? (m.cloud >= 60 ? 'couvert' : 'dégagé') : null) : null;
  h += '<h4>Conditions pendant la session</h4><table class="sf-kv">'
    + (m ? kv('Météo', [sky, m.temp != null ? Math.round(m.temp) + ' °C' : null, m.wind != null ? 'vent ' + cardinal(m.dir) + ' ' + Math.round(m.wind) + ' km/h' + (m.gust != null ? ' (rafales ' + Math.round(m.gust) + ')' : '') : null].filter(Boolean).join(' · ')) + (m.press != null ? kv('Pression', Math.round(m.press) + ' hPa' + (m.pTrend != null ? (m.pTrend > 0.5 ? ', en hausse' : m.pTrend < -0.5 ? ', en baisse' : ', stable') : '')) : '') : kv('Météo', '<span class="muted">non enregistrée</span>'))
    + (rec.wx || rec.air != null ? kv('Noté au départ', [({ soleil: 'Soleil', couvert: 'Couvert', pluie: 'Pluie' })[rec.wx], rec.air != null ? 'air ' + fr1(rec.air) + ' °C' : null].filter(Boolean).join(' · ')) : '')
    + (tideLine ? kv('Marée (estimée)', tideLine) : '') + (cr ? kv('Courant', cr) : '') + (rec.water != null ? kv('Eau de l\'étang', fr1(rec.water) + ' °C') : '') + (cond.moon ? kv('Lune', esc(cond.moon.name) + ' ' + cond.moon.illum + ' %') : '') + '</table>';
  // prises
  h += '<h4>Prises</h4>';
  if (cs.length) { h += '<div class="sf-list">' + cs.map((c, ci) => { const lure = [c.lureModel, c.lureColor, c.depthM != null ? fr1(c.depthM) + ' m' : null].filter(Boolean).join(', '), line2 = [c.zone ? zn(c.zone) : '', c.strata ? (STRATA_LBL[c.strata] || c.strata) : '', lure, c.notes ? '« ' + c.notes + ' »' : ''].filter(Boolean).map(esc).join(' · ');
      return '<div class="sf-row"><div class="sf-r1"><b><span class="sf-n">' + (ci + 1) + '</span>' + esc(c.hhmm || fmtTime(c.ts)) + ' · ' + esc(c.species) + ' ' + (c.size != null ? String(c.size).replace('.', ',') + ' cm' : '') + '</b><span class="' + (c.species === 'Seiche' ? '' : isMaille(c, p) ? 'sf-okt' : 'sf-not') + '">' + (c.species === 'Seiche' ? '' : isMaille(c, p) ? 'maillé' : 'sous la maille') + '</span></div>' + (c.weight ? '<div class="muted">' + fr1(c.weight, 2) + ' kg' + (c.weightEst ? ' (estimé)' : '') + '</div>' : '') + (line2 ? '<div class="muted">' + line2 + '</div>' : '') + '</div>'; }).join('') + '</div>'; }
  else h += '<p class="muted">Aucune prise : bredouille.</p>';
  const tc = { touche: 0, suivi: 0, decroche: 0 }; tl.forEach(t => { if (tc[t.type] != null) tc[t.type]++; });
  const parts = tl.length ? Object.keys(tc).filter(k => tc[k]).map(k => tc[k] + ' ' + TOUCH_LBL[k].toLowerCase() + (tc[k] > 1 && k !== 'suivi' ? 's' : '')) : (rec.touches ? [rec.touches + ' touche' + (rec.touches > 1 ? 's' : '')] : []);
  h += '<p class="muted">' + (parts.length ? 'Aussi : ' + parts.join(', ') + '.' : 'Pas de touche notée.') + '</p>';
  const tz = {}; tl.forEach(t => { if (t.zone) { const k = zn(t.zone); if (k) { (tz[k] = tz[k] || { touche: 0, suivi: 0, decroche: 0 })[t.type]++; } } });
  const tzl = Object.keys(tz).map(k => esc(k) + ' : ' + Object.keys(tz[k]).filter(x => tz[k][x]).map(x => tz[k][x] + ' ' + TOUCH_LBL[x].toLowerCase() + (tz[k][x] > 1 && x !== 'suivi' ? 's' : '')).join(', '));
  if (tzl.length) h += '<p class="muted">Activité sans prise par zone : ' + tzl.join(' · ') + '.</p>';
  // bilan
  const bz = topOf(cs.filter(c => c.zone), c => zn(c.zone)), strat = cs.filter(c => c.species === 'Loup' && c.strata), sc = { surface: 0, artist: 0, souple: 0 }; strat.forEach(c => { if (sc[c.strata] != null) sc[c.strata]++; });
  const pr = rec.pred, pv = predVerdict(key);
  h += '<h4>Bilan</h4><table class="sf-kv">' + (bz ? kv('Meilleure zone', esc(bz.k) + ' (' + bz.n + ' prise' + (bz.n > 1 ? 's' : '') + ')') : '')
    + (strat.length ? kv('Technique', 'surface ' + sc.surface + ' · artist ' + sc.artist + ' · souple ' + sc.souple) : '')
    + (rec.stars != null ? kv('Note de la session', starsHtml(rec.stars, 4, 16) + ' ' + starString(rec.stars)) : '')
    + (pv ? kv('Prévision de l\'appli', pastille(pv) + '<div class="muted">' + predDetail(pv) + '</div>') : (pr && pr.n ? kv('Prévision de l\'appli', pr.hit + ' jour' + (pr.hit > 1 ? 's' : '') + ' semblable' + (pr.hit > 1 ? 's' : '') + ' sur ' + pr.n + ' avaient donné ' + (pr.sp === 'Loup' ? 'du loup' : 'de la daurade')) : '')) + '</table>';
  // notes
  h += '<h4>Notes</h4>' + (print ? '<p>' + (rec.note ? esc(rec.note) : '<span class="muted">—</span>') + '</p>' : '<textarea class="field sf-note-in" id="sfNote" rows="3" maxlength="600" placeholder="Une remarque sur cette sortie…">' + esc(rec.note || '') + '</textarea>');
  if (!print) h += '<div class="row sf-btns"><button type="button" class="btn" data-sf="pdf">Exporter en PDF</button><button type="button" class="btn ghost" data-sf="back">Retour à la liste</button></div>';
  return h + '</div>';
}
let SESSOPEN = null;
async function sessAll() { return (await db.all('sessions')).filter(s => s && s.start).sort((a, b) => b.start - a.start); }
async function renderSessList() {
  const box = $('#sessList'); if (!box) return; const all = await sessAll();
  if (!all.length) { box.innerHTML = '<p class="muted">Aucune session enregistrée. Démarrez une session dans l\'onglet Session : à « Fin de session », la fiche est créée ici.</p>'; return; }
  let h = '', lastDay = '';
  all.forEach(s => { const key = dateKey(s.start), end = s.end || s.start, cs = sessCatches(s), fish = cs.filter(c => c.species !== 'Seiche'), mail = fish.filter(c => isMaille(c, S.params)).length;
    if (key !== lastDay) { h += '<h4 class="sl-day">' + longDate(key) + '</h4>'; lastDay = key; }
    h += '<div class="sl-row"><div class="sl-main"><b>' + fmtTime(s.start) + ' → ' + fmtTime(end) + '</b> · ' + fmtDur((end - s.start) / 60000) + '<div class="muted">' + cs.length + ' prise' + (cs.length > 1 ? 's' : '') + (fish.length ? ' · ' + Math.round(mail * 100 / fish.length) + ' % maillés' : '') + ' · ' + (s.mode === 'kayak' ? 'kayak' : 'à pied') + '</div>' + '</div><div class="sl-btn"><button type="button" class="btn small" data-sess="' + s.id + '" data-act="open">Voir</button><button type="button" class="btn small ghost" data-sess="' + s.id + '" data-act="pdf">PDF</button></div></div>'; });
  box.innerHTML = h;
}
async function openSess(id) {
  const rec = (await sessAll()).find(s => s.id === id); if (!rec) return; SESSOPEN = rec;
  $('#sessView').innerHTML = sessFicheHtml(rec, false); $('#sessView').hidden = false; $('#sessList').hidden = true; window.scrollTo(0, 0); initSessMap(rec.id);
}
function closeSess() { SESSOPEN = null; if (SESSMAP) { try { SESSMAP.remove(); } catch (e) {} SESSMAP = null; } $('#sessView').hidden = true; $('#sessView').innerHTML = ''; $('#sessList').hidden = false; renderSessList(); }
function printSess(rec) {
  document.querySelectorAll('#printSess').forEach(e => e.remove());
  const d = document.createElement('div'); d.id = 'printSess'; d.innerHTML = sessFicheHtml(rec, true); document.body.appendChild(d); document.body.classList.add('printing-sess');
  const old = document.title; document.title = 'Session ' + dateKey(rec.start);
  const done = () => { document.body.classList.remove('printing-sess'); document.title = old; d.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done); setTimeout(() => window.print(), 150);
}
function showSessFiche(id) {
  if (root.CP && CP.showTab) CP.showTab('carnet'); const b = document.querySelector('.subtabs[data-group="carnet"] [data-sub="sessions"]'); if (b) b.click(); openSess(id);
}
function initSessUI() {
  document.addEventListener('click', e => { const t = e.target.closest('#sfMapToggle'); if (!t) return; const lf = $('#sfLeaf'), sv = $('#sfSvg'); if (sv.hidden) { sv.hidden = false; lf.hidden = true; t.textContent = 'Voir la carte satellite'; } else { sv.hidden = true; lf.hidden = false; t.textContent = 'Voir le dessin simplifié'; if (SESSMAP) SESSMAP.invalidateSize(); } });
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-sess]'); if (b) { const id = +b.dataset.sess; if (b.dataset.act === 'pdf') { const rec = (await sessAll()).find(s => s.id === id); if (rec) printSess(rec); } else openSess(id); return; }
    const t = e.target.closest('#sessView [data-sf]'); if (!t) return; const a = t.dataset.sf;
    if (a === 'back') return closeSess(); if (a === 'pdf') return SESSOPEN && printSess(SESSOPEN);
    const pn = $('#sf' + (a === 'chart' ? 'Chart' : 'Dist')); if (pn) { pn.hidden = !pn.hidden; t.setAttribute('aria-expanded', String(!pn.hidden)); }
  });
  document.addEventListener('change', async e => { if (e.target.id !== 'sfNote' || !SESSOPEN) return; SESSOPEN.note = e.target.value.trim(); await db.put('sessions', SESSOPEN); toast('Note enregistrée.'); });
  const pick = $('#touchPick'); $('#btnTouch').addEventListener('click', () => { if (!S.active) return toast("Démarrez d'abord une session."); pick.hidden = !pick.hidden; });
  pick.addEventListener('click', async e => { const b = e.target.closest('[data-touch]'); if (!b || !S.active) return; const type = b.dataset.touch; const ent = { ts: Date.now(), type }; S.active.touchLog = (S.active.touchLog || []).concat([ent]); S.active.touches = (S.active.touches || 0) + 1; await db.cfgSet('activeSession', S.active); pick.hidden = true; toast(TOUCH_LBL[type] + ' notée (n° ' + S.active.touches + ')');
    getPosition().then(async pos => { if (!pos || !S.active) return; ent.lat = pos.lat; ent.lon = pos.lon; const r = assignZone(pos, S.zones); if (r) { ent.zone = r.zone.id; ent.zoneConfirm = !!r.confirm; } await db.cfgSet('activeSession', S.active); }).catch(() => {}); });
}
function renderAll() { fillZones(); renderSession(); renderJournal(); renderTailles(); renderRecords(); renderBriefing(); renderSessList(); (root.CP && root.CP.onRender || []).forEach(f => { try { f(); } catch (e) { showErr('affichage : ' + e.message); } }); }

/* ---- Enrichissement historique ---- */
function enrichSay(t) { ['#enrichStatus', '#histEnrich'].forEach(id => { const e = $(id); if (e) e.textContent = t; }); }
document.addEventListener('click', e => { const b = e.target.closest('[data-simsp]'); if (b) { SIMSP = b.dataset.simsp; renderBriefing(); return; } if (e.target.closest('#simMore')) { SIMMORE = !SIMMORE; renderBriefing(); } });
document.addEventListener('click', e => { const b = e.target.closest('.bt[data-go]'); if (!b) return; const T = !!b.closest('#grid') ? '' : 'T', g = b.dataset.go, id = ({ wind: 'ficheAnchor', sky: 'ficheAnchor', tide: 'tideChart', sim: 'similarBox', fiche: 'ficheAnchor' })[g]; if (g === 'zones') { const t = document.querySelector('#tabbar [data-tab=carte]'); t && t.click(); return; } const el = (g === 'wind' || g === 'sky' || g === 'fiche') ? (T ? $('#todayBody') : $('#ficheBody') || $('#fiche-j1')) : $('#' + id + T); el && el.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
const needsMeteo = c => !c.meteo || c.meteo.cloud === undefined;
function enrichPending() { const n = S.catches.filter(needsMeteo).length + (S.blanks || []).filter(needsMeteo).length; enrichSay(n ? 'Météo à compléter : ' + n + ' prises. Appuyez sur « Lancer l\'enrichissement » (connexion requise).' : 'Toutes les prises ont leur météo complète.'); return n; }
const wait = ms => new Promise(r => setTimeout(r, ms));
async function withRetry(fn) { let err; for (const d of [0, 4000, 12000, 30000]) { if (d) await wait(d); try { return await fn(); } catch (e) { err = e; } } throw err; }
async function enrich() {
  if (S.enriching) return; const todo = S.catches.filter(needsMeteo).concat((S.blanks || []).filter(needsMeteo)); if (!todo.length) { enrichPending(); return; }
  if (navigator.onLine === false) { enrichSay('Hors-ligne : relancez l\'enrichissement avec une connexion.'); return; }
  S.enriching = true; const dates = [...new Set(todo.map(c => c.date))].sort(), recentLimit = addDays(dateKey(Date.now()), -6); let done = 0, skipped = 0;
  try {
    for (let i = 0; i < dates.length;) {
      const chunk = [dates[i]]; let j = i + 1; while (j < dates.length && (Date.parse(dates[j]) - Date.parse(chunk[0])) / 86400000 <= 180) chunk.push(dates[j++]);
      const rows = await withRetry(() => chunk[0] >= recentLimit ? fetchRecent(S.params.lat, S.params.lon) : fetchArchive(S.params.lat, S.params.lon, chunk[0], chunk[chunk.length - 1]));
      for (const c of todo.filter(x => chunk.includes(x.date))) { const m = meteoAt(rows, c.ts); if (m) { c.meteo = m; c.moonAge = moonInfo(c.ts).age; if (S.blanks && S.blanks.includes(c)) await db.cfgSet('blanks', S.blanks); else await db.put('prises', c); done++; } else skipped++; }
      enrichSay('Météo en cours : ' + done + ' / ' + todo.length + ' prises complétées…'); i = j; await wait(500);
    }
    enrichSay('Terminé : ' + done + ' prises complétées' + (skipped ? ', ' + skipped + ' sans donnée disponible' : '') + '.'); toast('Météo ajoutée à ' + done + ' prises');
  } catch (e) { enrichSay('Interrompu après ' + done + ' prises (' + e.message + '). Relancez : les prises déjà faites sont conservées.'); }
  S.enriching = false; renderAll();
}

/* ---- Import de l'historique (JSON préparé à partir de vos Excel) ---- */
async function importPrises(data) {
  const list = (data && data.catches) || []; if (!list.length) throw new Error('fichier vide');
  const have = {}; S.catches.forEach(c => { const k = c.date + '|' + c.species + '|' + c.size; have[k] = (have[k] || 0) + 1; });
  let added = 0, dup = 0;
  for (const r of list) {
    const k = r.date + '|' + r.species + '|' + r.size; if (have[k] > 0) { have[k]--; dup++; continue; }
    const ts = catchTs(r.date, r.hhmm || null);
    const rec = { ts, date: r.date, hhmm: r.hhmm || '', hourEst: !r.hhmm, species: r.species, size: r.size, weight: r.weight > 0 ? r.weight : null, weightEst: false, zone: r.zone || null, zoneNote: '',
      strata: r.strata || '', water: r.water != null ? r.water : null, wpt: r.wpt || '', current: '', notes: [r.lieu ? 'Lieu : ' + r.lieu : '', r.notes || ''].filter(Boolean).join(' · '), sessionId: null, meteo: null, moonAge: moonInfo(ts).age, imported: true, lat: r.lat || null, lon: r.lon || null };
    rec.id = await db.put('prises', rec); S.catches.push(rec); added++;
  }
  S.catches.sort((a, b) => b.ts - a.ts); S.cal = calibrateWeights(S.catches);
  if (data.extras && data.extras.seiches) { S.extras = S.extras || {}; S.extras.seiches = Object.assign({}, S.extras.seiches, data.extras.seiches); await db.cfgSet('extras', S.extras); }
  return { added, dup };
}
function buildImportCard() {
  const host = $('.subview[data-sub="import"]'); if (!host || $('#histCard')) return;
  const c = document.createElement('div'); c.className = 'card'; c.id = 'histCard';
  c.innerHTML = '<h2>Historique 2022–2026</h2><p class="muted" id="histStatus"></p><p class="muted" id="histEnrich"></p><div class="row"><button class="btn" id="btnLoadHist">Charger mes prises 2022–2026</button><label class="btn ghost filebtn">Choisir un fichier .json<input id="histFile" type="file" accept=".json,application/json" hidden></label></div><p class="muted">Les prises déjà présentes (même date, espèce et taille) ne sont jamais ajoutées deux fois.</p>';
  host.insertBefore(c, host.firstChild);
  const st = $('#histStatus'), upd = () => { const n = S.catches.filter(x => x.imported).length; st.textContent = n ? n + ' prises importées dans le carnet.' : 'Aucune prise importée pour l\'instant.'; };
  const run = async data => { try { st.textContent = 'Import en cours…'; const r = await importPrises(data); upd(); renderAll(); toast(r.added + ' prises ajoutées' + (r.dup ? ', ' + r.dup + ' déjà présentes' : '')); if (r.added) { enrichSay('Récupération de la météo… (quelques minutes, gardez l\'appli ouverte)'); enrich(); } } catch (e) { st.textContent = 'Import impossible : ' + e.message; } };
  $('#btnLoadHist').addEventListener('click', async () => { try { const r = await fetch('prises-2022-2026.json?v=1'); if (!r.ok) throw new Error('fichier prises-2022-2026.json absent du dépôt'); await run(await r.json()); } catch (e) { st.textContent = 'Import impossible : ' + e.message; } });
  $('#histFile').addEventListener('change', async e => { const f = e.target.files[0]; if (!f) return; try { await run(JSON.parse(await f.text())); } catch (er) { st.textContent = 'Fichier illisible : ' + er.message; } e.target.value = ''; });
  upd(); enrichPending();
}

/* ---- Réglages avancés ---- */
function buildSettings() {
  const host = $('.subview[data-sub="reglages"]'); if (!host || $('#advCard')) return; const c = document.createElement('div'); c.className = 'card'; c.id = 'advCard';
  const F = [['weight.loup.a', 'Loup : a', 0.0001], ['weight.loup.b', 'Loup : b', 0.01], ['weight.daurade.a', 'Daurade : a', 0.0001], ['weight.daurade.b', 'Daurade : b', 0.01],
    ['tide.amp.M2', 'Amplitude M2 (cm)', 0.1], ['tide.amp.S2', 'Amplitude S2 (cm)', 0.1], ['tide.amp.K1', 'Amplitude K1 (cm)', 0.1], ['tide.amp.O1', 'Amplitude O1 (cm)', 0.1],
    ['tide.lag.M2', 'Phase M2 (°)', 1], ['tide.lag.S2', 'Phase S2 (°)', 1], ['tide.lag.K1', 'Phase K1 (°)', 1], ['tide.lag.O1', 'Phase O1 (°)', 1],
    ['tide.baro', 'Pression (cm/hPa)', 0.1], ['tide.windK', 'Vent k (cm par km/h²)', 0.001], ['tide.weak', 'Courant faible sous (cm/h)', 0.1], ['tide.strong', 'Courant fort dès (cm/h)', 0.1]];
  const get = p => p.split('.').reduce((o, k) => o[k], S.params);
  c.innerHTML = '<h2>Réglages avancés</h2><p class="muted">Poids W = a·L^b (en g, L en cm) et modèle de niveau d\'eau. ' + (S.cal && (S.cal.loup || S.cal.daurade) ? 'Calibrage automatique actif sur vos prises pesées.' : 'Le calibrage automatique démarre à 10 poissons pesés par espèce.') + '</p><div class="grid2">' +
    F.map(f => '<label>' + f[1] + '<input class="field" type="number" step="' + f[2] + '" data-p="' + f[0] + '" value="' + get(f[0]) + '"></label>').join('') + '</div><button class="btn ghost" id="btnResetParams">Valeurs par défaut</button>';
  host.appendChild(c);
  c.addEventListener('change', async e => { const p = e.target.dataset.p; if (!p) return; const v = parseFloat(e.target.value); if (!isFinite(v)) return; const ks = p.split('.'); let o = S.params; ks.slice(0, -1).forEach(k => o = o[k]); o[ks[ks.length - 1]] = v; await db.cfgSet('params', S.params); renderAll(); });
  $('#btnResetParams').addEventListener('click', async () => { S.params = deepMerge(DEFAULTS, {}); await db.cfgSet('params', S.params); c.remove(); buildSettings(); $('#setMailleLoup').value = 30; $('#setMailleDaurade').value = 23; $('#setSimMin').value = 80; $('#setBigLoup').value = 45; $('#setBigDaurade').value = 30; renderAll(); });
}

/* ---- Branchements ---- */
function bind() {
  initStart(); $('#btnEnd').addEventListener('click', endSession);
  $('#btnSaveCatch').addEventListener('click', saveCatch);
  $('#fSpecies').addEventListener('change', sessCount); $('#fSpecies').addEventListener('input', sessCount); setInterval(sessCount, 700);

  initLast();
  initSessUI();
  $('#btnGenFiche').addEventListener('click', () => generateFiche()); $('#btnRefreshToday').addEventListener('click', async () => { await refreshForecast(true); renderBriefing(); toast('Conditions du jour actualisées.'); });
  $('#btnShareFiche').addEventListener('click', async () => { if (!S.fiche) return toast("Générez d'abord la fiche."); const t = ficheText(S.fiche); try { if (navigator.share) await navigator.share({ title: 'Fiche pêche', text: t }); else { await navigator.clipboard.writeText(t); toast('Fiche copiée.'); } } catch (e) {} });
  $('#btnEnrich').addEventListener('click', enrich); $('#yearSel').addEventListener('change', renderRecords); $('#strataYearSel').addEventListener('change', renderRecords);
  initJournalNav();
  $('#journalList').addEventListener('click', async e => { const b = e.target.closest('[data-del]'); if (!b) return; if (!confirm('Supprimer cette prise ?')) return; const id = +b.dataset.del; await db.del('prises', id); S.catches = S.catches.filter(c => c.id !== id); renderAll(); });
  [['#setBigLoup', 'loup', 45], ['#setBigDaurade', 'daurade', 30]].forEach(([id, k, d]) => $(id).addEventListener('change', async e => { const v = Math.round(+e.target.value); S.params.big = Object.assign({}, S.params.big, { [k]: v >= 20 && v <= 120 ? v : d }); e.target.value = S.params.big[k]; await db.cfgSet('params', S.params); renderAll(); }));
  $('#setSimMin').addEventListener('change', async e => { const v = Math.round(+e.target.value); S.params.simMin = v >= 50 && v <= 95 ? v : 70; e.target.value = S.params.simMin; await db.cfgSet('params', S.params); renderAll(); });
  $('#setMailleLoup').addEventListener('change', async e => { S.params.maille.loup = +e.target.value || 30; await db.cfgSet('params', S.params); renderAll(); });
  $('#setMailleDaurade').addEventListener('change', async e => { S.params.maille.daurade = +e.target.value || 23; await db.cfgSet('params', S.params); renderAll(); });
  $('#btnIcs').addEventListener('click', () => { const url = location.origin + location.pathname + '?briefing=demain', blob = new Blob([buildIcs(url)], { type: 'text/calendar' }), a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'fiche-peche-17h.ics'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); });
  document.addEventListener('cp:tab', e => { if (e.detail === 'briefing') { renderBriefing(); refreshForecast().then(renderBriefing); } if (e.detail === 'carnet') { renderJournal(); renderTailles(); renderRecords(); renderSessList(); } });
  document.addEventListener('cp:theme', e => db.cfgSet('theme', e.detail));
  window.addEventListener('online', () => refreshForecast(true).then(renderBriefing));
}

function showErr(msg) {
  let b = document.getElementById('errBanner');
  if (!b) { b = document.createElement('div'); b.id = 'errBanner'; b.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99;background:#C0262D;color:#fff;padding:8px 12px;font:13px/1.3 sans-serif'; document.body.appendChild(b); }
  b.textContent = 'Erreur Bloc 2 : ' + msg;
}
window.addEventListener('error', e => showErr((e.message || 'inconnue') + ' [' + String(e.filename || '').split('/').pop() + ':' + (e.lineno || '?') + ']'));
window.addEventListener('unhandledrejection', e => showErr(String(e.reason && e.reason.message || e.reason)));
async function init() {
  try { await openDB(); } catch (e) { toast('Stockage local indisponible : mode lecture seule.'); return; }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  ['theme', 'name', 'logo'].forEach(async k => { try { const v = localStorage.getItem('cp:' + k); if (v != null && (await db.cfgGet(k, null)) == null) await db.cfgSet(k, v); } catch (e) {} });   // copie du thème/nom/logo vers IndexedDB
  await loadState(); S.fiche = await db.cfgGet('fiche', null);
  $('#setMailleLoup').value = S.params.maille.loup; $('#setMailleDaurade').value = S.params.maille.daurade; $('#setSimMin').value = S.params.simMin || 70; $('#setBigLoup').value = (S.params.big || {}).loup || 45; $('#setBigDaurade').value = (S.params.big || {}).daurade || 30;
  bind(); buildSettings(); buildImportCard(); renderAll();
  if (S.active) { S.last = S.active.last || null; S.lastSeen = S.active.lastSeen || null; startWatch(); wakeOn(); tickStart(); }
  hydrateIcons(); refreshLureLists(); document.addEventListener('cp:catches', refreshLureLists); refreshForecast().then(renderBriefing); toast('Carnet prêt');
  root.CP = root.CP || {}; Object.assign(root.CP, { ico, starsHtml, hydrateIcons, refreshLureLists, addBlank, curWater, db, core: Core, state: S, addCatch, renderAll, importPrises, enrich, enrichSay, enrichPending, getPosition, targetDay, buildBriefing, ready: true,
    reload: async () => { await loadState(); renderAll(); },
    saveZones: async z => { S.zones = z; await db.cfgSet('zones', z); renderAll(); },
    saveCatch: async c => { await db.put('prises', c); },
    similar: (n, k) => { const key = k || targetDay(), rows = S.forecast || []; return { key, list: similarDays(S.catches, key, hr => meteoAt(rows, dayStartMs(key) + hr * 3600000), n || 15, S.blanks), hasMeteo: rows.length > 0 }; } });
  document.dispatchEvent(new CustomEvent('cp:ready')); renderAll();
  /* Fiche J+1 automatique : à l'ouverture (lien de l'alerte 17h ?briefing=demain) ou dès que l'appli est ouverte après 17h */
  let autoBusy = false;
  const autoFiche = async (force) => {
    if (autoBusy) return; const key = tomorrowKey(), after17 = parisParts(Date.now()).h >= 17;
    if (!force && !(after17 && inSeason(key))) return; if (S.fiche && S.fiche.key === key) return;
    autoBusy = true; try { await generateFiche(true); } catch (e) { /* hors ligne : la fiche sera faite à la prochaine ouverture */ } finally { autoBusy = false; }
  };
  root.CP.autoFiche = autoFiche;
  autoFiche(new URLSearchParams(location.search).get('briefing') === 'demain');
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { autoFiche(false); if (S.active) { restartWatch(); wakeOn(); } } else if (S.active) saveActive(); });
}
(document.readyState === 'loading') ? document.addEventListener('DOMContentLoaded', init) : init();
})(typeof window !== 'undefined' ? window : globalThis);
